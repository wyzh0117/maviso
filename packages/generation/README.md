# Maviso generation / export

New implementation; no Workbench business code or reference-demo code is reused.

## Public interface

`src/index.ts` exports:

- `validatePlan(plan: unknown, request): GenerationPlan`: exact JSON shape, page count, real adopted IDs, required blocks and trusted URLs; returns an editable independent copy.
- `planGeneration(request, adapter, signal?, {documentRoot?, ffmpegPath?, imageCapability?})`: clones/fixes the snapshot before awaiting the injected production `ModelAdapter.complete`. Sends only adopted blocks/media/sources and the explicit freeform brief; each block carries decoded plain-text `evidenceText` plus a separate layout-only `renderHtml`, which the system prompt explicitly forbids copying into `body` along with HTML/XML tags, Markdown tables, code fences, titles/rationale or generated prose. Selected visual references are sent as real `image_url` data blocks after a successful source-hash check, private staging, full FFmpeg decode, and staged-hash recheck (maximum four distinct PNG/JPEG/GIF references, combined raw bytes at most 8 MiB). Missing root/report, invalid or changed files, cancellation, unsupported image capability, provider image-input rejection and missing visual design fail clearly, without a metadata-only/text fallback. Rejects non-`stop`, fenced, malformed or truncated output. Does not obtain credentials.
- `renderGeneration(request, plan, { documentRoot, outputDir, sofficePath?, ffmpegPath?, pdfRendererPath?, signal?, onProgress? })`: deterministic rendering from a fresh immutable copy. Does not call a model. Child tools receive only a minimal PATH/HOME/TMPDIR/LANG environment, never worker credentials or Node loader hooks; private temporary HOME directories are cleaned.
- `generate(request, adapter, options)`: uses `request.plan` when supplied (validates and skips model), otherwise plans then renders.
- `GenerationError` with a stable `code` and actionable message; cancellation is `AbortError`.

`outputDir` is a new directory inside `documentRoot`; relative or absolute input is accepted. Results are relative to `documentRoot`. Existing destinations are not overwritten. Private staging uses the exact runtime sandbox allowlist: an owned 0700 `.maviso-generation-*` job, `profile/`, `preview/`, fixed `document.pptx|docx|html`, matching explicit PDF filter and the five mandatory LibreOffice base flags even for version queries. Private staging is removed on failure/cancellation. Only successful complete outputs are published by directory rename.

## Actual output

- Editable PPTX text/shapes/native tables/images and verified local video/audio; an actual static poster accompanies video so Office→PDF renderers that omit media objects still show the real cover.
- Editable DOCX headings/text/native tables/images. Audio/video becomes a real poster and explicit link/status.
- Standard HTML / Markdown plus relative copied assets. Ordered-list semantics and merged table cells are retained in standard formats.
- `arranged.html` / `arranged.md` reuse the document package's serializers; selected local source files are copied to a portable content-addressed `sources/` directory.
- Real PDF conversion via supplied LibreOffice executable, followed by actual PNG rasterization. `pdftoppm` uses explicit CLI flags; another helper (native PDFKit) receives `<actual-pdf-path> <output-directory>` and receives a nonexistent output directory and must atomically create it and emit `page-1.png`, etc. Only the direct pdftoppm branch precreates its output directory.
- PPTX always pairs with `style-guide.md`: actual PPTX hash, dimensions, effective fonts/sizes/colors/margins, internal layout families, image/table/text rules, actual page/block/media/source mappings, real preview references, continuation rules and prompt. ZIP inspection checks slide count, editable source text/table numbers, dimensions, object bounds and font/color values.

Only adopted IDs can be planned. Every referenced block is materialized from its original sanitized content, rather than claiming preservation from ID metadata or trusting the model body. Missing/empty/unrepresentable required content, excessive length, invalid spans and rendered page-count mismatches fail; there is no silent truncation or automatic extra pages.

## Boundaries and honest limitations

- This is a conservative one-column renderer. The freeform visual brief and actual selected reference-image pixels inform model page planning and persisted `visualDesign` (concrete background/text/accent colors plus rationale). Colors are validated (foreground/background contrast at least 4.5:1) and actually drive the output; explicit user accent color wins, and table-header foreground is chosen for contrast. The PPTX ZIP and style guide inspect/record the resulting palette. It does not claim arbitrary art direction, named preset themes or pixel-perfect reference matching. A manually supplied plan intentionally skips model calls. `imageCapability: unsupported|failed` fails before transmission; otherwise the real provider request determines whether image input is accepted, with no silent text-only downgrade.
- Current editable Office raster images: PNG, JPEG, GIF, BMP. Each image/poster is fully decoded from its staged copied bytes using bundled FFmpeg (error-explode, local-only protocols, bounded allocation/time), with SHA-256 verification; header-only inspection never marks an image verified. Images are bounded to 64 MiB and 32 megapixels. Unsupported images fail rather than substitute. Nested tables must be split first. Images inside table cells remain present after the table (placement changes); native per-cell image anchoring is not claimed.
- Source text, numbers, tables and media are preserved; arbitrary inline rich styling is reconstructed into a bounded design, not original-DOCX lossless roundtrip. No model-generated code executes.
- Text fit uses conservative deterministic line estimates plus actual OOXML bounds and actual rendered page-count checks. It is not a full glyph-level automatic visual-overlap proof. Inspected synthetic previews are evidence, not a claim every unseen document layout is correct.
- Local media requires a successful tool report, actual file and matching SHA-256 before embed. Online/unverified media remains explicitly cover/title/link; no fabricated video. PowerPoint playback is **not** inferred from a ZIP or LibreOffice pass.
- LibreOffice development-build warnings are surfaced. Actual Microsoft PowerPoint/Word compatibility and the bundled stable macOS runtime/PDFKit integration remain separate external acceptance gates.
- A validated in-memory plan is fingerprint-bound to its request and rejects a changed snapshot/brief. The host must also compare `GenerationResult.inputVersion` before applying results; serialized cross-process plans cannot retain a WeakMap provenance binding.

## Verification / evidence

Run `node --test tests/generation/*.test.ts` and `npm run typecheck`.

`tests/fixtures/generation/export-evidence.ts` produces only synthetic evidence and makes **zero** live model calls. It actually decodes/probes its synthetic 0.3-second MP4 before constructing a verification report. Evidence under `artifacts/generation/verified-final/` includes all five formats, real three-page PDFs/PNGs, source/style files and a hash manifest. The blue media frame is expressly synthetic test content, not a fetched real-world source.

A separate real-provider reference-image acceptance is preserved at `artifacts/generation/image-conditioned/`: one official request transmitted the exact synthetic PNG bytes, the model returned a visible-image-based palette/rationale, and actual PPTX XML plus rendered pages and the paired style guide reflect that palette. This evidence was produced by the parent-coordinated live-model agent; the baseline fixture generator still makes zero provider calls.
