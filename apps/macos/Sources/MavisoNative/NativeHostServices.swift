import AppKit
import CryptoKit

@MainActor public final class NativeHostServices {
    public weak var window:NSWindow?
    public var onEvent:((String,[String:Any])->Void)?
    public let assets:DocumentAssetRegistry
    public let grants=FileGrantRegistry()
    public let worker=WorkerConnection()
    private let dataRoot:URL,resources:URL,models:PublicModelStore,vault:KeychainVault
    private let acceptancePolicy:[String:Any]?
    private var acceptanceWorkerLaunched=false,acceptanceWorkerStopped=false
    private var initialization:Task<[String:Any],Error>?
    private var knownDocuments=Set<String>()
    private var unavailableDocuments=Set<String>(),discardedDocuments=Set<String>()
    private var saveTargets:[String:(url:URL,hash:String?)]=[:]
    private var panelBusy=false
    public var runtimeAvailable:Bool{
        FileManager.default.isExecutableFile(atPath:resources.appendingPathComponent("Runtime/node/bin/node").path) && FileManager.default.fileExists(atPath:resources.appendingPathComponent("Worker/worker.cjs").path)
    }
    public init(applicationRoot:URL?=nil,resourceRoot:URL?=nil,credentialService:String="app.maviso.model-credentials",acceptancePolicy:[String:Any]?=nil)throws{
        self.acceptancePolicy=acceptancePolicy;vault=KeychainVault(service:credentialService)
        let root=try applicationRoot ?? FileManager.default.url(for:.applicationSupportDirectory,in:.userDomainMask,appropriateFor:nil,create:true).appendingPathComponent("Maviso",isDirectory:true)
        dataRoot=root.appendingPathComponent("Documents",isDirectory:true);resources=resourceRoot ?? Bundle.main.resourceURL!
        try FileManager.default.createDirectory(at:dataRoot,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        assets=DocumentAssetRegistry(dataRoot:dataRoot);models=try PublicModelStore(directory:root)
        worker.onEvent={ [weak self] type,payload in self?.onEvent?(type,payload) }
        worker.onStop={ [weak self] in if self?.acceptancePolicy != nil && self?.acceptanceWorkerLaunched==true{self?.acceptanceWorkerStopped=true};self?.initialization=nil;self?.onEvent?("worker.stopped",["message":"本地任务已停止；恢复稿保留，当前编辑仍在窗口中。下一次操作将重新连接已有会话。"])}
    }
    public func initialize()async throws->[String:Any]{
        guard !acceptanceWorkerStopped else{throw HostError.denied("本次受限验收的任务进程已停止，禁止重新初始化并重置请求预算。") }
        if let initialization{return try await initialization.value}
        let task=Task<[String:Any],Error>{
            let runtime=resources.appendingPathComponent("Runtime")
            try worker.launch(node:runtime.appendingPathComponent("node/bin/node"),script:resources.appendingPathComponent("Worker/worker.cjs"))
            if acceptancePolicy != nil{acceptanceWorkerLaunched=true}
            let tools:[String:String]=["nodePath":runtime.appendingPathComponent("node/bin/node").path,"sofficePath":runtime.appendingPathComponent("bin/soffice").path,"ffmpegPath":runtime.appendingPathComponent("bin/ffmpeg").path,"ffprobePath":runtime.appendingPathComponent("bin/ffprobe").path,"ytDlpPath":runtime.appendingPathComponent("bin/yt-dlp").path,"pdfRendererPath":resources.appendingPathComponent("Helpers/MavisoRenderPDF").path]
            var params:[String:Any]=["dataRoot":dataRoot.path,"tools":tools];if let acceptancePolicy{params["acceptancePolicy"]=acceptancePolicy}
            guard let result=try await worker.request("initialize",params:params) as? [String:Any] else{throw HostError.invalid("本地任务初始化响应无效")}
            // A worker process restart is not an application restart. Rehydrate only
            // previously opened native session IDs, never arbitrary renderer refs.
            // This does not replace the live UI draft or restore authority from disk.
            unavailableDocuments.removeAll()
            for ref in knownDocuments.sorted(){
                do{
                    _=try await worker.request("document.recover",params:["documentRef":ref])
                    guard let privateRoot=try await worker.request("document.root",params:["documentRef":ref]) as? [String:String],let path=privateRoot["root"] else{throw HostError.invalid("恢复文档会话无效")}
                    try assets.register(documentRef:ref,root:URL(fileURLWithPath:path))
                }catch{
                    // An individual corrupt recovery is not a dead worker. Preserve
                    // the live draft, fail that document explicitly, recover others.
                    guard worker.isRunning else{throw error}
                    if knownDocuments.contains(ref){unavailableDocuments.insert(ref);assets.unregister(documentRef:ref);onEvent?("document.recoveryFailed",["documentRef":ref,"message":"此文档的恢复文件不可用；当前编辑内容仍保留。请保留窗口，修复恢复文件后重试，不会把旧稿替换进当前编辑。"])}
                }
            }
            return result
        }
        initialization=task
        do{return try await task.value}catch{initialization=nil;worker.stop();throw error}
    }
    private func call(_ method:String,_ params:[String:Any])async throws->Any{
        _=try await initialize()
        if let ref=params["documentRef"] as? String{
            guard !discardedDocuments.contains(ref) || method=="document.discardRecovery" else{throw HostError.denied("此恢复稿已明确丢弃，旧会话不再可用")}
            if unavailableDocuments.contains(ref) && method != "document.recover" && method != "document.discardRecovery"{throw WorkerFailure(code:"document_recovery_unavailable",message:"此文档会话未能恢复；当前编辑仍保留，本次操作没有成功保存。")}
        }
        return try await worker.request(method,params:params)
    }
    private func string(_ params:[String:Any],_ name:String)throws->String{guard let value=params[name] as? String,!value.isEmpty,value.count<=512 else{throw HostError.invalid("缺少或无效的参数："+name)};return value}
    private func register(_ value:Any)async throws->[String:Any]{
        guard let result=value as? [String:Any],let ref=result["documentRef"] as? String,let privateRoot=try await worker.request("document.root",params:["documentRef":ref]) as? [String:String],let root=privateRoot["root"] else{throw HostError.invalid("文档会话无效")}
        try assets.register(documentRef:ref,root:URL(fileURLWithPath:root));knownDocuments.insert(ref);unavailableDocuments.remove(ref);return result
    }
    public func handle(_ method:String,params p:[String:Any])async throws->Any{
        let panelMethods:Set<String>=["document.open","document.save","files.chooseDirectory","files.open","files.openResource","media.import","outputs.save","models.save","models.credential"]
        let interactive=panelMethods.contains(method)
        if interactive{guard !panelBusy else{throw HostError.unavailable("请先完成或取消当前原生窗口")};panelBusy=true}
        defer{if interactive{panelBusy=false}}
        switch method {
        case "document.new":return try await register(call("document.new",["title":p["title"] as? String ?? "未命名整理稿"]))
        case "document.open":
            let input:URL
            if let ref=p["fileRef"] as? String{input=try grants.resolve(ref)}else{guard let choice=await NativeDialogs.chooseFiles(window:window)?.first else{return NSNull()};input=choice}
            let token=try grants.grant(input);var arguments:[String:Any]=["inputPath":input.path];let opened:Any
            do{opened=try await call("document.open",arguments)}catch let failure as WorkerFailure where failure.code=="resource_grant_required"{
                guard let directory=await NativeDialogs.chooseFiles(window:window,directory:true,message:"此 HTML / Markdown 引用了相对路径的图片或来源文件。请选择包含这些资源的文件夹以明确授权；取消将不导入此文档。")?.first else{return NSNull()}
                _=try grants.grant(directory);arguments["resourceRoot"]=directory.path;opened=try await call("document.open",arguments)
            }
            var result=try await register(opened);result["fileRef"]=token
            if let ref=result["documentRef"] as? String,["html","htm","md","markdown"].contains(input.pathExtension.lowercased()){saveTargets[ref]=(input,result["sha256"] as? String)}
            return result
        case "document.recover":return try await register(call(method,["documentRef":try string(p,"documentRef")]))
        case "document.checkpoint":guard let snapshot=p["snapshot"] as? [String:Any] else{throw HostError.invalid("缺少文档快照")};return try await call(method,["documentRef":try string(p,"documentRef"),"snapshot":snapshot])
        case "document.discardRecovery":
            let ref=try string(p,"documentRef"),result=try await call(method,["documentRef":ref])
            knownDocuments.remove(ref);unavailableDocuments.remove(ref);discardedDocuments.insert(ref);saveTargets.removeValue(forKey:ref);assets.unregister(documentRef:ref)
            return result
        case "document.save":
            let ref=try string(p,"documentRef"),format=try string(p,"format")
            guard ["html","md"].contains(format),let snapshot=p["snapshot"] as? [String:Any] else{throw HostError.invalid("仅支持保存标准 HTML 或 Markdown")}
            var target=saveTargets[ref]
            if p["saveAs"] as? Bool==true || target==nil || !((format=="html" ? ["html","htm"]:["md","markdown"]).contains(target!.url.pathExtension.lowercased())){
                let raw=snapshot["title"] as? String ?? "未命名整理稿",name=String(raw.filter{!"/\\:\0".contains($0)}.prefix(100))
                guard let chosen=await NativeDialogs.save(window:window,name:name.isEmpty ? "整理稿":name,fileExtension:format) else{return NSNull()}
                target=(chosen,try Self.hashIfExists(chosen))
            }
            var arguments:[String:Any]=["documentRef":ref,"snapshot":snapshot,"format":format,"targetPath":target!.url.path]
            // Page-provided expectedHash cannot waive native last-read conflict protection.
            if let hash=target!.hash{arguments["expectedHash"]=hash}
            guard var result=try await call(method,arguments) as? [String:Any] else{throw HostError.invalid("保存响应无效")}
            saveTargets[ref]=(target!.url,result["sha256"] as? String);result["fileRef"]=try grants.grant(target!.url);return result
        case "files.chooseDirectory":guard let directory=await NativeDialogs.chooseFiles(window:window,directory:true)?.first else{return NSNull()};return ["directoryRef":try grants.grant(directory),"pathLabel":FileGrantRegistry.label(directory)]
        case "files.list":return try grants.list(string(p,"directoryRef"))
        case "files.open":
            let file=try grants.resolve(string(p,"ref")),ext=file.pathExtension.lowercased();var directory:ObjCBool=false;_=FileManager.default.fileExists(atPath:file.path,isDirectory:&directory)
            if ["app","command","sh","bash","zsh","scpt","py","js","pkg","dmg"].contains(ext) || (!directory.boolValue && FileManager.default.isExecutableFile(atPath:file.path)){
                guard await NativeDialogs.alert(window:window,title:"在系统中打开可执行文件？",message:FileGrantRegistry.label(file)+"\n此操作可能运行代码。仅继续打开你信任的文件。",confirm:"打开") != nil else{return NSNull()}
            }
            guard NSWorkspace.shared.open(file) else{throw HostError.unavailable("系统未能打开此文件")};return ["opened":true]
        case "files.openResource":
            let file=try assets.resolveForExternal(documentRef:string(p,"documentRef"),path:string(p,"path"))
            guard NSWorkspace.shared.open(file) else{throw HostError.unavailable("系统未能打开此文档资源")};return ["opened":true]
        case "media.import":
            let ref=try string(p,"documentRef");guard let files=await NativeDialogs.chooseFiles(window:window,multiple:true) else{return NSNull()}
            for file in files{_=try grants.grant(file)};return try await call(method,["documentRef":ref,"inputPaths":files.map(\.path)])
        case "outputs.save":
            let ref=try string(p,"documentRef"),id=try string(p,"requestId")
            guard let directory=await NativeDialogs.chooseFiles(window:window,directory:true,message:"选择生成结果的保存文件夹。只会复制本次已记录且通过校验的输出。")?.first else{return NSNull()}
            _=try grants.grant(directory);return try await call(method,["documentRef":ref,"requestId":id,"targetDirectory":directory.path])
        case "models.list":return modelList()
        case "models.save":
            guard let input=p["connection"] as? [String:Any] else{throw HostError.invalid("缺少模型配置")};let config=try ModelConfigurationPolicy.validate(input),id=config["id"] as! String,origin=config["credentialOrigin"] as! String
            if let old=try? models.connection(id),let oldOrigin=old["credentialOrigin"] as? String,oldOrigin != origin{
                guard await NativeDialogs.alert(window:window,title:"确认更换模型服务接收地址",message:"旧地址：\(oldOrigin)\n新地址：\(origin)\n旧密钥会解除关联。保存后需为新地址重新设置密钥。",confirm:"确认更换") != nil else{return NSNull()}
                try vault.delete(connectionID:id,origin:oldOrigin)
            }
            try models.save(config,setDefault:p["setDefault"] as? Bool ?? false);return modelList()
        case "models.delete":let id=try string(p,"connectionId"),config=try models.connection(id);try vault.delete(connectionID:id,origin:config["credentialOrigin"] as! String);try models.delete(id);return modelList()
        case "models.credential":
            let id=try string(p,"connectionId"),config=try models.connection(id),origin=config["credentialOrigin"] as! String
            switch try string(p,"action"){
            case "set":guard let secret=await NativeDialogs.alert(window:window,title:"设置模型 API Key",message:"密钥只保存到系统钥匙串，并仅发送到：\(origin)\n网页和普通日志不会收到密钥。",confirm:"保存到钥匙串",secure:true) else{return NSNull()};try vault.set(secret,connectionID:id,origin:origin)
            case "delete":try vault.delete(connectionID:id,origin:origin)
            case "status":break
            default:throw HostError.invalid("不支持的密钥操作")
            };return ["status":credentialStatus(id,origin)]
        case "tasks.start":
            let kind=try string(p,"kind");guard ["model.check","discover","chat","generate","media.capture"].contains(kind),var input=p["input"] as? [String:Any] else{throw HostError.invalid("任务类型或输入无效")}
            var arguments:[String:Any]=["kind":kind];if let ref=p["documentRef"]{arguments["documentRef"]=ref}
            if kind != "media.capture" && !(kind=="generate" && input["plan"] != nil){
                guard let id=input["connectionId"] as? String ?? models.defaultID else{throw HostError.unavailable("请先在设置中配置模型连接")}
                let config=try models.connection(id),origin=config["credentialOrigin"] as! String
                guard let secret=try vault.read(connectionID:id,origin:origin) else{throw HostError.unavailable("请先在原生安全窗口中设置此模型的密钥")}
                input["connectionId"]=id;arguments["connection"]=config;arguments["credential"]=secret
            }
            arguments["input"]=input;return try await call(method,arguments)
        case "tasks.get","tasks.cancel":return try await call(method,["jobId":try string(p,"jobId")])
        default:throw HostError.denied("此方法没有对网页开放")
        }
    }
    private func credentialStatus(_ id:String,_ origin:String)->String{do{return try vault.has(connectionID:id,origin:origin) ? "set":"missing"}catch{return "unknown"}}
    private func modelList()->[String:Any]{var states:[String:String]=[:];for c in models.connections{let id=c["id"] as! String;states[id]=credentialStatus(id,c["credentialOrigin"] as! String)};var result:[String:Any]=["connections":models.connections,"credentialStates":states];if let id=models.defaultID{result["defaultId"]=id};return result}
    private static func hashIfExists(_ url:URL)throws->String?{
        guard FileManager.default.fileExists(atPath:url.path) else{return nil};let file=try FileHandle(forReadingFrom:url);defer{try? file.close()};var hash=SHA256()
        while let chunk=try file.read(upToCount:1024*1024),!chunk.isEmpty{hash.update(data:chunk)};return hash.finalize().map{String(format:"%02x",$0)}.joined()
    }
}
