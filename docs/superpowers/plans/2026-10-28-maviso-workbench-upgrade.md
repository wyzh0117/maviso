# Maviso Workbench Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the current Maviso workbench to the user-approved workflow while preserving the native macOS architecture and safe office-file handling.

**Architecture:** Keep AppKit/WKWebView as the native shell, React/TypeScript for the workspace, and the local Node worker for import/model work. Model credentials stay in native Keychain/worker scope; original documents and unselected files remain local. Implement as staged, testable increments, starting with model setup, then import semantics, then folder/editor/save behaviors.

**Tech Stack:** Swift/AppKit/WKWebView; React/TypeScript; Node.js worker; existing document OOXML/HTML/Markdown pipelines; existing test runner. No new editor dependency.

**Spec:** `docs/product/2026-10-28-workbench-upgrade-spec.md`

## Global Constraints

- Preserve the existing AppKit/WKWebView + React/worker architecture; Maviso is not a full Office replacement.
- Keep API keys out of renderer inputs, DOM snapshots, events, logs, saved public configuration, and test fixtures. Let the user enter a key through native secure UI before model ID/config save; hold a new draft key only in native memory until save/discard.
- Do not fetch original embedded hyperlinks during import; retain them inline and avoid artificial per-block provenance.
- Never flatten unsupported Office structures into generic article content or overwrite an unsupported original with HTML.
- Do not submit an entire folder to AI automatically; only user-selected documents or batches are eligible.
- Use existing export location/logic, and add only real supported output formats; do not duplicate an Export As control inside the editor.
- Keep user originals untouched. Cloud fixtures stay in a dedicated fixture folder; Mac fixtures go under `local test workspace`.

## Review Focus

1. **Model discovery auth, redirect, 401/404, malformed catalog, or empty catalog:** only public model descriptors may reach the renderer; manual ID fallback appears only after failure. Pin with `tests/models/catalog.test.ts`, `tests/worker/service.test.ts`, and a new UI discovery test.
2. **Original HTML/Word hyperlinks and empty paragraphs:** preserve inline `href`/paragraph structure without repeated source/date lines or separate ordinary-link records. Pin with `tests/document/standard.test.ts`, `tests/document/import.test.ts`, and a regression case using an empty Word paragraph.
3. **Unsupported Office and parse failures:** use true format/type/parse evidence to classify preview-only versus editable versus malformed. Pin with synthetic valid/corrupt PPTX/PDF cases in the cloud fixture collection and the import-status tests.
4. **File switch, application exit, and folder switch with an unsaved draft:** switching files must keep the durable recovery draft without prompting; only exit/folder switch prompts once. Pin with `tests/ui/workspace.test.ts` and native close tests.
5. **External file mutation or unsupported save target:** refuse unsafe overwrite, retain the original and recovery data, and offer Save As. Pin with `tests/worker/documents.test.ts` plus a native save-policy test.

---

### Task 1: Model configuration and catalog discovery (first milestone)

**Files:**
- Create: `tests/models/catalog.test.ts`
- Create: `tests/ui/model-settings-discovery.test.ts`
- Modify: `packages/models/src/deepseek.ts`, `packages/models/src/types.ts`, `packages/models/src/index.ts`
- Modify: `workers/tasks/src/service.ts`, `apps/macos/Sources/MavisoNative/NativeHostServices.swift`, `apps/macos/Sources/MavisoNative/ModelConfiguration.swift`
- Modify: `apps/workspace/src/ModelSettings.tsx`, `apps/workspace/src/Workspace.tsx`, `apps/workspace/src/interaction.ts`
- Test: `tests/models/adapter.test.ts`, `tests/ui/interaction.test.ts`, `tests/ui/model-settings-save.test.ts`, `tests/worker/service.test.ts`, native model-configuration tests.

