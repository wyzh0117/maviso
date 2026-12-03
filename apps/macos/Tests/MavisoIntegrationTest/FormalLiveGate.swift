import AppKit
import Foundation
import CryptoKit
@testable import MavisoNative
import MavisoAcceptanceSupport

final class FormalTheme:ThemePreferenceStore {
 var refs:[String]=[]
 func loadTheme()->String?{"dark"};func saveTheme(_ value:String){}
 func loadDismissedRecoveryRefs()->[String]{refs}
 func addDismissedRecoveryRefs(_ values:[String])throws{refs += values.filter{!refs.contains($0)}}
 func removeDismissedRecoveryRefs(_ values:[String])throws{refs.removeAll{values.contains($0)}}
}

extension IntegrationVerifier {
 func formalActivateOwnedWindow()async throws{
  NSApp.activate(ignoringOtherApps:true)
  _=NSRunningApplication.current.activate(options:[.activateAllWindows,.activateIgnoringOtherApps])
  controller.window?.makeKeyAndOrderFront(nil)
  try await wait("formal Maviso window is foreground and key"){
   NSWorkspace.shared.frontmostApplication?.processIdentifier==getpid() && self.controller.window?.isKeyWindow==true
  }
 }
 func formalOperatorPicker(_ panel:NSSavePanel,expected:URL,directory:Bool)async throws{
  let owned=output.resolvingSymlinksInPath().standardizedFileURL.path,selected=expected.resolvingSymlinksInPath().standardizedFileURL.path
  guard selected.hasPrefix(owned+"/"),AcceptancePath.allowsPickerNavigation(expected,ownedOutput:output,publicFixtureRoot:resources.appendingPathComponent("Workspace"),exactFixtures:[]) else{throw HostError.denied("Formal picker is limited to owned synthetic evidence")}
  if directory{
   guard let open=panel as? NSOpenPanel,open.canChooseDirectories else{throw HostError.invalid("Expected an explicit directory picker")}
   try await navigatePicker(panel,to:expected)
   open.directoryURL=expected
   try await confirmNativePanel(panel,captureScreenshots:false)
   guard open.urls.contains(where:{AcceptancePath.matches($0,expected)}) else{throw HostError.denied("Directory picker selected another owned path")}
  }else if let open=panel as? NSOpenPanel{
   try await selectFileInNativePanel(expected,captureScreenshots:false)
   guard open.urls.contains(where:{AcceptancePath.matches($0,expected)}) else{throw HostError.denied("File picker selected another owned path")}
  }else{
   panel.directoryURL=expected.deletingLastPathComponent()
   panel.nameFieldStringValue=expected.lastPathComponent
   try await confirmNativePanel(panel,expectedFilename:expected.lastPathComponent,captureScreenshots:false)
   guard let actual=panel.url,AcceptancePath.matches(actual,expected) else{throw HostError.denied("Save picker selected another owned path")}
  }
 }
 func formalStage(_ generated:Bool)async throws{
  guard let control=descendants(controller.glassHeader).compactMap({$0 as? NSSegmentedControl}).first(where:{$0.segmentCount==2 && ($0.label(forSegment:1) ?? "").contains("生成")}) else{throw HostError.unavailable("Actual native stage control missing")}
  control.selectedSegment=generated ? 1:0;_ = control.sendAction(control.action,to:control.target)
  try await wait(generated ? "generation brief visible":"organizer editor visible"){(try? await self.elementVisible(generated ? ".brief-pane":"[data-testid=document-editor]"))==true}
 }
 func formalJob(_ kind:String)async throws->[String:Any]{
  let job=try await latestJob(kind,terminalSeconds:kind=="generate" ? 420:180)
  guard job["status"] as? String=="succeeded" else{
   let error=job["error"] as? [String:Any] ?? [:],code=error["code"] as? String ?? "unknown"
   let safeCode=code.range(of:"^[a-z0-9_]{1,64}$",options:.regularExpression) != nil
   let diagnostic:[String:Any]=["kind":kind,"status":job["status"] as? String ?? "unknown","errorCategory":safeCode ? code:"other_error"]
   try JSONSerialization.data(withJSONObject:diagnostic,options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("native-job-failure.json"))
   throw HostError.unavailable("Formal task failed; no further scenario dispatched")
  }
  return job
 }
 func formalUpdateCredential(secret:String,connectionID:String,origin:String,scope:FormalKeychainScope)async throws{
        let completedBefore=scope.successfulUpdates,failedBefore=scope.failedUpdates
        try await clickPublicButton("更换 API Key",scope:".settings-container:not([hidden])")
        try await wait("owned native credential update field"){self.secureSheetVisible()}
        guard let sheet=NSApp.windows.first(where:{$0.isVisible && !self.modelSecureFields(in:$0).isEmpty}),let field=modelSecureFields(in:sheet).first,let confirm=(sheet.contentView.map{descendants($0)} ?? []).compactMap({$0 as? NSButton}).first(where:{$0.title=="保存到测试钥匙串"}) else{throw HostError.unavailable("Credential update sheet missing")}
        field.stringValue=secret;confirm.performClick(nil)
        try await wait("credential update closed"){!self.secureSheetVisible()}
        mark("formal credential sheet dismissed; awaiting storage commit")
        try await wait("owned credential storage operation completed"){scope.successfulUpdates>completedBefore || scope.failedUpdates>failedBefore}
        guard scope.successfulUpdates==completedBefore+1,scope.failedUpdates==failedBefore else{throw HostError.denied("Exact owned Keychain update failed")}
        try await wait("credential update UI completion"){(try? await self.evaluate(self.controller.workspace,"document.querySelector('.notice')?.textContent.includes('API Key 已通过原生安全窗口更新。') && Array.from(document.querySelectorAll('.settings-container:not([hidden]) button')).some(e=>e.textContent.trim()==='更换 API Key'&&!e.disabled)")) as? Bool==true}
        guard try await scope.vault.read(connectionID:connectionID,origin:origin)==secret else{throw HostError.denied("Exact owned Keychain read/update did not match")}
        record("formal real Keychain value can be read and updated",true,"This operation completed one successful SecItemUpdate and exact in-memory readback")
 }
 func runInvalidCredentialGate()async{
  var scope:FormalKeychainScope?,service:NativeHostServices?,succeeded=false
  var evidence:[String:Any]=["status":"failed","provider":modelTarget.provider,"baseURL":modelTarget.baseURL,"origin":modelTarget.origin,"model":modelTarget.model ?? "","maximumModelRequests":1,"http":[],"httpOutcomes":[]]
  do{
   try FileManager.default.createDirectory(at:output,withIntermediateDirectories:true)
   guard !FileManager.default.fileExists(atPath:privateRoot.path),!FileManager.default.fileExists(atPath:output.appendingPathComponent("scope.json").path),modelTarget.isAuthorizedQwen else{throw HostError.denied("Invalid-key gate requires a fresh session and the authorized Qwen target")}
   let owned=try FormalKeychainScope.create(directory:output,origin:modelTarget.origin);scope=owned
   let connectionID=UUID().uuidString.lowercased(),invalid="MAVISO_INVALID_"+UUID().uuidString.lowercased()
   try await owned.vault.set(invalid,connectionID:connectionID,origin:modelTarget.origin)
   let config:[String:Any]=["id":connectionID,"name":"Qwen invalid-key acceptance","provider":modelTarget.provider,"protocol":"openai","baseURL":modelTarget.baseURL,"credentialOrigin":modelTarget.origin,"model":modelTarget.model!,"timeoutMs":15_000,"maxOutputTokens":96]
   try PublicModelStore(directory:privateRoot).save(config,setDefault:true)
   let workerHome=output.appendingPathComponent("WorkerHome"),workerTemp=output.appendingPathComponent("WorkerTemp")
   for directory in [workerHome,workerTemp]{try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])}
   let host=try NativeHostServices(applicationRoot:privateRoot,resourceRoot:resources,credentialStore:owned.vault,credentialStorageDescription:"系统钥匙串（无效密钥专用临时条目）",credentialSaveAction:"保存到测试钥匙串",acceptancePolicy:["maximumModelRequests":1,"allowedModelOrigin":modelTarget.origin,"allowedModelPathPrefix":modelTarget.pathPrefix,"scope":"invalid-key-v1"],workerEnvironment:["HOME":workerHome.path,"CFFIXED_USER_HOME":workerHome.path,"TMPDIR":workerTemp.path]);service=host
   controller=WorkspaceWindowController(workspaceRoot:resources.appendingPathComponent("Workspace"),hostServices:host,themePreferences:FormalTheme());controller.present()
   NSApp.activate(ignoringOtherApps:true);controller.window?.makeKeyAndOrderFront(nil);_=NSRunningApplication.current.activate(options:[.activateAllWindows,.activateIgnoringOtherApps])
   try await wait("invalid-key actual React workspace"){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('.workspace-grid')")) as? Bool==true}
   _=try await evaluate(controller.workspace,"window.__nativeSmokeJobs={};window.__nativeSmokeHTTP=[];window.__nativeSmokeHTTPOutcomes=[];window.maviso.on('job.updated',x=>window.__nativeSmokeJobs[x.jobId]=x);window.maviso.on('acceptance.http',x=>window.__nativeSmokeHTTP.push(x));window.maviso.on('acceptance.httpOutcome',x=>window.__nativeSmokeHTTPOutcomes.push(x));void 0")
   let started=try await bridge("tasks.start",["kind":"model.check","input":["connectionId":connectionID]]) as! [String:Any]
   let job=try await completedJob(started["jobId"] as! String)
   let requests=try await actualHTTPRequests(),outcomes=try await formalHTTPOutcomes()
   evidence["http"]=requests;evidence["httpOutcomes"]=outcomes
   guard job["status"] as? String=="succeeded",let report=job["result"] as? [String:Any],let authentication=report["authentication"] as? [String:Any],authentication["status"] as? String=="failed",authentication["errorCode"] as? String=="authentication",authentication["httpStatus"] as? Int==401 else{throw HostError.invalid("Real invalid credential was not rejected as authentication/401")}
   guard requests.count==1,outcomes.count==1,outcomes.first?["httpStatus"] as? Int==401,outcomes.first?["errorCategory"] as? String=="authentication",(outcomes.first?["path"] as? String)?.hasSuffix("/models")==true else{throw HostError.invalid("Invalid credential did not stop after exactly one model-list request")}
   evidence["authentication"]=["status":"failed","errorCode":"authentication","httpStatus":401]
   record("O01 real Qwen invalid key returns 401 and stops without retry",true,"Exactly one real /models request; no chat, discovery or generation request followed")
   try await capture("o01-invalid-key-401")
   succeeded=true
  }catch{
   evidence["failureCategory"]=(error as? HostError)?.errorDescription?.hasPrefix("Timed out: ")==true ? "native_wait_timeout":"invalid_key_gate_failure"
   record("O01 real Qwen invalid-key gate",false,"Bounded gate stopped; no credential value retained in evidence")
  }
  for window in NSApp.windows where window.isVisible{for field in modelSecureFields(in:window){field.stringValue=""}}
  let workerStopped=await service?.stopOwnedFormalWorker(timeout:5) ?? true,cleanup=await scope?.cleanup() ?? true
  controller?.shutdown();if workerStopped{try? FileManager.default.removeItem(at:privateRoot)}
  evidence["credentialCleanup"]=cleanup ? "deleted and absent":"cleanup_pending";evidence["workerStopped"]=workerStopped;evidence["status"]=succeeded && cleanup && workerStopped ? "passed":"failed"
  if let data=try? JSONSerialization.data(withJSONObject:evidence,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("invalid-credential-results.json"))}
  exit(evidence["status"] as? String=="passed" ? 0:1)
 }
 func runFormalCredentialUIFixture()async{
  var scope:FormalKeychainScope?,service:NativeHostServices?;var passed=false;var syntheticOriginal:String?,originalPreserved=false
  do{
   guard !FileManager.default.fileExists(atPath:privateRoot.path) else{throw HostError.denied("Fresh fixture required")}
   let owned=try FormalKeychainScope(directory:output);scope=owned
   let id=UUID().uuidString.lowercased(),origin="https://api.deepseek.com",fake="OFFLINE_INVALID_"+UUID().uuidString
   try await owned.vault.set(fake,connectionID:id,origin:origin);syntheticOriginal=fake
   if arguments.contains("--inject-before-controller-failure"){throw HostError.unavailable("Injected pre-controller failure")}
   let config:[String:Any]=["id":id,"name":"Offline credential fixture","provider":"deepseek","protocol":"openai","baseURL":origin,"credentialOrigin":origin,"model":"offline-invalid-model","timeoutMs":1000,"maxOutputTokens":96]
   try PublicModelStore(directory:privateRoot).save(config,setDefault:true)
   let workerHome=output.appendingPathComponent("WorkerHome"),workerTemp=output.appendingPathComponent("WorkerTemp")
   for dir in [workerHome,workerTemp]{try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])}
   let host=try NativeHostServices(applicationRoot:privateRoot,resourceRoot:resources,credentialStore:owned.vault,credentialStorageDescription:"本轮无效合成测试条目",credentialSaveAction:"保存到测试钥匙串",acceptancePolicy:["maximumModelRequests":17,"allowedModelOrigin":origin,"scope":"formal-keychain-ui-v1"],workerEnvironment:["HOME":workerHome.path,"CFFIXED_USER_HOME":workerHome.path,"TMPDIR":workerTemp.path]);service=host
   controller=WorkspaceWindowController(workspaceRoot:resources.appendingPathComponent("Workspace"),hostServices:host,themePreferences:FormalTheme());controller.present()
   try await wait("offline actual React workspace"){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('.workspace-grid')")) as? Bool==true}
   try await wait("offline configured model rendered"){(try? await self.evaluate(self.controller.workspace,"document.body.textContent.includes('offline-invalid-model')")) as? Bool==true}
   _=try await evaluate(controller.workspace,"window.__fixtureSettingsActions=0;window.maviso.on('host.action',x=>{if(x.action==='settings')window.__fixtureSettingsActions++});void 0")
   if !(try await elementVisible(".settings-container [data-testid=model-settings]")){try nativeButton("settings").performClick(nil)}
   try await wait("offline existing model settings"){(try? await self.elementVisible(".settings-container [data-testid=model-settings]"))==true}
   try await clickElement("document.querySelector('.settings-container:not([hidden]) .connection-card')")
   owned.failUpdateForFixture=arguments.contains("--inject-update-failure")
   try await formalUpdateCredential(secret:fake+"_updated",connectionID:id,origin:origin,scope:owned)
   passed=checks.allSatisfy(\.passed)
  }catch{
   let message=(error as? HostError)?.errorDescription ?? ""
   let reason=message=="Exact owned Keychain read/update did not match" ? "credential_storage_not_committed":message=="Exact owned Keychain update failed" ? "credential_update_failed":message=="Injected pre-controller failure" ? "injected_before_controller":message.hasPrefix("Timed out: ") ? "fixture_readiness_timeout":"other_fixture_failure"
   record("offline credential UI update",false,reason)
   let state=controller == nil ? "{\"controller\":\"not_created\"}" : (try? await evaluate(controller.workspace,"JSON.stringify({settingsActions:window.__fixtureSettingsActions??-1,settingsHidden:document.querySelector('.settings-container')?.hidden??null,settingsNodeCount:document.querySelectorAll('.settings-container [data-testid=model-settings]').length,modelNodeHidden:!!document.querySelector('.settings-container [data-testid=model-settings]')?.closest('[hidden]'),modelArea:(()=>{const r=document.querySelector('.settings-container [data-testid=model-settings]')?.getBoundingClientRect();return r?Math.round(r.width*r.height):0})()})")) as? String ?? "{}"
   let diagnostic:[String:Any]=["reason":reason,"timeoutStage":message.hasPrefix("Timed out: ") ? String(message.dropFirst(11)):"not_timeout","hostReady":controller?.ready ?? false,"acceptedBridgeRequests":controller?.acceptedBridgeRequests ?? 0,"rejectedBridgeRequests":controller?.rejectedBridgeRequests ?? 0,"settingsButtonTitle":controller == nil ? "none":(try? nativeButton("settings").title) ?? "none","pageStateJSON":state]
   if let data=try? JSONSerialization.data(withJSONObject:diagnostic,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("fixture-state.json"))}
  }
  for window in NSApp.windows where window.isVisible{for field in modelSecureFields(in:window){field.stringValue=""}}
  if let scope,let original=syntheticOriginal,let account=scope.account{let id=account.components(separatedBy:"|")[0];originalPreserved=(try? await scope.vault.read(connectionID:id,origin:"https://api.deepseek.com"))==original}
  syntheticOriginal=nil
  let stopped=await service?.stopOwnedFormalWorker(timeout:5) ?? true;controller?.shutdown();let clean=await scope?.cleanup() ?? true
  if stopped{try? FileManager.default.removeItem(at:privateRoot)}
  let result:[String:Any]=["passed":passed && stopped && clean,"realAPIRequests":0,"scope":"actual React/native credential UI with invalid synthetic values; external network denied by launcher","keychainUpdateCount":scope?.updates ?? 0,"successfulUpdates":scope?.successfulUpdates ?? 0,"failedUpdates":scope?.failedUpdates ?? 0,"originalValuePreserved":originalPreserved,"keychainCleanupConfirmed":clean,"workerStopped":stopped,"checks":checks.map{["name":$0.name,"passed":$0.passed,"detail":$0.detail]}]
  if let data=try? JSONSerialization.data(withJSONObject:result,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("results.json"))}
  exit(result["passed"] as? Bool==true ? 0:1)
 }
 func formalHTTPOutcomes()async throws->[[String:Any]]{
  guard let controller else{return []}
  let raw=try await evaluate(controller.workspace,"JSON.stringify(window.__nativeSmokeHTTPOutcomes ?? [])") as? String ?? "[]"
  return try JSONSerialization.jsonObject(with:Data(raw.utf8)) as? [[String:Any]] ?? []
 }
 func formalRecordSetup(_ stage:StaticString)async{
  var flags:[String:Any]=["stage":String(describing:stage),"monotonicMs":Int(ProcessInfo.processInfo.systemUptime*1000),"applicationActive":NSApp.isActive,"ownedWindowKey":controller?.window?.isKeyWindow ?? false,"nativeSecureSheetVisible":secureSheetVisible(),"acceptedBridgeRequestCount":controller?.acceptedBridgeRequests ?? 0]
  if let controller{
   let originJSON=String(data:try! JSONSerialization.data(withJSONObject:[modelTarget.origin]),encoding:.utf8)!,providerJSON=String(data:try! JSONSerialization.data(withJSONObject:[modelTarget.provider]),encoding:.utf8)!
   let script="""
   JSON.stringify((()=>{
    const root=document.querySelector('.settings-container:not([hidden])');
    const field=root?.querySelector('input[aria-label="Base URL"]'),endpoint=field?.value??'';
    let endpointClass='unexpected';
    try{const url=new URL(endpoint);if(url.origin===\(originJSON)[0])endpointClass='configured_origin';else endpointClass='other_origin'}catch{endpointClass='malformed'}
    const message=root?.querySelector('.model-discovery-error')?.textContent??'';
    const errors={'Base URL 必须是有效的 HTTPS 地址。':'invalid_url','Base URL 必须使用 HTTPS，且不能包含用户名、密码、查询参数或片段。':'invalid_url_components','DeepSeek 连接仅支持 https://api.deepseek.com 或其 /v1 路径。':'invalid_official_path','模型连接已取消；未保存 API Key。':'cancelled'};
    return {settingsVisible:!!root,providerMatchesTarget:root?.querySelector('select[aria-label="API 协议"]')?.value===\(providerJSON)[0],endpointClass,endpointFocused:document.activeElement===field,validationCategory:Object.hasOwn(errors,message)?errors[message]:(message?'other_error':'none'),catalogOptionCount:Math.min(5000,root?.querySelectorAll('.model-catalog-options [role=option]').length??0),discoveryBusy:[...(root?.querySelectorAll('button')??[])].some(button=>button.textContent.trim()==='正在连接…'&&button.disabled)};
   })())
   """
   if let raw=(try? await evaluate(controller.workspace,script)) as? String,let page=try? JSONSerialization.jsonObject(with:Data(raw.utf8)) as? [String:Any]{flags["publicSetup"]=page}
   else{flags["publicSetupUnavailable"]=true}
  }
  let file=output.appendingPathComponent("native-setup-phases.json")
  var values=((try? Data(contentsOf:file)).flatMap{try? JSONSerialization.jsonObject(with:$0)} as? [[String:Any]]) ?? []
  if let started=values.first?["monotonicMs"] as? Int,let now=flags["monotonicMs"] as? Int{flags["elapsedMs"]=max(0,now-started)}else{flags["elapsedMs"]=0}
  if values.count<40{values.append(flags);try? JSONSerialization.data(withJSONObject:values,options:[.prettyPrinted,.sortedKeys]).write(to:file,options:.atomic)}
 }
 func formalNativeFailure(_ error:Error)->[String:Any]{
  let native=error as NSError
  var result:[String:Any]=["category":"native_or_script_failure","errorCode":native.code,"errorDomain":["WKErrorDomain","NSCocoaErrorDomain"].contains(native.domain) ? native.domain:"native_error"]
  if let export=error as? FormalExportSyncFailure{
   result["category"]="export_sync_failure"
   result["exportSyncFailure"]=export.diagnostic
  }
  // HostError messages are fixed harness strings; map only an explicit allowlist so a
  // failure keeps a recognizable reason without ever writing a path or credential.
  let sanitizedHostReasons:[String:String]=[
   "Public input native setter evaluation failed":"public_input_setter_evaluation_failed",
   "Missing validated output manifest":"export_manifest_missing",
   "Export did not request explicit directory consent":"export_directory_consent_missing",
   "Export picker returned a different directory":"export_picker_directory_mismatch",
   "PPTX style guide is not bound to the current exported PPTX SHA-256":"style_binding_mismatch",
   "Export file is not inside approved destination":"export_file_outside_destination",
   "Exported file differs from validated output":"export_hash_mismatch",
   "Native picker input requires the exact Go-to-Folder path field":"go_to_folder_path_focus_rejected",
   "Native save picker returned a different filename or destination; safe grant diagnostic saved":"save_grant_target_mismatch",
   "Save grant did not confirm the exact owned path":"save_grant_not_confirmed"
  ]
  if let message=(error as? HostError)?.errorDescription,let reason=sanitizedHostReasons[message]{result["hostReason"]=reason}
  let permittedWaits:Set<String>=["actual candidate React workspace","native model settings visible","native secure API key field is visible","model catalog in the actual UI","owned native credential update field","owned credential storage operation completed","credential update UI completion","public input focus acquired","public input value committed","generation brief visible","organizer editor visible","native smoke generate task start","native smoke task terminal","native export complete","owned picker panel is visible and key","Go-to-Folder navigation sheet is visible and key","Go-to-Folder path field contains the exact owned path","Go-to-Folder returns to the original picker","owned save panel is visible and key","owned save panel landed in the exact target directory","owned save filename field is focused","owned save filename field contains the exact target filename","owned save panel shows the exact target directory and filename","formal owned save panel appears","formal owned save panel is visible and key","saved synthetic content and exact save grant evidence","actual native reopen panel is visible and key"]
  if let message=(error as? HostError)?.errorDescription,message.hasPrefix("Timed out: "){
   result["category"]="native_wait_timeout";let name=String(message.dropFirst(11));result["waitStage"]=permittedWaits.contains(name) ? name:"other_bounded_native_wait"
  }
  let allowedJS:Set<String>=["Error: Missing UI element","Error: Hidden UI click target","Error: Empty UI click geometry","Error: Obscured UI click target","Error: Missing public provider selector"]
  if let message=native.userInfo["WKJavaScriptExceptionMessage"] as? String,allowedJS.contains(message){result["category"]="native_script_contract";result["scriptReason"]=message}
  result["applicationActive"]=NSApp.isActive;result["ownedWindowKey"]=controller?.window?.isKeyWindow ?? false;result["secureSheetVisible"]=secureSheetVisible();result["nativeWindowCount"]=NSApp.windows.filter(\.isVisible).count
  // A picker readiness timeout carries its own safe stage/focus/key facts;
  // native-failure already has errorCode only for a HostError and used to
  // collapse this race to errorCode=0. Keep the separate dictionary and file.
  if let picker=lastSavePickerDiagnostic{result["savePicker"]=picker}
  return result
 }
 /// Test-harness only. The verifier always derives a path prefix from the selected
