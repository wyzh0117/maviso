import Foundation
import Security
import Darwin
@testable import MavisoNative

/// Test-target only. A new random service and a single exact account, never a user-wide query.
final class FormalKeychainScope:KeychainItemBackend {
 let directory:URL,service:String,nonce:String
 private(set) var account:String?,owned=false,created=false,collision=false
 private(set) var reads=0,updates=0,successfulUpdates=0,failedUpdates=0,lastStatus:OSStatus=0
 var failUpdateForFixture=false
 private(set) var lastOperation="none"
 var failOwnedClaimForFixture=false
 lazy var vault=KeychainVault(service:service,backend:self)
 init(directory:URL)throws{
  self.directory=directory
  let data=try Data(contentsOf:directory.appendingPathComponent("scope.json"))
  guard let value=try JSONSerialization.jsonObject(with:data) as? [String:String],let service=value["service"],service.hasPrefix("app.maviso.formal."),UUID(uuidString:String(service.dropFirst("app.maviso.formal.".count))) != nil,let nonce=value["nonce"],UUID(uuidString:nonce) != nil else{throw HostError.denied("Invalid dedicated test identity")}
  self.service=service;self.nonce=nonce
 }
 private func valid(_ query:[String:Any])->String?{
  guard query[kSecAttrService as String] as? String==service,let key=query[kSecAttrAccount as String] as? String else{return nil}
  let parts=key.components(separatedBy:"|")
  guard parts.count==2,UUID(uuidString:parts[0]) != nil,parts[1]=="https://api.deepseek.com",account==nil || account==key else{return nil};return key
 }
 private func claim(_ phase:String)throws{
  if phase=="owned" && failOwnedClaimForFixture{throw HostError.unavailable("Injected ownership record failure")}
  let value:[String:Any]=["service":service,"nonce":nonce,"account":account ?? "","phase":phase]
  try JSONSerialization.data(withJSONObject:value,options:[.sortedKeys]).write(to:directory.appendingPathComponent("keychain-owner.json"),options:.atomic)
 }
 func copyMatching(_ query:[String:Any],result:UnsafeMutablePointer<CFTypeRef?>)->OSStatus{
  guard valid(query) != nil,owned else{return errSecItemNotFound}
  reads+=1;var guarded=query;guarded[kSecAttrGeneric as String]=Data(nonce.utf8);return SecItemCopyMatching(guarded as CFDictionary,result)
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
 @discardableResult func cleanup()->Bool{
  guard !collision else{return false}
  if owned,let account{
   let query:[String:Any]=[kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:service,kSecAttrAccount as String:account]
   guard [errSecSuccess,errSecItemNotFound].contains(delete(query)) else{return false}
  }
  guard created,let account else{return !owned}
  let query:[String:Any]=[kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:service,kSecAttrAccount as String:account,kSecReturnAttributes as String:true,kSecMatchLimit as String:kSecMatchLimitOne,kSecAttrGeneric as String:Data(nonce.utf8)]
  var result:CFTypeRef?;return SecItemCopyMatching(query as CFDictionary,&result)==errSecItemNotFound
 }
 /// Only a recorded successful add from this scope permits watchdog fallback; uncertain attempts are not claimed clean.
 static func cleanupRecorded(directory:URL)throws->Bool{
  let scope=try FormalKeychainScope(directory:directory),file=directory.appendingPathComponent("keychain-owner.json")
  guard FileManager.default.fileExists(atPath:file.path) else{return true}
  guard let claim=try JSONSerialization.jsonObject(with:Data(contentsOf:file)) as? [String:String],claim["service"]==scope.service,claim["nonce"]==scope.nonce,let account=claim["account"],UUID(uuidString:account.components(separatedBy:"|").first ?? "") != nil,account.hasSuffix("|https://api.deepseek.com") else{return false}
  guard ["owned","deleted"].contains(claim["phase"] ?? "") else{return false}
  scope.account=account;scope.created=true;scope.owned=claim["phase"]=="owned"
  return scope.cleanup()
 }
}

func runFormalKeychainFixture(directory:URL,scenario:String,payload:String?=nil)->Int32{
 var result:[String:Any]=["kind":"offline-keychain-fixture","scenario":scenario,"realAPIRequests":0,"passed":false]
 var scope:FormalKeychainScope?,injected=false
 do{
  if scenario=="cleanup"{let clean=try FormalKeychainScope.cleanupRecorded(directory:directory);result["cleanupConfirmed"]=clean;result["passed"]=clean}
  else{
   let active=try FormalKeychainScope(directory:directory);scope=active;active.failOwnedClaimForFixture=scenario=="owner-record-failure"
   let id=UUID().uuidString.lowercased(),origin="https://api.deepseek.com",fake=payload ?? "MAVISO_INVALID_OFFLINE_ONLY_"+UUID().uuidString
   try active.vault.set(fake,connectionID:id,origin:origin)
   guard try active.vault.read(connectionID:id,origin:origin)==fake else{throw HostError.denied("Synthetic scoped read failed")}
   try active.vault.set(fake+"_updated",connectionID:id,origin:origin)
   guard try active.vault.read(connectionID:id,origin:origin)==fake+"_updated" else{throw HostError.denied("Synthetic scoped update failed")}
   result["created"]=active.created;result["readAndUpdated"]=true
   if ["cancel","error","authentication401","balance402"].contains(scenario){injected=true;throw HostError.unavailable("Injected offline branch")}
   if scenario=="timeout"{print("FORMAL_FIXTURE_OWNED");fflush(stdout);sleep(30)}
   result["passed"]=true
  }
 }catch{if scenario=="owner-record-failure",let scope,scope.created,!scope.owned,scope.lastOperation=="ownership-record-rollback"{injected=true};result["expectedInjectedBranch"]=injected;result["passed"]=result["expectedInjectedBranch"] as? Bool==true}
 let clean=scope?.cleanup() ?? result["cleanupConfirmed"] as? Bool ?? false
 result["cleanupConfirmed"]=clean;result["lastSystemStatus"]=scope?.lastStatus ?? 0;result["lastOperation"]=scope?.lastOperation ?? "none";if !clean{result["passed"]=false}
 if let data=try? JSONSerialization.data(withJSONObject:result,options:[.sortedKeys]),let text=String(data:data,encoding:.utf8){print(text)}
 return result["passed"] as? Bool==true ? 0:1
}
