# Maviso trusted workspace

Fresh React/TypeScript implementation. `reference/` informs layout only; no demo state, mocked services, embedded reference assets, or old business modules are used. The original transparent logo is owned by the native header, not duplicated here.

## Build and checks

- `npx vite build --config apps/workspace/vite.config.ts` → `dist/workspace/`, relative asset base.
- `node --test tests/ui/*.test.ts` → state, task lifecycle, and React/linkedom bridge tests.
- `npm run typecheck`
- `npm test` → entire repository, including other agents' modules.

The linkedom test is a DOM/behavior test, **not a real browser, screenshot, security-sanitizer, or native visual acceptance result**. Its native bridge is an explicit test fixture only. Production never substitutes fake success for unavailable native services.

## Ownership and contracts

`window.maviso.request(method, params)` and `window.maviso.on(type, callback)` are the only native entry points. `on` delivers the event payload and returns unsubscribe. All document files, access grants, keys and model calls remain native/worker owned. `localStorage` is restricted to theme and sidebar widths. Public model types have no key field; key setting opens the native secure-input flow.

- Document operations: `document.new`, `document.open`, `document.save` with expected hash and standard HTML/MD format; `document.checkpoint` writes private recovery only, and `document.recover` / `document.discardRecovery` require explicit user choices.
- Navigation: `files.chooseDirectory`, `files.list`, `files.open`; all files, including unsupported extensions, remain visible.
- Media: `media.import`, real `media.capture` jobs; media objects and per-section usages are separate.
- Models: list/save/delete and native credential actions; `model.check` yields separate capabilities.
- Research/chat/generation are real task requests. Streaming and progress are never fabricated. In-flight slots prevent duplicate submissions, and terminal jobs cannot regress to running.
- Browser views are independent native tabs. `browser.setFrame` reports only the clipped content-slot rectangle, excluding the address and tab bars. Hidden panels, settings, menus and confirmation dialogs hide the native overlay.
- `GenerationRequest.plan` sends explicitly edited plans for validation and rerender. Actual `previewPaths` render as images; a missing preview is disclosed, never replaced by a mock slide.

## Native/browser evidence scenarios

Stable selectors: `[data-testid="workspace"]`, `[data-testid="document-editor"]`, `[data-testid="model-settings"]`, `[data-testid^="browser-slot-"]`. Controls have Chinese accessible names; appearance controls are `Light` and `Dark`.

1. 1440×900 and 1280×800: welcome, Light/Dark, long document title, independent model settings, no viewport overflow.
2. Import fixture with nested/merged tables, image and footnotes. Edit cells/title, move blocks across sections, remove one of two media uses, undo/redo. Cmd+S while editor focused must include the current edit.
3. Save HTML/MD, reopen via native picker, move the document's ordinary folder, and check media resolution. External modifications must reject stale expected hashes in native save.
4. Library/file tabs retain filters and scroll; choose parent directory; unknown extensions remain visible; system-open is explicit.
5. Resize using pointer and arrow keys; collapse and restore widths. Narrow window keeps editor usable; sidebar overlay remains operable.
6. Browser address/back/forward/reload, multi-tab states, selection quote to current section with original text/time/URL, and overlay hides on every tab/settings/modal/collapse transition.
7. Multiple chat drafts persist across tabs/themes. Failure/cancellation keeps draft. Replies never mutate document until explicit insertion, which is undoable.
8. Generate from version N, edit document to N+1, verify result remains labeled N. Unused collected assets and source excerpts are excluded from generation. Edit plan and rerender; verify actual PNG pages and output export folder.
9. Model settings preserve unsaved drafts when switching theme/back to workspace. No web password field; domain change requires an explicit save and native credential handling.
10. Reduced transparency/motion, keyboard focus and dialogs, media read failure, empty/no-model state, real task error and cancellation.

## Verification boundary / remaining integration

Actual WKWebView/native visual proof, fixture import/save round trip, secure field/Keychain behavior, browser tab bounds, real model/network tasks, output rendering/export, and macOS keyboard focus remain integration acceptance tasks. The frontend does not claim these passed from a successful compile or DOM test. Native/worker unavailable errors remain visible. Complex source objects remain read-only with source/review information. Original-file system-open is offered when the native open result supplies a file grant. Native/worker checkpoints own recovery. The workspace debounces private `document.checkpoint` requests by 700ms and serializes them, retaining the newest queued snapshot; this never overwrites the standard source file. Live content edits commit to state after a 400ms typing pause. The startup recovery banner requires explicit restore/discard. Explicit standard-file save and expected-hash conflict protection are implemented.

## Final native-header integration

When `host.ready.nativeHeader === true`, the React global header is hidden and its 58px grid row is removed. Native glass owns brand, stages, New/Open, primary Save/Generate, Settings and Light/Dark. Browser-only previews retain the React header. `host.action` routes `new`, `open`, `primary`, `settings`, `stage.organize`, and `stage.generate` to the same workspace handlers; active editor changes are flushed before a native action can unmount the editor. A 100ms-debounced `host.state` contains only `{title,stage,dirty,settings,canSave,canGenerate}`.

Custom Cmd/Ctrl+Z is scoped to the document editor; chat, browser address and generation fields retain native input undo. Document hrefs are classified separately from address-bar input: only absolute HTTP(S) opens a browser; safe relative paths use `files.openResource {documentRef,path}`; unsupported/unsafe schemes show an unavailable notice. Save/media picker cancellation preserves current document state.

Browser failures remain visible through loading or generic `loading:false` events. Only `browser.state.status === 'loaded'` clears the failure; the native content frame is measured again when the error banner changes.

Model configuration mirrors the adapter: HTTPS without credentials/query/fragment, timeout at most 300 seconds, output at most 32,768 tokens. Collected `MediaAsset.summary` is preserved and displayed as metadata, never copied into a source excerpt. Inline imported media/source adoption uses the browser's DOMParser; linkedom is test-only and is not shipped in the frontend.

The targeted React/linkedom tests exercise both native-header capabilities, host actions/state, scoped keyboard events, resource routing, picker cancellation, summary preservation, recovery checkpoints, and authoritative browser recovery. Mocked element rectangles establish bridge request behavior only—not real native visual geometry.