/// base URL (main.swift: pathPrefix = URL(baseURL).path without a trailing slash).
/// For the official DeepSeek origin that prefix is the EMPTY string, and the
/// private worker policy in workers/tasks/src/acceptance-policy.ts rejects ""
/// as an invalid prefix while accepting its complete absence. Omitting the key
/// when it is empty therefore keeps the exact same allowance that the
/// formal-keychain-ui-v1 scope already grants for an absent prefix
/// (/v1/models, /v1/chat/completions, the bare /models and /chat/completions
/// forms, and the official /v1/tools/search, /v1/tools/fetch routes); it
/// neither widens officialTools nor relaxes any assertion. A non-empty prefix
/// such as /v1 or /compatible-mode/v1 is always forwarded unchanged.
func formalAcceptancePolicy(maximum:Int,origin:String,pathPrefix:String)->[String:Any]{
 var policy:[String:Any]=["maximumModelRequests":maximum,"allowedModelOrigin":origin]
 if !pathPrefix.isEmpty{policy["allowedModelPathPrefix"]=pathPrefix}
 policy["scope"]="formal-keychain-ui-v1"
 return policy
}

 func runFormalOnly(secret:String)async{
  startFormalOnlyWatchdog(output:output)
  var scope:FormalKeychainScope?,service:NativeHostServices?,succeeded=false
  var gate:[String:Any]=["status":"failed","maximum":17,"http":[]]
  do{
   guard !FileManager.default.fileExists(atPath:privateRoot.path) else{throw HostError.denied("Formal profile must be new")}
   guard arguments.contains("--formal-offline") || modelTarget.isAuthorizedQwen else{throw HostError.denied("Formal live gate requires the exact authorized Qwen target")}
   gate["provider"]=modelTarget.provider;gate["baseURL"]=modelTarget.baseURL;gate["origin"]=modelTarget.origin;gate["model"]=modelTarget.model ?? ""
   let owned=try FormalKeychainScope.create(directory:output,origin:modelTarget.origin);scope=owned
   let workerHome=output.appendingPathComponent("WorkerHome"),workerTemp=output.appendingPathComponent("WorkerTemp")
   for dir in [workerHome,workerTemp]{try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])}
   var workerEnvironment:[String:String]=["HOME":workerHome.path,"CFFIXED_USER_HOME":workerHome.path,"TMPDIR":workerTemp.path]
   if arguments.contains("--formal-offline"),let digest=ProcessInfo.processInfo.environment["MAVISO_OFFLINE_PRODUCTION_SHA256"],digest.range(of:"^[0-9a-f]{64}$",options:.regularExpression) != nil{workerEnvironment["MAVISO_OFFLINE_PRODUCTION_SHA256"]=digest}
   let host=try NativeHostServices(applicationRoot:privateRoot,resourceRoot:resources,credentialStore:owned.vault,credentialStorageDescription:"系统钥匙串（本轮专用临时条目）",credentialSaveAction:"保存到测试钥匙串",acceptancePolicy:formalAcceptancePolicy(maximum:17,origin:modelTarget.origin,pathPrefix:modelTarget.pathPrefix),workerEnvironment:workerEnvironment);service=host
   controller=WorkspaceWindowController(workspaceRoot:resources.appendingPathComponent("Workspace"),hostServices:host,themePreferences:FormalTheme());controller.present()
   try await wait("actual candidate React workspace"){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('.workspace-grid')")) as? Bool==true}
   gate=try await runFormalNativeGate(secret:secret,scope:owned,target:modelTarget);succeeded=true
   FormalOnlyWatchdog.shared.progress()
   record("formal native flow",true,"Completed every bounded scenario through the actual native host; the dispatch ledger and budget validated inside the gate")
  }catch{
   gate["http"]=controller == nil ? []:(try? await actualHTTPRequests()) ?? []
   await formalRecordSetup("failure")
   let failure=formalNativeFailure(error);gate["nativeFailure"]=failure
   try? JSONSerialization.data(withJSONObject:failure,options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("native-failure.json"))
   record("formal native flow",false,"Stopped at a bounded scenario; only fixed native failure metadata retained")
  }
  gate["httpOutcomes"]=(try? await formalHTTPOutcomes()) ?? []
  // Clear any still-visible owned secure field before a diagnostic capture is even considered.
  for window in NSApp.windows where window.isVisible{for field in modelSecureFields(in:window){field.stringValue=""};if !modelSecureFields(in:window).isEmpty{(window.contentView.map{descendants($0)} ?? []).compactMap{$0 as? NSButton}.first{$0.title=="取消"}?.performClick(nil)}}
  let workerStopped=await service?.stopOwnedFormalWorker(timeout:5) ?? true
  // Publish the bounded formal-only plan diagnosis before this run deletes private state.
  // Absent or unsafe sources are ignored; a copy failure never changes the gate result.
  _=try? FormalPlanDiagnosisArtifact.copy(workerHome:output.appendingPathComponent("WorkerHome"),output:output)
  _=try? FormalContentOverflowArtifact.copy(workerHome:output.appendingPathComponent("WorkerHome"),output:output)
  controller?.shutdown();let cleanup=await scope?.cleanup() ?? true
  try? Data((cleanup ? "true\n":"false\n").utf8).write(to:output.appendingPathComponent("keychain-cleanup.txt"))
  record("owned temporary Keychain cleanup",cleanup);record("owned worker exit confirmed",workerStopped)
  if !cleanup || !workerStopped{succeeded=false}
  gate["credentialStore"]="unique temporary real Keychain item";gate["credentialCleanup"]=cleanup ? "deleted and absent":"cleanup_pending";gate["maximum"]=17;gate["workerStopped"]=workerStopped
  if let scope{gate["temporaryCredentialService"]=scope.service;gate["keychainCreated"]=scope.created;gate["keychainReadCount"]=scope.reads;gate["keychainUpdateCount"]=scope.updates;gate["keychainSuccessfulUpdates"]=scope.successfulUpdates;gate["keychainFailedUpdates"]=scope.failedUpdates}
  gate["status"]=succeeded ? "passed":"failed"
  if workerStopped{try? FileManager.default.removeItem(at:privateRoot)}
  let allPassed=succeeded && checks.allSatisfy(\.passed) && screenshots.count>=5
  let offline=arguments.contains("--formal-offline")
  if offline{
   gate["syntheticDispatches"]=gate.removeValue(forKey:"http") ?? [];gate["syntheticOutcomes"]=gate.removeValue(forKey:"httpOutcomes") ?? []
   gate["http"]=[];gate["httpOutcomes"]=[];gate["status"]="not_run";gate["maximum"]=0;gate["realAPIRequests"]=0;gate["reason"]="Explicit synthetic provider fixture; not real model evidence"
  }
  let status=offline ? (allPassed ? "offline_fixture_passed":"offline_fixture_failed"):(allPassed ? "passed":"failed")
  let result:[String:Any]=["status":status,"scope":offline ? "OFFLINE SYNTHETIC NATIVE FLOW: real production UI/native/Worker/renderers, generated invalid credential and test-only transport; never eligible as real release evidence":"formal native host: production React/NativeHostServices/real KeychainVault/bundled Worker and converters; separate from shipped executable entrypoint","checks":checks.map{["name":$0.name,"passed":$0.passed,"detail":$0.detail] as [String:Any]},"screenshots":screenshots,"liveModelGate":gate,"systemSettingsChanged":false,"ownedWorkerStopped":workerStopped]
  if let data=try? JSONSerialization.data(withJSONObject:result,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("results.json"))}
  exit(allPassed ? 0:1)
 }
 func runFormalNativeGate(secret:String,scope:FormalKeychainScope,target:AcceptanceModelTarget)async throws->[String:Any]{
    func formalExportActual(_ result:[String:Any],format:String)async throws{
        guard let requestID=result["requestId"] as? String,let entries=result["outputs"] as? [[String:Any]],!entries.isEmpty else{throw HostError.invalid("Missing validated output manifest")}
        let contract=try FormalExportFormatContract(format:format)
        let files=try contract.validateManifest(try FormalExportFile.manifest(from:entries,requestID:requestID))
        let approved=output.appendingPathComponent("approved-generated-export",isDirectory:true)
        try FileManager.default.createDirectory(at:approved,withIntermediateDirectories:true)
        // Capture this export's starting point before the click: the request-scoped folder
        // must be new relative to this baseline, and the previous notice is only auxiliary.
        let noticeBefore=(try? await evaluate(controller.workspace,"document.querySelector('.notice')?.textContent??''")) as? String
        let baseline=try FormalExportBaseline.capture(approvedDirectory:approved,noticeText:noticeBefore)
        let destinationName="Maviso-"+String(requestID.prefix(8))
        let sync=try FormalExportSync(approvedDirectory:approved,destinationName:destinationName,requestID:requestID, files:files, baseline:baseline,expectedFileCount:contract.expectedFileCount)
        // Bind PASS to this request's worker success return, observed at the existing
        // WorkspaceWindowController acceptance response seam before the page receives it.
        // An old notice, a pre-existing folder or a merely stable file set is not enough.
        let previousResponseObserver=controller.acceptanceResponseObserver
        var receiptFailure:FormalExportSyncFailure?
        controller.acceptanceResponseObserver={request,value in
            guard request.method=="outputs.save",let id=request.params["requestId"] as? String,id==requestID else{return}
            do{try sync.recordWorkerReceipt(requestID:id,response:value)}
            catch{receiptFailure=error as? FormalExportSyncFailure}
        }
        defer{controller.acceptanceResponseObserver=previousResponseObserver}
        try await clickElement("Array.from(document.querySelectorAll('.preview-toolbar button')).find(e=>e.textContent==='导出文件')")
        try await wait("actual native export directory picker"){NSApp.windows.contains{$0 is NSOpenPanel && $0.isVisible}}
        guard let panel=NSApp.windows.compactMap({$0 as? NSOpenPanel}).first(where:{$0.isVisible}),panel.canChooseDirectories,!panel.canChooseFiles else{throw HostError.invalid("Export did not request explicit directory consent")}
        try await formalOperatorPicker(panel,expected:approved,directory:true)
        guard panel.urls.contains(where:{AcceptancePath.matches($0,approved)}) else{throw HostError.denied("Export picker returned a different directory")}
        do{
            try await wait("native export complete",seconds:60){
                if receiptFailure != nil{return true}
                let notice=(try? await self.evaluate(self.controller.workspace,"document.querySelector('.notice')?.textContent??''")) as? String
                return sync.poll(noticeText:notice).isComplete
            }
        }catch{
            if (error as? HostError)?.errorDescription?.hasPrefix("Timed out: ")==true{throw sync.timeoutFailure()}
            throw error
        }
        if let receiptFailure{throw receiptFailure}
        try sync.confirmAuxiliaryNotice()
        let verified=try sync.verify()
        // Auxiliary only: a notice that changed while this export was in flight must name
        // this export; a still-visible previous export notice is not evidence of completion.
        let noticeAfter=(try? await evaluate(controller.workspace,"document.querySelector('.notice')?.textContent??''")) as? String
        sync.observeNotice(noticeAfter)
        try sync.confirmAuxiliaryNotice()
        let paths=verified.map{$0.relativePath}
        let hasFormat=paths.contains{$0.hasSuffix("."+format)},hasStyle=format=="pptx" ? paths.contains{$0.hasSuffix("style-guide.md")}:true
        var styleBound=false
        if format=="pptx",let pptx=verified.first(where:{$0.relativePath.hasSuffix(".pptx")}),let style=verified.first(where:{$0.relativePath.hasSuffix("style-guide.md")}){
            let styleText=try String(contentsOf:style.fileURL,encoding:.utf8)
            styleBound=styleText.contains("PPTX SHA-256") && styleText.contains("`"+pptx.sha256+"`")
        }
        guard styleBound || format != "pptx" else{throw HostError.denied("PPTX style guide is not bound to the current exported PPTX SHA-256")}
        record("live actual UI export preserves validated \(format.uppercased()) bytes",hasFormat && hasStyle,"\(verified.count)/\(contract.expectedFileCount) ordinary files independently enumerated and verified in the explicitly approved directory (worker receipt: request-scoped success, export notice: \(sync.observation?.noticeState.rawValue ?? "absent"))")
        if format=="pptx"{record("live PPTX style guide binds the current exported PPTX SHA-256",styleBound)}
        try JSONSerialization.data(withJSONObject:verified.map{["relativePath":$0.relativePath,"sha256":$0.sha256]},options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("native-export-hashes-\(format)-\(String(requestID.prefix(8))).json"))
        try await capture("live-native-\(format)-export-complete")
    }
    func formalGenerate(_ format:String)async throws->[String:Any]{
        let requestRaw=try await evaluate(controller.workspace,"document.querySelector('.request-copy')?.value??''") as? String ?? ""
        guard !requestRaw.contains(secret),let request=try JSONSerialization.jsonObject(with:Data(requestRaw.utf8)) as? [String:Any] else{throw HostError.denied("Actual generation request is missing or contains a credential")}
        let suffix=String(UUID().uuidString.prefix(8))
        try JSONSerialization.data(withJSONObject:request,options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("generation-input-\(format)-\(suffix).json"))
        _=try await evaluate(controller.workspace,"window.__nativeSmokeJobs={};void 0")
        try await clickPublicButton("生成预览",scope:".brief-pane")
        let generation=try await formalJob("generate")
        try await clickElement("Array.from(document.querySelectorAll('.preview-toolbar .segmented button')).find(e=>e.textContent==='真实页面')")
        try await wait("real generated \(format) preview",seconds:120){(try? await self.elementVisible(".actual-preview"))==true}
        guard let result=generation["result"] as? [String:Any] else{throw HostError.invalid("Successful \(format) generation omitted its result")}
        let resultData=try JSONSerialization.data(withJSONObject:result,options:[.prettyPrinted,.sortedKeys])
        guard !resultData.contains(Data(secret.utf8)) else{throw HostError.denied("Generation result unexpectedly contains a credential")}
        try resultData.write(to:output.appendingPathComponent("generation-result-\(format)-\(suffix).json"))
        guard let plan=result["plan"] as? [String:Any],let pages=plan["pages"] as? [[String:Any]],pages.count==6,let brief=request["生成要求"] as? [String:Any],let required=brief["requiredBlockIds"] as? [String] else{throw HostError.invalid("Representative six-page plan or required block list missing")}
        let plannedBlocks=Set(pages.flatMap{$0["blockIds"] as? [String] ?? []}),plannedSources=Set(pages.flatMap{$0["sourceIds"] as? [String] ?? []}),plannedMedia=Set(pages.flatMap{$0["mediaIds"] as? [String] ?? []})
        guard Set(required).isSubset(of:plannedBlocks),!plannedSources.isEmpty,!plannedMedia.isEmpty else{throw HostError.invalid("Real plan does not retain required blocks, sources and media")}
        guard let session=try readSession(privateRoot) else{throw HostError.invalid("Owned generation root missing")}
        let previewDirectory=output.appendingPathComponent("generation-previews-\(format)-\(suffix)",isDirectory:true)
        try FileManager.default.createDirectory(at:previewDirectory,withIntermediateDirectories:true)
        var previews:[String]=[]
        for path in result["previewPaths"] as? [String] ?? []{
            let source=session.root.appendingPathComponent(path).resolvingSymlinksInPath()
            guard source.path.hasPrefix(session.root.path+"/"),(try? source.resourceValues(forKeys:[.isRegularFileKey]).isRegularFile)==true else{throw HostError.denied("Generated preview escaped the owned root")}
            let destination=previewDirectory.appendingPathComponent(source.lastPathComponent)
            if FileManager.default.fileExists(atPath:destination.path){try FileManager.default.removeItem(at:destination)}
            try FileManager.default.copyItem(at:source,to:destination);previews.append(destination.path)
        }
        guard previews.count==pages.count else{throw HostError.invalid("Generated preview count does not match the six-page plan")}
        try JSONSerialization.data(withJSONObject:["format":format,"pages":pages.count,"requiredBlockCount":required.count,"sourceReferenceCount":plannedSources.count,"mediaReferenceCount":plannedMedia.count,"previews":previews.map{URL(fileURLWithPath:$0).lastPathComponent}],options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("generation-coverage-\(format)-\(suffix).json"))
        return result
    }
        let origin=target.origin,provider=target.provider
        await formalRecordSetup("workspace_ready")
        _=try await evaluate(controller.workspace,"window.__nativeSmokeJobs={};window.__nativeSmokeHTTP=[];window.__nativeSmokeHTTPOutcomes=[];window.maviso.on('job.updated',x=>window.__nativeSmokeJobs[x.jobId]=x);window.maviso.on('acceptance.http',x=>window.__nativeSmokeHTTP.push(x));window.maviso.on('acceptance.httpOutcome',x=>window.__nativeSmokeHTTPOutcomes.push(x));void 0")
        if !(try await elementVisible(".settings-container [data-testid=model-settings]")){clickNative(try nativeButton("settings"))}
        try await wait("native model settings visible"){(try? await self.elementVisible(".settings-container [data-testid=model-settings]"))==true}
        await formalRecordSetup("model_settings_ready")
        try await clickPublicButton("添加连接",scope:".settings-container:not([hidden])")
        await formalRecordSetup("new_connection_ready")
        let providerJSON=String(data:try JSONSerialization.data(withJSONObject:[provider]),encoding:.utf8)!
        _=try await evaluate(controller.workspace,"(()=>{const s=document.querySelector('.settings-container:not([hidden]) select[aria-label=\"API 协议\"]');if(!s)throw Error('Missing public provider selector');s.value=\(providerJSON)[0];s.dispatchEvent(new Event('change',{bubbles:true}));})();void 0")
        await formalRecordSetup("provider_changed")
        try await fillPublicField("Base URL",target.baseURL)
        await formalRecordSetup("endpoint_input_finished")
        try await clickPublicButton("输入 API Key 并获取模型",scope:".settings-container:not([hidden])")
        await formalRecordSetup("discover_clicked")
        try await wait("native secure API key field is visible"){self.secureSheetVisible()}
        guard let sheet=NSApp.windows.first(where:{$0.isVisible && ($0.contentView.map{self.descendants($0).contains{$0 is NSSecureTextField}} ?? false)}),let content=sheet.contentView,let field=descendants(content).compactMap({$0 as? NSSecureTextField}).first,let confirm=descendants(content).compactMap({$0 as? NSButton}).first(where:{$0.title=="获取模型列表"}) else{throw HostError.unavailable("Native secure model discovery sheet is missing")}
        await formalRecordSetup("secure_sheet_visible")
        mark("formal discovery: secure prompt visible before credential assignment")
        field.stringValue=secret;confirm.performClick(nil)
        mark("formal discovery: catalog submitted")
        await formalRecordSetup("catalog_submitted")
        try await wait("native secure key field cleared and sheet closed"){!self.secureSheetVisible()}
        try await wait("official model catalog response",seconds:90){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('.settings-container:not([hidden]) .model-catalog-options [role=option], .settings-container:not([hidden]) .model-discovery-error')")) as? Bool==true}
        let modelRaw=try await evaluate(controller.workspace,"JSON.stringify(Array.from(document.querySelectorAll('.settings-container:not([hidden]) .model-catalog-options [role=option]')).map(e=>({id:e.querySelector('small')?.textContent?.trim(),inputModalities:(e.dataset.inputModalities||'').split(',').filter(Boolean),outputModalities:(e.dataset.outputModalities||'').split(',').filter(Boolean)})))") as? String ?? "[]"
        let discovered=try JSONSerialization.jsonObject(with:Data(modelRaw.utf8)) as? [[String:Any]] ?? []
        guard !discovered.isEmpty else{record("official model catalog returned selectable models",false,"No selectable model was returned; no text-generation request was sent");throw HostError.unavailable("The official model catalog returned no selectable models; no text-generation request was sent")}
        let textModel:[String:Any]?
        if let requested=target.model{textModel=discovered.first{$0["id"] as? String==requested}}
        else{textModel=discovered.first{($0["inputModalities"] as? [String] ?? []).contains("image")} ?? discovered.first{$0["id"] as? String=="deepseek-flash"} ?? discovered.first}
        guard let textModel,let modelID=textModel["id"] as? String,!modelID.isEmpty else{throw HostError.unavailable("The requested model was not returned by the official catalog")}
        record("official catalog selected the explicitly requested model",true,"Model ID selected from this discovery result: \(modelID)")
        let quotedModelID=String(data:try JSONSerialization.data(withJSONObject:[modelID]),encoding:.utf8)!
        try await clickElement("Array.from(document.querySelectorAll('.settings-container:not([hidden]) .model-catalog-options [role=option]')).find(e=>e.querySelector('small')?.textContent.trim()===\(quotedModelID)[0])")
        try await clickPublicButton("保存模型配置",scope:".settings-container:not([hidden])")
        let modelState=try await bridge("models.list") as? [String:Any] ?? [:]
        let connections=modelState["connections"] as? [[String:Any]] ?? [],states=modelState["credentialStates"] as? [String:String] ?? [:]
        guard let config=connections.first(where:{$0["provider"] as? String==provider && $0["model"] as? String==modelID}),let connectionID=config["id"] as? String,config["credentialOrigin"] as? String==origin,states[connectionID]=="set",try await scope.vault.has(connectionID:connectionID,origin:origin) else{throw HostError.unavailable("Dedicated temporary Keychain model configuration was not confirmed")}
        let configBytes=try Data(contentsOf:privateRoot.appendingPathComponent("models.json")),configText=String(decoding:configBytes,as:UTF8.self)
        guard !configText.contains(secret) else{throw HostError.denied("Synthetic live credential unexpectedly appeared in public model configuration")}
        record("native model configuration contains no API key",true,"only public provider, endpoint, model ID, and display name are persisted in the temporary test root")
        record("native secure model discovery and save use actual owned Keychain storage",true,"one official model-list request; exact owned Keychain item; no secret in page context")


        try await capture("formal-keychain-model-saved")
        try await formalUpdateCredential(secret:secret,connectionID:connectionID,origin:origin,scope:scope)
        let capabilityStart=try await bridge("tasks.start",["kind":"model.check","input":["connectionId":connectionID]]) as! [String:Any]
        let capabilities=try await completedJob(capabilityStart["jobId"] as! String)
        guard capabilities["status"] as? String=="succeeded",let capabilityReport=capabilities["result"] as? [String:Any] else{throw HostError.unavailable("Bounded capability job failed")}
        var safeCapabilities:[String:Any]=[:]
        let safeCodes:Set<String>=["invalid_configuration","invalid_request","authentication","insufficient_balance","forbidden","not_found","rate_limit","service_unavailable","http_error","network","timeout","cancelled","redirect_refused","invalid_response","incomplete_stream","unsupported"]
        for name in ["authentication","text","structuredOutput","image"]{
            guard let value=capabilityReport[name] as? [String:Any],let status=value["status"] as? String,["verified","unsupported","failed","unverified"].contains(status) else{throw HostError.invalid("Capability diagnostic schema invalid")}
            var item:[String:Any]=["stage":name,"status":status]
            if let code=value["errorCode"] as? String,safeCodes.contains(code){item["errorCode"]=code}
            if let status=value["httpStatus"] as? Int,(100...599).contains(status){item["httpStatus"]=status}
            if let elapsed=value["elapsedMs"] as? Int,elapsed>=0{item["elapsedMs"]=elapsed}
            safeCapabilities[name]=item
        }
        try JSONSerialization.data(withJSONObject:safeCapabilities,options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("capability-diagnostics.json"))
        for name in ["authentication","text","structuredOutput","image"]{
            let verified=(capabilityReport[name] as? [String:Any])?["status"] as? String=="verified"
            record("formal actual provider capability "+name,verified,"Production native/Worker capability job; no dedicated current UI control claimed")
            guard verified else{throw HostError.unavailable("Actual capability was not verified; stop remaining calls")}
        }

        clickNative(try nativeButton("settings"));clickNative(try nativeButton("new"))
        try await wait("new synthetic document"){(try? await self.elementVisible("[data-testid=document-editor]"))==true}
        try await clickElement("document.querySelector('.insert-row button')")
        // Explicit synthetic fixture setup only; submission/export/save use real production UI.
        _=try await evaluate(controller.workspace,"(()=>{const e=document.querySelector('.content-block .editable');e.innerHTML='<h2>Verified evidence briefing</h2><p>Example Domain is a public documentation placeholder. Synthetic amount 123.40.</p><table><thead><tr><th>Evidence</th><th>Status</th></tr></thead><tbody><tr><td>Public documentation page</td><td>Opened and adopted</td></tr><tr><td>Synthetic amount</td><td>123.40</td></tr></tbody></table><blockquote><p>Example Domain is a public documentation placeholder.</p></blockquote><p>Keep verified sources distinct from synthetic acceptance data.</p>';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('focusout',{bubbles:true}));})();void 0")
        try await clickElement("document.querySelector('[aria-label=\"新增工作页\"]')")
        try await clickElement("Array.from(document.querySelectorAll('.popover-menu button')).find(e=>e.textContent.includes('新对话'))")
        try await clickElement("document.querySelector('.right-panel:not([hidden]) textarea[aria-label=\"聊天草稿\"]')")
        type("Reply exactly OK. Synthetic connection test only.")
        let chat=try await sendVisibleChatAndWait();guard chat["status"] as? String=="succeeded" else{throw HostError.unavailable("Authentication/text scenario failed")}
        record("formal authenticated text through actual Chat UI",true);try await capture("formal-chat")
        // Real Search/Fetch, explicit resource adoption. Only synthetic/public context exists.
        try await clickElement("Array.from(document.querySelectorAll('.right-tabs button,[role=tab]')).find(e=>e.textContent.includes('发现资料'))")
        try await clickElement("document.querySelector('[aria-label=\"检索关键词\"]')");type("Example Domain")
        try await clickElement("document.querySelector('.right-panel:not([hidden]) button[aria-label=\"开始检索\"]')")
        _=try await formalJob("discover")
        try await wait("real research card"){(try? await self.elementVisible(".resource-card"))==true}
        try await capture("formal-research-before-adoption")
        try await clickPublicButton("插入本节",scope:".resource-card")
        record("formal search result explicitly adopted via UI",true)
        // Synthetic image imported via the normal native picker; CUA may drive this owned panel.
        let image=output.appendingPathComponent("formal-synthetic.png")
        guard let context=CGContext(data:nil,width:512,height:512,bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue) else{throw HostError.unavailable("Cannot allocate synthetic image")}
        context.setFillColor(CGColor(red:0,green:0,blue:1,alpha:1));context.fill(CGRect(x:0,y:0,width:256,height:512))
        context.setFillColor(CGColor(red:1,green:0,blue:0,alpha:1));context.fill(CGRect(x:256,y:0,width:256,height:512))
        guard let rendered=context.makeImage(),let data=NSBitmapImageRep(cgImage:rendered).representation(using:.png,properties:[:]) else{throw HostError.unavailable("Cannot encode synthetic image")}
        try data.write(to:image)
        try await formalActivateOwnedWindow()
        try await clickPublicButton("导入本地媒体",scope:"body")
        try await wait("native synthetic image picker"){self.activeNativePanel() is NSOpenPanel}
        guard let panel=activeNativePanel() as? NSOpenPanel else{throw HostError.unavailable("Media picker missing")}
        NSApp.activate(ignoringOtherApps:true)
        _=NSRunningApplication.current.activate(options:[.activateAllWindows,.activateIgnoringOtherApps])
        panel.makeKey()
        try await wait("formal media picker is foreground and key"){
            NSWorkspace.shared.frontmostApplication?.processIdentifier==getpid() && self.pickerKeyIsOwned(panel,folderPhase:false)
        }
        try await formalOperatorPicker(panel,expected:image,directory:false)
        try await wait("synthetic image verified by bundled decoder",seconds:60){guard let value=try? self.snapshot(),let media=value["media"] as? [[String:Any]] else{return false};return media.contains{$0["kind"] as? String=="image" && $0["state"] as? String=="verified"}}
        try await clickPublicButton("插入本节",scope:".library-card:has(img.media-thumb)")
        try await wait("synthetic image block explicitly inserted"){guard let value=try? self.snapshot(),let sections=value["sections"] as? [[String:Any]] else{return false};return sections.flatMap{$0["blocks"] as? [[String:Any]] ?? []}.contains{$0["kind"] as? String=="image"}}
        record("formal synthetic image explicitly inserted via UI",true)
        try await formalStage(true)
        try await fillPublicField("听众／受众","Synthetic testers reviewing evidence quality")
        try await fillPublicField("希望记住的一句话 · 必填","Separate verified public evidence from synthetic acceptance data")
        try await fillPublicField("目标页数","6")
        try await fillPublicField("必须保留","Keep 123.40, the evidence table, the Example Domain quotation and its source URL")
        try await fillPublicField("不要出现","Unverified claims or invented sources")
        try await fillPublicField("视觉描述","Clear evidence briefing with restrained color, readable tables and the verified reference image")
        _=try await evaluate(controller.workspace,"(()=>{const s=Array.from(document.querySelectorAll('.brief-pane label.field')).find(e=>e.querySelector('span')?.textContent==='语气')?.querySelector('select');if(!s)throw Error('Missing public generation tone selector');s.value='professional';s.dispatchEvent(new Event('change',{bubbles:true}));})();void 0")
        try await clickNativeOnlyElement("document.querySelector('.brief-pane details.block-picker summary')")
        try await wait("actual required content picker visible"){(try? await self.elementVisible(".brief-pane details.block-picker[open]"))==true}
        let required=try await evaluate(controller.workspace,"Array.from(document.querySelectorAll('.brief-pane .block-picker input[type=checkbox]')).filter(e=>!e.disabled).length") as? Int ?? 0
        guard required>=3 else{throw HostError.invalid("Representative generation requires adopted text, source and image blocks")}
        for index in 0..<required{try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.brief-pane .block-picker input[type=checkbox]')).filter(e=>!e.disabled)[\(index)]")}
        try await clickNativeOnlyElement("document.querySelector('.brief-pane details.block-picker summary')")
        try await wait("all adopted content blocks required by actual request"){(try? await self.evaluate(self.controller.workspace,"(()=>{const copy=document.querySelector('.request-copy')?.value??'';try{return JSON.parse(copy).生成要求?.requiredBlockIds?.length>=3}catch{return false}})()")) as? Bool==true}
        _=try await evaluate(controller.workspace,"(()=>{const s=document.querySelector('.reference-picker select');const option=s&&Array.from(s.options).find(e=>e.value);if(!option)throw Error('Missing verified visual reference option');s.value=option.value;s.dispatchEvent(new Event('change',{bubbles:true}));})();void 0")
        try await wait("selected actual reference image"){(try? await self.elementVisible(".reference-preview"))==true}
        try await capture("formal-brief-with-actual-reference-image")
        if arguments.contains("--formal-offline"),let session=try readSession(privateRoot){
         try JSONSerialization.data(withJSONObject:session.snapshot,options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("offline-synthetic-generation-snapshot.json"))
         let assetDirectory=session.root.appendingPathComponent("assets");if FileManager.default.fileExists(atPath:assetDirectory.path){try FileManager.default.copyItem(at:assetDirectory,to:output.appendingPathComponent("offline-synthetic-assets"))}
        }
        let generatedResult=try await formalGenerate("pptx")
        record("formal structured plan with actual image pixels produces real preview",true)
        try await capture("formal-generated-pptx-preview")
        try await formalExportActual(generatedResult,format:"pptx")
        try await capture("formal-exported-files")

        try await formalStage(false)
        let organizerSuffix=" ORGANIZER-REGENERATE-\(UUID().uuidString.prefix(8))"
        try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.doc-section.current .editable[aria-label=\"编辑内容\"]')).at(0)")
        type(organizerSuffix)
        try await wait("organizer edit checkpoints before real regeneration",seconds:90){guard let value=try? self.snapshot() else{return false};return String(describing:value["sections"] ?? "").contains(organizerSuffix)}
        let beforeOrganizerRegeneration=try await actualHTTPRequests().count
        guard beforeOrganizerRegeneration<17 else{throw HostError.denied("Formal request budget cannot accommodate organizer regeneration")}
        try await formalStage(true)
        let organizerRegenerated=try await formalGenerate("pptx")
        let afterOrganizerRegeneration=try await actualHTTPRequests().count
        guard afterOrganizerRegeneration==beforeOrganizerRegeneration+1 else{throw HostError.denied("Organizer regeneration did not dispatch exactly one real model request")}
        record("formal generation returns to organizer, edits content and regenerates with real model",true,"One additional actual model request; total \(afterOrganizerRegeneration)/17")
        try await capture("formal-organizer-regenerated-pptx-preview")
        try await formalExportActual(organizerRegenerated,format:"pptx")

        try await clickElement("Array.from(document.querySelectorAll('.preview-toolbar .segmented button')).find(e=>e.textContent==='编辑规划')")
        let originalTitle=try await evaluate(controller.workspace,"Array.from(document.querySelectorAll('.plan-editor label.field')).find(e=>e.querySelector('span')?.textContent==='本页标题')?.querySelector('input')?.value") as! String
        try await fillPublicField("本页标题",originalTitle+" · 已修改")
        let beforeRegenerate=try await actualHTTPRequests().count
        let previousPreview=try await evaluate(controller.workspace,"document.querySelector('.actual-preview')?.src??''") as? String ?? ""
        let previousJSON=String(data:try JSONSerialization.data(withJSONObject:[previousPreview]),encoding:.utf8)!
        _=try await evaluate(controller.workspace,"window.__nativeSmokeJobs={};void 0")
        try await clickPublicButton("按修改后的规划生成",scope:".preview-pane")
        let regenerated=try await formalJob("generate")
        try await clickElement("Array.from(document.querySelectorAll('.preview-toolbar .segmented button')).find(e=>e.textContent==='真实页面')")
        try await wait("locally regenerated preview",seconds:120){(try? await self.evaluate(self.controller.workspace,"(()=>{const e=document.querySelector('.actual-preview');if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&e.src!==\(previousJSON)[0]})()")) as? Bool==true}
        let afterRegenerate=try await actualHTTPRequests().count
        guard regenerated["status"] as? String=="succeeded",beforeRegenerate==afterRegenerate,let regeneratedResult=regenerated["result"] as? [String:Any] else{throw HostError.unavailable("Local plan regeneration failed or dispatched another model request")}
        record("edited plan regenerates locally without another model request",true,"Model HTTP count unchanged at \(afterRegenerate)")
        try await capture("formal-regenerated-pptx-preview")
        try await formalExportActual(regeneratedResult,format:"pptx")

        for format in ["docx","pdf","html"]{
            let formatJSON=String(data:try JSONSerialization.data(withJSONObject:[format]),encoding:.utf8)!
            _=try await evaluate(controller.workspace,"(()=>{const s=Array.from(document.querySelectorAll('.brief-pane label.field')).find(e=>e.querySelector('span')?.textContent==='输出格式')?.querySelector('select');if(!s)throw Error('Missing public output format selector');s.value=\(formatJSON)[0];s.dispatchEvent(new Event('change',{bubbles:true}));})();void 0")
            try await wait("public output format \(format) committed"){(try? await self.evaluate(self.controller.workspace,"(()=>{const s=Array.from(document.querySelectorAll('.brief-pane label.field')).find(e=>e.querySelector('span')?.textContent==='输出格式')?.querySelector('select');return s?.value===\(formatJSON)[0]})()")) as? Bool==true}
            let result=try await formalGenerate(format)
            try await capture("formal-generated-\(format)-preview")
            try await formalExportActual(result,format:format)
        }
        record("four output formats complete real generation preview and UI export",true,"PPTX, DOCX, PDF and HTML each produced actual renderer previews and hash-verified exports")

        // Cancellation of a configured task is labelled with the observed dispatch count.
        guard let session=try readSession(privateRoot),let sections=session.snapshot["sections"] as? [[String:Any]],let section=sections.first else{throw HostError.unavailable("Owned synthetic document metadata missing")}
        let beforeCancel=try await actualHTTPRequests().count
        let cancellation=try await bridge("tasks.start",["kind":"chat","documentRef":session.root.lastPathComponent,"input":["connectionId":connectionID,"snapshot":session.snapshot,"sectionId":section["id"]!,"scope":"section","prompt":"List integers slowly; synthetic cancellation check","history":[]]]) as! [String:Any]
        let cancelledID=cancellation["jobId"] as! String;_=try await bridge("tasks.cancel",["jobId":cancelledID]);let cancelled=try await completedJob(cancelledID)
        let afterCancel=try await actualHTTPRequests().count
        let noResult=cancelled["status"] as? String=="cancelled" && cancelled["result"]==nil
        record("formal configured task cancellation publishes no result",noResult,"Observed dispatches before cancel: \(afterCancel-beforeCancel)")
        guard noResult else{throw HostError.unavailable("Cancellation did not reach terminal cancelled state")}
        // Save/reopen through visible native panels, constrained to owned synthetic output.
        try await formalStage(false)
        let savedDirectory=output.appendingPathComponent("saved-synthetic",isDirectory:true)
        try FileManager.default.createDirectory(at:savedDirectory,withIntermediateDirectories:false)
        let savedFile=savedDirectory.appendingPathComponent("formal-roundtrip.html")
        let saveGrant=output.appendingPathComponent("native-save-grant.json")
        guard !FileManager.default.fileExists(atPath:savedFile.path),!FileManager.default.fileExists(atPath:saveGrant.path) else{throw HostError.denied("Formal save target or grant already exists")}
        clickNative(try nativeButton("primary"))
        try await wait("formal owned save panel appears",seconds:20){guard let panel=self.activeNativePanel() else{return false};return !(panel is NSOpenPanel)}
        guard let savePanel=activeNativePanel(),!(savePanel is NSOpenPanel) else{throw HostError.unavailable("Save panel missing")}
        try await waitForSavePickerReadiness("formal owned save panel is visible and key",stage:.mainPanel,panel:savePanel,seconds:15){SavePickerReadiness.mainPanel($0)}
        try await formalOperatorPicker(savePanel,expected:savedFile,directory:false)
        try await wait("saved synthetic content and exact save grant evidence",seconds:30){FileManager.default.fileExists(atPath:savedFile.path) && FileManager.default.fileExists(atPath:saveGrant.path) && self.controller.window?.isDocumentEdited==false}
        guard let grantData=try? Data(contentsOf:saveGrant),let grant=try? JSONSerialization.jsonObject(with:grantData) as? [String:Any],grant["exactFileMatches"] as? Bool==true else{throw HostError.denied("Save grant did not confirm the exact owned path")}
        guard try String(contentsOf:savedFile,encoding:.utf8).contains("123.40") else{throw HostError.denied("Synthetic save lost required content")}
        clickNative(try nativeButton("open"))
        try await wait("actual native reopen panel is visible and key",seconds:15){guard let panel=self.activeNativePanel() as? NSOpenPanel else{return false};return SavePickerReadiness.mainPanel(self.savePickerObservation(panel)).ready}
        guard let reopenPanel=activeNativePanel() as? NSOpenPanel else{throw HostError.unavailable("Reopen panel missing")}
        try await formalOperatorPicker(reopenPanel,expected:savedFile,directory:false)
        await pause(300)
        if let grant=activeNativePanel() as? NSOpenPanel,grant.canChooseDirectories{try await formalOperatorPicker(grant,expected:savedDirectory,directory:true)}
        try await wait("reopen operation fully completed",seconds:90){(try? await self.evaluate(self.controller.workspace,"!document.querySelector('.save-state.importing') && document.querySelector('[data-testid=document-editor]')?.textContent.includes('123.40')")) as? Bool==true}
        record("formal native HTML save and reopen retains synthetic content",true)
        try await capture("formal-saved-and-reopened")
        // A real provider invalid-model rejection and corrected retry, never an auth/balance retry.
        try await formalStage(false)
        var invalid=config;invalid["model"]="maviso-invalid-model-for-acceptance";_=try await bridge("models.save",["connection":invalid,"setDefault":true])
        try await clickElement("document.querySelector('[aria-label=\"新增工作页\"]')")
        try await clickElement("Array.from(document.querySelectorAll('.popover-menu button')).find(e=>e.textContent.includes('新对话'))")
        let recoveryPrompt="Reply exactly OK. Synthetic error recovery test."
        try await clickElement("document.querySelector('.right-panel:not([hidden]) textarea[aria-label=\"聊天草稿\"]')");type(recoveryPrompt)
        let draftBefore=try await evaluate(controller.workspace,"document.querySelector('.right-panel:not([hidden]) textarea[aria-label=\"聊天草稿\"]')?.value??''") as? String ?? ""
        guard draftBefore==recoveryPrompt else{throw HostError.invalid("Provider-error draft was not committed before dispatch")}
        let before=try await actualHTTPRequests().count;let negative=try await sendVisibleChatAndWait();let after=try await actualHTTPRequests().count
        guard AcceptanceEvidence.isInvalidModelRejection(job:negative,before:before,after:after) else{throw HostError.unavailable("Expected one actual invalid-model rejection; stop without blind retry")}
        let errorStateScript="""
        JSON.stringify((()=>{const root=document.querySelector('.right-panel:not([hidden]) .chat-pane');const draft=root?.querySelector('textarea[aria-label="聊天草稿"]')?.value??'';const errors=[...root.querySelectorAll('.inline-error[role="alert"],.job-inline.failed p')];const errorVisible=errors.some(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'&&!!e.textContent.trim()});return {draft,errorVisible}})())
        """
        try await wait("formal provider error remains visible without losing draft"){
            guard let raw=try? await self.evaluate(self.controller.workspace,errorStateScript) as? String,let data=raw.data(using:.utf8),let state=try? JSONSerialization.jsonObject(with:data) as? [String:Any] else{return false}
            return state["errorVisible"] as? Bool==true&&state["draft"] as? String==draftBefore
        }
        let errorRaw=try await evaluate(controller.workspace,errorStateScript) as? String ?? "{}"
        let errorState=try JSONSerialization.jsonObject(with:Data(errorRaw.utf8)) as? [String:Any] ?? [:]
        let errorVisible=errorState["errorVisible"] as? Bool==true,draftRetained=errorState["draft"] as? String==draftBefore
        record("formal provider error remains visible without losing draft",errorVisible&&draftRetained,"Visible provider error=\(errorVisible); unchanged draft=\(draftRetained)")
        guard errorVisible&&draftRetained else{throw HostError.unavailable("Provider error or retained draft was not visible in the actual Chat UI")}
        try await capture("formal-provider-error")
        _=try await bridge("models.save",["connection":config,"setDefault":true])
        let retryDraft=try await evaluate(controller.workspace,"document.querySelector('.right-panel:not([hidden]) textarea[aria-label=\"聊天草稿\"]')?.value??''") as? String ?? ""
        let recovered=try await sendVisibleChatAndWait()
        let correctedRetry=recovered["status"] as? String=="succeeded"&&retryDraft==draftBefore
        record("formal corrected model retries retained draft",correctedRetry,correctedRetry ? "Corrected retry reused the unchanged draft retained after the provider error":"Corrected retry did not succeed or did not reuse the retained draft")
        guard recovered["status"] as? String=="succeeded",retryDraft==draftBefore else{throw HostError.unavailable("Corrected-model retry failed or did not reuse the retained draft")}
        try await capture("formal-error-recovered")
        let requests=try await actualHTTPRequests();guard AcceptanceEvidence.hasSequentialHTTPTrace(requests) else{throw HostError.denied("Actual formal dispatch ledger invalid")}
        return ["status":"passed","http":requests,"maximum":17,"provider":provider,"baseURL":target.baseURL,"origin":origin,"model":modelID,"credentialRecipient":origin,"scope":"Actual Keychain config/read/update; native UI chat/Search/Fetch/adoption/reference-image structured generation/PPTX DOCX PDF HTML export/plan edit and local regeneration/provider400or404/corrected retry. Capability evidence derives from actual exercised operations; no synthetic API success." ]
 }
}
