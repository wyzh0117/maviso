# Native local continuation — 2026-10-27

## Boundary and evidence

- **No more GitHub Actions runs are authorized.** The included quota is nearly exhausted. Do not push workflow triggers, rerun jobs, or change billing.
- Last actual full run: `40505532864`, source `9275ec668cafb69957cf6a8ec2f6f324fed97aca`. Complete secret-free baseline passed **46/46**, including genuine DOC/DOCX import, inline table PNG after native editing, original preservation, native save grant, and failed-import preservation. Build, ZIP relocation, shipped launcher and runtime/public-media checks also passed.
- The dependent live phase repeated that baseline successfully, then saved a public model configuration but the UI incorrectly remained dirty. It stopped **before entering a credential or making a model API request**. Temporary Keychain cleanup was true; literal secret scan passed for evidence, source, bundles and ZIP entries.
- Root cause: settings used order-sensitive `JSON.stringify` comparison and retained a local draft instead of the native-normalized save result. The local product fix and React regressions cover reordered/normalized native results, cancelled/failed saves and edits typed during an outstanding save. **This latest settings fix still needs actual macOS verification.** Use the parent-published latest source, not the old candidate's UI.
- Verified evidence is in `artifacts/native-replacement-baseline-green/` and failure evidence in `artifacts/native-replacement-live-failure/` in the cloud workspace. Native screenshot dimensions include the title bar; `1440x900` filenames describe content size (PNG is 1440x932).

## Candidate is not a release

The scan-clean but **unverified** candidate artifact is `12734618644` from run `40505532864`; it expires **2026-10-28 12:46:25 UTC**. Outer artifact SHA-256: `7c551b3011f98c0205b3e007173706fce678c057affacff149bf7d6ddab18c3c`. Use the parent-preserved official download and verify the inner ZIP's accompanying SHA before extraction. Do not describe this old settings-bug candidate as a passed final app. Ad-hoc signed, not notarized.

## Local prerequisites (inspect before changing anything)

Use only the user-authorized local workspace on **macOS 26+ ARM64** with Xcode 26+ and Node 24.22.1. Record the actual outputs:

```sh
sw_vers; uname -m; xcodebuild -version
xcrun --sdk macosx --show-sdk-version; swift --version; node --version
```

Do not install a new OS/Xcode or mutate Accessibility/TCC permissions without separate user authorization. The test harness only checks existing event-post/accessibility authorization; if unavailable, stop automated picker input and report it. Never call the prohibited `NSSavePanel.ok(_:)`, inject grants, or weaken path checks.

## Reuse the verified runtime; rebuild the product

Prefer the parent's pinned runtime archive (fingerprint `aaeced4378d3026b72535532c936be5eeb10947064f184354648df223ea6b1fd`). If only the exact verified candidate archive is present, its **Runtime directory alone** may be copied from a separately extracted copy into the current source tree's `dist/runtime/` after ZIP/hash and code-signature verification. Preserve modes, symlinks, wrapper sidecars and the upstream LibreOffice signature; use `ditto`, not an unmodeled file upload. Do not modify the extracted signed application or re-sign changed resources to hide a failed check. The full build's runtime policy remains mandatory.

In the latest source directory, with no acceptance credential in the environment:

```sh
unset MAVISO_DEEPSEEK_TEST_KEY NATIVE_LIVE_REQUIRED
npm ci
npm test
npm run typecheck
npm run build
swift test --package-path apps/macos --configuration release
CONFIGURATION=release bash scripts/native-integration-test.sh --build-only
NATIVE_INTEGRATION_ARTIFACTS="$PWD/artifacts/local-native-baseline-$(date -u +%Y%m%dT%H%M%SZ)" \
  CONFIGURATION=release bash scripts/native-integration-test.sh --run-only
```

The build-only entrypoint constructs the ZIP, extracts it into a fresh Unicode/space directory, verifies relocation/tool execution/signatures and launches the **actual shipped app executable**. Run-only uses that verified relocated Resources directory. Full packaging refuses missing runtime/worker/workspace; do not substitute proof/preflight output for the product. The default no-key run must not be labelled a live-model pass.

## Remaining acceptance

