import XCTest
import MavisoAcceptanceSupport
final class AcceptanceInputTests:XCTestCase{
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
