#!/usr/bin/env python3
"""Produce, independently hash, and verify a local frozen-candidate packet.

This script never runs acceptance tests, changes the App, uses the network, or
reads credentials.  A manifest supplies already-executed raw evidence and real
execution/run receipts.  Raw bytes are copied unchanged below raw/; all added
bindings and execution envelopes are explicitly labeled normalized derivatives.
"""
import argparse
import datetime as dt
import hashlib
import json
import os
import pathlib
import plistlib
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import uuid
import zipfile

SCHEMA_VERSION = 1
TAG = 'v0.1.5'
BUILD = '40'
APP_PATH = 'Maviso.app/Contents/MacOS/Maviso'
ARCHIVE_PATH = 'dist/Maviso-macos26-arm64.zip'
NODE = '/opt/homebrew/bin/node'
PYTHON = '/usr/bin/python3'
GIT = '/usr/bin/git'
PREFIX = 'MAVISO_EXECUTION_ENVELOPE '
DERIVATION_PREFIX = 'MAVISO_NORMALIZED_DERIVATIVE '
PRODUCER = 'scripts/local-frozen-candidate.py'
MAX_EVIDENCE_FILE = 134217728
MAX_EVIDENCE_TOTAL = 1073741824
MAX_ARCHIVE = 2000000000
ZERO_BYTE_CONTRACT = 'maviso-zero-byte-receipts/v1'
ZERO_BYTE_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
ZERO_BYTE_LOG_NAMES = (
    'shipped-lifecycle-launch-1.stdout.log',
    'shipped-lifecycle-launch-1.stderr.log',
    'shipped-lifecycle-launch-2.stdout.log',
    'shipped-lifecycle-launch-2.stderr.log',
)
ZERO_BYTE_RAW_PREFIX = 'raw/native-final-gates/gates/shipped-lifecycle/'
# Reviewed source identity is intentionally commit-independent: a later commit
# may retain these exact safe bytes.  The Git mode must still be a regular file.
REVIEWED_SENSITIVE_SOURCE_ALLOWLIST = {
    'scripts/create-update-signing-key.mjs': {
        'blobOID': 'fb6efc88836dcb9f9e47d3f2e557af94ebd94402',
        'sha256': 'e9296dbb3cd2f3226bd07cc4bc38fb344d8e1417125de65bd2f1c5c79510cf11',
    },
}
SHA_RE = re.compile(r'^[0-9a-f]{64}$')
OID_RE = re.compile(r'^[0-9a-f]{40}$')
UUID4_RE = re.compile(r'^[0-9]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
TIME_RE = re.compile(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$')
SENSITIVE_RE = re.compile(r'(?:^id_(?:rsa|dsa|ecdsa|ed25519)$|\.pem$|\.key$|\.p12$|\.pfx$|\.env(?:\.|$)|(?:^|[-_.])(?:api[-_.]?key|private[-_.]?key|signing[-_.]?key)(?:[-_.]|$))', re.I)
SCENARIOS = {
    'C01': ['C01-NEW', 'C01-IMPORT-FORMATS', 'C01-MIXED-PDF', 'C01-PARSE-FAILURE', 'C01-ORIGINAL-HASH', 'C01-MANUAL'],
    'C02': ['C02-STRUCTURE', 'C02-TABLE', 'C02-UNDO-REDO', 'C02-COLD'],
    'C03': ['C03-FORMAT', 'C03-SELECTION', 'C03-IME', 'C03-WEBVIEW-HIT'],
    'C04': ['C04-CHAPTER', 'C04-QUESTION', 'C04-LINKS', 'C04-NORESULT'],
    'C05': ['C05-NAV', 'C05-READER', 'C05-QUOTE', 'C05-FAILURE-PRESERVE'],
    'C06': ['C06-DISCOVERED', 'C06-COLLECTED', 'C06-ADOPTED', 'C06-DUPLICATE', 'C06-DELETE-REOPEN', 'C06-EXCLUSION'],
    'C07': ['C07-LOCAL', 'C07-PLAYBACK', 'C07-TRIM', 'C07-VERIFY', 'C07-FAILURE', 'C07-WEB'],
    'C08': ['C08-FORMATS', 'C08-CANCEL-OVERWRITE', 'C08-TXT-CANCEL', 'C08-MEDIA', 'C08-EXTERNAL-CONFLICT', 'C08-PERMISSION', 'C08-COLD-MOVE'],
    'G01': ['G01-REQUIREMENTS', 'G01-INVALID', 'G01-RETENTION'],
    'G02': ['G02-GENERATE', 'G02-STATES', 'G02-FAILURE-RECOVERY'],
    'G03': ['G03-PREVIEW', 'G03-MANUAL-LAYOUT'],
    'G04': ['G04-REGENERATE', 'G04-IDENTITY', 'G04-CANCEL', 'G04-LATE-ISOLATION'],
    'G05': ['G05-EXPORT', 'G05-OPEN', 'G05-INTEGRITY'],
    'G06': ['G06-STYLE-HASH'],
    'O01': ['O01-GATEKEEPER', 'O01-CONFIGURE', 'O01-ISOLATION', 'O01-INVALID-KEY', 'O01-RESTART', 'O01-CLEANUP'],
    'O02': ['O02-STATE', 'O02-ZOOM-OVERLAY', 'O02-PERSISTENCE'],
    'O03': ['O03-UNSAVED', 'O03-ABNORMAL', 'O03-EXPLICIT-RESTORE'],
    'O04': ['O04-CANCEL', 'O04-NETWORK', 'O04-INTEGRITY'],
}
GATES = ['workspace', 'editor', 'ime', 'import', 'save-picker', 'model-cancel', 'real-browser', 'public-media', 'acceptance-gaps', 'document-review', 'shipped-lifecycle']
PREFLIGHT_GATES = set(GATES) - {'document-review', 'shipped-lifecycle'}
NATIVE_COMMAND = 'scripts/native-final-gates.sh'
READER_COMMAND = 'maviso reader-output validation'
NODE_COMMAND = 'npm test'
SWIFT_COMMAND = 'swift test --package-path apps/macos --configuration release'
READERS = {'PPTX': ('Microsoft PowerPoint', 'pptx'), 'DOCX': ('Microsoft Word', 'docx'), 'PDF': ('Preview', 'pdf'), 'HTML': ('Safari', 'html')}
LIFECYCLE_CHECKS = [
    'launch 1 executes the actual shipped bundle',
    'shipped process terminated by SIGKILL, not a same-process rebuild',
    'launch 2 executes the actual shipped bundle',
    'cold relaunch uses a distinct shipped process',
    'recovery does not restore stale write authority',
    'cancelling overwrite preserves the owned sentinel byte-for-byte',
    'confirmed TXT preserves readable markers after explicit semantic-loss approval',
    'successful save retires the owned recovery checkpoint',
    'owned shipped descendants cleaned',
]
IDENTITY_FIELDS = ['sourceCommit', 'sourceSnapshotSHA256', 'appSHA256', 'archiveSHA256', 'runId']
ENV_FIELDS = ['platform', 'arch', 'osVersion', 'nodeVersion', 'nodeExecutable', 'swiftVersion', 'xcodeVersion']


class EvidenceError(RuntimeError):
    pass


def require(condition, message):
    if not condition:
        raise EvidenceError(message)


def native_gate_status(name, status):
    require(isinstance(name, str), 'native gate name is invalid')
    if name == 'document-review':
        allowed = {'document_review_preflight_passed'}
    elif name == 'shipped-lifecycle':
        allowed = {'passed'}
    else:
        require(name in PREFLIGHT_GATES, 'unknown native gate: ' + name)
        allowed = {'passed', 'partial_ui_passed'}
    require(isinstance(status, str) and status in allowed, 'native gate status is invalid: ' + name + '/' + str(status))
    return status


def exact_keys(value, keys, label):
    require(isinstance(value, dict), label + ' must be an object')
    require(set(value) == set(keys), label + ' has missing or unknown fields')


def digest_bytes(data):
    return hashlib.sha256(data).hexdigest()


def hash_file(path, maximum=MAX_EVIDENCE_FILE):
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode), 'not a regular non-symlink file: ' + str(path))
    require(0 < before.st_size <= maximum, 'empty or oversized file: ' + str(path))
    value = hashlib.sha256()
    with path.open('rb') as stream:
        while True:
            chunk = stream.read(1024 * 1024)
            if not chunk:
                break
            value.update(chunk)
    after = path.stat()
    require((before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) ==
            (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns),
            'file changed while hashing: ' + str(path))
    return value.hexdigest()


