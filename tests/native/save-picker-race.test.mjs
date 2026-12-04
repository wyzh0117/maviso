import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';

const importGate=()=>readFileSync('apps/macos/Tests/MavisoIntegrationTest/ImportGate.swift','utf8');
const formalGate=()=>readFileSync('apps/macos/Tests/MavisoIntegrationTest/FormalLiveGate.swift','utf8');

function functionSlice(source,startMarker,endMarker){
 const start=source.indexOf(startMarker);
 assert.ok(start>=0,startMarker+' must exist');
 const end=source.indexOf(endMarker,start+startMarker.length);
 assert.ok(end>start,endMarker+' must follow '+startMarker);
 return source.slice(start,end);
}

test('owned panel navigation uses bounded activation rather than wait-only polling',()=>{
 const source=importGate();
 const navigate=functionSlice(source,'func navigatePicker','func axPressPanelOKButton');
 assert.match(navigate,/activation:\.activateOnce/,'the first main-panel wait must explicitly activate the harness once');
 const coordinator=readFileSync('apps/macos/Tests/AcceptanceSupport/NativePanelActivationCoordinator.swift','utf8');
 assert.match(coordinator,/maxPolls:Int/,'activation polling must have a deterministic bound');
 assert.match(coordinator,/applicationActivationCount/,'activation requests must have an explicit per-phase count');
 assert.match(coordinator,/retryApplicationActivationAtPoll/,'a second application request must be limited to one configured poll');
 assert.match(coordinator,/case hostWindowKey="host_window_key"/,'pre-presentation host re-keying must be reported separately from panel keying');
 assert.match(coordinator,/didRequestPanelKey/,'panel key promotion must be attempted at most once per phase');
 assert.match(coordinator,/needsPanelKey/,'key promotion requires actual active/frontmost/owned facts from the adapter');
 const activation=readFileSync('apps/macos/Tests/MavisoIntegrationTest/NativePanelActivation.swift','utf8');
 const beforePresentation=functionSlice(activation,'func prepareOwnedNativePanelPresentation','/// Activation-enhanced overload');
 assert.match(beforePresentation,/retryApplicationActivationAtPoll:maxPolls\/2\+1/,'pre-presentation recovery may retry only at the bounded midpoint');
 assert.match(beforePresentation,/NSApp\.activate\(\)/,'foreground recovery must use modern AppKit activation');
 assert.doesNotMatch(beforePresentation,/ignoringOtherApps|\.activateIgnoringOtherApps/,'foreground recovery must not force activation with deprecated options');
 assert.match(beforePresentation,/needsApplicationActivation:\{!\$0\.applicationActive \|\| !\$0\.frontmostIsHarness\}/,'activation is requested only while app/frontmost ownership is absent');
 assert.match(beforePresentation,/host\.isVisible,\s*host\.attachedSheet==nil,NSApp\.modalWindow==nil,self\.activeNativePanel\(\)==nil/,'window ordering requires the exact visible host with no sheet or modal panel');
 const orderFront=beforePresentation.indexOf('host.orderFrontRegardless()');
 const activate=beforePresentation.indexOf('NSApp.activate()');
 assert.ok(orderFront>=0&&orderFront<activate,'the exact host window is ordered before requesting application activation');
 assert.match(beforePresentation,/host\.isVisible && host\.isKeyWindow/,'the host re-key result must report the actual same visible host state');
});

