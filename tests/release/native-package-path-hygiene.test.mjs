import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scan = path.join(root, 'scripts/native-package-sanitize.py');

test('release path scan accepts clean app and rejects a home literal without revealing it', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'maviso-release-path-scan-'));
  const home = path.join(temp, 'synthetic home with spaces');
  const app = path.join(temp, 'Maviso.app');
  const executable = path.join(app, 'Contents/MacOS/Maviso');
  const env = {...process.env, HOME: home};
  try {
    await mkdir(path.dirname(executable), {recursive: true});
    await writeFile(executable, 'no local path');
    const clean = spawnSync('python3', [scan, 'scan', app], {env, encoding: 'utf8'});
    assert.equal(clean.status, 0, clean.stderr);

    await writeFile(executable, `embedded: ${home}/swift-build-scratch`);
    const unsafe = spawnSync('python3', [scan, 'scan', app], {env, encoding: 'utf8'});
    assert.equal(unsafe.status, 1);
    assert.match(unsafe.stderr, /matching paths are withheld/);
    assert.ok(!unsafe.stdout.includes(home) && !unsafe.stderr.includes(home));

    await writeFile(executable, 'clean content');
    const privateMember = path.join(app, home.slice(1), 'member.bin');
    await mkdir(path.dirname(privateMember), {recursive: true});
    await writeFile(privateMember, 'clean content');
    const unsafeName = spawnSync('python3', [scan, 'scan', app], {env, encoding: 'utf8'});
    assert.equal(unsafeName.status, 1);
    assert.ok(!unsafeName.stdout.includes(home) && !unsafeName.stderr.includes(home));
  } finally {
    await rm(temp, {recursive: true, force: true});
  }
});

test('release path scan exempts only the pin-authenticated yt-dlp runtime content, never first-party or other runtime files', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'maviso-release-path-scope-'));
  const home = path.join(temp, 'synthetic home with spaces');
  const app = path.join(temp, 'Maviso.app');
  const env = {...process.env, HOME: home};
  const run = () => spawnSync('python3', [scan, 'scan', app], {env, encoding: 'utf8'});
  const write = async (relative, content) => {
    const target = path.join(app, relative);
    await mkdir(path.dirname(target), {recursive: true});
    await writeFile(target, content);
  };
  try {
    await write('Contents/MacOS/Maviso', 'no local path');
    assert.equal(run().status, 0);

    // The pinned yt-dlp one-dir is shipped verbatim and authenticated by its
    // distributionTreeSha256; upstream build paths baked into its compiled
    // extensions are not this operator's private paths and are exempt.
    await write('Contents/Resources/Runtime/bin/yt-dlp-onedir/_internal/ext.abi3.so', `upstream ${home}/work/pycryptodome/src/ext.c`);
    const exempt = run();
    assert.equal(exempt.status, 0, exempt.stderr);

    // The identical literal in any non-pinned runtime file still fails closed.
    await write('Contents/Resources/Runtime/bin/ffmpeg', `leak ${home}/build`);
    const otherRuntime = run();
    assert.equal(otherRuntime.status, 1);
    assert.match(otherRuntime.stderr, /matching paths are withheld/);
    assert.ok(!otherRuntime.stdout.includes(home) && !otherRuntime.stderr.includes(home));
    await rm(path.join(app, 'Contents/Resources/Runtime/bin/ffmpeg'));

    // A home literal in a pinned-subtree file NAME is still rejected.
    await write(path.join('Contents/Resources/Runtime/bin/yt-dlp-onedir', `${home.slice(1)}.bin`), 'clean');
    const unsafeName = run();
    assert.equal(unsafeName.status, 1);
    assert.ok(!unsafeName.stdout.includes(home) && !unsafeName.stderr.includes(home));
  } finally {
    await rm(temp, {recursive: true, force: true});
  }
});
