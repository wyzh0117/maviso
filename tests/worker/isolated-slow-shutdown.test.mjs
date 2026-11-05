import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';

const worker = resolve('dist/worker/worker.cjs');

async function initializeAndSignal({ slow }) {
  const root = await mkdtemp(join(tmpdir(), 'maviso-worker-stop-'));
  const env = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: root,
    TMPDIR: root,
    LANG: 'en_US.UTF-8',
  };
  if (slow) env.MAVISO_ISOLATED_TEST_SLOW_WORKER_SHUTDOWN = '1';
  const child = spawn(process.execPath, [worker], { env, stdio: ['pipe', 'pipe', 'ignore'] });
  let buffer = '';
  let closed = false;
  const responses = new Map();
  const exitPromise = once(child, 'close').then(([code, signal]) => {
    closed = true;
    return { code, signal };
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    for (;;) {
      const newline = buffer.indexOf('\n');
      if (newline < 0) break;
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      if (typeof message.id === 'string') responses.get(message.id)?.(message);
    }
  });
  const request = (id, method, params) => new Promise((resolveResponse, reject) => {
    const timer = setTimeout(() => {
      responses.delete(id);
      reject(new Error(`worker response timed out: ${id}`));
    }, 10_000);
    responses.set(id, message => {
      clearTimeout(timer);
      responses.delete(id);
      if (message.error) reject(new Error('synthetic worker request failed'));
      else resolveResponse(message.result);
    });
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });
  try {
    await request('init', 'initialize', {
      dataRoot: join(root, 'data'),
      tools: { sofficePath: '/usr/bin/false', ffmpegPath: '/usr/bin/false', ffprobePath: '/usr/bin/false' },
    });
    const started = performance.now();
    child.kill('SIGTERM');
    let timeoutHandle;
    const timeout = new Promise((_, reject) => {
      timeoutHandle = setTimeout(() => reject(new Error('worker did not stop within four seconds')), 4000);
    });
    const exited = await Promise.race([exitPromise, timeout]).finally(() => clearTimeout(timeoutHandle));
    return { elapsedMs: performance.now() - started, ...exited };
  } finally {
    if (!closed) {
      child.kill('SIGKILL');
      await exitPromise;
    }
    await rm(root, { recursive: true, force: true });
  }
}

test('only the isolated acceptance worker delays exit after SIGTERM', async () => {
  const result = await initializeAndSignal({ slow: true });
  assert.equal(result.signal, null);
  assert.equal(result.code, 0);
  assert.ok(result.elapsedMs >= 900, `expected a delayed worker exit, got ${Math.round(result.elapsedMs)} ms`);
  assert.ok(result.elapsedMs < 4000, `worker exceeded its bounded test delay: ${Math.round(result.elapsedMs)} ms`);
});

test('normal worker shutdown does not inherit the isolated test delay', async () => {
  const result = await initializeAndSignal({ slow: false });
  assert.equal(result.signal, null);
  assert.equal(result.code, 0);
  assert.ok(result.elapsedMs < 900, `normal worker unexpectedly waited ${Math.round(result.elapsedMs)} ms`);
});
