#!/bin/bash
set -euo pipefail
[[ $# == 3 && "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]] || exit 78
SOURCE="$1"; BUILD="$2"; OUT="$3"
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
bash "$ROOT/scripts/runtime-download.sh" --verify "$SOURCE" 7138d28c96d9d3e3af4ee3d8cad72741f8ffb40da90c1112235dea3ecd3178a3 0
mkdir -p "$BUILD/ffmpeg" "$OUT/licenses/ffmpeg"
tar -xJf "$SOURCE" -C "$BUILD/ffmpeg" --strip-components=1
cd "$BUILD/ffmpeg"
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
export MACOSX_DEPLOYMENT_TARGET=26.0
CONFIG=(--prefix="$BUILD/ffmpeg-install" --arch=arm64 --target-os=darwin
 --cc="$(xcrun -f clang)" --disable-autodetect --enable-static --disable-shared
 --disable-gpl --disable-nonfree --disable-version3 --disable-doc --disable-debug
 --disable-ffplay --disable-network --enable-pthreads --enable-videotoolbox
 --enable-audiotoolbox --enable-zlib --enable-bzlib)
printf '%q ' ./configure "${CONFIG[@]}" > "$OUT/evidence/ffmpeg-configure-command.txt"; printf '\n' >> "$OUT/evidence/ffmpeg-configure-command.txt"
if ! ./configure "${CONFIG[@]}" 2>&1 | tee "$OUT/evidence/ffmpeg-configure.log"; then
 [[ ! -f ffbuild/config.log ]] || { cp ffbuild/config.log "$OUT/evidence/ffmpeg-config.log"; cat ffbuild/config.log >&2; }
 exit 1
fi
cp ffbuild/config.log "$OUT/evidence/ffmpeg-config.log"
make -j "$(sysctl -n hw.logicalcpu)" ffmpeg ffprobe 2>&1 | tee "$OUT/evidence/ffmpeg-build.log"
cp ffmpeg ffprobe "$OUT/bin/"
for BIN in ffmpeg ffprobe; do codesign --force --sign - "$OUT/bin/$BIN"; done
cp COPYING.LGPLv2.1 LICENSE.md "$OUT/licenses/ffmpeg/"
cp "$SOURCE" "$OUT/licenses/ffmpeg/ffmpeg-8.1.3-source.tar.xz"
cp "$ROOT/scripts/runtime-ffmpeg.sh" "$OUT/licenses/ffmpeg/build-script.sh"
cp ffbuild/config.mak config.h "$OUT/licenses/ffmpeg/"
