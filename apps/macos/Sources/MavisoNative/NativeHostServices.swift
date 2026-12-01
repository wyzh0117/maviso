import AppKit
import UniformTypeIdentifiers
import CryptoKit
import Darwin

@MainActor final class CredentialOperationGate {
    private var occupied=false,mutationsPaused=false,activeMutations=0
    private var waiters:[CheckedContinuation<Void,Never>]=[],mutationWaiters:[CheckedContinuation<Void,Never>]=[]
    var queuedOperations:Int{waiters.count}
    var hasActiveMutation:Bool{activeMutations>0}
    func perform<T>(mutation:Bool=false,_ operation:@MainActor ()async throws->T)async throws->T{
        if mutation && mutationsPaused{throw HostError.unavailable("正在关闭应用，无法开始模型凭据变更")}
        await acquire()
        if mutation && mutationsPaused{release();throw HostError.unavailable("正在关闭应用，无法开始模型凭据变更")}
        if mutation{activeMutations+=1}
        defer{
            if mutation{activeMutations-=1;if activeMutations==0{let ready=mutationWaiters;mutationWaiters.removeAll();for waiter in ready{waiter.resume()}}}
            release()
        }
        return try await operation()
    }
    func pauseMutationsForClose(){mutationsPaused=true}
    func resumeMutationsAfterCancelledClose(){mutationsPaused=false}
    func waitForMutationsToFinish()async{
        guard activeMutations>0 else{return}
        await withCheckedContinuation{mutationWaiters.append($0)}
    }
    private func acquire()async{
        if !occupied{occupied=true;return}
        await withCheckedContinuation{waiters.append($0)}
    }
    private func release(){
        if waiters.isEmpty{occupied=false}else{waiters.removeFirst().resume()}
    }
}

