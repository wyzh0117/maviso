import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

test('reader scroll follows tab switches and resets on navigation', async t => {
  Object.defineProperty(globalThis, 'MessageChannel', { value: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(), 0) }; }, writable: true, configurable: true });
  const { window } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  Object.defineProperty(window.document, 'oninput', { value: null, configurable: true });
  const requestAnimationFrame = (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0);
  Object.assign(window, { innerWidth: 1200, innerHeight: 800, location: { protocol: 'maviso:', href: 'maviso://app/' }, getSelection: () => null, requestAnimationFrame, cancelAnimationFrame: clearTimeout, ResizeObserver: class { observe() {} disconnect() {} }, maviso: { request: async (method: string, params: Record<string, unknown> = {}) => {
    if (method === 'browser.readingContent') return { url: app.urls[String(params.tabId)], title: 'Reader', text: 'Reader text' };
    if (method === 'browser.navigate') return { applied: true };
    if (method === 'browser.activate' || method === 'browser.setFrame') return { applied: true };
    throw new Error('Unexpected bridge method: ' + method);
  } } });
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, NodeFilter: { SHOW_TEXT: 4 }, Event: window.Event, MouseEvent: window.Event, localStorage: window.localStorage, requestAnimationFrame, cancelAnimationFrame: clearTimeout, ResizeObserver: window.ResizeObserver, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });

  const bundle = await build({ stdin: { contents: `import React,{act,useState} from 'react';import {createRoot} from 'react-dom/client';import {BrowserPane} from './apps/workspace/src/BrowserPane.tsx';export {act};export function mount(el){const api:any={};const reader=(id:string,url:string)=>({id,kind:'browser',title:id,url,draft:url,reading:true,reader:{url,title:id+' reader',text:id+' text'}});function App(){const [tabs,setTabs]=useState([reader('a','https://example.com/a'),reader('b','https://example.com/b')]);const [active,setActive]=useState('a');api.tabs=tabs;api.urls=Object.fromEntries(tabs.map(tab=>[tab.id,tab.url]));api.setActive=setActive;api.update=(id:string,change:any)=>setTabs(current=>current.map(tab=>tab.id===id?{...tab,...change}:tab));return <>{tabs.map(tab=><BrowserPane key={tab.id} tab={tab} visible={tab.id===active} update={change=>api.update(tab.id,change)} quote={()=>{}} collect={()=>{}} report={()=>{}}/>)}</>}const root=createRoot(el);root.render(<App/>);api.root=root;return api}`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', define: { 'process.env.NODE_ENV': '"development"' } });
  const directory = await mkdtemp(join(tmpdir(), 'maviso-browser-scroll-'));
  const modulePath = join(directory, 'browser.mjs');
  await writeFile(modulePath, bundle.outputFiles[0].text);
  const ui = await import(pathToFileURL(modulePath).href);
  let app: any;
  t.after(async () => { if (app) await ui.act(async () => app.root.unmount()); await rm(directory, { recursive: true, force: true }); });
  await ui.act(async () => { app = ui.mount(window.document.getElementById('root')!); });
  const reader = (id: string) => window.document.querySelector(`[data-testid="browser-slot-${id}"]`)!.parentElement!.querySelector<HTMLElement>('.browser-reader')!;
  const scroll = async (id: string, top: number) => ui.act(async () => { const element = reader(id); element.scrollTop = top; element.dispatchEvent(new window.Event('scroll', { bubbles: true })); });
  const tab = (id: string) => app.tabs.find((item: any) => item.id === id);

  await scroll('a', 180);
  assert.equal(tab('a').readerScrollTop, 180, 'scrolling saves the reader position on its tab');
  await ui.act(async () => { app.setActive('b'); });
  await scroll('b', 60);
  await ui.act(async () => { app.setActive('a'); });
  assert.equal(reader('a').scrollTop, 180, 'returning to tab A restores its saved reader position');

  const address = reader('a').closest('.browser-pane')!.querySelector<HTMLInputElement>('input[aria-label="网页地址"]')!;
  await ui.act(async () => { app.update('a', { draft: 'https://example.com/next' }); });
  assert.equal(tab('a').draft, 'https://example.com/next', 'the address draft is ready for navigation');
  await ui.act(async () => { address.closest('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
  assert.equal(tab('a').url, 'https://example.com/next');
  assert.equal(tab('a').readerScrollTop, 0, 'navigation clears the previous reader position');
  const pane = window.document.querySelector('[data-testid="browser-slot-a"]')!.parentElement!;
  const readerButton = Array.from(pane.querySelectorAll('button')).find(node => node.textContent?.trim() === '阅读模式') as HTMLButtonElement;
  await ui.act(async () => { readerButton.click(); });
  assert.equal(reader('a').scrollTop, 0, 'the reader for the newly navigated page starts at the top');
});
