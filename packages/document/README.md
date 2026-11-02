# Document import and standard serialization

## Interface

Exports from `src/index.ts` (contracts come from `packages/contracts/src/index.ts`):

```ts
importDocument(inputPath, outputDir, { signal?, sofficePath?, resourceRoot? }): Promise<ImportResult>
serializeHTML(snapshot): string
parseHTML(html, title?): DocumentSnapshot
serializeMarkdown(snapshot): string
parseMarkdown(text, title?): DocumentSnapshot
sanitizeContentHTML(html): string
```

No model, credentials, network request, shell command interpolation, or installed Microsoft Word dependency is used. HTML/Markdown/TXT and original DOCX extraction do not invoke LibreOffice.

## Preservation model

- Input bytes remain unchanged. Successful imports publish SHA-256-addressed original copies under `sources/` with read-only creation mode; assets are also content-addressed. Existing bytes are never overwritten. Output symlinks and mismatching collisions fail.
- Original DOCX is parsed directly, before any normalization: namespace-aware relationships, headings/text, nested tables, `gridSpan`/`hMerge`/`vMerge`, cell images, footnotes/endnotes and backlinks, headers/footers.
- Unrecognized content, equations, embedded objects, unsupported images, external resources and missing notes are visible review placeholders or issues, linked to the intact original and XML/CFB locator. Nothing executes OLE, VBA, field instructions or external relationships.
- Binary DOC must have a valid CFB container and Word FIB. A bounded in-house reader inventories directories/ObjectPool, rejects encryption and malformed chains, then the converter produces a DOCX semantic view and (if possible) a PDF preview. CFB is **not** a replacement Word binary-format parser.
- Every imported block/media receives the original source ID unless a more specific source already exists. `ImportResult` includes issues, coverage, input hash, parser version, converter version and optional preview path.
- HTML is ordinary semantic HTML, with standard relative image/source links, tables and note anchors. Optional `data-*` attributes retain source associations and issue metadata; removing them does not remove readable content. No private JSON stores the actual document. Repeated HTML and Markdown reopen tests prevent title/footer accumulation.
- Markdown uses CommonMark-compatible raw HTML for complex blocks and metadata because pipe tables cannot represent nested/merged cells. Markdown consumers that intentionally disable raw HTML cannot render these complex structures.

## Converter adapter contract

The production host **must supply the packaged, sandboxed wrapper** as `sofficePath`. Default `soffice` is a research/development fallback, not evidence of a secure production environment.

Job directory: `<real outputDir>/.maviso-import-<random>`.

- Input: `<job>/input.doc` (mode 0400).
- Profile: `<job>/profile/user/registrymodifications.xcu`.
- Outputs: `<job>/converted/input.docx`, `<job>/preview/input.pdf`.
- Every invocation starts with `-env:UserInstallation=<file URL to job/profile> --headless --nologo --nodefault --norestore`.
- Remaining arguments are `--version`, or `--convert-to 'docx:Office Open XML Text' --outdir <job>/converted <job>/input.doc`, or `--convert-to 'pdf:writer_pdf_Export' --outdir <job>/preview <job>/input.doc`.
- `cwd=<job>`; POSIX process group; no shell. Environment allowlist: `PATH`, per-job `HOME`, `TMPDIR`, `XDG_CACHE_HOME`, `LANG=C.UTF-8`. Provider/API environment variables are not inherited.
- Private profile disables macro execution and active content, sets macro security level 3, blocks untrusted referrer links, and disables Writer link/field/chart updates.
- Each invocation has a 90-second deadline and bounded captured output. Cancellation sends group TERM then KILL; early parent exit still triggers group KILL. Resolution waits for process close, then only that job's temporary directory is removed. Other imports/user files are not cleaned.
- A zero exit code without valid output is not success. PDF failure is an explicit issue while the validated editable semantic view may still import.

These settings are defense in depth, **not an OS sandbox**. The macOS wrapper must deny network and non-job document access, allow only required bundled runtime resources, and fail closed when its sandbox is unavailable. Linux fixture tests cannot establish macOS sandbox, signing or relocation behavior. Production runtime version/checksum/licensing research is in `docs/document-pipeline-research.md`; runtime packaging is owned outside this module.

## Limits and honest boundaries

