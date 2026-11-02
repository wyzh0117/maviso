import Foundation
import Darwin

@MainActor final class PreviewLeaseRegistry {
    enum Owner:Equatable { case native,worker(UUID) }
    private struct Entry { let owner:Owner;var workerArtifactDiscarded=false }
    typealias WorkerDiscard = @MainActor (String,TimeInterval) async throws->Void
    typealias OwnedFileCleanup = @MainActor (String) throws->Void
    typealias AssetUnregister = @MainActor (String)->Void

    private var entries:[String:Entry]=[:]
    private let maximumLeases=128
    var activeRefs:[String]{entries.keys.sorted()}
    func contains(_ ref:String)->Bool{entries[ref] != nil}

    func register(ref:String,owner:Owner)throws{
        guard Self.isCanonicalPreviewRef(ref),entries[ref]==nil,entries.count<maximumLeases else{throw HostError.denied("原件预览会话编号无效或已达到上限")}
        entries[ref]=Entry(owner:owner)
    }

    func discard(ref:String,currentWorkerGeneration:UUID?,timeout:TimeInterval,discardWorker:@escaping WorkerDiscard,removeOwnedFiles:@escaping OwnedFileCleanup,unregisterAssets:@escaping AssetUnregister)async throws{
        guard var entry=entries[ref] else{throw HostError.denied("原件预览会话不存在")}
        guard Self.isCanonicalPreviewRef(ref) else{throw HostError.denied("原件预览引用无效")}
        switch entry.owner{
        case .native:
            try removeOwnedFiles(ref)
        case .worker(let generation) where generation==currentWorkerGeneration:
            if !entry.workerArtifactDiscarded{
                guard timeout.isFinite,timeout>0 else{throw HostError.unavailable("原件预览清理已用尽处理时限")}
                try await discardWorker(ref,timeout)
                entry.workerArtifactDiscarded=true
                entries[ref]=entry
            }
            // The worker owns the PDF lease. Native rendered pages are removed only
            // after the worker confirms its part, and remain retryable on failure.
            try removeOwnedFiles(ref)
        case .worker:
            // A restarted worker cannot claim another generation's nonce. Reconcile
            // only this Native-recorded lease from its exact private preview folder.
            try removeOwnedFiles(ref)
        }
        unregisterAssets(ref)
        entries.removeValue(forKey:ref)
    }

    @discardableResult func discardAll(deadline:TimeInterval,maximumAttempts:Int=16,currentWorkerGeneration:@escaping @MainActor ()->UUID?,discardWorker:@escaping WorkerDiscard,removeOwnedFiles:@escaping OwnedFileCleanup,unregisterAssets:@escaping AssetUnregister)async->[String]{
        guard maximumAttempts>0 else{return activeRefs}
        for ref in activeRefs.prefix(maximumAttempts){
            let remaining=deadline-ProcessInfo.processInfo.systemUptime
            guard remaining>0 else{break}
            do{try await discard(ref:ref,currentWorkerGeneration:currentWorkerGeneration(),timeout:remaining,discardWorker:discardWorker,removeOwnedFiles:removeOwnedFiles,unregisterAssets:unregisterAssets)}catch{continue}
        }
        return activeRefs
    }

    nonisolated static func isCanonicalPreviewRef(_ ref:String)->Bool{guard let uuid=UUID(uuidString:ref) else{return false};return uuid.uuidString.lowercased()==ref}
}

@MainActor enum UnregisteredPreviewCleanup {
    typealias WorkerDiscard = @MainActor (String,TimeInterval) async throws->Void
    typealias OwnedFileCleanup = @MainActor (String) throws->Void
    typealias RetainForRetry = @MainActor (String,UUID)->Void
    typealias JournalAction = @MainActor (String)->Void

    /// Failed preview construction still follows the same ownership boundary as
    /// an explicitly discarded lease: ask the owning worker first, and preserve
    /// its nonce for close-time retry if that acknowledgement cannot be obtained.
    @discardableResult static func run(ref:String,ownerGeneration:UUID?,currentWorkerGeneration:UUID?,discardWorker:@escaping WorkerDiscard,removeOwnedFiles:@escaping OwnedFileCleanup,retainForRetry:@escaping RetainForRetry,persistPending:@escaping JournalAction,clearPending:@escaping JournalAction)async->Bool{
        if let ownerGeneration,ownerGeneration==currentWorkerGeneration{
            do{try await discardWorker(ref,2)}catch{retainForRetry(ref,ownerGeneration);persistPending(ref);return false}
        }
        do{try removeOwnedFiles(ref);clearPending(ref);return true}catch{persistPending(ref);return false}
    }
}

enum PreviewArtifactCleanup {
    private struct Info { let mode:mode_t;let uid:uid_t;let size:Int64 }
    private static let maximumPDFBytes:Int64=128*1024*1024
    private static let rendererStagingPrefix=".maviso-preview-"

    private static func isRendererStagingName(_ name:String)->Bool{
        guard name.hasPrefix(rendererStagingPrefix) else{return false}
        let suffix=String(name.dropFirst(rendererStagingPrefix.count))
        guard let value=UUID(uuidString:suffix) else{return false}
        return value.uuidString==suffix
    }

