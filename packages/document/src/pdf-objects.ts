/**
 * Conservative, structural PDF object scan used only to raise import review notices.
 *
 * Content streams are never decoded for reading order, attachment bytes are never
 * extracted, and nothing here re-renders or repairs the original. The scan answers one
 * question: does this document carry something whose appearance cannot be reproduced from
 * the extracted text layer? Objects that cannot be read produce one bounded local
 * scan-failure notice; a successful text import is never turned into a total failure.
 *
 * Deliberate scope limits (conservative rather than speculative):
 *  - Only uncompressed data and FlateDecode /ObjStm containers are opened. Any other
 *    filter is skipped rather than guessed, and the document keeps its general notice.
 *  - Annotation subtypes outside the table below are left to the general
 *    pdf_text_layer_only notice instead of being enumerated as unsupported.
 */
import {inflateSync} from 'node:zlib';

/** Issue codes for a concrete unsupported object found in the original. */
export type PDFUnsupportedCode = 'pdf_embedded_attachment' | 'pdf_unsupported_annotation';

/** Issue codes emitted by the scan itself; the scan failure is document-level. */
export type PDFNoticeCode = PDFUnsupportedCode | 'pdf_object_scan_failed';

export interface PDFUnsupportedObject {
  /** Issue code from the shared ImportIssue vocabulary. */
  code: PDFUnsupportedCode;
  /** 1-based page number the object belongs to; 0 when it cannot be attributed. */
  page: number;
  /** Object number of the offending indirect object. */
  object: number;
  /** Compact, human-readable kind used inside the review notice. */
  label: string;
  /** File name for an embedded attachment, otherwise the raw annotation subtype. */
  detail: string;
}

export interface PDFObjectScan {
  objects: PDFUnsupportedObject[];
  /** True when a malformed region prevented a complete scan. */
  damaged: boolean;
}

export interface PDFUnsupportedNotice {
  /** Identical to the DOCX placeholder prefix so one UI contract carries both formats. */
  code: PDFNoticeCode;
  page: number;
  object: number;
  locator: string;
  message: string;
}

/** Annotation subtypes whose appearance cannot be rebuilt from extracted text. */
const UNSUPPORTED_ANNOTATIONS = new Set([
  'widget', 'text', 'freetext', 'square', 'circle', 'line', 'polygon', 'polyline',
  'highlight', 'underline', 'squiggly', 'strikeout', 'stamp', 'caret', 'ink',
  'sound', 'movie', 'screen', '3d', 'richmedia',
]);

const ANNOTATION_LABELS: Record<string, string> = {
  widget: '表单域/签名域', text: '便注', freetext: '文本框注释', square: '方框注释', circle: '圆形注释',
  line: '线条注释', polygon: '多边形注释', polyline: '折线注释', highlight: '高亮注释',
  underline: '下划线注释', squiggly: '波浪线注释', strikeout: '删除线注释', stamp: '图章注释',
  caret: '插入符注释', ink: '墨迹注释', sound: '声音注释', movie: '影片注释', screen: '屏幕注释',
  '3d': '三维注释', richmedia: '富媒体注释',
};

/** Bit 2 of /F marks an annotation as hidden; a hidden object is not visible on the page. */
const ANNOTATION_HIDDEN = 2;

const MAX_OBJECTS = 200_000;
const MAX_STREAM_BYTES = 8_000_000;
const MAX_OBJECT_STREAM_ENTRIES = 5_000;
const HEADER = /(?:^|[\r\n\x00])\s*(\d{1,10})\s+(\d{1,5})\s+obj\b/g;
const REFERENCE = /(\d+)\s+\d+\s+R\b/g;

interface RawObject {
  num: number;
  /** Object dictionary/body text with any stream payload excluded. */
  body: string;
  /** Absolute byte range of the stream payload, when this object has one. */
  stream?: { start: number; end: number };
}

/**
 * Finds where a stream payload ends. A declared /Length that lands on an endstream keyword is
 * trusted first: binary payloads legitimately contain the bytes "endstream" and "obj", so
 * scanning for the keyword alone can cut a stream short and misfire on its contents.
 */
