import Foundation
import Darwin
import CryptoKit

public enum MavisoLaunchMode:Equatable {
    case production
    case isolatedAcceptance(root:URL,autoClose:Bool,closeLastWindow:Bool,slowWorkerShutdown:Bool)
    case isolatedDocumentAcceptance(root:URL)

    public static func parse(arguments:[String])throws->MavisoLaunchMode{
        let values=Array(arguments.dropFirst())
        let rootFlag="--maviso-isolated-acceptance-root",closeFlag="--maviso-isolated-acceptance-autoclose",lastWindowFlag="--maviso-isolated-acceptance-close-last-window",slowWorkerFlag="--maviso-isolated-acceptance-slow-worker-shutdown"
        let documentRootFlag="--maviso-isolated-document-acceptance-root"
        let documentRoots=values.indices.filter{values[$0]==documentRootFlag}
        guard documentRoots.count<=1,documentRoots.isEmpty || !values.contains(where:{$0.hasPrefix("--maviso-isolated-acceptance-") || ($0.hasPrefix("--maviso-isolated-document-acceptance-") && $0 != documentRootFlag)}) else{throw HostError.invalid("文档验收启动参数重复或冲突")}
        if let index=documentRoots.first{
            guard index+1<values.count else{throw HostError.invalid("文档验收启动缺少私有临时目录")}
            let raw=values[index+1],path=URL(fileURLWithPath:raw,isDirectory:true)
            guard raw.hasPrefix("/"),!raw.contains("\0"),path.standardizedFileURL.path==raw else{throw HostError.invalid("文档验收目录必须是规范的绝对路径")}
            let extras=values.enumerated().filter{$0.offset != index && $0.offset != index+1}.map(\.element)
            guard extras.count<=1,extras.allSatisfy({$0.hasPrefix("--maviso-update-health-root=") && $0.dropFirst("--maviso-update-health-root=".count).hasPrefix("/")}) else{throw HostError.invalid("文档验收只接受隔离目录和更新健康标记参数")}
            return .isolatedDocumentAcceptance(root:path)
        }
        guard !values.contains(where:{$0.hasPrefix("--maviso-isolated-document-acceptance-")}) else{throw HostError.invalid("不支持此文档隔离验收启动参数")}
        guard !values.contains(where:{value in value.hasPrefix("--maviso-isolated-acceptance-") && value != rootFlag && value != closeFlag && value != lastWindowFlag && value != slowWorkerFlag}) else{throw HostError.invalid("不支持此隔离验收启动参数")}
        let roots=values.indices.filter{values[$0]==rootFlag},closes=values.indices.filter{values[$0]==closeFlag},lastWindowCloses=values.indices.filter{values[$0]==lastWindowFlag},slowWorkers=values.indices.filter{values[$0]==slowWorkerFlag}
        guard roots.count<=1,closes.count<=1,lastWindowCloses.count<=1,slowWorkers.count<=1,closes.isEmpty || lastWindowCloses.isEmpty,slowWorkers.isEmpty || (closes.isEmpty && lastWindowCloses.count==1) else{throw HostError.invalid("隔离验收启动参数重复或冲突")}
        guard let index=roots.first else{
            guard closes.isEmpty,lastWindowCloses.isEmpty,slowWorkers.isEmpty else{throw HostError.invalid("自动退出参数只能用于隔离验收启动")}
            return .production
        }
        guard index+1<values.count else{throw HostError.invalid("隔离验收启动缺少临时数据目录")}
        let raw=values[index+1]
        guard raw.hasPrefix("/"),!raw.contains("\0") else{throw HostError.invalid("隔离验收目录必须是绝对路径")}
        let path=URL(fileURLWithPath:raw,isDirectory:true)
        guard path.standardizedFileURL.path==raw else{throw HostError.invalid("隔离验收目录不能包含相对路径片段")}
        return .isolatedAcceptance(root:path,autoClose:!closes.isEmpty,closeLastWindow:!lastWindowCloses.isEmpty,slowWorkerShutdown:!slowWorkers.isEmpty)
    }
}

public struct IsolatedAcceptanceTerminationState:Equatable {
    public private(set) var workerStopResult:Bool?
    public init(){workerStopResult=nil}
    @discardableResult public mutating func finishWorkerStop(stopped:Bool)->Bool{
        guard workerStopResult==nil else{return false}
        workerStopResult=stopped;return true
    }
    public var mayTerminateImmediately:Bool{workerStopResult != nil}
    public var mayDeleteOwnedSession:Bool{workerStopResult==true}
}

