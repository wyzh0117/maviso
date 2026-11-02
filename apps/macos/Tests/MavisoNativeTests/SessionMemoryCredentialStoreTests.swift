import XCTest
import MavisoAcceptanceSupport
@testable import MavisoNative

final class SessionMemoryCredentialStoreTests:XCTestCase {
    func testCredentialExistsOnlyInSessionStoreAndCanBeCleared() throws {
        let store=SessionMemoryCredentialStore(),id="synthetic-connection",origin="https://api.example.invalid"
        XCTAssertFalse(try store.has(connectionID:id,origin:origin))
        try store.set("synthetic-not-a-real-key",connectionID:id,origin:origin)
        XCTAssertTrue(try store.has(connectionID:id,origin:origin))
        XCTAssertEqual(try store.read(connectionID:id,origin:origin),"synthetic-not-a-real-key")
        try store.delete(connectionID:id,origin:origin)
        XCTAssertFalse(try store.has(connectionID:id,origin:origin))
        try store.set("synthetic-not-a-real-key",connectionID:id,origin:origin)
        store.clear()
        XCTAssertNil(try store.read(connectionID:id,origin:origin))
    }

    func testSessionStoreAppliesKeychainCompatibleInputBounds() {
        let store=SessionMemoryCredentialStore(),id="synthetic",origin="https://api.example.invalid"
        XCTAssertThrowsError(try store.set("",connectionID:id,origin:origin))
        XCTAssertThrowsError(try store.set("bad\nvalue",connectionID:id,origin:origin))
        XCTAssertThrowsError(try store.set(String(repeating:"x",count:16_385),connectionID:id,origin:origin))
        XCTAssertFalse((try? store.has(connectionID:id,origin:origin)) ?? true)
    }
}
