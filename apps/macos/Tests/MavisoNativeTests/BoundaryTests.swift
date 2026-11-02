import XCTest
@testable import MavisoNative

final class BoundaryTests: XCTestCase {
    // Removing origin, credentials, port, path, or main-frame validation must fail these cases.
    func testOnlyBundledMainFrameMayUseHostBridge() {
        XCTAssertTrue(BridgePolicy.permits(url: URL(string: "maviso://app/index.html")!, isMainFrame: true))
        for url in ["https://app/index.html", "maviso://evil/index.html", "maviso://app.evil/index.html", "maviso://user@app/index.html", "maviso://app:80/index.html", "maviso://app/secret.html"] {
            XCTAssertFalse(BridgePolicy.permits(url: URL(string: url)!, isMainFrame: true), url)
        }
        XCTAssertFalse(BridgePolicy.permits(url: URL(string: "maviso://app/index.html")!, isMainFrame: false))
    }
    func testUnknownMethodsAndMalformedRequestsAreRejected() throws {
        XCTAssertThrowsError(try BridgeRequest(body: ["id":"1", "method":"shell.exec", "params":[:]]))
        XCTAssertThrowsError(try BridgeRequest(body:["id":"1","method":"document.root","params":[:]]))
        XCTAssertEqual(try BridgeRequest(body:["id":"1","method":"document.open","params":[:]]).method,"document.open")
        XCTAssertNoThrow(try BridgeRequest(body:["id":"preview","method":"files.preview","params":["fileRef":"native-grant"]]))
        XCTAssertNoThrow(try BridgeRequest(body:["id":"discard","method":"files.preview.discard","params":["previewRef":"native-nonce"]]))
        XCTAssertThrowsError(try BridgeRequest(body: ["id":1, "method":"host.ready"]))
        XCTAssertThrowsError(try BridgeRequest(body: ["id":"1", "method":"host.ready", "params":"bad"]))
        XCTAssertEqual(try BridgeRequest(body:["id":"x", "method":"host.ready", "params":[:]]).id, "x")
    }
    func testBrowserDisallowsLocalOrActiveSchemesAndCredentials() {
        for url in ["file:///etc/passwd", "maviso://app/", "javascript:alert(1)", "data:text/html,x", "https://u:p@example.com"] {
            XCTAssertFalse(BridgePolicy.permitsBrowserURL(URL(string:url)!))
        }
        XCTAssertTrue(BridgePolicy.permitsBrowserURL(URL(string:"https://example.com/a")!))
    }
    func testOverlayClipsToWorkspaceAndRejectsNonfiniteOrNegativeDimensions() throws {
        XCTAssertEqual(try BrowserRect(x:900,y:100,width:400,height:900).clipped(toWidth:1200,height:800), BrowserRect(uncheckedX:900,y:100,width:300,height:700))
        XCTAssertThrowsError(try BrowserRect(x:.infinity,y:0,width:100,height:100))
        XCTAssertThrowsError(try BrowserRect(x:0,y:0,width:-1,height:100))
    }
    func testAssetPathsCannotEscapeBundleOrReadUnknownFiles() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:root) }
        try Data("ok".utf8).write(to:root.appendingPathComponent("index.html"))
        let resolver = AssetResolver(root:root)
        XCTAssertEqual(try resolver.resolve(URL(string:"maviso://app/")!).lastPathComponent,"index.html")
        for path in ["maviso://app/%2e%2e/secret", "maviso://evil/index.html", "maviso://app/missing.js"] {
            XCTAssertThrowsError(try resolver.resolve(URL(string:path)!))
        }
    }
    func testSelectionCannotCrossNavigationOrHistoryURLChanges() {
        let source=URL(string:"https://example.com/original")!
        let changed=URL(string:"https://example.com/changed")!
        XCTAssertTrue(SelectionSourcePolicy.permits(capturedURL:source,currentURL:source,frameURL:source,isLoading:false))
        XCTAssertFalse(SelectionSourcePolicy.permits(capturedURL:source,currentURL:changed,frameURL:source,isLoading:false))
        XCTAssertFalse(SelectionSourcePolicy.permits(capturedURL:source,currentURL:source,frameURL:changed,isLoading:false))
        XCTAssertFalse(SelectionSourcePolicy.permits(capturedURL:source,currentURL:source,frameURL:source,isLoading:true))
        XCTAssertFalse(SelectionSourcePolicy.permits(capturedURL:nil,currentURL:source,frameURL:source,isLoading:false))
    }

}
