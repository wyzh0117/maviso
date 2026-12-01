import Foundation
import Dispatch
import Security
import Darwin
import os

public protocol ModelCredentialStore:AnyObject {
    func has(connectionID:String,origin:String)async throws->Bool
    func read(connectionID:String,origin:String)async throws->String?
    func set(_ secret:String,connectionID:String,origin:String)async throws
    func delete(connectionID:String,origin:String)async throws
}

protocol KeychainItemBackend:Sendable {
    func copyMatching(_ query:[String:Any],result:UnsafeMutablePointer<CFTypeRef?>?)->OSStatus
    func update(_ query:[String:Any],attributes:[String:Any])->OSStatus
    func add(_ query:[String:Any])->OSStatus
    func delete(_ query:[String:Any])->OSStatus
}

/// A watchdog expiry, not an asserted cause. The previous wording told the user
/// to unlock the Mac, but a locked screen is only one way Security can stall.
struct KeychainOperationTimeout:Error,LocalizedError,Equatable {
    let activity:String
    /// A write is different from a read: the abandoned `SecItemUpdate` is still
    /// inside Security and may land later, so the message must not promise that
    /// nothing was written.
    var isMutation:Bool=false
    var errorDescription:String?{
        isMutation
            ? "系统钥匙串\(activity)响应超时；本次写入未能确认结果，迟到的回执不会被采用，请稍后重新确认密钥状态。"
            : "系统钥匙串\(activity)响应超时；本次操作已放弃，没有返回任何结果，请稍后重试。"
    }
}

struct KeychainQueueDiagnostics:Sendable,Equatable {
    var submitted=0,started=0,completed=0,abandoned=0,lateDropped=0,rejected=0,retiredQueues=0,queuedTimeouts=0,liveAbandoned=0,abandonedMutations=0
}

/// Sanitized diagnostics only: activity names and counters, never a service,
/// account, origin or secret.
enum KeychainRecoveryLog {
    private static let logger=Logger(subsystem:"app.maviso.Maviso",category:"keychain-recovery")
    static func abandoned(_ activity:String,_ counters:KeychainQueueDiagnostics){
        logger.error("keychain-abandoned activity=\(activity,privacy:.public) abandoned=\(counters.abandoned) live=\(counters.liveAbandoned) lateDropped=\(counters.lateDropped)")
    }
    static func refused(_ counters:KeychainQueueDiagnostics){
        logger.error("keychain-refused live=\(counters.liveAbandoned) rejected=\(counters.rejected) retired=\(counters.retiredQueues)")
    }
    static func recovered(_ counters:KeychainQueueDiagnostics){
        logger.notice("keychain-recovered abandoned=\(counters.abandoned) lateDropped=\(counters.lateDropped) completed=\(counters.completed)")
    }
}

