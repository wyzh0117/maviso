import Darwin
import AppKit
import Foundation

public struct MavisoUpdateStatus:Codable,Sendable {
    public let state:String
    public let message:String?
    public let version:String?
    public let build:String?
    public init(state:String,message:String?=nil,version:String?=nil,build:String?=nil){self.state=state;self.message=message;self.version=version;self.build=build}
}

public struct MavisoUpdateControlPaths:Sendable {
    public let root:URL
    public let status:URL
    public let health:URL
}

public enum MavisoUpdateControl {
    public static func create()throws->MavisoUpdateControlPaths {
        let base=FileManager.default.temporaryDirectory.resolvingSymlinksInPath().standardizedFileURL
        for _ in 0..<8 {
            let root=base.appendingPathComponent("MavisoUpdateControl-\(UUID().uuidString)",isDirectory:true)
            if mkdir(root.path,0o700)==0{return try paths(root)}
            if errno != EEXIST{throw MavisoUpdateError.install("无法创建更新控制目录")}
        }
        throw MavisoUpdateError.install("无法创建唯一更新控制目录")
    }
    public static func paths(_ root:URL)throws->MavisoUpdateControlPaths {
        let requested=root.standardizedFileURL
        let base=FileManager.default.temporaryDirectory.resolvingSymlinksInPath().standardizedFileURL
        var info=stat()
        guard requested.deletingLastPathComponent()==base,requested.lastPathComponent.hasPrefix("MavisoUpdateControl-"),
              lstat(requested.path,&info)==0,info.st_mode & mode_t(S_IFMT)==mode_t(S_IFDIR),info.st_uid==getuid(),info.st_mode & 0o077==0 else{throw MavisoUpdateError.invalid("更新控制目录不受信")}
        return MavisoUpdateControlPaths(root:requested,status:requested.appendingPathComponent("state.json"),health:requested.appendingPathComponent("health.ok"))
    }
    public static func confirmStartup(root:URL)->Bool {
        guard let paths=try? paths(root) else{return false}
        let directory=open(paths.root.path,O_RDONLY|O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW)
        guard directory>=0 else{return false};defer{close(directory)}
        let marker=openat(directory,"health.ok",O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC|O_NOFOLLOW,0o600)
        guard marker>=0 else{return false};defer{close(marker)}
        let data=Data("MAVISO_READY\n".utf8)
        let written=data.withUnsafeBytes{Darwin.write(marker,$0.baseAddress!,$0.count)}
        return written==data.count && fsync(marker)==0
    }
    public static func healthReady(root:URL)->Bool {
        guard let paths=try? paths(root) else{return false}
        let directory=open(paths.root.path,O_RDONLY|O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW)
        guard directory>=0 else{return false};defer{close(directory)}
        let marker=openat(directory,"health.ok",O_RDONLY|O_CLOEXEC|O_NOFOLLOW)
        guard marker>=0 else{return false};defer{close(marker)}
        var info=stat();guard fstat(marker,&info)==0,info.st_mode & mode_t(S_IFMT)==mode_t(S_IFREG),info.st_uid==getuid(),info.st_size==13 else{return false}
        var bytes=[UInt8](repeating:0,count:13);let count=Darwin.read(marker,&bytes,bytes.count)
        return count==bytes.count && Data(bytes)==Data("MAVISO_READY\n".utf8)
    }
    public static func remove(_ root:URL){guard let validated=try? paths(root).root else{return};try? FileManager.default.removeItem(at:validated)}
}

public enum MavisoAtomicBundleSwap {
    public static func exchange(_ current:URL,with staged:URL,expectedCurrent:MavisoFileIdentity?=nil,expectedCurrentParent:MavisoFileIdentity?=nil,expectedStaged:MavisoFileIdentity?=nil)throws {
        guard current.lastPathComponent=="Maviso.app",staged.lastPathComponent=="Maviso.app" else{throw MavisoUpdateError.invalid("应用交换路径无效")}
        let currentParent=current.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL
        let stageParent=staged.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL
        let currentFD=open(currentParent.path,O_RDONLY|O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW)
        guard currentFD>=0 else{throw MavisoUpdateError.invalid("安装目录已变化")};defer{close(currentFD)}
        let stageFD=open(stageParent.path,O_RDONLY|O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW)
        guard stageFD>=0 else{throw MavisoUpdateError.invalid("更新暂存目录已变化")};defer{close(stageFD)}
        var a=stat(),b=stat(),currentInfo=stat(),stagedInfo=stat()
        guard fstat(currentFD,&a)==0,fstat(stageFD,&b)==0,a.st_dev==b.st_dev,
              fstatat(currentFD,current.lastPathComponent,&currentInfo,AT_SYMLINK_NOFOLLOW)==0,currentInfo.st_mode & mode_t(S_IFMT)==mode_t(S_IFDIR),
              fstatat(stageFD,staged.lastPathComponent,&stagedInfo,AT_SYMLINK_NOFOLLOW)==0,stagedInfo.st_mode & mode_t(S_IFMT)==mode_t(S_IFDIR) else{throw MavisoUpdateError.install("应用交换路径或卷身份无效")}
        if let expectedCurrent,UInt64(currentInfo.st_dev) != expectedCurrent.device || UInt64(currentInfo.st_ino) != expectedCurrent.inode{throw MavisoUpdateError.invalid("当前应用目录在交换前发生变化")}
        if let expectedCurrentParent,UInt64(a.st_dev) != expectedCurrentParent.device || UInt64(a.st_ino) != expectedCurrentParent.inode{throw MavisoUpdateError.invalid("安装目录在交换前发生变化")}
        if let expectedStaged,UInt64(stagedInfo.st_dev) != expectedStaged.device || UInt64(stagedInfo.st_ino) != expectedStaged.inode{throw MavisoUpdateError.invalid("更新包在交换前发生变化")}
        guard renameatx_np(currentFD,current.lastPathComponent,stageFD,staged.lastPathComponent,UInt32(RENAME_SWAP))==0 else{throw MavisoUpdateError.install("文件系统无法原子交换应用；原应用保持不变")}
    }
}

