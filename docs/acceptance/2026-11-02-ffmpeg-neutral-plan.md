# Neutral-prefix FFmpeg rebuild plan — prepared, not run

Four retained FFmpeg files contain one historical local configure prefix: `Runtime/bin/ffmpeg`, `Runtime/bin/ffprobe`, `Runtime/licenses/ffmpeg/config.h`, `config.mak`. The redacted form is `/Users/<builder>/<project>/.runtime-stage.<id>/build/ffmpeg-install`; it occurs in `FFMPEG_CONFIGURATION` / prefix metadata, not as a newly found account credential. Upstream/example build paths in Node/LibreOffice are a different provenance category. A private Release limits audience but does not remove disclosure duties. No binary bytes or license build records have been patched or removed.

The exact bundled source is FFmpeg8.1.3, SHA256 `7138d28c96d9d3e3af4ee3d8cad72741f8ffb40da90c1112235dea3ecd3178a3`. `scripts/runtime-ffmpeg.sh` verifies it, sets a clean configure/build environment, disables GPL/nonfree/version3/network/autodetect/debug, and builds with existing Xcode clang/make and SDK zlib/bzlib. It already derives `--prefix` from its second BUILD argument. **No build script change is needed** to remove the personal prefix: use a new neutral /tmp BUILD path. No new compiler or dependency installation is planned.

From the authoritative worktree, the minimal command is:

```sh
set -euo pipefail
MAVISO_FFMPEG_BUILD="$(mktemp -d /tmp/maviso-ffmpeg-neutral.XXXXXX)"
MAVISO_FFMPEG_OUT="$PWD/dist/neutral-ffmpeg-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$MAVISO_FFMPEG_OUT/bin" "$MAVISO_FFMPEG_OUT/evidence"
/usr/bin/env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin LANG=C  /bin/bash scripts/runtime-ffmpeg.sh  "$PWD/dist/Maviso.app/Contents/Resources/Runtime/licenses/ffmpeg/ffmpeg-8.1.3-source.tar.xz"  "$MAVISO_FFMPEG_BUILD" "$MAVISO_FFMPEG_OUT"
```

The destination must be newly allocated and absent before mkdir; do not reuse an existing named output. Existing source and old candidate remain unchanged. After a successful build, scan the actual two binaries/config files and clean build records, inspect FFmpeg configuration/LGPL statement and version, run existing offline decode/truncation/image-generation regressions with only the new tool paths, then stage a separate runtime copy and rebuild/sign/package a new candidate. Verify copied licenses/source hashes, strict signatures, new archive extraction and actual packaged Worker media paths. Do not swap files inside the already verified candidate ZIP or its signed app. Revalidate affected runtime/generation tests because changed FFmpeg bytes invalidate the earlier runtime-byte result. Raw configure/build logs remain local.

This prepares an executable path and dependency boundary; it is not a claim that the rebuild has run or is needed for all private development deliveries. A coordinator may instead select explicitly disclosed private-only development assets after reviewing the exact path classification. Never silently upload the private prefix or delete required source/build material.

The separate source-asset agent should use `release/runtime-sources.json` and `scripts/release-runtime-sources.sh` in this worktree. There are37 pinned archives, 508,811,609 bytes, fingerprint `aaeced4378d3026b72535532c936be5eeb10947064f184354648df223ea6b1fd`. Main workflow migration does not alter that manifest or fingerprint. No Mac download was restarted.