/// Runs one blocking Security call at a time. `DispatchQueue.async` cannot cancel
/// an already blocked `SecItem*` call, so a watchdog timeout abandons the running
/// call and retires the queue generation it occupies: the next operation runs on a
/// fresh serial queue instead of waiting behind a Security call that may never
/// return. Retired generations are bounded; past the cap new operations fail fast
/// rather than start more blocked threads.
///
/// An abandoned generation is compromised, not merely rotated. Work still queued on
/// it is never started: letting it drain would put the retired queue back inside
/// Security after newer operations already ran, so an older queued `SecItemUpdate`
/// could land last and silently republish an older secret. Mutations also wait out
/// an abandoned write, because it cannot be cancelled either.
final class KeychainOperationQueue:@unchecked Sendable {
    static let shared=KeychainOperationQueue()
    static let defaultTimeout:TimeInterval=8
    fileprivate static let timerQueue=DispatchQueue(label:"app.maviso.keychain.timer")
    private let lock=NSLock()
    private let maximumAbandoned:Int
    private var serialQueue=DispatchQueue(label:"app.maviso.keychain")
    private var generation=0,liveAbandoned=0,abandonedMutations=0
    /// Generations abandoned with a call still inside Security. Queued work on one
    /// of them must not start, so it is dropped as a queued timeout instead.
    private var abandonedGenerations:Set<Int>=[]
    private var counters=KeychainQueueDiagnostics()
    init(maximumAbandonedGenerations:Int=2){maximumAbandoned=max(1,maximumAbandonedGenerations)}
    static func run<T:Sendable>(_ operation:@escaping @Sendable ()throws->T,timeout:TimeInterval=defaultTimeout)async throws->T{
        try await shared.perform(operation,activity:"凭据操作",timeout:timeout)
    }
    /// `isMutation` keeps update/add/delete ordering honest. A blocked abandoned write
    /// cannot be cancelled either, so a new write is refused while one is still in
    /// flight instead of racing it and possibly landing an older value last.
    func perform<T:Sendable>(_ operation:@escaping @Sendable ()throws->T,activity:String,isMutation:Bool=false,timeout:TimeInterval=defaultTimeout)async throws->T{
        try await withCheckedThrowingContinuation{continuation in
            lock.lock()
            counters.submitted+=1
            guard liveAbandoned<maximumAbandoned else{
                counters.rejected+=1
                let snapshot=counters
                lock.unlock()
                KeychainRecoveryLog.refused(snapshot)
                continuation.resume(throwing:HostError.unavailable("系统钥匙串仍有未返回的旧操作；本次请求未开始，请稍后重试。"))
                return
            }
            if isMutation,abandonedMutations>0{
                counters.rejected+=1
                let snapshot=counters
                lock.unlock()
                KeychainRecoveryLog.refused(snapshot)
                continuation.resume(throwing:HostError.unavailable("系统钥匙串仍有未返回的写入操作；本次写入未开始，请稍后重试。"))
                return
            }
            let submittedGeneration=generation,submittedQueue=serialQueue
            let attempt=KeychainOperationAttempt(continuation,owner:self,generation:submittedGeneration,activity:activity,isMutation:isMutation)
            lock.unlock()
            attempt.armTimer(timeout:timeout)
            submittedQueue.async{[self] in
                // A retired generation still drains its already-queued work, but only
                // while it is healthy: once it was abandoned, nothing queued on it may
                // call Security, and a call that already timed out never does either.
                guard attempt.beginExecution(mayStart:!isAbandoned(submittedGeneration)) else{
                    attempt.dropQueued()
                    return
                }
                do{attempt.complete(.success(try operation()))}catch{attempt.complete(.failure(error))}
            }
        }
    }
    private func isAbandoned(_ value:Int)->Bool{lock.lock();let abandoned=abandonedGenerations.contains(value);lock.unlock();return abandoned}
    func diagnostics()->KeychainQueueDiagnostics{lock.lock();let value=counters;lock.unlock();return value}
    fileprivate func startedRunning(){lock.lock();counters.started+=1;lock.unlock()}
    fileprivate func completedRunning(){lock.lock();counters.completed+=1;lock.unlock()}
    fileprivate func queuedTimeout(){lock.lock();counters.queuedTimeouts+=1;lock.unlock()}
    /// Called only when a watchdog already abandoned the call that just returned.
    /// The stale `Value` is dropped here and never resumed into the caller, so a
    /// late Security result cannot resolve or overwrite a newer operation.
    fileprivate func droppedLateResult(wasRunning:Bool,wasMutation:Bool){
        lock.lock()
        counters.lateDropped+=1
        if wasRunning{
            liveAbandoned=max(0,liveAbandoned-1);counters.liveAbandoned=liveAbandoned
            if wasMutation{abandonedMutations=max(0,abandonedMutations-1);counters.abandonedMutations=abandonedMutations}
        }
        let snapshot=counters
        lock.unlock()
        KeychainRecoveryLog.recovered(snapshot)
    }
    /// Every started call that expires is one blocked Security thread, so the live
    /// budget is charged even if its generation was already retired. The queue is
    /// rotated only for the generation that actually owned it.
    fileprivate func abandon(_ activity:String,generation used:Int,isMutation:Bool){
        lock.lock()
        counters.abandoned+=1
        liveAbandoned+=1;counters.liveAbandoned=liveAbandoned
        if isMutation{abandonedMutations+=1;counters.abandonedMutations=abandonedMutations}
        abandonedGenerations.insert(used)
        if used==generation{
            generation+=1
            serialQueue=DispatchQueue(label:"app.maviso.keychain."+String(generation))
            counters.retiredQueues+=1
        }
        let snapshot=counters
        lock.unlock()
        KeychainRecoveryLog.abandoned(activity,snapshot)
    }
}

