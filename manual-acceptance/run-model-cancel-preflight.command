#!/bin/bash
# 仅在人工审阅并同意后运行：bash run-model-cancel-preflight.command
set -u
set -o pipefail

fail() {
  printf '停止：%s\n' "$1" >&2
  exit 1
}

ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
readonly BIN="$ROOT/dist/native-acceptance/final-release-20261029/swiftpm/out/Products/Release/MavisoIntegrationTest"
readonly EXPECTED_BIN_SHA256='6c44693f475476a1157a2ae15975b116bf5ef78c389257e0630dfb34ec32b6ef'
readonly RESOURCES="$ROOT/dist/native-acceptance/final-release-20261029/acceptance-resources"
readonly RESOURCE_MANIFEST="$ROOT/dist/native-acceptance/final-release-20261029/acceptance-resources.sha256"
readonly EXPECTED_RESOURCE_MANIFEST_SHA256='1f47e0466214cbb070bb75cba28402dc160e0c23a301af17a58266bc024d9f63'

# Refuse a live-test environment variable, even if it is set to an empty value.
if [[ "${MAVISO_DEEPSEEK_TEST_KEY+x}" == x || "${NATIVE_LIVE_REQUIRED+x}" == x ]]; then
  fail '检测到实时验收环境变量；本脚本拒绝启动，且不会读取或使用其值。'
fi
[[ "$(uname -s)" == Darwin ]] || fail '此隔离原生检查仅支持 macOS。'
[[ -f "$BIN" && -x "$BIN" && ! -L "$BIN" ]] || fail '指定的测试程序不存在、不可执行或是符号链接。'

BIN_PARENT="$(cd "$(dirname "$BIN")" 2>/dev/null && pwd -P)" || fail '无法规范化测试程序目录。'
[[ "$BIN_PARENT/$(basename "$BIN")" == "$BIN" ]] || fail '测试程序真实路径与审核路径不一致。'
ACTUAL_BIN_SHA256="$(/usr/bin/shasum -a 256 "$BIN" 2>/dev/null | /usr/bin/awk '{print $1}')" || fail '无法计算测试程序哈希。'
[[ "$ACTUAL_BIN_SHA256" == "$EXPECTED_BIN_SHA256" ]] || fail '测试程序 SHA-256 与审核值不一致。'

[[ -d "$RESOURCES" && ! -L "$RESOURCES" ]] || fail '候选 Resources 目录不存在或是符号链接。'
RESOURCES_REAL="$(cd "$RESOURCES" 2>/dev/null && pwd -P)" || fail '无法规范化 Resources 目录。'
[[ "$RESOURCES_REAL" == "$RESOURCES" ]] || fail 'Resources 真实路径与审核路径不一致。'
[[ -f "$RESOURCES/Workspace/index.html" && -r "$RESOURCES/Workspace/index.html" ]] || fail '候选 Workspace/index.html 不存在或不可读。'
[[ -f "$RESOURCE_MANIFEST" && ! -L "$RESOURCE_MANIFEST" ]] || fail 'Workspace 资源清单缺失或不是普通文件。'
ACTUAL_RESOURCE_MANIFEST_SHA256="$(/usr/bin/shasum -a 256 "$RESOURCE_MANIFEST" 2>/dev/null | /usr/bin/awk '{print $1}')" || fail '无法计算 Workspace 资源清单哈希。'
[[ "$ACTUAL_RESOURCE_MANIFEST_SHA256" == "$EXPECTED_RESOURCE_MANIFEST_SHA256" ]] || fail 'Workspace 资源清单 SHA-256 与审核值不一致。'
(cd "$RESOURCES" && /usr/bin/shasum -a 256 -c "$RESOURCE_MANIFEST" >/dev/null) || fail '候选 Workspace 资源哈希不匹配。'

[[ -n "${HOME:-}" && -d "$HOME/Downloads" ]] || fail '找不到当前用户的 Downloads 目录。'
DOWNLOADS_REAL="$(cd "$HOME/Downloads" 2>/dev/null && pwd -P)" || fail '无法规范化 Downloads 目录。'
OUT="$(/usr/bin/mktemp -d "$DOWNLOADS_REAL/Maviso-v6-model-cancel.XXXXXXXX" 2>/dev/null)" || fail '无法在 Downloads 创建新的验收输出目录。'
[[ -d "$OUT" && ! -L "$OUT" ]] || fail '新输出目录不是普通目录。'
OUT_REAL="$(cd "$OUT" 2>/dev/null && pwd -P)" || fail '无法规范化输出目录。'
[[ "$OUT_REAL" == "$OUT" ]] || fail '输出目录真实路径与新建路径不一致。'
[[ ! -e "$OUT/private-test-session" && ! -L "$OUT/private-test-session" ]] || fail '测试会话目录已存在，拒绝复用。'

printf '隔离模型取消验收；无密钥、无 API、无导入/转换/worker。\n'
printf '程序 SHA-256：%s\n资源目录：%s\n输出目录：%s\n' "$ACTUAL_BIN_SHA256" "$RESOURCES" "$OUT"
printf '内建 preflight watchdog 最长 180 秒；日志将保存在输出目录。\n'

if "$BIN" --model-cancel-preflight --resources "$RESOURCES" --output "$OUT" 2>&1 | /usr/bin/tee "$OUT/manual-runtime.log"; then
  STATUS=0
else
  STATUS=$?
fi

printf '\n测试进程退出码：%s\n结果目录：%s\n日志：%s/manual-runtime.log\n' "$STATUS" "$OUT" "$OUT"
if [[ -f "$OUT/results.json" ]]; then
  printf 'results.json：\n'
  /bin/cat "$OUT/results.json"
elif [[ -f "$OUT/watchdog-results.json" ]]; then
  printf 'watchdog-results.json：\n'
  /bin/cat "$OUT/watchdog-results.json"
else
  printf '未生成结构化结果；保留 manual-runtime.log 供诊断。\n'
fi
exit "$STATUS"
