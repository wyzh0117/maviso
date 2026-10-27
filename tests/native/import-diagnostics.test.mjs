import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=()=>readFileSync('apps/macos/Tests/MavisoIntegrationTest/ImportGate.swift','utf8');
test('native import records real inline and library image boundaries without weakening load acceptance',()=>{
 const text=source();
 for(const field of ['currentSrc','data-local-src','naturalWidth','naturalHeight','securitypolicyviolation','getEntriesByType','NSBitmapImageRep'])assert.ok(text.includes(field),field);
 assert.match(text,/some\(i=>i\.complete&&i\.naturalWidth>0\)/);
 assert.match(text,/catch\{[\s\S]*await saveImportImageDiagnostics[\s\S]*capture\("import-inline-image-failed-[\s\S]*throw error/);
 assert.ok(text.indexOf('await installImportImageDiagnostics()')<text.indexOf('try await chooseDocumentInNativePanel(file)','func importPhase'.length));
});
