import Foundation

public enum HostError: Error, LocalizedError {
    case denied(String), invalid(String), unavailable(String)
    public var errorDescription: String? { switch self { case .denied(let x), .invalid(let x), .unavailable(let x): return x } }
}

public enum BridgePolicy {
    public static func permits(url: URL?, isMainFrame: Bool) -> Bool {
        guard isMainFrame, let url, url.scheme == "maviso", url.host == "app", url.user == nil, url.password == nil, url.port == nil else { return false }
        return ["", "/", "/index.html"].contains(url.path)
    }
    public static func permitsBrowserURL(_ url: URL) -> Bool {
        ["https", "http"].contains(url.scheme?.lowercased() ?? "") && url.host != nil && url.user == nil && url.password == nil
    }
}

public struct BridgeRequest {
    public let id: String
    public let method: String
    public let params: [String:Any]
    public static let allowed: Set<String> = ["host.closeReady","host.state","host.ready","host.capabilities","host.recoveryDismissedRefs.add","host.recoveryDismissedRefs.remove","theme.set","browser.setFrame","browser.navigate","browser.back","browser.forward","browser.reload","browser.quoteSelection","browser.readingContent","browser.pageMedia","browser.openExternal","browser.activate","browser.close","document.new","document.open","document.save","document.checkpoint","document.recover","document.discardRecovery","files.chooseDirectory","files.list","files.open","files.openResource","files.preview","files.preview.discard","media.import","models.list","models.discoverDraft","models.discardDraft","models.save","models.credential","models.delete","tasks.start","tasks.get","tasks.cancel","outputs.save"]
    public init(body: Any) throws {
        guard let object = body as? [String:Any], let id = object["id"] as? String, !id.isEmpty, id.count <= 128,
              let method = object["method"] as? String, Self.allowed.contains(method),
              let params = object["params"] as? [String:Any] else { throw HostError.invalid("Invalid or unsupported host request") }
        guard JSONSerialization.isValidJSONObject(object), let bytes = try? JSONSerialization.data(withJSONObject:object), bytes.count <= 24*1024*1024 else { throw HostError.invalid("Host request exceeds limit") }
        self.id = id; self.method = method; self.params = params
    }
}

public struct BrowserRect: Equatable {
    public let x: Double, y: Double, width: Double, height: Double
    public init(x:Double,y:Double,width:Double,height:Double) throws {
        guard [x,y,width,height].allSatisfy({$0.isFinite}), width >= 0, height >= 0 else { throw HostError.invalid("Invalid browser rectangle") }
        self.init(uncheckedX:x,y:y,width:width,height:height)
    }
    init(uncheckedX x:Double,y:Double,width:Double,height:Double) { self.x=x; self.y=y; self.width=width; self.height=height }
    public func clipped(toWidth maxWidth:Double,height maxHeight:Double) -> BrowserRect {
        let left = min(max(0,x),maxWidth), top = min(max(0,y),maxHeight)
        return BrowserRect(uncheckedX:left,y:top,width:max(0,min(x+width,maxWidth)-left),height:max(0,min(y+height,maxHeight)-top))
    }
}

public struct AssetResolver {
    public let root: URL
    public init(root:URL) { self.root=root.resolvingSymlinksInPath().standardizedFileURL }
    public func resolve(_ url:URL) throws -> URL {
        guard url.scheme == "maviso", url.host == "app", url.user == nil, url.password == nil, url.port == nil else { throw HostError.denied("Untrusted resource origin") }
        let path = url.path.isEmpty || url.path == "/" ? "index.html" : String(url.path.dropFirst())
        guard !path.split(separator:"/").contains(".."), !path.contains("\\"), !path.contains("\0") else { throw HostError.denied("Invalid resource path") }
        let file=root.appendingPathComponent(path).resolvingSymlinksInPath().standardizedFileURL
        guard file.path.hasPrefix(root.path+"/"), FileManager.default.fileExists(atPath:file.path), ["html","js","css","png","jpg","jpeg","svg","webp","woff2","json"].contains(file.pathExtension.lowercased()) else { throw HostError.denied("Resource is not bundled") }
        return file
    }
}

// Deliberately no shell bridge. Later task/file/credential implementations must conform
// to narrow native-owned interfaces, and require explicit authorized references.
public protocol TaskLauncher { func start(method:String, params:Data) async throws -> String; func cancel(jobID:String) async throws }
public protocol CredentialStore { func status(connectionID:String) throws -> Bool }
public protocol AuthorizedFileAccess { func chooseDocument() async throws -> URL? }

public enum SelectionSourcePolicy {
    public static func permits(capturedURL:URL?,currentURL:URL?,frameURL:URL?,isLoading:Bool)->Bool {
        guard !isLoading,let capturedURL,let currentURL,let frameURL,
              BridgePolicy.permitsBrowserURL(currentURL) else{return false}
        return capturedURL == currentURL && frameURL == currentURL
    }
}
