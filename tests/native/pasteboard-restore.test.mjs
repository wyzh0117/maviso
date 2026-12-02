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

test('the formal-only watchdog is an idle deadline, not a whole-run budget', () => {
  const diagnostics = readFileSync('apps/macos/Tests/MavisoIntegrationTest/RuntimeDiagnostics.swift', 'utf8');
  const main = readFileSync('apps/macos/Tests/MavisoIntegrationTest/main.swift', 'utf8');
  const formalStart = diagnostics.indexOf('func startFormalOnlyWatchdog');
  const watchdog = diagnostics.slice(formalStart, diagnostics.indexOf('func startFullAcceptanceWatchdog', formalStart));

  // A fixed cumulative deadline aborted a healthy 11-request run at 720 s, before its
  // remaining permitted work could finish. Progress must therefore refresh the deadline.
  assert.match(watchdog, /idleSeconds:Double=600/, 'the idle deadline must be explicit');
  assert.match(watchdog, /hardCeilingSeconds:Double=7200/, 'a finite absolute ceiling must remain');
  assert.doesNotMatch(watchdog, /asyncAfter\(deadline:\.now\(\)\+seconds\)/,
    'the old single fixed timer is what killed a legitimate run');
  assert.match(diagnostics, /func progress\(\)/, 'the flow needs a progress entry point');
  assert.match(main, /func mark\(_ stage:String\)\{[^}]*FormalOnlyWatchdog\.shared\.progress\(\)/,
    'every recorded native stage must report progress');
  assert.match(diagnostics, /reason .*idle deadline|no progress within the idle deadline/,
    'a stalled stage must still produce a distinct sanitized diagnostic');
});

test('an interrupted credential-bearing run reports cleanup honestly', () => {
  const script = readFileSync('scripts/native-integration-test.sh', 'utf8');
  assert.match(script, /interrupted_but_cleaned/,
    'a watchdog-interrupted run with confirmed Keychain absence must not be reported as failed');
  assert.match(script, /recovered=recovery_state in \{'confirmed_absent','recovered_and_absent'\}/);
  assert.match(script, /session_removed=not session\.exists\(\)/);
  assert.match(script, /failed\\n' > "\$OUT\/session-credential-cleanup\.txt";status=1/,
    'a genuinely uncleaned run must still fail');
  assert.match(script, /failed_but_cleaned/,
    'a failed acceptance with confirmed cleanup must have its own verdict');
  assert.match(script, /run_status=result\.get\('status'\)/,
    'the verdict must branch on the final result status, not only the live gate');
  assert.match(script, /if run_status=='passed'[\s\S]*gate\.get\('status'\)=='passed' and cleanup_ok/,
    'cleared requires both a passed result and a passed live gate');
  assert.match(script, /elif run_status=='failed'[\s\S]*failed_but_cleaned/,
    'a failed result may report cleanup only as failed_but_cleaned');
  assert.match(script, /failed_but_cleaned\)printf[^\n]*status=1/,
    'failed_but_cleaned must force a nonzero launcher status');
  assert.match(script, /keychain-cleanup\.txt'\)\)=='true'/,
    'formal cleared/failed_but_cleaned evidence must include a plain keychain-cleanup marker');
  assert.match(script, /gate\.get\('workerStopped'\) is True and result\.get\('ownedWorkerStopped'\) is True/,
    'both worker-stop records are required before cleanup can be claimed');
  assert.match(script, /def plain_text\(path\):[\s\S]*path\.is_symlink\(\)/,
    'recovery and cleanup markers must not be followed through symlinks');
  assert.match(script, /recovery_state=plain_text\(recovery\)/,
    'the recovery marker must be read only through the plain-text guard');

  // A watchdog exit(124) bypasses the in-process removal of the temporary public config, so
  // the interrupted path must remove it itself -- otherwise interrupted_but_cleaned could
  // never be reached and a real cleanup would still be reported as failed.
  assert.match(script, /rm -rf -- "\$OUT\/private-test-session"/,
    'the interrupted path must remove the temporary public config it did not get to remove');
  assert.match(script, /\[\[ -L "\$OUT\/private-test-session" \|\| ! -d "\$OUT\/private-test-session" \]\]/,
    'a symlinked or non-directory session root must never be deleted recursively');
});

test('the idle deadline stays clear of the longest legitimate generation wait', () => {
  const diagnostics = readFileSync('apps/macos/Tests/MavisoIntegrationTest/RuntimeDiagnostics.swift', 'utf8');
  const gate = readFileSync('apps/macos/Tests/MavisoIntegrationTest/FormalLiveGate.swift', 'utf8');
  const idle = Number(/idleSeconds:Double=(\d+)/.exec(diagnostics)?.[1]);
  const ceiling = Number(/hardCeilingSeconds:Double=(\d+)/.exec(diagnostics)?.[1]);
  const generationWait = Number(/terminalSeconds:kind=="generate" \? (\d+)/.exec(gate)?.[1]);

  assert.ok(Number.isFinite(idle) && Number.isFinite(generationWait),
    'both the idle deadline and the generation wait must stay machine-readable');
  assert.ok(idle > generationWait,
    'a single generation job must be allowed to finish before the idle deadline can fire');
  assert.ok(idle - generationWait >= 120,
    'keep a real margin over the longest legitimate silent interval');
  assert.ok(ceiling > idle && ceiling >= 4 * 1200,
    'the absolute ceiling must be a finite, generously sized bound, not a second idle timer');
});
