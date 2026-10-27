import AppKit
import ApplicationServices
import CoreGraphics
import CryptoKit
import Foundation
import MavisoNative

extension IntegrationVerifier {
    func key(_ characters:String,code:UInt16,modifiers:NSEvent.ModifierFlags=[],window:NSWindow){
        for kind in [NSEvent.EventType.keyDown,.keyUp]{
            if let event=NSEvent.keyEvent(with:kind,location:.zero,modifierFlags:modifiers,timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,characters:characters,charactersIgnoringModifiers:characters,isARepeat:false,keyCode:code){
                if kind == .keyDown && !modifiers.isEmpty{if !window.performKeyEquivalent(with:event){window.sendEvent(event)}}else{window.sendEvent(event)}
            }
        }
    }
    func activeNativePanel()->NSSavePanel?{
        NSApp.windows.compactMap{$0 as? NSSavePanel}.first{$0.isVisible && $0.sheetParent === controller.window}
    }
    func logNativePanelInventory(){
        for window in NSApp.windows where window is NSSavePanel{
            print("Native panel class=\(String(describing:Swift.type(of:window))) id=\(window.windowNumber) visible=\(window.isVisible) key=\(window.isKeyWindow) parent=\(window.sheetParent?.windowNumber ?? -1) expected=\(controller.window?.windowNumber ?? -1)")
        }
    }
    func requirePickerAuthorization()throws{
        let allowed=CGPreflightPostEventAccess(),trusted=AXIsProcessTrusted()
        print("Native picker OS input postAccess=\(allowed) accessibility=\(trusted)")
        guard allowed else{throw HostError.unavailable("Native picker automation needs existing OS event-post authorization; no event posted or permission requested")}
    }
    func guardPickerInput(_ panel:NSSavePanel)throws{
        try requirePickerAuthorization()
        guard panel.isVisible,panel.isKeyWindow,NSApp.keyWindow === panel,panel.sheetParent === controller.window,NSWorkspace.shared.frontmostApplication?.processIdentifier==getpid() else{throw HostError.denied("Native picker input requires this test process's exact foreground sheet")}
    }
    func postPickerKey(_ panel:NSSavePanel,code:CGKeyCode,flags:CGEventFlags=[],text:String?=nil)async throws{
        try guardPickerInput(panel)
        for down in [true,false]{
            guard let event=CGEvent(keyboardEventSource:nil,virtualKey:code,keyDown:down) else{throw HostError.unavailable("Cannot construct authorized native picker key")}
            event.flags=flags
            if let text{
                let utf16=Array(text.utf16);guard utf16.count<=4096 else{throw HostError.invalid("Public picker input is too long")}
                utf16.withUnsafeBufferPointer{event.keyboardSetUnicodeString(stringLength:utf16.count,unicodeString:$0.baseAddress)}
            }
            event.post(tap:.cghidEventTap);await pause(40)
        }
        await pause(200)
    }
    func confirmNativePanel(_ panel:NSSavePanel)async throws{
        // Remote file panels require OS-authorized user input. No local OK action,
        // synthetic grant, permission prompt, or system authorization mutation.
        try guardPickerInput(panel)
        if !(panel is NSOpenPanel){
            guard let directory=panel.directoryURL else{throw HostError.invalid("Missing public test destination")}
            let owned=output.resolvingSymlinksInPath().standardizedFileURL.path,chosen=directory.resolvingSymlinksInPath().standardizedFileURL.path
            guard chosen.hasPrefix(owned+"/"),panel.nameFieldStringValue=="integration.html" else{throw HostError.denied("Save automation is limited to its public synthetic output")}
            // Post-presentation property setters affect the proxy but not necessarily
            // the remote view. Enter the public defaults through its real controls.
            try await postPickerKey(panel,code:0,flags:.maskCommand)
            try await postPickerKey(panel,code:0,text:panel.nameFieldStringValue)
            try await postPickerKey(panel,code:5,flags:[.maskCommand,.maskShift]);await pause(500)
            try await postPickerKey(panel,code:0,flags:.maskCommand)
            try await postPickerKey(panel,code:0,text:chosen)
            try await postPickerKey(panel,code:36);await pause(700)
            try await capture("native-save-picker-actual-input")
        }
        mark("authorized native picker Return input")
        try await postPickerKey(panel,code:36)
        mark("authorized native picker Return dispatched")
        try await wait("native panel returns an actual grant",seconds:15){!panel.isVisible}
    }
    func chooseDocumentInNativePanel(_ file:URL)async throws{
        clickNative(try nativeButton("open"))
        try await wait("native import picker or unsaved confirmation"){
            if NSApp.windows.contains(where:{$0 is NSOpenPanel && $0.isVisible}){return true}
            return (try? await self.evaluate(self.controller.workspace,"!!document.querySelector('[aria-labelledby=unsaved-title]')")) as? Bool==true
        }
        if (try await evaluate(controller.workspace,"!!document.querySelector('[aria-labelledby=unsaved-title]')")) as? Bool==true{
            try await clickElement("Array.from(document.querySelectorAll('[role=dialog] button')).find(e=>e.textContent==='放弃更改并继续')")
        }
        try await selectFileInNativePanel(file)
    }
    func selectFileInNativePanel(_ file:URL)async throws{
        try await wait("actual NSOpenPanel visible"){NSApp.windows.contains{$0 is NSOpenPanel && $0.isVisible}}
        guard let panel=NSApp.windows.compactMap({$0 as? NSOpenPanel}).first(where:{$0.isVisible}) else{throw HostError.unavailable("Actual NSOpenPanel not found")}
        panel.directoryURL=file.deletingLastPathComponent();await pause(400)
        // Use the native file picker's standard Go to Folder field, not an injected
        // file grant or a renderer-supplied absolute path.
        key("g",code:5,modifiers:[.command,.shift],window:panel)
        try await wait("native Go to Folder text input",seconds:8){NSApp.keyWindow?.firstResponder is NSTextView}
        guard let input=NSApp.keyWindow?.firstResponder as? NSTextView,let navigationWindow=NSApp.keyWindow else{throw HostError.unavailable("Native file navigation field did not open")}
        input.selectAll(nil);input.insertText(file.path,replacementRange:input.selectedRange());key("\r",code:36,window:navigationWindow)
        try await wait("native picker selects exact public fixture",seconds:10){panel.urls.contains{$0.resolvingSymlinksInPath()==file.resolvingSymlinksInPath()}}
        if panel.isVisible{try await confirmNativePanel(panel)}
        try await wait("native file picker confirms grant"){!panel.isVisible}
    }
    func readSession(_ applicationRoot:URL)throws->(root:URL,snapshot:[String:Any])?{
        guard let directories=try? FileManager.default.contentsOfDirectory(at:applicationRoot.appendingPathComponent("Documents"),includingPropertiesForKeys:nil) else{return nil}
        for root in directories{if let data=try? Data(contentsOf:root.appendingPathComponent("recovery-state.json")),let record=try? JSONSerialization.jsonObject(with:data) as? [String:Any],let snapshot=record["snapshot"] as? [String:Any]{return(root,snapshot)}}
        return nil
    }
    func importPhase(_ file:URL,applicationRoot:URL,legacy:Bool=false,unknown:Bool=false)async throws{
        let original=try Data(contentsOf:file),hash=SHA256.hash(data:original).map{String(format:"%02x",$0)}.joined()
        let service=try NativeHostServices(applicationRoot:applicationRoot,resourceRoot:resources,credentialService:"app.maviso.import-test."+UUID().uuidString)
        controller=WorkspaceWindowController(workspaceRoot:resources.appendingPathComponent("Workspace"),hostServices:service);controller.present()
        defer{controller.shutdown();controller.close();try? FileManager.default.removeItem(at:applicationRoot)}
        try await wait("fresh import workspace"){self.controller.ready}
        try await chooseDocumentInNativePanel(file)
        try await wait("actual fixture imported",seconds:90){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('[data-testid=document-editor]')")) as? Bool==true}
        guard let session=try readSession(applicationRoot),let originals=session.snapshot["originals"] as? [[String:Any]],let preserved=originals.first,let relative=preserved["relativePath"] as? String else{throw HostError.invalid("Import did not preserve an original file")}
        let copy=session.root.appendingPathComponent(relative).resolvingSymlinksInPath()
        guard copy.path.hasPrefix(session.root.path+"/") else{throw HostError.denied("Original copy escaped session")}
        let copyData=try Data(contentsOf:copy),sourceData=try Data(contentsOf:file)
        record("import original bytes preserved: "+file.lastPathComponent,copyData==original && sourceData==original,hash)
        if file.pathExtension=="docx" || legacy{
            let html=try await evaluate(controller.workspace,"document.querySelector('[data-testid=document-editor]').innerHTML") as? String ?? ""
            record("complex table structure reaches actual native editor: "+file.lastPathComponent,html.contains("N00") && html.contains("12345.67") && html.contains("rowspan=\"2\""))
            let issues=session.snapshot["issues"] as? [[String:Any]] ?? [],media=session.snapshot["media"] as? [[String:Any]] ?? []
            record("import media and review metadata remain explicit: "+file.lastPathComponent,!media.isEmpty && !issues.isEmpty)
            if unknown{record("unsupported object is not silently dropped",issues.contains{($0["code"] as? String)=="unsupported_object"})}
            if !legacy{try await wait("DOCX embedded PNG actually loads"){(try? await self.evaluate(self.controller.workspace,"Array.from(document.querySelectorAll('[data-testid=document-editor] img')).some(i=>i.complete&&i.naturalWidth>0)")) as? Bool==true}}
            _=try await evaluate(controller.workspace,"document.querySelector('[data-testid=document-editor] table')?.scrollIntoView({block:'center'});void 0")
        }
        try await capture("import-"+file.deletingPathExtension().lastPathComponent+"-"+file.pathExtension)
        let oldID=session.snapshot["id"] as? String,corrupt=applicationRoot.appendingPathComponent("corrupt.docx")
        try Data("Not a Word ZIP: public synthetic parse failure".utf8).write(to:corrupt)
        try await chooseDocumentInNativePanel(corrupt)
        try await wait("parse failure visible"){(try? await self.evaluate(self.controller.workspace,"!!document.querySelector('.notice')")) as? Bool==true}
        let after=try readSession(applicationRoot)
        let unchanged=(try Data(contentsOf:file))==original,editorVisible=(try await evaluate(controller.workspace,"!!document.querySelector('[data-testid=document-editor]')")) as? Bool==true
        record("parse failure preserves current editor and source: "+file.lastPathComponent,after?.snapshot["id"] as? String==oldID && unchanged && editorVisible)
        try await capture("parse-failure-preserved-"+file.pathExtension)
    }
    func runImportChecks()async throws{
        let primary=controller
        defer{controller=primary;controller.present()}
        if preflight{
            let file=output.appendingPathComponent("public-import-fixture.txt");try Data("Public synthetic native picker import. Original bytes must be preserved.".utf8).write(to:file)
            try await importPhase(file,applicationRoot:output.appendingPathComponent("import-preflight-session"));return
        }
        let fixtures=URL(fileURLWithPath:argument("--document-fixtures") ?? FileManager.default.currentDirectoryPath+"/tests/fixtures/documents")
        for (index,name) in ["complex.doc","complex.docx","unknown.docx"].enumerated(){try await importPhase(fixtures.appendingPathComponent(name),applicationRoot:output.appendingPathComponent("import-session-\(index)"),legacy:name.hasSuffix(".doc"),unknown:name=="unknown.docx")}
    }
}
