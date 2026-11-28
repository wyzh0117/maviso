import AppKit
import WebKit
import CoreGraphics
import MavisoNative

struct Check:Codable {let name:String;let passed:Bool;let detail:String}
@MainActor final class RuntimeVerifier:NSObject,NSApplicationDelegate {
    var controller:WorkspaceWindowController!
    var checks:[Check]=[]
    var screenshots:[String]=[]
    var originalDisplayMode:CGDisplayMode?
    let args=CommandLine.arguments
    var output:URL {if let i=args.firstIndex(of:"--output"),args.indices.contains(i+1){return URL(fileURLWithPath:args[i+1])};return URL(fileURLWithPath:"artifacts/native")}
    func applicationDidFinishLaunching(_ notification:Notification) {Task{@MainActor in await run()}}
    func record(_ name:String,_ pass:Bool,_ detail:String="") {checks.append(Check(name:name,passed:pass,detail:detail));print("\(pass ? "PASS":"FAIL") \(name): \(detail)")}
    func evaluate(_ view:WKWebView,_ script:String) async throws -> Any? {
        try await withCheckedThrowingContinuation { continuation in view.evaluateJavaScript(script) { result,error in if let error{continuation.resume(throwing:error)}else{continuation.resume(returning:result)} } }
    }
    func configureDisplay() {
        let display=CGMainDisplayID()
        originalDisplayMode=CGDisplayCopyDisplayMode(display)
        let modes=CGDisplayCopyAllDisplayModes(display,nil) as? [CGDisplayMode] ?? []
        if let mode=modes.filter({$0.width>=1600 && $0.height>=1000}).sorted(by:{$0.width*$0.height < $1.width*$1.height}).first {
            let result=CGDisplaySetDisplayMode(display,mode,nil)
            print("Display mode request \(mode.width)x\(mode.height), result \(result.rawValue)")
        }
        print("Available display modes: " + modes.map {"\($0.width)x\($0.height)"}.joined(separator:", "))
    }
    func nativeType(_ text:String) {
        guard let window=controller.window else{return}
        for kind in [NSEvent.EventType.keyDown,.keyUp] {
            if let event=NSEvent.keyEvent(with:kind,location:.zero,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,characters:text,charactersIgnoringModifiers:text,isARepeat:false,keyCode:45) {window.sendEvent(event)}
        }
    }
    func nativeClick(at point:NSPoint) {
        guard let window=controller.window,let root=window.contentView else{return}
        let location=root.convert(point,to:nil)
        for kind in [NSEvent.EventType.leftMouseDown,.leftMouseUp] {
            if let event=NSEvent.mouseEvent(with:kind,location:location,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,eventNumber:1,clickCount:1,pressure:kind == .leftMouseDown ? 1:0) {window.sendEvent(event)}
        }
    }
    func nativeScroll(at point:NSPoint,delta:Int32) -> NSView? {
        guard let window=controller.window,let root=window.contentView,
              let target=root.hitTest(point),
              let cg=CGEvent(scrollWheelEvent2Source:nil,units:.pixel,wheelCount:1,wheel1:delta,wheel2:0,wheel3:0) else{return nil}
        let windowPoint=root.convert(point,to:nil)
        // NSEvent(cgEvent:) has no associated NSWindow. This event is dispatched directly
        // to the hit-tested view, so locationInWindow must contain WINDOW coordinates.
        // CG's top-left coordinate conversion is undone here; do not supply screenPoint.
        cg.location=CGPoint(x:windowPoint.x,y:CGDisplayBounds(CGMainDisplayID()).height-windowPoint.y)
        if let event=NSEvent(cgEvent:cg){
            print("Wheel native root=\(point) expectedWindowPoint=\(windowPoint) locationInWindow=\(event.locationInWindow) eventWindow=\(event.windowNumber) desiredWindow=\(window.windowNumber) delta=\(event.scrollingDeltaY) target=\(target)")
            target.scrollWheel(with:event)
        }
        return target
    }
    func verifyOverlay(_ name:String) async throws {
        let raw=try await evaluate(controller.workspace,"JSON.stringify((()=>{const r=document.querySelector('#browser-slot').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})())") as? String ?? "{}"
        let css=(try? JSONSerialization.jsonObject(with:Data(raw.utf8))) as? [String:Double] ?? [:]
        let zoom=Double(controller.workspace.pageZoom),base=controller.workspace.frame,native=controller.browser.webView.frame
        let expected=[Double(base.minX)+(css["x"] ?? -100)*zoom,Double(base.minY)+(css["y"] ?? -100)*zoom,(css["w"] ?? -100)*zoom,(css["h"] ?? -100)*zoom]
        let actual=[Double(native.minX),Double(native.minY),Double(native.width),Double(native.height)]
        record(name,zip(actual,expected).allSatisfy {abs($0.0-$0.1)<2},"native=\(actual), expected=\(expected), zoom=\(zoom)")
    }
    func pause(_ ms:UInt64=300) async {try? await Task.sleep(nanoseconds:ms*1_000_000)}
    func wait(_ description:String,condition: @escaping @MainActor () async -> Bool) async -> Bool {
        for _ in 0..<100 {if await condition(){return true};await pause(100)}
        record(description,false,"Timed out after 10 seconds");return false
    }
    func capture(_ name:String) async throws {
        await pause(600)
        guard let window=controller.window else{throw HostError.unavailable("No native window")}
        let size=controller.workspace.superview?.bounds.size ?? .zero
        let file=output.appendingPathComponent(name+"-\(Int(size.width))x\(Int(size.height)).png")
        let process=Process();process.executableURL=URL(fileURLWithPath:"/usr/sbin/screencapture");process.arguments=["-x","-o","-l",String(window.windowNumber),file.path]
        try process.run();process.waitUntilExit()
        guard process.terminationStatus==0,let image=NSImage(contentsOf:file),image.size.width>500,image.size.height>400 else{throw HostError.unavailable("Native window screencapture failed; no screenshot evidence claimed")}
        screenshots.append(file.lastPathComponent)
        record("screenshot.\(name)",true,"Actual macOS window capture \(Int(image.size.width))×\(Int(image.size.height))")
    }
    func run() async {
        do {
            try FileManager.default.createDirectory(at:output,withIntermediateDirectories:true)
            configureDisplay()
            await pause(500)
            controller=WorkspaceWindowController(workspaceRoot:NativeResources.root.appendingPathComponent("Web"))
            controller.present()
            NSApp.activate(ignoringOtherApps:true)
            controller.window?.makeKeyAndOrderFront(nil)
            _=NSRunningApplication.current.activate(options:[.activateAllWindows,.activateIgnoringOtherApps])
            print("MAVISO_SELF_TEST_WINDOW_READY");fflush(stdout)
            controller.window?.setContentSize(NSSize(width:1440,height:900))
            await pause(500)
            let contentSize=controller.window?.contentView?.bounds.size ?? .zero
            record("1440x900 content baseline",contentSize.width==1440 && contentSize.height==900,"Actual content \(contentSize)")
            controller.setTheme("light",persist:false)
            guard await wait("workspace loads",condition:{(try? await self.evaluate(self.controller.workspace,"window.__workspaceReady === true")) as? Bool == true}) else {finish();return}
            record("trusted bridge round trip",controller.ready && controller.acceptedBridgeRequests>0)
            record("original logo decoded",controller.glassHeader.logo.image != nil,"Original PNG, proportional image view")
            record("native glass content hierarchy",controller.glassHeader.glass.contentView != nil && controller.glassHeader.glass.superview === controller.glassHeader,"NSGlassEffectView, not CSS")
            record("independent website stores",controller.workspace.configuration.websiteDataStore !== controller.browser.webView.configuration.websiteDataStore)
            let url=URL(string:"http://127.0.0.1:18765/article.html")!
            try controller.browser.navigate(url)
            guard await wait("untrusted article loads",condition:{self.controller.browser.webView.title == "来源笔记 · 公开测试样本" && !self.controller.browser.webView.isLoading}) else{
                let events=(try? await evaluate(controller.workspace,"JSON.stringify(window.__nativeEvents)")) as? String ?? "unknown"
                print("Browser load timeout: url=\(String(describing:controller.browser.webView.url)), loading=\(controller.browser.webView.isLoading), events=\(events)")
                finish();return
            }
            let probe=try await evaluate(controller.browser.webView,"JSON.stringify(window.__bridgeProbe)") as? String ?? ""
            record("untrusted page has no privileged or isolated bridge",probe.contains("\"host\":\"undefined\"") && probe.contains("\"nativeHandler\":\"undefined\"") && probe.contains("\"selectionHandler\":\"undefined\""),probe)
            let before=controller.acceptedBridgeRequests
            _=try await evaluate(controller.browser.webView,"try { window.webkit.messageHandlers.mavisoHost.postMessage({id:'attack',method:'theme.set',params:{theme:'dark'}}); } catch(e) { window.__blocked=e.name; }")
            await pause()
            record("hostile webpage cannot call host",controller.acceptedBridgeRequests==before && controller.theme != "dark","No host invocation accepted")
            _=try await evaluate(controller.workspace,"window.maviso.request('shell.exec',{command:'echo forbidden'}).then(()=>window.__unknown='allowed').catch(()=>window.__unknown='denied'); void 0;")
            _=await wait("unknown method response",condition:{(try? await self.evaluate(self.controller.workspace,"window.__unknown")) as? String == "denied"})
            record("unknown methods fail closed",controller.rejectedBridgeRequests>0)
            // Native harness exercises the actual isolated-world -> native source boundary,
            // not webpage access to the observer. User pointer capture is separately tested.
            _=try await controller.browser.webView.evaluateJavaScript("window.webkit.messageHandlers.selectionCapture.postMessage({type:'selection',text:'Public selection',rects:[{x:10,y:10,width:100,height:20}],title:'Public test'}); void 0;",in:nil,contentWorld:controller.browser.selectionWorld)
            _=await wait("isolated selection accepted",condition:{self.controller.browser.selection != nil})
            record("selection source is native URL",controller.browser.selection?["url"] as? String == url.absoluteString)
            _=try await evaluate(controller.browser.webView,"history.pushState({},'', '/changed');")
            await pause()
            do {_=try controller.browser.quoteSelection();record("history change invalidates quote",false)}catch{record("history change invalidates quote",true)}
            _=try await evaluate(controller.browser.webView,"history.replaceState({},'', '/article.html');")
            let editor=controller.workspace
            nativeClick(at:NSPoint(x:editor.frame.minX+360,y:editor.frame.minY+180));await pause()
            controller.window?.makeFirstResponder(editor)
            _=try await evaluate(editor,"document.querySelector('#editor').focus();const r=document.createRange();r.selectNodeContents(document.querySelector('#title'));r.collapse(false);const s=window.getSelection();s.removeAllRanges();s.addRange(r);window.__inputEvents=0;document.querySelector('#editor').addEventListener('input',()=>window.__inputEvents++); void 0;")
            nativeType(" NATIVE-EDIT")
            let typed=await wait("native typing reaches editor",condition:{(try? await self.evaluate(editor,"document.querySelector('#title').textContent.includes('NATIVE-EDIT') && window.__inputEvents > 0")) as? Bool == true})
            record("native key event edits content",typed,"Observed editor input event and inserted text")
            record("editor focus",(try await evaluate(editor,"document.activeElement.id")) as? String == "editor")
            controller.window?.makeFirstResponder(controller.browser.webView)
            _=await wait("browser document becomes focused",condition:{(try? await self.evaluate(self.controller.browser.webView,"document.hasFocus()")) as? Bool == true})
            record("browser receives native focus",controller.window?.firstResponder?.isKind(of:WKWebView.self)==true || (controller.window?.firstResponder as? NSView)?.isDescendant(of:controller.browser.webView)==true)
            _=try await evaluate(editor,"document.querySelector('#editor-scroll').scrollTop=0;window.scrollTo(0,0)")
            let clickJSON=try await evaluate(editor,"JSON.stringify((()=>{const r=document.querySelector('#title').getBoundingClientRect();return {x:r.x+15,y:r.y+20}})())") as? String ?? "{}"
            let click=(try? JSONSerialization.jsonObject(with:Data(clickJSON.utf8))) as? [String:Double] ?? [:]
            let clickPoint=NSPoint(x:editor.frame.minX+(click["x"] ?? 0),y:editor.frame.minY+(click["y"] ?? 0))
            // A real return click, not a DOM Range insertion, establishes the user's new caret.
            nativeClick(at:clickPoint)
            _=await wait("workspace click regains focus and caret",condition:{(try? await self.evaluate(editor,"document.hasFocus() && document.activeElement.id==='editor' && window.getSelection().rangeCount>0")) as? Bool == true})
            let beforeReturn=try await evaluate(editor,"JSON.stringify({focused:document.hasFocus(),active:document.activeElement.id,inputs:window.__inputEvents,ranges:window.getSelection()?.rangeCount,anchor:window.getSelection()?.anchorNode?.parentElement?.id,title:document.querySelector('#title').textContent})") as? String ?? "unknown"
            print("Focus-return before native key: \(beforeReturn); responder=\(String(describing:controller.window?.firstResponder))")
            nativeType(" RETURN-EDIT")
            let resumed=await wait("focus-return native input arrives",condition:{(try? await self.evaluate(editor,"document.querySelector('#editor').textContent.includes('RETURN-EDIT') && window.__inputEvents >= 2")) as? Bool == true})
            let afterReturn=try await evaluate(editor,"JSON.stringify({focused:document.hasFocus(),active:document.activeElement.id,inputs:window.__inputEvents,title:document.querySelector('#title').textContent,returnInBody:document.body.textContent.includes('RETURN-EDIT')})") as? String ?? "unknown"
            record("editing resumes after browser focus",resumed,"before=\(beforeReturn); after=\(afterReturn)")
            _=try await evaluate(controller.browser.webView,"window.scrollTo(0,0)")
            let wheelObserver="window.__wheelEvents=[];document.addEventListener('wheel',e=>window.__wheelEvents.push({x:e.clientX,y:e.clientY,dy:e.deltaY,target:e.target.id||e.target.tagName}),{passive:true});void 0;"
            _=try await evaluate(editor,wheelObserver)
            _=try await evaluate(controller.browser.webView,wheelObserver)
            let editorPoint=NSPoint(x:editor.frame.minX+350,y:editor.frame.minY+240)
            let editorTarget=nativeScroll(at:editorPoint,delta:-180)
            record("editor hit-test reaches trusted webview",editorTarget?.isDescendant(of:editor)==true)
            await pause(500)
            let editorScroll=(try await evaluate(editor,"document.querySelector('#editor-scroll').scrollTop")) as? Double ?? 0
            let untouchedBrowser=(try await evaluate(controller.browser.webView,"window.scrollY")) as? Double ?? -1
            let browserFrame=controller.browser.webView.frame
            let browserTarget=nativeScroll(at:NSPoint(x:browserFrame.midX,y:browserFrame.midY),delta:-160)
            record("browser hit-test reaches isolated webview",browserTarget?.isDescendant(of:controller.browser.webView)==true)
            await pause(500)
            let browserScroll=(try await evaluate(controller.browser.webView,"window.scrollY")) as? Double ?? 0
            let editorAfter=(try await evaluate(editor,"document.querySelector('#editor-scroll').scrollTop")) as? Double ?? -1
            let wheelState=try await evaluate(editor,"JSON.stringify({events:window.__wheelEvents,scrollTop:document.querySelector('#editor-scroll').scrollTop,client:document.querySelector('#editor-scroll').clientHeight,height:document.querySelector('#editor-scroll').scrollHeight,selection:window.getSelection()?.rangeCount})") as? String ?? "unknown"
            let browserWheelState=try await evaluate(controller.browser.webView,"JSON.stringify(window.__wheelEvents)") as? String ?? "unknown"
            print("Wheel DOM editor=\(wheelState), browser=\(browserWheelState)")
            record("native wheel routing is independent",editorScroll>100 && untouchedBrowser==0 && browserScroll>100 && abs(editorAfter-editorScroll)<2,"editor=\(editorScroll), browserBefore=\(untouchedBrowser), browser=\(browserScroll), editorAfter=\(editorAfter)")
            _=try await evaluate(editor,"document.querySelector('#editor-scroll').scrollTop=0")
            _=try await evaluate(controller.browser.webView,"window.scrollTo(0,0)")
            controller.setTheme("light",persist:false);await pause()
            try await capture("light")
            controller.glassHeader.themeControl.selectedSegment=1
            controller.glassHeader.themeControl.sendAction(controller.glassHeader.themeControl.action!,to:controller.glassHeader.themeControl.target)
            await pause()
            record("native theme control updates trusted UI",(try await evaluate(editor,"document.documentElement.dataset.theme")) as? String == "dark")
            record("theme preserves edited text",(try await evaluate(editor,"document.querySelector('#title').textContent.includes('NATIVE-EDIT')")) as? Bool == true)
            try await capture("dark")
            controller.window?.setContentSize(NSSize(width:1280,height:800));await pause(600)
            try await verifyOverlay("browser overlay tracks full rectangle after resize")
            try await capture("dark-resized")
            controller.workspace.pageZoom=1.15;await pause(600)
            try await verifyOverlay("zoom aligns full browser rectangle")
            try await capture("dark-zoom115")
            controller.workspace.pageZoom=1.0;await pause()
            let reduced=controller.glassHeader.isReducedTransparency
            if args.contains("--expect-reduced-transparency"){record("system Reduce Transparency enabled",reduced,"NSWorkspace accessibilityDisplayShouldReduceTransparency");try await capture("reduced-transparency")}
            else if args.contains("--expect-standard-transparency"){record("system Reduce Transparency disabled",!reduced,"reduceTransparency=\(reduced)")}
            else{record("accessibility state observed",true,"reduceTransparency=\(reduced)")}
            do {try controller.browser.navigate(URL(string:"maviso://app/index.html")!);record("application scheme blocked in browser",false)}catch{record("application scheme blocked in browser",true,error.localizedDescription)}
            try controller.browser.navigate(URL(string:"http://127.0.0.1:18766/unavailable")!)
            _=await wait("failure is visible",condition:{(try? await self.evaluate(editor,"window.__nativeEvents.some(e=>e.type==='browser.failed')")) as? Bool == true})
            try await capture("browser-failure")
            try controller.browser.navigate(url)
            _=await wait("browser recovers",condition:{self.controller.browser.webView.title == "来源笔记 · 公开测试样本" && !self.controller.browser.webView.isLoading})
            record("recovery clears actual failure UI",(try await evaluate(editor,"!document.querySelector('#browser-message').classList.contains('error')")) as? Bool == true)
            record("failure recovery preserves editing",(try await evaluate(editor,"document.querySelector('#title').textContent.includes('NATIVE-EDIT')")) as? Bool == true)
            try await capture("browser-recovered")
        } catch {record("runtime exception",false,error.localizedDescription)}
        finish()
    }
    func finish() {
        let passed = !checks.isEmpty && checks.allSatisfy(\.passed)
        let encoder=JSONEncoder();encoder.outputFormatting=[.prettyPrinted,.sortedKeys]
        struct Report:Codable {let status:String;let os:String;let screenshotSource:String;let checks:[Check];let screenshots:[String]}
        let report=Report(status:passed ? "passed":"failed",os:ProcessInfo.processInfo.operatingSystemVersionString,screenshotSource:"macOS screencapture -l native NSWindow",checks:checks,screenshots:screenshots)
        if let data=try? encoder.encode(report){try? data.write(to:output.appendingPathComponent("results.json"))}
        if let mode=originalDisplayMode {CGDisplaySetDisplayMode(CGMainDisplayID(),mode,nil)}
        fflush(stdout);exit(passed ? 0:1)
    }
}
// Executable startup is on the OS main thread; keep AppKit actor-bound initialization there.
MainActor.assumeIsolated {
    let app=NSApplication.shared
    let verifier=RuntimeVerifier();app.delegate=verifier;app.setActivationPolicy(.regular);app.run()
}
