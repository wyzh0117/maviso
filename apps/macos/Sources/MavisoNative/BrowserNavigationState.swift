import Foundation

/// Browser address/retry state only. Selection provenance always comes directly
/// from WKWebView.url and its native frame; this state never authorizes a quote.
struct BrowserNavigationState{
    private var attemptedURL:URL?
    private(set) var retryURL:URL?
    mutating func request(_ url:URL?){
        guard let url,BridgePolicy.permitsBrowserURL(url) else{return}
        attemptedURL=url;retryURL=nil
    }
    mutating func finish(){attemptedURL=nil;retryURL=nil}
    @discardableResult mutating func fail(_ error:Error,committed:URL?)->Bool{
        let native=error as NSError
        if native.domain==NSURLErrorDomain && native.code==NSURLErrorCancelled{return false}
        let failed=(native.userInfo[NSURLErrorFailingURLErrorKey] as? URL) ?? (native.userInfo[NSURLErrorFailingURLStringErrorKey] as? String).flatMap(URL.init(string:))
        retryURL=[failed,attemptedURL,committed].compactMap{$0}.first{BridgePolicy.permitsBrowserURL($0)}
        attemptedURL=nil;return true
    }
    func displayURL(committed:URL?)->URL?{retryURL ?? attemptedURL ?? committed}
}
