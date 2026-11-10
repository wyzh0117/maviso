import XCTest
import MavisoAcceptanceSupport
@testable import MavisoNative

final class SessionMemoryCredentialStoreTests:XCTestCase {
    func testCredentialExistsOnlyInSessionStoreAndCanBeCleared() async throws {
        let store=SessionMemoryCredentialStore(),id="synthetic-connection",origin="https://api.example.invalid"
        let absent=try await store.has(connectionID:id,origin:origin)
        XCTAssertFalse(absent)
        try await store.set("synthetic-not-a-real-key",connectionID:id,origin:origin)
        let present=try await store.has(connectionID:id,origin:origin),value=try await store.read(connectionID:id,origin:origin)
        XCTAssertTrue(present)
        XCTAssertEqual(value,"synthetic-not-a-real-key")
        try await store.delete(connectionID:id,origin:origin)
        let deleted=try await store.has(connectionID:id,origin:origin)
        XCTAssertFalse(deleted)
        try await store.set("synthetic-not-a-real-key",connectionID:id,origin:origin)
        store.clear()
        let cleared=try await store.read(connectionID:id,origin:origin)
        XCTAssertNil(cleared)
    }

    func testSessionStoreAppliesKeychainCompatibleInputBounds() async throws {
        let store=SessionMemoryCredentialStore(),id="synthetic",origin="https://api.example.invalid"
        do{try await store.set("",connectionID:id,origin:origin);XCTFail("Empty credentials must be rejected")}catch{}
        do{try await store.set("bad\nvalue",connectionID:id,origin:origin);XCTFail("Multiline credentials must be rejected")}catch{}
        do{try await store.set(String(repeating:"x",count:16_385),connectionID:id,origin:origin);XCTFail("Oversized credentials must be rejected")}catch{}
        let present=try await store.has(connectionID:id,origin:origin)
        XCTAssertFalse(present)
    }
}
