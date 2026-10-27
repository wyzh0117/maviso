import AppKit
import Foundation
import CryptoKit
import Security
import MavisoNative
import MavisoAcceptanceSupport

extension IntegrationVerifier {
    func descendants(_ view:NSView)->[NSView]{[view]+view.subviews.flatMap{descendants($0)}}
    func secureSheetVisible()->Bool{NSApp.windows.contains{$0.isVisible && ($0.contentView.map{descendants($0).contains{$0 is NSSecureTextField}} ?? false)}}
    func elementVisible(_ selector:String)async throws->Bool{
        let quoted=String(data:try JSONSerialization.data(withJSONObject:[selector]),encoding:.utf8)!
        return (try await evaluate(controller.workspace,"(()=>{const e=document.querySelector(\(quoted)[0]);if(!e||e.closest('[hidden]'))return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'})()")) as? Bool==true
    }
    func clickPublicButton(_ title:String,scope:String)async throws{
        let values=String(data:try JSONSerialization.data(withJSONObject:[scope+" button",title]),encoding:.utf8)!
        let expression="Array.from(document.querySelectorAll(\(values)[0])).find(e=>e.textContent.trim()===\(values)[1])"
        try await wait("visible enabled public control: "+title){
            (try? await self.evaluate(self.controller.workspace,"(()=>{const e=\(expression);if(!e||e.closest('[hidden]'))return false;const r=e.getBoundingClientRect();return !e.disabled&&r.width>0&&r.height>0})()")) as? Bool==true
        }
        try await clickElement(expression)
    }
    func bridge(_ method:String,_ params:[String:Any]=[:])async throws->Any{
        let identifier="__rpc"+UUID().uuidString.replacingOccurrences(of:"-",with:"")
        let data=try JSONSerialization.data(withJSONObject:["method":method,"params":params]),json=String(data:data,encoding:.utf8)!
        _=try await evaluate(controller.workspace,"(()=>{const r=\(json);window.maviso.request(r.method,r.params).then(value=>window.\(identifier)={done:true,value},error=>window.\(identifier)={done:true,error:{code:error.code,message:error.message}})})();void 0")
        try await wait(method,seconds:180){(try? await self.evaluate(self.controller.workspace,"window.\(identifier)?.done===true")) as? Bool==true}
        let text=try await evaluate(controller.workspace,"JSON.stringify(window.\(identifier))") as? String ?? "{}"
        let result=try JSONSerialization.jsonObject(with:Data(text.utf8)) as! [String:Any]
        if let error=result["error"] as? [String:Any]{throw HostError.unavailable(error["message"] as? String ?? "Native operation failed")}
        return result["value"] ?? NSNull()
    }
    func fillPublicField(_ label:String,_ value:String)async throws{
        let quoted=String(data:try JSONSerialization.data(withJSONObject:[label]),encoding:.utf8)!
        try await clickElement("Array.from(document.querySelectorAll('label.field')).find(e=>!e.closest('[hidden]')&&e.getBoundingClientRect().height>0&&e.querySelector('span')?.textContent===\(quoted)[0]).querySelector('input,textarea')")
        NSApp.sendAction(NSSelectorFromString("selectAll:"),to:nil,from:nil);type(value);await pause()
    }
    func completedJob(_ id:String)async throws->[String:Any]{
        let key=String(data:try JSONSerialization.data(withJSONObject:[id]),encoding:.utf8)!
        try await wait("live job terminal",seconds:180){(try? await self.evaluate(self.controller.workspace,"['succeeded','failed','cancelled'].includes(window.__liveJobs?.[\(key)[0]]?.status)")) as? Bool==true}
        let raw=try await evaluate(controller.workspace,"JSON.stringify(window.__liveJobs[\(key)[0]])") as? String ?? "{}"
        return try JSONSerialization.jsonObject(with:Data(raw.utf8)) as! [String:Any]
    }
    func latestJob(_ kind:String)async throws->[String:Any]{
        try await wait("live "+kind+" job start"){(try? await self.evaluate(self.controller.workspace,"Object.values(window.__liveJobs||{}).some(x=>x.kind==='\(kind)')")) as? Bool==true}
        let id=try await evaluate(controller.workspace,"Object.values(window.__liveJobs).filter(x=>x.kind==='\(kind)').at(-1).jobId") as! String
        return try await completedJob(id)
    }
    func actualHTTPCount()async throws->Int{(try await evaluate(controller.workspace,"Math.max(0,...(window.__acceptanceHTTP||[]).map(x=>x.count))")) as? Int ?? 0}
    func sendVisibleChatAndWait()async throws->[String:Any]{
        _=try await evaluate(controller.workspace,"window.__jobsBeforeSend=Object.keys(window.__liveJobs||{});void 0")
        try await clickElement("Array.from(document.querySelectorAll('.right-panel:not([hidden]) .chat-compose button')).find(e=>e.textContent.trim()==='发送')")
        try await wait("new actual UI chat job"){(try? await self.evaluate(self.controller.workspace,"Object.values(window.__liveJobs||{}).some(x=>x.kind==='chat'&&!window.__jobsBeforeSend.includes(x.jobId))")) as? Bool==true}
        let id=try await evaluate(controller.workspace,"Object.values(window.__liveJobs).find(x=>x.kind==='chat'&&!window.__jobsBeforeSend.includes(x.jobId)).jobId") as! String
        return try await completedJob(id)
    }
    func syntheticReference(_ file:URL)throws{
        guard let bitmap=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:64,pixelsHigh:64,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:256,bitsPerPixel:32),let pixels=bitmap.bitmapData else{throw HostError.unavailable("Cannot create synthetic reference pixels")}
        for y in 0..<64{for x in 0..<64{let i=y*256+x*4;pixels[i]=y<32 ? 4:225;pixels[i+1]=y<32 ? 45:247;pixels[i+2]=y<32 ? 68:250;pixels[i+3]=255}}
        guard let png=bitmap.representation(using:.png,properties:[:]) else{throw HostError.unavailable("Cannot encode synthetic PNG")};try png.write(to:file)
    }
    func exportGeneratedThroughNativePicker(_ result:[String:Any])async throws{
        guard let requestID=result["requestId"] as? String,let files=result["outputs"] as? [[String:Any]],!files.isEmpty else{throw HostError.invalid("Missing validated output manifest")}
        let approved=output.appendingPathComponent("approved-generated-export",isDirectory:true)
        try FileManager.default.createDirectory(at:approved,withIntermediateDirectories:true)
        try await clickElement("Array.from(document.querySelectorAll('.preview-toolbar button')).find(e=>e.textContent==='导出文件')")
        try await wait("actual native export directory picker"){NSApp.windows.contains{$0 is NSOpenPanel && $0.isVisible}}
        guard let panel=NSApp.windows.compactMap({$0 as? NSOpenPanel}).first(where:{$0.isVisible}),panel.canChooseDirectories,!panel.canChooseFiles else{throw HostError.invalid("Export did not request explicit directory consent")}
        try await navigatePicker(panel,to:approved)
        try await confirmNativePanel(panel)
        guard panel.urls.contains(where:{AcceptancePath.matches($0,approved)}) else{throw HostError.denied("Export picker returned a different directory")}
        try await wait("native export complete",seconds:60){(try? await self.evaluate(self.controller.workspace,"document.querySelector('.notice')?.textContent.includes('已导出到')")) as? Bool==true}
        let destination=approved.appendingPathComponent("Maviso-"+String(requestID.prefix(8))).resolvingSymlinksInPath(),prefix="outputs/"+requestID+"/"
        var verified:[[String:Any]]=[]
        for entry in files{
            guard let path=entry["relativePath"] as? String,path.hasPrefix(prefix),let expected=entry["sha256"] as? String else{throw HostError.invalid("Invalid output manifest path/hash")}
            let relative=String(path.dropFirst(prefix.count)),file=destination.appendingPathComponent(relative).resolvingSymlinksInPath().standardizedFileURL
            guard file.path.hasPrefix(destination.path+"/"),(try? file.resourceValues(forKeys:[.isRegularFileKey]).isRegularFile)==true else{throw HostError.denied("Export file is not inside approved destination")}
            let actual=SHA256.hash(data:try Data(contentsOf:file)).map{String(format:"%02x",$0)}.joined()
            guard actual==expected else{throw HostError.invalid("Exported file differs from validated output")}
            verified.append(["relativePath":relative,"sha256":actual])
        }
        let paths=verified.compactMap{$0["relativePath"] as? String}
        record("live actual UI export preserves validated PPTX PDF and style guide bytes",paths.contains{$0.hasSuffix(".pptx")} && paths.contains{$0.hasSuffix(".pdf")} && paths.contains("style-guide.md"),"\(verified.count) ordinary files verified in explicitly approved directory")
        try JSONSerialization.data(withJSONObject:verified,options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("native-export-hashes.json"))
        try await capture("live-native-export-complete")
    }
    func runLiveModelGate(secret:String,service:NativeHostServices,credentialService:String)async throws->[String:Any]{
        let origin="https://api.deepseek.com"
        try Data(credentialService.utf8).write(to:output.appendingPathComponent("temporary-keychain-service.txt"))
        var cleanupDone=false
        defer{
            let status=SecItemDelete([kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:credentialService] as CFDictionary)
            cleanupDone=status==errSecSuccess || status==errSecItemNotFound
            record("temporary model Keychain service cleaned",cleanupDone)
            try? Data((cleanupDone ? "true":"false").utf8).write(to:output.appendingPathComponent("keychain-cleanup.txt"))
        }
        _=try await evaluate(controller.workspace,"window.__liveJobs={};window.__acceptanceHTTP=[];window.maviso.on('job.updated',x=>window.__liveJobs[x.jobId]=x);window.maviso.on('acceptance.http',x=>window.__acceptanceHTTP.push(x));void 0")
        if !(try await elementVisible(".settings-container [data-testid=model-settings]")){clickNative(try nativeButton("settings"))}
        try await wait("native model settings visibly opened"){(try? await self.elementVisible(".settings-container [data-testid=model-settings]"))==true}
        try await clickPublicButton("添加连接",scope:".settings-container:not([hidden])")
        try await fillPublicField("配置名称","Native acceptance (temporary)")
        try await fillPublicField("Base URL",origin)
        try await fillPublicField("模型 ID","deepseek-flash")
        // Only public form controls are populated here. The secret never enters a DOM,
        // JavaScript argument, clipboard, screenshot, command line, or worker environment.
        _=try await evaluate(controller.workspace,"(()=>{const s=Array.from(document.querySelectorAll('.settings-container:not([hidden]) label.field')).find(e=>e.querySelector('span')?.textContent==='服务商').querySelector('select');s.value='deepseek';s.dispatchEvent(new Event('change',{bubbles:true}));})();void 0")
        try await clickElement("document.querySelector('.settings-container:not([hidden]) details.advanced summary')")
        try await fillPublicField("超时（秒）","60")
        try await fillPublicField("最大输出 tokens","256")
        _=try await evaluate(controller.workspace,"(()=>{const s=Array.from(document.querySelectorAll('.settings-container:not([hidden]) label.field')).find(e=>e.querySelector('span')?.textContent==='思考参数').querySelector('select');s.value='disabled';s.dispatchEvent(new Event('change',{bubbles:true}));})();void 0")
        try await clickPublicButton("保存连接",scope:".settings-container:not([hidden])")
        try await wait("public connection saved"){(try? await self.evaluate(self.controller.workspace,"document.querySelector('.settings-container:not([hidden])')?.innerText.includes('已保存配置')===true")) as? Bool==true}
        let modelState=try await bridge("models.list") as! [String:Any],connections=modelState["connections"] as! [[String:Any]]
        guard let config=connections.first,let connectionID=config["id"] as? String,config["credentialOrigin"] as? String==origin,config["provider"] as? String=="deepseek",config["maxOutputTokens"] as? Int==256 else{throw HostError.invalid("Live acceptance public configuration did not match bounded official recipient")}
        try await clickPublicButton("在安全窗口中设置",scope:".settings-container:not([hidden])")
        try await wait("actual native secure text field"){self.secureSheetVisible()}
        guard let sheet=NSApp.windows.first(where:{$0.isVisible && ($0.contentView.map{self.descendants($0).contains{$0 is NSSecureTextField}} ?? false)}),let content=sheet.contentView,let field=descendants(content).compactMap({$0 as? NSSecureTextField}).first,let save=descendants(content).compactMap({$0 as? NSButton}).first(where:{$0.title=="保存到钥匙串"}) else{throw HostError.unavailable("Native credential sheet missing")}
        field.stringValue=secret;save.performClick(nil)
        try await wait("native secure sheet closed"){!self.secureSheetVisible()}
        let status=try await bridge("models.credential",["connectionId":connectionID,"action":"status"]) as? [String:String]
        record("credential travels only through native secure field and temporary Keychain",status?["status"]=="set")
        guard status?["status"]=="set" else{throw HostError.unavailable("Native credential was not stored")}
        try await clickPublicButton("验证能力",scope:".settings-container:not([hidden])")
        let capabilityJob=try await latestJob("model.check"),capabilities=capabilityJob["result"] as? [String:Any] ?? [:]
        for name in ["authentication","text","structuredOutput","image"]{let result=capabilities[name] as? [String:Any] ?? [:];record("live official capability "+name,result["status"] as? String=="verified",result["status"] as? String ?? "missing")}
        guard capabilityJob["status"] as? String=="succeeded",(capabilities["authentication"] as? [String:Any])?["status"] as? String=="verified" else{throw HostError.unavailable("Live official capability gate failed; remaining paid calls skipped")}
        try await capture("live-model-capabilities")
        clickNative(try nativeButton("settings"))
        try await wait("native workspace visibly restored after settings"){(try? await self.elementVisible(".workspace-grid"))==true}
        try await clickElement("document.querySelector('[aria-label=\"新增工作页\"]')")
        try await clickElement("Array.from(document.querySelectorAll('.popover-menu button')).find(e=>e.textContent.includes('新对话'))")
        try await clickElement("document.querySelector('.right-panel:not([hidden]) textarea[aria-label=\"聊天草稿\"]')")
        type("In one short sentence, explain why this section keeps source and analysis separate. Do not invent facts.")
        try await clickElement("Array.from(document.querySelectorAll('.right-panel:not([hidden]) .chat-compose button')).find(e=>e.textContent.trim()==='发送')")
        let chat=try await latestJob("chat")
        record("live scoped chat through actual UI",chat["status"] as? String=="succeeded")
        try await capture("live-scoped-chat")
        try await clickElement("Array.from(document.querySelectorAll('[role=tab]')).find(e=>e.textContent.includes('发现资料'))")
        try await clickElement("document.querySelector('input[aria-label=\"检索关键词\"]')")
        type("Use one focused query for primary documentation about WebKit WKWebView content worlds and isolation.")
        try await clickElement("document.querySelector('[aria-label=\"开始检索\"]')")
        let discovery=try await latestJob("discover")
        record("live discovery uses real search and bounded source fetch",discovery["status"] as? String=="succeeded")
        try await capture("live-discovery")
        // The original public synthetic image enters through the real native picker
        // and UI import action; the Brief selects its verified media ID in live state.
        let roots=try FileManager.default.contentsOfDirectory(at:privateRoot.appendingPathComponent("Documents"),includingPropertiesForKeys:nil)
        guard let root=roots.first else{throw HostError.invalid("Missing synthetic document session")}
        let documentRef=root.lastPathComponent,fixture=privateRoot.appendingPathComponent("public-synthetic-reference.png")
        try syntheticReference(fixture)
        try await clickElement("Array.from(document.querySelectorAll('button')).find(e=>e.textContent.includes('导入本地媒体'))")
        try await selectFileInNativePanel(fixture)
        try await wait("actual UI image import verified",seconds:90){guard let current=try? self.snapshot(),let media=current["media"] as? [[String:Any]] else{return false};return media.contains{$0["kind"] as? String=="image" && $0["state"] as? String=="verified"}}
        guard let current=try snapshot(),let sections=current["sections"] as? [[String:Any]],let section=sections.last,let media=(current["media"] as? [[String:Any]])?.first(where:{$0["kind"] as? String=="image" && $0["state"] as? String=="verified"}) else{throw HostError.invalid("Actual media import did not reach the document")}
        var planningConfig=config;planningConfig["maxOutputTokens"]=1024;_=try await bridge("models.save",["connection":planningConfig,"setDefault":true])
        let stage=controller.glassHeader.stageControl
        click(stage.convert(NSPoint(x:stage.bounds.width*0.75,y:stage.bounds.midY),to:controller.window!.contentView!))
        try await wait("actual generation Brief visible"){(try? await self.evaluate(self.controller.workspace,"document.querySelector('.brief-pane')?.getBoundingClientRect().height>0")) as? Bool==true}
        try await fillPublicField("受众 · 必填","Software verification reviewers")
        try await fillPublicField("希望记住的一句话 · 必填","Native isolation preserves source provenance")
        try await fillPublicField("目标页数","1")
        try await fillPublicField("必须保留","Keep the actual selected paragraph unchanged")
        try await fillPublicField("不要出现","Invented facts")
        try await fillPublicField("用一句话描述视觉","Use the selected synthetic navy and pale cyan pixels as visual color inspiration. White background, readable dark text, one restrained page.")
        try await clickElement("Array.from(document.querySelectorAll('.brief-pane details')).find(e=>e.querySelector('summary')?.textContent.includes('必留内容块')).querySelector('summary')")
        try await clickElement("Array.from(document.querySelectorAll('.brief-pane label.checkbox')).find(e=>e.textContent.includes('Native integration')).querySelector('input')")
        try await clickElement("Array.from(document.querySelectorAll('.brief-pane details')).find(e=>e.querySelector('summary')?.textContent.includes('视觉参考图')).querySelector('summary')")
        let title=String(data:try JSONSerialization.data(withJSONObject:[media["title"] as? String ?? ""]),encoding:.utf8)!
        try await clickElement("Array.from(document.querySelectorAll('.brief-pane label.checkbox')).find(e=>e.textContent.includes(\(title)[0])).querySelector('input')")
        try await capture("live-generation-brief-before-submit")
        clickNative(try nativeButton("primary"))
        let generated=try await latestJob("generate")
        record("live actual Brief submission uses verified real pixels and native PDF preview",generated["status"] as? String=="succeeded",(generated["error"] as? [String:Any])?["code"] as? String ?? "")
        if let result=generated["result"] as? [String:Any]{
            let safe=try JSONSerialization.data(withJSONObject:result,options:[.prettyPrinted,.sortedKeys]);try safe.write(to:output.appendingPathComponent("live-generation-result.json"))
            for (index,path) in (result["previewPaths"] as? [String] ?? []).enumerated(){
                let file=root.appendingPathComponent(path).resolvingSymlinksInPath().standardizedFileURL
                guard file.path.hasPrefix(root.resolvingSymlinksInPath().path+"/"),file.pathExtension=="png" else{throw HostError.denied("Invalid preview artifact")}
                try Data(contentsOf:file).write(to:output.appendingPathComponent("live-generated-page-\(index+1).png"))
            }
            for item in result["outputs"] as? [[String:Any]] ?? []{if let path=item["relativePath"] as? String,path.hasSuffix(".pptx"){
                let file=root.appendingPathComponent(path).resolvingSymlinksInPath().standardizedFileURL
                guard file.path.hasPrefix(root.resolvingSymlinksInPath().path+"/") else{throw HostError.denied("Invalid generated artifact")}
                try Data(contentsOf:file).write(to:output.appendingPathComponent("live-generated.pptx"))
            }}
        }
        if generated["status"] as? String=="succeeded"{
            try await wait("actual generated page image displayed",seconds:30){(try? await self.evaluate(self.controller.workspace,"Array.from(document.querySelectorAll('.actual-preview')).some(i=>i.complete&&i.naturalWidth>0)")) as? Bool==true}
            try await capture("live-generated-native-preview")
            guard let result=generated["result"] as? [String:Any] else{throw HostError.invalid("Missing generated result")}
            try await exportGeneratedThroughNativePicker(result)
        }
        _=try await bridge("models.save",["connection":config,"setDefault":true])
        let chatInput:[String:Any]=["connectionId":connectionID,"snapshot":current,"sectionId":section["id"]!,"scope":"section","prompt":"Count all integers from 1 to 10000 slowly, separated by spaces.","history":[]]
        let cancellationBefore=try await actualHTTPCount()
        let cancelled=try await bridge("tasks.start",["kind":"chat","documentRef":documentRef,"input":chatInput]) as! [String:Any]
        let cancelledID=cancelled["jobId"] as! String;_=try await bridge("tasks.cancel",["jobId":cancelledID]);let cancelledResult=try await completedJob(cancelledID)
        let cancellationAfter=try await actualHTTPCount()
        record("live configured task cancellation does not publish a result",cancelledResult["status"] as? String=="cancelled" && cancelledResult["result"]==nil,"\(cancellationAfter-cancellationBefore) actual HTTP requests before cancellation; zero means cancellation before provider dispatch")
        var invalid=config;invalid["model"]="maviso-invalid-model-for-acceptance";_=try await bridge("models.save",["connection":invalid,"setDefault":true])
        click(stage.convert(NSPoint(x:stage.bounds.width*0.25,y:stage.bounds.midY),to:controller.window!.contentView!));await pause()
        try await clickElement("Array.from(document.querySelectorAll('[role=tab]')).find(e=>e.textContent.includes('对话 1'))")
        let negativePrompt="Reply with one short sentence about preserving provenance."
        try await clickElement("document.querySelector('.right-panel:not([hidden]) textarea[aria-label=\"聊天草稿\"]')")
        NSApp.sendAction(NSSelectorFromString("selectAll:"),to:nil,from:nil);type(negativePrompt)
        let negativeBefore=try await actualHTTPCount(),negativeResult=try await sendVisibleChatAndWait(),negativeAfter=try await actualHTTPCount()
        let providerRejected=AcceptanceEvidence.isInvalidModelRejection(job:negativeResult,before:negativeBefore,after:negativeAfter)
        record("live invalid model receives actual provider 400/404 rejection",providerRejected,(negativeResult["error"] as? [String:Any])?["code"] as? String ?? "missing")
        try await wait("actual Chat error card and retained draft"){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('.right-panel:not([hidden]) .job-inline.failed')&&document.querySelector('.right-panel:not([hidden]) textarea')?.value.length>0")) as? Bool==true}
        let retained=try await evaluate(controller.workspace,"document.querySelector('.right-panel:not([hidden]) textarea').value") as? String
        record("live provider failure retains the exact Chat draft",providerRejected && retained==negativePrompt)
        try await capture("live-invalid-model-visible-error")
        // Never use a retry to turn budget/transport failures into provider-rejection evidence.
        guard providerRejected else{throw HostError.unavailable("Invalid-model negative was not a newly observed provider rejection")}
        _=try await bridge("models.save",["connection":config,"setDefault":true])
        let recovered=try await sendVisibleChatAndWait()
        record("live corrected model retries the retained draft through actual UI",recovered["status"] as? String=="succeeded")
        try await capture("live-model-error-recovered")
        let httpRaw=try await evaluate(controller.workspace,"JSON.stringify(window.__acceptanceHTTP)") as? String ?? "[]",http=try JSONSerialization.jsonObject(with:Data(httpRaw.utf8)) as? [[String:Any]] ?? []
        let maximum=http.compactMap{$0["count"] as? Int}.max() ?? 0
        record("actual official API HTTP ledger is sequential and never exceeds 16",AcceptanceEvidence.hasSequentialHTTPTrace(http),"\(http.count) observed requests including retries; largest counter \(maximum)")
        return ["status":checks.filter{$0.name.hasPrefix("live ")}.allSatisfy(\.passed) ? "passed":"failed","http":http,"maximum":16,"credentialRecipient":origin,"temporaryCredentialService":credentialService,"scope":"capability + actual UI chat/discovery/Brief generation/provider failure and retry; cancellation is bridge-directed and labelled by observed HTTP count; no test credential in page context"]
    }
}
