import Foundation
import Security
import Darwin
@testable import MavisoNative

/// Test-target only. A new random service and a single exact account, never a user-wide query.
final class FormalKeychainScope:KeychainItemBackend,@unchecked Sendable {
 let directory:URL,service:String,nonce:String,origin:String
 private let stateLock=NSLock()
 private var state=State()
 private struct State {
  var account:String?,owned=false,created=false,collision=false
  var reads=0,updates=0,successfulUpdates=0,failedUpdates=0,lastStatus:OSStatus=0,lastOperation="none"
  var failUpdateForFixture=false,failOwnedClaimForFixture=false
 }
 private func synchronized<T>(_ body:(inout State)->T)->T{stateLock.lock();defer{stateLock.unlock()};return body(&state)}
 private(set) var account:String?{get{synchronized{$0.account}}set{synchronized{$0.account=newValue}}}
 private(set) var owned:Bool{get{synchronized{$0.owned}}set{synchronized{$0.owned=newValue}}}
 private(set) var created:Bool{get{synchronized{$0.created}}set{synchronized{$0.created=newValue}}}
 private(set) var collision:Bool{get{synchronized{$0.collision}}set{synchronized{$0.collision=newValue}}}
 private(set) var reads:Int{get{synchronized{$0.reads}}set{synchronized{$0.reads=newValue}}}
 private(set) var updates:Int{get{synchronized{$0.updates}}set{synchronized{$0.updates=newValue}}}
 private(set) var successfulUpdates:Int{get{synchronized{$0.successfulUpdates}}set{synchronized{$0.successfulUpdates=newValue}}}
 private(set) var failedUpdates:Int{get{synchronized{$0.failedUpdates}}set{synchronized{$0.failedUpdates=newValue}}}
 private(set) var lastStatus:OSStatus{get{synchronized{$0.lastStatus}}set{synchronized{$0.lastStatus=newValue}}}
 private(set) var lastOperation:String{get{synchronized{$0.lastOperation}}set{synchronized{$0.lastOperation=newValue}}}
 var failUpdateForFixture:Bool{get{synchronized{$0.failUpdateForFixture}}set{synchronized{$0.failUpdateForFixture=newValue}}}
 var failOwnedClaimForFixture:Bool{get{synchronized{$0.failOwnedClaimForFixture}}set{synchronized{$0.failOwnedClaimForFixture=newValue}}}
 lazy var vault=KeychainVault(service:service,backend:self)
 static func create(directory:URL,origin:String)throws->FormalKeychainScope{
  guard let url=URL(string:origin),url.scheme=="https",url.user==nil,url.password==nil,url.query==nil,url.fragment==nil,["","/"].contains(url.path),url.host != nil,"https://"+(url.host ?? "")+(url.port.map{":\($0)"} ?? "")==origin else{throw HostError.denied("Invalid dedicated test origin")}
  let file=directory.appendingPathComponent("scope.json")
  if !FileManager.default.fileExists(atPath:file.path){
   let service="app.maviso.formal."+UUID().uuidString.lowercased(),nonce=UUID().uuidString
   let data=try JSONSerialization.data(withJSONObject:["service":service,"nonce":nonce,"origin":origin],options:[.sortedKeys])
   try data.write(to:file,options:.atomic)
  }
  return try FormalKeychainScope(directory:directory)
 }
 init(directory:URL)throws{
  self.directory=directory
  let data=try Data(contentsOf:directory.appendingPathComponent("scope.json"))
  guard let value=try JSONSerialization.jsonObject(with:data) as? [String:String],let service=value["service"],service.hasPrefix("app.maviso.formal."),UUID(uuidString:String(service.dropFirst("app.maviso.formal.".count))) != nil,let nonce=value["nonce"],UUID(uuidString:nonce) != nil,let origin=value["origin"],let url=URL(string:origin),url.scheme=="https",url.user==nil,url.password==nil,url.query==nil,url.fragment==nil,["","/"].contains(url.path),url.host != nil,"https://"+(url.host ?? "")+(url.port.map{":\($0)"} ?? "")==origin else{throw HostError.denied("Invalid dedicated test identity")}
  self.service=service;self.nonce=nonce;self.origin=origin
 }
 private func valid(_ query:[String:Any])->String?{
  guard query[kSecAttrService as String] as? String==service,let key=query[kSecAttrAccount as String] as? String else{return nil}
  let parts=key.components(separatedBy:"|")
  guard parts.count==2,UUID(uuidString:parts[0]) != nil,parts[1]==origin,account==nil || account==key else{return nil};return key
 }
 private func claim(_ phase:String)throws{
  if phase=="owned" && failOwnedClaimForFixture{throw HostError.unavailable("Injected ownership record failure")}
  let value:[String:Any]=["service":service,"nonce":nonce,"account":account ?? "","phase":phase]
  try JSONSerialization.data(withJSONObject:value,options:[.sortedKeys]).write(to:directory.appendingPathComponent("keychain-owner.json"),options:.atomic)
 }
 func copyMatching(_ query:[String:Any],result:UnsafeMutablePointer<CFTypeRef?>?)->OSStatus{
  guard valid(query) != nil,owned else{return errSecItemNotFound}
  if result != nil && query[kSecReturnData as String] as? Bool==true{reads+=1}
  var guarded=query;guarded[kSecAttrGeneric as String]=Data(nonce.utf8);return SecItemCopyMatching(guarded as CFDictionary,result)
 }
 func update(_ query:[String:Any],attributes:[String:Any])->OSStatus{
  guard valid(query) != nil else{return errSecParam};guard owned else{return errSecItemNotFound}
  updates+=1;var guarded=query;guarded[kSecAttrGeneric as String]=Data(nonce.utf8)
  let status=failUpdateForFixture ? errSecIO:SecItemUpdate(guarded as CFDictionary,attributes as CFDictionary)
  if status==errSecSuccess{successfulUpdates+=1}else{failedUpdates+=1};return status
 }
 func add(_ query:[String:Any])->OSStatus{
  guard let key=valid(query),!owned,!collision else{return errSecParam};account=key
  do{try claim("attempting")}catch{return errSecIO}
  var value=query;value[kSecAttrGeneric as String]=Data(nonce.utf8)
  // SecItemAdd is atomic and refuses any collision; update-first never reaches system storage before ownership.
  let status=SecItemAdd(value as CFDictionary,nil);lastStatus=status;lastOperation="add"
  if status==errSecSuccess{
   owned=true;created=true
   do{try claim("owned")}catch{
    let q:[String:Any]=[kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:service,kSecAttrAccount as String:key]
    let cleanupStatus=delete(q);lastStatus=cleanupStatus;lastOperation="ownership-record-rollback"
    return errSecIO
   }
  }
  else if status==errSecDuplicateItem{collision=true;try? claim("collision_refused")}
  return status
 }
 func delete(_ query:[String:Any])->OSStatus{
  guard valid(query) != nil else{return errSecParam};guard owned else{return errSecItemNotFound}
  var guarded=query;guarded[kSecAttrGeneric as String]=Data(nonce.utf8);let status=SecItemDelete(guarded as CFDictionary)
  if status==errSecSuccess || status==errSecItemNotFound{owned=false;try? claim("deleted")};return status
 }
 @discardableResult func cleanup()async->Bool{
  (try? await KeychainOperationQueue.run{self.cleanupOnQueue()}) ?? false
 }
 private func cleanupOnQueue()->Bool{
  guard !collision else{return false}
  if owned,let account{
   let query:[String:Any]=[kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:service,kSecAttrAccount as String:account]
   guard [errSecSuccess,errSecItemNotFound].contains(delete(query)) else{return false}
  }
  guard created,let account else{return !owned}
  let query:[String:Any]=[kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:service,kSecAttrAccount as String:account,kSecReturnAttributes as String:true,kSecMatchLimit as String:kSecMatchLimitOne]
  var result:CFTypeRef?
  if SecItemCopyMatching(query as CFDictionary,&result)==errSecItemNotFound{return true}
  guard let attributes=result as? [String:Any],(attributes[kSecAttrGeneric as String] as? Data)==Data(nonce.utf8) else{return false}
  return [errSecSuccess,errSecItemNotFound].contains(delete([kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:service,kSecAttrAccount as String:account]))
 }
 /// A pre-add ownership claim identifies the exact scoped item even if the process dies before recording success.
 static func cleanupRecorded(directory:URL)async throws->Bool{
  let scope=try FormalKeychainScope(directory:directory),file=directory.appendingPathComponent("keychain-owner.json")
  guard FileManager.default.fileExists(atPath:file.path) else{return true}
  guard let claim=try JSONSerialization.jsonObject(with:Data(contentsOf:file)) as? [String:String],claim["service"]==scope.service,claim["nonce"]==scope.nonce,let account=claim["account"],UUID(uuidString:account.components(separatedBy:"|").first ?? "") != nil,account.hasSuffix("|"+scope.origin) else{return false}
  guard ["attempting","owned","deleted"].contains(claim["phase"] ?? "") else{return false}
  scope.account=account;scope.created=true;scope.owned=claim["phase"] != "deleted"
  return await scope.cleanup()
 }
}

