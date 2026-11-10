# Runtime source addendum

This is an additive release-source package for the Maviso production runtime fingerprint `c29f21c18a13d1044e7ff5f0ae8e9b6c2bc36f326ce5468c138b58191da92c3b`, reused unchanged in the root-fix `0.1.3/build 3` candidate. The fingerprint first applied to the internal `0.1.2/build 2` candidate. That runtime was staged from the notice-corrected `0.1.1/build 1` candidate; only `bin/soffice.mjs` was replaced with the updated Maviso wrapper (old SHA-256 `04ea93f1160aab0a140db028cc73b482376355492a744fe9c0f01b80940b0df1`, new SHA-256 `f7090083c9286dff8454d38055ca04918536aef79284b729774fea52801ca489`). Vendor files and nested signatures are preserved; no vendor runtime was rebuilt. All 36 pinned addendum inputs and the separate LibreOffice 26.8.1.1 core source archive are staged locally and verified. The addendum README/package is pending regeneration from this updated source document and final review. When generated, distribute `maviso-runtime-source-addendum.tar.gz` and the separate `libreoffice-26.8.1.1.tar.xz` with their checksums. A private delivery does not silently remove third-party source obligations.

## Exact yt-dlp inventory and license boundary

The original upstream [2026.10.26 README](https://github.com/yt-dlp/yt-dlp/tree/f264a6cbd1f630894da0f368df00f8aae50140e0#licensing) identifies its **combined standalone executable as GPL-3.0-or-later**, although yt-dlp's own code is Unlicense. The standalone executable is retained unmodified and independently invoked; this source inventory does not purport to relicense unrelated Maviso code.

The actual `yt-dlp_macos` was downloaded and SHA-256 verified (`0f922c15ccc0b83eefa1c8bc9104e434318c4bf16e408e1ee93b7745a6efe0aa`). Its PyInstaller archive was parsed **without executing it**. `tests/runtime/inspect-ytdlp-archive.py` reproduces the inspection, refuses any other asset digest and reports embedded metadata/constants. The embedded full third-party notice digest matches the release's pinned notice (`472aefe951c7db35e1657c1d13fd337140511ed6f2b329205105ad441c5a02b7`).

| Actual component | Exact version | Terms/source treatment |
|---|---|---|
| Mutagen | 1.48.1, confirmed code constants | GPL-2.0-or-later. Original complete sdist retained. |
| Certifi | 2026.10.23, confirmed code constants | MPL-2.0. Original complete sdist including certificate data retained. |
| CPython | 3.14.7, confirmed framework Info.plist | PSF-2.0 and embedded notices. Complete original source retained. |
| PyInstaller build/bootloader | 6.22.0, pinned upstream build requirements | GPL-2.0-or-later **with bootloader embedding exception**; runtime hooks Apache-2.0. Original source and COPYING retained; no modified bootloader is asserted. |
| yt-dlp-ejs | 0.8.0, exact upstream requirements | Unlicense; original TypeScript/build source retained, with Astring1.9.0 MIT and Meriyah6.1.4 ISC original sources. |
| curl_cffi / curl-impersonate | 0.17.0 / 2.3.1, confirmed embedded metadata/strings | MIT; original sources plus exact native dependency sources and patches retained. |
| OpenSSL / zstd | 3.5.7 / 1.5.7, confirmed embedded version strings | Apache-2.0 / BSD-3-Clause option. Original sources retained. |

GNU Readline, libintl, libidn2 and libunistring entries in the generic upstream notice are explicitly **Linux-only**, not falsely identified as bundled macOS components. The macOS curl build also disables libidn2 by default. No Linux-only source packages are added merely because their license appears in the cross-platform notice.

To avoid claiming the combined-work source is just Mutagen and Certifi, the manifest additionally retains exact source sdists for all observed bundled third-party Python module families, the pinned PyInstaller hooks, native curl's BoringSSL/nghttp2/ngtcp2/nghttp3/c-ares/zlib/Brotli sources, and CPython's statically incorporated SQLite/mpdecimal/liblzma sources. The original CPython and curl build scripts pin their source versions/checksums; their patches and configurations stay in the original archives. Python's dynamic `/usr/lib/libbz2.1.0.dylib`, `/usr/lib/libffi.dylib` and libSystem are operating-system libraries, not independently redistributed binaries. The full exact yt-dlp git archive retains the universal2 build workflow, hash-locked requirements, bundling scripts and license texts; the original release tar retains generated vendored solver assets as well.

All exact filenames, byte lengths, HTTPS URLs and SHA-256 values are in `release/runtime-sources.json`, reproduced as `manifest.json` inside the addendum. PyPI sdists were checked against official version-specific PyPI JSON metadata; upstream curl native inputs were checked against its pinned CMake SHA-256 values. The artifact bytes were also downloaded and hash-verified locally. No downloaded source is executed during packaging. Source archives are retained intact, not extracted by the packaging script.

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

Existing input files are reverified rather than redownloaded; wrong bytes or symlinks fail closed. `--verify-only` and `--verify-addendum` check cached files without network access. The source tar includes an internal SHA256SUMS inventory; `SOURCE-ADDENDUM-SHA256SUMS` records its outer digest. The script compares the unchanged production runtime fingerprint before packaging build helpers. It never tags, publishes or changes repository visibility.

**Remaining boundary:** this addendum concretely closes the identified yt-dlp macOS source/recipe gaps and the FFmpeg helper gap. LibreOffice remains the complete unmodified upstream bundle with notices plus its separately retained covered core source. The core archive alone is not a factual inventory of every LibreOffice external component's corresponding source; any wider redistribution/source-offer review must account for those notices, rather than claiming this yt-dlp addendum establishes all-LibreOffice legal clearance. Actual release upload and final-app acceptance are separate gates.

## Current candidate and regression checkpoint (2026-11-07)

- **Regression and update status (source HEAD `1148b600`):** the full Node suite passed 448 tests, 439 pass/0 fail/9 platform skips (evidence ID `SECURE-REGRESSION-R1-NODE`, file `node-final-r2.result.txt`); the full Swift suite passed 110/110 `MavisoNativeTests` (ID `SECURE-REGRESSION-R1-SWIFT`, file `swift-final-r2.result.txt`; integration harness compiled but did not run). Node used the existing `dist` helper binaries; the c29 Runtime smoke is separately recorded as ID `RUNTIME-C29-SMOKE`, file `mac-smoke-passed-c29f21.json`. Third candidate: ZIP digest prefix `c10cebd0…`, main executable prefix `851f884f…`, Runtime fingerprint `c29f21c18a13d1044e7ff5f0ae8e9b6c2bc36f326ce5468c138b58191da92c3b`; artifact record ID `20261106-delivery-updater`, file `rootfix-source-and-artifact-manifest.json`, SHA-256 `37f9ea6730be763720b41d80974c5e50e5b2f3a7a68e5343288fee7de92596af`. Tampered-signature rejection passed with the prior version and data digest unchanged (same ID, file `helper-negative-rootfix.json`). The manual private-download and client-signature installation path is implemented. In isolation, the helper returned exit 0 and the app rollback menu reported `rolledBack`; the corrected receipt binds the observed live `0.1.2 build 2` bundle on disk to main SHA `851f884f…` and the restored `0.1.1` bundle to `8310f0dd…`, with the synthetic sentinel unchanged. A separate isolated reopen of the restored old binary exited and cleaned up successfully; rollback itself does not relaunch it. The old `0.1.1` copy had no updater menu, so its update used the helper bootstrap; this does not verify an ordinary installer-menu update or touch the normal user profile. Evidence ID `20261106-delivery-updater`: `helper-update-rollback-rootfix.json` SHA-256 `7a06d6cbda1f6bdfcbf632b5ca29bce2e807dedfa5a800ef45b5954d1cc3b37d`; `helper-old-reopen-rootfix.json` SHA-256 `63b45440ecfedd502a305bdd6e63c50a1da55d0f082d363da6edb49dc9b1ed97`; tampered-signature rejection `helper-negative-rootfix.json` SHA-256 `0e1d1dfa87d4f37923dadfd9bce03d465d8e383bd8690dbae37d9718153d5eb9`; candidate manifest `rootfix-source-and-artifact-manifest.json` SHA-256 `37f9ea6730be763720b41d80974c5e50e5b2f3a7a68e5343288fee7de92596af`. User-accepted route: private GitHub manual download followed by client signature verification/install, free-only CI, and no Apple Developer ID/notarization or formal public distribution. No real provider requests were made on 2026-11-07. Production/real-user-data update, tag, Release, and publication remain unverified.

## Current root-fix candidate and source boundary (2026-11-10)

The production runtime fingerprint remains `c29f21c18a13d1044e7ff5f0ae8e9b6c2bc36f326ce5468c138b58191da92c3b` and is unchanged/reused in the root-fix Maviso 0.1.3/build 3 candidate. That candidate is identified by ZIP SHA-256 `56e51982692b500e11b1499b36d3f1604b09b0e0ead529d95f6762629f908061` and main executable SHA-256 `fdecef3df8f6dd02e0012f48a65e0fa244235c8e9518dab0fad349bb219d0a51`. The app updater UI has not been run on these exact bytes; private user secure handoff is pending.

All pinned runtime-source inputs, including the separate LibreOffice 26.8.1.1 core source archive, have now been fetched and verified from the local cache. README/addendum regeneration remains pending and is planned after this documentation checkpoint; the regenerated addendum has not yet been reviewed or accepted as complete. Preserve the existing boundary: the yt-dlp and FFmpeg source/recipe materials do not certify complete corresponding-source coverage for every LibreOffice external component, and they do not close the broader licensing review. No source package or public release is complete at this checkpoint.
