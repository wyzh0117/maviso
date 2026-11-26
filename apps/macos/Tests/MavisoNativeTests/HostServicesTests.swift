import CryptoKit
import XCTest
import AppKit
import CoreGraphics
@testable import MavisoNative
import MavisoAcceptanceSupport

final class HostServicesTests:XCTestCase {
    private func bundledTestResources(candidateRoot:URL)throws->URL {
        let override=ProcessInfo.processInfo.environment["MAVISO_TEST_PDF_RENDERER"]
        let resources=override.map{URL(fileURLWithPath:$0).deletingLastPathComponent().deletingLastPathComponent()}
            ?? candidateRoot.appendingPathComponent("dist/Maviso.app/Contents/Resources",isDirectory:true)
        let renderer=resources.appendingPathComponent("Helpers/MavisoRenderPDF")
        let verification=Process()
        verification.executableURL=URL(fileURLWithPath:"/usr/bin/codesign")
        verification.arguments=["--verify","--strict",renderer.path]
        verification.standardOutput=FileHandle.nullDevice
        verification.standardError=FileHandle.nullDevice
        try verification.run()
        verification.waitUntilExit()
        guard verification.terminationStatus==0 else{
            throw NSError(domain:"MavisoTests",code:1,userInfo:[NSLocalizedDescriptionKey:"Bundled PDF preview helper has an invalid signature; rebuild it or set MAVISO_TEST_PDF_RENDERER to a verified candidate."])
        }
        return resources
    }

