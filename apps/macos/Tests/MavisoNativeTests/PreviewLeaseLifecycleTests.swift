import Foundation
import Darwin
import Dispatch
import XCTest
@testable import MavisoNative

final class PreviewLeaseLifecycleTests:XCTestCase {
    @MainActor func testWorkerDiscardMustSucceedBeforeNativeAssetsAreRemovedAndFailureCanRetry()async throws{
        let registry=PreviewLeaseRegistry(),ref="123e4567-e89b-12d3-a456-426614174000",generation=UUID()
        try registry.register(ref:ref,owner:.worker(generation))
        var events:[String]=[]
        do{
            try await registry.discard(ref:ref,currentWorkerGeneration:generation,timeout:2,discardWorker:{_,_ in events.append("worker");throw HostError.unavailable("synthetic worker discard failure")},removeOwnedFiles:{_ in events.append("files")},unregisterAssets:{_ in events.append("unregister")})
            XCTFail("A failed worker discard must retain the lease")
        }catch{}
        XCTAssertEqual(events,["worker"],"failed worker discard must not remove pages or unregister assets")
        XCTAssertTrue(registry.contains(ref),"the same lease must remain available for retry")

        try await registry.discard(ref:ref,currentWorkerGeneration:generation,timeout:2,discardWorker:{_,_ in events.append("worker")},removeOwnedFiles:{_ in events.append("files")},unregisterAssets:{_ in events.append("unregister")})
        XCTAssertEqual(events,["worker","worker","files","unregister"])
        XCTAssertFalse(registry.contains(ref))
    }

    @MainActor func testRestartedWorkerCannotDiscardOldGenerationLease()async throws{
        let registry=PreviewLeaseRegistry(),ref="123e4567-e89b-12d3-a456-426614174001",oldGeneration=UUID(),newGeneration=UUID()
        try registry.register(ref:ref,owner:.worker(oldGeneration))
        var events:[String]=[]
        try await registry.discard(ref:ref,currentWorkerGeneration:newGeneration,timeout:2,discardWorker:{_,_ in events.append("new-worker");throw HostError.denied("new worker must not claim old lease")},removeOwnedFiles:{_ in events.append("native-reconcile")},unregisterAssets:{_ in events.append("unregister")})
        XCTAssertEqual(events,["native-reconcile","unregister"])
        XCTAssertFalse(registry.contains(ref))
    }

    @MainActor func testCloseCleanupFailureLeavesBoundedRetryStateAndRepeatedCloseCanComplete()async throws{
        let registry=PreviewLeaseRegistry(),ref="123e4567-e89b-12d3-a456-426614174002"
        try registry.register(ref:ref,owner:.native)
        var attempts=0,unregistered=0
        let deadline=ProcessInfo.processInfo.systemUptime+5
        let first=await registry.discardAll(deadline:deadline,currentWorkerGeneration:{nil},discardWorker:{_,_ in XCTFail("native PDF lease must not call worker")},removeOwnedFiles:{_ in attempts+=1;throw HostError.unavailable("synthetic filesystem busy")},unregisterAssets:{_ in unregistered+=1})
        XCTAssertEqual(first,[ref]);XCTAssertTrue(registry.contains(ref));XCTAssertEqual(unregistered,0)

        let second=await registry.discardAll(deadline:ProcessInfo.processInfo.systemUptime+5,currentWorkerGeneration:{nil},discardWorker:{_,_ in XCTFail("native PDF lease must not call worker")},removeOwnedFiles:{_ in attempts+=1},unregisterAssets:{_ in unregistered+=1})
        XCTAssertTrue(second.isEmpty);XCTAssertFalse(registry.contains(ref));XCTAssertEqual(unregistered,1)
        let third=await registry.discardAll(deadline:ProcessInfo.processInfo.systemUptime+5,currentWorkerGeneration:{nil},discardWorker:{_,_ in XCTFail("completed close must not call worker")},removeOwnedFiles:{_ in attempts+=1},unregisterAssets:{_ in unregistered+=1})
        XCTAssertTrue(third.isEmpty);XCTAssertEqual(attempts,2);XCTAssertEqual(unregistered,1)
    }