    private static func info(_ url:URL)throws->Info?{
        var value=stat()
        if lstat(url.path,&value)==0{return Info(mode:value.st_mode,uid:value.st_uid,size:Int64(value.st_size))}
        if errno==ENOENT{return nil}
        throw NSError(domain:NSPOSIXErrorDomain,code:Int(errno))
    }
    private static func isDirectory(_ mode:mode_t)->Bool{(mode&S_IFMT)==S_IFDIR}
    private static func isRegular(_ mode:mode_t)->Bool{(mode&S_IFMT)==S_IFREG}
    private static func canonical(_ url:URL)->Bool{url.resolvingSymlinksInPath().standardizedFileURL==url.standardizedFileURL}
    private static func requirePrivateDirectory(_ url:URL,owner:uid_t)throws{
        guard let item=try info(url),isDirectory(item.mode),item.uid==owner,canonical(url) else{throw HostError.denied("原件预览目录不是本应用拥有的规范目录")}
    }
    private static func requireOwnedRegularFile(_ url:URL,owner:uid_t,minimumSize:Int64=1,maximumSize:Int64)throws{
        guard let item=try info(url),isRegular(item.mode),item.uid==owner,item.size>=minimumSize,item.size<=maximumSize,canonical(url) else{throw HostError.denied("原件预览文件不是本应用拥有的安全文件")}
    }
    private static func removeFile(_ url:URL)throws{
        if unlink(url.path) != 0 && errno != ENOENT{throw NSError(domain:NSPOSIXErrorDomain,code:Int(errno))}
    }
    private static func removeDirectory(_ url:URL)throws{
        if rmdir(url.path) != 0 && errno != ENOENT{throw NSError(domain:NSPOSIXErrorDomain,code:Int(errno))}
    }

    /// Deletes only a canonical UUID directory with the exact generated preview layout.
    /// It never recursively removes a directory and validates every entry before unlinking.
    static func remove(ref:String,previewsDirectory:URL)throws{
        guard PreviewLeaseRegistry.isCanonicalPreviewRef(ref) else{throw HostError.denied("原件预览引用无效")}
        let base=previewsDirectory.standardizedFileURL,owner=getuid()
        guard let baseInfo=try info(base) else{return}
        guard !((baseInfo.mode&S_IFMT)==S_IFLNK),isDirectory(baseInfo.mode),baseInfo.uid==owner,canonical(base) else{throw HostError.denied("原件预览目录越界或是符号链接")}
        let root=base.appendingPathComponent(ref,isDirectory:true).standardizedFileURL
        guard root.deletingLastPathComponent()==base else{throw HostError.denied("原件预览目录越界")}
        guard let rootInfo=try info(root) else{return}
        guard !((rootInfo.mode&S_IFMT)==S_IFLNK),isDirectory(rootInfo.mode),rootInfo.uid==owner,canonical(root) else{throw HostError.denied("原件预览目录越界或是符号链接")}

        let manager=FileManager.default,rootNames=try manager.contentsOfDirectory(atPath:root.path)
        let stagingNames=rootNames.filter(Self.isRendererStagingName)
        guard stagingNames.count<=1,rootNames.allSatisfy({$0=="preview.pdf" || $0=="pages" || Self.isRendererStagingName($0)}) else{throw HostError.denied("原件预览目录含有未授权内容")}
        let pdf=root.appendingPathComponent("preview.pdf")
        if rootNames.contains("preview.pdf"){try requireOwnedRegularFile(pdf,owner:owner,maximumSize:maximumPDFBytes)}

        var pageDirectories:[URL]=[]
        if rootNames.contains("pages"){pageDirectories.append(root.appendingPathComponent("pages",isDirectory:true))}
        pageDirectories.append(contentsOf:stagingNames.map{root.appendingPathComponent($0,isDirectory:true)})
        var pageFiles:[URL]=[],total:Int64=0
        for directory in pageDirectories{
            try requirePrivateDirectory(directory,owner:owner)
            let names=try manager.contentsOfDirectory(atPath:directory.path)
            guard names.count<=500 else{throw HostError.denied("原件预览页数超出清理范围")}
            for name in names{
                guard let range=name.range(of:"^page-([1-9][0-9]*)\\.png$",options:.regularExpression),let number=Int(name[range].dropFirst(5).dropLast(4)),(1...500).contains(number) else{throw HostError.denied("原件预览页面名称无效")}
                let file=directory.appendingPathComponent(name).standardizedFileURL
                guard file.deletingLastPathComponent()==directory else{throw HostError.denied("原件预览页面越界")}
                let isStaging=Self.isRendererStagingName(directory.lastPathComponent)
                try requireOwnedRegularFile(file,owner:owner,minimumSize:isStaging ? 0:1,maximumSize:Int64(PDFPreviewBudget.maxPNGBytesPerPage))
                let size=try info(file)?.size ?? 0;total+=size
                guard pageFiles.count<500,total<=PDFPreviewBudget.maxTotalPNGBytes else{throw HostError.denied("原件预览页面总大小超出清理范围")}
                pageFiles.append(file)
            }
        }

        // Validate the entire owned tree before changing it. unlink/rmdir cannot
        // recurse through an unexpected child and therefore preserve unrelated data.
        for file in pageFiles{try removeFile(file)}
        for directory in pageDirectories{try removeDirectory(directory)}
        if rootNames.contains("preview.pdf"){try removeFile(pdf)}
        try removeDirectory(root)
    }
}

