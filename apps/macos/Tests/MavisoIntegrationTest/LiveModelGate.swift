import AppKit
import Foundation
import Security
import MavisoNative

extension IntegrationVerifier {
    func descendants(_ view:NSView)->[NSView]{[view]+view.subviews.flatMap{descendants($0)}}
    func secureSheetVisible()->Bool{NSApp.windows.contains{$0.isVisible && ($0.contentView.map{descendants($0).contains{$0 is NSSecureTextField}} ?? false)}}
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
        try await clickElement("Array.from(document.querySelectorAll('label.field')).find(e=>e.querySelector('span')?.textContent===\(quoted)[0]).querySelector('input,textarea')")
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
    func syntheticReference(_ file:URL)throws{
        guard let bitmap=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:64,pixelsHigh:64,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:256,bitsPerPixel:32),let pixels=bitmap.bitmapData else{throw HostError.unavailable("Cannot create synthetic reference pixels")}
        for y in 0..<64{for x in 0..<64{let i=y*256+x*4;pixels[i]=y<32 ? 4:225;pixels[i+1]=y<32 ? 45:247;pixels[i+2]=y<32 ? 68:250;pixels[i+3]=255}}
        guard let png=bitmap.representation(using:.png,properties:[:]) else{throw HostError.unavailable("Cannot encode synthetic PNG")};try png.write(to:file)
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
        if (try await evaluate(controller.workspace,"!!document.querySelector('[data-testid=model-settings]')")) as? Bool != true{clickNative(try nativeButton("settings"));await pause()}
        try await clickElement("Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()==='添加连接')")
        try await fillPublicField("配置名称","Native acceptance (temporary)")
        try await fillPublicField("Base URL",origin)
        try await fillPublicField("模型 ID","deepseek-flash")
        // Only public form controls are populated here. The secret never enters a DOM,
        // JavaScript argument, clipboard, screenshot, command line, or worker environment.
        _=try await evaluate(controller.workspace,"(()=>{const s=Array.from(document.querySelectorAll('label.field')).find(e=>e.querySelector('span')?.textContent==='服务商').querySelector('select');s.value='deepseek';s.dispatchEvent(new Event('change',{bubbles:true}));})();void 0")
        try await clickElement("document.querySelector('details.advanced summary')")
        try await fillPublicField("超时（秒）","60")
        try await fillPublicField("最大输出 tokens","256")
        _=try await evaluate(controller.workspace,"(()=>{const s=Array.from(document.querySelectorAll('label.field')).find(e=>e.querySelector('span')?.textContent==='思考参数').querySelector('select');s.value='disabled';s.dispatchEvent(new Event('change',{bubbles:true}));})();void 0")
        try await clickElement("Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()==='保存连接')")
        try await wait("public connection saved"){(try? await self.evaluate(self.controller.workspace,"document.body.innerText.includes('已保存配置')")) as? Bool==true}
        let modelState=try await bridge("models.list") as! [String:Any],connections=modelState["connections"] as! [[String:Any]]
        guard let config=connections.first,let connectionID=config["id"] as? String,config["credentialOrigin"] as? String==origin,config["provider"] as? String=="deepseek",config["maxOutputTokens"] as? Int==256 else{throw HostError.invalid("Live acceptance public configuration did not match bounded official recipient")}
        try await clickElement("Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()==='在安全窗口中设置')")
        try await wait("actual native secure text field"){self.secureSheetVisible()}
        guard let sheet=NSApp.windows.first(where:{$0.isVisible && ($0.contentView.map{self.descendants($0).contains{$0 is NSSecureTextField}} ?? false)}),let content=sheet.contentView,let field=descendants(content).compactMap({$0 as? NSSecureTextField}).first,let save=descendants(content).compactMap({$0 as? NSButton}).first(where:{$0.title=="保存到钥匙串"}) else{throw HostError.unavailable("Native credential sheet missing")}
        field.stringValue=secret;save.performClick(nil)
        try await wait("native secure sheet closed"){!self.secureSheetVisible()}
        let status=try await bridge("models.credential",["connectionId":connectionID,"action":"status"]) as? [String:String]
        record("credential travels only through native secure field and temporary Keychain",status?["status"]=="set")
        guard status?["status"]=="set" else{throw HostError.unavailable("Native credential was not stored")}
        try await clickElement("Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()==='验证能力')")
        let capabilityJob=try await latestJob("model.check"),capabilities=capabilityJob["result"] as? [String:Any] ?? [:]
        for name in ["authentication","text","structuredOutput","image"]{let result=capabilities[name] as? [String:Any] ?? [:];record("live official capability "+name,result["status"] as? String=="verified",result["status"] as? String ?? "missing")}
        guard capabilityJob["status"] as? String=="succeeded",(capabilities["authentication"] as? [String:Any])?["status"] as? String=="verified" else{throw HostError.unavailable("Live official capability gate failed; remaining paid calls skipped")}
        try await capture("live-model-capabilities")
        clickNative(try nativeButton("settings"));await pause()
        try await clickElement("document.querySelector('[aria-label=\"新增工作页\"]')")
        try await clickElement("Array.from(document.querySelectorAll('.popover-menu button')).find(e=>e.textContent.includes('新对话'))")
        try await clickElement("document.querySelector('textarea[aria-label=\"聊天草稿\"]')")
        type("In one short sentence, explain why this section keeps source and analysis separate. Do not invent facts.")
        try await clickElement("Array.from(document.querySelectorAll('.chat-compose button')).find(e=>e.textContent.trim()==='发送')")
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
        // Fixture preparation uses native-owned private worker authority over a fresh,
        // synthetic test input. The generation request itself crosses the trusted UI bridge.
        let roots=try FileManager.default.contentsOfDirectory(at:privateRoot.appendingPathComponent("Documents"),includingPropertiesForKeys:nil)
        guard let root=roots.first,let current=try snapshot(),let sections=current["sections"] as? [[String:Any]],let section=sections.last else{throw HostError.invalid("Missing synthetic document session")}
        let documentRef=root.lastPathComponent,fixture=privateRoot.appendingPathComponent("public-synthetic-reference.png")
        try syntheticReference(fixture)
        let imported=try await service.worker.request("media.import",params:["documentRef":documentRef,"inputPaths":[fixture.path]]) as! [String:Any]
        guard let media=(imported["media"] as? [[String:Any]])?.first,media["state"] as? String=="verified",let mediaID=media["id"] as? String else{throw HostError.unavailable("Actual bundled decoder did not verify synthetic reference")}
        var snapshot=current;snapshot["media"]=(current["media"] as? [[String:Any]] ?? [])+[media];snapshot["sources"]=(current["sources"] as? [[String:Any]] ?? [])+(imported["sources"] as? [[String:Any]] ?? [])
        var planningConfig=config;planningConfig["maxOutputTokens"]=1024;_=try await bridge("models.save",["connection":planningConfig,"setDefault":true])
        let required=(section["blocks"] as? [[String:Any]])?.first?["id"] as? String
        let brief:[String:Any]=["format":"pptx","audience":"Software verification reviewers","takeaway":"Native isolation preserves source provenance","targetPages":1,"requiredBlockIds":required.map{[$0]} ?? [],"mustKeep":"Keep the actual selected paragraph unchanged","exclude":"Invented facts","visualDescription":"Use the supplied synthetic navy and pale cyan pixels as visual color inspiration. White background, readable dark text, one restrained page.","contentBalance":"text","referenceImageIds":[mediaID],"aspectRatio":"16:9","pageSize":"A4"]
        let request:[String:Any]=["id":"live-"+UUID().uuidString.lowercased(),"connectionId":connectionID,"snapshot":snapshot,"brief":brief]
        let generation=try await bridge("tasks.start",["kind":"generate","documentRef":documentRef,"input":request]) as! [String:Any]
        let generated=try await completedJob(generation["jobId"] as! String)
        record("live image-guided generation uses verified real pixels and native PDF preview",generated["status"] as? String=="succeeded",(generated["error"] as? [String:Any])?["code"] as? String ?? "")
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
        _=try await bridge("models.save",["connection":config,"setDefault":true])
        let chatInput:[String:Any]=["connectionId":connectionID,"snapshot":current,"sectionId":section["id"]!,"scope":"section","prompt":"Count all integers from 1 to 10000 slowly, separated by spaces.","history":[]]
        let cancelled=try await bridge("tasks.start",["kind":"chat","documentRef":documentRef,"input":chatInput]) as! [String:Any]
        let cancelledID=cancelled["jobId"] as! String;_=try await bridge("tasks.cancel",["jobId":cancelledID]);let cancelledResult=try await completedJob(cancelledID)
        record("live task cancellation does not publish a completed result",cancelledResult["status"] as? String=="cancelled" && cancelledResult["result"]==nil)
        var invalid=config;invalid["model"]="maviso-invalid-model-for-acceptance";_=try await bridge("models.save",["connection":invalid,"setDefault":true])
        let negative=try await bridge("tasks.start",["kind":"chat","documentRef":documentRef,"input":chatInput]) as! [String:Any],negativeResult=try await completedJob(negative["jobId"] as! String)
        record("invalid live model is visibly failed, not a fake success",negativeResult["status"] as? String=="failed",(negativeResult["error"] as? [String:Any])?["code"] as? String ?? "")
        _=try await bridge("models.save",["connection":config,"setDefault":true])
        let httpRaw=try await evaluate(controller.workspace,"JSON.stringify(window.__acceptanceHTTP)") as? String ?? "[]",http=try JSONSerialization.jsonObject(with:Data(httpRaw.utf8)) as? [[String:Any]] ?? []
        let maximum=http.compactMap{$0["count"] as? Int}.max() ?? 0
        record("actual official API HTTP budget never exceeds 16",maximum>0 && maximum<=16,"\(maximum) actual requests including retries")
        return ["status":checks.filter{$0.name.hasPrefix("live ")}.allSatisfy(\.passed) ? "passed":"failed","http":http,"maximum":16,"credentialRecipient":origin,"temporaryCredentialService":credentialService,"scope":"capability + actual UI chat/discovery + bridge-directed image generation/cancel/negative model; no test credential in page context"]
    }
}
