import XCTest
import MavisoAcceptanceSupport
final class AcceptancePathTests:XCTestCase{
    func testDirectoryURLSpellingDoesNotChangeNativeDestinationIdentity()throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer{try? FileManager.default.removeItem(at:root)}
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        let target=root.appendingPathComponent("approved",isDirectory:false)
        try FileManager.default.createDirectory(at:target,withIntermediateDirectories:true)
        let panelURL=URL(fileURLWithPath:target.path,isDirectory:true)
        XCTAssertTrue(AcceptancePath.matches(panelURL,target))
        let alias=root.appendingPathComponent("alias")
        try FileManager.default.createSymbolicLink(at:alias,withDestinationURL:target)
        XCTAssertTrue(AcceptancePath.matches(alias,target))
        XCTAssertFalse(AcceptancePath.matches(root.appendingPathComponent("other"),target))
        XCTAssertFalse(AcceptancePath.matches(nil,target))
        XCTAssertFalse(AcceptancePath.matches(URL(string:"https://example.com"+target.path),target))
        let html=target.appendingPathComponent("integration.html")
        XCTAssertFalse(AcceptancePath.matches(target.appendingPathComponent("integration.html.html"),html))
    }
}
