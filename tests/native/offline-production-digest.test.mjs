import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

/**
 * The staged offline worker only proves `productionDigestVerified=true` when the digest
 * actually reaches its process environment. WorkerConnection builds the child environment
 * explicitly instead of inheriting the harness environment, so exporting the variable only
 * at the shell is not enough: the formal gate has to forward it for --formal-offline runs.
 */
test('formal-offline forwards the staged production worker digest into the worker environment', () => {
  const gate = readFileSync('apps/macos/Tests/MavisoIntegrationTest/FormalLiveGate.swift', 'utf8');
  const forward = gate.indexOf('if arguments.contains("--formal-offline"),let digest=ProcessInfo.processInfo.environment["MAVISO_OFFLINE_PRODUCTION_SHA256"]');
  const assign = gate.indexOf('workerEnvironment["MAVISO_OFFLINE_PRODUCTION_SHA256"]=digest');
  assert.ok(forward >= 0, 'the formal gate must read the digest for offline runs');
  assert.ok(assign > forward, 'the digest must be forwarded after the offline-only guard');
  assert.match(gate, /digest\.range\(of:"\^\[0-9a-f\]\{64\}\$",options:\.regularExpression\)/,
    'only a well-formed 64-hex digest may enter the worker environment');
  assert.match(gate, /workerEnvironment:workerEnvironment/,
    'the worker must receive the constructed environment, not a literal that drops the digest');
});
