import XCTest
@testable import MavisoNative
final class WorkerRecoveryTests:XCTestCase {
    @MainActor func testNativeSessionRehydratesKnownDocumentBeforeRetryingLatestDraft()async throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer{try? FileManager.default.removeItem(at:root)}
        let bundle=root.appendingPathComponent("Resources"),node=bundle.appendingPathComponent("Runtime/node/bin/node"),script=bundle.appendingPathComponent("Worker/worker.cjs")
        try FileManager.default.createDirectory(at:node.deletingLastPathComponent(),withIntermediateDirectories:true)
        try FileManager.default.createDirectory(at:script.deletingLastPathComponent(),withIntermediateDirectories:true)
        try FileManager.default.createSymbolicLink(at:node,withDestinationURL:URL(fileURLWithPath:"/usr/bin/python3"))
        try """
        import sys,json,os
        ref='00000000-0000-4000-8000-000000000001'
        current=set()
        root=None
        for line in sys.stdin:
            r=json.loads(line);p=r['params'];m=r['method']
            try:
                if m=='initialize':root=p['dataRoot'];result={'recovery':[]}
                elif m=='document.new':
                    os.makedirs(os.path.join(root,ref),exist_ok=True);current.add(ref);result={'documentRef':ref,'snapshot':{'version':1}}
                elif m=='document.recover':
                    if p['documentRef']!=ref or not os.path.isdir(os.path.join(root,ref)):raise Exception('unknown recovery')
                    current.add(ref);result={'documentRef':ref,'snapshot':{'version':1}}
                elif m=='document.root':result={'root':os.path.join(root,ref)}
                elif m=='document.checkpoint':
                    if p['documentRef'] not in current:raise Exception('document unavailable after restart')
                    result={'version':p['snapshot']['version'],'text':p['snapshot']['text']}
                else:raise Exception('unknown')
                print(json.dumps({'id':r['id'],'result':result}),flush=True)
            except Exception as e:print(json.dumps({'id':r['id'],'error':{'code':'document_unavailable','message':str(e)}}),flush=True)
        """.write(to:script,atomically:true,encoding:.utf8)
        let host=try NativeHostServices(applicationRoot:root.appendingPathComponent("Private"),resourceRoot:bundle)
        defer{host.worker.stop()}
        let created=try await host.handle("document.new",params:[:]) as! [String:Any],ref=created["documentRef"] as! String
        host.worker.stop()
        let saved=try await host.handle("document.checkpoint",params:["documentRef":ref,"snapshot":["version":2,"text":"latest still in renderer"]]) as! [String:Any]
        XCTAssertEqual(saved["version"] as? Int,2);XCTAssertEqual(saved["text"] as? String,"latest still in renderer")
        host.worker.stop()
        do{_=try await host.handle("document.checkpoint",params:["documentRef":"never-authorized","snapshot":["version":1,"text":"no"]]);XCTFail("Unknown reference must not be rehydrated")}catch{}
    }
}
