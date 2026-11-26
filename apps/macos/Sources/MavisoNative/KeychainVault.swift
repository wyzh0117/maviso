import Foundation
import Dispatch
import Security
import Darwin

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

private final class KeychainCompletion<Value:Sendable>:@unchecked Sendable {
    private let lock=NSLock(),continuation:CheckedContinuation<Value,Error>
    private var completed=false
    init(_ continuation:CheckedContinuation<Value,Error>){self.continuation=continuation}
    func finish(_ result:Result<Value,Error>){
        lock.lock();let shouldResume = !completed;completed = true;lock.unlock()
        if shouldResume{continuation.resume(with:result)}
    }
}

enum KeychainOperationQueue {
    private static let queue=DispatchQueue(label:"app.maviso.keychain")
    static func run<T:Sendable>(_ operation:@escaping @Sendable ()throws->T,timeout:TimeInterval=8)async throws->T{
        try await withCheckedThrowingContinuation{continuation in
            let completion=KeychainCompletion<T>(continuation)
            queue.async{
                do{completion.finish(.success(try operation()))}
                catch{completion.finish(.failure(error))}
            }
            DispatchQueue.global().asyncAfter(deadline:.now()+timeout){
                completion.finish(.failure(HostError.unavailable("系统钥匙串响应超时；请确认 Mac 已解锁后重试。")))
            }
        }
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
    public convenience init(service:String="app.maviso.model-credentials"){self.init(service:service,backend:SystemKeychainItemBackend())}
    init(service:String,backend:any KeychainItemBackend){self.service=service;self.backend=backend}
    private static func query(_ service:String,_ id:String,_ origin:String)->[String:Any]{[kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:service,kSecAttrAccount as String:id+"|"+origin]}
    public func has(connectionID:String,origin:String)async throws->Bool{
        let service=self.service,backend=self.backend
        return try await KeychainOperationQueue.run{
            let status=backend.copyMatching(Self.query(service,connectionID,origin),result:nil)
            if status==errSecItemNotFound{return false}
            guard status==errSecSuccess else{throw HostError.unavailable("系统钥匙串当前无法检查凭据状态（\(status)）")}
            return true
        }
    }
    public func read(connectionID:String,origin:String)async throws->String?{
        let service=self.service,backend=self.backend
        return try await KeychainOperationQueue.run{
            var q=Self.query(service,connectionID,origin);q[kSecReturnData as String]=true;q[kSecMatchLimit as String]=kSecMatchLimitOne
            var item:CFTypeRef?;let status=backend.copyMatching(q,result:&item)
            if status==errSecItemNotFound{return nil}
            guard status==errSecSuccess,let data=item as? Data,let value=String(data:data,encoding:.utf8) else{throw HostError.unavailable("系统钥匙串当前无法读取凭据（\(status)）")}
            return value
        }
    }
    public func set(_ secret:String,connectionID:String,origin:String)async throws{
        guard !secret.isEmpty,secret.utf8.count<=16_384,!secret.contains("\n"),!secret.contains("\r") else{throw HostError.invalid("密钥不能为空，且不能包含换行")}
        let service=self.service,backend=self.backend,data=Data(secret.utf8)
        try await KeychainOperationQueue.run{
            let q=Self.query(service,connectionID,origin)
            var status=backend.update(q,attributes:[kSecValueData as String:data])
            if status==errSecItemNotFound{var insert=q;insert[kSecValueData as String]=data;insert[kSecAttrAccessible as String]=kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;status=backend.add(insert)}
            guard status==errSecSuccess else{throw HostError.unavailable("系统钥匙串未能保存凭据（\(status)）")}
        }
    }
    public func delete(connectionID:String,origin:String)async throws{
        let service=self.service,backend=self.backend
        try await KeychainOperationQueue.run{
            let status=backend.delete(Self.query(service,connectionID,origin))
            guard status==errSecSuccess || status==errSecItemNotFound else{throw HostError.unavailable("系统钥匙串未能删除凭据（\(status)）")}
        }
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
