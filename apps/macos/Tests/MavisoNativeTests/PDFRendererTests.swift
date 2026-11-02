import XCTest
import AppKit
import CoreGraphics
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

    func testOversizedRasterPageFailsBeforeBitmapAndLeavesNoPartialOutput() async throws {
        try await MainActor.run {
            let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true);defer{try? FileManager.default.removeItem(at:root)}
            let input=root.appendingPathComponent("oversized-page.pdf"),output=root.appendingPathComponent("pages")
            var mediaBox=CGRect(x:0,y:0,width:3000,height:3000)
            guard let context=CGContext(input as CFURL,mediaBox:&mediaBox,nil) else{XCTFail("Could not create synthetic oversized-page PDF");return}
            context.beginPDFPage(nil);context.setFillColor(NSColor.white.cgColor);context.fill(mediaBox);context.endPDFPage();context.closePDF()
            XCTAssertThrowsError(try PDFPreviewRenderer.render(input:input,output:output))
            XCTAssertFalse(FileManager.default.fileExists(atPath:output.path))
            XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath:root.path),[input.lastPathComponent],"budget rejection must clean the staging directory and expose no partial pages")
        }
    }
}
