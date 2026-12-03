#!/usr/bin/env node
/**
 * Verifies that the Build40 candidate identity manifest, the bytes on disk and the docs agree.
 *
 * Successor to scripts/build39-identity-check.mjs. It exists because a build note once recorded
 * the ZIP hash of the previous build: a hash copied into prose goes stale silently. The
 * CANDIDATE.json manifest under artifacts/candidate-build40-* is the single authority; docs must
 * never restate it.
 *
 * It also enforces the rule this build's task states outright: Build39 evidence must never be
 * presented as Build40 acceptance. The Build40 note is allowed to mention Build39 only as a
 * contrast or an explicit warning, never as a passing result.
 *
 * Read-only: hashes files, reads the manifest, parses docs. Never writes, never builds, never
 * touches the network, never launches the App.
 *
 * Usage: node scripts/build40-identity-check.mjs [--json]
 *        node scripts/build40-identity-check.mjs --candidate-dir <recorded-dir> [--app <executable>] [--zip <archive>]
 *
 * The default candidate directory is the newest recorded Build40 freeze. A historical
 * --candidate-dir never falls back to the current dist: it must either contain retained
 * Maviso.app / Maviso-macos26-arm64.zip bytes or receive explicit --app and --zip paths.
 */
import {lstat, readFile, stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve, dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CURRENT_CANDIDATE = 'artifacts/candidate-build40-20261202-final-r10';

function pathArgument(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return null;
  if (!process.argv[index + 1]) throw new Error(name + ' requires a path');
  return process.argv[index + 1];
}

const candidatePath = pathArgument('--candidate-dir');
const explicitAppPath = pathArgument('--app');
const explicitZipPath = pathArgument('--zip');
const CANDIDATE_DIR = resolve(ROOT, candidatePath ?? CURRENT_CANDIDATE);
const IS_CURRENT = CANDIDATE_DIR === resolve(ROOT, CURRENT_CANDIDATE);
const HISTORICAL = candidatePath !== null && !IS_CURRENT;
const MANIFEST = resolve(CANDIDATE_DIR, 'CANDIDATE.json');
const SNAPSHOT = resolve(CANDIDATE_DIR, 'source-snapshot.json');
const DIST_APP = resolve(ROOT, 'dist/Maviso.app/Contents/MacOS/Maviso');
const DIST_ZIP = resolve(ROOT, 'dist/Maviso-macos26-arm64.zip');
const DOCS = ['docs/BUILD-Build40.md', 'docs/release-notes.md', 'docs/c01-pdf-unsupported-objects.md'];

const failures = [];
const checks = [];
const fail = (name, detail) => failures.push({name, detail});
const pass = (name, detail) => checks.push({name, detail});
const sha256 = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const regularFile = async file => {
  try {
    const info = await lstat(file);
    if (info.isSymbolicLink()) return 'symlink';
    if (!info.isFile()) return 'not a regular file';
    return null;
  } catch (error) {
    return 'unreadable: ' + error.message;
  }
};
const hex = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const oid = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);

