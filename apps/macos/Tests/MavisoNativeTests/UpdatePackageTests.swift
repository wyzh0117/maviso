import CryptoKit
import Darwin
import Foundation
import XCTest
@testable import MavisoNative

final class UpdatePackageTests:XCTestCase {
    func testSignedSnapshotInstallsAndRollsBackWithoutTouchingUserData()throws {
        let root=try makeRoot(),install=root.appendingPathComponent("Install",isDirectory:true),downloads=root.appendingPathComponent("Downloads",isDirectory:true),current=install.appendingPathComponent("Maviso.app",isDirectory:true),source=root.appendingPathComponent("Source",isDirectory:true).appendingPathComponent("Maviso.app",isDirectory:true)
        try makeDirectory(install);try makeDirectory(downloads);try makeApp(current,version:"0.1.1",build:"1");try makeApp(source,version:"0.1.2",build:"2")
        let userData=install.appendingPathComponent("SyntheticUserData.json"),sentinel=Data("{\"kept\":true}\n".utf8)
        try sentinel.write(to:userData)
        let archive=downloads.appendingPathComponent("Maviso-update-0.1.2.zip")
        try run("/usr/bin/ditto",["-c","-k","--sequesterRsrc","--keepParent","--rsrc",source.path,archive.path])
        let originalArchive=try Data(contentsOf:archive),signed=try signedManifest(archive:archive,version:"0.1.2",build:"2")
        let manifest=downloads.appendingPathComponent("Maviso-update.json")
        try JSONEncoder().encode(signed.manifest).write(to:manifest)
        let verified=try MavisoUpdatePackage.verify(manifestURL:manifest,currentBundleURL:current,keys:signed.keys)
        XCTAssertNotEqual(verified.archiveURL,archive)
        let stagePermissions=try FileManager.default.attributesOfItem(atPath:verified.stagingRoot.path)[.posixPermissions] as? NSNumber
        XCTAssertEqual(stagePermissions?.intValue,0o700)
        // The verified owner-only snapshot, not the Downloads path, is the extraction input.
        try Data("replaced after verification".utf8).write(to:archive,options:.atomic)
        let candidate=try MavisoUpdatePackage.extractAndValidate(verified)
        let oldIdentity=try MavisoUpdatePackage.bundleFileIdentity(at:current),newIdentity=try MavisoUpdatePackage.bundleFileIdentity(at:candidate)
        try MavisoAtomicBundleSwap.exchange(current,with:candidate,expectedCurrent:oldIdentity,expectedCurrentParent:MavisoFileIdentity(device:verified.targetIdentity.parentDevice,inode:verified.targetIdentity.parentInode),expectedStaged:newIdentity)
        var installed=try appVersion(current);XCTAssertEqual(installed.0,"0.1.2");XCTAssertEqual(installed.1,"2")
        try MavisoUpdatePackage.savePreviousBundle(candidate,currentBundleURL:current)
        let previous=try MavisoUpdatePackage.rollbackInfo(currentBundleURL:current)
        XCTAssertEqual(previous.version,"0.1.1");XCTAssertEqual(previous.build,"1")
        try MavisoAtomicBundleSwap.exchange(current,with:previous.bundleURL,expectedCurrent:try MavisoUpdatePackage.bundleFileIdentity(at:current),expectedCurrentParent:MavisoFileIdentity(device:previous.currentIdentity.parentDevice,inode:previous.currentIdentity.parentInode),expectedStaged:previous.bundleIdentity)
        installed=try appVersion(current);XCTAssertEqual(installed.0,"0.1.1");XCTAssertEqual(installed.1,"1")
        XCTAssertEqual(try Data(contentsOf:userData),sentinel)
        XCTAssertEqual(try Data(contentsOf:verified.archiveURL),originalArchive)
    }

