import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const gate = readFileSync(new URL('../../apps/macos/Tests/MavisoIntegrationTest/DocumentReviewGate.swift', import.meta.url), 'utf8');

test('document review accepts only the exact lifecycle candidate Resources path and retains canonical containment checks', () => {
  assert.match(gate, /isolated-app-launch-20261029-v3-lifecycle-slow-worker\/Maviso-Isolated-Lifecycle\.app\/Contents\/Resources/);
  assert.match(gate, /resourceURL == isolatedV3BundleResources/);
  assert.match(gate, /resourceURL\.resolvingSymlinksInPath\(\)\.standardizedFileURL == resourceURL/);
  assert.match(gate, /runtime\.resolvingSymlinksInPath\(\)\.standardizedFileURL == expectedRuntime/);
  assert.match(gate, /helpers\.resolvingSymlinksInPath\(\)\.standardizedFileURL == expectedHelpers/);
  assert.match(gate, /expectedBundleResources != nil/);
});

test('document review accepts the exact hash-verified relocated product Resources used by CI acceptance', () => {
  assert.match(gate, /dist\/native-acceptance\/Relocated 满视 Workspace\/Maviso\.app\/Contents\/Resources/);
  assert.match(gate, /resourceURL == relocatedResources/);
  assert.match(gate, /expectedBundleResources = relocatedResources/);
  const relocation = readFileSync(new URL('../../scripts/native-relocation-test.sh', import.meta.url), 'utf8');
  assert.ok(relocation.includes('dist/native-acceptance/Relocated 满视 Workspace'),'the allowlisted path stays the exact canonical relocation stage');
});
