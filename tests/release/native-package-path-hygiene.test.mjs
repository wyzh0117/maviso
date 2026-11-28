import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp, mkdir, rm, writeFile, readFile} from 'node:fs/promises';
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

// SwiftPM shipped with Xcode 26.6 (Swift 6.2) bakes the absolute build-scratch
// path into first-party executables as a plain string literal
// (`let buildPath = "<scratch>/.../<Package>_<Target>.bundle"`), which
// -file-prefix-map cannot remap. On a CI runner whose checkout lives under its
// home this leaks the operator home path; newer SwiftPM dropped the literal, so
// a local build can look clean while CI fails. sanitize must erase exactly that
// build-machine literal and nothing else. Exercised at the function level so the
// test stays portable (no xcrun/clang required by the Linux core test job).
test('sanitize erases only the SwiftPM resource-bundle build path, keeping every genuine home leak fail-closed', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'maviso-release-swiftpm-build-path-'));
  const home = path.join(temp, 'synthetic home with spaces');
  const app = path.join(temp, 'Maviso.app');
  const executable = path.join(app, 'Contents/MacOS/Maviso');
  const env = {...process.env, HOME: home};
  const bundlePath = `${home}/work/maviso/maviso/apps/macos/.build/arm64-apple-macosx/release/MavisoNative_MavisoNative.bundle`;
  const genuineLeak = `${home}/Documents/private/notes.txt`;
  const neutralize = (target, roots) => spawnSync('python3', ['-c', [
    'import runpy, sys',
    'from pathlib import Path',
    "m = runpy.run_path(sys.argv[1], run_name='maviso_hygiene_test')",
    "m['neutralize_swiftpm_resource_build_path'](Path(sys.argv[2]), tuple(sys.argv[3:]))",
  ].join('\n'), scan, target, ...roots], {env, encoding: 'utf8'});
  const scanApp = () => spawnSync('python3', [scan, 'scan', app], {env, encoding: 'utf8'});
  try {
    await mkdir(path.dirname(executable), {recursive: true});

    // A __cstring blob whose first literal sits directly after non-NUL code
    // bytes (the section-boundary case), followed by a genuine private leak.
    const blob = Buffer.concat([
      Buffer.from([0x02, 0x1f, 0xd6]),
      Buffer.from(`${bundlePath}\0`),
      Buffer.from(`${genuineLeak}\0`),
    ]);
    await writeFile(executable, blob);
    const before = scanApp();
    assert.equal(before.status, 1, 'the embedded build path must fail the scan before sanitize');

    const result = neutralize(executable, [home]);
    assert.equal(result.status, 0, result.stderr);
    const after = await readFile(executable);
    assert.ok(!after.includes(Buffer.from(bundlePath)), 'SwiftPM build-machine path erased');
    assert.ok(after.includes(Buffer.from(genuineLeak)), 'genuine first-party private leak preserved');
    assert.equal(after.length, blob.length, 'byte length preserved so Mach-O offsets stay valid');

    // The preserved genuine leak still fails the scan closed, without disclosure.
    const unsafe = scanApp();
    assert.equal(unsafe.status, 1);
    assert.match(unsafe.stderr, /matching paths are withheld/);
    assert.ok(!unsafe.stdout.includes(home) && !unsafe.stderr.includes(home));

    // With only the SwiftPM build path present, sanitize then scan passes.
    await writeFile(executable, Buffer.concat([Buffer.from([0x02, 0x1f, 0xd6]), Buffer.from(`${bundlePath}\0`)]));
    assert.equal(neutralize(executable, [home]).status, 0);
    const clean = scanApp();
    assert.equal(clean.status, 0, clean.stderr);

    // A home-rooted .bundle that is NOT a SwiftPM <Package>_<Target> build product
    // is never erased, so a genuine leak disguised as a bundle still fails closed.
    const fakeBundle = `${home}/Documents/Secret.bundle`;
    await writeFile(executable, Buffer.from(`${fakeBundle}\0`));
    assert.equal(neutralize(executable, [home]).status, 0);
    assert.ok((await readFile(executable)).includes(Buffer.from(fakeBundle)), 'non-SwiftPM bundle preserved');
    assert.equal(scanApp().status, 1);

    // Multiple home roots (pw_dir differs from HOME) are each handled.
    const otherRoot = path.join(temp, 'other operator home');
    const otherBundle = `${otherRoot}/work/maviso/maviso/apps/macos/.build/arm64-apple-macosx/debug/MavisoNative_MavisoNative.bundle`;
    await writeFile(executable, Buffer.from(`${otherBundle}\0`));
    assert.equal(neutralize(executable, [home, otherRoot]).status, 0);
    assert.ok(!(await readFile(executable)).includes(Buffer.from(otherBundle)), 'second root build path erased');
  } finally {
    await rm(temp, {recursive: true, force: true});
  }
});
