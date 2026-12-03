import AppKit
import ApplicationServices
import CoreGraphics
import CryptoKit
import Foundation
@testable import MavisoNative
import MavisoAcceptanceSupport

extension IntegrationVerifier {
    func runSavePickerPreflight()async throws{
        try await newDocumentForAcceptance("new document for native save picker")
        try await clickNativeOnlyElement("document.querySelector('input[aria-label=\"文档标题\"]')")
        NSApp.sendAction(NSSelectorFromString("selectAll:"),to:nil,from:nil);type("native-save-picker")
        try await clickNativeOnlyElement("document.querySelector('.save-menu summary')")
        try await prepareOwnedNativePanelPresentation()
        try await clickNativeOnlyElement("Array.from(document.querySelectorAll('.save-menu button')).find(e=>e.textContent.trim()==='HTML · 混排素材稿')")
        try await wait("native save picker preflight panel"){self.activeNativePanel() != nil}
        guard let panel=activeNativePanel() else{throw HostError.unavailable("Native save picker missing")}
        let directory=output.appendingPathComponent("saved-synthetic",isDirectory:true)
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true)
        panel.directoryURL=directory;panel.nameFieldStringValue="native-save-picker.html"
        try await confirmNativePanel(panel,expectedFilename:"native-save-picker.html")
        let file=directory.appendingPathComponent("native-save-picker.html")
        try await wait("native save picker preflight writes exact HTML"){FileManager.default.fileExists(atPath:file.path) && self.controller.window?.isDocumentEdited==false}
        record("native save picker commits exact keyboard filename and destination",AcceptancePath.matches(panel.url,file))
        try await capture("native-save-picker-preflight-complete")
    }
    func key(_ characters:String,code:UInt16,modifiers:NSEvent.ModifierFlags=[],window:NSWindow){
        for kind in [NSEvent.EventType.keyDown,.keyUp]{
            if let event=NSEvent.keyEvent(with:kind,location:.zero,modifierFlags:modifiers,timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,characters:characters,charactersIgnoringModifiers:characters,isARepeat:false,keyCode:code){
                if kind == .keyDown && modifiers.intersection([.command,.control,.option]).isEmpty == false{if !window.performKeyEquivalent(with:event){window.sendEvent(event)}}else{window.sendEvent(event)}
            }
        }
    }
    func activeNativePanel()->NSSavePanel?{
        // Resolve the top-level picker, not the first visible NSSavePanel. A
        // Go-to-Folder navigation surface is a separate child sheet; if a future
        // AppKit presents it as a panel it must never be mistaken for the owner.
        let candidates=NSApp.windows.compactMap{$0 as? NSSavePanel}.filter{$0.isVisible && $0.sheetParent === controller.window}
        guard !candidates.isEmpty else{return nil}
        let roots=candidates.filter{panel in !candidates.contains{other in other !== panel && other.sheetParent === panel}}
        guard !roots.isEmpty else{return nil}
        if let key=roots.first(where:{$0.isKeyWindow}){return key}
        return roots.count==1 ? roots[0]:nil
    }
    func activeNavigationSheet(of panel:NSSavePanel)->NSWindow?{
        NSApp.windows.filter{$0.isVisible && $0.sheetParent === panel}.first
    }
    func pickerAccessibilityAttribute(_ element:AXUIElement,_ name:CFString)->CFTypeRef?{
        var value:CFTypeRef?
        return AXUIElementCopyAttributeValue(element,name,&value) == .success ? value:nil
    }
    func pickerAccessibilityString(_ element:AXUIElement,_ name:CFString)->String?{
        pickerAccessibilityAttribute(element,name) as? String
    }
    func pickerAccessibilityBool(_ element:AXUIElement,_ name:CFString)->Bool?{
        pickerAccessibilityAttribute(element,name) as? Bool
    }
    func pickerAccessibilityFocus()->SavePickerFocusFacts{
        let application=AXUIElementCreateApplication(getpid())
        guard let raw=pickerAccessibilityAttribute(application,kAXFocusedUIElementAttribute as CFString),CFGetTypeID(raw)==AXUIElementGetTypeID() else{
            return SavePickerFocusFacts(target:.none,enabled:false,value:nil)
        }
        let element=raw as! AXUIElement
        let role=pickerAccessibilityString(element,kAXRoleAttribute as CFString)
        let target=SavePickerFocusTarget(accessibilityIdentifier:pickerAccessibilityString(element,kAXIdentifierAttribute as CFString),role:role)
        let enabled=pickerAccessibilityBool(element,kAXEnabledAttribute as CFString) ?? false
        let value=pickerAccessibilityString(element,kAXValueAttribute as CFString)
        return SavePickerFocusFacts(target:target,enabled:enabled,value:value)
    }
    func savePickerObservation(_ panel:NSSavePanel)->SavePickerObservation{
        let host=controller.window
        let main=SavePickerPanelFacts(windowNumber:panel.windowNumber,visible:panel.isVisible,key:panel.isKeyWindow,
                                      attachedToHostWindow:host.map{panel.sheetParent === $0} ?? false,
                                      attachedToMainPanel:false)
        let topLevel=NSApp.windows.compactMap{$0 as? NSSavePanel}.filter{$0.isVisible && $0.sheetParent === host}
        let children=NSApp.windows.filter{$0.isVisible && $0.sheetParent === panel}
        let navigation=children.first.map{window in
            SavePickerPanelFacts(windowNumber:window.windowNumber,visible:window.isVisible,key:window.isKeyWindow,
                                 attachedToHostWindow:false,attachedToMainPanel:true)
        }
        return SavePickerObservation(applicationActive:NSApp.isActive,
                                     frontmostIsHarness:NSWorkspace.shared.frontmostApplication?.processIdentifier==getpid(),
                                     hostWindowNumber:host?.windowNumber ?? -1,
                                     mainPanel:main,navigationSheet:navigation,
                                     focused:pickerAccessibilityFocus(),
                                     visibleMainPanelCount:topLevel.count,
                                     visibleNavigationSheetCount:children.count)
    }
    func savePickerWindowClass(_ window:NSWindow)->String{
        if window is NSOpenPanel{return "open_panel"}
        if window is NSSavePanel{return "save_panel"}
        return String(describing:Swift.type(of:window)).contains("ViewBridge") ? "navigation_remote_sheet":"window"
    }
    func savePickerWindowDiagnostic(_ facts:SavePickerPanelFacts?)->[String:Any]{
        guard let facts else{return ["present":false]}
        return ["present":true,"visible":facts.visible,"key":facts.key,"windowNumber":facts.windowNumber,
                "attached":facts.attachedToHostWindow||facts.attachedToMainPanel]
    }
    func recordSavePickerDiagnostic(waitTarget:String,stage:SavePickerStage,panel:NSSavePanel,observation:SavePickerObservation,
                                    result:SavePickerReadinessResult,expectedPath:String?=nil,expectedDirectory:URL?=nil,
                                    expectedFilename:String?=nil,expectedSave:URL?=nil,panelActivation:[String:Any]?=nil){
        let focus=observation.focused
        var pathMatch=false
        if let expectedPath,let value=focus.value,let actual=SavePickerReadiness.canonicalPath(value),let expected=SavePickerReadiness.canonicalPath(expectedPath){
            pathMatch=actual==expected
        }
        var directoryMatch=false
        if let expectedDirectory,let directory=panel.directoryURL{
            directoryMatch=SavePickerReadiness.canonicalDirectory(directory)==SavePickerReadiness.canonicalDirectory(expectedDirectory)
        }
        var filenameMatch=false
        if let expectedFilename{filenameMatch=panel.nameFieldStringValue==expectedFilename}
        var urlMatch=false
        if let expectedSave,let url=panel.url{
            let actual=url.standardizedFileURL,expected=expectedSave.standardizedFileURL
            urlMatch=SavePickerReadiness.canonicalDirectory(actual.deletingLastPathComponent())==SavePickerReadiness.canonicalDirectory(expected.deletingLastPathComponent())&&actual.lastPathComponent==expected.lastPathComponent
        }
        let visibleClasses=Array(NSApp.windows.filter{$0.isVisible}.prefix(8).map{savePickerWindowClass($0)})
        var diagnostic:[String:Any]=["stage":stage.rawValue,"waitTarget":waitTarget,"ready":result.ready,
                                     "deficiency":result.deficiency?.rawValue ?? "none",
                                     "applicationActive":observation.applicationActive,"frontmostIsHarness":observation.frontmostIsHarness,
                                     "frontmostApplication":nativePanelFrontmostDiagnostic(),
                                     "hostWindowNumber":observation.hostWindowNumber,
                                     "hostWindowVisible":controller.window?.isVisible ?? false,
                                     "hostWindowKey":controller.window?.isKeyWindow ?? false,
                                     "panelClass":savePickerWindowClass(panel),
                                     "keyWindowClass":NSApp.keyWindow.map{savePickerWindowClass($0)} ?? "none",
                                     "keyWindowVisible":NSApp.keyWindow?.isVisible ?? false,
                                     "visibleMainPanelCount":observation.visibleMainPanelCount,
                                     "visibleNavigationSheetCount":observation.visibleNavigationSheetCount,
                                     "mainPanel":savePickerWindowDiagnostic(observation.mainPanel),
                                     "navigationSheet":savePickerWindowDiagnostic(observation.navigationSheet),
                                     "focusedFieldClass":focus.target.rawValue,"focusedFieldEnabled":focus.enabled,
                                     "focusedValueCharacterCount":focus.value?.count ?? -1,
                                     "pathFieldFocused":focus.target == .folderPath,
                                     "pathFieldEnabled":focus.enabled,
                                     "pathFieldValueMatchesExpected":pathMatch,
                                     "expectedPathCharacterCount":expectedPath?.count ?? 0,
                                     "expectedPathCategory":expectedPath == nil ? "none":"owned_or_public_picker_target",
                                     "targetDirectoryMatches":directoryMatch,"targetFilenameMatches":filenameMatch,
                                     "targetURLMatches":urlMatch,"panelDirectoryPresent":panel.directoryURL != nil,
                                     "panelNamePresent":!panel.nameFieldStringValue.isEmpty,
                                     "panelURLCategory":panel.url == nil ? "absent":"file_url",
                                     "visibleWindowClassCount":visibleClasses.count,
                                     "visibleWindowClasses":visibleClasses]
        if let panelActivation{diagnostic["panelActivation"]=panelActivation}
        lastSavePickerDiagnostic=diagnostic
        if let data=try? JSONSerialization.data(withJSONObject:diagnostic,options:[.prettyPrinted,.sortedKeys]){
            try? data.write(to:output.appendingPathComponent("save-picker-diagnostic.json"))
        }
        print("SAVE-PICKER stage=\(stage.rawValue) wait=\(waitTarget) deficiency=\(result.deficiency?.rawValue ?? "none") mainVisible=\(observation.mainPanel?.visible ?? false) mainKey=\(observation.mainPanel?.key ?? false) navVisible=\(observation.navigationSheet?.visible ?? false) navKey=\(observation.navigationSheet?.key ?? false) focus=\(focus.target.rawValue) focusEnabled=\(focus.enabled) pathMatch=\(pathMatch) targetDir=\(directoryMatch) targetName=\(filenameMatch) targetURL=\(urlMatch)")
    }
    func waitForSavePickerReadiness(_ name:String,stage:SavePickerStage,panel:NSSavePanel,expectedPath:String?=nil,
                                    expectedDirectory:URL?=nil,expectedFilename:String?=nil,expectedSave:URL?=nil,seconds:Int=10,
                                    _ readiness:@escaping (SavePickerObservation)->SavePickerReadinessResult)async throws{
        var last=savePickerObservation(panel)
        do{
            try await wait(name,seconds:seconds){
                last=self.savePickerObservation(panel)
                return readiness(last).ready
            }
        }catch{
            recordSavePickerDiagnostic(waitTarget:name,stage:stage,panel:panel,observation:last,result:readiness(last),
                                       expectedPath:expectedPath,expectedDirectory:expectedDirectory,expectedFilename:expectedFilename,expectedSave:expectedSave)
            throw error
        }
    }
    func requirePickerAuthorization()throws{
        let allowed=CGPreflightPostEventAccess(),trusted=AXIsProcessTrusted()
        print("Native picker OS input postAccess=\(allowed) accessibility=\(trusted)")
        guard allowed else{throw HostError.unavailable("Native picker automation needs existing OS event-post authorization; no event posted or permission requested")}
    }
    func pickerKeyIsOwned(_ panel:NSSavePanel,folderPhase:Bool)->Bool{
        guard let key=NSApp.keyWindow,key.isVisible else{return false}
        if key === panel{return panel.isKeyWindow}
        guard folderPhase else{return false}
        var cursor:NSWindow?=key,seen=Set<ObjectIdentifier>()
        for _ in 0..<8{
            guard let current=cursor,seen.insert(ObjectIdentifier(current)).inserted else{return false}
            if current === panel{return true}
            cursor=current.sheetParent ?? current.parent
        }
        return false
    }
    func guardPickerInput(_ panel:NSSavePanel,folderPhase:Bool=false)throws{
        try requirePickerAuthorization()
        let owned=pickerKeyIsOwned(panel,folderPhase:folderPhase)
        let foreground=NSWorkspace.shared.frontmostApplication?.processIdentifier==getpid()
        let focus=pickerAccessibilityFocus()
        let folderFocusReady = !folderPhase || (focus.target == .folderPath && focus.enabled)
        guard owned,(panel.isVisible || folderPhase),panel.sheetParent === controller.window,foreground,folderFocusReady else{
            let observation=savePickerObservation(panel)
            let stage:SavePickerStage=folderPhase ? .goToFolder:.mainPanel
            let readiness=folderPhase ? SavePickerReadiness.goToFolder(observation):SavePickerReadiness.mainPanel(observation)
            recordSavePickerDiagnostic(waitTarget:"guardPickerInput",stage:stage,panel:panel,observation:observation,result:readiness)
            print("Picker focus rejected folderPhase=\(folderPhase) owned=\(owned) foreground=\(foreground) key=\(NSApp.keyWindow?.windowNumber ?? -1) original=\(panel.windowNumber) ownPID=\(getpid()) frontPID=\(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1) frontBundle=\(NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "nil") focus=\(focus.target.rawValue) focusEnabled=\(focus.enabled)")
            for window in NSApp.windows where window.isVisible || window.isKeyWindow{
                print("Picker window class=\(savePickerWindowClass(window)) id=\(window.windowNumber) visible=\(window.isVisible) key=\(window.isKeyWindow) sheetParent=\(window.sheetParent?.windowNumber ?? -1) parent=\(window.parent?.windowNumber ?? -1)")
            }
            throw HostError.denied(folderPhase ? "Native picker input requires the exact Go-to-Folder path field":"Native picker input requires the exact foreground panel or its proven Go-to-Folder child")
        }
    }
    func postPickerKey(_ panel:NSSavePanel,code:CGKeyCode,flags:CGEventFlags=[],text:String?=nil,folderPhase:Bool=false)async throws{
        let chunks:[String?]
        if let text{
            guard text.utf16.count<=4096 else{throw HostError.invalid("Public picker input is too long")}
            chunks=AcceptanceInput.keyChunks(text).map{Optional($0)}
        }else{chunks=[nil]}
        for chunk in chunks{
            try guardPickerInput(panel,folderPhase:folderPhase)
            for down in [true,false]{
                guard let event=CGEvent(keyboardEventSource:nil,virtualKey:code,keyDown:down) else{throw HostError.unavailable("Cannot construct authorized native picker key")}
                event.flags=flags
                if let chunk{
                    let utf16=Array(chunk.utf16)
                    utf16.withUnsafeBufferPointer{event.keyboardSetUnicodeString(stringLength:utf16.count,unicodeString:$0.baseAddress!)}
                }
                event.post(tap:.cghidEventTap);await pause(40)
            }
        }
        await pause(200)
    }
    func navigatePicker(_ panel:NSSavePanel,to location:URL)async throws{
        let path=location.resolvingSymlinksInPath().standardizedFileURL.path
        let projectRoot=URL(fileURLWithPath:FileManager.default.currentDirectoryPath,isDirectory:true)
        let fixtureRoot=projectRoot.appendingPathComponent("tests/fixtures",isDirectory:true)
        let fixedTwoPageFixture=projectRoot.appendingPathComponent("dist/native-acceptance/test-fixtures/complex-two-pages.docx")
        guard AcceptancePath.allowsPickerNavigation(location,ownedOutput:output,publicFixtureRoot:fixtureRoot,exactFixtures:[fixedTwoPageFixture]) else{throw HostError.denied("Picker navigation is restricted to approved public fixtures and owned test output")}
        // A visible sheet is not yet a navigation surface: the owning panel must
        // be foreground and key before the Go-to-Folder shortcut is posted.
        try await waitForSavePickerReadiness("owned picker panel is visible and key",stage:.mainPanel,panel:panel,expectedPath:path,seconds:10,activation:.activateOnce){
            SavePickerReadiness.mainPanel($0)
        }
        try await postPickerKey(panel,code:5,flags:[.maskCommand,.maskShift])
        // The child Go-to-Folder sheet is a nested native sheet. Do not post any
        // path character until it is visible, key, enabled and owns path focus.
        try await waitForSavePickerReadiness("Go-to-Folder navigation sheet is visible and key",stage:.goToFolder,panel:panel,expectedPath:path,seconds:10){
            SavePickerReadiness.goToFolder($0)
        }
        try await postPickerKey(panel,code:0,flags:.maskCommand,folderPhase:true)
        try await postPickerKey(panel,code:0,text:path,folderPhase:true)
        try await waitForSavePickerReadiness("Go-to-Folder path field contains the exact owned path",stage:.pathCommitted,panel:panel,expectedPath:path,seconds:10){
            SavePickerReadiness.pathFieldCommitted($0,expectedPath:path)
        }
        try await postPickerKey(panel,code:36,folderPhase:true)
        try await waitForSavePickerReadiness("Go-to-Folder returns to the original picker",stage:.returnedToMainPanel,panel:panel,expectedPath:path,seconds:10){
            SavePickerReadiness.returnedToMainPanel($0)
        }
        await pause(300)
    }
    func axPressPanelOKButton(_ panel:NSSavePanel)async throws{
        let application=AXUIElementCreateApplication(getpid())
        func attribute(_ element:AXUIElement,_ name:CFString)->CFTypeRef?{
            var value:CFTypeRef?
            return AXUIElementCopyAttributeValue(element,name,&value) == .success ? value : nil
        }
        guard let windows=attribute(application,kAXWindowsAttribute as CFString) as? [AXUIElement] else{throw HostError.unavailable("Cannot inspect native save panel accessibility tree")}
        for _ in 0..<24{
            var candidates:[AXUIElement]=[]
            func visit(_ element:AXUIElement,depth:Int){
                guard depth<16 else{return}
                if attribute(element,kAXRoleAttribute as CFString) as? String == kAXButtonRole as String{
                    let title=attribute(element,kAXTitleAttribute as CFString) as? String ?? ""
                    let description=attribute(element,kAXDescriptionAttribute as CFString) as? String ?? ""
                    let label=(title+" "+description).trimmingCharacters(in:.whitespaces)
                    if label.lowercased().contains("save") || label.lowercased().contains("open") || label.lowercased().contains("choose") || label.contains("存储") || label.contains("保存") || label.contains("打开") || label.contains("选取") || label.contains("选择"){candidates.append(element)}
                }
                if let children=attribute(element,kAXChildrenAttribute as CFString) as? [AXUIElement]{for child in children{visit(child,depth:depth+1)}}
            }
            for window in windows{visit(window,depth:0)}
            for button in candidates{
                guard attribute(button,kAXEnabledAttribute as CFString) as? Bool != false else{continue}
                if AXUIElementPerformAction(button,kAXPressAction as CFString) == .success{return}
            }
            try guardPickerInput(panel)
            func nativeSaveButton(_ view:NSView)->NSButton?{
                if let button=view as? NSButton,["Save","存储","Open","打开","Choose","选取","选择"].contains(button.title),button.isEnabled{return button}
                for child in view.subviews{if let button=nativeSaveButton(child){return button}}
                return nil
            }
            if let content=panel.contentView,let button=nativeSaveButton(content),let screen=button.window?.screen,let number=screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber{
                let appKit=button.convert(NSPoint(x:button.bounds.midX,y:button.bounds.midY),to:nil),bounds=CGDisplayBounds(CGDirectDisplayID(number.uint32Value))
                let center=CGPoint(x:bounds.minX+appKit.x-screen.frame.minX,y:bounds.minY+screen.frame.maxY-appKit.y)
                CGWarpMouseCursorPosition(center)
                for type in [CGEventType.mouseMoved,.leftMouseDown,.leftMouseUp]{
                    guard let event=CGEvent(mouseEventSource:nil,mouseType:type,mouseCursorPosition:center,mouseButton:.left) else{throw HostError.unavailable("Cannot construct authorized native Save click")}
                    event.post(tap:.cghidEventTap);await pause(50)
                }
                try await wait("physical native Save returns an actual grant",seconds:5){!panel.isVisible}
                return
            }
            try await Task.sleep(nanoseconds:250_000_000)
        }
        throw HostError.unavailable("Native save panel has no enabled accessible Save button")
    }
    func enterNativeSaveFilename(_ panel:NSSavePanel,_ filename:String)async throws{
        try guardPickerInput(panel)
        guard let screen=panel.screen,let number=screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else{throw HostError.unavailable("Native save panel has no screen")}
        let local=NSPoint(x:panel.frame.width-150,y:panel.frame.height-42)
        let appKit=panel.convertToScreen(NSRect(origin:local,size:.zero)).origin,bounds=CGDisplayBounds(CGDirectDisplayID(number.uint32Value))
        let point=CGPoint(x:bounds.minX+appKit.x-screen.frame.minX,y:bounds.minY+screen.frame.maxY-appKit.y)
        CGWarpMouseCursorPosition(point)
        for type in [CGEventType.mouseMoved,.leftMouseDown,.leftMouseUp]{
            guard let event=CGEvent(mouseEventSource:nil,mouseType:type,mouseCursorPosition:point,mouseButton:.left) else{throw HostError.unavailable("Cannot focus native save filename")}
            event.post(tap:.cghidEventTap);await pause(60)
        }
        // The click must really land in the filename field; otherwise Cmd+A
        // could select a search field or an unrelated control.
        try await waitForSavePickerReadiness("owned save filename field is focused",stage:.filenameReady,panel:panel,expectedFilename:filename,seconds:10){
            SavePickerReadiness.filenameField($0)
        }
        try await postPickerKey(panel,code:0,flags:.maskCommand)
        try await postPickerKey(panel,code:45,text:(filename as NSString).deletingPathExtension)
        try await waitForSavePickerReadiness("owned save filename field contains the exact target filename",stage:.filenameReady,panel:panel,expectedFilename:filename,seconds:10){
            SavePickerReadiness.filenameFieldValue($0,expectedFilename:filename)
        }
        await pause(120)
    }
    func confirmNativePanel(_ panel:NSSavePanel,expectedFilename:String="integration.html",captureScreenshots:Bool=true)async throws{
        try await waitForSavePickerReadiness("owned picker panel is visible and key",stage:.mainPanel,panel:panel,seconds:10,activation:.activateOnce){
            SavePickerReadiness.mainPanel($0)
        }
        try guardPickerInput(panel)
        var expectedSave:URL?
        if !(panel is NSOpenPanel){
            guard let directory=panel.directoryURL else{throw HostError.invalid("Missing public test destination")}
            let owned=output.resolvingSymlinksInPath().standardizedFileURL.path,chosen=directory.resolvingSymlinksInPath().standardizedFileURL.path
            guard chosen.hasPrefix(owned+"/"),panel.nameFieldStringValue==expectedFilename,expectedFilename.range(of:"^[A-Za-z0-9._-]{1,100}\\.(html|md|txt)$",options:.regularExpression) != nil else{throw HostError.denied("Save automation is limited to its public synthetic output")}
            let exactSave=directory.appendingPathComponent(expectedFilename)
            expectedSave=exactSave
            try await waitForSavePickerReadiness("owned save panel is visible and key",stage:.mainPanel,panel:panel,expectedPath:directory.path,expectedDirectory:directory,expectedFilename:expectedFilename,expectedSave:exactSave,seconds:10){
                SavePickerReadiness.mainPanel($0)
            }
            try await navigatePicker(panel,to:directory)
            // Prove the native panel actually landed in the reviewed directory
            // before assigning any programmatic value that could mask a bad path.
            try await waitForSavePickerReadiness("owned save panel landed in the exact target directory",stage:.returnedToMainPanel,panel:panel,expectedPath:directory.path,expectedDirectory:directory,expectedFilename:expectedFilename,expectedSave:exactSave,seconds:10){
                SavePickerReadiness.landedDirectory($0,panelDirectory:panel.directoryURL,expectedDirectory:directory)
            }
            panel.directoryURL=directory
            panel.nameFieldStringValue=expectedFilename
            // Programmatic panel values are displayed but may not commit through the remote save service.
            try await enterNativeSaveFilename(panel,expectedFilename)
            // No Return until the panel URL, directory, filename and focused
            // filename field all independently identify the reviewed target.
            try await waitForSavePickerReadiness("owned save panel shows the exact target directory and filename",stage:.targetVerified,panel:panel,expectedPath:directory.path,expectedDirectory:directory,expectedFilename:expectedFilename,expectedSave:exactSave,seconds:10){
                SavePickerReadiness.saveTarget($0,panelDirectory:panel.directoryURL,panelFilename:panel.nameFieldStringValue,panelURL:panel.url,filenameFieldValue:$0.focused.value,expectedDirectory:directory,expectedFilename:expectedFilename,expectedSave:exactSave)
            }
            mark("native save target verified before Return")
            if captureScreenshots{try await capture("native-save-picker-actual-input")}
        }
        mark("authorized native picker Return input")
        try await postPickerKey(panel,code:36)
        mark("authorized native picker Return dispatched")
        do{try await wait("native panel returns an actual grant",seconds:5){!panel.isVisible}}
        catch{
            mark("accessible native Save action")
            try await axPressPanelOKButton(panel)
            try await wait("accessible Save returns an actual grant",seconds:10){!panel.isVisible}
        }
        if let expectedSave{
            let exact=AcceptancePath.matches(panel.url,expectedSave)
            let diagnostic:[String:Any]=["expectedFilename":expectedSave.lastPathComponent,"returnedFilename":panel.url?.lastPathComponent ?? "none","directoryMatches":AcceptancePath.matches(panel.url?.deletingLastPathComponent(),expectedSave.deletingLastPathComponent()),"exactFileMatches":exact]
            try JSONSerialization.data(withJSONObject:diagnostic,options:[.prettyPrinted,.sortedKeys]).write(to:output.appendingPathComponent("native-save-grant.json"))
            guard exact else{throw HostError.denied("Native save picker returned a different filename or destination; safe grant diagnostic saved")}
        }
    }
    func chooseDocumentInNativePanel(_ file:URL,captureScreenshots:Bool=true)async throws{
        try await prepareOwnedNativePanelPresentation()
        clickNative(try nativeButton("open"))
        try await wait("native import picker or unsaved confirmation",seconds:15){
            if NSApp.windows.contains(where:{$0 is NSOpenPanel && $0.isVisible}){return true}
            return (try? await self.evaluate(self.controller.workspace,"!!document.querySelector('[aria-labelledby=unsaved-title]')")) as? Bool==true
        }
        for _ in 0..<30{
            let unsaved=(try? await evaluate(controller.workspace,"!!document.querySelector('[aria-labelledby=unsaved-title]')")) as? Bool ?? false
            if unsaved{
                try await clickElement("Array.from(document.querySelectorAll('[role=dialog] button')).find(e=>e.textContent==='放弃更改并继续')")
                await pause(400)
                continue
            }
            if NSApp.windows.contains(where:{$0 is NSOpenPanel && $0.isVisible}){break}
            try await Task.sleep(nanoseconds:100_000_000)
        }
        try await selectFileInNativePanel(file,captureScreenshots:captureScreenshots)
    }
    func selectFileInNativePanel(_ file:URL,captureScreenshots:Bool=true)async throws{
        try await wait("actual NSOpenPanel visible"){NSApp.windows.contains{$0 is NSOpenPanel && $0.isVisible}}
        guard let panel=NSApp.windows.compactMap({$0 as? NSOpenPanel}).first(where:{$0.isVisible}) else{throw HostError.unavailable("Actual NSOpenPanel not found")}
        try await navigatePicker(panel,to:file)
        panel.directoryURL=file.deletingLastPathComponent()
        panel.nameFieldStringValue=file.lastPathComponent
        if panel.isVisible{try await confirmNativePanel(panel,captureScreenshots:captureScreenshots)}
        try await wait("native file picker confirms grant"){!panel.isVisible}
        guard panel.urls.contains(where:{AcceptancePath.matches($0,file)}) else{throw HostError.denied("native picker returned a different fixture")}
    }
    func readSession(at root:URL)throws->[String:Any]?{
        if let data=try? Data(contentsOf:root.appendingPathComponent("recovery-state.json")),let record=try? JSONSerialization.jsonObject(with:data) as? [String:Any],let snapshot=record["snapshot"] as? [String:Any]{return snapshot}
        return nil
    }
    func readSession(_ applicationRoot:URL)throws->(root:URL,snapshot:[String:Any])?{
        guard let directories=try? FileManager.default.contentsOfDirectory(at:applicationRoot.appendingPathComponent("Documents"),includingPropertiesForKeys:nil) else{return nil}
        for root in directories{if let snapshot=try readSession(at:root){return(root,snapshot)}}
        return nil
    }
    func installImportImageDiagnostics()async{
        _=try? await evaluate(controller.workspace,"""
        window.__importImageEvents=[];
        const remember=value=>{window.__importImageEvents.push(value);if(window.__importImageEvents.length>50)window.__importImageEvents.shift()};
        document.addEventListener('securitypolicyviolation',e=>remember({type:'csp',directive:e.effectiveDirective,blockedURI:e.blockedURI,disposition:e.disposition}));
        for(const type of ['load','error'])document.addEventListener(type,e=>{if(e.target instanceof HTMLImageElement)remember({type,src:e.target.getAttribute('src'),currentSrc:e.target.currentSrc,local:e.target.getAttribute('data-local-src'),inline:!!e.target.closest('[data-testid=document-editor]'),width:e.target.naturalWidth})},true);
        void 0
        """)
    }
    func saveImportImageDiagnostics(_ file:URL,session:(root:URL,snapshot:[String:Any]),phase:String)async{
        // Public synthetic import fixtures only. Never inspect model credentials,
        // environment, other sessions, or arbitrary paths during diagnostics.
        var result:[String:Any]=["fixture":file.lastPathComponent,"phase":phase,"snapshotID":session.snapshot["id"] as? String ?? "unknown"]
        let script="""
        JSON.stringify({baseURI:document.baseURI,images:Array.from(document.querySelectorAll('img')).slice(0,30).map(i=>({src:i.getAttribute('src'),currentSrc:i.currentSrc,resolvedSrc:i.src,local:i.getAttribute('data-local-src'),complete:i.complete,naturalWidth:i.naturalWidth,naturalHeight:i.naturalHeight,inline:!!i.closest('[data-testid=document-editor]'),tableClass:i.closest('table')?.className??null,editable:i.closest('.editable')?.getAttribute('aria-label')??null})),events:window.__importImageEvents??[],resources:performance.getEntriesByType('resource').filter(r=>/maviso-file:|\\.png/.test(r.name)).slice(-30).map(r=>({name:r.name,initiatorType:r.initiatorType,duration:r.duration,transferSize:r.transferSize}))})
        """
        if let json=(try? await evaluate(controller.workspace,script)) as? String,let data=json.data(using:.utf8),let dom=try? JSONSerialization.jsonObject(with:data){result["dom"]=dom}else{result["domError"]="Bounded native DOM inspection unavailable"}
        let sections=session.snapshot["sections"] as? [[String:Any]] ?? []
        let html=sections.flatMap{$0["blocks"] as? [[String:Any]] ?? []}.compactMap{$0["html"] as? String}.joined(separator:"\n")
        if let regex=try? NSRegularExpression(pattern:"<img\\b[^>]*>",options:.caseInsensitive){result["snapshotImages"]=regex.matches(in:html,range:NSRange(html.startIndex...,in:html)).prefix(30).compactMap{Range($0.range,in:html).map{String(html[$0].prefix(2000))}}}
        let root=session.root.resolvingSymlinksInPath().standardizedFileURL.path
        var assets:[[String:Any]]=[]
        for media in (session.snapshot["media"] as? [[String:Any]] ?? []).prefix(10){
            guard let relative=media["relativePath"] as? String else{continue}
            let url=session.root.appendingPathComponent(relative).resolvingSymlinksInPath().standardizedFileURL
            var asset:[String:Any]=["relativePath":relative]
            if url.path.hasPrefix(root+"/"),let values=try? url.resourceValues(forKeys:[.fileSizeKey,.isRegularFileKey]),values.isRegularFile==true,(values.fileSize ?? Int.max)<=10_000_000,let data=try? Data(contentsOf:url){
                asset["bytes"]=data.count;asset["sha256"]=SHA256.hash(data:data).map{String(format:"%02x",$0)}.joined()
                if let bitmap=NSBitmapImageRep(data:data){asset["nativeWidth"]=bitmap.pixelsWide;asset["nativeHeight"]=bitmap.pixelsHigh}else{asset["nativeImageDecode"]=false}
            }else{asset["readableOwnedAsset"]=false}
            assets.append(asset)
        }
        result["storedAssets"]=assets
        if let data=try? JSONSerialization.data(withJSONObject:result,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("import-image-diagnostic-"+file.lastPathComponent+"-"+phase+".json"))}
    }
    func makeMixedPDFFixture(_ file:URL)throws{
        let data=NSMutableData()
        let consumer=CGDataConsumer(data:data)!
        var media=CGRect(x:0,y:0,width:612,height:792)
        guard let context=CGContext(consumer:consumer,mediaBox:&media,nil) else{throw HostError.invalid("Cannot create synthetic PDF graphics context")}
        context.beginPDFPage(nil)
        // NSString.draw renders through the current AppKit graphics context; without
        // one the text layer is silently omitted and PDFKit honestly extracts nothing.
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current=NSGraphicsContext(cgContext:context,flipped:false)
        let title="PDF 混排验收：标题、正文、表格、图片与脚注",body="这是 PDF 文字层正文。整理操作不得改写原文件字节。"
        title.draw(in:CGRect(x:48,y:735,width:516,height:30),withAttributes:[.font:NSFont.boldSystemFont(ofSize:18)])
        body.draw(in:CGRect(x:48,y:690,width:516,height:44),withAttributes:[.font:NSFont.systemFont(ofSize:12)])
        context.setStrokeColor(NSColor.black.cgColor);context.setLineWidth(1)
        context.addRect(CGRect(x:48,y:590,width:516,height:70));context.addRect(CGRect(x:48,y:625,width:516,height:1));context.addRect(CGRect(x:306,y:590,width:1,height:70));context.strokePath()
        "表格甲 12345.67".draw(in:CGRect(x:58,y:635,width:230,height:24),withAttributes:[.font:NSFont.systemFont(ofSize:11)])
        "表格乙 合并单元格".draw(in:CGRect(x:316,y:635,width:230,height:24),withAttributes:[.font:NSFont.systemFont(ofSize:11)])
        "嵌套内容提示 N00".draw(in:CGRect(x:58,y:600,width:460,height:24),withAttributes:[.font:NSFont.systemFont(ofSize:11)])
        let bitmap=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:96,pixelsHigh:64,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
        for y in 0..<64{for x in 0..<96{bitmap.setColor(x<48 ? .systemBlue : .systemRed,atX:x,y:y)}}
        guard let image=bitmap.cgImage else{throw HostError.invalid("Cannot create synthetic PDF image")}
        context.draw(image,in:CGRect(x:48,y:480,width:192,height:128))
        "图 1：合成双色图片，应与原稿一起核对。".draw(in:CGRect(x:48,y:458,width:516,height:22),withAttributes:[.font:NSFont.systemFont(ofSize:10)])
        "脚注 1：PDF 脚注文字层必须保留。".draw(in:CGRect(x:48,y:90,width:516,height:22),withAttributes:[.font:NSFont.systemFont(ofSize:10)])
        NSGraphicsContext.restoreGraphicsState()
        context.endPDFPage();context.closePDF()
        try data.write(to:file,options:.atomic)
    }
    func importPhase(_ file:URL,applicationRoot:URL,legacy:Bool=false,unknown:Bool=false,expectedText:[String]=[],expectedHTML:[String]=[])async throws{
        let original=try Data(contentsOf:file),hash=SHA256.hash(data:original).map{String(format:"%02x",$0)}.joined()
        let service=try NativeHostServices(applicationRoot:applicationRoot,resourceRoot:resources,credentialStore:sessionCredentialStore,credentialStorageDescription:"本次测试进程内存（不写入钥匙串或磁盘凭据）",credentialSaveAction:"保存到测试内存")
        controller=WorkspaceWindowController(workspaceRoot:resources.appendingPathComponent("Workspace"),hostServices:service);controller.present()
        defer{controller.shutdown();controller.close();try? FileManager.default.removeItem(at:applicationRoot)}
        try await wait("fresh import workspace"){self.controller.ready}
        await installImportImageDiagnostics()
        try await chooseDocumentInNativePanel(file)
        do{
            try await wait("imported document or original preview",seconds:90){
                (try? await self.evaluate(self.controller.workspace,"!!document.querySelector('[data-testid=document-editor],.original-preview')")) as? Bool==true
            }
            if legacy || file.pathExtension.lowercased()=="docx"{
                try await wait("office original preview close control",seconds:30){
                    (try? await self.evaluate(self.controller.workspace,"Array.from(document.querySelectorAll('.original-preview button')).some(e=>e.textContent.includes('关闭预览'))")) as? Bool==true
                }
                try await clickElement("Array.from(document.querySelectorAll('.original-preview button')).find(e=>e.textContent.includes('关闭预览'))")
            }
            try await wait("imported editor ready",seconds:30){
                (try? await self.evaluate(self.controller.workspace,"!!document.querySelector('[data-testid=document-editor]') && !document.querySelector('.save-state.importing')")) as? Bool==true
            }
            try await clickElement("document.querySelector('[data-testid=document-editor] .editable')")
            type(" IMPORT-CHECKPOINT ")
            try await wait("real import edit creates recovery checkpoint",seconds:30){
                (try? self.readSession(applicationRoot)) != nil
            }
        }catch{
            let dom=(try? await evaluate(controller.workspace,"JSON.stringify({readyState:document.readyState,body:(document.body?.innerText||'').slice(0,1200),editor:!!document.querySelector('[data-testid=document-editor]'),notices:Array.from(document.querySelectorAll('.notice,.inline-error')).map(e=>e.textContent).slice(0,20),importing:!!document.querySelector('.save-state.importing')})")) as? String ?? "{}"
            let panels=NSApp.windows.filter{$0.isVisible}.map{String(describing:Swift.type(of:$0))}
            let diagnostic:[String:Any]=["fixture":file.lastPathComponent,"dom":dom,"visibleWindows":panels,"checkpointFound":(try? readSession(applicationRoot)) != nil]
            if let data=try? JSONSerialization.data(withJSONObject:diagnostic,options:[.prettyPrinted,.sortedKeys]){try? data.write(to:output.appendingPathComponent("import-timeout-"+file.lastPathComponent+".json"))}
            try? await capture("import-timeout-"+file.lastPathComponent)
            throw error
        }
        guard let session=try readSession(applicationRoot),let originals=session.snapshot["originals"] as? [[String:Any]],let preserved=originals.first,let relative=preserved["relativePath"] as? String else{throw HostError.invalid("Import did not preserve an original file")}
        let sessionRoot=session.root.resolvingSymlinksInPath().standardizedFileURL
        let copy=sessionRoot.appendingPathComponent(relative).resolvingSymlinksInPath().standardizedFileURL
        guard copy.path.hasPrefix(sessionRoot.path+"/") else{throw HostError.denied("Original copy escaped session")}
        let copyData=try Data(contentsOf:copy),sourceData=try Data(contentsOf:file)
        record("import original bytes preserved: "+file.lastPathComponent,copyData==original && sourceData==original,hash)
        let importedHTML=(session.snapshot["sections"] as? [[String:Any]] ?? []).flatMap{$0["blocks"] as? [[String:Any]] ?? []}.compactMap{$0["html"] as? String}.joined()
        if !expectedText.isEmpty{
            let rendered=(try await evaluate(controller.workspace,"document.querySelector('[data-testid=document-editor]')?.innerText??''")) as? String ?? ""
            let positions=expectedText.compactMap{rendered.range(of:$0)?.lowerBound}
            let ordered=positions.count==expectedText.count && zip(positions,positions.dropFirst()).allSatisfy{$0<$1}
            record("ordinary import retains expected content order: "+file.lastPathComponent,ordered,expectedText.joined(separator:" → "))
        }
        if !expectedHTML.isEmpty{record("ordinary import retains expected structure: "+file.lastPathComponent,expectedHTML.allSatisfy{importedHTML.contains($0)},expectedHTML.joined(separator:", "))}
        // These two checks describe the programmatic mixed-content fixture specifically: they
        // assert its own drawn strings (混排验收/12345.67/N00/脚注 1). Guarding on ".pdf" alone was
        // only correct while that was the only PDF this gate imported; the C01 fixtures now pass
        // through here too and would each fail a check that was never about them. The assertions
        // themselves are unchanged, only anchored to the fixture they describe.
        if file.lastPathComponent=="mixed-content.pdf"{
            let text=(session.snapshot["sections"] as? [[String:Any]] ?? []).flatMap{$0["blocks"] as? [[String:Any]] ?? []}.compactMap{$0["html"] as? String}.joined()
            let issues=session.snapshot["issues"] as? [[String:Any]] ?? []
            record("PDF mixed fixture retains title/body/table/footnote text",["PDF 混排验收","PDF 文字层正文","12345.67","N00","脚注 1"].allSatisfy{text.contains($0)})
            record("PDF visual content is explicitly marked for original review",issues.contains{($0["code"] as? String)=="pdf_text_layer_only" && ($0["message"] as? String)?.contains("表格、图片、版式")==true})
        }
        if file.lastPathComponent.hasPrefix("c01-pdf-"){
            // C01 PDF-fidelity App-level assertions. Only added: the checks above are untouched.
            // These prove the shipped build really reports unsupported PDF objects through the
            // real App import path instead of relying on the unit-test importDocument call.
            try await checkC01PDFUnsupportedObjects(file,session:session)
        }
        if file.pathExtension=="docx" || legacy{
            let html=try await evaluate(controller.workspace,"document.querySelector('[data-testid=document-editor]').innerHTML") as? String ?? ""
            record("complex table structure reaches actual native editor: "+file.lastPathComponent,html.contains("N00") && html.contains("12345.67") && html.contains("rowspan=\"2\""))
            let issues=session.snapshot["issues"] as? [[String:Any]] ?? [],media=session.snapshot["media"] as? [[String:Any]] ?? []
            record("import media and review metadata remain explicit: "+file.lastPathComponent,!media.isEmpty && !issues.isEmpty)
            if unknown{record("unsupported object is not silently dropped",issues.contains{($0["code"] as? String)=="unsupported_object"})}
            await saveImportImageDiagnostics(file,session:session,phase:"before-load-check")
            if !legacy{
                do{try await wait("DOCX embedded PNG actually loads"){(try? await self.evaluate(self.controller.workspace,"Array.from(document.querySelectorAll('[data-testid=document-editor] img')).some(i=>i.complete&&i.naturalWidth>0)")) as? Bool==true}}
                catch{
                    await saveImportImageDiagnostics(file,session:session,phase:"load-failed")
                    _=try? await evaluate(controller.workspace,"document.querySelector('[data-testid=document-editor] img')?.scrollIntoView({block:'center'});void 0")
                    try? await capture("import-inline-image-failed-"+file.lastPathComponent)
                    throw error
                }
                // Real editor input, not DOM mutation: serialization must return
                // the scoped display URL to its ordinary relative image path.
                try await clickElement("document.querySelector('[data-testid=document-editor] .editable table td')")
                type(" INLINE-EDIT ")
                try await wait("native table edit checkpoint retains image"){
                    guard let updated=try? self.readSession(applicationRoot) else{return false}
                    return String(describing:updated.snapshot).contains("INLINE-EDIT")
                }
                guard let updated=try readSession(applicationRoot) else{throw HostError.invalid("Edited import checkpoint missing")}
                let updatedHTML=(updated.snapshot["sections"] as? [[String:Any]] ?? []).flatMap{$0["blocks"] as? [[String:Any]] ?? []}.compactMap{$0["html"] as? String}.joined()
                let paths=media.compactMap{$0["relativePath"] as? String}
                record("native table edit keeps ordinary image links: "+file.lastPathComponent,!paths.isEmpty && paths.allSatisfy{updatedHTML.contains("src=\""+$0+"\"")} && !updatedHTML.contains("maviso-file:") && !updatedHTML.contains("data-local-"))
                try await wait("inline PNG remains loaded after native edit"){(try? await self.evaluate(self.controller.workspace,"Array.from(document.querySelectorAll('[data-testid=document-editor] img')).some(i=>i.complete&&i.naturalWidth>0)")) as? Bool==true}
            }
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
        func ordinaryImports()async throws{
            let fixtures:[(name:String,text:String,expectedText:[String],expectedHTML:[String])]=[
                ("c01-order.txt","C01-TXT-FIRST 纯文本第一段。\n\nC01-TXT-SECOND 第二段保留原始顺序。\nC01-TXT-LAST 纯文本结尾。",["C01-TXT-FIRST","C01-TXT-SECOND","C01-TXT-LAST"],["<p>"]),
                ("c01-order.md","# C01 Markdown 标题\n\nC01-MD-FIRST Markdown 正文第一段。\n\n- C01-MD-LIST 列表项\n\n| 项目 | 金额 |\n| --- | ---: |\n| 表格 | C01-MD-CELL 678.90 |\n\nC01-MD-LAST Markdown 结尾。",["C01-MD-FIRST","C01-MD-LIST","C01-MD-CELL","C01-MD-LAST"],["<ul>","<table"]),
                ("c01-order.html","<!doctype html><html><head><meta charset=\"utf-8\"><title>C01 HTML 标题</title></head><body><h2>C01-HTML-SECTION</h2><p>C01-HTML-FIRST HTML 正文第一段。</p><table><tr><th>项目</th><th>内容</th></tr><tr><td>表格</td><td>C01-HTML-CELL 789.01</td></tr></table><p>C01-HTML-LAST HTML 结尾。</p></body></html>",["C01-HTML-FIRST","C01-HTML-CELL","C01-HTML-LAST"],["<p>","<table"])
            ]
            for (index,fixture) in fixtures.enumerated(){
                let file=output.appendingPathComponent(fixture.name);try Data(fixture.text.utf8).write(to:file,options:.atomic)
                try await importPhase(file,applicationRoot:output.appendingPathComponent("import-ordinary-\(index)"),expectedText:fixture.expectedText,expectedHTML:fixture.expectedHTML)
            }
        }
        // The fixture directory is resolved before the preflight branch, because the C01 PDF
        // fidelity checks must run in --import-preflight too. Leaving them behind the early
        // return would make the App-level assertions unreachable in the only mode that runs
        // without a live model.
        let fixtures=URL(fileURLWithPath:argument("--document-fixtures") ?? FileManager.default.currentDirectoryPath+"/tests/fixtures/documents")
        if preflight{
            try await ordinaryImports()
            try await runC01PDFFidelityImports(fixtures:fixtures)
            return
        }
        for (index,name) in ["complex.doc","complex.docx","unknown.docx"].enumerated(){try await importPhase(fixtures.appendingPathComponent(name),applicationRoot:output.appendingPathComponent("import-session-\(index)"),legacy:name.hasSuffix(".doc"),unknown:name=="unknown.docx")}
        let mixedPDF=output.appendingPathComponent("mixed-content.pdf")
        try makeMixedPDFFixture(mixedPDF)
        try await importPhase(mixedPDF,applicationRoot:output.appendingPathComponent("import-session-pdf"))
        // C01 PDF fidelity: the fixtures are written by scripts/write-c01-pdf-fixtures.mjs into the
        // acceptance fixture directory. Absent fixtures are reported, never silently skipped.
        try await runC01PDFFidelityImports(fixtures:fixtures)
        try await ordinaryImports()
    }

    /// C01 PDF-fidelity App-level assertions.
    ///
    /// These run against the real shipped App: the document is chosen through the native panel and
    /// the resulting snapshot is read back from the App's own recovery state. Nothing here reads
    /// product source, so a build that lost the PDF-object scan cannot pass them.
    func checkC01PDFUnsupportedObjects(_ file:URL,session:(root:URL,snapshot:[String:Any]))async throws{
        let name=file.lastPathComponent
        let sections=session.snapshot["sections"] as? [[String:Any]] ?? []
        let issues=session.snapshot["issues"] as? [[String:Any]] ?? []
        let blocks=sections.flatMap{$0["blocks"] as? [[String:Any]] ?? []}
        func issue(_ code:String)->[[String:Any]]{issues.filter{($0["code"] as? String)==code}}
        let attachments=issue("pdf_embedded_attachment"),annotations=issue("pdf_unsupported_annotation"),failures=issue("pdf_object_scan_failed")
        let objectBlocks=blocks.filter{($0["kind"] as? String)=="object"}

        // The general text-layer caveat must survive in every variant, including the clean control.
        record("C01 "+name+" keeps the general text-layer notice",issue("pdf_text_layer_only").count==1,name)

        switch name{
        case "c01-pdf-plain.pdf":
            // Control: a document with nothing unsupported must stay untouched. This is the check
            // that fails if the scan starts flagging every PDF.
            record("C01 plain control reports no unsupported object",attachments.isEmpty && annotations.isEmpty,name)
            record("C01 plain control gains no review placeholder",objectBlocks.isEmpty,"blocks=\(objectBlocks.count)")
            record("C01 plain control is not called damaged",failures.isEmpty,name)
        case "c01-pdf-unsupported.pdf":
            record("C01 unsupported reports one embedded attachment",attachments.count==1,"found \(attachments.count)")
            record("C01 unsupported reports both visible annotations",annotations.count==2,"found \(annotations.count)")
            record("C01 unsupported is not called damaged",failures.isEmpty,name)
            // Every reported object must carry a locator into the preserved original.
            let located=(attachments+annotations).allSatisfy{issue in
                guard let locator=issue["sourceLocator"] as? String else{return false}
                return locator.hasPrefix("PDF:page:1/obj:")
            }
            record("C01 unsupported objects carry original-file locators",located,name)
            // One placeholder per object, each with the shared 待核对 grammar and a real link.
            record("C01 unsupported gains one placeholder per reported object",objectBlocks.count==attachments.count+annotations.count,"classes=\(objectBlocks.count)")
            let placeholders=objectBlocks.compactMap{$0["html"] as? String}
            record("C01 placeholders say 待核对 and link the original",
                   !placeholders.isEmpty && placeholders.allSatisfy{$0.contains("待核对") && $0.contains("查看原文件")},
                   name)
            // Reading order: page 1 keeps its extracted text as the first block, and page 2 gains
            // no placeholder at all.
            if let first=sections.first,let firstBlock=(first["blocks"] as? [[String:Any]])?.first{
                record("C01 unsupported keeps extracted text ahead of placeholders",(firstBlock["kind"] as? String)=="paragraph",name)
            }else{record("C01 unsupported keeps extracted text ahead of placeholders",false,"missing first section")}
            if sections.count>=2{
                let page2=sections[1]["blocks"] as? [[String:Any]] ?? []
                record("C01 unsupported leaves page 2 free of placeholders",page2.allSatisfy{($0["kind"] as? String ?? "") != "object"},"page2 blocks=\(page2.count)")
            }
        case "c01-pdf-nested.pdf":
            // An attachment whose own bytes look like PDF objects is still data: exactly one
            // attachment, no phantom annotation from inside the payload, and no damage claim.
            record("C01 nested reports exactly one attachment",attachments.count==1,"found \(attachments.count)")
            record("C01 nested invents no annotation from attachment bytes",annotations.isEmpty,"found \(annotations.count)")
            record("C01 nested is not called damaged",failures.isEmpty,name)
        case "c01-pdf-predicted.pdf":
            // A legal /DecodeParms predictor is a conservative skip, never structural damage.
            record("C01 predicted /DecodeParms is not called damaged",failures.isEmpty,name)
        case "c01-pdf-encrypted.pdf":
            // Ciphertext is an unreadable limit, not corruption; readable structure still reports.
            record("C01 encrypted is not called damaged",failures.isEmpty,name)
            record("C01 encrypted still reports its readable annotation",annotations.count==1,"found \(annotations.count)")
        case "c01-pdf-compressed.pdf":
            record("C01 compressed /ObjStm annotations are still reported",annotations.count==2,"found \(annotations.count)")
            record("C01 compressed is not called damaged",failures.isEmpty,name)
        default:
            break
        }
    }

    /// Imports every C01 PDF fixture through the real native picker and asserts each contract.
    /// Runs only in full/native import acceptance; skips honestly when the fixtures are absent.
    func runC01PDFFidelityImports(fixtures:URL)async throws{
        let names=["c01-pdf-unsupported.pdf","c01-pdf-compressed.pdf","c01-pdf-plain.pdf",
                   "c01-pdf-nested.pdf","c01-pdf-predicted.pdf","c01-pdf-encrypted.pdf"]
        // The writer defaults to dist/native-acceptance/test-fixtures while --document-fixtures
        // defaults to tests/fixtures/documents, so accept either rather than silently importing
        // nothing.
        let roots=[fixtures,
                   URL(fileURLWithPath:FileManager.default.currentDirectoryPath+"/dist/native-acceptance/test-fixtures")]
        // The picker refuses any destination outside the owned output, the public fixture tree or
        // an individually reviewed fixed fixture. Rather than widening that allowlist, copy the
        // reviewed bytes into the owned output and navigate there, which is what this gate is
        // already permitted to do.
        let staging=output.appendingPathComponent("c01-fixtures",isDirectory:true)
        try FileManager.default.createDirectory(at:staging,withIntermediateDirectories:true)
        var imported=0,failed:[String]=[]
        for name in names{
            guard let source=roots.map({$0.appendingPathComponent(name)}).first(where:{FileManager.default.fileExists(atPath:$0.path)}) else{
                failed.append(name+" (fixture missing)");continue
            }
            let staged=staging.appendingPathComponent(name)
            if !FileManager.default.fileExists(atPath:staged.path){try FileManager.default.copyItem(at:source,to:staged)}
            // The copied bytes must be identical, otherwise this gate would test a different document.
            let before=try Data(contentsOf:source),after=try Data(contentsOf:staged)
            guard SHA256.hash(data:before)==SHA256.hash(data:after) else{throw HostError.invalid("C01 fixture copy changed bytes: "+name)}
            try await importPhase(staged,applicationRoot:output.appendingPathComponent("import-c01-\(name)"))
            imported+=1
        }
        record("C01 PDF fidelity fixtures were exercised through the real App",imported==names.count,"imported=\(imported)/\(names.count)"+(failed.isEmpty ? "" : " missing="+failed.joined(separator:",")))
    }
}
