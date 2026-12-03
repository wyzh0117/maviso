# Maviso 0.1.5 · Build 40

Maviso 0.1.5 is a private macOS 26+ / arm64 release for document organization, source research, media handling and four-format document generation. The repository remains private. The application is ad-hoc signed and is not notarized.

## Included

- Native AppKit/WKWebView workspace with document import, rich-text editing, section management, source adoption, media replacement, save and reopen.
- Bundled Node worker, LibreOffice, FFmpeg/FFprobe and yt-dlp runtime; the packaged application does not require a separate npm installation.
- OpenAI-compatible Qwen support, including `qwen3.8-flash`, model discovery, chat, search/fetch and structured generation. Credentials are stored in a scoped Keychain item and are not written to documents, public model settings, logs or exports.
- PPTX, DOCX, PDF and HTML generation with editable Office structures, local resources, visible provenance and PPTX style-guide SHA-256 binding.
- Trusted native media clicks, complete-decode verification, trim persistence and honest fallback for unverified online media.
- Generation cancellation and late-result isolation, stale-write protection, checkpoint recovery, shipped-process lifecycle checks and scoped temporary Keychain recovery.

## What changed in Build 40

Build 40 keeps version `0.1.5` and changes only how the native app survives a Keychain call that never returns. It is a candidate, not a released build.

- A watchdog timeout is now described as a timeout. The previous message told the user to unlock the Mac, but a locked screen is only one way Security can stall. A read reports that it was abandoned without a result; a write reports that its result is **unconfirmed**, because an abandoned `SecItemUpdate` cannot be cancelled and may still land.
- An abandoned operation retires the queue generation it occupied, so the next operation runs on a fresh serial queue instead of waiting behind a call that may never return.
- **Work still queued on an abandoned generation never starts.** Draining it would put the retired queue back inside Security after newer operations already ran, where an older queued `SecItemUpdate` could land last and silently republish an older secret.
- Concurrency is bounded rather than unbounded: past the abandoned-call budget a new request fails immediately instead of opening another thread that can block. A write is additionally refused while an abandoned write is unresolved, since only writes overwrite a value; reads stay available.
- A late result from an abandoned call is dropped, never resumed into the caller, so it cannot resolve or overwrite a newer value.
- `tasks.start` checks credential presence first, so a stalled Security call becomes a fast, credential-free refusal and the task is never dispatched to the local task process. `models.list` degrades a timed-out status to `unknown` instead of failing the whole listing, and returns to the real state once Security answers again.

## What changed in Build 39

Build 39 keeps version `0.1.5` and changes only the readiness rule of the generation entry points. It is a candidate, not a released build.

- The native title bar's 生成成品 and the brief pane's 生成预览 now consult one shared rule, `briefProblem` in `packages/contracts/src/index.ts`, instead of the header copying the pane's conditions. A brief with an empty takeaway, an out-of-range page count, a malformed accent colour or an out-of-range PPTX duration no longer leaves a header button that the pane would refuse.
- The rule is evaluated against the effective brief, so the PPTX-only duration cannot disable DOCX, PDF or HTML. Choosing PPTX again re-applies the same stored value.
- The native `primary` action is gated as well, so a stale header action cannot start a task. Saving an organized draft is unaffected.
- This is a guard on the entry point, not a replacement for validation: the worker still rejects the same briefs independently.

## What changed in Build 38

Build 38 keeps version `0.1.5` and changed only the document-import fidelity of PDFs. It remains a candidate, not a released build; its verification state did not carry over to Build 39 or Build 40.

- PDF imports now report **each** embedded attachment (`pdf_embedded_attachment`) and visible annotation (`pdf_unsupported_annotation`) as its own `kind:'object'` review placeholder with the same `待核对 … <a>查看原文件</a>（PDF:page:N/obj:M）` grammar the DOCX path already used, plus a matching `ImportIssue` carrying `severity:'review'`, `originalPath`, `sourceLocator` and `blockId`. Previously these objects disappeared behind a single document-level `pdf_text_layer_only` notice.
- Payload isolation: an embedded file whose own bytes contain `endobj`/`N 0 obj` text is no longer parsed as part of the document object graph, so it can neither inject a phantom `/Widget` notice nor shadow a real object of the same number.
- Encrypted PDFs and legal `/ObjStm` containers declaring `/DecodeParms` with a predictor are recorded as a conservative unreadable limit instead of being reported as structurally damaged.
- The structural scan is linear in file size; the previous version rescanned to end-of-file per object.
- Clean PDFs are unchanged: `coverage` stays `{pages,textPages}` and no new notice appears.