def zero_byte_hash(path, label, maximum=0):
    """Reopen a receipt-only raw file; no other evidence path may use this exception."""
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode), label + ' must be a regular non-symlink file: ' + str(path))
    require(before.st_size <= maximum, label + ' is oversized: ' + str(path))
    descriptor = os.open(str(path), os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
    try:
        opened = os.fstat(descriptor)
        require(stat.S_ISREG(opened.st_mode) and opened.st_size <= maximum, label + ' is not a bounded regular file')
        require((before.st_dev, before.st_ino) == (opened.st_dev, opened.st_ino), label + ' changed before opening')
        data = os.read(descriptor, 1)
        require(data == b'', label + ' is not empty')
    finally:
        os.close(descriptor)
    after = path.lstat()
    require((before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) ==
            (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns),
            label + ' changed while hashing: ' + str(path))
    return ZERO_BYTE_SHA256


def reject_sensitive_name(path, label, blob_oid=None, blob_bytes=None, mode=None):
    sensitive = SENSITIVE_RE.search(pathlib.PurePosixPath(path).name)
    reviewed = REVIEWED_SENSITIVE_SOURCE_ALLOWLIST.get(path)
    allowed = (reviewed is not None and mode in ('100644', '100755')
               and blob_oid == reviewed['blobOID'] and blob_bytes is not None
               and digest_bytes(blob_bytes) == reviewed['sha256'])
    require(not sensitive or allowed, label + ' may refer to a credential/private key: ' + path)


def safe_path(value, base, label):
    require(isinstance(value, str) and value and '\0' not in value, label + ' path is invalid')
    reject_sensitive_name(value, label)
    path = pathlib.Path(value)
    if not path.is_absolute():
        path = base / path
    # Inspect the un-resolved components: resolve() would hide symlinks.
    absolute = pathlib.Path(os.path.abspath(str(path)))
    # macOS exposes temporary directories through /var -> /private/var.  That
    # platform alias is allowed, but evidence-local symlinks are never followed.
    current = absolute
    while True:
        if current.is_symlink():
            require(sys.platform == 'darwin' and str(current) == '/var' and current.resolve(strict=True) == pathlib.Path('/private/var'),
                    label + ' contains a symbolic link: ' + str(current))
        if current == current.parent:
            break
        current = current.parent
    return absolute.resolve(strict=True)


def relative_path(value, label):
    require(isinstance(value, str) and value and '\0' not in value and not value.startswith('/'), label + ' is unsafe')
    parts = value.split('/')
    require(all(part and part not in ('.', '..') for part in parts) and '\\' not in value, label + ' is unsafe')
    return value


def read_bytes(path, label, maximum=MAX_EVIDENCE_FILE):
    require(path.is_file() and not path.is_symlink(), label + ' must be a regular non-symlink file')
    require(0 < path.stat().st_size <= maximum, label + ' is empty or oversized')
    return path.read_bytes()


def parse_json(data, label):
    try:
        value = json.loads(data.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise EvidenceError(label + ' is not UTF-8 JSON: ' + str(exc)) from exc
    require(isinstance(value, dict), label + ' must be a JSON object')
    return value


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + '\n').encode('utf-8')


def compact_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def parse_time(value, label):
    require(isinstance(value, str) and TIME_RE.match(value), label + ' must be an ISO-8601 timestamp with timezone')
    try:
        parsed = dt.datetime.fromisoformat(value[:-1] + '+00:00' if value.endswith('Z') else value)
    except ValueError as exc:
        raise EvidenceError(label + ' is invalid: ' + str(exc)) from exc
    require(parsed.tzinfo is not None, label + ' must include a timezone')
    return parsed.astimezone(dt.timezone.utc)


def within(value, start, finish, label):
    moment = parse_time(value, label)
    require(start <= moment <= finish, label + ' is outside the local run')
    return moment


def copy_unchanged(source, target):
    require(source.is_file() and not source.is_symlink(), 'raw source is not a regular file: ' + str(source))
    require(0 < source.stat().st_size <= MAX_EVIDENCE_FILE, 'raw source is empty or oversized: ' + str(source))
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    require(not target.exists() and not target.is_symlink(), 'duplicate evidence output: ' + str(target))
    shutil.copyfile(source, target, follow_symlinks=False)
    os.chmod(target, stat.S_IMODE(source.stat().st_mode))
    require(hash_file(source) == hash_file(target), 'raw copy changed bytes: ' + str(source))


def copy_zero_byte_unchanged(source, target):
    require(source.is_file() and not source.is_symlink(), 'raw receipt-only source is not a regular file: ' + str(source))
    require(zero_byte_hash(source, 'raw receipt-only source') == ZERO_BYTE_SHA256, 'raw receipt-only source is not empty')
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    require(not target.exists() and not target.is_symlink(), 'duplicate evidence output: ' + str(target))
    with target.open('xb'):
        pass
    os.chmod(target, stat.S_IMODE(source.stat().st_mode))
    require(zero_byte_hash(source, 'raw receipt-only source') == zero_byte_hash(target, 'raw receipt-only copy'),
            'raw receipt-only copy changed bytes: ' + str(source))


def copy_tree(source, target, label, zero_byte_paths=()):
    require(source.is_dir() and not source.is_symlink(), label + ' must be a plain directory')
    zero_byte_paths = set(zero_byte_paths)
    for current, directories, files in os.walk(str(source), followlinks=False):
        directories.sort()
        files.sort()
        for name in directories + files:
            require(not (pathlib.Path(current) / name).is_symlink(), label + ' contains a symbolic link')
        for name in files:
            item = pathlib.Path(current) / name
            reject_sensitive_name(name, label)
            require(stat.S_ISREG(item.lstat().st_mode), label + ' contains a non-regular file')
            if item in zero_byte_paths:
                copy_zero_byte_unchanged(item, target / item.relative_to(source))
            else:
                copy_unchanged(item, target / item.relative_to(source))


def inventory_tree(root, zero_byte_paths=()):
    require(root.is_dir() and not root.is_symlink(), 'raw inventory root must be a plain directory')
    zero_byte_paths = set(zero_byte_paths)
    result = {}
    for current, directories, files in os.walk(str(root), followlinks=False):
        directories.sort()
        files.sort()
        for name in directories + files:
            require(not (pathlib.Path(current) / name).is_symlink(), 'raw inventory contains a symbolic link')
        for name in files:
            path = pathlib.Path(current) / name
            relative = path.relative_to(root).as_posix()
            reject_sensitive_name(relative, 'raw inventory')
            relative_path(relative, 'raw inventory path')
            result[relative] = zero_byte_hash(path, 'raw zeroByteReceipt') if path in zero_byte_paths else hash_file(path)
    return result


def pinned_public_trust(repository):
    source_path = repository / 'apps/macos/Sources/MavisoNative/UpdateTrust.swift'
    source = source_path.read_text(encoding='utf-8')
    keys = re.findall(r'^\s*public static let keyID="([a-f0-9]{16})"$', source, re.M)
    values = re.findall(r'^\s*public static let publicKeyBase64="([A-Za-z0-9+/]{43}=)"$', source, re.M)
    require(len(keys) == 1 and len(values) == 1, 'cannot read pinned public update trust')
    return {'keyID': keys[0], 'publicKeyBase64': values[0]}


def git(repository, *arguments, binary=False):
    result = subprocess.run([GIT] + list(arguments), cwd=str(repository), stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, timeout=120, check=False)
    require(result.returncode == 0, 'Git command failed: ' + result.stderr.decode('utf-8', 'replace').strip())
    return result.stdout if binary else result.stdout.decode('utf-8').strip()


def frozen_source(repository, candidate, supplied_snapshot):
    require(repository.is_dir() and not repository.is_symlink(), 'repository must be a plain directory')
    status = git(repository, 'status', '--porcelain=v1', '--untracked-files=all')
    require(status == '', 'source identity requires a clean committed checkout: ' + status)
    head = git(repository, 'rev-parse', 'HEAD')
    require(OID_RE.fullmatch(head) and candidate['sourceCommit'] == head, 'candidate sourceCommit must equal clean HEAD')
    tree = git(repository, 'rev-parse', 'HEAD^{tree}')
    require(OID_RE.fullmatch(tree), 'Git tree must be a SHA-1 object ID')
    if 'sourceTree' in candidate:
        require(candidate['sourceTree'] == tree, 'candidate sourceTree differs from Git')
    raw = git(repository, 'ls-tree', '-r', '-z', '--full-tree', 'HEAD', binary=True)
    files = []
    for row in raw.split(b'\0'):
        if not row:
            continue
        match = re.fullmatch(rb'(100644|100755|120000) blob ([0-9a-f]{40})\t(.+)', row)
        require(match is not None, 'unsupported Git source tree entry')
        mode, oid, path = match.groups()
        try:
            name = path.decode('utf-8')
        except UnicodeDecodeError as exc:
            raise EvidenceError('source path is not UTF-8') from exc
        relative_path(name, 'source path')
        blob = subprocess.run([GIT, 'cat-file', 'blob', oid.decode('ascii')], cwd=str(repository),
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120, check=False)
        require(blob.returncode == 0, 'cannot read committed source blob')
        reject_sensitive_name(name, 'source path', oid.decode('ascii'), blob.stdout, mode.decode('ascii'))
        files.append({'path': name, 'mode': mode.decode('ascii'), 'sha256': digest_bytes(blob.stdout)})
    snapshot = {'schemaVersion': SCHEMA_VERSION, 'sourceCommit': head, 'files': files}
    exact_keys(supplied_snapshot, ['schemaVersion', 'sourceCommit', 'files'], 'sourceSnapshot')
    require(supplied_snapshot == snapshot, 'source snapshot inventory/order/blob bytes differ from Git')
    value = hashlib.sha256()
    value.update(('MAVISO-SOURCE-SNAPSHOT\n1\n' + head + '\n').encode('ascii'))
    for entry in files:
        value.update((entry['path'] + '\0' + entry['mode'] + '\0' + entry['sha256'] + '\n').encode('utf-8'))
    snapshot_hash = value.hexdigest()
    if 'sourceSnapshotSHA256' in candidate:
        require(candidate['sourceSnapshotSHA256'] == snapshot_hash, 'candidate sourceSnapshotSHA256 differs from Git')
    return snapshot, snapshot_hash, tree


def product_identity(app, archive, candidate):
    require(app.is_dir() and not app.is_symlink() and app.name == 'Maviso.app', 'app must be the final plain Maviso.app directory')
    info_path = app / 'Contents/Info.plist'
    executable = app / 'Contents/MacOS/Maviso'
    require(info_path.is_file() and not info_path.is_symlink(), 'final App Info.plist is missing')
    require(executable.is_file() and not executable.is_symlink() and os.access(str(executable), os.X_OK), 'final App executable is missing or not executable')
    with info_path.open('rb') as stream:
        info = plistlib.load(stream)
    expected = {'CFBundleIdentifier': 'app.maviso.Maviso', 'CFBundleExecutable': 'Maviso',
                'CFBundleShortVersionString': '0.1.5', 'CFBundleVersion': BUILD,
                'CFBundlePackageType': 'APPL', 'MavisoProofOnly': False}
    require(all(info.get(key) == value for key, value in expected.items()), 'final App is not exact v0.1.5/Build40 non-proof identity')
    for relative in ('Contents/Resources/Workspace/index.html', 'Contents/Resources/Worker/worker.cjs', 'Contents/Resources/Runtime/node/bin/node'):
        item = app / relative
        require(item.is_file() and item.stat().st_size > 0, 'final standalone App is incomplete: ' + relative)
    app_hash = hash_file(executable)
    if 'appSHA256' in candidate:
        require(candidate['appSHA256'] == app_hash, 'candidate appSHA256 differs from actual final executable')
    require(archive.is_file() and not archive.is_symlink(), 'final archive must be a regular non-symlink file')
    archive_hash = hash_file(archive, MAX_ARCHIVE)
    if 'archiveSHA256' in candidate:
        require(candidate['archiveSHA256'] == archive_hash, 'candidate archiveSHA256 differs from actual final ZIP')
    with zipfile.ZipFile(str(archive)) as bundle:
        names = bundle.namelist()
        require(len(names) <= 60000 and len(names) == len(set(names)), 'final ZIP inventory is excessive or duplicate')
        def member(name, limit):
            matches = [entry for entry in bundle.infolist() if entry.filename == name]
            require(len(matches) == 1, 'final ZIP member is missing or duplicate: ' + name)
            entry = matches[0]
            require(stat.S_ISREG(entry.external_attr >> 16) and 0 < entry.file_size <= limit and
                    not entry.flag_bits & 1 and entry.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED),
                    'unsafe final ZIP member: ' + name)
            return bundle.read(entry)
        archive_info = plistlib.loads(member('Maviso.app/Contents/Info.plist', 1048576))
        require(all(archive_info.get(key) == value for key, value in expected.items()), 'final ZIP App identity differs from v0.1.5/Build40')
        require(digest_bytes(member(APP_PATH, MAX_EVIDENCE_FILE)) == app_hash, 'final ZIP executable differs from frozen App')
    require(app_hash != archive_hash, 'App and ZIP identities must be distinct')
    return app_hash, archive_hash


