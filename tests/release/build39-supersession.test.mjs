import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

/**
 * Guards the Build39 identity tooling against silent drift after Build40 superseded it.
 *
 * scripts/build39-identity-check.mjs is kept as the recorded tool of the Build39 candidate, but
 * the product on disk and the build number now belong to Build40. These checks make the
 * supersession explicit instead of leaving a stale checker that would happily "verify" Build40
 * bytes against a Build39 manifest.
 */
test('the Build39 checker is retained as history and is not the current build tool', () => {
  const retired = readFileSync('scripts/build39-identity-check.mjs', 'utf8');
  // It still describes Build39: if it were quietly retargeted, the history would be rewritten.
  assert.match(retired, /artifacts\/candidate-build39-/);
  assert.match(retired, /build: '39'/);
  // And the live definitions must NOT still be pointing at Build39.
  assert.doesNotMatch(readFileSync('scripts/native-build.sh', 'utf8'), /^APP_BUILD=39$/m,
    'native-build.sh must carry the current build number, not the superseded one');
  assert.doesNotMatch(readFileSync('scripts/local-frozen-candidate.py', 'utf8'), /^BUILD = '39'$/m,
    'the frozen-candidate producer must carry the current build number');
});

test('the superseded Build39 note still exists but is not reused as the current note', () => {
  // Keeping the Build39 note is deliberate: earlier evidence must stay citable. Reusing it as the
  // Build40 note is what would launder old results, and that is what this asserts against.
  const retired = readFileSync('docs/BUILD-Build39.md', 'utf8');
  assert.match(retired, /Build 39/);
  const current = readFileSync('docs/BUILD-Build40.md', 'utf8');
  assert.notEqual(retired, current);
  assert.doesNotMatch(current, /^# Build 39/m, 'the Build40 note must not be a Build39 heading');
});