func runFormalKeychainFixture(directory:URL,scenario:String,payload:String?=nil)async->Int32{
 var result:[String:Any]=["kind":"offline-keychain-fixture","scenario":scenario,"realAPIRequests":0,"passed":false]
 var scope:FormalKeychainScope?,injected=false,cleanupExpected=true
 do{
  if scenario=="cleanup"{let clean=try await FormalKeychainScope.cleanupRecorded(directory:directory);result["cleanupConfirmed"]=clean;result["passed"]=clean}
  else if scenario=="attempting-cleanup"{
   let active=try FormalKeychainScope.create(directory:directory,origin:"https://api.deepseek.com");scope=active
   let id=UUID().uuidString.lowercased(),origin="https://api.deepseek.com",fake="MAVISO_INVALID_OFFLINE_ONLY_"+UUID().uuidString
   try await active.vault.set(fake,connectionID:id,origin:origin)
   guard let account=active.account else{throw HostError.invalid("Missing scoped Keychain account")}
   let file=directory.appendingPathComponent("keychain-owner.json")
   var claim=try JSONSerialization.jsonObject(with:Data(contentsOf:file)) as! [String:String]
   claim["phase"]="attempting";try JSONSerialization.data(withJSONObject:claim,options:[.sortedKeys]).write(to:file,options:.atomic)
   let clean=try await FormalKeychainScope.cleanupRecorded(directory:directory),absent=try await !active.vault.has(connectionID:id,origin:origin)
   result["cleanupConfirmed"]=clean;result["itemAbsent"]=absent;result["passed"]=clean&&absent
  }
  else if scenario=="collision-cleanup-refused"{
   let active=try FormalKeychainScope.create(directory:directory,origin:"https://api.deepseek.com"),file=directory.appendingPathComponent("keychain-owner.json")
   let claim=["service":active.service,"account":UUID().uuidString.lowercased()+"|https://api.deepseek.com","nonce":active.nonce,"origin":"https://api.deepseek.com","phase":"collision_refused"]
   try JSONSerialization.data(withJSONObject:claim,options:[.sortedKeys]).write(to:file,options:.atomic)
   let clean=try await FormalKeychainScope.cleanupRecorded(directory:directory);result["cleanupConfirmed"]=clean;result["passed"] = !clean;cleanupExpected=false
  }
  else{
   let active=try FormalKeychainScope.create(directory:directory,origin:"https://api.deepseek.com");scope=active;active.failOwnedClaimForFixture=scenario=="owner-record-failure"
   let id=UUID().uuidString.lowercased(),origin="https://api.deepseek.com",fake=payload ?? "MAVISO_INVALID_OFFLINE_ONLY_"+UUID().uuidString
   try await active.vault.set(fake,connectionID:id,origin:origin)
   guard try await active.vault.read(connectionID:id,origin:origin)==fake else{throw HostError.denied("Synthetic scoped read failed")}
   try await active.vault.set(fake+"_updated",connectionID:id,origin:origin)
   guard try await active.vault.read(connectionID:id,origin:origin)==fake+"_updated" else{throw HostError.denied("Synthetic scoped update failed")}
   result["created"]=active.created;result["readAndUpdated"]=true
   if ["cancel","error","authentication401","balance402"].contains(scenario){injected=true;throw HostError.unavailable("Injected offline branch")}
   if scenario=="timeout"{print("FORMAL_FIXTURE_OWNED");fflush(stdout);sleep(30)}
   result["passed"]=true
  }
 }catch{if scenario=="owner-record-failure",let scope,scope.created,!scope.owned,scope.lastOperation=="ownership-record-rollback"{injected=true};result["expectedInjectedBranch"]=injected;result["failure"]=String(describing:error);result["passed"]=result["expectedInjectedBranch"] as? Bool==true}
 let clean=await scope?.cleanup() ?? result["cleanupConfirmed"] as? Bool ?? false
 result["cleanupConfirmed"]=clean;result["lastSystemStatus"]=scope?.lastStatus ?? 0;result["lastOperation"]=scope?.lastOperation ?? "none";if !clean&&cleanupExpected{result["passed"]=false}
 if let data=try? JSONSerialization.data(withJSONObject:result,options:[.sortedKeys]),let text=String(data:data,encoding:.utf8){print(text)}
 return result["passed"] as? Bool==true ? 0:1
}

private final class FormalFixtureExitCode:@unchecked Sendable {
 private let lock=NSLock();private var value:Int32?
 func store(_ value:Int32){lock.lock();self.value=value;lock.unlock()}
 func load()->Int32{lock.lock();defer{lock.unlock()};return value ?? 1}
}
func runFormalKeychainFixtureBlocking(directory:URL,scenario:String,payload:String?=nil)->Int32{
 let code=FormalFixtureExitCode(),finished=DispatchSemaphore(value:0)
 Task.detached{code.store(await runFormalKeychainFixture(directory:directory,scenario:scenario,payload:payload));finished.signal()}
 finished.wait();return code.load()
}
