#!/bin/bash
# Normalize `defaults read` output before passing it back to `defaults write -bool`.
normalize_preference_bool() {
  case "$1" in
    1|true|TRUE|yes|YES) printf 'true\n' ;;
    0|false|FALSE|no|NO) printf 'false\n' ;;
    absent) printf 'absent\n' ;;
    *) printf 'Unrecognized boolean preference value\n' >&2; return 2 ;;
  esac
}
