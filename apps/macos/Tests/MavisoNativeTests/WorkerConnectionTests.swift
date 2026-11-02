import XCTest
@testable import MavisoNative

final class WorkerConnectionTests:XCTestCase {
    @MainActor func testWorkerReceivesExplicitIsolatedHomeAndTemporaryDirectory()async throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-worker-env-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true);defer{try? FileManager.default.removeItem(at:root)}
        let home=root.appendingPathComponent("home",isDirectory:true),temporary=root.appendingPathComponent("tmp",isDirectory:true)
        try FileManager.default.createDirectory(at:home,withIntermediateDirectories:true);try FileManager.default.createDirectory(at:temporary,withIntermediateDirectories:true)
        let script=root.appendingPathComponent("worker.py")
        try """
        import sys,json,os
        for line in sys.stdin:
            r=json.loads(line)
            print(json.dumps({'id':r['id'],'result':{'home':os.environ.get('HOME'),'fixed':os.environ.get('CFFIXED_USER_HOME'),'tmp':os.environ.get('TMPDIR')}}),flush=True)
        """.write(to:script,atomically:true,encoding:.utf8)
        let worker=WorkerConnection(childEnvironment:["HOME":home.path,"CFFIXED_USER_HOME":home.path,"TMPDIR":temporary.path]);defer{worker.stop()}
        try worker.launch(node:URL(fileURLWithPath:"/usr/bin/python3"),script:script)
        let result=try await worker.request("env",params:[:]) as? [String:String]
        XCTAssertEqual(result?["home"],home.path);XCTAssertEqual(result?["fixed"],home.path);XCTAssertEqual(result?["tmp"],temporary.path)
    }

    @MainActor func testGracefulShutdownWaitsForOwnedWorkerExit()async throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-worker-stop-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true);defer{try? FileManager.default.removeItem(at:root)}
        let script=root.appendingPathComponent("worker.py")
        try """
        import sys,json
        for line in sys.stdin:
            r=json.loads(line)
            print(json.dumps({'id':r['id'],'result':{'stopped':True}}),flush=True)
            if r['method']=='shutdown': break
        """.write(to:script,atomically:true,encoding:.utf8)
        let worker=WorkerConnection();try worker.launch(node:URL(fileURLWithPath:"/usr/bin/python3"),script:script)
        let stopped=await worker.stopGracefully(timeout:2)
        XCTAssertTrue(stopped)
        XCTAssertFalse(worker.isRunning)
    }

    @MainActor func testLastWindowCloseThenTerminationWaitsForSlowWorkerExit()async throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-worker-last-window-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        let ready=root.appendingPathComponent("ready")
        let exited=root.appendingPathComponent("exited")
        defer{try? FileManager.default.removeItem(at:root)}
        let script=root.appendingPathComponent("worker.py")
        try """
        import json,os,signal,sys,time
        ready=\(ready.path.debugDescription)
        exited=\(exited.path.debugDescription)
        def on_term(signum,frame):
            time.sleep(0.45)
            with open(exited,'w') as f: f.write('exited')
            raise SystemExit(0)
        signal.signal(signal.SIGTERM,on_term)
        with open(ready,'w') as f: f.write('ready')
        for line in sys.stdin:
            request=json.loads(line)
            print(json.dumps({'id':request['id'],'result':{'ok':True}}),flush=True)
        """.write(to:script,atomically:true,encoding:.utf8)
        let worker=WorkerConnection()
        try worker.launch(node:URL(fileURLWithPath:"/usr/bin/python3"),script:script)
        let readyDeadline=ProcessInfo.processInfo.systemUptime+3
        while !FileManager.default.fileExists(atPath:ready.path) && ProcessInfo.processInfo.systemUptime<readyDeadline{
            try await Task.sleep(nanoseconds:20_000_000)
        }
        XCTAssertTrue(FileManager.default.fileExists(atPath:ready.path),"Synthetic worker must be ready before the window-close stop begins")

        // Mirrors windowWillClose → shutdown() → worker.stop(), followed by
        // applicationShouldTerminate → stopGracefully().
        worker.stop()
        XCTAssertTrue(worker.isRunning,"stop() must retain the child while termination is still in progress")
        let stopped=await worker.stopGracefully(timeout:2)
        let exitedWhenStopWasConfirmed=FileManager.default.fileExists(atPath:exited.path)
        XCTAssertTrue(stopped)
        XCTAssertTrue(exitedWhenStopWasConfirmed,"Termination must not be accepted merely because window shutdown discarded the Process reference")
        for _ in 0..<80 where !FileManager.default.fileExists(atPath:exited.path){
            try? await Task.sleep(nanoseconds:25_000_000)
        }
    }

    @MainActor func testPrivateStdioRoundTripTypedFailureAndRestart()async throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true);defer{try? FileManager.default.removeItem(at:root)}
        let script=root.appendingPathComponent("worker.py")
        try """
        import sys,json
        for line in sys.stdin:
            r=json.loads(line)
            if r['method']=='progress': print(json.dumps({'type':'document.progress','payload':{'requestId':'fixture-request','stage':'parsing'}}),flush=True)
            reply={'id':r['id'],'error':{'code':'resource_grant_required','message':'Select directory'}} if r['method']=='fail' else {'id':r['id'],'result':r['params']}
            print(json.dumps(reply),flush=True)
        """.write(to:script,atomically:true,encoding:.utf8)
        let worker=WorkerConnection();defer{worker.stop()};var events:[(String,[String:Any])]=[];worker.onEvent={type,payload in events.append((type,payload))}
        let python=URL(fileURLWithPath:"/usr/bin/python3")
        try worker.launch(node:python,script:script)
        let firstGeneration=try XCTUnwrap(worker.processGeneration)
        let result=try await worker.request("echo",params:["text":"原生 stdio"],timeout:10) as? [String:String]
        XCTAssertEqual(result?["text"],"原生 stdio")
        _=try await worker.request("progress",params:[:],timeout:10)
        XCTAssertEqual(events.count,1);XCTAssertEqual(events.first?.0,"document.progress");XCTAssertEqual(events.first?.1["requestId"] as? String,"fixture-request")
        do{_=try await worker.request("fail",params:[:],timeout:10);XCTFail("Expected typed worker error")}catch let error as WorkerFailure{XCTAssertEqual(error.code,"resource_grant_required")}
        worker.stop();XCTAssertNil(worker.processGeneration)
        let previousWorkerStopped=await worker.stopGracefully(timeout:2)
        XCTAssertTrue(previousWorkerStopped,"A restarted worker must not overlap a process that has not exited")
        try worker.launch(node:python,script:script)
        XCTAssertNotEqual(worker.processGeneration,firstGeneration,"a restarted worker must receive a new lease generation")
        let again=try await worker.request("echo",params:["afterRestart":true],timeout:10) as? [String:Bool]
        XCTAssertEqual(again?["afterRestart"],true)
    }
}
