import AppKit
import WebKit

struct NativeThemeBootstrap {
    let theme:String
    let reducedTransparency:Bool
    init(preference:String?,reducedTransparency:Bool=false){
        theme=preference=="dark" ? "dark":"light"
        self.reducedTransparency=reducedTransparency
    }
    static func transparencyAssignment(_ value:Bool)->String {
        "document.documentElement?.setAttribute(\"data-reduced-transparency\", \"\(value)\");"
    }
    var userScript:WKUserScript {
        let source="""
        (() => {
          const theme = "\(theme)";
          Object.defineProperty(window, "mavisoInitialTheme", { value: theme });
          const apply = () => {
            const root = document.documentElement;
            if (!root) return false;
            root.setAttribute("data-theme", theme);
            \(Self.transparencyAssignment(reducedTransparency))
            return true;
          };
          if (!apply()) {
            const observer = new MutationObserver(() => {
              if (apply()) observer.disconnect();
            });
            observer.observe(document, { childList: true, subtree: true });
          }
        })();
        """
        return WKUserScript(source:source,injectionTime:.atDocumentStart,forMainFrameOnly:true)
    }
}

private final class WorkspaceWebView:WKWebView {
    var onFileDrop:((URL)->Bool)?
    private func fileURL(_ sender:any NSDraggingInfo)->URL? {
        guard onFileDrop != nil, sender.draggingSource == nil,
              sender.draggingSourceOperationMask.contains(.copy),
              let files=sender.draggingPasteboard.readObjects(forClasses:[NSURL.self],options:[.urlReadingFileURLsOnly:true]) as? [URL],
              files.count==1 else{return nil}
        return files.first
    }
    override func draggingEntered(_ sender:any NSDraggingInfo)->NSDragOperation {
        if fileURL(sender) != nil{return .copy}
        return super.draggingEntered(sender)
    }
    override func draggingUpdated(_ sender:any NSDraggingInfo)->NSDragOperation {
        if fileURL(sender) != nil{return .copy}
        return super.draggingUpdated(sender)
    }
    override func prepareForDragOperation(_ sender:any NSDraggingInfo)->Bool {
        if fileURL(sender) != nil{return true}
        return super.prepareForDragOperation(sender)
    }
    override func performDragOperation(_ sender:any NSDraggingInfo)->Bool {
        if let url=fileURL(sender){return onFileDrop?(url) ?? false}
        return super.performDragOperation(sender)
    }
}

