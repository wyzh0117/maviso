import XCTest
@testable import MavisoNative

final class PDFPreviewBudgetTests:XCTestCase {
    func testAcceptsOrdinaryLetterPageAtExistingPreviewScale() throws {
        let size=try PDFPreviewBudget.rasterSize(width:612,height:792,scale:2)
        XCTAssertEqual(size.width,1224)
        XCTAssertEqual(size.height,1584)
    }

    func testRejectsLargeOrNonFinitePageBeforeBitmapAllocation() {
        XCTAssertThrowsError(try PDFPreviewBudget.rasterSize(width:3000,height:3000,scale:2))
        XCTAssertThrowsError(try PDFPreviewBudget.rasterSize(width:.infinity,height:792,scale:2))
        XCTAssertThrowsError(try PDFPreviewBudget.rasterSize(width:612,height:792,scale:.infinity))
    }

    func testCapsPerPagePNGAndAggregateBytesBeforeWrite() throws {
        var budget=PDFPreviewBudget()
        try budget.accountPNG(PDFPreviewBudget.maxPNGBytesPerPage)
        XCTAssertThrowsError(try budget.accountPNG(PDFPreviewBudget.maxPNGBytesPerPage + 1))

        var aggregate=PDFPreviewBudget()
        for _ in 0..<8{try aggregate.accountPNG(PDFPreviewBudget.maxPNGBytesPerPage)}
        XCTAssertEqual(aggregate.totalPNGBytes,PDFPreviewBudget.maxTotalPNGBytes)
        XCTAssertThrowsError(try aggregate.accountPNG(1))
        XCTAssertThrowsError(try aggregate.accountPNG(0))
    }
}
