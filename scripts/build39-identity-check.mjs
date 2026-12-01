#!/usr/bin/env node
/**
 * Verifies that the Build39 candidate identity manifest, the bytes on disk and the docs agree.
 *
 * Successor to scripts/build38-identity-check.mjs. It exists because a build note once recorded
 * the ZIP hash of the previous build: a hash copied into prose goes stale silently. The
 * CANDIDATE.json manifest under artifacts/candidate-build39-* is the single authority; docs must
 * never restate it.
 *
 * It also enforces the rule this build's task states outright: Build38 evidence must never be
 * presented as Build39 acceptance. The Build39 note is allowed to mention Build38 only as a
 * contrast or an explicit warning, never as a passing result.
 *
 * Read-only: hashes files, reads the manifest, parses docs. Never writes, never builds, never
 * touches the network, never launches the App.
 *
 * Usage: node scripts/build39-identity-check.mjs [--json]
 */
import {readFile, stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CANDIDATE_DIR = resolve(ROOT, 'artifacts/candidate-build39-20261201');
const MANIFEST = resolve(CANDIDATE_DIR, 'CANDIDATE.json');
const SNAPSHOT = resolve(CANDIDATE_DIR, 'source-snapshot.json');
const APP = resolve(ROOT, 'dist/Maviso.app/Contents/MacOS/Maviso');
const ZIP = resolve(ROOT, 'dist/Maviso-macos26-arm64.zip');
const DOCS = ['docs/BUILD-Build39.md', 'docs/release-notes.md', 'docs/c01-pdf-unsupported-objects.md'];

const failures = [];
const checks = [];
const fail = (name, detail) => failures.push({name, detail});
const pass = (name, detail) => checks.push({name, detail});
const sha256 = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const hex = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const oid = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);

async function main() {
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

  // 4. The signed product identity is still the Build39 candidate, not a proof or an older build.
  const expect = {version: '0.1.5', build: '39', proofOnly: false, notarized: false, signature: 'ad-hoc'};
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

  // 6. Build38 evidence must not be laundered into Build39 acceptance. The Build39 note may name
  // Build38 to contrast it, so the rule is about claims, not mentions: a sentence that names
  // Build38 may not also assert Build39 passed / 通过 / verified.
  let note = '';
  try {
    note = await readFile(resolve(ROOT, 'docs/BUILD-Build39.md'), 'utf8');
  } catch (error) {
    fail('Build39 note is readable', String(error.message));
  }
  if (note) {
    const laundered = note
      .split(/\n/)
      .filter(line => /Build\s*38/.test(line))
      .filter(line => /Build\s*39/.test(line))
      .filter(line => /(通过|verified|passed|accepted|验收通过)/i.test(line))
      .filter(line => !/(不能|不得|未|不是|不等于|没有|并无|不得|无|not |never|instead|对照|contrast|曾经|曾把)/i.test(line));
    if (laundered.length === 0) pass('Build39 note never presents Build38 evidence as Build39 acceptance', 'none');
    else fail('Build39 note never presents Build38 evidence as Build39 acceptance', laundered.join(' | ').slice(0, 300));

    // The guard evidence must be described as readback-only, because a physical click on an
    // enabled 生成 button would bill a real model call.
    if (/(不物理点击|只读回读|readback)/.test(note)) pass('Build39 note records that enabled generation buttons were never physically clicked', 'readback-only');
    else fail('Build39 note records that enabled generation buttons were never physically clicked', 'no readback statement');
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
      ? '\nBuild39 candidate identity is consistent (' + checks.length + ' checks).'
      : '\n' + failures.length + ' identity inconsistency(ies).');
  }
  process.exitCode = failures.length === 0 ? 0 : 1;
}

await main();
