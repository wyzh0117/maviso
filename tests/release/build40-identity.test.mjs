import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

/**
 * Guards the Build40 identity tooling itself.
 *
 * These are static checks on purpose: the checker is an operator tool that needs real App/ZIP
 * bytes, so it cannot run inside the unit suite. What must never regress is the shape of the
 * guarantees it offers - the drift that once let a build note record the previous build's ZIP
 * hash, plus the earlier-build laundering rule this build depends on.
 */
const checker = () => readFileSync('scripts/build40-identity-check.mjs', 'utf8');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const CURRENT_CANDIDATE = 'artifacts/candidate-build40-20261202-final-r4';

function runChecker(args) {
  const result = spawnSync(process.execPath, ['scripts/build40-identity-check.mjs', '--json', ...args], {
    cwd: process.cwd(), encoding: 'utf8',
  });
  let json;
  try { json = JSON.parse(result.stdout); } catch { json = { checks: [], failures: [], ok: false }; }
  return {status: result.status, json, stdout: result.stdout, stderr: result.stderr};
}

/** Minimal historical freeze fixture: fake App/ZIP bytes plus a self-consistent manifest. */
function historicalFixture({withBytes = true} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'maviso-identity-'));
  const commit = 'a'.repeat(40), tree = 'b'.repeat(40);
  const app = Buffer.from('MAVISO-HISTORICAL-APP-BYTES\n');
  const zip = Buffer.from('MAVISO-HISTORICAL-ZIP-BYTES\n');
  const snapshotDigest = createHash('sha256').update('MAVISO-SOURCE-SNAPSHOT\n1\n' + commit + '\n', 'ascii').digest('hex');
  if (withBytes) {
    mkdirSync(join(dir, 'Maviso.app', 'Contents', 'MacOS'), {recursive: true});
    writeFileSync(join(dir, 'Maviso.app', 'Contents', 'MacOS', 'Maviso'), app);
    writeFileSync(join(dir, 'Maviso-macos26-arm64.zip'), zip);
  }
  writeFileSync(join(dir, 'source-snapshot.json'), JSON.stringify({schemaVersion: 1, sourceCommit: commit, files: []}) + '\n');
  writeFileSync(join(dir, 'CANDIDATE.json'), JSON.stringify({
    candidate: {
      appPath: 'Maviso.app/Contents/MacOS/Maviso', appSHA256: sha256(app), archiveSHA256: sha256(zip),
      sourceCommit: commit, sourceSnapshotSHA256: snapshotDigest, sourceTree: tree, tag: 'v0.1.5',
    },
    generatedAt: '2026-12-02T00:00:00Z', mode: 'local-frozen-candidate', note: 'historical fixture',
    product: {
      version: '0.1.5', build: '40', proofOnly: false, notarized: false, signature: 'ad-hoc',
      appSHA256: sha256(app), archiveSHA256: sha256(zip), zipAppExecutableSHA256: sha256(app),
    },
    schemaVersion: 1, sourceFileCount: 0, verificationState: 'NOT_YET_REAL_APP_VERIFIED',
  }) + '\n');
  return {dir, cleanup: () => rmSync(dir, {recursive: true, force: true})};
}

test('Build40 identity checker verifies bytes rather than trusting prose', () => {
  const text = checker();
  // It must hash the real artifacts and compare against the manifest.
  assert.match(text, /createHash\('sha256'\)/);
  assert.match(text, /bytes match the manifest/);
  assert.match(text, /'App executable'/);
  assert.match(text, /'archive'/);
  assert.match(text, /CANDIDATE\.json/);
  assert.match(text, /source-snapshot\.json/);
  // It must recompute the snapshot digest instead of accepting the recorded one.
  assert.match(text, /MAVISO-SOURCE-SNAPSHOT/);
  assert.match(text, /snapshot digest recomputes to the manifest value/);
  // Git object ids are SHA-1, digests are SHA-256: conflating them rejects a valid manifest.
  assert.match(text, /40-hex git object id/);
  assert.match(text, /64-hex digest/);
  // It must refuse a manifest that overclaims verification.
  assert.match(text, /NOT_YET_REAL_APP_VERIFIED/);
  assert.match(text, /process\.exitCode = failures\.length === 0 \? 0 : 1/);
});

test('Build40 identity is Build40, not a relabelled Build39', () => {
  const text = checker();
  // The candidate directory and the expected product identity both move with the build number.
  assert.match(text, /artifacts\/candidate-build40-/);
  assert.match(text, /build: '40'/);
  assert.doesNotMatch(text, /artifacts\/candidate-build39-/,
    'the Build40 checker must not read the Build39 candidate directory');
  assert.doesNotMatch(text, /build: '39'/,
    'the Build40 checker must not accept a Build39 product');
});

test('Build40 identity tooling defaults to the current refreeze, not the superseded candidate', () => {
  const text = checker();
  // The previous hard-coded 20261201 directory made the documented identity command
  // verify the wrong manifest against the rebuilt App and archive.
  assert.match(text, /CURRENT_CANDIDATE = 'artifacts\/candidate-build40-20261202-final-r4'/,
    'the default must be the current refreeze after the r3 evidence-pointer fix');
  assert.match(text, /'--candidate-dir'/,
    're-verifying a recorded historical freeze must be explicit');
  assert.doesNotMatch(text, /artifacts\/candidate-build40-20261201/,
    'the current tool must not point at the superseded candidate');

  const note = readFileSync('docs/BUILD-Build40.md', 'utf8');
  assert.match(note, /artifacts\/candidate-build40-20261202-final-r4/,
    'the build note must name the current freeze');
  assert.doesNotMatch(note, /artifacts\/candidate-build40-20261201/,
    'the superseded candidate directory must not be presented as the build identity');
});


