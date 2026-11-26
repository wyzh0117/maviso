import XCTest
import Darwin
@testable import MavisoNative

final class FileGrantCanonicalPathTests:XCTestCase {
    @MainActor func testWorkspaceDropDistinguishesLocalDocumentsFoldersAndReadOnlyFiles()throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-drop-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:false)
        defer{try? FileManager.default.removeItem(at:root)}
        XCTAssertEqual(try NativeHostServices.workspaceDropKind(root),"directory")
        for (name,kind) in [("sample.DOCX","document"),("sample.pdf","document"),("sample.pptx","preview"),("sample.txt","document")] {
            let file=root.appendingPathComponent(name)
            try Data("synthetic".utf8).write(to:file)
            XCTAssertEqual(try NativeHostServices.workspaceDropKind(file),kind)
        }
        let link=root.appendingPathComponent("link.txt")
        try FileManager.default.createSymbolicLink(at:link,withDestinationURL:root.appendingPathComponent("sample.txt"))
        XCTAssertThrowsError(try NativeHostServices.workspaceDropKind(link))
        let unsupported=root.appendingPathComponent("script.command")
        try Data("synthetic".utf8).write(to:unsupported)
        XCTAssertThrowsError(try NativeHostServices.workspaceDropKind(unsupported))
        XCTAssertThrowsError(try NativeHostServices.workspaceDropKind(URL(string:"https://example.invalid/file.txt")!))
    }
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
