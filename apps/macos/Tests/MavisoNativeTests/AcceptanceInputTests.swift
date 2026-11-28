import CoreGraphics
import XCTest
import MavisoAcceptanceSupport
final class AcceptanceInputTests:XCTestCase{
    func testDockFullDisplayContainerDoesNotBlockHIDInput(){
        let display=CGRect(x:0,y:0,width:1600,height:1200)
        XCTAssertFalse(AcceptanceInput.screenWindowBlocksHIDInput(windowNumber:6,ownerName:"Dock",alpha:1,bounds:display,point:CGPoint(x:1011.3125,y:570.5),expectedWindow:42))
    }
    func testTransparentAndCursorWindowsDoNotBlockHIDInput(){
        let bounds=CGRect(x:0,y:0,width:1600,height:1200),point=CGPoint(x:1011.3125,y:570.5)
        XCTAssertFalse(AcceptanceInput.screenWindowBlocksHIDInput(windowNumber:7,ownerName:"Qoder",alpha:0,bounds:bounds,point:point,expectedWindow:42))
        XCTAssertFalse(AcceptanceInput.screenWindowBlocksHIDInput(windowNumber:8,ownerName:"Window Server Cursor",alpha:1,bounds:bounds,point:point,expectedWindow:42))
    }
    func testVisibleNotificationContainingHIDPointBlocksInput(){
        let notification=CGRect(x:1200,y:900,width:360,height:260)
        XCTAssertTrue(AcceptanceInput.screenWindowBlocksHIDInput(windowNumber:9,ownerName:"UserNotificationCenter",alpha:1,bounds:notification,point:CGPoint(x:1300,y:1000),expectedWindow:42))
    }
    func testOrdinaryAppWindowBlocksUnlessItIsExpectedWindow(){
        let app=CGRect(x:80,y:80,width:1440,height:900),point=CGPoint(x:1011.3125,y:570.5)
        XCTAssertTrue(AcceptanceInput.screenWindowBlocksHIDInput(windowNumber:10,ownerName:"Qoder",alpha:1,bounds:app,point:point,expectedWindow:42))
        XCTAssertFalse(AcceptanceInput.screenWindowBlocksHIDInput(windowNumber:42,ownerName:"MavisoIntegrationTest",alpha:1,bounds:app,point:point,expectedWindow:42))
    }
    func testScreenWindowHitSelectionAcceptsExpectedWithoutTreatingItAsABlocker(){
        let app=CGRect(x:80,y:80,width:1440,height:900),point=CGPoint(x:1011.3125,y:570.5)
        let expectedBlocks=AcceptanceInput.screenWindowBlocksHIDInput(windowNumber:42,ownerName:"MavisoIntegrationTest",alpha:1,bounds:app,point:point,expectedWindow:42)
        XCTAssertFalse(expectedBlocks)
        XCTAssertTrue(AcceptanceInput.screenWindowReportsHIDHit(windowNumber:42,expectedWindow:42,containsPoint:app.contains(point),blocksHIDInput:expectedBlocks))
        XCTAssertFalse(AcceptanceInput.screenWindowReportsHIDHit(windowNumber:42,expectedWindow:42,containsPoint:false,blocksHIDInput:expectedBlocks))
        let foreignBlocks=AcceptanceInput.screenWindowBlocksHIDInput(windowNumber:10,ownerName:"Qoder",alpha:1,bounds:app,point:point,expectedWindow:42)
        XCTAssertTrue(AcceptanceInput.screenWindowReportsHIDHit(windowNumber:10,expectedWindow:42,containsPoint:app.contains(point),blocksHIDInput:foreignBlocks))
        XCTAssertFalse(AcceptanceInput.screenWindowReportsHIDHit(windowNumber:10,expectedWindow:42,containsPoint:app.contains(point),blocksHIDInput:false))
    }
    func testHIDWindowInputRequiresForegroundKeyUnobstructedWindow(){
        let ready=AcceptanceInput.permitsHIDWindowInput(applicationActive:true,isForegroundProcess:true,windowVisible:true,windowKey:true,hasAttachedSheet:false,hasModalWindow:false)
        XCTAssertTrue(ready)
        XCTAssertFalse(AcceptanceInput.permitsHIDWindowInput(applicationActive:false,isForegroundProcess:true,windowVisible:true,windowKey:true,hasAttachedSheet:false,hasModalWindow:false))
        XCTAssertFalse(AcceptanceInput.permitsHIDWindowInput(applicationActive:true,isForegroundProcess:false,windowVisible:true,windowKey:true,hasAttachedSheet:false,hasModalWindow:false))
        XCTAssertFalse(AcceptanceInput.permitsHIDWindowInput(applicationActive:true,isForegroundProcess:true,windowVisible:false,windowKey:true,hasAttachedSheet:false,hasModalWindow:false))
        XCTAssertFalse(AcceptanceInput.permitsHIDWindowInput(applicationActive:true,isForegroundProcess:true,windowVisible:true,windowKey:false,hasAttachedSheet:false,hasModalWindow:false))
        XCTAssertFalse(AcceptanceInput.permitsHIDWindowInput(applicationActive:true,isForegroundProcess:true,windowVisible:true,windowKey:true,hasAttachedSheet:true,hasModalWindow:false))
        XCTAssertFalse(AcceptanceInput.permitsHIDWindowInput(applicationActive:true,isForegroundProcess:true,windowVisible:true,windowKey:true,hasAttachedSheet:false,hasModalWindow:true))
    }
    func testLongUnicodeKeyboardTextRoundTripsWithoutSplittingSurrogatePairs(){
        for text in ["",String(repeating:"a",count:115),String(repeating:"目录🚀𠮷👩🏽‍💻x",count:20),String(repeating:"a",count:15)+"🚀Z"]{
            let chunks=AcceptanceInput.keyChunks(text)
            XCTAssertEqual(chunks.flatMap{Array($0.utf16)},Array(text.utf16))
            for chunk in chunks{
                XCTAssertGreaterThan(chunk.utf16.count,0);XCTAssertLessThanOrEqual(chunk.utf16.count,16)
                let units=Array(chunk.utf16)
                XCTAssertFalse((0xDC00...0xDFFF).contains(units.first!))
                XCTAssertFalse((0xD800...0xDBFF).contains(units.last!))
            }
        }
        XCTAssertEqual(AcceptanceInput.keyChunks(String(repeating:"a",count:15)+"🚀Z").map{$0.utf16.count},[15,3])
    }
}
