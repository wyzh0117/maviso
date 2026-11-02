import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

const publisher = resolve('scripts/publish-runtime.sh');

async function fixture(t, failPath = '') {
  const root = await mkdtemp(join(tmpdir(), 'maviso-runtime-publish-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const stageParent = join(root, '.runtime-stage');
  const staged = join(stageParent, 'runtime');
  const destination = join(root, 'runtime');
  const backup = join(root, '.runtime-previous.123');
  const stubBin = join(root, 'stub-bin');
  const calls = join(root, 'codesign-calls.txt');
  await mkdir(join(staged, 'LibreOffice.app'), {recursive: true});
  await mkdir(join(destination, 'LibreOffice.app'), {recursive: true});
  await mkdir(stubBin);
  await writeFile(join(staged, 'payload.txt'), 'new runtime');
  await writeFile(join(destination, 'payload.txt'), 'previous runtime');
  await writeFile(join(stubBin, 'codesign'), `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "$CODESIGN_LOG"
if [ -n "\${CODESIGN_FAIL_PATH:-}" ]; then
  case "$*" in *"$CODESIGN_FAIL_PATH"*) exit 1;; esac
fi
exit 0
`, {mode: 0o755});
  return {root, staged, destination, backup, calls, stubBin, failPath};
}

function publish(state) {
  return spawnSync('/bin/bash', [publisher, state.staged, state.destination, state.backup], {
    cwd: resolve('.'),
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${state.stubBin}:/usr/bin:/bin:/usr/sbin:/sbin`,
      CODESIGN_LOG: state.calls,
      CODESIGN_FAIL_PATH: state.failPath
    }
  });
}

test('runtime publisher verifies the staged app, then the final destination, before discarding the previous runtime', async t => {
  const state = await fixture(t);
  const result = publish(state);
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(await readFile(join(state.destination, 'payload.txt'), 'utf8'), 'new runtime');
  await assert.rejects(readFile(join(state.staged, 'payload.txt')));
  await assert.rejects(readFile(join(state.backup, 'payload.txt')));
  assert.deepEqual((await readFile(state.calls, 'utf8')).trim().split('\n'), [
    `--verify --deep --strict --verbose=2 ${state.staged}/LibreOffice.app`,
    `--verify --deep --strict --verbose=2 ${state.destination}/LibreOffice.app`
  ]);
});

test('a failed staged signature check leaves the previous runtime in place', async t => {
  const state = await fixture(t);
  state.failPath = state.staged;
  const result = publish(state);
  assert.notEqual(result.status, 0);
  assert.equal(await readFile(join(state.destination, 'payload.txt'), 'utf8'), 'previous runtime');
  assert.equal(await readFile(join(state.staged, 'payload.txt'), 'utf8'), 'new runtime');
  await assert.rejects(readFile(join(state.backup, 'payload.txt')));
  assert.equal((await readFile(state.calls, 'utf8')).trim().split('\n').length, 1);
});

test('a failed final-path signature check rolls back and preserves the previous runtime', async t => {
  const state = await fixture(t);
  state.failPath = state.destination;
  const result = publish(state);
  assert.notEqual(result.status, 0);
  assert.equal(await readFile(join(state.destination, 'payload.txt'), 'utf8'), 'previous runtime');
  assert.equal(await readFile(join(state.staged, 'payload.txt'), 'utf8'), 'new runtime');
  await assert.rejects(readFile(join(state.backup, 'payload.txt')));
  assert.deepEqual((await readFile(state.calls, 'utf8')).trim().split('\n'), [
    `--verify --deep --strict --verbose=2 ${state.staged}/LibreOffice.app`,
    `--verify --deep --strict --verbose=2 ${state.destination}/LibreOffice.app`
  ]);
});

test('runtime packaging finishes its smoke check before entering the signature-verified publisher', async () => {
  const source = await readFile(resolve('scripts/package-runtime.sh'), 'utf8');
  const finalSmoke = source.lastIndexOf('tests/runtime/mac-smoke.mjs "$OUT"');
  const publishCall = source.indexOf('bash scripts/publish-runtime.sh "$OUT" "$ROOT/dist/runtime"');
  assert.ok(finalSmoke >= 0, 'the complete synthetic runtime smoke check must remain present');
  assert.ok(publishCall > finalSmoke, 'the signed runtime must not publish before the final smoke check');
});
