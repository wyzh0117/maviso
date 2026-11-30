import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {buildC01UnsupportedPDF, buildC01PlainPDF, buildC01CompressedPDF, buildC01NestedAttachmentPDF, buildC01PredictedObjStmPDF, buildC01EncryptedPDF} from '../tests/fixtures/documents/c01-pdf-fixture.ts';

/**
 * Writes the C01 PDF fixtures to disk so a native acceptance run can import them through the
 * real file picker. The bytes come from tests/fixtures/documents/c01-pdf-fixture.ts, so the
 * unit tests and the App-level check exercise exactly the same documents.
 *
 * Usage: node --experimental-strip-types scripts/write-c01-pdf-fixtures.mjs [outputDir]
 */
const outputDir = resolve(process.argv[2] ?? 'dist/native-acceptance/test-fixtures');
await mkdir(outputDir, {recursive: true});
const files = [
  ['c01-pdf-unsupported.pdf', buildC01UnsupportedPDF(),
    '2 pages; page 1 has an embedded text attachment, a form field and a sticky note, page 2 is plain text.'],
  ['c01-pdf-compressed.pdf', buildC01CompressedPDF(),
    'FlateDecode /ObjStm variant: annotations are compressed like a normal PDF producer emits them.'],
  ['c01-pdf-plain.pdf', buildC01PlainPDF(),
    'control document: text only, no attachment or annotation, must not be marked for review.'],
  ['c01-pdf-nested.pdf', buildC01NestedAttachmentPDF(),
    'embedded file whose own bytes look like PDF objects: only ONE attachment may be reported, with no scan-failure notice.'],
  ['c01-pdf-predicted.pdf', buildC01PredictedObjStmPDF(),
    'compressed object stream declaring /DecodeParms with a predictor: must NOT be reported as damaged.'],
  ['c01-pdf-encrypted.pdf', buildC01EncryptedPDF(),
    'encrypted document: must NOT be reported as damaged; the annotation outside the encrypted container is still reported.'],
];
for (const [name, bytes, note] of files) {
  const target = resolve(outputDir, name);
  await writeFile(target, bytes, {mode: 0o644});
  const written = await readFile(target);
  if (!written.equals(bytes)) throw new Error('fixture write verification failed: ' + target);
  console.log(name + '  ' + bytes.length + ' bytes  — ' + note + '\n  ' + target);
}
console.log('');
console.log('Import c01-pdf-unsupported.pdf (or c01-pdf-compressed.pdf) in the App and confirm:');
console.log('  - page 1 keeps its extracted text first, then shows 待核对 placeholders with 查看原文件 links');
console.log('  - the notices list shows pdf_embedded_attachment and pdf_unsupported_annotation entries');
console.log('  - page 2 stays a plain paragraph and gains no placeholder');
console.log('  - importing c01-pdf-plain.pdf shows only the general pdf_text_layer_only notice');
console.log('  - importing c01-pdf-nested.pdf reports exactly one 嵌入附件 and NO 结构无法解析 notice');
console.log('  - importing c01-pdf-predicted.pdf and c01-pdf-encrypted.pdf show NO 结构无法解析 notice');