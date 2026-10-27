# Packaged macOS runtime

## Supported target and entry point

`bash scripts/package-runtime.sh` runs only on **real macOS 26+ arm64** with Xcode command-line build tools. It performs no Homebrew, system, `/Applications`, or user-home installation. Intel, Rosetta and universal Maviso builds are **not tested or claimed**. The yt-dlp upstream executable itself is universal2; the rest of this delivery is arm64.

The script atomically publishes `dist/runtime` only after checks succeed. The native assembler copies this directory intact to `Maviso.app/Contents/Resources/Runtime`; the independent executables and the complete nested office bundle must retain their relative paths. No downloader runs at application startup.

```
Runtime/
  node/bin/node
  LibreOffice.app/                 # complete unmodified upstream bundle and notices
  bin/{ffmpeg,ffprobe,yt-dlp,soffice,soffice.mjs}
  policy/{soffice-policy.ts,soffice.sb,registrymodifications.xcu}
  licenses/                       # licenses, FFmpeg and yt-dlp source and FFmpeg config
  evidence/                       # versions, Mach-O closure and actual Mac smoke results
```

`runtime/artifacts.tsv` is the release input manifest. Every input uses an exact HTTPS versioned URL and SHA-256. Downloads use a private temporary file and atomic rename, reject symlinks, verify hashes before extraction/execution, and re-verify cache hits. A changed cache entry fails closed rather than silently replacing the pin. Delete the specifically reported bad cache entry to retry its download. No shell `eval` is used. Inputs are cached at `dist/runtime-downloads`. Failure diagnostics survive at `dist/runtime-diagnostics`. `node scripts/runtime-fingerprint.mjs` hashes sorted production paths and bytes (runtime tree, package/runtime shell scripts, and the fingerprint implementation itself). Assembly records `evidence/packaging-source.sha256` plus the per-file inventory; final app CI must compare that fingerprint with its own checkout before reusing a runtime artifact. Tests, docs and generated evidence are excluded.

## Pinned inputs and provenance

Research checked 2026-10-27 UTC. These are release-input pins. Actual macOS run 40470262848 verified all input checksums and the LibreOffice upstream signature, then failed FFmpeg compiler configuration; diagnostic run 40470762147 established `ld: library System not found` because no SDK sysroot was supplied. Later runs built FFmpeg successfully and verified its LGPL configuration. Run 40473969298 passed required dependency closure with the exact optional Firebird exception below, then hit a dyld bootstrap abort before the synthetic sandbox probe reached main. Fast A/B run 40477100079 isolated the missing permission to reading the root directory inode itself, `(literal "/")`, not its descendants; external file/network probes stayed denied. The production policy includes only that demonstrated literal. Full document smoke remains pending; no completed Mac runtime is claimed.

