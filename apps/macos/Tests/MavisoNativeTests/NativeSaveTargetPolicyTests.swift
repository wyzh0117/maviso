import XCTest
@testable import MavisoNative

final class NativeSaveTargetPolicyTests:XCTestCase {
    func testOnlyMatchingSafeExtensionsAreAccepted(){
        XCTAssertTrue(NativeSaveTargetPolicy.accepts(format:"html",fileExtension:"HTML"))
        XCTAssertTrue(NativeSaveTargetPolicy.accepts(format:"html",fileExtension:"htm"))
        XCTAssertTrue(NativeSaveTargetPolicy.accepts(format:"md",fileExtension:"markdown"))
        XCTAssertTrue(NativeSaveTargetPolicy.accepts(format:"txt",fileExtension:"txt"))
        XCTAssertFalse(NativeSaveTargetPolicy.accepts(format:"html",fileExtension:"docx"))
        XCTAssertFalse(NativeSaveTargetPolicy.accepts(format:"md",fileExtension:"xlsx"))
        XCTAssertFalse(NativeSaveTargetPolicy.accepts(format:"txt",fileExtension:"html"))
        XCTAssertFalse(NativeSaveTargetPolicy.accepts(format:"docx",fileExtension:"docx"))
    }
}
