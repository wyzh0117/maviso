import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {importDocument, serializeHTML} from '../../packages/document/src/index.ts';
import {buildC01UnsupportedPDF, buildC01PlainPDF, buildC01CompressedPDF, buildC01NestedAttachmentPDF, buildC01PredictedObjStmPDF, buildC01EncryptedPDF, buildC01StreamWordInStringPDF} from '../fixtures/documents/c01-pdf-fixture.ts';

async function temp(t: any) {
  const dir = await mkdtemp(join(tmpdir(), 'maviso-pdf-fidelity-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return dir;
}

/** Synthetic text extractor: returns one string per real page, so no PDF engine is needed. */
async function renderer(root: string, pages: string[]): Promise<string> {
  const file = join(root, 'extractor');
  await writeFile(
    file,
    `#!${process.execPath}\nrequire('node:fs').writeFileSync(process.argv[4],${JSON.stringify(JSON.stringify(pages))});\n`,
    {mode: 0o700},
  );
  return file;
}
const TWO_PAGES = ['C01 PDF UNSUPPORTED PAGE ONE', 'C01 PDF PLAIN PAGE TWO'];

const issuesOf = (result: any, code: string) => result.issues.filter((issue: any) => issue.code === code);
const blockText = (result: any) =>
  result.snapshot.sections.flatMap((section: any) => section.blocks.map((block: any) => block.html)).join('\n');

test('a PDF with an embedded attachment, form field and visible annotation is marked for review', async t => {
  const root = await temp(t);
  const input = join(root, 'mixed.pdf');
  const output = join(root, 'output');
  const original = buildC01UnsupportedPDF();
  await writeFile(input, original);

  const result = await importDocument(input, output, {pdfRendererPath: await renderer(root, TWO_PAGES)});

  // Extractable text survives, in page order, and is not replaced by fixed prose.
  assert.equal(result.snapshot.sections.length, 2);
  assert.equal(result.snapshot.sections[0].title, '第 1 页');
  assert.equal(result.snapshot.sections[1].title, '第 2 页');
  assert.match(result.snapshot.sections[0].blocks[0].html, /C01 PDF UNSUPPORTED PAGE ONE/);
  assert.match(result.snapshot.sections[1].blocks[0].html, /C01 PDF PLAIN PAGE TWO/);

  // Every recognised unsupported object is reported once, with the generic notice contract.
  const attachments = issuesOf(result, 'pdf_embedded_attachment');
  const annotations = issuesOf(result, 'pdf_unsupported_annotation');
  assert.equal(attachments.length, 1, 'exactly one EmbeddedFile/Filespec attachment');
  assert.equal(annotations.length, 2, 'form widget and sticky note, not the hidden square');
  for (const issue of [...attachments, ...annotations]) {
    assert.equal(issue.severity, 'review');
    assert.equal(issue.originalPath, result.provenance.originalPath);
    assert.match(String(issue.sourceLocator), /^PDF:page:1\/obj:\d+$/);
  }
  assert.ok(attachments[0].message.includes('c01-embedded-note.txt'));
  assert.ok(!JSON.stringify(result.issues).includes('SYNTHETIC EMBEDDED ATTACHMENT'), 'attachment bytes are never extracted');

  // Not every page of the document is blanket-marked: page 2 carries nothing unsupported.
  assert.ok(!result.issues.some((issue: any) => String(issue.sourceLocator).startsWith('PDF:page:2')));

  // Extraction order is untouched: page-1 text stays first, and only page 1 gains objects.
  assert.equal(result.snapshot.sections[0].blocks[0].kind, 'paragraph');
  assert.ok(result.snapshot.sections[0].blocks.slice(1).every((block: any) => block.kind === 'object'));
  assert.equal(result.snapshot.sections[1].blocks.length, 1);

  // The review placeholder preserves the original-file locator and stays editable-adjacent.
  const html = serializeHTML(result.snapshot);
  assert.match(html, /待核对/);
  assert.match(html, new RegExp('href="' + result.provenance.originalPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"'));
  assert.match(html, /PDF:page:1\/obj:/);

  // Original bytes and extracted text are untouched.
  assert.deepEqual(await readFile(join(output, result.provenance.originalPath)), original);
  assert.deepEqual(await readFile(input), original);
});

test('a PDF with no attachments or annotations is not marked as containing unsupported objects', async t => {
  const root = await temp(t);
  const input = join(root, 'plain.pdf');
  const output = join(root, 'output');
  await writeFile(input, buildC01PlainPDF());

  const result = await importDocument(input, output, {pdfRendererPath: await renderer(root, ['C01 PDF PLAIN TEXT ONLY'])});

  assert.deepEqual(issuesOf(result, 'pdf_embedded_attachment'), []);
  assert.deepEqual(issuesOf(result, 'pdf_unsupported_annotation'), []);
  assert.ok(result.issues.some((issue: any) => issue.code === 'pdf_text_layer_only'));
  assert.ok(result.issues.filter((issue: any) => issue.code !== 'pdf_text_layer_only').every((issue: any) => issue.severity !== 'review' || String(issue.sourceLocator ?? '').startsWith('PDF:page:')));
  // A clean document keeps the long-standing PDF coverage shape exactly.
  assert.deepEqual(result.coverage, {pages: 1, textPages: 1});
});

test('a hidden annotation is not reported as visible unsupported content', async t => {
  const root = await temp(t);
  const input = join(root, 'hidden.pdf');
  await writeFile(input, buildC01UnsupportedPDF());
  const result = await importDocument(input, join(root, 'output'), {pdfRendererPath: await renderer(root, TWO_PAGES)});
  // /Square on page 1 carries /F 2 (hidden). It must not become a third annotation issue.
  assert.equal(issuesOf(result, 'pdf_unsupported_annotation').length, 2);
  assert.ok(!JSON.stringify(result.issues).includes('Square'));
});

test('annotations compressed into a FlateDecode object stream are still reviewed', async t => {
  const root = await temp(t);
  const input = join(root, 'compressed.pdf');
  await writeFile(input, buildC01CompressedPDF());

  const result = await importDocument(input, join(root, 'output'), {pdfRendererPath: await renderer(root, ['C01 PDF COMPRESSED OBJECTS'])});

  // Word- and LibreOffice-produced PDFs pack objects into /ObjStm; the scan must still see them.
  assert.equal(issuesOf(result, 'pdf_unsupported_annotation').length, 2);
  assert.ok(!issuesOf(result, 'pdf_unsupported_annotation').some((issue: any) => issue.message.includes('Square')));
  assert.equal(result.coverage.unsupportedObjects, 2);
  assert.match(result.snapshot.sections[0].blocks[0].html, /C01 PDF COMPRESSED OBJECTS/);
});

test('a damaged PDF object body does not abort the successful text import', async t => {
  const root = await temp(t);
  const input = join(root, 'damaged.pdf');
  const bytes = buildC01UnsupportedPDF();
  const at = bytes.indexOf(Buffer.from('8 0 obj'));
  assert.ok(at > 0);
  // Drop the terminator of object 8 so its body swallows object 9's header: a genuinely
  // malformed region that a real damaged file would also show.
  const endObj = bytes.indexOf(Buffer.from('endobj'), at);
  bytes.write('endobx', endObj, 'latin1');
  await writeFile(input, bytes);

  const result = await importDocument(input, join(root, 'output'), {pdfRendererPath: await renderer(root, TWO_PAGES)});
  // Local parse failure is recorded instead of losing the whole document.
  assert.equal(result.snapshot.sections.length, 2);
  assert.match(result.snapshot.sections[0].blocks[0].html, /C01 PDF UNSUPPORTED PAGE ONE/);
  assert.ok(result.issues.some((issue: any) => issue.code === 'pdf_object_scan_failed'));
});
test('object-looking bytes inside an uncompressed embedded file are never parsed as document objects', async t => {
  const root = await temp(t);
  const input = join(root, 'nested.pdf');
  await writeFile(input, buildC01NestedAttachmentPDF());

  const result = await importDocument(input, join(root, 'output'), {pdfRendererPath: await renderer(root, ['C01 PDF NESTED ATTACHMENT'])});

  // The attachment payload is itself a small PDF containing a /Widget. Its bytes are data,
  // not part of this document's object graph, so only the real attachment may be reported.
  assert.equal(issuesOf(result, 'pdf_unsupported_annotation').length, 0,
    'annotation objects that exist only inside an attachment payload must not be reported');
  const attachments = issuesOf(result, 'pdf_embedded_attachment');
  assert.equal(attachments.length, 1);
  assert.ok(attachments[0].message.includes('inner.pdf'));
  // A phantom object number must not hide the real object of the same number.
  assert.equal(attachments[0].sourceLocator, 'PDF:page:1/obj:6');
  assert.ok(!result.issues.some((issue: any) => issue.code === 'pdf_object_scan_failed'),
    'a well-formed attachment is not a damaged document');
});
test('a valid compressed object stream is not reported as a damaged document', async t => {
  const root = await temp(t);
  const input = join(root, 'predictor.pdf');
  await writeFile(input, buildC01PredictedObjStmPDF());

  const result = await importDocument(input, join(root, 'output'), {pdfRendererPath: await renderer(root, ['C01 PDF PREDICTED OBJECTS'])});

  // /DecodeParms with a PNG predictor is normal producer output, not corruption. Declaring it
  // must not be reported as damage, because that tells the reader to distrust an intact file.
  assert.ok(!result.issues.some((issue: any) => issue.code === 'pdf_object_scan_failed'),
    'a well-formed /ObjStm with /DecodeParms is not damage');
  assert.equal(result.coverage.objectScanFailures, undefined);
  // Conservative limit: a predictor changes the byte layout, so this container is skipped
  // rather than guessed at. The known trade-off is that its annotations stay unreported; the
  // document still keeps the general pdf_text_layer_only notice.
  assert.equal(issuesOf(result, 'pdf_unsupported_annotation').length, 0);
  assert.ok(result.issues.some((issue: any) => issue.code === 'pdf_text_layer_only'));
  assert.equal(result.snapshot.sections.length, 1);
  assert.match(result.snapshot.sections[0].blocks[0].html, /C01 PDF PREDICTED OBJECTS/);
});
test('an encrypted PDF is not reported as structurally damaged', async t => {
  const root = await temp(t);
  const input = join(root, 'encrypted.pdf');
  await writeFile(input, buildC01EncryptedPDF());

  const result = await importDocument(input, join(root, 'output'), {pdfRendererPath: await renderer(root, ['C01 PDF ENCRYPTED'])});

  // Undecryptable stream payloads are not corruption. Claiming damage would tell the reader to
  // distrust an intact file; the general text-layer notice already asks them to check the original.
  assert.ok(!result.issues.some((issue: any) => issue.code === 'pdf_object_scan_failed'),
    'encryption must not be reported as a damaged structure');
  assert.equal(result.coverage.objectScanFailures, undefined);
  // Structure outside the encrypted payloads is still readable, so a visible annotation that
  // is not inside the encrypted container is still reported (the fix must not silence the file).
  const annotations = issuesOf(result, 'pdf_unsupported_annotation');
  assert.equal(annotations.length, 1);
  assert.equal(annotations[0].sourceLocator, 'PDF:page:1/obj:8');
  // The annotation that exists only inside the undecryptable /ObjStm cannot be read; that is a
  // documented limitation, not damage.
  assert.ok(!JSON.stringify(result.issues).includes('encrypted sticky note'));
  assert.equal(result.snapshot.sections.length, 1);
});
test('the word stream inside a literal string does not turn a plain object into a stream', async t => {
  const root = await temp(t);
  const input = join(root, 'string.pdf');
  await writeFile(input, buildC01StreamWordInStringPDF());

  const result = await importDocument(input, join(root, 'output'), {pdfRendererPath: await renderer(root, ['C01 PDF STRING WORD'])});

  // A dictionary string that happens to contain "stream" followed by a newline is data. If it
  // were taken as a stream keyword, the following objects would be swallowed and the visible
  // annotation below it would disappear from the review.
  assert.equal(issuesOf(result, 'pdf_unsupported_annotation').length, 1);
  assert.equal(issuesOf(result, 'pdf_unsupported_annotation')[0].sourceLocator, 'PDF:page:1/obj:5');
  assert.ok(!result.issues.some((issue: any) => issue.code === 'pdf_object_scan_failed'));
});