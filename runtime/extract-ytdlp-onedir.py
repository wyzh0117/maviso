#!/usr/bin/env python3
"""Verify and safely extract the pinned yt-dlp onedir distribution."""
import hashlib
import json
import os
import posixpath
import shutil
import stat
import sys
import tarfile
import tempfile
from pathlib import Path

MAX_MEMBERS = 512
MAX_UNPACKED_BYTES = 128 * 1024 * 1024
ROOT_NAME = "yt-dlp-onedir"


def fail():
    raise ValueError


def sha256_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def artifact_pin(manifest, archive):
    if manifest.is_symlink() or not manifest.is_file():
        fail()
    rows = []
    for line in manifest.read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        fields = line.split("|")
        if len(fields) != 5:
            fail()
        if fields[0] == "ytdlp":
            rows.append(fields)
    if len(rows) != 1:
        fail()
    _, filename, digest, size, url = rows[0]
    if (
        filename != archive.name
        or url != "local-cache"
        or len(digest) != 64
        or any(char not in "0123456789abcdef" for char in digest)
        or not size.isdecimal()
        or archive.is_symlink()
        or not archive.is_file()
        or archive.stat().st_size != int(size)
        or sha256_file(archive) != digest
    ):
        fail()
    return digest, int(size)


def safe_members(tar):
    members = tar.getmembers()
    if not members or len(members) > MAX_MEMBERS:
        fail()
    seen = set()
    kinds = {}
    total_bytes = 0
    root_count = 0
    normalized = []
    for member in members:
        name = member.name
        if member.pax_headers or "\\" in name or "\0" in name:
            fail()
        if member.isdir() and name.endswith("/"):
            name = name[:-1]
        parts = name.split("/")
        if name.startswith("/") or any(part in ("", ".", "..") for part in parts):
            fail()
        if parts[0] != ROOT_NAME:
            fail()
        if name == ROOT_NAME:
            if not member.isdir() or member.mode & ~0o777 or member.mode & 0o022:
                fail()
            root_count += 1
            normalized.append((member, "", "directory"))
            continue
        relative = "/".join(parts[1:])
        if relative in seen:
            fail()
        seen.add(relative)
        mode = member.mode
        if mode & ~0o777:
            fail()
        if member.isdir():
            if mode & 0o022 or not mode & 0o500:
                fail()
            kind = "directory"
        elif member.isreg():
            if mode & 0o022 or not mode & 0o400 or member.size < 0:
                fail()
            total_bytes += member.size
            if total_bytes > MAX_UNPACKED_BYTES:
                fail()
            kind = "file"
        elif member.issym():
            target = member.linkname
            target_parts = target.split("/")
            if (
                mode != 0o755
                or not target
                or target.startswith("/")
                or "\\" in target
                or "\0" in target
                or any(part in ("", ".", "..") for part in target_parts)
            ):
                fail()
            resolved = posixpath.normpath(posixpath.join(posixpath.dirname(relative), target))
            if resolved == ".." or resolved.startswith("../") or resolved.startswith("/"):
                fail()
            kind = "symlink"
        else:
            fail()
        kinds[relative] = kind
        normalized.append((member, relative, kind))
    if root_count != 1:
        fail()
    for _, relative, _ in normalized:
        if not relative:
            continue
        parts = relative.split("/")
        for index in range(1, len(parts)):
            parent = "/".join(parts[:index])
            if kinds.get(parent) != "directory":
                fail()
    if kinds.get("yt-dlp_macos") != "file":
        fail()
    executable = next(member for member, relative, _ in normalized if relative == "yt-dlp_macos")
    if executable.size <= 0 or not executable.mode & 0o111:
        fail()
    return normalized