def new_run_id():
    while True:
        value = str(uuid.uuid4())
        if UUID4_RE.fullmatch(value) and value != '00000000-0000-0000-4000-8000-000000000000':
            return value


def normalize_run(raw_run, raw_environment, supplied_id):
    exact_keys(raw_run, ['status', 'conclusion', 'startedAt', 'finishedAt', 'environment'] + (['id'] if 'id' in raw_run else []), 'run')
    exact_keys(raw_environment, ENV_FIELDS + IDENTITY_FIELDS[:-1] + (['runId'] if 'runId' in raw_environment else []), 'environment')
    require(all(isinstance(raw_environment[key], str) and raw_environment[key] for key in ENV_FIELDS + IDENTITY_FIELDS[:-1]), 'environment values must be nonempty strings')
    run_id = supplied_id or raw_run.get('id') or raw_environment.get('runId') or new_run_id()
    require(UUID4_RE.fullmatch(run_id) and run_id != '00000000-0000-0000-4000-8000-000000000000', 'local run id must be a real UUID4')
    if raw_run.get('id'):
        require(raw_run['id'] == run_id, 'supplied run id differs from run receipt')
    if 'runId' in raw_environment:
        require(raw_environment['runId'] == run_id, 'environment runId differs from local run')
    require(raw_run['status'] == 'completed' and raw_run['conclusion'] == 'success', 'local run did not complete successfully')
    start = parse_time(raw_run['startedAt'], 'run.startedAt')
    finish = parse_time(raw_run['finishedAt'], 'run.finishedAt')
    require(start < finish, 'local run timestamps are invalid')
    require(raw_environment['platform'] == 'darwin' and raw_environment['arch'] == 'arm64', 'local run must be macOS arm64')
    require(raw_environment['nodeExecutable'] == NODE, 'local run must use /opt/homebrew/bin/node')
    node_version = subprocess.run([NODE, '--version'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, check=False)
    require(node_version.returncode == 0 and node_version.stdout.decode().strip() == raw_environment['nodeVersion'], 'Node environment differs from the actual local executable')
    os_version = subprocess.run(['/usr/bin/sw_vers', '-productVersion'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, check=False)
    require(os_version.returncode == 0 and raw_environment['osVersion'] in (os_version.stdout.decode().strip(), 'macOS ' + os_version.stdout.decode().strip()), 'macOS environment differs from this host')
    environment = dict(raw_environment)
    environment['runId'] = run_id
    run = dict(raw_run)
    run['id'] = run_id
    run['environment'] = environment
    return run, environment, start, finish


def validate_raw_identity(value, binding, label):
    for key in IDENTITY_FIELDS:
        if key in value:
            require(value[key] == binding[key], label + ' has stale ' + key)
    if 'headSha' in value:
        require(value['headSha'] == binding['sourceCommit'], label + ' has stale headSha')
    if 'sourceTree' in value:
        require(value['sourceTree'] == binding['sourceTree'], label + ' has stale sourceTree')


def execution(value, command, start, finish, label):
    exact_keys(value, ['command', 'exitCode', 'startedAt', 'finishedAt'], label + ' execution')
    require(value['command'] == command, label + ' command differs from the required command')
    require(type(value['exitCode']) is int and value['exitCode'] == 0, label + ' execution did not exit 0')
    begun = within(value['startedAt'], start, finish, label + ' startedAt')
    ended = within(value['finishedAt'], start, finish, label + ' finishedAt')
    require(begun <= ended, label + ' execution timestamps are reversed')
    return dict(value)


def raw_pair(root, descriptor, label, start, finish):
    exact_keys(descriptor, ['result', 'log', 'execution', 'resultSHA256', 'logSHA256'], label)
    result_path = safe_path(descriptor['result'], root, label + ' result')
    log_path = safe_path(descriptor['log'], root, label + ' log')
    result_bytes = read_bytes(result_path, label + ' result')
    log_bytes = read_bytes(log_path, label + ' log', 1048576)
    require(SHA_RE.fullmatch(descriptor['resultSHA256']) and descriptor['resultSHA256'] == digest_bytes(result_bytes), label + ' resultSHA256 does not pin the raw result')
    require(SHA_RE.fullmatch(descriptor['logSHA256']) and descriptor['logSHA256'] == digest_bytes(log_bytes), label + ' logSHA256 does not pin the raw log')
    result = parse_json(result_bytes, label + ' result')
    require(result.get('status') == 'passed', label + ' raw result did not pass')
    require(PREFIX.encode() not in log_bytes, label + ' raw log already contains an execution envelope')
    receipt = execution(descriptor['execution'], result.get('command', descriptor['execution']['command']), start, finish, label)
    if 'exitCode' in result:
        require(type(result['exitCode']) is int and result['exitCode'] == receipt['exitCode'], label + ' raw exitCode differs from receipt')
    for key in ('startedAt', 'finishedAt'):
        if key in result:
            within(result[key], start, finish, label + ' ' + key)
    return result, result_bytes, log_bytes, receipt


class Producer:
    def __init__(self, manifest_path, output, repository, supplied_id):
        self.manifest_path = manifest_path
        self.output = output
        self.repository = repository
        self.supplied_id = supplied_id
        self.manifest = parse_json(read_bytes(manifest_path, 'producer manifest', 4194304), 'producer manifest')
        exact_keys(self.manifest, ['schemaVersion', 'candidate', 'app', 'archive', 'updateManifest', 'run', 'environment',
                                   'sourceSnapshot', 'node', 'swift', 'scenarios', 'reader', 'native', 'qwenDirectory'], 'manifest')
        require(self.manifest['schemaVersion'] == SCHEMA_VERSION, 'unsupported producer manifest schema')
        require(isinstance(self.manifest['candidate'], dict), 'candidate must be an object')
        require(set(self.manifest['candidate']) <= {'tag', 'sourceCommit', 'sourceTree', 'sourceSnapshotSHA256', 'appSHA256', 'archiveSHA256', 'appPath'}, 'candidate has unknown fields')
        require(self.manifest['candidate'].get('tag') == TAG, 'only exact v0.1.5 is accepted')
        require(self.manifest['candidate'].get('appPath', APP_PATH) == APP_PATH, 'candidate appPath differs from final App')
        self.root = manifest_path.parent
        self.app = safe_path(self.manifest['app'], self.root, 'app')
        self.archive = safe_path(self.manifest['archive'], self.root, 'archive')
        self.update = safe_path(self.manifest['updateManifest'], self.root, 'update manifest')
        self.raw_run = self.manifest['run']
        self.raw_environment = self.manifest['environment']
        self.snapshot, self.snapshot_hash, self.source_tree = frozen_source(repository, self.manifest['candidate'], self.manifest['sourceSnapshot'])
        self.app_hash, self.archive_hash = product_identity(self.app, self.archive, self.manifest['candidate'])
        self.run, self.environment, self.start, self.finish = normalize_run(self.raw_run, self.raw_environment, supplied_id)
        self.binding = {'sourceCommit': self.run_source(), 'sourceSnapshotSHA256': self.snapshot_hash,
                        'appSHA256': self.app_hash, 'archiveSHA256': self.archive_hash, 'runId': self.run['id']}
        validate_raw_identity(self.environment, self.binding, 'run environment')
        self.candidate = {'tag': TAG, 'sourceCommit': self.binding['sourceCommit'], 'sourceTree': self.source_tree,
                          'sourceSnapshotSHA256': self.snapshot_hash, 'appSHA256': self.app_hash,
                          'archiveSHA256': self.archive_hash, 'appPath': APP_PATH}
        self.derivations = []
        self.inventory = {}
        self.total_bytes = 0
        self.zero_byte_contract = None
        self.zero_byte_source_paths = []

    def run_source(self):
        return self.manifest['candidate']['sourceCommit']

    def add(self, relative, data):
        relative_path(relative, 'evidence output')
        target = self.stage / relative
        require(not target.exists() and not target.is_symlink(), 'duplicate evidence output: ' + relative)
        require(0 < len(data) <= MAX_EVIDENCE_FILE, 'evidence file is empty or oversized: ' + relative)
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        with target.open('xb') as stream:
            stream.write(data)
        os.chmod(target, 0o600)
        self.inventory[relative] = digest_bytes(data)
        self.total_bytes += len(data)
        require(self.total_bytes <= MAX_EVIDENCE_TOTAL, 'normalized/raw evidence exceeds verifier bound')

    def raw_pair(self, descriptor, raw_directory, normalized_directory, label, command):
        result, result_bytes, log_bytes, receipt = raw_pair(self.root, descriptor, label, self.start, self.finish)
        require(receipt['command'] == command, label + ' command is not exact')
        validate_raw_identity(result, self.binding, label + ' result')
        raw_result = raw_directory + '/result.json'
        raw_log = raw_directory + '/log'
        self.add(raw_result, result_bytes)
        self.add(raw_log, log_bytes)
        self.derivations.extend([
            {'output': normalized_directory + '/result.json', 'kind': 'result', 'raw': raw_result},
            {'output': normalized_directory + '/log', 'kind': 'log', 'raw': raw_log},
        ])
        normalized = dict(result)
        normalized.update(self.binding)
        normalized['status'] = 'passed'
        normalized['exitCode'] = 0
        normalized['command'] = command
        normalized['_derivation'] = self.derivation(raw_result, result_bytes, receipt, ['candidate/run binding', 'status', 'exitCode', 'command'])
        result_path = normalized_directory + '/result.json'
        log_path = normalized_directory + '/log'
        self.add(result_path, json_bytes(normalized))
        self.add(log_path, self.normalized_log(raw_log, log_bytes, command, receipt))
        record = dict(self.binding)
        record.update({'status': 'passed', 'exitCode': 0, 'command': command, 'result': result_path, 'log': log_path})
        return record, normalized, log_bytes

    def derivation(self, raw_path, raw_bytes, receipt, fields, extra=None):
        value = {'schemaVersion': 1, 'label': 'normalized derivative; raw evidence is unchanged',
                 'producer': PRODUCER, 'producerSHA256': digest_bytes(pathlib.Path(__file__).read_bytes()),
                 'source': {'path': raw_path, 'sha256': digest_bytes(raw_bytes)},
                 'execution': receipt, 'derivedFields': fields}
        if extra:
            value.update(extra)
        return value

    def normalized_log(self, raw_path, raw_bytes, command, receipt):
        envelope = {'schemaVersion': 1, 'runId': self.binding['runId'], 'headSha': self.binding['sourceCommit'],
                    'sourceSnapshotSHA256': self.binding['sourceSnapshotSHA256'], 'appSHA256': self.binding['appSHA256'],
                    'archiveSHA256': self.binding['archiveSHA256'], 'command': command}
        metadata = {'schemaVersion': 1, 'label': 'normalized derivative; suffix is the unchanged raw log',
                    'source': {'path': raw_path, 'sha256': digest_bytes(raw_bytes)}, 'execution': receipt}
        return (PREFIX + compact_json(envelope) + '\n' + DERIVATION_PREFIX + compact_json(metadata) + '\n').encode('utf-8') + raw_bytes

    def native_json(self, source, target, value, data, command, receipt, fields):
        validate_raw_identity(value, self.binding, source)
        normalized = dict(value)
        normalized.update(self.binding)
        if '_derivation' not in normalized:
            normalized['_derivation'] = self.derivation(source, data, receipt, fields)
        self.add(target, json_bytes(normalized))
        return normalized

    def build(self):
        require(not self.output.exists() and not self.output.is_symlink(), 'output directory must not already exist')
        self.output.parent.mkdir(parents=True, exist_ok=True)
        self.stage = pathlib.Path(tempfile.mkdtemp(prefix='.' + self.output.name + '.tmp-', dir=str(self.output.parent)))
        os.chmod(str(self.stage), 0o700)
        try:
            self._build()
            packet_path = self.stage / 'candidate.json'
            packet_path.write_bytes(json_bytes(self.packet))
            os.chmod(str(packet_path), 0o600)
            result = self.verify(packet_path)
            os.rename(str(self.stage), str(self.output))
            self.stage = None
            return result
        finally:
            if self.stage is not None:
                shutil.rmtree(str(self.stage), ignore_errors=True)

    def _build(self):
        self.add('raw/producer-input.json', self.manifest_path.read_bytes())
        self.add('raw/run.json', json_bytes(self.raw_run))
        self.add('run.json', json_bytes(self.run))
        copy_unchanged(self.app / 'Contents/MacOS/Maviso', self.stage / APP_PATH)
        executable_data = (self.stage / APP_PATH).read_bytes()
        self.inventory[APP_PATH] = digest_bytes(executable_data)
        self.total_bytes += len(executable_data)
        copy_unchanged(self.update, self.stage / 'dist/Maviso-update.json')
        self.inventory['dist/Maviso-update.json'] = hash_file(self.stage / 'dist/Maviso-update.json')
        self.total_bytes += (self.stage / 'dist/Maviso-update.json').stat().st_size
        shutil.copyfile(self.archive, self.stage / ARCHIVE_PATH)
        os.chmod(str(self.stage / ARCHIVE_PATH), 0o600)
        require(hash_file(self.archive, MAX_ARCHIVE) == hash_file(self.stage / ARCHIVE_PATH, MAX_ARCHIVE) == self.archive_hash, 'archive copy differs from frozen ZIP')

        node, node_result, node_log = self.raw_pair(self.manifest['node'], 'raw/node', 'results/node', 'Node', NODE_COMMAND)
        counts = {}
        for key in ('tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'):
            matches = re.findall(r'^ℹ ' + key + r' (\d+)$', node_log.decode('utf-8'), re.M)
            require(len(matches) == 1, 'Node log summary is missing or ambiguous: ' + key)
            counts[key] = int(matches[0])
        require(counts['tests'] > 0 and counts['tests'] == counts['pass'] + counts['fail'] + counts['cancelled'] + counts['skipped'] + counts['todo'] and counts['fail'] == 0 and counts['cancelled'] == 0, 'Node test counts failed or are incomplete')
        normalized_node = self.stage / node['result']
        value = parse_json(normalized_node.read_bytes(), 'normalized Node')
        for result_key, log_key in (('tests', 'tests'), ('passed', 'pass'), ('failed', 'fail'), ('cancelled', 'cancelled'), ('skipped', 'skipped'), ('todo', 'todo')):
            if result_key in value:
                require(value[result_key] == counts[log_key], 'Node raw result count differs from log: ' + result_key)
            value[result_key] = counts[log_key]
            value['_derivation']['derivedFields'].append(result_key)
        self.inventory[node['result']] = digest_bytes(json_bytes(value))
        self.total_bytes += len(json_bytes(value)) - normalized_node.stat().st_size
        normalized_node.write_bytes(json_bytes(value))

        swift, swift_result, swift_log = self.raw_pair(self.manifest['swift'], 'raw/swift', 'results/swift', 'Swift', SWIFT_COMMAND)
        text = swift_log.decode('utf-8')
        match = re.search(r'^\s*Executed (\d+) tests, with (\d+) failures \(', text, re.M)
        if not match:
            match = re.search(r'^[✔✖] Test run with (\d+) tests in \d+ suites (passed|failed) after', text, re.M)
            require(match is not None and match.group(2) == 'passed', 'Swift log summary is missing or failed')
            tests, failures = int(match.group(1)), 0
        else:
            tests, failures = int(match.group(1)), int(match.group(2))
        require(tests > 0 and failures == 0, 'Swift test counts failed or are incomplete')
        normalized_swift = self.stage / swift['result']
        value = parse_json(normalized_swift.read_bytes(), 'normalized Swift')
        for key, expected in (('tests', tests), ('failures', failures)):
            if key in value:
                require(value[key] == expected, 'Swift raw result count differs from log: ' + key)
            value[key] = expected
            value['_derivation']['derivedFields'].append(key)
        self.inventory[swift['result']] = digest_bytes(json_bytes(value))
        self.total_bytes += len(json_bytes(value)) - normalized_swift.stat().st_size
        normalized_swift.write_bytes(json_bytes(value))

        require(isinstance(self.manifest['scenarios'], dict) and set(self.manifest['scenarios']) == set(SCENARIOS), 'all 18 scenario groups are required')
        scenarios = {}
        for requirement, identifiers in SCENARIOS.items():
            record, result, log = self.raw_pair(self.manifest['scenarios'][requirement], 'raw/scenarios/' + requirement,
                                                'results/scenario-' + requirement, 'Scenario ' + requirement,
                                                'maviso shipped scenario ' + requirement)
            require(result.get('scenarioIds') == identifiers, requirement + ' scenario IDs differ from verifier')
            checks = result.get('checks')
            require(isinstance(checks, list) and len(checks) == len(identifiers) and
                    all(isinstance(check, dict) and check.get('name') == identifiers[index] and check.get('passed') is True for index, check in enumerate(checks)),
                    requirement + ' scenario checks failed or are incomplete')
            lines = set(log.decode('utf-8').splitlines())
            require(all('PASS ' + identifier in lines for identifier in identifiers), requirement + ' log lacks exact PASS IDs')
            record['requirement'] = requirement
            scenarios[requirement] = record

        self.reader()
        self.native()
        self.qwen()
        self.derivation_index = {'schemaVersion': 1, 'label': 'normalized derivative index; every raw source remains unchanged',
                                 'producer': PRODUCER, 'records': self.derivations}
        self.add('normalized/derivations.json', json_bytes(self.derivation_index))
        self.packet = {'schemaVersion': 1, 'mode': 'local-frozen-candidate', 'candidate': self.candidate,
                       'run': self.run, 'environment': self.environment, 'sourceSnapshot': self.snapshot,
                       'evidenceFiles': dict(sorted(self.inventory.items())), 'productFiles': {ARCHIVE_PATH: self.archive_hash},
                       'tests': {'node': node, 'swift': swift}, 'scenarios': scenarios,
                       'reader': self.reader_record, 'native': self.native_record,
                       'derivations': 'normalized/derivations.json',
                       'producer': {'schemaVersion': 1, 'name': PRODUCER, 'sha256': digest_bytes(pathlib.Path(__file__).read_bytes()),
                                    'sourceSnapshotAlgorithm': 'SHA-256 over MAVISO-SOURCE-SNAPSHOT\\n1\\n<commit>\\n then path\\0mode\\0blob-sha256\\n in git ls-tree order',
                                    'rawPreservation': 'byte-identical copies below raw/; normalized records are labeled derivatives',
                                    'archiveInventory': 'productFiles is separate because the verifier streams archives larger than its evidence-file bound'}}
        if self.zero_byte_contract is not None:
            self.packet['zeroByteReceipts'] = self.zero_byte_contract

    def reader(self):
        descriptor = self.manifest['reader']
        exact_keys(descriptor, ['result', 'log', 'execution', 'review', 'resultSHA256', 'logSHA256'], 'reader')
        pair_descriptor = {key: descriptor[key] for key in ('result', 'log', 'execution', 'resultSHA256', 'logSHA256')}
        raw_result, raw_result_bytes, raw_log, receipt = raw_pair(self.root, pair_descriptor, 'Reader', self.start, self.finish)
        validate_raw_identity(raw_result, self.binding, 'Reader result')
        review = descriptor['review']
        exact_keys(review, ['reviewer', 'reviewedAt', 'verdict', 'outputs'], 'Reader review')
        require(isinstance(review['reviewer'], str) and review['reviewer'].strip() and not re.search(r'mock|fake|fixture', review['reviewer'], re.I), 'Reader reviewer is missing or mocked')
        require(review['verdict'] == 'passed', 'Reader reviewer verdict did not pass')
        within(review['reviewedAt'], self.start, self.finish, 'Reader reviewedAt')
        outputs = raw_result.get('outputs')
        require(isinstance(outputs, list) and len(outputs) == 4, 'Reader must supply all four raw outputs')
        by_format = {}
        for output in outputs:
            require(isinstance(output, dict) and output.get('format') in READERS and output['format'] not in by_format, 'Reader output format is invalid or duplicate')
            by_format[output['format']] = output
        require(set(by_format) == set(READERS), 'Reader outputs must cover PPTX, DOCX, PDF and HTML')
        exact_keys(review['outputs'], READERS.keys(), 'Reader review outputs')
        normalized_outputs = []
        for format_name in ('PPTX', 'DOCX', 'PDF', 'HTML'):
            output = by_format[format_name]
            application, extension = READERS[format_name]
            verdict = review['outputs'][format_name]
            exact_keys(verdict, ['application', 'version', 'opened', 'verdict'], 'Reader review ' + format_name)
            require(output.get('application') == verdict['application'] == application and output.get('opened') is True and
                    verdict['opened'] is True and verdict['verdict'] == 'passed', 'Reader output was not opened/passed in the named application: ' + format_name)
            require(isinstance(verdict['version'], str) and verdict['version'].strip() and not re.search(r'mock|fake|fixture', verdict['version'], re.I), 'Reader application version is mocked or missing')
            source = safe_path(output['path'], self.root, 'Reader ' + format_name)
            screenshot = safe_path(output['screenshot'], self.root, 'Reader screenshot ' + format_name)
            data = read_bytes(source, 'Reader ' + format_name)
            image = read_bytes(screenshot, 'Reader screenshot ' + format_name, 67108864)
            actual_hash = digest_bytes(data)
            require(output.get('sha256') == actual_hash, 'Reader raw output digest differs from actual bytes: ' + format_name)
            target = 'reader/output.' + extension
            shot = 'reader/' + format_name + '.png'
            self.add('raw/reader/' + format_name + '.' + extension, data)
            self.add('raw/reader/' + format_name + '.png', image)
            self.add(target, data)
            self.add(shot, image)
            normalized_outputs.append({'format': format_name, 'path': target, 'sha256': actual_hash,
                                       'application': application, 'version': verdict['version'], 'opened': True, 'screenshot': shot})
        self.add('raw/reader/result.json', raw_result_bytes)
        self.add('raw/reader/log', raw_log)
        normalized = dict(raw_result)
        normalized.update(self.binding)
        normalized.update({'status': 'passed', 'exitCode': 0, 'command': READER_COMMAND, 'outputs': normalized_outputs})
        normalized['_derivation'] = self.derivation('raw/reader/result.json', raw_result_bytes, receipt,
                                                    ['candidate/run binding', 'status', 'exitCode', 'command', 'output paths/digests'],
                                                    {'readerReview': review})
        result_path = 'results/reader/result.json'
        log_path = 'results/reader/log'
        self.add(result_path, json_bytes(normalized))
        self.add(log_path, self.normalized_log('raw/reader/log', raw_log, READER_COMMAND, receipt))
        self.derivations.extend([
            {'output': result_path, 'kind': 'result', 'raw': 'raw/reader/result.json'},
            {'output': log_path, 'kind': 'log', 'raw': 'raw/reader/log'},
        ])
        self.reader_record = dict(self.binding)
        self.reader_record.update({'status': 'passed', 'exitCode': 0, 'command': READER_COMMAND,
                                   'result': result_path, 'log': log_path, 'outputs': normalized_outputs})

    def zero_byte_sources(self, supplied, gates):
        if supplied is None:
            require(not any((gates / 'gates/shipped-lifecycle' / name).is_file()
                            and (gates / 'gates/shipped-lifecycle' / name).stat().st_size == 0
                            for name in ZERO_BYTE_LOG_NAMES),
                    'zero-byte lifecycle logs require the versioned zeroByteReceipts manifest contract')
            return []
        require(isinstance(supplied, list) and len(supplied) == len(ZERO_BYTE_LOG_NAMES),
                'zeroByteReceipts must name exactly the four shipped lifecycle logs')
        sources = []
        for value in supplied:
            path = safe_path(value, self.root, 'zeroByteReceipts source')
            require(path.parent == gates / 'gates/shipped-lifecycle' and path.name in ZERO_BYTE_LOG_NAMES,
                    'zeroByteReceipts source is outside the exact shipped lifecycle directory')
            sources.append(path)
        require(len(set(sources)) == len(ZERO_BYTE_LOG_NAMES) and {path.name for path in sources} == set(ZERO_BYTE_LOG_NAMES),
                'zeroByteReceipts sources are duplicate or incomplete')
        return sources

    def make_zero_byte_contract(self, sources):
        if not sources:
            return None
        binding = dict(self.binding, tag=TAG, sourceTree=self.source_tree)
        receipts = []
        for source in sources:
            relative = ZERO_BYTE_RAW_PREFIX + source.name
            require(zero_byte_hash(self.stage / relative, 'packet zeroByteReceipts ' + relative) == ZERO_BYTE_SHA256,
                    'packet zeroByteReceipt raw file is not empty: ' + relative)
            receipts.append({'path': relative, 'candidate': dict(binding), 'bytes': 0,
                             'sha256': ZERO_BYTE_SHA256, 'classification': 'receipt_only',
                             'testPassClaimed': False})
        return {'schemaVersion': 1, 'contract': ZERO_BYTE_CONTRACT, 'candidate': dict(binding), 'receipts': receipts}

    def native(self):
        descriptor = self.manifest['native']
        native_keys = ['summary', 'log', 'execution', 'harness', 'gatesDirectory', 'integrationDirectory', 'sa',
                       'summarySHA256', 'logSHA256', 'harnessSHA256', 'filesSHA256']
        if 'zeroByteReceipts' in descriptor:
            native_keys.append('zeroByteReceipts')
        exact_keys(descriptor, native_keys, 'native')
        receipt = execution(descriptor['execution'], NATIVE_COMMAND, self.start, self.finish, 'Native')
        gates = safe_path(descriptor['gatesDirectory'], self.root, 'native gates')
        integration = safe_path(descriptor['integrationDirectory'], self.root, 'native integration')
        zero_sources = self.zero_byte_sources(descriptor.get('zeroByteReceipts'), gates)
        self.zero_byte_source_paths = zero_sources
        copy_tree(gates, self.stage / 'raw/native-final-gates', 'native gates', zero_sources)
        copy_tree(integration, self.stage / 'raw/native-integration', 'native integration')
        self.zero_byte_contract = self.make_zero_byte_contract(zero_sources)
        zero_raw_paths = {ZERO_BYTE_RAW_PREFIX + path.name for path in zero_sources}
        for current, directories, files in os.walk(str(self.stage / 'raw'), followlinks=False):
            for name in files:
                path = pathlib.Path(current) / name
                relative = path.relative_to(self.stage).as_posix()
                self.inventory[relative] = (zero_byte_hash(path, 'raw zeroByteReceipt') if relative in zero_raw_paths
                                            else hash_file(path))
                self.total_bytes += path.stat().st_size
        require(self.total_bytes <= MAX_EVIDENCE_TOTAL, 'raw evidence exceeds verifier bound')
        summary_path = safe_path(descriptor['summary'], self.root, 'native summary')
        require(summary_path.parent == gates and summary_path.name == 'gate-summary.json', 'native summary must be gatesDirectory/gate-summary.json')
        summary_data = read_bytes(summary_path, 'native summary')
        require(descriptor['summarySHA256'] == digest_bytes(summary_data), 'native summarySHA256 does not pin the raw summary')
        summary = parse_json(summary_data, 'native summary')
        validate_raw_identity(summary, self.binding, 'native summary')
        require(summary.get('status') == 'passed' and summary.get('sourceCommit') == self.binding['sourceCommit'], 'native summary failed or is stale')
        entries = summary.get('gates')
        require(isinstance(entries, list) and len(entries) == len(GATES) and
                all(isinstance(entry, dict) and isinstance(entry.get('name'), str) for entry in entries) and
                {entry.get('name') for entry in entries} == set(GATES), 'native gate summary is incomplete or invalid')
        entry_fields = {'name', 'status', 'checks', 'passed', 'screenshots', 'result', 'sha256'}
        normalized_gates = []
        native_results = {}
        for entry in entries:
            name = entry['name']
            require(entry_fields <= set(entry), 'native gate summary fields are missing: ' + name)
            status = native_gate_status(name, entry.get('status'))
            result_relative = relative_path(entry.get('result'), 'native gate ' + name)
            expected_relative = 'gates/' + name + ('/shipped-lifecycle-results.json' if name == 'shipped-lifecycle' else '/results.json')
            require(result_relative == expected_relative, 'native gate result path is not exact: ' + name)
            result_path = gates / result_relative
            data = read_bytes(result_path, 'native gate ' + name)
            result_sha256 = entry.get('sha256')
            require(isinstance(result_sha256, str) and SHA_RE.fullmatch(result_sha256) and result_sha256 == digest_bytes(data),
                    'native gate summary does not pin raw result: ' + name)
            result = parse_json(data, 'native gate ' + name)
            validate_raw_identity(result, self.binding, 'native gate ' + name)
            require(result.get('status') == status, 'native gate raw result status differs from summary: ' + name)
            checks = result.get('checks')
            require(isinstance(checks, list) and checks and
                    all(isinstance(check, dict) and check.get('passed') is True for check in checks),
                    'native gate checks failed: ' + name)
            screenshots = result.get('screenshots', [])
            require(isinstance(screenshots, list) and
                    all(isinstance(shot, str) and pathlib.PurePosixPath(shot).name == shot and shot not in ('', '.', '..') for shot in screenshots),
                    'unsafe native screenshots: ' + name)
            require(type(entry.get('checks')) is int and entry['checks'] == len(checks) and
                    type(entry.get('passed')) is int and entry['passed'] == len(checks) and
                    type(entry.get('screenshots')) is int and entry['screenshots'] == len(screenshots),
                    'native summary counts differ: ' + name)
            for shot in screenshots:
                image = result_path.parent / shot
                require(image.is_file() and not image.is_symlink(), 'native screenshot missing: ' + name + '/' + shot)
                image_data = read_bytes(image, 'native screenshot ' + name, 67108864)
                self.add('artifacts/native-final-gates/gates/' + name + '/' + shot, image_data)
            for key in ('startedAt', 'finishedAt'):
                if key in result:
                    within(result[key], self.start, self.finish, name + ' ' + key)
            target = 'artifacts/native-final-gates/' + result_relative
            fields = ['candidate/run binding', 'normalized derivative label']
            if name == 'shipped-lifecycle':
                result, fields = self.shipped_lifecycle(result, data, receipt, gates)
            normalized_results = self.native_json('raw/native-final-gates/' + result_relative, target, result, data, NATIVE_COMMAND, receipt, fields)
            native_results[name] = normalized_results
            self.derivations.append({'output': target, 'kind': 'result', 'raw': 'raw/native-final-gates/' + result_relative})
            normalized_entry = dict(entry)
            normalized_entry['result'] = result_relative
            normalized_gates.append(normalized_entry)
            raw_log = gates / 'logs' / (name + '.log')
            log_data = read_bytes(raw_log, 'native gate log ' + name, 1048576)
            require(PREFIX.encode() not in log_data, 'native raw gate log already has an envelope')
            self.add('artifacts/native-final-gates/logs/' + name + '.log', self.normalized_log('raw/native-final-gates/logs/' + name + '.log', log_data, NATIVE_COMMAND, receipt))
            self.derivations.append({'output': 'artifacts/native-final-gates/logs/' + name + '.log',
                                     'kind': 'log', 'raw': 'raw/native-final-gates/logs/' + name + '.log'})
        summary_normalized = dict(summary)
        summary_normalized.update(self.binding)
        summary_normalized.update({'status': 'passed', 'exitCode': 0, 'command': NATIVE_COMMAND, 'gates': normalized_gates})
        summary_normalized['_derivation'] = self.derivation('raw/native-final-gates/gate-summary.json', summary_data, receipt,
                                                            ['candidate/run binding', 'status', 'exitCode', 'command'])
        summary_target = 'artifacts/native-final-gates/gate-summary.json'
        self.add(summary_target, json_bytes(summary_normalized))
        native_log_path = safe_path(descriptor['log'], self.root, 'native log')
        native_log = read_bytes(native_log_path, 'native log', 1048576)
        require(descriptor['logSHA256'] == digest_bytes(native_log), 'native logSHA256 does not pin the raw log')
        require(PREFIX.encode() not in native_log, 'native raw log already has an envelope')
        self.add('raw/native/log', native_log)
        native_log_target = 'artifacts/native-final-gates/native.log'
        self.add(native_log_target, self.normalized_log('raw/native/log', native_log, NATIVE_COMMAND, receipt))
        harness = safe_path(descriptor['harness'], self.root, 'native harness')
        harness_data = read_bytes(harness, 'native harness')
        require(descriptor['harnessSHA256'] == digest_bytes(harness_data), 'native harnessSHA256 does not pin the raw harness')
        self.add('raw/native/harness', harness_data)
        self.add('native/harness', harness_data)
        self.native_record = dict(self.binding)
        self.native_record.update({'status': 'passed', 'exitCode': 0, 'command': NATIVE_COMMAND,
                                   'result': summary_target, 'log': native_log_target,
                                   'harness': {'path': 'native/harness', 'sha256': digest_bytes(harness_data)}})
        self.derivations.extend([
            {'output': summary_target, 'kind': 'result', 'raw': 'raw/native-final-gates/gate-summary.json'},
            {'output': native_log_target, 'kind': 'log', 'raw': 'raw/native/log'},
        ])
        self.native_results = native_results

    def shipped_lifecycle(self, result, data, receipt, gates):
        sa = self.manifest['native']['sa']
        exact_keys(sa, ['result', 'log', 'resultSHA256', 'logSHA256'], 'native shipped-App evidence')
        sa_result = safe_path(sa['result'], self.root, 'shipped-App result')
        sa_log = safe_path(sa['log'], self.root, 'shipped-App log')
        require(sa_result == gates / 'gates/shipped-lifecycle/shipped-lifecycle-results.json', 'SA result must be the raw shipped-lifecycle result')
        require(sa_log == gates / 'logs/shipped-lifecycle.log', 'SA log must be the raw shipped-lifecycle log')
        require(sa['resultSHA256'] == digest_bytes(data), 'SA resultSHA256 does not pin the raw result')
        sa_log_data = read_bytes(sa_log, 'SA log', 1048576)
        require(sa['logSHA256'] == digest_bytes(sa_log_data), 'SA logSHA256 does not pin the raw log')
        self.add('raw/sa/shipped-lifecycle-results.json', data)
        self.add('raw/sa/shipped-lifecycle.log', sa_log_data)
        raw_executable = result.get('shippedExecutable')
        require(isinstance(raw_executable, str) and raw_executable.startswith('/') and raw_executable.endswith('/' + APP_PATH), 'shipped lifecycle did not record the actual executable path')
        executable = safe_path(raw_executable, self.root, 'shipped lifecycle executable')
        require(executable.is_file() and os.access(str(executable), os.X_OK), 'shipped lifecycle executable is not an actual executable file')
        actual_hash = hash_file(executable)
        require(actual_hash == self.app_hash, 'shipped lifecycle executable hash differs from frozen App')
        if 'shippedAppSHA256' in result:
            require(result['shippedAppSHA256'] == actual_hash, 'raw shipped lifecycle contains a stale executable hash')
        normalized = dict(result)
        normalized['shippedAppSHA256'] = actual_hash
        normalized['_derivation'] = self.derivation('raw/sa/shipped-lifecycle-results.json', data, receipt,
                                                    ['candidate/run binding', 'shippedAppSHA256'],
                                                    {'shippedAppSHA256': {'algorithm': 'SHA-256 of actual raw shippedExecutable',
                                                                          'executablePath': raw_executable, 'sha256': actual_hash,
                                                                          'frozenAppSHA256': self.app_hash, 'matched': True}})
        names = {check.get('name') for check in result.get('checks', []) if isinstance(check, dict)}
        require(all(name in names for name in LIFECYCLE_CHECKS), 'shipped lifecycle required checks are incomplete')
        return normalized, ['candidate/run binding', 'shippedAppSHA256']

    def qwen(self):
        qwen = safe_path(self.manifest['qwenDirectory'], self.root, 'Qwen evidence')
        integration = safe_path(self.manifest['native']['integrationDirectory'], self.root, 'native integration')
        expected_files = self.manifest['native']['filesSHA256']
        require(isinstance(expected_files, dict) and expected_files, 'native filesSHA256 must pin the raw gate/integration/Qwen inventories')
        gates = safe_path(self.manifest['native']['gatesDirectory'], self.root, 'native gates')
        require(set(expected_files) == {'native-final-gates', 'native-integration', 'qwen'}, 'native filesSHA256 must contain exactly the three raw inventories')
        for base, prefix in ((gates, 'native-final-gates'), (integration, 'native-integration'), (qwen, 'qwen')):
            actual = inventory_tree(base, self.zero_byte_source_paths if prefix == 'native-final-gates' else ())
            require(actual == expected_files.get(prefix), 'raw file inventory differs from native filesSHA256: ' + prefix)
        copy_tree(qwen, self.stage / 'raw/qwen', 'Qwen evidence')
        for current, directories, files in os.walk(str(self.stage / 'raw/qwen'), followlinks=False):
            for name in files:
                path = pathlib.Path(current) / name
                relative = path.relative_to(self.stage).as_posix()
                self.inventory[relative] = hash_file(path)
                self.total_bytes += path.stat().st_size
        require(self.total_bytes <= MAX_EVIDENCE_TOTAL, 'raw Qwen evidence exceeds verifier bound')
        copy_tree(integration, self.stage / 'artifacts/native-integration', 'native integration')
        baseline = self.stage / 'artifacts/native-integration/results.json'
        if baseline.exists():
            baseline.unlink()  # The formal Qwen result below owns this verifier path; raw baseline is preserved.
        copy_tree(qwen, self.stage / 'artifacts/native-integration', 'Qwen evidence')
        receipt = execution(self.manifest['native']['execution'], NATIVE_COMMAND, self.start, self.finish, 'Qwen/native')
        required = {
            'results.json': 'Formal Qwen acceptance',
            'integration-gates/invalid-key/invalid-credential-results.json': 'Invalid-key acceptance',
            'integration-gates/generation-race/generation-race-results.json': 'Generation-race acceptance',
        }
        for relative, label in required.items():
            target_path = self.stage / 'artifacts/native-integration' / relative
            if target_path.exists():
                target_path.unlink()  # Replace the copied raw Qwen result with its labeled derivative.
            data = read_bytes(qwen / relative, label)
            result = parse_json(data, label)
            validate_raw_identity(result, self.binding, label)
            require(result.get('status') == 'passed', label + ' raw result failed')
            normalized = self.native_json('raw/qwen/' + relative, 'artifacts/native-integration/' + relative,
                                          result, data, NATIVE_COMMAND, receipt, ['candidate/run binding'])
            self.derivations.append({'output': 'artifacts/native-integration/' + relative, 'kind': 'result', 'raw': 'raw/qwen/' + relative})
        for relative in ('secret-literal-scan.txt', 'keychain-cleanup.txt', 'keychain-recovery.txt',
                         'integration-gates/invalid-key/keychain-recovery.txt',
                         'integration-gates/generation-race/keychain-recovery.txt'):
            data = read_bytes(integration / relative, 'native cleanup ' + relative, 1048576)
            target = self.stage / 'artifacts/native-integration' / relative
            target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            target.write_bytes(data)
            os.chmod(str(target), 0o600)
            self.inventory['artifacts/native-integration/' + relative] = digest_bytes(data)
            self.total_bytes += len(data)
        # Inventory normalized native/Qwen files that were copied rather than self.add().
        for base in ('artifacts/native-final-gates', 'artifacts/native-integration'):
            for current, directories, files in os.walk(str(self.stage / base), followlinks=False):
                for name in files:
                    path = pathlib.Path(current) / name
                    relative = path.relative_to(self.stage).as_posix()
                    if relative not in self.inventory:
                        self.inventory[relative] = hash_file(path)
                        self.total_bytes += path.stat().st_size
        require(self.total_bytes <= MAX_EVIDENCE_TOTAL, 'normalized evidence exceeds verifier bound')

    def verify(self, packet_path):
        verifier = pathlib.Path(__file__).resolve().with_name('release-verify.mjs')
        # Pass only public trust read from the frozen checkout.  The wrapper is
        # ephemeral source, never a packet input or a private-key interface.
        wrapper = ("import {pathToFileURL} from 'node:url';"
                   "const {verifyLocalFrozenCandidate}=await import(pathToFileURL(process.argv[2]).href);"
                   "const options={repository:process.argv[5],trust:JSON.parse(process.argv[6])};"
                   "console.log(JSON.stringify(await verifyLocalFrozenCandidate(process.argv[3],process.argv[4],options)));")
        result = subprocess.run([NODE, '--input-type=module', '-e', wrapper, 'local-frozen-candidate', str(verifier), str(packet_path), str(self.stage),
                                 str(self.repository), compact_json(pinned_public_trust(self.repository))],
                                cwd=str(self.repository), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                timeout=300, check=False)
        require(result.returncode == 0, 'release verifier rejected produced packet: ' + result.stderr.decode('utf-8', 'replace').strip())
        try:
            verified = json.loads(result.stdout.decode('utf-8'))
        except json.JSONDecodeError as exc:
            raise EvidenceError('release verifier returned invalid JSON') from exc
        require(verified.get('status') == 'verified' and verified.get('mode') == 'local-frozen-candidate', 'release verifier did not verify the packet')
        return {'status': 'verified', 'packet': str(self.output / 'candidate.json'), 'evidenceDirectory': str(self.output),
                'evidenceFiles': len(self.inventory), 'productFiles': 1, 'localRunId': self.run['id'],
                'sourceCommit': self.binding['sourceCommit'], 'appSHA256': self.app_hash, 'archiveSHA256': self.archive_hash}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('manifest', help='JSON manifest of raw local evidence and real run/execution/review receipts')
    parser.add_argument('output', help='new evidence directory (must not exist); candidate.json is written inside it')
    parser.add_argument('--repository', default=str(pathlib.Path(__file__).resolve().parent.parent), help='clean committed Git checkout (default: script repository)')
    parser.add_argument('--run-id', help='optional UUID4; must match the supplied run/environment receipt')
    args = parser.parse_args(argv)
    try:
        manifest = safe_path(args.manifest, pathlib.Path.cwd(), 'manifest')
        output = pathlib.Path(args.output).resolve()
        repository = safe_path(args.repository, pathlib.Path.cwd(), 'repository')
        producer = Producer(manifest, output, repository, args.run_id)
        print(compact_json(producer.build()))
        return 0
    except (EvidenceError, OSError, zipfile.BadZipFile, plistlib.InvalidFileException) as exc:
        print('Local frozen-candidate production failed: ' + str(exc), file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