public protocol ThemePreferenceStore:AnyObject {
    func loadTheme()->String?
    func saveTheme(_ value:String)
    func loadDismissedRecoveryRefs()->[String]
    func addDismissedRecoveryRefs(_ refs:[String])throws
    func removeDismissedRecoveryRefs(_ refs:[String])throws
}

enum RecoveryDismissedRefs {
    static let maximumCount=512
    static func validated(_ refs:[String])throws->[String]{
        guard refs.count<=maximumCount else{throw HostError.invalid("Too many dismissed recovery references")}
        var unique=Set<String>()
        for ref in refs{unique.insert(try validated(ref))}
        return unique.sorted()
    }
    static func validated(_ ref:String)throws->String{
        guard let uuid=UUID(uuidString:ref),uuid.uuidString.lowercased()==ref else{throw HostError.invalid("Invalid recovery reference")}
        return ref
    }
    static func stored(_ value:Any?)->[String]{
        guard let refs=value as? [String] else{return []}
        return (try? validated(refs)) ?? []
    }
    static func adding(_ additions:[String],to refs:[String])throws->[String]{
        let current=try validated(refs),batch=try validated(additions)
        let merged=Set(current).union(batch)
        guard merged.count<=maximumCount else{throw HostError.invalid("Too many dismissed recovery references")}
        return merged.sorted()
    }
    static func removing(_ removals:[String],from refs:[String])throws->[String]{
        let current=try validated(refs),batch=Set(try validated(removals))
        return current.filter{!batch.contains($0)}
    }
}

public final class StandardThemePreferences:ThemePreferenceStore {
    private let userDefaults:UserDefaults
    private let dismissedRecoveryRefsKey="maviso.recovery.dismissedRefs"
    public init(userDefaults:UserDefaults = .standard){self.userDefaults=userDefaults}
    public func loadTheme()->String?{userDefaults.string(forKey:"maviso.theme")}
    public func saveTheme(_ value:String){userDefaults.set(value,forKey:"maviso.theme")}
    public func loadDismissedRecoveryRefs()->[String]{RecoveryDismissedRefs.stored(userDefaults.array(forKey:dismissedRecoveryRefsKey))}
    public func addDismissedRecoveryRefs(_ refs:[String])throws{userDefaults.set(try RecoveryDismissedRefs.adding(refs,to:loadDismissedRecoveryRefs()),forKey:dismissedRecoveryRefsKey)}
    public func removeDismissedRecoveryRefs(_ refs:[String])throws{userDefaults.set(try RecoveryDismissedRefs.removing(refs,from:loadDismissedRecoveryRefs()),forKey:dismissedRecoveryRefsKey)}
}

public final class VolatileThemePreferences:ThemePreferenceStore {
    public private(set) var theme:String?
    private var dismissedRecoveryRefs:[String]=[]
    public init(){}
    public func loadTheme()->String?{theme}
    public func saveTheme(_ value:String){theme=value}
    public func loadDismissedRecoveryRefs()->[String]{dismissedRecoveryRefs}
    public func addDismissedRecoveryRefs(_ refs:[String])throws{dismissedRecoveryRefs=try RecoveryDismissedRefs.adding(refs,to:dismissedRecoveryRefs)}
    public func removeDismissedRecoveryRefs(_ refs:[String])throws{dismissedRecoveryRefs=try RecoveryDismissedRefs.removing(refs,from:dismissedRecoveryRefs)}
}

public final class MemoryModelCredentialStore:ModelCredentialStore {
    private let lock=NSLock()
    private var values:[String:String]=[:]
    public init(){}
    private func key(_ id:String,_ origin:String)->String{id+"\u{0}"+origin}
    private func synchronized<T>(_ body:()throws->T)rethrows->T{lock.lock();defer{lock.unlock()};return try body()}
    public func has(connectionID:String,origin:String)async throws->Bool{synchronized{values[key(connectionID,origin)] != nil}}
    public func read(connectionID:String,origin:String)async throws->String?{synchronized{values[key(connectionID,origin)]}}
    public func set(_ secret:String,connectionID:String,origin:String)async throws{
        guard !secret.isEmpty,secret.utf8.count<=16_384,!secret.contains("\n"),!secret.contains("\r") else{throw HostError.invalid("密钥不能为空，且不能包含换行")}
        synchronized{values[key(connectionID,origin)]=secret}
    }
    public func delete(connectionID:String,origin:String)async throws{synchronized{_ = values.removeValue(forKey:key(connectionID,origin))}}
    public func clear(){synchronized{values.removeAll(keepingCapacity:false)}}
}