1. Verify saving the model configuration makes the actual UI clean and enables the native secure credential action. Verify genuinely changed fields stay dirty and cancelled origin-change/save keeps the draft. The key never belongs in a page input, screenshot, source, report, clipboard, command line, or logs.
2. Only if separately authorized and supplied through the approved secret mechanism, run the **already-built** harness's live phase. Never rebuild with a key in the environment. The existing `NATIVE_LIVE_REQUIRED=1` guard, official `https://api.deepseek.com` origin, hard maximum16 actual requests, strict baseline dependency, cleanup and artifact scanner must remain enabled. The GitHub temporary key is being removed; do not retrieve or recreate it. No live result is established yet.
3. Still unverified end-to-end: native secure field→Keychain→worker→official API; four real capabilities; scoped Chat; live discovery; actual Brief with verified image pixels→PPTX/PDF preview→native export and hashes; provider-error retained draft/retry; cancellation and sequential HTTP ledger. Preserve failures honestly rather than bypassing assertions.
4. Check Microsoft Office availability locally. If PowerPoint/Word is installed and opening the generated public files is authorized, inspect actual ordinary output pages and capture evidence. LibreOffice/PDFKit rendering is **not** Microsoft Office compatibility certification. If absent, record unavailable.

The parent owns publishing, final report, release classification and any additional cost authorization. Do not automatically retry paid/live tests or start any new CI.

## 2026-11-10 final local QA and safety checkpoint

- **Candidate, local QA only:** Maviso 0.1.3/build3; main SHA-256 `c332b7424099096ceb4b7fcd93e3a92882dfe5253054d7237769167ecfd95a02`; ZIP SHA-256 `b5c2fb23feb345df7c96e4a412cc9f02e9e7b9ba064211963ca0cb201c06b642`; signed manifest SHA-256 `d44cf9ff3771c8fa847e94ca021a3342957aa6aca2f7d0a5098edf4aa3e36ea9`. The app is ad-hoc signed, not notarized, and has not been published.
- **Direct document flow:** `TARGET-HOMEPATH-CLEAN-DIRECT-REOPEN.json` (SHA-256 `0b3cebaf3623389f8118a2963823f4b4e61fbb3bfcc73edac23a49db8cd75d5c`) records the isolated native edit/import/save/reopen pass. Four relative resources resolve, the saved HTML is 1,956 bytes, and the app made zero provider requests. The earlier HOME+CFFIXED_USER_HOME-only attempt was canceled at the default Documents panel before selecting a file; it did not prove preference isolation.
- **Updater flow:** `UPDATER-HOMEPATH-CLEAN-RESULT.json` (SHA-256 `995fc9f886fbef795ee90e3d5cffa98c384b45e9e9358d843083bd267e96896b`) records a successful normal-menu install of that exact target from a disposable 0.1.2/build2 predecessor, followed by manual rollback and predecessor reopen. A bad-signature candidate was rejected; the synthetic sibling HTML/PNG remained byte-identical and was not opened. `FAULT-STARTUP-FAILURE-RESULT.json` (SHA-256 `c45d985c9c6d76ef97584fef12640fa9dc4a66f8641e6ee776b28b02b6d61996`) records a separate disposable-trust startup-health failure that restored and reopened its 0.1.2/build2 predecessor.
- **Keychain boundary:** synthetic save timed out. The bounded diagnostic (`SYNTHETIC-KEYCHAIN-DIAGNOSTIC-RESULT.json`, SHA-256 `b1f53b0a159fe2687a280ccccf23f8bd29d6f396b0196efd7c2fcce764ae0915`) identified the candidate main thread waiting on macOS login Keychain UI; the exact synthetic item was absent, provider requests were zero, the private profile was cleaned, and no task-owned Maviso process remained. Engineering is evaluating scope; any later async fix must preserve config rollback/reentrancy and normal OS prompts. No source fix is claimed. No real key or paid API was used.
- **Package scan:** 18,950 ZIP entries, 434,077,855 bytes; no current-home/internal-workspace literals, unsafe member paths, ZIP CRC errors, or escaping symlinks. The marker-only match in a bundled LibreOffice dylib remains a known false positive; no complete PEM block was found. The pinned yt-dlp 2026.10.26 runtime remains a separate potential upstream credential-material blocker. Disposable yt-dlp 2026.10.26 arm64 build with the Shahid extractor omitted completed; binary SHA-256 `97454da98fd394b51ec43c7168a13bfb1f3a9cb8459c0f3440a3ddf409cec3b1`, sanitized corresponding-source proof SHA-256 `bfdb583fccec53b665a48066e2a8c2fd6e235c7864b4ff706be6e901cf380cb5`, and boolean-only scans for tested credential patterns were clean. No real public-media smoke, pinned Runtime integration, or release provenance is complete; the existing candidate still uses the original affected pin. Release remains held.
- **Actions cleanup:** owner-only backup manifest `.maviso-acceptance-evidence/20261110-actions-cleanup-backup-01/backup-manifest.json`, SHA-256 `0032cd6115310f770043293572e28019068c70520cc23cff1fe3c40d638e7397`, covers 86 run-log ZIPs and 100 active artifact ZIPs (952,600,190 bytes); all ZIP CRCs and artifact API sizes/SHA-256 digests passed. Only those 86 run IDs were deleted. Live readback confirms 21 unaffected runs and 20 unaffected artifacts remain unchanged.
- **GitHub readback:** repository remains private; main remains `64d381ff6c96999d844d06801a9aa721f5a58217`; three branches, zero tags, zero releases. The old boundary commits `bac093be35ffd86a22338d91882968778936709c` and `edf8bd4fc89455a41a7fb6f56d8c40d2f5c62abe` still resolve and remain ancestors of `codex/a-product-baseline-20261105`; the latter is also the `native-proof` tip. Actions cleanup removed run/artifact links, not the historical Git objects. No branch, tag, release, visibility, or CI setting was changed.
- Restricted audit notes classify two upstream-source credential-material output incidents and one transient internal temp-path output incident; no credential values or path strings are copied into these documents.