function streamEnd(ascii: string, payloadStart: number, dict: string, keyword: number): number {
  const declared = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
  if (!declared) return keyword;
  const length = Number(declared[1]);
  if (!Number.isSafeInteger(length) || length < 0) return keyword;
  const candidate = payloadStart + length;
  // Only accept the declared length when it really is followed by the endstream keyword;
  // otherwise fall back to the keyword scan so a wrong /Length cannot hide an object.
  if (candidate <= keyword && /^[\r\n]*endstream/.test(ascii.slice(candidate, candidate + 16))) return candidate;
  return keyword;
}

function streamPayloadStart(ascii: string, bodyStart: number, dict: string, keyword: number): number {
  const at = dict.lastIndexOf('stream');
  let start = at >= 0 ? bodyStart + at + 'stream'.length : keyword;
  if (ascii[start] === '\r') start++;
  if (ascii[start] === '\n') start++;
  return start;
}

/** Reads indirect objects, skipping stream payloads so their bytes are never parsed. */
function readObjects(ascii: string): { objects: RawObject[]; damaged: boolean } {
  const objects: RawObject[] = [];
  let damaged = false;
  let cursor = 0;
  while (cursor < ascii.length && objects.length < MAX_OBJECTS) {
    HEADER.lastIndex = cursor;
    const header = HEADER.exec(ascii);
    if (!header) break;
    const num = Number(header[1]);
    const bodyStart = header.index + header[0].length;
    const endStream = ascii.indexOf('endstream', bodyStart);
    const endObj = ascii.indexOf('endobj', bodyStart);
    const isStream = endStream >= 0 && (endObj < 0 || endStream < endObj);
    if (isStream) {
      const dict = ascii.slice(bodyStart, endStream);
      const payloadStart = streamPayloadStart(ascii, bodyStart, dict, endStream);
      const end = streamEnd(ascii, payloadStart, dict, endStream);
      if (Number.isSafeInteger(num) && num > 0 && payloadStart <= end) objects.push({num, body: dict, stream: {start: payloadStart, end}});
      const after = ascii.indexOf('endobj', end);
      if (after < 0) { damaged = true; break; }
      cursor = after + 'endobj'.length;
      continue;
    }
    HEADER.lastIndex = bodyStart;
    const next = HEADER.exec(ascii);
    if (next && (endObj < 0 || next.index < endObj)) {
      // The body region swallowed the next object header, so it cannot be trusted.
      damaged = true;
      cursor = next.index;
      continue;
    }
    if (endObj < 0) { damaged = true; break; }
    if (Number.isSafeInteger(num) && num > 0) objects.push({num, body: ascii.slice(bodyStart, endObj)});
    cursor = endObj + 'endobj'.length;
  }
  return {objects, damaged};
}

/** Expands FlateDecode /ObjStm containers so compressed annotations are not silently skipped. */
function expandObjectStreams(data: Buffer, objects: RawObject[]): { objects: RawObject[]; damaged: boolean } {
  const expanded: RawObject[] = [];
  let damaged = false;
  for (const object of objects) {
    if (!object.stream || !/\/Type\s*\/ObjStm\b/.test(object.body)) continue;
    const count = Number((/\/N\s+(\d+)/.exec(object.body) ?? [])[1] ?? 0);
    const first = Number((/\/First\s+(\d+)/.exec(object.body) ?? [])[1] ?? 0);
    const filter = /\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/.exec(object.body)?.[1] ?? '';
    const length = object.stream.end - object.stream.start;
    if (!Number.isSafeInteger(count) || count <= 0 || count > MAX_OBJECT_STREAM_ENTRIES) { damaged = true; continue; }
    if (!Number.isSafeInteger(first) || first < 0) { damaged = true; continue; }
    if (length <= 0 || length > MAX_STREAM_BYTES) { damaged = true; continue; }
    if (filter && !/\/FlateDecode\b/.test(filter)) continue;
    if (/\/DecodeParms\b/.test(object.body) && !/\/Predictor\s*(1\b|\[\s*1\s*\])/.test(object.body)) { damaged = true; continue; }
    let decoded: string;
    try { decoded = inflateSync(data.subarray(object.stream.start, object.stream.end), {maxOutputLength: MAX_STREAM_BYTES}).toString('latin1'); }
    catch { damaged = true; continue; }
    if (first > decoded.length) { damaged = true; continue; }
    const header = decoded.slice(0, first).trim().split(/\s+/).filter(Boolean).map(Number);
    if (header.length < count * 2 || header.some(value => !Number.isSafeInteger(value))) { damaged = true; continue; }
    for (let index = 0; index < count; index++) {
      const num = header[index * 2];
      const at = header[index * 2 + 1];
      const next = index + 1 < count ? header[(index + 1) * 2 + 1] : decoded.length - first;
      if (num <= 0 || at < 0 || next < at || first + next > decoded.length) { damaged = true; break; }
      expanded.push({num, body: decoded.slice(first + at, first + next)});
    }
  }
  return {objects: [...objects, ...expanded], damaged};
}

