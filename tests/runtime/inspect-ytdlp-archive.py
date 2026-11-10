#!/usr/bin/env python3
"""Read-only inventory of the pinned yt-dlp onedir executable; never runs it."""
import hashlib
import json
import marshal
import pathlib
import plistlib
import re
import struct
import sys
import zlib

if len(sys.argv) != 2:
    raise SystemExit("usage: inspect-ytdlp-archive.py yt-dlp-onedir")

root = pathlib.Path(sys.argv[1])
manifest = pathlib.Path(__file__).resolve().parents[2] / "release/runtime-sources.json"
try:
    expected = json.loads(manifest.read_text())["binaryInspection"]
    executable = root / "yt-dlp_macos"
    if root.is_symlink() or not root.is_dir() or executable.is_symlink() or not executable.is_file():
        raise ValueError
    data = executable.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if len(data) != expected["assetBytes"] or digest != expected["assetSHA256"]:
        raise ValueError
except (OSError, KeyError, TypeError, ValueError, json.JSONDecodeError):
    raise SystemExit("Refusing any asset except the hash-pinned clean yt-dlp onedir executable")

# PyInstaller CArchive/PYZ tables are parsed as data only; no module is imported or executed.
magic = b"MEI\014\013\012\013\016"
cookie = data.rfind(magic)
if cookie < 0:
    raise SystemExit("Pinned yt-dlp executable has no PyInstaller archive")
_, size, toc_offset, toc_size, _, _ = struct.unpack("!8sIIII64s", data[cookie:cookie + 88])
start = cookie + 88 - size
table = data[start + toc_offset:start + toc_offset + toc_size]
entries = {}
offset = 0
while offset < len(table):
    length, pos, compressed_size, _, compressed, _ = struct.unpack("!IIIIBc", table[offset:offset + 18])
    name = table[offset + 18:offset + length].rstrip(b"\0").decode()
    offset += length
    value = data[start + pos:start + pos + compressed_size]
    entries[name] = zlib.decompress(value) if compressed else value
if "PYZ.pyz" not in entries:
    raise SystemExit("Pinned yt-dlp executable has no PYZ module table")
pyz = entries["PYZ.pyz"]
pyz_toc = dict(marshal.loads(pyz[struct.unpack("!I", pyz[8:12])[0]:]))
if any("shahid" in name.casefold() for name in pyz_toc):
    raise SystemExit("Excluded extractor found in pinned yt-dlp module table")


def constants(module):
    _, offset, length = pyz_toc[module]
    return marshal.loads(zlib.decompress(pyz[offset:offset + length])).co_consts


runtime = root / "_internal"
python_info = plistlib.loads((runtime / "Python.framework/Versions/3.14/Resources/Info.plist").read_bytes())
license_bytes = (runtime / "THIRD_PARTY_LICENSES.txt").read_bytes()
if hashlib.sha256(license_bytes).hexdigest() != expected["embeddedNoticeSHA256"]:
    raise SystemExit("Pinned yt-dlp license inventory mismatch")
assert (1, 48, 1) in constants("mutagen")
assert "2026.10.23" in constants("certifi")


def metadata(name):
    matches = list(runtime.glob(f"{name}-*.dist-info/METADATA"))
    if len(matches) != 1:
        raise ValueError
    text = matches[0].read_text(encoding="utf-8")
    return re.search(r"^Version: (.+)$", text, re.M)[1]


result = {
    "assetSHA256": digest,
    "assetBytes": len(data),
    "executed": False,
    "python": python_info["CFBundleShortVersionString"].split(",")[0],
    "embeddedNoticeSHA256": hashlib.sha256(license_bytes).hexdigest(),
    "mutagen": "1.48.1",
    "certifi": "2026.10.23",
    "curl_cffi": metadata("curl_cffi"),
    "websockets": metadata("websockets"),
    "ytDlpVersion": expected["ytDlpVersion"],
    "excludedExtractorModulePresent": False,
    "targetArchitecture": expected["targetArchitecture"],
}
for name, expression, key, version in [
    ("libcrypto.3.dylib", rb"\x003\.6\.3\x00", "openssl", "3.6.3"),
    ("libsqlite3.dylib", rb"3\.53\.4", "sqlite", "3.53.4"),
    ("liblzma.5.dylib", rb"5\.8\.3", "xz", "5.8.3"),
    ("libmpdec.4.dylib", rb"4\.0\.1", "mpdecimal", "4.0.1"),
    ("libzstd.1.dylib", rb"\x001\.5\.7\x00", "zstd", "1.5.7"),
    ("curl_cffi/_wrapper.abi3.so", rb"curl-impersonate/2\.3\.1", "curl-impersonate", "2.3.1"),
]:
    if not re.search(expression, (runtime / name).read_bytes()):
        raise SystemExit("Pinned yt-dlp component inventory mismatch")
    result[key] = version
result["thirdPartyModulePresence"] = [
    name for name in ["Cryptodome", "brotli", "certifi", "cffi", "charset_normalizer", "curl_cffi",
                      "idna", "mutagen", "pycparser", "requests", "typing_extensions", "urllib3",
                      "websockets", "yt_dlp_ejs"]
    if name in pyz_toc
]
print(json.dumps(result, indent=2))
