import Foundation
import Darwin

public enum MavisoLaunchMode:Equatable {
    case production
    case isolatedAcceptance(root:URL,autoClose:Bool,closeLastWindow:Bool,slowWorkerShutdown:Bool)

    public static func parse(arguments:[String])throws->MavisoLaunchMode{
        let values=Array(arguments.dropFirst())
        let rootFlag="--maviso-isolated-acceptance-root",closeFlag="--maviso-isolated-acceptance-autoclose",lastWindowFlag="--maviso-isolated-acceptance-close-last-window",slowWorkerFlag="--maviso-isolated-acceptance-slow-worker-shutdown"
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
    private var values:[String:String]=[:]
    public init(){}
    private func key(_ id:String,_ origin:String)->String{id+"\u{0}"+origin}
    public func has(connectionID:String,origin:String)throws->Bool{values[key(connectionID,origin)] != nil}
    public func read(connectionID:String,origin:String)throws->String?{values[key(connectionID,origin)]}
    public func set(_ secret:String,connectionID:String,origin:String)throws{
        guard !secret.isEmpty,secret.utf8.count<=16_384,!secret.contains("\n"),!secret.contains("\r") else{throw HostError.invalid("密钥不能为空，且不能包含换行")}
        values[key(connectionID,origin)]=secret
    }
    public func delete(connectionID:String,origin:String)throws{values.removeValue(forKey:key(connectionID,origin))}
    public func clear(){values.removeAll(keepingCapacity:false)}
}

public final class IsolatedAcceptanceSession {
    private let token:String
    private let fileManager=FileManager.default
    public let root:URL,applicationRoot:URL,home:URL,temporaryDirectory:URL,workerHome:URL,workerTemporaryDirectory:URL
    private let slowWorkerShutdown:Bool
    private let temporaryParent:URL
    public let credentials=MemoryModelCredentialStore()
    private let ownerMarker:URL,readyMarker:URL
    public private(set) var didClean=false

    private init(root:URL,temporaryParent:URL,token:String,slowWorkerShutdown:Bool){
        self.root=root;self.temporaryParent=temporaryParent;self.token=token
        self.slowWorkerShutdown=slowWorkerShutdown
        applicationRoot=root.appendingPathComponent("ApplicationData",isDirectory:true)
        home=root.appendingPathComponent("Home",isDirectory:true)
        temporaryDirectory=root.appendingPathComponent("Temporary",isDirectory:true)
        workerHome=root.appendingPathComponent("WorkerHome",isDirectory:true)
        workerTemporaryDirectory=root.appendingPathComponent("WorkerTemporary",isDirectory:true)
        ownerMarker=root.appendingPathComponent(".maviso-isolated-owner")
        readyMarker=root.appendingPathComponent(".maviso-isolated-ready")
    }

    public static func create(at requestedRoot:URL,slowWorkerShutdown:Bool=false)throws->IsolatedAcceptanceSession{
        try create(at:requestedRoot,temporaryDirectory:URL(fileURLWithPath:NSTemporaryDirectory(),isDirectory:true),slowWorkerShutdown:slowWorkerShutdown)
    }

    static func create(at requestedRoot:URL,temporaryDirectory:URL,slowWorkerShutdown:Bool=false)throws->IsolatedAcceptanceSession{
        let fm=FileManager.default,rawRoot=requestedRoot.standardizedFileURL
        let canonicalTemp=temporaryDirectory.resolvingSymlinksInPath().standardizedFileURL
        let parent=rawRoot.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL
        let canonicalRoot=canonicalTemp.appendingPathComponent(rawRoot.lastPathComponent,isDirectory:true).standardizedFileURL
        guard rawRoot.isFileURL,rawRoot.path.hasPrefix("/"),rawRoot.path==requestedRoot.path,canonicalTemp.isFileURL else{throw HostError.denied("隔离验收目录必须是规范的绝对文件路径")}
        guard parent==canonicalTemp,(try? canonicalTemp.resourceValues(forKeys:[.isDirectoryKey]).isDirectory)==true else{throw HostError.denied("隔离验收目录必须是系统临时目录的直接子目录")}
        let prefix="Maviso-Isolated-Acceptance-",name=rawRoot.lastPathComponent
        guard name.hasPrefix(prefix),UUID(uuidString:String(name.dropFirst(prefix.count))) != nil else{throw HostError.denied("隔离验收目录名必须含有专用前缀和随机标识")}
        guard !fm.fileExists(atPath:rawRoot.path),(try? fm.destinationOfSymbolicLink(atPath:rawRoot.path))==nil else{throw HostError.denied("隔离验收拒绝已存在的目录或符号链接")}
        let session=IsolatedAcceptanceSession(root:canonicalRoot,temporaryParent:canonicalTemp,token:UUID().uuidString.lowercased(),slowWorkerShutdown:slowWorkerShutdown)
        try fm.createDirectory(at:canonicalRoot,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        do{
            for directory in [session.applicationRoot,session.home,session.temporaryDirectory,session.workerHome,session.workerTemporaryDirectory]{
                try fm.createDirectory(at:directory,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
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