public final class WorkspaceWindowController: NSWindowController, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    static func permitsBrowserRequest(_ method:String,documentAcceptance:Bool)->Bool{
        !documentAcceptance || !["browser.navigate","browser.back","browser.forward","browser.reload","browser.quoteSelection","browser.readingContent","browser.pageMedia","browser.openExternal"].contains(method)
    }
    public let workspace:WKWebView
    public var browser:BrowserHost { browsers[activeTabID]! }
    private var browsers:[String:BrowserHost]=[:]
    private var activeTabID="proof"
    private let productMode:Bool
    private let documentAcceptance:Bool
    private let services:NativeHostServices?
    private let serviceError:String?
    private let mediaHandler:DocumentMediaHandler?
    private let themePreferences:any ThemePreferenceStore
    public var onAcceptanceReady:(()->Void)?
    public var onUpdateHealthReady:(()->Void)?
    // Internal acceptance seam; nil during ordinary application use.
    var acceptanceRequestObserver:((BridgeRequest)->Void)?
    var acceptanceResponseObserver:((BridgeRequest,Any?)->Void)?
    var acceptanceResponseDelay:((BridgeRequest,Any?) async -> Void)?
    var acceptanceEventObserver:((String,[String:Any])->Bool)?
    private var acceptanceReadyDelivered=false
    private var updateHealthDelivered=false
    private var inFlight=Set<String>()
    private let closeCoordinator=NativeCloseCoordinator()
    private var closureAuthorized=false
    public var requiresCloseHandshake:Bool{(productMode && ready && !closureAuthorized) || services?.hasActiveCredentialMutation==true}
    public let glassHeader=GlassHostView(frame:.zero)
    public private(set) var theme="light"
    public var workspaceZoom:Double { Double(workspace.pageZoom) }
    public private(set) var acceptedBridgeRequests=0
    public private(set) var rejectedBridgeRequests=0
    public private(set) var ready=false
    private let root=FlippedView()
    private let quoteButton=NSButton(title:"❞  引用选定文字",target:nil,action:nil)
    private var browserRect:BrowserRect?
    private var browserVisible=false
    private let schemeHandler:BundledSchemeHandler
    public init(workspaceRoot:URL=NativeResources.workspace,browserConfiguration:WKWebViewConfiguration=WKWebViewConfiguration(),applicationRoot:URL?=nil,serviceResources:URL?=nil,hostServices:NativeHostServices?=nil,acceptanceSession:IsolatedAcceptanceSession?=nil,themePreferences:any ThemePreferenceStore=StandardThemePreferences()) {
        let proof=workspaceRoot.standardizedFileURL==NativeResources.root.appendingPathComponent("Web").standardizedFileURL
        let initialTheme=NativeThemeBootstrap(preference:themePreferences.loadTheme(),reducedTransparency:!proof && NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency)
        productMode = !proof
        var service:NativeHostServices?,failure:String?
        if !proof{do{
            if let hostServices{service=hostServices}
            else if let acceptanceSession{service=try NativeHostServices(acceptanceSession:acceptanceSession,resourceRoot:serviceResources ?? Bundle.main.resourceURL!)}
            else{service=try NativeHostServices(applicationRoot:applicationRoot,resourceRoot:serviceResources)}
        }catch{failure=error.localizedDescription}}
        services=service;serviceError=failure;documentAcceptance=acceptanceSession?.acceptsSyntheticDocuments==true;self.themePreferences=themePreferences
        mediaHandler=service.map{DocumentMediaHandler(registry:$0.assets)}
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        schemeHandler=BundledSchemeHandler(root:workspaceRoot)
        config.setURLSchemeHandler(schemeHandler,forURLScheme:"maviso")
        if let mediaHandler{config.setURLSchemeHandler(mediaHandler,forURLScheme:"maviso-file")}
        config.preferences.javaScriptCanOpenWindowsAutomatically=false
        let workspaceView=WorkspaceWebView(frame:.zero,configuration:config)
        workspace=workspaceView
        browsers["proof"]=BrowserHost(configuration:browserConfiguration,allowsNetworkNavigation:acceptanceSession?.acceptsSyntheticDocuments != true)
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
        quoteButton.tintProminence = .primary
        quoteButton.bezelColor = NSColor(srgbRed: 37/255, green: 99/255, blue: 235/255, alpha: 1)
        quoteButton.target=self;quoteButton.action=#selector(insertQuote)
        quoteButton.setAccessibilityLabel("引用选定文字；快捷键 Command Option Q")
        workspace.setAccessibilityLabel("可信整理稿编辑工作区")
        workspace.navigationDelegate=self
        if productMode,acceptanceSession==nil {
            workspaceView.registerForDraggedTypes(Array(Set(workspaceView.registeredDraggedTypes+[.fileURL])))
            workspaceView.onFileDrop={ [weak self] url in
                guard let self,self.ready,BridgePolicy.permits(url:self.workspace.url,isMainFrame:true),let services=self.services else{return false}
                do {
                    let drop=try services.authorizeWorkspaceDrop(url)
                    self.emit("host.fileDropped",payload:drop)
                    return true
                }catch{
                    self.emit("host.error",payload:["message":error.localizedDescription])
                    return false
                }
            }
        }
        config.userContentController.add(WeakScriptHandler(self),name:"mavisoHost")
        config.userContentController.addUserScript(initialTheme.userScript)
        if let bootstrap=try? String(contentsOf:NativeResources.root.appendingPathComponent("HostBridge.js"),encoding:.utf8) {
            config.userContentController.addUserScript(WKUserScript(source:bootstrap,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        }
        configureBrowser(browser,id:"proof")
        glassHeader.configureProductControls(productMode)
        glassHeader.onAction={ [weak self] action in self?.emit("host.action",payload:["action":action]) }
        closeCoordinator.onRequest={ [weak self] id in self?.emit("host.closeRequested",payload:["requestId":id]) }
        closeCoordinator.onTimeout={ [weak self] in self?.emit("host.error",payload:["message":"退出前未收到恢复备份确认，窗口已保留。请完成或取消当前操作后重试。"])}
        services?.window=window
        services?.onEvent={ [weak self] type,payload in self?.emit(type,payload:payload) }
        glassHeader.onThemeChange={ [weak self] value in self?.setTheme(value) }
        if productMode {
            NSWorkspace.shared.notificationCenter.addObserver(self,selector:#selector(accessibilityDisplayOptionsChanged(_:)),name:NSWorkspace.accessibilityDisplayOptionsDidChangeNotification,object:nil)
        }
        setTheme(initialTheme.theme,persist:false)
        layoutViews()
        workspace.load(URLRequest(url:URL(string:"maviso://app/index.html")!))
    }
    required init?(coder:NSCoder) {fatalError("init(coder:) has not been implemented")}
    public func present() { window?.center();showWindow(nil);window?.makeKeyAndOrderFront(nil);NSRunningApplication.current.activate(options:[.activateAllWindows]) }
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
        workspace.underPageBackgroundColor=NSColor.windowBackgroundColor
        glassHeader.themeControl.selectedSegment=value=="dark" ? 1:0
        if persist {themePreferences.saveTheme(value)}
        emit("theme.changed",payload:["theme":value])
    }
    public func setWorkspaceZoom(_ value:Double) {
        guard value.isFinite else{return}
        workspace.pageZoom=min(max(value,0.5),2.0)
        applyBrowserRect()
        emit("host.zoomChanged",payload:["pageZoom":workspaceZoom])
    }
    @objc private func accessibilityDisplayOptionsChanged(_ notification:Notification) {
        Task { @MainActor [weak self] in self?.applyReducedTransparency() }
    }
    private func applyReducedTransparency() {
        guard productMode,BridgePolicy.permits(url:workspace.url,isMainFrame:true) else{return}
        let script=NativeThemeBootstrap.transparencyAssignment(glassHeader.isReducedTransparency)
        workspace.evaluateJavaScript(script,completionHandler:nil)
    }
    public func emit(_ type:String,payload:[String:Any]) {
        if let acceptanceEventObserver, !acceptanceEventObserver(type, payload) { return }
        deliver(["type":type,"payload":payload],function:"emit")
    }
    private func deliver(_ object:[String:Any],function:String) {
        guard JSONSerialization.isValidJSONObject(object),let data=try? JSONSerialization.data(withJSONObject:object,options:[.fragmentsAllowed]),let json=String(data:data,encoding:.utf8) else{return}
        // JSON only, never interpolate webpage text as executable JavaScript.
        workspace.evaluateJavaScript("window.maviso?.\(function)(\(json));",completionHandler:nil)
    }
    public func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage) {
        guard message.webView === workspace,BridgePolicy.permits(url:message.frameInfo.request.url,isMainFrame:message.frameInfo.isMainFrame),BridgePolicy.permits(url:workspace.url,isMainFrame:true) else { rejectedBridgeRequests += 1;return }
        do {
            let request=try BridgeRequest(body:message.body)
            guard inFlight.count<64,!inFlight.contains(request.id) else{throw HostError.invalid("Too many or duplicate native requests")}
            acceptedBridgeRequests += 1;inFlight.insert(request.id)
            acceptanceRequestObserver?(request)
            Task{@MainActor [weak self] in
                guard let self else{return};defer{self.inFlight.remove(request.id)}
                do{
                    let result=try await self.handle(request)
                    self.acceptanceResponseObserver?(request, result)
                    if let delay=self.acceptanceResponseDelay { await delay(request, result) }
                    self.deliver(["id":request.id,"result":result],function:"receive")
                }
                catch{self.rejectedBridgeRequests += 1;self.deliver(["id":request.id,"error":["code":(error as? WorkerFailure)?.code ?? "HOST_REJECTED","message":error.localizedDescription]],function:"receive")}
            }
        } catch {
            rejectedBridgeRequests += 1
            if let body=message.body as? [String:Any],let id=body["id"] as? String,id.count<=128 {deliver(["id":id,"error":["code":"HOST_REJECTED","message":error.localizedDescription]],function:"receive")}
        }
    }
    private func handle(_ request:BridgeRequest) async throws -> Any {
        switch request.method {
        case "host.ready","host.capabilities":
            ready=true
            var result:[String:Any]=["native":true,"nativeHeader":productMode,"nativeGlass":true,"theme":theme,"recoveryDismissedRefs":themePreferences.loadDismissedRecoveryRefs(),"minimumMacOS":"26.0","browserIsolation":"separate-webview-and-content-world","fileAccess":services?.allowsDocumentAccess ?? false,"taskLauncher":false,"keychain":services?.usesPersistentCredentials ?? false,"reducedTransparency":glassHeader.isReducedTransparency]
            if let serviceError{result["serviceError"]=serviceError}
            var acceptanceWorkerReady=false
            if let services{
                do{let initialized=try await services.initialize();result["recovery"]=initialized["recovery"] ?? [];result["taskLauncher"]=services.allowsTaskLaunch;acceptanceWorkerReady=true}
                catch{result["serviceError"]=error.localizedDescription;result["recovery"]=[];if onAcceptanceReady != nil{fputs("MAVISO_ISOLATED_WORKER_START_FAILED\n",stderr);fflush(stderr)}}
            }
            if acceptanceWorkerReady && !updateHealthDelivered,let onUpdateHealthReady{updateHealthDelivered=true;onUpdateHealthReady()}
            if acceptanceWorkerReady && !acceptanceReadyDelivered,let onAcceptanceReady{acceptanceReadyDelivered=true;onAcceptanceReady()}
            return result
        case "host.recoveryDismissedRefs.add":
            guard let refs=request.params["refs"] as? [String] else{throw HostError.invalid("Invalid recovery references")}
            try themePreferences.addDismissedRecoveryRefs(refs);return ["refs":themePreferences.loadDismissedRecoveryRefs()]
        case "host.recoveryDismissedRefs.remove":
            guard let refs=request.params["refs"] as? [String] else{throw HostError.invalid("Invalid recovery references")}
            try themePreferences.removeDismissedRecoveryRefs(refs);return ["refs":themePreferences.loadDismissedRecoveryRefs()]
        case "host.closeReady":
            guard let id=request.params["requestId"] as? String,let approved=request.params["approved"] as? Bool else{throw HostError.invalid("Invalid native close acknowledgement")}
            guard closeCoordinator.isPending(requestID:id) else{return ["applied":false]}
            if approved,let services{
                let cleanup=await services.cleanupActivePreviewsForClose()
                if cleanup.pendingCount>0 || !cleanup.stateSaved{let message=cleanup.stateSaved ? "原件预览清理未完成；窗口仍会按你的关闭选择继续关闭，剩余预览编号已记录并会在下次启动重试。":"预览清理状态未能完整保存；窗口仍按你的关闭选择继续关闭。没有扫描或删除其他文件。";services.onEvent?("host.error",["message":message])}
            }
            return ["applied":closeCoordinator.complete(requestID:id,approved:approved)]
        case "host.state":
            let p=request.params
            guard let title=p["title"] as? String,title.count<=1000,let stage=p["stage"] as? String,["organize","generate"].contains(stage),let dirty=p["dirty"] as? Bool,let settings=p["settings"] as? Bool,let canSave=p["canSave"] as? Bool,let canGenerate=p["canGenerate"] as? Bool else{throw HostError.invalid("Invalid native header state")}
            window?.title=title.isEmpty ? "满视 Maviso":title+" — 满视 Maviso";window?.isDocumentEdited=dirty
            glassHeader.applyState(title:title,stage:stage,dirty:dirty,settings:settings,canSave:canSave,canGenerate:canGenerate);return ["applied":true]
        case "theme.set":
            guard let theme=request.params["theme"] as? String,["light","dark"].contains(theme) else{throw HostError.invalid("Only Light and Dark themes are supported")}
            setTheme(theme);return ["theme":theme]
        case "browser.activate":
            let id=try tabID(request.params);_=try tab(id,create:true)
            browser.clearSelection();browser.webView.isHidden=true;activeTabID=id;browserVisible=false;quoteButton.isHidden=true
            browser.publishCurrentState();return ["active":true]
        case "browser.close":
            let id=try tabID(request.params)
            if let closing=browsers[id],id != "proof"{closing.clearSelection();closing.webView.stopLoading();closing.webView.removeFromSuperview();browsers.removeValue(forKey:id)}
            if activeTabID==id{activeTabID="proof";browserVisible=false;applyBrowserRect()};return ["closed":true]
        case "browser.setFrame":
            let id=try tabID(request.params)
            guard id==activeTabID else{return ["applied":false]}
            guard let x=request.params["x"] as? Double,let y=request.params["y"] as? Double,let width=request.params["width"] as? Double,let height=request.params["height"] as? Double,let visible=request.params["visible"] as? Bool else {throw HostError.invalid("Invalid browser frame")}
            browserRect=try BrowserRect(x:x,y:y,width:width,height:height);browserVisible=visible;applyBrowserRect();return ["applied":true]
        case "browser.navigate":
            guard Self.permitsBrowserRequest(request.method,documentAcceptance:documentAcceptance) else{throw HostError.denied("文档隔离验收已关闭网页导航和网络访问")}
            guard let text=request.params["url"] as? String,let url=URL(string:text) else{throw HostError.invalid("Invalid URL")}
            try tab(tabID(request.params),create:true).navigate(url);return ["loading":true]
        case "browser.back","browser.forward","browser.reload":
            guard Self.permitsBrowserRequest(request.method,documentAcceptance:documentAcceptance) else{throw HostError.denied("文档隔离验收已关闭网页导航和网络访问")}
            let target=try tab(tabID(request.params));target.clearSelection()
            if request.method=="browser.back"{target.webView.goBack()}else if request.method=="browser.forward"{target.webView.goForward()}else{try target.reload()};return [:] as [String:Any]
        case "browser.readingContent":
            guard Self.permitsBrowserRequest(request.method, documentAcceptance: documentAcceptance),
                  try tabID(request.params) == activeTabID else { throw HostError.denied("只能读取当前网页") }
            return try await browser.readingContent()
        case "browser.pageMedia":
            guard Self.permitsBrowserRequest(request.method, documentAcceptance: documentAcceptance),
                  try tabID(request.params) == activeTabID else { throw HostError.denied("只能收集当前网页的媒体来源") }
            return try await browser.pageMedia()
        case "browser.openExternal":
            guard Self.permitsBrowserRequest(request.method, documentAcceptance: documentAcceptance),
                  let text = request.params["url"] as? String, let url = URL(string: text),
                  BridgePolicy.permitsBrowserURL(url) else { throw HostError.denied("只能在系统浏览器打开 HTTP 或 HTTPS 地址") }
            guard NSWorkspace.shared.open(url) else { throw HostError.unavailable("无法打开系统浏览器") }
            return ["opened": true]
        case "browser.quoteSelection":
            guard Self.permitsBrowserRequest(request.method,documentAcceptance:documentAcceptance) else{throw HostError.denied("文档隔离验收已关闭网页导航和网络访问")}
            guard try tabID(request.params)==activeTabID else{throw HostError.denied("只能引用当前网页选区")};return try browser.quoteSelection()
        default:
            guard let services else{throw HostError.unavailable(serviceError ?? "架构验证包未包含完整文档与任务服务，请使用完整应用包")}
            return try await services.handle(request.method,params:request.params)
        }
    }
    private func tabID(_ p:[String:Any])throws->String{
        guard let id=p["tabId"] as? String ?? (p["tabId"]==nil ? "proof":nil),id.range(of:"^[A-Za-z0-9_-]{1,100}$",options:.regularExpression) != nil else{throw HostError.invalid("Invalid browser tab reference")};return id
    }
    private func tab(_ id:String,create:Bool=false)throws->BrowserHost{
        if let browser=browsers[id]{return browser}
        guard create,browsers.count<33 else{throw HostError.invalid("网页标签不存在，或已达到 32 个标签上限")}
        let browser=BrowserHost(allowsNetworkNavigation:!documentAcceptance);browsers[id]=browser;configureBrowser(browser,id:id)
        browser.webView.isHidden=true;root.addSubview(browser.webView,positioned:.below,relativeTo:quoteButton);return browser
    }
    private func configureBrowser(_ browser:BrowserHost,id:String){
        browser.onEvent={ [weak self] type,payload in var tagged=payload;tagged["tabId"]=id;self?.emit(type,payload:tagged) }
        browser.onSelection={ [weak self] selection in guard self?.activeTabID==id else{return};self?.showQuote(selection) }
    }
    public func requestClose(completion:@escaping(Bool)->Void){
        if !requiresCloseHandshake{completion(true);return}
        services?.pauseCredentialMutationsForClose()
        Task{@MainActor [weak self] in
            guard let self else{completion(false);return}
            await self.services?.waitForCredentialMutationsToFinish()
            guard self.productMode && self.ready && !self.closureAuthorized else{self.closureAuthorized=true;completion(true);return}
            self.closeCoordinator.request{[weak self] approved in
                guard let self else{completion(false);return}
                if approved{self.closureAuthorized=true}else{self.services?.resumeCredentialMutationsAfterCancelledClose()}
                completion(approved)
            }
        }
    }
    public func windowShouldClose(_ sender:NSWindow)->Bool{
        if !requiresCloseHandshake{return true}
        requestClose{[weak self] approved in if approved{self?.window?.performClose(nil)}};return false
    }
    public func shutdown(){closureAuthorized=true;services?.worker.stop();for browser in browsers.values{browser.webView.stopLoading()}}
    public func stopForIsolatedTermination()async->Bool{guard let services else{return true};return await services.stopForIsolatedTermination()}
    public func windowWillClose(_ notification:Notification){shutdown()}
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
        let frame=browser.webView.frame,zoom=Double(browser.webView.pageZoom)
        let x=min(max(frame.minX+8,frame.minX+(rect["x"] ?? 0)*zoom),frame.maxX-164)
        let y=min(frame.maxY-38,max(frame.minY+4,frame.minY+((rect["y"] ?? 0)+(rect["height"] ?? 0))*zoom+8))
        quoteButton.frame=NSRect(x:x,y:y,width:156,height:30);quoteButton.isHidden=false
    }
    @objc private func insertQuote() { do{_=try browser.quoteSelection();browser.clearSelection()}catch{emit("host.error",payload:["message":error.localizedDescription])} }
    public func webView(_ webView:WKWebView,decidePolicyFor navigationAction:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        let allowed=BridgePolicy.permits(url:navigationAction.request.url,isMainFrame:navigationAction.targetFrame?.isMainFrame==true)
        if !allowed {rejectedBridgeRequests += 1}
        decisionHandler(allowed ? .allow:.cancel)
    }
    public func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) {
        applyReducedTransparency()
        emit("theme.changed",payload:["theme":theme]);emit("host.loaded",payload:[:])
    }
}
