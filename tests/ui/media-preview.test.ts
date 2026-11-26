import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

test('editor media preview requires a verified fully decoded local file', async t => {
  const bundle = await build({ stdin: { contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {MediaPreview} from './apps/workspace/src/Editor.tsx';export function render(media:any){return renderToStaticMarkup(<MediaPreview media={media} documentRef="doc"/>)}`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'cjs', platform: 'node', define: { 'process.env.NODE_ENV': '"production"' } });
  const directory = await mkdtemp(join(tmpdir(), 'maviso-media-preview-'));
  const modulePath = join(directory, 'preview.cjs');
  await writeFile(modulePath, bundle.outputFiles[0].text);
  const ui = createRequire(import.meta.url)(modulePath) as { render: (media: unknown) => string };
  t.after(() => rm(directory, { recursive: true, force: true }));
  const verification = { checkedAt: new Date(0).toISOString(), toolVersions: { ffmpeg: 'fixture' }, sha256: 'a'.repeat(64), decoded: true, reasons: [] };
  const base = { id: 'video', kind: 'video', title: 'clip.mp4', relativePath: 'assets/clip.mp4', sourceId: 'source' };

  const unverified = ui.render({ ...base, state: 'unverified', verification });
  assert.equal(unverified.includes('<video'), false);
  assert.match(unverified, /尚未通过完整校验/);
  const failed = ui.render({ ...base, state: 'failed', verification: { ...verification, decoded: false } });
  assert.equal(failed.includes('<video'), false);
  const verified = ui.render({ ...base, state: 'verified', verification });
  assert.match(verified, /<video/);
  assert.match(verified, /maviso-file:\/\/doc\/assets\/clip\.mp4/);
  const online = ui.render({ id: 'web', kind: 'web', title: 'Online source', url: 'https://example.com/', state: 'link_only' });
  assert.match(online, /在线引用/);
});
