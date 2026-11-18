import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ModelConnection } from '../../packages/models/src/types.ts';

const connection: ModelConnection = { id: 'native-config', name: 'DeepSeek · OpenAI-compatible · Old model', provider: 'deepseek', protocol: 'openai', baseURL: 'https://api.deepseek.com', model: 'old-model', credentialOrigin: 'https://api.deepseek.com', timeoutMs: 60000, maxOutputTokens: 256 };
const catalog = [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }, { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' }];

async function mount(t: import('node:test').TestContext, mode: { save: 'ok' | 'cancel' | 'fail' | 'pending'; rejectDelete?: boolean; credentialState?: 'missing' | 'set'; credentialResult?: { status?: string } | null; release?: () => void; newConnection?: boolean; delayedReload?: boolean; hydrateModels?: boolean; invalidDefault?: boolean }) {
  const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
  Object.assign(window, { location: { protocol: 'maviso:', href: 'maviso://app/' } });
  Object.defineProperty(window.document, 'oninput', { value: null, configurable: true });
  Object.defineProperty(globalThis, 'MessageChannel', { value: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(), 0) }; }, configurable: true, writable: true });
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement, Node: window.Node, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  const requests: Array<{ method: string; params: any }> = [], notices: string[] = [];
  let server: any = mode.newConnection ? {connections:[],credentialStates:{}} : { connections: [structuredClone(connection)], defaultId: mode.invalidDefault ? 'missing-connection' : connection.id, credentialStates: { [connection.id]: mode.credentialState ?? 'missing' } };
  const initial = mode.hydrateModels ? { connections: [], credentialStates: {} } : server;
  Object.assign(window, { maviso: { request: async (method: string, params: any = {}) => {
    requests.push({ method, params });
    if (method === 'models.discoverDraft') return { status: 'ready', models: structuredClone(catalog), credentialReady: true, leasePending: true, manualFallbackAllowed: false };
    if (method === 'models.discardDraft') return { discarded: true };
    if (method === 'models.credential') return mode.credentialResult === undefined ? { status: 'set' } : mode.credentialResult;
    if (method === 'models.save') {
      if (mode.save === 'cancel') return null;
      if (mode.save === 'fail') throw new Error('Synthetic save refusal');
      if (mode.save === 'pending') await new Promise<void>(resolve => { mode.release = resolve; });
      const normalized = { ...params.connection, baseURL: params.connection.baseURL.replace(/\/+$/, ''), model: params.connection.model.trim(), credentialOrigin: new URL(params.connection.baseURL).origin };
      server = { ...server, connections: [normalized], defaultId: params.setDefault ? normalized.id : server.defaultId, credentialStates: { [normalized.id]: 'set' } };
      return structuredClone(server);
    }
    if (method === 'models.delete') {
      if (mode.rejectDelete) throw new Error('Synthetic deletion refusal');
      const connections: ModelConnection[] = server.connections.filter((item: ModelConnection) => item.id !== params.connectionId);
      const credentialStates = { ...server.credentialStates };
      delete credentialStates[params.connectionId];
      server = { connections, defaultId: connections.find(item => item.id === server.defaultId)?.id ?? connections[0]?.id, credentialStates };
      return structuredClone(server);
    }
    if (method === 'models.list') return structuredClone(server);
    throw new Error(`Unexpected native method: ${method}`);
  } } });
  const bundle = await build({ stdin: { contents: `import React,{act,useState} from 'react';import {createRoot} from 'react-dom/client';import {ModelSettings} from './apps/workspace/src/ModelSettings.tsx';export {act};function Harness({initial,read,report,delayedReload,assign}){const [models,setModels]=useState(initial);assign(setModels);return React.createElement(ModelSettings,{models,reload:async()=>{if(delayedReload)await new Promise(resolve=>setTimeout(resolve,30));setModels(read())},report})}export function mount(el,initial,read,report,delayedReload,assign){const root=createRoot(el);root.render(React.createElement(Harness,{initial,read,report,delayedReload,assign}));return root}`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', define: { 'process.env.NODE_ENV': '"development"' } });
  const dir = await mkdtemp(join(tmpdir(), 'maviso-model-save-')), modulePath = join(dir, 'test.mjs'); await writeFile(modulePath, bundle.outputFiles[0].text);
  const ui = await import(pathToFileURL(modulePath).href); let root: any;
  t.after(async () => { if (root) await ui.act(async () => root.unmount()); await rm(dir, { recursive: true, force: true }); });
  let updateModels: ((models: any) => void) | undefined;
  await ui.act(async () => { root = ui.mount(window.document.getElementById('root'), initial, () => structuredClone(server), (notice: string) => notices.push(notice), mode.delayedReload, (update: (models: any) => void) => { updateModels = update; }); });
  const button = (text: string) => Array.from(window.document.querySelectorAll('button')).find(node => node.textContent?.trim() === text) as any;
  const field = (label: string) => window.document.querySelector(`[aria-label="${label}"]`) as any;
  const set = async (label: string, value: string) => ui.act(async () => { const element = field(label); assert.ok(element, `missing ${label}`); if (!element.getAttribute('type') && element.tagName === 'INPUT') element.setAttribute('type', 'text'); Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set?.call(element, value); element.dispatchEvent(new window.Event('input', { bubbles: true })); element.dispatchEvent(new window.Event('change', { bubbles: true })); });
  const click = async (name: string) => ui.act(async () => { const element = button(name); assert.ok(element, `missing button ${name}`); element.click(); await new Promise(resolve => setTimeout(resolve, 5)); });
  const hydrateModels = async () => ui.act(async () => { assert.ok(updateModels); updateModels!(structuredClone(server)); await new Promise(resolve => setTimeout(resolve, 0)); });
  return { window, ui, requests, notices, button, field, set, click, hydrateModels, get server() { return server; } };
}

for (const saveMode of ['ok', 'fail', 'cancel'] as const) test(`model setup ${saveMode === 'ok' ? 'uses native-confirmed normalized settings' : `${saveMode} save preserves the selected draft`}`, async t => {
  const view = await mount(t, { save: saveMode });
  assert.ok(view.button('获取模型列表'));
  assert.equal(view.field('手动模型 ID'), null, 'manual ID is hidden until discovery actually fails');
  await view.click('获取模型列表');
  const discovery = view.requests.find(item => item.method === 'models.discoverDraft');
  assert.equal(discovery?.params.connection.model, '', 'model-less discovery can be the first step after secure key entry');
  assert.equal('credential' in discovery!.params, false);
  const draftToken = discovery!.params.draftToken;
  // Choose an API-discovered model without exposing the key to the renderer.

  await view.set('搜索模型', 'Reasoner');
  assert.equal(view.window.document.querySelectorAll('[role="option"]').length, 1, 'search filters the model catalog');
  await view.ui.act(async () => (Array.from(view.window.document.querySelectorAll('[role="option"]'))[0] as any).click());
  assert.equal(view.field('模型 ID').value, 'deepseek-reasoner');
  assert.equal(view.field('手动模型 ID'), null);
  assert.match(view.field('配置名称').value, /DeepSeek Reasoner/);
  await view.click('保存模型配置');
  const saveRequest = view.requests.find(item => item.method === 'models.save');
  assert.equal(saveRequest?.params.draftToken, draftToken, 'native save consumes only the matching discovered credential lease');
  if (saveMode === 'ok') {
    assert.equal(view.server.connections[0].model, 'deepseek-reasoner');
    assert.equal(view.server.credentialStates[connection.id], 'set');
    assert.ok(view.notices.some(notice => notice.includes('原生凭据存储')));
    assert.equal(view.field('模型 ID').value, 'deepseek-reasoner');
  } else {
    assert.equal(view.field('模型 ID').value, 'deepseek-reasoner', 'failed/cancelled native save must not erase the draft');
    if (saveMode === 'fail') assert.equal(view.notices.at(-1), 'Synthetic save refusal');
    else assert.ok(view.notices.at(-1)?.includes('取消保存'));
  }
  assert.equal(JSON.stringify(view.requests).includes('synthetic-secret'), false);
  assert.equal(view.window.document.querySelector('input[type="password"]'), null);
});

test('changing an existing endpoint and discovering its new catalog enables save with the new native key lease', async t => {
  const view = await mount(t, { save: 'ok', credentialState: 'set' });
  await view.set('Base URL', 'https://api.deepseek.com/v1');
  await view.click('获取模型列表');
  await view.set('搜索模型', 'Reasoner');
  await view.ui.act(async () => (Array.from(view.window.document.querySelectorAll('[role="option"]'))[0] as any).click());
  assert.equal(view.field('模型 ID').value, 'deepseek-reasoner');
  assert.equal(view.button('保存模型配置').disabled, false, 'the old key status must not mask the newly entered key for a changed endpoint');
  await view.click('保存模型配置');
  assert.equal(view.server.connections[0].baseURL, 'https://api.deepseek.com/v1');
  assert.equal(view.server.connections[0].model, 'deepseek-reasoner');
  const discovery = view.requests.find(item => item.method === 'models.discoverDraft');
  const save = view.requests.find(item => item.method === 'models.save');
  assert.equal(save?.params.draftToken, discovery?.params.draftToken);
});

for (const [name, result] of [['cancel', null], ['missing', { status: 'missing' }], ['unknown', { status: 'unknown' }], ['set', { status: 'set' }]] as const) test(`credential change ${name} reports only a confirmed save`, async t => {
  const view = await mount(t, { save: 'ok', credentialResult: result });
  await view.click('更换 API Key');
  if (name === 'cancel') assert.equal(view.notices.length, 0, 'native cancellation must stay silent');
  else if (name === 'set') assert.equal(view.notices.at(-1), 'API Key 已通过原生安全窗口更新。');
  else assert.equal(view.notices.at(-1), 'API Key 更新状态未确认；请重新检查 API Key 状态。');
  assert.deepEqual(view.requests.filter(item => item.method === 'models.credential').map(item => item.params.action), ['set']);
});


test('same-turn save clicks create one native save and keep cancellation disabled until it settles', async t => {
  const mode: {save:'pending';release?:()=>void} = {save:'pending'};
  const view = await mount(t, mode);
  await view.click('获取模型列表');
  await view.ui.act(async () => (view.window.document.querySelector('[role="option"]') as any).click());
  await view.ui.act(async () => { view.button('保存模型配置').click(); view.button('保存模型配置').click(); });
  try {
    assert.equal(view.requests.filter(item => item.method === 'models.save').length, 1);
    assert.equal(view.button('获取模型列表'), undefined, 'cannot replace a pending native save');
  } finally { await view.ui.act(async () => mode.release?.()); }
});


test('new connection remains selected when native list reload resolves in a later event turn', async t => {
  const view=await mount(t,{save:'ok',newConnection:true,delayedReload:true});
  await view.click('输入 API Key 并获取模型');
  await view.ui.act(async()=>{(view.window.document.querySelector('[role=option]') as any).click();});
  await view.click('保存模型配置');
  // Let React commit the saved-ID selection while the native list is still the old empty one.
  await view.ui.act(async()=>{await new Promise(resolve=>setTimeout(resolve,60));});
  assert.equal(view.server.connections.length,1);
  assert.ok(view.button('更换 API Key'),'saved connection editor must replace the transient new-connection draft');
  assert.ok(view.window.document.querySelector('.connection-card.selected'),'the newly saved connection stays selected');
  assert.equal(view.button('放弃此连接'),undefined);
});

test('settings selects a hydrated saved connection while preserving a chosen connection or new draft', async t => {
  const view = await mount(t, { save: 'ok', credentialState: 'set', hydrateModels: true, invalidDefault: true });
  const second = { ...connection, id: 'second-config', name: 'Second model' };
  view.server.connections.push(second);
  await view.hydrateModels();
  const cards = Array.from(view.window.document.querySelectorAll('.connection-card')) as any[];
  assert.equal(cards.find(card => card.classList.contains('selected'))?.textContent.includes(connection.model), true, 'an invalid default falls back to the first saved connection after async hydration');
  assert.ok(view.button('更换 API Key'), 'the hydrated saved connection exposes its credential action');

  await view.ui.act(async () => { cards.find(card => card.textContent.includes(second.model)).click(); });
  view.server.defaultId = connection.id;
  await view.hydrateModels();
  assert.equal(Array.from(view.window.document.querySelectorAll('.connection-card')).find(card => card.classList.contains('selected'))?.textContent.includes(second.model), true, 'a still-valid user selection survives a model-list update');

  await view.click('添加连接');
  await view.hydrateModels();
  assert.equal(view.window.document.querySelector('.connection-card.selected'), null, 'a deliberate Add Connection draft is not replaced by the saved default');
  assert.ok(view.button('输入 API Key 并获取模型'));
  assert.equal(view.button('更换 API Key'), undefined);
});

test('connection deletion is confirmed in the workspace and cancellation preserves the connection', async t => {
  const view = await mount(t, { save: 'ok', credentialState: 'set' });
  const alternate = { ...connection, id: 'second-config', name: 'Second model' };
  view.server.connections.push(alternate);
  await view.hydrateModels();
  let browserConfirmCalls = 0;
  Object.assign(view.window, { confirm: () => { browserConfirmCalls++; return false; } });

  await view.click('删除连接');
  const prompt = view.window.document.querySelector('.confirm-inline');
  assert.ok(prompt?.textContent?.includes(connection.name), 'the workspace identifies the saved connection in the confirmation');
  assert.equal(browserConfirmCalls, 0);
  await view.click('取消');
  assert.equal(view.window.document.querySelector('.confirm-inline'), null);
  assert.equal(view.requests.filter(item => item.method === 'models.delete').length, 0);
  assert.equal(view.server.credentialStates[connection.id], 'set');

  await view.click('删除连接');
  const confirm = view.button('确认删除');
  assert.ok(confirm);
  await view.ui.act(async () => { confirm.click(); confirm.click(); });
  assert.deepEqual(view.requests.filter(item => item.method === 'models.delete').map(item => item.params), [{ connectionId: connection.id }]);
  assert.deepEqual(view.server.connections, [alternate]);
  assert.equal(view.notices.at(-1), '模型配置已删除。');
});

test('a refused deletion leaves the connection available for a newly confirmed retry', async t => {
  const mode = { save: 'ok' as const, credentialState: 'set' as const, rejectDelete: true };
  const view = await mount(t, mode);
  await view.click('删除连接');
  await view.click('确认删除');
  assert.equal(view.notices.at(-1), 'Synthetic deletion refusal');
  assert.equal(view.server.credentialStates[connection.id], 'set');
  assert.equal(view.button('删除连接').disabled, false);
  assert.equal(view.button('确认删除'), undefined);

  mode.rejectDelete = false;
  await view.click('删除连接');
  await view.click('确认删除');
  assert.deepEqual(view.server.connections, []);
  assert.equal(view.notices.at(-1), '模型配置已删除。');
});
