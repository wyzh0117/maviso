import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

/**
 * Guards the Build38 identity tooling itself.
 *
 * These are static checks on purpose: the checker is an operator tool that needs real App/ZIP
 * bytes, so it cannot run inside the unit suite. What must never regress is the shape of the
 * guarantees it offers - the exact drift that once let docs/BUILD-Build38.md record the previous
 * build's ZIP hash.
 */
const checker = () => readFileSync('scripts/build38-identity-check.mjs', 'utf8');

test('Build38 identity checker verifies bytes rather than trusting prose', () => {
  const text = checker();
  // It must hash the real artifacts and compare against the manifest.
  assert.match(text, /createHash\('sha256'\)/);
  // The label is composed at runtime, so assert the shared suffix and both subjects.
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

test('Build38 docs must not restate App or ZIP hashes', () => {
  // The checker enforces this at runtime; this keeps the rule visible if the docs are edited
  // without running the tool. Only the three documents that describe the candidate matter.
  for (const file of ['docs/BUILD-Build38.md', 'docs/release-notes.md', 'docs/c01-pdf-unsupported-objects.md']) {
    const text = readFileSync(file, 'utf8');
    const hashes = text.match(/\b[0-9a-f]{64}\b/g) ?? [];
    assert.deepEqual(hashes, [], file + ' must reference CANDIDATE.json instead of copying hashes');
  }
});

test('Build38 identity checker is read-only and never launches the App', () => {
  const text = checker();
  assert.doesNotMatch(text, /writeFile|appendFile|rmSync|unlink|mkdir/,
    'the checker must not modify the candidate it verifies');
  assert.doesNotMatch(text, /spawn|execFile|child_process|open -a|NSWorkspace/,
    'the checker must never launch or drive the App');
  assert.doesNotMatch(text, /fetch\(|https?:\/\//, 'the checker must stay offline');
});
