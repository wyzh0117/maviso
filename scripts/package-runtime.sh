#!/bin/bash
set -euo pipefail
# No emulation/cross build or machine installs: the delivered architecture is actually exercised.
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then echo 'Runtime packaging requires macOS 26+ arm64; no Mac runtime verification was run.' >&2; exit 78; fi
[[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 26 ]] || { echo 'macOS 26+ arm64 is required.' >&2; exit 78; }
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"; cd "$ROOT"
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
umask 077
[[ -x /usr/bin/sandbox-exec ]] || { echo 'Required macOS sandbox-exec unavailable; refusing unsandboxed converter.' >&2; exit 78; }
CACHE="$ROOT/dist/runtime-downloads"; mkdir -p "$CACHE"
while IFS='|' read -r ID FILE SHA SIZE URL; do
 [[ -z "$ID" || "$ID" == \#* ]] && continue
 bash scripts/runtime-download.sh "$URL" "$FILE" "$SHA" "$SIZE" "$CACHE" >/dev/null
done < runtime/artifacts.tsv
STAGE="$(mktemp -d "$ROOT/dist/.runtime-stage.XXXXXX")"; MOUNT=""
cleanup() {
 local status=$?
 if [[ "$status" != 0 && -d "$STAGE/runtime/evidence" ]]; then
  mkdir -p "$ROOT/dist/runtime-diagnostics"
  ditto "$STAGE/runtime/evidence" "$ROOT/dist/runtime-diagnostics" || true
 fi
 [[ -z "$MOUNT" ]] || hdiutil detach "$MOUNT" >/dev/null 2>&1 || true
 rm -rf "$STAGE"
}; trap cleanup EXIT
mkdir -p "$STAGE/runtime"/{node,bin,licenses,evidence,policy} "$STAGE/build"
OUT="$STAGE/runtime"
tar -xzf "$CACHE/node-v24.22.1-darwin-arm64.tar.gz" -C "$OUT/node" --strip-components=1
# Ship node executable and license, not package managers or developer headers.
cp "$OUT/node/LICENSE" "$OUT/licenses/Node-LICENSE.txt"
rm -rf "$OUT/node/include" "$OUT/node/share" "$OUT/node/lib" "$OUT/node/bin/npm" "$OUT/node/bin/npx" "$OUT/node/bin/corepack"
[[ "$("$OUT/node/bin/node" --version)" == v24.22.1 ]]
MOUNT="$STAGE/office-mount"; mkdir "$MOUNT"
hdiutil attach -readonly -nobrowse -mountpoint "$MOUNT" "$CACHE/LibreOffice_26.8.1_MacOS_aarch64.dmg" > "$OUT/evidence/libreoffice-mount.log"
ditto "$MOUNT/LibreOffice.app" "$OUT/LibreOffice.app"
hdiutil detach "$MOUNT"; MOUNT=""
codesign --verify --deep --strict --verbose=2 "$OUT/LibreOffice.app" 2> "$OUT/evidence/libreoffice-signature.txt"
cp "$CACHE/yt-dlp_macos" "$OUT/bin/yt-dlp"; chmod 755 "$OUT/bin/yt-dlp"
tar -xzf "$CACHE/yt-dlp.tar.gz" -C "$STAGE/build"
mkdir -p "$OUT/licenses/yt-dlp"
cp "$STAGE/build/yt-dlp/LICENSE" "$OUT/licenses/yt-dlp/LICENSE"
cp "$CACHE/THIRD_PARTY_LICENSES.txt" "$OUT/licenses/yt-dlp/THIRD_PARTY_LICENSES.txt"
cp "$CACHE/yt-dlp.tar.gz" "$OUT/licenses/yt-dlp/yt-dlp-2026.10.26-source.tar.gz"
cp runtime/soffice runtime/soffice.mjs "$OUT/bin/"
cp runtime/soffice-policy.ts runtime/soffice.sb runtime/registrymodifications.xcu "$OUT/policy/"
chmod 755 "$OUT/bin/soffice"
cp runtime/artifacts.tsv "$OUT/evidence/inputs.tsv"
cp runtime/THIRD_PARTY_NOTICES.md "$OUT/licenses/THIRD_PARTY_NOTICES.md"
# Never modify the signed upstream LibreOffice contents. Its bundled licenses stay in their original locations.
find "$OUT/LibreOffice.app" -iname '*license*' -o -iname '*notice*' > "$OUT/evidence/libreoffice-notices.txt"
"$OUT/node/bin/node" scripts/runtime-fingerprint.mjs > "$OUT/evidence/packaging-source.sha256"
"$OUT/node/bin/node" scripts/runtime-fingerprint.mjs --list > "$OUT/evidence/packaging-inputs.json"
# Fail converter/security checks before spending time compiling the media tools.
"$OUT/node/bin/node" tests/runtime/mac-smoke.mjs "$OUT" --converter-only
bash scripts/runtime-ffmpeg.sh "$CACHE/ffmpeg-8.1.3.tar.xz" "$STAGE/build" "$OUT"
bash scripts/runtime-verify.sh "$OUT"
"$OUT/node/bin/node" tests/runtime/mac-smoke.mjs "$OUT"
du -sk "$OUT" > "$OUT/evidence/installed-kib.txt"
[[ ! -e "$ROOT/dist/runtime" ]] || mv "$ROOT/dist/runtime" "$STAGE/previous-runtime"
mv "$OUT" "$ROOT/dist/runtime"
echo "Verified macOS arm64 runtime: $ROOT/dist/runtime"
