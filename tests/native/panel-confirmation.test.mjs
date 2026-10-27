import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,readdirSync} from 'node:fs';
const root='apps/macos/Tests/MavisoIntegrationTest/';
test('native acceptance never calls the prohibited NSSavePanel OK action programmatically',()=>{
 for(const name of readdirSync(root).filter(x=>x.endsWith('.swift'))){
  assert.doesNotMatch(readFileSync(root+name,'utf8'),/\bpanel\.ok\s*\(/,name+' must use native user input, not NSSavePanel.ok (unsupported since macOS 10.15)');
 }
 const input=readFileSync(root+'ImportGate.swift','utf8');
 assert.match(input,/func confirmNativePanel/);
 assert.match(input,/postPickerKey\(panel,code:36\)/);
 assert.match(input,/native panel returns an actual grant/);
});
test('first-save automation selects a visible native sheet, never an arbitrary hidden panel',()=>{
 const main=readFileSync(root+'main.swift','utf8');
 const open=readFileSync(root+'ImportGate.swift','utf8');
 assert.match(main,/guard let panel=activeNativePanel\(\)/);
 assert.match(open,/func activeNativePanel\(\)/);
 assert.match(open,/\.isVisible.*\.sheetParent === controller\.window/);
});

test('Quartz picker input requires existing permission and exact own foreground sheet',()=>{
 const source=readFileSync(root+'ImportGate.swift','utf8');
 assert.match(source,/CGPreflightPostEventAccess\(\)/);
 assert.match(source,/AXIsProcessTrusted\(\)/);
 assert.match(source,/guard allowed else/);
 assert.match(source,/frontmostApplication\?\.processIdentifier==getpid\(\)/);
 assert.match(source,/panel\.isKeyWindow/);
 assert.match(source,/panel\.sheetParent === controller\.window/);
 assert.doesNotMatch(source,/CGRequestPostEventAccess|AXIsProcessTrustedWithOptions|tccutil|TCC\.db/);
 assert.match(source,/guardPickerInput\(panel,folderPhase:folderPhase\)[\s\S]*event\.post\(tap:\.cghidEventTap\)/);
});
test('picker authorization is checked before starting the long native UI flow',()=>{
 const main=readFileSync(root+'main.swift','utf8');
 const start=main.indexOf('func run()async');
 const probe=main.indexOf('try requirePickerAuthorization()',start),ui=main.indexOf('configureDisplay()',start);
 assert(probe>start&&probe<ui,'denied OS input must fail before creating the test workspace');
});
test('nested picker keys are restricted to explicit folder phase and proven native ancestry',()=>{
 const source=readFileSync(root+'ImportGate.swift','utf8');
 assert.match(source,/folderPhase:Bool=false/);
 assert.match(source,/guard folderPhase else\{return false\}/);
 assert.match(source,/current === panel/);
 assert.match(source,/current\.sheetParent \?\? current\.parent/);
 assert.match(source,/for _ in 0<\.\.8|for _ in 0\.\.<8/);
 assert.doesNotMatch(source,/firstResponder as\? NSTextView/);
 assert.match(source,/native picker returned a different fixture/);
});
test('Quartz public text is chunked and focus is checked again for every chunk',()=>{
 const source=readFileSync(root+'ImportGate.swift','utf8');
 assert.match(source,/AcceptanceInput\.keyChunks\(text\)/);
 assert.match(source,/for chunk in chunks\{\s*try guardPickerInput/);
});
test('save uses a native-edited title before presentation and checks the exact granted suffix',()=>{
 const source=readFileSync(root+'ImportGate.swift','utf8');
 const confirmation=source.slice(source.indexOf('func confirmNativePanel'),source.indexOf('func chooseDocumentInNativePanel'));
 assert.doesNotMatch(confirmation,/postPickerKey\(panel,code:0/);
 assert.match(confirmation,/AcceptancePath\.matches\(panel\.url,expectedSave\)/);
 assert.match(confirmation,/native-save-grant\.json/);
 const main=readFileSync(root+'main.swift','utf8');
 assert.match(main,/type\("integration"\)/);
 assert.doesNotMatch(main,/panel\.nameFieldStringValue="integration\.html"/);
 assert.match(main,/"status":"not_started"/);
});
