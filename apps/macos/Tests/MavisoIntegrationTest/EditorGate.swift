import AppKit
@testable import MavisoNative
import MavisoAcceptanceSupport

extension IntegrationVerifier{
 func editorKey(_ characters:String,code:UInt16,modifiers:NSEvent.ModifierFlags=[]){guard let window=controller.window else{return};key(characters,code:code,modifiers:modifiers,window:window)}
 func editorHIDPoint(_ rootPoint:NSPoint)->CGPoint?{
  guard let window=controller.window,let root=window.contentView,let screen=window.screen,let number=screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else{return nil}
  let appPoint=window.convertToScreen(NSRect(origin:root.convert(rootPoint,to:nil),size:.zero)).origin,bounds=CGDisplayBounds(CGDirectDisplayID(number.uint32Value))
  return CGPoint(x:bounds.minX+appPoint.x-screen.frame.minX,y:bounds.minY+screen.frame.maxY-appPoint.y)
 }
 func editorHIDDrag(_ from:NSPoint,_ to:NSPoint)async throws{
  NSApp.activate(ignoringOtherApps:true);controller.window?.makeKeyAndOrderFront(nil);_=NSRunningApplication.current.activate(options:[.activateAllWindows,.activateIgnoringOtherApps]);await pause(150)
  guard let source=CGEventSource(stateID:.hidSystemState),let start=editorHIDPoint(from),let end=editorHIDPoint(to)else{throw HostError.unavailable("Missing native selection HID geometry")}
  if let move=CGEvent(mouseEventSource:source,mouseType:.mouseMoved,mouseCursorPosition:start,mouseButton:.left){move.post(tap:.cghidEventTap)}
  try await Task.sleep(nanoseconds:50_000_000)
  guard let down=CGEvent(mouseEventSource:source,mouseType:.leftMouseDown,mouseCursorPosition:start,mouseButton:.left),let up=CGEvent(mouseEventSource:source,mouseType:.leftMouseUp,mouseCursorPosition:end,mouseButton:.left)else{throw HostError.unavailable("Cannot construct native selection pointer")}
  down.post(tap:.cghidEventTap);try await Task.sleep(nanoseconds:80_000_000)
  for step in 1...12{
   let fraction=CGFloat(step)/12
   let position=CGPoint(x:start.x+(end.x-start.x)*fraction,y:start.y+(end.y-start.y)*fraction)
   if let drag=CGEvent(mouseEventSource:source,mouseType:.leftMouseDragged,mouseCursorPosition:position,mouseButton:.left){drag.post(tap:.cghidEventTap)}
   try await Task.sleep(nanoseconds:25_000_000)
  }
  up.post(tap:.cghidEventTap);try await Task.sleep(nanoseconds:150_000_000)
 }
 func editorScreenWindow(_ point:CGPoint,expectedWindow:Int)->(owned:Bool,detail:String){
  let windows=CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [[String:Any]] ?? []
  for info in windows{
   guard let rawBounds=info[kCGWindowBounds as String] as? [String:Any],let number=info[kCGWindowNumber as String] as? Int else{continue}
   let owner=info[kCGWindowOwnerName as String] as? String ?? "?"
   let alpha=info[kCGWindowAlpha as String] as? Double ?? 1
   let bounds=CGRect(x:rawBounds["X"] as? Double ?? 0,y:rawBounds["Y"] as? Double ?? 0,width:rawBounds["Width"] as? Double ?? 0,height:rawBounds["Height"] as? Double ?? 0)
   guard alpha > 0,owner != "Dock",owner != "Window Server Cursor" else{continue}
   let blocks=AcceptanceInput.screenWindowBlocksHIDInput(windowNumber:number,ownerName:owner,alpha:alpha,bounds:bounds,point:point,expectedWindow:expectedWindow)
   guard AcceptanceInput.screenWindowReportsHIDHit(windowNumber:number,expectedWindow:expectedWindow,containsPoint:bounds.contains(point),blocksHIDInput:blocks) else{continue}
   let name=info[kCGWindowName as String] as? String ?? ""
   return (number==expectedWindow,"\(number):owner=\(owner):name=\(name):layer=\(info[kCGWindowLayer as String] ?? 0):alpha=\(alpha):pid=\(info[kCGWindowOwnerPID as String] ?? 0):bounds=\(bounds)")
  }
  return (false,"none(expected=\(expectedWindow))")
 }
 func editorRequireScreenOwnership(_ point:CGPoint,window:NSWindow)async throws{
  let deadline=Date().addingTimeInterval(5)
  var last=""
  repeat{
   let hit=editorScreenWindow(point,expectedWindow:window.windowNumber)
   if hit.owned{
    print("NATIVE SELECT SCREEN OWNERSHIP point=\(point) owner=\(hit.detail)")
    return
   }
   if hit.detail != last{print("NATIVE SELECT SCREEN OWNERSHIP waiting point=\(point) blocked=\(hit.detail)");last=hit.detail}
   try? await Task.sleep(nanoseconds:100_000_000)
  }while Date()<deadline
  throw HostError.unavailable("Native select HID point \(point) is covered by \(last); dismiss the external window and retry")
 }
 func editorNativeSelect(_ expression:String,offset:Int=1)async throws{
  guard offset != 0 else{throw HostError.invalid("Native select offset must change the selected value")}
  guard CGPreflightScreenCaptureAccess()else{throw HostError.unavailable("Existing screen-capture authorization is required; no permission prompt is raised")}
  guard let window=controller.window else{throw HostError.unavailable("Missing native select window")}
  NSApp.activate(ignoringOtherApps:true);window.makeKeyAndOrderFront(nil)
  guard NSRunningApplication.current.activate(options:[.activateAllWindows])else{throw HostError.unavailable("Cannot activate native select host process")}
  try await wait("native select foreground key window",seconds:5){
   AcceptanceInput.permitsHIDWindowInput(applicationActive:NSApp.isActive,isForegroundProcess:NSWorkspace.shared.frontmostApplication?.processIdentifier==getpid(),windowVisible:window.isVisible,windowKey:window.isKeyWindow,hasAttachedSheet:window.attachedSheet != nil,hasModalWindow:NSApp.modalWindow != nil)
  }
  _=try await evaluate(controller.workspace,"(()=>{const e=(\(expression));if(!e)throw Error('Missing native select');e.scrollIntoView({block:'center',behavior:'instant'});})();void 0")
  let optionText=try await evaluate(controller.workspace,"JSON.stringify(Array.from((\(expression)).options).map(o=>({value:o.value,text:o.text,selected:o.selected})))") as? String ?? "unavailable"
  print("NATIVE SELECT OPTIONS "+optionText)
  let token="mavisoSelect"+UUID().uuidString.replacingOccurrences(of:"-",with:"")
  let cleanup="document.removeEventListener('mousedown',window.\(token)Handler,true);document.removeEventListener('pointerdown',window.\(token)Handler,true);document.querySelectorAll('[data-\(token)]').forEach(e=>e.removeAttribute('data-\(token)'));delete window.\(token);delete window.\(token)Handler;delete window.\(token)Expected;void 0"
  let hoverRaw=try await evaluate(controller.workspace,"JSON.stringify((()=>{const b=(\(expression)).closest('.content-block')||(\(expression)),r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})())") as? String ?? "{}"
  let hoverPoint=try JSONSerialization.jsonObject(with:Data(hoverRaw.utf8)) as? [String:Double] ?? [:]
  if let hoverX=hoverPoint["x"],let hoverY=hoverPoint["y"]{mouse(.mouseMoved,at:NSPoint(x:controller.workspace.frame.minX+hoverX*controller.workspace.pageZoom,y:controller.workspace.frame.minY+hoverY*controller.workspace.pageZoom))}
  await pause(350)
  mark("native select geometry")
  let raw=try await evaluate(controller.workspace,"JSON.stringify((()=>{try{const e=(\(expression)),r=e.getBoundingClientRect();if(r.width<=0||r.height<=0)throw Error('Empty native select geometry');const x=r.x+r.width*.5,y=r.y+r.height/2;if(x<0||y<0||x>=innerWidth||y>=innerHeight)throw Error('Native select outside viewport point='+JSON.stringify({x,y})+' viewport='+JSON.stringify({width:innerWidth,height:innerHeight}));const h=document.elementFromPoint(x,y);if(!h||!(h===e||e.contains(h)))throw Error('Obscured native select target='+e.tagName+'.'+e.className+' rect='+JSON.stringify({x:r.x,y:r.y,width:r.width,height:r.height})+' hit='+(h?.tagName??'none')+'.'+(h?.className??'')+' point='+JSON.stringify({x,y}));return {x,y,rect:{x:r.x,y:r.y,width:r.width,height:r.height},hit:h===e?'select':h.tagName+'.'+h.className,hits:document.elementsFromPoint(x,y).slice(0,3).map(n=>n.tagName+'.'+n.className),disabled:e.disabled,pointerEvents:getComputedStyle(e).pointerEvents,viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio}}}catch(error){return {error:String(error)}}})())") as? String ?? "{}"
  let point=try JSONSerialization.jsonObject(with:Data(raw.utf8)) as! [String:Any]
  if let detail=point["error"] as? String{throw HostError.invalid("Native select geometry: \(detail)")}
  let frame=controller.workspace.frame
  guard let root=window.contentView,let screen=window.screen,let number=screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber,let x=point["x"] as? Double,let y=point["y"] as? Double else{throw HostError.unavailable("Missing native select HID geometry")}
  let rootPoint=NSPoint(x:frame.minX+x*controller.workspace.pageZoom,y:frame.minY+y*controller.workspace.pageZoom)
  func appKitHitChain(_ initial:NSView)->[String]{
   var chain:[String]=[],view:NSView?=initial
   while let current=view,chain.count<12{
    let frame=current.convert(current.bounds,to:root)
    chain.append("\(Swift.type(of:current))(frame=\(frame),hidden=\(current.isHiddenOrHasHiddenAncestor),alpha=\(current.alphaValue),clips=\(current.clipsToBounds))")
    guard let parent=current.superview else{break}
    view=current.hitTest(parent.convert(rootPoint,from:root))
    if view===current{break}
   }
   return chain
  }
  let hitChain=appKitHitChain(root)
  print("NATIVE SELECT APPKIT root=\(rootPoint) chain=\(hitChain)")
  guard root.hitTest(root.convert(rootPoint,to:root.superview)) === controller.workspace else{throw HostError.unavailable("Native select HID point is not owned by the workspace WebView")}
  let appPoint=window.convertToScreen(NSRect(origin:root.convert(rootPoint,to:nil),size:.zero)).origin
  let bounds=CGDisplayBounds(CGDirectDisplayID(number.uint32Value)),cg=CGPoint(x:bounds.minX+appPoint.x-screen.frame.minX,y:bounds.minY+screen.frame.maxY-appPoint.y)
  try await editorRequireScreenOwnership(cg,window:window)
  guard let source=CGEventSource(stateID:.hidSystemState),let move=CGEvent(mouseEventSource:source,mouseType:.mouseMoved,mouseCursorPosition:cg,mouseButton:.left),let down=CGEvent(mouseEventSource:source,mouseType:.leftMouseDown,mouseCursorPosition:cg,mouseButton:.left) else{throw HostError.unavailable("Cannot construct native select pointer")}
  var trustedAtTarget=false
  let monitor=NSEvent.addLocalMonitorForEvents(matching:[.leftMouseDown]){ event in
   if event.window===window{
    let appPoint=window.convertToScreen(NSRect(origin:event.locationInWindow,size:.zero)).origin,bounds=CGDisplayBounds(CGDirectDisplayID(number.uint32Value))
    let point=CGPoint(x:bounds.minX+appPoint.x-screen.frame.minX,y:bounds.minY+screen.frame.maxY-appPoint.y)
    if hypot(point.x-cg.x,point.y-cg.y)<=4{trustedAtTarget=true}
   }
   return event
  }
  defer{NSEvent.removeMonitor(monitor)}
  mark("native select trusted pointer")
  do{
   _=try await evaluate(controller.workspace,"(()=>{const e=(\(expression));window.\(token)={downs:0,events:[],before:e.value,options:Array.from(e.options).map(o=>o.value)};window.\(token)Expected=window.\(token).options[Math.max(0,Math.min(e.selectedIndex+\(offset),e.options.length-1))];if(window.\(token)Expected===e.value)throw Error('Native select option does not change the selected value');window.\(token)Handler=event=>{if(event.isTrusted){window.\(token).events.push({type:event.type,target:event.target===e?'select':event.target.closest?.('[data-\(token)]')?.tagName??String(event.target.tagName),x:event.clientX,y:event.clientY});if(event.target.closest('[data-\(token)]'))window.\(token).downs++}};e.setAttribute('data-\(token)','1');document.addEventListener('mousedown',window.\(token)Handler,true);document.addEventListener('pointerdown',window.\(token)Handler,true)})();void 0")
   print("NATIVE SELECT TARGET dom=\(raw) screen=\(cg) app=\(appPoint)")
   let immediateRaw=try await evaluate(controller.workspace,"JSON.stringify((()=>{const e=(\(expression)),r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);return {x,y,hit:h===e?'select':h?.tagName+'.'+h?.className,disabled:e.disabled,pointerEvents:getComputedStyle(e).pointerEvents}})())") as? String ?? "unavailable"
   print("NATIVE SELECT IMMEDIATE \(immediateRaw)")
   move.post(tap:.cghidEventTap);await pause(80)
   let ownership=editorScreenWindow(cg,expectedWindow:window.windowNumber)
   guard ownership.owned else{throw HostError.unavailable("Native select HID point \(cg) became covered by \(ownership.detail) before leftMouseDown; dismiss the external window and retry")}
   print("NATIVE SELECT BEFORE DOWN screen=\(ownership.detail) sourceButtons=\(CGEventSource.buttonState(.hidSystemState, button: .left)) pressed=\(NSEvent.pressedMouseButtons)")
   down.post(tap:.cghidEventTap)
   var committed=false
   defer{
    if !committed{for keyDown in [true,false]{if let escape=CGEvent(keyboardEventSource:source,virtualKey:53,keyDown:keyDown){escape.flags=[];escape.post(tap:.cghidEventTap)}}}
    if let up=CGEvent(mouseEventSource:source,mouseType:.leftMouseUp,mouseCursorPosition:cg,mouseButton:.left){up.post(tap:.cghidEventTap)}
   }
   try await wait("native select trusted pointer delivery",seconds:2){
    guard let raw=try? await self.evaluate(self.controller.workspace,"JSON.stringify(window.\(token))") as? String,let state=try? JSONSerialization.jsonObject(with:Data(raw.utf8)) as? [String:Any] else{return false}
    return state["downs"] as? Int==2
   }
   let opened=try await evaluate(controller.workspace,"JSON.stringify({active:document.activeElement===(\(expression)),state:window.\(token)})") as? String ?? "unavailable"
   print("NATIVE SELECT OPEN "+opened)
   let selectionKeys=(0..<abs(offset)).map{_ in CGKeyCode(offset<0 ? 126:125)}+[CGKeyCode(36)]
   for code in selectionKeys{
    for keyDown in [true,false]{
     if let event=CGEvent(keyboardEventSource:source,virtualKey:code,keyDown:keyDown){event.flags=[];event.post(tap:.cghidEventTap)}
     try await Task.sleep(nanoseconds:140_000_000)
    }
    try await Task.sleep(nanoseconds:200_000_000)
   }
   try await wait("native select value commit",seconds:8){
    guard let raw=try? await self.evaluate(self.controller.workspace,"JSON.stringify({value:(\(expression)).value,expected:window.\(token)Expected,state:window.\(token)})") as? String,let data=try? JSONSerialization.jsonObject(with:Data(raw.utf8)) as? [String:Any] else{return false}
    return data["value"] as? String==data["expected"] as? String
   }
   committed=true
   try await Task.sleep(nanoseconds:250_000_000)
   mark("native select commit verification")
   let finalRaw=try await evaluate(controller.workspace,"JSON.stringify({value:(\(expression)).value,expected:window.\(token)Expected,state:window.\(token)})") as? String ?? "unavailable"
   print("NATIVE SELECT FINAL "+finalRaw)
   let changed=try await evaluate(controller.workspace,"(()=>{const e=(\(expression));return e.value===window.\(token)Expected&&e.value!==window.\(token).before})()") as? Bool ?? false
   guard trustedAtTarget else{throw HostError.unavailable("Native select did not receive a trusted AppKit mousedown at its verified geometry")}
   guard changed else{throw HostError.invalid("Native select did not commit a changed value")}
   _=try await evaluate(controller.workspace,cleanup)
  }catch{
   let failureRaw=try? await evaluate(controller.workspace,"JSON.stringify({state:window.\(token),active:document.activeElement?.tagName+'.'+document.activeElement?.className,hit:(()=>{const e=(\(expression)),r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return h===e?'select':h?.tagName+'.'+h?.className})(),disabled:(\(expression)).disabled})") as? String
   let screen=editorScreenWindow(cg,expectedWindow:window.windowNumber)
   print("NATIVE SELECT FAILURE dom=\(failureRaw ?? "unavailable") trustedAtTarget=\(trustedAtTarget) screen=\(screen.detail) sourceButtons=\(CGEventSource.buttonState(.hidSystemState, button: .left)) pressed=\(NSEvent.pressedMouseButtons) modal=\(String(describing:NSApp.modalWindow))")
   _=try? await evaluate(controller.workspace,cleanup)
   throw error
  }
 }
 func editorWait(_ name:String,_ condition:@escaping([String:Any])->Bool)async throws{
  try await wait(name,seconds:30){guard let snapshot=try? self.snapshot()else{return false};return condition(snapshot)}
 }
 func editorBlocks(_ snapshot:[String:Any])->[[String:Any]]{
  (snapshot["sections"] as? [[String:Any]] ?? []).flatMap{$0["blocks"] as? [[String:Any]] ?? []}
 }
 func editorAddParagraph(_ marker:String)async throws{
  try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.doc-section.current .insert-row button')).find(button=>button.textContent.trim()==='正文')")
  try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.doc-section.current .editable[aria-label=\"编辑内容\"]')).at(-1)")
  type(marker)
  try await editorWait("editor paragraph checkpoint"){String(describing:$0).contains(marker)}
 }
 func runEditorPreflight()async throws{
  try await newDocumentForAcceptance("editor acceptance native new")
  let empty=(try await evaluate(controller.workspace,"!!document.querySelector('.doc-section .empty-section')")) as? Bool ?? false
  record("C03 new document exposes the real empty-section state",empty)
  try await editorAddParagraph("C02-FIRST")
  try await editorAddParagraph("C02-SECOND")
  let dragSnapshot=try snapshot()!
  let dragBlocks=((dragSnapshot["sections"] as? [[String:Any]] ?? []).first?["blocks"] as? [[String:Any]] ?? [])
  let dragFirstID=dragBlocks[0]["id"] as! String,dragSecondID=dragBlocks[1]["id"] as! String
  _=try await evaluate(controller.workspace,"document.querySelector('#block-\(dragSecondID)').scrollIntoView({block:'center',behavior:'instant'})")
  let dragHover=try await evaluate(controller.workspace,"JSON.stringify((()=>{const b=document.querySelector('#block-\(dragSecondID)'),r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})())") as? String ?? "{}"
  let dragHoverPoint=try JSONSerialization.jsonObject(with:Data(dragHover.utf8)) as! [String:Double],dragFrame=controller.workspace.frame,dragZoom=controller.workspace.pageZoom
  mouse(.mouseMoved,at:NSPoint(x:dragFrame.minX+(dragHoverPoint["x"] ?? 0)*dragZoom,y:dragFrame.minY+(dragHoverPoint["y"] ?? 0)*dragZoom));await pause(250)
  let dragGeometry=try await evaluate(controller.workspace,"JSON.stringify((()=>{const handle=document.querySelector('#block-\(dragSecondID) .editor-grip'),target=document.querySelector('#block-\(dragFirstID)'),h=handle.getBoundingClientRect(),t=target.getBoundingClientRect(),x=h.x+h.width/2,y=h.y+h.height/2,hit=document.elementFromPoint(x,y);if(!hit||!handle.contains(hit))throw Error('Obscured drag handle');return {startX:x,startY:y,endX:t.x+t.width/2,endY:t.y+8}})())") as? String ?? "{}"
  let dragPoint=try JSONSerialization.jsonObject(with:Data(dragGeometry.utf8)) as! [String:Double]
  try await editorHIDDrag(NSPoint(x:dragFrame.minX+(dragPoint["startX"] ?? 0)*dragZoom,y:dragFrame.minY+(dragPoint["startY"] ?? 0)*dragZoom),NSPoint(x:dragFrame.minX+(dragPoint["endX"] ?? 0)*dragZoom,y:dragFrame.minY+(dragPoint["endY"] ?? 0)*dragZoom))
  try await editorWait("content block reordered through native HID drag"){
   let blocks=($0["sections"] as? [[String:Any]] ?? []).first?["blocks"] as? [[String:Any]] ?? []
   return blocks.count==2 && blocks[0]["id"] as? String==dragSecondID && blocks[1]["id"] as? String==dragFirstID
  }
  record("C02 content block reorders through a strict native HID drag",true)
  try await clickNativeOnlyElement("document.querySelector('#block-\(dragFirstID) .editable')")
  editorKey("z",code:6,modifiers:[.command])
  try await editorWait("native undo restores HID drag order"){
   let blocks=($0["sections"] as? [[String:Any]] ?? []).first?["blocks"] as? [[String:Any]] ?? []
   return blocks.count==2 && blocks[0]["id"] as? String==dragFirstID && blocks[1]["id"] as? String==dragSecondID
  }
  record("C02 native undo restores HID drag order",true)
  let initial=try snapshot()!
  let initialSections=initial["sections"] as! [[String:Any]]
  let initialBlocks=initialSections[0]["blocks"] as! [[String:Any]]
  let firstID=initialBlocks[0]["id"] as! String
  let secondID=initialBlocks[1]["id"] as! String
  try await clickNativeOnlyElement("document.querySelector('#block-\(secondID) button[aria-label=\"上移内容块\"]')")
  try await editorWait("content block moved up through native click"){
   let sections=$0["sections"] as? [[String:Any]] ?? []
   let blocks=sections.first?["blocks"] as? [[String:Any]] ?? []
   return blocks.count==2 && blocks[0]["id"] as? String==secondID && blocks[1]["id"] as? String==firstID
  }
  record("C02 content block moves through a strict native control click",true)
  try await clickNativeOnlyElement("document.querySelector('#block-\(secondID) .editable')")
  editorKey("z",code:6,modifiers:[.command])
  try await editorWait("native undo restores block order"){
   let sections=$0["sections"] as? [[String:Any]] ?? []
   let blocks=sections.first?["blocks"] as? [[String:Any]] ?? []
   return blocks.count==2 && blocks[0]["id"] as? String==firstID && blocks[1]["id"] as? String==secondID
  }
  record("C02 Cmd+Z undoes a native structural edit",true)
  try await clickNativeOnlyElement("document.querySelector('#block-\(firstID) .editable')")
  editorKey("Z",code:6,modifiers:[.command,.shift])
  try await editorWait("native redo reapplies block order"){
   let sections=$0["sections"] as? [[String:Any]] ?? []
   let blocks=sections.first?["blocks"] as? [[String:Any]] ?? []
   return blocks.count==2 && blocks[0]["id"] as? String==secondID && blocks[1]["id"] as? String==firstID
  }
  record("C02 Cmd+Shift+Z redoes a native structural edit",true)
  try await clickNativeOnlyElement("document.querySelector('.add-section')")
  try await editorWait("second chapter added through native click"){
   ($0["sections"] as? [[String:Any]] ?? []).count==2
  }
  record("C02 chapter creation uses a strict native control click",true)
  try await clickNativeOnlyElement("document.querySelector('#block-\(firstID) .editable')")
  try await editorNativeSelect("document.querySelector('#block-\(secondID) select[aria-label=\"移动到章节\"]')")
  try await editorWait("content block moves across sections through native select"){
   let sections=$0["sections"] as? [[String:Any]] ?? []
   return sections.count==2 && (sections[1]["blocks"] as? [[String:Any]] ?? []).contains{$0["id"] as? String==secondID}
  }
  record("C02 content block moves across chapters without losing its ID",true)
  try await clickNativeOnlyElement("document.querySelector('#block-\(secondID) button[aria-label=\"移除内容块（不删除文件）\"]')")
  try await editorWait("content block deleted through native click"){!self.editorBlocks($0).contains{$0["id"] as? String==secondID}}
  try await clickNativeOnlyElement("document.querySelector('#block-\(firstID) .editable')")
  editorKey("z",code:6,modifiers:[.command])
  try await editorWait("native undo restores deleted content block"){self.editorBlocks($0).contains{$0["id"] as? String==secondID}}
  record("C02 deleting a content block is recoverable with native undo",true)
  try await clickNativeOnlyElement("document.querySelector('#block-\(firstID) .editable')")
  editorKey("Z",code:6,modifiers:[.command,.shift])
  try await editorWait("native redo reapplies content block deletion"){!self.editorBlocks($0).contains{$0["id"] as? String==secondID}}
  record("C02 native redo reapplies content block deletion",true)

  let chapterOrder=(try snapshot())!["sections"] as! [[String:Any]]
  let firstChapterID=chapterOrder[0]["id"] as! String,secondChapterID=chapterOrder[1]["id"] as! String
  try await clickNativeOnlyElement("document.querySelector('.doc-section[data-editor-section] button[aria-label=\"下移章节\"]')")
  try await editorWait("section moved down through native click"){
   let sections=$0["sections"] as? [[String:Any]] ?? []
   return sections.count==2 && sections[0]["id"] as? String==secondChapterID && sections[1]["id"] as? String==firstChapterID
  }
  record("C02 chapter order changes through a strict native control click",true)
  try await clickNativeOnlyElement("document.querySelector('.doc-section.current .editable')")
  editorKey("z",code:6,modifiers:[.command])
  try await editorWait("native undo restores chapter order"){
   let sections=$0["sections"] as? [[String:Any]] ?? []
   return sections.count==2 && sections[0]["id"] as? String==firstChapterID && sections[1]["id"] as? String==secondChapterID
  }
  record("C02 native undo restores chapter order",true)

  try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.doc-section.current .insert-row button')).find(button=>button.textContent.trim()==='表格')")
  try await clickNativeOnlyElement("document.querySelector('.doc-section.current .editable[aria-label=\"编辑表格\"] td')")
  type(" C02-CELL")
  try await editorWait("table edit checkpoint"){String(describing:$0).contains("C02-CELL")}
  record("C03 table content accepts real native keyboard input",true)

  let textGeometry=try await evaluate(controller.workspace,"JSON.stringify((()=>{const root=document.querySelector('#block-\(firstID) .editable');const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let node;while(node=walker.nextNode()){if(node.textContent?.includes('C02-FIRST')){const range=document.createRange();range.selectNodeContents(node);const r=range.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}}}})())") as? String ?? "{}"
  let textPoint=try JSONSerialization.jsonObject(with:Data(textGeometry.utf8)) as! [String:Double],frame=controller.workspace.frame,zoom=controller.workspace.pageZoom
  let textX=(textPoint["x"] ?? 0),textY=(textPoint["y"] ?? 0)+(textPoint["height"] ?? 0)/2,textWidth=textPoint["width"] ?? 0
  try await editorHIDDrag(NSPoint(x:frame.minX+(textX+textWidth-1)*zoom,y:frame.minY+textY*zoom),NSPoint(x:frame.minX+(textX+1)*zoom,y:frame.minY+textY*zoom))
  let selected=(try await evaluate(controller.workspace,"window.getSelection()?.toString()??''")) as? String ?? ""
  print("EDITOR SELECTION RESULT "+selected)
  guard selected=="C02-FIRST" else{throw HostError.invalid("Native text selection did not match the editor marker: \(selected)")}
  editorKey("b",code:11,modifiers:[.command])
  try await editorWait("native bold shortcut updates document"){String(describing:$0).contains("<b>") || String(describing:$0).contains("<strong>")}
  let boldPressed=(try await evaluate(controller.workspace,"document.querySelector('.format-toolbar button[title=\"加粗\"]')?.getAttribute('aria-pressed')")) as? String ?? ""
  record("C03 native selection, Cmd+B and toolbar bold state stay synchronized",boldPressed=="true","selected=\(selected)")
  try await clickNativeOnlyElement("document.querySelector('.format-toolbar button[title=\"居中\"]')")
  try await editorWait("native center alignment updates document"){String(describing:$0).contains("text-align: center") || String(describing:$0).contains("text-align:center")}
  let centerPressed=(try await evaluate(controller.workspace,"document.querySelector('.format-toolbar button[title=\"居中\"]')?.getAttribute('aria-pressed')")) as? String ?? ""
  record("C03 unique persistent toolbar applies alignment through a trusted click",centerPressed=="true")
  try await clickNativeOnlyElement("document.querySelector('.format-toolbar button[title=\"无序列表\"]')")
  try await editorWait("native unordered list updates document"){String(describing:$0).contains("<ul>")}
  record("C03 format toolbar creates a real unordered list",true)
  try await editorNativeSelect("document.querySelector('.format-toolbar select[aria-label=\"字号\"]')",offset:-1)
  try await editorWait("native font size updates document"){String(describing:$0).contains("font-size: 12px") || String(describing:$0).contains("font-size:12px")}
  record("C03 font-size control applies a native selected value",true)
  try await clickNativeOnlyElement("document.querySelector('.document-title')")
  let disabled=(try await evaluate(controller.workspace,"Array.from(document.querySelectorAll('.format-toolbar button')).every(button=>button.disabled)")) as? Bool ?? false
  record("C03 format actions disable when no editable text is selected",disabled)
  try await capture("editor-c02-c03-native-matrix")
 }
}
