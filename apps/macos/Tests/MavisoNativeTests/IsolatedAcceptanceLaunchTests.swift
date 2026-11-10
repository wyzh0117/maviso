import XCTest
import CryptoKit
@testable import MavisoNative

final class IsolatedAcceptanceLaunchTests:XCTestCase {
    func testTerminationMayProceedOnlyAfterBoundedWorkerStopResultAndCleanupRequiresSuccess(){
        var state=IsolatedAcceptanceTerminationState()
        XCTAssertFalse(state.mayTerminateImmediately)
        XCTAssertFalse(state.mayDeleteOwnedSession)
        XCTAssertTrue(state.finishWorkerStop(stopped:true))
        XCTAssertTrue(state.mayTerminateImmediately)
        XCTAssertTrue(state.mayDeleteOwnedSession)
        XCTAssertFalse(state.finishWorkerStop(stopped:false))
        XCTAssertTrue(state.mayDeleteOwnedSession,"A duplicate completion cannot replace the original successful result")
    }

    func testFailedWorkerStopAllowsBoundedAppExitButRetainsOwnedSession(){
        var state=IsolatedAcceptanceTerminationState()
        XCTAssertTrue(state.finishWorkerStop(stopped:false))
        XCTAssertTrue(state.mayTerminateImmediately)
        XCTAssertFalse(state.mayDeleteOwnedSession)
    }

    func testNoFlagsKeepsProductionModeAndAutocloseRequiresIsolation()throws{
        XCTAssertEqual(try MavisoLaunchMode.parse(arguments:["Maviso"]),.production)
        XCTAssertThrowsError(try MavisoLaunchMode.parse(arguments:["Maviso","--maviso-isolated-acceptance-autoclose"]))
        XCTAssertThrowsError(try MavisoLaunchMode.parse(arguments:["Maviso","--maviso-isolated-acceptance-unrecognized"]))
    }

    func testLastWindowCloseModeRequiresAnIsolatedSession()throws{
        let temp=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-last-window-mode-"+UUID().uuidString,isDirectory:true)
        let root=temp.appendingPathComponent("Maviso-Isolated-Acceptance-"+UUID().uuidString,isDirectory:true)
        let mode=try MavisoLaunchMode.parse(arguments:["Maviso","--maviso-isolated-acceptance-root",root.path,"--maviso-isolated-acceptance-close-last-window"])
        guard case .isolatedAcceptance(let parsedRoot,let autoClose,let closeLastWindow,let slowWorkerShutdown)=mode else{return XCTFail("Expected isolated acceptance mode")}
        XCTAssertEqual(parsedRoot.standardizedFileURL,root.standardizedFileURL)
        XCTAssertFalse(autoClose)
        XCTAssertTrue(closeLastWindow)
        XCTAssertFalse(slowWorkerShutdown)
        XCTAssertThrowsError(try MavisoLaunchMode.parse(arguments:["Maviso","--maviso-isolated-acceptance-close-last-window"]))
        XCTAssertThrowsError(try MavisoLaunchMode.parse(arguments:["Maviso","--maviso-isolated-acceptance-root",root.path,"--maviso-isolated-acceptance-autoclose","--maviso-isolated-acceptance-close-last-window"]))
    }

    func testIsolatedLaunchRequiresOneFreshDirectTemporaryChild()throws{
        let temp=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-isolated-launch-tests-\(UUID())",isDirectory:true)
        try FileManager.default.createDirectory(at:temp,withIntermediateDirectories:true)
        defer{try? FileManager.default.removeItem(at:temp)}
        let root=temp.appendingPathComponent("Maviso-Isolated-Acceptance-\(UUID())",isDirectory:true)
        let mode=try MavisoLaunchMode.parse(arguments:["Maviso","--maviso-isolated-acceptance-root",root.path,"--maviso-isolated-acceptance-autoclose"])
        guard case .isolatedAcceptance(let parsedRoot,let autoclose,let closeLastWindow,let slowWorkerShutdown)=mode else{return XCTFail("Expected isolated mode")}
        XCTAssertEqual(parsedRoot.standardizedFileURL,root.standardizedFileURL)
        XCTAssertTrue(autoclose)
        XCTAssertFalse(closeLastWindow)
        XCTAssertFalse(slowWorkerShutdown)
        XCTAssertThrowsError(try MavisoLaunchMode.parse(arguments:["Maviso","--maviso-isolated-acceptance-root",root.path,"--maviso-isolated-acceptance-root",root.path]))
        XCTAssertThrowsError(try MavisoLaunchMode.parse(arguments:["Maviso","--maviso-isolated-acceptance-root","relative-path"]))
    }

