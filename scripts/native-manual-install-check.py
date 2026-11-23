"""Verify that the first-release product bundle has no active updater."""

import sys
from pathlib import Path


contents = Path(sys.argv[1]) / "Contents"
helper = contents / "Resources/Helpers/MavisoUpdateHelper"
main = (contents / "MacOS/Maviso").read_bytes()
updater_markers = (
    b"MavisoUpdateMenuController",
    b"checkForUpdates",
    b"confirmIfRequested",
    b"Contents/Resources/Helpers/MavisoUpdateHelper",
)
if helper.exists() or helper.is_symlink() or any(marker in main for marker in updater_markers):
    sys.exit("Manual-install package must omit the update controller and helper.")
print("Manual-install package has no update controller or helper.")
