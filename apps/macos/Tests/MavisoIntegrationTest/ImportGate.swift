import AppKit
import ApplicationServices
import CoreGraphics
import CryptoKit
import Foundation
@testable import MavisoNative
import MavisoAcceptanceSupport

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
        guard owned,(panel.isVisible || folderPhase),panel.sheetParent === controller.window,foreground else{
            print("Picker focus rejected folderPhase=\(folderPhase) owned=\(owned) foreground=\(foreground) key=\(NSApp.keyWindow?.windowNumber ?? -1) original=\(panel.windowNumber) ownPID=\(getpid()) frontPID=\(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1) frontBundle=\(NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "nil")")
            for window in NSApp.windows where window.isVisible || window.isKeyWindow{
                print("Picker window class=\(String(describing:Swift.type(of:window))) id=\(window.windowNumber) visible=\(window.isVisible) key=\(window.isKeyWindow) sheetParent=\(window.sheetParent?.windowNumber ?? -1) parent=\(window.parent?.windowNumber ?? -1)")
            }
            throw HostError.denied("Native picker input requires the exact foreground panel or its proven Go-to-Folder child")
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
        try await postPickerKey(panel,code:5,flags:[.maskCommand,.maskShift]);await pause(500)
        try await postPickerKey(panel,code:0,flags:.maskCommand,folderPhase:true)
        try await postPickerKey(panel,code:0,text:path,folderPhase:true)
        try await postPickerKey(panel,code:36,folderPhase:true)
        try await wait("Go-to-Folder returns to the original picker",seconds:10){!panel.isVisible || self.pickerKeyIsOwned(panel,folderPhase:false)}
        await pause(300)
    }
    func axPressSaveButton(_ panel:NSSavePanel)async throws{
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
                    if label.lowercased().contains("save") || label.contains("存储") || label.contains("保存"){candidates.append(element)}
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
                if let button=view as? NSButton,(button.title=="Save" || button.title=="存储"),button.isEnabled{return button}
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
    func confirmNativePanel(_ panel:NSSavePanel,expectedFilename:String="integration.html",captureScreenshots:Bool=true)async throws{
        // Remote file panels require OS-authorized user input. No local OK action,
        // synthetic grant, permission prompt, or system authorization mutation.
        try guardPickerInput(panel)
        var expectedSave:URL?
        if !(panel is NSOpenPanel){
            guard let directory=panel.directoryURL else{throw HostError.invalid("Missing public test destination")}
            let owned=output.resolvingSymlinksInPath().standardizedFileURL.path,chosen=directory.resolvingSymlinksInPath().standardizedFileURL.path
            guard chosen.hasPrefix(owned+"/"),panel.nameFieldStringValue==expectedFilename,expectedFilename.range(of:"^[A-Za-z0-9._-]{1,100}\\.html$",options:.regularExpression) != nil else{throw HostError.denied("Save automation is limited to its public synthetic output")}
            expectedSave=directory.appendingPathComponent(expectedFilename)
            // The real document title supplies this suggestion before presentation.
            // Do not edit the remote filename: Cmd+A can select only its basename,
            // retaining .html and duplicating a subsequently typed full filename.
            try await navigatePicker(panel,to:directory)
            panel.directoryURL=directory
            panel.nameFieldStringValue=expectedFilename
            await pause(800)
            if captureScreenshots{try await capture("native-save-picker-actual-input")}
        }
        mark("authorized native picker Return input")
        try await postPickerKey(panel,code:36)
        mark("authorized native picker Return dispatched")
        do{try await wait("native panel returns an actual grant",seconds:5){!panel.isVisible}}
        catch{
            mark("accessible native Save action")
            try await axPressSaveButton(panel)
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
    func importPhase(_ file:URL,applicationRoot:URL,legacy:Bool=false,unknown:Bool=false)async throws{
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
        if preflight{
            let file=output.appendingPathComponent("public-import-fixture.txt");try Data("Public synthetic native picker import. Original bytes must be preserved.".utf8).write(to:file)
            try await importPhase(file,applicationRoot:output.appendingPathComponent("import-preflight-session"));return
        }
        let fixtures=URL(fileURLWithPath:argument("--document-fixtures") ?? FileManager.default.currentDirectoryPath+"/tests/fixtures/documents")
        for (index,name) in ["complex.doc","complex.docx","unknown.docx"].enumerated(){try await importPhase(fixtures.appendingPathComponent(name),applicationRoot:output.appendingPathComponent("import-session-\(index)"),legacy:name.hasSuffix(".doc"),unknown:name=="unknown.docx")}
    }
}
