import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {importDocument, serializeHTML} from '../../packages/document/src/index.ts';
import {buildC01UnsupportedPDF, buildC01PlainPDF, buildC01CompressedPDF} from '../fixtures/documents/c01-pdf-fixture.ts';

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
