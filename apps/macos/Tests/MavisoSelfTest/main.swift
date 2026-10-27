import AppKit
import WebKit
import MavisoNative

struct Check:Codable {let name:String;let passed:Bool;let detail:String}
@MainActor final class RuntimeVerifier:NSObject,NSApplicationDelegate {
    var controller:WorkspaceWindowController!
    var checks:[Check]=[]
    var screenshots:[String]=[]
    let args=CommandLine.arguments
    var output:URL {if let i=args.firstIndex(of:"--output"),args.indices.contains(i+1){return URL(fileURLWithPath:args[i+1])};return URL(fileURLWithPath:"artifacts/native")}
    func applicationDidFinishLaunching(_ notification:Notification) {Task{@MainActor in await run()}}
    func record(_ name:String,_ pass:Bool,_ detail:String="") {checks.append(Check(name:name,passed:pass,detail:detail));print("\(pass ? "PASS":"FAIL") \(name): \(detail)")}
    func evaluate(_ view:WKWebView,_ script:String) async throws -> Any? {
        try await withCheckedThrowingContinuation { continuation in view.evaluateJavaScript(script) { result,error in if let error{continuation.resume(throwing:error)}else{continuation.resume(returning:result)} } }
    }
    func pause(_ ms:UInt64=300) async {try? await Task.sleep(nanoseconds:ms*1_000_000)}
    func wait(_ description:String,condition: @escaping @MainActor () async -> Bool) async -> Bool {
        for _ in 0..<100 {if await condition(){return true};await pause(100)}
        record(description,false,"Timed out after 10 seconds");return false
    }
    func capture(_ name:String) async throws {
        await pause(600)
        guard let window=controller.window else{throw HostError.unavailable("No native window")}
        let file=output.appendingPathComponent(name+".png")
        let process=Process();process.executableURL=URL(fileURLWithPath:"/usr/sbin/screencapture");process.arguments=["-x","-o","-l",String(window.windowNumber),file.path]
        try process.run();process.waitUntilExit()
        guard process.terminationStatus==0,let image=NSImage(contentsOf:file),image.size.width>500,image.size.height>400 else{throw HostError.unavailable("Native window screencapture failed; no screenshot evidence claimed")}
        screenshots.append(file.lastPathComponent)
        record("screenshot.\(name)",true,"Actual macOS window capture \(Int(image.size.width))×\(Int(image.size.height))")
    }
    func run() async {
        do {
            try FileManager.default.createDirectory(at:output,withIntermediateDirectories:true)
            controller=WorkspaceWindowController(workspaceRoot:NativeResources.root.appendingPathComponent("Web"))
            controller.present()
            controller.setTheme("light",persist:false)
            guard await wait("workspace loads",condition:{(try? await self.evaluate(self.controller.workspace,"window.__workspaceReady === true")) as? Bool == true}) else {finish();return}
            record("trusted bridge round trip",controller.ready && controller.acceptedBridgeRequests>0)
            record("original logo decoded",controller.glassHeader.logo.image != nil,"Original PNG, proportional image view")
            record("native glass content hierarchy",controller.glassHeader.glass.contentView != nil && controller.glassHeader.glass.superview === controller.glassHeader,"NSGlassEffectView, not CSS")
            record("independent website stores",controller.workspace.configuration.websiteDataStore !== controller.browser.webView.configuration.websiteDataStore)
            let url=URL(string:"http://127.0.0.1:18765/article.html")!
            try controller.browser.navigate(url)
            guard await wait("untrusted article loads",condition:{self.controller.browser.webView.title == "来源笔记 · 公开测试样本" && !self.controller.browser.webView.isLoading}) else{finish();return}
            let probe=try await evaluate(controller.browser.webView,"JSON.stringify(window.__bridgeProbe)") as? String ?? ""
            record("untrusted page has no privileged or isolated bridge",probe.contains("\"host\":\"undefined\"") && probe.contains("\"nativeHandler\":\"undefined\"") && probe.contains("\"selectionHandler\":\"undefined\""),probe)
            let before=controller.acceptedBridgeRequests
            _=try await evaluate(controller.browser.webView,"try { window.webkit.messageHandlers.mavisoHost.postMessage({id:'attack',method:'theme.set',params:{theme:'dark'}}); } catch(e) { window.__blocked=e.name; }")
            await pause()
            record("hostile webpage cannot call host",controller.acceptedBridgeRequests==before && controller.theme != "dark","No host invocation accepted")
            _=try await evaluate(controller.workspace,"window.maviso.request('shell.exec',{command:'echo forbidden'}).then(()=>window.__unknown='allowed').catch(()=>window.__unknown='denied'); void 0;")
            _=await wait("unknown method response",condition:{(try? await self.evaluate(self.controller.workspace,"window.__unknown")) as? String == "denied"})
            record("unknown methods fail closed",controller.rejectedBridgeRequests>0)
            let editor=controller.workspace
            controller.window?.makeFirstResponder(editor)
            _=try await evaluate(editor,"document.querySelector('#editor').focus();document.querySelector('#title').textContent='原生验证：内容仍可编辑';")
            record("editor focus",(try await evaluate(editor,"document.activeElement.id")) as? String == "editor")
            controller.window?.makeFirstResponder(controller.browser.webView)
            record("browser receives native focus",controller.window?.firstResponder?.isKind(of:WKWebView.self)==true || (controller.window?.firstResponder as? NSView)?.isDescendant(of:controller.browser.webView)==true)
            controller.window?.makeFirstResponder(editor)
            _=try await evaluate(editor,"document.querySelector('#editor').focus();document.querySelector('#editor-scroll').scrollTop=180;")
            _=try await evaluate(controller.browser.webView,"window.scrollTo(0,160)")
            await pause()
            let editorScroll=(try await evaluate(editor,"document.querySelector('#editor-scroll').scrollTop")) as? Double ?? 0
            let browserScroll=(try await evaluate(controller.browser.webView,"window.scrollY")) as? Double ?? 0
            record("independent scroll regions",editorScroll>100 && browserScroll>100,"editor=\(editorScroll), browser=\(browserScroll)")
            _=try await evaluate(editor,"document.querySelector('#editor-scroll').scrollTop=0")
            _=try await evaluate(controller.browser.webView,"window.scrollTo(0,0)")
            controller.setTheme("light",persist:false);await pause()
            try await capture("light-1440")
            controller.glassHeader.themeControl.selectedSegment=1
            controller.glassHeader.themeControl.sendAction(controller.glassHeader.themeControl.action!,to:controller.glassHeader.themeControl.target)
            await pause()
            record("native theme control updates trusted UI",(try await evaluate(editor,"document.documentElement.dataset.theme")) as? String == "dark")
            record("theme preserves edited text",(try await evaluate(editor,"document.querySelector('#title').textContent")) as? String == "原生验证：内容仍可编辑")
            try await capture("dark-1440")
            controller.window?.setContentSize(NSSize(width:1280,height:800));await pause(600)
            let rect=try await evaluate(editor,"JSON.stringify((()=>{const r=document.querySelector('#browser-slot').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})())") as? String ?? "{}"
            let object=(try? JSONSerialization.jsonObject(with:Data(rect.utf8))) as? [String:Double] ?? [:]
            let native=controller.browser.webView.frame
            record("browser overlay tracks resize",abs(native.minX-(object["x"] ?? -100))<2 && abs(native.width-(object["w"] ?? -100))<2,"native=\(native), CSS=\(rect)")
            try await capture("dark-1280")
            controller.workspace.pageZoom=1.15;await pause(600)
            record("zoom leaves browser within workspace",controller.workspace.frame.contains(controller.browser.webView.frame))
            controller.workspace.pageZoom=1.0;await pause()
            let reduced=controller.glassHeader.isReducedTransparency
            if args.contains("--expect-reduced-transparency"){record("system Reduce Transparency enabled",reduced,"NSWorkspace accessibilityDisplayShouldReduceTransparency");try await capture("reduced-transparency")}
            else{record("accessibility state observed",true,"reduceTransparency=\(reduced)")}
            do {try controller.browser.navigate(URL(string:"maviso://app/index.html")!);record("application scheme blocked in browser",false)}catch{record("application scheme blocked in browser",true,error.localizedDescription)}
            try controller.browser.navigate(URL(string:"http://127.0.0.1:18766/unavailable")!)
            _=await wait("failure is visible",condition:{(try? await self.evaluate(editor,"window.__nativeEvents.some(e=>e.type==='browser.failed')")) as? Bool == true})
            try await capture("browser-failure")
            try controller.browser.navigate(url)
            _=await wait("browser recovers",condition:{self.controller.browser.webView.title == "来源笔记 · 公开测试样本" && !self.controller.browser.webView.isLoading})
            record("recovery clears actual failure UI",(try await evaluate(editor,"!document.querySelector('#browser-message').classList.contains('error')")) as? Bool == true)
            record("failure recovery preserves editing",(try await evaluate(editor,"document.querySelector('#title').textContent")) as? String == "原生验证：内容仍可编辑")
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
        fflush(stdout);exit(passed ? 0:1)
    }
}
// Executable startup is on the OS main thread; keep AppKit actor-bound initialization there.
MainActor.assumeIsolated {
    let app=NSApplication.shared
    let verifier=RuntimeVerifier();app.delegate=verifier;app.setActivationPolicy(.regular);app.run()
}
