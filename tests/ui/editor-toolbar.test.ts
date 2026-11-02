import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

test('editable content exposes an accessible format toolbar and keeps existing edit commits', async t => {
  const { window } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  Object.assign(window, { location: { protocol: 'maviso:', href: 'maviso://app/' } });
  Object.defineProperty(globalThis, 'MessageChannel', { value: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(), 0) }; }, configurable: true, writable: true });
  Object.defineProperty(window.document, 'oninput', { value: null, configurable: true });
  for (const [name, value] of Object.entries({
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    Event: window.Event,
    MessageChannel: globalThis.MessageChannel,
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(callback, 0),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

  const bundle = await build({
    stdin: { contents: `import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {Editable} from './apps/workspace/src/Editor.tsx';export {act};export function mount(el,onChange,readOnly=false){const root=createRoot(el);root.render(React.createElement(Editable,{html:'<p>Original <strong>markup</strong></p>',label:'Edit body',onChange,readOnly}));return root;}`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    define: { 'process.env.NODE_ENV': '"development"' },
  });
  const directory = await mkdtemp(join(tmpdir(), 'maviso-editor-toolbar-'));
  const modulePath = join(directory, 'editor.mjs');
  await writeFile(modulePath, bundle.outputFiles[0].text);
  const ui = await import(pathToFileURL(modulePath).href);
  const rootElement = window.document.getElementById('root')!;
  let root: any;
  const changes: string[] = [];
  t.after(async () => {
    if (root) await ui.act(async () => root.unmount());
    await rm(directory, { recursive: true, force: true });
  });

  await ui.act(async () => { root = ui.mount(rootElement, (html: string) => changes.push(html)); });
  const toolbar = window.document.querySelector('[role="toolbar"]');
  assert.ok(toolbar, 'editable content should have formatting controls immediately above it');
  assert.equal(toolbar?.getAttribute('aria-label'), '文本格式');
  const editor = window.document.querySelector('[role="textbox"]') as any;
  assert.ok(editor, 'the original contenteditable surface remains available');
  assert.equal(editor.getAttribute('contentEditable'), 'true');
  assert.match(editor.innerHTML, /<strong>markup<\/strong>/, 'initial document markup is retained');

  const selectedText = editor.querySelector('strong')!.firstChild as any;
  const range: any = {
    commonAncestorContainer: selectedText,
    collapsed: false,
    cloneRange() { return this; },
    extractContents() {
      const fragment = window.document.createDocumentFragment();
      fragment.appendChild(window.document.createTextNode(selectedText.textContent));
      selectedText.textContent = '';
      return fragment;
    },
    insertNode(node: any) { selectedText.parentNode.replaceChild(node, selectedText); },
    selectNodeContents(node: any) { this.commonAncestorContainer = node; },
  };
  const selection: any = {
    rangeCount: 1,
    getRangeAt: () => range,
    removeAllRanges() { this.rangeCount = 0; },
    addRange(next: any) { this.range = next; this.rangeCount = 1; },
  };
  Object.defineProperty(window, 'getSelection', { configurable: true, value: () => selection });
  Object.defineProperty(window.document, 'createRange', { configurable: true, value: () => range });

  const commands: Array<{ command: string; value: string | null }> = [];
  Object.defineProperty(window.document, 'execCommand', {
    configurable: true,
    value: (command: string, _showUI: boolean, value: string | null = null) => {
      commands.push({ command, value });
      return true;
    },
  });
  const control = (label: string) => toolbar!.querySelector(`[aria-label="${label}"]`) as any;
  for (const [label, command] of [
    ['加粗', 'bold'],
    ['斜体', 'italic'],
    ['下划线', 'underline'],
    ['左对齐', 'justifyLeft'],
    ['居中', 'justifyCenter'],
    ['右对齐', 'justifyRight'],
    ['有序列表', 'insertOrderedList'],
    ['无序列表', 'insertUnorderedList'],
  ]) {
    const button = control(label);
    assert.ok(button, `toolbar is missing ${label}`);
    const press = new window.Event('mousedown', { bubbles: true, cancelable: true });
    button.dispatchEvent(press);
    assert.equal(press.defaultPrevented, true, `${label} must not steal the current text selection`);
    await ui.act(async () => button.click());
    assert.equal(commands.at(-1)?.command, command, `${label} should apply its formatting command`);
  }

  const fontSize = control('字号') as any;
  assert.ok(fontSize, 'font-size control should be present');
  const fontSizePointer = new window.Event('pointerdown', { bubbles: true, cancelable: true });
  await ui.act(async () => {
    fontSize.dispatchEvent(fontSizePointer);
    fontSize.querySelector('option[value="16"]').selected = true;
    fontSize.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  assert.equal(commands.at(-1)?.command, 'insertUnorderedList', 'font size uses an inline span rather than a browser-specific font-size command');
  assert.match(editor.querySelector('strong span')?.getAttribute('style') ?? '', /font-size:\s*16px/, 'the selected text receives the requested font size without changing surrounding markup');

  await ui.act(async () => {
    await new Promise(resolve => setTimeout(resolve, 450));
  });
  assert.equal(changes.length, 1);
  assert.match(changes[0], /<strong><span style="font-size:\s*16px;?">markup<\/span><\/strong>/, 'autosave preserves the allowed inline font-size style');

  editor.innerHTML = '<p>Updated <em>body</em></p>';
  await ui.act(async () => {
    editor.dispatchEvent(new window.Event('input', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 450));
  });
  assert.equal(changes.at(-1), '<p>Updated <em>body</em></p>', 'toolbar addition keeps the existing debounced HTML change callback');

  await ui.act(async () => { root.unmount(); root = undefined; });
  await ui.act(async () => { root = ui.mount(rootElement, () => {}, true); });
  assert.equal(window.document.querySelector('[role="toolbar"]'), null, 'read-only content has no formatting toolbar');
  assert.equal(window.document.querySelector('[role="textbox"]'), null, 'read-only content remains noneditable');
  assert.equal(window.document.querySelector('.editable')?.getAttribute('contentEditable'), 'false');
});