def inventory(root, archive_hash, archive_bytes):
    entries = []
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root).as_posix()
        mode = stat.S_IMODE(path.lstat().st_mode)
        if path.is_symlink():
            # Symlink mode is not portable; bind the pinned archive's mode instead.
            row = {"kind": "symlink", "mode": 0o755, "target": path.readlink().as_posix()}
        elif path.is_dir():
            row = {"kind": "directory", "mode": mode}
        elif path.is_file():
            digest = sha256_file(path)
            row = {"kind": "file", "mode": mode, "size": path.stat().st_size, "sha256": digest}
        else:
            fail()
        entries.append((relative, row))
    entries.sort(key=lambda entry: entry[0])
    tree_hash = hashlib.sha256()
    for relative, row in entries:
        tree_hash.update(
            relative.encode("utf-8")
            + b"\0"
            + json.dumps(row, sort_keys=True, separators=(",", ":")).encode("utf-8")
            + b"\n"
        )
    return {
        "schemaVersion": 1,
        "archiveSha256": archive_hash,
        "archiveBytes": archive_bytes,
        "treeSha256": tree_hash.hexdigest(),
        "regularFiles": sum(row["kind"] == "file" for _, row in entries),
        "symlinks": sum(row["kind"] == "symlink" for _, row in entries),
        "regularFileBytes": sum(row.get("size", 0) for _, row in entries),
    }


def main():
    if len(sys.argv) != 5:
        return 64
    archive, destination, manifest, inventory_path = map(Path, sys.argv[1:])
    try:
        if (
            destination.exists()
            or destination.is_symlink()
            or destination.parent.is_symlink()
            or not destination.parent.is_dir()
            or inventory_path.exists()
            or inventory_path.is_symlink()
            or inventory_path.parent.is_symlink()
            or not inventory_path.parent.is_dir()
            or os.path.commonpath((str(destination.absolute()), str(inventory_path.absolute())))
            == str(destination.absolute())
        ):
            fail()
        archive_hash, archive_bytes = artifact_pin(manifest, archive)
        with tarfile.open(archive, "r:gz") as tar:
            members = safe_members(tar)
            staging = Path(tempfile.mkdtemp(prefix=".yt-dlp-onedir-", dir=destination.parent))
            payload = staging / "payload"
            payload.mkdir(mode=0o700)
            directories = sorted(
                ((member, relative) for member, relative, kind in members if kind == "directory" and relative),
                key=lambda item: item[1].count("/"),
            )
            for _, relative in directories:
                (payload / relative).mkdir(mode=0o700)
            for member, relative, kind in members:
                if kind != "file":
                    continue
                output = payload / relative
                with tar.extractfile(member) as source, output.open("xb") as target:
                    shutil.copyfileobj(source, target, 1024 * 1024)
                output.chmod(member.mode & 0o755)
            for member, relative, kind in members:
                if kind == "symlink":
                    os.symlink(member.linkname, payload / relative)
            for path in sorted(payload.rglob("*"), key=lambda item: len(item.parts), reverse=True):
                if path.is_symlink():
                    resolved = path.resolve(strict=True)
                    if os.path.commonpath((payload.resolve(), resolved)) != str(payload.resolve()):
                        fail()
                elif path.is_dir():
                    member = next(m for m, rel, kind in members if rel == path.relative_to(payload).as_posix() and kind == "directory")
                    path.chmod(member.mode & 0o755)
            root_member = next(member for member, relative, kind in members if not relative and kind == "directory")
            payload.chmod(root_member.mode & 0o755)
            details = inventory(payload, archive_hash, archive_bytes)
            os.rename(payload, destination)
            staging.rmdir()
        with inventory_path.open("x", encoding="utf-8") as output:
            json.dump(details, output, indent=2)
            output.write("\n")
        inventory_path.chmod(0o600)
        print("Verified and extracted pinned yt-dlp onedir archive.")
        return 0
    except (OSError, ValueError, tarfile.TarError, EOFError, RuntimeError):
        if "destination" in locals() and destination.is_dir() and not destination.is_symlink():
            shutil.rmtree(destination, ignore_errors=True)
        if "inventory_path" in locals() and inventory_path.is_file() and not inventory_path.is_symlink():
            inventory_path.unlink(missing_ok=True)
        if "staging" in locals() and staging.is_dir() and not staging.is_symlink():
            shutil.rmtree(staging, ignore_errors=True)
        print("Rejected yt-dlp onedir archive.", file=sys.stderr)
        return 65


if __name__ == "__main__":
    sys.exit(main())
