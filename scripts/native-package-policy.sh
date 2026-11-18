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
    assert evidence['status']=='passed'
    assert len(fingerprint)==64 and all(c in '0123456789abcdef' for c in fingerprint)
    assert not sys.argv[3] or fingerprint==sys.argv[3]
    if sys.argv[3]:
        assert evidence.get('productionInputFingerprint')==fingerprint
except Exception:
    sys.exit('Full native package requires successful smoke evidence bound to the selected runtime fingerprint.')
PY
}