private final class KeychainOperationAttempt<Value:Sendable>:@unchecked Sendable {
    private let lock=NSLock()
    private let owner:KeychainOperationQueue,generation:Int,activity:String,isMutation:Bool
    private var continuation:CheckedContinuation<Value,Error>?
    private var timer:DispatchSourceTimer?
    private var started=false,settled=false
    init(_ continuation:CheckedContinuation<Value,Error>,owner:KeychainOperationQueue,generation:Int,activity:String,isMutation:Bool){
        self.continuation=continuation;self.owner=owner;self.generation=generation;self.activity=activity;self.isMutation=isMutation
    }
    /// The watchdog is armed once per call and cancelled on completion, so a fast
    /// operation leaves no pending timer behind.
    func armTimer(timeout:TimeInterval){
        let source=DispatchSource.makeTimerSource(queue:KeychainOperationQueue.timerQueue)
        source.schedule(deadline:.now()+max(0.001,timeout),leeway:.milliseconds(10))
        source.setEventHandler{[weak self] in self?.expire()}
        lock.lock()
        if settled{lock.unlock();source.cancel();return}
        timer=source
        lock.unlock()
        source.resume()
    }
    /// A queued operation that already timed out must not touch Security at all
    /// when the retired generation eventually drains — and neither may work queued
    /// on a generation that a watchdog already abandoned.
    func beginExecution(mayStart:Bool)->Bool{
        lock.lock()
        if settled{lock.unlock();return false}
        // Work that will not run must not be counted as started; it never calls
        // Security and never charges the blocked-thread budget.
        guard mayStart else{lock.unlock();return false}
        started=true;owner.startedRunning()
        lock.unlock()
        return true
    }
    /// A queued attempt on an abandoned generation is retired without calling
    /// Security. The caller is told immediately instead of waiting out its own
    /// watchdog, and nothing is charged to the blocked-thread budget because no
    /// Security call was ever made.
    func dropQueued(){
        lock.lock()
        guard !settled else{lock.unlock();return}
        settled=true
        let source=timer,expired=continuation
        timer=nil;continuation=nil
        lock.unlock()
        source?.cancel()
        owner.queuedTimeout()
        expired?.resume(throwing:KeychainOperationTimeout(activity:activity,isMutation:isMutation))
    }
    /// A settled attempt is never resumed again, so `CheckedContinuation` is used at
    /// most once per call and a late or duplicate result simply disappears here.
    func complete(_ result:Result<Value,Error>){
        lock.lock()
        if settled{
            let late=started,mutation=isMutation
            lock.unlock()
            if late{owner.droppedLateResult(wasRunning:late,wasMutation:mutation)}
            return
        }
        settled=true
        let source=timer,finished=continuation
        timer=nil;continuation=nil
        lock.unlock()
        owner.completedRunning()
        source?.cancel()
        finished?.resume(with:result)
    }
    func expire(){
        lock.lock()
        guard !settled else{lock.unlock();return}
        settled=true
        let source=timer,expired=continuation,running=started
        timer=nil;continuation=nil
        lock.unlock()
        // A queued timeout never touched Security; only a started call leaves a
        // blocked thread behind and charges the abandoned budget.
        if running{owner.abandon(activity,generation:generation,isMutation:isMutation)}else{owner.queuedTimeout()}
        source?.cancel()
        expired?.resume(throwing:KeychainOperationTimeout(activity:activity,isMutation:isMutation))
    }
}

private struct SystemKeychainItemBackend:KeychainItemBackend {
    func copyMatching(_ query:[String:Any],result:UnsafeMutablePointer<CFTypeRef?>?)->OSStatus{SecItemCopyMatching(query as CFDictionary,result)}
    func update(_ query:[String:Any],attributes:[String:Any])->OSStatus{SecItemUpdate(query as CFDictionary,attributes as CFDictionary)}
    func add(_ query:[String:Any])->OSStatus{SecItemAdd(query as CFDictionary,nil)}
    func delete(_ query:[String:Any])->OSStatus{SecItemDelete(query as CFDictionary)}
}

