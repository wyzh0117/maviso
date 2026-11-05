import XCTest
@testable import MavisoNative

final class IntegrationBoundaryTests:XCTestCase {
    func temporaryRoot() throws -> URL {let r=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString);try FileManager.default.createDirectory(at:r,withIntermediateDirectories:true);return r}
    func testFileGrantDoesNotGrantParentOrUnknownRefs() throws {
        let root=try temporaryRoot();defer{try? FileManager.default.removeItem(at:root)}
        let file=root.appendingPathComponent("draft.txt");try Data("hello".utf8).write(to:file)
        let grants=FileGrantRegistry();let ref=try grants.grant(file)
        // Public grant identity is the same file; the Worker-facing spelling is POSIX canonical.
        XCTAssertEqual(try grants.resolve(ref).resolvingSymlinksInPath().standardizedFileURL,file.resolvingSymlinksInPath().standardizedFileURL)
        XCTAssertThrowsError(try grants.list(ref))
        XCTAssertThrowsError(try grants.resolve("unknown"))
    }
    func testDirectoryListsUnsupportedFilesButRejectsEscapingSymlinks() throws {
        let root=try temporaryRoot(),outside=try temporaryRoot();defer{try? FileManager.default.removeItem(at:root);try? FileManager.default.removeItem(at:outside)}
        try Data("unknown".utf8).write(to:root.appendingPathComponent("keep.xyz"))
        try Data("private".utf8).write(to:outside.appendingPathComponent("private.txt"))
        try FileManager.default.createSymbolicLink(at:root.appendingPathComponent("escape.txt"),withDestinationURL:outside.appendingPathComponent("private.txt"))
        let registry=FileGrantRegistry();let ref=try registry.grant(root);let listing=try registry.list(ref)
        let entries=listing["entries"] as! [[String:Any]]
        XCTAssertEqual(Set(entries.compactMap{$0["name"] as? String}),Set(["keep.xyz","escape.txt"]))
        XCTAssertFalse(entries.first{$0["name"] as? String == "keep.xyz"}!["supported"] as! Bool)
        let escape=entries.first{$0["name"] as? String == "escape.txt"}!["ref"] as! String
        XCTAssertThrowsError(try registry.resolve(escape))
    }
    func testMediaSchemeCannotReadScriptsCrossRootOrEncodedTraversal() throws {
        let base=try temporaryRoot(),root=base.appendingPathComponent("doc-1");try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true);defer{try? FileManager.default.removeItem(at:base)}
        try Data([137,80,78,71]).write(to:root.appendingPathComponent("photo.png"))
        try Data("<script>bad()</script>".utf8).write(to:root.appendingPathComponent("active.html"))
        let resolver=DocumentAssetRegistry(dataRoot:base);try resolver.register(documentRef:"doc-1",root:root)
        XCTAssertEqual(try resolver.resolve(URL(string:"maviso-file://doc-1/photo.png")!).lastPathComponent,"photo.png")
        for text in ["maviso-file://doc-1/active.html","maviso-file://doc-1/%2e%2e/photo.png","maviso-file://unknown/photo.png","maviso-file://doc-1/%2fetc/passwd","maviso-file://user@doc-1/photo.png"] {XCTAssertThrowsError(try resolver.resolve(URL(string:text)!))}
        XCTAssertThrowsError(try resolver.register(documentRef:"escape",root:URL(fileURLWithPath:"/etc")))
        XCTAssertThrowsError(try resolver.register(documentRef:"doc-1",root:base))
        XCTAssertThrowsError(try resolver.register(documentRef:"other-doc",root:root))
    }
    @MainActor
    func testDirectImportMediaExtensionsResolveWithMediaMIME() throws {
        let base=try temporaryRoot()
        let root=base.appendingPathComponent("doc-1")
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        defer{try? FileManager.default.removeItem(at:base)}

        let media:[(extension:String,mimePrefix:String)]=[
            ("png","image/"),("jpg","image/"),("jpeg","image/"),("gif","image/"),
            ("webp","image/"),("bmp","image/"),("mp4","video/"),("mov","video/"),
            ("m4v","video/"),("webm","video/"),("mkv","video/"),("mp3","audio/"),
            ("m4a","audio/"),("wav","audio/"),("ogg","audio/"),("opus","audio/")
        ]
        for (ext,_) in media {
            try Data([1,2,3]).write(to:root.appendingPathComponent("sample."+ext))
        }
        let resolver=DocumentAssetRegistry(dataRoot:base)
        try resolver.register(documentRef:"doc-1",root:root)
        for (ext,mimePrefix) in media {
            let file=root.appendingPathComponent("sample."+ext)
            let url=URL(string:"maviso-file://doc-1/sample."+ext)!
            XCTAssertNoThrow(
                try resolver.resolve(url),
                "direct-import format .\(ext) must resolve in the native media scheme"
            )
            let contentType=DocumentMediaHandler.contentType(forExtension:ext)
            XCTAssertTrue(
                contentType.hasPrefix(mimePrefix),
                "direct-import format .\(ext) needs a safe \(mimePrefix) MIME mapping"
            )
            XCTAssertEqual(try? resolver.resolve(url),file)
        }
    }
    func testOnlyUUIDPreviewRefsMayRegisterTheirExactPrivatePagesRoot() throws {
        let base=try temporaryRoot();defer{try? FileManager.default.removeItem(at:base)}
        let ref=UUID().uuidString.lowercased(),root=base.appendingPathComponent("previews",isDirectory:true).appendingPathComponent(ref,isDirectory:true),pages=root.appendingPathComponent("pages",isDirectory:true)
        try FileManager.default.createDirectory(at:pages,withIntermediateDirectories:true)
        let page=pages.appendingPathComponent("page-1.png");try Data([137,80,78,71]).write(to:page)
        let registry=DocumentAssetRegistry(dataRoot:base);try registry.register(documentRef:ref,root:root)
        XCTAssertEqual(try registry.resolve(URL(string:"maviso-file://\(ref)/pages/page-1.png")!),page)
        XCTAssertThrowsError(try registry.register(documentRef:"not-a-preview-uuid",root:root))
        XCTAssertThrowsError(try registry.register(documentRef:ref,root:base))
    }
    func testExternalResourceOpenIsScopedAndCannotRunPrograms() throws {
        let base=try temporaryRoot(),root=base.appendingPathComponent("doc");try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true);defer{try? FileManager.default.removeItem(at:base)}
        for name in ["original.docx","preview.pdf","active.html","script.sh"]{try Data("synthetic".utf8).write(to:root.appendingPathComponent(name))}
        let registry=DocumentAssetRegistry(dataRoot:base);try registry.register(documentRef:"doc",root:root)
        XCTAssertEqual(try registry.resolveForExternal(documentRef:"doc",path:"original.docx").lastPathComponent,"original.docx")
        XCTAssertEqual(try registry.resolveForExternal(documentRef:"doc",path:"preview.pdf").lastPathComponent,"preview.pdf")
        for path in ["script.sh","../outside.pdf","/etc/passwd","https://example.com/a.pdf"]{XCTAssertThrowsError(try registry.resolveForExternal(documentRef:"doc",path:path))}
        XCTAssertThrowsError(try registry.resolveForExternal(documentRef:"unknown",path:"preview.pdf"))
        try FileManager.default.setAttributes([.posixPermissions:0o755],ofItemAtPath:root.appendingPathComponent("preview.pdf").path)
        XCTAssertThrowsError(try registry.resolveForExternal(documentRef:"doc",path:"preview.pdf"))
    }
    func testModelPublicConfigurationBindsCredentialOriginAndRejectsSecrets() throws {
        var config:[String:Any]=["id":"sample","name":"Test","provider":"openai-compatible","protocol":"openai","baseURL":"https://example.com/v1/","model":"test-model","credentialOrigin":"https://evil.example","timeoutMs":60000,"maxOutputTokens":4096]
        let safe=try ModelConfigurationPolicy.validate(config)
        XCTAssertEqual(safe["credentialOrigin"] as? String,"https://example.com")
        config["apiKey"]="never-serialize";XCTAssertThrowsError(try ModelConfigurationPolicy.validate(config));config.removeValue(forKey:"apiKey")
        config["baseURL"]="http://example.com";XCTAssertThrowsError(try ModelConfigurationPolicy.validate(config))
        config["baseURL"]="https://u:p@example.com";XCTAssertThrowsError(try ModelConfigurationPolicy.validate(config))
    }
    func testJSONLinesAcceptsSplitUTF8AndRejectsOversizedFrames() throws {
        var decoder=JSONLineDecoder(limit:100)
        XCTAssertTrue(try decoder.append(Data("{\"text\":\"你".utf8).dropLast()).isEmpty)
        let tail=Data("{\"text\":\"你".utf8).suffix(1)+Data("好\"}\n".utf8)
        let lines=try decoder.append(tail)
        XCTAssertEqual(lines.count,1);XCTAssertEqual(lines[0]["text"] as? String,"你好")
        XCTAssertThrowsError(try decoder.append(Data(repeating:65,count:101)))
    }
}
