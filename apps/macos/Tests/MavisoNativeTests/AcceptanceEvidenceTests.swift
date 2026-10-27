import XCTest
@testable import MavisoAcceptanceSupport
final class AcceptanceEvidenceTests:XCTestCase{
    private func failed(_ code:String,_ status:Int?=nil)->[String:Any]{var error:[String:Any]=["code":code];if let status{error["httpStatus"]=status};return ["status":"failed","error":error]}
    func testProviderRejectionRequiresNewActualHTTPAndMatching400Or404(){
        XCTAssertTrue(AcceptanceEvidence.isInvalidModelRejection(job:failed("invalid_request",400),before:8,after:9))
        XCTAssertTrue(AcceptanceEvidence.isInvalidModelRejection(job:failed("not_found",404),before:8,after:9))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("acceptance_budget"),before:16,after:16))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("network"),before:8,after:9))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("invalid_request",400),before:8,after:8))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("invalid_request",401),before:8,after:9))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("not_found"),before:8,after:9))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("invalid_request",400),before:8,after:10))
    }
}
