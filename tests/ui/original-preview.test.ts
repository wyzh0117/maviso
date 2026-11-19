import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

test('original preview preserves page boundaries and only navigates rendered image pages', async t => {
  const { window } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  Object.assign(window, { location: { protocol: 'maviso:', href: 'maviso://app/' } });
  Object.defineProperty(globalThis, 'MessageChannel', { value: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(), 0) }; }, configurable: true, writable: true });
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement, Node: window.Node, Event: window.Event, MessageChannel: globalThis.MessageChannel, requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(callback, 0), IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  const bundle = await build({ stdin: { contents: `import React,{act} from 'react';import{createRoot}from'react-dom/client';import{OriginalPreview}from'./apps/workspace/src/OriginalPreview.tsx';export{act};export function mount(el,onClose){const root=createRoot(el);root.render(React.createElement(OriginalPreview,{previewRef:'123e4567-e89b-12d3-a456-426614174000',pageCount:2,pathLabel:'brief.pptx',onClose}));return root}`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', define: { 'process.env.NODE_ENV': '"development"' } });
  const directory = await mkdtemp(join(tmpdir(), 'maviso-original-preview-'));
  await writeFile(join(directory, 'preview.mjs'), bundle.outputFiles[0].text);
  const ui = await import(pathToFileURL(join(directory, 'preview.mjs')).href);
  let root: any;
  let closed = 0;
  t.after(async () => { if (root) await ui.act(async () => root.unmount()); await rm(directory, { recursive: true, force: true }); });
  await ui.act(async () => { root = ui.mount(window.document.getElementById('root'), () => closed++); });
  assert.equal(window.document.querySelector('.original-preview-page img')?.getAttribute('src'), 'maviso-file://123e4567-e89b-12d3-a456-426614174000/pages/page-1.png');
  assert.equal(window.document.querySelector('.original-preview-page img')?.getAttribute('alt'), 'brief.pptx · 第 1 页');
  assert.equal(window.document.querySelector('[aria-label="上一页"]')?.hasAttribute('disabled'), true);
  await ui.act(async () => { (window.document.querySelector('[aria-label="下一页"]') as HTMLButtonElement).click(); });
  assert.equal(window.document.querySelector('.original-preview-page img')?.getAttribute('src'), 'maviso-file://123e4567-e89b-12d3-a456-426614174000/pages/page-2.png');
  assert.equal(window.document.querySelector('[aria-label="下一页"]')?.hasAttribute('disabled'), true);
  await ui.act(async () => { (Array.from(window.document.querySelectorAll('button')).find(button => button.textContent?.includes('关闭预览')) as HTMLButtonElement).click(); });
  assert.equal(closed, 1);
});

test('the Office preview toolbar becomes opaque for either reduced-transparency signal', async () => {
  const css = await readFile(new URL('../../apps/workspace/src/theme.css', import.meta.url), 'utf8');
  const toolbar = css.indexOf('.original-preview-toolbar{');
  assert.ok(toolbar >= 0);
  assert.match(css.slice(toolbar).split('}', 1)[0], /background:var\(--glass\).*backdrop-filter:var\(--reduced-transparency-backdrop,blur\(14px\)\)/);

  const native = css.indexOf(':root[data-reduced-transparency=true]');
  const media = css.indexOf('@media(prefers-reduced-transparency:reduce)');
  assert.ok(native > toolbar && media > native, 'opaque overrides must follow the preview base rule');
  for (const rules of [css.slice(native, media), css.slice(media)]) {
    assert.match(rules, /--reduced-transparency-backdrop:none/);
    assert.match(rules, /\.original-preview-toolbar\)?\{background:var\(--raised\)\}/);
    assert.match(rules, /\.modal-backdrop\{background:var\(--navigation\)\}/);
  }
});