    @MainActor func testIsolatedAcceptanceRejectsEveryModelAndTaskBeforeLaunchingWorker()async throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-isolated-host-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:parent,withIntermediateDirectories:true)
        defer{try? FileManager.default.removeItem(at:parent)}
        let root=parent.appendingPathComponent("Maviso-Isolated-Acceptance-"+UUID().uuidString,isDirectory:true)
        let session=try IsolatedAcceptanceSession.create(at:root,temporaryDirectory:parent)
        let host=try NativeHostServices(acceptanceSession:session,resourceRoot:root.appendingPathComponent("Resources"))
        XCTAssertFalse(host.usesPersistentCredentials)
        XCTAssertFalse(host.allowsTaskLaunch)
        XCTAssertFalse(host.allowsDocumentAccess)
        for method in ["models.discoverDraft","models.save","models.credential","models.delete","tasks.start","tasks.get","tasks.cancel","document.open","files.open","files.preview","outputs.save"]{
            do{_=try await host.handle(method,params:[:]);XCTFail("\(method) must be denied before worker initialization")}catch{}
        }
        let localModels=try await host.handle("models.list",params:[:]) as? [String:Any]
        XCTAssertEqual((localModels?["connections"] as? [[String:Any]])?.count,0)
        XCTAssertFalse(host.worker.isRunning)
        XCTAssertTrue(session.cleanup(workerStopped:true))
    }

    @MainActor func testDocumentAcceptanceKeepsTaskModelAndOtherFileOperationsClosed()async throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-document-host-\(UUID())",isDirectory:true)
        try FileManager.default.createDirectory(at:parent,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        defer{try? FileManager.default.removeItem(at:parent)}
        let root=parent.appendingPathComponent("Maviso-Isolated-Acceptance-\(UUID())",isDirectory:true)
        let session=try IsolatedAcceptanceSession.create(at:root,temporaryDirectory:parent,acceptsSyntheticDocuments:true)
        let host=try NativeHostServices(acceptanceSession:session,resourceRoot:root.appendingPathComponent("Resources"))
        XCTAssertFalse(host.usesPersistentCredentials)
        XCTAssertFalse(host.allowsTaskLaunch)
        XCTAssertTrue(host.allowsDocumentAccess)
        for method in ["document.open","document.save","document.checkpoint","media.import"]{XCTAssertTrue(NativeHostServices.permitsIsolatedAcceptanceMethod(method,documents:true))}
        for method in ["models.discoverDraft","models.save","models.credential","tasks.start","tasks.get","tasks.cancel","document.new","document.recover","files.chooseDirectory","files.open","files.openResource","files.preview","outputs.save"]{
            XCTAssertFalse(NativeHostServices.permitsIsolatedAcceptanceMethod(method,documents:true),"\(method) must remain unavailable")
            do{_=try await host.handle(method,params:[:]);XCTFail("\(method) must be denied before worker initialization")}catch{}
        }
        XCTAssertTrue(NativeHostServices.permitsIsolatedAcceptanceMethod("models.list",documents:true))
        XCTAssertFalse(host.worker.isRunning)
        XCTAssertTrue(session.cleanup(workerStopped:true))
    }

    @MainActor func testMissingRuntimeFailsClosedAndUnapprovedPathsCannotBecomeGrants()async throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer{try? FileManager.default.removeItem(at:root)}
        let services=try NativeHostServices(applicationRoot:root,resourceRoot:root.appendingPathComponent("missing-bundle"))
        XCTAssertTrue(services.usesPersistentCredentials)
        XCTAssertTrue(services.allowsTaskLaunch)
        XCTAssertTrue(services.allowsDocumentAccess)
        XCTAssertFalse(services.runtimeAvailable)
        do{_=try await services.initialize();XCTFail("Missing runtime must not be reported ready")}catch{}
        do{_=try await services.handle("files.open",params:["ref":"/etc/passwd"]);XCTFail("Absolute paths are not grants")}catch{}
        do{_=try await services.handle("document.root",params:["documentRef":"anything"]);XCTFail("Private worker methods must not be bridged")}catch{}
        let models=try await services.handle("models.list",params:[:]) as? [String:Any]
        XCTAssertEqual((models?["connections"] as? [[String:Any]])?.count,0)
    }

    @MainActor func testPreviewCleanupJournalCanonicalizesAfterCreatingMissingApplicationRoot()async throws{
        let canonicalTemp=FileManager.default.temporaryDirectory.resolvingSymlinksInPath().standardizedFileURL
        let aliasPath:String
        if canonicalTemp.path.hasPrefix("/private/var/"){
            aliasPath="/var"+canonicalTemp.path.dropFirst("/private/var".count)
        }else if canonicalTemp.path.hasPrefix("/var/"){
            aliasPath="/private"+canonicalTemp.path
        }else{
            throw XCTSkip("The system temporary directory has no /var and /private/var alias on this host")
        }
        let aliasTemp=URL(fileURLWithPath:aliasPath,isDirectory:true)
        XCTAssertNotEqual(aliasTemp.path,canonicalTemp.path,"the test must retain the alternate system alias in the supplied URL")
        XCTAssertEqual(aliasTemp.resolvingSymlinksInPath().standardizedFileURL.path,canonicalTemp.path)

        let parent=aliasTemp.appendingPathComponent("maviso-preview-journal-init-order-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:parent,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        defer{try? FileManager.default.removeItem(at:parent)}
        let applicationRoot=parent.appendingPathComponent("Application",isDirectory:true)
        XCTAssertFalse(FileManager.default.fileExists(atPath:applicationRoot.path))

        let store=SessionMemoryCredentialStore()
        let host=try NativeHostServices(applicationRoot:applicationRoot,resourceRoot:parent.appendingPathComponent("Resources",isDirectory:true),credentialStore:store,credentialStorageDescription:"test memory",credentialSaveAction:"test only")
        defer{host.worker.stop();store.clear()}
        let cleanup=await host.cleanupActivePreviewsForClose(timeout:1)
        XCTAssertEqual(cleanup.pendingCount,0)
        XCTAssertTrue(cleanup.stateSaved,"a newly created app root reached through the system /var alias must produce a valid owned cleanup journal")
    }

    @MainActor func testPreviewCleanupJournalRejectsAnArbitrarySymlinkedApplicationRoot()async throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-preview-journal-symlink-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:parent,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        defer{try? FileManager.default.removeItem(at:parent)}
        let realRoot=parent.appendingPathComponent("real",isDirectory:true),linkedRoot=parent.appendingPathComponent("linked",isDirectory:true)
        try FileManager.default.createDirectory(at:realRoot,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        try FileManager.default.createSymbolicLink(at:linkedRoot,withDestinationURL:realRoot)

        let store=SessionMemoryCredentialStore()
        let host=try NativeHostServices(applicationRoot:linkedRoot.appendingPathComponent("Application",isDirectory:true),resourceRoot:parent.appendingPathComponent("Resources",isDirectory:true),credentialStore:store,credentialStorageDescription:"test memory",credentialSaveAction:"test only")
        defer{host.worker.stop();store.clear()}
        let cleanup=await host.cleanupActivePreviewsForClose(timeout:1)
        XCTAssertFalse(cleanup.stateSaved,"path containment must still reject an arbitrary symlinked application root")
    }

    func testNonemptyPreviewCleanupJournalRoundTripsFromSystemVarAlias()throws{
        let manager=FileManager.default
        let canonicalTemp=manager.temporaryDirectory.resolvingSymlinksInPath().standardizedFileURL
        let aliasPath:String
        if canonicalTemp.path.hasPrefix("/private/var/"){
            aliasPath="/var"+canonicalTemp.path.dropFirst("/private/var".count)
        }else if canonicalTemp.path.hasPrefix("/var/"){
            aliasPath="/private"+canonicalTemp.path
        }else{
            throw XCTSkip("The system temporary directory has no /var and /private/var alias on this host")
        }
        let aliasTemp=URL(fileURLWithPath:aliasPath,isDirectory:true)
        let parent=aliasTemp.appendingPathComponent("maviso-preview-journal-nonempty-"+UUID().uuidString,isDirectory:true)
        let applicationRoot=parent.appendingPathComponent("Application",isDirectory:true)
        let documents=applicationRoot.appendingPathComponent("Documents",isDirectory:true)
        let previews=documents.appendingPathComponent("previews",isDirectory:true)
        let journal=PreviewCleanupJournal(previewsDirectory:previews)
        let journalFile=previews.standardizedFileURL.appendingPathComponent(".maviso-pending-preview-cleanups.json")
        let ref="123e4567-e89b-12d3-a456-426614174024"
        try manager.createDirectory(at:documents,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        defer{try? manager.removeItem(at:parent)}

        print("ALIAS_JOURNAL_TRACE canonicalTemp=\(canonicalTemp.path) aliasArgument=\(aliasPath) aliasURL=\(aliasTemp.path) aliasStandardized=\(aliasTemp.standardizedFileURL.path) aliasResolved=\(aliasTemp.resolvingSymlinksInPath().standardizedFileURL.path)")
        print("ALIAS_JOURNAL_TRACE suppliedPreviews=\(previews.path) standardizedPreviews=\(previews.standardizedFileURL.path) resolvedPreviews=\(previews.resolvingSymlinksInPath().standardizedFileURL.path) journalFile=\(journalFile.path)")
        try journal.store([ref])
        XCTAssertTrue(manager.fileExists(atPath:journalFile.path),"a nonempty alias-root journal must create its private state file")
        XCTAssertEqual(try journal.load(),[ref],"a nonempty alias-root journal must survive a fresh read")
        try journal.store([])
        XCTAssertTrue(try journal.load().isEmpty)
        XCTAssertFalse(manager.fileExists(atPath:journalFile.path),"storing an empty journal removes only its own state file")
    }

    @MainActor func testBundledPDFPreviewUnderSystemVarAliasRendersAndDiscardsOwnedFiles()async throws{
        let sourceFile=URL(fileURLWithPath:#filePath)
        let packageRoot=sourceFile.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let candidateRoot=packageRoot.deletingLastPathComponent().deletingLastPathComponent()
        let resources=try bundledTestResources(candidateRoot:candidateRoot)
        let canonicalTemp=FileManager.default.temporaryDirectory.resolvingSymlinksInPath().standardizedFileURL
        let aliasPath:String
        if canonicalTemp.path.hasPrefix("/private/var/"){
            aliasPath="/var"+canonicalTemp.path.dropFirst("/private/var".count)
        }else if canonicalTemp.path.hasPrefix("/var/"){
            aliasPath="/private"+canonicalTemp.path
        }else{
            throw XCTSkip("The system temporary directory has no /var and /private/var alias on this host")
        }
        let aliasTemp=URL(fileURLWithPath:aliasPath,isDirectory:true)
        let root=aliasTemp.appendingPathComponent("maviso-host-pdf-preview-"+UUID().uuidString,isDirectory:true)
        let applicationRoot=root.appendingPathComponent("Application",isDirectory:true)
        let source=root.appendingPathComponent("synthetic.pdf")
        let previews=applicationRoot.appendingPathComponent("Documents",isDirectory:true).appendingPathComponent("previews",isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        defer{try? FileManager.default.removeItem(at:root)}
        var mediaBox=CGRect(x:0,y:0,width:72,height:72)
        guard let context=CGContext(source as CFURL,mediaBox:&mediaBox,nil) else{XCTFail("Could not create fixed synthetic PDF");return}
        context.beginPDFPage(nil);context.setFillColor(NSColor.white.cgColor);context.fill(mediaBox);context.endPDFPage();context.closePDF()
        let sourceBytes=try Data(contentsOf:source)
        let store=SessionMemoryCredentialStore()
        let host=try NativeHostServices(applicationRoot:applicationRoot,resourceRoot:resources,credentialStore:store,credentialStorageDescription:"test memory",credentialSaveAction:"test only")
        defer{host.worker.stop();store.clear()}
        let grant=try host.grants.grant(source)
        print("ALIAS_PDF_TRACE aliasArgument=\(aliasPath) applicationRoot=\(applicationRoot.path) applicationRootStandardized=\(applicationRoot.standardizedFileURL.path) applicationRootResolved=\(applicationRoot.resolvingSymlinksInPath().standardizedFileURL.path)")
        print("ALIAS_PDF_TRACE dataRoot=\(applicationRoot.appendingPathComponent("Documents",isDirectory:true).path) suppliedPreviews=\(previews.path) standardizedPreviews=\(previews.standardizedFileURL.path) resolvedPreviews=\(previews.resolvingSymlinksInPath().standardizedFileURL.path) journal=\(previews.standardizedFileURL.appendingPathComponent(".maviso-pending-preview-cleanups.json").path)")
        let result=try await host.handle("files.preview",params:["fileRef":grant]) as! [String:Any]
        guard let ref=result["previewRef"] as? String,let count=result["pageCount"] as? Int else{XCTFail("native PDF preview returned an incomplete result");return}
        XCTAssertEqual(count,1)
        let rawPreviewRoot=previews.appendingPathComponent(ref,isDirectory:true)
        let previewRoot=rawPreviewRoot.standardizedFileURL
        let copiedPDF=previewRoot.appendingPathComponent("preview.pdf")
        let page=try host.assets.resolve(URL(string:"maviso-file://\(ref)/pages/page-1.png")!)
        print("ALIAS_PDF_TRACE previewRef=\(ref) rawPreviewRoot=\(rawPreviewRoot.path) standardizedPreviewRoot=\(previewRoot.path) resolvedPreviewRoot=\(rawPreviewRoot.resolvingSymlinksInPath().standardizedFileURL.path) copiedPDF=\(copiedPDF.path) pages=\(previewRoot.appendingPathComponent("pages",isDirectory:true).path) page=\(page.path)")
        XCTAssertTrue(FileManager.default.fileExists(atPath:copiedPDF.path))
        XCTAssertGreaterThan((try Data(contentsOf:page)).count,8)
        _=try await host.handle("files.preview.discard",params:["previewRef":ref])
        XCTAssertFalse(FileManager.default.fileExists(atPath:previewRoot.path),"discard removes the exact owned PDF and rendered pages")
        XCTAssertTrue(try Data(contentsOf:source)==sourceBytes,"preview and discard must leave the synthetic source PDF byte-identical")
        XCTAssertTrue(try PreviewCleanupJournal(previewsDirectory:previews).load().isEmpty)
    }

    @MainActor func testBundledOfficePreviewHandlerRendersOnlyFixedSyntheticDOCX()async throws{
        let sourceFile=URL(fileURLWithPath:#filePath)
        let packageRoot=sourceFile.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let candidateRoot=packageRoot.deletingLastPathComponent().deletingLastPathComponent()
        let resources=try bundledTestResources(candidateRoot:candidateRoot)
        let fixture=candidateRoot.appendingPathComponent("tests/fixtures/documents/complex.docx")
        let expected="aa3561ac98ced1a3662cfad456291289c8f4aa135f7e86d78edb8da1f458e4b1"
        let canonicalTemp=FileManager.default.temporaryDirectory.resolvingSymlinksInPath().standardizedFileURL
        let aliasPath:String
        if canonicalTemp.path.hasPrefix("/private/var/"){
            aliasPath="/var"+canonicalTemp.path.dropFirst("/private/var".count)
        }else if canonicalTemp.path.hasPrefix("/var/"){
            aliasPath="/private"+canonicalTemp.path
        }else{
            throw XCTSkip("The system temporary directory has no /var and /private/var alias on this host")
        }
        let aliasTemp=URL(fileURLWithPath:aliasPath,isDirectory:true)
        XCTAssertNotEqual(aliasTemp.path,canonicalTemp.path)
        XCTAssertEqual(aliasTemp.resolvingSymlinksInPath().standardizedFileURL.path,canonicalTemp.path)
        let root=aliasTemp.appendingPathComponent("maviso-host-preview-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        defer{try? FileManager.default.removeItem(at:root)}
        let source=try Data(contentsOf:fixture)
        XCTAssertEqual(SHA256.hash(data:source).map{String(format:"%02x",$0)}.joined(),expected)
        let store=SessionMemoryCredentialStore()
        let applicationRoot=root.appendingPathComponent("Application",isDirectory:true)
        let previews=applicationRoot.appendingPathComponent("Documents",isDirectory:true).appendingPathComponent("previews",isDirectory:true)
        print("ALIAS_DOCX_TRACE canonicalTemp=\(canonicalTemp.path) aliasArgument=\(aliasPath) aliasURL=\(aliasTemp.path) aliasStandardized=\(aliasTemp.standardizedFileURL.path) aliasResolved=\(aliasTemp.resolvingSymlinksInPath().standardizedFileURL.path)")
        print("ALIAS_DOCX_TRACE applicationRoot=\(applicationRoot.path) applicationRootStandardized=\(applicationRoot.standardizedFileURL.path) applicationRootResolved=\(applicationRoot.resolvingSymlinksInPath().standardizedFileURL.path) dataRoot=\(applicationRoot.appendingPathComponent("Documents",isDirectory:true).path) previews=\(previews.path) previewsStandardized=\(previews.standardizedFileURL.path) previewsResolved=\(previews.resolvingSymlinksInPath().standardizedFileURL.path)")
        let host=try NativeHostServices(applicationRoot:applicationRoot,resourceRoot:resources,credentialStore:store,credentialStorageDescription:"test memory",credentialSaveAction:"test only")
        defer{host.worker.stop();store.clear()}
        let grant=try host.grants.grant(fixture)
        let opened=try await host.handle("document.open",params:["fileRef":grant]) as! [String:Any]
        guard let documentRef=opened["documentRef"] as? String,
              let snapshot=opened["snapshot"] as? [String:Any],
              let originals=snapshot["originals"] as? [[String:Any]],
              let relativePath=originals.first?["relativePath"] as? String else{XCTFail("native document.open did not retain its original DOCX record");return}
        let copiedOriginal=try host.assets.resolveForExternal(documentRef:documentRef,path:relativePath)
        XCTAssertEqual(try Data(contentsOf:copiedOriginal),source)
        let result=try await host.handle("files.preview",params:["fileRef":grant]) as! [String:Any]
        guard let ref=result["previewRef"] as? String,let count=result["pageCount"] as? Int else{XCTFail("native files.preview returned an incomplete result");return}
        XCTAssertEqual(count,1)
        let previewRoot=previews.appendingPathComponent(ref,isDirectory:true).standardizedFileURL
        print("ALIAS_DOCX_TRACE previewRef=\(ref) workerInputDataRoot=\(applicationRoot.appendingPathComponent("Documents",isDirectory:true).path) expectedWorkerPreviewRoot=\(applicationRoot.appendingPathComponent("Documents",isDirectory:true).appendingPathComponent("previews",isDirectory:true).appendingPathComponent(ref,isDirectory:true).path) hostPreviewRoot=\(previewRoot.path) hostPreviewRootResolved=\(previewRoot.resolvingSymlinksInPath().standardizedFileURL.path) pages=\(previewRoot.appendingPathComponent("pages",isDirectory:true).path)")
        let page=try host.assets.resolve(URL(string:"maviso-file://\(ref)/pages/page-1.png")!)
        let png=try Data(contentsOf:page)
        XCTAssertEqual(Array(png.prefix(8)),[137,80,78,71,13,10,26,10])
        _=try await host.handle("files.preview.discard",params:["previewRef":ref])
        XCTAssertFalse(FileManager.default.fileExists(atPath:page.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath:previewRoot.path))
        XCTAssertTrue(try PreviewCleanupJournal(previewsDirectory:previews).load().isEmpty)
        print("ALIAS_DOCX_TRACE afterDiscardPreviewExists=\(FileManager.default.fileExists(atPath:previewRoot.path)) journalRefs=\(try PreviewCleanupJournal(previewsDirectory:previews).load().sorted())")
    }

    @MainActor func testRejectedPDFCopyDoesNotAccumulateUndeliveredPreviewLeases()async throws{
        let root=FileManager.default.temporaryDirectory.resolvingSymlinksInPath().appendingPathComponent("maviso-rejected-preview-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        defer{try? FileManager.default.removeItem(at:root)}
        let input=root.appendingPathComponent("empty.pdf");try Data().write(to:input)
        let store=SessionMemoryCredentialStore(),app=root.appendingPathComponent("Application",isDirectory:true)
        let host=try NativeHostServices(applicationRoot:app,resourceRoot:root.appendingPathComponent("missing-resources"),credentialStore:store,credentialStorageDescription:"test memory",credentialSaveAction:"test only")
        defer{host.worker.stop();store.clear()}
        let grant=try host.grants.grant(input),previews=app.appendingPathComponent("Documents/previews",isDirectory:true)
        for _ in 0..<3{
            do{_=try await host.handle("files.preview",params:["fileRef":grant]);XCTFail("Empty PDF must be rejected")}catch{}
            XCTAssertTrue(try FileManager.default.contentsOfDirectory(atPath:previews.path).isEmpty,"rejected copy must release its private root immediately")
            let pending=await host.cleanupActivePreviewsForClose(timeout:0);XCTAssertEqual(pending.pendingCount,0,"failed construction never delivered a lease to the UI")
        }
        XCTAssertFalse(host.worker.isRunning)
    }

    @MainActor func testUnavailablePDFRendererReleasesUndeliveredPreviewAndPreservesSource()async throws{
        let root=FileManager.default.temporaryDirectory.resolvingSymlinksInPath().appendingPathComponent("maviso-failed-preview-render-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        defer{try? FileManager.default.removeItem(at:root)}
        let input=root.appendingPathComponent("synthetic.pdf"),bytes=Data("%PDF-1.4\nSynthetic unavailable-renderer input\n%%EOF".utf8);try bytes.write(to:input)
        let store=SessionMemoryCredentialStore(),app=root.appendingPathComponent("Application",isDirectory:true)
        let host=try NativeHostServices(applicationRoot:app,resourceRoot:root.appendingPathComponent("missing-resources"),credentialStore:store,credentialStorageDescription:"test memory",credentialSaveAction:"test only")
        defer{host.worker.stop();store.clear()}
        let grant=try host.grants.grant(input),previews=app.appendingPathComponent("Documents/previews",isDirectory:true)
        do{_=try await host.handle("files.preview",params:["fileRef":grant]);XCTFail("Missing renderer must fail")}catch{}
        XCTAssertTrue(try FileManager.default.contentsOfDirectory(atPath:previews.path).isEmpty)
        let pending=await host.cleanupActivePreviewsForClose(timeout:0);XCTAssertEqual(pending.pendingCount,0)
        XCTAssertEqual(try Data(contentsOf:input),bytes);XCTAssertFalse(host.worker.isRunning)
    }

}
