# Maviso 0.1.5 · Build 38

Maviso 0.1.5 is a private macOS 26+ / arm64 release for document organization, source research, media handling and four-format document generation. The repository remains private. The application is ad-hoc signed and is not notarized.

## Included

- Native AppKit/WKWebView workspace with document import, rich-text editing, section management, source adoption, media replacement, save and reopen.
- Bundled Node worker, LibreOffice, FFmpeg/FFprobe and yt-dlp runtime; the packaged application does not require a separate npm installation.
- OpenAI-compatible Qwen support, including `qwen3.8-flash`, model discovery, chat, search/fetch and structured generation. Credentials are stored in a scoped Keychain item and are not written to documents, public model settings, logs or exports.
- PPTX, DOCX, PDF and HTML generation with editable Office structures, local resources, visible provenance and PPTX style-guide SHA-256 binding.
- Trusted native media clicks, complete-decode verification, trim persistence and honest fallback for unverified online media.
- Generation cancellation and late-result isolation, stale-write protection, checkpoint recovery, shipped-process lifecycle checks and scoped temporary Keychain recovery.

## What changed in Build 38

Build 38 keeps version `0.1.5` and changes only the document-import fidelity of PDFs. It is a candidate, not a released build.

- PDF imports now report **each** embedded attachment (`pdf_embedded_attachment`) and visible annotation (`pdf_unsupported_annotation`) as its own `kind:'object'` review placeholder with the same `待核对 … <a>查看原文件</a>（PDF:page:N/obj:M）` grammar the DOCX path already used, plus a matching `ImportIssue` carrying `severity:'review'`, `originalPath`, `sourceLocator` and `blockId`. Previously these objects disappeared behind a single document-level `pdf_text_layer_only` notice.
- Payload isolation: an embedded file whose own bytes contain `endobj`/`N 0 obj` text is no longer parsed as part of the document object graph, so it can neither inject a phantom `/Widget` notice nor shadow a real object of the same number.
- Encrypted PDFs and legal `/ObjStm` containers declaring `/DecodeParms` with a predictor are recorded as a conservative unreadable limit instead of being reported as structurally damaged.
- The structural scan is linear in file size; the previous version rescanned to end-of-file per object.
- Clean PDFs are unchanged: `coverage` stays `{pages,textPages}` and no new notice appears.

Scope limits that remain: the scan does not decode content streams, extract or execute attachment bytes, OCR, re-render or repair the original. Annotations whose subtypes are outside the fixed table stay covered only by the general `pdf_text_layer_only` notice, and objects reachable only from an undecryptable or predictor-encoded container are not enumerated.

## Verification

This prerelease is produced from the exact source commit, App and archive verified by the strict local frozen-candidate verifier. It is **not** a GitHub Actions CI acceptance or release artifact, and `githubCiVerified` remains false. The release assets include the accepted ZIP, `SHA256SUMS`, the normalized native acceptance receipt and the signed `Maviso-update.json`. The updater manifest binds the bundle identity, version/build and archive SHA-256 to the client-pinned Ed25519 trust key.

Acceptance covers the complete Node and Swift suites, eleven independent secret-free native gates, the shipped lifecycle baseline, bounded real-Qwen formal and supplemental gates, temporary Keychain cleanup and generated OOXML/PDF/HTML validation. The local delivery report additionally records independent PowerPoint, Word, Preview and Safari opens. Raw logs, credentials, private home paths and temporary user documents are not release assets.

## Install and update

Download `Maviso-macos26-arm64.zip`, verify it against `SHA256SUMS`, extract it and move `Maviso.app` to Applications. Existing documents and Keychain settings are retained. The built-in update path verifies the signed manifest and archive before replacement; a manual ZIP install remains available. Keep a copy of the previous version if rollback is required.

## Limits

This private build does not claim Apple notarization or public distribution clearance. Complex DOCX objects, font substitution, embedded-media playback and every Microsoft Office version are not universally guaranteed. Online media availability and codec support depend on the source and bundled tools. Model output quality and pixel-level rendering can vary by provider and model.
