import AppKit
import WebKit

public final class BrowserHost: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    public let webView: WKWebView
    public let selectionWorld = WKContentWorld.world(name:"MavisoSelection")
    public var onEvent: ((String,[String:Any])->Void)?
    public var onSelection: (([String:Any]?)->Void)?
    public private(set) var selection: [String:Any]?
    public private(set) var blockedNavigationCount=0
    private var navigationState=BrowserNavigationState()
    private(set) var navigationGeneration=0
    private let allowsNetworkNavigation:Bool
    private var urlObservation:NSKeyValueObservation?
    public init(configuration: WKWebViewConfiguration = WKWebViewConfiguration(),allowsNetworkNavigation:Bool=true) {
        self.allowsNetworkNavigation=allowsNetworkNavigation
        configuration.websiteDataStore = .nonPersistent()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically=false
        webView=WKWebView(frame:.zero,configuration:configuration)
        super.init()
        let capture=(try? String(contentsOf:NativeResources.root.appendingPathComponent("SelectionCapture.js"),encoding:.utf8)) ?? ""
        configuration.userContentController.add(WeakScriptHandler(self),contentWorld:selectionWorld,name:"selectionCapture")
        configuration.userContentController.addUserScript(WKUserScript(source:capture,injectionTime:.atDocumentEnd,forMainFrameOnly:true,in:selectionWorld))
        webView.navigationDelegate=self; webView.uiDelegate=self
        urlObservation=webView.observe(\.url,options:[.new]) { [weak self] _,_ in self?.clearSelection() }
        webView.setAccessibilityLabel("独立网页浏览器，无本机权限")
    }
    public func navigate(_ url:URL) throws {
        guard allowsNetworkNavigation,BridgePolicy.permitsBrowserURL(url) else { blockedNavigationCount += 1; throw HostError.denied("此验收模式已关闭网页导航和网络访问") }
        navigationState.request(url);clearSelection(); webView.load(URLRequest(url:url))
    }
    public func reload() throws {
        if let failed=navigationState.retryURL{try navigate(failed)}else{webView.reload()}
    }
    public func readingContent() async throws -> [String: String] {
        guard allowsNetworkNavigation, navigationState.retryURL == nil,
              let url = webView.url, BridgePolicy.permitsBrowserURL(url) else {
            throw HostError.denied("请先打开并载入可阅读的网页")
        }
        for attempt in 0..<6 {
            if !webView.isLoading, navigationState.retryURL == nil, webView.url == url {
                let selectedNavigationGeneration = navigationGeneration
                let text = try await webView.evaluateJavaScript("""
                    (() => {
                      const root = document.querySelector('article,main,[role="main"]') || document.body;
                      const visible = (root?.innerText || '').trim();
                      const copy = root?.cloneNode(true);
                      copy?.querySelectorAll('script,style,noscript,template,svg').forEach(node => node.remove());
                      const fallback = (copy?.textContent || '').replace(/\\s+/g, ' ').trim();
                      return (visible || fallback).slice(0, 120000);
                    })()
                    """, in: nil, contentWorld: selectionWorld) as? String
                if webView.url == url, navigationGeneration == selectedNavigationGeneration, !webView.isLoading, navigationState.retryURL == nil {
                    guard let text, !text.isEmpty else {
                        throw HostError.denied("网页没有可阅读的文字，或页面已改变。请查看原网页。")
                    }
                    return ["url": url.absoluteString, "title": webView.title ?? "网页", "text": text]
                }
            }
            if attempt < 5 { try? await Task.sleep(nanoseconds: 250_000_000) }
        }
        throw HostError.denied("网页仍在载入或已改变，请稍后重试。")
    }
    public func pageMedia() async throws -> [[String: String]] {
        guard allowsNetworkNavigation, !webView.isLoading, navigationState.retryURL == nil,
              let page = webView.url, BridgePolicy.permitsBrowserURL(page) else {
            throw HostError.denied("请先打开并载入网页")
        }
        let selectedNavigationGeneration = navigationGeneration
        let value = try await webView.evaluateJavaScript("""
            Array.from(document.querySelectorAll('video,audio,img')).slice(0, 300)
              .map((node) => ({
                kind: node.localName === 'img' ? 'image' : node.localName,
                title: (node.alt || node.title || node.getAttribute('aria-label') || '').slice(0, 200),
                url: node.currentSrc || node.src || node.querySelector('source[src]')?.src || ''
              })).filter((item) => /^https?:/.test(item.url)).slice(0, 24)
            """, in: nil, contentWorld: selectionWorld)
        guard webView.url == page, navigationGeneration == selectedNavigationGeneration, !webView.isLoading,
              let candidates = value as? [[String: String]] else {
            throw HostError.denied("网页在读取媒体时发生变化，请重试。")
        }
        return candidates.filter {
            guard let url = $0["url"], url.count <= 8192, let parsed = URL(string: url) else { return false }
            return BridgePolicy.permitsBrowserURL(parsed)
        }
    }
    public func clearSelection() { selection=nil; onSelection?(nil) }
    private func beginDocumentNavigation() { navigationGeneration += 1;clearSelection() }
    public func quoteSelection() throws -> [String:Any] {
        guard let selection, let url=webView.url, BridgePolicy.permitsBrowserURL(url), selection["navigationGeneration"] as? Int == navigationGeneration,
              let captured=selection["url"] as? String, let capturedURL=URL(string:captured),
              SelectionSourcePolicy.permits(capturedURL:capturedURL,currentURL:url,frameURL:capturedURL,isLoading:webView.isLoading) else { throw HostError.denied("请先选中网页正文，再停留在选中文字上") }
        return publishQuote(selection)
    }
    private func publishQuote(_ selection:[String:Any])->[String:Any] {
        var result=selection; result.removeValue(forKey:"navigationGeneration")
        // URL is always native WKWebView state, never a URL submitted by webpage JS.
        result["capturedAt"]=ISO8601DateFormatter().string(from:Date())
        onEvent?("browser.quote",result); return result
    }
    public func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage) {
        guard message.webView === webView, message.frameInfo.isMainFrame,
              let url=webView.url, BridgePolicy.permitsBrowserURL(url),
              SelectionSourcePolicy.permits(capturedURL:url,currentURL:url,frameURL:message.frameInfo.request.url,isLoading:webView.isLoading),
              let payload=message.body as? [String:Any], let type=payload["type"] as? String else { return }
        if type == "clear" { selection=nil; onSelection?(nil); return }
        guard type == "selection" || (type == "keyboard-quote" && !webView.isHidden),
              let text=payload["text"] as? String, !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,text.count <= 32_000,
              let rects=payload["rects"] as? [[String:Double]], !rects.isEmpty, rects.count <= 200,
              rects.allSatisfy({r in ["x","y","width","height"].allSatisfy({r[$0]?.isFinite == true}) && (r["width"] ?? 0)>0 && (r["height"] ?? 0)>0}) else {return}
        let safe:[String:Any]=["text":text,"rects":rects,"title":String((payload["title"] as? String ?? "网页").prefix(512)),"url":url.absoluteString,"navigationGeneration":navigationGeneration]
        if type == "keyboard-quote" { _=publishQuote(safe); return }
        selection=safe;onSelection?(safe)
    }
    public func webView(_ webView:WKWebView,decidePolicyFor navigationAction:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        guard allowsNetworkNavigation,let url=navigationAction.request.url,BridgePolicy.permitsBrowserURL(url) else {
            blockedNavigationCount += 1
            onEvent?("browser.blocked",["message":"网页请求了未获授权的地址类型"])
            decisionHandler(.cancel);return
        }
        if navigationAction.targetFrame == nil || navigationAction.targetFrame?.isMainFrame==true{navigationState.request(url)}
        if navigationAction.targetFrame == nil { webView.load(navigationAction.request);decisionHandler(.cancel);return }
        decisionHandler(.allow)
    }
    public func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if navigationResponse.isForMainFrame, let response = navigationResponse.response as? HTTPURLResponse, response.statusCode >= 400 {
            let error = NSError(domain: "MavisoBrowserHTTP", code: response.statusCode, userInfo: [
                NSLocalizedDescriptionKey: "网页返回 HTTP \(response.statusCode)，无法载入正文。",
                NSURLErrorFailingURLErrorKey: response.url as Any
            ])
            publishFailure(error)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }
    public func webView(_ webView:WKWebView,didStartProvisionalNavigation navigation:WKNavigation!) { beginDocumentNavigation();publishState(loading:true,status:"loading") }
    public func webView(_ webView:WKWebView,didReceiveServerRedirectForProvisionalNavigation navigation:WKNavigation!){beginDocumentNavigation();navigationState.request(webView.url);publishState(loading:true,status:"loading")}
    public func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) { navigationState.finish();publishState(loading:false,status:"loaded") }
    public func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) { publishFailure(error) }
    public func webView(_ webView:WKWebView,didFail navigation:WKNavigation!,withError error:Error) { publishFailure(error) }
    private func publishFailure(_ error:Error) {
        guard navigationState.fail(error,committed:webView.url) else{return}
        clearSelection();onEvent?("browser.failed",["message":error.localizedDescription,"url":navigationState.displayURL(committed:webView.url)?.absoluteString ?? ""]);publishState(loading:false,status:"failed")
    }
    public func publishCurrentState(){
        // Activation republishes failure/loading state but cannot invent a newly
        // loaded page: only didFinish emits the loaded/recovery transition.
        let status:String?=webView.isLoading ? "loading":navigationState.retryURL != nil ? "failed":nil
        publishState(loading:webView.isLoading,status:status)
    }
    private func publishState(loading:Bool,status:String?) {
        var payload:[String:Any]=["url":navigationState.displayURL(committed:webView.url)?.absoluteString ?? "","title":webView.title ?? "网页","loading":loading,"canGoBack":webView.canGoBack,"canGoForward":webView.canGoForward,"navigationGeneration":navigationGeneration]
        if let status{payload["status"]=status};onEvent?("browser.state",payload)
    }
    public func webView(_ webView:WKWebView,createWebViewWith configuration:WKWebViewConfiguration,for navigationAction:WKNavigationAction,windowFeatures:WKWindowFeatures)->WKWebView? {nil}
    public func webView(_ webView:WKWebView,runJavaScriptAlertPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping()->Void) {completionHandler()}
    public func webView(_ webView:WKWebView,runJavaScriptConfirmPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping(Bool)->Void) {completionHandler(false)}
    public func webView(_ webView:WKWebView,runJavaScriptTextInputPanelWithPrompt prompt:String,defaultText:String?,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping(String?)->Void) {completionHandler(nil)}
}
