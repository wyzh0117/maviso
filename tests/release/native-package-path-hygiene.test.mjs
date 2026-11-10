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
