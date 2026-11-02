import XCTest
@testable import MavisoNative

final class ModelConfigurationDraftTests:XCTestCase {
    private func draft(_ model:String = "")->[String:Any]{
        ["id":"draft-model","name":"Model setup","provider":"openai-compatible","protocol":"openai","baseURL":"https://models.example/openai/v1","model":model,"credentialOrigin":"https://models.example","timeoutMs":60000,"maxOutputTokens":4096]
    }
    func testCatalogDraftCanBeUsedBeforeChoosingOrSavingAnyModel()throws{
        let validated=try ModelConfigurationPolicy.validateDraft(draft())
        XCTAssertEqual(validated["model"] as? String,"")
        XCTAssertEqual(validated["credentialOrigin"] as? String,"https://models.example")
        XCTAssertThrowsError(try ModelConfigurationPolicy.validate(draft()))
    }
    func testCatalogDraftStillValidatesSupportedProtocolHTTPSAndNoCredentialFields(){
        XCTAssertThrowsError(try ModelConfigurationPolicy.validateDraft(draft().merging(["apiKey":"synthetic-secret"],uniquingKeysWith:{_,new in new})))
        XCTAssertThrowsError(try ModelConfigurationPolicy.validateDraft(draft().merging(["baseURL":"http://models.example/v1"],uniquingKeysWith:{_,new in new})))
        XCTAssertThrowsError(try ModelConfigurationPolicy.validateDraft(draft().merging(["protocol":"unsupported"],uniquingKeysWith:{_,new in new})))
    }
    func testDraftDiscoveryBridgeIsAllowedButCredentialedWorkerRPCIsNot(){
        XCTAssertNoThrow(try BridgeRequest(body:["id":"1","method":"models.discoverDraft","params":["connection":draft()]]))
        XCTAssertNoThrow(try BridgeRequest(body:["id":"2","method":"models.discardDraft","params":["connectionId":"draft-model"]]))
        XCTAssertThrowsError(try BridgeRequest(body:["id":"3","method":"models.catalog","params":[:]]))
    }
}