## 2026-11-10 current combined-app handoff

Use App source checkpoint `6dc8aaf` as the provenance for the local `0.1.3/build3` candidate (main `9d730915…`, ZIP `d4e251de…`, manifest `4bfc3d15…`, Runtime fingerprint `7e889c6b…`). Strict signatures passed. Keep this candidate identity distinct from subsequent docs and test-only commits.

Latest native evidence: `NATIVE-UI-DOCUMENT-ACCEPTANCE-20261110.json` (SHA-256 `12aa2f8457ac051d50068e098bb6e205fc50b807c63024bc5916d2f5c6fb39b9`) records the document edit, PNG insert, save, and reopen. The exact menu update succeeded with target/Worker/backup/sentinel checks; manual swap restored and reopened exact `0.1.2/2`. The most recent bad-signature package was rejected before helper/swap; the old app, backup, and sentinel stayed unchanged. Final updater receipt: `NATIVE-UPDATER-ACCEPTANCE-20261110.json` (SHA-256 `22aa02b3cff17fd93b7a63ec74f06fdce0f0bf8abb09edea9c7f44f434befed8`); isolated app, Worker, helper, and staging cleanup are confirmed.

Isolation incident: CUA launched an ordinary desktop process without private `CFFIXED_USER_HOME` or argument overrides; main used login HOME and Worker ran outside the synthetic profile. Default unsaved config and recovery-count badge (13) appeared; the badge was not opened. No key input, document open, generation/discovery, or observed Keychain operation occurred; the app exited. This is invalid as an isolation pass and may have read startup metadata. Explicit isolated mode worked in the separate document-acceptance path. Formal credential UI retry (`FORMAL-CREDENTIAL-UI-RETRY-20261110.json`, SHA prefix `0e571558…b2d3`) timed out at the native secure sheet after click; bridge count remained baseline 3 with no credential-update dispatch. Synthetic seed/readback/cleanup passed, `updateCount=0`, Worker/session cleanup completed, and real API requests were zero; shipped-App secure save/readback remains unverified.

### 2026-11-10 final serial test readback

Engineering’s isolated serial suite on the copied signed candidate completed in 142s: 456 total, 444 passed, 3 failed, 9 skipped. Remaining failures: HLS missing-fragment request absent at 60.3s; authenticated proxy/private-segment media tool timed out at 62.0s; Worker-descendant SIGTERM child-start marker missed at 5.1s. The two test-only assertion fixes passed 6/6. Focused clean-Runtime HLS retry passed 3/3 after warm-up (actual 404/recovery), the proxy/private-segment case passed in an earlier serial run (93.5s), and focused isolated SIGTERM passed 2/2. Full-run timing cause is unconfirmed; no production timeout was changed and no further full retry is planned. The full suite is not green.
