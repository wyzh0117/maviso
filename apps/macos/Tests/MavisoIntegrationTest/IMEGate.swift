import AppKit
import Carbon
@testable import MavisoNative
import MavisoAcceptanceSupport

@MainActor
func runIMEPreflight() async throws {
 guard let verifier=NSApp.delegate as? IntegrationVerifier else{throw HostError.unavailable("Missing acceptance verifier delegate")}
 try await verifier.performIMEPreflight()
}

extension IntegrationVerifier{
 private func imeID(_ source:TISInputSource)->String?{
  guard let property=TISGetInputSourceProperty(source,kTISPropertyInputSourceID)else{return nil}
  return Unmanaged<CFString>.fromOpaque(property).takeUnretainedValue() as String
 }
 private func imeSelect(_ identifier:String)throws{
  guard let unmanaged=TISCreateInputSourceList(nil,false)else{throw HostError.unavailable("Cannot enumerate native input sources")}
  let list=unmanaged.takeRetainedValue()
  let source=(0..<CFArrayGetCount(list)).compactMap{index->TISInputSource? in
   guard let value=CFArrayGetValueAtIndex(list,index)else{return nil}
   return unsafeBitCast(value,to:TISInputSource.self)
  }.first{imeID($0)==identifier}
  guard let source else{throw HostError.unavailable("Required Pinyin input source is unavailable")}
  let status=TISSelectInputSource(source)
  guard status==noErr else{throw HostError.unavailable("Cannot select Pinyin input source: \(status)")}
 }
 private func imeKey(_ code:CGKeyCode,modifiers:CGEventFlags=[])async throws{
  guard let source=CGEventSource(stateID:.hidSystemState),let down=CGEvent(keyboardEventSource:source,virtualKey:code,keyDown:true),let up=CGEvent(keyboardEventSource:source,virtualKey:code,keyDown:false)else{throw HostError.unavailable("Cannot construct native IME key event")}
  down.flags=modifiers;up.flags=modifiers
  down.post(tap:.cghidEventTap);try await Task.sleep(nanoseconds:70_000_000);up.post(tap:.cghidEventTap);try await Task.sleep(nanoseconds:90_000_000)
 }
 private func imeType(_ letters:String)async throws{
  let codes:[Character:CGKeyCode]=["a":0,"b":11,"c":8,"d":2,"e":14,"f":3,"g":5,"h":4,"i":34,"j":38,"k":40,"l":37,"m":46,"n":45,"o":31,"p":35,"q":12,"r":15,"s":1,"t":17,"u":32,"v":9,"w":13,"x":7,"y":16,"z":6]
  for letter in letters{guard let code=codes[letter] else{throw HostError.invalid("Unsupported IME probe letter")};try await imeKey(code)}
 }
 private func imeState()async throws->[String:Any]{
  let raw=try await evaluate(controller.workspace,"JSON.stringify({active:window.__imeComposition===true,starts:window.__imeEvents?.filter(e=>e.type==='compositionstart').length??0,updates:window.__imeEvents?.filter(e=>e.type==='compositionupdate').length??0,ends:window.__imeEvents?.filter(e=>e.type==='compositionend').length??0,trustedKeys:window.__imeEvents?.filter(e=>e.type==='keydown'&&e.trusted).length??0,keys:(window.__imeEvents??[]).filter(e=>e.type==='keydown').map(e=>({key:e.key,code:e.code,meta:e.meta,composing:e.composing,trusted:e.trusted})),text:document.querySelector('.doc-section.current .editable[aria-label=\"编辑内容\"]')?.textContent??''})") as? String ?? "{}"
  return try JSONSerialization.jsonObject(with:Data(raw.utf8)) as? [String:Any] ?? [:]
 }
 private func imeTextWait(_ name:String,_ needle:String)async throws{
  try await wait(name,seconds:30){
   let state=try? await self.imeState()
   return (state?["text"] as? String ?? "").contains(needle)
  }
 }
 private func snapshotJSON(_ snapshot:[String:Any])->String{
  guard let data=try? JSONSerialization.data(withJSONObject:snapshot,options:[.fragmentsAllowed])else{return ""}
  return String(decoding:data,as:UTF8.self)
 }
 func performIMEPreflight()async throws{
  let identifier="com.apple.inputmethod.SCIM.ITABC"
  var previous:String?
  if let current=TISCopyCurrentKeyboardInputSource(){previous=imeID(current.takeRetainedValue())}
  defer{
   if let previous{try? imeSelect(previous)}
  }
  try await newDocumentForAcceptance("IME native new")
  try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.doc-section.current .insert-row button')).find(button=>button.textContent.trim()==='正文')")
  try await clickNativeOnlyElement("document.querySelector('.doc-section.current .editable[aria-label=\"编辑内容\"]')")
  try imeSelect(identifier)
  NSApp.activate(ignoringOtherApps:true);controller.window?.makeKeyAndOrderFront(nil);_=NSRunningApplication.current.activate(options:[.activateAllWindows]);await pause(300)
  _=try await evaluate(controller.workspace,"(()=>{window.__imeEvents=[];window.__imeComposition=false;const editor=document.querySelector('.doc-section.current .editable[aria-label=\"编辑内容\"]');for(const type of ['compositionstart','compositionupdate','compositionend'])editor.addEventListener(type,event=>{window.__imeEvents.push({type,data:event.data??''});if(type==='compositionstart')window.__imeComposition=true;if(type==='compositionend')window.__imeComposition=false});editor.addEventListener('keydown',event=>window.__imeEvents.push({type:'keydown',key:event.key,code:event.code,meta:event.metaKey,composing:window.__imeComposition,trusted:event.isTrusted}),true);void 0})()")
  mark("IME Pinyin composition shortcut safety")
  try await imeType("nihao")
  try await wait("real Pinyin composition starts"){let state=try? await self.imeState();return (state?["active"] as? Bool)==true && (state?["starts"] as? Int ?? 0)>=1}
  await pause(450)
  try await capture("ime-pinyin-composition")
  try await imeKey(11,modifiers:.maskCommand)
  await pause(250)
  let composing=try await imeState(),composingSnapshot=String(describing:try snapshot()!)
  let shortcutSuppressed=(composing["active"] as? Bool)==true && !composingSnapshot.contains("<b>") && !composingSnapshot.contains("<strong>")
  let compositionShortcut=(composing["keys"] as? [[String:Any]] ?? []).contains{($0["key"] as? String)?.lowercased()=="b" && ($0["meta"] as? Bool)==true && ($0["composing"] as? Bool)==true && ($0["trusted"] as? Bool)==true}
  record("O04 real Pinyin composition suppresses Cmd+B until commit",shortcutSuppressed && compositionShortcut)
  try await imeKey(53)
  try await wait("Pinyin Escape cancels shortcut composition"){let state=try? await self.imeState();return (state?["active"] as? Bool)==false}

  mark("IME Pinyin fresh candidate commit")
  try await imeType("nihao")
  try await wait("fresh real Pinyin composition starts"){let state=try? await self.imeState();return (state?["active"] as? Bool)==true && (state?["starts"] as? Int ?? 0)>=2}
  await pause(300)
  try await capture("ime-pinyin-candidate")
  try await imeKey(49)
  try await wait("Pinyin Space selects native Chinese candidate"){let state=try? await self.imeState();return (state?["active"] as? Bool)==false}
  try await imeTextWait("Pinyin nihao commits through real IME","你好")
  try await capture("ime-pinyin-committed")
  let committed=try await imeState()
  record("O04 real Pinyin composition commits native Chinese text",(committed["ends"] as? Int ?? 0)>=2 && (committed["text"] as? String ?? "").contains("你好"),"starts=\(committed["starts"] ?? 0), updates=\(committed["updates"] ?? 0), ends=\(committed["ends"] ?? 0), text=\(committed["text"] ?? "")")
  var persisted=false
  do{try await editorWait("Pinyin committed text reaches native recovery snapshot"){self.snapshotJSON($0).contains("你好")};persisted=true}catch{}
  let persistedSnapshot=try snapshot().map(snapshotJSON) ?? "missing"
  record("O04 real Pinyin committed text reaches native recovery snapshot",persisted,persistedSnapshot)

  mark("IME Pinyin composition cancellation")
  try await imeType("ceshi")
  try await wait("third real Pinyin composition starts"){let state=try? await self.imeState();return (state?["active"] as? Bool)==true && (state?["starts"] as? Int ?? 0)>=3}
  try await imeKey(53)
  try await wait("Pinyin Escape cancels composition"){let state=try? await self.imeState();return (state?["active"] as? Bool)==false}
  let cancelled=try await imeState()
  record("O04 real Pinyin Escape cancels without committing text",(cancelled["ends"] as? Int ?? 0)>=3 && !(cancelled["text"] as? String ?? "").contains("测试") && (cancelled["text"] as? String ?? "").contains("你好"))

  mark("IME Pinyin continuous editing")
  try await imeType("zaijian")
  try await wait("continuous Pinyin composition starts"){let state=try? await self.imeState();return (state?["active"] as? Bool)==true && (state?["starts"] as? Int ?? 0)>=4}
  try await imeKey(49)
  try await wait("second Pinyin Space selects native Chinese candidate"){let state=try? await self.imeState();return (state?["active"] as? Bool)==false}
  try await imeTextWait("second Pinyin phrase commits continuously","你好再见")
  let final=try await imeState()
  record("O04 real Pinyin supports continuous composition and trusted key input",(final["starts"] as? Int ?? 0)>=4 && (final["ends"] as? Int ?? 0)>=4 && (final["trustedKeys"] as? Int ?? 0)>0 && (final["text"] as? String ?? "").contains("你好再见"),"starts=\(final["starts"] ?? 0), updates=\(final["updates"] ?? 0), ends=\(final["ends"] ?? 0), text=\(final["text"] ?? "")")
  try await capture("ime-pinyin-continuous-final")
 }
}
