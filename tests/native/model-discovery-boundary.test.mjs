import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const root = new URL('../../apps/macos/Sources/MavisoNative/', import.meta.url);
const policy = readFileSync(new URL('BridgePolicy.swift', root), 'utf8');
const host = readFileSync(new URL('NativeHostServices.swift', root), 'utf8');
const vault = readFileSync(new URL('KeychainVault.swift', root), 'utf8');
const memoryVault = readFileSync(new URL('../../apps/macos/Tests/AcceptanceSupport/SessionMemoryCredentialStore.swift', import.meta.url), 'utf8');
const integrationHarness = readFileSync(new URL('../../apps/macos/Tests/MavisoIntegrationTest/main.swift', import.meta.url), 'utf8');
const integrationDirectory = new URL('../../apps/macos/Tests/MavisoIntegrationTest/', import.meta.url);
const integrationSources = readdirSync(integrationDirectory).filter(file => file.endsWith('.swift')).map(file => readFileSync(new URL(file, integrationDirectory), 'utf8')).join('\n');
const productMain = readFileSync(new URL('../../apps/macos/Sources/MavisoApp/main.swift', import.meta.url), 'utf8');
const windowController = readFileSync(new URL('WorkspaceWindowController.swift', root), 'utf8');
const productionBuildScript = readFileSync(new URL('../../scripts/native-build.sh', import.meta.url), 'utf8');
const integrationBuildScript = readFileSync(new URL('../../scripts/native-integration-test.sh', import.meta.url), 'utf8');
const relocationScript = readFileSync(new URL('../../scripts/native-relocation-test.sh', import.meta.url), 'utf8');
const harnessPathPolicy = readFileSync(new URL('../../scripts/native-harness-path.sh', import.meta.url), 'utf8');
const workspace = readFileSync(new URL('../../apps/workspace/src/Workspace.tsx', import.meta.url), 'utf8');
const workerConnection = readFileSync(new URL('WorkerConnection.swift', root), 'utf8');
const workerService = readFileSync(new URL('../../workers/tasks/src/service.ts', import.meta.url), 'utf8');

test('renderer can request native draft discovery but cannot call the credentialed worker catalog RPC', () => {
  const allowed = policy.match(/public static let allowed: Set<String> = \[(.*?)\]/s)?.[1] ?? '';
  assert.match(allowed, /"models\.discoverDraft"/);
  assert.match(allowed, /"models\.discardDraft"/);
  assert.doesNotMatch(allowed, /"models\.catalog"/);
});

