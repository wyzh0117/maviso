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

// ---------------------------------------------------------------------------
// C01 acceptance-fixture contract.
//
// The App-level re-verification imports the exact bytes written by
// scripts/write-c01-pdf-fixtures.mjs, so the expectations printed by that script
// must be enforced here instead of only being described in prose. Each case below
// states the expected object count AND the expected absence of the neighbouring
// symptom, so a fixture that silently stops covering its defect fails.
// ---------------------------------------------------------------------------

/** C01 fixture files as the native acceptance run writes and imports them. */
const C01_FIXTURES = [
  { file: 'c01-pdf-unsupported.pdf', build: buildC01UnsupportedPDF, damaged: false, attachments: 1, annotations: 2,
    text: 'C01 PDF UNSUPPORTED PAGE ONE',
    contract: 'attachment 12 and visible annotations 8/9 are reported' },
  { file: 'c01-pdf-compressed.pdf', build: buildC01CompressedPDF, damaged: false, attachments: 0, annotations: 2,
    text: 'C01 PDF COMPRESSED OBJECTS',
    contract: 'FlateDecode /ObjStm annotations 15/16 are reported' },
  { file: 'c01-pdf-plain.pdf', build: buildC01PlainPDF, damaged: false, attachments: 0, annotations: 0,
    text: 'C01 PDF PLAIN TEXT ONLY',
    contract: 'control document reports nothing' },
  { file: 'c01-pdf-nested.pdf', build: buildC01NestedAttachmentPDF, damaged: false, attachments: 1, annotations: 0,
    text: 'C01 PDF NESTED ATTACHMENT',
    contract: 'attachment payload objects stay data: one attachment, no phantom /Widget' },
  { file: 'c01-pdf-predicted.pdf', build: buildC01PredictedObjStmPDF, damaged: false, attachments: 0, annotations: 0,
    text: 'C01 PDF PREDICTED OBJECTS',
    contract: 'a legal /DecodeParms predictor is skipped silently, never called damage' },
  { file: 'c01-pdf-encrypted.pdf', build: buildC01EncryptedPDF, damaged: false, attachments: 0, annotations: 1,
    text: 'C01 PDF ENCRYPTED',
    contract: 'ciphertext is a limit, not damage; the readable annotation outside it survives' },
] as const;

for (const fixture of C01_FIXTURES) {
  test('C01 fixture ' + fixture.file + ' keeps its documented import contract', async t => {
    const root = await temp(t);
    const input = join(root, fixture.file);
    const bytes = fixture.build();
    await writeFile(input, bytes);

    const result = await importDocument(input, join(root, 'output'), {pdfRendererPath: await renderer(root, [fixture.text])});

    // The text layer always survives: a fixture is never allowed to become a failed import.
    assert.match(result.snapshot.sections[0].blocks[0].html, new RegExp(fixture.text));

    const attachments = issuesOf(result, 'pdf_embedded_attachment');
    const annotations = issuesOf(result, 'pdf_unsupported_annotation');
    const scanFailures = issuesOf(result, 'pdf_object_scan_failed');

    assert.equal(attachments.length, fixture.attachments,
      fixture.file + ': ' + fixture.contract + ' — embedded attachment count');
    assert.equal(annotations.length, fixture.annotations,
      fixture.file + ': ' + fixture.contract + ' — unsupported annotation count');

    // No fixture is allowed to be reported as structurally damaged. For the encrypted and
    // predictor variants this IS the fix under test; for the rest it proves the scan is quiet.
    assert.equal(scanFailures.length, fixture.damaged ? 1 : 0,
      fixture.file + ': ' + fixture.contract + ' — scan-failure notices');
    assert.equal(result.coverage.objectScanFailures, fixture.damaged ? 1 : undefined,
      fixture.file + ': coverage must not claim damage');
    assert.equal(result.coverage.unsupportedObjects, fixture.attachments + fixture.annotations || undefined,
      fixture.file + ': coverage object count');

    // The general text-layer notice is always present, so a quiet scan never means "no caveat".
    assert.ok(result.issues.some((issue: any) => issue.code === 'pdf_text_layer_only'),
      fixture.file + ': the general text-layer notice must remain');

    // Every placeholder is a review block pointing back into the preserved original.
    const objectBlocks = result.snapshot.sections.flatMap((section: any) => section.blocks).filter((block: any) => block.kind === 'object');
    assert.equal(objectBlocks.length, fixture.attachments + fixture.annotations,
      fixture.file + ': one placeholder block per reported object');
    for (const block of objectBlocks) {
      assert.match(block.html, /待核对/);
      assert.ok(block.review, fixture.file + ': placeholder keeps a review message');
      assert.ok(block.html.includes('查看原文件'), fixture.file + ': placeholder links to the original');
    }

    // Original bytes are untouched and the plain control truly gains nothing.
    assert.deepEqual(await readFile(join(root, 'output', result.provenance.originalPath)), bytes);
    assert.deepEqual(await readFile(input), bytes);
  });
}

test('C01 plain and encrypted controls stay distinguishable from an unsupported document', async t => {
  const root = await temp(t);
  const summary = async (name: string, bytes: Buffer, text: string) => {
    const input = join(root, name);
    await writeFile(input, bytes);
    const result = await importDocument(input, join(root, name + '-out'), {pdfRendererPath: await renderer(root, [text])});
    return {
      total: result.issues.filter((issue: any) => issue.code !== 'pdf_text_layer_only' && issue.code !== 'pdf_page_without_text').length,
      coverage: result.coverage,
      reviewBlocks: result.snapshot.sections.flatMap((section: any) => section.blocks).filter((block: any) => block.kind === 'object').length,
    };
  };

  const plain = await summary('plain.pdf', buildC01PlainPDF(), 'C01 PDF PLAIN TEXT ONLY');
  const encrypted = await summary('encrypted.pdf', buildC01EncryptedPDF(), 'C01 PDF ENCRYPTED');
  const unsupported = await summary('unsupported.pdf', buildC01UnsupportedPDF(), 'C01 PDF UNSUPPORTED PAGE ONE');

  // The control is strictly quieter than a document that really carries objects: if the plain
  // fixture ever starts reporting, the scanner has begun guessing instead of proving.
  assert.deepEqual(plain.coverage, {pages: 1, textPages: 1}, 'the plain control keeps the pre-existing coverage shape');
  assert.equal(plain.total, 0, 'the plain control reports no object at all');
  assert.equal(plain.reviewBlocks, 0, 'the plain control gains no placeholder');

  // Encryption is reported as an unreadable limit only: it must stay quieter than a document
  // with a real attachment, while still surfacing the annotation that is genuinely readable.
  assert.deepEqual(encrypted.coverage, {pages: 1, textPages: 1, unsupportedObjects: 1});
  assert.equal(encrypted.total, 1, 'only the readable annotation, no damage notice');
  assert.equal(encrypted.reviewBlocks, 1);

  // The unsupported document is the loud one; ordering proves the three are not interchangeable.
  assert.ok(unsupported.total > encrypted.total && encrypted.total > plain.total,
    'plain < encrypted < unsupported must remain distinct');
  assert.equal(unsupported.coverage.unsupportedObjects, 3);
  assert.equal(unsupported.reviewBlocks, 3);
});