public final class MavisoUpdateLock {
    private let descriptor:Int32
    private init(_ descriptor:Int32){self.descriptor=descriptor}
    public static func acquire(currentBundleURL:URL)throws->MavisoUpdateLock {
        let parent=currentBundleURL.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL
        let parentFD=open(parent.path,O_RDONLY|O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW)
        guard parentFD>=0 else{throw MavisoUpdateError.invalid("安装目录不可锁定")};defer{close(parentFD)}
        let fd=openat(parentFD,".MavisoUpdate.lock",O_RDWR|O_CREAT|O_CLOEXEC|O_NOFOLLOW,0o600)
        guard fd>=0 else{throw MavisoUpdateError.install("无法创建应用更新锁")}
        var info=stat()
        guard fstat(fd,&info)==0,info.st_mode & mode_t(S_IFMT)==mode_t(S_IFREG),info.st_uid==getuid(),info.st_mode & 0o077==0 else{close(fd);throw MavisoUpdateError.invalid("应用更新锁不受信")}
        guard flock(fd,LOCK_EX|LOCK_NB)==0 else{close(fd);throw MavisoUpdateError.install("另一个应用更新事务正在运行")}
        return MavisoUpdateLock(fd)
    }
    deinit{_ = flock(descriptor,LOCK_UN);close(descriptor)}
}

public enum MavisoUpdateStatusFile {
    public static func read(from root:URL)->MavisoUpdateStatus? {
        guard let paths=try? MavisoUpdateControl.paths(root) else{return nil}
        let directory=open(paths.root.path,O_RDONLY|O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW)
        guard directory>=0 else{return nil};defer{close(directory)}
        let file=openat(directory,"state.json",O_RDONLY|O_CLOEXEC|O_NOFOLLOW)
        guard file>=0 else{return nil};defer{close(file)}
        var info=stat();guard fstat(file,&info)==0,info.st_mode & mode_t(S_IFMT)==mode_t(S_IFREG),info.st_uid==getuid(),info.st_size>0,info.st_size<=16*1024 else{return nil}
        var data=Data(count:Int(info.st_size)),offset=0
        do{try data.withUnsafeMutableBytes{raw in while offset<raw.count{let n=Darwin.read(file,raw.baseAddress!.advanced(by:offset),raw.count-offset);if n<0 && errno==EINTR{continue};guard n>0 else{throw MavisoUpdateError.invalid("更新状态读取失败")};offset+=n}}}catch{return nil}
        return try? JSONDecoder().decode(MavisoUpdateStatus.self,from:data)
    }
    public static func write(_ status:MavisoUpdateStatus,to root:URL)throws {
        let url=try MavisoUpdateControl.paths(root).status
        let data=try JSONEncoder().encode(status)
        try data.write(to:url,options:.atomic)
    }
}

public enum MavisoUpdateDecision:Equatable,Sendable {
    case cancel
    case install(deadline:UInt64)
}

enum MavisoUpdateDecisionRead:Equatable {
    case missing
    case decision(MavisoUpdateDecision)
    case invalid
}

public enum MavisoUpdateDecisionFile {
    private static let name="decision"
    private static let maxBytes=64
    private static let installWindow:TimeInterval=10

    public static func monotonicNow()->UInt64{mach_continuous_time()}
    public static func installDeadline()->UInt64{installDeadline(from:monotonicNow())}
    public static func installDeadline(from now:UInt64)->UInt64 {
        let window=installWindowTicks
        return now<=UInt64.max-window ? now+window:UInt64.max
    }

    static var installWindowTicks:UInt64 {
        var timebase=mach_timebase_info_data_t()
        mach_timebase_info(&timebase)
        let nanoseconds=installWindow*1_000_000_000
        return UInt64(nanoseconds*Double(timebase.denom)/Double(timebase.numer))
    }

    static func isFreshInstallDeadline(_ deadline:UInt64,now:UInt64)->Bool {
        deadline>now && deadline-now<=installWindowTicks
    }

    @discardableResult public static func publishCancel(to root:URL)throws->Bool {
        try publish(Data("cancel\n".utf8),to:root)
    }

    @discardableResult public static func publishInstall(deadline:UInt64,to root:URL)throws->Bool {
        try publish(Data("install \(deadline)\n".utf8),to:root)
    }

