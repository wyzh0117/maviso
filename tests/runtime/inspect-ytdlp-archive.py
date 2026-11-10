#!/usr/bin/env python3
"""Read-only inventory of the one hash-pinned clean macOS build. Never executes it."""
import hashlib, json, marshal, pathlib, plistlib, re, struct, sys, zlib
if len(sys.argv) != 2:
    raise SystemExit('usage: inspect-ytdlp-archive.py yt-dlp_macos')
data = pathlib.Path(sys.argv[1]).read_bytes()
expected = '9667d2822ce3bc2e39a4f1097dbae2582b36622c24c08619f07815e7768645f1'
if len(data) != 22471296 or hashlib.sha256(data).hexdigest() != expected:
    raise SystemExit('Refusing any asset except the hash-pinned clean yt-dlp_macos')
# PyInstaller CArchive cookie and table. The Mach-O bootloader is never launched.
magic = b'MEI\014\013\012\013\016'
cookie = data.rfind(magic)
_, size, toc_offset, toc_size, python_code, _ = struct.unpack('!8sIIII64s', data[cookie:cookie+88])
start = cookie + 88 - size
table = data[start+toc_offset:start+toc_offset+toc_size]
entries = {}; offset = 0
while offset < len(table):
    length, pos, compressed_size, original_size, compressed, kind = struct.unpack('!IIIIBc', table[offset:offset+18])
    name = table[offset+18:offset+length].rstrip(b'\0').decode(); offset += length
    value = data[start+pos:start+pos+compressed_size]
    entries[name] = zlib.decompress(value) if compressed else value
result = {'assetSHA256':expected, 'assetBytes':len(data), 'executed':False,
          'python':plistlib.loads(entries['Python.framework/Versions/3.14/Resources/Info.plist'])['CFBundleShortVersionString'].split(',')[0],
          'embeddedNoticeSHA256':hashlib.sha256(entries['THIRD_PARTY_LICENSES.txt']).hexdigest()}
pyz = entries['PYZ.pyz']; pyz_toc = dict(marshal.loads(pyz[struct.unpack('!I',pyz[8:12])[0]:]))
if any('shahid' in name.casefold() for name in pyz_toc):
    raise SystemExit('Excluded extractor found in pinned yt-dlp module table')
def constants(module):
    _, offset, length = pyz_toc[module]
    # Decoding code objects is NOT executing them; only literal constants are inspected.
    return marshal.loads(zlib.decompress(pyz[offset:offset+length])).co_consts
assert (1,48,1) in constants('mutagen')
assert '2026.10.23' in constants('certifi')
result.update(mutagen='1.48.1', certifi='2026.10.23', ytDlpVersion='2026.10.26',
              excludedExtractorModulePresent=False, targetArchitecture='arm64')
for name in ['curl_cffi','websockets']:
    metadata = next(b for p,b in entries.items() if p.startswith(name+'-') and p.endswith('/METADATA')).decode()
    result[name] = re.search(r'^Version: (.+)$', metadata, re.M)[1]
for name, expression, key, version in [
    ('libcrypto.3.dylib',rb'\x003\.6\.3\x00','openssl','3.6.3'),
    ('libsqlite3.dylib',rb'3\.53\.4','sqlite','3.53.4'),
    ('liblzma.5.dylib',rb'5\.8\.3','xz','5.8.3'),
    ('libmpdec.4.dylib',rb'4\.0\.1','mpdecimal','4.0.1'),
    ('libzstd.1.dylib',rb'\x001\.5\.7\x00','zstd','1.5.7'),
    ('curl_cffi/_wrapper.abi3.so',rb'curl-impersonate/2\.3\.1','curl-impersonate','2.3.1'),
]:
    assert re.search(expression,entries[name]);result[key] = version
result['thirdPartyModulePresence'] = [n for n in ['Cryptodome','brotli','certifi','cffi','charset_normalizer','curl_cffi','idna','mutagen','pycparser','requests','typing_extensions','urllib3','websockets','yt_dlp_ejs'] if n in pyz_toc]
print(json.dumps(result,indent=2))
