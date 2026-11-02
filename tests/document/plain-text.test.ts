import test from 'node:test';
import assert from 'node:assert/strict';
import { newDocument } from '../../packages/contracts/src/index.ts';
import { serializePlainText } from '../../packages/document/src/plain-text.ts';

function textDocument(): ReturnType<typeof newDocument> {
  return newDocument('File name stays out of body');
}

function assertNeedsConfirmation(snapshot: ReturnType<typeof newDocument>): void {
  assert.throws(
    () => serializePlainText(snapshot),
    (error: unknown) =>
      error instanceof Error &&
      (error as Error & { code?: string }).code === 'text_loss_confirmation_required',
  );
}

test('serializes plain paragraphs, headings, divs, and line breaks without HTML', () => {
  const snapshot = textDocument();
  snapshot.sections[0]!.blocks = [
    { id: 'heading', kind: 'heading', html: '<h2>Overview</h2>' },
    { id: 'paragraph', kind: 'paragraph', html: '<p>First line<br>second line</p>' },
    { id: 'div', kind: 'paragraph', html: '<div>Plain text in a div</div>' },
  ];

  assert.equal(
    serializePlainText(snapshot),
    'Overview\n\nFirst line\nsecond line\n\nPlain text in a div',
  );
  assert.doesNotMatch(serializePlainText(snapshot), /<[^>]+>/);
});

test('requires confirmation for rich formatting, links, media, tables, lists, and attributes', () => {
  for (const html of [
    '<p><strong>bold</strong></p>',
    '<p><a href="https://example.test">linked</a></p>',
    '<p><img src="assets/image.png" alt="image"></p>',
    '<table><tr><td>cell</td></tr></table>',
    '<ul><li>item</li></ul>',
    '<p class="styled">styled paragraph</p>',
  ]) {
    const snapshot = textDocument();
    snapshot.sections[0]!.blocks.push({ id: 'block', kind: 'paragraph', html });
    assertNeedsConfirmation(snapshot);
  }
});

test('rejects document declarations instead of letting the HTML parser silently discard them', () => {
  const snapshot = textDocument();
  snapshot.sections[0]!.blocks.push({ id: 'doctype', kind: 'paragraph', html: '<!doctype html><p>Text</p>' });
  assertNeedsConfirmation(snapshot);
});

test('requires confirmation when snapshot metadata or block semantics would be dropped', () => {
  const cases = [
    (snapshot: ReturnType<typeof newDocument>) => {
      snapshot.sources.push({ id: 'source', title: 'Source', capturedAt: '2026-10-28T00:00:00Z' });
    },
    (snapshot: ReturnType<typeof newDocument>) => {
      snapshot.media.push({ id: 'media', kind: 'image', title: 'Image', state: 'unverified' });
    },
    (snapshot: ReturnType<typeof newDocument>) => {
      snapshot.originals.push({ relativePath: 'sources/original.docx', sha256: 'abc', format: 'docx' });
    },
    (snapshot: ReturnType<typeof newDocument>) => {
      snapshot.issues.push({ code: 'review', severity: 'review', message: 'Check this block' });
    },
    (snapshot: ReturnType<typeof newDocument>) => {
      snapshot.sections[0]!.blocks.push({ id: 'object', kind: 'object', html: '<p>Object</p>' });
    },
    (snapshot: ReturnType<typeof newDocument>) => {
      snapshot.sections[0]!.blocks.push({ id: 'reviewed', kind: 'paragraph', html: '<p>Text</p>', review: 'Needs review' });
    },
  ];

  for (const addUnsupportedSemantics of cases) {
    const snapshot = textDocument();
    addUnsupportedSemantics(snapshot);
    assertNeedsConfirmation(snapshot);
  }
});

test('explicit loss confirmation flattens rich text, keeps link text, and omits metadata and active text', () => {
  const snapshot = textDocument();
  snapshot.sections[0]!.blocks = [
    { id: 'heading', kind: 'heading', html: '<h2>Headline</h2>' },
    {
      id: 'rich',
      kind: 'table',
      html: '<p>Keep <strong>bold</strong>, <a href="https://example.test">link <em>text</em></a>.</p><img src="assets/picture.png" alt="image alt"><p>Next</p><script>secret script</script><style>.secret{color:red}</style><video>media fallback</video><iframe>frame content</iframe><svg><text>icon text</text></svg>',
    },
  ];
  snapshot.sources.push({ id: 'source', title: 'Metadata source', capturedAt: '2026-10-28T00:00:00Z' });
  snapshot.media.push({ id: 'media', kind: 'image', title: 'Metadata image', state: 'unverified' });
  snapshot.originals.push({ relativePath: 'sources/original.docx', sha256: 'abc', format: 'docx' });
  snapshot.issues.push({ code: 'review', severity: 'review', message: 'Metadata review' });

  assertNeedsConfirmation(snapshot);
  const plain = serializePlainText(snapshot, { allowLoss: true });
  assert.equal(plain, 'Headline\n\nKeep bold, link text.\n\nNext');
  assert.doesNotMatch(plain, /<[^>]+>|secret|href|src|image alt|Metadata|media fallback|frame content|icon text/);
});

