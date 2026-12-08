<p align="center">
  <img src="docs/images/logo.png" alt="Maviso logo" width="160">
</p>

<h1 align="center">Maviso</h1>

<p align="center">
  <a href="README.md">简体中文</a> | English
</p>

<p align="center">
  <strong>A macOS multimedia workspace that starts from a document and ends with familiar files: import a document, discover and cite sources, draft your material, then generate editable PPTX / DOCX / PDF / HTML outputs.</strong>
</p>

<p align="center">
  <a href="https://github.com/wyzh0117/maviso/releases/download/v0.1.5/Maviso-macos26-arm64.zip"><strong>⬇ Download Maviso v0.1.5 (macOS 26+ / Apple Silicon)</strong></a>
  ·
  <a href="https://github.com/wyzh0117/maviso/releases/tag/v0.1.5">Release page</a>
</p>

<p align="center">
  <img src="docs/images/screenshot-workspace-light.png" alt="Maviso workspace (Light)" width="900">
</p>

<p align="center"><em>The workspace (Light): media library and files on the left, your draft in the middle, discovery and chat on the right. Local import and editing work even before a model is configured.</em></p>

---

## Features

### Main features

- **Document import and draft editing** — Import DOCX, Markdown, TXT, HTML, PDF, plus local images, audio and video, and turn them into a chaptered draft. Headings, paragraphs, lists, tables, images and citations are editable, with undo/redo, save-and-reopen, and checkpoint recovery. Complex objects that cannot be parsed reliably are kept as “review” placeholders with their source location — never silently dropped.
- **Source discovery and built-in browser** — The app proposes search questions from the current chapter and returns candidates; pages open in a controlled browser pane on the right. Select text on a page and use the floating “cite selection” action to insert it into the current chapter with its source attached. Each result can be saved to the media library or inserted into the draft.
- **Media library and media handling** — Filter the current document's media by image, video, audio or web; see covers, durations and capture status. Media blocks can be replaced, unverifiable online media honestly falls back to a link reference, and downloadable media is verified by full decode (the evidence is shown; unverified items are never presented as downloaded files).
- **Side Chat and model configuration** — Discuss the current chapter, the whole draft, or selected text in a right-hand tab; replies can be copied, inserted, or previewed as rewrite suggestions (nothing changes until you apply it). Model connections support OpenAI-compatible services (including Qwen models) with automatic model discovery; API keys live only in the macOS Keychain — never in documents, logs or exports.
- **Fill-in generation briefs** — Describe your audience, the one-sentence takeaway, target pages/duration, must-keep and excluded content, visual direction, accent color and an optional reference image. The app builds a structured plan you can preview, reorder and edit, then exports to **PPTX, DOCX, PDF and HTML**. PPTX output includes a style guide bound to the actual file parameters, so follow-up pages stay consistent.
- **Standard files and signed updates** — No proprietary project format: drafts are saved as standard HTML/Markdown plus an ordinary assets folder, readable in any editor. In-app updates verify the signed manifest and archive hash before replacing the app. Light/Dark themes, collapsible resizable sidebars, and native macOS glass materials are included.

### Interface tour

**Discovery: results beside your draft**

<img src="docs/images/screenshot-research.png" alt="Source discovery beside the draft editor" width="900">

Search, open candidates to verify them, then insert the chosen material into the draft. Quotes keep the original text and source, separate from your own analysis.

**Built-in browser reading mode**

<img src="docs/images/screenshot-browser.png" alt="Built-in browser reading view" width="900">

Pages open in a reading view inside the right pane; scroll and tab state are preserved while you return to the draft in the middle.

**Generation: plan preview and export**

<img src="docs/images/screenshot-generation.png" alt="PPTX preview and generation brief" width="900">

Fill in the brief on the right, preview the real rendered pages (with per-page plan and style guide) in the middle, then export the chosen format.

---

## First use

1. **Download and install**: use the download link above, verify the ZIP hash against `SHA256SUMS` on the [release page](https://github.com/wyzh0117/maviso/releases/tag/v0.1.5), unzip, and move `Maviso.app` to Applications. Requires macOS 26 or later on an Apple-silicon (arm64) Mac.
2. **First launch**: this build is ad-hoc signed and not notarized. If Gatekeeper blocks the first open, allow it under System Settings → Privacy & Security, or right-click the app in Finder and choose Open. Please don't disable system protections to install it.
3. **Local first, model second**: with no model configured you can still import documents, edit drafts and save files locally — none of that requires network model setup.
4. **Configure a model (when you want AI)**: open Settings, choose an OpenAI-compatible connection, enter the Base URL, then “enter API key and fetch models” and save. Keys are stored only in your Keychain.
5. **Start drafting**: import a document (or create a new draft), arrange chapters and content in the middle, cite external sources from “Discover” on the right, then switch to “Generate” to fill in the brief and export.

---

## Notes

- **Updating**: in-app updates are available from this version (the signed manifest and archive hash are verified first). For a manual update, download the new ZIP, quit the running Maviso, then replace `Maviso.app`. Your documents and Keychain settings are retained; keep the previous version as a rollback backup.
- **Files and privacy**: drafts live where you save them, and the app never uploads a whole file without telling you. Content is sent to your configured model/search services only for the explicit actions you take (discovery, chat, generation), within the scope shown. API keys never enter documents, exports, ordinary logs or web storage.
- **Known limits**: without notarization the publisher identity is not endorsed by Apple. Complex DOCX files are not guaranteed lossless round-trips; PDF import is text-layer based with embedded attachments and annotations marked for review (no OCR). Online video depends on site login, DRM and codec availability — failures keep the link and the reason. Model output and Office rendering can vary; please review important outputs in your target app. Full acceptance verification for this version is still being completed — see the release page for the current status.
- **Version and checksums**: current release is **v0.1.5 (Build 40)**; checksums are in `SHA256SUMS` alongside the download.
- **Third-party notices**: included in the app bundle (Notices folder) and under `licenses/` in this repository. The bundle ships a Node.js worker, LibreOffice, FFmpeg/FFprobe and yt-dlp.
- **Building from source**: Node.js ≥ 24.22.1 required; run `npm ci && npm test && npm run typecheck && npm run build`. The native build requires macOS 26 / Xcode 26 — see `docs/`.
- **Code license**: this repository does not yet include a standalone `LICENSE` file; download verification and usage follow the release page.
- **Feedback**: please open a GitHub issue with your macOS version, reproduction steps and sanitized logs (never paste an API key).

<p align="center">
  <a href="https://github.com/wyzh0117/maviso/releases/download/v0.1.5/Maviso-macos26-arm64.zip"><strong>⬇ Download Maviso v0.1.5</strong></a>
</p>
