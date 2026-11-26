import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

test('one fixed editor toolbar tracks editable targets and preserves undo, composition and block order', async t => {
  const { window } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  Object.assign(window, { location: { protocol: 'maviso:', href: 'maviso://app/' } });
  Object.defineProperty(globalThis, 'MessageChannel', { value: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(), 0) }; }, configurable: true, writable: true });
  Object.defineProperty(window.document, 'oninput', { value: null, configurable: true });
  for (const [name, value] of Object.entries({
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    NodeFilter: { SHOW_TEXT: 4 },
    Event: window.Event,
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(callback, 0),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

  const bundle = await build({
    stdin: { contents: `
      import React,{act,useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {Editor,FormatToolbar} from './apps/workspace/src/Editor.tsx';
      import {createHistory,edit,undo,redo} from './apps/workspace/src/state.ts';
      import {newDocument} from './packages/contracts/src/index.ts';
      export {act};
      export function mount(el) {
        const initial=newDocument('编辑测试');
        initial.sections[0].id='one';
        initial.sections[0].blocks=[
          {id:'alpha',kind:'paragraph',html:'<p>Original <strong>markup</strong></p>'},
          {id:'beta',kind:'paragraph',html:'<p>Second block</p>'},
          {id:'asset',kind:'object',html:'<p>待核对对象</p>'},
        ];
        initial.sections.push({id:'two',title:'空章节',blocks:[]});
        let root=createRoot(el);
        const api={root};
        function App(){
          const [history,setHistory]=useState(()=>createHistory(initial));
          const [section,setSection]=useState('one');
          const [open,setOpen]=useState(true);
          api.doc=history.present;
          api.undo=()=>setHistory(undo);
          api.redo=()=>setHistory(redo);
          api.close=()=>setOpen(false);
          return open?<Editor doc={history.present} sectionId={section} setSectionId={setSection}
            change={fn=>setHistory(current=>edit(current,fn))} openURL={()=>{}} report={()=>{}}/>:<FormatToolbar/>;
        }
        root.render(<App/>);
        return api;
      }`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, format: 'esm', platform: 'browser',
    define: { 'process.env.NODE_ENV': '"development"' },
  });
  const directory = await mkdtemp(join(tmpdir(), 'maviso-editor-toolbar-'));
  const modulePath = join(directory, 'editor.mjs');
  await writeFile(modulePath, bundle.outputFiles[0].text);
  const ui = await import(pathToFileURL(modulePath).href);
  const rootElement = window.document.getElementById('root')!;
  let uiState: any;
  t.after(async () => {
    if (uiState) await ui.act(async () => uiState.root.unmount());
    await rm(directory, { recursive: true, force: true });
  });

  let activeElement: HTMLElement | null = null;
  let selected: any = null;
  Object.defineProperty(window.document, 'activeElement', { get: () => activeElement });
  Object.defineProperty(window, 'getSelection', {
    value: () => ({
      rangeCount: Number(!!selected),
      getRangeAt: () => selected,
      removeAllRanges() { selected = null; },
      addRange(range: any) { selected = range; },
    }),
  });
  Object.defineProperty(window, 'getComputedStyle', { value: (element: HTMLElement) => ({
    fontSize: element.closest('span')?.style.fontSize || '14px',
    fontWeight: element.closest('strong') ? '700' : '400',
    fontStyle: 'normal', textAlign: 'left',
  }) });
  class FakeRange {
    startContainer!: Node;
    endContainer!: Node;
    startOffset = 0;
    endOffset = 0;
    get commonAncestorContainer() { return this.startContainer; }
    get collapsed() { return this.startContainer === this.endContainer && this.startOffset === this.endOffset; }
    setStart(node: Node, offset: number) { this.startContainer = node; this.startOffset = offset; }
    setEnd(node: Node, offset: number) { this.endContainer = node; this.endOffset = offset; }
    intersectsNode(node: Node) { return node === this.startContainer; }
    cloneRange() { return Object.assign(new FakeRange(), this); }
    surroundContents(span: HTMLElement) {
      const node = this.startContainer;
      node.parentNode!.replaceChild(span, node);
      span.append(node);
    }
  }
  Object.defineProperty(window.document, 'createRange', { configurable: true, value: () => new FakeRange() });
  const commands: string[] = [];
  Object.defineProperty(window.document, 'execCommand', { value: (command: string) => { commands.push(command); return true; } });
  Object.defineProperty(window.document, 'queryCommandIndeterm', { value: (command: string) => command === 'bold' });
  function emit(element: Element, type: string, fields: Record<string, unknown> = {}) {
    const event = Object.assign(new window.Event(type, { bubbles: true, cancelable: true }), fields);
    element.dispatchEvent(event);
    return event;
  }
  async function select(editor: HTMLElement, node: Node, collapsed = false) {
    // Linkedom does not HTML-normalize attribute case when React creates a node.
    editor.setAttribute('contenteditable', editor.getAttribute('contentEditable')!);
    activeElement = editor;
    selected = new FakeRange();
    selected.setStart(node, 0);
    selected.setEnd(node, collapsed ? 0 : node.textContent!.length);
    await ui.act(async () => { emit(editor, 'focusin'); emit(editor, 'mouseup'); });
  }
  const toolbar = () => window.document.querySelector('[role="toolbar"]')!;
  const allDisabled = () => Array.from(toolbar().querySelectorAll('button,select')).every(el => el.hasAttribute('disabled'));
  const button = (label: string) => toolbar().querySelector<HTMLButtonElement>(`button[title="${label}"]`)!;

  await ui.act(async () => { uiState = ui.mount(rootElement); });
  assert.equal(window.document.querySelectorAll('[role="toolbar"]').length, 1);
  assert.ok(toolbar().previousElementSibling?.matches('nav.outline'));
  assert.ok(toolbar().nextElementSibling?.matches('.document-scroll'));
  assert.equal(toolbar().getAttribute('aria-label'), '文本格式');
  assert.ok(allDisabled());

  const editor = window.document.querySelector<HTMLElement>('#block-alpha [role="textbox"]')!;
  const second = window.document.querySelector<HTMLElement>('#block-beta [role="textbox"]')!;
  assert.equal(window.document.querySelector('#block-asset [role="textbox"]'), null);
  await select(editor, editor.querySelector('strong')!.firstChild!);
  assert.equal(button('加粗').getAttribute('aria-pressed'), 'mixed');
  for (const [label, command] of [
    ['加粗', 'bold'], ['斜体', 'italic'], ['下划线', 'underline'], ['左对齐', 'justifyLeft'], ['居中', 'justifyCenter'],
    ['右对齐', 'justifyRight'], ['有序列表', 'insertOrderedList'], ['无序列表', 'insertUnorderedList'],
  ]) {
    assert.ok(!button(label).disabled);
    assert.equal(emit(button(label), 'mousedown').defaultPrevented, true);
    await ui.act(async () => button(label).click());
    assert.equal(commands.at(-1), command);
  }

  const fontSize = toolbar().querySelector<HTMLSelectElement>('select')!;
  await ui.act(async () => {
    fontSize.querySelector<HTMLOptionElement>('option[value="16"]')!.selected = true;
    emit(fontSize, 'change');
  });
  assert.match(editor.querySelector('strong span')?.getAttribute('style') ?? '', /font-size:\s*16px/);
  assert.match(uiState.doc.sections[0].blocks[0].html, /<strong><span style="font-size:\s*16px;?">markup<\/span><\/strong>/);

  await select(second, second.querySelector('p')!.firstChild!, true);
  assert.ok(fontSize.disabled, 'font sizing requires text selection');
  await ui.act(async () => {
    assert.equal(emit(second, 'keydown', { metaKey: true, key: 'i' }).defaultPrevented, true);
    assert.equal(commands.at(-1), 'italic');
  });
  const previousCommands = commands.length;
  await ui.act(async () => {
    emit(second, 'keydown', { metaKey: true, key: 'i', isComposing: true });
    emit(second, 'pointerdown');
    emit(window.document.querySelector('#block-asset .editable')!, 'pointerdown');
  });
  assert.equal(commands.length, previousCommands);
  assert.ok(allDisabled());

  second.innerHTML = '<p>中文输入</p>';
  await ui.act(async () => {
    emit(second, 'input');
    await new Promise(resolve => setTimeout(resolve, 450));
  });
  assert.equal(uiState.doc.sections[0].blocks[1].html, '<p>中文输入</p>');
  activeElement = null;
  await ui.act(async () => { uiState.undo(); });
  assert.match(second.textContent ?? '', /Second block/);
  await ui.act(async () => { uiState.redo(); });
  assert.equal(second.textContent, '中文输入');

  const transfer = {
    types: [] as string[], value: '',
    setData(type: string, value: string) { this.types = [type]; this.value = value; },
    getData() { return this.value; },
  };
  const grip = window.document.querySelector('#block-alpha [draggable=true]')!;
  const target = window.document.querySelector('#section-two')!;
  await ui.act(async () => {
    emit(grip, 'dragstart', { dataTransfer: transfer });
    assert.equal(emit(target, 'dragover', { dataTransfer: transfer }).defaultPrevented, true);
    emit(target, 'drop', { dataTransfer: transfer });
  });
  assert.deepEqual(uiState.doc.sections.map((section: any) => section.blocks.map((block: any) => block.id)), [['beta', 'asset'], ['alpha']]);
  await ui.act(async () => { uiState.close(); });
  assert.equal(window.document.querySelectorAll('[role="toolbar"]').length, 1);
  assert.ok(allDisabled());
});