    @MainActor func testWorkerStopDuringCloseReconcilesNextLeaseWithNativeGeneration()async throws{
        let registry=PreviewLeaseRegistry(),first="123e4567-e89b-12d3-a456-426614174005",second="123e4567-e89b-12d3-a456-426614174006",generation=UUID()
        try registry.register(ref:first,owner:.worker(generation));try registry.register(ref:second,owner:.worker(generation))
        var currentGeneration:UUID?=generation,events:[String]=[]
        let pending=await registry.discardAll(deadline:ProcessInfo.processInfo.systemUptime+5,currentWorkerGeneration:{currentGeneration},discardWorker:{ref,_ in events.append("worker:"+ref);currentGeneration=nil;throw HostError.unavailable("synthetic worker stopped")},removeOwnedFiles:{ref in events.append("native:"+ref)},unregisterAssets:{ref in events.append("unregister:"+ref)})
        XCTAssertEqual(events,["worker:"+first,"native:"+second,"unregister:"+second])
        XCTAssertEqual(pending,[first]);XCTAssertTrue(registry.contains(first));XCTAssertFalse(registry.contains(second))
    }

    @MainActor func testUnregisteredWorkerPreviewFailureRetainsForRetryWithoutDeletingFiles()async{
        let ref="123e4567-e89b-12d3-a456-426614174008",generation=UUID()
        var events:[String]=[]
        let completed=await UnregisteredPreviewCleanup.run(ref:ref,ownerGeneration:generation,currentWorkerGeneration:generation,discardWorker:{_,_ in events.append("worker");throw HostError.unavailable("synthetic discard failure")},removeOwnedFiles:{_ in events.append("files")},retainForRetry:{_,_ in events.append("retain")},persistPending:{_ in events.append("persist")},clearPending:{_ in events.append("clear")})
        XCTAssertFalse(completed)
        XCTAssertEqual(events,["worker","retain","persist"],"failed worker release must retain the nonce and defer native file deletion")
    }

    @MainActor func testUnregisteredWorkerPreviewWaitsForReleaseAndReconcilesOnlyAfterRestart()async{
        let ref="123e4567-e89b-12d3-a456-426614174009",generation=UUID()
        var events:[String]=[]
        let released=await UnregisteredPreviewCleanup.run(ref:ref,ownerGeneration:generation,currentWorkerGeneration:generation,discardWorker:{_,_ in events.append("worker")},removeOwnedFiles:{_ in events.append("files")},retainForRetry:{_,_ in events.append("retain")},persistPending:{_ in events.append("persist")},clearPending:{_ in events.append("clear")})
        XCTAssertTrue(released)
        XCTAssertEqual(events,["worker","files","clear"])

        events.removeAll()
        let reconciled=await UnregisteredPreviewCleanup.run(ref:ref,ownerGeneration:generation,currentWorkerGeneration:nil,discardWorker:{_,_ in events.append("stale-worker")},removeOwnedFiles:{_ in events.append("files")},retainForRetry:{_,_ in events.append("retain")},persistPending:{_ in events.append("persist")},clearPending:{_ in events.append("clear")})
        XCTAssertTrue(reconciled)
        XCTAssertEqual(events,["files","clear"],"a restarted worker cannot claim the old generation's lease")
    }

