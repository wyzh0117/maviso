import Foundation
import MavisoNative

/// Test-only credential backend. It intentionally has no file, Keychain, or
/// renderer interface and is constructed only by native acceptance harnesses.
public final class SessionMemoryCredentialStore:ModelCredentialStore {
    private var values:[String:Data]=[:]
    public init(){}
    private func key(_ connectionID:String,_ origin:String)->String{connectionID+"|"+origin}

    public func has(connectionID:String,origin:String)throws->Bool{values[key(connectionID,origin)] != nil}
    public func read(connectionID:String,origin:String)throws->String?{
        guard let data=values[key(connectionID,origin)] else{return nil}
        return String(data:data,encoding:.utf8)
    }
    public func set(_ secret:String,connectionID:String,origin:String)throws{
        guard !secret.isEmpty,secret.utf8.count<=16_384,!secret.contains("\n"),!secret.contains("\r") else{throw HostError.invalid("密钥不能为空，且不能包含换行")}
        var data=Data(secret.utf8)
        if var prior=values.updateValue(data,forKey:key(connectionID,origin)){prior.resetBytes(in:0..<prior.count)}
        data.resetBytes(in:0..<data.count)
    }
    public func delete(connectionID:String,origin:String)throws{wipe(key(connectionID,origin))}
    public func clear(){for item in Array(values.keys){wipe(item)}}
    private func wipe(_ item:String){if var data=values.removeValue(forKey:item){data.resetBytes(in:0..<data.count)}}
    deinit{clear()}
}
