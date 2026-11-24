# Maviso third-party runtime notices

The Runtime build input fingerprint is recorded in `evidence/packaging-source.sha256`. Paths below are relative to the application's `Contents/Resources/Runtime` directory. Copyright and license notices remain with the components. The separate JavaScript dependency notices are in `Contents/Resources/Notices`.

- **Node.js 24.22.1, macOS arm64.** The original Node.js MIT license and notices for bundled dependencies, including OpenSSL, are in `licenses/Node-LICENSE.txt` and `node/LICENSE`. The matching `node-v24.22.1.tar.gz` source is in the Runtime source addendum. [Node.js release files](https://nodejs.org/dist/v24.22.1/)
- **LibreOffice 26.8.1.1, macOS arm64.** This ad-hoc signed build uses The Document Foundation’s LibreOffice core release (build ID `bf6ef2662401c7d6dce671ab4deb26ee0af3a7c1`). MariaDB Connector/C and Culmus fonts are absent from this build. MPL-2.0 and the applicable component-specific licenses apply. Read `LibreOffice.app/Contents/Resources/LICENSE`, `LICENSE.html`, `NOTICE` and the licenses with individual components. Get `libreoffice-26.8.1.1.tar.xz` for the upstream core and third-party build recipes, and the Runtime source addendum for the corresponding build inputs. [The Document Foundation licenses](https://www.libreoffice.org/licenses/)
- **FFmpeg and ffprobe 8.1.3.** Maviso uses FFmpeg under the GNU Lesser General Public License version 2.1 or later. These standalone executables were compiled from the original FFmpeg 8.1.3 source with GPL, nonfree and version 3 options disabled. `licenses/ffmpeg/` includes the license, exact upstream source, configuration and build script. Recipients may replace the tools with compatible modified copies and reverse engineer and debug modifications as permitted by the applicable licenses. [FFmpeg licensing](https://ffmpeg.org/legal.html)
- **yt-dlp 2026.10.26, macOS arm64.** The yt-dlp source is under the Unlicense. The standalone PyInstaller distribution incorporates GPL-covered components, including Mutagen, and is provided under GPL version 3 or later as a combined work, subject to the applicable terms of individual components. The local build from upstream commit `f264a6cbd1f630894da0f368df00f8aae50140e0` omits the Shahid extractor. Its clean modified source and the full third-party license inventory are in `licenses/yt-dlp/`. The source addendum contains pinned native and Python dependencies, Homebrew recipes, and patches. PyInstaller's bootloader exception applies as described by PyInstaller. [yt-dlp licensing](https://github.com/yt-dlp/yt-dlp/tree/f264a6cbd1f630894da0f368df00f8aae50140e0#licensing) · [PyInstaller license](https://pyinstaller.org/en/stable/license.html)

## Source files for this Runtime

Get these archives from the same delivery location as the application:

- `libreoffice-26.8.1.1.tar.xz` contains the upstream core source.
- `libreoffice-build-correspondence.tar.gz` supplies the LibreOffice build configuration, patches and matching third-party build inputs.
- `libreoffice-font-source-and-notices.tar.gz` supplies the matching font source and notices.
- `maviso-runtime-source-addendum.tar.gz` supplies additional Runtime sources. Its `runtime-sources/manifest.json` identifies the component versions and exact source inputs, and `runtime-sources/SHA256SUMS` verifies the included files.

FFmpeg sources and the build configuration are also included in the application.

The application invokes FFmpeg, LibreOffice and yt-dlp as separate command-line processes. Maviso does not restrict the license rights of recipients in the covered works.