public final class IsolatedAcceptanceSession {
    private static let syntheticHTMLData=Data("<!doctype html><html><head><meta charset=\"utf-8\"><title>Maviso 隔离文档验收</title></head><body><h1>本地文档验收</h1><p>这是本次隔离验收生成的合成文档。</p><img src=\"synthetic-image.png\" alt=\"合成图片\"></body></html>".utf8)
    private static let syntheticImageData=Data(base64Encoded:"iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAG0lEQVR4nGOQq7jz/9M+r/8wmgGZA6IZCKoAALZHK1EtLf3rAAAAAElFTkSuQmCC")!
    static let syntheticDOCXFixtureDigests=[
        "A04-no-title-complex.docx":"4ff927ede50ce1f32076eba108adbc062fc9b3c74e4800c78524156108be3eaa",
        "A04-unknown-extension.docx":"64ea0ad1f86dc55f91630b923bd78b53eef49493e370a345927483827cf91093",
        "A05-complex.docx":"aa3561ac98ced1a3662cfad456291289c8f4aa135f7e86d78edb8da1f458e4b1"
    ]
    private static let maxSyntheticDOCXBytes:Int64=32*1024*1024
    private let token:String
    private let fileManager=FileManager.default
    public let root:URL,applicationRoot:URL,home:URL,temporaryDirectory:URL,workerHome:URL,workerTemporaryDirectory:URL
    public let acceptsSyntheticDocuments:Bool
    public let syntheticDocumentsRoot:URL,outputRoot:URL,syntheticHTML:URL,syntheticImage:URL
    private let slowWorkerShutdown:Bool
    private let temporaryParent:URL
    public let credentials=MemoryModelCredentialStore()
    private let ownerMarker:URL,readyMarker:URL
    public private(set) var didClean=false

    private init(root:URL,temporaryParent:URL,token:String,slowWorkerShutdown:Bool,acceptsSyntheticDocuments:Bool){
        self.root=root;self.temporaryParent=temporaryParent;self.token=token
        self.slowWorkerShutdown=slowWorkerShutdown
        self.acceptsSyntheticDocuments=acceptsSyntheticDocuments
        applicationRoot=root.appendingPathComponent("ApplicationData",isDirectory:true)
        home=root.appendingPathComponent("Home",isDirectory:true)
        temporaryDirectory=root.appendingPathComponent("Temporary",isDirectory:true)
        workerHome=root.appendingPathComponent("WorkerHome",isDirectory:true)
        workerTemporaryDirectory=root.appendingPathComponent("WorkerTemporary",isDirectory:true)
        syntheticDocumentsRoot=root.appendingPathComponent("SyntheticDocuments",isDirectory:true)
        outputRoot=root.appendingPathComponent("Output",isDirectory:true)
        syntheticHTML=syntheticDocumentsRoot.appendingPathComponent("synthetic-document.html")
        syntheticImage=syntheticDocumentsRoot.appendingPathComponent("synthetic-image.png")
        ownerMarker=root.appendingPathComponent(".maviso-isolated-owner")
        readyMarker=root.appendingPathComponent(".maviso-isolated-ready")
    }

    public static func create(at requestedRoot:URL,slowWorkerShutdown:Bool=false)throws->IsolatedAcceptanceSession{
        try create(at:requestedRoot,temporaryDirectory:URL(fileURLWithPath:NSTemporaryDirectory(),isDirectory:true),slowWorkerShutdown:slowWorkerShutdown)
    }
    public static func createForDocumentAcceptance(at requestedRoot:URL)throws->IsolatedAcceptanceSession{
        try create(at:requestedRoot,temporaryDirectory:URL(fileURLWithPath:NSTemporaryDirectory(),isDirectory:true),acceptsSyntheticDocuments:true)
    }

