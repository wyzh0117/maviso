#!/bin/bash
set -euo pipefail

if [[ "$#" -ne 3 ]]; then
  echo 'Usage: publish-runtime.sh STAGED_RUNTIME DESTINATION BACKUP' >&2
  exit 64
fi

STAGED="$1"
DESTINATION="$2"
BACKUP="$3"

[[ "$STAGED" == /* && "$DESTINATION" == /* && "$BACKUP" == /* ]] || {
  echo 'Runtime publication paths must be absolute.' >&2
  exit 64
}
[[ "$(basename "$STAGED")" == runtime && "$(basename "$DESTINATION")" == runtime ]] || {
  echo 'Staged and destination directories must both be named runtime.' >&2
  exit 64
}
[[ "$(basename "$BACKUP")" == .runtime-previous.* ]] || {
  echo 'Backup directory must use the .runtime-previous.* name.' >&2
  exit 64
}
[[ -d "$STAGED" && ! -L "$STAGED" && -d "$STAGED/LibreOffice.app" && ! -L "$STAGED/LibreOffice.app" ]] || {
  echo 'Staged runtime or LibreOffice bundle is missing or is a symlink.' >&2
  exit 1
}
[[ -d "$(dirname "$DESTINATION")" && ! -L "$(dirname "$DESTINATION")" ]] || {
  echo 'Runtime destination parent is missing or is a symlink.' >&2
  exit 1
}
[[ ! -e "$BACKUP" && ! -L "$BACKUP" ]] || {
  echo 'Runtime backup path already exists; refusing to overwrite it.' >&2
  exit 1
}

STAGE_PARENT="$(cd -P "$(dirname "$STAGED")" && pwd -P)"
DESTINATION_PARENT="$(cd -P "$(dirname "$DESTINATION")" && pwd -P)"
BACKUP_PARENT="$(cd -P "$(dirname "$BACKUP")" && pwd -P)"
STAGE_GRANDPARENT="$(cd -P "$STAGE_PARENT/.." && pwd -P)"
case "$(basename "$STAGE_PARENT")" in
  .runtime-stage|.runtime-stage.*) ;;
  *) echo 'Staged runtime must be inside a .runtime-stage directory.' >&2; exit 1 ;;
esac
[[ "$STAGE_GRANDPARENT" == "$DESTINATION_PARENT" && "$BACKUP_PARENT" == "$DESTINATION_PARENT" ]] || {
  echo 'Runtime stage, destination, and backup must share the same dist parent.' >&2
  exit 1
}

if [[ -e "$DESTINATION" || -L "$DESTINATION" ]]; then
  [[ -d "$DESTINATION" && ! -L "$DESTINATION" ]] || {
    echo 'Existing runtime destination is not a real directory.' >&2
    exit 1
  }
  [[ -d "$DESTINATION/LibreOffice.app" && ! -L "$DESTINATION/LibreOffice.app" ]] || {
    echo 'Existing runtime LibreOffice bundle is missing or is a symlink.' >&2
    exit 1
  }
fi

previous_saved=0
publish_attempted=0
verified=0
rollback_on_exit() {
  status=$?
  trap - EXIT
  if (( verified == 0 )); then
    if (( publish_attempted == 1 )) && [[ -e "$DESTINATION" && ! -e "$STAGED" ]]; then
      if ! mv "$DESTINATION" "$STAGED"; then
        echo "Could not return unverified runtime to stage; inspect: $DESTINATION" >&2
        exit 1
      fi
    fi
    if (( previous_saved == 1 )) && [[ -e "$BACKUP" && ! -e "$DESTINATION" ]]; then
      if ! mv "$BACKUP" "$DESTINATION"; then
        echo "Could not restore prior runtime; it remains at: $BACKUP" >&2
        exit 1
      fi
    fi
  fi
  exit "$status"
}
trap rollback_on_exit EXIT

if ! codesign --verify --deep --strict --verbose=2 "$STAGED/LibreOffice.app"; then
  echo 'Staged LibreOffice signature verification failed; runtime was not published.' >&2
  exit 1
fi

if [[ -e "$DESTINATION" ]]; then
  previous_saved=1
  mv "$DESTINATION" "$BACKUP" || {
    echo 'Could not move the previous runtime to its rollback location.' >&2
    exit 1
  }
fi

publish_attempted=1
mv "$STAGED" "$DESTINATION" || {
  echo 'Could not publish staged runtime; restoring the previous runtime if present.' >&2
  exit 1
}

if ! codesign --verify --deep --strict --verbose=2 "$DESTINATION/LibreOffice.app"; then
  echo 'Final LibreOffice signature verification failed; rolling back runtime publication.' >&2
  exit 1
fi
verified=1

if (( previous_saved == 1 )); then
  rm -rf "$BACKUP" || {
    echo "New runtime is verified, but the previous runtime remains at: $BACKUP" >&2
    exit 1
  }
fi
