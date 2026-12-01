import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

/**
 * Location-independent static contract for the formal acceptance clipboard fix.
 *
 * The behavioural proof lives in MavisoNativeTests/PasteboardSnapshotTests.swift; this file
 * keeps the harness wiring honest if someone later edits LiveModelGate.swift without the
 * helper, drops the restore, or widens the obscure click/focus path.
 */
test('formal clipboard snapshot deep-copies items and always restores them', () => {
  const gate = readFileSync('apps/macos/Tests/MavisoIntegrationTest/LiveModelGate.swift', 'utf8');
  const support = readFileSync('apps/macos/Tests/AcceptanceSupport/PasteboardSnapshot.swift', 'utf8');

  const snapshot = gate.indexOf('snapshotPasteboardItems(pasteboard)');
  const clear = gate.indexOf('pasteboard.clearContents()');
  assert.ok(snapshot >= 0, 'LiveModelGate must snapshot through the deep-copy helper');
  assert.ok(clear > snapshot, 'the snapshot must be taken before clearContents() destroys it');
  assert.match(gate, /defer\{[^}]*restorePasteboard\(pasteboard,items:previous\)/,
    'the clipboard must be restored from the deep copy, not left cleared');
  assert.doesNotMatch(gate, /writeObjects\(previous\)/,
    'the old generation items must never be written back');
  assert.doesNotMatch(gate, /previous\s*=\s*pasteboard\.pasteboardItems/,
    'keeping the pasteboard item instances is the bug this fix removes');
  assert.doesNotMatch(gate, /pasteboard\.writeObjects\(pasteboard\.pasteboardItems/);

  // The assertions that made the stall confusing must stay in place.
  assert.match(gate, /clickNativeOnlyElement\(target\)/);
  assert.match(gate, /public input focus acquired/);
  assert.match(gate, /public input value committed/);

  // The helper itself must copy every readable type into a fresh NSPasteboardItem.
  assert.match(support, /let copy=NSPasteboardItem\(\)/);
  assert.match(support, /for type in item\.types/);
  assert.match(support, /if let data=item\.data\(forType:type\)/);
  assert.match(support, /copy\.setData\(data,forType:type\)/);
  assert.doesNotMatch(support, /Array\(pasteboard\.pasteboardItems/,
    'returning the live instances is exactly the crash');
});

test('formal-only acceptance arms a global watchdog that cannot be blocked by the main queue', () => {
  const diagnostics = readFileSync('apps/macos/Tests/MavisoIntegrationTest/RuntimeDiagnostics.swift', 'utf8');
  const formal = readFileSync('apps/macos/Tests/MavisoIntegrationTest/FormalLiveGate.swift', 'utf8');
  const watchdog = diagnostics.slice(diagnostics.indexOf('func startFormalOnlyWatchdog'));
  assert.ok(watchdog.length > 0, 'a formal-only watchdog must exist');
  assert.match(watchdog, /DispatchQueue\.global\(/);
  assert.match(watchdog, /asyncAfter\(deadline:\.now\(\)\+/);
  assert.match(watchdog, /watchdog-results\.json/);
  assert.match(watchdog, /exit\(124\)/);
  assert.doesNotMatch(watchdog, /MainActor|DispatchQueue\.main|NSApp|screencapture|CGWindow/,
    'the watchdog must not depend on the stalled main actor/main queue and must not capture windows');
  assert.match(formal, /func runFormalOnly\(secret:String\)async\{\s*startFormalOnlyWatchdog\(output:output\)/,
    'runFormalOnly must arm the watchdog before its first await');
  // The deadline is a last resort, not the normal success path: the result still exits explicitly.
  assert.match(formal, /exit\(allPassed \? 0:1\)/);
});
