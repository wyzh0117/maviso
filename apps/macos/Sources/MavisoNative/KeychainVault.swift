import Foundation
import Security

public protocol ModelCredentialStore:AnyObject {
    func has(connectionID:String,origin:String)throws->Bool
    func read(connectionID:String,origin:String)throws->String?
    func set(_ secret:String,connectionID:String,origin:String)throws
    func delete(connectionID:String,origin:String)throws
}

protocol KeychainItemBackend {
    func copyMatching(_ query:[String:Any],result:UnsafeMutablePointer<CFTypeRef?>)->OSStatus
    func update(_ query:[String:Any],attributes:[String:Any])->OSStatus
    func add(_ query:[String:Any])->OSStatus
    func delete(_ query:[String:Any])->OSStatus
}

private struct SystemKeychainItemBackend:KeychainItemBackend {
    func copyMatching(_ query:[String:Any],result:UnsafeMutablePointer<CFTypeRef?>)->OSStatus{SecItemCopyMatching(query as CFDictionary,result)}
    func update(_ query:[String:Any],attributes:[String:Any])->OSStatus{SecItemUpdate(query as CFDictionary,attributes as CFDictionary)}
    func add(_ query:[String:Any])->OSStatus{SecItemAdd(query as CFDictionary,nil)}
    func delete(_ query:[String:Any])->OSStatus{SecItemDelete(query as CFDictionary)}
}

public final class KeychainVault:ModelCredentialStore {
    private let service:String
    private let backend:any KeychainItemBackend
    public convenience init(service:String="app.maviso.model-credentials"){self.init(service:service,backend:SystemKeychainItemBackend())}
    init(service:String,backend:any KeychainItemBackend){self.service=service;self.backend=backend}
    private func query(_ id:String,_ origin:String)->[String:Any]{[kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:service,kSecAttrAccount as String:id+"|"+origin]}
    public func has(connectionID:String,origin:String)throws->Bool{try read(connectionID:connectionID,origin:origin) != nil}
    public func read(connectionID:String,origin:String)throws->String?{
        var q=query(connectionID,origin);q[kSecReturnData as String]=true;q[kSecMatchLimit as String]=kSecMatchLimitOne
        var item:CFTypeRef?;let status=backend.copyMatching(q,result:&item)
        if status==errSecItemNotFound{return nil}
        guard status==errSecSuccess,let data=item as? Data,let value=String(data:data,encoding:.utf8) else{throw HostError.unavailable("系统钥匙串当前无法读取凭据（\(status)）")}
        return value
    }
    public func set(_ secret:String,connectionID:String,origin:String)throws{
        guard !secret.isEmpty,secret.utf8.count<=16_384,!secret.contains("\n"),!secret.contains("\r") else{throw HostError.invalid("密钥不能为空，且不能包含换行")}
        let q=query(connectionID,origin),data=Data(secret.utf8)
        var status=backend.update(q,attributes:[kSecValueData as String:data])
        if status==errSecItemNotFound{var insert=q;insert[kSecValueData as String]=data;insert[kSecAttrAccessible as String]=kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;status=backend.add(insert)}
        guard status==errSecSuccess else{throw HostError.unavailable("系统钥匙串未能保存凭据（\(status)）")}
    }
    public func delete(connectionID:String,origin:String)throws{
        let status=backend.delete(query(connectionID,origin))
        guard status==errSecSuccess || status==errSecItemNotFound else{throw HostError.unavailable("系统钥匙串未能删除凭据（\(status)）")}
    }
}

public final class PublicModelStore {
    private let file:URL
    public private(set) var connections:[[String:Any]]=[]
    public private(set) var defaultID:String?
    public init(directory:URL)throws{
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700]);file=directory.appendingPathComponent("models.json")
        if FileManager.default.fileExists(atPath:file.path){
            guard let data=try JSONSerialization.jsonObject(with:Data(contentsOf:file)) as? [String:Any],let list=data["connections"] as? [[String:Any]] else{throw HostError.invalid("模型配置文件损坏；原文件已保留")}
            connections=try list.map(ModelConfigurationPolicy.validate);defaultID=data["defaultId"] as? String
            if let id=defaultID,!connections.contains(where:{$0["id"] as? String==id}){defaultID=nil}
        }
    }
    public func connection(_ id:String)throws->[String:Any]{guard let c=connections.first(where:{$0["id"] as? String==id}) else{throw HostError.invalid("模型连接不存在")};return c}
    public func save(_ input:[String:Any],setDefault:Bool)throws{
        let value=try ModelConfigurationPolicy.validate(input),id=value["id"] as! String
        var list=connections;list.removeAll{$0["id"] as? String==id};list.append(value)
        let defaultID=setDefault || self.defaultID==nil ? id:self.defaultID
        try persist(list,defaultID:defaultID);connections=list;self.defaultID=defaultID
    }
    public func delete(_ id:String)throws{let list=connections.filter{$0["id"] as? String != id};let next=defaultID==id ? list.first?["id"] as? String:defaultID;try persist(list,defaultID:next);connections=list;defaultID=next}
    private func persist(_ list:[[String:Any]],defaultID:String?)throws{
        var object:[String:Any]=["connections":list];if let defaultID{object["defaultId"]=defaultID}
        let data=try JSONSerialization.data(withJSONObject:object,options:[.prettyPrinted,.sortedKeys]);try data.write(to:file,options:.atomic);try FileManager.default.setAttributes([.posixPermissions:0o600],ofItemAtPath:file.path)
    }
}