Scope limits that remain: the scan does not decode content streams, extract or execute attachment bytes, OCR, re-render or repair the original. Annotations whose subtypes are outside the fixed table stay covered only by the general `pdf_text_layer_only` notice, and objects reachable only from an undecryptable or predictor-encoded container are not enumerated.

## Verification

**Verification status: not accepted.** This build is a local frozen candidate, not a GitHub Actions CI acceptance or release artifact, and `githubCiVerified` remains false. The ZIP must not be described as CI-verified.

For the current r13 candidate, the pointer commit records a G04 contract repair; fresh build and acceptance are still pending, so this is not release approval. The r6/r7/r8/r9/r10/r11 runs remain historical only. r6 and r7 failed real formal-live with `unsupported_body`; r8 failed formal-offline native HTML save/reopen and did not run run-02; r9 completed two formal-offline runs but failed real formal-live after request 9 of 17 with `content_overflow`. r10 completed its own refreeze, full local regression and two formal-offline runs (31/31 checks and 17/17 synthetic dispatches in each), but its real formal-live stopped after exactly 8 of 17 requests at the first PPTX export directory picker: the application was inactive, the harness was not frontmost, and the visible attached owned main panel was non-key. It recorded 15 checks / 14 passed / 1 failed, no completed export, corrected retry, invalid-key or G04 result, and `failed_but_cleaned` credential cleanup. On r11, invalid-key passed with one request, while G04 produced only five real POSTs against the six-request contract; formal-live was stopped and has no final result. No r10/r11 real or offline result may be promoted to r13. The r11 code change `19d0c148` is limited to IntegrationTest support: bounded real application/host activation before panel presentation and activation or owned-panel key coordination before shared navigation/confirmation, with strict readiness, exact path/grant, export receipt/count/SHA and save/reopen assertions unchanged. Its independent SPEC/QUALITY PASS and APPROVE, focused RED/GREEN tests and real AppKit preflights do not constitute r13 formal-offline acceptance. The prior r12 candidate completed its local build and identity check, but full Node regression had 12 failures in 772 tests, all caused by the old three-POST G04 fixture in the two local-candidate test suites. Those fixtures now reuse the exact six-POST contract; no offline/UI gates were started for r12 and its evidence remains historical. r13 results are valid only from fresh evidence under `artifacts/build40-final-r13-formal-offline/` after the pointer commit. Those offline runs require an explicit synthetic provider, `liveModelGate.status=not_run`, `realAPIRequests=0`, `realModelRequests=0`, and separate absent reports for plan-validation and content-overflow diagnoses on clean success.

For r13, not yet performed: the eleven secret-free native gates, the final shipped-lifecycle gate, the SA 72/80 scenario runs, real `qwen3.8-flash` formal-live (17 requests), the real invalid-key gate (1 request), the G04 supplemental gate (exactly 6 requests), real four-format export, the PowerPoint/Word/Preview/Safari open review, and the authoritative `scripts/release-verify.mjs --local-frozen-candidate` verifier. No requirement may be marked 通过 until that verifier returns `verified`.

`Maviso-update.json` and `SHA256SUMS` are regenerated for the current archive at freeze time; superseded manifests through r12 are retained under `artifacts/` rather than overwritten in place. Signing binds the archive identity to the client-pinned Ed25519 trust key; it does not certify acceptance. Raw logs, credentials, private home paths and temporary user documents are not release assets.

## Install and update

Download `Maviso-macos26-arm64.zip`, verify it against `SHA256SUMS`, extract it and move `Maviso.app` to Applications. Existing documents and Keychain settings are retained. The built-in update path verifies the signed manifest and archive before replacement; a manual ZIP install remains available. Keep a copy of the previous version if rollback is required.

## Limits

This private build does not claim Apple notarization or public distribution clearance. Complex DOCX objects, font substitution, embedded-media playback and every Microsoft Office version are not universally guaranteed. Online media availability and codec support depend on the source and bundled tools. Model output quality and pixel-level rendering can vary by provider and model.