public final class KeychainVault:ModelCredentialStore {
    private let service:String
    private let backend:any KeychainItemBackend
    private let executor:KeychainOperationQueue
    private let timeout:TimeInterval
    public convenience init(service:String="app.maviso.model-credentials"){self.init(service:service,backend:SystemKeychainItemBackend())}
    init(service:String,backend:any KeychainItemBackend,executor:KeychainOperationQueue = .shared,timeout:TimeInterval = KeychainOperationQueue.defaultTimeout){
        self.service=service;self.backend=backend;self.executor=executor;self.timeout=timeout
    }
    private static func query(_ service:String,_ id:String,_ origin:String)->[String:Any]{[kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:service,kSecAttrAccount as String:id+"|"+origin]}
    var operationDiagnostics:KeychainQueueDiagnostics{executor.diagnostics()}
    public func has(connectionID:String,origin:String)async throws->Bool{
        let service=self.service,backend=self.backend
        return try await executor.perform({
            let status=backend.copyMatching(Self.query(service,connectionID,origin),result:nil)
            if status==errSecItemNotFound{return false}
            guard status==errSecSuccess else{throw HostError.unavailable("系统钥匙串当前无法检查凭据状态（\(status)）")}
            return true
        },activity:"凭据状态检查",timeout:timeout)
    }
    public func read(connectionID:String,origin:String)async throws->String?{
        let service=self.service,backend=self.backend
        return try await executor.perform({
            var q=Self.query(service,connectionID,origin);q[kSecReturnData as String]=true;q[kSecMatchLimit as String]=kSecMatchLimitOne
            var item:CFTypeRef?;let status=backend.copyMatching(q,result:&item)
            if status==errSecItemNotFound{return nil}
            guard status==errSecSuccess,let data=item as? Data,let value=String(data:data,encoding:.utf8) else{throw HostError.unavailable("系统钥匙串当前无法读取凭据（\(status)）")}
            return value
        },activity:"凭据读取",timeout:timeout)
    }
    public func set(_ secret:String,connectionID:String,origin:String)async throws{
        guard !secret.isEmpty,secret.utf8.count<=16_384,!secret.contains("\n"),!secret.contains("\r") else{throw HostError.invalid("密钥不能为空，且不能包含换行")}
        let service=self.service,backend=self.backend,data=Data(secret.utf8)
        try await executor.perform({
            let q=Self.query(service,connectionID,origin)
            var status=backend.update(q,attributes:[kSecValueData as String:data])
            if status==errSecItemNotFound{var insert=q;insert[kSecValueData as String]=data;insert[kSecAttrAccessible as String]=kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;status=backend.add(insert)}
            guard status==errSecSuccess else{throw HostError.unavailable("系统钥匙串未能保存凭据（\(status)）")}
        },activity:"凭据保存",isMutation:true,timeout:timeout)
    }
    public func delete(connectionID:String,origin:String)async throws{
        let service=self.service,backend=self.backend
        try await executor.perform({
            let status=backend.delete(Self.query(service,connectionID,origin))
            guard status==errSecSuccess || status==errSecItemNotFound else{throw HostError.unavailable("系统钥匙串未能删除凭据（\(status)）")}
        },activity:"凭据删除",isMutation:true,timeout:timeout)
    }
}