| Input | Download bytes | Evidence |
|---|---:|---|
| Node.js 24.22.1 darwin-arm64 tar.gz | 53,062,778 | [Official release checksums](https://nodejs.org/en/blog/release/v24.22.1), official Content-Length |
| LibreOffice 26.8.1 aarch64 DMG | 298,845,477 | [Official mirror manifest](https://download.documentfoundation.org/libreoffice/stable/26.8.1/mac/aarch64/LibreOffice_26.8.1_MacOS_aarch64.dmg.mirrorlist) |
| FFmpeg 8.1.3 source tar.xz | exact length pending; approximately 11 MiB | [Official release](https://ffmpeg.org/download.html), [official source](https://ffmpeg.org/releases/ffmpeg-8.1.3.tar.xz), [official detached signature](https://ffmpeg.org/releases/ffmpeg-8.1.3.tar.xz.asc). SHA-256 corroborated against [Homebrew's source formula](https://raw.githubusercontent.com/Homebrew/homebrew-core/master/Formula/f/ffmpeg@8.rb); local official binary fetch returned proxy 503; actual macOS run 40470262848 successfully downloaded and hash-verified this source. |
| yt-dlp 2026.10.26 macOS standalone | 37,466,304 | [Immutable official release](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.10.26), [official SHA-256 listing](https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.26/SHA2-256SUMS) |
| yt-dlp 2026.10.26 source tar.gz | 6,019,106 | same release checksums; includes main source/license |
| yt-dlp third-party notices, immutable commit `f264a6cbd1f630894da0f368df00f8aae50140e0` | 243,550 | [Exact upstream notice](https://raw.githubusercontent.com/yt-dlp/yt-dlp/f264a6cbd1f630894da0f368df00f8aae50140e0/THIRD_PARTY_LICENSES.txt); downloaded and SHA-256 verified locally |

FFmpeg 8.1.3 is the current patch on the supported 8.1 branch in the checked official listing, not an assertion of zero vulnerabilities. Recheck security advisories before distributing a release; updates require new pins and a complete rerun. A clean runtime assembly is estimated at **8–20 minutes**, mostly FFmpeg compilation, with approximately 407 MB of downloads. This is an estimate, not a measured benchmark. `evidence/installed-kib.txt` reports actual installed runtime size.

## FFmpeg build and dependency closure

`runtime-ffmpeg.sh` builds upstream FFmpeg as independent static ffmpeg/ffprobe executables with GPL, nonfree, version3, auto-detection, FFplay, network access, debug and documentation disabled. It explicitly enables macOS VideoToolbox/AudioToolbox and system zlib/bzip2. No x264, x265, Homebrew or downloaded codec dependency is included. The capture layer delegates permitted HTTP downloads to yt-dlp native downloaders and uses bundled FFmpeg for local checking/muxing.

The complete original FFmpeg source archive, unmodified source license, build script, exact configure invocation, `config.h` and `ffbuild/config.mak` ship with the binary. This permits rebuilding the independent executables without access to private application code. Users are not prohibited from replacing/debugging these independently licensed tools. Build inputs/configuration are reproducible; byte-for-byte reproducibility across different Xcode versions has not been claimed.

`runtime-verify.sh` records OS/Xcode/runtime versions, rejects unsupported architecture, checks every nested Mach-O object's dependencies with `otool -L`, rejects Homebrew/user-local absolute dependencies and out-of-bundle symlinks, and requires supported-runtime non-system libraries to be present. **One exact upstream optional exception is recorded, not called green:** `LibreOffice.app/Contents/Frameworks/intl/libfbintl.dylib` has unresolved `@rpath/lib/libfbclient.dylib` in the verified official 26.8.1 arm64 bundle. This Base/Firebird database plugin is outside Maviso features. The exception requires the exact pinned upstream DMG digest, records the individual dylib digest, and cannot match any other dependency or path. `fullLibreOfficeClosure` remains false; no all-LibreOffice-features closure claim is made. DOC import and DOC/DOCX/PPTX/HTML PDF smoke tests are mandatory despite this exception. The upstream bundle is never patched or re-signed to hide it. Read `evidence/link-closure.json` alongside the raw output. The build preserves LibreOffice's upstream nested signature; only locally compiled FFmpeg executables receive local ad-hoc signatures. The native assembler is responsible for sealing the final app inside-out and verifying the final relocated app. Formal signing/notarization is intentionally outside this build, per current authorization.

## Converter isolation boundary

The production converter path is **Runtime/bin/soffice**, never the nested office executable directly. This fixed wrapper removes caller environment variables and invokes only bundled Node. The JS validator requires an owned 0700 `.maviso-import-*` working directory; accepts only the exact headless/version/DOCX/PDF argument shapes; also accepts owned 0700 `.maviso-generation-*` jobs with fixed document.pptx/docx/html inputs, matching impress/writer PDF filters and fixed preview output; confines profile, fixed `input.doc` and output directories to that job; and rejects symlinks and extra switches. It overwrites the job profile with macros/active content disabled and external-link updates blocked.

The wrapper then executes the actual office process through `/usr/bin/sandbox-exec` using a deny-default policy. No network permission, arbitrary home/file-content access, Keychain service, or unrestricted executable permission is granted. The dyld bootstrap may read the root directory itself, not arbitrary descendants. Other read permissions cover the office bundle, `/System/Library` (not the broader `/System/Volumes/Data` user-data alias), system libraries/resources and system fonts. File-content writes are limited to the exact private job (plus `/dev/null`). A small explicitly named set of OS font/UI/preferences Mach services is allowed; there is no blanket Mach lookup rule. The worker's process-group cancellation remains effective across the wrapper and office child. Missing sandbox support is a hard failure, not a fallback to unsandboxed conversion.

**Headless/safe-mode flags are not the security boundary.** macOS 26 policy compatibility and document behavior must be demonstrated by the actual Mac CI run. This is a process sandbox, not a claim that the whole Maviso app has an App Sandbox entitlement.

## Actual-Mac acceptance checks

`tests/runtime/mac-smoke.mjs` is invoked by assembly and writes `evidence/mac-smoke.json`:

- Compiles a small synthetic probe; unsandboxed positive control reads/writes a synthetic outside-job file and connects to a local test server. The same probe under the production policy must fail external read, external write (also through the Data-volume alias), network, while retaining job-local writes. A separate Security.framework control creates one uniquely named synthetic CI Keychain item, proves unsandboxed retrieval succeeds, requires sandboxed retrieval to fail, and deletes that exact item. Name-only bootstrap lookup is not treated as independent Keychain-denial evidence.
- Executes the bundled wrapper on the checked-in genuine binary DOC fixture and requires nonempty DOCX and valid PDF outputs; records the actual stable LibreOffice version. Separate original DOCX, PPTX and HTML inputs must also produce PDFs through their explicit sandboxed generation jobs and matching Writer/Impress filters.
- Converts a synthetic ODF with a Basic OnLoad sentinel and external file/network image references under the wrapper; requires PDF output and absence of the macro sentinel. **The macro activation positive control is not yet established, so this alone is not complete proof of macro resistance.** The fixture is intentionally ODF in a `.doc` filename solely for adversarial format sniffing, never used to claim binary DOC support.
- Runs bundled ffprobe and strict FFmpeg decode against a checked-in synthetic MP4 and runs yt-dlp with plugins/config/remote-components disabled and bundled Node selected.

No live platform video, copyrighted sample, real user file, private credential or untrusted document is executed outside the sandbox. The test uses only original synthetic fixtures. A separate authorized VOD capture integration test is still needed; packaging's version check is not a live-platform success claim.

## License/source and distribution gates

The full upstream office application and bundled notices remain unmodified. Exact LibreOffice covered source 26.8.1.1 is available at the [official source release](https://download.documentfoundation.org/libreoffice/src/26.8.1/libreoffice-26.8.1.1.tar.xz), 302,435,508 bytes, SHA-256 `296ba78e7ab0d381b94c3d6342f4ebb2320ee5097ca58781b9b744cab90b9785`, as reported by its [official mirror manifest](https://download.documentfoundation.org/libreoffice/src/26.8.1/libreoffice-26.8.1.1.tar.xz.mirrorlist). Before public redistribution, publish/retain the required corresponding sources alongside the release and review bundled-component notices; do not substitute an upstream URL for obligations that require distributor-provided access. No new font redistributions are added.

Local Linux tests verify the unsupported-host guard, strict argument policy and pinned manifest/cache integrity. They do **not** substitute for actual macOS evidence. Final relocated-app launch, fresh user account/no developer installation, full macro activation control, independently authored Word compatibility, quarantine/Gatekeeper behavior and public-distribution source review remain separate gates.
