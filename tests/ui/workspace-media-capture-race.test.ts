import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newDocument, type JobRecord, type MediaAsset } from '../../packages/contracts/src/index.ts';
import { JobManager } from '../../workers/tasks/src/jobs.ts';

for (const schedule of ['serial', 'terminal-before-passive-effect', 'retry-before-stale-effect'] as const) test(`media capture keeps the current attempt (${schedule})`, async t => {
  Object.defineProperty(globalThis, 'MessageChannel', { value: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(), 0) }; }, writable: true, configurable: true });
  const { window } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  Object.defineProperty(window.document, 'oninput', { value: null, configurable: true });
  window.HTMLElement.prototype.getBoundingClientRect = function () { return { x: 0, y: 0, width: 800, height: 600, top: 0, left: 0, right: 800, bottom: 600, toJSON() { return this; } }; };
  const media: MediaAsset = { id: 'capture-asset', kind: 'video', title: 'Fixture video', url: 'https://media.example.test/fixture.mp4', state: 'link_only' };
  const snapshot = newDocument('Capture race fixture'); snapshot.media = [media];
  const events = new Map<string, Set<(payload: unknown) => void>>();
  const emit = (type: string, payload: unknown) => { for (const handler of events.get(type) ?? []) handler(payload); };
  let releaseWorker = () => {};
  const workerGate = new Promise<void>(resolve => { releaseWorker = resolve; });
  let resolveTerminal = (_job: JobRecord) => {};
  const terminal = new Promise<JobRecord>(resolve => { resolveTerminal = resolve; });
  let attempts = 0, firstAttemptFailed = false;
  const manager = new JobManager(event => { if (event.type === 'job.updated') { emit(event.type, event.payload); const job = event.payload as JobRecord; if (schedule === 'retry-before-stale-effect' && attempts === 1 && job.status === 'failed') firstAttemptFailed = true; if (job.status === 'succeeded') resolveTerminal(job); } });
  const bridge = {
    request: async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
      if (method === 'host.ready') return { theme: 'light', nativeHeader: false, recovery: [], recoveryDismissedRefs: [] } as T;
      if (method === 'models.list') return { connections: [], credentialStates: {}, capabilityReports: {} } as T;
      if (method === 'document.open') return { snapshot, documentRef: 'capture-doc', pathLabel: 'fixture.html' } as T;
      if (method === 'tasks.start') {
        const attempt = ++attempts;
        const job = manager.start(String(params.kind), async context => {
          if (schedule === 'retry-before-stale-effect' && attempt === 1) {
            context.stage('failed');
            throw Object.assign(new Error('synthetic worker failure'), { code: 'network' });
          }
          context.stage(schedule === 'serial' ? 'downloading' : 'failed');
          if (schedule === 'retry-before-stale-effect') context.stage('downloading');
          await workerGate;
          return { media: { ...media, state: 'failed', error: attempt === 1 ? 'synthetic capture failure' : 'retry media failure' } };
        });
        return job as T;
      }
      if (method === 'document.checkpoint') return { ok: true } as T;
      if (method === 'host.recoveryDismissedRefs.remove') return { refs: [] } as T;
      if (method === 'tasks.get') return manager.get(String(params.jobId)) as T;
      throw new Error(`Unsupported test method: ${method}`);
    },
    on: (type: string, handler: (payload: unknown) => void) => { const handlers = events.get(type) ?? new Set(); handlers.add(handler); events.set(type, handlers); return () => handlers.delete(handler); }
  };
  Object.assign(window, { innerWidth: 1200, innerHeight: 800, location: { protocol: 'maviso:', href: 'maviso://app/' }, maviso: bridge, mavisoInitialTheme: 'light', localStorage: { getItem: () => null, setItem: () => {} }, requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout, ResizeObserver: class { observe() {} disconnect() {} } });
  for (const [name, value] of Object.entries({ window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement, Node: window.Node, DOMParser: window.DOMParser, Event: window.Event, MouseEvent: window.Event, localStorage: window.localStorage, requestAnimationFrame: window.requestAnimationFrame, cancelAnimationFrame: window.cancelAnimationFrame, ResizeObserver: window.ResizeObserver, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });

  const workspace = process.env.MAVISO_WORKSPACE_SOURCE_ROOT
    ? join(process.env.MAVISO_WORKSPACE_SOURCE_ROOT, 'apps/workspace/src/Workspace.tsx')
    : fileURLToPath(new URL('../../apps/workspace/src/Workspace.tsx', import.meta.url));
  const bundle = await build({ stdin: { contents: `import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {Workspace} from ${JSON.stringify(workspace)};export {act};export function mount(el){const root=createRoot(el);root.render(React.createElement(Workspace));return root;}`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', define: { 'process.env.NODE_ENV': '"development"' } });
  const temporary = await mkdtemp(join(tmpdir(), 'maviso-capture-race-'));
  const modulePath = join(temporary, 'bundle.mjs'); await writeFile(modulePath, bundle.outputFiles[0].text);
  const ui = await import(pathToFileURL(modulePath).href); let root: { unmount(): void } | undefined;
  t.after(async () => { if (root) await ui.act(async () => root!.unmount()); await rm(temporary, { recursive: true, force: true }); });
  await ui.act(async () => { root = ui.mount(window.document.getElementById('root')!); await new Promise(resolve => setTimeout(resolve, 0)); });
  const button = (label: string) => Array.from(window.document.querySelectorAll('button')).find(item => item.textContent?.trim() === label || item.getAttribute('aria-label') === label) as HTMLButtonElement | undefined;
  await ui.act(async () => { button('导入文档')!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  const cardState = () => window.document.querySelector('.library-card-main p')?.textContent?.trim();
  assert.match(cardState() ?? '', /^仅链接/);

  let released = false, stateAtRelease = '', retryStarted = false, retryAccepted = false, versionAtRetry = 0, resolveRetryProgress = () => {};
  const retryProgress = new Promise<void>(resolve => { resolveRetryProgress = resolve; });
  const currentVersion = () => Number(window.document.querySelector('.toolbar-label small')?.textContent?.replace(/^V/, ''));
  const observer = new window.MutationObserver(() => {
    if (released) return;
    const current = cardState() ?? '';
    if (schedule === 'serial' ? current.startsWith('获取中') : schedule === 'terminal-before-passive-effect' && (window.document.querySelector('.task-tray')?.textContent ?? '').includes('media.capture · failed')) {
      stateAtRelease = current; released = true; releaseWorker();
    }
    if (schedule === 'retry-before-stale-effect') {
      const taskRow = window.document.querySelector('.task-tray')?.textContent ?? '';
      if (firstAttemptFailed && !retryStarted && !taskRow) {
        versionAtRetry = currentVersion(); retryStarted = true; button('获取文件')!.click();
      } else if (retryStarted && !retryAccepted && taskRow.includes('media.capture · downloading')) {
        retryAccepted = true; stateAtRelease = current; resolveRetryProgress();
      }
    }
  });
  observer.observe(window.document.getElementById('root')!, { subtree: true, childList: true, characterData: true });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: false, writable: true, configurable: true });
  try {
    button('获取文件')!.click();
    if (schedule === 'retry-before-stale-effect') await Promise.race([retryProgress, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('retry progress was not observed')), 2000))]);
    else await terminal;
  }
  finally { Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, writable: true, configurable: true }); }
  if (schedule !== 'retry-before-stale-effect') {
    observer.disconnect();
    assert.equal(released, true, 'the test released the real JobManager after observing the selected DOM boundary');
    if (schedule === 'terminal-before-passive-effect') assert.match(stateAtRelease, /^仅链接/, 'terminal completion is released from the task-row mutation before card progress is committed');
  }
  await ui.act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
  if (schedule === 'retry-before-stale-effect') {
    assert.equal(retryAccepted, true);
    assert.match(cardState() ?? '', /^获取中/, 'the newly accepted retry owns the media progress');
    assert.equal(currentVersion(), versionAtRetry + 1, 'the stale terminal effect is a no-op after the retry binds a new job ID');
    observer.disconnect();
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: false, writable: true, configurable: true });
    try { releaseWorker(); await terminal; }
    finally { Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, writable: true, configurable: true }); }
  } else {
    assert.match(cardState() ?? '', /^获取失败/, 'late progress cannot overwrite the worker media failure');
    assert.match(window.document.querySelector('.library-card')?.textContent ?? '', /synthetic capture failure/);
    assert.equal(window.document.querySelector('.task-tray'), null, 'terminal job leaves no active task row');
  }
});
