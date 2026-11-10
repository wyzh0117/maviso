# Runtime source addendum

This additive source package now describes production runtime fingerprint `7e889c6bc7b318bebefc87fa1f5ebbac5d955a0670eff9ba9606b1d4b73e2582`. It contains 43 addendum inputs plus one separately scoped LibreOffice 26.8.1.1 core source archive. The clean yt-dlp binary and its derivative source archive are exact-hash local-cache inputs; packaging fails closed when either is unavailable. The generated addendum has been checked against all 43 input hashes and byte lengths. Earlier `c29f21c1…` runtime and candidate records below are dated historical checkpoints, not the current Runtime identity. A private delivery does not remove third-party source obligations or complete the broader redistribution review.

## Exact yt-dlp inventory and license boundary

The original upstream [2026.10.26 README](https://github.com/yt-dlp/yt-dlp/tree/f264a6cbd1f630894da0f368df00f8aae50140e0#licensing) identifies its **combined standalone executable as GPL-3.0-or-later**, although yt-dlp's own code is Unlicense. The current executable is a locally built arm64 derivative, not the upstream release binary; the clean source archive omits the Shahid extractor source. This source inventory does not purport to relicense unrelated Maviso code.

The current `yt-dlp_macos` SHA-256 is `9667d2822ce3bc2e39a4f1097dbae2582b36622c24c08619f07815e7768645f1` (22,471,296 bytes). It is a locally built macOS arm64 executable from the source archive pinned below, reports yt-dlp 2026.10.26 and CPython 3.14.7, and passes strict local code-signature verification. Its PyInstaller archive was parsed **without executing it**. `tests/runtime/inspect-ytdlp-archive.py` refuses any other digest, confirms arm64-target component versions and rejects any `Shahid` module name. The embedded full third-party notice digest matches the pinned notice (`472aefe951c7db35e1657c1d13fd337140511ed6f2b329205105ad441c5a02b7`). The ad-hoc signature is not an Apple Developer ID signature or notarization.

| Actual component | Exact version | Terms/source treatment |
|---|---|---|
| Mutagen | 1.48.1, confirmed code constants | GPL-2.0-or-later. Original complete sdist retained. |
| Certifi | 2026.10.23, confirmed code constants | MPL-2.0. Original complete sdist including certificate data retained. |
| CPython | 3.14.7, confirmed framework Info.plist | PSF-2.0 and embedded notices. Exact python.org source, Homebrew formula and sysconfig patch are retained. |
| PyInstaller build/bootloader | 6.22.0, pinned upstream build requirements | GPL-2.0-or-later **with bootloader embedding exception**; runtime hooks Apache-2.0. Original source and COPYING retained; no modified bootloader is asserted. |
| yt-dlp-ejs | 0.8.0, exact upstream requirements | Unlicense; original TypeScript/build source retained, with Astring1.9.0 MIT and Meriyah6.1.4 ISC original sources. |
| curl_cffi / curl-impersonate | 0.17.0 / 2.3.1, confirmed embedded metadata/strings | MIT; original sources plus exact native dependency sources and patches retained. |
| OpenSSL / zstd | 3.6.3 / 1.5.7, confirmed embedded version strings | Apache-2.0 / BSD-3-Clause option. Exact upstream sources, Homebrew formula and four patches are retained. |
| SQLite / XZ / mpdecimal | 3.53.4 / 5.8.3 / 4.0.1, confirmed in embedded libraries | Public-domain SQLite, public-domain XZ and BSD-style mpdecimal source inputs are pinned in the manifest. |

GNU Readline, libintl, libidn2 and libunistring entries in the generic upstream notice are explicitly **Linux-only**, not falsely identified as bundled macOS components. The macOS curl build also disables libidn2 by default. No Linux-only source packages are added merely because their license appears in the cross-platform notice.

To avoid claiming the combined-work source is just Mutagen and Certifi, the manifest also retains source sdists for observed bundled third-party Python module families, pinned PyInstaller hooks, native curl's BoringSSL/nghttp2/ngtcp2/nghttp3/c-ares/zlib/Brotli sources, and CPython's incorporated SQLite/mpdecimal/liblzma sources. The CPython Homebrew formula, sysconfig patch, OpenSSL formula and its four patches are listed as separate, hash-pinned inputs. Python's dynamic `/usr/lib/libbz2.1.0.dylib`, `/usr/lib/libffi.dylib` and libSystem are operating-system libraries, not independently redistributed binaries. The yt-dlp source archive is a derivative of upstream commit `f264a6cbd1f630894da0f368df00f8aae50140e0` with the Shahid extractor source omitted; the upstream release and original unmodified yt-dlp source archives are not included. The archive retains the upstream build scripts and locked requirements. The build used CPython 3.14.7, PyInstaller 6.22.0 and `python -m bundle.pyinstaller --target-architecture arm64 --clean`. Bit-for-bit rebuild equivalence has not been established.

All exact filenames, byte lengths, upstream HTTPS references, SHA-256 values and local-cache declarations are in `release/runtime-sources.json`, reproduced as `manifest.json` inside the addendum. PyPI sdists were checked against official version-specific PyPI JSON metadata; upstream curl native inputs were checked against pinned CMake SHA-256 values. The yt-dlp binary and derivative source archive are local-cache inputs verified against their exact hashes; no network fallback exists for those two inputs. Other exact upstream source archives can be reused from a verified local cache or downloaded by their pinned HTTPS URL. No downloaded source is executed during packaging. Source archives are retained intact, not extracted by the source-addendum script.

## FFmpeg reconstruction

The app already contains the original complete FFmpeg8.1.3 source, LGPL-2.1-or-later license, exact configure invocation, config.h/config.mak and build script. The addendum retains **both** Maviso's exact `scripts/runtime-ffmpeg.sh` and its `scripts/runtime-download.sh` checksum helper, plus the license checker, in their original relative layout. On a supported macOS ARM64 build machine with Xcode, the reproduction entry point is:

```sh
bash runtime-sources/maviso/scripts/runtime-ffmpeg.sh \
  /path/to/ffmpeg-8.1.3-source.tar.xz /private/build-dir /private/output-dir
```

Create `/private/output-dir/bin` beforehand. Use the source archive from `Runtime/licenses/ffmpeg`; the script verifies its exact digest before extraction. Build paths/Xcode versions can differ, so byte-identical output is not promised. Original source modifications: none. Maviso's runtime wrappers remain in the user's private application repository and are not substitutes for upstream source.

## Packaging and release integration

```sh
# All source inputs, including a reverified separate LO archive:
bash scripts/release-runtime-sources.sh --all release-download

# If the release workflow already fetches/verifies the exact LO core archive:
bash scripts/release-runtime-sources.sh --addendum-only release-download

# Validate the manifest only; no downloads:
bash scripts/release-runtime-sources.sh --check
```

Existing input files in `dist/runtime-downloads` are reverified and reused rather than redownloaded; wrong bytes or symlinks fail closed. The clean yt-dlp binary and derivative source remain required local-cache inputs with no network fallback. `--verify-only` and `--verify-addendum` check packaged files without network access. The source tar includes an internal SHA256SUMS inventory; `SOURCE-ADDENDUM-SHA256SUMS` records its outer digest. The script compares the production runtime fingerprint before packaging build helpers. It never tags, publishes or changes repository visibility.

**Remaining boundary:** this addendum concretely closes the identified yt-dlp macOS source/recipe gaps and the FFmpeg helper gap. LibreOffice remains the complete unmodified upstream bundle with notices plus its separately retained covered core source. The core archive alone is not a factual inventory of every LibreOffice external component's corresponding source; any wider redistribution/source-offer review must account for those notices, rather than claiming this yt-dlp addendum establishes all-LibreOffice legal clearance. Actual release upload and final-app acceptance are separate gates.

## Current candidate and regression checkpoint (2026-11-07)

- **Regression and update status (source HEAD `1148b600`):** the full Node suite passed 448 tests, 439 pass/0 fail/9 platform skips (evidence ID `SECURE-REGRESSION-R1-NODE`, file `node-final-r2.result.txt`); the full Swift suite passed 110/110 `MavisoNativeTests` (ID `SECURE-REGRESSION-R1-SWIFT`, file `swift-final-r2.result.txt`; integration harness compiled but did not run). Node used the existing `dist` helper binaries; the c29 Runtime smoke is separately recorded as ID `RUNTIME-C29-SMOKE`, file `mac-smoke-passed-c29f21.json`. Third candidate: ZIP digest prefix `c10cebd0…`, main executable prefix `851f884f…`, Runtime fingerprint `c29f21c18a13d1044e7ff5f0ae8e9b6c2bc36f326ce5468c138b58191da92c3b`; artifact record ID `20261106-delivery-updater`, file `rootfix-source-and-artifact-manifest.json`, SHA-256 `37f9ea6730be763720b41d80974c5e50e5b2f3a7a68e5343288fee7de92596af`. Tampered-signature rejection passed with the prior version and data digest unchanged (same ID, file `helper-negative-rootfix.json`). The manual private-download and client-signature installation path is implemented. In isolation, the helper returned exit 0 and the app rollback menu reported `rolledBack`; the corrected receipt binds the observed live `0.1.2 build 2` bundle on disk to main SHA `851f884f…` and the restored `0.1.1` bundle to `8310f0dd…`, with the synthetic sentinel unchanged. A separate isolated reopen of the restored old binary exited and cleaned up successfully; rollback itself does not relaunch it. The old `0.1.1` copy had no updater menu, so its update used the helper bootstrap; this does not verify an ordinary installer-menu update or touch the normal user profile. Evidence ID `20261106-delivery-updater`: `helper-update-rollback-rootfix.json` SHA-256 `7a06d6cbda1f6bdfcbf632b5ca29bce2e807dedfa5a800ef45b5954d1cc3b37d`; `helper-old-reopen-rootfix.json` SHA-256 `63b45440ecfedd502a305bdd6e63c50a1da55d0f082d363da6edb49dc9b1ed97`; tampered-signature rejection `helper-negative-rootfix.json` SHA-256 `0e1d1dfa87d4f37923dadfd9bce03d465d8e383bd8690dbae37d9718153d5eb9`; candidate manifest `rootfix-source-and-artifact-manifest.json` SHA-256 `37f9ea6730be763720b41d80974c5e50e5b2f3a7a68e5343288fee7de92596af`. User-accepted route: private GitHub manual download followed by client signature verification/install, free-only CI, and no Apple Developer ID/notarization or formal public distribution. No real provider requests were made on 2026-11-07. Production/real-user-data update, tag, Release, and publication remain unverified.

## Historical pre-remediation candidate and source boundary (2026-11-10; superseded below)

The production runtime fingerprint remains `c29f21c18a13d1044e7ff5f0ae8e9b6c2bc36f326ce5468c138b58191da92c3b` and is unchanged/reused in the root-fix Maviso 0.1.3/build 3 candidate. That candidate is identified by ZIP SHA-256 `56e51982692b500e11b1499b36d3f1604b09b0e0ead529d95f6762629f908061` and main executable SHA-256 `fdecef3df8f6dd02e0012f48a65e0fa244235c8e9518dab0fad349bb219d0a51`. The app updater UI has not been run on these exact bytes; private user secure handoff is pending.

All pinned runtime-source inputs, including the separate LibreOffice 26.8.1.1 core source archive, had been fetched and verified from the local cache. At that historical checkpoint, the generated addendum still needed a current README and review. The `c29f21c1…` fingerprint and old binary identity in this section are superseded by the current checkpoint below. The LibreOffice and broader licensing boundary remains open.

## Current Runtime checkpoint (2026-11-10)

- **Runtime identity:** production source fingerprint `7e889c6bc7b318bebefc87fa1f5ebbac5d955a0670eff9ba9606b1d4b73e2582`. Local source commit `4b322ece75dd597c0eb9e82917c7539ade019058` contains only the Runtime/source integration and focused tests; it has not been pushed. Engineering is applying those paths to the sanitized continuation before the combined app build.
- **Clean yt-dlp:** version 2026.10.26, arm64, CPython 3.14.7, PyInstaller 6.22.0; binary SHA-256 `9667d2822ce3bc2e39a4f1097dbae2582b36622c24c08619f07815e7768645f1` (22,471,296 bytes). The derivative source archive SHA-256 is `bfdb583fccec53b665a48066e2a8c2fd6e235c7864b4ff706be6e901cf380cb5` (3,164,496 bytes); it omits the Shahid extractor source and is the only yt-dlp source archive in the addendum. The binary passes version, arm64, strict signature, Generic/Youtube presence, and no-Shahid checks. Its build used exact CPython/Homebrew and OpenSSL source/formula/patch pins from the manifest. Build equivalence is not claimed.
- **Source addendum:** 43/43 input digests and byte lengths verified. The archive has 57 safe members, no symlinks/special members or unsafe paths, no references to the prior yt-dlp source archives, and embeds this README plus the exact production fingerprint. Its outer archive, the clean yt-dlp binary/source and the newly updated toolchain source archives were checked for home/workspace path references; none were found. Unchanged upstream sources were reused only after exact digest verification.
- **Runtime QA:** `runtime-verify.sh` passed on the isolated arm64 preview (222 Mach-O objects; zero unresolved dependencies). The focused synthetic HLS/SSRF suite passed 14/14. Fresh `mac-smoke.json` SHA-256 is `155796ea491d9d582747861806e6a39597f87a0600418fbdd218fb9a71499116` and is bound to the current fingerprint; document conversion, sandbox/Unix policy, local media decode and the synthetic Keychain create/read/delete/absent checks passed. An earlier private-HOME attempt timed out without recording its UUID, so that attempt's cleanup remains unverified. No real Keychain entries or provider credentials were used.
- **Remaining release boundary:** the public-video harness dispatches only through the final relocated app's actual Worker. It has not run because the combined app package is still pending. The full LibreOffice component source/licensing review and final app/package acceptance remain separate gates; no public release is approved by this source checkpoint.
