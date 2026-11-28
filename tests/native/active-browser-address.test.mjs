import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';

const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/main.swift','utf8');
test('native address entry targets the visible browser, not a retained hidden tab',()=>{
 const method=source.slice(source.indexOf('func address('),source.indexOf('func snapshot('));
 const match=method.match(/let target="((?:\\.|[^"\\])*)"/);
 assert.ok(match,'address helper should declare its real UI input');
 assert.match(method,/if nativeOnly\{try await clickNativeOnlyElement\(target\)\}else\{try await clickElement\(target\)\}/);
 const expression=JSON.parse(`"${match[1]}"`);
 const {document}=parseHTML('<html><body><div class="right-panel" hidden><input aria-label="网页地址" id="old"></div><div class="right-panel"><input aria-label="网页地址" id="active"></div></body></html>');
 assert.equal(Function('document',`return (${expression})`)(document).id,'active');
});
test('native click helper rejects invisible geometry before AppKit mouse down',()=>{
 const method=source.slice(source.indexOf('func clickElement('),source.indexOf('func nativeButton('));
 assert.match(method,/closest\('\[hidden\]'\)/);
 assert.match(method,/r\.width\s*<=\s*0/);
 assert.match(method,/r\.height\s*<=\s*0/);
 assert.match(method,/elementFromPoint/);
});