struct PreviewCleanupJournal {
    private struct State:Codable { let version:Int;let refs:[String] }
    private let previewsDirectory:URL,file:URL
    private let maximumRefs=128,maximumBytes=16384
    init(previewsDirectory:URL){self.previewsDirectory=previewsDirectory.standardizedFileURL;file=previewsDirectory.appendingPathComponent(".maviso-pending-preview-cleanups.json").standardizedFileURL}

    private static func canonicalComparisonPath(_ path:String)->String{
        guard path=="/var" || path.hasPrefix("/var/") else{return path}
        var resolved=[CChar](repeating:0,count:Int(PATH_MAX))
        let isSystemVarAlias="/var".withCString{realpath($0,&resolved) != nil && String(cString:resolved)=="/private/var"}
        return isSystemVarAlias ? "/private"+path:path
    }
    static func isCanonicalPath(_ url:URL)->Bool{
        let supplied=canonicalComparisonPath(url.standardizedFileURL.path)
        let resolved=canonicalComparisonPath(url.resolvingSymlinksInPath().standardizedFileURL.path)
        return supplied==resolved
    }
    private func prepareDirectory()throws{
        let manager=FileManager.default
        if !manager.fileExists(atPath:previewsDirectory.path){try manager.createDirectory(at:previewsDirectory,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])}
        var value=stat()
        let canonicalMatches=Self.isCanonicalPath(previewsDirectory)
        guard lstat(previewsDirectory.path,&value)==0,(value.st_mode&S_IFMT)==S_IFDIR,value.st_uid==getuid(),canonicalMatches else{throw HostError.denied("原件预览清理状态目录无效")}
        if (value.st_mode&0o077) != 0{guard chmod(previewsDirectory.path,0o700)==0 else{throw NSError(domain:NSPOSIXErrorDomain,code:Int(errno))}}
    }
    private func validateFileIfPresent()throws->Bool{
        var value=stat()
        if lstat(file.path,&value) != 0{if errno==ENOENT{return false};throw NSError(domain:NSPOSIXErrorDomain,code:Int(errno))}
        guard (value.st_mode&S_IFMT)==S_IFREG,value.st_uid==getuid(),value.st_size<=maximumBytes,(value.st_mode&0o077)==0,Self.isCanonicalPath(file) else{throw HostError.denied("原件预览清理状态文件无效")}
        return true
    }
    private func valid(_ refs:Set<String>)throws{
        guard refs.count<=maximumRefs,refs.allSatisfy(PreviewLeaseRegistry.isCanonicalPreviewRef) else{throw HostError.denied("原件预览待清理编号无效")}
    }
    func load()throws->Set<String>{
        try prepareDirectory();guard try validateFileIfPresent() else{return []}
        let data=try Data(contentsOf:file);guard data.count<=maximumBytes else{throw HostError.denied("原件预览清理状态超过大小限制")}
        let state=try JSONDecoder().decode(State.self,from:data);guard state.version==1 else{throw HostError.denied("原件预览清理状态版本无效")}
        let refs=Set(state.refs);guard refs.count==state.refs.count else{throw HostError.denied("原件预览清理状态含重复编号")};try valid(refs);return refs
    }
    func store(_ refs:Set<String>)throws{
        try valid(refs);try prepareDirectory()
        if refs.isEmpty{if try validateFileIfPresent(){guard unlink(file.path)==0 || errno==ENOENT else{throw NSError(domain:NSPOSIXErrorDomain,code:Int(errno))}};return}
        let state=State(version:1,refs:refs.sorted()),encoder=JSONEncoder();encoder.outputFormatting=[.sortedKeys]
        let data=try encoder.encode(state);guard data.count<=maximumBytes else{throw HostError.denied("原件预览清理状态超过大小限制")}
        _=try validateFileIfPresent()
        try data.write(to:file,options:.atomic)
        guard chmod(file.path,0o600)==0 else{throw NSError(domain:NSPOSIXErrorDomain,code:Int(errno))}
        guard try validateFileIfPresent() else{throw HostError.denied("原件预览清理状态未保存")}
    }
    func retryPending(deadline:TimeInterval,maximumAttempts:Int=16,now:()->TimeInterval={ProcessInfo.processInfo.systemUptime},remove:(String)throws->Void)throws->(remaining:Set<String>,failed:Set<String>){
        guard deadline.isFinite,maximumAttempts>=0 else{throw HostError.invalid("原件预览清理重试参数无效")}
        var refs=try load(),failed=Set<String>()
        for ref in refs.sorted().prefix(maximumAttempts){
            guard now()<deadline else{break}
            do{try remove(ref);refs.remove(ref)}catch{failed.insert(ref)}
        }
        try store(refs)
        return(refs,failed)
    }
}