- Input 64,000,000 bytes; ZIP at most 5,000 entries, 64,000,000 per part and 256,000,000 total uncompressed declared bytes. EOCD count preflight, path/relationship traversal, symlink and encryption rejection. No archive extraction to disk.
- XML max 16,000,000 bytes, depth 128, 200,000 tags; no DTD/entities. Current text/XML support is UTF-8; alternate legacy text encodings are not guessed.
- Table max 2,000 rows / 1,000 grid columns. CFB sector/tree/stream chains are bounded and cycle-checked. HTML/Markdown max 32,000,000 characters, with contract block limits.
- Imported PNG/JPEG/GIF/WebP are signature-identified and preserved but remain `unverified`: this module does not pretend a magic check is full decoding. Native/media verification must establish actual decode before marking `verified` or using them as verified reference images. Unsupported vectors/metafiles retain original asset links and placeholders. Audio/video are not marked verified either.
- Exact page geometry, Word style inheritance, numbering definitions, tracked-change acceptance state, floating wrapping and editable equations/OLE/SmartArt are not lossless. Lists and floating content carry review issues; unsupported content retains its original. This is a semantic content editor/importer, not a Word roundtrip engine.
- Current genuine DOC fixture was generated by **LibreOfficeDev 26.8.0.0.alpha0** (commit `2c87e51eeaa2b413ff4ae097b2705eea1995d8e5`). The actual Linux converter tests use that alpha runtime, explicitly report it in provenance and emit `development_converter`. This is not acceptance evidence for the pinned stable macOS runtime.
- Synthetic macro tests check inventory and that the real converter sees its hardened configuration; they do **not** claim to have executed a comprehensive malicious macro exploit corpus.
- Publish happens only after parse/validation. On publish I/O failure, already-published content-addressed assets are retained rather than deleted (another import may share them). The caller owns atomic project/document persistence and generation invalidation.

## Verification

`node --test tests/document/*.test.ts` exercises real DOC conversion, complex DOCX, moved-folder/metadata-stripped HTML, repeated imports, source/issue roundtrips, malicious XML/ZIP/CFB and paths, missing converter/output, secret-environment stripping, and cancellation including grandchildren.

At the 2026-10-27 07:54 UTC checkpoint: document 35/35, full `npm test` 121/121, and `npm run typecheck` passed. No native/package gate is implied by these Linux results.

## Integration closure — 2026-10-27 08:14 UTC

Fresh final scoped run: `node --test tests/document/*.test.ts` **45/45 passed**. No aggregate suite was rerun after the final scoped fixes. The last global typecheck saw concurrent `tests/generation/vision.test.ts` API-evolution errors, not document errors.

- A `mediaId`-only block now emits actual portable image markup, or verified-and-decoded audio/video. Incomplete/unverified video uses a clearly labelled cover/local-resource/online-link fallback; ordinary editable HTML never restores a trusted decoder verification result.
- The standard metadata footer includes collected media as ordinary links without adopting the library into body blocks. Media IDs reconnect on reopen. Existing generation-materialized media is not duplicated.
- Quoted source excerpts, before/after context, distinct quotes from the same page, and both cached local path plus original URL survive in readable HTML. Numeric newline entities preserve exact quotation whitespace through CommonMark raw-HTML parsing; no private JSON is used.
- HTML/Markdown reimport preserves all declared original copies plus the current source file. Same-folder local sources, originals, media and poster files are copied with content-addressed names; source HTML is copied as inert bytes, never recursively fetched or executed. Original SHA-256 mismatch, missing original or outside-folder symlink fails explicitly. Missing optional references create review issues.
- Reference-copy bounds: originals 64,000,000 bytes each, optional source files 128,000,000, media/posters 32,000,000, aggregate copied bytes 256,000,000. Relative links are rewritten to copied paths; no external URL is fetched.

Exact production files changed in this integration closure: `src/standard.ts`, `src/index.ts`, this README; regression tests in `tests/document/standard.test.ts` and `tests/document/import.test.ts`; fixture hashes added to the fixture README. No worker/native/contracts/service edits or commits.


## Explicit resource authority — 2026-10-27 08:24 UTC

A native single-file selection is **not** permission to read sibling files. HTML/Markdown import now requires `options.resourceRoot` from an explicit native directory grant whenever the parsed document contains any relative media, poster, explicit source record or original-file reference. The check runs before resolving or reading any referenced path, and fails the entire import with `Error.code = 'resource_grant_required'`. Its generic message includes no referenced path or private content. The native host may request directory consent and retry; the importer never invents or obtains consent itself.

An explicit grant must resolve to a directory containing the real input parent; invalid grants fail with `Error.code = 'resource_grant_invalid'`. An ancestor grant does not expand copy scope: each resource still must resolve inside the input's own parent directory, and outside-folder symlinks remain rejected. Documents containing no local references need no directory grant. Self-contained DOC/DOCX input bytes remain covered by the selected file grant, and their external relationships are never fetched.

All portability tests now pass their explicit granted source directory. Fresh final verification: **49/49 targeted document tests passed**, plus a document-and-tests-only TypeScript check. No aggregate test suite was run for this fix. Repository changes are limited to `packages/document/src/index.ts`, this README, and `tests/document/{adversarial,import}.test.ts`.

Ordinary relative hyperlinks are retained in their original blocks and do not authorize sibling-file reads or become research citations. When a link has no declared local media/source/original record, import adds a locatable `local_link_not_copied` review issue. Its target is not silently claimed portable; open it from the original location or explicitly import the needed attachment.
