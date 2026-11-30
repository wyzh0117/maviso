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
test('mixed PDF fixture installs a current AppKit context so its text layer is genuinely drawn and extractable',()=>{
 const text=source();
 const start=text.indexOf('func makeMixedPDFFixture');
 const end=text.indexOf('func importPhase');
 assert.ok(start>0&&end>start,'makeMixedPDFFixture present');
 const fixture=text.slice(start,end);
 // NSString.draw renders through NSGraphicsContext.current; without it the PDF has
 // no text operators and PDFKit honestly extracts nothing, failing the text-layer check.
 assert.ok(fixture.includes('NSGraphicsContext.saveGraphicsState()'));
 assert.ok(fixture.includes('NSGraphicsContext.current=NSGraphicsContext(cgContext:context,flipped:false)'));
 assert.ok(fixture.includes('NSGraphicsContext.restoreGraphicsState()'));
 const order=['context.beginPDFPage(nil)','NSGraphicsContext.saveGraphicsState()','NSGraphicsContext.current=NSGraphicsContext(cgContext:context,flipped:false)','title.draw(in:','NSGraphicsContext.restoreGraphicsState()','context.endPDFPage()'];
 let cursor=-1;
 for(const step of order){const at=fixture.indexOf(step);assert.ok(at>cursor,`fixture drawing order: ${step}`);cursor=at;}
 // The text-layer acceptance itself is unchanged: the import must still extract these exact strings.
 assert.ok(text.includes('PDF mixed fixture retains title/body/table/footnote text'));
 assert.ok(text.includes('pdf_text_layer_only'));
});
test('native mixed PDF is a control document and C01 unsupported-object fixtures stay a separate case',()=>{
 const text=source();
 // The synthetic mixed-content PDF is programmatic drawing only: it carries no annotation and
 // no embedded file. If it ever started reporting unsupported objects the scan would be
 // guessing, so pin the control expectation as explicitly as the positive one below.
 assert.ok(text.includes('PDF visual content is explicitly marked for original review'));
 assert.doesNotMatch(text,/makeMixedPDFFixture[\s\S]{0,4000}?(addAnnotation|PDFAnnotation|EmbeddedFile|FileAttachment)/,
  'the synthetic mixed fixture must stay annotation-free so it remains a clean control');
});

test('C01 unsupported-object fixtures can be written and imported by the native acceptance run',()=>{
 // The App-level re-verification must import the exact bytes the unit tests use, otherwise the
 // native result and the unit result could describe different documents.
 const script=readFileSync('scripts/write-c01-pdf-fixtures.mjs','utf8');
 for(const name of ['c01-pdf-unsupported.pdf','c01-pdf-compressed.pdf','c01-pdf-plain.pdf','c01-pdf-nested.pdf','c01-pdf-predicted.pdf','c01-pdf-encrypted.pdf'])
  assert.ok(script.includes(name),'fixture script must write '+name);
 assert.ok(script.includes("from '../tests/fixtures/documents/c01-pdf-fixture.ts'"),
  'fixture bytes must come from the same module the unit tests import');
 for(const builder of ['buildC01UnsupportedPDF','buildC01PlainPDF','buildC01CompressedPDF','buildC01NestedAttachmentPDF','buildC01PredictedObjStmPDF','buildC01EncryptedPDF'])
  assert.ok(script.includes(builder),'fixture script must use '+builder);
 // Written bytes must be verified, not assumed, and the destination must be the acceptance dir.
 assert.ok(script.includes("written.equals(bytes)"),'the writer must read back and compare every fixture');
 assert.ok(script.includes('dist/native-acceptance/test-fixtures'),'default destination must be the native acceptance fixture directory');
 // The import gate must accept a fixture directory so the run can point at exactly these files.
 const gate=source();
 assert.ok(gate.includes('--document-fixtures'),'ImportGate must accept an explicit fixture directory');
 assert.ok(gate.includes('fixtures.appendingPathComponent'),'ImportGate must resolve fixtures from that directory');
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