test('real AppKit export directory preflight exercises inactive reactivation and navigation',()=>{
 const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/ExportPickerPreflight.swift','utf8');
 assert.match(source,/let panel=NSOpenPanel\(\)/);
 assert.match(source,/panel\.canChooseDirectories=true;panel\.canChooseFiles=false/);
 assert.match(source,/NSApp\.deactivate\(\)/,'the real preflight must establish the inactive precondition');
 assert.match(source,/runningApplications\(withBundleIdentifier:"com\.apple\.finder"\)/,'a real external application must take frontmost ownership');
 assert.match(source,/activeNativePanel\(\)==nil/,'the before-presentation contention phase must have no native panel');
 const finderActivation=source.indexOf('external.activate(options:[])');
 const prepare=source.indexOf('prepareOwnedNativePanelPresentation()');
 const panelCreate=source.indexOf('let panel=NSOpenPanel()');
 const preStatePersist=source.indexOf('export-picker-before-presentation.json');
 assert.ok(preStatePersist>=0&&preStatePersist<prepare,'real Finder pre-state must be written before activation recovery can fail');
 assert.ok(finderActivation>=0&&finderActivation<prepare,'Finder must own the foreground before the first activation recovery');
 assert.ok(prepare<panelCreate,'pre-presentation focus recovery must complete before creating/presenting a native panel');
 const panelBegin=source.indexOf('panel.beginSheetModal(for:host)');
 const secondExternalActivation=source.indexOf('external.activate(options:[])',finderActivation+1);
 const afterPanelSnapshot=source.indexOf('let before=savePickerObservation(panel)');
 assert.ok(panelBegin<secondExternalActivation&&secondExternalActivation<afterPanelSnapshot,'the existing post-presentation external-focus test must remain after panel creation');
 assert.match(source,/before\.frontmostIsHarness==false/,'the real preflight must prove the harness is not frontmost');
 assert.match(source,/before\.mainPanel\?\.key==false/,'the real preflight must also prove the owned panel starts non-key');
 assert.match(source,/navigatePicker\(panel,to:approved\)/,'the preflight must use the common real navigation path');
 assert.match(source,/SavePickerReadiness\.landedDirectory/,'Go-to-Folder must land in the exact approved directory');
 assert.match(source,/confirmNativePanel\(panel,captureScreenshots:false\)/,'the panel must return an actual native grant');
 assert.match(source,/export-picker-navigation-activation\.json/);
 const main=readFileSync('apps/macos/Tests/MavisoIntegrationTest/main.swift','utf8');
 assert.match(main,/--export-picker-preflight/);
 assert.match(main,/runExportPickerPreflight\(\)/);
});

test('save/open navigation waits for the owned panel key before Go-to-Folder',()=>{
 const source=importGate();
 const navigate=functionSlice(source,'func navigatePicker','func axPressPanelOKButton');
 assert.match(navigate,/SavePickerReadiness\.mainPanel\(\$0\)/,'the main panel must be foreground/key before the shortcut');
 const shortcut=navigate.indexOf('postPickerKey(panel,code:5,flags:[.maskCommand,.maskShift])');
 assert.ok(shortcut>=0,'Go-to-Folder shortcut must remain');
 assert.ok(navigate.indexOf('SavePickerReadiness.mainPanel')<shortcut,'main panel readiness must precede the shortcut');
 assert.doesNotMatch(navigate,/await pause\(500\)/,'no fixed sleep may substitute for the sheet appearance wait');
 const pathInput=navigate.indexOf('postPickerKey(panel,code:0,text:path,folderPhase:true)');
 const sheetWait=navigate.indexOf('Go-to-Folder navigation sheet is visible and key');
 assert.ok(sheetWait>=0&&sheetWait>shortcut,'the nested sheet wait must follow the shortcut');
 assert.ok(sheetWait<pathInput,'the nested sheet must be ready before any path character');
 assert.match(navigate,/SavePickerReadiness\.goToFolder\(\$0\)/);
 assert.match(navigate,/SavePickerReadiness\.pathFieldCommitted\(\$0,expectedPath:path\)/);
 assert.ok(navigate.indexOf('pathFieldCommitted')<navigate.indexOf('postPickerKey(panel,code:36,folderPhase:true)'),'the exact path field value must be checked before Return');
 assert.match(navigate,/SavePickerReadiness\.returnedToMainPanel\(\$0\)/);
});

