#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$ROOT" || { printf '%s\n' '无法进入隔离候选源码目录。' >&2; exit 66; }
BIN="$ROOT/dist/native-acceptance/final-release-20261029/swiftpm/out/Products/Release/MavisoIntegrationTest"
RESOURCES="$ROOT/dist/native-acceptance/final-release-20261029/acceptance-resources"
BUNDLE_APP="$ROOT/dist/native-acceptance/final-release-20261029/Maviso.app"
BUNDLE_RESOURCES="$BUNDLE_APP/Contents/Resources"
RESOURCE_MANIFEST="$ROOT/dist/native-acceptance/final-release-20261029/acceptance-resources.sha256"
EXPECTED_RESOURCE_MANIFEST_SHA256="1f47e0466214cbb070bb75cba28402dc160e0c23a301af17a58266bc024d9f63"
FIXTURE="$ROOT/dist/native-acceptance/test-fixtures/complex-two-pages.docx"
EXPECTED_BIN_SHA256="6c44693f475476a1157a2ae15975b116bf5ef78c389257e0630dfb34ec32b6ef"
EXPECTED_FIXTURE_SHA256="3ee60cc983b6674add64c690c7ba84181717873c93461319605896dcdcf4ef27"
LOG="$ROOT/dist/native-acceptance/build-logs/document-review-$(date -u +%Y%m%dT%H%M%SZ)-$$.log"

if [[ "$(uname -s)" != "Darwin" ]]; then
  printf '%s\n' '此验收仅适用于 macOS；没有启动候选应用。' >&2
  exit 78
fi

# Check presence only. Never print, copy, or use configured API credentials.
for key_name in MAVISO_DEEPSEEK_TEST_KEY OPENAI_API_KEY DEEPSEEK_API_KEY ANTHROPIC_API_KEY GEMINI_API_KEY GROQ_API_KEY MISTRAL_API_KEY COHERE_API_KEY AZURE_OPENAI_API_KEY; do
  if declare -p "$key_name" >/dev/null 2>&1; then
    printf '检测到环境变量 %s；为避免任何凭据使用，本次验收已停止。\n' "$key_name" >&2
    exit 65
  fi
done

[[ -d "$ROOT" && ! -L "$ROOT" ]] || { printf '%s\n' '候选源码目录无效。' >&2; exit 66; }
[[ -f "$BIN" && -x "$BIN" && ! -L "$BIN" ]] || { printf '%s\n' '缺少已审查的候选验收程序。' >&2; exit 66; }
BIN_DIR="$(cd "$(dirname "$BIN")" && pwd -P)"
[[ "$BIN_DIR/$(basename "$BIN")" == "$BIN" ]] || { printf '%s\n' '候选验收程序路径不规范。' >&2; exit 66; }
ACTUAL_BIN_SHA256="$(shasum -a 256 "$BIN" | awk '{print $1}')"
[[ "$ACTUAL_BIN_SHA256" == "$EXPECTED_BIN_SHA256" ]] || { printf '%s\n' '候选验收程序哈希不匹配。' >&2; exit 66; }

