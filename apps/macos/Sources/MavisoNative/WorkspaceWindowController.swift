import AppKit
import WebKit

public final class WorkspaceWindowController: NSWindowController, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    public let workspace:WKWebView
    public let browser:BrowserHost
    public let glassHeader=GlassHostView(frame:.zero)
    public private(set) var theme="light"
    public private(set) var acceptedBridgeRequests=0
    public private(set) var rejectedBridgeRequests=0
    public private(set) var ready=false
    private let root=FlippedView()
    private let quoteButton=NSButton(title:"❞  引用选定文字",target:nil,action:nil)
    private var browserRect:BrowserRect?
    private var browserVisible=false
    private let schemeHandler:BundledSchemeHandler
    public init(workspaceRoot:URL=NativeResources.workspace,browserConfiguration:WKWebViewConfiguration=WKWebViewConfiguration()) {
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.processPool=WKProcessPool()
        schemeHandler=BundledSchemeHandler(root:workspaceRoot)
        config.setURLSchemeHandler(schemeHandler,forURLScheme:"maviso")
        config.preferences.javaScriptCanOpenWindowsAutomatically=false
        workspace=WKWebView(frame:.zero,configuration:config)
        browser=BrowserHost(configuration:browserConfiguration)
        let window=NSWindow(contentRect:NSRect(x:0,y:0,width:1440,height:900),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
        super.init(window:window)
        window.title="满视 Maviso"
        window.minSize=NSSize(width:920,height:620)
        window.contentView=root;window.delegate=self
        window.titlebarAppearsTransparent=true
        window.backgroundColor=NSColor.windowBackgroundColor
        root.wantsLayer=true
        root.addSubview(workspace)
        root.addSubview(glassHeader)
        root.addSubview(browser.webView)
        root.addSubview(quoteButton)
        quoteButton.isHidden=true;quoteButton.bezelStyle = .rounded
        quoteButton.target=self;quoteButton.action=#selector(insertQuote)
        quoteButton.setAccessibilityLabel("引用选定文字；快捷键 Command Option Q")
        workspace.setAccessibilityLabel("可信整理稿编辑工作区")
        workspace.navigationDelegate=self
        config.userContentController.add(WeakScriptHandler(self),name:"mavisoHost")
        if let bootstrap=try? String(contentsOf:NativeResources.root.appendingPathComponent("HostBridge.js"),encoding:.utf8) {
            config.userContentController.addUserScript(WKUserScript(source:bootstrap,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        }
        browser.onEvent={ [weak self] type,payload in self?.emit(type,payload:payload) }
        browser.onSelection={ [weak self] selection in self?.showQuote(selection) }
        glassHeader.onThemeChange={ [weak self] value in self?.setTheme(value) }
        let saved=UserDefaults.standard.string(forKey:"maviso.theme")
        setTheme(saved=="dark" ? "dark":"light",persist:false)
        layoutViews()
        workspace.load(URLRequest(url:URL(string:"maviso://app/index.html")!))
    }
    required init?(coder:NSCoder) {fatalError("init(coder:) has not been implemented")}
    public func present() { window?.center();showWindow(nil);window?.makeKeyAndOrderFront(nil);NSApp.activate(ignoringOtherApps:true) }
    public func windowDidResize(_ notification:Notification) { layoutViews();emit("host.resize",payload:[:]) }
    private func layoutViews() {
        let b=root.bounds
        glassHeader.frame=NSRect(x:16,y:10,width:max(0,b.width-32),height:54)
        workspace.frame=NSRect(x:0,y:76,width:b.width,height:max(0,b.height-76))
        applyBrowserRect()
    }
    public func setTheme(_ value:String,persist:Bool=true) {
        guard ["light","dark"].contains(value) else{return}
        theme=value
        window?.appearance=NSAppearance(named:value=="dark" ? .darkAqua:.aqua)
        glassHeader.themeControl.selectedSegment=value=="dark" ? 1:0
        if persist {UserDefaults.standard.set(value,forKey:"maviso.theme")}
        emit("theme.changed",payload:["theme":value])
    }
    public func emit(_ type:String,payload:[String:Any]) { deliver(["type":type,"payload":payload],function:"emit") }
    private func deliver(_ object:[String:Any],function:String) {
        guard JSONSerialization.isValidJSONObject(object),let data=try? JSONSerialization.data(withJSONObject:object,options:[.fragmentsAllowed]),let json=String(data:data,encoding:.utf8) else{return}
        // JSON only, never interpolate webpage text as executable JavaScript.
        workspace.evaluateJavaScript("window.maviso?.\(function)(\(json));",completionHandler:nil)
    }
    public func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage) {
        guard message.webView === workspace,BridgePolicy.permits(url:message.frameInfo.request.url,isMainFrame:message.frameInfo.isMainFrame),BridgePolicy.permits(url:workspace.url,isMainFrame:true) else { rejectedBridgeRequests += 1;return }
        do {
            let request=try BridgeRequest(body:message.body)
            acceptedBridgeRequests += 1
            let result=try handle(request)
            deliver(["id":request.id,"result":result],function:"receive")
        } catch {
            rejectedBridgeRequests += 1
            if let body=message.body as? [String:Any],let id=body["id"] as? String,id.count<=128 {deliver(["id":id,"error":["code":"HOST_REJECTED","message":error.localizedDescription]],function:"receive")}
        }
    }
    private func handle(_ request:BridgeRequest) throws -> Any {
        switch request.method {
        case "host.ready","host.capabilities":
            ready=true
            return ["native":true,"nativeGlass":true,"theme":theme,"minimumMacOS":"26.0","browserIsolation":"separate-webview-and-content-world","fileAccess":false,"taskLauncher":false,"keychain":false,"reducedTransparency":glassHeader.isReducedTransparency]
        case "theme.set":
            guard let theme=request.params["theme"] as? String,["light","dark"].contains(theme) else{throw HostError.invalid("Only Light and Dark themes are supported")}
            setTheme(theme);return ["theme":theme]
        case "browser.setFrame":
            guard let x=request.params["x"] as? Double,let y=request.params["y"] as? Double,let width=request.params["width"] as? Double,let height=request.params["height"] as? Double,let visible=request.params["visible"] as? Bool else {throw HostError.invalid("Invalid browser frame")}
            browserRect=try BrowserRect(x:x,y:y,width:width,height:height);browserVisible=visible;applyBrowserRect();return ["applied":true]
        case "browser.navigate":
            guard let text=request.params["url"] as? String,let url=URL(string:text) else{throw HostError.invalid("Invalid URL")}
            try browser.navigate(url);return ["loading":true]
        case "browser.back": browser.clearSelection();browser.webView.goBack();return [:] as [String:Any]
        case "browser.forward": browser.clearSelection();browser.webView.goForward();return [:] as [String:Any]
        case "browser.reload": browser.clearSelection();browser.webView.reload();return [:] as [String:Any]
        case "browser.quoteSelection":return try browser.quoteSelection()
        default:throw HostError.unavailable("This capability has not been implemented")
        }
    }
    private func applyBrowserRect() {
        guard let rect=browserRect,browserVisible else{browser.webView.isHidden=true;quoteButton.isHidden=true;return}
        let zoom=Double(workspace.pageZoom)
        guard let scaled=try? BrowserRect(x:rect.x*zoom,y:rect.y*zoom,width:rect.width*zoom,height:rect.height*zoom) else{return}
        let r=scaled.clipped(toWidth:Double(workspace.bounds.width),height:Double(workspace.bounds.height))
        browser.webView.frame=NSRect(x:workspace.frame.minX+r.x,y:workspace.frame.minY+r.y,width:r.width,height:r.height)
        browser.webView.isHidden=r.width<1 || r.height<1
        browser.clearSelection()
    }
    private func showQuote(_ selection:[String:Any]?) {
        guard !browser.webView.isHidden,let rects=selection?["rects"] as? [[String:Double]],let rect=rects.last else{quoteButton.isHidden=true;return}
        let frame=browser.webView.frame
        let x=min(max(frame.minX+8,frame.minX+(rect["x"] ?? 0)),frame.maxX-164)
        let y=min(frame.maxY-38,max(frame.minY+4,frame.minY+(rect["y"] ?? 0)+(rect["height"] ?? 0)+8))
        quoteButton.frame=NSRect(x:x,y:y,width:156,height:30);quoteButton.isHidden=false
    }
    @objc private func insertQuote() { do{_=try browser.quoteSelection();browser.clearSelection()}catch{emit("host.error",payload:["message":error.localizedDescription])} }
    public func webView(_ webView:WKWebView,decidePolicyFor navigationAction:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        let allowed=BridgePolicy.permits(url:navigationAction.request.url,isMainFrame:navigationAction.targetFrame?.isMainFrame==true)
        if !allowed {rejectedBridgeRequests += 1}
        decisionHandler(allowed ? .allow:.cancel)
    }
    public func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) { emit("theme.changed",payload:["theme":theme]);emit("host.loaded",payload:[:]) }
}