test('Go-to-Folder child sheet is distinct from the owning picker and path focus is rechecked',()=>{
 const source=importGate();
 const active=functionSlice(source,'func activeNativePanel','func activeNavigationSheet');
 assert.match(active,/roots\.count==1/,'an ambiguous visible panel stack must not be selected');
 assert.match(source,/func activeNavigationSheet\(of panel:NSSavePanel\)/);
 assert.match(source,/NSApp\.windows\.filter\{\$0\.isVisible && \$0\.sheetParent === panel\}/);
 const guard=functionSlice(source,'func guardPickerInput','func postPickerKey');
 assert.match(guard,/focus\.target == \.folderPath/);
 assert.match(guard,/focus\.enabled/);
 assert.match(guard,/Native picker input requires the exact Go-to-Folder path field/,'unsafe focus must fail closed');
 assert.ok(guard.includes('let folderFocusReady = !folderPhase || (focus.target == .folderPath && focus.enabled)'),'the focus requirement applies only to the navigation phase');
 assert.match(guard,/recordSavePickerDiagnostic\(waitTarget:"guardPickerInput"/,'a rejected focus state must persist safe diagnostics');
});

test('save target is verified field by field before Return and fileName focus is proven',()=>{
 const source=importGate();
 const confirm=functionSlice(source,'func confirmNativePanel','func chooseDocumentInNativePanel');
 assert.match(confirm,/owned save panel is visible and key/);
 assert.match(confirm,/SavePickerReadiness\.mainPanel\(\$0\)/);
 assert.match(confirm,/owned save panel landed in the exact target directory/);
 assert.match(confirm,/SavePickerReadiness\.landedDirectory\(\$0,panelDirectory:panel\.directoryURL,expectedDirectory:directory\)/);
 const navigateReturn=confirm.indexOf('navigatePicker(panel,to:directory)');
 const landed=confirm.indexOf('landedDirectory');
 const override=confirm.indexOf('panel.directoryURL=directory');
 assert.ok(navigateReturn>=0&&landed>navigateReturn&&override>landed,'the native directory must be proven before programmatic assignment');
 assert.match(confirm,/owned save panel shows the exact target directory and filename/);
 assert.match(confirm,/SavePickerReadiness\.saveTarget\(\$0,panelDirectory:panel\.directoryURL,panelFilename:panel\.nameFieldStringValue,panelURL:panel\.url/);
 const returnIndex=confirm.indexOf('postPickerKey(panel,code:36)');
 assert.ok(confirm.indexOf('saveTarget')<returnIndex,'target verification must precede Return');
 const enter=functionSlice(source,'func enterNativeSaveFilename','func confirmNativePanel');
 assert.match(enter,/owned save filename field is focused/);
 assert.match(enter,/owned save filename field contains the exact target filename/);
 assert.match(enter,/SavePickerReadiness\.filenameFieldValue\(\$0,expectedFilename:filename\)/);
 assert.ok(enter.indexOf('filenameField($0)')<enter.indexOf('postPickerKey(panel,code:45'),'filename focus must be proven before typing');
});

test('formal save/reopen keeps exact ownership, fresh file/grant and content assertions',()=>{
 const source=formalGate();
 const block=functionSlice(source,'// Save/reopen through visible native panels','// A real provider invalid-model rejection');
 assert.match(block,/formal owned save panel appears/);
 assert.match(block,/formal owned save panel is visible and key/);
 assert.match(block,/SavePickerReadiness\.mainPanel\(\$0\)/);
 assert.match(block,/guard !FileManager\.default\.fileExists\(atPath:savedFile\.path\)/);
 assert.match(block,/saved synthetic content and exact save grant evidence/);
 assert.match(block,/native-save-grant\.json/);
 assert.match(block,/exactFileMatches/);
 assert.match(block,/contains\("123\.40"\)/);
 assert.match(block,/actual native reopen panel is visible and key/);
 assert.match(block,/formal native HTML save and reopen retains synthetic content/);
});

test('save-picker timeout keeps safe readiness and focus diagnostics',()=>{
 const source=importGate();
 assert.match(source,/save-picker-diagnostic\.json/);
 assert.match(source,/"stage":stage\.rawValue/);
 assert.match(source,/"waitTarget":waitTarget/);
 assert.match(source,/"focusedFieldClass":focus\.target\.rawValue/);
 assert.match(source,/"pathFieldValueMatchesExpected":pathMatch/);
 assert.match(source,/"mainPanel":savePickerWindowDiagnostic/);
 assert.match(source,/"frontmostApplication":nativePanelFrontmostDiagnostic\(\)/);
 assert.match(source,/"hostWindowVisible":controller\.window\?\.isVisible/);
 assert.match(source,/"hostWindowKey":controller\.window\?\.isKeyWindow/);
 assert.match(source,/"panelClass":savePickerWindowClass\(panel\)/);
 assert.match(source,/"navigationSheet":savePickerWindowDiagnostic/);
 assert.match(source,/"targetDirectoryMatches":directoryMatch/);
 assert.match(source,/"targetFilenameMatches":filenameMatch/);
 assert.match(source,/"targetURLMatches":urlMatch/);
 assert.doesNotMatch(source,/"expectedPath":/,'diagnostics must not persist the expected path text');
 assert.doesNotMatch(source,/"focusedFieldValue":/,'diagnostics must not persist a field value');
 const failure=formalGate();
 const nativeFailure=functionSlice(failure,'func formalNativeFailure','/// Test-harness only.');
 assert.match(nativeFailure,/result\["savePicker"\]=picker/);
 assert.match(nativeFailure,/result\["panelActivation"\]=activation/);
 assert.match(nativeFailure,/go_to_folder_path_focus_rejected/);
 const activation=readFileSync('apps/macos/Tests/MavisoIntegrationTest/NativePanelActivation.swift','utf8');
 assert.match(activation,/"activationAttempts":nativePanelAttemptsDiagnostic\(attempts\)/);
 assert.match(activation,/"processIdentifier":pid/);
 assert.match(activation,/"bundleIdentifier":bundle/);
 assert.doesNotMatch(activation,/localizedName|window\.title|panel\.directoryURL|nameFieldStringValue/,'activation diagnostics must not contain app/user titles, paths or field contents');
});
