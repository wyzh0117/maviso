# Maviso Workbench Upgrade — Approved Delta Spec

**Status:** User-approved scope, 2026-10-28. This is a refinement of the existing Maviso source, not a replacement product brief.

## Product boundary and architecture

Maviso is an AI workbench for understanding and using office materials. It is **not** a complete Microsoft Office replacement. Retain the existing native macOS AppKit/WKWebView shell, React/TypeScript workspace, and local worker architecture; improve the current system incrementally. Do not claim exact Office fidelity or add an unlicensed CKEditor dependency. Use the existing standards-compliant import/render paths and a CKEditor-style simple formatting toolbar.

## Priority 1 — model setup

- Repair model setup before other feature work. The setup UI lets the user choose a supported protocol/provider, enter a base URL, and enter an API key through native secure UI as the **first actionable step**. Do not require a saved connection, model ID, terminal, or config-file edit before secure key entry/model discovery. A new draft credential is held only in native memory during setup, passed only to the local worker, and committed to Keychain only after the user saves a selected model/config; cancel/discard clears the draft. Never place secrets in web inputs, DOM snapshots, events, logs, saved public configuration, or repository fixtures.
- Fetch the model catalog using the native-owned credential; display a searchable model selector. Choosing a model sets its model ID and generates a readable connection name. Only reveal a manual model-ID fallback when discovery fails, and preserve a clear error/retry path.
- Remove advanced tuning fields and verbose capability/auth badges from the normal setup flow. Collapse the setup card after a usable connection is configured where practical.
- On the home screen, center model setup in the upper area and file/folder import below it. Import and local editing remain available before a model is configured.

## Original-file and provenance semantics

- Keep original hyperlinks in their original locations inside imported HTML/Word content. Do not fetch them during import, warn merely because an original hyperlink is external, or turn ordinary original hyperlinks into a separate provenance list.
- Remove artificial per-block original-file/date provenance (including empty paragraphs) from original content semantics and rendering. Retain document-level original-file records and useful provenance for material subsequently added through AI, research, quotes, or selected media.
- Preserve existing Word-like structure/appearance as feasible. Do not flatten PowerPoint or spreadsheet structures into a generic article. Fidelity is bounded and must be reported honestly.

## Editor and export

- Add a compact CKEditor-style formatting toolbar directly above editable content (bold, italic, font size, alignment, lists, and other currently safe commands), without adding a CKEditor package or misrepresenting the editor as full Office editing.
- Keep the current export flow/location and extend it only with formats genuinely supported by existing code. Do not create duplicate “Export As” affordances in the editor. Preserve the existing output save/validation path.

## Folder, file opening, import, and saving

- Show an expandable folder tree similar to VS Code. Opening a supported file displays it in the center. For unsupported items, state “unsupported here” and list actually supported types. Distinguish preview-only, editable, and genuine parse failures. Diagnose PPTX/PDF “task unfinished” failures; do not re-label them unsupported without tracing them.
- Import reports real stages/progress; use determinate progress only when actual work gives a known total. File switching preserves durable drafts without prompting. Ask once only for application exit or a folder switch with unsaved changes.
- Save updates the same original file only after a safe supported round-trip. Save As creates a new file. Never overwrite an unsupported Office file with HTML. Detect external changes, retain backups/recovery, and avoid destructive replacement.
- Opening a folder never submits all of its files to AI. Send only a user-selected document or batch. Research results stay in the right panel; discovery never silently rewrites the document body.

## Fixtures and acceptance boundaries

- Do not move originals. Keep cloud-created/sourced test fixtures in a dedicated cloud fixture collection for later transfer. Any fixture created or sourced on the user’s Mac belongs under `local test workspace`.
- Use public/synthetic material for approved live model smoke tests; no private user documents are sent to external AI. A temporary official DeepSeek credential is parent-coordinated and must never be requested from or read out of notes/history.
- Preserve and inspect existing tests for Chinese preview-font behavior and the DOC composite assertion. Neither is “solved” without evidence. Report native macOS integration/visual checks separately from cloud TypeScript/worker tests.

