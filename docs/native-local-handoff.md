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
