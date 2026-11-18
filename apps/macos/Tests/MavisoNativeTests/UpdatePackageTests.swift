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
