import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const gate = readFileSync('apps/macos/Tests/MavisoIntegrationTest/FormalLiveGate.swift', 'utf8');
const sync = readFileSync('apps/macos/Tests/AcceptanceSupport/FormalExportSync.swift', 'utf8');
const syncTests = readFileSync('apps/macos/Tests/MavisoNativeTests/FormalExportSyncTests.swift', 'utf8');
const diagnostics = readFileSync('apps/macos/Tests/MavisoIntegrationTest/RuntimeDiagnostics.swift', 'utf8');

function exportBody() {
  const start = gate.indexOf('func formalExportActual(');
  assert.ok(start >= 0, 'formalExportActual must exist');
  const end = gate.indexOf('func formalGenerate(', start);
  assert.ok(end > start, 'formalGenerate must follow formalExportActual');
  return gate.slice(start, end);
}

test('formal export completion is bound to this request, the format contract and the worker receipt', () => {
  const body = exportBody();
  const baseline = body.indexOf('FormalExportBaseline.capture');
  const observer = body.indexOf('controller.acceptanceResponseObserver');
  const click = body.indexOf("textContent==='导出文件'");
  assert.ok(baseline >= 0, 'the harness must capture an export baseline');
  assert.ok(observer > baseline && observer < click, 'the receipt observer must be installed after the baseline and before the click');
  assert.ok(click > baseline, 'the baseline must be captured before the export click');
  assert.match(body, /FormalExportFormatContract\(format:format\)/);
  assert.match(body, /contract\.validateManifest/);
  assert.match(body, /FormalExportFile\.manifest\(from:entries,requestID:requestID\)/);
  assert.match(body, /FormalExportSync\(approvedDirectory:approved,destinationName:destinationName,requestID:requestID, files:files, baseline:baseline,expectedFileCount:contract\.expectedFileCount\)/);
  assert.match(body, /sync\.recordWorkerReceipt\(requestID:id,response:value\)/);
  assert.match(body, /request\.params\["requestId"\] as\? String,id==requestID/);
  assert.match(body, /if receiptFailure != nil\{return true\}/);
  assert.match(body, /if let receiptFailure\{throw receiptFailure\}/);
  assert.match(body, /defer\{controller\.acceptanceResponseObserver=previousResponseObserver\}/);
  assert.match(body, /sync\.poll\(noticeText:notice\)\.isComplete/);
  assert.match(body, /try await wait\("native export complete",seconds:60\)/);
  assert.match(body, /try sync\.verify\(\)/);
  assert.match(body, /try sync\.confirmAuxiliaryNotice\(\)/);
  assert.match(body, /native-export-hashes-/);
  assert.match(body, /worker receipt: request-scoped success/);
  assert.doesNotMatch(body, /textContent\.includes\('导出'\)/, 'the persistent notice must never be the export completion predicate');
  assert.doesNotMatch(body, /Task\.sleep|pause\(/, 'export completion must not rely on a fixed sleep');
});

test('native picker consent, ownership and hash/style assertions are unchanged', () => {
  const body = exportBody();
  for (const contract of [
    'panel.canChooseDirectories',
    '!panel.canChooseFiles',
    'AcceptancePath.matches($0,approved)',
    'hasSuffix("style-guide.md")',
    'PPTX SHA-256',
    'styleBound',
    'verified.count',
    'contract.expectedFileCount',
  ]) assert.ok(body.includes(contract), 'export must retain: ' + contract);
  assert.doesNotMatch(body, /HostError\.denied\("Export file is not inside approved destination"\)/, 'the unguarded immediate file read must be gone from the harness');
});

test('the reusable sync object requires new-directory, expected-file, stability and worker-success evidence', () => {
  for (const contract of [
    'existingDirectories.contains(destinationName)',
    'destinationExistedBeforeExport',
    '.contentModificationDateKey',
    'lastSignatures[file.relativePath] == signature',
    'SHA256.hash(data: bytes)',
    'resolved.path.hasPrefix(destinationDirectory.path + "/")',
    'public static func manifest(from entries:',
    'pathOutsideDestination',
    'public func recordWorkerReceipt(requestID: String, response: Any?) throws',
    'workerReceiptMissing',
    'workerReceiptMismatch',
  ]) assert.ok(sync.includes(contract), 'sync must implement: ' + contract);
  assert.match(sync, /case newDestinationDirectory = "new_export_directory"/);
  assert.match(sync, /case expectedFileSet = "expected_files"/);
  assert.match(sync, /case fileStability = "file_stability"/);
  assert.match(sync, /case workerReceipt = "worker_receipt"/);
  assert.match(sync, /else if workerReceipt == nil\s*\{\s*completion = \.waiting\(\s*\.workerReceipt\s*\)/);
});

test('the format contract asserts 16/15/15/14 against the manifest and the actual export folder', () => {
  assert.match(sync, /expectedFileCounts: \[String: Int\] = \["pptx": 16, "docx": 15, "pdf": 15, "html": 14\]/);
  assert.match(sync, /public func validateManifest\(_ files: \[FormalExportFile\]\) throws -> \[FormalExportFile\]/);
  assert.match(sync, /category: \.fileCountMismatch/);
  assert.match(sync, /func enumerateActualFilePaths\(\) throws -> \[String\]/);
  assert.match(sync, /actualPaths\.allSatisfy\(expectedPaths\.contains\)/);
  assert.match(sync, /category: \.unexpectedFile/);
  assert.match(sync, /let contractCount = expectedFileCount \?\? files\.count/);
  assert.match(sync, /guard actualPaths\.count == expectedFileCount/);
  for (const negative of ['"pptx", -1', '"docx", 1', '"pdf", -1', '"html", 1']) {
    assert.ok(syncTests.includes(negative), 'missing manifest-count negative case: ' + negative);
  }
  for (const name of ['testVerificationRejectsExtraFilesInTheDestination',
                      'testManifestValidationRejectsTraversalAbsolutePathsDuplicatesAndMalformedHashes',
                      'testFormatContractsRequireExactManifestCounts']) {
    assert.ok(syncTests.includes(name), 'missing count negative test: ' + name);
  }
  assert.ok(syncTests.includes('XCTAssertEqual(verified.map(\\.sha256), files(payloads).map(\\.sha256))'),
            'the SHA-256 assertions must stay');
});

test('a failed auxiliary notice read is unknown/neutral and the baseline fails closed', () => {
  assert.match(sync, /case unknown/);
  assert.match(sync, /guard let rawBaseline = baseline else \{ self = \.unknown; return \}/);
  assert.match(sync, /guard let rawCurrent = current else \{ self = \.unknown; return \}/);
  assert.match(sync, /self = baselineText\.isEmpty \? \.absent : \.unknown/);
  assert.match(sync, /baselineUnreadable/);
  assert.match(sync, /guard isDirectory\.boolValue else \{ throw FormalExportSyncFailure\.baselineUnreadable\(\) \}/);
  assert.doesNotMatch(sync, /let children = try\? manager\.contentsOfDirectory/, 'baseline enumeration errors must not be swallowed');
  assert.ok(syncTests.includes('testAuxiliaryNoticeReadFailureAndEmptyNoticeAreNeutral'));
  assert.ok(syncTests.includes('testUnknownBaselineNoticeStaysNeutralForEveryCurrentValue'),
            'the baseline-nil regression test must exist');
  assert.ok(syncTests.includes('XCTAssertNil(baseline.noticeText'),
            'the baseline-nil test must prove the read stayed nil');
  assert.ok(syncTests.includes('XCTAssertNoThrow(try sync.confirmAuxiliaryNotice())'));
  assert.ok(syncTests.includes('let emptyBaseline = FormalExportBaseline'),
            'nil must remain distinct from a successful empty baseline');
});

test('export-sync failures keep sanitized stage, wait object and missing category diagnostics', () => {
  assert.match(sync, /CustomNSError/);
  assert.match(sync, /public var errorCode: Int/);
  assert.match(sync, /failureCategory/);
  assert.match(sync, /waitObject/);
  assert.match(sync, /timedOut/);
  assert.match(sync, /expectedFileCount/);
  assert.match(sync, /presentFileCount/);
  assert.match(sync, /actualFileCount/);
  const description = sync.slice(sync.indexOf('public var errorDescription'), sync.indexOf('public static var errorDomain'));
  assert.doesNotMatch(description, /\.path|approvedDirectory|destinationDirectory|fileURL/, 'the failure description must not interpolate paths');
  assert.match(gate, /if let export=error as\? FormalExportSyncFailure/);
  assert.match(gate, /result\["category"\]="export_sync_failure"/);
  assert.match(gate, /result\["exportSyncFailure"\]=export\.diagnostic/);
  assert.match(gate, /sanitizedHostReasons/);
  assert.match(gate, /export_manifest_missing/);
  assert.match(gate, /"native export complete"/);
  assert.doesNotMatch(gate, /error\.localizedDescription/, 'raw error descriptions must not enter failure evidence');
});

test('deterministic export-sync regression tests cover the RED scenario, receipt gate, counts and bridge code', () => {
  for (const name of [
    'testStaleNoticeDoesNotCompleteAndTheWaitObservesThisExportsNewFiles',
    'testChangedNoticeMustIdentifyThisExport',
    'testAuxiliaryNoticeReadFailureAndEmptyNoticeAreNeutral',
    'testUnknownBaselineNoticeStaysNeutralForEveryCurrentValue',
    'testStableFilesWaitForThisExportsWorkerReceipt',
    'testWorkerReceiptMustMatchRequestDestinationAndFileCount',
    'testDestinationThatExistedBeforeTheClickIsRejectedInsteadOfReused',
    'testDestinationNameMustBeDerivedFromThisRequest',
    'testTimeoutFailureNamesTheStageWaitObjectAndMissingCategoryWithoutPaths',
    'testVerificationRejectsChangedBytesMissingFilesAndSymlinkEscapes',
    'testVerificationRejectsExtraFilesInTheDestination',
    'testManifestValidationRejectsTraversalAbsolutePathsDuplicatesAndMalformedHashes',
    'testFormatContractsRequireExactManifestCounts',
    'testBaselineCaptureFailsClosedWhenApprovedPathIsNotADirectory',
    'testCustomNSErrorBridgeKeepsANonZeroCodeAndPathFreeStructuredDiagnostic',
  ]) assert.ok(syncTests.includes(name), 'missing regression test: ' + name);
});

test('budget, corrected retry, scope/origin/route and watchdog contracts are unchanged', () => {
  assert.match(gate, /formalAcceptancePolicy\(maximum:17,origin:modelTarget\.origin,pathPrefix:modelTarget\.pathPrefix\)/);
  assert.match(gate, /"scope":"formal-keychain-ui-v1"/);
  assert.match(gate, /formal corrected model retries retained draft/);
  assert.match(gate, /"maximum":17/);
  assert.ok(diagnostics.includes('idleSeconds:Double=600'), 'formal watchdog idle deadline must stay 600s');
  assert.ok(diagnostics.includes('hardCeilingSeconds:Double=7200'), 'formal watchdog hard ceiling must stay 7200s');
  assert.match(sync, /public func poll\(noticeText: String\?\) -> FormalExportCompletion/);
});