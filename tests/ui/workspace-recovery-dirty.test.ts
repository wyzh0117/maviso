import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newDocument } from '../../packages/contracts/src/index.ts';

test('a recovered draft remains dirty until the user saves it', async t => {
  Object.defineProperty(globalThis, 'MessageChannel', { value: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(), 0) }; }, writable: true, configurable: true });
  const { window } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  Object.defineProperty(window.document, 'oninput', { value: null, configurable: true });
  const snapshot = newDocument('Recovered fixture');
  let saveRequests = 0;
  Object.assign(window, { innerWidth: 1200, innerHeight: 800, location: { protocol: 'maviso:', href: 'maviso://app/' }, mavisoInitialTheme: 'light', localStorage: { getItem: () => null, setItem: () => {} }, getSelection: () => null, requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout, ResizeObserver: class { observe() {} disconnect() {} }, maviso: {
    request: async (method: string) => {
      if (method === 'host.ready') return { theme: 'light', nativeHeader: false, recovery: [{ documentRef: 'recovered-doc', title: snapshot.title, updatedAt: '2026-11-27T00:00:00Z' }], recoveryDismissedRefs: [] };
      if (method === 'models.list') return { connections: [], credentialStates: {}, capabilityReports: {} };
      if (method === 'document.recover') return { snapshot, documentRef: 'recovered-doc', pathLabel: 'fixture.html' };
      if (method === 'document.checkpoint') return { ok: true };
      if (method === 'document.save') { saveRequests += 1; return null; }
      if (method === 'host.recoveryDismissedRefs.remove') return { refs: [] };
      throw new Error('Unexpected bridge method: ' + method);
    },
    on: () => () => {},
  } });
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement, Node: window.Node, DOMParser: window.DOMParser, Event: window.Event, MouseEvent: window.Event, localStorage: window.localStorage, requestAnimationFrame: window.requestAnimationFrame, cancelAnimationFrame: window.cancelAnimationFrame, ResizeObserver: window.ResizeObserver, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });

  const workspace = fileURLToPath(new URL('../../apps/workspace/src/Workspace.tsx', import.meta.url));
  const bundle = await build({ stdin: { contents: `import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {Workspace} from ${JSON.stringify(workspace)};export {act};export function mount(el){const root=createRoot(el);root.render(React.createElement(Workspace));return root;}`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', define: { 'process.env.NODE_ENV': '"development"' } });
  const temporary = await mkdtemp(join(tmpdir(), 'maviso-recovery-dirty-'));
  const modulePath = join(temporary, 'bundle.mjs');
  await writeFile(modulePath, bundle.outputFiles[0].text);
  const ui = await import(pathToFileURL(modulePath).href);
  let root: any;
  t.after(async () => { if (root) await ui.act(async () => root.unmount()); await rm(temporary, { recursive: true, force: true }); });
  await ui.act(async () => { root = ui.mount(window.document.getElementById('root')!); await new Promise(resolve => setTimeout(resolve, 150)); });
  const recover = Array.from(window.document.querySelectorAll('button')).find(node => node.textContent?.trim() === '恢复整理稿') as HTMLButtonElement;
  assert.ok(recover, 'the recovery offer is visible');
  await ui.act(async () => { recover.click(); await new Promise(resolve => setTimeout(resolve, 350)); });
  assert.equal((window.document.querySelector('input[aria-label="文档标题"]') as HTMLInputElement)?.value, snapshot.title);
  assert.ok(window.document.querySelector('.save-state.dirty'), 'recovered content still requires an explicit user save');
  const save = Array.from(window.document.querySelectorAll('button')).find(node => node.textContent?.trim() === '保存整理稿') as HTMLButtonElement;
  await ui.act(async () => { save.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  assert.equal(saveRequests, 1, 'the recovered draft enters the real save path');
});