/**
 * Numbers pages in real reading order by walking /Pages /Kids, falling back to file order
 * only when the page tree is unavailable. Object order in the file is not page order.
 */
function pageIndexByObject(objects: RawObject[], byNumber: Map<number, RawObject>): Map<number, number> {
  const ordered: number[] = [];
  const seen = new Set<number>();
  const walk = (num: number, depth: number) => {
    if (depth > 64 || seen.has(num)) return;
    seen.add(num);
    const node = byNumber.get(num);
    if (!node) return;
    if (/\/Type\s*\/Pages\b/.test(node.body)) {
      const kids = /\/Kids\s*\[(.*?)\]/s.exec(node.body);
      if (!kids) return;
      for (const reference of kids[1].matchAll(REFERENCE)) walk(Number(reference[1]), depth + 1);
      return;
    }
    ordered.push(num);
  };
  const root = objects.find(object => /\/Type\s*\/Pages\b/.test(object.body) && !/\/Parent\b/.test(object.body));
  if (root) walk(root.num, 0);
  if (ordered.length) return new Map(ordered.map((num, index) => [num, index + 1]));
  const pages: number[] = [];
  for (const object of objects) if (/\/Type\s*\/Page\b(?!s)/.test(object.body)) pages.push(object.num);
  return new Map(pages.map((num, index) => [num, index + 1]));
}

/** Maps an annotation object number to the page object that lists it in /Annots. */
function annotationOwners(objects: RawObject[], byNumber: Map<number, RawObject>): Map<number, number> {
  const owners = new Map<number, number>();
  const collect = (text: string, page: number) => {
    for (const reference of text.matchAll(REFERENCE)) {
      const num = Number(reference[1]);
      if (!owners.has(num)) owners.set(num, page);
    }
  };
  for (const object of objects) {
    if (!/\/Annots\b/.test(object.body)) continue;
    const inline = /\/Annots\s*\[(.*?)\]/s.exec(object.body);
    if (inline) { collect(inline[1], object.num); continue; }
    const indirect = /\/Annots\s+(\d+)\s+\d+\s+R\b/.exec(object.body);
    const array = indirect ? byNumber.get(Number(indirect[1])) : undefined;
    if (array) collect(array.body, object.num);
  }
  return owners;
}

/** Decodes a PDF text string in a /UF or /F entry into a bounded display name. */
function fileName(filespec: RawObject | undefined): string {
  if (!filespec) return '未知附件';
  const clean = (value: string) => value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 200);
  const literal = /\/(?:UF|F)\s*\(((?:\\.|[^\\)])*)\)/.exec(filespec.body);
  if (literal) {
    const decoded = literal[1].replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, escape: string) => {
      const simple: Record<string, string> = {n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\'};
      return simple[escape] ?? String.fromCharCode(parseInt(escape, 8) & 0xff);
    });
    return clean(decoded) || '未知附件';
  }
  const hex = /\/(?:UF|F)\s*<([0-9A-Fa-f\s]+)>/.exec(filespec.body);
  if (!hex) return '未知附件';
  const value = hex[1].replace(/\s+/g, '');
  if (!value || value.length % 2 !== 0) return '未知附件';
  let text = '';
  for (let index = 0; index < value.length && text.length < 200; index += 2) text += String.fromCharCode(parseInt(value.slice(index, index + 2), 16));
  return clean(text) || '未知附件';
}

/**
 * Scans a PDF buffer for embedded file attachments and visible annotations.
 * Never throws; unreadable regions become a single damage flag.
 */
