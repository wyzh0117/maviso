#!/bin/bash
# Sourced by native-build; also exercised without macOS by the policy tests.
require_runtime_source_files() {
 local root="$1" runtime="$2" binding source_file packaged_file
 for binding in runtime/soffice:bin/soffice runtime/soffice.mjs:bin/soffice.mjs \
  runtime/soffice-policy.ts:policy/soffice-policy.ts runtime/soffice.sb:policy/soffice.sb \
  runtime/registrymodifications.xcu:policy/registrymodifications.xcu \
  runtime/artifacts.tsv:evidence/inputs.tsv runtime/THIRD_PARTY_NOTICES.md:licenses/THIRD_PARTY_NOTICES.md; do
  source_file="$root/${binding%%:*}"
  packaged_file="$runtime/${binding#*:}"
  if [[ ! -f "$source_file" || -L "$source_file" || ! -f "$packaged_file" || -L "$packaged_file" ]] \
   || ! cmp -s "$source_file" "$packaged_file"; then
   echo "Bundled runtime file does not match production source: ${binding#*:}" >&2
   return 78
  fi
 done
}

require_pinned_libreoffice() {
 local root="$1" app="$2" seal actual details expected_cdhash expected_seal
 read -r expected_cdhash expected_seal < "$root/runtime/libreoffice-fingerprints.txt" || return 78
 seal="$app/Contents/_CodeSignature/CodeResources"
 [[ -d "$app" && ! -L "$app" && -f "$seal" && ! -L "$seal" ]] || return 78
 actual="$(shasum -a 256 "$seal")" || return 78
 details="$(codesign --display --verbose=4 "$app" 2>&1)" || return 78
 if [[ "${actual%% *}" != "$expected_seal" \
  || "$(sed -n 's/^CDHash=//p' <<< "$details")" != "$expected_cdhash" \
  || "$(sed -n 's/^Signature=//p' <<< "$details")" != adhoc ]]; then
  echo 'LibreOffice does not match the pinned rebuilt runtime.' >&2
  return 78
 fi
 codesign --verify --deep --strict "$app"
}

require_full_native_inputs() {
 local root="$1" runtime="${2:-$1/dist/runtime}" expected_fingerprint="${3:-}" path
 for path in workspace/index.html worker/worker.cjs; do
  [[ -f "$root/dist/$path" ]] || { echo "Full native package requires dist/$path. Run npm run build and the verified runtime pipeline; no proof UI will be substituted." >&2; return 66; }
 done
 for path in bin/soffice.mjs policy/soffice-policy.ts policy/soffice.sb policy/registrymodifications.xcu LibreOffice.app/Contents/Info.plist evidence/mac-smoke.json evidence/packaging-source.sha256; do
  [[ -f "$runtime/$path" ]] || { echo "Full native package requires the selected runtime file: $runtime/$path" >&2; return 66; }
 done
 for path in node/bin/node bin/soffice bin/ffmpeg bin/ffprobe bin/yt-dlp; do
  [[ -x "$runtime/$path" ]] || { echo "Bundled runtime executable is missing or lost its executable mode: $path" >&2; return 66; }
 done
 require_runtime_source_files "$root" "$runtime" || return $?
 python3 - "$runtime/evidence/mac-smoke.json" "$runtime/evidence/packaging-source.sha256" "$expected_fingerprint" <<'PY'
import json,sys
try:
    evidence=json.load(open(sys.argv[1]))
    fingerprint=open(sys.argv[2]).read().strip()
    if (evidence['status'] != 'passed' or len(fingerprint) != 64
            or any(c not in '0123456789abcdef' for c in fingerprint)
            or (sys.argv[3] and (sys.argv[3] != fingerprint
                or evidence.get('productionInputFingerprint') != fingerprint))):
        raise ValueError
except Exception:
    sys.exit('Full native package requires successful smoke evidence bound to the selected runtime fingerprint.')
PY
}