**Interfaces:**
- Add `ModelAdapter.listModels(signal?: AbortSignal): Promise<ModelDescriptor[]>`, using the existing bounded authenticated request path (`/models`, manual redirects, safe provider errors, bounded response parsing).
- Add native `models.discoverDraft {connection}` for a public protocol/base-URL/connection-ID draft; native secure key entry is available immediately, and the host keeps its secret only in a native-only pending draft lease. A worker-only `models.catalog` RPC returns descriptor metadata only and never returns credential data. It does not require saving a connection/model ID first.
- Discard clears the pending lease; confirmed final `models.save` stores the credential in Keychain and connection config together. An unsaved draft must not become the default or be usable for chat/generation until a model ID is selected and final save succeeds.
- Expose only actually supported protocol/provider choices. A selection updates `model` and generates `name` from the chosen ID/descriptor. Show the manual ID field only after discovery failure.

- [ ] **Step 1: Write failing adapter tests** for valid descriptor normalization/searchable catalog input; empty/malformed/oversized payloads; HTTPS/origin binding; redirect refusal; cancellation; and proof that key bytes do not appear in response/errors/stringification.
- [ ] **Step 2: Run** `node --test tests/models/catalog.test.ts` and confirm each failure is due to missing catalog behavior, not test setup.
- [ ] **Step 3: Implement** `ModelAdapter.listModels` via the current authenticated request helper. Return bounded, unique descriptors with safe `id`/`name` strings; do not add a second network stack or new dependency.
- [ ] **Step 4: Run** `node --test tests/models/catalog.test.ts tests/models/adapter.test.ts` and confirm pass.
- [ ] **Step 5: Write failing service/UI tests** for internal `models.catalog`, native-first `models.discoverDraft` on an unsaved connection, cancel/discard and Keychain-commit boundaries, no-key-in-renderer, searchable model selector, generated connection name, failure-only manual fallback, and compact Home setup above import.
- [ ] **Step 6: Implement** task wiring and the model-first onboarding flow; remove advanced parameters/capability badges; ensure incomplete drafts are not selected as default.
- [ ] **Step 7: Run** the focused model/UI/worker/native-policy tests and TypeScript typecheck. Run actual live model smoke only with parent-coordinated temporary native session credential and synthetic/public prompt; clear it afterward, do not put it into app config or Keychain, and record no secret material.

### Task 2: Preserve original content semantics and provenance

**Files:**
- Modify: `packages/document/src/index.ts`, `packages/document/src/standard.ts`, `packages/document/src/ooxml.ts`, `apps/workspace/src/Editor.tsx`
- Test: `tests/document/standard.test.ts`, `tests/document/import.test.ts`, `tests/document/adversarial.test.ts`, `tests/ui/state.test.ts`

**Interfaces:**
- Imported original blocks retain their inline markup and do not receive `sourceId` solely because of file origin.
- Ordinary `a[href]` markup remains in place; only explicit Maviso provenance metadata (`data-source-id`/source records) creates `SourceRef` records.
- Document-level `originals` remain available for safe open/save/recovery; newly added quote/research/media provenance continues to render as an independent source line.

- [ ] **Step 1:** Add regressions for a source document with external/local links, empty Word paragraphs, and explicit AI/research citations; assert no external fetch, no `html_external_content` warning for anchors, and no repeated filename/date block lines.
- [ ] **Step 2:** Run the focused document tests and confirm they fail for the current source-link promotion/per-block `sourceId` behavior.
- [ ] **Step 3:** Preserve ordinary link markup and remove only the import-time blanket provenance assignment; retain explicit Maviso provenance and meaningful source lines.
- [ ] **Step 4:** Run the focused document/state tests, then the full document test group.

### Task 3: Folder tree, import progress, and selected-file workflow

**Files:**
- Create: `apps/workspace/src/FileTree.tsx` (or follow established `Library.tsx` decomposition if a separate tree is not warranted)
- Modify: `apps/workspace/src/Library.tsx`, `apps/workspace/src/Workspace.tsx`, `apps/workspace/src/theme.css`, `apps/macos/Sources/MavisoNative/FileGrants.swift`, `apps/macos/Sources/MavisoNative/NativeHostServices.swift`, `workers/tasks/src/documents.ts`
- Test: `tests/ui/workspace.test.ts`, `tests/native/import-diagnostics.test.mjs`, worker import tests, native import/close tests.

