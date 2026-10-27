import XCTest
import AppKit
@testable import MavisoNative
final class NativeHeaderTests:XCTestCase {
    func testNativeHeaderOwnsActionsAndFitsMinimumWindow()async throws{
        await MainActor.run{
            let header=GlassHostView(frame:NSRect(x:0,y:0,width:888,height:54));header.configureProductControls(true)
            var action="";header.onAction={action=$0};header.applyState(title:"Draft",stage:"generate",dirty:true,settings:false,canSave:true,canGenerate:false)
            header.layoutSubtreeIfNeeded()
            XCTAssertEqual(header.stageControl.selectedSegment,1);XCTAssertEqual(header.primaryButton.title,"生成成品");XCTAssertFalse(header.primaryButton.isEnabled)
            header.stageControl.selectedSegment=0;header.stageControl.performClick(nil);XCTAssertEqual(action,"stage.organize")
            for view in [header.stageControl,header.primaryButton,header.themeControl] {XCTAssertTrue(view.frame.width>0);XCTAssertTrue(view.superview === header.glass.contentView)}
            XCTAssertLessThanOrEqual(header.primaryButton.frame.maxX,header.themeControl.frame.minX)
        }
    }
}
