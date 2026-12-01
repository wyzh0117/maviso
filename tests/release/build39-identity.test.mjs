import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

/**
 * Guards the Build39 identity tooling itself.
 *
 * These are static checks on purpose: the checker is an operator tool that needs real App/ZIP
 * bytes, so it cannot run inside the unit suite. What must never regress is the shape of the
 * guarantees it offers - the drift that once let a build note record the previous build's ZIP
 * hash, plus the Build38/Build39 laundering rule this build depends on.
 */
const checker = () => readFileSync('scripts/build39-identity-check.mjs', 'utf8');

test('Build39 identity checker verifies bytes rather than trusting prose', () => {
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

test('Build39 identity is Build39, not a relabelled Build38', () => {
  const text = checker();
  // The candidate directory and the expected product identity both move with the build number.
  assert.match(text, /artifacts\/candidate-build39-/);
  assert.match(text, /build: '39'/);
  assert.doesNotMatch(text, /artifacts\/candidate-build38-/,
    'the Build39 checker must not read the Build38 candidate directory');
  assert.doesNotMatch(text, /build: '38'/,
    'the Build39 checker must not accept a Build38 product');
});

test('Build39 checker refuses to launder Build38 evidence into Build39 acceptance', () => {
  const text = checker();
  // A sentence that names both builds must not claim Build39 passed, unless it explicitly denies it.
  assert.match(text, /never presents Build38 evidence as Build39 acceptance/);
  assert.match(text, /readback-only|不物理点击/,
    'the checker must require the readback-only statement for the guard evidence');
});

test('Build39 docs must not restate App or ZIP hashes', () => {
  // The checker enforces this at runtime; this keeps the rule visible if the docs are edited
  // without running the tool.
  for (const file of ['docs/BUILD-Build39.md', 'docs/release-notes.md', 'docs/c01-pdf-unsupported-objects.md']) {
    const text = readFileSync(file, 'utf8');
    const hashes = text.match(/\b[0-9a-f]{64}\b/g) ?? [];
    assert.deepEqual(hashes, [], file + ' must reference CANDIDATE.json instead of copying hashes');
  }
});

test('Build39 identity checker is read-only and never launches the App', () => {
  const text = checker();
  assert.doesNotMatch(text, /writeFile|appendFile|rmSync|unlink|mkdir/,
    'the checker must not modify the candidate it verifies');
  assert.doesNotMatch(text, /spawn|execFile|child_process|open -a|NSWorkspace/,
    'the checker must never launch or drive the App');
  assert.doesNotMatch(text, /fetch\(|https?:\/\//, 'the checker must stay offline');
});

test('the build number is bumped at every real definition, not just the App plist', () => {
  // A build number that only moves in native-build.sh silently produces a ZIP whose identity
  // disagrees with the producer and the shipped-lifecycle gate.
  assert.match(readFileSync('scripts/native-build.sh', 'utf8'), /^APP_BUILD=39$/m);
  assert.match(readFileSync('scripts/local-frozen-candidate.py', 'utf8'), /^BUILD = '39'$/m);
  const gate = readFileSync('apps/macos/Tests/MavisoIntegrationTest/ShippedLifecycleGate.swift', 'utf8');
  assert.match(gate, /CFBundleVersion"\)\s+as\?\s+String == "39"/);
});