**Interfaces:**
- The authorized folder listing exposes directory entries with real file classification and supported-file status; selecting a supported file opens it in the center without auto-running AI.
- Import stages/events are distinct from a generic “task unfinished” error; numeric progress is emitted only when total work is known.
- Preserve file drafts/recovery during file switches; only application exit or a folder change with unsaved changes prompts once.

- [ ] **Step 1:** Add tests for nested tree navigation, supported/unsupported click behavior, empty directory, parse-vs-preview status, no folder-wide AI submissions, and repeated switch/exit confirmation.
- [ ] **Step 2:** Run and verify expected red failures.
- [ ] **Step 3:** Implement explicit tree state and import stage events; classify true editable/preview-only/unsupported/corrupt inputs from importer evidence; preserve current draft on switches.
- [ ] **Step 4:** Verify focused UI/native/worker suites and inspect progress stages for fabricated determinate values.

### Task 4: Bounded editor formatting and safe export/save

**Files:**
- Modify: `apps/workspace/src/Editor.tsx`, `apps/workspace/src/Workspace.tsx`, `apps/workspace/src/theme.css`, `packages/document/src/standard.ts`, `workers/tasks/src/documents.ts`, native save/export policy as required.
- Test: `tests/ui/workspace.test.ts`, `tests/document/standard.test.ts`, `tests/worker/documents.test.ts`, native save-policy tests.

**Interfaces:**
- The toolbar sits immediately above editable content and exposes only safe formatting commands available in the current content model.
- Existing native save/export selection remains the single export entry point; only formats with verified serializers appear there.
- Update-in-place requires a supported same-format path and matching external-file hash; otherwise choose Save As. Keep recovery/backups and conflict evidence.

- [ ] **Step 1:** Add tests for toolbar command formatting, preservation of tables/images/links, supported-format choices, safe same-file save, external mutation, and unsupported Office no-overwrite.
- [ ] **Step 2:** Verify expected failures against the current generic contenteditable/save policies.
- [ ] **Step 3:** Implement toolbar actions and format routing without editor dependency duplication; add only supported serializers in the existing save/export flow.
- [ ] **Step 4:** Run targeted UI/document/worker tests and verify no unsupported Office path writes HTML.

### Task 5: Office-format diagnosis and visual integration acceptance

**Files:**
- Add generated synthetic test fixtures only in `tests/fixtures/cloud-workbench-2026-10-28/`; modify only focused parser/status/preview code as the diagnosis justifies.
- Review existing `tests/fixtures/documents/complex.docx`, DOC composite assertion, preview-font checks, and native acceptance workflows; do not move source originals.

- [ ] **Step 1:** Reproduce the current PPTX/PDF failures using synthetic files and record importer error code, parser path, and any preview/native runtime behavior.
- [ ] **Step 2:** For each format, decide from evidence whether it is editable, preview-only, or a genuine parse failure; preserve slide/page boundaries and original structure when previewing.
- [ ] **Step 3:** Implement only the bounded behavior supported by existing runtime components; otherwise return a specific retryable parse/error state and keep the original.
- [ ] **Step 4:** Re-run the import/preview tests and report native-only checks as not run when macOS/AppKit/Keychain are unavailable in cloud.

---

## Verification and provenance notes

- Source baseline is the user-provided snapshot zip for GitHub `wyzh0117/maviso` `native-proof` HEAD `edf8bd4fc89455a41a7fb6f56d8c40d2f5c62abe`. Preserve the archive; apply changes only to a separate work copy and compare hashes/patches with the read-only desktop baseline before final integration.
- Do not trigger GitHub Actions, paid services, releases, publication, or pushes without parent confirmation. If a later authorized commit is made, use `[skip ci]`.
- At implementation time run `npm ci` only from the lockfile and report any network denial. Run aggregate tests/typecheck/build after focused checks; distinguish passed, failed, blocked, and not-run native acceptance.

