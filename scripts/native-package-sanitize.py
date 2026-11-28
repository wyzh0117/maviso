#!/usr/bin/env python3
"""Remove build-machine paths from first-party release copies and fail closed."""
import os
import pwd
import subprocess
import sys
from pathlib import Path


class PackagePathError(Exception):
    pass


def home_roots():
    roots = set()
    for value in (pwd.getpwuid(os.getuid()).pw_dir, os.environ.get("HOME", "")):
        if value and os.path.isabs(value):
            for root in (os.path.normpath(value), os.path.normpath(os.path.realpath(value))):
                if root == os.path.sep:
                    raise PackagePathError
                roots.add(root)
    return tuple(sorted(roots, key=len, reverse=True))


def is_home_path(value, roots):
    if not os.path.isabs(value):
        return False
    candidate = os.path.normpath(value)
    return any(candidate == root or candidate.startswith(root + os.sep) for root in roots)


def contains_home(stream, needles):
    overlap = max(map(len, needles), default=1) - 1
    tail = b""
    while True:
        chunk = stream.read(1024 * 1024)
        if not chunk:
            return False
        block = tail + chunk
        if any(needle in block for needle in needles):
            return True
        tail = block[-overlap:] if overlap else b""


# The yt-dlp one-dir runtime is a third-party distribution shipped verbatim and
# authenticated by its pinned distributionTreeSha256 during packaging
# (native-build.sh verifies the tree before signing). Its compiled Python
# extensions embed the upstream build machine's source paths (for example a CI
# runner home such as /Users/runner/work/pycryptodome/...), which are baked into
# the pinned artifact and are not this build operator's private paths. Exempt
# only that subtree's regular-file content from the home-path scan; file names,
# symlink targets and every other bundled file (all first-party content and the
# rest of the runtime) remain fully scanned, so a genuine local-path leak still
# fails closed.
PINNED_THIRD_PARTY_RUNTIME = ("Contents", "Resources", "Runtime", "bin", "yt-dlp-onedir")


def scan_bundle(app, needles):
    pinned_root = app.joinpath(*PINNED_THIRD_PARTY_RUNTIME)
    for directory, names, files in os.walk(app, followlinks=False):
        for name in list(names) + files:
            item = Path(directory) / name
            relative = b"/" + item.relative_to(app).as_posix().encode()
            if any(needle in relative for needle in needles):
                return True
            if item.is_symlink():
                if any(needle in os.readlink(item).encode() for needle in needles):
                    return True
                if name in names:
                    names.remove(name)
            elif item.is_file():
                if item.is_relative_to(pinned_root):
                    continue
                with item.open("rb") as source:
                    if contains_home(source, needles):
                        return True
    return False


def run_tool(args):
    try:
        result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    except OSError as error:
        raise PackagePathError from error
    if result.returncode != 0:
        raise PackagePathError
    return result.stdout


def load_rpaths(binary):
    current = None
    rpaths = []
    for line in run_tool(["xcrun", "otool", "-l", str(binary)]).splitlines():
        value = line.strip()
        if value.startswith("cmd "):
            current = value[4:]
        elif current == "LC_RPATH" and value.startswith("path "):
            path_value = value[5:]
            if " (offset " not in path_value or not path_value.endswith(")"):
                raise PackagePathError
            path_value, offset = path_value.rsplit(" (offset ", 1)
            if not offset[:-1].isdigit():
                raise PackagePathError
            rpaths.append(path_value)
    return rpaths


def load_dependencies(binary):
    lines = run_tool(["xcrun", "otool", "-L", str(binary)]).splitlines()
    return [line.strip().split(" (compatibility version ", 1)[0] for line in lines[1:] if line.strip()]