[[ -d "$BUNDLE_APP" && ! -L "$BUNDLE_APP" ]] || { printf '%s\n' '缺少已核验的候选运行包。' >&2; exit 66; }
/usr/bin/codesign --verify --deep --strict "$BUNDLE_APP" >/dev/null || { printf '%s\n' '候选运行包签名校验未通过；未启动任何组件。' >&2; exit 66; }
[[ -f "$RESOURCE_MANIFEST" && ! -L "$RESOURCE_MANIFEST" ]] || { printf '%s\n' '缺少候选 Workspace/Worker 清单。' >&2; exit 66; }
ACTUAL_RESOURCE_MANIFEST_SHA256="$(shasum -a 256 "$RESOURCE_MANIFEST" | awk '{print $1}')"
[[ "$ACTUAL_RESOURCE_MANIFEST_SHA256" == "$EXPECTED_RESOURCE_MANIFEST_SHA256" ]] || { printf '%s\n' '候选 Workspace/Worker 清单哈希不匹配。' >&2; exit 66; }
[[ -d "$RESOURCES" && ! -L "$RESOURCES" ]] || { printf '%s\n' '缺少隔离的候选资源目录。' >&2; exit 66; }
[[ "$(cd "$RESOURCES" && pwd -P)" == "$RESOURCES" ]] || { printf '%s\n' '候选资源路径不规范。' >&2; exit 66; }
[[ -d "$RESOURCES/Workspace" && ! -L "$RESOURCES/Workspace" && -f "$RESOURCES/Workspace/index.html" ]] || { printf '%s\n' '候选工作区资源不完整。' >&2; exit 66; }
[[ -f "$RESOURCES/Worker/worker.cjs" && ! -L "$RESOURCES/Worker/worker.cjs" ]] || { printf '%s\n' '候选 worker 资源不完整。' >&2; exit 66; }
(cd "$RESOURCES" && shasum -a 256 -c "$RESOURCE_MANIFEST" >/dev/null) || { printf '%s\n' '候选 Workspace/Worker 文件哈希不匹配。' >&2; exit 66; }
[[ -L "$RESOURCES/Runtime" && -L "$RESOURCES/Helpers" ]] || { printf '%s\n' '候选运行组件引用不是预期的隔离路径。' >&2; exit 66; }
[[ "$(cd "$RESOURCES/Runtime" && pwd -P)" == "$BUNDLE_RESOURCES/Runtime" ]] || { printf '%s\n' '候选 Runtime 未指向已核验的本机包资源。' >&2; exit 66; }
[[ "$(cd "$RESOURCES/Helpers" && pwd -P)" == "$BUNDLE_RESOURCES/Helpers" ]] || { printf '%s\n' '候选 Helpers 未指向已核验的本机包资源。' >&2; exit 66; }
[[ -x "$RESOURCES/Runtime/node/bin/node" && -x "$RESOURCES/Runtime/bin/soffice" && -x "$RESOURCES/Helpers/MavisoRenderPDF" ]] || { printf '%s\n' '候选运行组件缺失或不可执行。' >&2; exit 66; }
[[ -f "$FIXTURE" && ! -L "$FIXTURE" ]] || { printf '%s\n' '合成 DOCX 样例缺失。' >&2; exit 66; }
ACTUAL_FIXTURE_SHA256="$(shasum -a 256 "$FIXTURE" | awk '{print $1}')"
[[ "$ACTUAL_FIXTURE_SHA256" == "$EXPECTED_FIXTURE_SHA256" ]] || { printf '%s\n' '合成 DOCX 样例哈希不匹配。' >&2; exit 66; }

[[ -d "$HOME/Downloads" ]] || { printf '%s\n' '找不到当前用户的 Downloads 文件夹。' >&2; exit 66; }
DOWNLOADS="$(cd "$HOME/Downloads" && pwd -P)"
OUT="$(mktemp -d "$DOWNLOADS/maviso-document-review-XXXXXX")"
[[ "$(stat -f '%Lp' "$OUT")" == "700" && "$(stat -f '%u' "$OUT")" == "$(id -u)" ]] || { printf '%s\n' '无法创建当前用户独占的临时验收目录。' >&2; exit 66; }

printf '隔离验收输出目录：%s\n' "$OUT"
printf '验收日志：%s\n' "$LOG"
printf '%s\n' '将打开候选 UI，只选择固定哈希的合成 DOCX，并把整理稿保存到该目录。不会调用模型 API 或使用凭据。'
printf '%s\n' '程序内总时限为 180 秒；不满足既有系统输入授权时会停止，不会请求权限。'

set +e
"$BIN" --document-review-preflight --resources "$RESOURCES" --output "$OUT" --fixture "$FIXTURE" 2>&1 | tee "$LOG"
APP_STATUS=${PIPESTATUS[0]}
set -e

if [[ -f "$OUT/results.json" ]]; then
  printf '\n%s\n' '结构化结果：'
  cat "$OUT/results.json"
else
  printf '%s\n' '尚无 results.json；请保留上述日志和输出目录以便审查。' >&2
fi
printf '\n%s\n' "验收日志已保留：$LOG"
printf '%s\n' "验收输出已保留：$OUT"
exit "$APP_STATUS"
