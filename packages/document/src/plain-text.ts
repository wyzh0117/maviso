import { DOMParser } from 'linkedom';
import { assertDocument } from '../../contracts/src/index.ts';
import type { DocumentSnapshot } from '../../contracts/src/index.ts';

const ALLOWED_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'div']);
const BLOCK_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'section', 'article', 'header', 'footer',
  'aside', 'figure', 'figcaption', 'blockquote', 'pre', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'address', 'main',
]);
const IGNORED_TAGS = new Set([
  'script', 'style', 'img', 'picture', 'video', 'audio', 'source', 'track', 'iframe', 'object',
  'embed', 'svg', 'math', 'canvas', 'template', 'head', 'title', 'meta', 'link', 'base',
  'input', 'textarea', 'select', 'option',
]);

export interface SerializePlainTextOptions {
  /** The caller has already obtained confirmation for intentionally discarded semantics. */
  allowLoss?: boolean;
}

/** Raised when saving as plain text would discard document semantics. */
export class TextLossConfirmationRequiredError extends Error {
  readonly code = 'text_loss_confirmation_required';

  constructor(detail: string) {
    super(`Saving as plain text could lose document information: ${detail}`);
    this.name = 'TextLossConfirmationRequiredError';
  }
}

function refuseLoss(detail: string): never {
  throw new TextLossConfirmationRequiredError(detail);
}

function htmlBlockToText(html: string, allowLoss: boolean): string {
  if (!allowLoss && /<!\s*doctype\b|<\?xml\b/i.test(html)) {
    return refuseLoss('document declarations are not plain text');
  }
  const document = new DOMParser().parseFromString(`<html><body>${html}</body></html>`, 'text/html');

  const readNode = (node: any): string => {
    if (node.nodeType === 3) return node.data ?? node.nodeValue ?? '';
    if (node.nodeType !== 1) {
      return allowLoss ? '' : refuseLoss('comments or other non-text markup are present');
    }

    const tag = String(node.localName ?? '').toLowerCase();
    if (allowLoss && IGNORED_TAGS.has(tag)) return '';
    if (!allowLoss && !ALLOWED_TAGS.has(tag)) {
      return refuseLoss(`the <${tag || 'unknown'}> element is not plain text`);
    }
    if (!allowLoss && node.attributes?.length) return refuseLoss(`the <${tag}> element has attributes`);
    if (tag === 'br') {
      if (!allowLoss && node.childNodes?.length) return refuseLoss('a line break contains nested content');
      return '\n';
    }
    if (tag === 'hr') return '\n';

    const contents = Array.from(node.childNodes ?? [], readNode).join('');
    return allowLoss && BLOCK_TAGS.has(tag) ? `\n\n${contents}\n\n` : !allowLoss ? `\n\n${contents}\n\n` : contents;
  };

  const text = Array.from(document.body.childNodes ?? [], readNode)
    .join('')
    .replace(/\r\n?/g, '\n')
    .replace(/\n(?:[ \t]*\n)+/g, '\n\n')
    .trim();
  return text;
}

/**
 * Serialize a document as plain text. By default only text-only snapshots are
 * accepted; callers may set allowLoss after obtaining explicit confirmation to
 * flatten rich body markup and omit provenance/media metadata.
 */
export function serializePlainText(snapshot: DocumentSnapshot, options: SerializePlainTextOptions = {}): string {
  assertDocument(snapshot);
  const allowLoss = options.allowLoss === true;

  if (!allowLoss) {
    if (snapshot.sources.length) refuseLoss('source records are present');
    if (snapshot.media.length) refuseLoss('media records are present');
    if (snapshot.originals.length) refuseLoss('original-file records are present');
    if (snapshot.issues.length) refuseLoss('review or import metadata is present');
    if (snapshot.generationDraft) refuseLoss('generation requirements are present');
  }

  const paragraphs: string[] = snapshot.subtitle ? [snapshot.subtitle] : [];
  for (const section of snapshot.sections) {
    for (const block of section.blocks) {
      if (!allowLoss) {
        if (block.kind !== 'paragraph' && block.kind !== 'heading') {
          refuseLoss(`the ${block.kind} block is not plain text`);
        }
        if (block.sourceId !== undefined || block.mediaId !== undefined || block.review !== undefined) {
          refuseLoss('a block has source, media, or review metadata');
        }
      }
      paragraphs.push(htmlBlockToText(block.html, allowLoss));
    }
  }

  return paragraphs.join('\n\n');
}
