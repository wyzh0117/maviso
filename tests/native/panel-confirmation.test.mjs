import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,readdirSync} from 'node:fs';
const root='apps/macos/Tests/MavisoIntegrationTest/';
test('native acceptance never calls the prohibited NSSavePanel OK action programmatically',()=>{
 for(const name of readdirSync(root).filter(x=>x.endsWith('.swift'))){
  assert.doesNotMatch(readFileSync(root+name,'utf8'),/\bpanel\.ok\s*\(/,name+' must use native user input, not NSSavePanel.ok (unsupported since macOS 10.15)');
 }
 const input=readFileSync(root+'ImportGate.swift','utf8');
 assert.match(input,/func confirmNativePanel/);
 assert.match(input,/key\("\\r",code:36,window:panel\)/);
 assert.match(input,/native panel returns an actual grant/);
});
test('first-save automation selects a visible native sheet, never an arbitrary hidden panel',()=>{
 const main=readFileSync(root+'main.swift','utf8');
 const open=readFileSync(root+'ImportGate.swift','utf8');
 assert.match(main,/guard let panel=activeNativePanel\(\)/);
 assert.match(open,/func activeNativePanel\(\)/);
 assert.match(open,/\.isVisible.*\.sheetParent === controller\.window/);
});
