#!/bin/bash
# Sourced by native-build; also exercised without macOS by the policy tests.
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
