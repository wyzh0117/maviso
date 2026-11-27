import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newDocument } from '../../packages/contracts/src/index.ts';

test('replacing a media block with media already adopted in the chapter is rejected', async t => {
  Object.defineProperty(globalThis, 'MessageChannel', { value: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(), 0) }; }, writable: true, configurable: true });
  const { window } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  Object.defineProperty(window.document, 'oninput', { value: null, configurable: true });
  const snapshot = newDocument('Media replacement fixture');
  snapshot.media = [
    { id: 'media-a', kind: 'image', title: 'Already adopted', state: 'link_only' },
    { id: 'media-b', kind: 'image', title: 'Current media', state: 'link_only' },
  ];
  snapshot.sections[0].blocks = [
    { id: 'block-a', kind: 'image', html: '<p>First media</p>', mediaId: 'media-a' },
    { id: 'block-b', kind: 'image', html: '<p>Second media</p>', mediaId: 'media-b' },
  ];
  Object.assign(window, { innerWidth: 1200, innerHeight: 800, location: { protocol: 'maviso:', href: 'maviso://app/' }, mavisoInitialTheme: 'light', localStorage: { getItem: () => null, setItem: () => {} }, getSelection: () => null, requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout, ResizeObserver: class { observe() {} disconnect() {} }, maviso: {
    request: async (method: string) => {
      if (method === 'host.ready') return { theme: 'light', nativeHeader: false, recovery: [], recoveryDismissedRefs: [] };
      if (method === 'models.list') return { connections: [], credentialStates: {}, capabilityReports: {} };
      if (method === 'document.open') return { snapshot, documentRef: 'replacement-doc', pathLabel: 'fixture.html' };
      if (method === 'document.checkpoint') return { ok: true };
      throw new Error('Unexpected bridge method: ' + method);
    },
    on: () => () => {},
  } });
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement, Node: window.Node, DOMParser: window.DOMParser, Event: window.Event, MouseEvent: window.Event, localStorage: window.localStorage, requestAnimationFrame: window.requestAnimationFrame, cancelAnimationFrame: window.cancelAnimationFrame, ResizeObserver: window.ResizeObserver, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });

  const workspace = fileURLToPath(new URL('../../apps/workspace/src/Workspace.tsx', import.meta.url));
  const bundle = await build({ stdin: { contents: `import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {Workspace} from ${JSON.stringify(workspace)};export {act};export function mount(el){const root=createRoot(el);root.render(React.createElement(Workspace));return root;}`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', define: { 'process.env.NODE_ENV': '"development"' } });
  const temporary = await mkdtemp(join(tmpdir(), 'maviso-media-replace-'));
  const modulePath = join(temporary, 'bundle.mjs');
  await writeFile(modulePath, bundle.outputFiles[0].text);
  const ui = await import(pathToFileURL(modulePath).href);
  let root: any;
  t.after(async () => { if (root) await ui.act(async () => root.unmount()); await rm(temporary, { recursive: true, force: true }); });
  await ui.act(async () => { root = ui.mount(window.document.getElementById('root')!); await new Promise(resolve => setTimeout(resolve, 0)); });
  const button = (label: string) => Array.from(window.document.querySelectorAll('button')).find(node => node.textContent?.trim() === label || node.getAttribute('aria-label') === label) as HTMLButtonElement;
  await ui.act(async () => { button('导入文档')!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });

  const blocks = () => Array.from(window.document.querySelectorAll('.content-block'));
  const replacement = () => blocks()[1].querySelector<HTMLSelectElement>('select[aria-label="替换此处媒体"]')!;
  assert.equal(blocks().length, 2);
  assert.equal(replacement().value, 'media-b');
  await ui.act(async () => { Array.from(replacement().options).find(option => option.value === 'media-a')!.selected = true; replacement().dispatchEvent(new window.Event('change', { bubbles: true })); });
  assert.equal(blocks().length, 2, 'a rejected replacement does not add another block');
  assert.equal(replacement().value, 'media-b', 'a rejected replacement keeps the current media block unchanged');
  assert.match(window.document.querySelector('.notice')?.textContent ?? '', /本节已采用该资料/, 'the shared adoption guard shows its existing duplicate message');
});
