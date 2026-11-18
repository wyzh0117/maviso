#!/bin/bash
# Additive source delivery only. Never runs downloaded source or modifies the tested runtime.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
MODE="${1:---all}"
case "$MODE" in --all|--addendum-only|--verify-only|--verify-addendum|--check) ;; *) echo 'Usage: release-runtime-sources.sh [--all|--addendum-only|--verify-only|--verify-addendum|--check] [OUTPUT_DIRECTORY]' >&2;exit 64;; esac
[[ $# -le 2 ]] || exit 64
SOURCE_NODE="${MAVISO_SOURCE_NODE:-node}"
ROWS="$("$SOURCE_NODE" - "$ROOT/release/runtime-sources.json" <<'NODE'
const fs=require('node:fs');const m=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
if(m.schemaVersion!==1||!/^[a-f0-9]{64}$/.test(m.runtimeSourceFingerprint)||!Array.isArray(m.artifacts)||!m.artifacts.length)throw Error('Invalid source manifest');
const ids=new Set(),files=new Set();
for(const a of m.artifacts){
 const sourceType=a.sourceType??'https';
 const u=sourceType==='https'?new URL(a.url):null;
 const upstream=sourceType==='local-cache'?new URL(a.upstreamUrl):null;
 if(!/^[a-z0-9][a-z0-9-]+$/.test(a.id)||ids.has(a.id)||!/^[A-Za-z0-9][A-Za-z0-9._-]+$/.test(a.filename)||files.has(a.filename)||!/^[a-f0-9]{64}$/.test(a.sha256)||!Number.isSafeInteger(a.bytes)||a.bytes<=0||!['addendum','separate'].includes(a.scope)||!['https','local-cache'].includes(sourceType)||(sourceType==='https'&&(u.protocol!=='https:'||u.username||u.password||a.upstreamUrl!==undefined||/[|\r\n]/.test(a.url)))||(sourceType==='local-cache'&&(a.url!==undefined||upstream.protocol!=='https:'||upstream.username||upstream.password||/[|\r\n]/.test(a.upstreamUrl))))throw Error('Invalid source artifact');
 ids.add(a.id);files.add(a.filename);console.log([a.scope,a.filename,a.sha256,a.bytes,sourceType==='local-cache'?'local-cache':a.url].join('|'));
}
NODE
)"
if [[ "$MODE" == --check ]]; then printf '%s\n' 'Source manifest valid; no network access performed.';exit;fi
OUT="${2:-$ROOT/dist/runtime-sources}"
[[ ! -L "$OUT" ]] || { echo 'Source output symlink rejected' >&2;exit 65; }
if [[ "$MODE" != --verify-* ]]; then mkdir -p "$OUT";fi
while IFS='|' read -r SCOPE NAME SHA SIZE URL; do
 if [[ "$SCOPE" == separate && ( "$MODE" == --addendum-only || "$MODE" == --verify-addendum ) ]]; then continue;fi
 if [[ "$MODE" == --verify-* ]]; then
  bash "$ROOT/scripts/runtime-download.sh" --verify "$OUT/$NAME" "$SHA" "$SIZE"
 else
  SOURCE_CACHE="$ROOT/dist/runtime-downloads/$NAME"
  if [[ "$URL" == local-cache || -e "$SOURCE_CACHE" || -L "$SOURCE_CACHE" ]]; then
   bash "$ROOT/scripts/runtime-download.sh" --verify "$SOURCE_CACHE" "$SHA" "$SIZE"
   if [[ -e "$OUT/$NAME" || -L "$OUT/$NAME" ]]; then
    bash "$ROOT/scripts/runtime-download.sh" --verify "$OUT/$NAME" "$SHA" "$SIZE"
   else
    cp "$SOURCE_CACHE" "$OUT/$NAME";chmod 444 "$OUT/$NAME"
    bash "$ROOT/scripts/runtime-download.sh" --verify "$OUT/$NAME" "$SHA" "$SIZE"
   fi
  else
   bash "$ROOT/scripts/runtime-download.sh" "$URL" "$NAME" "$SHA" "$SIZE" "$OUT" >/dev/null
  fi
 fi
done <<< "$ROWS"
[[ "$MODE" != --verify-* ]] || exit 0
EXPECTED="$("$SOURCE_NODE" -p "require(process.argv[1]).runtimeSourceFingerprint" "$ROOT/release/runtime-sources.json")"
[[ "$("$SOURCE_NODE" "$ROOT/scripts/runtime-fingerprint.mjs")" == "$EXPECTED" ]] || { echo 'Source addendum no longer matches accepted runtime source' >&2;exit 65; }
STAGE="$(mktemp -d "$OUT/.source-addendum.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/runtime-sources/upstream" "$STAGE/runtime-sources/maviso/scripts" "$STAGE/runtime-sources/maviso/runtime"
while IFS='|' read -r SCOPE NAME SHA SIZE URL; do
 [[ "$SCOPE" != addendum ]] || cp "$OUT/$NAME" "$STAGE/runtime-sources/upstream/$NAME"
done <<< "$ROWS"
cp "$ROOT/release/runtime-sources.json" "$STAGE/runtime-sources/manifest.json"
cp "$ROOT/docs/runtime-sources.md" "$STAGE/runtime-sources/README.md"
# Preserve the original relative layout so the FFmpeg build script finds its checksum helper.
for FILE in scripts/runtime-ffmpeg.sh scripts/runtime-download.sh scripts/runtime-check-license.sh; do
 cp "$ROOT/$FILE" "$STAGE/runtime-sources/maviso/$FILE"
done
cp "$ROOT/runtime/artifacts.tsv" "$ROOT/runtime/THIRD_PARTY_NOTICES.md" "$ROOT/runtime/extract-ytdlp-onedir.py" "$STAGE/runtime-sources/maviso/runtime/"
printf '%s\n' "$EXPECTED" > "$STAGE/runtime-sources/packaging-source.sha256"
"$SOURCE_NODE" - "$STAGE/runtime-sources" <<'NODE'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),root=process.argv[2];
function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{const p=path.join(dir,e.name);if(e.isSymbolicLink())throw Error('Source archive symlink rejected');return e.isDirectory()?walk(p):[p];});}
const list=walk(root).map(p=>path.relative(root,p)).sort();
fs.writeFileSync(path.join(root,'SHA256SUMS'),list.map(p=>`${crypto.createHash('sha256').update(fs.readFileSync(path.join(root,p))).digest('hex')}  ${p}`).join('\n')+'\n');
NODE
ARCHIVE=maviso-runtime-source-addendum.tar.gz
[[ ! -L "$OUT/$ARCHIVE" ]] || exit 65
tar -czf "$STAGE/$ARCHIVE" -C "$STAGE" runtime-sources
mv "$STAGE/$ARCHIVE" "$OUT/$ARCHIVE"
(cd "$OUT"; shasum -a 256 "$ARCHIVE" > SOURCE-ADDENDUM-SHA256SUMS)
printf 'Verified additive source archive: %s\n' "$OUT/$ARCHIVE"
