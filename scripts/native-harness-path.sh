#!/usr/bin/env bash
set -euo pipefail

reject_untrusted_harness() {
  printf '%s\n' 'Require a canonical executable from the isolated SwiftPM harness scratch build.' >&2
  exit 66
}

require_trusted_native_harness() {
  local out_arg="${1:-}" bin="${2:-}" out_real harness_root harness_real bin_dir bin_real triple_dir
  [[ "$out_arg" == /* && -d "$out_arg" && ! -L "$out_arg" ]] || reject_untrusted_harness
  out_real="$(cd "$out_arg" 2>/dev/null && pwd -P)" || reject_untrusted_harness
  [[ "$out_arg" == "$out_real" ]] || reject_untrusted_harness

  harness_root="$out_real/swiftpm-harness"
  [[ -d "$harness_root" && ! -L "$harness_root" ]] || reject_untrusted_harness
  harness_real="$(cd "$harness_root" 2>/dev/null && pwd -P)" || reject_untrusted_harness
  [[ "$harness_root" == "$harness_real" ]] || reject_untrusted_harness

  [[ "$bin" == /* && -f "$bin" && -x "$bin" && ! -L "$bin" ]] || reject_untrusted_harness
  bin_dir="$(cd "$(dirname "$bin")" 2>/dev/null && pwd -P)" || reject_untrusted_harness
  bin_real="$bin_dir/$(basename "$bin")"
  [[ "$bin" == "$bin_real" ]] || reject_untrusted_harness
  # SwiftPM places the harness product under two canonical layouts depending on
  # the build engine: Swift Build (Xcode 27+ default) uses out/Products/<Config>,
  # while the classic native engine (Xcode 26.6 CI default) uses
  # <target-triple>/<config>. Both are genuine isolated scratch products; accept
  # only those exact locations and keep every symlink/realpath/executable check.
  case "$bin_real" in
    "$harness_real/out/Products/Debug/MavisoIntegrationTest"|"$harness_real/out/Products/Release/MavisoIntegrationTest") return 0 ;;
    "$harness_real/"*"/debug/MavisoIntegrationTest"|"$harness_real/"*"/release/MavisoIntegrationTest")
      # The classic layout is exactly <scratch>/<triple>/<config>/<product>; the
      # triple is a single path component, so reject deeper/arbitrary nesting.
      triple_dir="$(dirname "$(dirname "$bin_real")")"
      [[ "$triple_dir" == "$harness_real/"* && "$triple_dir" != "$harness_real/"*/* ]] || reject_untrusted_harness
      return 0 ;;
    *) reject_untrusted_harness ;;
  esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  require_trusted_native_harness "${1:-}" "${2:-}"
fi
