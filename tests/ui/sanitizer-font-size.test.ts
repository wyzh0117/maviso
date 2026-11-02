import test from 'node:test';
import assert from 'node:assert/strict';
import { safeInlineStyle } from '../../apps/workspace/src/sanitize.ts';

test('the editor style policy retains only toolbar font sizes on spans', () => {
  for (const size of [12, 14, 16, 18, 24, 32]) {
    assert.equal(safeInlineStyle('span', `font-size: ${size}px`), `font-size: ${size}px`);
    assert.equal(safeInlineStyle('SPAN', `FONT-SIZE:${size}px;`), `font-size: ${size}px`);
  }
});

test('the editor style policy rejects non-span, unrelated, and compound styles', () => {
  for (const [tag, style] of [
    ['p', 'font-size: 16px'],
    ['img', 'font-size: 16px'],
    ['span', 'color: red'],
    ['span', 'font-size: 16px; color: red'],
    ['span', 'font-size: 16px; background-image: url(https://example.test/a.png)'],
    ['span', 'background: url(data:image/svg+xml,<svg>)'],
  ]) assert.equal(safeInlineStyle(tag!, style!), undefined, `${tag}: ${style}`);
});

test('the editor style policy rejects control characters and unapproved font sizes', () => {
  for (const style of [
    'font-size: 11px',
    'font-size: 33px',
    'font-size: 999999px',
    'font-size: 16em',
    'font-size: 16%',
    'font-size: calc(100% + 2px)',
    'font-size: url(https://example.test/a.png)',
    'font-size:\n16px',
    'font-size:\t16px',
    'font-size: 16px\u0000; color: red',
    'font-size: 16px\u007f',
  ]) assert.equal(safeInlineStyle('span', style), undefined, style);
});
