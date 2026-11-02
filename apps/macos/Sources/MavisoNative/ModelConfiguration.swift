import Foundation
import CoreFoundation

public enum ModelConfigurationPolicy {
    private static let fields:Set<String>=["id","name","provider","protocol","baseURL","model","credentialOrigin","timeoutMs","maxOutputTokens","temperature","thinking"]
    public static func validate(_ input:[String:Any])throws->[String:Any]{
        try validate(input,modelRequired:true)
    }
    /** Validates the public, unsaved fields needed for native model-catalog discovery.
     * Unlike `validate`, this intentionally permits an empty model ID and is never persisted. */
    public static func validateDraft(_ input:[String:Any])throws->[String:Any]{
        try validate(input,modelRequired:false)
    }
    private static func validate(_ input:[String:Any],modelRequired:Bool)throws->[String:Any]{
        guard Set(input.keys).isSubset(of:fields),let id=input["id"] as? String,id.range(of:"^[A-Za-z0-9_-]{1,100}$",options:.regularExpression) != nil,
              let name=input["name"] as? String,!name.trimmingCharacters(in:.whitespaces).isEmpty,name.count<=128,
              let provider=input["provider"] as? String,["deepseek","openai-compatible"].contains(provider),input["protocol"] as? String=="openai",
              let base=input["baseURL"] as? String,var url=URLComponents(string:base),url.scheme=="https",let host=url.host,!host.isEmpty,
              url.user==nil,url.password==nil,url.query==nil,url.fragment==nil,
              let model=input["model"] as? String,(!modelRequired || !model.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty),model.count<=256,!model.contains("\n"),!model.contains("\r"),
              let timeout=integer(input["timeoutMs"]),(1...300_000).contains(timeout),let tokens=integer(input["maxOutputTokens"]),(1...32_768).contains(tokens) else{throw HostError.invalid("请核对模型配置；只支持 HTTPS，超时 1–300000 ms，输出 1–32768 tokens")}
        url.host=host.lowercased()
        if url.port==443{url.port=nil}
        var originComponents=url;originComponents.path="";let origin=originComponents.string!
        while url.path.hasSuffix("/"){url.path.removeLast()}
        if provider=="deepseek" && (origin != "https://api.deepseek.com" || !["","/v1"].contains(url.path)){throw HostError.invalid("DeepSeek 连接必须使用官方 https://api.deepseek.com 地址")}
        if let raw=input["temperature"]{guard let temperature=raw as? NSNumber,CFGetTypeID(temperature) != CFBooleanGetTypeID(),temperature.doubleValue.isFinite,(0...2).contains(temperature.doubleValue) else{throw HostError.invalid("温度必须在 0–2 之间")}}
        if let raw=input["thinking"]{guard let thinking=raw as? String,["enabled","disabled"].contains(thinking) else{throw HostError.invalid("思考参数无效")}}
        var output=input;output["baseURL"]=url.string!;output["credentialOrigin"]=origin;output["model"]=model.trimmingCharacters(in:.whitespacesAndNewlines)
        return output
    }
    private static func integer(_ value:Any?)->Int?{guard let n=value as? NSNumber,CFGetTypeID(n) != CFBooleanGetTypeID(),n.doubleValue.isFinite,n.doubleValue.rounded()==n.doubleValue else{return nil};return n.intValue}
}

public struct JSONLineDecoder {
    public let limit:Int
    private var buffer=Data()
    public init(limit:Int=24*1024*1024){self.limit=limit}
    public mutating func append(_ data:Data)throws->[[String:Any]]{
        buffer.append(data);var output:[[String:Any]]=[]
        while let newline=buffer.firstIndex(of:10){
            let line=buffer.prefix(upTo:newline)
            guard line.count<=limit,!line.isEmpty,let object=try JSONSerialization.jsonObject(with:Data(line)) as? [String:Any] else{throw HostError.invalid("Invalid worker JSON line")}
            output.append(object);buffer.removeSubrange(...newline)
        }
        guard buffer.count<=limit else{throw HostError.invalid("Worker message exceeds 24 MiB")}
        return output
    }
}