    func testSlowWorkerShutdownFlagRequiresIsolatedLastWindowClose()throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("Maviso-Isolated-Acceptance-"+UUID().uuidString,isDirectory:true)
        let args=["Maviso","--maviso-isolated-acceptance-root",root.path,"--maviso-isolated-acceptance-close-last-window","--maviso-isolated-acceptance-slow-worker-shutdown"]
        let mode=try MavisoLaunchMode.parse(arguments:args)
        guard case .isolatedAcceptance(_,let autoClose,let closeLastWindow,let slowWorkerShutdown)=mode else{return XCTFail("Expected isolated last-window mode")}
        XCTAssertFalse(autoClose)
        XCTAssertTrue(closeLastWindow)
        XCTAssertTrue(slowWorkerShutdown)
        XCTAssertThrowsError(try MavisoLaunchMode.parse(arguments:["Maviso","--maviso-isolated-acceptance-root",root.path,"--maviso-isolated-acceptance-slow-worker-shutdown"]))
        XCTAssertThrowsError(try MavisoLaunchMode.parse(arguments:["Maviso","--maviso-isolated-acceptance-root",root.path,"--maviso-isolated-acceptance-autoclose","--maviso-isolated-acceptance-slow-worker-shutdown"]))
    }

    func testSessionRoutesEveryMutableDependencyToOwnedRootAndCleansOnlyWhenWorkerStopped()throws{
        let temp=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-isolated-launch-tests-\(UUID())",isDirectory:true)
        try FileManager.default.createDirectory(at:temp,withIntermediateDirectories:true)
        defer{try? FileManager.default.removeItem(at:temp)}
        let root=temp.appendingPathComponent("Maviso-Isolated-Acceptance-\(UUID())",isDirectory:true)
        let session=try IsolatedAcceptanceSession.create(at:root,temporaryDirectory:temp)
        XCTAssertTrue(session.applicationRoot.path.hasPrefix(root.path+"/"))
        XCTAssertEqual(session.workerEnvironment["HOME"],session.workerHome.path)
        XCTAssertEqual(session.workerEnvironment["CFFIXED_USER_HOME"],session.workerHome.path)
        XCTAssertEqual(session.workerEnvironment["TMPDIR"],session.workerTemporaryDirectory.path)
        XCTAssertNil(session.workerEnvironment["MAVISO_ISOLATED_TEST_SLOW_WORKER_SHUTDOWN"],"Normal isolated app launch must not opt into the slow-worker test")
        XCTAssertEqual(session.processEnvironment["TMPDIR"],session.temporaryDirectory.path)
        XCTAssertTrue(session.ownerMarkerExists)
        XCTAssertFalse(session.cleanup(workerStopped:false))
        XCTAssertTrue(FileManager.default.fileExists(atPath:root.path))
        XCTAssertTrue(session.cleanup(workerStopped:true))
        XCTAssertFalse(FileManager.default.fileExists(atPath:root.path))
    }

    func testSlowWorkerEnvironmentIsAddedOnlyToExplicitIsolatedSession()throws{
        let temp=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-isolated-slow-worker-tests-\(UUID())",isDirectory:true)
        try FileManager.default.createDirectory(at:temp,withIntermediateDirectories:true)
        defer{try? FileManager.default.removeItem(at:temp)}
        let root=temp.appendingPathComponent("Maviso-Isolated-Acceptance-\(UUID())",isDirectory:true)
        let session=try IsolatedAcceptanceSession.create(at:root,temporaryDirectory:temp,slowWorkerShutdown:true)
        XCTAssertEqual(session.workerEnvironment["MAVISO_ISOLATED_TEST_SLOW_WORKER_SHUTDOWN"],"1")
        XCTAssertEqual(session.workerEnvironment["HOME"],session.workerHome.path)
        XCTAssertTrue(session.cleanup(workerStopped:true))
    }

    func testSessionRejectsExistingOrSymlinkedRootAndDoesNotDeleteExternalTarget()throws{
        let temp=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-isolated-launch-tests-\(UUID())",isDirectory:true)
        try FileManager.default.createDirectory(at:temp,withIntermediateDirectories:true)
        defer{try? FileManager.default.removeItem(at:temp)}
        let existing=temp.appendingPathComponent("Maviso-Isolated-Acceptance-\(UUID())",isDirectory:true)
        try FileManager.default.createDirectory(at:existing,withIntermediateDirectories:false)
        XCTAssertThrowsError(try IsolatedAcceptanceSession.create(at:existing,temporaryDirectory:temp))
        try FileManager.default.removeItem(at:existing)
        let outside=temp.appendingPathComponent("outside",isDirectory:true)
        try FileManager.default.createDirectory(at:outside,withIntermediateDirectories:true)
        let marker=outside.appendingPathComponent("keep.txt");try Data("keep".utf8).write(to:marker)
        let linked=temp.appendingPathComponent("Maviso-Isolated-Acceptance-\(UUID())",isDirectory:true)
        try FileManager.default.createSymbolicLink(at:linked,withDestinationURL:outside)
        XCTAssertThrowsError(try IsolatedAcceptanceSession.create(at:linked,temporaryDirectory:temp))
        XCTAssertEqual(try Data(contentsOf:marker),Data("keep".utf8))
    }

    func testSessionRefusesNestedRootAndOwnerMarkerSymlinkWithoutDeletingTarget()throws{
        let temp=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-isolated-launch-tests-\(UUID())",isDirectory:true)
        try FileManager.default.createDirectory(at:temp,withIntermediateDirectories:true)
        defer{try? FileManager.default.removeItem(at:temp)}
        let nested=temp.appendingPathComponent("nested",isDirectory:true)
        try FileManager.default.createDirectory(at:nested,withIntermediateDirectories:true)
        let misplaced=nested.appendingPathComponent("Maviso-Isolated-Acceptance-\(UUID())",isDirectory:true)
        XCTAssertThrowsError(try IsolatedAcceptanceSession.create(at:misplaced,temporaryDirectory:temp))
        let root=temp.appendingPathComponent("Maviso-Isolated-Acceptance-\(UUID())",isDirectory:true)
        let session=try IsolatedAcceptanceSession.create(at:root,temporaryDirectory:temp)
        let owner=root.appendingPathComponent(".maviso-isolated-owner"),backup=root.appendingPathComponent(".owner-backup")
        try FileManager.default.moveItem(at:owner,to:backup)
        let external=temp.appendingPathComponent("external-owner-marker")
        try Data("external sentinel".utf8).write(to:external)
        try FileManager.default.createSymbolicLink(at:owner,withDestinationURL:external)
        XCTAssertFalse(session.cleanup(workerStopped:true))
        XCTAssertTrue(FileManager.default.fileExists(atPath:root.path))
        XCTAssertEqual(try Data(contentsOf:external),Data("external sentinel".utf8))
        try FileManager.default.removeItem(at:owner)
        try FileManager.default.moveItem(at:backup,to:owner)
        XCTAssertTrue(session.cleanup(workerStopped:true))
        XCTAssertEqual(try Data(contentsOf:external),Data("external sentinel".utf8))
    }

    func testIsolatedPreferencesAndCredentialsAreVolatile()async throws{
        let preferences=VolatileThemePreferences()
        XCTAssertNil(preferences.theme)
        preferences.saveTheme("dark")
        XCTAssertEqual(preferences.theme,"dark")
        let credentials=MemoryModelCredentialStore()
        try await credentials.set("synthetic",connectionID:"test",origin:"https://example.invalid")
        let stored=try await credentials.read(connectionID:"test",origin:"https://example.invalid")
        XCTAssertEqual(stored,"synthetic")
        credentials.clear()
        let cleared=try await credentials.read(connectionID:"test",origin:"https://example.invalid")
        XCTAssertNil(cleared)
    }

    func testRecoveryDismissedRefsSurviveRecreatedPreferenceStore()throws{
        let suiteName="MavisoRecoveryDismissalTests.\(UUID().uuidString)"
        let defaults=try XCTUnwrap(UserDefaults(suiteName:suiteName))
        defer{defaults.removePersistentDomain(forName:suiteName)}
        let first=StandardThemePreferences(userDefaults:defaults)
        let firstRef=UUID().uuidString.lowercased(),secondRef=UUID().uuidString.lowercased()
        try first.addDismissedRecoveryRefs([secondRef,firstRef,firstRef])

        let recreated=StandardThemePreferences(userDefaults:try XCTUnwrap(UserDefaults(suiteName:suiteName)))
        XCTAssertEqual(recreated.loadDismissedRecoveryRefs(),[firstRef,secondRef].sorted())
        try recreated.removeDismissedRecoveryRefs([firstRef])
        XCTAssertEqual(StandardThemePreferences(userDefaults:try XCTUnwrap(UserDefaults(suiteName:suiteName))).loadDismissedRecoveryRefs(),[secondRef])
    }

    func testIsolatedRecoveryDismissalPreferencesRemainVolatile()throws{
        let first=VolatileThemePreferences(),ref=UUID().uuidString.lowercased()
        try first.addDismissedRecoveryRefs([ref])
        XCTAssertEqual(first.loadDismissedRecoveryRefs(),[ref])

        let recreated=VolatileThemePreferences()
        XCTAssertTrue(recreated.loadDismissedRecoveryRefs().isEmpty)
    }

    func testRecoveryDismissedRefsRejectInvalidOrUnboundedInput()throws{
        let suiteName="MavisoRecoveryDismissalValidation.\(UUID().uuidString)"
        let defaults=try XCTUnwrap(UserDefaults(suiteName:suiteName))
        defer{defaults.removePersistentDomain(forName:suiteName)}
        let preferences=StandardThemePreferences(userDefaults:defaults)
        XCTAssertThrowsError(try preferences.addDismissedRecoveryRefs(["not-a-document-ref"]))
        XCTAssertThrowsError(try RecoveryDismissedRefs.validated((0..<513).map{_ in UUID().uuidString.lowercased()}))
        XCTAssertEqual(try RecoveryDismissedRefs.validated(["a9ad9749-70f2-4bc6-90b9-82681b97ab99","a9ad9749-70f2-4bc6-90b9-82681b97ab99"]),["a9ad9749-70f2-4bc6-90b9-82681b97ab99"])
    }

    func testRecoveryDismissalBridgeMethodsAreExplicitlyAllowed()throws{
        let ref=UUID().uuidString.lowercased()
        let add=try BridgeRequest(body:["id":"add","method":"host.recoveryDismissedRefs.add","params":["refs":[ref]]])
        let remove=try BridgeRequest(body:["id":"remove","method":"host.recoveryDismissedRefs.remove","params":["refs":[ref]]])
        XCTAssertEqual(add.method,"host.recoveryDismissedRefs.add")
        XCTAssertEqual(remove.method,"host.recoveryDismissedRefs.remove")
    }

    func testDocumentAcceptanceLaunchIsExplicitAndCannotMixWithOtherAcceptanceModes()throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("Maviso-Isolated-Acceptance-\(UUID())",isDirectory:true)
        let mode=try MavisoLaunchMode.parse(arguments:["Maviso","--maviso-isolated-document-acceptance-root",root.path,"--maviso-update-health-root=/tmp/maviso-health"])
        guard case .isolatedDocumentAcceptance(let parsedRoot)=mode else{return XCTFail("Expected explicit document acceptance mode")}
        XCTAssertEqual(parsedRoot,root)
        for args in [
            ["Maviso","--maviso-isolated-document-acceptance-root",root.path,"--maviso-isolated-acceptance-autoclose"],
            ["Maviso","--maviso-isolated-document-acceptance-root",root.path,"--maviso-isolated-document-acceptance-root",root.path],
            ["Maviso","--maviso-isolated-document-acceptance-root","relative"],
            ["Maviso","--maviso-isolated-document-acceptance-root",root.path,"--maviso-isolated-document-acceptance-unknown"],
            ["Maviso","--maviso-isolated-document-acceptance-root",root.path,"--unrelated-flag"]
        ]{XCTAssertThrowsError(try MavisoLaunchMode.parse(arguments:args))}
        XCTAssertThrowsError(try MavisoLaunchMode.parse(arguments:["Maviso","--maviso-isolated-document-acceptance-unknown"]))
    }

    func testDocumentAcceptanceSessionPassesCanonicalRootToUpdater()throws{
        let temp=FileManager.default.temporaryDirectory.resolvingSymlinksInPath().standardizedFileURL
        let canonicalRoot=temp.appendingPathComponent("Maviso-Isolated-Acceptance-\(UUID())",isDirectory:true)
        let aliasPath=try XCTUnwrap(systemAlias(of:canonicalRoot.path))
        let aliasedRoot=URL(fileURLWithPath:aliasPath,isDirectory:true)
        let session=try IsolatedAcceptanceSession.create(at:aliasedRoot,temporaryDirectory:temp,acceptsSyntheticDocuments:true)
        defer{if !session.didClean{_=session.cleanup(workerStopped:true)}}

        XCTAssertEqual(session.root,canonicalRoot)
        XCTAssertNoThrow(try MavisoUpdateHelperRunner.validateIsolatedRoot(session.root))
        XCTAssertThrowsError(try MavisoUpdateHelperRunner.validateIsolatedRoot(aliasedRoot))
    }

    func testDocumentAcceptanceSeedsPrivateHTMLAndPNGAndRejectsEscapingPaths()throws{
        let temp=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-document-acceptance-tests-\(UUID())",isDirectory:true)
        try FileManager.default.createDirectory(at:temp,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        defer{try? FileManager.default.removeItem(at:temp)}
        let root=temp.appendingPathComponent("Maviso-Isolated-Acceptance-\(UUID())",isDirectory:true)
        let session=try IsolatedAcceptanceSession.create(at:root,temporaryDirectory:temp,acceptsSyntheticDocuments:true)
        defer{if !session.didClean{_=session.cleanup(workerStopped:true)}}
        XCTAssertTrue(session.acceptsSyntheticDocuments)
        XCTAssertTrue(session.acceptsDocumentInput(session.syntheticHTML,outputFiles:[]))
        XCTAssertTrue(session.acceptsImageInput(session.syntheticImage))
        let aliasHTML=URL(fileURLWithPath:try XCTUnwrap(systemAlias(of:session.syntheticHTML.path)))
        let aliasPNG=URL(fileURLWithPath:try XCTUnwrap(systemAlias(of:session.syntheticImage.path)))
        XCTAssertEqual(session.canonicalDocumentInput(aliasHTML,outputFiles:[]),session.syntheticHTML)
        XCTAssertEqual(session.canonicalImageInput(aliasPNG),session.syntheticImage)
        let aliasTarget=URL(fileURLWithPath:try XCTUnwrap(systemAlias(of:session.outputRoot.appendingPathComponent("alias.html").path)))
        XCTAssertEqual(session.canonicalOutputTarget(aliasTarget,outputFiles:[]),session.outputRoot.appendingPathComponent("alias.html"))
        let linkedDirectory=temp.appendingPathComponent("linked-synthetic",isDirectory:true)
        try FileManager.default.createSymbolicLink(at:linkedDirectory,withDestinationURL:session.syntheticDocumentsRoot)
        XCTAssertNil(session.canonicalDocumentInput(linkedDirectory.appendingPathComponent(session.syntheticHTML.lastPathComponent),outputFiles:[]),"an arbitrary symlinked parent must not be accepted as a system path alias")
        XCTAssertEqual(session.syntheticDocumentsRoot.resolvingSymlinksInPath().standardizedFileURL.path,session.syntheticDocumentsRoot.path)
        XCTAssertEqual(try session.syntheticDocumentsRoot.resourceValues(forKeys:[.isDirectoryKey]).isDirectory,true)
        let seedItems=try FileManager.default.contentsOfDirectory(at:session.syntheticDocumentsRoot,includingPropertiesForKeys:[.isSymbolicLinkKey,.isRegularFileKey],options:[])
        XCTAssertEqual(Set(seedItems.map(\.lastPathComponent)),Set([session.syntheticHTML.lastPathComponent,session.syntheticImage.lastPathComponent]))
        XCTAssertTrue(session.resourcesAreSafe(in:session.syntheticDocumentsRoot))
        XCTAssertTrue(session.resourcesAreSafe(in:session.outputRoot))
        XCTAssertEqual(try Data(contentsOf:session.syntheticImage).prefix(8),Data([137,80,78,71,13,10,26,10]))
        XCTAssertFalse(session.acceptsDocumentInput(session.syntheticImage,outputFiles:[]))
        XCTAssertFalse(session.acceptsImageInput(session.syntheticHTML))
        XCTAssertTrue(session.acceptsOutputTarget(session.outputRoot.appendingPathComponent("saved.html"),outputFiles:[]))
        XCTAssertFalse(session.acceptsOutputTarget(temp.appendingPathComponent("outside.html"),outputFiles:[]))
        let saved=session.outputRoot.appendingPathComponent("saved.html")
        try Data("<html></html>".utf8).write(to:saved)
        XCTAssertTrue(session.acceptsDocumentInput(saved,outputFiles:[saved.path]))
        XCTAssertFalse(session.acceptsDocumentInput(saved,outputFiles:[]))
        XCTAssertFalse(session.resourcesAreSafe(in:session.outputRoot),"a regular file that this host did not save must not become an Output resource")
        let htmlResource="sources/\(String(repeating:"b",count:64)).html",imageResource="assets/\(String(repeating:"a",count:64)).png"
        let allowed=try session.outputResourceFiles(from:["originals":[["relativePath":htmlResource]],"sources":[["relativePath":htmlResource]],"media":[["relativePath":imageResource]]])
        try FileManager.default.createDirectory(at:session.outputRoot.appendingPathComponent("assets"),withIntermediateDirectories:false)
        try FileManager.default.createDirectory(at:session.outputRoot.appendingPathComponent("sources"),withIntermediateDirectories:false)
        try Data(contentsOf:session.syntheticImage).write(to:session.outputRoot.appendingPathComponent(imageResource))
        try Data("<html></html>".utf8).write(to:session.outputRoot.appendingPathComponent(htmlResource))
        XCTAssertFalse(session.resourcesAreSafe(in:session.outputRoot,allowedOutputFiles:allowed),"the saved HTML must also be registered by this host")
        XCTAssertTrue(session.resourcesAreSafe(in:session.outputRoot,allowedOutputFiles:allowed.union([saved.path])))
        XCTAssertThrowsError(try session.outputResourceFiles(from:["media":[["relativePath":"assets/../private.png"]]]))
        XCTAssertThrowsError(try session.outputResourceFiles(from:["media":[["relativePath":"assets/\(String(repeating:"c",count:64)).txt"]]]))
        let linked=session.outputRoot.appendingPathComponent("linked.html")
        try FileManager.default.createSymbolicLink(at:linked,withDestinationURL:session.syntheticHTML)
        XCTAssertFalse(session.acceptsDocumentInput(linked,outputFiles:[linked.path]))
        XCTAssertFalse(session.acceptsOutputTarget(linked,outputFiles:[linked.path]))
        XCTAssertFalse(session.resourcesAreSafe(in:session.outputRoot,allowedOutputFiles:allowed.union([saved.path,linked.path])))
        try Data("tampered".utf8).write(to:session.syntheticImage)
        XCTAssertFalse(session.resourcesAreSafe(in:session.syntheticDocumentsRoot),"the fixed synthetic seed image must not silently change")
    }

    func testDocumentAcceptanceAllowsOnlyHashPinnedSyntheticDOCXInItsOwnedInputDirectory()throws{
        let temp=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-document-docx-acceptance-tests-\(UUID())",isDirectory:true)
        try FileManager.default.createDirectory(at:temp,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        defer{try? FileManager.default.removeItem(at:temp)}
        let root=temp.appendingPathComponent("Maviso-Isolated-Acceptance-\(UUID())",isDirectory:true)
        let session=try IsolatedAcceptanceSession.create(at:root,temporaryDirectory:temp,acceptsSyntheticDocuments:true)
        defer{if !session.didClean{_=session.cleanup(workerStopped:true)}}

        let sourceFile=URL(fileURLWithPath:#filePath)
        let packageRoot=sourceFile.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let repositoryRoot=packageRoot.deletingLastPathComponent().deletingLastPathComponent()
        let fixtures=repositoryRoot.appendingPathComponent("tests/fixtures/documents",isDirectory:true)
        let fixture=fixtures.appendingPathComponent("complex.docx")
        let source=try Data(contentsOf:fixture)
        let unknown=try Data(contentsOf:fixtures.appendingPathComponent("unknown.docx"))
        XCTAssertEqual(SHA256.hash(data:source).map{String(format:"%02x",$0)}.joined(),"aa3561ac98ced1a3662cfad456291289c8f4aa135f7e86d78edb8da1f458e4b1")
        XCTAssertEqual(SHA256.hash(data:unknown).map{String(format:"%02x",$0)}.joined(),"64ea0ad1f86dc55f91630b923bd78b53eef49493e370a345927483827cf91093")
        XCTAssertEqual(IsolatedAcceptanceSession.syntheticDOCXFixtureDigests["A04-no-title-complex.docx"],"4ff927ede50ce1f32076eba108adbc062fc9b3c74e4800c78524156108be3eaa")

        let staged=session.syntheticDocumentsRoot.appendingPathComponent("A05-complex.docx")
        let unknownStaged=session.syntheticDocumentsRoot.appendingPathComponent("A04-unknown-extension.docx")
        try source.write(to:staged);try unknown.write(to:unknownStaged)
        XCTAssertEqual(session.canonicalDocumentInput(staged,outputFiles:[]),staged)
        XCTAssertEqual(session.canonicalDocumentInput(unknownStaged,outputFiles:[]),unknownStaged)
        XCTAssertTrue(session.resourcesAreSafe(in:session.syntheticDocumentsRoot))

        let outside=temp.appendingPathComponent("A05-complex.docx")
        try source.write(to:outside)
        XCTAssertNil(session.canonicalDocumentInput(outside,outputFiles:[]),"matching bytes outside the session root are not accepted")
        let unlisted=session.syntheticDocumentsRoot.appendingPathComponent("complex.docx")
        try source.write(to:unlisted)
        XCTAssertNil(session.canonicalDocumentInput(unlisted,outputFiles:[]),"a matching digest under an unlisted filename is not accepted")
        XCTAssertFalse(session.resourcesAreSafe(in:session.syntheticDocumentsRoot),"unlisted siblings invalidate the synthetic input directory")
        try FileManager.default.removeItem(at:unlisted)

        try Data("tampered fixture".utf8).write(to:staged)
        XCTAssertNil(session.canonicalDocumentInput(staged,outputFiles:[]),"the pinned filename does not bypass its digest")
        XCTAssertFalse(session.resourcesAreSafe(in:session.syntheticDocumentsRoot))
        try FileManager.default.removeItem(at:staged)
        try FileManager.default.createSymbolicLink(at:staged,withDestinationURL:fixture)
        XCTAssertNil(session.canonicalDocumentInput(staged,outputFiles:[]),"a symlink to the tracked fixture is not an owned staged copy")
        XCTAssertFalse(session.resourcesAreSafe(in:session.syntheticDocumentsRoot))
    }

    private func systemAlias(of path:String)->String?{
        for (privatePrefix,shortPrefix) in [("/private/tmp/","/tmp/"),("/private/var/","/var/")]{
            if path.hasPrefix(privatePrefix){return shortPrefix+path.dropFirst(privatePrefix.count)}
            if path.hasPrefix(shortPrefix){return privatePrefix+path.dropFirst(shortPrefix.count)}
        }
        return nil
    }
}
