import XCTest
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

    func testIsolatedPreferencesAndCredentialsAreVolatile()throws{
        let preferences=VolatileThemePreferences()
        XCTAssertNil(preferences.theme)
        preferences.saveTheme("dark")
        XCTAssertEqual(preferences.theme,"dark")
        let credentials=MemoryModelCredentialStore()
        try credentials.set("synthetic",connectionID:"test",origin:"https://example.invalid")
        XCTAssertEqual(try credentials.read(connectionID:"test",origin:"https://example.invalid"),"synthetic")
        credentials.clear()
        XCTAssertNil(try credentials.read(connectionID:"test",origin:"https://example.invalid"))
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
}