    static func create(at requestedRoot:URL,temporaryDirectory:URL,slowWorkerShutdown:Bool=false)throws->IsolatedAcceptanceSession{
        try create(at:requestedRoot,temporaryDirectory:temporaryDirectory,slowWorkerShutdown:slowWorkerShutdown,acceptsSyntheticDocuments:false)
    }

    static func create(at requestedRoot:URL,temporaryDirectory:URL,slowWorkerShutdown:Bool=false,acceptsSyntheticDocuments:Bool)throws->IsolatedAcceptanceSession{
        let fm=FileManager.default,rawRoot=requestedRoot.standardizedFileURL
        let canonicalTemp=temporaryDirectory.resolvingSymlinksInPath().standardizedFileURL
        let parent=rawRoot.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL
        let canonicalRoot=canonicalTemp.appendingPathComponent(rawRoot.lastPathComponent,isDirectory:true).standardizedFileURL
        guard rawRoot.isFileURL,rawRoot.path.hasPrefix("/"),rawRoot.path==requestedRoot.path,canonicalTemp.isFileURL else{throw HostError.denied("隔离验收目录必须是规范的绝对文件路径")}
        guard parent==canonicalTemp,(try? canonicalTemp.resourceValues(forKeys:[.isDirectoryKey]).isDirectory)==true else{throw HostError.denied("隔离验收目录必须是系统临时目录的直接子目录")}
        let prefix="Maviso-Isolated-Acceptance-",name=rawRoot.lastPathComponent
        guard name.hasPrefix(prefix),UUID(uuidString:String(name.dropFirst(prefix.count))) != nil else{throw HostError.denied("隔离验收目录名必须含有专用前缀和随机标识")}
        guard !fm.fileExists(atPath:rawRoot.path),(try? fm.destinationOfSymbolicLink(atPath:rawRoot.path))==nil else{throw HostError.denied("隔离验收拒绝已存在的目录或符号链接")}
        let session=IsolatedAcceptanceSession(root:canonicalRoot,temporaryParent:canonicalTemp,token:UUID().uuidString.lowercased(),slowWorkerShutdown:slowWorkerShutdown,acceptsSyntheticDocuments:acceptsSyntheticDocuments)
        try fm.createDirectory(at:canonicalRoot,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        do{
            for directory in [session.applicationRoot,session.home,session.temporaryDirectory,session.workerHome,session.workerTemporaryDirectory]{
                try fm.createDirectory(at:directory,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
            }
            if acceptsSyntheticDocuments{
                for directory in [session.syntheticDocumentsRoot,session.outputRoot]{try fm.createDirectory(at:directory,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])}
                for (url,data) in [(session.syntheticHTML,Self.syntheticHTMLData),(session.syntheticImage,Self.syntheticImageData)]{try data.write(to:url,options:.atomic);try fm.setAttributes([.posixPermissions:0o600],ofItemAtPath:url.path)}
            }
            try Data(session.token.utf8).write(to:session.ownerMarker,options:.atomic)
            try fm.setAttributes([.posixPermissions:0o600],ofItemAtPath:session.ownerMarker.path)
            return session
        }catch{try? fm.removeItem(at:canonicalRoot);throw error}
    }

    public var workerEnvironment:[String:String]{
        var value=["HOME":workerHome.path,"CFFIXED_USER_HOME":workerHome.path,"TMPDIR":workerTemporaryDirectory.path]
        if slowWorkerShutdown{value["MAVISO_ISOLATED_TEST_SLOW_WORKER_SHUTDOWN"]="1"}
        return value
    }
    public var processEnvironment:[String:String]{["HOME":home.path,"CFFIXED_USER_HOME":home.path,"TMPDIR":temporaryDirectory.path]}
    public func acceptsDocumentInput(_ url:URL,outputFiles:Set<String>)->Bool{
        canonicalDocumentInput(url,outputFiles:outputFiles) != nil
    }
    public func canonicalDocumentInput(_ url:URL,outputFiles:Set<String>)->URL?{
        guard acceptsSyntheticDocuments,let canonical=Self.canonicalRegularFile(url) else{return nil}
        if canonical.path==syntheticHTML.path{return canonical}
        if canonical.deletingLastPathComponent().path==syntheticDocumentsRoot.path,
           Self.syntheticDOCXFixtureDigests[canonical.lastPathComponent] != nil,
           Self.matchesPinnedSyntheticDOCX(canonical){return canonical}
        return canonical.deletingLastPathComponent().path==outputRoot.path && canonical.pathExtension.lowercased()=="html" && outputFiles.contains(canonical.path) ? canonical:nil
    }
    public func canonicalImageInput(_ url:URL)->URL?{
        guard acceptsSyntheticDocuments,let canonical=Self.canonicalRegularFile(url),canonical.path==syntheticImage.path else{return nil}
        return canonical
    }
    public func acceptsImageInput(_ url:URL)->Bool{canonicalImageInput(url) != nil}
    public func acceptsOutputTarget(_ url:URL,outputFiles:Set<String>)->Bool{
        canonicalOutputTarget(url,outputFiles:outputFiles) != nil
    }
    public func canonicalOutputTarget(_ url:URL,outputFiles:Set<String>)->URL?{
        guard acceptsSyntheticDocuments,url.isFileURL,url.pathExtension.lowercased()=="html",
              Self.systemAliasPath(url.path,canonical:url.standardizedFileURL.path),
              Self.systemAliasPath(url.deletingLastPathComponent().path,canonical:outputRoot.path),
              outputRoot.resolvingSymlinksInPath().standardizedFileURL.path==outputRoot.path else{return nil}
        let canonical=outputRoot.appendingPathComponent(url.lastPathComponent)
        var info=stat()
        if lstat(url.path,&info)==0{
            guard info.st_mode & mode_t(S_IFMT)==mode_t(S_IFREG),outputFiles.contains(canonical.path),Self.canonicalRegularFile(url)?.path==canonical.path else{return nil}
        }else{
            guard errno==ENOENT else{return nil}
        }
        return canonical
    }
    public func outputResourceFiles(from snapshot:[String:Any])throws->Set<String>{
        guard acceptsSyntheticDocuments else{throw HostError.denied("文档隔离验收资源授权不可用")}
        var paths=Set<String>()
        func include(_ value:Any?)throws{
            guard let value,!(value is NSNull) else{return}
            guard let relative=value as? String,!relative.contains("\\"),!relative.contains("\0") else{throw HostError.denied("隔离验收资源路径无效")}
            let parts=relative.split(separator:"/",omittingEmptySubsequences:false)
            guard parts.count==2,parts[1].range(of:#"^[a-f0-9]{64}\.(html|png)$"#,options:.regularExpression) != nil,
                  (parts[0]=="sources" && parts[1].hasSuffix(".html") || parts[0]=="assets" && parts[1].hasSuffix(".png")) else{throw HostError.denied("隔离验收只允许本次合成 HTML 与 PNG 资源")}
            paths.insert(outputRoot.appendingPathComponent(relative).path)
        }
        for key in ["originals","sources"]{
            if let items=snapshot[key] as? [[String:Any]]{for item in items{try include(item["relativePath"])}}
            else if let value=snapshot[key],!(value is NSNull){throw HostError.denied("隔离验收资源清单无效")}
        }
        if let items=snapshot["media"] as? [[String:Any]]{for item in items{try include(item["relativePath"]);try include(item["posterPath"])}}
        else if let value=snapshot["media"],!(value is NSNull){throw HostError.denied("隔离验收媒体清单无效")}
        return paths
    }
    public func resourcesAreSafe(in directory:URL,allowedOutputFiles:Set<String>=[])->Bool{
        guard acceptsSyntheticDocuments,[syntheticDocumentsRoot.path,outputRoot.path].contains(directory.path),
              directory.resolvingSymlinksInPath().standardizedFileURL.path==directory.path,
              (try? directory.resourceValues(forKeys:[.isDirectoryKey]).isDirectory)==true else{return false}
        if directory.path==syntheticDocumentsRoot.path{
            guard let items=try? FileManager.default.contentsOfDirectory(at:directory,includingPropertiesForKeys:[.isSymbolicLinkKey,.isRegularFileKey],options:[]) else{return false}
            let required=Set([syntheticHTML.lastPathComponent,syntheticImage.lastPathComponent]),names=Set(items.map(\.lastPathComponent))
            guard required.isSubset(of:names),names.count==items.count,
                  items.allSatisfy({required.contains($0.lastPathComponent) || canonicalDocumentInput($0,outputFiles:[]) != nil}) else{return false}
            guard (try? Data(contentsOf:syntheticHTML))==Self.syntheticHTMLData,(try? Data(contentsOf:syntheticImage))==Self.syntheticImageData else{return false}
        }
        var pending=[directory],visited=0
        while let current=pending.popLast(){
            guard let items=try? FileManager.default.contentsOfDirectory(at:current,includingPropertiesForKeys:[.isDirectoryKey,.isSymbolicLinkKey,.isRegularFileKey],options:[]) else{return false}
            for item in items{
                let expected=current.appendingPathComponent(item.lastPathComponent).standardizedFileURL.path
                visited+=1;guard visited<=10_000,item.resolvingSymlinksInPath().standardizedFileURL.path==expected,
                    let values=try? item.resourceValues(forKeys:[.isDirectoryKey,.isSymbolicLinkKey,.isRegularFileKey]),values.isSymbolicLink != true else{return false}
                if values.isDirectory==true{
                    guard directory.path==syntheticDocumentsRoot.path || allowedOutputFiles.contains(where:{$0.hasPrefix(expected+"/")}) else{return false}
                    pending.append(item)
                }else if values.isRegularFile==true{
                    guard directory.path==syntheticDocumentsRoot.path || allowedOutputFiles.contains(expected) else{return false}
                }else{return false}
            }
        }
        return true
    }
    private static func canonicalRegularFile(_ url:URL)->URL?{
        let canonicalPath=url.standardizedFileURL.path
        guard url.isFileURL,systemAliasPath(url.path,canonical:canonicalPath),url.resolvingSymlinksInPath().standardizedFileURL.path==canonicalPath else{return nil}
        var info=stat();guard lstat(url.path,&info)==0,info.st_mode & mode_t(S_IFMT)==mode_t(S_IFREG) else{return nil}
        return URL(fileURLWithPath:canonicalPath)
    }
    private static func matchesPinnedSyntheticDOCX(_ url:URL)->Bool{
        guard let expected=syntheticDOCXFixtureDigests[url.lastPathComponent],
              let attributes=try? FileManager.default.attributesOfItem(atPath:url.path),
              let size=(attributes[.size] as? NSNumber)?.int64Value,size>0,size<=maxSyntheticDOCXBytes,
              let data=try? Data(contentsOf:url,options:.mappedIfSafe) else{return false}
        return SHA256.hash(data:data).map{String(format:"%02x",$0)}.joined()==expected
    }
    private static func systemAliasPath(_ path:String,canonical:String)->Bool{
        if path==canonical{return true}
        for (privatePrefix,shortPrefix) in [("/private/tmp/","/tmp/"),("/private/var/","/var/")]{
            if canonical.hasPrefix(privatePrefix),path==shortPrefix+canonical.dropFirst(privatePrefix.count){return true}
            if canonical.hasPrefix(shortPrefix),path==privatePrefix+canonical.dropFirst(shortPrefix.count){return true}
        }
        return false
    }
    public var ownerMarkerExists:Bool{
        guard let attributes=try? fileManager.attributesOfItem(atPath:ownerMarker.path),attributes[.type] as? FileAttributeType == .typeRegular,
              let data=try? Data(contentsOf:ownerMarker),let text=String(data:data,encoding:.utf8) else{return false}
        return text==token
    }

    public func applyProcessEnvironment()throws{
        for (key,value) in processEnvironment where setenv(key,value,1) != 0{throw HostError.unavailable("无法设置隔离验收进程环境")}
    }

    public func markReady()throws{
        guard !didClean,ownerMarkerExists else{throw HostError.denied("隔离验收目录所有权验证失败")}
        try Data((token+"\n").utf8).write(to:readyMarker,options:.atomic)
        try fileManager.setAttributes([.posixPermissions:0o600],ofItemAtPath:readyMarker.path)
    }

    public func cleanup(workerStopped:Bool)->Bool{
        guard workerStopped,!didClean,ownerMarkerExists,
              root.resolvingSymlinksInPath().standardizedFileURL==root,
              root.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL==temporaryParent,
              let attributes=try? fileManager.attributesOfItem(atPath:root.path),attributes[.type] as? FileAttributeType == .typeDirectory else{return false}
        do{try fileManager.removeItem(at:root);didClean=true;credentials.clear();return true}catch{return false}
    }
}
