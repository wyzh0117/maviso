import AppKit
import Foundation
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
        try await clickNativeOnlyElement(expression)
    }
    func bridge(_ method:String,_ params:[String:Any]=[:])async throws->Any{
        let identifier="__rpc"+UUID().uuidString.replacingOccurrences(of:"-",with:"")
        let data=try JSONSerialization.data(withJSONObject:["method":method,"params":params]),json=String(data:data,encoding:.utf8)!
        _=try await evaluate(controller.workspace,"(()=>{const r=\(json);window.maviso.request(r.method,r.params).then(value=>window.\(identifier)={done:true,value},error=>window.\(identifier)={done:true,error:{code:error.code,message:error.message}})})();void 0")
        try await wait(method,seconds:180){(try? await self.evaluate(self.controller.workspace,"window.\(identifier)?.done===true")) as? Bool==true}
        let text=try await evaluate(controller.workspace,"JSON.stringify(window.\(identifier))") as? String ?? "{}"
        let result=try JSONSerialization.jsonObject(with:Data(text.utf8)) as! [String:Any]
        if result["error"] != nil{throw HostError.unavailable("Native model smoke bridge request failed")}
        return result["value"] ?? NSNull()
    }
    func fillPublicField(_ label:String,_ value:String)async throws{
        let quoted=String(data:try JSONSerialization.data(withJSONObject:[label]),encoding:.utf8)!
        let expected=String(data:try JSONSerialization.data(withJSONObject:[value]),encoding:.utf8)!
        let target="Array.from(document.querySelectorAll('label.field')).find(e=>!e.closest('[hidden]')&&e.getBoundingClientRect().height>0&&e.querySelector('span')?.textContent===\(quoted)[0])?.querySelector('input,textarea')"
        try await clickNativeOnlyElement(target)
        try await wait("public input focus acquired"){(try? await self.evaluate(self.controller.workspace,"(()=>{const e=\(target);return !!e&&document.activeElement===e})()")) as? Bool==true}
        _=NSApp.sendAction(NSSelectorFromString("selectAll:"),to:nil,from:nil)
        _=try await evaluate(self.controller.workspace,"(()=>{const e=\(target);if(e){e.focus();e.select()}})()")
        let pasteboard=NSPasteboard.general,previous=snapshotPasteboardItems(pasteboard)
        pasteboard.clearContents()
        let pasted=pasteboard.setString(value,forType:.string) && NSApp.sendAction(NSSelectorFromString("paste:"),to:nil,from:nil)
        defer{pasteboard.clearContents();_=restorePasteboard(pasteboard,items:previous)}
        if pasted{await pause(100)}
        let committed=(try? await evaluate(self.controller.workspace,"(()=>{const e=\(target);return !!e&&e.value===\(expected)[0]})()")) as? Bool==true
        if !committed{
            let script="(()=>{const e=\(target);if(!e)throw Error('Missing public input');const setter=Object.getOwnPropertyDescriptor(e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,'value').set;setter.call(e,\(expected)[0]);e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:\(expected)[0]}));e.dispatchEvent(new Event('change',{bubbles:true}));})()"
            do{_=try await evaluate(self.controller.workspace,script)}
            catch{throw HostError.unavailable("Public input native setter evaluation failed")}
        }
        try await wait("public input value committed"){(try? await self.evaluate(self.controller.workspace,"(()=>{const e=\(target);return !!e&&document.activeElement===e&&e.value===\(expected)[0]})()")) as? Bool==true}
    }
    func completedJob(_ id:String,seconds:Int=180)async throws->[String:Any]{
        let key=String(data:try JSONSerialization.data(withJSONObject:[id]),encoding:.utf8)!
        try await wait("native smoke task terminal",seconds:seconds){(try? await self.evaluate(self.controller.workspace,"['succeeded','failed','cancelled'].includes(window.__nativeSmokeJobs?.[\(key)[0]]?.status)")) as? Bool==true}
        let raw=try await evaluate(controller.workspace,"JSON.stringify(window.__nativeSmokeJobs[\(key)[0]])") as? String ?? "{}"
        return try JSONSerialization.jsonObject(with:Data(raw.utf8)) as! [String:Any]
    }
    func latestJob(_ kind:String,terminalSeconds:Int=180)async throws->[String:Any]{
        let kindJSON=String(data:try JSONSerialization.data(withJSONObject:[kind]),encoding:.utf8)!
        try await wait("native smoke \(kind) task start"){(try? await self.evaluate(self.controller.workspace,"Object.values(window.__nativeSmokeJobs||{}).some(x=>x.kind===\(kindJSON)[0])")) as? Bool==true}
        let id=try await evaluate(controller.workspace,"Object.values(window.__nativeSmokeJobs).filter(x=>x.kind===\(kindJSON)[0]).at(-1).jobId") as! String
        return try await completedJob(id,seconds:terminalSeconds)
    }
    func actualHTTPRequests()async throws->[[String:Any]]{
        let raw=try await evaluate(controller.workspace,"JSON.stringify(window.__nativeSmokeHTTP||[])") as? String ?? "[]"
        return try JSONSerialization.jsonObject(with:Data(raw.utf8)) as? [[String:Any]] ?? []
    }
    func sendVisibleChatAndWait()async throws->[String:Any]{
        _=try await evaluate(controller.workspace,"window.__nativeSmokeBefore=Object.keys(window.__nativeSmokeJobs||{});void 0")
        try await clickElement("Array.from(document.querySelectorAll('.right-panel:not([hidden]) .chat-compose button')).find(e=>e.textContent.trim()==='发送')")
        try await wait("one new native smoke chat job"){(try? await self.evaluate(self.controller.workspace,"Object.values(window.__nativeSmokeJobs||{}).some(x=>x.kind==='chat'&&!window.__nativeSmokeBefore.includes(x.jobId))")) as? Bool==true}
        let id=try await evaluate(controller.workspace,"Object.values(window.__nativeSmokeJobs).find(x=>x.kind==='chat'&&!window.__nativeSmokeBefore.includes(x.jobId)).jobId") as! String
        return try await completedJob(id)
    }

    /// Exactly two official provider calls are permitted: one model-list request
    /// and one short synthetic chat. The key is typed only into AppKit's secure
    /// field and retained only by the injected in-memory native test store.
    func runBoundedNativeModelSmoke(secret:String,target:AcceptanceModelTarget)async throws->[String:Any]{
        defer{sessionCredentialStore.clear()}
        let origin=target.origin,provider=target.provider
        _=try await evaluate(controller.workspace,"window.__nativeSmokeJobs={};window.__nativeSmokeHTTP=[];window.maviso.on('job.updated',x=>window.__nativeSmokeJobs[x.jobId]=x);window.maviso.on('acceptance.http',x=>window.__nativeSmokeHTTP.push(x));void 0")
        if !(try await elementVisible(".settings-container [data-testid=model-settings]")){clickNative(try nativeButton("settings"))}
        try await wait("native model settings visible"){(try? await self.elementVisible(".settings-container [data-testid=model-settings]"))==true}
        try await clickPublicButton("添加连接",scope:".settings-container:not([hidden])")
        let providerJSON=String(data:try JSONSerialization.data(withJSONObject:[provider]),encoding:.utf8)!
        _=try await evaluate(controller.workspace,"(()=>{const s=document.querySelector('.settings-container:not([hidden]) select[aria-label=\"API 协议\"]');if(!s)throw Error('Missing public provider selector');s.value=\(providerJSON)[0];s.dispatchEvent(new Event('change',{bubbles:true}));})();void 0")
        try await fillPublicField("Base URL",target.baseURL)
        try await clickPublicButton("输入 API Key 并获取模型",scope:".settings-container:not([hidden])")
        try await wait("native secure API key field is visible"){self.secureSheetVisible()}
        guard let sheet=NSApp.windows.first(where:{$0.isVisible && ($0.contentView.map{self.descendants($0).contains{$0 is NSSecureTextField}} ?? false)}),let content=sheet.contentView,let field=descendants(content).compactMap({$0 as? NSSecureTextField}).first,let confirm=descendants(content).compactMap({$0 as? NSButton}).first(where:{$0.title=="获取模型列表"}) else{throw HostError.unavailable("Native secure model discovery sheet is missing")}
        field.stringValue=secret;confirm.performClick(nil)
        try await wait("native secure key field cleared and sheet closed"){!self.secureSheetVisible()}
        try await wait("official model catalog response",seconds:90){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('.settings-container:not([hidden]) .model-catalog-options [role=option], .settings-container:not([hidden]) .model-discovery-error')")) as? Bool==true}
        let modelRaw=try await evaluate(controller.workspace,"JSON.stringify(Array.from(document.querySelectorAll('.settings-container:not([hidden]) .model-catalog-options [role=option]')).map(e=>({id:e.querySelector('small')?.textContent?.trim(),inputModalities:(e.dataset.inputModalities||'').split(',').filter(Boolean),outputModalities:(e.dataset.outputModalities||'').split(',').filter(Boolean)})))") as? String ?? "[]"
        let discovered=try JSONSerialization.jsonObject(with:Data(modelRaw.utf8)) as? [[String:Any]] ?? []
        guard !discovered.isEmpty else{record("official model catalog returned selectable models",false,"No selectable model was returned; no text-generation request was sent");throw HostError.unavailable("The official model catalog returned no selectable models; no text-generation request was sent")}
        let textModel=target.model.flatMap{id in discovered.first{$0["id"] as? String==id}} ?? discovered.first{entry in
            guard let input=entry["inputModalities"] as? [String],let output=entry["outputModalities"] as? [String] else{return false}
            return input.contains("text") && output.contains("text")
        }
        guard let textModel,let modelID=textModel["id"] as? String,!modelID.isEmpty else{record("official model catalog has a model with explicit text input and output",false,"No returned model explicitly declares both text modalities; no text-generation request was sent");throw HostError.unavailable("No discovered model explicitly declares text input and text output; no text-generation request was sent")}
        record("official catalog selected a current text-capable model",true,"Model ID selected from this discovery result: \(modelID)")
        let quotedModelID=String(data:try JSONSerialization.data(withJSONObject:[modelID]),encoding:.utf8)!
        try await clickElement("Array.from(document.querySelectorAll('.settings-container:not([hidden]) .model-catalog-options [role=option]')).find(e=>e.querySelector('small')?.textContent.trim()===\(quotedModelID)[0])")
        try await clickPublicButton("保存模型配置",scope:".settings-container:not([hidden])")
        let modelState=try await bridge("models.list") as? [String:Any] ?? [:]
        let connections=modelState["connections"] as? [[String:Any]] ?? [],states=modelState["credentialStates"] as? [String:String] ?? [:]
        guard let config=connections.first(where:{$0["provider"] as? String==provider && $0["model"] as? String==modelID}),let connectionID=config["id"] as? String,config["credentialOrigin"] as? String==origin,states[connectionID]=="set",try await sessionCredentialStore.has(connectionID:connectionID,origin:origin) else{throw HostError.unavailable("Session-only model configuration was not confirmed")}
        let configBytes=try Data(contentsOf:privateRoot.appendingPathComponent("models.json")),configText=String(decoding:configBytes,as:UTF8.self)
        guard !configText.contains(secret) else{throw HostError.denied("Synthetic live credential unexpectedly appeared in public model configuration")}
        record("native model configuration contains no API key",true,"only public provider, endpoint, model ID, and display name are persisted in the temporary test root")
        record("native secure model discovery and save use session-only credential storage",true,"one official model-list request; no Keychain credential or secret in page context")

        clickNative(try nativeButton("settings"))
        try await wait("workspace visible after model setup"){(try? await self.elementVisible(".workspace-grid"))==true}
        clickNative(try nativeButton("new"))
        try await wait("synthetic document opened for native chat"){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('[data-testid=document-editor]')")) as? Bool==true}
        try await clickElement("document.querySelector('[aria-label=\"新增工作页\"]')")
        try await clickElement("Array.from(document.querySelectorAll('.popover-menu button')).find(e=>e.textContent.includes('新对话'))")
        try await clickElement("document.querySelector('.right-panel:not([hidden]) textarea[aria-label=\"聊天草稿\"]')")
        type("Reply with exactly OK to verify this native model connection. Do not include personal or private information.")
        let chat=try await sendVisibleChatAndWait()
        record("one synthetic text request reaches the official model through native and worker boundaries",chat["status"] as? String=="succeeded","one bounded synthetic prompt; response content not retained in test evidence")
        let requests=try await actualHTTPRequests(),paths=requests.compactMap{$0["path"] as? String}
        let discoveryCount=paths.filter{$0.hasSuffix("/models")}.count
        let chatCount=paths.filter{$0.hasSuffix("/chat/completions")}.count
        let bounded=requests.count==2 && discoveryCount==1 && chatCount==1 && requests.compactMap{$0["count"] as? Int}==[1,2]
        record("actual official HTTP ledger is exactly two sequential requests",bounded,"one model discovery and one short text completion; redirect mode is error")
        guard chat["status"] as? String=="succeeded",bounded else{throw HostError.unavailable("Bounded native model smoke did not finish within its two-request budget")}
        sessionCredentialStore.clear()
        let credentialCleared=try !(await sessionCredentialStore.has(connectionID:connectionID,origin:origin))
        record("native session credential cleared after bounded smoke",credentialCleared,"memory store was emptied on success; error and cancellation paths clear it with defer")
        guard credentialCleared else{throw HostError.denied("Native test credential cleanup did not complete")}
        return ["status":"passed","http":requests,"maximum":2,"provider":provider,"model":modelID,"credentialStore":"in-memory native test session","keychainPersistence":"not used","credentialCleanup":"cleared","scope":"real secure AppKit field -> native session store -> bundled worker -> one /models and one synthetic /chat/completions; no renderer credential injection, images, search, or user data"]
    }
}
