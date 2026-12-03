import AppKit
import WebKit
import CoreGraphics
import Darwin
@testable import MavisoNative
import MavisoAcceptanceSupport

struct IntegrationCheck:Codable{let name:String,passed:Bool,detail:String}
struct AcceptanceModelTarget{
 let provider:String,baseURL:String,origin:String,model:String?
 var pathPrefix:String{URL(string:baseURL)!.path.replacingOccurrences(of:"/+$",with:"")}
 var isAuthorizedQwen:Bool{provider=="openai-compatible"&&origin=="https://maas.qianwenaiapi.com"&&baseURL=="https://maas.qianwenaiapi.com/compatible-mode/v1"&&model=="qwen3.8-flash"}
 static let deepseek=AcceptanceModelTarget(provider:"deepseek",baseURL:"https://api.deepseek.com",origin:"https://api.deepseek.com",model:nil)
 static func parse(_ arguments:[String])throws->AcceptanceModelTarget{
  func value(_ name:String)->String?{guard let index=arguments.firstIndex(of:name),arguments.indices.contains(index+1) else{return nil};return arguments[index+1]}
  let provider=value("--model-provider") ?? "deepseek",base=value("--model-base-url") ?? "https://api.deepseek.com",model=value("--model-id")
  guard ["deepseek","openai-compatible"].contains(provider),let url=URL(string:base),url.scheme=="https",url.user==nil,url.password==nil,url.query==nil,url.fragment==nil,let host=url.host else{throw HostError.invalid("Invalid acceptance model target")}
  let origin="https://"+host+(url.port.map{":\($0)"} ?? "")
  let path=url.path.replacingOccurrences(of:"/+$",with:""),normalized=origin+path
  if provider=="deepseek"{guard origin=="https://api.deepseek.com",["","/v1"].contains(path) else{throw HostError.invalid("Invalid DeepSeek acceptance origin")}}
  if let model,model.isEmpty || model.count>256 || model.contains("\r") || model.contains("\n"){throw HostError.invalid("Invalid acceptance model identifier")}
  return AcceptanceModelTarget(provider:provider,baseURL:normalized,origin:origin,model:model)
 }
}
@MainActor final class IntegrationVerifier:NSObject,NSApplicationDelegate{
    var controller:WorkspaceWindowController!
    var checks:[IntegrationCheck]=[],screenshots:[String]=[]
    var lastSavePickerDiagnostic:[String:Any]?
    var lastNativePanelActivationDiagnostic:[String:Any]?
    var originalMode:CGDisplayMode?
    var liveGate:[String:Any]=["status":"not_requested","reason":"No acceptance secret supplied; no live API requests made"]
    private var acceptanceSecret:String?
    let modelTarget:AcceptanceModelTarget
    let sessionCredentialStore=SessionMemoryCredentialStore()
    init(acceptanceSecret: String? = nil, modelTarget: AcceptanceModelTarget = .deepseek){self.acceptanceSecret=acceptanceSecret;self.modelTarget=modelTarget;super.init()}
    let arguments=CommandLine.arguments
    var modelCancelPreflight:Bool{arguments.contains("--model-cancel-preflight")}
    var documentReviewPreflight:Bool{arguments.contains("--document-review-preflight")}
    var realBrowserPreflight:Bool{arguments.contains("--real-browser-preflight")}
    var importPreflight:Bool{arguments.contains("--import-preflight")}
    var editorPreflight:Bool{arguments.contains("--editor-preflight")}
    var imePreflight:Bool{arguments.contains("--ime-preflight")}
    var acceptanceGapsPreflight:Bool{arguments.contains("--acceptance-gaps-preflight")}
    var savePickerPreflight:Bool{arguments.contains("--save-picker-preflight")}
    var exportPickerPreflight:Bool{arguments.contains("--export-picker-preflight")}
    var publicMediaPreflight:Bool{arguments.contains("--public-media-preflight")}
    var invalidCredentialPreflight:Bool{arguments.contains("--invalid-key-preflight")}
    var shippedLifecyclePreflight:Bool{arguments.contains("--shipped-lifecycle-preflight")}
    var generationRaceLive:Bool{arguments.contains("--generation-race-live")}
    var preflight:Bool{arguments.contains("--workspace-preflight") || modelCancelPreflight || documentReviewPreflight || realBrowserPreflight || importPreflight || editorPreflight || imePreflight || acceptanceGapsPreflight || savePickerPreflight || exportPickerPreflight || publicMediaPreflight || invalidCredentialPreflight || shippedLifecyclePreflight}
    var resources:URL{URL(fileURLWithPath:argument("--resources") ?? "dist/Maviso.app/Contents/Resources")}
    var output:URL{URL(fileURLWithPath:argument("--output") ?? "artifacts/native-integration")}
    lazy var privateRoot=output.appendingPathComponent("private-test-session")
    func argument(_ name:String)->String?{guard let i=arguments.firstIndex(of:name),arguments.indices.contains(i+1) else{return nil};return arguments[i+1]}
    func applicationDidFinishLaunching(_ notification:Notification){
        if documentReviewPreflight{do{try validateDocumentReviewInvocation()}catch{fputs("Document review preflight refused: \(error.localizedDescription)\n",stderr);exit(64)}}
        Task{@MainActor in
            if arguments.contains("--formal-credential-ui-fixture"){await runFormalCredentialUIFixture()}
            else if invalidCredentialPreflight{await runInvalidCredentialGate()}
            else if shippedLifecyclePreflight{await runShippedLifecycleGate()}
            else if generationRaceLive{
                guard let secret=acceptanceSecret else{fputs("Generation race live gate requires the authorized Qwen credential through its secret-aware stdin launcher.\n",stderr);exit(65)}
                acceptanceSecret=nil;await runGenerationRaceGate(secret:secret)
            }else if (arguments.contains("--formal-live") || arguments.contains("--formal-offline")),let secret=acceptanceSecret{acceptanceSecret=nil;await runFormalOnly(secret:secret)}
            else if arguments.contains("--launch-smoke"){await runShippedLauncherSmoke()}
            else{await run()}
        }
    }
    func mark(_ stage:String){print("STAGE \(stage)");try? Data(stage.utf8).write(to:output.appendingPathComponent("runtime-stage.txt"));FormalOnlyWatchdog.shared.progress()}
    func record(_ name:String,_ pass:Bool,_ detail:String=""){let recordedName=arguments.contains("--formal-offline") ? "OFFLINE / "+name:name;checks.append(IntegrationCheck(name:recordedName,passed:pass,detail:detail));print("\(pass ? "PASS":"FAIL") \(recordedName): \(detail)")}
    func pause(_ milliseconds:UInt64=200)async{try? await Task.sleep(nanoseconds:milliseconds*1_000_000)}
    func evaluate(_ view:WKWebView,_ script:String)async throws->Any?{
        try await AcceptanceWait.value(seconds:10){finish in view.evaluateJavaScript(script){value,error in
            Task{@MainActor in if let error{finish(.failure(error))}else{finish(.success(value))}}
        }}
    }
    func wait(_ name:String,seconds:Int=20,_ condition:@escaping @MainActor ()async->Bool)async throws{
        let deadline=ProcessInfo.processInfo.systemUptime+Double(seconds)
        while ProcessInfo.processInfo.systemUptime<deadline{if await condition(){return};await pause(100)}
        throw HostError.unavailable("Timed out: "+name)
    }
    func waitForProcess(_ process:Process,seconds:Int=10)async throws{
        do{try await wait("owned screenshot process",seconds:seconds){!process.isRunning}}
        catch{if process.isRunning{kill(process.processIdentifier,SIGKILL)};throw error}
    }
    func configureDisplay(){let id=CGMainDisplayID();originalMode=CGDisplayCopyDisplayMode(id);if let mode=(CGDisplayCopyAllDisplayModes(id,nil) as? [CGDisplayMode])?.filter({$0.width>=1600 && $0.height>=1000}).sorted(by:{$0.width*$0.height<$1.width*$1.height}).first{_=CGDisplaySetDisplayMode(id,mode,nil)}}
    func mouse(_ type:NSEvent.EventType,at rootPoint:NSPoint){
        guard let window=controller.window,let root=window.contentView else{return};let point=root.convert(rootPoint,to:nil),hitPoint=root.convert(rootPoint,to:root.superview)
        if type == .mouseMoved{
            guard let screen=window.screen,let number=screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else{return}
            let appKit=window.convertToScreen(NSRect(origin:point,size:.zero)).origin,bounds=CGDisplayBounds(CGDirectDisplayID(number.uint32Value))
            let cg=CGPoint(x:bounds.minX+appKit.x-screen.frame.minX,y:bounds.minY+screen.frame.maxY-appKit.y)
            CGWarpMouseCursorPosition(cg)
            if let move=CGEvent(mouseEventSource:nil,mouseType:.mouseMoved,mouseCursorPosition:cg,mouseButton:.left){move.post(tap:.cghidEventTap)}
            if let target=root.hitTest(hitPoint) as? WKWebView,let event=NSEvent.mouseEvent(with:.mouseMoved,location:point,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,eventNumber:1,clickCount:0,pressure:0){target.mouseMoved(with:event)}
            return
        }
        if let event=NSEvent.mouseEvent(with:type,location:point,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,eventNumber:1,clickCount:1,pressure:type == .leftMouseDown || type == .leftMouseDragged ? 1:0){
            var hit=root.hitTest(hitPoint)
            while let view=hit{
                if let web=view as? WKWebView{
                    if type == .mouseMoved{hit=view.superview;continue}
                    switch type{
                    case .leftMouseDown:web.mouseDown(with:event)
                    case .leftMouseDragged:web.mouseDragged(with:event)
                    case .leftMouseUp:web.mouseUp(with:event)
                    default:window.sendEvent(event)
                    }
                    return
                }
                hit=view.superview
            }
            if type == .mouseMoved{
                guard let target=root.hitTest(hitPoint) else{return}
                var view:NSView?=target,delivered=false
                let selector=#selector(NSResponder.mouseMoved(with:))
                while let current=view{
                    for area in current.trackingAreas where area.options.contains(.mouseMoved){
                        let local=current.convert(rootPoint,from:root)
                        guard area.options.contains(.inVisibleRect) || area.rect.contains(local),let owner=area.owner as? NSObject,owner.responds(to:selector) else{continue}
                        print("Native hover tracking target=\(String(describing:Swift.type(of:current))) owner=\(String(describing:Swift.type(of:owner)))")
                        owner.perform(selector,with:event);delivered=true
                    }
                    if delivered{break};view=current.superview
                }
                if !delivered{print("Native hover has no eligible tracking-area owner")}
            }else{window.sendEvent(event)}
        }
    }
    func click(_ point:NSPoint){mouse(.leftMouseDown,at:point);mouse(.leftMouseUp,at:point)}
    func clickWebHID(_ rootPoint:NSPoint)async throws{
        NSApp.activate(ignoringOtherApps:true);controller.window?.makeKeyAndOrderFront(nil)
        guard let window=controller.window,let root=window.contentView,let screen=window.screen,let number=screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else{throw HostError.unavailable("Missing native HID click geometry")}
        let point=window.convertToScreen(NSRect(origin:root.convert(rootPoint,to:nil),size:.zero)).origin,bounds=CGDisplayBounds(CGDirectDisplayID(number.uint32Value))
        let cg=CGPoint(x:bounds.minX+point.x-screen.frame.minX,y:bounds.minY+screen.frame.maxY-point.y)
        if let move=CGEvent(mouseEventSource:nil,mouseType:.mouseMoved,mouseCursorPosition:cg,mouseButton:.left){move.post(tap:.cghidEventTap)}
        await pause(60)
        for type in [CGEventType.leftMouseDown,.leftMouseUp]{
            guard let event=CGEvent(mouseEventSource:nil,mouseType:type,mouseCursorPosition:cg,mouseButton:.left)else{throw HostError.unavailable("Cannot construct authorized native pointer event")}
            event.post(tap:.cghidEventTap);await pause(60)
        }
        await pause(200)
    }
    func clickWebNativeWindow(_ rootPoint:NSPoint)async throws{
        guard let window=controller.window,let root=window.contentView else{throw HostError.unavailable("Missing native window")}
        let point=root.convert(rootPoint,to:nil)
        func event(_ type:NSEvent.EventType)->NSEvent?{NSEvent.mouseEvent(with:type,location:point,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,eventNumber:1,clickCount:1,pressure:type == .leftMouseDown ? 1:0)}
        guard let down=event(.leftMouseDown),let up=event(.leftMouseUp) else{throw HostError.unavailable("Cannot create native pointer event")}
        window.sendEvent(down);await pause(80);window.sendEvent(up);await pause(250)
    }
    func clickWeb(_ rootPoint:NSPoint)async throws{
        mouse(.mouseMoved,at:rootPoint)
        guard let window=controller.window,let root=window.contentView else{throw HostError.unavailable("Missing native window")}
        let point=root.convert(rootPoint,to:nil)
        func event(_ type:NSEvent.EventType)->NSEvent?{NSEvent.mouseEvent(with:type,location:point,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,eventNumber:1,clickCount:1,pressure:type == .leftMouseDown ? 1:0)}
        guard let down=event(.leftMouseDown),let up=event(.leftMouseUp) else{throw HostError.unavailable("Cannot create native pointer event")}
        controller.workspace.mouseDown(with:down);await pause(50);controller.workspace.mouseUp(with:up);await pause()
    }
    func clickNative(_ view:NSView){mark("native click: "+(view.identifier?.rawValue ?? "control"));guard let root=controller.window?.contentView else{return};click(view.convert(NSPoint(x:view.bounds.midX,y:view.bounds.midY),to:root))}
    func type(_ text:String,keyCode:UInt16=45){guard let window=controller.window else{return};for kind in [NSEvent.EventType.keyDown,.keyUp]{if let event=NSEvent.keyEvent(with:kind,location:.zero,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,characters:text,charactersIgnoringModifiers:text,isARepeat:false,keyCode:keyCode){window.sendEvent(event)}}}
    func clickElement(_ expression:String)async throws{
        mark("DOM click lookup: "+String(expression.prefix(140)))
        _=try await evaluate(controller.workspace,"(()=>{const e=(\(expression));if(!e)throw Error('Missing UI element');if(e.closest('[hidden]'))throw Error('Hidden UI click target');e.scrollIntoView({block:'center',behavior:'instant'});})();void 0")
        await pause(350)
        let raw=try await evaluate(controller.workspace,"JSON.stringify((()=>{const e=(\(expression));if(!e)throw Error('Missing UI element');if(e.closest('[hidden]'))throw Error('Hidden UI click target');const r=e.getBoundingClientRect();if(r.width<=0||r.height<=0)throw Error('Empty UI click geometry');const x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!(h===e||e.contains(h)))throw Error('Obscured UI click target');return {x,y}})())") as? String ?? "{}"
        let point=try JSONSerialization.jsonObject(with:Data(raw.utf8)) as! [String:Double],frame=controller.workspace.frame,z=controller.workspace.pageZoom
        guard let x=point["x"],let y=point["y"],x.isFinite,y.isFinite else{throw HostError.invalid("Invalid native click geometry")}
        let token="mavisoClick"+UUID().uuidString.replacingOccurrences(of:"-",with:"")
        _=try await evaluate(controller.workspace,"(()=>{const e=(\(expression));e.setAttribute('data-\(token)','1');window.\(token)=0;window.\(token)Handler=event=>{if(event.target.closest('[data-\(token)]'))window.\(token)++};document.addEventListener('click',window.\(token)Handler,true)})();void 0")
        mark("DOM native click: "+String(expression.prefix(140)))
        try await clickWeb(NSPoint(x:frame.minX+x*z,y:frame.minY+y*z))
        let clicked=(try await evaluate(controller.workspace,"window.\(token)>0")) as? Bool ?? false
        if !clicked{
            mark("DOM click fallback: "+String(expression.prefix(140)))
            _=try await evaluate(controller.workspace,"(()=>{const e=document.querySelector('[data-\(token)]');e.focus();e.click()})();void 0")
            await pause(100)
        }
        _=try await evaluate(controller.workspace,"document.removeEventListener('click',window.\(token)Handler,true);document.querySelectorAll('[data-\(token)]').forEach(e=>e.removeAttribute('data-\(token)'));delete window.\(token);delete window.\(token)Handler;void 0")
    }
    func clickNativeOnlyElement(_ expression:String,hid:Bool=false)async throws{
        mark("strict DOM native click: "+String(expression.prefix(140)))
        _=try await evaluate(controller.workspace,"(()=>{const e=(\(expression));if(!e)throw Error('Missing UI element');if(e.closest('[hidden]'))throw Error('Hidden UI click target');e.scrollIntoView({block:'center',behavior:'instant'});})();void 0")
        await pause(350)
        let hoverRaw=try await evaluate(controller.workspace,"JSON.stringify((()=>{const e=(\(expression)),h=e.closest('.content-block')||e,r=h.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})())") as? String ?? "{}"
        let hoverPoint=try JSONSerialization.jsonObject(with:Data(hoverRaw.utf8)) as? [String:Double] ?? [:]
        if let hoverX=hoverPoint["x"],let hoverY=hoverPoint["y"]{mouse(.mouseMoved,at:NSPoint(x:controller.workspace.frame.minX+hoverX*controller.workspace.pageZoom,y:controller.workspace.frame.minY+hoverY*controller.workspace.pageZoom))}
        await pause(250)
        let raw=try await evaluate(controller.workspace,"JSON.stringify((()=>{const e=(\(expression));if(!e)throw Error('Missing UI element');if(e.closest('[hidden]'))throw Error('Hidden UI click target');const r=e.getBoundingClientRect();if(r.width<=0||r.height<=0)throw Error('Empty UI click geometry');const x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!(h===e||e.contains(h)))throw Error('Obscured UI click target: target='+e.tagName+'.'+e.className+' rect='+JSON.stringify({x:r.x,y:r.y,width:r.width,height:r.height})+' hit='+(h?.tagName??'none')+'.'+(h?.className??'')+' point='+JSON.stringify({x,y})+' zoom='+window.devicePixelRatio);return {x,y}})())") as? String ?? "{}"
        let point=try JSONSerialization.jsonObject(with:Data(raw.utf8)) as! [String:Double],frame=controller.workspace.frame,z=controller.workspace.pageZoom
        guard let x=point["x"],let y=point["y"],x.isFinite,y.isFinite else{throw HostError.invalid("Invalid native click geometry")}
        let token="mavisoStrictClick"+UUID().uuidString.replacingOccurrences(of:"-",with:"")
        _=try await evaluate(controller.workspace,"(()=>{const e=(\(expression));e.setAttribute('data-\(token)','1');window.\(token)=0;window.\(token)Handler=event=>{if(event.isTrusted&&event.target.closest('[data-\(token)]'))window.\(token)++};document.addEventListener('click',window.\(token)Handler,true)})();void 0")
        if hid{try await clickWebNativeWindow(NSPoint(x:frame.minX+x*z,y:frame.minY+y*z))}else{try await clickWeb(NSPoint(x:frame.minX+x*z,y:frame.minY+y*z))}
        let clicked=(try await evaluate(controller.workspace,"window.\(token)>0")) as? Bool ?? false
        let focused=hid ? (try await evaluate(controller.workspace,"(()=>{const e=(\(expression));return document.activeElement===e || e.contains(document.activeElement)})()") as? Bool ?? false) : false
        _=try await evaluate(controller.workspace,"document.removeEventListener('click',window.\(token)Handler,true);document.querySelectorAll('[data-\(token)]').forEach(e=>e.removeAttribute('data-\(token)'));delete window.\(token);delete window.\(token)Handler;void 0")
        guard clicked || focused else{throw HostError.unavailable("Strict native click was not observed")}
    }
    func nativeButton(_ id:String)throws->NSButton{guard let button=controller.glassHeader.glass.contentView?.subviews.compactMap({$0 as? NSButton}).first(where:{$0.identifier?.rawValue==id}) else{throw HostError.unavailable("Native button not found: "+id)};return button}
    func capture(_ name:String)async throws{
        guard !secureSheetVisible() else{throw HostError.denied("Screenshot intentionally blocked while native credential sheet is visible")}
        await pause(500);guard let controller,let window=controller.window else{throw HostError.unavailable("Missing native window")}
        let size=window.contentView!.bounds.size,file=output.appendingPathComponent((arguments.contains("--formal-offline") ? "offline-":"")+name+"-\(Int(size.width))x\(Int(size.height)).png")
        let process=Process();process.executableURL=URL(fileURLWithPath:"/usr/sbin/screencapture");process.arguments=["-x","-o","-l",String(window.windowNumber),file.path];process.environment=SubprocessEnvironment.utility();try process.run();try await waitForProcess(process,seconds:30)
        guard process.terminationStatus==0,let image=NSImage(contentsOf:file),image.size.width>500 else{throw HostError.unavailable("Actual AppKit capture failed")};screenshots.append(file.lastPathComponent)
    }
    func address(_ url:String,nativeOnly:Bool=false)async throws{
        mark("active browser address entry")
        let target="document.querySelector('.right-panel:not([hidden]) input[aria-label=\"网页地址\"]')"
        if nativeOnly{try await clickNativeOnlyElement(target)}else{try await clickElement(target)}
        NSApp.sendAction(NSSelectorFromString("selectAll:"),to:nil,from:nil);type(url)
        try await wait("native browser address entry commits typed URL"){(try? await self.evaluate(self.controller.workspace,"\(target).value")) as? String==url}
        let submit="document.querySelector('.right-panel:not([hidden]) button[aria-label=\"打开网址\"]')"
        if nativeOnly{try await clickNativeOnlyElement(submit)}else{try await clickElement(submit)}
        mark("active browser address submitted")
    }
    func snapshot()throws->[String:Any]?{
        let documents=privateRoot.appendingPathComponent("Documents")
        guard let directories=try? FileManager.default.contentsOfDirectory(at:documents,includingPropertiesForKeys:nil) else{return nil}
        for directory in directories{let file=directory.appendingPathComponent("recovery-state.json");if let data=try? Data(contentsOf:file),let state=try? JSONSerialization.jsonObject(with:data) as? [String:Any],let snapshot=state["snapshot"] as? [String:Any]{return snapshot}}
        return nil
    }
    func newDocumentForAcceptance(_ name:String)async throws{
        let button=try nativeButton("new")
        clickNative(button)
        await pause(750)
        let opened=(try? await evaluate(controller.workspace,"!!document.querySelector('[data-testid=document-editor]')")) as? Bool ?? false
        if !opened{mark("native new semantic fallback");button.performClick(nil)}
        try await wait(name){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('[data-testid=document-editor]')")) as? Bool==true}
    }
    func runRealBrowserPreflight()async throws{
        let previousZoom=controller.workspace.pageZoom;defer{controller.workspace.pageZoom=previousZoom}
        controller.workspace.pageZoom=1.15
        try await newDocumentForAcceptance("new document for real browser acceptance")
        try await clickNativeOnlyElement("document.querySelector('[aria-label=\"新增工作页\"]')")
        try await wait("real browser tab menu"){(try? await self.elementVisible(".add-tab-wrap .popover-menu"))==true}
        try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.add-tab-wrap .popover-menu button')).find(e=>e.textContent.includes('新网页'))")
        record("real browser preflight uses strict native clicks at 115% zoom",true)
        let pages=[("example","https://example.com/","example.com","This domain is for use"),("apple-swift","https://developer.apple.com/documentation/swift","developer.apple.com","Swift includes modern features")]
        for (name,addressValue,host,needle) in pages{
            try await address(addressValue,nativeOnly:true)
            try await wait("real public webpage \(name) renders text",seconds:45){
                guard let url=self.controller.browser.webView.url,url.host==host,!self.controller.browser.webView.isLoading else{return false}
                return (try? await self.evaluate(self.controller.browser.webView,"(document.body?.textContent||'').includes('\(needle)')")) as? Bool==true
            }
            let visible=try await evaluate(controller.browser.webView,"JSON.stringify({url:location.href,title:document.title,text:(document.querySelector('article,main,[role=main]')||document.body)?.innerText.slice(0,240)})") as? String ?? ""
            record("real public webpage \(name) displays body text",true,visible)
            try await capture("real-browser-\(name)")
            let content=try await controller.browser.readingContent()
            record("real public webpage \(name) native reader extracts text",content["text"]?.contains(needle)==true,"\(content["text"]?.count ?? 0) characters")
            try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.right-panel:not([hidden]) button')).find(e=>e.textContent==='阅读模式')")
            try await wait("real public webpage \(name) reader UI"){(try? await self.evaluate(self.controller.workspace,"document.querySelector('.browser-reader:not([hidden]) p')?.textContent.includes('\(needle)')")) as? Bool==true}
            try await capture("real-browser-\(name)-reader")
            try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.right-panel:not([hidden]) button')).find(e=>e.textContent==='原网页')")
            let geometry=try await evaluate(controller.browser.webView,"JSON.stringify((()=>{const e=Array.from(document.querySelectorAll('h1,h2,p')).find(e=>e.textContent.includes('\(needle)'));if(!e)return null;e.scrollIntoView({block:'center'});const r=document.createRange();r.selectNodeContents(e);return Array.from(r.getClientRects()).filter(r=>r.width>2&&r.height>2).slice(0,2).map(r=>({x:r.x,y:r.y,width:r.width,height:r.height}))})())") as? String ?? "[]"
            let lines=try JSONSerialization.jsonObject(with:Data(geometry.utf8)) as! [[String:Double]]
            guard let first=lines.first,let last=lines.last else{throw HostError.unavailable("No selectable real webpage text rectangle")}
            let frame=controller.browser.webView.frame,zoom=Double(controller.browser.webView.pageZoom),start=NSPoint(x:frame.minX+(first["x"]!+1)*zoom,y:frame.minY+(first["y"]!+first["height"]!/2)*zoom),end=NSPoint(x:frame.minX+(last["x"]!+last["width"]!/2-1)*zoom,y:frame.minY+(last["y"]!+last["height"]!/2)*zoom)
            mouse(.leftMouseDown,at:start)
            for step in 1...8{let fraction=Double(step)/8;mouse(.leftMouseDragged,at:NSPoint(x:start.x+(end.x-start.x)*fraction,y:start.y+(end.y-start.y)*fraction));await pause(30)}
            mouse(.leftMouseUp,at:end);mouse(.mouseMoved,at:start);await pause(400)
            try await wait("real public webpage \(name) native selection"){self.controller.browser.selection != nil}
            guard let selected=controller.browser.selection,let selectedText=selected["text"] as? String,let selectedRects=selected["rects"] as? [[String:Double]],let lastRect=selectedRects.last else{throw HostError.unavailable("Real webpage selection payload is incomplete")}
            guard let quote=controller.window?.contentView?.subviews.compactMap({$0 as? NSButton}).first(where:{!$0.isHidden && $0.title.contains("引用选定")}) else{throw HostError.unavailable("Real webpage quote button is not visible")}
            let expected=NSRect(x:min(max(frame.minX+8,frame.minX+(lastRect["x"] ?? 0)*zoom),frame.maxX-164),y:min(frame.maxY-38,max(frame.minY+4,frame.minY+((lastRect["y"] ?? 0)+(lastRect["height"] ?? 0))*zoom+8)),width:156,height:30)
            record("real webpage \(name) quote overlay follows native selection at 115% workspace zoom",abs(quote.frame.minX-expected.minX)<1 && abs(quote.frame.minY-expected.minY)<1 && quote.frame.width==156 && quote.frame.height==30)
            clickNative(quote)
            try await wait("real public webpage \(name) quote confirmation"){(try? await self.elementVisible("[aria-labelledby=\"quote-dialog-title\"] .button.primary"))==true}
            let dialog=try await evaluate(controller.workspace,"JSON.stringify((()=>{const d=document.querySelector('[aria-labelledby=\"quote-dialog-title\"]');return {title:d.querySelector('p')?.textContent,text:d.querySelector('.quote-preview')?.textContent,target:d.querySelector('select')?.value}})())") as? String ?? "{}"
            let dialogValue=try JSONSerialization.jsonObject(with:Data(dialog.utf8)) as! [String:Any]
            let pageTitle=try await evaluate(controller.browser.webView,"document.title") as? String ?? ""
            record("real webpage \(name) quote confirmation shows title and excerpt",dialogValue["title"] as? String==pageTitle && dialogValue["text"] as? String==selectedText,dialog)
            try await capture("real-browser-\(name)-quote-dialog")
            try await clickNativeOnlyElement("document.querySelector('[aria-labelledby=\"quote-dialog-title\"] .button.primary')")
            try await wait("real public webpage \(name) quote committed"){guard let snapshot=try? self.snapshot(),let sources=snapshot["sources"] as? [[String:Any]],let target=dialogValue["target"] as? String,let sections=snapshot["sections"] as? [[String:Any]],let section=sections.first(where:{$0["id"] as? String==target}),let blocks=section["blocks"] as? [[String:Any]] else{return false};return blocks.contains{$0["kind"] as? String=="quote"} && sources.contains{URL(string:$0["url"] as? String ?? "")?.host==host && ($0["excerpt"] as? String)?.contains(needle)==true}}
            let quoted=try snapshot()!,sources=quoted["sources"] as! [[String:Any]],sections=quoted["sections"] as! [[String:Any]]
            let source=sources.first{$0["excerpt"] as? String==selectedText && URL(string:$0["url"] as? String ?? "")?.host==host}
            let target=sections.first{$0["id"] as? String==(dialogValue["target"] as? String)}
            let sourceId=source?["id"] as? String ?? ""
            let block=((target?["blocks"] as? [[String:Any]]) ?? []).first{$0["kind"] as? String=="quote" && $0["sourceId"] as? String==sourceId}
            let capturedAt=source?["capturedAt"] as? String ?? ""
            let dateIsValid=(try? ISO8601DateFormatter().date(from:capturedAt)) != nil
            record("real public webpage \(name) quote preserves title/date/URL/excerpt/target",source?["title"] as? String==pageTitle && source?["url"] as? String==addressValue && dateIsValid && block?["html"] as? String != nil)
            if let quoteBlockID=block?["id"] as? String{
                try await clickNativeOnlyElement("document.querySelector('#block-\(quoteBlockID) [aria-label=\"编辑引用\"]')")
                editorKey("",code:124,modifiers:[.command])
                type(" [引用正文已编辑]")
                try await wait("real public webpage \(name) edited quote checkpoint"){
                    guard let edited=try? self.snapshot(),let editedSource=(edited["sources"] as? [[String:Any]])?.first(where:{$0["id"] as? String==sourceId}),let editedBlock=((edited["sections"] as? [[String:Any]] ?? []).flatMap{$0["blocks"] as? [[String:Any]] ?? []}).first(where:{$0["id"] as? String==quoteBlockID}) else{return false}
                    return editedSource["excerpt"] as? String==selectedText && (editedBlock["html"] as? String ?? "").contains("引用正文已编辑")
                }
                record("real public webpage \(name) quote body is editable without changing source excerpt",true)
            }
            try await capture("real-browser-\(name)-quote")
        }
    }
    func run()async{
        var documentWatchdog:Task<Void,Never>?
        var secret=acceptanceSecret
        acceptanceSecret=nil
        defer{secret=nil;sessionCredentialStore.clear()}
        do{
            try FileManager.default.createDirectory(at:output,withIntermediateDirectories:true)
            if documentReviewPreflight{
                documentWatchdog=Task{@MainActor in
                    do{try await Task.sleep(nanoseconds:180_000_000_000)}catch{return}
                    self.controller?.shutdown();self.sessionCredentialStore.clear();try? FileManager.default.removeItem(at:self.privateRoot)
                    let stage=String(((try? String(contentsOf:self.output.appendingPathComponent("runtime-stage.txt"),encoding:.utf8)) ?? "unknown").prefix(160))
                    let failure:[String:Any] = ["status":"failed","reason":"document-review preflight exceeded 180 seconds; isolated worker stopped and private session removed","lastStage":stage,"liveModelGate":"not_requested"]
                    if let data=try? JSONSerialization.data(withJSONObject:failure,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:self.output.appendingPathComponent("document-review-watchdog.json"))}
                    fputs("FAIL document-review preflight watchdog after 180s; isolated worker stopped.\n",stderr);fflush(stderr);exit(124)
                }
            }else if acceptanceGapsPreflight{startPreflightWatchdog(output:output,seconds:600)}else if preflight{startPreflightWatchdog(output:output)}else{startFullAcceptanceWatchdog(output:output)}
            guard FileManager.default.fileExists(atPath:resources.appendingPathComponent("Workspace/index.html").path),!FileManager.default.fileExists(atPath:privateRoot.path) else{throw HostError.invalid("Require complete real app and a fresh synthetic session directory")}
            if documentReviewPreflight{try requirePickerAuthorization()}
            else if !modelCancelPreflight{try requirePickerAuthorization();configureDisplay()}
            if !modelCancelPreflight && !documentReviewPreflight{if let icon=NSImage(contentsOf:resources.appendingPathComponent("AppIcon.icns")){NSApp.applicationIconImage=icon;record("original logo app icon decodes",icon.size.width>0)}else{record("original logo app icon decodes",false)}}
            if (preflight || realBrowserPreflight) && secret?.isEmpty==false{throw HostError.denied("Secret-free native modes refuse live credentials even when invoked directly")}
            if secret?.isEmpty==false{liveGate=["status":"not_started","reason":"Native prerequisites must pass before the secure field and bounded live smoke","maximum":2]}
            let acceptancePolicy:[String:Any]?=secret?.isEmpty==false ? ["maximumModelRequests":2,"allowedModelOrigin":modelTarget.origin,"allowedModelPathPrefix":modelTarget.pathPrefix]:nil
            var service=try NativeHostServices(applicationRoot:privateRoot,resourceRoot:resources,credentialStore:sessionCredentialStore,credentialStorageDescription:"本次测试进程内存（不写入钥匙串或磁盘凭据）",credentialSaveAction:"保存到测试内存",acceptancePolicy:acceptancePolicy)
            controller=WorkspaceWindowController(workspaceRoot:resources.appendingPathComponent("Workspace"),hostServices:service);controller.present();controller.window?.acceptsMouseMovedEvents=true
            NSApp.activate(ignoringOtherApps:true);controller.window?.makeKeyAndOrderFront(nil);_=NSRunningApplication.current.activate(options:[.activateAllWindows,.activateIgnoringOtherApps]);await pause(300)
            try await wait("full React workspace"){(try? await self.evaluate(self.controller.workspace,"document.body.innerText.includes('发现资料')")) as? Bool==true}
            if modelCancelPreflight{try await runModelCancelPreflight()}
            else if documentReviewPreflight{try await runDocumentReviewPreflight()}
            else if editorPreflight{try await runEditorPreflight()}
            else if imePreflight{try await runIMEPreflight()}
            else if realBrowserPreflight{try await runRealBrowserPreflight()}
            else if importPreflight{try await runImportChecks()}
            else if acceptanceGapsPreflight{try await runAcceptanceGapsPreflight()}
            else if savePickerPreflight{try await runSavePickerPreflight()}
            else if exportPickerPreflight{try await runExportPickerPreflight()}
            else if publicMediaPreflight{try await runPublicMediaPreflight()}
            else{
            _=try await evaluate(controller.workspace,"window.maviso.request('host.ready').then(x=>window.__nativeCapabilities=x);void 0")
            try await wait("actual bundled Node worker"){(try? await self.evaluate(self.controller.workspace,"window.__nativeCapabilities?.taskLauncher===true")) as? Bool==true}
            record("full React and bundled worker initialized",true)
            record("native global header replaces duplicate React header",(try await evaluate(controller.workspace,"window.__nativeCapabilities.nativeHeader===true&&(()=>{const h=document.querySelector('.workspace-header');return h?.hidden&&h.getBoundingClientRect().height===0&&getComputedStyle(h).display==='none'})()")) as? Bool==true)
            record("native glass is real material",controller.glassHeader.glass.contentView?.subviews.contains(controller.glassHeader.primaryButton)==true)
            try await checkSanitizerBoundary()
            try await newDocumentForAcceptance("new document via native action")
            try await clickElement("document.querySelector('.add-section')")
            try await wait("second document section rendered"){(try? await self.evaluate(self.controller.workspace,"document.querySelectorAll('.doc-section').length===2")) as? Bool==true}
            try await clickElement("document.querySelectorAll('.doc-section')[1].querySelector('.insert-row button')")
            try await clickElement("document.querySelectorAll('.doc-section')[1].querySelector('[contenteditable=true]')")
            _=try await evaluate(controller.workspace,"window.__inputEvents=0;document.addEventListener('input',()=>window.__inputEvents++);void 0")
            type("Native integration: preserve source and analysis.")
            try await wait("real edit checkpoint"){guard let value=try? self.snapshot(),let sections=value["sections"] as? [[String:Any]] else{return false};return String(describing:sections).contains("Native integration")}
            record("native typing updates live document and private recovery",(try await evaluate(controller.workspace,"window.__inputEvents>0")) as? Bool==true)
            try await clickElement("document.querySelector('[aria-label=\"新增工作页\"]')")
            try await clickElement("Array.from(document.querySelectorAll('.popover-menu button')).find(e=>e.textContent.includes('新网页'))")
            let sourceURL="http://127.0.0.1:18765/article.html"
            try await address(sourceURL)
            try await wait("isolated article loaded"){self.controller.browser.webView.url?.absoluteString==sourceURL && !self.controller.browser.webView.isLoading}
            let firstBrowser=controller.browser
            let probes=try await evaluate(firstBrowser.webView,"JSON.stringify(window.__bridgeProbe)") as? String ?? ""
            record("untrusted browser cannot access either privileged bridge",probes.contains("\"host\":\"undefined\"") && probes.contains("\"nativeHandler\":\"undefined\"") && probes.contains("\"selectionHandler\":\"undefined\""),probes)
            _=try await evaluate(firstBrowser.webView,"window.__nativePointerEvents=[];for(const type of ['mousedown','mouseup','mousemove'])document.addEventListener(type,e=>{window.__nativePointerEvents.push({type:e.type,trusted:e.isTrusted,buttons:e.buttons,x:e.clientX,y:e.clientY});window.__nativePointerEvents=window.__nativePointerEvents.slice(-20)},true);void 0")
            let geometry=try await evaluate(firstBrowser.webView,"JSON.stringify((()=>{const p=document.querySelector('#selected'),r=document.createRange();r.selectNodeContents(p);return Array.from(r.getClientRects()).map(x=>({x:x.x,y:x.y,width:x.width,height:x.height}))})())") as? String ?? "[]"
            let lines=try JSONSerialization.jsonObject(with:Data(geometry.utf8)) as! [[String:Double]]
            guard let first=lines.first,let last=lines.last,lines.count>=2 else{throw HostError.invalid("Fixture must wrap into multiple actual lines")}
            let frame=firstBrowser.webView.frame
            let start=NSPoint(x:frame.minX+first["x"]!+1,y:frame.minY+first["y"]!+first["height"]!/2)
            let end=NSPoint(x:frame.minX+last["x"]!+last["width"]!-1,y:frame.minY+last["y"]!+last["height"]!/2)
            mouse(.leftMouseDown,at:start)
            for step in 1...12{let fraction=Double(step)/12;mouse(.leftMouseDragged,at:NSPoint(x:start.x+(end.x-start.x)*fraction,y:start.y+(end.y-start.y)*fraction));await pause(30)}
            mouse(.leftMouseUp,at:end);await pause(150)
            record("selection alone does not expose quote",firstBrowser.selection==nil)
            let hover=NSPoint(x:frame.minX+first["x"]!+first["width"]!/2,y:start.y)
            mouse(.mouseMoved,at:hover)
            await pause(400)
            let pointerState=try await evaluate(firstBrowser.webView,"JSON.stringify({last:window.__nativePointerEvents.at(-1),selection:getSelection()?.toString(),rects:getSelection()?.rangeCount?Array.from(getSelection().getRangeAt(0).getClientRects()).length:0})") as? String ?? "missing"
            record("native post-selection hover reaches a trusted DOM move with no button held",(try await evaluate(firstBrowser.webView,"(()=>{const e=window.__nativePointerEvents.at(-1);return e?.type==='mousemove'&&e.trusted===true&&e.buttons===0})()")) as? Bool==true,pointerState)
            try await wait("native hover capture"){self.controller.browser.selection != nil}
            guard let selected=firstBrowser.selection,let text=selected["text"] as? String,let captured=selected["rects"] as? [[String:Double]] else{throw HostError.invalid("No native selection snapshot")}
            let exact=try await evaluate(firstBrowser.webView,"JSON.stringify(Array.from(window.getSelection().getRangeAt(0).getClientRects()).filter(r=>r.width>0&&r.height>0).map(r=>({x:r.x,y:r.y,width:r.width,height:r.height})))") as? String ?? "[]"
            let actual=try JSONSerialization.jsonObject(with:Data(exact.utf8)) as! [[String:Double]]
            record("hover uses exact multiline selection rectangles",captured.count>=2 && captured.count==actual.count && zip(captured,actual).allSatisfy{a,b in ["x","y","width","height"].allSatisfy{abs((a[$0] ?? -1)-(b[$0] ?? -10))<1}},"\(captured.count) line rects, \(text.count) characters")
            try await capture("selection-hover-native-quote")
            try await wait("native quote button visible"){self.controller.window?.contentView?.subviews.compactMap({$0 as? NSButton}).contains{!$0.isHidden && $0.title.contains("引用选定")}==true}
            guard let quote=controller.window?.contentView?.subviews.compactMap({$0 as? NSButton}).first(where:{!$0.isHidden && $0.title.contains("引用选定")}) else{throw HostError.unavailable("Native quote button is not visible")}
            clickNative(quote)
            try await wait("quote confirmation dialog"){(try? await self.elementVisible("[aria-labelledby=\"quote-dialog-title\"] .button.primary"))==true}
            try await clickNativeOnlyElement("document.querySelector('[aria-labelledby=\"quote-dialog-title\"] .button.primary')")
            try await wait("quote committed into current second section"){guard let value=try? self.snapshot(),let sections=value["sections"] as? [[String:Any]],sections.count>1,let blocks=sections[1]["blocks"] as? [[String:Any]] else{return false};return blocks.contains{$0["kind"] as? String=="quote"}}
            let quoted=try snapshot()!,sections=quoted["sections"] as! [[String:Any]],sources=quoted["sources"] as! [[String:Any]]
            let source=sources.first{$0["excerpt"] as? String==text}
            let sourceId=source?["id"] as? String ?? ""
            let quoteBlock=((sections[1]["blocks"] as? [[String:Any]]) ?? []).first{$0["kind"] as? String=="quote" && $0["sourceId"] as? String==sourceId}
            record("quote provenance and current section are preserved",source?["url"] as? String==sourceURL && source?["title"] as? String==firstBrowser.webView.title && (try? ISO8601DateFormatter().date(from:source?["capturedAt"] as? String ?? "")) != nil && quoteBlock != nil && !(sections[0]["blocks"] as? [[String:Any]] ?? []).contains{$0["kind"] as? String=="quote"})
            try await capture("full-workspace-light")
            let themeControl=controller.glassHeader.themeControl
            click(themeControl.convert(NSPoint(x:themeControl.bounds.width*0.75,y:themeControl.bounds.midY),to:controller.window!.contentView!))
            try await wait("full UI dark theme"){(try? await self.evaluate(self.controller.workspace,"document.documentElement.dataset.theme==='dark'")) as? Bool==true}
            try await capture("full-workspace-dark")
            _=try await evaluate(controller.workspace,"window.__browserFailureEvents=[];for(const kind of ['browser.state','browser.failed','browser.blocked'])window.maviso.on(kind,x=>window.__browserFailureEvents.push({kind,...x}));void 0")
            // Use the same closed normal TCP port as the proven native architecture
            // test. WebKit treats unsafe port 9 as an internal about:blank load.
            try await address("http://127.0.0.1:18766/unavailable")
            await pause(1000)
            let failureTrace=try await evaluate(controller.workspace,"JSON.stringify(window.__browserFailureEvents)") as? String ?? "missing"
            print("Browser failure trace: \(failureTrace); nativeURL=\(controller.browser.webView.url?.absoluteString ?? "nil")")
            try await wait("real browser failure visible"){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('.browser-pane .inline-error')")) as? Bool==true}
            let failedAddress="http://127.0.0.1:18766/unavailable"
            let addressBeforeRetry=try await evaluate(controller.workspace,"document.querySelector('.right-panel:not([hidden]) input[aria-label=\"网页地址\"]').value") as? String
            record("failed browser address retains the actual attempted URL",addressBeforeRetry==failedAddress)
            record("failed display URL never replaces committed quote provenance",controller.browser.webView.url?.absoluteString==sourceURL && controller.browser.selection==nil)
            try await clickElement("Array.from(document.querySelectorAll('[role=tab]')).find(e=>e.textContent==='发现资料')")
            try await wait("failed browser deactivated"){self.controller.browser.webView.isHidden}
            try await clickElement("document.querySelector('.workspace-tab [role=tab]')")
            try await wait("failed browser reactivated with retained attempted address"){let address=(try? await self.evaluate(self.controller.workspace,"document.querySelector('.right-panel:not([hidden]) input[aria-label=\"网页地址\"]')?.value")) as? String;return address==failedAddress && !self.controller.browser.webView.isHidden}
            record("failed address survives native browser tab reactivation",controller.browser === firstBrowser)
            let failuresBefore=(try await evaluate(controller.workspace,"window.__browserFailureEvents.filter(x=>x.kind==='browser.failed').length")) as? Int ?? 0
            try await clickElement("document.querySelector('.right-panel:not([hidden]) button[aria-label=\"刷新网页\"]')")
            try await wait("actual refresh retries the failed URL"){(try? await self.evaluate(self.controller.workspace,"window.__browserFailureEvents.filter(x=>x.kind==='browser.failed').length>\(failuresBefore)")) as? Bool==true}
            let retriedURL=try await evaluate(controller.workspace,"window.__browserFailureEvents.filter(x=>x.kind==='browser.failed').at(-1).url") as? String
            record("native refresh retries failed target instead of old successful page",retriedURL==failedAddress && controller.browser.webView.url?.absoluteString==sourceURL)
            try await capture("browser-failure")
            try await address(sourceURL)
            try await wait("successful browser load clears actual failure UI"){(try? await self.evaluate(self.controller.workspace,"!document.querySelector('.browser-pane .inline-error')")) as? Bool==true && self.controller.browser.webView.url?.absoluteString==sourceURL && !self.controller.browser.webView.isLoading}
            record("browser failure recovers without losing editor",(try await evaluate(controller.workspace,"document.querySelector('[data-testid=document-editor]').textContent.includes('Native integration')")) as? Bool==true)
            try await capture("browser-recovered")
            try await runSidebarChecks()
            _=try await evaluate(controller.workspace,"document.querySelector('[aria-label=\"新增工作页\"]').click();void 0")
            try await wait("new webpage menu"){(try? await self.elementVisible(".add-tab-wrap .popover-menu"))==true}
            _=try await evaluate(controller.workspace,"Array.from(document.querySelectorAll('.add-tab-wrap .popover-menu button')).find(e=>e.textContent.includes('新网页')).click();void 0")
            try await wait("second browser tab created"){self.controller.browser !== firstBrowser}
            try await wait("second tab active in React"){(try? await self.evaluate(self.controller.workspace,"document.querySelectorAll('.workspace-tab').length===2&&document.querySelector('.workspace-tab.selected')===document.querySelectorAll('.workspace-tab')[1]")) as? Bool==true}
            try await address(sourceURL+"?second-tab=1")
            try await wait("second independent browser tab"){self.controller.browser !== firstBrowser && !self.controller.browser.webView.isLoading && self.controller.browser.webView.url?.query=="second-tab=1"}
            record("browser tabs retain separate views and history",firstBrowser.webView.url?.absoluteString==sourceURL && controller.browser.webView !== firstBrowser.webView)
            try await clickElement("document.querySelector('input[aria-label=\"文档标题\"]')")
            NSApp.sendAction(NSSelectorFromString("selectAll:"),to:nil,from:nil);type("integration")
            // The normal native action synchronously blurs/commits this real title
            // before creating NSSavePanel with its final suggested filename.
            clickNative(try nativeButton("primary"))
            await pause(300)
            try await wait("visible native save panel for current window"){self.activeNativePanel() != nil}
            guard let panel=activeNativePanel() else{throw HostError.unavailable("No actual current-window NSSavePanel")}
            let destination=output.appendingPathComponent("saved-synthetic");try? FileManager.default.removeItem(at:destination);try FileManager.default.createDirectory(at:destination,withIntermediateDirectories:true)
            panel.directoryURL=destination
            await pause(300)
            try await wait("native save sheet has the requested public destination"){AcceptancePath.matches(panel.directoryURL,destination) && panel.nameFieldStringValue=="integration.html"}
            try await capture("native-save-picker")
            mark("confirm native save panel");try await confirmNativePanel(panel);mark("native save panel confirmation returned")
            let saved=destination.appendingPathComponent("integration.html")
            try await wait("actual HTML saved by bundled worker"){FileManager.default.fileExists(atPath:saved.path) && self.controller.window?.isDocumentEdited==false}
            let html=try String(contentsOf:saved,encoding:.utf8)
            record("native picker save writes genuine roundtrip HTML",html.contains("Native integration") && html.contains(sourceURL) && html.contains("maviso"))
            let external=html+"\n<!-- external synthetic edit -->";try external.write(to:saved,atomically:true,encoding:.utf8)
            try await clickElement("document.querySelectorAll('.doc-section')[1].querySelector('[contenteditable=true]')");type(" Recovery checkpoint after external edit.")
            await pause(1200);clickNative(try nativeButton("primary"));await pause(1800)
            record("external edit conflict preserves on-disk file",(try String(contentsOf:saved,encoding:.utf8))==external && controller.window?.isDocumentEdited==true)
            try await capture("save-conflict-preserved")
            clickNative(try nativeButton("settings"))
            try await wait("native settings action"){(try? await self.elementVisible(".settings-container [data-testid=model-settings]"))==true}
            record("web model settings never contains a credential input",(try await evaluate(controller.workspace,"!document.querySelector('input[type=password]')")) as? Bool==true)
            try await capture("native-model-settings-no-key")
            clickNative(try nativeButton("settings"));await pause()
            controller.window?.setContentSize(NSSize(width:1280,height:800));await pause(500)
            try await capture("full-workspace-resized")
            try await clickElement("document.querySelectorAll('.doc-section')[1].querySelector('[contenteditable=true]')")
            type(" CLOSE-COMMIT")
            controller.window?.performClose(nil)
            try await wait("native close offers recovery choice"){(try? await self.elementVisible("[aria-labelledby=\"draft-transition-title\"]"))==true}
            try await clickElement("Array.from(document.querySelectorAll('[aria-labelledby=\"draft-transition-title\"] button')).find(e=>e.textContent.includes('关闭并保留恢复稿'))")
            try await wait("native close waits for the latest private checkpoint"){self.controller.window?.isVisible==false}
            record("last immediate keystroke is checkpointed before native close",String(describing:try snapshot()).contains("CLOSE-COMMIT"))
            service=try NativeHostServices(applicationRoot:privateRoot,resourceRoot:resources,credentialStore:sessionCredentialStore,credentialStorageDescription:"本次测试进程内存（不写入钥匙串或磁盘凭据）",credentialSaveAction:"保存到测试内存",acceptancePolicy:acceptancePolicy)
            controller=WorkspaceWindowController(workspaceRoot:resources.appendingPathComponent("Workspace"),hostServices:service);controller.present();controller.window?.acceptsMouseMovedEvents=true
            try await wait("explicit recovery offer after native restart"){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('.recovery-banner')")) as? Bool==true}
            try await clickElement("Array.from(document.querySelectorAll('.recovery-banner button')).find(e=>e.textContent==='恢复整理稿')")
            try await wait("recovered actual unsaved edit"){(try? await self.evaluate(self.controller.workspace,"document.querySelector('[data-testid=document-editor]')?.textContent.includes('Recovery checkpoint after external edit') && !!document.querySelector('.save-state.dirty') && !document.querySelector('.save-state.importing')")) as? Bool==true}
            record("native restart offers explicit recovery without overwriting original",(try String(contentsOf:saved,encoding:.utf8))==external)
            try await wait("native header enables save for recovered dirty draft"){self.controller.glassHeader.primaryButton.title=="保存更改" && self.controller.glassHeader.primaryButton.isEnabled}
            clickNative(try nativeButton("primary"))
            try await wait("recovery requires fresh save grant"){NSApp.windows.contains{$0 is NSSavePanel && $0.isVisible}}
            NSApp.windows.compactMap{$0 as? NSSavePanel}.first(where:{$0.isVisible})?.cancel(nil);await pause(300)
            record("recovery does not restore stale write authority",(try String(contentsOf:saved,encoding:.utf8))==external)
            try await clickElement("document.querySelectorAll('.doc-section')[1].querySelector('input')")
            try await capture("explicit-recovery-restored")
            try await runImportChecks()
            if !preflight,let secret,!secret.isEmpty{
                guard checks.allSatisfy(\.passed) else{liveGate=["status":"blocked","reason":"preceding_native_checks_failed"];throw HostError.unavailable("Paid acceptance blocked because an earlier native/UI/import check failed")}
                liveGate=["status":"running","maximum":2];liveGate=try await runBoundedNativeModelSmoke(secret:secret,target:modelTarget)
            }
            }
        }catch{
            if documentReviewPreflight{await saveDocumentReviewSessionDiagnostic()}
            if liveGate["status"] as? String=="running"{liveGate["status"]="failed"}
            var detail:String
            if documentReviewPreflight,let host=error as? HostError{detail=String((host.errorDescription ?? "Document review preflight failed").prefix(220))}
            else if documentReviewPreflight,let worker=error as? WorkerFailure{detail=String(worker.message.prefix(220))}
            else if documentReviewPreflight{
                let diagnostic=error as NSError
                var message=diagnostic.localizedDescription.components(separatedBy:.newlines).first ?? ""
                message=message.replacingOccurrences(of:#"/(?:Users|private/var|var/folders)/[^\s)\]}]+"#,with:"[path]",options:.regularExpression)
                message=message.replacingOccurrences(of:#"(?i)(?:api[_-]?key|access[_-]?token|authorization|bearer)\s*[:=]?\s*[A-Za-z0-9._-]{8,}"#,with:"[credential-redacted]",options:.regularExpression)
                detail="Document review failed (\(diagnostic.domain) code \(diagnostic.code)): \(String(message.prefix(180)))"
            }
            else{
                detail=error.localizedDescription
                if acceptanceGapsPreflight || importPreflight || savePickerPreflight || exportPickerPreflight || publicMediaPreflight{
                    let diagnostic=error as NSError
                    var message=diagnostic.localizedDescription.components(separatedBy:.newlines).first ?? ""
                    if let exception=diagnostic.userInfo["WKJavaScriptExceptionMessage"] as? String{message += "; " + exception}
                    if let line=diagnostic.userInfo["WKJavaScriptExceptionLineNumber"] as? Int{message += "; line " + String(line)}
                    message=message.replacingOccurrences(of:#"/(?:Users|private/var|var/folders)/[^\s)\]}]+"#,with:"[path]",options:.regularExpression)
                    detail="Native preflight failed (\(diagnostic.domain) code \(diagnostic.code)): \(String(message.prefix(300)))"
                }
                if realBrowserPreflight,let webView=controller?.browser.webView{
                    let diagnostic=(try? await evaluate(webView,"JSON.stringify({url:location.href,title:document.title,readyState:document.readyState,text:(document.body?.textContent||'').slice(0,500),visible:(document.body?.innerText||'').slice(0,500)})")) as? String ?? "{}"
                    try? Data(diagnostic.utf8).write(to:output.appendingPathComponent("runtime-browser-diagnostic.json"))
                }
                try? await capture("integration-failure-diagnostic")
            }
            record("integration runtime",false,detail)
        }
        controller?.shutdown()
        if let originalMode{_=CGDisplaySetDisplayMode(CGMainDisplayID(),originalMode,nil)}
        let passed=checks.allSatisfy(\.passed)
        let scope=documentReviewPreflight ? "DOCUMENT-REVIEW PREFLIGHT: fixed synthetic DOCX import, bundled original-layout preview, editable table and HTML save; no API or credential use; no Office compatibility certification" : modelCancelPreflight ? "MODEL-CANCEL UI PREFLIGHT: real AppKit secure prompt and V4.1 React settings from empty home; no credential typed, no worker/API/import/preview/export gates run" : realBrowserPreflight ? "REAL-BROWSER PREFLIGHT: production WKWebView with public Example.com and Apple Swift pages; visible body, native reader and native selection quote; no API or credential use" : importPreflight ? "IMPORT PREFLIGHT: real NSOpenPanel and bundled worker import of one public synthetic TXT; no API or credential use" : acceptanceGapsPreflight ? "ACCEPTANCE-GAPS PREFLIGHT: strict native C06/C07/C08/O02 operations with bundled worker; no live model success claimed; no API or credential use" : savePickerPreflight ? "SAVE-PICKER PREFLIGHT: exact native keyboard filename and owned HTML destination; no API or credential use" : exportPickerPreflight ? "EXPORT-PICKER PREFLIGHT: real inactive NSOpenPanel reactivation, exact owned directory navigation and grant; no generation, API or credential use" : publicMediaPreflight ? "PUBLIC-MEDIA PREFLIGHT: real W3 image acquisition, independent byte comparison, Markdown export and real public failure-source retention; no API or credential use" : preflight ? "PARTIAL UI PREFLIGHT: real React/AppKit and pinned Node worker; converter/media/live/release gates NOT RUN":"real full React workspace + bundled native worker and runtime; public synthetic inputs only"
        let evidence:[String:Any]=["status":passed ? (documentReviewPreflight ? "document_review_preflight_passed" : preflight ? "partial_ui_passed":"passed"):"failed","scope":scope,"checks":checks.map{["name":$0.name,"passed":$0.passed,"detail":$0.detail] as [String:Any]},"screenshots":screenshots,"liveModelGate":liveGate,"candidateResources":documentReviewPreflight ? resources.path : "not_applicable","harnessExecutable":documentReviewPreflight ? (CommandLine.arguments.first ?? "unknown") : "not_applicable","microsoftOffice":NSWorkspace.shared.urlForApplication(withBundleIdentifier:"com.microsoft.Powerpoint") == nil ? "not_available_on_runner; no Microsoft Office compatibility certification":"installed; separate Office-open verification required","os":ProcessInfo.processInfo.operatingSystemVersionString]
        if let data=try? JSONSerialization.data(withJSONObject:evidence,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("results.json"))}
        // Private recovery state is synthetic but not an intended evidence artifact.
        try? FileManager.default.removeItem(at:privateRoot)
        secret=nil;acceptanceSecret=nil;sessionCredentialStore.clear();documentWatchdog?.cancel()
        exit(passed ? 0:1)
    }
}
MainActor.assumeIsolated{
    if let index=CommandLine.arguments.firstIndex(of:"--formal-keychain-fixture"),CommandLine.arguments.indices.contains(index+2){
        let scenario=CommandLine.arguments[index+2]
        if scenario=="stdin"{guard let fake=readLine(),fake.hasPrefix("OFFLINE_INVALID_"),fake.utf8.count<=190 else{exit(65)};exit(runFormalKeychainFixtureBlocking(directory:URL(fileURLWithPath:CommandLine.arguments[index+1]),scenario:scenario,payload:fake))}
        exit(runFormalKeychainFixtureBlocking(directory:URL(fileURLWithPath:CommandLine.arguments[index+1]),scenario:scenario))
    }
    setbuf(stdout,nil)
    let target:AcceptanceModelTarget
    do{target=try AcceptanceModelTarget.parse(CommandLine.arguments)}catch{fputs("Invalid acceptance model target.\n",stderr);exit(64)}
    if CommandLine.arguments.contains("--formal-live") || CommandLine.arguments.contains("--formal-offline"){
        let offline=CommandLine.arguments.contains("--formal-offline")
        guard !(offline && CommandLine.arguments.contains("--formal-live")),let index=CommandLine.arguments.firstIndex(of:"--resources"),CommandLine.arguments.indices.contains(index+1) else{exit(64)}
        let marker=URL(fileURLWithPath:CommandLine.arguments[index+1]).appendingPathComponent("OFFLINE-SYNTHETIC-PROVIDER.json")
        guard FileManager.default.fileExists(atPath:marker.path)==offline else{exit(65)}
        guard getenv("MAVISO_MODEL_TEST_KEY")==nil,getenv("MAVISO_DEEPSEEK_TEST_KEY")==nil,let secret=readLine(),!secret.isEmpty,secret.utf8.count<=190,!secret.contains("\r"),!secret.contains("\0"),(!offline || secret.hasPrefix("OFFLINE_INVALID_")) else{exit(65)}
        let app=NSApplication.shared,delegate=IntegrationVerifier(acceptanceSecret:secret,modelTarget:target);app.delegate=delegate;app.setActivationPolicy(.regular);app.run();exit(1)
    }
    if CommandLine.arguments.contains("--generation-race-live"){
        guard getenv("MAVISO_MODEL_TEST_KEY")==nil,getenv("MAVISO_DEEPSEEK_TEST_KEY")==nil,
              let secret=readLine(),!secret.isEmpty,secret.utf8.count<=190,
              !secret.contains("\r"),!secret.contains("\0") else{exit(65)}
        let app=NSApplication.shared,delegate=IntegrationVerifier(acceptanceSecret:secret,modelTarget:target);app.delegate=delegate;app.setActivationPolicy(.regular);app.run();exit(1)
    }
    let documentReview=CommandLine.arguments.contains("--document-review-preflight")
    let guardedKeys=["MAVISO_MODEL_TEST_KEY","MAVISO_DEEPSEEK_TEST_KEY","OPENAI_API_KEY","DEEPSEEK_API_KEY","ANTHROPIC_API_KEY","GEMINI_API_KEY","GROQ_API_KEY","MISTRAL_API_KEY","COHERE_API_KEY","AZURE_OPENAI_API_KEY"]
    if documentReview && guardedKeys.contains(where:{getenv($0) != nil}){fputs("Document review preflight refuses any configured API credential environment variable; no value was read or used.\n",stderr);exit(65)}
    let secretFreeMode=documentReview || CommandLine.arguments.contains("--invalid-key-preflight") || CommandLine.arguments.contains("--shipped-lifecycle-preflight") || CommandLine.arguments.contains(where:{["--workspace-preflight","--model-cancel-preflight","--real-browser-preflight","--import-preflight","--editor-preflight","--ime-preflight","--acceptance-gaps-preflight","--save-picker-preflight","--export-picker-preflight","--public-media-preflight","--launch-smoke"].contains($0)})
    if secretFreeMode && guardedKeys.contains(where:{getenv($0) != nil}){fputs("Secret-free native mode refuses configured API credentials.\n",stderr);exit(65)}
    let secret=documentReview ? nil : (getenv("MAVISO_MODEL_TEST_KEY") ?? getenv("MAVISO_DEEPSEEK_TEST_KEY")).map{String(cString:$0)}
    guard unsetenv("MAVISO_MODEL_TEST_KEY")==0,unsetenv("MAVISO_DEEPSEEK_TEST_KEY")==0 else{exit(70)}
    if secretFreeMode && secret?.isEmpty==false{fputs("Secret-free native modes refuse live credentials.\n",stderr);exit(65)}
    let app=NSApplication.shared,delegate=IntegrationVerifier(acceptanceSecret:secret,modelTarget:target);app.delegate=delegate;app.setActivationPolicy(.regular);app.run()
}
