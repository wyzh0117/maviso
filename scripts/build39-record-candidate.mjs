#!/usr/bin/env node
/**
 * Records the Build39 candidate identity from a clean commit and the bytes on disk.
 *
 * This is the Build39 successor to the Build38 recorder. The rule it inherits: the manifest is
 * the single authority for commit/tree/snapshot/App/archive identity, and docs must never restate
 * those volatile values. It refuses to run on a dirty tree, on a non-Build39 App, or on an App
 * whose ZIP disagrees, so a manifest cannot be recorded for bytes that were never built.
 *
 * Writes only inside artifacts/candidate-build39-<date>/ (git-ignored). Never builds, never
 * launches the App, never touches the network.
 *
 * Usage: node scripts/build39-record-candidate.mjs [--date YYYYMMDD] [--out DIR]
 */
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {resolve, dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = resolve(ROOT, 'dist/Maviso.app/Contents/MacOS/Maviso');
const APP_PLIST = resolve(ROOT, 'dist/Maviso.app/Contents/Info.plist');
const ZIP = resolve(ROOT, 'dist/Maviso-macos26-arm64.zip');

const BUILD = '39';
const VERSION = '0.1.5';

// Repository blobs include large committed PNG fixtures, so the default 1 MiB spawnSync buffer is
// not enough: it fails with ENOBUFS partway through the snapshot and would silently record nothing.
const BUFFER = 1024 * 1024 * 1024;
const git = (...args) => execFileSync('/usr/bin/git', args, {cwd: ROOT, encoding: 'buffer', maxBuffer: BUFFER});
const gitText = (...args) => execFileSync('/usr/bin/git', args, {cwd: ROOT, encoding: 'utf8'}).trim();
const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
}

function plistValue(text, key) {
  const match = text.match(new RegExp('<key>' + key + '</key>\\s*<(string|true|false)/?>([^<]*)'));
  if (!match) return undefined;
  if (match[1] === 'true') return true;
  if (match[1] === 'false') return false;
  return match[2];
}

/** Same inventory and digest the local frozen-candidate producer uses, so both agree. */
function sourceSnapshot(commit) {
  const raw = git('ls-tree', '-r', '-z', '--full-tree', commit);
  const files = [];
  for (const row of raw.toString('binary').split('\0')) {
    if (!row) continue;
    const match = /^(100644|100755|120000) blob ([0-9a-f]{40})\t(.+)$/.exec(row);
    if (!match) throw new Error('unsupported git tree entry: ' + row);
    const [, mode, oid, path] = match;
    const blob = git('cat-file', 'blob', oid);
    files.push({path: Buffer.from(path, 'binary').toString('utf8'), mode, sha256: sha256(blob)});
  }
  const digest = createHash('sha256');
  digest.update('MAVISO-SOURCE-SNAPSHOT\n1\n' + commit + '\n', 'ascii');
  for (const entry of files) digest.update(entry.path + '\0' + entry.mode + '\0' + entry.sha256 + '\n', 'utf8');
  return {files, snapshotSHA256: digest.digest('hex')};
}

async function main() {
  const status = gitText('status', '--porcelain=v1', '--untracked-files=all');
  if (status !== '') throw new Error('a candidate identity requires a clean committed checkout:\n' + status);

  const commit = gitText('rev-parse', 'HEAD');
  const tree = gitText('rev-parse', 'HEAD^{tree}');
  if (!/^[0-9a-f]{40}$/.test(commit) || !/^[0-9a-f]{40}$/.test(tree)) throw new Error('HEAD is not a git commit');

  const info = await readFile(APP_PLIST, 'utf8');
  const identity = {version: plistValue(info, 'CFBundleShortVersionString'), build: plistValue(info, 'CFBundleVersion'),
    proofOnly: plistValue(info, 'MavisoProofOnly'), bundleIdentifier: plistValue(info, 'CFBundleIdentifier'),
    executable: plistValue(info, 'CFBundleExecutable'), packageType: plistValue(info, 'CFBundlePackageType')};
  const expected = {version: VERSION, build: BUILD, proofOnly: false, bundleIdentifier: 'app.maviso.Maviso',
    executable: 'Maviso', packageType: 'APPL'};
  for (const [key, value] of Object.entries(expected)) {
    if (identity[key] !== value) throw new Error('dist App is not the expected ' + VERSION + '/Build' + BUILD + ' non-proof product: ' + key + '=' + JSON.stringify(identity[key]));
  }

  const appSHA256 = sha256(await readFile(APP));
  const archiveSHA256 = sha256(await readFile(ZIP));
  if (appSHA256 === archiveSHA256) throw new Error('App and archive digests must differ');

  // The ZIP must carry the same executable as the staged App; otherwise the hash in the manifest
  // would describe one product and the distributed one another.
  const zipInfo = execFileSync('unzip', ['-p', ZIP, 'Maviso.app/Contents/Info.plist'], {maxBuffer: BUFFER}).toString('utf8');
  const zipIdentity = {version: plistValue(zipInfo, 'CFBundleShortVersionString'), build: plistValue(zipInfo, 'CFBundleVersion'),
    proofOnly: plistValue(zipInfo, 'MavisoProofOnly')};
  if (zipIdentity.version !== VERSION || zipIdentity.build !== BUILD || zipIdentity.proofOnly !== false) {
    throw new Error('archive App identity differs from ' + VERSION + '/Build' + BUILD + ': ' + JSON.stringify(zipIdentity));
  }
  const zipAppSHA256 = sha256(execFileSync('unzip', ['-p', ZIP, 'Maviso.app/Contents/MacOS/Maviso'], {maxBuffer: BUFFER}));
  if (zipAppSHA256 !== appSHA256) throw new Error('archive executable differs from the staged App executable');

  const {files, snapshotSHA256} = sourceSnapshot(commit);
  const date = argument('--date', new Date().toISOString().slice(0, 10).replace(/-/g, ''));
  const out = resolve(argument('--out', join(ROOT, 'artifacts/candidate-build39-' + date)));
  await mkdir(out, {recursive: true});

  await writeFile(join(out, 'source-snapshot.json'), JSON.stringify({schemaVersion: 1, sourceCommit: commit, files}, null, 2) + '\n');
  const manifest = {
    candidate: {appPath: 'Maviso.app/Contents/MacOS/Maviso', appSHA256, archiveSHA256, sourceCommit: commit,
      sourceSnapshotSHA256: snapshotSHA256, sourceTree: tree, tag: 'v' + VERSION},
    generatedAt: new Date().toISOString(),
    mode: 'local-frozen-candidate',
    note: 'Build39 candidate identity. Source/App/ZIP are real; no App-level acceptance was run by this recorder.',
    product: {...identity, appSHA256, archiveSHA256, notarized: false, signature: 'ad-hoc', zipAppExecutableSHA256: zipAppSHA256},
    schemaVersion: 1,
    sourceFileCount: files.length,
    verificationState: 'NOT_YET_REAL_APP_VERIFIED',
  };
  await writeFile(join(out, 'CANDIDATE.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log('Build39 candidate recorded at ' + out);
  console.log('  sourceCommit          ' + commit);
  console.log('  sourceTree            ' + tree);
  console.log('  sourceSnapshotSHA256  ' + snapshotSHA256);
  console.log('  sourceFileCount       ' + files.length);
  console.log('  appSHA256             ' + appSHA256);
  console.log('  archiveSHA256         ' + archiveSHA256);
}

await main();
