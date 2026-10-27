import XCTest
@testable import MavisoNative

final class HostServicesTests:XCTestCase {
    @MainActor func testMissingRuntimeFailsClosedAndUnapprovedPathsCannotBecomeGrants()async throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer{try? FileManager.default.removeItem(at:root)}
        let services=try NativeHostServices(applicationRoot:root,resourceRoot:root.appendingPathComponent("missing-bundle"))
        XCTAssertFalse(services.runtimeAvailable)
        do{_=try await services.initialize();XCTFail("Missing runtime must not be reported ready")}catch{}
        do{_=try await services.handle("files.open",params:["ref":"/etc/passwd"]);XCTFail("Absolute paths are not grants")}catch{}
        do{_=try await services.handle("document.root",params:["documentRef":"anything"]);XCTFail("Private worker methods must not be bridged")}catch{}
        let models=try await services.handle("models.list",params:[:]) as? [String:Any]
        XCTAssertEqual((models?["connections"] as? [[String:Any]])?.count,0)
    }
}