export function scanPDFUnsupportedObjects(data: Buffer): PDFObjectScan {
  const base = readObjects(data.toString('latin1'));
  const expanded = expandObjectStreams(data, base.objects);
  const objects = expanded.objects;
  const byNumber = new Map(objects.map(object => [object.num, object]));
  const pages = pageIndexByObject(objects, byNumber);
  const owners = annotationOwners(objects, byNumber);
  const pageOf = (num: number): number => {
    const owner = owners.get(num);
    return owner !== undefined ? pages.get(owner) ?? 0 : pages.get(num) ?? 0;
  };

  const embedded = new Set<number>();
  for (const object of objects) if (/\/Type\s*\/EmbeddedFile\b/.test(object.body)) embedded.add(object.num);

  const found: PDFUnsupportedObject[] = [];
  const reported = new Set<number>();
  const report = (num: number, code: PDFUnsupportedCode, label: string, detail: string, page = pageOf(num)) => {
    if (reported.has(num)) return;
    reported.add(num);
    found.push({code, page, object: num, label, detail});
  };

  const filespecs = new Map<number, RawObject>();
  for (const object of objects) {
    const declared = /\/Type\s*\/Filespec\b/.test(object.body);
    const hasEF = /\/EF\b/.test(object.body);
    if (!declared && !hasEF) continue;
    const references = [...object.body.matchAll(REFERENCE)].map(reference => Number(reference[1]));
    if (!declared && !references.some(num => embedded.has(num))) continue;
    filespecs.set(object.num, object);
  }

  // Visible annotations. A FileAttachment points at the Filespec of a real embedded file.
  for (const object of objects) {
    if (!/\/Type\s*\/Annot\b/.test(object.body)) continue;
    const kind = /\/Subtype\s*\/([A-Za-z0-9]+)/.exec(object.body)?.[1];
    if (!kind) continue;
    const subtype = kind.toLowerCase();
    if (Number((/\/F\s+(\d+)/.exec(object.body) ?? [])[1] ?? 0) & ANNOTATION_HIDDEN) continue;
    if (subtype === 'fileattachment') {
      const filespec = filespecs.get(Number((/\/FS\s+(\d+)\s+\d+\s+R\b/.exec(object.body) ?? [])[1] ?? 0));
      if (filespec) { report(filespec.num, 'pdf_embedded_attachment', '嵌入附件', fileName(filespec), pageOf(object.num)); continue; }
    }
    if (!UNSUPPORTED_ANNOTATIONS.has(subtype)) continue;
    report(object.num, 'pdf_unsupported_annotation', ANNOTATION_LABELS[subtype] ?? `${kind} 注释`, kind);
  }

  // Filespecs reached through /Names /EmbeddedFiles rather than through an annotation.
  for (const [num, object] of filespecs) report(num, 'pdf_embedded_attachment', '嵌入附件', fileName(object));

  found.sort((a, b) => a.page - b.page || a.object - b.object);
  return {objects: found, damaged: base.damaged || expanded.damaged};
}

/** Locator that lets a reader find the untouched object in the preserved original. */
export function pdfObjectLocator(object: PDFUnsupportedObject): string {
  return object.page > 0 ? `PDF:page:${object.page}/obj:${object.object}` : `PDF:object:${object.object}`;
}

/** One review notice per unsupported object, phrased like the DOCX placeholders. */
export function pdfUnsupportedNotices(scan: PDFObjectScan, damaged: boolean, originalPath: string): PDFUnsupportedNotice[] {
  const notices: PDFUnsupportedNotice[] = scan.objects.map(object => ({
    code: object.code,
    page: object.page,
    object: object.object,
    locator: pdfObjectLocator(object),
    message: object.code === 'pdf_embedded_attachment'
      ? `PDF 第 ${object.page || '?'} 页包含嵌入附件“${object.detail}”；附件字节未提取、未执行，原文件已完整保留，请对照原稿核对。`
      : `PDF 第 ${object.page || '?'} 页包含${object.label}（/${object.detail}）；其外观无法由文字层重建，原文件已完整保留，请对照原稿核对。`,
  }));
  if (damaged) notices.push({
    code: 'pdf_object_scan_failed',
    page: 0,
    object: 0,
    locator: 'PDF:objects',
    message: `PDF 局部结构无法解析，未能确认其余嵌入对象；文字层导入结果已保留，请对照原文件（${originalPath}）核对。`,
  });
  return notices;
}
