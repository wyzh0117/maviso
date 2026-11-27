import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FileEntry } from '../../packages/contracts/src/index.ts';

test('Library renders an accessible expandable file tree and opens only supported documents in the center', async t => {
  Object.defineProperty(globalThis, 'MessageChannel', { value: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(), 0) }; }, writable: true, configurable: true });
  const { window } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const opened: FileEntry[] = [];
  const previewed: FileEntry[] = [];
  const folderChanges: string[] = [];
  let allowFolderChange = true, rejectNextPreview = false;
  let nextFolder: { directoryRef: string; pathLabel?: string } = { directoryRef: 'root', pathLabel: '/资料' };
  const entries: Record<string, { directoryRef: string; pathLabel: string; parentRef?: string; entries: FileEntry[] }> = {
    root: { directoryRef: 'root', pathLabel: '/资料', parentRef: 'parent', entries: [
      { ref: 'sub', name: '子目录', isDirectory: true, supported: true },
      { ref: 'docx', name: '方案.docx', isDirectory: false, supported: true },
      { ref: 'md', name: '说明.md', isDirectory: false, supported: true },
      { ref: 'image', name: '图片.png', isDirectory: false, supported: true },
      { ref: 'pdf', name: '附件.pdf', isDirectory: false, supported: true },
      { ref: 'pptx', name: '演示稿.pptx', isDirectory: false, supported: true },
      { ref: 'pptx2', name: '汇报.pptx', isDirectory: false, supported: true },
      { ref: 'xlsx', name: '表格.xlsx', isDirectory: false, supported: false },
    ] },
    sub: { directoryRef: 'sub', pathLabel: '/资料/子目录', parentRef: 'root', entries: [
      { ref: 'deep', name: '二级目录', isDirectory: true, supported: true },
      { ref: 'txt', name: '笔记.TXT', isDirectory: false, supported: true },
    ] },
    deep: { directoryRef: 'deep', pathLabel: '/资料/子目录/二级目录', parentRef: 'sub', entries: [
      { ref: 'html', name: '页面.htm', isDirectory: false, supported: true },
    ] },
    parent: { directoryRef: 'parent', pathLabel: '/', entries: [] },
    blocked: { directoryRef: 'blocked', pathLabel: '/新资料', entries: [
      { ref: 'new-txt', name: '新文档.txt', isDirectory: false, supported: true },
    ] },
    fallback: { directoryRef: 'fallback', pathLabel: '/回退路径', entries: [] },
  };
  Object.defineProperty(window.document, 'oninput', { value: null, configurable: true });
  const requestAnimationFrame = (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0);
  Object.assign(window, { location: { protocol: 'http:', href: 'http://localhost/' }, requestAnimationFrame, cancelAnimationFrame: clearTimeout, maviso: { request: async (method: string, params: Record<string, unknown> = {}) => {
    calls.push({ method, params });
    if (method === 'files.chooseDirectory') return nextFolder;
    if (method === 'files.list') return entries[String(params.directoryRef)];
    if (method === 'files.open') return null;
    throw new Error(`Unexpected request: ${method}`);
  }, on: () => () => {} } });
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement, Node: window.Node, DOMParser: window.DOMParser, Event: window.Event, MouseEvent: window.Event, requestAnimationFrame, cancelAnimationFrame: clearTimeout, IS_REACT_ACT_ENVIRONMENT: true })) {
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
  }

  const libraryPath = fileURLToPath(new URL('../../apps/workspace/src/Library.tsx', import.meta.url));
  const bundle = await build({
    stdin: { contents: `import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {Library} from ${JSON.stringify(libraryPath)};export {act};export function mount(el,props){const root=createRoot(el);root.render(React.createElement(Library,props));return root;}`,
      resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', define: { 'process.env.NODE_ENV': '"development"' },
  });
  const temporary = await mkdtemp(join(tmpdir(), 'maviso-library-files-'));
  const modulePath = join(temporary, 'bundle.mjs');
  await writeFile(modulePath, bundle.outputFiles[0].text);
  const ui = await import(pathToFileURL(modulePath).href);
  let root: any;
  t.after(async () => { if (root) await ui.act(async () => root.unmount()); await rm(temporary, { recursive: true, force: true }); });
  const props = { doc: { media: [] }, documentRef: 'doc-test', insert: () => {}, importMedia: () => {}, capture: () => {}, openURL: () => {}, report: (message: string) => { throw new Error(message); }, openFile: (entry: FileEntry) => { opened.push(entry); }, previewFile: (entry: FileEntry) => { previewed.push(entry); if (rejectNextPreview) { rejectNextPreview = false; return false; } }, beforeFolderChange: async (pathLabel: string) => { folderChanges.push(pathLabel); return allowFolderChange; } };
  await ui.act(async () => { root = ui.mount(window.document.getElementById('root'), props); });
  const button = (label: string) => Array.from(window.document.querySelectorAll('button')).find((el: any) => el.getAttribute('aria-label') === label) as any;
  const named = (name: string) => Array.from(window.document.querySelectorAll('button')).find((el: any) => el.textContent?.trim() === name) as any;
  const flush = async () => new Promise(resolve => setTimeout(resolve, 0));

  assert.ok(button('选择文件夹'), 'the folder picker is available');
  await ui.act(async () => { (window.document.querySelector('[role="tab"][aria-selected="false"]') as any).click(); button('选择文件夹').click(); await flush(); });
  assert.deepEqual(folderChanges, [], 'the first authorized folder selection does not prompt about switching an existing root');
  assert.ok(window.document.querySelector('[aria-label="文件夹层级"]'), 'the authorized folder is shown as a hierarchical tree');
  const supportedTypes = window.document.querySelector('[aria-label="文档编辑与预览支持类型"]')?.textContent ?? '';
  for (const type of ['DOC', 'DOCX', 'Markdown', 'TXT', 'HTML', 'PDF']) assert.ok(supportedTypes.includes(type), `editable-type note names ${type}`);
  for (const type of ['PPTX']) assert.ok(supportedTypes.includes(type), `preview-type note names ${type}`);
  for (const type of ['XLS', 'XLSX']) assert.ok(supportedTypes.includes(type), `unsupported-type note names ${type}`);
  assert.ok(named('方案.docx'), 'supported documents remain visible as openable items');
  assert.ok(named('附件.pdf'), 'previewable files remain visible');
  assert.ok(named('演示稿.pptx'), 'previewable PowerPoint files remain visible');
  assert.ok(named('表格.xlsx'), 'unsupported spreadsheets remain visible');
  assert.match(window.document.body.textContent ?? '', /不支持作为文档打开/);
  assert.doesNotMatch(window.document.body.textContent ?? '', /外部文件/);
  assert.equal(named('表格.xlsx').disabled, true, 'unsupported spreadsheets cannot be opened or previewed');
  assert.equal(named('图片.png').disabled, true, 'native media support does not imply editable-document support');

  await ui.act(async () => { named('方案.docx').click(); await flush(); });
  assert.deepEqual(opened.map(entry => entry.ref), ['docx'], 'a supported file is handed to the center-open callback');
  assert.equal(calls.some(call => call.method === 'files.open'), false, 'selecting a document does not launch it externally');
  assert.equal(window.document.querySelector('[aria-current="page"]')?.textContent?.trim(), '方案.docx', 'the selected document is announced and highlighted');

  assert.ok(button('打开文档 附件.pdf'), 'PDF text-layer files use the document-open action');
  assert.ok(button('预览文件 演示稿.pptx'), 'PPTX uses a distinct preview action label');
  await ui.act(async () => { button('打开文档 附件.pdf').click(); await flush(); });
  await ui.act(async () => { button('预览文件 演示稿.pptx').click(); await flush(); });
  assert.deepEqual(opened.map(entry => entry.ref), ['docx', 'pdf'], 'PDF opens as an editable text-layer document');
  assert.deepEqual(previewed.map(entry => entry.ref), ['pptx'], 'PPTX uses the preview callback');
  rejectNextPreview = true;
  await ui.act(async () => { button('预览文件 汇报.pptx').click(); await flush(); });
  assert.equal(window.document.querySelector('[aria-current="page"]')?.textContent?.trim(), '演示稿.pptx', 'a failed preview attempt does not falsely mark a different file as active');
  assert.equal(calls.some(call => call.method === 'files.open'), false, 'opening or previewing does not launch a file externally');
  assert.ok(button('在系统中打开 附件.pdf'), 'supported files retain a separate OS-open action');
  await ui.act(async () => { button('在系统中打开 附件.pdf').click(); await flush(); });
  assert.ok(calls.some(call => call.method === 'files.open' && call.params.ref === 'pdf'), 'the explicit OS-open action still invokes native file opening');

  await ui.act(async () => { named('子目录').click(); await flush(); });
  assert.ok(calls.some(call => call.method === 'files.list' && call.params.directoryRef === 'sub'), 'expanding a directory requests its children lazily');
  assert.ok(named('笔记.TXT'), 'recursive children are rendered');
  await ui.act(async () => { named('二级目录').click(); await flush(); });
  assert.ok(calls.some(call => call.method === 'files.list' && call.params.directoryRef === 'deep'), 'nested directories can also expand');
  assert.ok(named('页面.htm'), 'a third-level supported document is visible');
  await ui.act(async () => { named('页面.htm').click(); await flush(); });
  assert.equal(opened.at(-1)?.ref, 'html', 'HTML documents use the same center-open callback');
  assert.deepEqual(folderChanges, [], 'expanding nested folders does not signal a root-folder change');

  nextFolder = { directoryRef: 'root', pathLabel: '/资料' };
  await ui.act(async () => { button('选择文件夹').click(); await flush(); });
  assert.deepEqual(folderChanges, [], 'reselecting the same directory skips the guard callback');

  nextFolder = { directoryRef: 'blocked', pathLabel: '/新资料' };
  allowFolderChange = false;
  const previousListCount = calls.filter(call => call.method === 'files.list').length;
  await ui.act(async () => { button('选择文件夹').click(); await flush(); });
  assert.deepEqual(folderChanges, ['/新资料'], 'a different root passes its chosen path label to the guard');
  assert.equal(window.document.querySelector('.directory-toolbar span')?.textContent, '/资料', 'a veto keeps the current tree and path unchanged');
  assert.ok(named('页面.htm'), 'a veto retains the expanded existing tree');
  assert.equal(calls.filter(call => call.method === 'files.list').length, previousListCount, 'a veto does not load or replace the new tree');

  allowFolderChange = true;
  await ui.act(async () => { button('选择文件夹').click(); await flush(); });
  assert.equal(window.document.querySelector('.directory-toolbar span')?.textContent, '/新资料', 'an approved change switches to the new root');
  assert.ok(named('新文档.txt'), 'the approved new root is loaded');

  nextFolder = { directoryRef: 'fallback' };
  await ui.act(async () => { button('选择文件夹').click(); await flush(); });
  assert.equal(folderChanges.at(-1), 'fallback', 'if the picker has no path label, the guard receives the directory reference');
  assert.equal(window.document.querySelector('.directory-toolbar span')?.textContent, '/回退路径', 'the new root path label can still come from files.list');
  assert.equal(calls.some(call => call.method === 'tasks.start'), false, 'opening or expanding folders never submits work to AI');

  await ui.act(async () => { (window.document.querySelector('[role="tab"][aria-selected="false"]') as any).click(); });
  assert.ok(window.document.querySelector('[aria-label="搜索媒体"]'), 'the existing media pane is preserved');
});

