import XCTest
@testable import MavisoNative
final class WorkerRecoveryTests:XCTestCase {
    @MainActor private func fixture(_ root:URL,acceptancePolicy:[String:Any]?=nil)throws->NativeHostServices{
        let bundle=root.appendingPathComponent("Resources"),node=bundle.appendingPathComponent("Runtime/node/bin/node"),script=bundle.appendingPathComponent("Worker/worker.cjs")
        try FileManager.default.createDirectory(at:node.deletingLastPathComponent(),withIntermediateDirectories:true)
        try FileManager.default.createDirectory(at:script.deletingLastPathComponent(),withIntermediateDirectories:true)
        // macOS /usr/bin/python3 is a developer-tool launcher. Invoke that exact
        // executable, not a symlink named node whose argv[0] changes tool lookup.
        try "#!/bin/sh\nexec /usr/bin/python3 \"$@\"\n".write(to:node,atomically:true,encoding:.utf8)
        try FileManager.default.setAttributes([.posixPermissions:0o755],ofItemAtPath:node.path)
        try """
        import sys,json,os,uuid
        current=set()
        root=None
        for line in sys.stdin:
            r=json.loads(line);p=r['params'];m=r['method']
            try:
                if m=='initialize':root=p['dataRoot'];result={'recovery':[]}
                elif m=='document.new':
                    ref=str(uuid.uuid4());folder=os.path.join(root,ref)
                    os.makedirs(folder);open(os.path.join(folder,'recoverable'),'w').close()
                    current.add(ref);result={'documentRef':ref,'snapshot':{'version':1}}
                elif m=='document.recover':
                    ref=p['documentRef']
                    if not os.path.isfile(os.path.join(root,ref,'recoverable')):raise Exception('unknown or corrupt recovery')
                    current.add(ref);result={'documentRef':ref,'snapshot':{'version':1}}
                elif m=='document.root':
                    ref=p['documentRef']
                    if ref not in current:raise Exception('unopened document')
                    result={'root':os.path.join(root,ref)}
                elif m=='document.discardRecovery':
                    ref=p['documentRef'];os.remove(os.path.join(root,ref,'recoverable'));current.discard(ref);result={'discarded':True}
                elif m=='document.checkpoint':
                    if p['documentRef'] not in current:raise Exception('document unavailable after restart')
                    result={'version':p['snapshot']['version'],'text':p['snapshot']['text']}
                else:raise Exception('unknown')
                print(json.dumps({'id':r['id'],'result':result}),flush=True)
            except Exception as e:print(json.dumps({'id':r['id'],'error':{'code':'document_unavailable','message':str(e)}}),flush=True)
        """.write(to:script,atomically:true,encoding:.utf8)
        return try NativeHostServices(applicationRoot:root.appendingPathComponent("Private"),resourceRoot:bundle,acceptancePolicy:acceptancePolicy)
    }
    @MainActor private func create(_ host:NativeHostServices)async throws->String{let value=try await host.handle("document.new",params:[:]) as! [String:Any];return value["documentRef"] as! String}
    @MainActor private func checkpoint(_ host:NativeHostServices,_ ref:String)async throws->[String:Any]{try await host.handle("document.checkpoint",params:["documentRef":ref,"snapshot":["version":2,"text":"latest still in renderer"]]) as! [String:Any]}
    @MainActor func testNativeSessionRehydratesKnownDocumentBeforeRetryingLatestDraft()async throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer{try? FileManager.default.removeItem(at:root)}
        let host=try fixture(root);defer{host.worker.stop()}
        let ref=try await create(host);host.worker.stop()
        let saved=try await checkpoint(host,ref)
        XCTAssertEqual(saved["version"] as? Int,2);XCTAssertEqual(saved["text"] as? String,"latest still in renderer")
        host.worker.stop()
        do{_=try await checkpoint(host,"never-authorized");XCTFail("Unknown reference must not be rehydrated")}catch{}
    }
    @MainActor func testDiscardedDocumentIsForgottenBeforeNewDocumentWorkerRestart()async throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer{try? FileManager.default.removeItem(at:root)}
        let host=try fixture(root);defer{host.worker.stop()}
        let discarded=try await create(host)
        let media=root.appendingPathComponent("Private/Documents/"+discarded+"/image.png")
        try Data([1,2,3]).write(to:media)
        let mediaURL=URL(string:"maviso-file://"+discarded+"/image.png")!
        XCTAssertEqual(try host.assets.resolve(mediaURL),media)
        _=try await host.handle("document.discardRecovery",params:["documentRef":discarded])
        XCTAssertThrowsError(try host.assets.resolve(mediaURL),"Discard must revoke native resource access")
        do{_=try await checkpoint(host,discarded);XCTFail("Discarded document cannot recreate a recovery checkpoint")}catch{}
        do{_=try await host.handle("document.recover",params:["documentRef":discarded]);XCTFail("Discarded in-memory entry cannot be resurrected")}catch{}
        let active=try await create(host);host.worker.stop()
        let activeSaved=try await checkpoint(host,active);XCTAssertEqual(activeSaved["version"] as? Int,2)
    }
    @MainActor func testCorruptRetainedRecoveryDoesNotBrickOtherDocumentsButItsCheckpointFails()async throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer{try? FileManager.default.removeItem(at:root)}
        let host=try fixture(root);defer{host.worker.stop()}
        let corrupt=try await create(host),healthy=try await create(host)
        try FileManager.default.removeItem(at:root.appendingPathComponent("Private/Documents/"+corrupt+"/recoverable"))
        var failedRefs:[String]=[]
        host.onEvent={type,payload in if type=="document.recoveryFailed",let ref=payload["documentRef"] as? String{failedRefs.append(ref)}}
        host.worker.stop()
        let healthySaved=try await checkpoint(host,healthy);XCTAssertEqual(healthySaved["version"] as? Int,2)
        let fresh=try await create(host);XCTAssertNotEqual(fresh,corrupt)
        XCTAssertEqual(failedRefs,[corrupt])
        do{_=try await checkpoint(host,corrupt);XCTFail("An unavailable document cannot acknowledge a successful checkpoint")}catch{}
        XCTAssertTrue(host.worker.isRunning)
    }
    @MainActor func testPrivateAcceptanceNeverRestartsItsRequestBudgetAfterWorkerStop()async throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer{try? FileManager.default.removeItem(at:root)}
        let host=try fixture(root,acceptancePolicy:["maximumModelRequests":16,"allowedModelOrigin":"https://api.deepseek.com"]);defer{host.worker.stop()}
        _=try await create(host);host.worker.stop()
        let stopped=await host.worker.stopGracefully(timeout:2)
        XCTAssertTrue(stopped,"The test must confirm the child process exit before asserting the budget cannot restart")
        do{_=try await host.initialize();XCTFail("Even zero observed HTTP events cannot prove no in-flight paid request; never reset acceptance allowance")}catch{}
        XCTAssertFalse(host.worker.isRunning)
    }

}
