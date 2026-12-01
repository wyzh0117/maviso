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
        XCTAssertTrue(AcceptanceEvidence.isInvalidModelRejection(job:failed("invalid_request",400),before:16,after:17))
        XCTAssertFalse(AcceptanceEvidence.isInvalidModelRejection(job:failed("invalid_request",400),before:17,after:18))
    }
    func testOfficePreviewFailureDiagnosticKeepsOnlyTheValidatedSafeEnvelope(){
        let raw="导入预览失败：Office preview convert failed (exit 71; signal none; permission-denial-marker) /Users/private/source.docx"
        XCTAssertEqual(AcceptanceEvidence.officePreviewFailureDiagnostic(raw),"Office preview convert failed (exit 71; signal none; permission-denial-marker)")
        XCTAssertNil(AcceptanceEvidence.officePreviewFailureDiagnostic("Office preview convert failed (exit 9999; signal none; no-stderr)"))
        XCTAssertNil(AcceptanceEvidence.officePreviewFailureDiagnostic("Office preview convert failed (exit 71; signal none; permission-denial-marker) /Users/private/source.docx".replacingOccurrences(of:"permission-denial-marker",with:"secret-token")))
    }
    func testHTTPBudgetEvidenceRejectsResetCountersGapsAndMissingLedger(){
        func events(_ counts:[Int])->[[String:Any]]{counts.map{["count":$0,"maximum":17]}}
        XCTAssertTrue(AcceptanceEvidence.hasSequentialHTTPTrace(events([1,2,3])))
        XCTAssertFalse(AcceptanceEvidence.hasSequentialHTTPTrace(events([1,2,1,2])))
        XCTAssertFalse(AcceptanceEvidence.hasSequentialHTTPTrace(events([1,3])))
        XCTAssertFalse(AcceptanceEvidence.hasSequentialHTTPTrace(events([])))
        XCTAssertTrue(AcceptanceEvidence.hasSequentialHTTPTrace(events(Array(1...17))))
        XCTAssertFalse(AcceptanceEvidence.hasSequentialHTTPTrace(events(Array(1...18))))
    }

}
