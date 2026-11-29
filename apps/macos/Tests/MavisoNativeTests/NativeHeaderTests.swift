import XCTest
import AppKit
@testable import MavisoNative
final class NativeHeaderTests:XCTestCase {
    func testWorkspaceZoomUsesControlledRangeAndPublishesExactValue()async throws{
        await MainActor.run{
            let controller=WorkspaceWindowController(workspaceRoot:NativeResources.root.appendingPathComponent("Web"))
            defer{controller.shutdown()}
            var events:[[String:Any]]=[]
            controller.acceptanceEventObserver={ type,payload in
                if type=="host.zoomChanged"{events.append(payload)}
                return true
            }
            controller.setWorkspaceZoom(0.1)
            XCTAssertEqual(controller.workspaceZoom,0.5,accuracy:0.0001)
            controller.setWorkspaceZoom(3)
            XCTAssertEqual(controller.workspaceZoom,2,accuracy:0.0001)
            controller.setWorkspaceZoom(1.15)
            XCTAssertEqual(controller.workspaceZoom,1.15,accuracy:0.0001)
            controller.setWorkspaceZoom(.nan)
            XCTAssertEqual(controller.workspaceZoom,1.15,accuracy:0.0001)
            XCTAssertEqual(events.count,3)
            XCTAssertEqual(events.last?["pageZoom"] as? Double,1.15)
        }
    }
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
