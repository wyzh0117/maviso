import XCTest
@testable import MavisoNative
final class ServiceSecurityTests:XCTestCase {
    func testKeychainSecretIsSeparateFromPublicConfiguration() throws {
        let id="test-"+UUID().uuidString,origin="https://example.invalid",vault=KeychainVault(service:"app.maviso.tests")
        defer{try? vault.delete(connectionID:id,origin:origin)}
        XCTAssertFalse(try vault.has(connectionID:id,origin:origin))
        try vault.set("public-test-sentinel-not-a-real-key",connectionID:id,origin:origin)
        XCTAssertTrue(try vault.has(connectionID:id,origin:origin));XCTAssertNil(try vault.read(connectionID:id,origin:"https://changed.invalid"))
        XCTAssertEqual(try vault.read(connectionID:id,origin:origin),"public-test-sentinel-not-a-real-key")
        try vault.delete(connectionID:id,origin:origin);XCTAssertFalse(try vault.has(connectionID:id,origin:origin))
    }
    func testPublicModelStoreNeverWritesCredentialFields() throws {
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString);defer{try? FileManager.default.removeItem(at:root)}
        let store=try PublicModelStore(directory:root)
        let config:[String:Any]=["id":"a","name":"Test","provider":"openai-compatible","protocol":"openai","baseURL":"https://example.com/v1","model":"x","credentialOrigin":"https://example.com","timeoutMs":60000,"maxOutputTokens":4096]
        for (field,value) in [("temperature","bad" as Any),("thinking",true as Any)] { var bad=config;bad[field]=value;XCTAssertThrowsError(try ModelConfigurationPolicy.validate(bad)) }
        try store.save(config,setDefault:true);XCTAssertEqual(try PublicModelStore(directory:root).defaultID,"a")
        var bad=config;bad["apiKey"]="should-not-persist";XCTAssertThrowsError(try store.save(bad,setDefault:false))
        let disk=try String(contentsOf:root.appendingPathComponent("models.json"),encoding:.utf8);XCTAssertFalse(disk.contains("should-not-persist"))
    }
}
