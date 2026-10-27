#!/bin/bash
# Downloads only pinned HTTPS inputs. Every reuse rechecks the bytes; never executes a downloaded file.
set -euo pipefail
verify() {
 local file="$1" expected="$2" size="$3" actual
 [[ "$expected" =~ ^[a-f0-9]{64}$ && "$size" =~ ^[0-9]+$ ]] || { echo 'Invalid checksum metadata' >&2; return 65; }
 [[ -f "$file" && ! -L "$file" ]] || { echo 'Missing or symlinked runtime input' >&2; return 65; }
 actual="$(shasum -a 256 "$file")"; actual="${actual%% *}"
 [[ "$actual" == "$expected" ]] || { echo "Runtime SHA-256 mismatch: $file" >&2; return 65; }
 [[ "$size" == 0 || "$(wc -c < "$file" | tr -d ' ')" == "$size" ]] || { echo "Runtime byte length mismatch: $file" >&2; return 65; }
}
if [[ "${1:-}" == --verify ]]; then [[ $# == 4 ]] || exit 64; verify "$2" "$3" "$4"; exit; fi
[[ $# == 5 ]] || { echo 'usage: runtime-download.sh URL DEST SHA256 BYTES CACHE_DIR' >&2; exit 64; }
URL="$1"; NAME="$2"; SHA="$3"; SIZE="$4"; CACHE="$5"
[[ "$URL" == https://* && "$NAME" != */* && "$NAME" != .* ]] || exit 64
mkdir -p "$CACHE"; [[ ! -L "$CACHE" ]] || exit 65
DEST="$CACHE/$NAME"
if [[ -e "$DEST" || -L "$DEST" ]]; then verify "$DEST" "$SHA" "$SIZE"; printf '%s\n' "$DEST"; exit; fi
TEMP="$(mktemp "$CACHE/.download.XXXXXX")"
trap 'rm -f "$TEMP"' EXIT
curl --fail --location --proto '=https' --proto-redir '=https' --tlsv1.2 --retry 3 --connect-timeout 30 --max-time 1200 --output "$TEMP" "$URL"
verify "$TEMP" "$SHA" "$SIZE"
chmod 444 "$TEMP"; mv "$TEMP" "$DEST"; printf '%s\n' "$DEST"