    func testRejectsTamperedArchiveSignatureAndNonMonotonicBuild()throws {
        let root=try makeRoot(),install=root.appendingPathComponent("Install",isDirectory:true),downloads=root.appendingPathComponent("Downloads",isDirectory:true),current=install.appendingPathComponent("Maviso.app",isDirectory:true),source=root.appendingPathComponent("Source",isDirectory:true).appendingPathComponent("Maviso.app",isDirectory:true)
        try makeDirectory(install);try makeDirectory(downloads);try makeApp(current,version:"0.1.1",build:"1");try makeApp(source,version:"0.1.2",build:"2")
        let archive=downloads.appendingPathComponent("Maviso-update.zip")
        try run("/usr/bin/ditto",["-c","-k","--sequesterRsrc","--keepParent","--rsrc",source.path,archive.path])
        let original=try Data(contentsOf:archive),signed=try signedManifest(archive:archive,version:"0.1.2",build:"2"),manifest=downloads.appendingPathComponent("Maviso-update.json")
        try JSONEncoder().encode(signed.manifest).write(to:manifest)
        try Data("corrupt bytes".utf8).write(to:archive,options:.atomic)
        XCTAssertThrowsError(try MavisoUpdatePackage.verify(manifestURL:manifest,currentBundleURL:current,keys:signed.keys))
        try original.write(to:archive,options:.atomic)
        var invalid=signed.manifest
        invalid=MavisoUpdateManifest(schemaVersion:invalid.schemaVersion,keyID:invalid.keyID,bundleIdentifier:invalid.bundleIdentifier,version:invalid.version,build:invalid.build,executable:invalid.executable,assetName:invalid.assetName,archiveSHA256:String(repeating:"0",count:64),signature:invalid.signature)
        try JSONEncoder().encode(invalid).write(to:manifest,options:.atomic)
        XCTAssertThrowsError(try MavisoUpdatePackage.verify(manifestURL:manifest,currentBundleURL:current,keys:signed.keys))
        let sameBuild=try signedManifest(archive:archive,version:"0.1.2",build:"1")
        try JSONEncoder().encode(sameBuild.manifest).write(to:manifest,options:.atomic)
        XCTAssertThrowsError(try MavisoUpdatePackage.verify(manifestURL:manifest,currentBundleURL:current,keys:sameBuild.keys))
        let unchanged=try appVersion(current);XCTAssertEqual(unchanged.0,"0.1.1");XCTAssertEqual(unchanged.1,"1")
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath:install.path),["Maviso.app"])
    }

    func testUpdateLockSerializesAndHealthReceiptUsesFixedOwnerOnlyPath()throws {
        let root=try makeRoot(),app=root.appendingPathComponent("Maviso.app",isDirectory:true)
        try makeApp(app,version:"0.1.1",build:"1")
        let lock=try MavisoUpdateLock.acquire(currentBundleURL:app)
        XCTAssertThrowsError(try MavisoUpdateLock.acquire(currentBundleURL:app))
        XCTAssertTrue(FileManager.default.fileExists(atPath:root.appendingPathComponent(".MavisoUpdate.lock").path))
        withExtendedLifetime(lock){}
        let control=try MavisoUpdateControl.create();defer{MavisoUpdateControl.remove(control.root)}
        XCTAssertFalse(MavisoUpdateControl.healthReady(root:control.root))
        XCTAssertTrue(MavisoUpdateControl.confirmStartup(root:control.root))
        XCTAssertTrue(MavisoUpdateControl.healthReady(root:control.root))
        try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"ready"),to:control.root)
        XCTAssertEqual(MavisoUpdateStatusFile.read(from:control.root)?.state,"ready")
    }

    func testUpdateDecisionPublishesOnePrivateImmutableRecord()throws {
        let control=try MavisoUpdateControl.create();defer{MavisoUpdateControl.remove(control.root)}
        try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"ready"),to:control.root)
        let deadline=MavisoUpdateDecisionFile.installDeadline()
        XCTAssertTrue(try MavisoUpdateDecisionFile.publishInstall(deadline:deadline,to:control.root))
        XCTAssertTrue(try MavisoUpdateDecisionFile.publishInstall(deadline:deadline,to:control.root))
        XCTAssertEqual(MavisoUpdateDecisionFile.read(from:control.root),.decision(.install(deadline:deadline)))
        XCTAssertThrowsError(try MavisoUpdateDecisionFile.publishCancel(to:control.root))
        XCTAssertEqual(try Set(FileManager.default.contentsOfDirectory(atPath:control.root.path)),Set(["decision","state.json"]))
        XCTAssertEqual(try Data(contentsOf:control.root.appendingPathComponent("decision")),Data("install \(deadline)\n".utf8))
    }

    func testConcurrentInstallAndCancelHaveOneAtomicWinner()throws {
        let control=try MavisoUpdateControl.create();defer{MavisoUpdateControl.remove(control.root)}
        try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"ready"),to:control.root)
        let gate=DispatchSemaphore(value:0),group=DispatchGroup(),lock=NSLock()
        var successes=0
        for decision in 0..<2 {
            group.enter()
            DispatchQueue.global().async {
                gate.wait()
                let succeeded:Bool
                do {
                    if decision==0{try MavisoUpdateDecisionFile.publishCancel(to:control.root)}
                    else{try MavisoUpdateDecisionFile.publishInstall(deadline:MavisoUpdateDecisionFile.installDeadline(),to:control.root)}
                    succeeded=true
                } catch {succeeded=false}
                lock.lock();if succeeded{successes+=1};lock.unlock()
                group.leave()
            }
        }
        gate.signal();gate.signal()
        XCTAssertEqual(group.wait(timeout:.now()+3),.success)
        XCTAssertEqual(successes,1)
        XCTAssertNotEqual(MavisoUpdateDecisionFile.read(from:control.root),.missing)
        XCTAssertEqual(try Set(FileManager.default.contentsOfDirectory(atPath:control.root.path)),Set(["decision","state.json"]))
    }

    func testDecisionReaderRejectsUnsafeOrMalformedRecords()throws {
        try assertInvalidDecision{url in let target=url.deletingLastPathComponent().appendingPathComponent("target");try Data("cancel\n".utf8).write(to:target);XCTAssertEqual(symlink(target.path,url.path),0)}
        try assertInvalidDecision{url in XCTAssertEqual(mkfifo(url.path,0o600),0)}
        try assertInvalidDecision{url in try makeDirectory(url)}
        try assertInvalidDecision(mode:nil){url in try Data("cancel\n".utf8).write(to:url);XCTAssertEqual(chmod(url.path,0o644),0)}
        try assertInvalidDecision{url in try Data("install 123".utf8).write(to:url)}
        try assertInvalidDecision{url in try Data(repeating:65,count:65).write(to:url)}
        try assertInvalidDecision{url in try Data([0xff,0x0a]).write(to:url)}
        try assertInvalidDecision{url in try Data("cancel".utf8).write(to:url)}
        let otherUID=getuid()==uid_t.max ? getuid()-1:getuid()+1
        XCTAssertFalse(MavisoUpdateDecisionFile.validRecordMetadata(type:mode_t(S_IFREG),owner:otherUID,mode:0o600,size:7,expectedOwner:getuid()))
        XCTAssertTrue(MavisoUpdateDecisionFile.validRecordMetadata(type:mode_t(S_IFREG),owner:getuid(),mode:0o600,size:7,expectedOwner:getuid()))
        let unsafeRoot=try MavisoUpdateControl.create()
        defer{_ = chmod(unsafeRoot.root.path,0o700);MavisoUpdateControl.remove(unsafeRoot.root)}
        XCTAssertEqual(chmod(unsafeRoot.root.path,0o755),0)
        XCTAssertEqual(MavisoUpdateDecisionFile.read(from:unsafeRoot.root),.invalid)
        XCTAssertThrowsError(try MavisoUpdateDecisionFile.publishCancel(to:unsafeRoot.root))
    }

    func testReadyWaitHasNoParentExitTimeoutAndInstallMayBeReadAfterParentExit()throws {
        let control=try MavisoUpdateControl.create();defer{MavisoUpdateControl.remove(control.root)}
        try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"ready"),to:control.root)
        let now=MavisoUpdateDecisionFile.monotonicNow(),deadline=now+MavisoUpdateDecisionFile.installWindowTicks
        let gate=DispatchSemaphore(value:0),lock=NSLock()
        var result:MavisoUpdateDecision?
        DispatchQueue.global().async {
            let received=try? MavisoUpdateHelperRunner.awaitInstallDecision(controlRoot:control.root,parentPID:999,now:{now},isDirectParent:{_ in true},pollInterval:0.005)
            lock.lock();result=received;lock.unlock();gate.signal()
        }
        Thread.sleep(forTimeInterval:0.05)
        XCTAssertEqual(MavisoUpdateStatusFile.read(from:control.root)?.state,"ready")
        XCTAssertEqual(MavisoUpdateDecisionFile.read(from:control.root),.missing)
        XCTAssertTrue(try MavisoUpdateDecisionFile.publishInstall(deadline:deadline,to:control.root))
        XCTAssertEqual(gate.wait(timeout:.now()+2),.success)
        lock.lock();let accepted=result;lock.unlock()
        XCTAssertEqual(accepted,.install(deadline:deadline))
        XCTAssertNoThrow(try MavisoUpdateHelperRunner.waitForInstallParentExit(parentPID:999,limit:0.01,parentIsDirect:{_ in false},uptime:{1}))
        let afterExit=try MavisoUpdateControl.create();defer{MavisoUpdateControl.remove(afterExit.root)}
        try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"ready"),to:afterExit.root)
        let lateDeadline=MavisoUpdateDecisionFile.installDeadline()
        try MavisoUpdateDecisionFile.publishInstall(deadline:lateDeadline,to:afterExit.root)
        XCTAssertEqual(try MavisoUpdateHelperRunner.awaitInstallDecision(controlRoot:afterExit.root,parentPID:999,now:{MavisoUpdateDecisionFile.monotonicNow()},isDirectParent:{_ in false},pollInterval:0),.install(deadline:lateDeadline))
        var elapsed:TimeInterval=0
        XCTAssertThrowsError(try MavisoUpdateHelperRunner.waitForInstallParentExit(parentPID:999,limit:0.01,parentIsDirect:{_ in true},uptime:{elapsed+=0.02;return elapsed},pollInterval:0))

        let expired=try MavisoUpdateControl.create();defer{MavisoUpdateControl.remove(expired.root)}
        try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"ready"),to:expired.root)
        try MavisoUpdateDecisionFile.publishInstall(deadline:now-1,to:expired.root)
        XCTAssertThrowsError(try MavisoUpdateHelperRunner.awaitInstallDecision(controlRoot:expired.root,parentPID:999,now:{now},isDirectParent:{_ in false},pollInterval:0))
    }

    func testMissingOrCancelDecisionCannotProceedAfterDirectParentExit()throws {
        let missing=try MavisoUpdateControl.create();defer{MavisoUpdateControl.remove(missing.root)}
        try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"ready"),to:missing.root)
        XCTAssertThrowsError(try MavisoUpdateHelperRunner.awaitInstallDecision(controlRoot:missing.root,parentPID:999,isDirectParent:{_ in false},pollInterval:0))

        let cancelled=try MavisoUpdateControl.create();defer{MavisoUpdateControl.remove(cancelled.root)}
        try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"ready"),to:cancelled.root)
        try MavisoUpdateDecisionFile.publishCancel(to:cancelled.root)
        XCTAssertEqual(try MavisoUpdateHelperRunner.awaitInstallDecision(controlRoot:cancelled.root,parentPID:999,isDirectParent:{_ in true},pollInterval:0),.cancel)
        XCTAssertThrowsError(try MavisoUpdateHelperRunner.awaitInstallDecision(controlRoot:cancelled.root,parentPID:999,isDirectParent:{_ in false},pollInterval:0))

        let failed=try MavisoUpdateControl.create();defer{MavisoUpdateControl.remove(failed.root)}
        try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"failed"),to:failed.root)
        try MavisoUpdateDecisionFile.publishInstall(deadline:MavisoUpdateDecisionFile.installDeadline(),to:failed.root)
        XCTAssertThrowsError(try MavisoUpdateHelperRunner.awaitInstallDecision(controlRoot:failed.root,parentPID:999,isDirectParent:{_ in true},pollInterval:0))
    }

    func testTerminalHandoffWaitsForConsumptionAndCleansOnlyOwnSession()throws {
        let consumed=try MavisoUpdateControl.create(),orphaned=try MavisoUpdateControl.create(),other=try MavisoUpdateControl.create()
        defer{MavisoUpdateControl.remove(consumed.root);MavisoUpdateControl.remove(orphaned.root);MavisoUpdateControl.remove(other.root)}
        try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"failed"),to:consumed.root)
        try MavisoUpdateStatusFile.write(MavisoUpdateStatus(state:"cancelled"),to:orphaned.root)
        let stage=try makeRoot(),otherStage=try makeRoot()
        let gate=DispatchSemaphore(value:0)
        DispatchQueue.global().async {
            MavisoUpdateHelperRunner.waitForTerminalHandoff(controlRoot:consumed.root,stagingRoot:nil,parentPID:999,parentIsDirect:{_ in true},pollInterval:0.005)
            gate.signal()
        }
        Thread.sleep(forTimeInterval:0.03)
        XCTAssertTrue(MavisoUpdateDecisionFile.rootIsAvailable(consumed.root))
        XCTAssertEqual(MavisoUpdateStatusFile.read(from:consumed.root)?.state,"failed")
        MavisoUpdateControl.remove(consumed.root)
        XCTAssertEqual(gate.wait(timeout:.now()+2),.success)

        MavisoUpdateHelperRunner.waitForTerminalHandoff(controlRoot:orphaned.root,stagingRoot:stage,parentPID:999,parentIsDirect:{_ in false},pollInterval:0)
        XCTAssertFalse(FileManager.default.fileExists(atPath:stage.path))
        XCTAssertFalse(MavisoUpdateDecisionFile.rootIsAvailable(orphaned.root))
        XCTAssertTrue(MavisoUpdateDecisionFile.rootIsAvailable(other.root))
        XCTAssertTrue(FileManager.default.fileExists(atPath:otherStage.path))
    }

    func testReadyModalRechecksAndNeverWritesStatus()throws {
        let packageRoot=URL(fileURLWithPath:#filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let app=try String(contentsOf:packageRoot.appendingPathComponent("Sources/MavisoApp/UpdateMenuController.swift"),encoding:.utf8)
        let runner=try String(contentsOf:packageRoot.appendingPathComponent("Sources/MavisoNative/UpdateRunner.swift"),encoding:.utf8)
        let start=try XCTUnwrap(app.range(of:"case \"ready\":").map(\.lowerBound)),end=try XCTUnwrap(app.range(of:"case \"verifying\",\"installing\":").map(\.lowerBound))
        let ready=app[start..<end]
        let modal=try XCTUnwrap(ready.range(of:"alert.runModal()")),refresh=try XCTUnwrap(ready.range(of:"MavisoUpdateStatusFile.read(from:decisionRoot)"))
        XCTAssertLessThan(modal.lowerBound,refresh.lowerBound)
        XCTAssertTrue(ready.contains("decisionHelper.isRunning"))
        XCTAssertTrue(ready.contains("publishCancel"));XCTAssertTrue(ready.contains("publishInstall"))
        let publish=try XCTUnwrap(ready.range(of:"publishInstall")),terminate=try XCTUnwrap(ready.range(of:"NSApp.terminate(nil)"))
        XCTAssertLessThan(publish.lowerBound,terminate.lowerBound)
        XCTAssertTrue(ready.contains("recoveryRequired=true"))
        XCTAssertFalse(ready.contains("stopPolling()"));XCTAssertFalse(ready.contains("cleanupControl()"))
        XCTAssertFalse(app.contains("MavisoUpdateStatusFile.write"))
        XCTAssertTrue(runner.contains("if parentPID != 0"))
        XCTAssertTrue(runner.contains("getppid()==$0"))
        XCTAssertTrue(runner.contains("case .install:\n                    try waitForInstallParentExit"))
        let rollbackWait=try XCTUnwrap(runner.range(of:"private static func waitForParent"))
        XCTAssertTrue(runner[rollbackWait.lowerBound...].contains("state==\"cancel\""))
    }

    func testRollbackReverseSwapFailurePreservesBundlesAndReportsRecoveryPaths()throws{
        let root=try makeRoot(),current=root.appendingPathComponent("Install/Maviso.app",isDirectory:true),backup=root.appendingPathComponent("Backup/Maviso.app",isDirectory:true),control=try MavisoUpdateControl.create()
        defer{MavisoUpdateControl.remove(control.root)}
        try makeDirectory(current);try makeDirectory(backup)
        let recovery=MavisoUpdateHelperRunner.recordRollbackRecoveryIfReverseSwapFails(currentBundleURL:current,backupBundleURL:backup,controlRoot:control.root,version:"0.1.1",build:"1"){
            try MavisoAtomicBundleSwap.exchange(current,with:backup,expectedCurrent:MavisoFileIdentity(device:UInt64.max,inode:UInt64.max))
        }
        let returned=try XCTUnwrap(recovery)
        XCTAssertEqual(returned.state,"recoveryRequired")
        XCTAssertTrue(returned.message?.contains(current.path)==true)
        XCTAssertTrue(returned.message?.contains(backup.path)==true)
        let status=try XCTUnwrap(MavisoUpdateStatusFile.read(from:control.root))
        XCTAssertEqual(status.state,"recoveryRequired")
        XCTAssertEqual(status.version,"0.1.1");XCTAssertEqual(status.build,"1")
        XCTAssertTrue(status.message?.contains(current.path)==true)
        XCTAssertTrue(status.message?.contains(backup.path)==true)
        XCTAssertTrue(FileManager.default.fileExists(atPath:current.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath:backup.path))
    }

    func testRollbackRecoveryStatusIsReturnedWhenControlWriteFails()throws{
        let root=try makeRoot(),current=root.appendingPathComponent("Install/Maviso.app",isDirectory:true),backup=root.appendingPathComponent("Backup/Maviso.app",isDirectory:true),control=try MavisoUpdateControl.create()
        defer{MavisoUpdateControl.remove(control.root)}
        try makeDirectory(current);try makeDirectory(backup);try makeDirectory(control.status)
        let recovery=MavisoUpdateHelperRunner.recordRollbackRecoveryIfReverseSwapFails(currentBundleURL:current,backupBundleURL:backup,controlRoot:control.root,version:"0.1.1",build:"1"){
            try MavisoAtomicBundleSwap.exchange(current,with:backup,expectedCurrent:MavisoFileIdentity(device:UInt64.max,inode:UInt64.max))
        }
        let returned=try XCTUnwrap(recovery)
        XCTAssertEqual(returned.state,"recoveryRequired")
        XCTAssertTrue(returned.message?.contains(current.path)==true)
        XCTAssertTrue(returned.message?.contains(backup.path)==true)
        XCTAssertNil(MavisoUpdateStatusFile.read(from:control.root))
        XCTAssertTrue(FileManager.default.fileExists(atPath:current.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath:backup.path))
    }

    func testAutomaticInstallRecoveryAfterReverseSwapAndLaunchFailureReportsActualBundleRoles()throws{
        let root=try makeRoot(),install=root.appendingPathComponent("Install",isDirectory:true),staging=root.appendingPathComponent("Stage",isDirectory:true),current=install.appendingPathComponent("Maviso.app",isDirectory:true),staged=staging.appendingPathComponent("Maviso.app",isDirectory:true),control=try MavisoUpdateControl.create()
        defer{MavisoUpdateControl.remove(control.root)}
        try makeDirectory(install);try makeDirectory(staging);try makeDirectory(current);try makeDirectory(staged)
        try Data("failed-target".utf8).write(to:current.appendingPathComponent("identity"))
        try Data("previous-version".utf8).write(to:staged.appendingPathComponent("identity"))

        let recovery=MavisoUpdateHelperRunner.finishAutomaticInstallRollback(currentBundleURL:current,stagedBundleURL:staged,controlRoot:control.root,version:"0.1.3",build:"3",isolated:false,rolledBackMessage:"rolled back",reverseSwap:{try MavisoAtomicBundleSwap.exchange(current,with:staged)},relaunchRestored:{throw NSError(domain:"SyntheticLaunchFailure",code:1)})

        XCTAssertEqual(recovery.state,"recoveryRequired")
        XCTAssertTrue(recovery.message?.contains("旧版本已恢复到当前应用路径：\(current.path)")==true)
        XCTAssertTrue(recovery.message?.contains("失败的新版本保留在候选路径：\(staged.path)")==true)
        XCTAssertEqual(try Data(contentsOf:current.appendingPathComponent("identity")),Data("previous-version".utf8))
        XCTAssertEqual(try Data(contentsOf:staged.appendingPathComponent("identity")),Data("failed-target".utf8))
        let persisted=try XCTUnwrap(MavisoUpdateStatusFile.read(from:control.root))
        XCTAssertEqual(persisted.state,"recoveryRequired")
        XCTAssertEqual(persisted.message,recovery.message)
        XCTAssertTrue(FileManager.default.fileExists(atPath:current.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath:staged.path))
    }

    func testAutomaticInstallRecoveryAfterReverseSwapFailureReportsOldBundleAtStage()throws{
        let root=try makeRoot(),install=root.appendingPathComponent("Install",isDirectory:true),staging=root.appendingPathComponent("Stage",isDirectory:true),current=install.appendingPathComponent("Maviso.app",isDirectory:true),staged=staging.appendingPathComponent("Maviso.app",isDirectory:true),control=try MavisoUpdateControl.create()
        defer{MavisoUpdateControl.remove(control.root)}
        try makeDirectory(install);try makeDirectory(staging);try makeDirectory(current);try makeDirectory(staged)
        try Data("failed-target".utf8).write(to:current.appendingPathComponent("identity"))
        try Data("previous-version".utf8).write(to:staged.appendingPathComponent("identity"))

        let recovery=MavisoUpdateHelperRunner.finishAutomaticInstallRollback(currentBundleURL:current,stagedBundleURL:staged,controlRoot:control.root,version:"0.1.3",build:"3",isolated:false,rolledBackMessage:"rolled back",reverseSwap:{try MavisoAtomicBundleSwap.exchange(current,with:staged,expectedCurrent:MavisoFileIdentity(device:UInt64.max,inode:UInt64.max))},relaunchRestored:{XCTFail("The restored old app cannot be relaunched when the reverse swap fails")})

        XCTAssertEqual(recovery.state,"recoveryRequired")
        XCTAssertTrue(recovery.message?.contains("原子交换未能确认完成")==true)
        XCTAssertTrue(recovery.message?.contains(current.path)==true)
        XCTAssertTrue(recovery.message?.contains(staged.path)==true)
        XCTAssertTrue(recovery.message?.contains("请核验两条路径中的应用包")==true)
        XCTAssertFalse(recovery.message?.contains("当前应用路径仍是待恢复的新版本")==true)
        XCTAssertFalse(recovery.message?.contains("旧版本保留在候选路径")==true)
        XCTAssertEqual(try Data(contentsOf:current.appendingPathComponent("identity")),Data("failed-target".utf8))
        XCTAssertEqual(try Data(contentsOf:staged.appendingPathComponent("identity")),Data("previous-version".utf8))
        let persisted=try XCTUnwrap(MavisoUpdateStatusFile.read(from:control.root))
        XCTAssertEqual(persisted.state,"recoveryRequired")
        XCTAssertEqual(persisted.message,recovery.message)
    }

    func testInstallRecoveryMapsToNonzeroWithoutPrintingPrivatePaths()throws{
        let privatePath="/private/tmp/maviso-test/Install/Maviso.app"
        let recovery=MavisoUpdateStatus(state:"recoveryRequired",message:"Manual recovery: \(privatePath)")
        XCTAssertThrowsError(try MavisoUpdateHelperRunner.requireNoInstallRecovery(recovery)){error in
            XCTAssertFalse(error.localizedDescription.contains(privatePath))
        }
        XCTAssertNoThrow(try MavisoUpdateHelperRunner.requireNoInstallRecovery(MavisoUpdateStatus(state:"rolledBack")))
        XCTAssertNoThrow(try MavisoUpdateHelperRunner.requireNoInstallRecovery(nil))
    }

    func testEveryInstallHelperEntryPointEscalatesReturnedRecovery()throws{
        let packageRoot=URL(fileURLWithPath:#filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let helper=try String(contentsOf:packageRoot.appendingPathComponent("Sources/MavisoUpdateHelper/main.swift"),encoding:.utf8)
        let branches=["case \"--install\" where args.count==9:","case \"--install-isolated\" where args.count==10:","case \"--bootstrap\" where args.count==3:","case \"--bootstrap-isolated\" where args.count==4:"]
        for branch in branches {
            let start=try XCTUnwrap(helper.range(of:branch),"Missing helper entry point: \(branch)").upperBound
            let remaining=helper[start...]
            let end=remaining.range(of:"\n            case \"")?.lowerBound ?? remaining.endIndex
            XCTAssertTrue(remaining[..<end].contains("requireNoInstallRecovery"),"\(branch) must convert a returned recovery status into helper failure")
        }
        XCTAssertTrue(helper.contains("exit(1)"))
    }

    func testAutomaticRollbackOutcomeReachesOnlyTheInteractiveInstallHelper()throws{
        let packageRoot=URL(fileURLWithPath:#filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let runner=try String(contentsOf:packageRoot.appendingPathComponent("Sources/MavisoNative/UpdateRunner.swift"),encoding:.utf8)
        XCTAssertFalse(runner.contains("discard(verified)\n                return nil"))
        XCTAssertFalse(runner.contains("discard(update)\n                return nil"))
        let helper=try String(contentsOf:packageRoot.appendingPathComponent("Sources/MavisoUpdateHelper/main.swift"),encoding:.utf8)
        let start=try XCTUnwrap(helper.range(of:"case \"--install\"")).lowerBound
        let end=try XCTUnwrap(helper.range(of:"case \"--rollback\"")).lowerBound
        let install=helper[start..<end]
        XCTAssertEqual(install.components(separatedBy:"presentUpdateOutcomeAlert").count,2)
        XCTAssertTrue(install.contains("if ProcessInfo.processInfo.environment[\"MAVISO_INTERACTIVE_RECOVERY_ALERT\"]==\"1\",let outcome{presentUpdateOutcomeAlert(outcome)}"))
        XCTAssertTrue(helper.contains("case \"rolledBack\":"))

        let root=try makeRoot(),current=root.appendingPathComponent("Install/Maviso.app",isDirectory:true),staged=root.appendingPathComponent("Stage/Maviso.app",isDirectory:true),control=try MavisoUpdateControl.create()
        defer{MavisoUpdateControl.remove(control.root)}
        try makeDirectory(current);try makeDirectory(staged)
        let previous=Data("previous version".utf8)
        try previous.write(to:staged.appendingPathComponent("identity"))
        let status=MavisoUpdateHelperRunner.finishAutomaticInstallRollback(currentBundleURL:current,stagedBundleURL:staged,controlRoot:control.root,version:"0.1.3",build:"3",isolated:false,rolledBackMessage:"previous version restored",reverseSwap:{try MavisoAtomicBundleSwap.exchange(current,with:staged)},relaunchRestored:{
            XCTAssertEqual(try Data(contentsOf:current.appendingPathComponent("identity")),previous)
            XCTAssertNil(MavisoUpdateStatusFile.read(from:control.root))
        })
        XCTAssertEqual(status.state,"rolledBack")
        XCTAssertEqual(MavisoUpdateStatusFile.read(from:control.root)?.message,"previous version restored")
        XCTAssertNoThrow(try MavisoUpdateHelperRunner.requireNoInstallRecovery(status))
    }

    func testIsolatedLaunchRootIsAbsentBeforeLaunchAndAfterParentCleanup()throws {
        let base=FileManager.default.temporaryDirectory.resolvingSymlinksInPath().standardizedFileURL
        let root=base.appendingPathComponent("Maviso-Isolated-Acceptance-\(UUID().uuidString)",isDirectory:true)
        addTeardownBlock{try? FileManager.default.removeItem(at:root)}
        XCTAssertEqual(try MavisoUpdateHelperRunner.validateIsolatedRoot(root),root)
        XCTAssertNoThrow(try MavisoUpdateHelperRunner.requireIsolatedRootAbsent(root))
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        XCTAssertEqual(try MavisoUpdateHelperRunner.validateIsolatedRoot(root),root)
        XCTAssertThrowsError(try MavisoUpdateHelperRunner.requireIsolatedRootAbsent(root))
    }

    private func assertInvalidDecision(mode:mode_t?=0o600,_ create:(URL)throws->Void)throws {
        let control=try MavisoUpdateControl.create();defer{MavisoUpdateControl.remove(control.root)}
        let file=control.root.appendingPathComponent("decision")
        try create(file)
        if let mode {var info=stat();if lstat(file.path,&info)==0,info.st_mode & mode_t(S_IFMT)==mode_t(S_IFREG){XCTAssertEqual(chmod(file.path,mode),0)}}
        XCTAssertEqual(MavisoUpdateDecisionFile.read(from:control.root),.invalid)
    }

    private func makeRoot()throws->URL {
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("Maviso-Update-Test-\(UUID().uuidString)",isDirectory:true)
        try makeDirectory(root);addTeardownBlock{try? FileManager.default.removeItem(at:root)};return root
    }
    private func makeDirectory(_ url:URL)throws{try FileManager.default.createDirectory(at:url,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])}
    private func makeApp(_ url:URL,version:String,build:String)throws {
        let executable=url.appendingPathComponent("Contents/MacOS/Maviso"),info=url.appendingPathComponent("Contents/Info.plist")
        try makeDirectory(executable.deletingLastPathComponent())
        let values:[String:Any]=["CFBundleIdentifier":"app.maviso.Maviso","CFBundleExecutable":"Maviso","CFBundleShortVersionString":version,"CFBundleVersion":build,"CFBundlePackageType":"APPL"]
        try PropertyListSerialization.data(fromPropertyList:values,format:.xml,options:0).write(to:info)
        try Data("#!/bin/sh\nexit 0\n".utf8).write(to:executable)
        try FileManager.default.setAttributes([.posixPermissions:0o755],ofItemAtPath:executable.path)
        try run("/usr/bin/codesign",["--force","--sign","-",url.path])
    }
    private func appVersion(_ url:URL)throws->(String,String) {
        let data=try Data(contentsOf:url.appendingPathComponent("Contents/Info.plist"))
        let info=try XCTUnwrap(PropertyListSerialization.propertyList(from:data,format:nil) as? [String:Any])
        return(try XCTUnwrap(info["CFBundleShortVersionString"] as? String),try XCTUnwrap(info["CFBundleVersion"] as? String))
    }
    private func signedManifest(archive:URL,version:String,build:String)throws->(manifest:MavisoUpdateManifest,keys:[String:Data]) {
        let seed=Data(SHA256.hash(data:Data("Maviso update test fixture only".utf8)))
        let privateKey=try Curve25519.Signing.PrivateKey(rawRepresentation:seed),publicKey=privateKey.publicKey.rawRepresentation
        let keyID=SHA256.hash(data:publicKey).map{String(format:"%02x",$0)}.joined().prefix(16).description
        let unsigned=MavisoUpdateManifest(schemaVersion:1,keyID:keyID,bundleIdentifier:"app.maviso.Maviso",version:version,build:build,executable:"Maviso",assetName:archive.lastPathComponent,archiveSHA256:try MavisoUpdatePackage.sha256(of:archive),signature:"")
        let signature=try privateKey.signature(for:unsigned.signedPayload).base64EncodedString()
        let signed=MavisoUpdateManifest(schemaVersion:unsigned.schemaVersion,keyID:unsigned.keyID,bundleIdentifier:unsigned.bundleIdentifier,version:unsigned.version,build:unsigned.build,executable:unsigned.executable,assetName:unsigned.assetName,archiveSHA256:unsigned.archiveSHA256,signature:signature)
        return(signed,[keyID:publicKey])
    }
    private func run(_ executable:String,_ arguments:[String])throws {
        let process=Process();process.executableURL=URL(fileURLWithPath:executable);process.arguments=arguments;process.standardOutput=FileHandle.nullDevice;process.standardError=FileHandle.nullDevice
        try process.run();process.waitUntilExit();XCTAssertEqual(process.terminationStatus,0,"\(URL(fileURLWithPath:executable).lastPathComponent) failed")
    }
}