@MainActor public final class NativeHostServices {
    private struct PendingModelCredential { let origin:String,baseURL:String,provider:String,secret:String,draftToken:String,createdAt:Date }
    public weak var window:NSWindow?
    public var usesPersistentCredentials:Bool{!isolatedAcceptance}
    public var onEvent:((String,[String:Any])->Void)?
    public let assets:DocumentAssetRegistry
    public let grants=FileGrantRegistry()
    public let worker:WorkerConnection
    private let dataRoot:URL,resources:URL,models:PublicModelStore,vault:any ModelCredentialStore
    private let credentialStorageDescription:String,credentialSaveAction:String
    let credentialOperations=CredentialOperationGate()
    private let acceptancePolicy:[String:Any]?
    private let isolatedAcceptance:Bool,utilityEnvironment:[String:String]?
    private let documentAcceptanceSession:IsolatedAcceptanceSession?
    private var acceptedOutputFiles=Set<String>()
    private var acceptedOutputResources=Set<String>()
    public var allowsTaskLaunch:Bool{!isolatedAcceptance}
    public var allowsDocumentAccess:Bool{!isolatedAcceptance || documentAcceptanceSession != nil}
    var hasActiveCredentialMutation:Bool{credentialOperations.hasActiveMutation}
    func pauseCredentialMutationsForClose(){credentialOperations.pauseMutationsForClose()}
    func resumeCredentialMutationsAfterCancelledClose(){credentialOperations.resumeMutationsAfterCancelledClose()}
    func waitForCredentialMutationsToFinish()async{await credentialOperations.waitForMutationsToFinish()}
    private let previewLeases=PreviewLeaseRegistry()
    private let previewCleanupJournal:PreviewCleanupJournal
    private var acceptanceWorkerLaunched=false,acceptanceWorkerStopped=false
    private var initialization:Task<[String:Any],Error>?
    private var knownDocuments=Set<String>()
    private var unavailableDocuments=Set<String>(),discardedDocuments=Set<String>()
    private var saveTargets:[String:(url:URL,hash:String?)]=[:]
    private var pendingModelCredentials:[String:PendingModelCredential]=[:]
    private var activeModelDrafts:[String:String]=[:]
    private var capabilityJobs:[String:String]=[:]
    private var cancelledModelDrafts:[String:Date]=[:]
    private var panelBusy=false
    static func permitsIsolatedAcceptanceMethod(_ method:String,documents:Bool)->Bool{
        documents ? ["models.list","document.open","document.save","document.checkpoint","media.import"].contains(method):method=="models.list"
    }
    public var runtimeAvailable:Bool{
        FileManager.default.isExecutableFile(atPath:resources.appendingPathComponent("Runtime/node/bin/node").path) && FileManager.default.fileExists(atPath:resources.appendingPathComponent("Worker/worker.cjs").path)
    }
    public convenience init(applicationRoot:URL?=nil,resourceRoot:URL?=nil,credentialService:String="app.maviso.model-credentials",acceptancePolicy:[String:Any]?=nil)throws{
        try self.init(applicationRoot:applicationRoot,resourceRoot:resourceRoot,internalCredentialStore:KeychainVault(service:credentialService),credentialStorageDescription:"系统钥匙串",credentialSaveAction:"保存到钥匙串",acceptancePolicy:acceptancePolicy,workerEnvironment:nil,utilityEnvironment:nil,isolatedAcceptance:false)
    }
    // Internal test seam. The app uses the public Keychain-backed initializer;
    // the isolated Release harness reaches this only through @testable import.
    convenience init(applicationRoot:URL?=nil,resourceRoot:URL?=nil,credentialStore:any ModelCredentialStore,credentialStorageDescription:String,credentialSaveAction:String,acceptancePolicy:[String:Any]?=nil,workerEnvironment:[String:String]?=nil)throws{
        try self.init(applicationRoot:applicationRoot,resourceRoot:resourceRoot,internalCredentialStore:credentialStore,credentialStorageDescription:credentialStorageDescription,credentialSaveAction:credentialSaveAction,acceptancePolicy:acceptancePolicy,workerEnvironment:workerEnvironment,utilityEnvironment:workerEnvironment,isolatedAcceptance:false)
    }
    public convenience init(acceptanceSession:IsolatedAcceptanceSession,resourceRoot:URL)throws{
        try self.init(applicationRoot:acceptanceSession.applicationRoot,resourceRoot:resourceRoot,internalCredentialStore:acceptanceSession.credentials,credentialStorageDescription:"本次隔离验收内存",credentialSaveAction:"不可用于验收模式",acceptancePolicy:["maximumModelRequests":0,"allowedModelOrigin":"https://api.deepseek.com"],workerEnvironment:acceptanceSession.workerEnvironment,utilityEnvironment:acceptanceSession.workerEnvironment,isolatedAcceptance:true,documentAcceptanceSession:acceptanceSession.acceptsSyntheticDocuments ? acceptanceSession:nil)
    }
    private init(applicationRoot:URL?,resourceRoot:URL?,internalCredentialStore:any ModelCredentialStore,credentialStorageDescription:String,credentialSaveAction:String,acceptancePolicy:[String:Any]?,workerEnvironment:[String:String]?,utilityEnvironment:[String:String]?,isolatedAcceptance:Bool,documentAcceptanceSession:IsolatedAcceptanceSession?=nil)throws{
        self.acceptancePolicy=acceptancePolicy;self.isolatedAcceptance=isolatedAcceptance;self.documentAcceptanceSession=documentAcceptanceSession;self.utilityEnvironment=utilityEnvironment;vault=internalCredentialStore;self.credentialStorageDescription=credentialStorageDescription;self.credentialSaveAction=credentialSaveAction;worker=WorkerConnection(childEnvironment:workerEnvironment)
        let root=try applicationRoot ?? FileManager.default.url(for:.applicationSupportDirectory,in:.userDomainMask,appropriateFor:nil,create:true).appendingPathComponent("Maviso",isDirectory:true)
        dataRoot=root.appendingPathComponent("Documents",isDirectory:true);resources=resourceRoot ?? Bundle.main.resourceURL!
        previewCleanupJournal=PreviewCleanupJournal(previewsDirectory:dataRoot.appendingPathComponent("previews",isDirectory:true))
        try FileManager.default.createDirectory(at:dataRoot,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        assets=DocumentAssetRegistry(dataRoot:dataRoot);models=try PublicModelStore(directory:root)
        worker.onEvent={ [weak self] type,payload in self?.onEvent?(type,payload) }
        worker.onStop={ [weak self] in if self?.acceptancePolicy != nil && self?.acceptanceWorkerLaunched==true{self?.acceptanceWorkerStopped=true};self?.initialization=nil;self?.capabilityJobs.removeAll();self?.onEvent?("worker.stopped",["message":"本地任务已停止；恢复稿保留，当前编辑仍在窗口中。下一次操作将重新连接已有会话。"])}
    }
    public func initialize()async throws->[String:Any]{
        guard !acceptanceWorkerStopped else{throw HostError.denied("本次受限验收的任务进程已停止，禁止重新初始化并重置请求预算。") }
        if let initialization{return try await initialization.value}
        let task=Task<[String:Any],Error>{
            // stop() initiates termination but retains Process until the child
            // actually exits. A restart must wait for that confirmation instead
            // of treating a cleared worker generation as proof the child is gone.
            if worker.processGeneration==nil{
                guard await worker.stopGracefully(timeout:4) else{throw HostError.unavailable("上一次本地任务进程尚未确认退出；当前恢复数据已保留")}
            }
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
            retryDeferredPreviewCleanups()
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
    private func previewRoot(_ ref:String)throws->URL{
        guard UUID(uuidString:ref) != nil else{throw HostError.denied("原件预览引用无效")}
        let base=dataRoot.appendingPathComponent("previews",isDirectory:true).standardizedFileURL
        if !FileManager.default.fileExists(atPath:base.path){try FileManager.default.createDirectory(at:base,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])}
        guard base.resolvingSymlinksInPath().standardizedFileURL==base,(try? base.resourceValues(forKeys:[.isDirectoryKey]).isDirectory)==true else{throw HostError.denied("原件预览目录不可用")}
        let root=base.appendingPathComponent(ref.lowercased(),isDirectory:true).standardizedFileURL
        guard root.deletingLastPathComponent()==base else{throw HostError.denied("原件预览目录越界")}
        return root
    }
    private var previewsDirectory:URL{dataRoot.appendingPathComponent("previews",isDirectory:true).standardizedFileURL}
    private func removeOwnedPreviewFiles(_ ref:String)throws{try PreviewArtifactCleanup.remove(ref:ref,previewsDirectory:previewsDirectory)}
    private func removePendingPreviewRef(_ ref:String){do{var refs=try previewCleanupJournal.load();refs.remove(ref);try previewCleanupJournal.store(refs)}catch{}}
    private func persistPendingPreviewRef(_ ref:String){do{var refs=try previewCleanupJournal.load();refs.insert(ref);try previewCleanupJournal.store(refs)}catch{onEvent?("host.error",["message":"原件预览清理记录未能保存；不会扫描或删除其他文件。"])} }
    private func cleanupUnregisteredPreview(_ ref:String,workerGeneration:UUID?)async{
        _=await UnregisteredPreviewCleanup.run(ref:ref,ownerGeneration:workerGeneration,currentWorkerGeneration:worker.processGeneration,discardWorker:{[worker] previewRef,budget in _=try await worker.request("document.preview.discard",params:["previewRef":previewRef],timeout:budget)},removeOwnedFiles:{[self] previewRef in try removeOwnedPreviewFiles(previewRef)},retainForRetry:{[weak self] previewRef,generation in
            guard let self,!self.previewLeases.contains(previewRef) else{return}
            try? self.previewLeases.register(ref:previewRef,owner:.worker(generation))
        },persistPending:{[weak self] previewRef in self?.persistPendingPreviewRef(previewRef)},clearPending:{[weak self] previewRef in self?.removePendingPreviewRef(previewRef)})
    }
    private func retryDeferredPreviewCleanups(){
        let deadline=ProcessInfo.processInfo.systemUptime+2
        do{
            let result=try previewCleanupJournal.retryPending(deadline:deadline,maximumAttempts:16,remove:{[self] ref in try removeOwnedPreviewFiles(ref)})
            if !result.remaining.isEmpty{onEvent?("host.error",["message":"一项已登记的原件预览清理仍待重试；应用只检查该预览编号，不扫描或删除其他文件。"])}
        }catch{onEvent?("host.error",["message":"原件预览清理记录不可用；没有扫描或删除其他文件。"])}
    }
    private func discardPreviewLease(_ ref:String,timeout:TimeInterval)async throws{
        try await previewLeases.discard(ref:ref,currentWorkerGeneration:worker.processGeneration,timeout:timeout,discardWorker:{[worker] previewRef,budget in _=try await worker.request("document.preview.discard",params:["previewRef":previewRef],timeout:budget)},removeOwnedFiles:{[self] previewRef in try removeOwnedPreviewFiles(previewRef)},unregisterAssets:{[assets] previewRef in assets.unregister(documentRef:previewRef)})
        removePendingPreviewRef(ref)
    }
    public func cleanupActivePreviewsForClose(timeout:TimeInterval=5)async->(pendingCount:Int,stateSaved:Bool){
        let boundedTimeout=max(0,min(timeout,5)),deadline=ProcessInfo.processInfo.systemUptime+boundedTimeout
        var pending=Set<String>(),journalLoaded=true;do{pending=try previewCleanupJournal.load()}catch{journalLoaded=false}
        let active=Set(previewLeases.activeRefs)
        let remaining=await previewLeases.discardAll(deadline:deadline,currentWorkerGeneration:{[worker] in worker.processGeneration},discardWorker:{[worker] previewRef,budget in _=try await worker.request("document.preview.discard",params:["previewRef":previewRef],timeout:budget)},removeOwnedFiles:{[self] previewRef in try removeOwnedPreviewFiles(previewRef)},unregisterAssets:{[assets] previewRef in assets.unregister(documentRef:previewRef)})
        let remainingSet=Set(remaining)
        pending.subtract(active.subtracting(remainingSet))
        pending.formUnion(remainingSet)
        for ref in pending.subtracting(active).sorted(){
            guard ProcessInfo.processInfo.systemUptime<deadline else{break}
            do{try removeOwnedPreviewFiles(ref);pending.remove(ref)}catch{}
        }
        guard journalLoaded else{return(pending.count+remainingSet.count,false)}
        do{try previewCleanupJournal.store(pending);return(pending.count,true)}catch{onEvent?("host.error",["message":"原件预览清理未全部完成；关闭仍会继续，已尽力记录剩余预览编号供后续重试。"]);return(pending.count,false)}
    }
    public func stopForIsolatedTermination(timeout:TimeInterval=4)async->Bool{
        guard isolatedAcceptance else{worker.stop();return true}
        let stopped=await worker.stopGracefully(timeout:timeout)
        if stopped{(vault as? MemoryModelCredentialStore)?.clear()}
        return stopped
    }
    private func renderPreviewPages(pdf:URL,previewRef:String,timeout:TimeInterval)async throws->Int{
        let root=try previewRoot(previewRef),output=root.appendingPathComponent("pages",isDirectory:true)
        let executable=resources.appendingPathComponent("Helpers/MavisoRenderPDF")
        guard FileManager.default.isExecutableFile(atPath:executable.path),pdf.isFileURL else{throw HostError.unavailable("原件预览组件不可用")}
        let inputPath=pdf.path,outputPath=output.path,toolPath=executable.path,isolatedUtilityEnvironment=utilityEnvironment
        guard timeout.isFinite,timeout>0 else{throw HostError.unavailable("原件预览已用尽安全处理时限")}
        try await Task.detached(priority:.userInitiated){
            let process=Process();process.executableURL=URL(fileURLWithPath:toolPath);process.arguments=[inputPath,outputPath];process.environment=SubprocessEnvironment.utility(overrides:isolatedUtilityEnvironment);process.standardInput=FileHandle.nullDevice;process.standardOutput=FileHandle.nullDevice;process.standardError=FileHandle.nullDevice
            try process.run();let deadline=Date().addingTimeInterval(timeout)
            while process.isRunning && Date()<deadline{usleep(50_000)}
            if process.isRunning{process.terminate();let stop=Date().addingTimeInterval(2);while process.isRunning && Date()<stop{usleep(50_000)};if process.isRunning{_ = kill(process.processIdentifier,SIGKILL);process.waitUntilExit()};throw HostError.unavailable("原件预览超过处理时限")}
            guard process.terminationStatus==0 else{throw HostError.invalid("原件预览无法解析或超过支持范围")}
        }.value
        let fileManager=FileManager.default
        guard fileManager.fileExists(atPath:output.path),output.resolvingSymlinksInPath().standardizedFileURL==output,(try? output.resourceValues(forKeys:[.isDirectoryKey]).isDirectory)==true else{throw HostError.invalid("原件预览没有生成页面")}
        let entries=try fileManager.contentsOfDirectory(at:output,includingPropertiesForKeys:[.isRegularFileKey,.isSymbolicLinkKey,.fileSizeKey],options:[])
        guard (1...500).contains(entries.count) else{throw HostError.invalid("原件页数超出预览范围")}
        var numbers:[Int]=[],total:Int64=0
        for item in entries{
            guard let match=item.lastPathComponent.range(of:"^page-([1-9][0-9]*)\\.png$",options:.regularExpression),let number=Int(item.lastPathComponent[match].dropFirst(5).dropLast(4)),let values=try? item.resourceValues(forKeys:[.isRegularFileKey,.isSymbolicLinkKey,.fileSizeKey]),values.isRegularFile==true,values.isSymbolicLink != true,let size=values.fileSize,size>0,size<=PDFPreviewBudget.maxPNGBytesPerPage,item.resolvingSymlinksInPath().standardizedFileURL.path.hasPrefix(root.path+"/") else{throw HostError.denied("原件预览页面无效")}
            numbers.append(number);total+=Int64(size);if total>PDFPreviewBudget.maxTotalPNGBytes{throw HostError.invalid("原件预览总大小超出限制")}
        }
        guard numbers.sorted()==Array(1...entries.count) else{throw HostError.invalid("原件预览页码不连续")}
        return entries.count
    }
    // Internal formal-test seam; never exposed by the renderer bridge or ordinary launch.
    func stopOwnedFormalWorker(timeout:TimeInterval=5)async->Bool{
        guard ["formal-keychain-ui-v1","invalid-key-v1","generation-race-v1"].contains(acceptancePolicy?["scope"] as? String ?? "") else{return false}
        return await worker.stopGracefully(timeout:timeout)
    }
    static func workspaceDropKind(_ url:URL)throws->String {
        guard url.isFileURL else{throw HostError.denied("请拖入一个本地文档或文件夹。")}
        let values=try url.resourceValues(forKeys:[.isSymbolicLinkKey,.isPackageKey,.isDirectoryKey,.isRegularFileKey])
        guard values.isSymbolicLink != true,values.isPackage != true else{throw HostError.denied("请直接拖入原文件或文件夹。")}
        if values.isDirectory == true{return "directory"}
        if values.isRegularFile == true {
            switch url.pathExtension.lowercased(){
            case "doc","docx","md","markdown","txt","html","htm","pdf":return "document"
            case "pptx":return "preview"
            default:break
            }
        }
        throw HostError.denied("拖入的文件格式不受支持。")
    }
    func authorizeWorkspaceDrop(_ url:URL)throws->[String:Any] {
        guard !isolatedAcceptance else{throw HostError.denied("隔离验收中不能拖入本地文件。")}
        let kind=try Self.workspaceDropKind(url)
        return ["kind":kind,"ref":try grants.grant(url),"pathLabel":url.lastPathComponent]
    }
    public func handle(_ method:String,params p:[String:Any])async throws->Any{
        if isolatedAcceptance {
            guard Self.permitsIsolatedAcceptanceMethod(method,documents:documentAcceptanceSession != nil) else{throw HostError.denied(documentAcceptanceSession == nil ? "隔离验收模式只允许本地读取模型列表；文档、文件、网络和任务操作均已关闭":"文档隔离验收仅允许合成 HTML、受限合成 DOCX、合成图片和本次输出；网络、任务及其他文件操作均已关闭")}
        }
        let panelMethods:Set<String>=["document.open","document.save","files.chooseDirectory","files.open","files.openResource","files.preview","files.preview.discard","media.import","outputs.save","models.discoverDraft","models.save","models.credential","models.delete"]
        let interactive=panelMethods.contains(method)
        if interactive{guard !panelBusy else{throw HostError.unavailable("请先完成或取消当前原生窗口")};panelBusy=true}
        defer{if interactive{panelBusy=false}}
        switch method {
        case "document.new":return try await register(call("document.new",["title":p["title"] as? String ?? "未命名整理稿"]))
        case "document.open":
            var input:URL
            if let ref=p["fileRef"] as? String{input=try grants.resolve(ref)}else{guard let choice=await NativeDialogs.chooseFiles(window:window,initialDirectory:documentAcceptanceSession?.syntheticDocumentsRoot)?.first else{return NSNull()};input=choice}
            if let documentAcceptanceSession{
                guard let canonical=documentAcceptanceSession.canonicalDocumentInput(input,outputFiles:acceptedOutputFiles) else{throw HostError.denied("只能打开本次隔离目录中的合成 HTML、固定合成 DOCX 或已保存的 HTML")}
                input=canonical
            }
            let token=try grants.grant(input)
            if !isolatedAcceptance,input.pathExtension.lowercased()=="pptx" {
                return ["previewSource":["fileRef":token,"pathLabel":FileGrantRegistry.label(input)]]
            }
            var arguments:[String:Any]=["inputPath":input.path];if let requestID=p["requestId"] as? String,let normalized=UUID(uuidString:requestID){arguments["requestId"]=normalized.uuidString.lowercased()};let opened:Any
            if let documentAcceptanceSession{
                let resourceRoot=input.deletingLastPathComponent().path==documentAcceptanceSession.syntheticDocumentsRoot.path ? documentAcceptanceSession.syntheticDocumentsRoot:documentAcceptanceSession.outputRoot
                guard documentAcceptanceSession.resourcesAreSafe(in:resourceRoot,allowedOutputFiles:acceptedOutputFiles.union(acceptedOutputResources)) else{throw HostError.denied("隔离验收资源目录包含非合成文件或符号链接")}
                arguments["resourceRoot"]=resourceRoot.path
                opened=try await call("document.open",arguments)
            }else{
                do{opened=try await call("document.open",arguments)}catch let failure as WorkerFailure where failure.code=="resource_grant_required"{
                    guard let directory=await NativeDialogs.chooseFiles(window:window,directory:true,message:"此 HTML / Markdown 引用了相对路径的图片或来源文件。请选择包含这些资源的文件夹以明确授权；取消将不导入此文档。")?.first else{return NSNull()}
                    _=try grants.grant(directory);arguments["resourceRoot"]=directory.path;opened=try await call("document.open",arguments)
                }
            }
            var result=try await register(opened);result["fileRef"]=token
            result["sourceLabel"]=FileGrantRegistry.label(input)
            if let ref=result["documentRef"] as? String {
                if documentAcceptanceSession != nil {if input.path != documentAcceptanceSession?.syntheticHTML.path{saveTargets[ref]=(input,result["sha256"] as? String)}}
                else if ["html","htm","md","markdown","txt"].contains(input.pathExtension.lowercased()){saveTargets[ref]=(input,result["sha256"] as? String)}
            }
            return result
        case "document.recover":return try await register(call(method,["documentRef":try string(p,"documentRef")]))
        case "document.checkpoint":guard let snapshot=p["snapshot"] as? [String:Any] else{throw HostError.invalid("缺少文档快照")};return try await call(method,["documentRef":try string(p,"documentRef"),"snapshot":snapshot])
        case "document.discardRecovery":
            let ref=try string(p,"documentRef"),result=try await call(method,["documentRef":ref])
            knownDocuments.remove(ref);unavailableDocuments.remove(ref);discardedDocuments.insert(ref);saveTargets.removeValue(forKey:ref);assets.unregister(documentRef:ref)
            return result
        case "document.save":
            let ref=try string(p,"documentRef"),format=try string(p,"format")
            guard ["html","md","txt"].contains(format),let snapshot=p["snapshot"] as? [String:Any] else{throw HostError.invalid("仅支持保存标准 HTML、Markdown 或 TXT")}
            if documentAcceptanceSession != nil,format != "html"{throw HostError.denied("文档隔离验收只保存 HTML")}
            if let value=p["allowTextLoss"],!(value is Bool){throw HostError.invalid("纯文本损失确认参数无效")}
            let allowTextLoss=p["allowTextLoss"] as? Bool ?? false
            var target=saveTargets[ref]
            if p["saveAs"] as? Bool==true || target==nil || !NativeSaveTargetPolicy.accepts(format:format,fileExtension:target!.url.pathExtension){
                let raw=snapshot["title"] as? String ?? "未命名整理稿",name=String(raw.filter{!"/\\:\0".contains($0)}.prefix(100))
                guard let chosen=await NativeDialogs.save(window:window,name:name.isEmpty ? "整理稿":name,fileExtension:format,initialDirectory:documentAcceptanceSession?.outputRoot,canCreateDirectories:documentAcceptanceSession == nil) else{return NSNull()}
                guard NativeSaveTargetPolicy.accepts(format:format,fileExtension:chosen.pathExtension) else{throw HostError.denied("所选文件扩展名与保存格式不一致；原文件未更改。")}
                target=(chosen,try Self.hashIfExists(chosen))
            }
            guard var target,NativeSaveTargetPolicy.accepts(format:format,fileExtension:target.url.pathExtension) else{throw HostError.denied("保存格式与文件扩展名不一致；原文件未更改。")}
            var outputResources=Set<String>()
            if let documentAcceptanceSession{
                guard let canonical=documentAcceptanceSession.canonicalOutputTarget(target.url,outputFiles:acceptedOutputFiles),documentAcceptanceSession.resourcesAreSafe(in:documentAcceptanceSession.outputRoot,allowedOutputFiles:acceptedOutputFiles.union(acceptedOutputResources)) else{throw HostError.denied("只能保存到本次隔离目录中由当前验收会话生成的路径")}
                target=(canonical,target.hash)
                outputResources=try documentAcceptanceSession.outputResourceFiles(from:snapshot)
            }
            var arguments:[String:Any]=["documentRef":ref,"snapshot":snapshot,"format":format,"targetPath":target.url.path,"allowTextLoss":allowTextLoss]
            // Page-provided expectedHash cannot waive native last-read conflict protection.
            if let hash=target.hash{arguments["expectedHash"]=hash}
            // Retain a destination the user explicitly selected even if the worker
            // asks for a plain-text loss confirmation; the retry must not reopen Save.
            saveTargets[ref]=target
            guard var result=try await call(method,arguments) as? [String:Any] else{throw HostError.invalid("保存响应无效")}
            saveTargets[ref]=(target.url,result["sha256"] as? String)
            if let documentAcceptanceSession{
                acceptedOutputFiles.insert(target.url.path);acceptedOutputResources.formUnion(outputResources)
                guard documentAcceptanceSession.resourcesAreSafe(in:documentAcceptanceSession.outputRoot,allowedOutputFiles:acceptedOutputFiles.union(acceptedOutputResources)) else{throw HostError.denied("保存结果包含未登记的隔离资源")}
            }
            result["fileRef"]=try grants.grant(target.url);return result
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
        case "files.preview":
            let deferredCount=try previewCleanupJournal.load().count
            guard deferredCount+previewLeases.activeRefs.count<128 else{throw HostError.unavailable("原件预览仍有待清理项目；请稍后重试，不会覆盖现有预览清理记录")}
            let allowed:Set<String>=["fileRef","documentRef","relativePath"]
            guard Set(p.keys).isSubset(of:allowed),(p["fileRef"] != nil) != (p["documentRef"] != nil) else{throw HostError.invalid("原件预览参数无效")}
            let input:URL,label:String
            if let ref=p["fileRef"] as? String{
                guard Set(p.keys)==["fileRef"] else{throw HostError.invalid("原件预览授权参数无效")}
                input=try grants.resolve(ref);label=FileGrantRegistry.label(input)
            }else{
                guard Set(p.keys)==["documentRef","relativePath"] else{throw HostError.invalid("原件预览资源参数无效")}
                input=try assets.resolveForExternal(documentRef:string(p,"documentRef"),path:string(p,"relativePath"));label="原件转换预览（分页可能变化）"
            }
            var isDirectory:ObjCBool=false;guard FileManager.default.fileExists(atPath:input.path,isDirectory:&isDirectory),!isDirectory.boolValue else{throw HostError.denied("只允许预览已授权的单个文档")}
            let ext=input.pathExtension.lowercased();guard ["pdf","pptx","docx"].contains(ext) else{throw HostError.invalid("只支持 PDF、PPTX 或 DOCX 的只读原件预览")}
            let fileManager=FileManager.default,previews=dataRoot.appendingPathComponent("previews",isDirectory:true);if !fileManager.fileExists(atPath:previews.path){try fileManager.createDirectory(at:previews,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])}
            guard PreviewCleanupJournal.isCanonicalPath(previews),(try? previews.resourceValues(forKeys:[.isDirectoryKey]).isDirectory)==true else{throw HostError.denied("原件预览目录不可用")}
            var previewRef=UUID().uuidString.lowercased(),workerOwned=false,previewGeneration:UUID?
            var registeredHere=false,nativeRootCreated=false
            do{
            var pdfURL:URL
            var officePreviewDeadline:TimeInterval?
            if ext=="pdf"{
                try previewLeases.register(ref:previewRef,owner:.native);registeredHere=true
                let root=try previewRoot(previewRef);guard !fileManager.fileExists(atPath:root.path) else{throw HostError.denied("原件预览编号冲突")};guard Darwin.mkdir(root.path,mode_t(0o700))==0 else{throw NSError(domain:NSPOSIXErrorDomain,code:Int(errno))};nativeRootCreated=true
                let copy=root.appendingPathComponent("preview.pdf"),copySource=input
                try await Task.detached(priority:.userInitiated){try BoundedPDFCopy.copy(source:copySource,destination:copy)}.value
                let info=try copy.resourceValues(forKeys:[.isRegularFileKey,.isSymbolicLinkKey,.fileSizeKey]);guard info.isRegularFile==true,info.isSymbolicLink != true,(info.fileSize ?? 0)>0,(info.fileSize ?? 0)<=128*1024*1024,copy.resolvingSymlinksInPath().standardizedFileURL==copy else{throw HostError.denied("PDF 文件无法安全复制到只读预览")};pdfURL=copy
            }else{
                let previewDeadline=ProcessInfo.processInfo.systemUptime+120
                officePreviewDeadline=previewDeadline
                _=try await initialize()
                guard let generation=worker.processGeneration else{throw HostError.unavailable("原件预览任务进程已重启，请重试")}
                previewGeneration=generation
                let remaining=max(0,previewDeadline-ProcessInfo.processInfo.systemUptime)
                let conversionBudget=max(0,min(100,remaining-15))
                guard conversionBudget>=1 else{throw HostError.unavailable("Office 原件预览没有足够的剩余处理时限")}
                guard let result=try await worker.request("document.preview",params:["inputPath":input.path,"format":ext,"timeoutMs":Int(conversionBudget*1000)],timeout:conversionBudget+5) as? [String:Any],let ref=result["previewRef"] as? String,UUID(uuidString:ref) != nil else{throw HostError.invalid("Office 原件预览响应无效")}
                previewRef=ref.lowercased();workerOwned=true
                try previewLeases.register(ref:previewRef,owner:.worker(generation));registeredHere=true
                guard let hash=result["sha256"] as? String,hash.range(of:"^[a-f0-9]{64}$",options:.regularExpression) != nil,result["format"] as? String==ext else{throw HostError.invalid("Office 原件预览完整性信息无效")}
                pdfURL=try previewRoot(previewRef).appendingPathComponent("preview.pdf")
                let info=try pdfURL.resourceValues(forKeys:[.isRegularFileKey,.isSymbolicLinkKey,.fileSizeKey]);guard info.isRegularFile==true,info.isSymbolicLink != true,(info.fileSize ?? 0)>=200,(info.fileSize ?? 0)<=128*1024*1024,pdfURL.resolvingSymlinksInPath().standardizedFileURL==pdfURL,try Self.hashIfExists(pdfURL)==hash else{throw HostError.denied("转换后的 PDF 未通过完整性验证")}
            }
            let renderTimeout=officePreviewDeadline.map{max(0,$0-ProcessInfo.processInfo.systemUptime)} ?? 120
            let pageCount=try await renderPreviewPages(pdf:pdfURL,previewRef:previewRef,timeout:renderTimeout);try assets.register(documentRef:previewRef,root:previewRoot(previewRef))
            return ["previewRef":previewRef,"pageCount":pageCount,"pathLabel":label]
            }catch{
                let constructionError=error
                if registeredHere{
                    assets.unregister(documentRef:previewRef)
                    do{
                        if !workerOwned && !nativeRootCreated{
                            // Registration alone never authorizes deleting a colliding directory.
                            try await previewLeases.discard(ref:previewRef,currentWorkerGeneration:nil,timeout:2,discardWorker:{_,_ in},removeOwnedFiles:{_ in},unregisterAssets:{[assets] ref in assets.unregister(documentRef:ref)})
                        }else{try await discardPreviewLease(previewRef,timeout:2)}
                    }catch{persistPendingPreviewRef(previewRef);onEvent?("host.error",["message":"失败的原件预览仍有待清理项目；已保留其编号供安全重试。"])}
                }else if workerOwned && !previewLeases.contains(previewRef){
                    await cleanupUnregisteredPreview(previewRef,workerGeneration:previewGeneration)
                }
                throw constructionError
            }
        case "files.preview.discard":
            let ref=try string(p,"previewRef");guard previewLeases.contains(ref) else{throw HostError.denied("原件预览会话不存在")}
            try await discardPreviewLease(ref,timeout:5);return ["discarded":true]
        case "media.import":
            let ref=try string(p,"documentRef"),referenceImage=p["referenceImage"] as? Bool == true
            let imageExtensions: Set<String> = ["png", "jpg", "jpeg", "gif"]
            guard let files=await NativeDialogs.chooseFiles(window:window,multiple:!referenceImage,message:referenceImage ? "选择一张 PNG、JPEG 或 GIF 作为视觉参考" : nil,initialDirectory:documentAcceptanceSession?.syntheticDocumentsRoot,allowedTypes:referenceImage ? [.png,.jpeg,.gif] : []) else{return NSNull()}
            if referenceImage {
                guard files.count==1,let image=files.first,imageExtensions.contains(image.pathExtension.lowercased()),
                      let size=try image.resourceValues(forKeys:[.fileSizeKey]).fileSize,size<=8*1024*1024 else{throw HostError.invalid("视觉参考图须为不超过 8 MiB 的 PNG、JPEG 或 GIF")}
            }
            let approvedFiles:[URL]
            if let documentAcceptanceSession{
                guard files.count==1,let canonical=documentAcceptanceSession.canonicalImageInput(files[0]),documentAcceptanceSession.resourcesAreSafe(in:documentAcceptanceSession.syntheticDocumentsRoot) else{throw HostError.denied("只允许导入本次隔离目录中的合成 PNG 图片")}
                approvedFiles=[canonical]
            }else{approvedFiles=files}
            for file in approvedFiles{_=try grants.grant(file)};return try await call(method,["documentRef":ref,"inputPaths":approvedFiles.map(\.path)])
        case "outputs.save":
            let ref=try string(p,"documentRef"),id=try string(p,"requestId")
            guard let directory=await NativeDialogs.chooseFiles(window:window,directory:true,message:"选择生成结果的保存文件夹。只会复制本次已记录且通过校验的输出。")?.first else{return NSNull()}
            _=try grants.grant(directory);return try await call(method,["documentRef":ref,"requestId":id,"targetDirectory":directory.path])
        case "models.list":return try await credentialOperations.perform{await modelList()}
        case "models.discoverDraft":
            guard p["credential"]==nil,p["apiKey"]==nil,p["secret"]==nil,let input=p["connection"] as? [String:Any] else{throw HostError.denied("模型密钥必须通过原生安全输入框提供")}
            guard let draftToken=p["draftToken"] as? String,UUID(uuidString:draftToken) != nil else{throw HostError.invalid("模型设置草稿标识无效")}
            pruneModelDrafts()
            if cancelledModelDrafts[draftToken] != nil{return NSNull()}
            let config=try ModelConfigurationPolicy.validateDraft(input),id=config["id"] as! String,origin=config["credentialOrigin"] as! String,baseURL=config["baseURL"] as! String,provider=config["provider"] as! String
            if let active=activeModelDrafts[id],active != draftToken{cancelModelDraft(id:id,token:active)}
            activeModelDrafts[id]=draftToken
            if let pending=pendingModelCredentials[id],pending.origin != origin || pending.baseURL != baseURL || pending.provider != provider || Date().timeIntervalSince(pending.createdAt)>NativeDialogs.lifetime{pendingModelCredentials.removeValue(forKey:id)}
            var secret:String?,enteredDraftSecret:String?,usedSavedCredential=false
            secret=try await credentialOperations.perform{
                guard let saved=try? models.connection(id),saved["baseURL"] as? String==baseURL,saved["credentialOrigin"] as? String==origin else{return nil}
                return try await vault.read(connectionID:id,origin:origin)
            }
            guard activeModelDrafts[id]==draftToken,cancelledModelDrafts[draftToken]==nil else{return NSNull()}
            usedSavedCredential=secret != nil
            if secret==nil{
                guard let entered=await NativeDialogs.alert(window:window,title:"连接模型服务",message:"请在系统安全输入框中输入 API Key。密钥仅在本次目录查询时进入本地任务进程；保存后仅写入\(credentialStorageDescription)。",confirm:"获取模型列表",secure:true,securePlaceholder:"API Key（不会显示在网页中）"),!entered.isEmpty else{cancelModelDraft(id:id,token:draftToken);return NSNull()}
                guard activeModelDrafts[id]==draftToken,cancelledModelDrafts[draftToken]==nil else{return NSNull()}
                enteredDraftSecret=entered;secret=entered
            }
            guard let secret else{return NSNull()}
            do{
                _=try await initialize()
                guard activeModelDrafts[id]==draftToken,cancelledModelDrafts[draftToken]==nil else{return NSNull()}
                let catalog=try await worker.request("models.catalog",params:["connection":config,"credential":secret,"draftToken":draftToken])
                guard activeModelDrafts[id]==draftToken,cancelledModelDrafts[draftToken]==nil else{return NSNull()}
                if let enteredDraftSecret{pendingModelCredentials[id]=PendingModelCredential(origin:origin,baseURL:baseURL,provider:provider,secret:enteredDraftSecret,draftToken:draftToken,createdAt:Date())}
                return ["status":"ready","models":catalog,"credentialReady":true,"leasePending":enteredDraftSecret != nil,"manualFallbackAllowed":false]
            }catch{
                guard activeModelDrafts[id]==draftToken,cancelledModelDrafts[draftToken]==nil else{return NSNull()}
                guard let failure=error as? WorkerFailure else{
                    cancelModelDraft(id:id,token:draftToken)
                    return ["status":"requestFailed","models":[],"credentialReady":false,"leasePending":false,"manualFallbackAllowed":false,"message":"本地模型目录请求未完成；请检查连接后重试。"]
                }
                let authenticationFailed=failure.code=="authentication"
                let catalogUnsupported=failure.status==404 || failure.status==405 || failure.code=="not_found"
                let catalogInvalid=failure.code=="invalid_response"
                let manualFallback=(catalogUnsupported || catalogInvalid) && !authenticationFailed
                let credentialReady=(enteredDraftSecret != nil || usedSavedCredential) && !authenticationFailed
                let leasePending=manualFallback && credentialReady && enteredDraftSecret != nil
                if leasePending,let enteredDraftSecret{pendingModelCredentials[id]=PendingModelCredential(origin:origin,baseURL:baseURL,provider:provider,secret:enteredDraftSecret,draftToken:draftToken,createdAt:Date())}
                else if !manualFallback || !credentialReady{cancelModelDraft(id:id,token:draftToken)}
                let status=authenticationFailed ? "authenticationFailed" : catalogUnsupported ? "catalogUnsupported" : catalogInvalid ? "catalogInvalid" : "requestFailed"
                let message=authenticationFailed ? "API Key 鉴权失败，请检查密钥后重新获取模型目录。" : catalogUnsupported ? "服务未提供兼容的模型目录；可手动填写模型 ID。" : catalogInvalid ? "模型目录响应格式不兼容；可手动填写模型 ID。" : failure.message
                return ["status":status,"models":[],"credentialReady":credentialReady,"leasePending":leasePending,"manualFallbackAllowed":manualFallback && credentialReady,"message":message]
            }
        case "models.discardDraft":
            let id=try string(p,"connectionId"),token=p["draftToken"] as? String
            if let token,UUID(uuidString:token)==nil{throw HostError.invalid("模型设置草稿标识无效")}
            cancelModelDraft(id:id,token:token)
            if let token,worker.isRunning{_ = try? await worker.request("models.catalog.cancel",params:["draftToken":token],timeout:5)}
            return ["discarded":true]
        case "models.save":return try await credentialOperations.perform(mutation:true){
            guard let input=p["connection"] as? [String:Any],let rawID=input["id"] as? String else{throw HostError.invalid("缺少模型配置")}
            let draftToken=p["draftToken"] as? String
            if let draftToken,UUID(uuidString:draftToken)==nil{throw HostError.invalid("模型设置草稿标识无效")}
            if let draftToken,cancelledModelDrafts[draftToken] != nil{throw HostError.denied("此模型设置已取消，请重新获取模型目录")}
            let config:[String:Any]
            do{config=try ModelConfigurationPolicy.validate(input)}catch{cancelModelDraft(id:rawID,token:draftToken);throw error}
            let id=config["id"] as! String,origin=config["credentialOrigin"] as! String
            let pending=pendingModelCredentials[id]
            if let pending,(pending.draftToken != draftToken || pending.origin != origin || pending.baseURL != (config["baseURL"] as? String ?? "") || pending.provider != (config["provider"] as? String ?? "") || Date().timeIntervalSince(pending.createdAt)>NativeDialogs.lifetime){cancelModelDraft(id:id,token:pending.draftToken);throw HostError.invalid("服务地址或协议已改变，请重新获取模型列表并输入 API Key。")}
            let previous=try? models.connection(id),oldOrigin=previous?["credentialOrigin"] as? String
            if let draftToken,activeModelDrafts[id] != draftToken{throw HostError.denied("此模型目录查询已结束，请重新获取模型目录")}
            let existingEndpointMatches=(previous?["baseURL"] as? String)==(config["baseURL"] as? String) && oldOrigin==origin
            if pending==nil{
                guard existingEndpointMatches,let storedSecret=try await vault.read(connectionID:id,origin:origin),!storedSecret.isEmpty else{cancelModelDraft(id:id,token:draftToken);throw HostError.denied("请先通过原生安全输入框获取模型目录并确认有效 API Key。")}
                if let draftToken,cancelledModelDrafts[draftToken] != nil{throw HostError.denied("此模型设置已取消，请重新获取模型目录")}
            }
            if let oldOrigin,oldOrigin != origin{
                guard await NativeDialogs.alert(window:window,title:"确认更换模型服务接收地址",message:"旧地址：\(oldOrigin)\n新地址：\(origin)\n旧密钥会解除关联。保存后需为新地址重新设置密钥。",confirm:"确认更换") != nil else{cancelModelDraft(id:id,token:draftToken);return NSNull()}
            }
            if let draftToken,cancelledModelDrafts[draftToken] != nil{throw HostError.denied("此模型设置已取消，请重新获取模型目录")}
            do{
                if let pending{
                    try await persistCredentialThenConfiguration(pending.secret,connectionID:id,origin:origin,beforeCommit:{if let draftToken,cancelledModelDrafts[draftToken] != nil{throw HostError.denied("此模型设置已取消，请重新获取模型目录")}},persist:{try models.save(config,setDefault:p["setDefault"] as? Bool ?? false,credentialChanged:true)})
                }else{try models.save(config,setDefault:p["setDefault"] as? Bool ?? false)}
            }catch{
                cancelModelDraft(id:id,token:draftToken)
                throw error
            }
            if pending != nil || previous.map({!PublicModelStore.sameCapabilityBinding($0,config)})==true{capabilityJobs.removeValue(forKey:id)}
            cancelModelDraft(id:id,token:draftToken)
            if let oldOrigin,oldOrigin != origin{try? await vault.delete(connectionID:id,origin:oldOrigin)}
            return await modelList()
        }
        case "models.delete":return try await credentialOperations.perform(mutation:true){
            let id=try string(p,"connectionId"),config=try models.connection(id),origin=config["credentialOrigin"] as! String
            try await persistCredentialThenConfiguration(nil,connectionID:id,origin:origin){try models.delete(id)}
            capabilityJobs.removeValue(forKey:id)
            cancelModelDraft(id:id,token:nil)
            return await modelList()
        }
        case "models.credential":
            let id=try string(p,"connectionId"),action=try string(p,"action"),mutation=action=="set" || action=="delete"
            return try await credentialOperations.perform(mutation:mutation){
                let config=try models.connection(id),origin=config["credentialOrigin"] as! String
                switch action{
                case "set":
                    guard let secret=await NativeDialogs.alert(window:window,title:"设置模型 API Key",message:"密钥只保存到\(credentialStorageDescription)，并仅发送到：\(origin)\n网页和普通日志不会收到密钥。",confirm:credentialSaveAction,secure:true) else{return NSNull()}
                    try await changeCredential(secret,id:id,origin:origin)
                case "delete":try await changeCredential(nil,id:id,origin:origin)
                case "status":break
                default:throw HostError.invalid("不支持的密钥操作")
                };return ["status":await credentialStatus(id,origin)]
            }
        case "tasks.start":
            let kind=try string(p,"kind");guard ["model.check","discover","chat","generate","media.capture"].contains(kind),var input=p["input"] as? [String:Any] else{throw HostError.invalid("任务类型或输入无效")}
            if kind=="model.check"{
                guard input.count==1 else{throw HostError.invalid("验证只接受已保存连接的标识")}
                return try await startCapabilityCheck(connectionID:string(input,"connectionId"))
            }
            var arguments:[String:Any]=["kind":kind];if let ref=p["documentRef"]{arguments["documentRef"]=ref}
            if kind != "media.capture" && !(kind=="generate" && input["plan"] != nil){
                let selection=try await credentialOperations.perform{
                    guard let id=input["connectionId"] as? String ?? models.defaultID else{throw HostError.unavailable("请先在设置中配置模型连接")}
                    let config=try models.connection(id),origin=config["credentialOrigin"] as! String
                    let stored:Any?
                    do{
                        // Presence is checked first so a stalled Security call is a
                        // fast, credential-free refusal instead of a queued task.
                        guard try await vault.has(connectionID:id,origin:origin) else{throw HostError.unavailable("请先在原生安全窗口中设置此模型的密钥")}
                        stored=try await vault.read(connectionID:id,origin:origin)
                    }catch let timeout as KeychainOperationTimeout{
                        throw HostError.unavailable("系统钥匙串\(timeout.activity)响应超时；本次任务未发送到本地任务进程，请稍后重试。")
                    }
                    guard let secret=stored as? String else{throw HostError.unavailable("请先在原生安全窗口中设置此模型的密钥")}
                    return (id,config,secret)
                }
                input["connectionId"]=selection.0;arguments["connection"]=selection.1;arguments["credential"]=selection.2
            }
            arguments["input"]=input;return try await call(method,arguments)
        case "tasks.get","tasks.cancel":
            let jobID=try string(p,"jobId"),result=try await call(method,["jobId":jobID])
            if let record=result as? [String:Any],record["kind"] as? String=="model.check"{try await finishCapabilityCheck(record,jobID:jobID)}
            return result
        default:throw HostError.denied("此方法没有对网页开放")
        }
    }
    private func changeCredential(_ value:String?,id:String,origin:String)async throws{
        if models.capabilityReports[id] != nil{
            try await persistCredentialThenConfiguration(value,connectionID:id,origin:origin){try models.invalidateCapabilityReport(for:id)}
        }else if let value{try await vault.set(value,connectionID:id,origin:origin)}
        else{try await vault.delete(connectionID:id,origin:origin)}
        capabilityJobs.removeValue(forKey:id)
    }
    private func startCapabilityCheck(connectionID id:String)async throws->Any{
        try await credentialOperations.perform{
            let configuration=try models.connection(id),origin=configuration["credentialOrigin"] as! String
            if let current=capabilityJobs[id]{
                do{
                    if let record=try await call("tasks.get",["jobId":current]) as? [String:Any],
                       let status=record["status"] as? String,["queued","running"].contains(status){return record}
                }catch let failure as WorkerFailure where failure.code=="task_failed"{
                    // This exact lookup can reject a previously bound ID after the Worker prunes completed jobs.
                    capabilityJobs.removeValue(forKey:id)
                }
            }
            guard let secret=try await vault.read(connectionID:id,origin:origin) else{throw HostError.unavailable("请先为已保存的连接设置 API Key")}
            let args:[String:Any]=["kind":"model.check","connection":configuration,"credential":secret,
                                  "input":["connectionId":id,"id":UUID().uuidString.lowercased()]]
            _=try await initialize()
            guard let generation=worker.processGeneration else{throw HostError.unavailable("本地任务进程已停止")}
            let result=try await worker.request("tasks.start",params:args)
            guard worker.processGeneration==generation else{throw HostError.unavailable("本地任务进程已停止")}
            guard let record=result as? [String:Any],let jobID=record["jobId"] as? String,UUID(uuidString:jobID) != nil else{throw HostError.invalid("模型能力任务未返回有效标识")}
            capabilityJobs[id]=jobID
            return record
        }
    }
    private func finishCapabilityCheck(_ record:[String:Any],jobID:String)async throws{
        guard record["jobId"] as? String==jobID,let status=record["status"] as? String,
              ["succeeded","failed","cancelled"].contains(status),capabilityJobs.values.contains(jobID) else{return}
        try await credentialOperations.perform(mutation:true){
            guard let id=capabilityJobs.first(where:{$0.value==jobID})?.key else{return}
            defer{capabilityJobs.removeValue(forKey:id)}
            if status=="succeeded"{
                do{try models.recordCapabilityReport(record["result"],for:id)}
                catch{throw HostError.unavailable("模型能力已检查，但结果未能保存。请检查本地模型配置后重试。")}
            }
        }
    }
    func persistCredentialThenConfiguration(_ secret:String?,connectionID:String,origin:String,beforeCommit:()throws->Void={},persist:()throws->Void)async throws{
        let previous=try await vault.read(connectionID:connectionID,origin:origin)
        try beforeCommit()
        if let secret{try await vault.set(secret,connectionID:connectionID,origin:origin)}
        else{try await vault.delete(connectionID:connectionID,origin:origin)}
        do{try beforeCommit();try persist()}
        catch{
            do{
                if let previous{try await vault.set(previous,connectionID:connectionID,origin:origin)}
                else if secret != nil{try await vault.delete(connectionID:connectionID,origin:origin)}
            }catch{
                let operation=secret == nil ? "删除":"保存"
                throw HostError.unavailable("模型配置\(operation)失败，且系统钥匙串回滚未完成；请重新检查模型连接和 API Key 后再试。")
            }
            throw error
        }
    }
    private func credentialStatus(_ id:String,_ origin:String)async->String{do{return try await vault.has(connectionID:id,origin:origin) ? "set":"missing"}catch{return "unknown"}}
    private func pruneModelDrafts(){
        let now=Date(),expiredTokens=cancelledModelDrafts.compactMap{$0.value<=now ? $0.key:nil}
        for token in expiredTokens{cancelledModelDrafts.removeValue(forKey:token)}
        let expired=pendingModelCredentials.compactMap{now.timeIntervalSince($0.value.createdAt)>NativeDialogs.lifetime ? $0.key:nil}
        for id in expired{if let draft=pendingModelCredentials.removeValue(forKey:id),activeModelDrafts[id]==draft.draftToken{activeModelDrafts.removeValue(forKey:id)}}
    }
    private func cancelModelDraft(id:String,token:String?){
        pruneModelDrafts()
        var targets:Set<String>=[]
        if let token{targets.insert(token)}else{if let active=activeModelDrafts[id]{targets.insert(active)};if let pending=pendingModelCredentials[id]?.draftToken{targets.insert(pending)}}
        for draftToken in targets{cancelledModelDrafts[draftToken]=Date().addingTimeInterval(NativeDialogs.lifetime);if activeModelDrafts[id]==draftToken{activeModelDrafts.removeValue(forKey:id)};if pendingModelCredentials[id]?.draftToken==draftToken{pendingModelCredentials.removeValue(forKey:id)}}
        if cancelledModelDrafts.count>256{for old in cancelledModelDrafts.sorted(by:{$0.value<$1.value}).prefix(cancelledModelDrafts.count-256){cancelledModelDrafts.removeValue(forKey:old.key)}}
    }
    private func modelList()async->[String:Any]{
        var states:[String:String]=[:]
        for connection in models.connections{let id=connection["id"] as! String;states[id]=await credentialStatus(id,connection["credentialOrigin"] as! String)}
        var result:[String:Any]=["connections":models.connections,"credentialStates":states,"capabilityReports":models.capabilityReports.filter{states[$0.key]=="set"}]
        if let id=models.defaultID{result["defaultId"]=id}
        return result
    }
    private static func hashIfExists(_ url:URL)throws->String?{
        guard FileManager.default.fileExists(atPath:url.path) else{return nil};let file=try FileHandle(forReadingFrom:url);defer{try? file.close()};var hash=SHA256()
        while let chunk=try file.read(upToCount:1024*1024),!chunk.isEmpty{hash.update(data:chunk)};return hash.finalize().map{String(format:"%02x",$0)}.joined()
    }
}