public final class PublicModelStore {
    private static let capabilityKeys=["authentication","text","image","structuredOutput"]
    private static let capabilityStates:Set<String>=["unverified","verified","unsupported","failed"]
    private static let bindingKeys:Set<String>=["provider","protocol","baseURL","credentialOrigin","model","timeoutMs","maxOutputTokens","temperature","thinking"]
    private let file:URL
    private var storedCapabilities:[String:[String:Any]]=[:]
    public private(set) var connections:[[String:Any]]=[]
    public private(set) var defaultID:String?
    public init(directory:URL)throws{
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700]);file=directory.appendingPathComponent("models.json")
        if FileManager.default.fileExists(atPath:file.path){
            guard let data=try JSONSerialization.jsonObject(with:Data(contentsOf:file)) as? [String:Any],let list=data["connections"] as? [[String:Any]] else{throw HostError.invalid("模型配置文件损坏；原文件已保留")}
            connections=try list.map(ModelConfigurationPolicy.validate);defaultID=data["defaultId"] as? String
            if let id=defaultID,!connections.contains(where:{$0["id"] as? String==id}){defaultID=nil}
            let raw=data["capabilityReports"] as? [String:[String:Any]] ?? [:]
            for connection in connections{
                let id=connection["id"] as! String
                guard let entry=raw[id],let savedBinding=entry["binding"] as? [String:Any],
                      Self.sameCapabilityBinding(savedBinding,connection),
                      let report=Self.publicCapabilityReport(entry["report"],model:connection["model"] as! String) else{continue}
                storedCapabilities[id]=["binding":Self.binding(connection),"report":report]
            }
        }
    }
    public func connection(_ id:String)throws->[String:Any]{guard let c=connections.first(where:{$0["id"] as? String==id}) else{throw HostError.invalid("模型连接不存在")};return c}
    private static func binding(_ connection:[String:Any])->[String:Any]{connection.filter{bindingKeys.contains($0.key)}}
    static func sameCapabilityBinding(_ first:[String:Any],_ second:[String:Any])->Bool{
        NSDictionary(dictionary:binding(first)).isEqual(to:binding(second))
    }
    private static func publicCapabilityReport(_ value:Any?,model:String)->[String:Any]?{
        guard let raw=value as? [String:Any],raw["model"] as? String==model,
              let date=raw["checkedAt"] as? String,date.utf8.count==24 else{return nil}
        let iso=ISO8601DateFormatter();iso.formatOptions=[.withInternetDateTime,.withFractionalSeconds]
        guard let checked=iso.date(from:date),iso.string(from:checked)==date else{return nil}
        var report:[String:Any]=["model":model,"checkedAt":date]
        for key in capabilityKeys{
            guard let item=raw[key] as? [String:Any],let status=item["status"] as? String,capabilityStates.contains(status) else{return nil}
            report[key]=["status":status]
        }
        return report
    }
    var capabilityReports:[String:[String:Any]]{storedCapabilities.compactMapValues{$0["report"] as? [String:Any]}}
    func recordCapabilityReport(_ value:Any?,for id:String)throws{
        let configuration=try connection(id)
        guard let report=Self.publicCapabilityReport(value,model:configuration["model"] as! String) else{throw HostError.invalid("模型能力检查回执格式无效")}
        var next=storedCapabilities;next[id]=["binding":Self.binding(configuration),"report":report]
        try persist(connections,defaultID:defaultID,reports:next);storedCapabilities=next
    }
    func invalidateCapabilityReport(for id:String)throws{
        var next=storedCapabilities;guard next.removeValue(forKey:id) != nil else{return}
        try persist(connections,defaultID:defaultID,reports:next);storedCapabilities=next
    }
    public func save(_ input:[String:Any],setDefault:Bool,credentialChanged:Bool=false)throws{
        let value=try ModelConfigurationPolicy.validate(input),id=value["id"] as! String
        var list=connections,reports=storedCapabilities
        if let previous=try? connection(id),credentialChanged || !Self.sameCapabilityBinding(previous,value){reports.removeValue(forKey:id)}
        list.removeAll{$0["id"] as? String==id};list.append(value)
        let defaultID=setDefault || self.defaultID==nil ? id:self.defaultID
        try persist(list,defaultID:defaultID,reports:reports);connections=list;self.defaultID=defaultID;storedCapabilities=reports
    }
    public func delete(_ id:String)throws{
        let list=connections.filter{$0["id"] as? String != id},next=defaultID==id ? list.first?["id"] as? String:defaultID
        var reports=storedCapabilities;reports.removeValue(forKey:id)
        try persist(list,defaultID:next,reports:reports);connections=list;defaultID=next;storedCapabilities=reports
    }
    private func persist(_ list:[[String:Any]],defaultID:String?,reports:[String:[String:Any]])throws{
        var object:[String:Any]=["connections":list];if let defaultID{object["defaultId"]=defaultID}
        if !reports.isEmpty{object["capabilityReports"]=reports}
        let data=try JSONSerialization.data(withJSONObject:object,options:[.prettyPrinted,.sortedKeys]),staging=file.deletingLastPathComponent().appendingPathComponent(".models-"+UUID().uuidString+".tmp")
        var committed=false;defer{if !committed{try? FileManager.default.removeItem(at:staging)}}
        try data.write(to:staging,options:.atomic)
        try FileManager.default.setAttributes([.posixPermissions:0o600],ofItemAtPath:staging.path)
        guard rename(staging.path,file.path)==0 else{throw NSError(domain:NSPOSIXErrorDomain,code:Int(errno))}
        committed=true
    }
}