test('Library blocks parent-folder navigation when the unsaved-change guard vetoes it', async t => {
  Object.defineProperty(globalThis, 'MessageChannel', { value: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(), 0) }; }, writable: true, configurable: true });
  const { window } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  Object.defineProperty(window.document, 'oninput', { value: null, configurable: true });
  const directories: Record<string, { directoryRef: string; pathLabel: string; parentRef?: string; entries: FileEntry[] }> = {
    child: { directoryRef: 'child', pathLabel: '/资料/子目录', parentRef: 'parent', entries: [{ ref: 'child-doc', name: '当前文档.md', isDirectory: false, supported: true }] },
    parent: { directoryRef: 'parent', pathLabel: '/资料', entries: [{ ref: 'parent-doc', name: '父目录文档.md', isDirectory: false, supported: true }] },
  };
  const folderChanges: string[] = [];
  let allowFolderChange = false;
  const requestAnimationFrame = (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0);
  Object.assign(window, { location: { protocol: 'http:', href: 'http://localhost/' }, requestAnimationFrame, cancelAnimationFrame: clearTimeout, maviso: { request: async (method: string, params: Record<string, unknown> = {}) => {
    if (method === 'files.chooseDirectory') return { directoryRef: 'child', pathLabel: '/资料/子目录' };
    if (method === 'files.list') return directories[String(params.directoryRef)];
    if (method === 'files.open') return null;
    throw new Error(`Unexpected request: ${method}`);
  }, on: () => () => {} } });
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement, Node: window.Node, DOMParser: window.DOMParser, Event: window.Event, MouseEvent: window.Event, requestAnimationFrame, cancelAnimationFrame: clearTimeout, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });

  const libraryPath = fileURLToPath(new URL('../../apps/workspace/src/Library.tsx', import.meta.url));
  const bundle = await build({ stdin: { contents: `import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {Library} from ${JSON.stringify(libraryPath)};export {act};export function mount(el,props){const root=createRoot(el);root.render(React.createElement(Library,props));return root;}`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', define: { 'process.env.NODE_ENV': '"development"' } });
  const temporary = await mkdtemp(join(tmpdir(), 'maviso-library-parent-'));
  const modulePath = join(temporary, 'bundle.mjs');
  await writeFile(modulePath, bundle.outputFiles[0].text);
  const ui = await import(pathToFileURL(modulePath).href);
  let root: any;
  t.after(async () => { if (root) await ui.act(async () => root.unmount()); await rm(temporary, { recursive: true, force: true }); });
  const props = { doc: { media: [] }, documentRef: 'doc-test', insert: () => {}, importMedia: () => {}, capture: () => {}, openURL: () => {}, report: (message: string) => { throw new Error(message); }, beforeFolderChange: async (pathLabel: string) => { folderChanges.push(pathLabel); return allowFolderChange; } };
  await ui.act(async () => { root = ui.mount(window.document.getElementById('root'), props); });
  const button = (label: string) => Array.from(window.document.querySelectorAll('button')).find(node => node.getAttribute('aria-label') === label) as HTMLButtonElement;
  const named = (name: string) => Array.from(window.document.querySelectorAll('button')).find(node => node.textContent?.trim() === name) as HTMLButtonElement;
  const flush = async () => new Promise(resolve => setTimeout(resolve, 0));

  await ui.act(async () => { button('选择文件夹')!.click(); await flush(); });
  assert.equal(window.document.querySelector('.directory-toolbar span')?.textContent, '/资料/子目录');
  await ui.act(async () => { button('上一级文件夹')!.click(); await flush(); });
  assert.deepEqual(folderChanges, ['/资料'], 'parent navigation uses the same path-label guard as normal folder navigation');
  assert.equal(window.document.querySelector('.directory-toolbar span')?.textContent, '/资料/子目录', 'a veto keeps the current folder active');
  assert.ok(named('当前文档.md'), 'a veto preserves the current folder contents');
  assert.equal(named('父目录文档.md'), undefined, 'a veto does not activate the parent folder');

  allowFolderChange = true;
  await ui.act(async () => { button('上一级文件夹')!.click(); await flush(); });
  assert.deepEqual(folderChanges, ['/资料', '/资料']);
  assert.equal(window.document.querySelector('.directory-toolbar span')?.textContent, '/资料', 'an approved parent navigation switches to the parent folder');
  assert.ok(named('父目录文档.md'), 'the approved parent folder is shown');
});