# SwiftPM shipped with Xcode 26.6 (Swift 6.2) generates a resource-bundle accessor
# that embeds the absolute build-scratch path as a plain string literal:
#   let buildPath = "<scratch>/.../<Package>_<Target>.bundle"
# A string literal is not a #file, so -file-prefix-map does not remap it. When the
# checkout lives under the operator home (a CI runner such as /Users/runner/work/...)
# that home path is baked into the first-party executables and the privacy scan
# matches it. Newer SwiftPM (Xcode 27 / Swift 6.4) replaced the literal with a
# runtime candidate search, which is why a local build can look clean while CI fails.
# The literal is only a dead development fallback: the shipped app resolves resources
# through Bundle.main.resourceURL/NativeResources (ResourceHost.swift) and never
# evaluates Bundle.module, so erasing it cannot affect the released product.
# Erase the home-root prefix of that specific SwiftPM resource-bundle literal in
# place, preserving its byte length so Mach-O offsets and the subsequent ad-hoc
# signature stay valid. Only an absolute home-rooted path ending in a SwiftPM
# <Package>_<Target>.bundle under a release/ or debug/ build-product directory is
# touched; every other home-path occurrence (any genuine first-party private leak)
# is left intact and still fails the scan closed.
def neutralize_swiftpm_resource_build_path(binary, roots):
    data = binary.read_bytes()
    original = data
    for root in roots:
        needle = root.encode()
        if not needle:
            continue
        search = 0
        while True:
            index = data.find(needle, search)
            if index < 0:
                break
            end = data.find(b"\0", index)
            if end < 0:
                end = len(data)
            literal = data[index:end]
            basename = literal.rsplit(b"/", 1)[-1]
            if (
                literal.endswith(b".bundle")
                and b"_" in basename
                and (b"/release/" in literal or b"/debug/" in literal)
            ):
                data = data[:index] + b"\0" * len(needle) + data[index + len(needle):]
            search = index + len(needle)
    if data != original:
        binary.write_bytes(data)


def strip_first_party_binary(binary, roots):
    dependencies_before = load_dependencies(binary)
    run_tool(["xcrun", "strip", "-S", str(binary)])
    original_rpaths = load_rpaths(binary)
    private_rpaths = [value for value in original_rpaths if is_home_path(value, roots)]
    if private_rpaths and any(value.startswith("@rpath/") for value in dependencies_before):
        raise PackagePathError
    for value in private_rpaths:
        run_tool(["xcrun", "install_name_tool", "-delete_rpath", value, str(binary)])
    if load_dependencies(binary) != dependencies_before:
        raise PackagePathError
    if any(is_home_path(value, roots) for value in load_rpaths(binary)):
        raise PackagePathError
    neutralize_swiftpm_resource_build_path(binary, roots)


def sanitize(app, roots):
    if app.is_symlink() or not app.is_dir():
        raise PackagePathError
    contents = app / "Contents"
    binaries = (
        contents / "MacOS/Maviso",
        contents / "Resources/Helpers/MavisoRenderPDF",
    )
    for binary in binaries:
        if binary.is_symlink() or not binary.is_file():
            raise PackagePathError
        strip_first_party_binary(binary, roots)
    evidence = contents / "Resources/Runtime/evidence"
    if evidence.is_symlink() or not evidence.is_dir():
        raise PackagePathError
    for item in evidence.iterdir():
        if item.is_symlink() or not item.is_file():
            raise PackagePathError
        if item.name not in {"inputs.tsv", "mac-smoke.json", "packaging-source.sha256"}:
            item.unlink()


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in ("sanitize", "scan"):
        print("Usage: native-package-sanitize.py sanitize|scan Maviso.app", file=sys.stderr)
        return 64
    app = Path(sys.argv[2])
    try:
        roots = home_roots()
    except PackagePathError:
        print("Release privacy check failed.", file=sys.stderr)
        return 1
    needles = tuple(root.encode() for root in roots)
    if not needles:
        print("Release privacy check failed.", file=sys.stderr)
        return 1
    try:
        if sys.argv[1] == "sanitize":
            sanitize(app, roots)
        elif app.is_symlink() or not app.is_dir() or scan_bundle(app, needles):
            raise PackagePathError
    except (OSError, PackagePathError):
        print("Release privacy check failed; matching paths are withheld.", file=sys.stderr)
        return 1
    print("Release privacy scan passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