    static func read(from root:URL)->MavisoUpdateDecisionRead {
        guard let directory=try? openSecureDirectory(root) else{return .invalid}
        defer{close(directory)}
        let file=openat(directory,name,O_RDONLY|O_NONBLOCK|O_CLOEXEC|O_NOFOLLOW)
        if file<0{return errno==ENOENT ? .missing:.invalid}
        defer{close(file)}
        var info=stat()
        guard fstat(file,&info)==0,validRecordMetadata(type:info.st_mode & mode_t(S_IFMT),owner:info.st_uid,mode:info.st_mode,size:info.st_size,expectedOwner:getuid()) else{return .invalid}
        var bytes=[UInt8](repeating:0,count:Int(info.st_size)),offset=0
        let size=bytes.count
        while offset<size {
            let count=bytes.withUnsafeMutableBytes{raw in Darwin.read(file,raw.baseAddress!.advanced(by:offset),size-offset)}
            if count<0 && errno==EINTR{continue}
            guard count>0 else{return .invalid}
            offset+=count
        }
        var extra:UInt8=0
        guard Darwin.read(file,&extra,1)==0,let text=String(bytes:bytes,encoding:.ascii) else{return .invalid}
        if text=="cancel\n"{return .decision(.cancel)}
        guard text.hasPrefix("install "),text.hasSuffix("\n"),text.filter({$0=="\n"}).count==1 else{return .invalid}
        let digits=String(text.dropFirst("install ".count).dropLast())
        guard let deadline=UInt64(digits),String(deadline)==digits else{return .invalid}
        return .decision(.install(deadline:deadline))
    }

    static func rootIsAvailable(_ root:URL)->Bool {
        guard let directory=try? openSecureDirectory(root) else{return false}
        close(directory)
        return true
    }

    static func validRecordMetadata(type:mode_t,owner:uid_t,mode:mode_t,size:off_t,expectedOwner:uid_t)->Bool {
        validRecordOwner(type:type,owner:owner,mode:mode,expectedOwner:expectedOwner) && size>0 && size<=off_t(maxBytes)
    }

    private static func openSecureDirectory(_ root:URL)throws->Int32 {
        let paths=try MavisoUpdateControl.paths(root)
        let suffix=String(paths.root.lastPathComponent.dropFirst("MavisoUpdateControl-".count))
        guard paths.root==root.standardizedFileURL,root.isFileURL,
              paths.root.lastPathComponent.hasPrefix("MavisoUpdateControl-"),UUID(uuidString:suffix) != nil else{throw MavisoUpdateError.invalid("更新控制目录不受信")}
        let directory=open(paths.root.path,O_RDONLY|O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW)
        guard directory>=0 else{throw MavisoUpdateError.invalid("更新控制目录无法打开")}
        var info=stat()
        guard fstat(directory,&info)==0,info.st_mode & mode_t(S_IFMT)==mode_t(S_IFDIR),info.st_uid==getuid(),info.st_mode & 0o7777==0o700 else {
            close(directory)
            throw MavisoUpdateError.invalid("更新控制目录不受信")
        }
        return directory
    }

    private static func publish(_ data:Data,to root:URL)throws->Bool {
        guard data.count<=maxBytes else{throw MavisoUpdateError.invalid("更新决策记录过长")}
        let directory=try openSecureDirectory(root)
        defer{close(directory)}
        let temporary=".decision-\(UUID().uuidString).tmp"
        let file=openat(directory,temporary,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0o600)
        guard file>=0 else{throw MavisoUpdateError.install("无法建立更新决策记录")}
        var removeTemporary=true
        defer{close(file);if removeTemporary && unlinkat(directory,temporary,0)==0{_ = fsync(directory)}}
        var info=stat()
        guard fstat(file,&info)==0,validRecordOwner(type:info.st_mode & mode_t(S_IFMT),owner:info.st_uid,mode:info.st_mode,expectedOwner:getuid()) else{throw MavisoUpdateError.invalid("更新决策暂存文件不受信")}
        var offset=0
        let written=data.withUnsafeBytes{raw->Bool in
            while offset<raw.count {
                let count=Darwin.write(file,raw.baseAddress!.advanced(by:offset),raw.count-offset)
                if count<0 && errno==EINTR{continue}
                guard count>0 else{return false}
                offset+=count
            }
            return true
        }
        guard written,fsync(file)==0 else{throw MavisoUpdateError.install("无法安全保存更新决策")}
        var afterWrite=stat()
        guard fstat(file,&afterWrite)==0,validRecordMetadata(type:afterWrite.st_mode & mode_t(S_IFMT),owner:afterWrite.st_uid,mode:afterWrite.st_mode,size:afterWrite.st_size,expectedOwner:getuid()) else{throw MavisoUpdateError.invalid("更新决策记录不受信")}
        let published=linkat(directory,temporary,directory,name,0)==0
        if !published {
            guard errno==EEXIST,let expected=decision(forCanonicalData:data),read(from:root) == .decision(expected) else{throw MavisoUpdateError.install("更新决策冲突或发布失败")}
        }
        _=fsync(directory)
        if unlinkat(directory,temporary,0)==0{removeTemporary=false;_ = fsync(directory)}
        else if errno==ENOENT{removeTemporary=false}
        return true
    }

    private static func decision(forCanonicalData data:Data)->MavisoUpdateDecision? {
        guard let text=String(data:data,encoding:.ascii) else{return nil}
        if text=="cancel\n"{return .cancel}
        guard text.hasPrefix("install "),text.hasSuffix("\n") else{return nil}
        let digits=String(text.dropFirst("install ".count).dropLast())
        guard let deadline=UInt64(digits),String(deadline)==digits else{return nil}
        return .install(deadline:deadline)
    }

