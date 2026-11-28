// Additive, secret-free acceptance for the actual relocated worker. No package imports.
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createHook} from 'node:async_hooks';
import {subscribe} from 'node:diagnostics_channel';
import {writeSync, writeFileSync, constants} from 'node:fs';
import {access, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import https from 'node:https';

const SELF = fileURLToPath(import.meta.url);
export const SOURCE = Object.freeze({
  url: 'https://developer.mozilla.org/shared-assets/videos/flower.mp4',
  page: 'https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/video',
  archiveCommit: '13024db581b08fae11a0ca229497198b9b0534e7',
  archivePath: 'live-examples/media/cc0-videos/flower.mp4',
  license: 'CC0-1.0',
  licenseSha256: '36ffd9dc085d529a7e60e1276d73ae5a030b020313e6c5408593a6ae2af39673',
  bytes: 1128375,
  sha256: '0cd83d944a6ca7822b4a8306cecc60a36e859b041f6702c6a1ad9ead78924451',
});
const MAX_BYTES = 5_000_000;
const fail = code => Object.assign(new Error(code), {code});

/** Synchronous by design: the watchdog calls this immediately before process.exit(124). */
export function writeEmergencyEvidence(file, evidence) {
  evidence.status = 'failed'; evidence.errorCode = 'hard_time_budget';
  evidence.cleanup.hardStop = true; evidence.cleanup.privateDataRemoved = false;
  try {
    writeFileSync(file, JSON.stringify(evidence, null, 2) + '\n', {mode:0o600, flag:'wx'});
    return true;
  } catch { return false; }
}

export function within(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== '' && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}
export function consumeBytes(current, incoming) {
  if (![current, incoming].every(value => Number.isSafeInteger(value) && value >= 0) || current + incoming > MAX_BYTES) throw fail('byte_budget');
  return current + incoming;
}
export function summarizeMedia(media) {
  if (!media || media.url !== SOURCE.url || !['verified','unverified','failed','cancelled','link_only'].includes(media.state)) throw fail('invalid_media_result');
  const v = media.verification ?? {};
  const tracks = value => Array.isArray(value) ? [...new Set(value.filter(x => x === 'video' || x === 'audio'))].sort() : [];
  const duration = value => Number.isFinite(value) && value > 0 ? value : null;
  const expectedDuration = duration(v.expectedDuration), actualDuration = duration(v.actualDuration);
  const expectedTracks = tracks(v.expectedTracks), actualTracks = tracks(v.actualTracks);
  const known = expectedDuration !== null && expectedTracks.length > 0;
  if (media.state === 'verified' && (!v.decoded || !duration(actualDuration) || !actualTracks.length || v.reasons?.length)) throw fail('invalid_verification');
  return {state:media.state, sourceLinkRetained:true, sourceCompletenessVerified:false,
    decoded:v.decoded === true, expectedDuration, actualDuration, expectedTracks, actualTracks,
    sourceExpectationsKnown:known, sha256:/^[a-f0-9]{64}$/.test(v.sha256 ?? '') ? v.sha256 : null,
    fragmentsComplete:typeof v.fragmentsComplete === 'boolean' ? v.fragmentsComplete : null,
    reason:media.state === 'unverified' ? 'source_metadata_incomplete' : media.state === 'verified' ? null : 'online_source_retained'};
}

// Observer only: no resolver/transport substitutions, no request or command logging.
// The sole behavioral intervention is fail-closed termination on this QA budget.
function installObserver() {
  const stats = {dnsLookups:0, proxyConnections:0, upstreamConnections:0, upstreamBytes:0, modelFetchCalls:0};
  const emit = value => { try { writeSync(3, JSON.stringify(value) + '\n'); } catch { process.kill(process.pid, 'SIGTERM'); } };
  let stopping = false;
  const stop = code => {
    if (stopping) return;
    stopping = true; emit({type:'budget', code}); process.kill(process.pid, 'SIGTERM');
  };
  const report = () => emit({type:'stats', ...stats});
  createHook({init(_id, type) { if (type === 'GETADDRINFOREQWRAP') { stats.dnsLookups++; report(); } }}).enable();
  subscribe('net.server.socket', ({socket}) => {
    if (socket.localAddress === '127.0.0.1' && socket.remoteAddress === '127.0.0.1') { stats.proxyConnections++; report(); }
  });
  subscribe('net.client.socket', ({socket}) => {
    socket.once('connect', () => {
      // Production performs public-address filtering; this observer records, not reimplements, it.
      if (socket.remotePort !== 443) { stop('unexpected_upstream'); return; }
      stats.upstreamConnections++; report();
      socket.on('data', chunk => {
        try { stats.upstreamBytes = consumeBytes(stats.upstreamBytes, chunk.length); report(); }
        catch { socket.destroy(); stop('byte_budget'); }
      });
    });
  });
  subscribe('undici:request:create', () => { stats.modelFetchCalls++; report(); stop('unexpected_model_fetch'); });
  subscribe('child_process', ({process:child}) => {
    let reported = false;
    const started = () => { if (!reported && child.pid) { reported = true; emit({type:'child-start', pid:child.pid}); } };
    started(); child.once('spawn', started);
    child.once('exit', () => { if (reported) emit({type:'child-exit', pid:child.pid}); });
  });
  emit({type:'ready'}); report();
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function groupAlive(pid) {
  try { process.kill(-pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
}
function signalGroup(pid, signal) {
  if (!Number.isSafeInteger(pid) || pid < 2) return;
  try { process.kill(-pid, signal); } catch {}
}
function consumeLines(stream, limit, onLine, onError) {
  let buffer = '', bytes = 0;
  stream.on('data', chunk => {
    bytes += chunk.length;
    if (bytes > limit) { onError(fail('stdio_budget')); return; }
    buffer += chunk.toString('utf8');
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
      try { onLine(JSON.parse(line)); } catch { onError(fail('invalid_private_protocol')); }
    }
  });
}

function createRPC(child, onEvent, onFailure) {
  const pending = new Map(); let sequence = 0, closed;
  const rejectAll = error => {
    if (closed) return;
    closed = error;
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
    pending.clear();
  };
  consumeLines(child.stdout, 1_000_000, message => {
    if (typeof message.id === 'string') {
      const entry = pending.get(message.id); if (!entry) return;
      pending.delete(message.id); clearTimeout(entry.timer);
      message.error ? entry.reject(fail('private_rpc_error')) : entry.resolve(message.result);
    } else onEvent(message);
  }, error => { rejectAll(error); onFailure(error); });
  child.once('error', () => { const error = fail('worker_spawn'); rejectAll(error); onFailure(error); });
  child.once('exit', () => { const error = fail('worker_exited'); rejectAll(error); });
  return {rejectAll, call(method, params) {
    if (closed) return Promise.reject(closed);
    return new Promise((resolve, reject) => {
      const id = String(++sequence), timer = setTimeout(() => { pending.delete(id); reject(fail('rpc_timeout')); }, 10_000);
      pending.set(id, {resolve, reject, timer});
      child.stdin.write(JSON.stringify({id, method, params}) + '\n');
    });
  }};
}

async function verifySourceHead(signal) {
  return await new Promise((resolve, reject) => {
    const request = https.request(SOURCE.url, {method:'HEAD', signal, agent:false, headers:{Accept:'video/mp4'}}, response => {
      const bytes = Number(response.headers['content-length']);
      const type = (response.headers['content-type'] ?? '').split(';')[0].trim();
      response.resume();
      if (response.statusCode !== 200 || type !== 'video/mp4' || bytes !== SOURCE.bytes || bytes >= MAX_BYTES) reject(fail('source_changed'));
      else resolve({status:response.statusCode, type, bytes});
    });
    request.setTimeout(10_000, () => request.destroy(fail('source_head_timeout')));
    request.once('error', () => reject(fail('source_head_failed'))); request.end();
  });
}

async function futureRealpath(value) {
  let parent = path.resolve(value); const remaining = [];
  for (;;) {
    try { return path.join(await realpath(parent), ...remaining); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    remaining.unshift(path.basename(parent)); const next = path.dirname(parent);
    if (next === parent) throw fail('invalid_output'); parent = next;
  }
}

async function runSmoke(appArg, outputArg) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw fail('requires_macos_arm64');
  const app = await realpath(appArg), output = await futureRealpath(outputArg);
  if (!app.endsWith('.app') || !/[\s\u0080-\uFFFF]/u.test(app) || output === app || within(app, output)) throw fail('requires_external_relocated_paths');
  const resources = path.join(app, 'Contents/Resources'), runtime = path.join(resources, 'Runtime');
  const node = path.join(runtime, 'node/bin/node'), workerFile = path.join(resources, 'Worker/worker.cjs');
  if (await realpath(process.execPath) !== await realpath(node)) throw fail('requires_bundled_node');
  if (process.env.MAVISO_DEEPSEEK_TEST_KEY) throw fail('requires_secret_free_environment');
  await mkdir(output, {recursive:true, mode:0o700});
  const evidenceFile = path.join(output, 'public-video-results.json');
  try { await lstat(evidenceFile); throw fail('evidence_exists'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const base = await realpath(await mkdtemp(path.join(tmpdir(), 'maviso-public-video-')));
  const evidence = {schemaVersion:1, status:'running', source:SOURCE, scope:'one public direct MP4; not YouTube/platform acceptance',
    limits:{milliseconds:90_000, workerUpstreamBytes:MAX_BYTES, captures:1}, modelTasksRequested:0, credentialsProvided:false,
    actualPublicTransfer:false, actualDecode:false, sourceCompletenessVerified:false, honestFallback:false,
    modelAPICalls:0, proxy:{dnsLookups:0, proxyConnections:0, upstreamConnections:0, upstreamBytes:0, modelFetchCalls:0},
    stages:[], checks:{}, cleanup:{}};
  const controller = new AbortController(), descendants = new Set();
  let child, rpc, jobId, failure, exited = false, stderrBytes = 0;
  const stop = error => {
    failure ??= error; controller.abort(); rpc?.rejectAll(error);
    child?.kill('SIGTERM');
    for (const pid of descendants) signalGroup(pid, 'SIGKILL');
  };
  const timer = setTimeout(() => stop(fail('time_budget')), 85_000);
  // Last-resort bound even if a future worker stops responding to cancellation.
  const hardTimer = setTimeout(() => {
    stop(fail('hard_time_budget')); signalGroup(child?.pid, 'SIGKILL');
    for (const pid of descendants) signalGroup(pid, 'SIGKILL');
    writeEmergencyEvidence(evidenceFile, evidence);
    process.exit(124);
  }, 89_000);
  const signal = () => stop(fail('interrupted'));
  process.once('SIGTERM', signal); process.once('SIGINT', signal);
  try {
    await access(workerFile, constants.R_OK);
    const tools = {nodePath:node, sofficePath:path.join(runtime,'bin/soffice'),
      ffmpegPath:path.join(runtime,'bin/ffmpeg'), ffprobePath:path.join(runtime,'bin/ffprobe'), ytDlpPath:path.join(runtime,'bin/yt-dlp')};
    for (const executable of Object.values(tools)) await access(executable, constants.X_OK);
    evidence.workerSha256 = createHash('sha256').update(await readFile(workerFile)).digest('hex');
    evidence.sourceHead = await verifySourceHead(controller.signal);
    child = spawn(node, ['--import', pathToFileURL(SELF).href, workerFile], {cwd:base, detached:true,
      env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin', HOME:base, TMPDIR:base, LANG:'en_US.UTF-8', MAVISO_PUBLIC_VIDEO_OBSERVER:'1'},
      stdio:['pipe','pipe','pipe','pipe']});
    child.once('exit', () => { exited = true; });
    child.stdin.on('error', () => stop(fail('worker_stdin')));
    child.stderr.on('data', chunk => { stderrBytes += chunk.length; if (stderrBytes > 64_000) stop(fail('stderr_budget')); });
    rpc = createRPC(child, event => {
      if (event.type === 'acceptance.http') { evidence.modelAPICalls++; stop(fail('unexpected_model_fetch')); }
      if (event.type === 'job.updated') {
        const stage = event.payload?.stage;
        if (['queued','starting','resolving','downloading','verifying','verified','unverified','failed','cancelled','complete'].includes(stage)
          && evidence.stages.at(-1) !== stage) evidence.stages.push(stage);
      }
    }, stop);
    consumeLines(child.stdio[3], 256_000, event => {
      if (event.type === 'ready') evidence.checks.observerReady = true;
      else if (event.type === 'budget') stop(fail(['byte_budget','unexpected_upstream','unexpected_model_fetch'].includes(event.code) ? event.code : 'observer_failure'));
      else if (event.type === 'child-start' && Number.isSafeInteger(event.pid) && event.pid > 1) descendants.add(event.pid);
      // Keep every group identity until final cleanup: a child can exit before its descendants.
      else if (event.type === 'child-exit') { /* lifecycle observed; group may still contain grandchildren */ }
      else if (event.type === 'stats') for (const key of Object.keys(evidence.proxy)) {
        if (!Number.isSafeInteger(event[key]) || event[key] < 0) throw fail('invalid_observation');
        evidence.proxy[key] = event[key];
      }
    }, stop);
    await rpc.call('initialize', {dataRoot:path.join(base,'data'), tools});
    const document = await rpc.call('document.new', {title:'Public CC0 flower acceptance'});
    const privateRoot = (await rpc.call('document.root', {documentRef:document.documentRef})).root;
    if (typeof privateRoot !== 'string' || !within(base, await realpath(privateRoot))) throw fail('private_root_escape');
    const job = await rpc.call('tasks.start', {kind:'media.capture', documentRef:document.documentRef,
      input:{assetId:'public-cc0-flower', kind:'video', title:'MDN CC0 flower', url:SOURCE.url}});
    jobId = job.jobId; let record = job;
    while (['queued','running'].includes(record.status)) {
      if (failure) throw failure;
      await pause(200); record = await rpc.call('tasks.get', {jobId});
    }
    evidence.jobStatus = ['succeeded','failed','cancelled'].includes(record.status) ? record.status : 'invalid';
    if (record.status !== 'succeeded') throw fail('capture_job_failed');
    evidence.media = summarizeMedia(record.result?.media);
    evidence.honestFallback = evidence.media.sourceLinkRetained && evidence.media.state !== 'verified';
    const media = record.result.media;
    if (['verified','unverified'].includes(media.state)) {
      if (typeof media.relativePath !== 'string' || path.isAbsolute(media.relativePath) || !media.relativePath.startsWith('assets/')) throw fail('asset_path');
      const file = path.resolve(privateRoot, media.relativePath);
      if (!within(privateRoot, file) || !within(privateRoot, await realpath(file))) throw fail('asset_path');
      const info = await lstat(file);
      if (!info.isFile() || info.isSymbolicLink() || info.size !== SOURCE.bytes || info.size >= MAX_BYTES) throw fail('asset_size');
      const digest = createHash('sha256').update(await readFile(file)).digest('hex');
      if (digest !== SOURCE.sha256 || evidence.media.sha256 !== digest) throw fail('source_digest_changed');
      evidence.checks.pinnedSourceBytes = true;
      if (!evidence.media.decoded || !evidence.media.actualTracks.includes('video') || !evidence.media.actualTracks.includes('audio')
        || evidence.media.actualDuration === null || Math.abs(evidence.media.actualDuration - 5.055) > 0.1) throw fail('decode_or_tracks');
      evidence.checks.productionFullDecodeAndProbe = true;
      evidence.actualDecode = true;
    }
    if (!evidence.checks.observerReady || evidence.proxy.dnsLookups < 1 || evidence.proxy.proxyConnections < 1
      || evidence.proxy.upstreamConnections < 1 || evidence.proxy.upstreamBytes < SOURCE.bytes
      || evidence.proxy.modelFetchCalls !== 0 || evidence.modelAPICalls !== 0) throw fail('missing_transport_evidence');
    evidence.checks.actualProductionProxyTransport = true;
    evidence.checks.noModelCalls = true;
    evidence.actualPublicTransfer = evidence.checks.pinnedSourceBytes === true;
    evidence.sourceCompletenessVerified = media.state === 'verified' && evidence.checks.pinnedSourceBytes === true;
    evidence.media.sourceCompletenessVerified = evidence.sourceCompletenessVerified;
    evidence.status = media.state === 'verified' ? 'passed' : media.state === 'unverified' ? 'unverified' : 'link_fallback';
  } catch (error) {
    evidence.status = 'failed'; evidence.errorCode = /^[a-z_0-9]{1,50}$/.test(error.code ?? '') ? error.code : 'acceptance_failure';
  } finally {
    clearTimeout(timer); controller.abort();
    if (child && !exited) {
      if (jobId && rpc && !failure) await Promise.race([rpc.call('tasks.cancel', {jobId}).catch(() => {}), pause(200)]);
      child.kill('SIGTERM');
      for (let i = 0; i < 20 && !exited; i++) await pause(25);
      signalGroup(child.pid, 'SIGKILL');
      for (let i = 0; i < 20 && !exited; i++) await pause(25);
    }
    // Also runs after an unexpected worker exit: its detached tools can outlive it.
    for (const pid of descendants) signalGroup(pid, 'SIGKILL');
    for (let i = 0; i < 20 && [...descendants].some(groupAlive); i++) await pause(25);
    rpc?.rejectAll(fail('closed')); child?.stdin.destroy();
    evidence.cleanup.workerExited = child ? exited : true;
    evidence.cleanup.remainingLiveToolGroups = [...descendants].filter(groupAlive).length;
    evidence.cleanup.stderrBytesDiscarded = stderrBytes;
    evidence.modelAPICalls = Math.max(evidence.modelAPICalls, evidence.proxy.modelFetchCalls);
    if ((child && !exited) || evidence.cleanup.remainingLiveToolGroups) { evidence.status = 'failed'; evidence.errorCode = 'worker_cleanup'; }
    await rm(base, {recursive:true, force:true}); evidence.cleanup.privateDataRemoved = true;
    process.removeListener('SIGTERM', signal); process.removeListener('SIGINT', signal);
    try { await writeFile(evidenceFile, JSON.stringify(evidence, null, 2) + '\n', {mode:0o600, flag:'wx'}); }
    finally { clearTimeout(hardTimer); }
  }
  process.stdout.write(JSON.stringify({status:evidence.status, mediaState:evidence.media?.state ?? null,
    modelAPICalls:evidence.modelAPICalls, sourceCompletenessVerified:evidence.media?.sourceCompletenessVerified ?? false}) + '\n');
  return evidence.status === 'passed' ? 0 : evidence.status === 'unverified' ? 2 : 1;
}

async function selfTest() {
  const {test} = await import('node:test');
  test('actual emergency writer persists failure JSON before a subprocess exits 124', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'maviso-video-timeout-test-'));
    const file = path.join(directory, 'emergency.json');
    try {
      const child = spawn(process.execPath, ['--input-type=module', '-e',
        `const {writeEmergencyEvidence}=await import(process.argv[1]);
         setTimeout(()=>{writeEmergencyEvidence(process.argv[2],{status:'running',cleanup:{},modelAPICalls:0});process.exit(124);},5);`,
        pathToFileURL(SELF).href, file], {stdio:'ignore', env:{PATH:'/usr/bin:/bin'}});
      assert.equal(await new Promise(resolve => child.once('close', resolve)), 124);
      const result = JSON.parse(await readFile(file, 'utf8'));
      assert.equal(result.status, 'failed'); assert.equal(result.errorCode, 'hard_time_budget');
      assert.equal(result.cleanup.hardStop, true); assert.equal(result.cleanup.privateDataRemoved, false);
      assert.equal(result.modelAPICalls, 0); assert.equal((await lstat(file)).mode & 0o777, 0o600);
      assert.equal(writeEmergencyEvidence(file, {cleanup:{}}), false, 'existing evidence must not be overwritten');
      assert.equal((await readFile(file, 'utf8')).includes('hard_time_budget'), true);
    } finally { await rm(directory, {recursive:true, force:true}); }
  });
  test('private output confinement rejects prefix siblings and parent escapes', () => {
    assert(within('/tmp/满视 job', '/tmp/满视 job/assets/file.mp4'));
    assert(!within('/tmp/满视 job', '/tmp/满视 job-other/file.mp4'));
    assert(!within('/tmp/满视 job', '/tmp/满视 job/../outside'));
    assert(!within('/tmp/满视 job', '/tmp/满视 job'));
  });
  test('socket budget counts real bytes and rejects overflow or malformed counters', () => {
    assert.equal(consumeBytes(10, 20), 30);
    assert.equal(consumeBytes(MAX_BYTES - 1, 1), MAX_BYTES);
    assert.throws(() => consumeBytes(MAX_BYTES, 1), {code:'byte_budget'});
    assert.throws(() => consumeBytes(0, -1), {code:'byte_budget'});
  });
  test('decoded direct MP4 with unknown source metadata remains unverified', () => {
    const summary = summarizeMedia({url:SOURCE.url, state:'unverified', relativePath:'assets/flower.mp4',
      verification:{decoded:true, sha256:SOURCE.sha256, actualDuration:5.055,
        actualTracks:['video','audio'], reasons:['File fully decodes, but source duration or expected tracks are unknown']}});
    assert.equal(summary.state, 'unverified');
    assert.equal(summary.sourceCompletenessVerified, false);
    assert.equal(summary.decoded, true);
    assert.equal(summary.sourceLinkRetained, true);
  });
  test('decoded direct MP4 remains provisional until acceptance pins the exact source bytes', () => {
    const summary = summarizeMedia({url:SOURCE.url, state:'verified', verification:{decoded:true,
      sha256:SOURCE.sha256, actualDuration:5.055, actualTracks:['video','audio'], reasons:[]}});
    assert.equal(summary.state, 'verified');
    assert.equal(summary.sourceExpectationsKnown, false);
    assert.equal(summary.sourceCompletenessVerified, false);
    assert.equal(summary.decoded, true);
  });
  test('honest link fallback preserves its state without echoing child errors or paths', () => {
    const summary = summarizeMedia({url:SOURCE.url, state:'failed', error:'/private/secret key=DO_NOT_LOG',
      relativePath:'/private/secret', verification:{reasons:['DO_NOT_LOG']}});
    assert.equal(summary.state, 'failed');
    assert.equal(summary.sourceLinkRetained, true);
    assert(!JSON.stringify(summary).includes('DO_NOT_LOG'));
    assert(!JSON.stringify(summary).includes('/private/'));
  });
  test('real private RPC exchanges split NDJSON without retaining arbitrary worker errors', async () => {
    const child = spawn(process.execPath, ['-e', `process.stdin.once('data', b => {
      const r=JSON.parse(b); const response=JSON.stringify({id:r.id,result:{initialized:true}})+'\\n';
      process.stdout.write(response.slice(0,5));setTimeout(()=>process.stdout.write(response.slice(5)),5);
    });`], {stdio:['pipe','pipe','ignore'], env:{PATH:'/usr/bin:/bin'}});
    const rpc = createRPC(child, () => {}, () => {});
    try { assert.deepEqual(await rpc.call('initialize', {}), {initialized:true}); }
    finally { rpc.rejectAll(fail('closed')); child.kill('SIGKILL'); }
  });
  test('observer records real DNS and spawned-child lifecycle without command or environment leakage', async () => {
    const events = [], child = spawn(process.execPath, ['--import', pathToFileURL(SELF).href, '--input-type=module', '-e',
      `import {lookup} from 'node:dns/promises';import {spawn} from 'node:child_process';
       await lookup('localhost');await new Promise(resolve=>spawn(process.execPath,['-e','process.exit(0)']).once('exit',resolve));`],
      {stdio:['ignore','ignore','ignore','pipe'], env:{PATH:'/usr/bin:/bin', MAVISO_PUBLIC_VIDEO_OBSERVER:'1', PRIVATE_SENTINEL:'DO_NOT_LOG'}});
    let malformed;
    consumeLines(child.stdio[3], 32_000, value => events.push(value), error => { malformed = error; });
    const code = await new Promise(resolve => child.once('close', resolve));
    assert.equal(code, 0); assert.equal(malformed, undefined);
    assert(events.some(event => event.type === 'stats' && event.dnsLookups > 0));
    assert(events.some(event => event.type === 'child-start'));
    assert(events.some(event => event.type === 'child-exit'));
    assert(!JSON.stringify(events).includes('DO_NOT_LOG'));
    assert(!JSON.stringify(events).includes('process.exit'));
  });
  test('observer refuses a real unexpected local upstream without allowing a request', async () => {
    const events = [], child = spawn(process.execPath, ['--import', pathToFileURL(SELF).href, '--input-type=module', '-e',
      `import net from 'node:net'; const server=net.createServer();server.listen(0,'127.0.0.1',()=>net.connect(server.address().port,'127.0.0.1'));`],
      {stdio:['ignore','ignore','ignore','pipe'], env:{PATH:'/usr/bin:/bin', MAVISO_PUBLIC_VIDEO_OBSERVER:'1'}});
    consumeLines(child.stdio[3], 32_000, value => events.push(value), () => {});
    const outcome = await new Promise(resolve => child.once('close', (code, signal) => resolve({code, signal})));
    assert.equal(outcome.signal, 'SIGTERM');
    assert(events.some(event => event.type === 'budget' && event.code === 'unexpected_upstream'));
  });
}

if (process.env.MAVISO_PUBLIC_VIDEO_OBSERVER === '1') installObserver();
else if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  if (process.argv[2] === '--self-test' && process.argv.length === 3) await selfTest();
  else if (process.argv.length === 4) {
    try { process.exitCode = await runSmoke(process.argv[2], process.argv[3]); }
    catch (error) { process.stderr.write(`Public video smoke refused: ${/^[a-z_0-9]{1,50}$/.test(error.code ?? '') ? error.code : 'invalid_invocation'}\n`); process.exitCode = 1; }
  } else { process.stderr.write('Usage: bundled-node tests/native/public-video-smoke.mjs RELOCATED_APP EXTERNAL_EVIDENCE_DIR\n'); process.exitCode = 64; }
}
