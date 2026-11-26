import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

test('reader and page media responses are bound to tab URL and navigation generation', async t => {
  Object.defineProperty(globalThis, 'MessageChannel', { value: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(), 0) }; }, writable: true, configurable: true });
  const { window } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  Object.defineProperty(window.document, 'oninput', { value: null, configurable: true });
  Object.assign(window, { innerWidth: 1200, innerHeight: 800, location: { protocol: 'maviso:', href: 'maviso://app/' }, getSelection: () => null, requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout, ResizeObserver: class { observe() {} disconnect() {} } });
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, NodeFilter: { SHOW_TEXT: 4 }, Event: window.Event, MouseEvent: window.Event, DOMParser: window.DOMParser, localStorage: window.localStorage, requestAnimationFrame: window.requestAnimationFrame, cancelAnimationFrame: window.cancelAnimationFrame, ResizeObserver: window.ResizeObserver, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });

  const pending: { reader?: (value: unknown) => void; media?: (value: unknown) => void } = {};
  const requests: string[] = [];
  const reports: string[] = [];
  Object.assign(window, { __browserReports: reports, __browserRequests: requests, maviso: { request: async (method: string) => {
    requests.push(method);
    if (method === 'browser.readingContent') return new Promise(resolve => { pending.reader = resolve; });
    if (method === 'browser.pageMedia') return new Promise(resolve => { pending.media = resolve; });
    throw new Error('Unexpected bridge method: ' + method);
  } } });
  const bundle = await build({ stdin: { contents: `import React,{act,useState} from 'react';import {createRoot} from 'react-dom/client';import {BrowserPane} from './apps/workspace/src/BrowserPane.tsx';export {act};export function mount(el){const api:any={};function App(){const [tab,setTab]=useState({id:'tab',kind:'browser',title:'Page',url:'https://example.com/a',draft:'https://example.com/a',navigationGeneration:1});api.setTab=setTab;return <BrowserPane tab={tab} visible={false} update={change=>setTab(current=>({...current,...change}))} quote={()=>{}} collect={()=>{}} report={message=>window.__browserReports.push(message)}/>}const root=createRoot(el);root.render(<App/>);api.root=root;return api}`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', define: { 'process.env.NODE_ENV': '"development"' } });
  const directory = await mkdtemp(join(tmpdir(), 'maviso-browser-race-'));
  const modulePath = join(directory, 'browser.mjs');
  await writeFile(modulePath, bundle.outputFiles[0].text);
  const ui = await import(pathToFileURL(modulePath).href);
  let app: any;
  t.after(async () => { if (app) await ui.act(async () => app.root.unmount()); await rm(directory, { recursive: true, force: true }); });
  await ui.act(async () => { app = ui.mount(window.document.getElementById('root')!); });
  const button = (label: string) => Array.from(window.document.querySelectorAll('button')).find(node => node.textContent?.trim() === label) as HTMLButtonElement;
  const click = async (label: string) => ui.act(async () => { button(label).click(); });
  const navigate = async (generation: number) => ui.act(async () => { app.setTab({ id: 'tab', kind: 'browser', title: 'Page', url: 'https://example.com/' + generation, draft: 'https://example.com/' + generation, navigationGeneration: generation }); });

  await click('阅读模式');
  assert.deepEqual(requests, ['browser.readingContent']);
  assert.equal(typeof pending.reader, 'function');
  await navigate(2);
  await ui.act(async () => { pending.reader!({ url: 'https://example.com/a', title: 'Stale reader', text: 'Stale text' }); });
  assert.equal(window.document.querySelector('.browser-reader h2')?.textContent, undefined);
  assert.deepEqual(reports, []);

  await click('阅读模式');
  await ui.act(async () => { pending.reader!({ url: 'https://example.com/2', title: 'Current reader', text: 'Current text' }); });
  assert.equal(window.document.querySelector('.browser-reader h2')?.textContent, 'Current reader');

  await click('页面媒体');
  assert.equal(typeof pending.media, 'function');
  await navigate(3);
  await ui.act(async () => { pending.media!([{ url: 'https://example.com/stale.mp4', kind: 'video', title: 'Stale media' }]); });
  assert.equal(window.document.body.textContent?.includes('Stale media'), false);
  assert.deepEqual(reports, []);

  await click('页面媒体');
  await ui.act(async () => { pending.media!([{ url: 'https://example.com/current.mp4', kind: 'video', title: 'Current media' }]); });
  assert.equal(window.document.body.textContent?.includes('Current media'), true);
});
