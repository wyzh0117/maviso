import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
test('native acceptance evaluation and capture have explicit nonblocking bounds',()=>{
 const main=readFileSync('apps/macos/Tests/MavisoIntegrationTest/main.swift','utf8');
 const launch=readFileSync('apps/macos/Tests/MavisoIntegrationTest/LauncherSmoke.swift','utf8');
 assert.doesNotMatch(main+launch,/\.waitUntilExit\(/);
 assert.match(main,/AcceptanceWait\.value\(seconds:10/);
 assert.match(main,/func waitForProcess/);
 assert.match(main,/kill\(process\.processIdentifier,SIGKILL\)/);
 assert.match(main,/ProcessInfo\.processInfo\.systemUptime<deadline/);
});
test('full native watchdog records only sanitized failure and never captures windows',()=>{
 const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/RuntimeDiagnostics.swift','utf8');
 const full=source.slice(source.indexOf('func startFullAcceptanceWatchdog'));
 assert.match(full,/seconds:Double=720/);
 assert.match(full,/exit\(124\)/);
 assert.doesNotMatch(full,/screencapture|CGWindow|NSApp|Process\(/);
});
