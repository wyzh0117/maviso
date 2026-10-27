#!/bin/bash
set -euo pipefail
[[ $# == 1 && -f "$1" ]] || exit 64
# FFmpeg wraps its license text across lines; matching one physical line is incorrect.
TEXT="$(tr '\n\r\t' '   ' < "$1")"
[[ "$TEXT" == *'GNU Lesser General Public License'* ]] || { echo 'FFmpeg LGPL license statement missing' >&2; exit 65; }
if grep -Eq -- '--enable-(gpl|nonfree|version3)([[:space:]]|$)' "$1"; then echo 'Disallowed FFmpeg license configuration' >&2; exit 65; fi