    func testOwnedPreviewCleanupRejectsSymlinkEscapeAndPreservesSiblingDraft()throws{
        let base=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-preview-cleanup-"+UUID().uuidString,isDirectory:true),documents=base.appendingPathComponent("Documents",isDirectory:true),previews=documents.appendingPathComponent("previews",isDirectory:true),ref="123e4567-e89b-12d3-a456-426614174003",root=previews.appendingPathComponent(ref,isDirectory:true),pages=root.appendingPathComponent("pages",isDirectory:true),outside=documents.appendingPathComponent("saved-draft.html")
        try FileManager.default.createDirectory(at:pages,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        try Data("saved draft".utf8).write(to:outside)
        try FileManager.default.createSymbolicLink(at:pages.appendingPathComponent("page-1.png"),withDestinationURL:outside)
        defer{try? FileManager.default.removeItem(at:base)}

        XCTAssertThrowsError(try PreviewArtifactCleanup.remove(ref:ref,previewsDirectory:previews))
        XCTAssertEqual(try Data(contentsOf:outside),Data("saved draft".utf8))
        XCTAssertTrue(FileManager.default.fileExists(atPath:pages.appendingPathComponent("page-1.png").path))
    }

    func testOwnedPreviewCleanupDeletesOnlyExactGeneratedTreeAndIsIdempotent()throws{
        let base=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-preview-delete-"+UUID().uuidString,isDirectory:true),documents=base.appendingPathComponent("Documents",isDirectory:true),previews=documents.appendingPathComponent("previews",isDirectory:true),ref="123e4567-e89b-12d3-a456-426614174007",root=previews.appendingPathComponent(ref,isDirectory:true),pages=root.appendingPathComponent("pages",isDirectory:true),saved=documents.appendingPathComponent("saved-draft.html")
        try FileManager.default.createDirectory(at:pages,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        try Data(repeating:1,count:200).write(to:root.appendingPathComponent("preview.pdf"))
        try Data(repeating:2,count:32).write(to:pages.appendingPathComponent("page-1.png"))
        try Data("saved draft".utf8).write(to:saved)
        defer{try? FileManager.default.removeItem(at:base)}

        try PreviewArtifactCleanup.remove(ref:ref,previewsDirectory:previews)
        XCTAssertFalse(FileManager.default.fileExists(atPath:root.path))
        XCTAssertEqual(try Data(contentsOf:saved),Data("saved draft".utf8))
        try PreviewArtifactCleanup.remove(ref:ref,previewsDirectory:previews)
        XCTAssertEqual(try Data(contentsOf:saved),Data("saved draft".utf8))
    }

    func testCleanupRecoversRendererStagingLeftByInterruptedRender()throws{
        let base=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-preview-interrupted-render-"+UUID().uuidString,isDirectory:true),previews=base.appendingPathComponent("previews",isDirectory:true),ref="123e4567-e89b-12d3-a456-426614174010",root=previews.appendingPathComponent(ref,isDirectory:true),staging=root.appendingPathComponent(".maviso-preview-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:staging,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        try Data([0x89,0x50,0x4e]).write(to:staging.appendingPathComponent("page-1.png"))
        try Data().write(to:staging.appendingPathComponent("page-2.png"))
        defer{try? FileManager.default.removeItem(at:base)}

        // A timed-out helper can be killed after creating a truncated or empty
        // PNG leaf, before Swift defer removes staging or moves it to "pages".
        XCTAssertNoThrow(try PreviewArtifactCleanup.remove(ref:ref,previewsDirectory:previews))
        XCTAssertFalse(FileManager.default.fileExists(atPath:root.path))
    }

    func testInterruptedRendererStagingRejectsUnknownChildWithoutDeletingAnything()throws{
        let base=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-preview-unsafe-staging-"+UUID().uuidString,isDirectory:true),previews=base.appendingPathComponent("previews",isDirectory:true),ref="123e4567-e89b-12d3-a456-426614174011",root=previews.appendingPathComponent(ref,isDirectory:true),staging=root.appendingPathComponent(".maviso-preview-"+UUID().uuidString,isDirectory:true),page=staging.appendingPathComponent("page-1.png"),unknown=staging.appendingPathComponent("worker-notes.txt")
        try FileManager.default.createDirectory(at:staging,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        try Data(repeating:1,count:64).write(to:page)
        try Data("preserve".utf8).write(to:unknown)
        defer{try? FileManager.default.removeItem(at:base)}

        XCTAssertThrowsError(try PreviewArtifactCleanup.remove(ref:ref,previewsDirectory:previews))
        XCTAssertEqual(try Data(contentsOf:page),Data(repeating:1,count:64))
        XCTAssertEqual(try Data(contentsOf:unknown),Data("preserve".utf8))
        XCTAssertTrue(FileManager.default.fileExists(atPath:root.path))
    }

    func testInterruptedRendererStagingRejectsSymlinkEscape()throws{
        let base=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-preview-staging-symlink-"+UUID().uuidString,isDirectory:true),documents=base.appendingPathComponent("Documents",isDirectory:true),previews=documents.appendingPathComponent("previews",isDirectory:true),ref="123e4567-e89b-12d3-a456-426614174012",root=previews.appendingPathComponent(ref,isDirectory:true),outside=documents.appendingPathComponent("saved-draft.html"),staging=root.appendingPathComponent(".maviso-preview-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        try Data("saved draft".utf8).write(to:outside)
        try FileManager.default.createSymbolicLink(at:staging,withDestinationURL:outside)
        defer{try? FileManager.default.removeItem(at:base)}

        XCTAssertThrowsError(try PreviewArtifactCleanup.remove(ref:ref,previewsDirectory:previews))
        XCTAssertEqual(try Data(contentsOf:outside),Data("saved draft".utf8))
        XCTAssertTrue(FileManager.default.fileExists(atPath:staging.path))
    }

    func testCleanupRejectsUnregisteredHiddenDirectory()throws{
        let base=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-preview-unregistered-staging-"+UUID().uuidString,isDirectory:true),previews=base.appendingPathComponent("previews",isDirectory:true),ref="123e4567-e89b-12d3-a456-426614174013",root=previews.appendingPathComponent(ref,isDirectory:true),unknown=root.appendingPathComponent(".maviso-preview-not-a-uuid",isDirectory:true)
        try FileManager.default.createDirectory(at:unknown,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        defer{try? FileManager.default.removeItem(at:base)}

        XCTAssertThrowsError(try PreviewArtifactCleanup.remove(ref:ref,previewsDirectory:previews))
        XCTAssertTrue(FileManager.default.fileExists(atPath:unknown.path))
    }

    func testCleanupJournalStoresOnlyCanonicalPreviewReferences()throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-preview-journal-"+UUID().uuidString,isDirectory:true),previews=root.appendingPathComponent("previews",isDirectory:true),journal=PreviewCleanupJournal(previewsDirectory:previews),ref="123e4567-e89b-12d3-a456-426614174004"
        defer{try? FileManager.default.removeItem(at:root)}
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        try journal.store([ref])
        XCTAssertEqual(try journal.load(),[ref])
        XCTAssertThrowsError(try journal.store(["../../saved-draft.html"]))
        XCTAssertEqual(try journal.load(),[ref],"invalid references must not replace valid deferred cleanup state")
        try journal.store([])
        XCTAssertTrue(try journal.load().isEmpty)
    }

    func testPendingJournalRetryReclaimsOnlyRendererStagingAfterOwnedChildTimeout()throws{
        let manager=FileManager.default,base=manager.temporaryDirectory.appendingPathComponent("maviso-preview-owned-child-timeout-"+UUID().uuidString,isDirectory:true),documents=base.appendingPathComponent("Documents",isDirectory:true),previews=documents.appendingPathComponent("previews",isDirectory:true),ref="123e4567-e89b-12d3-a456-426614174014",root=previews.appendingPathComponent(ref,isDirectory:true),stagingName=".maviso-preview-"+UUID().uuidString,staging=root.appendingPathComponent(stagingName,isDirectory:true),ready=base.appendingPathComponent("child-ready"),saved=documents.appendingPathComponent("saved-draft.html"),unknown=root.appendingPathComponent("keep-me.txt"),journal=PreviewCleanupJournal(previewsDirectory:previews)
        try manager.createDirectory(at:root,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        try Data("saved draft".utf8).write(to:saved)
        defer{try? manager.removeItem(at:base)}

        let child=Process(),childExited=DispatchSemaphore(value:0)
        child.executableURL=URL(fileURLWithPath:"/usr/bin/python3")
        child.arguments=["-c","import pathlib,sys,time; root=pathlib.Path(sys.argv[1]); stage=root/sys.argv[2]; stage.mkdir(mode=0o700); (stage/'page-1.png').write_bytes(bytes([137,80,78])); pathlib.Path(sys.argv[3]).write_text('ready'); time.sleep(60)",root.path,stagingName,ready.path]
        child.terminationHandler={_ in childExited.signal()}
        try child.run()
        defer{if child.isRunning{child.terminate();if childExited.wait(timeout:.now()+1) == .timedOut && child.isRunning{_ = kill(child.processIdentifier,SIGKILL);_ = childExited.wait(timeout:.now()+1)}}}
        guard waitForFile(ready,ownedProcess:child,exitSignal:childExited,seconds:3) else{XCTFail("the synthetic renderer child did not create its private staging file before the deadline");return}
        guard child.isRunning else{XCTFail("the child should still be writing when its bounded timeout is simulated");return}
        let childPID=child.processIdentifier
        XCTAssertGreaterThan(childPID,0)
        XCTAssertEqual(kill(childPID,SIGKILL),0,"only the child process created by this test is terminated")
        XCTAssertEqual(childExited.wait(timeout:.now()+2),.success,"the owned renderer child must stop within the bounded wait")
        XCTAssertTrue(FileManager.default.fileExists(atPath:staging.appendingPathComponent("page-1.png").path))
        try Data("preserve this unknown leaf".utf8).write(to:unknown)
        try journal.store([ref])

        let blocked=try journal.retryPending(deadline:ProcessInfo.processInfo.systemUptime+2,remove:{try PreviewArtifactCleanup.remove(ref:$0,previewsDirectory:previews)})
        XCTAssertEqual(blocked.remaining,[ref],"an unknown child must keep the exact preview reference pending")
        XCTAssertEqual(blocked.failed,[ref])
        XCTAssertEqual(try Data(contentsOf:unknown),Data("preserve this unknown leaf".utf8))
        XCTAssertEqual(try Data(contentsOf:staging.appendingPathComponent("page-1.png")),Data([137,80,78]))
        XCTAssertEqual(try journal.load(),[ref])
        XCTAssertEqual(try Data(contentsOf:saved),Data("saved draft".utf8))

        try manager.removeItem(at:unknown)
        let recovered=try journal.retryPending(deadline:ProcessInfo.processInfo.systemUptime+2,remove:{try PreviewArtifactCleanup.remove(ref:$0,previewsDirectory:previews)})
        XCTAssertTrue(recovered.remaining.isEmpty)
        XCTAssertTrue(recovered.failed.isEmpty)
        XCTAssertTrue(try journal.load().isEmpty)
        XCTAssertFalse(manager.fileExists(atPath:root.path),"the retry should reclaim only the owned renderer staging tree")
        XCTAssertEqual(try Data(contentsOf:saved),Data("saved draft".utf8),"preview cleanup must leave the adjacent saved draft byte-identical")
    }

    private func waitForFile(_ url:URL,ownedProcess:Process,exitSignal:DispatchSemaphore,seconds:TimeInterval)->Bool{
        let deadline=ProcessInfo.processInfo.systemUptime+seconds
        while ProcessInfo.processInfo.systemUptime<deadline && ownedProcess.isRunning && !FileManager.default.fileExists(atPath:url.path){Thread.sleep(forTimeInterval:0.01)}
        if FileManager.default.fileExists(atPath:url.path){return true}
        if ownedProcess.isRunning{ownedProcess.terminate();if exitSignal.wait(timeout:.now()+1) == .timedOut && ownedProcess.isRunning{_ = kill(ownedProcess.processIdentifier,SIGKILL);_ = exitSignal.wait(timeout:.now()+1)}}
        return false
    }
}