test('native host owns secure first-use key entry, worker catalog call, pending lease and save/discard boundaries', () => {
  assert.match(host, /case "models\.discoverDraft"/);
  assert.match(host, /NativeDialogs\.alert[\s\S]{0,900}secure:true/);
  assert.match(host, /worker\.request\("models\.catalog"/);
  assert.match(host, /worker\.request\("models\.catalog\.cancel"/);
  assert.match(host, /"draftToken":draftToken/);
  assert.match(host, /pendingModelCredentials/);
  assert.match(host, /activeModelDrafts/);
  assert.match(host, /cancelledModelDrafts/);
  assert.match(host, /pending\.draftToken != draftToken/);
  assert.match(host, /"manualFallbackAllowed":manualFallback && credentialReady/);
  assert.match(host, /guard existingEndpointMatches,let storedSecret=try await vault\.read/);
  assert.match(host, /secret=try await credentialOperations\.perform\{[\s\S]*?saved\["baseURL"\] as\? String==baseURL,saved\["credentialOrigin"\] as\? String==origin[\s\S]*?return try await vault\.read/,
    'saved credentials are reread inside the serialized vault boundary after endpoint revalidation');
  assert.match(host, /guard activeModelDrafts\[id\]==draftToken,cancelledModelDrafts\[draftToken\]==nil/);
  assert.match(host, /case "models\.discardDraft"/);
  assert.match(host, /persistCredentialThenConfiguration\(pending\.secret/);
  assert.match(host, /try await vault\.set\(secret,connectionID:connectionID,origin:origin\)/,
    'the saved draft credential is persisted inside the rollback transaction');
  assert.match(host, /cancelModelDraft\(id:id,token:draftToken\)/, 'save failure and cancellation clear the native pending credential');
  assert.match(workerConnection, /status:error\["httpStatus"\] as\? Int/, 'worker keeps only the safe HTTP classification for native fallback decisions');
  assert.match(workerService, /case'models\.catalog\.cancel'/);
  assert.match(workerService, /listModels\(controller\.signal\)/, 'canceling a draft aborts the actual provider fetch signal');
});

test('hidden Workspace settings explicitly ends the still-mounted Home draft lease', () => {
  assert.match(workspace, /ModelHomeSetup models=\{models\}[^>]*active=\{!settings\}/);
  assert.match(workspace, /ModelSettings models=\{models\}[^>]*active=\{settings\}/);
});
test('production keeps Keychain defaults while the internal memory-store seam is testable only in the isolated harness',()=>{
 assert.match(vault,/public protocol ModelCredentialStore/);
 assert.match(vault,/public final class KeychainVault:ModelCredentialStore/);
 assert.match(host,/public convenience init\([\s\S]*internalCredentialStore:KeychainVault\(service:credentialService\)/);
 assert.match(host,/^ {4}convenience init\(applicationRoot:[^\n]*credentialStore:any ModelCredentialStore/m,'credential injection is internal, not public');
 assert.doesNotMatch(host,/@_spi\(TestSupport\)|public convenience init\([^\n]*credentialStore:any ModelCredentialStore/);
 assert.match(integrationSources,/^@testable import MavisoNative$/m);
 assert.doesNotMatch(integrationSources,/@_spi\(TestSupport\)/);
 assert.match(integrationHarness,/credentialStore:sessionCredentialStore/);
 assert.match(host,/private init\([\s\S]*internalCredentialStore:any ModelCredentialStore/);
 assert.match(productMain,/WorkspaceWindowController\(acceptanceSession:isolatedSession,themePreferences:isolatedSession == nil \? StandardThemePreferences\(\):VolatileThemePreferences\(\)\)/);
 assert.match(windowController,/themePreferences:any ThemePreferenceStore=StandardThemePreferences\(\)/,'the production default remains standard UserDefaults-backed preferences');
 assert.match(windowController,/else\{service=try NativeHostServices\(applicationRoot:applicationRoot,resourceRoot:serviceResources\)\}/,'the no-session product path keeps its Keychain-backed host defaults');
 assert.match(productMain,/isolatedSession == nil \? StandardThemePreferences\(\):VolatileThemePreferences\(\)/);
 assert.doesNotMatch(productMain+windowController,/credentialStore:sessionCredentialStore|acceptancePolicy/,'the shipped app does not inject the harness store or test policy');
 const productBuildCommands=productionBuildScript.split('\n').filter(line=>line.includes('swift build'));
 assert.ok(productBuildCommands.some(line=>line.includes('--product \"$PRODUCT\"')));
 assert.ok(productBuildCommands.every(line=>!line.includes('-Xswiftc')&&!line.includes('MavisoIntegrationTest')));
 const harnessCommands=integrationBuildScript.replace(/\\\n/g,' ').split('\n');
 const harnessBuild=harnessCommands.find(line=>line.includes('swift build')&&line.includes('--product MavisoIntegrationTest')&&!line.includes('--show-bin-path'));
 assert.ok(harnessBuild?.includes('--scratch-path \"$HARNESS_SCRATCH\"'));
 assert.ok(harnessBuild?.includes('-Xswiftc -enable-testing'));
 assert.ok(integrationBuildScript.includes('BUILD_OUT=\"${NATIVE_INTEGRATION_BUILD_ARTIFACTS:-$ROOT/artifacts/native-integration}\"'),'the harness trust root defaults to the canonical build-artifacts directory');
 assert.ok(integrationBuildScript.includes('HARNESS_SCRATCH=\"$BUILD_OUT/swiftpm-harness\"'),'the isolated harness scratch stays under the build-artifacts root, not the results root');
 assert.ok(integrationBuildScript.includes('require_trusted_native_harness \"$BUILD_OUT\" \"$BIN\"'),'run-only verifies the recorded harness against the build-artifacts root even when results go elsewhere');
 assert.ok(relocationScript.includes('require_trusted_native_harness \"$OUT\" \"$BIN\"'));
 assert.match(harnessPathPolicy,/out\/Products\/Debug\/MavisoIntegrationTest/);
 assert.match(harnessPathPolicy,/out\/Products\/Release\/MavisoIntegrationTest/);
 assert.match(memoryVault,/no file, Keychain, or/);
 assert.doesNotMatch(memoryVault,/FileManager|SecItem|write\(to:/);
});
