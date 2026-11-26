import XCTest
import Security
import Dispatch
@testable import MavisoNative

private final class InMemoryKeychainItemBackend:KeychainItemBackend,@unchecked Sendable {
    private var values:[String:Data]=[:]
    private let statusOnly:Bool
    init(statusOnly:Bool=false){self.statusOnly=statusOnly}
    var count:Int{values.count}
    private func itemKey(_ query:[String:Any])->String?{
        guard let service=query[kSecAttrService as String] as? String,let account=query[kSecAttrAccount as String] as? String else{return nil}
        return service+"\u{0}"+account
    }
    func copyMatching(_ query:[String:Any],result:UnsafeMutablePointer<CFTypeRef?>?)->OSStatus{
        if statusOnly {
            guard result==nil,Set(query.keys)==[kSecClass as String,kSecAttrService as String,kSecAttrAccount as String],
                  query[kSecClass as String] as? String==kSecClassGenericPassword as String,
                  query[kSecAttrService as String] as? String=="test.keychain-status",
                  let account=query[kSecAttrAccount as String] as? String,
                  account.hasSuffix("|https://example.invalid") else{return errSecParam}
            if account=="locked|https://example.invalid"{return errSecAuthFailed}
            return itemKey(query).flatMap{values[$0]} != nil ? errSecSuccess:errSecItemNotFound
        }
        guard let key=itemKey(query),let data=values[key] else{return errSecItemNotFound}
        result?.pointee=data as CFTypeRef;return errSecSuccess
    }
    func update(_ query:[String:Any],attributes:[String:Any])->OSStatus{
        guard let key=itemKey(query),values[key] != nil,let data=attributes[kSecValueData as String] as? Data else{return errSecItemNotFound}
        values[key]=data;return errSecSuccess
    }
    func add(_ query:[String:Any])->OSStatus{
        guard let key=itemKey(query),let data=query[kSecValueData as String] as? Data else{return errSecParam}
        guard values[key]==nil else{return errSecDuplicateItem}
        values[key]=data;return errSecSuccess
    }
    func delete(_ query:[String:Any])->OSStatus{
        guard let key=itemKey(query),values.removeValue(forKey:key) != nil else{return errSecItemNotFound}
        return errSecSuccess
    }
}

private final class BlockingKeychainItemBackend:KeychainItemBackend,@unchecked Sendable {
    private let lock=NSLock(),released=DispatchSemaphore(value:0)
    private var values:[String:Data]=[:],operations=0,active=0,maximumActive=0,blocked=false,blockedOnMain=false,blockNext:String?,failNextUpdate=false,failNextAdd=false
    private func synchronized<T>(_ body:()->T)->T{lock.lock();defer{lock.unlock()};return body()}
    private func itemKey(_ query:[String:Any])->String?{
        guard let service=query[kSecAttrService as String] as? String,let account=query[kSecAttrAccount as String] as? String else{return nil}
        return service+"\u{0}"+account
    }
    private func begin(_ operation:String){
        let shouldBlock=synchronized{operations+=1;active+=1;maximumActive=max(maximumActive,active);if blockNext==operation{blockNext=nil;blocked=true;blockedOnMain=Thread.isMainThread;return true};return false}
        if shouldBlock{released.wait();synchronized{blocked=false}}
    }
    private func end(){synchronized{active-=1}}
    func armBlock(_ operation:String){synchronized{blockNext=operation}}
    func failNextUpdateForTest(){synchronized{failNextUpdate=true}}
    func failNextAddForTest(){synchronized{failNextAdd=true}}
    func unblock(){released.signal()}
    func waitUntilBlocked(timeout:TimeInterval)async->Bool{
        let deadline=ProcessInfo.processInfo.systemUptime+timeout
        while !isBlocked && ProcessInfo.processInfo.systemUptime<deadline{try? await Task.sleep(nanoseconds:10_000_000)}
        return isBlocked
    }
    var operationCount:Int{synchronized{operations}}
    var maximumConcurrentOperations:Int{synchronized{maximumActive}}
    var isBlocked:Bool{synchronized{blocked}}
    var operationBlockedOnMainThread:Bool{synchronized{blockedOnMain}}
    func copyMatching(_ query:[String:Any],result:UnsafeMutablePointer<CFTypeRef?>?)->OSStatus{
        begin("copy");defer{end()}
        guard let key=itemKey(query),let data=synchronized({values[key]}) else{return errSecItemNotFound}
        result?.pointee=data as CFTypeRef;return errSecSuccess
    }
    func update(_ query:[String:Any],attributes:[String:Any])->OSStatus{
        begin("update");defer{end()}
        guard let key=itemKey(query),let data=attributes[kSecValueData as String] as? Data else{return errSecParam}
        let shouldFail=synchronized{guard values[key] != nil else{return false};guard failNextUpdate else{return false};failNextUpdate=false;return true}
        if shouldFail{return errSecIO}
        return synchronized{guard values[key] != nil else{return errSecItemNotFound};values[key]=data;return errSecSuccess}
    }
    func add(_ query:[String:Any])->OSStatus{
        begin("add");defer{end()}
        guard let key=itemKey(query),let data=query[kSecValueData as String] as? Data else{return errSecParam}
        return synchronized{
            if failNextAdd{failNextAdd=false;return errSecIO}
            guard values[key]==nil else{return errSecDuplicateItem}
            values[key]=data;return errSecSuccess
        }
    }
    func delete(_ query:[String:Any])->OSStatus{
        begin("delete");defer{end()}
        guard let key=itemKey(query) else{return errSecParam}
        return synchronized{guard values.removeValue(forKey:key) != nil else{return errSecItemNotFound};return errSecSuccess}
    }
}