    private static func validRecordOwner(type:mode_t,owner:uid_t,mode:mode_t,expectedOwner:uid_t)->Bool {
        type==mode_t(S_IFREG) && owner==expectedOwner && mode & 0o7777==0o600
    }
}

public enum MavisoUpdateHelperRunner {
    @discardableResult
    public static func install(manifestURL:URL,currentBundleURL:URL,controlRoot:URL,parentPID:Int32,expectedTargetIdentity:MavisoUpdateTargetIdentity?=nil,isolatedDocumentRoot:URL?=nil,waitLimit:TimeInterval=180,healthLimit:TimeInterval=45)throws->MavisoUpdateStatus? {
        let control=try MavisoUpdateControl.paths(controlRoot)
        guard parentPID==0 || parentPID>1 else{throw MavisoUpdateError.invalid("更新助手的父进程无效")}
        let transactionLock=try MavisoUpdateLock.acquire(currentBundleURL:currentBundleURL)
        defer{withExtendedLifetime(transactionLock){}}
        let isolatedRoot=try isolatedDocumentRoot.map(validateIsolatedRoot)
        var update:MavisoVerifiedUpdate?
        var staged:URL?
        var stagedIdentity:MavisoFileIdentity?
        var exchanged=false
        do {
            let verified=try MavisoUpdatePackage.verifySnapshot(manifestURL:manifestURL,currentBundleURL:currentBundleURL,expectedTargetIdentity:expectedTargetIdentity)
            update=verified
            try MavisoUpdatePackage.prepareRollbackDirectory(currentBundleURL:currentBundleURL)
            try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"verifying",version:verified.manifest.version,build:verified.manifest.build),to:control.root)
            let candidate=try MavisoUpdatePackage.extractAndValidate(verified)
            staged=candidate
            let candidateIdentity=try MavisoUpdatePackage.bundleFileIdentity(at:candidate)
            stagedIdentity=candidateIdentity
            try? FileManager.default.removeItem(at:control.health)
            if parentPID>1 && getppid() != parentPID{throw MavisoUpdateError.install("应用在更新助手准备就绪前已退出")}
            try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"ready",version:verified.manifest.version,build:verified.manifest.build),to:control.root)
            if parentPID != 0 {
                switch try awaitInstallDecision(controlRoot:control.root,parentPID:parentPID) {
                case .cancel:
                    MavisoUpdatePackage.discard(verified)
                    let cancelled=MavisoUpdateStatus(state:"cancelled",version:verified.manifest.version,build:verified.manifest.build)
                    try MavisoUpdateStatusFile.write(cancelled,to:control.root)
                    waitForTerminalHandoff(controlRoot:control.root,stagingRoot:verified.stagingRoot,parentPID:parentPID)
                    return nil
                case .install:
                    try waitForInstallParentExit(parentPID:parentPID,limit:waitLimit)
                }
            }
            if let isolatedRoot{try requireIsolatedRootAbsent(isolatedRoot)}
            try MavisoUpdatePackage.validateExtractedCandidate(candidate,for:verified,expectedIdentity:candidateIdentity)
            guard noOtherMavisoProcess(at:currentBundleURL,except:0) else{throw MavisoUpdateError.install("仍有此应用的其它窗口在运行；原应用保持不变")}
            try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"installing",version:verified.manifest.version,build:verified.manifest.build),to:control.root)
            try MavisoUpdatePackage.requireCurrentTargetUnchanged(verified)
            try MavisoAtomicBundleSwap.exchange(currentBundleURL,with:candidate,expectedCurrent:MavisoFileIdentity(device:verified.targetIdentity.bundleDevice,inode:verified.targetIdentity.bundleInode),expectedCurrentParent:MavisoFileIdentity(device:verified.targetIdentity.parentDevice,inode:verified.targetIdentity.parentInode),expectedStaged:candidateIdentity)
            exchanged=true
            var arguments=["--maviso-update-health-root=\(control.root.path)"]
            if let isolatedRoot{arguments.append(contentsOf:["--maviso-isolated-document-acceptance-root",isolatedRoot.path])}
            try launchWithLaunchServices(currentBundleURL,arguments:arguments)
            let healthy=waitForHealth(control.root,limit:healthLimit)
            guard healthy else {
                guard terminateLaunchedMaviso(at:currentBundleURL,limit:8) else {
                    let recovery=automaticInstallRecoveryStatus(currentBundleURL:currentBundleURL,stagedBundleURL:candidate,version:verified.manifest.version,build:verified.manifest.build,oldBundleAtCurrent:false,detail:"新版本仍在运行；更新器未替换运行中的资源。")
                    try? MavisoUpdateStatusFile.write(recovery,to:control.root)
                    return recovery
                }
                let result=finishAutomaticInstallRollback(currentBundleURL:currentBundleURL,stagedBundleURL:candidate,controlRoot:control.root,version:verified.manifest.version,build:verified.manifest.build,isolated:isolatedRoot != nil,rolledBackMessage:isolatedRoot == nil ? "新版本未完成启动检查，已恢复旧版本。":"隔离验收版本未完成启动检查；旧应用已恢复并保持退出，避免访问真实用户资料。",reverseSwap:{
                    try MavisoAtomicBundleSwap.exchange(currentBundleURL,with:candidate,expectedCurrent:candidateIdentity,expectedCurrentParent:MavisoFileIdentity(device:verified.targetIdentity.parentDevice,inode:verified.targetIdentity.parentInode),expectedStaged:MavisoFileIdentity(device:verified.targetIdentity.bundleDevice,inode:verified.targetIdentity.bundleInode))
                    exchanged=false
                },relaunchRestored:{try launchWithLaunchServices(currentBundleURL,arguments:[])})
                guard result.state != "recoveryRequired" else{return result}
                MavisoUpdatePackage.discard(verified)
                return result
            }
            do{try MavisoUpdatePackage.savePreviousBundle(candidate,currentBundleURL:currentBundleURL)}catch{
                let reason=error.localizedDescription
                guard terminateLaunchedMaviso(at:currentBundleURL,limit:8) else{
                    let recovery=automaticInstallRecoveryStatus(currentBundleURL:currentBundleURL,stagedBundleURL:candidate,version:verified.manifest.version,build:verified.manifest.build,oldBundleAtCurrent:false,detail:"新版本运行正常，但旧版回退副本无法保存；更新器未替换运行中的资源。")
                    try? MavisoUpdateStatusFile.write(recovery,to:control.root)
                    return recovery
                }
                let result=finishAutomaticInstallRollback(currentBundleURL:currentBundleURL,stagedBundleURL:candidate,controlRoot:control.root,version:verified.manifest.version,build:verified.manifest.build,isolated:isolatedRoot != nil,rolledBackMessage:"更新无法安全保留回退副本（\(reason)）；旧版本已恢复。",reverseSwap:{
                    try MavisoAtomicBundleSwap.exchange(currentBundleURL,with:candidate,expectedCurrent:candidateIdentity,expectedCurrentParent:MavisoFileIdentity(device:verified.targetIdentity.parentDevice,inode:verified.targetIdentity.parentInode),expectedStaged:MavisoFileIdentity(device:verified.targetIdentity.bundleDevice,inode:verified.targetIdentity.bundleInode))
                    exchanged=false
                },relaunchRestored:{try launchWithLaunchServices(currentBundleURL,arguments:[])})
                guard result.state != "recoveryRequired" else{return result}
                MavisoUpdatePackage.discard(verified)
                return result
            }
            exchanged=false
            try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"succeeded",version:verified.manifest.version,build:verified.manifest.build),to:control.root)
            try? FileManager.default.removeItem(at:verified.stagingRoot)
            MavisoUpdateControl.remove(control.root)
        } catch {
            if exchanged,let update,let staged,let stagedIdentity {
                guard terminateLaunchedMaviso(at:currentBundleURL,limit:8) else {
                    let recovery=automaticInstallRecoveryStatus(currentBundleURL:currentBundleURL,stagedBundleURL:staged,version:update.manifest.version,build:update.manifest.build,oldBundleAtCurrent:false,detail:"更新应用仍在运行；更新器未交换运行中的资源。")
                    try? MavisoUpdateStatusFile.write(recovery,to:control.root)
                    return recovery
                }
                let result=finishAutomaticInstallRollback(currentBundleURL:currentBundleURL,stagedBundleURL:staged,controlRoot:control.root,version:update.manifest.version,build:update.manifest.build,isolated:isolatedRoot != nil,rolledBackMessage:isolatedRoot == nil ? "更新失败，旧版本已恢复。":"隔离验收更新失败；旧应用已恢复并保持退出，避免访问真实用户资料。",reverseSwap:{
                    try MavisoAtomicBundleSwap.exchange(currentBundleURL,with:staged,expectedCurrent:stagedIdentity,expectedCurrentParent:MavisoFileIdentity(device:update.targetIdentity.parentDevice,inode:update.targetIdentity.parentInode),expectedStaged:MavisoFileIdentity(device:update.targetIdentity.bundleDevice,inode:update.targetIdentity.bundleInode))
                    exchanged=false
                },relaunchRestored:{try launchWithLaunchServices(currentBundleURL,arguments:[])})
                guard result.state != "recoveryRequired" else{return result}
                MavisoUpdatePackage.discard(update)
                return result
            } else {
                if let update{MavisoUpdatePackage.discard(update)}
                let failed=MavisoUpdateStatus(state:"failed",message:error.localizedDescription)
                let statusWritten=(try? MavisoUpdateStatusFile.write(failed,to:control.root)) != nil
                if parentPID>1,statusWritten {
                    waitForTerminalHandoff(controlRoot:control.root,stagingRoot:update?.stagingRoot,parentPID:parentPID)
                } else if parentPID>1 && getppid() != parentPID {
                    if let update{try? FileManager.default.removeItem(at:update.stagingRoot)}
                    MavisoUpdateControl.remove(control.root)
                }
            }
            if exchanged{throw error}
            return nil
        }
        return nil
    }

    static func finishAutomaticInstallRollback(currentBundleURL:URL,stagedBundleURL:URL,controlRoot:URL,version:String,build:String,isolated:Bool,rolledBackMessage:String,reverseSwap:()throws->Void,relaunchRestored:()throws->Void)->MavisoUpdateStatus {
        do{try reverseSwap()}catch{
            let recovery=automaticInstallSwapRecoveryStatus(currentBundleURL:currentBundleURL,stagedBundleURL:stagedBundleURL,version:version,build:build,detail:error.localizedDescription)
            try? MavisoUpdateStatusFile.write(recovery,to:controlRoot)
            return recovery
        }
        if !isolated {
            do{try relaunchRestored()}catch{
                let recovery=automaticInstallRecoveryStatus(currentBundleURL:currentBundleURL,stagedBundleURL:stagedBundleURL,version:version,build:build,oldBundleAtCurrent:true,detail:"旧版本已恢复，但 macOS 未能重新打开它：\(error.localizedDescription)")
                try? MavisoUpdateStatusFile.write(recovery,to:controlRoot)
                return recovery
            }
        }
        let rolledBack=MavisoUpdateStatus(state:"rolledBack",message:rolledBackMessage,version:version,build:build)
        do{try MavisoUpdateStatusFile.write(rolledBack,to:controlRoot);return rolledBack}catch{
            let recovery=automaticInstallRecoveryStatus(currentBundleURL:currentBundleURL,stagedBundleURL:stagedBundleURL,version:version,build:build,oldBundleAtCurrent:true,detail:"旧版本已恢复，但更新状态无法保存：\(error.localizedDescription)")
            try? MavisoUpdateStatusFile.write(recovery,to:controlRoot)
            return recovery
        }
    }

    private static func automaticInstallRecoveryStatus(currentBundleURL:URL,stagedBundleURL:URL,version:String,build:String,oldBundleAtCurrent:Bool,detail:String)->MavisoUpdateStatus {
        let locations=oldBundleAtCurrent
            ? "旧版本已恢复到当前应用路径：\(currentBundleURL.path)；失败的新版本保留在候选路径：\(stagedBundleURL.path)。"
            : "当前应用路径仍是待恢复的新版本：\(currentBundleURL.path)；旧版本保留在候选路径：\(stagedBundleURL.path)。"
        return MavisoUpdateStatus(state:"recoveryRequired",message:"更新需要手动恢复。\(locations)两份应用包与更新控制目录均保留。\(detail)",version:version,build:build)
    }

    private static func automaticInstallSwapRecoveryStatus(currentBundleURL:URL,stagedBundleURL:URL,version:String,build:String,detail:String)->MavisoUpdateStatus {
        MavisoUpdateStatus(state:"recoveryRequired",message:"恢复旧版本时原子交换未能确认完成。更新器未清理当前应用路径：\(currentBundleURL.path) 或候选路径：\(stagedBundleURL.path)，并保留更新控制目录。请核验两条路径中的应用包后手动恢复。恢复错误：\(detail)",version:version,build:build)
    }

    public static func requireNoInstallRecovery(_ result:MavisoUpdateStatus?)throws {
        guard result?.state != "recoveryRequired" else{throw MavisoUpdateError.install("自动更新需要手动恢复")}
    }

    public static func rollback(currentBundleURL:URL,controlRoot:URL,parentPID:Int32,expectedTargetIdentity:MavisoUpdateTargetIdentity?=nil,isolatedDocumentRoot:URL?=nil,waitLimit:TimeInterval=180)throws->MavisoUpdateStatus? {
        guard parentPID>1 else{throw MavisoUpdateError.invalid("回退助手的父进程无效")}
        let control=try MavisoUpdateControl.paths(controlRoot)
        let transactionLock=try MavisoUpdateLock.acquire(currentBundleURL:currentBundleURL)
        defer{withExtendedLifetime(transactionLock){}}
        let info=try MavisoUpdatePackage.rollbackInfo(currentBundleURL:currentBundleURL)
        if let expectedTargetIdentity,expectedTargetIdentity != info.currentIdentity{throw MavisoUpdateError.invalid("当前应用目录在回退确认后发生变化")}
        let isolatedRoot=try isolatedDocumentRoot.map(validateIsolatedRoot)
        var exchanged=false
        do {
            try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"rollbackReady",version:info.version,build:info.build),to:control.root)
            try waitForParent(parentPID,controlRoot:control.root,limit:waitLimit)
            if let isolatedRoot{try requireIsolatedRootAbsent(isolatedRoot)}
            guard noOtherMavisoProcess(at:currentBundleURL,except:parentPID) else{throw MavisoUpdateError.install("仍有此应用的其它窗口在运行；原应用保持不变")}
            try MavisoUpdatePackage.requireTargetIdentity(info.currentIdentity,at:currentBundleURL)
            let currentBackupIdentity=try MavisoUpdatePackage.bundleFileIdentity(at:info.bundleURL)
            guard currentBackupIdentity==info.bundleIdentity else{throw MavisoUpdateError.invalid("回退包在退出等待期间发生变化")}
            let rechecked=try MavisoUpdatePackage.rollbackInfo(currentBundleURL:currentBundleURL)
            guard rechecked.currentIdentity==info.currentIdentity,rechecked.bundleIdentity==info.bundleIdentity,rechecked.version==info.version,rechecked.build==info.build else{throw MavisoUpdateError.invalid("回退包在退出等待期间发生变化")}
            try MavisoAtomicBundleSwap.exchange(currentBundleURL,with:info.bundleURL,expectedCurrent:MavisoFileIdentity(device:info.currentIdentity.bundleDevice,inode:info.currentIdentity.bundleInode),expectedCurrentParent:MavisoFileIdentity(device:info.currentIdentity.parentDevice,inode:info.currentIdentity.parentInode),expectedStaged:info.bundleIdentity);exchanged=true
            if isolatedRoot != nil {
                try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"rolledBack",message:"隔离回退已完成；旧版本保持退出，避免它访问真实用户资料。",version:info.version,build:info.build),to:control.root)
                return nil
            }
            try launchWithLaunchServices(currentBundleURL,arguments:[])
            let started=ProcessInfo.processInfo.systemUptime
            while ProcessInfo.processInfo.systemUptime-started<12 {
                let found=NSRunningApplication.runningApplications(withBundleIdentifier:"app.maviso.Maviso").contains{$0.bundleURL?.resolvingSymlinksInPath().standardizedFileURL==currentBundleURL.resolvingSymlinksInPath().standardizedFileURL}
                if found{try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"rolledBack",version:info.version,build:info.build),to:control.root);MavisoUpdateControl.remove(control.root);return nil}
                Thread.sleep(forTimeInterval:0.2)
            }
            throw MavisoUpdateError.install("回退版本没有通过 LaunchServices 启动检查")
        } catch {
            if exchanged {
                if terminateLaunchedMaviso(at:currentBundleURL,limit:8) {
                    let recovery=recordRollbackRecoveryIfReverseSwapFails(currentBundleURL:currentBundleURL,backupBundleURL:info.bundleURL,controlRoot:control.root,version:info.version,build:info.build){
                        try MavisoAtomicBundleSwap.exchange(currentBundleURL,with:info.bundleURL,expectedCurrent:info.bundleIdentity,expectedCurrentParent:MavisoFileIdentity(device:info.currentIdentity.parentDevice,inode:info.currentIdentity.parentInode),expectedStaged:MavisoFileIdentity(device:info.currentIdentity.bundleDevice,inode:info.currentIdentity.bundleInode))
                    }
                    if let recovery{return recovery}
                    exchanged=false
                    if isolatedRoot == nil{try? launchWithLaunchServices(currentBundleURL,arguments:[])}
                } else {
                    let recovery=MavisoUpdateStatus(state:"recoveryRequired",message:"回退后的应用仍在运行；保留的应用包：\(currentBundleURL.path)；另一份应用包：\(info.bundleURL.path)。未替换运行中的资源。",version:info.version,build:info.build)
                    try? MavisoUpdateStatusFile.write(recovery,to:control.root)
                    return recovery
                }
            }
            try? MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:exchanged ? "rollbackFailed":"failed",message:error.localizedDescription),to:control.root)
        }
        return nil
    }

    @discardableResult
    static func recordRollbackRecoveryIfReverseSwapFails(currentBundleURL:URL,backupBundleURL:URL,controlRoot:URL,version:String,build:String,reverseSwap:()throws->Void)->MavisoUpdateStatus?{
        do{try reverseSwap();return nil}catch{
            let message="回退后的应用未通过启动检查，无法恢复更新前的包。当前应用包：\(currentBundleURL.path)；另一份应用包：\(backupBundleURL.path)。两份应用包均保留。恢复错误：\(error.localizedDescription)"
            let recovery=MavisoUpdateStatus(state:"recoveryRequired",message:message,version:version,build:build)
            try? MavisoUpdateStatusFile.write(recovery,to:controlRoot)
            return recovery
        }
    }

    private static func processIsAlive(_ pid:Int32)->Bool {
        guard pid>1 else{return false};if kill(pid,0)==0{return true};return errno==EPERM
    }

    static func awaitInstallDecision(controlRoot:URL,parentPID:Int32,now:()->UInt64={MavisoUpdateDecisionFile.monotonicNow()},isDirectParent:(Int32)->Bool={getppid()==$0},pollInterval:TimeInterval=0.2)throws->MavisoUpdateDecision {
        while true {
            switch MavisoUpdateDecisionFile.read(from:controlRoot) {
            case .decision(.cancel):
                guard isDirectParent(parentPID),MavisoUpdateStatusFile.read(from:controlRoot)?.state=="ready" else{throw MavisoUpdateError.install("更新助手的父进程已退出")}
                return .cancel
            case .decision(.install(let deadline)):
                guard MavisoUpdateDecisionFile.isFreshInstallDeadline(deadline,now:now()),MavisoUpdateStatusFile.read(from:controlRoot)?.state=="ready" else{throw MavisoUpdateError.install("更新许可已过期或无效")}
                return .install(deadline:deadline)
            case .invalid:throw MavisoUpdateError.install("更新决策记录无效")
            case .missing:
                guard isDirectParent(parentPID) else{throw MavisoUpdateError.install("应用在选择更新操作前已退出")}
                Thread.sleep(forTimeInterval:pollInterval)
            }
        }
    }

    static func waitForInstallParentExit(parentPID:Int32,limit:TimeInterval,parentIsDirect:(Int32)->Bool={getppid()==$0},uptime:()->TimeInterval={ProcessInfo.processInfo.systemUptime},pollInterval:TimeInterval=0.2)throws {
        let started=uptime()
        while parentIsDirect(parentPID) {
            if uptime()-started>limit{throw MavisoUpdateError.install("应用未能正常退出，原应用保持不变")}
            Thread.sleep(forTimeInterval:pollInterval)
        }
    }

    static func waitForTerminalHandoff(controlRoot:URL,stagingRoot:URL?,parentPID:Int32,parentIsDirect:(Int32)->Bool={getppid()==$0},pollInterval:TimeInterval=0.2) {
        while MavisoUpdateDecisionFile.rootIsAvailable(controlRoot) {
            guard parentIsDirect(parentPID) else {
                if let stagingRoot{try? FileManager.default.removeItem(at:stagingRoot)}
                MavisoUpdateControl.remove(controlRoot)
                return
            }
            Thread.sleep(forTimeInterval:pollInterval)
        }
    }

    private static func waitForHealth(_ root:URL,limit:TimeInterval)->Bool {
        let deadline=ProcessInfo.processInfo.systemUptime+limit
        while ProcessInfo.processInfo.systemUptime<deadline {
            if MavisoUpdateControl.healthReady(root:root){return true};Thread.sleep(forTimeInterval:0.2)
        }
        return false
    }
    private static func terminateLaunchedMaviso(at app:URL,limit:TimeInterval)->Bool {
        let target=app.resolvingSymlinksInPath().standardizedFileURL
        let matches=NSRunningApplication.runningApplications(withBundleIdentifier:"app.maviso.Maviso").filter{$0.bundleURL?.resolvingSymlinksInPath().standardizedFileURL==target}
        for running in matches{running.terminate()}
        let deadline=ProcessInfo.processInfo.systemUptime+limit
        while ProcessInfo.processInfo.systemUptime<deadline {
            if matches.allSatisfy(\.isTerminated){return true}
            RunLoop.current.run(until:Date().addingTimeInterval(0.1))
        }
        return matches.allSatisfy(\.isTerminated)
    }
    private static func waitForParent(_ pid:Int32,controlRoot:URL,limit:TimeInterval)throws {
        let started=ProcessInfo.processInfo.systemUptime
        while processIsAlive(pid) {
            if MavisoUpdateStatusFile.read(from:controlRoot)?.state=="cancel"{throw MavisoUpdateError.install("用户取消了操作")}
            if ProcessInfo.processInfo.systemUptime-started>limit{throw MavisoUpdateError.install("应用未能正常退出，当前版本保持不变")}
            Thread.sleep(forTimeInterval:0.2)
        }
    }
    private static func noOtherMavisoProcess(at app:URL,except parentPID:Int32)->Bool {
        let target=app.resolvingSymlinksInPath().standardizedFileURL
        return !NSRunningApplication.runningApplications(withBundleIdentifier:"app.maviso.Maviso").contains{$0.processIdentifier != parentPID && $0.processIdentifier != ProcessInfo.processInfo.processIdentifier && $0.bundleURL?.resolvingSymlinksInPath().standardizedFileURL==target}
    }
    private static func launchWithLaunchServices(_ app:URL,arguments:[String])throws {
        let process=Process();process.executableURL=URL(fileURLWithPath:"/usr/bin/open");process.arguments=["-n",app.path,"--args"]+arguments
        process.standardOutput=FileHandle.nullDevice;process.standardError=FileHandle.nullDevice
        let environment=ProcessInfo.processInfo.environment;process.environment=environment.filter{["HOME","USER","LOGNAME","TMPDIR","LANG"].contains($0.key)}
        do{try process.run()}catch{throw MavisoUpdateError.install("macOS LaunchServices 拒绝启动应用")}
        let deadline=ProcessInfo.processInfo.systemUptime+15
        while process.isRunning && ProcessInfo.processInfo.systemUptime<deadline{Thread.sleep(forTimeInterval:0.1)}
        if process.isRunning{process.terminate();throw MavisoUpdateError.install("LaunchServices 启动请求超时")}
        guard process.terminationStatus==0 else{throw MavisoUpdateError.install("macOS LaunchServices 无法打开应用")}
    }
    static func validateIsolatedRoot(_ root:URL)throws->URL {
        let canonical=root.standardizedFileURL,base=FileManager.default.temporaryDirectory.resolvingSymlinksInPath().standardizedFileURL
        guard root.isFileURL,canonical.path==root.path,canonical.deletingLastPathComponent()==base,canonical.lastPathComponent.hasPrefix("Maviso-Isolated-Acceptance-"),UUID(uuidString:String(canonical.lastPathComponent.dropFirst("Maviso-Isolated-Acceptance-".count))) != nil else{throw MavisoUpdateError.invalid("隔离测试目录不受信")}
        var info=stat()
        if lstat(canonical.path,&info)==0 {
            guard info.st_mode & mode_t(S_IFMT)==mode_t(S_IFDIR),info.st_uid==getuid(),info.st_mode & 0o077==0 else{throw MavisoUpdateError.invalid("隔离测试目录不受信")}
        } else if errno != ENOENT {throw MavisoUpdateError.invalid("隔离测试目录无法验证")}
        return canonical
    }
    static func requireIsolatedRootAbsent(_ root:URL)throws {
        let canonical=try validateIsolatedRoot(root);var info=stat()
        guard lstat(canonical.path,&info) != 0,errno==ENOENT else{throw MavisoUpdateError.invalid("隔离会话未能清理；原应用保持不变")}
    }
}