test('historical --candidate-dir binds retained bytes instead of current dist', () => {
  const fixture = historicalFixture();
  try {
    const result = runChecker(['--candidate-dir', fixture.dir]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(result.json.ok, true);
    assert.ok(result.json.checks.some(check => check.name === 'historical candidate bytes are explicitly bound'));
    assert.equal(result.json.failures.length, 0);
  } finally {
    fixture.cleanup();
  }
});

test('historical --candidate-dir fails closed when no recorded bytes are supplied', () => {
  const fixture = historicalFixture({withBytes: false});
  try {
    const result = runChecker(['--candidate-dir', fixture.dir]);
    assert.notEqual(result.status, 0);
    assert.equal(result.json.ok, false);
    assert.match(JSON.stringify(result.json.failures), /historical candidate bytes are available/);
    assert.doesNotMatch(JSON.stringify(result.json.checks), /App executable bytes match the manifest/,
      'a missing historical freeze must not fall back to hashing the current dist');
  } finally {
    fixture.cleanup();
  }
});

test('historical --candidate-dir refuses current dist bytes and partial --app/--zip pairs', () => {
  const fixture = historicalFixture({withBytes: false});
  try {
    const distPaths = runChecker([
      '--candidate-dir', fixture.dir,
      '--app', 'dist/Maviso.app/Contents/MacOS/Maviso',
      '--zip', 'dist/Maviso-macos26-arm64.zip',
    ]);
    assert.notEqual(distPaths.status, 0);
    assert.match(JSON.stringify(distPaths.json.failures), /historical verification does not use current dist bytes/);

    const partial = runChecker(['--candidate-dir', fixture.dir, '--app', 'dist/Maviso.app/Contents/MacOS/Maviso']);
    assert.notEqual(partial.status, 0);
    assert.match(JSON.stringify(partial.json.failures), /--app and --zip must be provided together/);
  } finally {
    fixture.cleanup();
  }
});

test('default current candidate keeps the 26-check contract', {skip: !existsSync(join(CURRENT_CANDIDATE, 'CANDIDATE.json'))}, () => {
  const result = runChecker([]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(result.json.ok, true);
  assert.equal(result.json.checks.length, 26, 'the default current freeze must keep exactly 26 checks');
  assert.equal(result.json.failures.length, 0);
});

test('Build40 checker refuses to launder earlier-build evidence into Build40 acceptance', () => {
  const text = checker();
  // A line that names Build38/Build39 must not claim Build40 passed, unless it explicitly denies it.
  assert.match(text, /never presents earlier-build evidence as Build40 acceptance/);
  assert.match(text, /Build\\s\*3\[89\]/,
    'the laundering rule must cover both earlier builds, not only Build38');
  assert.match(text, /no generation button was physically clicked/,
    'the checker must require the statement that no generation button was clicked');
  assert.match(text, /zero-call claim backed/,
    'the zero-model-call claim depends on that statement being enforced');
});

test('Build40 checker refuses a note that overstates the controlled Keychain recovery', () => {
  const text = checker();
  // The recovery evidence comes from a controlled in-process backend: the real native queue and
  // the real timeout policy run, but no actual SecItem call ever stalls. A note that presents it
  // as proof of surviving a real Keychain stall would be an overclaim.
  assert.match(text, /controlled != physical/,
    'the checker must distinguish the controlled backend from an actual SecItem stall');
  // Physical screen lock cannot be automated here, so the limitation must be stated.
  assert.match(text, /physical lock not tested/,
    'the checker must require the physical-lock limitation statement');
});

test('Build40 docs must not restate App or ZIP hashes', () => {
  // The checker enforces this at runtime; this keeps the rule visible if the docs are edited
  // without running the tool.
  for (const file of ['docs/BUILD-Build40.md', 'docs/release-notes.md', 'docs/c01-pdf-unsupported-objects.md']) {
    const text = readFileSync(file, 'utf8');
    const hashes = text.match(/\b[0-9a-f]{64}\b/g) ?? [];
    assert.deepEqual(hashes, [], file + ' must reference CANDIDATE.json instead of copying hashes');
  }
});

test('Build40 identity checker is read-only and never launches the App', () => {
  const text = checker();
  assert.doesNotMatch(text, /writeFile|appendFile|rmSync|unlink|mkdir/,
    'the checker must not modify the candidate it verifies');
  assert.doesNotMatch(text, /spawn|execFile|child_process|open -a|NSWorkspace/,
    'the checker must never launch or drive the App');
  assert.doesNotMatch(text, /fetch\(|https?:\/\//, 'the checker must stay offline');
});

test('the build number is bumped at every real definition (Build40), not just the App plist', () => {
  // A build number that only moves in native-build.sh silently produces a ZIP whose identity
  // disagrees with the producer and the shipped-lifecycle gate.
  assert.match(readFileSync('scripts/native-build.sh', 'utf8'), /^APP_BUILD=40$/m);
  assert.match(readFileSync('scripts/local-frozen-candidate.py', 'utf8'), /^BUILD = '40'$/m);
  const gate = readFileSync('apps/macos/Tests/MavisoIntegrationTest/ShippedLifecycleGate.swift', 'utf8');
  assert.match(gate, /CFBundleVersion"\)\s+as\?\s+String == "40"/);
});
