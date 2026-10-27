import AppKit
import WebKit
import UniformTypeIdentifiers

public enum NativeResources {
    public static var root: URL {
        let bundled=Bundle.main.resourceURL!.appendingPathComponent("NativeResources")
        if FileManager.default.fileExists(atPath:bundled.path) { return bundled }
        return Bundle.module.url(forResource:"Resources",withExtension:nil)!
    }
    public static var isProofBundle:Bool{Bundle.main.object(forInfoDictionaryKey:"MavisoProofOnly") as? Bool==true}
    public static var workspace: URL {
        let bundled=Bundle.main.resourceURL!.appendingPathComponent("Workspace")
        return isProofBundle ? root.appendingPathComponent("Web"):bundled
    }
}

final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target:WKScriptMessageHandler) { self.target=target }
    func userContentController(_ userContentController:WKUserContentController,didReceive message:WKScriptMessage) { target?.userContentController(userContentController,didReceive:message) }
}

final class BundledSchemeHandler: NSObject, WKURLSchemeHandler {
    let resolver: AssetResolver
    init(root:URL) { resolver=AssetResolver(root:root) }
    func webView(_ webView:WKWebView,start urlSchemeTask:WKURLSchemeTask) {
        do {
            guard let url=urlSchemeTask.request.url else { throw HostError.invalid("Missing resource URL") }
            let file=try resolver.resolve(url), data=try Data(contentsOf:file)
            let mime=UTType(filenameExtension:file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            let headers=["Content-Type":mime,"Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' maviso-file: data: blob:; media-src maviso-file: blob:; font-src 'self'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'","X-Content-Type-Options":"nosniff"]
            let response=HTTPURLResponse(url:url,statusCode:200,httpVersion:"HTTP/1.1",headerFields:headers)!
            urlSchemeTask.didReceive(response); urlSchemeTask.didReceive(data); urlSchemeTask.didFinish()
        } catch { urlSchemeTask.didFailWithError(error) }
    }
    func webView(_ webView:WKWebView,stop urlSchemeTask:WKURLSchemeTask) {}
}
