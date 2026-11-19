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
 if [[ "$URL" == local-cache ]]; then
  bash scripts/runtime-download.sh --verify "$CACHE/$FILE" "$SHA" "$SIZE" >/dev/null
 else
  bash scripts/runtime-download.sh "$URL" "$FILE" "$SHA" "$SIZE" "$CACHE" >/dev/null
 fi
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
YT_DLP_ARCHIVE="$CACHE/yt-dlp-onedir-arm64.tar.gz"
YT_DLP_SOURCE="$CACHE/yt-dlp-2026.10.26-no-shahid-source.tar.gz"
python3 runtime/extract-ytdlp-onedir.py "$YT_DLP_ARCHIVE" "$OUT/bin/yt-dlp-onedir" runtime/artifacts.tsv "$OUT/evidence/yt-dlp-onedir-inventory.json"
ln -s 'yt-dlp-onedir/yt-dlp_macos' "$OUT/bin/yt-dlp"
YT_DLP="$OUT/bin/yt-dlp"
[[ "$("$YT_DLP" --ignore-config --no-plugin-dirs --no-remote-components --version)" == 2026.10.26 ]]
[[ "$(lipo -archs "$YT_DLP")" == arm64 ]]
cmp -s "$CACHE/THIRD_PARTY_LICENSES.txt" "$OUT/bin/yt-dlp-onedir/_internal/THIRD_PARTY_LICENSES.txt" || { echo 'yt-dlp bundled notices do not match the pinned license input.' >&2; exit 65; }
EXTRACTORS="$STAGE/yt-dlp-extractors.txt"
"$YT_DLP" --ignore-config --no-plugin-dirs --no-remote-components --list-extractors > "$EXTRACTORS"
! grep -Fiq 'shahid' "$EXTRACTORS"
grep -Fxiq 'Generic' "$EXTRACTORS"
grep -Fxiq 'Youtube' "$EXTRACTORS"
EXTRACTOR_COUNT="$(wc -l < "$EXTRACTORS" | tr -d ' ')"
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
mkdir -p "$OUT/licenses/yt-dlp"
python3 - "$YT_DLP_SOURCE" "$OUT/licenses/yt-dlp/LICENSE" <<'PY'
import os,sys,tarfile
from pathlib import PurePosixPath
archive,destination=sys.argv[1:]
with tarfile.open(archive,'r:gz') as source:
 members=source.getmembers()
 if any(m.name.startswith('/') or any(p in ('','..') for p in m.name.split('/')) or not (m.isdir() or m.isfile()) for m in members):
  raise SystemExit('Unsafe clean yt-dlp source archive')
 licenses=[m for m in members if PurePosixPath(m.name).name=='LICENSE' and m.isfile()]
 if len(licenses)!=1:raise SystemExit('Clean yt-dlp source license inventory mismatch')
 data=source.extractfile(licenses[0]).read()
 fd=os.open(destination,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 with os.fdopen(fd,'wb') as output:output.write(data)
PY
cp "$CACHE/THIRD_PARTY_LICENSES.txt" "$OUT/licenses/yt-dlp/THIRD_PARTY_LICENSES.txt"
cp "$YT_DLP_SOURCE" "$OUT/licenses/yt-dlp/yt-dlp-2026.10.26-no-shahid-source.tar.gz"
"$OUT/node/bin/node" - "$ROOT/release/runtime-sources.json" "$YT_DLP" "$YT_DLP_SOURCE" "$YT_DLP_ARCHIVE" "$OUT/evidence/yt-dlp-onedir-inventory.json" "$OUT/evidence/yt-dlp-build-provenance.json" "$EXTRACTOR_COUNT" <<'NODE'
const fs=require('node:fs'),crypto=require('node:crypto');
const [manifestPath,binaryPath,sourcePath,distributionPath,inventoryPath,outPath,count]=process.argv.slice(2);
const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
const source=manifest.artifacts.find(a=>a.id==='yt-dlp-clean-source');
const p=source?.provenance;
const distribution=manifest.binaryInspection?.distributionArchive;
const inventory=JSON.parse(fs.readFileSync(inventoryPath,'utf8'));
const digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const pinned=(id,sha)=>manifest.artifacts.find(a=>a.id===id)?.sha256===sha;
if(!p||source.sourceType!=='local-cache'||source.filename!==require('node:path').basename(sourcePath)
  ||source.sha256!==p.sourceSha256||p.binarySha256!==digest(binaryPath)||p.sourceSha256!==digest(sourcePath)
  ||p.binaryBytes!==fs.statSync(binaryPath).size||p.sourceBytes!==fs.statSync(sourcePath).size
  ||!distribution||distribution.filename!==require('node:path').basename(distributionPath)
  ||distribution.sha256!==digest(distributionPath)||distribution.bytes!==fs.statSync(distributionPath).size
  ||p.distributionArchiveSha256!==distribution.sha256||p.distributionArchiveBytes!==distribution.bytes
  ||p.distributionTreeSha256!==distribution.treeSha256||inventory.archiveSha256!==distribution.sha256
  ||inventory.archiveBytes!==distribution.bytes||inventory.treeSha256!==distribution.treeSha256
  ||inventory.regularFiles!==distribution.regularFiles||inventory.symlinks!==distribution.symlinks
  ||inventory.regularFileBytes!==distribution.regularFileBytes
  ||p.upstreamCommit!==manifest.upstreamYtDlpCommit||manifest.binaryInspection?.assetSHA256!==p.binarySha256
  ||manifest.binaryInspection?.assetBytes!==p.binaryBytes||manifest.binaryInspection?.python!==p.python
  ||manifest.binaryInspection?.ytDlpVersion!==p.upstreamRelease||p.python!=='3.14.7'
  ||!pinned('cpython',p.pythonSourceSha256)||!pinned('python-homebrew-formula',p.pythonFormulaSha256)
  ||!pinned('python-homebrew-sysconfig-patch',p.pythonPatchSha256)
  ||!pinned('openssl',p.opensslSourceSha256)||!pinned('openssl-homebrew-formula',p.opensslFormulaSha256)
  ||!['9061e938','2e2438b4','ea598f5d','cffb9791'].every((suffix,i)=>pinned(`openssl-homebrew-patch-${suffix}`,p.opensslPatchSha256[i]))
  ||p.pyinstallerVersion!=='6.22.0'||p.targetArchitecture!=='arm64'||p.reproducibleBuildEstablished!==false
  ||!p.buildCommand.includes('--onedir'))throw Error('yt-dlp build provenance does not match pinned inputs');
fs.writeFileSync(outPath,JSON.stringify({schemaVersion:1,component:'yt-dlp',...p,
  runtimeSourceFingerprint:manifest.runtimeSourceFingerprint,
  distribution:{...inventory,filename:distribution.filename},
  verification:{version:'2026.10.26',architecture:'arm64',extractorCount:Number(count),
    genericPresent:true,youtubePresent:true,excludedExtractorPresent:false}},null,2)+'\n',{mode:0o600});
NODE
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
bash scripts/publish-runtime.sh "$OUT" "$ROOT/dist/runtime" "$ROOT/dist/.runtime-previous.$$"
echo "Verified macOS arm64 runtime: $ROOT/dist/runtime"
