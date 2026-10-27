# DOC and complex DOCX import research

Research date: 2026-10-27 UTC. **Proposal and isolated evidence only; not production implementation or Task 0 approval.** Read against the full supplied development specification, especially §§5, 13–17. The user's newer requirement adds genuine legacy binary `.doc` support to the input table; `.docx` renamed to `.doc`, text extraction, or requiring an installed office suite do not meet it.

## Decision

**Recommended:** bundle an architecture-matched LibreOffice runtime for binary DOC conversion and source preview; parse original DOCX directly with a namespace-aware OOXML walker. Preserve the exact input, separately store converted derivatives, and make unsupported content visible as source-linked placeholders. A successful converter exit code is not evidence of content completeness.

Do **not** normalize every DOCX through LibreOffice before extraction. In the actual cloud spike, direct DOCX reserialization by the hardened renderer dropped an equation and an unknown extension while exiting successfully. In the legacy DOC route, a cached equation preview survived as EMF, but editability did not. The original OOXML inventory still exposes both. The original `.doc` also needs a pre-conversion CFB inventory, not only inspection of the converted DOCX.

No production document package, dependency installation, repository creation, push, credentials, or AI calls were performed. Research artifacts are under `artifacts/research/document-import-spike/`.

## Options considered

| Approach | Advantage | Why or why not |
| --- | --- | --- |
| Bundled LibreOffice + original OOXML/CFB inventory | Real DOC import, broad existing filters, local PDF rendering; original DOCX media and structures remain accessible | Recommended. Large runtime and a real Mac packaging/security gate; conversion may alter content |
| Mammoth + small binary text extractor | Small and easy semantic HTML | Insufficient alone: Mammoth is DOCX-only, ignores some table formatting, and warns about complex conversion and unsafe output. A binary text extractor does not preserve required layout objects. [Mammoth](https://github.com/mwilliamson/mammoth.js) |
| New native binary DOC parser or Java HWPF stack | More direct control of legacy structures | Not the shortest dependable route. MS-DOC is its own binary format, not zipped XML; a new implementation creates substantial compatibility work. A second parser may later serve as an independent inventory oracle, not a replacement for layout rendering. [MS-DOC specification](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-doc/ccd7b486-7881-484c-a137-51170af7cc22) |

LibreOfficeKit is also a possible later bridge, but embedding its ABI is unnecessary for the first converter. A short-lived isolated process is a smaller failure boundary. Do not build a custom “tiny Writer” distribution before the unmodified app bundle works.

## Pinned dependency proposal

These are **proposed exact pins**, not an installed lockfile or an assertion that their Mac binaries have been tested. Generate and commit the transitive lockfile, integrity hashes and SBOM only after Task 0 authorizes implementation; recheck advisories at release.

| Component | Exact proposed version | Role and license evidence |
| --- | --- | --- |
| LibreOffice | **26.8.1**, upstream source **26.8.1.1** | Bundled `.doc` conversion and PDF preview. MPL-2.0 primary license plus the exact distribution's third-party notices. [Download](https://www.libreoffice.org/download/), [source release](https://www.libreoffice.org/download-other/), [licenses](https://www.libreoffice.org/licenses/) |
| Node.js | **24.22.1 LTS** | Shared on-demand task runtime, not a second document-only daemon. Official security release dated 2026-10-21; arm64 and Intel macOS archives exist. [Official release and checksums](https://nodejs.org/en/blog/release/v24.22.1) |
| `yauzl` | **3.4.0** | Lazy ZIP part reads; MIT. Enforce application quotas in addition to its entry validation. [Pinned manifest](https://raw.githubusercontent.com/thejoshwolfe/yauzl/3.4.0/package.json), [API](https://raw.githubusercontent.com/thejoshwolfe/yauzl/3.4.0/README.md) |
| `saxes` | **6.0.0** | Namespace-aware streaming XML; ISC. Explicitly reject DTDs, bound depth/text, do not interpret links. [Pinned manifest](https://raw.githubusercontent.com/lddubeau/saxes/v6.0.0/package.json) |
| `cfb` | **1.2.2** | Read-only compound-storage directory/object inventory, not a DOC semantic parser; Apache-2.0. Isolate and bound untrusted input; lock registry integrity before adoption. [Maintainer manifest](https://raw.githubusercontent.com/SheetJS/js-cfb/master/package.json) |
| Mammoth | **1.13.0**, optional, not required | Semantic comparison helper only; never the authoritative loss detector. BSD-2-Clause. Excluding it initially avoids a second overlapping document AST. [Version manifest](https://raw.githubusercontent.com/mwilliamson/mammoth.js/1.13.0/package.json), [project](https://github.com/mwilliamson/mammoth.js) |

Do not copy the older `yauzl 3.2.0` pin: its timestamp-parser crash was fixed after that version. The maintainer's current changelog documents the repair. [Maintainer changelog](https://raw.githubusercontent.com/thejoshwolfe/yauzl/3.4.0/README.md)

### Binary download manifest

Download these **during release assembly**, never by asking users to install Homebrew, Node, Word, LibreOffice or Java. Pin URL and expected SHA-256, verify the downloaded bytes, then archive the checked release inputs.

| Artifact | SHA-256 |
| --- | --- |
| `LibreOffice_26.8.1_MacOS_aarch64.dmg` | `ca074e0b13571efb30a31fc531c5f95e997030637325e5d5de92d67aefdf0dfc` |
| `LibreOffice_26.8.1_MacOS_x86-64.dmg` | `4c7464313a529e9074400cbcdc894fc40ac4ef9421ded03b16b5a78d12cb155e` |
| `node-v24.22.1-darwin-arm64.tar.gz` | `89c682593d76cd44233fa53b1563264e7de9cbb189cad169135c5b4fadfbc0a7` |
| `node-v24.22.1-darwin-x64.tar.gz` | `d132557e7ee2b85af08b0c8c34338e65c6430f2238d01f727728ef42dc83b035` |

LibreOffice URL roots: `https://download.documentfoundation.org/libreoffice/stable/26.8.1/mac/aarch64/` and `…/mac/x86_64/`. Node root: `https://nodejs.org/dist/v24.22.1/`.

The arm64 LibreOffice hash/size were read from the [upstream mirror manifest](https://download.documentfoundation.org/libreoffice/stable/26.8.1/mac/aarch64/LibreOffice_26.8.1_MacOS_aarch64.dmg.mirrorlist): **298,845,477 bytes** (displayed as 285M). Intel hash and both architecture URL spellings were verified against the [Homebrew-maintained cask](https://raw.githubusercontent.com/Homebrew/homebrew-cask/master/Casks/l/libreoffice.rb); the upstream Intel checksum endpoint was inaccessible to this research tool. Node hashes came from its [official signed checksum listing in the release page](https://nodejs.org/en/blog/release/v24.22.1). **None of these Mac archives was downloaded or byte-verified here.** Intel upstream checksum verification remains a release gate.

Official LibreOffice requirements list macOS 11+, Intel/Apple silicon and up to 800 MB disk. That is not a measured Maviso installed size; plan for roughly a full office runtime plus Node and app assets, then measure per architecture. Do not advertise a small package or count the SDK as the runtime. Java is required only for certain LibreOffice features, notably Base; the proposed Writer conversion does not add a user Java prerequisite. [System requirements](https://www.libreoffice.org/system-requirements/)

## Mac bundling and relocation gate

Proposed layout:

```text
Maviso.app/Contents/
  MacOS/Maviso
  Helpers/LibreOffice.app/Contents/…       # complete, same internal layout
  Helpers/node                            # matching architecture
  Resources/worker/…                     # compiled JS, lockfile/license metadata
  Resources/ThirdPartyNotices/…
```

Start with **separate arm64 and x86_64 builds** if both architectures are in the release scope. Do not assume Rosetta or combine selected dylibs from both packages. macOS 26 is the Maviso target; LibreOffice's older minimum does not lower that target.

Proposed assembly sequence, to be executed on the Mac build environment:

1. Verify DMG checksum; mount read-only with `hdiutil attach -readonly -nobrowse` at a private mount point.
2. Copy the complete `LibreOffice.app` using `ditto` to `Contents/Helpers/LibreOffice.app`, preserving symlinks. Detach the DMG. Do not copy only `soffice` or install into `/Applications`.
3. Locate the executable from `Bundle.main`, then run its absolute `Contents/MacOS/soffice` path using an argument array. Never search PATH, call `open -a LibreOffice`, or interpolate user filenames into a shell command.
4. Inspect `file`, `lipo -archs`, `otool -L`, app `Info.plist`, `--version`, executable modes and symlinks. Missing libraries or architecture mismatches fail assembly.
5. Keep user profile, output, cache and crash files **outside** the signed app, in a private job directory. Treat the bundled runtime as read-only; do not run its updater or extension installer.
6. Verify nested code and the outer app with `codesign --verify --deep --strict`. Sign in the correct inside-out order if needed; do not use `codesign --deep --force` as the signing design. Preserve upstream signatures where compatible, and test the actual final signed artifact. Hardened runtime/library validation/entitlements are not solved by ad-hoc signing.
7. Test relocated app names and paths (spaces/Chinese), a read-only bundle, a fresh account with **no office suite**, offline startup, concurrent installed LibreOffice, app translocation/quarantine, cancellation and crash cleanup. For distribution, test notarization/stapling/Gatekeeper only after the release channel and signing authority are approved.

Evidence for relocation is partial, not a blanket compatibility claim: the official installer copies an app bundle; upstream bootstrap paths are based on `$ORIGIN` and internal relative directories. The nested-path, sandbox and final signature behavior still need a real Mac run. [Install instructions](https://www.libreoffice.org/installation-instructions/), [pinned bootstrap source](https://raw.githubusercontent.com/LibreOffice/core/libreoffice-26.8.1.1/instsetoo_native/CustomTarget_setup.mk)

Apple identifies `Contents/Helpers` as a code location and requires nested code to be valid before the outer signature is made; its signing note also warns against treating helper code as ordinary resources. [Apple TN2206](https://developer.apple.com/library/archive/technotes/tn2206/_index.html)

### Redistribution checklist

Ship LibreOffice's exact bundled `LICENSE`/`NOTICE` materials and third-party notices. Make its corresponding covered source available and tell recipients how to obtain it; retain modifications if any. MPL permits a larger work under different terms subject to the covered-code obligations; do not interpret that as a waiver of bundled third-party terms. Do not imply The Document Foundation endorses Maviso or replace license notices with Maviso branding. Confirm source availability and trademark handling before public distribution. [LibreOffice licenses](https://www.libreoffice.org/licenses/)

Record all bundled fonts separately. Do not redistribute Microsoft fonts merely because a developer's machine has them; using macOS fonts and recording substitutions is different from bundling them. This research did not select or clear any new font distribution.

## Import pipeline and no-silent-loss rules

1. **Acquire and identify.** Read only the selected file capability. Hash and preserve original bytes. Detect genuine DOC using CFB/WordDocument signatures, and DOCX via OPC content types/relationships—not extension alone. Distinguish RTF/HTML disguised as `.doc` and encrypted OOXML in a CFB container. Password-protected inputs need a separate user-mediated path; never bypass protection.
2. **Inventory before transformation.** DOCX: list package parts/relationships, body structures, footnote/endnote links, drawings, VML, OMML, charts, SmartArt, embedded objects and unhandled content. DOC: list compound streams/storages, especially `ObjectPool`, embeddings and VBA; keep stream identifiers as available source locators. CFB inventory is not enough to guarantee that every legacy layout object has been recognized.
3. **DOC only:** run the bundled converter to a new `normalized.docx`, and separately render the **original DOC** to a reference PDF. Label both as LibreOffice-derived. Preserve conversion version and diagnostics. Never overwrite the input; never treat PDF page numbers as Word's original page numbers.
4. **Parse original DOCX / normalized DOCX** into the same recursive block model. Keep `part + stable XML path + relation ID` source locators. For converted DOCX, label locators as converted positions, not exact binary offsets.
5. **Reconcile inventory and output.** Every supported content object has a block; every unsupported object has a visible placeholder, reason and original-source link. A binary embedding without a reliable anchor gets a **document-level** placeholder with storage path, not an invented page number. Detected/possible conversion loss produces a visible review issue, never a green “fully preserved” status.
6. **Save standard output.** Standalone HTML + relative `assets/` and `sources/` links retain tables, notes, placeholders and source originals even if app cache is deleted. Unknown embedded binaries remain inert; no automatic opening or activation. Markdown uses HTML for complex tables or offers the HTML version.

### Required OOXML handling

- Traverse `w:body` and each table cell **in document order**, recursively; do not collect all paragraphs first and append tables afterwards.
- Interpret `w:tblGrid`, `w:gridSpan`, `w:vMerge`, row omissions and legacy horizontal merges. Track grid coordinates separately from rendered cells. Serialize actual `rowspan`/`colspan`; reject inconsistent merges into review items rather than shifting values silently.
- A cell contains a list of blocks, including nested tables, paragraphs and drawings. It is never just a string. Media relationship resolution is relative to the owning part, including footnotes, headers and footers.
- Preserve image bytes, alt text, crop/extent metadata, captions and anchor type. Floating layout may become a noneditable reference with an explicit limitation; it must not vanish.
- Resolve note references by ID, including tables/images inside notes; do not append disconnected footnote text without backlinks.
- Numbering/styles, tabs/breaks, text boxes, comments/revisions and fields require explicit support levels. Do not execute fields or present inferred headings as original structure.
- OMML and unsupported objects retain source XML/part provenance in the original. Preserve EMF/WMF source bytes too; do not assume WKWebView can display them. Use a verified safe PNG/PDF derivative or an explicit source-linked placeholder. Render a safe editable form only if reliable; otherwise show an inert placeholder or verified preview. Unknown markup must not be mistaken for empty content.

The package/part model is supported by Microsoft's [WordprocessingML structure documentation](https://learn.microsoft.com/en-us/office/open-xml/word/structure-of-a-wordprocessingml-document); the exact Maviso block/coverage rules above are implementation proposals.

## Safe converter invocation

Official filters are `MS Word 97` for binary DOC, `Office Open XML Text` for current DOCX and `writer_pdf_Export` for PDF. CLI flags and `-env:UserInstallation` are documented; `--safe-mode` means troubleshooting, **not** a security sandbox. [Filter table](https://help.libreoffice.org/latest/en-US/text/shared/guide/convertfilters.html), [CLI parameters](https://help.libreoffice.org/latest/en-US/text/shared/guide/start_parameters.html)

```text
<bundled soffice>
  -env:UserInstallation=file:///private/<unique-job>/profile
  --headless --nologo --nodefault --norestore
  --convert-to "docx:Office Open XML Text"
  --outdir <private-output-dir> <read-only-input-copy.doc>
```

Use a fresh prewritten profile with `org.openoffice.Office.Common/Security/Scripting`:

```text
DisableMacrosExecution = true
DisableActiveContent = true
MacroSecurityLevel = 3
```

The pinned upstream schema defines the first switch as the global macro disable and the second as OLE/DDE active-content disable. This is stronger than assuming headless mode prevents macros. **The second switch has a demonstrated equation-fidelity cost in the cloud build. Keep it for untrusted inputs until a stronger, tested isolation/rendering alternative exists; compensate with original inventory and placeholders, not silent removal.** [Pinned security schema](https://raw.githubusercontent.com/LibreOffice/core/libreoffice-26.8.1.1/officecfg/registry/schema/org/openoffice/Office/Common.xcs)

A later minimal UNO helper can additionally load with `MacroExecutionMode=NEVER_EXECUTE`, `UpdateDocMode=NO_UPDATE`, hidden/read-only mode and a rejecting interaction handler. Those are API properties, **not invented CLI flags**. Prefer an isolated private IPC endpoint, not an unauthenticated TCP UNO listener. [Macro mode](https://api.libreoffice.org/docs/idl/ref/namespacecom_1_1sun_1_1star_1_1document_1_1MacroExecMode.html), [update mode](https://api.libreoffice.org/docs/idl/ref/namespacecom_1_1sun_1_1star_1_1document_1_1UpdateDocMode.html)

Additional required defenses:

- Separate least-privilege converter process; no network, credentials, arbitrary directories, or user-configured extensions. The actual macOS sandbox/child-process behavior is a **validation gate**, not something this Linux run proves.
- Bound input bytes, inflated ZIP total, per-part size, entry count, XML depth, CFB allocation chains, conversion wall time and memory. Reject traversal, duplicate ambiguous paths, symlinks, invalid relationship targets and DTDs.
- Never fetch external relationships during import. Treat hyperlinks as data and restrict saved HTML URL schemes. Produce HTML from escaped structured data, not raw document XML or untrusted converter HTML.
- One private profile per concurrent process. On cancel/timeout terminate the whole child process group, await exit, then clean only that job's files.
- Require nonempty expected outputs with valid container signatures/required parts and semantic coverage. Exit zero alone is insufficient. Publish only by atomic rename after validation.
- Run no public or user-supplied document through the experiment's relaxed active-content setting. The one relaxed step below creates a known synthetic fixture only.

## What actually ran

Environment: Linux x86_64, glibc 2.41; existing `soffice` wrapper at `/opt/codex/runtimes/codex-primary-runtime/dependencies/bin/override/soffice`. Runtime:

```text
LibreOfficeDev 26.8.0.0.alpha0
2c87e51eeaa2b413ff4ae097b2705eea1995d8e5
```

This is **not** the proposed stable Mac dependency. Existing Python tooling: python-docx 1.2.0, lxml 6.1.1, Pillow 12.3.0, PyMuPDF 1.26.6. No installation was needed. `swift` was not available. The local headless distribution measured 516 MB; that Linux number is not a Mac package estimate.

`generate_fixture.py` was run twice; both runs produced the same source hashes. Source text and PNG are newly generated synthetic content, not copied sample documents. Fixture generation uses macros disabled and, only for serializing its known equation into genuine DOC, `DisableActiveContent=false`; the subsequent DOC import/preview experiments enable the active-content block.

| Check | Actual result |
| --- | --- |
| DOCX → genuine `.doc` | Process exit 0; CFB magic `D0 CF 11 E0 A1 B1 1A E1`, `WordDocument`, table-stream and `ObjectPool` markers present |
| DOC → normalized DOCX / PDF | Both processes exit 0; valid ZIP/DOCX and PDF outputs |
| Top-level plus nested table | 2 total tables; 1 nested retained |
| Horizontal and vertical merge | 3-column span plus 2-row vertical merge retained |
| Cell image | 1 retained; original PNG SHA-256 unchanged |
| Number and mixed Unicode text | `12345.67`, Chinese and Greek text retained |
| Linked footnote and endnote | Both resolved texts retained; IDs allowed to renumber |
| Original DOCX | Hash unchanged by all conversions |
| Legacy equation representation | **EDITABILITY LOSS:** 1 source OMML equation becomes 0 OMML; the genuine DOC’s cached equation survives as `word/media/image2.emf` and is visible in the normalized/PDF previews |
| Direct DOCX equation | **CONTENT LOSS:** hardened DOCX → DOCX/PDF drops the equation with no preview; the one-setting experiment reproduces it |
| Unknown extension | **FAIL:** 1 intentionally ignorable unknown extension becomes 0 after conversion |

All five conversion commands exited 0 in the latest recorded run, taking roughly 0.7–0.9 seconds each on this small fixture. This is not a performance benchmark. The semantic preservation script exits **1**, deliberately retaining the failed editable-equation-count check: **12 of 13 checks pass, not an editable/lossless pass.** In the legacy route this failure denotes a representation change, not disappearance of its cached visual. The unknown extension is a separate inventory negative, not a real-world SmartArt test.

A one-variable comparison kept `DisableMacrosExecution=true` and changed only active-content blocking. DOCX reserialization contained **0 equations when blocked, 1 when unblocked**, locating the fidelity loss at the renderer's active-content policy. Visual QA distinguishes the paths: the skill renderer shows the original equation; the normalized legacy DOCX and original-DOC PDF show its cached visual; the hardened direct-DOCX PDF omits it. The cell-image layout also changes. Thus “same media bytes” does not mean pixel-identical layout.

Evidence: `conversion-evidence.json`, `active-content-comparison.json`, `spike.stdout.log`, `spike.stderr.log`, generated `.doc`/`.docx`/PDF files and `qa-source/page-1.png`, `qa-normalized/page-1.png`, `original-preview/page-1.png`, `source-preview/page-1.png`. The QA PNGs were opened and inspected. No macro sentinel, Mac sandbox, stable release, Word compatibility or signed app test was run; do not infer those passes.

## Integration tests after Task 0

1. **Deterministic structure fixtures:** simple/no-title text; numbering restarts; horizontal/vertical and irregular merge grids; depth-3 nested tables; cell images; multiple image relationships; footnote/endnote content and backlinks; headers/footers; floating drawings; equations; VML textbox; chart/SmartArt/OLE; unknown extension; revisions/comments. Assert text/numbers, object inventory, media hashes, order and source locators—not only screenshots.
2. **Legacy corpus:** retain this generated binary DOC and obtain independently authored Word 97–2003 examples, with original render references and manifests. Add a real embedded equation/object fixture. Do not use only LibreOffice-generated roundtrips as the interoperability oracle.
3. **Loss detection:** remove a media part, change a merge, strip a note and hide an unsupported object. Each mutation must make the coverage check fail or produce a visible review placeholder. Verify a binary ObjectPool item removed by conversion still has an original-source placeholder; absence of that mapping blocks a complete-support claim.
4. **Adversarial inputs:** malformed/truncated CFB and ZIP, XML bombs/DTDs, traversal/duplicate entries, external image/file URLs, macro/event sentinel, DDE/linked object, encrypted documents, huge tables, corrupt images. Assert no network, no sentinel effect, no unauthorized read/write, bounded failure and preserved original.
5. **State/failure paths:** converter missing, incorrect architecture, profile collision, crash, timeout, cancellation, disk full, unwritable destination and output-file absence despite exit zero. No fake success and no overwrite of prior user files.
6. **Standalone save:** save HTML+assets+sources, clear app cache, relocate the folder, reopen offline in a normal browser, then reopen Maviso. Check merged/nested tables, note links and placeholders without private JSON.
7. **Mac release test:** repeat with pinned arm64/Intel runtime as applicable, clean macOS 26 account, no installed Word/LibreOffice/Node, moved app path, cold and warm runs. Record runtime/font versions, output semantics, RSS/timings and reviewed screenshots. Open generated Office files in the actual declared target office application before claiming compatibility.

### Public fixture licensing

Prefer original synthetic fixtures for redistributable regression tests. Apache POI has a public `test-data/document` corpus and documents its Apache-licensed project contributions, making it a useful discovery source—not automatic proof that every historic binary attachment has suitable provenance. Before copying a specific file, pin commit/path/hash, review its per-file notices and submission provenance, inspect for personal data, retain LICENSE/NOTICE and record allowed use. If provenance is unclear, do not redistribute it; use a newly generated equivalent or a user-authorized private acceptance sample. [POI test data](https://github.com/apache/poi/tree/trunk/test-data/document), [contribution/license guidelines](https://poi.apache.org/devel/guidelines.html), [ASF license FAQ](https://apache.org/foundation/license-faq.html)

## Remaining gates

- Native Task 0 first; this document does not authorize bypassing it.
- Download/hash/signature-check and relocate the pinned Mac bundles; prove no external office/runtime dependency.
- Implement and test original-content inventory/coverage, especially binary DOC object mapping. This research has not created it.
- Resolve the active-content/equation tradeoff with safe placeholders first; never weaken protection silently to make the count green.
- Complete adversarial security checks, licensing inventory, independent legacy corpus and actual target-office compatibility checks before product claims.
