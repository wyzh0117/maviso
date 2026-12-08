# Maviso 0.1.5 · Build 40 （公开发布）

2026-12-08 起，本仓库与 v0.1.5 发布转为公开。发布决定由维护者作出：完整 App 级验收尚未全部完成，本版本先行公开发布，后续验收继续补充 —— 下文各 Build 的历史验证记录（包括未通过的 r14–r19 过程）按原始证据保留，不回写、不迁移结论。应用仍为 ad-hoc 签名、未公证（详见 README「首次使用说明」与「辅助说明」）。

与上一个发布版本 v0.1.4 (Build 35) 相比，本版的用户可见变化主要在文档导入保真（PDF 附件/批注待核对、载荷隔离）、生成链路稳定性（纯文本计划证据、紧凑 PPTX 版面回退、生成入口校验统一）和凭据安全恢复（钥匙串无响应时的看门狗与队列退休）三方面，详见下方 Build 38–40 与 Release 页说明。

---

# Maviso 0.1.5 · Build 40

Maviso 0.1.5 is a macOS 26+ / arm64 release for document organization, source research, media handling and four-format document generation. The application is ad-hoc signed and is not notarized.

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

For r14, the frozen candidate passed local regression, identity/update checks, both formal-offline runs (31/31 checks and 17/17 synthetic dispatches each), and all eleven secret-free native gates (320/320 checks). Its supplemental G04 gate failed after five POSTs; formal-live did not start. R14 remains historical.

For r15, local regression, identity/update, both formal-offline runs (31/31 checks each), and all eleven secret-free native gates (319/319 checks) passed. Invalid-key passed; G04 recorded five POST rows but only four response outcomes, then timed out before capturing stale success because its wait inherited the 20-second default instead of the previous 90-second wait. Formal-live did not start. A fresh r15 privacy scan is blocked by the paired marker in the bundled LibreOffice library; classification found zero valid Base64 private-key payloads and identical runtime/App/ZIP bytes, but the scanner status remains blocked. Preserve all r15 evidence in its original paths.

For r16, the frozen candidate passed local regression, identity/update checks, both formal-offline runs (31/31 checks each), all eleven secret-free native gates (320/320 checks), invalid-key, and the exact-six G04 contract. Formal-live failed after 9/17 requests with `content_overflow` (16/24 combined invalid-key, G04, and formal requests); SA did not run. The generic release marker scan remains blocked; its separate classifier receipt does not change that status. Preserve r16 as historical and do not migrate its results to r19.

For r17, local regression, identity/update, Release relocation, both formal-offline runs (31/31 each), all eleven secret-free native gates (319/319), invalid-key, and the exact-six G04 contract passed. Formal-live failed during PPTX generation after request 9/17 with `content_overflow`; the managed runner exited 1 after 16/24 combined requests, and SA did not run. Its generic release scan remains blocked; supplemental marker classification does not change that status. The frozen source commit `8a9fead77522ac086a52125f0d3becb9c297aabb` was synced source-only to the private `codex/maviso-v12` feature branch; main, tags, and releases were unchanged. Preserve r17 as historical.

For r18, the frozen candidate passed local regression, identity/update checks, both formal-offline runs (31/31 checks and 17/17 synthetic dispatches each), all eleven secret-free native gates (320/320 checks), invalid-key, and the exact-six G04 contract. Formal-live failed after 9/17 requests while waiting for owned native export panel activation (`native_wait_timeout`; 16/24 combined invalid-key, G04, and formal requests). The managed runner exited 1; SA did not run. Its generic release marker scan remains blocked; supplemental marker classification does not change that status. Preserve r18 as historical.

R19 is pending: a zero-call exploratory preflight of the harness activation patch on preserved R18 App bytes failed before panel presentation after two activation requests and 100 polls; no network request was sent. The R19 candidate has not been built or frozen. Next steps require a verified focused fix, fresh candidate build/freeze, full local regression, identity/update recheck, formal-offline run-01/run-02, eleven secret-free native gates, invalid-key and exact-six G04 gates, formal-live, SA 72/80 scenarios, real four-format export, PowerPoint/Word/Preview/Safari open review, fresh release scan, and authoritative `scripts/release-verify.mjs --local-frozen-candidate` verification. No result may be marked accepted until fresh r19 evidence and the authoritative verifier pass.

`Maviso-update.json` and `SHA256SUMS` are regenerated for the current archive at freeze time; superseded manifests through r18 are retained under `artifacts/` rather than overwritten in place. Signing binds the archive identity to the client-pinned Ed25519 trust key; it does not certify acceptance. Raw logs, credentials, private home paths and temporary user documents are not release assets.

## Install and update

Download `Maviso-macos26-arm64.zip`, verify it against `SHA256SUMS`, extract it and move `Maviso.app` to Applications. Existing documents and Keychain settings are retained. The built-in update path verifies the signed manifest and archive before replacement; a manual ZIP install remains available. Keep a copy of the previous version if rollback is required.

## Limits

This private build does not claim Apple notarization or public distribution clearance. Complex DOCX objects, font substitution, embedded-media playback and every Microsoft Office version are not universally guaranteed. Online media availability and codec support depend on the source and bundled tools. Model output quality and pixel-level rendering can vary by provider and model.
