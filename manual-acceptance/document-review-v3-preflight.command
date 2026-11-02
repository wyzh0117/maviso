#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$ROOT" || exit 66
BUILD_ROOT="$ROOT/dist/native-acceptance/isolated-app-launch-20261029-v3-lifecycle-slow-worker"
APP="$BUILD_ROOT/Maviso-Isolated-Lifecycle.app"
RESOURCES="$APP/Contents/Resources"
HARNESS_OUT="$BUILD_ROOT/verification/document-review-harness"
HARNESS="$HARNESS_OUT/swiftpm-harness/out/Products/Release/MavisoIntegrationTest"
FIXTURE="$ROOT/dist/native-acceptance/test-fixtures/complex-two-pages.docx"
EXPECTED_APP_ID="app.maviso.Maviso.IsolatedAcceptance.v3.lifecycleSlowWorker"
EXPECTED_HARNESS_SHA256="acc4d8249ac08da171fc37562ffa373d55edffdfe449c345739c5cf31171f26a"
EXPECTED_WORKER_SHA256="117210074e21439c2486885f82df4fc68f0d86a7d43efc6d6cc01fd572a6ac7f"
EXPECTED_FIXTURE_SHA256="3ee60cc983b6674add64c690c7ba84181717873c93461319605896dcdcf4ef27"

if [[ "$(uname -s)" != Darwin ]]; then
  printf '%s\n' 'macOS is required; no UI process was started.' >&2
  exit 78
fi

# Check variable presence only. Never print, copy, or use API credentials.
for key_name in MAVISO_DEEPSEEK_TEST_KEY OPENAI_API_KEY DEEPSEEK_API_KEY ANTHROPIC_API_KEY GEMINI_API_KEY GROQ_API_KEY MISTRAL_API_KEY COHERE_API_KEY AZURE_OPENAI_API_KEY; do
  if declare -p "$key_name" >/dev/null 2>&1; then
    printf 'Found configured variable %s; stopping without reading its value.\n' "$key_name" >&2
    exit 65
  fi
done

[[ -d "$APP" && ! -L "$APP" && -x "$APP/Contents/MacOS/Maviso" ]] || { printf '%s\n' 'The isolated v3 app is incomplete.' >&2; exit 66; }
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist")" == "$EXPECTED_APP_ID" ]] || { printf '%s\n' 'Refusing an app bundle with an unexpected identifier.' >&2; exit 66; }
/usr/bin/codesign --verify --deep --strict "$APP" || { printf '%s\n' 'The isolated v3 app signature did not verify; no harness was started.' >&2; exit 66; }

[[ -f "$HARNESS" && -x "$HARNESS" && ! -L "$HARNESS" ]] || { printf '%s\n' 'The reviewed Release harness is missing.' >&2; exit 66; }
bash scripts/native-harness-path.sh "$HARNESS_OUT" "$HARNESS"
[[ "$(shasum -a 256 "$HARNESS" | awk '{print $1}')" == "$EXPECTED_HARNESS_SHA256" ]] || { printf '%s\n' 'The Release harness hash changed.' >&2; exit 66; }
[[ "$(shasum -a 256 "$RESOURCES/Worker/worker.cjs" | awk '{print $1}')" == "$EXPECTED_WORKER_SHA256" ]] || { printf '%s\n' 'The v3 worker resource hash changed.' >&2; exit 66; }
[[ -f "$RESOURCES/Workspace/index.html" && -x "$RESOURCES/Runtime/node/bin/node" && -x "$RESOURCES/Runtime/bin/soffice" && -x "$RESOURCES/Helpers/MavisoRenderPDF" ]] || { printf '%s\n' 'The isolated v3 app resources are incomplete.' >&2; exit 66; }
[[ -f "$FIXTURE" && ! -L "$FIXTURE" && "$(shasum -a 256 "$FIXTURE" | awk '{print $1}')" == "$EXPECTED_FIXTURE_SHA256" ]] || { printf '%s\n' 'The fixed synthetic DOCX is missing or changed.' >&2; exit 66; }

[[ -d "$HOME/Downloads" ]] || { printf '%s\n' 'The current user Downloads folder is unavailable.' >&2; exit 66; }
DOWNLOADS="$(cd "$HOME/Downloads" && pwd -P)"
OUTPUT="$(mktemp -d "$DOWNLOADS/maviso-document-review-XXXXXX")"
[[ "$(stat -f '%Lp' "$OUTPUT")" == 700 && "$(stat -f '%u' "$OUTPUT")" == "$(id -u)" ]] || { printf '%s\n' 'Could not create an owner-only synthetic output folder.' >&2; exit 66; }
LOG="$BUILD_ROOT/verification/document-review-v3-ui-$(date -u +%Y%m%dT%H%M%SZ).log"

printf 'Harness SHA-256: %s\n' "$EXPECTED_HARNESS_SHA256"
printf 'Worker SHA-256: %s\n' "$EXPECTED_WORKER_SHA256"
printf 'Synthetic fixture SHA-256: %s\n' "$EXPECTED_FIXTURE_SHA256"
printf 'Output folder: %s\n' "$OUTPUT"
printf 'Harness log: %s\n' "$LOG"
printf '%s\n' 'Runs only the v3 resource-bound harness. It imports the fixed synthetic DOCX, verifies original preview and page navigation, edits the synthetic table, saves HTML under this output folder, and checks source bytes remain unchanged. No model API or credential is used.'

set +e
"$HARNESS" --document-review-preflight --resources "$RESOURCES" --output "$OUTPUT" --fixture "$FIXTURE" >"$LOG" 2>&1
STATUS=$?
set -e

if [[ -f "$OUTPUT/results.json" ]]; then
  python3 - "$OUTPUT/results.json" <<'PY'
import json, pathlib, sys
result=json.loads(pathlib.Path(sys.argv[1]).read_text())
print("status="+str(result.get("status")))
print("scope="+str(result.get("scope")))
for item in result.get("checks",[]):
    print(("PASS" if item.get("passed") else "FAIL")+" "+str(item.get("name"))+": "+str(item.get("detail", "")))
PY
else
  printf '%s\n' 'No results.json was written; keep the log and output folder for diagnosis.' >&2
fi
printf 'exit_code=%s\noutput=%s\nlog=%s\n' "$STATUS" "$OUTPUT" "$LOG"
exit "$STATUS"