final class ServiceSecurityTests:XCTestCase {
    @MainActor func testModelListChecksOnlyScopedCredentialPresence()async throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-keychain-status-"+UUID().uuidString,isDirectory:true)
        defer{try? FileManager.default.removeItem(at:root)}
        let store=try PublicModelStore(directory:root),origin="https://example.invalid"
        for id in ["present","missing","locked"] {
            try store.save(["id":id,"name":id,"provider":"openai-compatible","protocol":"openai","baseURL":origin+"/v1","model":"fixture","credentialOrigin":origin,"timeoutMs":1000,"maxOutputTokens":32],setDefault:false)
        }
        let backend=InMemoryKeychainItemBackend(statusOnly:true),vault=KeychainVault(service:"test.keychain-status",backend:backend)
        try await vault.set("synthetic-status-fixture",connectionID:"present",origin:origin)
        let host=try NativeHostServices(applicationRoot:root,resourceRoot:root.appendingPathComponent("Resources"),credentialStore:vault,credentialStorageDescription:"test store",credentialSaveAction:"test")
        defer{host.worker.stop()}
        let result=try await host.handle("models.list",params:[:]) as? [String:Any]
        XCTAssertEqual(result?["credentialStates"] as? [String:String],["present":"set","missing":"missing","locked":"unknown"])
    }

    func testCredentialStoreScopesSecretsByServiceAccountAndOrigin() async throws {
        let id="test-"+UUID().uuidString,origin="https://example.invalid",backend=InMemoryKeychainItemBackend(),vault=KeychainVault(service:"app.maviso.tests",backend:backend)
        let initiallyPresent=try await vault.has(connectionID:id,origin:origin)
        XCTAssertFalse(initiallyPresent)
        try await vault.set("public-test-sentinel-not-a-real-key",connectionID:id,origin:origin)
        XCTAssertEqual(backend.count,1)
        let hasStored=try await vault.has(connectionID:id,origin:origin),wrongOrigin=try await vault.read(connectionID:id,origin:"https://changed.invalid"),stored=try await vault.read(connectionID:id,origin:origin)
        XCTAssertTrue(hasStored);XCTAssertNil(wrongOrigin)
        XCTAssertEqual(stored,"public-test-sentinel-not-a-real-key")
        try await vault.delete(connectionID:id,origin:origin)
        let afterDelete=try await vault.has(connectionID:id,origin:origin)
        XCTAssertFalse(afterDelete)
        XCTAssertEqual(backend.count,0)
    }

    func testKeychainTimeoutReturnsControlWithoutResumingTwice()async{
        let backend=BlockingKeychainItemBackend()
        backend.armBlock("copy")
        let query:[String:Any]=[kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:"app.maviso.tests",kSecAttrAccount as String:"timeout|https://example.invalid"]
        let started=ContinuousClock.now
        do{
            _=try await KeychainOperationQueue.run({backend.copyMatching(query,result:nil)},timeout:0.05)
            XCTFail("A blocked Keychain read must time out")
        }catch{
            XCTAssertTrue(started.duration(to:.now) < .seconds(1))
            XCTAssertTrue(error.localizedDescription.contains("响应超时"))
        }
        backend.unblock()
        try? await Task.sleep(nanoseconds:100_000_000)
    }

    @MainActor func testBlockingKeychainWorkRunsOffMainSeriallyAndLeavesMainActorResponsive()async throws{
        let backend=BlockingKeychainItemBackend(),vault=KeychainVault(service:"app.maviso.tests",backend:backend),id="test-"+UUID().uuidString,origin="https://example.invalid"
        backend.armBlock("add")
        let mainActorRanDuringBlock=Task{@MainActor in
            guard await backend.waitUntilBlocked(timeout:2) else{return false}
            return backend.isBlocked
        }
        let safetyRelease=Task.detached{try? await Task.sleep(nanoseconds:4_000_000_000);backend.unblock()}
        let first=Task{@MainActor in try await vault.set("synthetic-first",connectionID:id,origin:origin)}
        let responsive=await mainActorRanDuringBlock.value
        var secondStarted=false
        let second=Task{@MainActor in secondStarted=true;try await vault.set("synthetic-second",connectionID:id,origin:origin)}
        for _ in 0..<100 where !secondStarted{await Task.yield()}
        let queuedOperations=backend.operationCount
        backend.unblock();try await first.value;try await second.value;safetyRelease.cancel()
        let final=try await vault.read(connectionID:id,origin:origin)
        XCTAssertTrue(responsive,"MainActor should continue while Security is blocked")
        XCTAssertFalse(backend.operationBlockedOnMainThread)
        XCTAssertEqual(queuedOperations,2,"the second write must wait behind the blocked add")
        XCTAssertEqual(backend.maximumConcurrentOperations,1)
        XCTAssertEqual(final,"synthetic-second")
    }

    @MainActor func testFailedModelConfigPersistenceRollsBackBeforeQueuedReaderAndClose()async throws{
        enum SyntheticPersistenceFailure:Error{case expected}
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-keychain-rollback-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700]);defer{try? FileManager.default.removeItem(at:root)}
        let backend=BlockingKeychainItemBackend(),vault=KeychainVault(service:"app.maviso.tests",backend:backend)
        let host=try NativeHostServices(applicationRoot:root.appendingPathComponent("Application"),resourceRoot:root.appendingPathComponent("Resources"),credentialStore:vault,credentialStorageDescription:"test store",credentialSaveAction:"test")
        defer{host.worker.stop()}
        let id="test-"+UUID().uuidString,origin="https://example.invalid"
        try await vault.set("synthetic-original",connectionID:id,origin:origin)
        backend.armBlock("update")
        let writer=Task{@MainActor in
            try await host.credentialOperations.perform(mutation:true){
                try await host.persistCredentialThenConfiguration("synthetic-replacement",connectionID:id,origin:origin){throw SyntheticPersistenceFailure.expected}
            }
        }
        let blocked=await backend.waitUntilBlocked(timeout:2)
        XCTAssertTrue(blocked)
        let reader=Task{@MainActor in try await host.credentialOperations.perform{try await vault.read(connectionID:id,origin:origin)}}
        for _ in 0..<100 where host.credentialOperations.queuedOperations==0{await Task.yield()}
        XCTAssertEqual(host.credentialOperations.queuedOperations,1)
        host.pauseCredentialMutationsForClose()
        let closeWait=Task{@MainActor in await host.waitForCredentialMutationsToFinish()}
        backend.unblock()
        do{try await writer.value;XCTFail("Synthetic config persistence must fail")}catch is SyntheticPersistenceFailure{}catch{XCTFail("Unexpected writer failure: \(error)")}
        await closeWait.value
        let readAfterRollback=try await reader.value
        XCTAssertEqual(readAfterRollback,"synthetic-original")
        XCTAssertFalse(host.hasActiveCredentialMutation)
        do{_ = try await host.credentialOperations.perform(mutation:true){true};XCTFail("Close gate must reject new credential writes")}catch{}
        host.resumeCredentialMutationsAfterCancelledClose()
        let resumed=try await host.credentialOperations.perform(mutation:true){true}
        XCTAssertTrue(resumed,"cancelled close must resume credential operations")
    }
    @MainActor func testCredentialSaveReportsKeychainRollbackFailureWithoutExposingValues()async throws{
        enum SyntheticPersistenceFailure:Error{case expected}
        let backend=BlockingKeychainItemBackend(),vault=KeychainVault(service:"app.maviso.tests",backend:backend)
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-keychain-rollback-failure-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700]);defer{try? FileManager.default.removeItem(at:root)}
        let host=try NativeHostServices(applicationRoot:root.appendingPathComponent("Application"),resourceRoot:root.appendingPathComponent("Resources"),credentialStore:vault,credentialStorageDescription:"test store",credentialSaveAction:"test")
        defer{host.worker.stop()}
        let id="test-"+UUID().uuidString,origin="https://example.invalid"
        try await vault.set("synthetic-original",connectionID:id,origin:origin)
        do{
            try await host.credentialOperations.perform(mutation:true){
                try await host.persistCredentialThenConfiguration("synthetic-replacement",connectionID:id,origin:origin,persist:{backend.failNextUpdateForTest();throw SyntheticPersistenceFailure.expected})
            }
            XCTFail("A failed credential rollback must fail the save")
        }catch let error as HostError{
            guard case let .unavailable(message)=error else{return XCTFail("Unexpected host error category")}
            XCTAssertEqual(message,"模型配置保存失败，且系统钥匙串回滚未完成；请重新检查模型连接和 API Key 后再试。")
            XCTAssertFalse(message.contains("synthetic"))
        }catch{XCTFail("Unexpected save failure: \(error)")}
        let remaining=try await vault.read(connectionID:id,origin:origin)
        XCTAssertTrue(remaining?.hasSuffix("replacement")==true,"The injected backend failure leaves the new synthetic value in place")
    }
    @MainActor func testDeletingConnectionRollsBackCredentialWhenConfigWriteFails() async throws {
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-delete-rollback-"+UUID().uuidString,isDirectory:true)
        let fileManager=FileManager.default
        defer{try? fileManager.removeItem(at:root)}
        let store=try PublicModelStore(directory:root)
        let origin="https://example.invalid"
        var target:[String:Any]=["id":"target","name":"Target","provider":"openai-compatible","protocol":"openai","baseURL":origin+"/v1","model":"fixture","credentialOrigin":origin,"timeoutMs":1000,"maxOutputTokens":32]
        try store.save(target,setDefault:true)
        target["id"]="control";target["name"]="Control"
        try store.save(target,setDefault:false)
        let backend=BlockingKeychainItemBackend()
        let vault=KeychainVault(service:"test.delete-transaction",backend:backend)
        try await vault.set("synthetic-target",connectionID:"target",origin:origin)
        try await vault.set("synthetic-control",connectionID:"control",origin:origin)
        let host=try NativeHostServices(applicationRoot:root,resourceRoot:root.appendingPathComponent("Resources"),credentialStore:vault,credentialStorageDescription:"test store",credentialSaveAction:"test")
        defer{host.worker.stop()}

        let configuration=root.appendingPathComponent("models.json")
        let backup=root.appendingPathComponent("original-models.json")
        let originalData=try Data(contentsOf:configuration)
        try fileManager.moveItem(at:configuration,to:backup)
        try fileManager.createDirectory(at:configuration,withIntermediateDirectories:false)
        backend.armBlock("delete")
        let deletion=Task{@MainActor in try await host.handle("models.delete",params:["connectionId":"target"])}
        guard await backend.waitUntilBlocked(timeout:2) else{
            backend.unblock();_ = try? await deletion.value
            return XCTFail("Expected the exact delete to reach the fake backend")
        }
        let read=Task{@MainActor in try await host.handle("models.list",params:[:]) as? [String:Any]}
        for _ in 0..<100 where host.credentialOperations.queuedOperations==0{await Task.yield()}
        XCTAssertEqual(host.credentialOperations.queuedOperations,1)
        backend.unblock()
        do{_ = try await deletion.value;XCTFail("Deletion must reject the blocked configuration rename")}
        catch{XCTAssertEqual((error as NSError).code,Int(EISDIR))}
        let afterFailure=try await read.value
        XCTAssertEqual(afterFailure?["defaultId"] as? String,"target")
        XCTAssertEqual(afterFailure?["credentialStates"] as? [String:String],["target":"set","control":"set"])
        let restoredTarget=try await vault.read(connectionID:"target",origin:origin)
        XCTAssertTrue(restoredTarget=="synthetic-target")
        XCTAssertEqual(try Data(contentsOf:backup),originalData)
        XCTAssertFalse(try fileManager.contentsOfDirectory(atPath:root.path).contains{$0.hasPrefix(".models-")})

        try fileManager.removeItem(at:configuration)
        try fileManager.moveItem(at:backup,to:configuration)
        let retried=try await host.handle("models.delete",params:["connectionId":"target"]) as? [String:Any]
        XCTAssertEqual(retried?["defaultId"] as? String,"control")
        XCTAssertEqual(retried?["credentialStates"] as? [String:String],["control":"set"])
        let remainingTarget=try await vault.has(connectionID:"target",origin:origin)
        let remainingControl=try await vault.read(connectionID:"control",origin:origin)
        XCTAssertFalse(remainingTarget)
        XCTAssertTrue(remainingControl=="synthetic-control")
        let persisted=try PublicModelStore(directory:root)
        XCTAssertEqual(persisted.defaultID,"control")
        XCTAssertThrowsError(try persisted.connection("target"))
    }

    @MainActor func testDeletingConnectionReportsFailedCredentialRollbackAndCanBeRetried() async throws {
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-delete-rollback-failure-"+UUID().uuidString,isDirectory:true)
        let fileManager=FileManager.default
        defer{try? fileManager.removeItem(at:root)}
        let origin="https://example.invalid",id="target"
        let config:[String:Any]=["id":id,"name":"Target","provider":"openai-compatible","protocol":"openai","baseURL":origin+"/v1","model":"fixture","credentialOrigin":origin,"timeoutMs":1000,"maxOutputTokens":32]
        try PublicModelStore(directory:root).save(config,setDefault:true)
        let backend=BlockingKeychainItemBackend()
        let vault=KeychainVault(service:"test.delete-transaction",backend:backend)
        try await vault.set("synthetic-target",connectionID:id,origin:origin)
        let host=try NativeHostServices(applicationRoot:root,resourceRoot:root.appendingPathComponent("Resources"),credentialStore:vault,credentialStorageDescription:"test store",credentialSaveAction:"test")
        defer{host.worker.stop()}

        let configuration=root.appendingPathComponent("models.json")
        let backup=root.appendingPathComponent("original-models.json")
        try fileManager.moveItem(at:configuration,to:backup)
        try fileManager.createDirectory(at:configuration,withIntermediateDirectories:false)
        backend.failNextAddForTest()
        do{
            _ = try await host.handle("models.delete",params:["connectionId":id])
            XCTFail("A failed rollback must fail the delete")
        }catch let error as HostError{
            guard case let .unavailable(message)=error else{return XCTFail("Unexpected host error category")}
            XCTAssertEqual(message,"模型配置删除失败，且系统钥匙串回滚未完成；请重新检查模型连接和 API Key 后再试。")
        }catch{XCTFail("Unexpected deletion failure: \(error)")}
        let afterFailure=try await host.handle("models.list",params:[:]) as? [String:Any]
        XCTAssertEqual(afterFailure?["defaultId"] as? String,id)
        XCTAssertEqual(afterFailure?["credentialStates"] as? [String:String],[id:"missing"])

        let operations=backend.operationCount
        do{_ = try await host.handle("models.delete",params:["connectionId":id]);XCTFail("Configuration should still refuse writing")}
        catch{XCTAssertEqual((error as NSError).code,Int(EISDIR))}
        XCTAssertEqual(backend.operationCount-operations,2,"no credential to restore after a failed configuration write")
        try fileManager.removeItem(at:configuration)
        try fileManager.moveItem(at:backup,to:configuration)
        let retried=try await host.handle("models.delete",params:["connectionId":id]) as? [String:Any]
        XCTAssertEqual(retried?["credentialStates"] as? [String:String],[:])
        XCTAssertNil(try PublicModelStore(directory:root).defaultID)
    }

    func testPublicModelStoreNeverWritesCredentialFields() throws {
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString);defer{try? FileManager.default.removeItem(at:root)}
        let store=try PublicModelStore(directory:root)
        let config:[String:Any]=["id":"a","name":"Test","provider":"openai-compatible","protocol":"openai","baseURL":"https://example.com/v1","model":"x","credentialOrigin":"https://example.com","timeoutMs":60000,"maxOutputTokens":4096]
        for (field,value) in [("temperature","bad" as Any),("thinking",true as Any)] { var bad=config;bad[field]=value;XCTAssertThrowsError(try ModelConfigurationPolicy.validate(bad)) }
        try store.save(config,setDefault:true);XCTAssertEqual(try PublicModelStore(directory:root).defaultID,"a")
        let modelFile=root.appendingPathComponent("models.json"),attributes=try FileManager.default.attributesOfItem(atPath:modelFile.path)
        XCTAssertEqual((attributes[.posixPermissions] as? NSNumber)?.intValue,0o600)
        var bad=config;bad["apiKey"]="should-not-persist";XCTAssertThrowsError(try store.save(bad,setDefault:false))
        let disk=try String(contentsOf:modelFile,encoding:.utf8);XCTAssertFalse(disk.contains("should-not-persist"))
    }

    @MainActor func testBoundCapabilityResultIsDurableAndCannotReturnAfterConnectionChanges() async throws {
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("maviso-capabilities-"+UUID().uuidString,isDirectory:true)
        let files=FileManager.default
        defer{try? files.removeItem(at:root)}
        let resources=root.appendingPathComponent("Resources"),profile=root.appendingPathComponent("Profile")
        let node=resources.appendingPathComponent("Runtime/node/bin/node"),script=resources.appendingPathComponent("Worker/worker.cjs")
        try files.createDirectory(at:node.deletingLastPathComponent(),withIntermediateDirectories:true)
        try files.createDirectory(at:script.deletingLastPathComponent(),withIntermediateDirectories:true)
        try "#!/bin/sh\nexec /usr/bin/python3 \"$@\"\n".write(to:node,atomically:true,encoding:.utf8)
        try files.setAttributes([.posixPermissions:0o755],ofItemAtPath:node.path)
        try """
        import sys,json,uuid,pathlib
        jobs={}
        pruning=pathlib.Path(__file__).with_name('prune-next-lookup')
        def send(value): print(json.dumps(value),flush=True)
        for line in sys.stdin:
            request=json.loads(line);p=request['params'];method=request['method']
            if method=='initialize': result={'recovery':[]}
            elif method=='tasks.start':
                assert p['kind']=='model.check' and p['credential']=='synthetic-local-value'
                assert p['input']['connectionId']==p['connection']['id'] and p.get('documentRef') is None
                job=str(uuid.uuid4()); report={'model':p['connection']['model'],'checkedAt':'2026-11-19T03:00:00.000Z'}
                for k,v in zip(['authentication','text','image','structuredOutput'],['verified','verified','unsupported','failed']):
                    report[k]={'status':v,'detail':'untrusted-result-sentinel'}
                report['apiKey']='untrusted-result-sentinel'
                jobs[job]={'jobId':job,'kind':'model.check','status':'succeeded','result':report}
                send({'type':'job.updated','payload':jobs[job]})
                result={'jobId':job,'kind':'model.check','status':'queued'}
            elif method=='tasks.get':
                if pruning.exists():
                    pruning.unlink(); del jobs[p['jobId']]
                    send({'id':request['id'],'error':{'code':'task_failed','message':'synthetic old job was pruned'}})
                    continue
                result=jobs[p['jobId']]
            else: raise AssertionError(method)
            send({'id':request['id'],'result':result})
        """.write(to:script,atomically:true,encoding:.utf8)
        let id="synthetic",origin="https://example.invalid",config:[String:Any]=["id":id,"name":"Test","provider":"openai-compatible","protocol":"openai","baseURL":origin+"/v1","model":"first","credentialOrigin":origin,"timeoutMs":1000,"maxOutputTokens":96]
        try PublicModelStore(directory:profile).save(config,setDefault:true)
        let backend=BlockingKeychainItemBackend(),vault=KeychainVault(service:"test.model-capabilities",backend:backend)
        try await vault.set("synthetic-local-value",connectionID:id,origin:origin)
        let host=try NativeHostServices(applicationRoot:profile,resourceRoot:resources,credentialStore:vault,credentialStorageDescription:"test store",credentialSaveAction:"test")
        defer{host.worker.stop()}
        var earlyTerminal=false
        host.onEvent={type,record in if type=="job.updated" && record["status"] as? String=="succeeded"{earlyTerminal=true}}
        func begin()async throws->String{
            let value=try await host.handle("tasks.start",params:["kind":"model.check","input":["connectionId":id]]) as? [String:Any]
            return try XCTUnwrap(value?["jobId"] as? String)
        }
        func finish(_ job:String)async throws{
            _=try await host.handle("tasks.get",params:["jobId":job,"result":["model":"forged-renderer-result"]])
        }
        func persisted()throws->[String:Any]?{try PublicModelStore(directory:profile).capabilityReports[id]}
        let first=try await begin()
        XCTAssertTrue(earlyTerminal)
        XCTAssertNil(try persisted(),"A job callback is not a stored report until the trusted terminal lookup")
        try await finish(first)
        let firstReport=try XCTUnwrap(persisted())
        XCTAssertEqual(firstReport["model"] as? String,"first")
        XCTAssertEqual(firstReport["checkedAt"] as? String,"2026-11-19T03:00:00.000Z")
        XCTAssertEqual(firstReport["image"] as? [String:String],["status":"unsupported"])
        let state=try await host.handle("models.list",params:[:]) as? [String:Any]
        XCTAssertEqual((state?["capabilityReports"] as? [String:[String:Any]])?[id]?["model"] as? String,"first")
        let contents=try String(contentsOf:profile.appendingPathComponent("models.json"),encoding:.utf8)
        for sentinel in ["untrusted-result-sentinel","synthetic-local-value","forged-renderer-result"]{XCTAssertFalse(contents.contains(sentinel))}

        var renamed=config;renamed["name"]="Renamed"
        _=try await host.handle("models.save",params:["connection":renamed,"setDefault":true])
        XCTAssertEqual(try persisted()?["model"] as? String,"first","The label does not change capability identity")
        let pruned=try await begin()
        try Data().write(to:script.deletingLastPathComponent().appendingPathComponent("prune-next-lookup"))
        let old=try await begin()
        XCTAssertNotEqual(old,pruned,"An explicit retry after an old JobManager record was evicted starts a new check")
        var updated=renamed;updated["model"]="second"
        _=try await host.handle("models.save",params:["connection":updated])
        try await finish(old)
        XCTAssertNil(try persisted(),"A terminal old job cannot revive a changed model's verification")
        let current=try await begin()
        try await finish(current)
        XCTAssertEqual(try persisted()?["model"] as? String,"second")
        _=try await host.handle("models.credential",params:["connectionId":id,"action":"delete"])
        try await finish(current)
        XCTAssertNil(try persisted(),"Removing the credential clears its public report")
    }

}
