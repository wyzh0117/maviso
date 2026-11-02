import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

async function harness(t: import('node:test').TestContext, discovery: (connection: any, draftToken: string) => Promise<unknown> | unknown) {
  const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
  Object.assign(window, { location: { protocol: 'maviso:', href: 'maviso://app/' } });
  Object.defineProperty(window.document, 'oninput', { value: null, configurable: true });
  Object.defineProperty(globalThis, 'MessageChannel', { value: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(), 0) }; }, configurable: true, writable: true });
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement, Node: window.Node, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  const requests: Array<{ method: string; params: any }> = [], saved: any[] = [];
  const server: any = { connections: [], credentialStates: {}, defaultId: undefined };
  Object.assign(window, { maviso: { request: async (method: string, params: any = {}) => {
    requests.push({ method, params });
    if (method === 'models.discoverDraft') return discovery(params.connection, params.draftToken);
    if (method === 'models.save') { saved.push(params.connection); server.connections = [structuredClone(params.connection)]; server.defaultId = params.setDefault ? params.connection.id : undefined; server.credentialStates = { [params.connection.id]: 'set' }; return structuredClone(server); }
    if (method === 'models.discardDraft') return { discarded: true };
    if (method === 'models.credential') return { status: 'set' };
    throw new Error('Unexpected native method: ' + method);
  } } });
  const bundle = await build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {ModelSetupCard,emptyModels} from './apps/workspace/src/ModelSettings.tsx';export {act} from 'react';function card(el,report,active){return React.createElement(ModelSetupCard,{models:emptyModels,reload:async()=>{},report,active})}export function mount(el,read,report,active=true){const root=createRoot(el);root.render(card(el,report,active));return {root,setActive(active){root.render(card(el,report,active))}}}`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', define: { 'process.env.NODE_ENV': '"development"' } });
  const directory = await mkdtemp(join(tmpdir(), 'maviso-model-discovery-')), file = join(directory, 'test.mjs'); await writeFile(file, bundle.outputFiles[0].text);
  const ui = await import(pathToFileURL(file).href); let mounted: any;
  t.after(async () => { if (mounted) await ui.act(async () => mounted.root.unmount()); await rm(directory, { recursive: true, force: true }); });
  await ui.act(async () => { mounted = ui.mount(window.document.getElementById('root'), () => structuredClone(server), () => {}, true); });
  const button = (name: string) => Array.from(window.document.querySelectorAll('button')).find(node => node.textContent?.trim() === name) as any;
  const field = (label: string) => window.document.querySelector(`[aria-label="${label}"]`) as any;
  const set = async (label: string, value: string) => ui.act(async () => { const element = field(label); assert.ok(element, `missing ${label}`); if (!element.getAttribute('type') && element.tagName === 'INPUT') element.setAttribute('type', 'text'); const prototype = element.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value); element.dispatchEvent(new window.Event('input', { bubbles: true })); element.dispatchEvent(new window.Event('change', { bubbles: true })); });
  const click = async (name: string) => ui.act(async () => { const element = button(name); assert.ok(element, `missing button ${name}`); element.click(); await new Promise(resolve => setTimeout(resolve, 10)); });
  return { window, requests, saved, button, field, set, click, act: ui.act, setActive: async (active: boolean) => ui.act(async () => mounted.setActive(active)) };
}

test('model setup sends an unsaved model-less draft to native secure discovery before final config save', async t => {
  const { window, requests, saved, button, field, set, click, act } = await harness(t, () => ({ status: 'ready', models: [
    { id: 'gpt-1', name: 'Model One' }, { id: 'gpt-2', name: 'Model Two' }, { id: 'gpt-3', name: 'Model Three' }
  ], credentialReady: true, leasePending: true, manualFallbackAllowed: false }));
  assert.ok(button('输入 API Key 并获取模型'));
  assert.equal(field('手动模型 ID'), null, 'manual entry is hidden before a catalog failure');
  assert.equal(window.document.querySelector('input[type="password"]'), null, 'API key is not a renderer input');
  await click('输入 API Key 并获取模型');
  const discovery = requests.find(item => item.method === 'models.discoverDraft');
  assert.ok(discovery, 'first setup action uses the native draft-discovery bridge');
  assert.equal(discovery.params.connection.model, '', 'model ID is not required before secure key entry');
  assert.match(discovery.params.draftToken, /^[0-9a-f-]{36}$/i, 'each discovery has a unique native cancellation token');
  assert.equal('credential' in discovery.params, false); assert.equal('apiKey' in discovery.params, false);
  assert.equal(window.document.body.innerHTML.includes('synthetic-secret'), false);
  await set('搜索模型', 'Model Two');
  const option = Array.from(window.document.querySelectorAll('[role="option"]')).find(node => node.textContent?.includes('gpt-2')) as any;
  assert.ok(option, 'search filters a catalog containing many models');
  await act(async () => { option.click(); });
  assert.equal(field('模型 ID').value, 'gpt-2', 'choosing the model fills its ID automatically');
  assert.equal(field('手动模型 ID'), null, 'successful catalog selection does not permit a manual ID override');
  assert.match(field('配置名称').value, /Model Two|gpt-2/, 'connection name is auto-generated from the selected model');
  assert.equal(button('保存模型配置').disabled, false);
  assert.equal(saved.length, 0, 'catalog fetch does not save config before model selection');
  await click('保存模型配置');
  assert.equal(saved.length, 1); assert.equal(saved[0].model, 'gpt-2');
  assert.equal(saved[0].name, field('配置名称').value);
  assert.equal(JSON.stringify(requests).includes('synthetic-secret'), false);
});

test('manual model ID fallback appears only after catalog discovery fails', async t => {
  const { window, button, field, click, set } = await harness(t, () => ({ status: 'catalogUnsupported', models: [], credentialReady: true, leasePending: true, manualFallbackAllowed: true, message: '服务未提供兼容的模型目录；可手动填写模型 ID。' }));
  assert.equal(field('手动模型 ID'), null);
  await click('输入 API Key 并获取模型');
  assert.ok(field('手动模型 ID'));
  assert.equal(window.document.querySelector('[role="listbox"]'), null);
  await set('手动模型 ID', 'manual-model');
  assert.ok(field('配置名称'), 'generated name appears after manual ID entry');
  assert.equal(field('配置名称').value.includes('manual-model'), true);
  assert.equal(window.document.querySelector('input[type="password"]'), null);
  assert.equal(window.document.body.innerHTML.includes('synthetic-secret'), false);
});

test('explicit discard and leaving hidden Home reset the setup and clear the matching native key lease', async t => {
  const { window, requests, button, field, click, setActive } = await harness(t, () => ({ status: 'ready', models: [{ id: 'draft-model' }], credentialReady: true, leasePending: true, manualFallbackAllowed: false }));
  await click('输入 API Key 并获取模型');
  const token = requests.find(item => item.method === 'models.discoverDraft')?.params.draftToken;
  assert.ok(token);
  await setActive(false);
  const discard = requests.filter(item => item.method === 'models.discardDraft').at(-1);
  assert.equal(discard?.params.draftToken, token, 'hiding the still-mounted Home view sends the exact lease token');
  assert.equal(window.document.querySelector('[role="listbox"]'), null);
  assert.equal(field('模型 ID'), null);
  await setActive(true);
  await click('输入 API Key 并获取模型');
  assert.ok(button('放弃此连接'));
  const secondToken = requests.filter(item => item.method === 'models.discoverDraft').at(-1)?.params.draftToken;
  await click('放弃此连接');
  assert.equal(requests.filter(item => item.method === 'models.discardDraft').at(-1)?.params.draftToken, secondToken, 'explicit cancellation clears the active lease');
  assert.equal(window.document.querySelector('[role="listbox"]'), null);
  assert.equal(field('手动模型 ID'), null);
});

test('late model-catalog response after cancellation is ignored', async t => {
  let release!: (value: unknown) => void;
  const { window, requests, button, field, click, act } = await harness(t, () => new Promise(resolve => { release = resolve; }));
  await click('输入 API Key 并获取模型');
  const token = requests.find(item => item.method === 'models.discoverDraft')?.params.draftToken;
  assert.ok(token); assert.ok(button('取消目录查询并清除草稿'));
  await click('取消目录查询并清除草稿');
  assert.equal(button('正在连接…').disabled, true, 'a retry cannot start while the native discovery still owns its modal/request slot');
  assert.equal(button('保存模型配置').disabled, true, 'canceling never enables a credentialless save');
  await act(async () => { release({ status: 'ready', models: [{ id: 'late-model', name: 'Late result' }], credentialReady: true, leasePending: true, manualFallbackAllowed: false }); await new Promise(resolve => setTimeout(resolve, 15)); });
  assert.equal(requests.filter(item => item.method === 'models.discardDraft').at(-1)?.params.draftToken, token);
  assert.equal(window.document.querySelector('[role="listbox"]'), null, 'late response cannot repopulate a discarded credential lease');
  assert.equal(field('模型 ID'), null);
});

test('authentication and native-busy failures do not enable manual fallback or a keyless save', async t => {
  for (const rejectRequest of [false, true]) {
    const { window, button, field, click } = await harness(t, () => rejectRequest
      ? Promise.reject(new Error('原生窗口仍在处理中'))
      : ({ status: 'authenticationFailed', models: [], credentialReady: false, leasePending: false, manualFallbackAllowed: false, message: 'API Key 鉴权失败，请检查密钥后重新获取模型目录。' }));
    await click('输入 API Key 并获取模型');
    assert.equal(field('手动模型 ID'), null, 'only a native-confirmed unsupported/invalid catalog permits manual ID');
    assert.equal(window.document.querySelector('[role="listbox"]'), null);
    assert.equal(button('保存模型配置').disabled, true, 'authentication/native-busy errors do not mark a credential lease ready');
  }
});


test('same-turn catalog clicks own one secure native request', async t => {
  let release!: (value:unknown)=>void;
  const view = await harness(t, () => new Promise(resolve => { release = resolve; }));
  await view.act(async () => { view.button('输入 API Key 并获取模型').click(); view.button('输入 API Key 并获取模型').click(); });
  try { assert.equal(view.requests.filter(item => item.method === 'models.discoverDraft').length, 1); }
  finally { await view.act(async () => release({status:'cancelled',models:[],credentialReady:false,leasePending:false,manualFallbackAllowed:false})); }
});
