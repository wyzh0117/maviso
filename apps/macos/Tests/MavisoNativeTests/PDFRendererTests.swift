import XCTest
import AppKit
import PDFKit
@testable import MavisoNative
final class PDFRendererTests:XCTestCase {
    func testAllActualPagesRenderAndExistingOutputIsNotOverwritten() async throws {
        try await MainActor.run {
            let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true);defer{try? FileManager.default.removeItem(at:root)}
            let input=root.appendingPathComponent("input.pdf"),out=root.appendingPathComponent("pages")
            let document=PDFDocument()
            for i in 0..<2 {let image=NSImage(size:NSSize(width:300,height:400));image.lockFocus();NSColor.white.setFill();NSRect(x:0,y:0,width:300,height:400).fill();("Public page \(i+1)" as NSString).draw(at:NSPoint(x:20,y:200),withAttributes:[.foregroundColor:NSColor.black]);image.unlockFocus();document.insert(PDFPage(image:image)!,at:i)}
            XCTAssertTrue(document.write(to:input))
            let result=try PDFPreviewRenderer.render(input:input,output:out)
            XCTAssertEqual(result.count,2);XCTAssertTrue(FileManager.default.fileExists(atPath:out.appendingPathComponent("page-2.png").path))
            let before=try Data(contentsOf:result[0]);XCTAssertThrowsError(try PDFPreviewRenderer.render(input:input,output:out));XCTAssertEqual(try Data(contentsOf:result[0]),before)
        }
    }
}
