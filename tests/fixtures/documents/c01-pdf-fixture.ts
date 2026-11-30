/**
 * Programmatically built, standards-valid PDF fixtures for C01 unsupported-object coverage.
 *
 * Each fixture is a genuine PDF assembled from source bytes: nothing is copied from a real
 * application screenshot, a third-party file or an exported acceptance artifact. Every
 * fixture is read back by PDFKit with the expected page and annotation counts, so the
 * scanner is exercised against real documents rather than a lookup table.
 *
 * Object map of buildC01UnsupportedPDF():
 *   1 catalog   2 pages   3 page 1   4 page 2   5 font
 *   6 page-1 content stream   7 page-2 content stream
 *   8 /Widget  annotation      (interactive form field, page 1)
 *   9 /Text    annotation      (sticky note, page 1)
 *  10 /Square  annotation      (/F 2 => hidden, must NOT be reported as visible)
 *  11 /FileAttachment annot    (page 1, /FS -> 12)
 *  12 /Filespec + /EF          13 /EmbeddedFile stream
 *  14 indirect /Annots array for page 1
 * Page 2 deliberately carries no annotations, so a mixed fixture proves the scanner does
 * not blanket-mark every page of a PDF.
 *
 * buildC01CompressedPDF() stores the same annotations inside a FlateDecode /ObjStm the way
 * Word and LibreOffice normally do, and declares them with a real cross-reference stream so
 * ordinary PDF readers resolve them too.
 */
import {deflateSync} from 'node:zlib';

const encoder = new TextEncoder();
const lengthOf = (value: string): number => encoder.encode(value).length;

interface PDFObject {
  num: number;
  /** Object dictionary and, for streams, the raw payload between stream/endstream. */
  body: string;
  /** Raw (possibly binary) stream payload; /Length is derived from these exact bytes. */
  payload?: Buffer;
}

function encodeObject(object: PDFObject): Buffer {
  if (!object.payload) return Buffer.from(`${object.num} 0 obj\n${object.body}\nendobj\n`, 'latin1');
  const head = Buffer.from(`${object.num} 0 obj\n${object.body} /Length ${object.payload.length} >>\nstream\n`, 'latin1');
  return Buffer.concat([head, object.payload, Buffer.from('\nendstream\nendobj\n', 'latin1')]);
}

/** Classic xref table: every object number 1..N is a plain in-file entry. */
function pdf(objects: PDFObject[]): Buffer {
  const chunks: Buffer[] = [Buffer.from('%PDF-1.7\n', 'latin1')];
  const offsets = new Map<number, number>();
  let position = chunks[0].length;
  for (const object of objects) {
    offsets.set(object.num, position);
    const encoded = encodeObject(object);
    chunks.push(encoded);
    position += encoded.length;
  }
  const size = objects.length + 1;
  let xref = 'xref\n0 ' + size + '\n0000000000 65535 f \n';
  for (let num = 1; num < size; num++) xref += `${String(offsets.get(num)).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${position}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(chunks);
}

/**
 * Cross-reference stream (PDF 1.5+) so objects packed inside an /ObjStm are declared with
 * compression type 2 and remain resolvable by ordinary readers.
 */
function pdfWithXrefStream(body: PDFObject[], packed: Map<number, number>, objectStreamNum: number, size: number): Buffer {
  const chunks: Buffer[] = [Buffer.from('%PDF-1.7\n', 'latin1')];
  const offsets = new Map<number, number>();
  let position = chunks[0].length;
  for (const object of body) {
    offsets.set(object.num, position);
    const encoded = encodeObject(object);
    chunks.push(encoded);
    position += encoded.length;
  }
  const xrefNum = Math.max(...body.map(object => object.num)) + 1;
  const xrefOffset = position;
  // /W [1 4 2]: type, 4-byte offset or object-stream number, 2-byte index.
  const rows: Buffer[] = [];
  for (let num = 0; num < size; num++) {
    const row = Buffer.alloc(7);
    if (num === 0) { row[0] = 0; row.writeUInt32BE(0, 1); row.writeUInt16BE(65535, 5); }
    else if (packed.has(num)) { row[0] = 2; row.writeUInt32BE(objectStreamNum, 1); row.writeUInt16BE(packed.get(num)!, 5); }
    else if (offsets.has(num)) { row[0] = 1; row.writeUInt32BE(offsets.get(num)!, 1); row.writeUInt16BE(0, 5); }
    else { row[0] = 0; row.writeUInt32BE(0, 1); row.writeUInt16BE(0, 5); }
    rows.push(row);
  }
  const dictionary = `<< /Type /XRef /Size ${size} /W [1 4 2] /Root 1 0 R /Filter /FlateDecode`;
  const stream = deflateSync(Buffer.concat(rows));
  chunks.push(Buffer.from(`${xrefNum} 0 obj\n${dictionary} /Length ${stream.length} >>\nstream\n`, 'latin1'));
  chunks.push(stream);
  chunks.push(Buffer.from(`\nendstream\nendobj\nstartxref\n${xrefOffset}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(chunks);
}

