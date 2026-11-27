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
test('native sanitizer probe exercises the production module early and never ships in the app',()=>{
 const main=readFileSync('apps/macos/Tests/MavisoIntegrationTest/main.swift','utf8');
 assert.ok(main.indexOf('try await checkSanitizerBoundary()')>0);
 assert.ok(main.indexOf('try await checkSanitizerBoundary()')<main.indexOf('try await newDocumentForAcceptance("new document via native action")'));
 const probe=readFileSync('tests/native/sanitizer-probe.ts','utf8');
 assert.match(probe,/from '..\/..\/apps\/workspace\/src\/sanitize.ts'/);
 for(const name of ['cleanHTML(html)','displayHTML(html,documentRef)','serializeEditor(root)','withoutReference','hostile'])assert.ok(probe.includes(name),name);
 const build=readFileSync('scripts/native-sanitizer-probe.mjs','utf8');
 assert.match(build,/dist\/native-acceptance\/sanitizer-probe.js/);
 assert.doesNotMatch(build,/Resources|Maviso\.app/);
 for(const file of ['scripts/native-workspace-preflight.sh','scripts/native-integration-test.sh'])assert.match(readFileSync(file,'utf8'),/node scripts\/native-sanitizer-probe\.mjs/,file);
});
