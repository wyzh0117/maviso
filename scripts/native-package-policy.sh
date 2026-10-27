#!/bin/bash
# Sourced by native-build; also exercised without macOS by the policy tests.
require_full_native_inputs() {
 local root="$1" path
 for path in workspace/index.html worker/worker.cjs runtime/bin/soffice.mjs runtime/policy/soffice-policy.ts runtime/policy/soffice.sb runtime/policy/registrymodifications.xcu runtime/LibreOffice.app/Contents/Info.plist runtime/evidence/mac-smoke.json; do
  [[ -f "$root/dist/$path" ]] || { echo "Full native package requires dist/$path. Run npm run build and the verified runtime pipeline; no proof UI will be substituted." >&2; return 66; }
 done
 for path in node/bin/node bin/soffice bin/ffmpeg bin/ffprobe bin/yt-dlp; do
  [[ -x "$root/dist/runtime/$path" ]] || { echo "Bundled runtime executable is missing or lost its executable mode: $path" >&2; return 66; }
 done
 python3 - "$root/dist/runtime/evidence/mac-smoke.json" <<'PY'
import json,sys
try:
    assert json.load(open(sys.argv[1]))['status']=='passed'
except Exception:
    sys.exit('Full native package requires successful actual macOS runtime smoke evidence.')
PY
}