const textStream = (text: string): PDFObject['payload'] => Buffer.from(text, 'latin1');

/** Page 1 carries an embedded attachment, a form field and a sticky note; page 2 is plain. */
export function buildC01UnsupportedPDF(): Buffer {
  return pdf([
    {num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>'},
    {num: 2, body: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>'},
    {num: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R /Annots 14 0 R >>'},
    {num: 4, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>'},
    {num: 5, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'},
    {num: 6, body: '<<', payload: textStream('BT /F1 18 Tf 54 720 Td (C01 PDF UNSUPPORTED PAGE ONE) Tj ET\n')},
    {num: 7, body: '<<', payload: textStream('BT /F1 18 Tf 54 720 Td (C01 PDF PLAIN PAGE TWO) Tj ET\n')},
    {num: 8, body: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (maviso-field) /Rect [54 600 300 624] /P 3 0 R >>'},
    {num: 9, body: '<< /Type /Annot /Subtype /Text /Contents (maviso sticky note) /Rect [320 600 340 620] /P 3 0 R >>'},
    {num: 10, body: '<< /Type /Annot /Subtype /Square /F 2 /Rect [54 500 200 560] /P 3 0 R >>'},
    {num: 11, body: '<< /Type /Annot /Subtype /FileAttachment /FS 12 0 R /Rect [320 560 340 580] /P 3 0 R >>'},
    {num: 12, body: '<< /Type /Filespec /F (c01-embedded-note.txt) /UF (c01-embedded-note.txt) /EF << /F 13 0 R /UF 13 0 R >> >>'},
    {num: 13, body: '<< /Type /EmbeddedFile /Subtype /text#2Fplain', payload: textStream('SYNTHETIC EMBEDDED ATTACHMENT - MUST NOT BE EXTRACTED OR EXECUTED\n')},
    {num: 14, body: '[ 8 0 R 9 0 R 10 0 R 11 0 R ]'},
  ]);
}

/** A structurally valid PDF with no annotations, attachments or forms: it must not be marked. */
export function buildC01PlainPDF(): Buffer {
  return pdf([
    {num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>'},
    {num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'},
    {num: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>'},
    {num: 4, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'},
    {num: 5, body: '<<', payload: textStream('BT /F1 18 Tf 54 720 Td (C01 PDF PLAIN TEXT ONLY) Tj ET\n')},
  ]);
}

/**
 * The same kind of unsupported content, but the annotation objects are compressed inside a
 * FlateDecode /ObjStm and declared through a cross-reference stream, exactly as a normal
 * PDF producer emits them.
 */
export function buildC01CompressedPDF(): Buffer {
  const inner: [number, string][] = [
    [15, '<< /Type /Annot /Subtype /Text /Contents (packed sticky note) /Rect [40 40 90 70] /P 3 0 R >>'],
    [16, '<< /Type /Annot /Subtype /Widget /FT /Tx /Rect [100 100 220 130] /P 3 0 R >>'],
    [17, '<< /Type /Annot /Subtype /Square /F 2 /Rect [10 10 30 30] /P 3 0 R >>'],
  ];
  const header: string[] = [];
  const bodies: string[] = [];
  let offset = 0;
  for (const [num, body] of inner) {
    header.push(`${num} ${offset}`);
    bodies.push(body);
    offset += lengthOf(body) + 1;
  }
  const head = header.join(' ') + '\n';
  const first = lengthOf(head);
  const packedStream = deflateSync(Buffer.from(head + bodies.join(' '), 'latin1'));
  // Object 7 is the /ObjStm; object 8 (the xref stream) is appended by pdfWithXrefStream.
  const body: PDFObject[] = [
    {num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>'},
    {num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'},
    {num: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [15 0 R 16 0 R 17 0 R] >>'},
    {num: 4, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'},
    {num: 5, body: '<<', payload: textStream('BT /F1 18 Tf 54 720 Td (C01 PDF COMPRESSED OBJECTS) Tj ET\n')},
    {num: 6, body: `<< /Type /ObjStm /N ${inner.length} /First ${first} /Filter /FlateDecode`, payload: packedStream},
  ];
  const packed = new Map<number, number>(inner.map(([num], index) => [num, index]));
  return pdfWithXrefStream(body, packed, 6, 18);
}
/**
 * An embedded file whose payload is itself a small PDF carrying a /Widget annotation.
 *
 * The payload bytes contain "N 0 obj … endobj" text and belong to the attachment, not to the
 * host document's object graph. A scanner that slices objects by keyword rather than by the
 * real stream boundaries reports that inner /Widget and loses the real object 5 in the
 * process, so this fixture pins both behaviours.
 */
export function buildC01NestedAttachmentPDF(): Buffer {
  const inner = '%PDF-1.4\n1 0 obj\n<< /Type /Annot /Subtype /Widget /FT /Tx >>\nendobj\ntrailer\n';
  return pdf([
    {num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>'},
    {num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'},
    {num: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 4 0 R /Annots [7 0 R] >>'},
    {num: 4, body: '<<', payload: textStream('BT /F1 18 Tf 54 720 Td (C01 PDF NESTED ATTACHMENT) Tj ET\n')},
    {num: 5, body: '<< /Type /EmbeddedFile /Subtype /text#2Fplain', payload: textStream(inner)},
    {num: 6, body: '<< /Type /Filespec /F (inner.pdf) /UF (inner.pdf) /EF << /F 5 0 R /UF 5 0 R >> >>'},
    // A FileAttachment annotation must point at the Filespec; /Annots may only list annotations.
    {num: 7, body: '<< /Type /Annot /Subtype /FileAttachment /FS 6 0 R /Rect [320 560 340 580] /P 3 0 R >>'},
  ]);
}
/**
 * An /ObjStm that declares /DecodeParms with a PNG predictor, as normal producers do.
 * The stream is still plain FlateDecode, so it is readable; the declaration alone must not be
 * reported as structural damage.
 */
export function buildC01PredictedObjStmPDF(): Buffer {
  const inner: [number, string][] = [
    [9, '<< /Type /Annot /Subtype /Text /Contents (predicted sticky note) /Rect [40 40 90 70] /P 3 0 R >>'],
  ];
  const header: string[] = [];
  const bodies: string[] = [];
  let offset = 0;
  for (const [num, body] of inner) {
    header.push(`${num} ${offset}`);
    bodies.push(body);
    offset += lengthOf(body) + 1;
  }
  const head = header.join(' ') + '\n';
  const first = lengthOf(head);
  const packedStream = deflateSync(Buffer.from(head + bodies.join(' '), 'latin1'));
  const body: PDFObject[] = [
    {num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>'},
    {num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'},
    {num: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [9 0 R] >>'},
    {num: 4, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'},
    {num: 5, body: '<<', payload: textStream('BT /F1 18 Tf 54 720 Td (C01 PDF PREDICTED OBJECTS) Tj ET\n')},
    {num: 6, body: `<< /Type /ObjStm /N ${inner.length} /First ${first} /Filter /FlateDecode /DecodeParms << /Columns 4 /Predictor 12 >>`, payload: packedStream},
  ];
  const packed = new Map<number, number>(inner.map(([num], index) => [num, index]));
  return pdfWithXrefStream(body, packed, 6, 18);
}
/**
 * An encrypted PDF (ISO 32000 /Encrypt in the trailer).
 *
 * Objects remain structurally intact, but stream payloads are encrypted, so /ObjStm contents
 * cannot be inflated without the document key. Not being able to decrypt is not corruption:
 * reporting these files as damaged told readers to distrust intact documents, and 4 of the 5
 * encrypted PDFs found on a real machine were flagged that way.
 *
 * Object 8 stays readable so this fixture also proves the fix does not silence the whole
 * document: only objects that genuinely cannot be read are lost.
 */
export function buildC01EncryptedPDF(): Buffer {
  const inner: [number, string][] = [
    [9, '<< /Type /Annot /Subtype /Text /Contents (encrypted sticky note) /Rect [40 40 90 70] /P 3 0 R >>'],
  ];
  const header: string[] = [];
  const bodies: string[] = [];
  let offset = 0;
  for (const [num, body] of inner) {
    header.push(`${num} ${offset}`);
    bodies.push(body);
    offset += lengthOf(body) + 1;
  }
  const head = header.join(' ') + '\n';
  const first = lengthOf(head);
  // Deliberately not a decodable Flate stream: it stands in for ciphertext.
  const ciphertext = Buffer.from('ENCRYPTEDPAYLOADNOTINFLATABLE0123456789', 'latin1');
  const body: PDFObject[] = [
    {num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>'},
    {num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'},
    {num: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [8 0 R 9 0 R] >>'},
    {num: 4, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'},
    {num: 5, body: '<<', payload: textStream('BT /F1 18 Tf 54 720 Td (C01 PDF ENCRYPTED) Tj ET\n')},
    // Object 8 is a readable annotation outside the encrypted container; object 9 is only
    // reachable inside the undecryptable /ObjStm.
    {num: 8, body: '<< /Type /Annot /Subtype /Square /Rect [54 500 200 560] /P 3 0 R >>'},
    {num: 6, body: `<< /Type /ObjStm /N ${inner.length} /First ${first} /Filter /FlateDecode`, payload: ciphertext},
    {num: 7, body: '<< /Filter /Standard /V 2 /R 3 /Length 128 /P -3904 >>'},
  ];
  const base = pdf(body);
  // Declare /Encrypt in the trailer, the way an encrypted document does.
  const text = base.toString('latin1').replace('/Root 1 0 R >>', '/Root 1 0 R /Encrypt 7 0 R >>');
  return Buffer.from(text, 'latin1');
}
/**
 * A plain (non-stream) object whose literal string contains "stream" followed by a newline.
 * The PDF grammar allows this; treating the word as a stream keyword would swallow the
 * annotation that follows and hide a visible object from review.
 */
export function buildC01StreamWordInStringPDF(): Buffer {
  return pdf([
    {num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>'},
    {num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'},
    {num: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R /Annots [5 0 R] >>'},
    {num: 4, body: '<<', payload: textStream('BT /F1 18 Tf 54 720 Td (C01 PDF STRING WORD) Tj ET\n')},
    {num: 5, body: '<< /Type /Annot /Subtype /Stamp /Contents (the word stream\nappears inside this string) /Rect [40 40 90 70] /P 3 0 R >>'},
    {num: 6, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'},
  ]);
}
