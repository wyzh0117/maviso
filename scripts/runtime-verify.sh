#!/bin/bash
set -euo pipefail
[[ $# == 1 && "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]] || exit 78
RUNTIME="$(cd "$1" && pwd -P)"; mkdir -p "$RUNTIME/evidence"
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
{
 sw_vers; uname -m; xcodebuild -version
 "$RUNTIME/node/bin/node" --version
 "$RUNTIME/bin/ffmpeg" -version
 "$RUNTIME/bin/ffprobe" -version
 "$RUNTIME/bin/yt-dlp" --ignore-config --no-plugin-dirs --no-remote-components --js-runtimes "node:$RUNTIME/node/bin/node" --version
} > "$RUNTIME/evidence/versions.txt" 2>&1
[[ "$("$RUNTIME/bin/yt-dlp" --ignore-config --no-plugin-dirs --version)" == 2026.10.26 ]]
"$RUNTIME/bin/ffmpeg" -L > "$RUNTIME/evidence/ffmpeg-license.txt" 2>&1
grep -q 'GNU Lesser General Public License' "$RUNTIME/evidence/ffmpeg-license.txt"
! grep -q -- '--enable-gpl\|--enable-nonfree\|--enable-version3' "$RUNTIME/evidence/ffmpeg-license.txt"
# No Homebrew/framework installations allowed in the runtime closure. Check all nested Mach-O objects.
"$RUNTIME/node/bin/node" "$(dirname "$0")/../runtime/verify-closure.mjs" "$RUNTIME"