async function main() {
  // The checker must default to the freeze that is actually on disk. Pointing it at a
  // superseded candidate silently verifies the wrong bytes against the wrong manifest.
  if (IS_CURRENT) {
    pass('candidate directory is the current Build40 freeze', CANDIDATE_DIR);
    if (explicitAppPath || explicitZipPath) {
      fail('current candidate uses the staged dist bytes', '--app/--zip are only for a historical --candidate-dir');
      return report();
    }
  } else {
    pass('candidate directory is an explicit historical freeze', CANDIDATE_DIR);
    if (Boolean(explicitAppPath) !== Boolean(explicitZipPath)) {
      fail('historical candidate bytes are explicitly supplied', '--app and --zip must be provided together');
      return report();
    }
  }
  let APP = DIST_APP;
  let ZIP = DIST_ZIP;
  if (HISTORICAL) {
    if (explicitAppPath) {
      APP = resolve(ROOT, explicitAppPath);
      ZIP = resolve(ROOT, explicitZipPath);
    } else {
      const retainedApp = join(CANDIDATE_DIR, 'Maviso.app', 'Contents', 'MacOS', 'Maviso');
      const retainedZip = join(CANDIDATE_DIR, 'Maviso-macos26-arm64.zip');
      const appInfo = await regularFile(retainedApp);
      const zipInfo = await regularFile(retainedZip);
      if (appInfo || zipInfo) {
        fail('historical candidate bytes are available', 'candidate dir retains no regular App/ZIP (' +
          [appInfo, zipInfo].filter(Boolean).join('; ') +
          '); pass --app and --zip with the recorded bytes. Current dist is never used for historical verification.');
        return report();
      }
      APP = retainedApp;
      ZIP = retainedZip;
    }
    if (APP === DIST_APP || ZIP === DIST_ZIP) {
      fail('historical verification does not use current dist bytes', APP + ' / ' + ZIP);
      return report();
    }
    for (const [label, file] of [['App executable', APP], ['archive', ZIP]]) {
      const problem = await regularFile(file);
      if (problem) {
        fail('historical ' + label + ' is a regular non-symlink file', problem);
        return report();
      }
    }
    pass('historical candidate bytes are explicitly bound', APP + ' / ' + ZIP);
  }
  let manifest;
  try {
    manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  } catch (error) {
    fail('manifest is readable', String(error.message));
    return report();
  }
  const candidate = manifest.candidate ?? {};
  const product = manifest.product ?? {};

  // 1. Every identity field is well formed. Git object ids are SHA-1 (40 hex); the snapshot,
  // App and archive digests are SHA-256 (64 hex). Conflating them would reject a valid manifest.
  for (const key of ['sourceCommit', 'sourceTree']) {
    if (oid(candidate[key])) pass('manifest ' + key + ' is a 40-hex git object id', candidate[key]);
    else fail('manifest ' + key + ' is a 40-hex git object id', String(candidate[key]));
  }
  for (const key of ['sourceSnapshotSHA256', 'appSHA256', 'archiveSHA256']) {
    if (hex(candidate[key])) pass('manifest ' + key + ' is a 64-hex digest', candidate[key]);
    else fail('manifest ' + key + ' is a 64-hex digest', String(candidate[key]));
  }

  // 2. The App and ZIP on disk really hash to what the manifest claims.
  for (const [label, file, expected] of [
    ['App executable', APP, candidate.appSHA256],
    ['archive', ZIP, candidate.archiveSHA256],
  ]) {
    try {
      const actual = await sha256(file);
      if (actual === expected) pass(label + ' bytes match the manifest', actual);
      else fail(label + ' bytes match the manifest', 'manifest=' + expected + ' disk=' + actual);
    } catch (error) {
      fail(label + ' bytes match the manifest', 'unreadable: ' + error.message);
    }
  }

  // 3. The source snapshot agrees with the manifest and its own file list.
  try {
    const snapshot = JSON.parse(await readFile(SNAPSHOT, 'utf8'));
    if (snapshot.sourceCommit === candidate.sourceCommit) pass('snapshot sourceCommit matches', snapshot.sourceCommit);
    else fail('snapshot sourceCommit matches', 'snapshot=' + snapshot.sourceCommit);

    const digest = createHash('sha256');
    digest.update('MAVISO-SOURCE-SNAPSHOT\n1\n' + snapshot.sourceCommit + '\n', 'ascii');
    for (const entry of snapshot.files) {
      digest.update(entry.path + '\0' + entry.mode + '\0' + entry.sha256 + '\n', 'utf8');
    }
    const recomputed = digest.digest('hex');
    if (recomputed === candidate.sourceSnapshotSHA256) pass('snapshot digest recomputes to the manifest value', recomputed);
    else fail('snapshot digest recomputes to the manifest value', 'recomputed=' + recomputed);

    if (snapshot.files.length === manifest.sourceFileCount) pass('snapshot file count matches', String(snapshot.files.length));
    else fail('snapshot file count matches', 'snapshot=' + snapshot.files.length + ' manifest=' + manifest.sourceFileCount);
  } catch (error) {
    fail('source snapshot is readable', String(error.message));
  }

  // 4. The signed product identity is still the Build40 candidate, not a proof or an older build.
  const expect = {version: '0.1.5', build: '40', proofOnly: false, notarized: false, signature: 'ad-hoc'};
  for (const [key, value] of Object.entries(expect)) {
    if (product[key] === value) pass('manifest product.' + key + ' is ' + JSON.stringify(value), String(product[key]));
    else fail('manifest product.' + key + ' is ' + JSON.stringify(value), String(product[key]));
  }
  if (product.appSHA256 === candidate.appSHA256) pass('product and candidate agree on the App hash', product.appSHA256);
  else fail('product and candidate agree on the App hash', 'differ');
  if (product.zipAppExecutableSHA256 === candidate.appSHA256) pass('archive carries the same executable as the frozen App', product.zipAppExecutableSHA256);
  else fail('archive carries the same executable as the frozen App', 'differ');
  if (manifest.verificationState === 'NOT_YET_REAL_APP_VERIFIED') {
    pass('verification state stays honest', manifest.verificationState);
  } else {
    fail('verification state stays honest', String(manifest.verificationState));
  }

  // 5. Docs must not restate hashes. A hash in prose is exactly the drift this script guards.
  for (const doc of DOCS) {
    let text;
    try {
      text = await readFile(resolve(ROOT, doc), 'utf8');
      await stat(resolve(ROOT, doc));
    } catch {
      fail(doc + ' is readable', 'missing');
      continue;
    }
    const found = text.match(/\b[0-9a-f]{64}\b/g) ?? [];
    if (found.length === 0) pass(doc + ' does not restate volatile hashes', 'none');
    else fail(doc + ' does not restate volatile hashes', 'found ' + [...new Set(found)].join(', '));
  }

  // 6. Earlier-build evidence must not be laundered into Build40 acceptance. The Build40 note may
  // name Build38/Build39 to contrast them, so the rule is about claims, not mentions: a line that
  // names an earlier build may not also assert Build40 passed / 通过 / verified.
  let note = '';
  try {
    note = await readFile(resolve(ROOT, 'docs/BUILD-Build40.md'), 'utf8');
  } catch (error) {
    fail('Build40 note is readable', String(error.message));
  }
  if (note) {
    const laundered = note
      .split(/\n/)
      .filter(line => /Build\s*3[89]/.test(line))
      .filter(line => /Build\s*40/.test(line))
      .filter(line => /(通过|verified|passed|accepted|验收通过)/i.test(line))
      .filter(line => !/(不能|不得|未|不是|不等于|没有|并无|无|not |never|instead|对照|contrast|曾经|曾把)/i.test(line));
    if (laundered.length === 0) pass('Build40 note never presents earlier-build evidence as Build40 acceptance', 'none');
    else fail('Build40 note never presents earlier-build evidence as Build40 acceptance', laundered.join(' | ').slice(0, 300));

    // The zero-call claim depends on this: a physical click on an enabled 生成 button would bill
    // a real model request, so the note has to say that no generation button was clicked. Build40
    // does not re-run the Build39 guard sweep, so "readback-only" alone would be the wrong claim.
    if (/(没有|未|不曾)[^。\n]{0,12}(物理)?点击[^。\n]{0,12}生成|(no|never)[^.]{0,40}generat[^.]{0,20}click/i.test(note)) {
      pass('Build40 note records that no generation button was physically clicked', 'zero-call claim backed');
    } else {
      fail('Build40 note records that no generation button was physically clicked', 'no zero-click statement');
    }

    // The same honesty rule for the Keychain recovery evidence, which is the reason this build
    // exists. A controlled backend exercises the real native queue but is not a real SecItem call,
    // and a physical screen lock was never triggered, so the note must say both.
    if (/(controlled|受控).{0,40}(不是|不等于|非).{0,30}(真实|actual)|不是真实\s*SecItem|not actual SecItem/i.test(note)) {
      pass('Build40 note states the controlled recovery backend is not an actual SecItem stall', 'controlled != physical');
    } else {
      fail('Build40 note states the controlled recovery backend is not an actual SecItem stall', 'no controlled-vs-actual statement');
    }
    if (/(物理锁屏|physical lock).{0,60}(未|没有|not |never)|(未|没有|not |never).{0,40}(物理锁屏|physical lock)/i.test(note)) {
      pass('Build40 note states a physical screen lock was never triggered', 'physical lock not tested');
    } else {
      fail('Build40 note states a physical screen lock was never triggered', 'no physical-lock limitation statement');
    }
  }

  return report();
}

function report() {
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ok: failures.length === 0, checks, failures}, null, 2));
  } else {
    for (const check of checks) console.log('ok   ' + check.name);
    for (const failure of failures) console.log('FAIL ' + failure.name + ' — ' + failure.detail);
    console.log(failures.length === 0
      ? '\nBuild40 candidate identity is consistent (' + checks.length + ' checks).'
      : '\n' + failures.length + ' identity inconsistency(ies).');
  }
  process.exitCode = failures.length === 0 ? 0 : 1;
}

await main();
