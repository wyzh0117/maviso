import XCTest
@testable import MavisoNative

final class WorkerConnectionTests:XCTestCase {
    @MainActor func testPrivateStdioRoundTripTypedFailureAndRestart()async throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true);defer{try? FileManager.default.removeItem(at:root)}
        let script=root.appendingPathComponent("worker.py")
        try """
        import sys,json
        for line in sys.stdin:
            r=json.loads(line)
            reply={'id':r['id'],'error':{'code':'resource_grant_required','message':'Select directory'}} if r['method']=='fail' else {'id':r['id'],'result':r['params']}
            print(json.dumps(reply),flush=True)
        """.write(to:script,atomically:true,encoding:.utf8)
        let worker=WorkerConnection();defer{worker.stop()}
        let python=URL(fileURLWithPath:"/usr/bin/python3")
        try worker.launch(node:python,script:script)
        let result=try await worker.request("echo",params:["text":"原生 stdio"],timeout:10) as? [String:String]
        XCTAssertEqual(result?["text"],"原生 stdio")
        do{_=try await worker.request("fail",params:[:],timeout:10);XCTFail("Expected typed worker error")}catch let error as WorkerFailure{XCTAssertEqual(error.code,"resource_grant_required")}
        worker.stop();try worker.launch(node:python,script:script)
        let again=try await worker.request("echo",params:["afterRestart":true],timeout:10) as? [String:Bool]
        XCTAssertEqual(again?["afterRestart"],true)
    }
}
