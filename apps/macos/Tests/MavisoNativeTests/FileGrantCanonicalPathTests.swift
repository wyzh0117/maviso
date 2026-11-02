import XCTest
import Darwin
@testable import MavisoNative

final class FileGrantCanonicalPathTests:XCTestCase {
    private func posixPath(_ url:URL)throws->String {
        var resolved=[CChar](repeating:0,count:Int(PATH_MAX))
        guard url.path.withCString({realpath($0,&resolved)}) != nil else{throw NSError(domain:NSPOSIXErrorDomain,code:Int(errno))}
        return String(cString:resolved)
    }
    func testNativeGrantsReturnTheActualPOSIXPathForSystemTempAliases()throws{
        let root=URL(fileURLWithPath:"/tmp",isDirectory:true).appendingPathComponent("maviso-grant-realpath-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:false)
        defer{try? FileManager.default.removeItem(at:root)}
        let file=root.appendingPathComponent("synthetic.docx");try Data("synthetic".utf8).write(to:file)
        let expected=try posixPath(file),registry=FileGrantRegistry()
        let fromAlias=try registry.grant(file),fromCanonical=try registry.grant(URL(fileURLWithPath:expected))
        XCTAssertEqual(try registry.resolve(fromAlias).path,expected,"Worker rejects a Foundation-only alias as noncanonical")
        XCTAssertEqual(try registry.resolve(fromCanonical).path,expected)
        let directoryRef=try registry.grant(root),listing=try registry.list(directoryRef)
        let child=(listing["entries"] as! [[String:Any]]).first{$0["name"] as? String=="synthetic.docx"}!
        XCTAssertEqual(try registry.resolve(child["ref"] as! String).path,expected)
    }
    func testCanonicalFileGrantStillRejectsReplacementSymlinkOutsideItsScope()throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-grant-scope-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:false)
        defer{try? FileManager.default.removeItem(at:root)}
        let first=root.appendingPathComponent("first.txt"),outside=root.appendingPathComponent("outside.txt")
        try Data("first".utf8).write(to:first);try Data("outside".utf8).write(to:outside)
        let registry=FileGrantRegistry(),ref=try registry.grant(first)
        try FileManager.default.removeItem(at:first);try FileManager.default.createSymbolicLink(at:first,withDestinationURL:outside)
        XCTAssertThrowsError(try registry.resolve(ref))
        XCTAssertThrowsError(try registry.grant(URL(string:"https://example.invalid/anything")!))
    }
}
