import XCTest
import Security
@testable import MavisoNative

private final class InMemoryKeychainItemBackend:KeychainItemBackend {
    private var values:[String:Data]=[:]
    var count:Int{values.count}
    private func itemKey(_ query:[String:Any])->String?{
        guard let service=query[kSecAttrService as String] as? String,let account=query[kSecAttrAccount as String] as? String else{return nil}
        return service+"\u{0}"+account
    }
    func copyMatching(_ query:[String:Any],result:UnsafeMutablePointer<CFTypeRef?>)->OSStatus{
        guard let key=itemKey(query),let data=values[key] else{return errSecItemNotFound}
        result.pointee=data as CFTypeRef;return errSecSuccess
    }
    func update(_ query:[String:Any],attributes:[String:Any])->OSStatus{
        guard let key=itemKey(query),values[key] != nil,let data=attributes[kSecValueData as String] as? Data else{return errSecItemNotFound}
        values[key]=data;return errSecSuccess
    }
    func add(_ query:[String:Any])->OSStatus{
        guard let key=itemKey(query),let data=query[kSecValueData as String] as? Data else{return errSecParam}
        guard values[key]==nil else{return errSecDuplicateItem}
        values[key]=data;return errSecSuccess
    }
    func delete(_ query:[String:Any])->OSStatus{
        guard let key=itemKey(query),values.removeValue(forKey:key) != nil else{return errSecItemNotFound}
        return errSecSuccess
    }
}

final class ServiceSecurityTests:XCTestCase {
    func testCredentialStoreScopesSecretsByServiceAccountAndOrigin() throws {
        let id="test-"+UUID().uuidString,origin="https://example.invalid",backend=InMemoryKeychainItemBackend(),vault=KeychainVault(service:"app.maviso.tests",backend:backend)
        defer{try? vault.delete(connectionID:id,origin:origin)}
        XCTAssertFalse(try vault.has(connectionID:id,origin:origin))
        try vault.set("public-test-sentinel-not-a-real-key",connectionID:id,origin:origin)
        XCTAssertEqual(backend.count,1)
        XCTAssertTrue(try vault.has(connectionID:id,origin:origin));XCTAssertNil(try vault.read(connectionID:id,origin:"https://changed.invalid"))
        XCTAssertEqual(try vault.read(connectionID:id,origin:origin),"public-test-sentinel-not-a-real-key")
        try vault.delete(connectionID:id,origin:origin);XCTAssertFalse(try vault.has(connectionID:id,origin:origin))
        XCTAssertEqual(backend.count,0)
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
