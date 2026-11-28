import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const root=fileURLToPath(new URL('../../',import.meta.url));
const script=join(root,'scripts/regression-evidence.py');
const fixtures=join(root,'tests/fixtures/regression');
const sha=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout.trim();
const swiftCommand='swift test --package-path apps/macos --configuration release';
const runId=46194584159,runAttempt=1,fixtureHead='50084e7f16d3568c7533c71ab9468f84b7c48eb1';
const envelopePrefix='MAVISO_EXECUTION_ENVELOPE ';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=value=>JSON.stringify(value)+'\n';
const coreResults=()=>({status:'passed',exitCode:0,sourceCommit:sha,command:'npm test',runId,runAttempt});
const swiftResults=()=>({status:'passed',exitCode:0,swiftExitCode:0,teeExitCode:0,sourceCommit:sha,command:swiftCommand,runId,runAttempt});
const envelope=(command,changes={})=>envelopePrefix+JSON.stringify({schemaVersion:1,runId,runAttempt,headSha:sha,command,...changes})+'\n';
function updateEnvelope(path,command,changes={}){
 const lines=readFileSync(path,'utf8').split('\n');
 assert.equal(lines[0].slice(0,envelopePrefix.length),envelopePrefix);
 lines[0]=envelopePrefix+JSON.stringify({...JSON.parse(lines[0].slice(envelopePrefix.length)),...changes});
 writeFileSync(path,lines.join('\n'));
}
function updateResults(path,changes){writeFileSync(path,json({...JSON.parse(readFileSync(path,'utf8')),...changes}));}
function workflowRun(name,nextName){
 const workflow=readFileSync(join(root,'.github/workflows/application.yml'),'utf8');
 const start=workflow.indexOf('      - name: '+name),end=workflow.indexOf('      - name: '+nextName,start);
 assert(start>=0&&end>start,name);
 const match=workflow.slice(start,end).match(/        run: \|\n([\s\S]*)$/);
 assert(match,name+' run block');
 return match[1].split('\n').map(line=>line.startsWith('          ')?line.slice(10):line).join('\n');
}

function materialize(temp){
 const paths={coreLog:join(temp,'core.log'),coreResults:join(temp,'core-results.json'),
  swiftLog:join(temp,'swift.log'),swiftResults:join(temp,'swift-results.json'),
  archive:join(temp,'Maviso-macos26-arm64.zip'),archiveSidecar:join(temp,'Maviso-macos26-arm64.zip.sha256'),
  output:join(temp,'evidence')};
 for(const [name,path] of [['attempt19-core.txt',paths.coreLog],['attempt19-swift.txt',paths.swiftLog]]){
  copyFileSync(join(fixtures,name),path);
  writeFileSync(path,readFileSync(path,'utf8').replaceAll(fixtureHead,sha));
 }
 writeFileSync(paths.coreResults,json(coreResults()));
 writeFileSync(paths.swiftResults,json(swiftResults()));
 const archive=Buffer.from('deterministic synthetic accepted archive\n');
 writeFileSync(paths.archive,archive);
 writeFileSync(paths.archiveSidecar,hash(archive)+'  Maviso-macos26-arm64.zip\n');
 return paths;
}
function produce(paths,environment={}){
 const args=[script];
 for(const [key,path] of Object.entries(paths)){
  if(key==='output')args.push('--output',path);
  else args.push('--'+key.replace(/[A-Z]/g,letter=>'-'+letter.toLowerCase()),path);
 }
 return spawnSync('python3',args,{cwd:root,encoding:'utf8',timeout:30000,env:{...process.env,
  GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'wyzh0117/maviso',GITHUB_REF:'refs/heads/main',
  GITHUB_REF_NAME:'main',GITHUB_EVENT_NAME:'push',GITHUB_SERVER_URL:'https://github.com',
  GITHUB_SHA:sha,GITHUB_RUN_ID:String(runId),GITHUB_RUN_ATTEMPT:String(runAttempt),
  GITHUB_WORKFLOW:'Full native Maviso acceptance',...environment}});
}
function readJSON(paths,name){return JSON.parse(readFileSync(join(paths.output,name),'utf8'));}
function withTemp(callback){const temp=mkdtempSync(join(tmpdir(),'maviso-regression-'));try{return callback(temp);}finally{rmSync(temp,{recursive:true,force:true});}}

test('real attempt19 logs produce deterministic reviewed core and Swift evidence',()=>withTemp(temp=>{
 const paths=materialize(temp),result=produce(paths);
 assert.equal(result.status,0,result.stderr);
 const summary=readJSON(paths,'postbuild-regression-summary.json');
 const skips=readJSON(paths,'skipped-tests-review.json');
 const binding=readJSON(paths,'ci-regression-binding.json');
 assert.equal(summary.status,'passed');
 assert.equal(summary.sourceCommit,sha);assert.equal(summary.headSha,sha);
 assert.deepEqual(summary.counts,{tests:743,passed:734,failed:0,skipped:9});
 assert.deepEqual([summary.coreTests.tests,summary.coreTests.passed,summary.coreTests.skipped,summary.coreTests.failed],[597,588,9,0]);
 assert.deepEqual([summary.swiftTests.tests,summary.swiftTests.passed,summary.swiftTests.skipped,summary.swiftTests.failures],[146,146,0,0]);
 assert.equal(summary.coreTests.rawLogSHA256,hash(readFileSync(paths.coreLog)));
 assert.equal(summary.swiftTests.rawLogSHA256,hash(readFileSync(paths.swiftLog)));
 assert.equal(skips.summary.skipped,9);assert.equal(skips.summary.requiredFunctionalityGaps,0);
 assert.equal(skips.tests.length,9);assert(skips.tests.every(entry=>entry.suite==='core'&&entry.disposition==='reviewed'&&entry.requiredFunctionalityGap===false&&entry.reason));
 assert.equal(new Set(skips.tests.map(entry=>entry.name)).size,9);
 assert.equal(binding.sourceCommit,sha);assert.equal(binding.headSha,sha);
 assert.equal(binding.githubRun.id,runId);assert.equal(binding.githubRun.runAttempt,runAttempt);assert.equal(binding.githubRun.headSha,sha);
 assert.deepEqual(summary.coreTests.execution,{schemaVersion:1,runId,runAttempt,headSha:sha,command:'npm test'});
 assert.deepEqual(summary.swiftTests.execution,{schemaVersion:1,runId,runAttempt,headSha:sha,command:swiftCommand});
 assert.equal(binding.artifact.archive.sha256,hash(readFileSync(paths.archive)));
 assert.equal(binding.inputs.sourceScript.sha256,hash(readFileSync(script)));
 for(const [name,expected] of Object.entries(binding.files)){
  assert.equal(hash(readFileSync(join(paths.output,name))),expected,name);
 }
 for(const [name,source] of [['core-tests/test.log',paths.coreLog],['swift-tests/test.log',paths.swiftLog],['regression-evidence.py',script]]){
  assert.deepEqual(readFileSync(join(paths.output,name)),readFileSync(source),name);
 }
 const second=join(temp,'second');mkdirSync(second);
 const other={...paths,output:join(second,'evidence')};
 const repeated=produce(other);assert.equal(repeated.status,0,repeated.stderr);
 for(const name of ['postbuild-regression-summary.json','skipped-tests-review.json','ci-regression-binding.json']){
  assert.deepEqual(readFileSync(join(paths.output,name)),readFileSync(join(other.output,name)),name);
 }
}));

test('missing, malformed, failed and unknown-skip logs fail without writing evidence',()=>{
 const cases=[
  ['missing core',paths=>rmSync(paths.coreLog),/core log/],
  ['malformed core',paths=>writeFileSync(paths.coreLog,envelope('npm test')+'not a Node test log\n'),/missing Node test summary/],
  ['malformed Swift',paths=>writeFileSync(paths.swiftLog,envelope(swiftCommand)+'Test Suite \'All tests\' passed\n'),/missing the All tests summary/],
  ['core failure output',paths=>writeFileSync(paths.coreLog,readFileSync(paths.coreLog,'utf8')+'✖ injected failure (1ms)\n'),/result lines|failures/],
  ['Swift failure output',paths=>writeFileSync(paths.swiftLog,readFileSync(paths.swiftLog,'utf8')+"Test Case '-[MavisoNativeTests.BoundaryTests testInjected]' failed (0.001 seconds).\n"),/failed test case/],
  ['unknown core skip',paths=>writeFileSync(paths.coreLog,readFileSync(paths.coreLog,'utf8').replace('native-build rejects a non-macOS host explicitly','unreviewed native skip')),/unknown core skipped test/],
  ['unknown Swift skip',paths=>writeFileSync(paths.swiftLog,readFileSync(paths.swiftLog,'utf8').replace("Test Case '-[MavisoNativeTests.WorkerConnectionTests testGracefulShutdownWaitsForOwnedWorkerExit]' passed","Test Case '-[MavisoNativeTests.WorkerConnectionTests testGracefulShutdownWaitsForOwnedWorkerExit]' skipped")),/unknown swift skipped test/],
  ['unreviewed skip reason',paths=>writeFileSync(paths.coreLog,readFileSync(paths.coreLog,'utf8').replace(' # SKIP',' # missing optional tool')),/unreviewed core skip directive/],
 ];
 for(const [name,change,message] of cases)withTemp(temp=>{
  const paths=materialize(temp);change(paths);const result=produce(paths);
  assert.notEqual(result.status,0,name);assert.match(result.stderr,message,name);assert.throws(()=>readJSON(paths,'ci-regression-binding.json'),/ENOENT/,name);
 });
});

test('provenance, result status, archive sidecar and output reuse fail closed',()=>{
 const changes=[
  ['core commit',paths=>updateResults(paths.coreResults,{sourceCommit:'c'.repeat(40)}),{},/sourceCommit/],
  ['Swift exit',paths=>updateResults(paths.swiftResults,{status:'failed',exitCode:1}),{},/does not report passed/],
  ['archive sidecar',paths=>writeFileSync(paths.archiveSidecar,'0'.repeat(64)+'  Maviso-macos26-arm64.zip\n'),{},/does not match its sidecar/],
  ['checkout commit',()=>{}, {GITHUB_SHA:'d'.repeat(40)},/HEAD does not match/],
  ['foreign repository',()=>{}, {GITHUB_REPOSITORY:'example/maviso'},/GITHUB_REPOSITORY/],
 ];
 for(const [name,change,environment,message] of changes)withTemp(temp=>{
  const paths=materialize(temp);change(paths);const result=produce(paths,environment);
  assert.notEqual(result.status,0,name);assert.match(result.stderr,message,name);
 });
 withTemp(temp=>{const paths=materialize(temp);mkdirSync(paths.output);const result=produce(paths);assert.notEqual(result.status,0);assert.match(result.stderr,/already exists/);});
});

test('core TAP plans and exact known skips are parsed without spec-only assumptions',()=>withTemp(temp=>{
 const paths=materialize(temp);
 writeFileSync(paths.coreLog,envelope('npm test')+'TAP version 13\n1..2\nok 1 - native-build rejects a non-macOS host explicitly # SKIP\nok 2 - ordinary portable regression\n');
 const result=produce(paths);assert.equal(result.status,0,result.stderr);
 const summary=readJSON(paths,'postbuild-regression-summary.json');
 assert.deepEqual([summary.coreTests.tests,summary.coreTests.passed,summary.coreTests.skipped],[2,1,1]);
 const skips=readJSON(paths,'skipped-tests-review.json');assert.equal(skips.tests[0].name,'native-build rejects a non-macOS host explicitly');
 writeFileSync(paths.coreLog,envelope('npm test')+'TAP version 13\n1..2\nok 1 - ordinary portable regression\nok 3 - unreviewed native skip # SKIP\n');
 const malformed=produce({...paths,output:join(temp,'bad-evidence')});assert.notEqual(malformed.status,0);assert.match(malformed.stderr,/not contiguous/);
}));

test('same-HEAD stale-attempt logs and results cannot be rebound into a newer attempt',()=>{
 const attempt2={GITHUB_RUN_ATTEMPT:'2'};
 const cases=[
  ['fresh results with stale raw logs',paths=>{
   updateResults(paths.coreResults,{runAttempt:2});updateResults(paths.swiftResults,{runAttempt:2});
  },attempt2,/core log execution envelope runAttempt/],
  ['fresh core with stale Swift raw log',paths=>{
   updateEnvelope(paths.coreLog,'npm test',{runAttempt:2});updateResults(paths.coreResults,{runAttempt:2});
   updateResults(paths.swiftResults,{runAttempt:2});
  },attempt2,/Swift log execution envelope runAttempt/],
  ['fresh raw logs with stale results',paths=>{
   updateEnvelope(paths.coreLog,'npm test',{runAttempt:2});updateEnvelope(paths.swiftLog,swiftCommand,{runAttempt:2});
  },attempt2,/core results runAttempt/],
  ['unchanged same-HEAD evidence on a rerun',()=>{},attempt2,/core results runAttempt/],
 ];
 for(const [name,change,environment,message] of cases)withTemp(temp=>{
  const paths=materialize(temp);change(paths);const result=produce(paths,environment);
  assert.notEqual(result.status,0,name);assert.match(result.stderr,message,name);
  assert.throws(()=>readJSON(paths,'ci-regression-binding.json'),/ENOENT/,name);
 });
});

test('execution envelopes and result metadata require exact run, attempt, HEAD and command',()=>{
 const cases=[
  ['missing core envelope',paths=>writeFileSync(paths.coreLog,readFileSync(paths.coreLog,'utf8').split('\n').slice(1).join('\n')),{},/missing its leading execution envelope/],
  ['duplicate Swift envelope',paths=>writeFileSync(paths.swiftLog,readFileSync(paths.swiftLog,'utf8')+envelope(swiftCommand)),{},/exactly one execution envelope/],
  ['core envelope run',paths=>updateEnvelope(paths.coreLog,'npm test',{runId:runId+1}),{},/core log execution envelope runId/],
  ['Swift envelope attempt',paths=>updateEnvelope(paths.swiftLog,swiftCommand,{runAttempt:2}),{},/Swift log execution envelope runAttempt/],
  ['core envelope HEAD',paths=>updateEnvelope(paths.coreLog,'npm test',{headSha:'c'.repeat(40)}),{},/core log execution envelope headSha/],
  ['Swift envelope command',paths=>updateEnvelope(paths.swiftLog,swiftCommand,{command:'swift test'}),{},/Swift log execution envelope command/],
  ['core result run',paths=>updateResults(paths.coreResults,{runId:runId+1}),{},/core results runId/],
  ['Swift result attempt',paths=>updateResults(paths.swiftResults,{runAttempt:2}),{},/Swift results runAttempt/],
  ['Swift result HEAD',paths=>updateResults(paths.swiftResults,{sourceCommit:'d'.repeat(40)}),{},/sourceCommit/],
  ['core result command',paths=>updateResults(paths.coreResults,{command:'npm run test'}),{},/command/],
  ['Swift tee failure metadata',paths=>updateResults(paths.swiftResults,{teeExitCode:9}),{},/teeExitCode 0/],
 ];
 for(const [name,change,environment,message] of cases)withTemp(temp=>{
  const paths=materialize(temp);change(paths);const result=produce(paths,environment);
  assert.notEqual(result.status,0,name);assert.match(result.stderr,message,name);
 });
 withTemp(temp=>{
  const paths=materialize(temp);const result=produce(paths,{GITHUB_RUN_ID:String(runId+1)});
  assert.notEqual(result.status,0);assert.match(result.stderr,/core results runId/);
 });
});

test('non-finite core durations and non-standard JSON numbers are rejected',()=>{
 for(const duration of ['NaN','Infinity','-Infinity'])withTemp(temp=>{
  const paths=materialize(temp);
  writeFileSync(paths.coreLog,readFileSync(paths.coreLog,'utf8').replace(/^ℹ duration_ms .+$/m,'ℹ duration_ms '+duration));
  const result=produce(paths);assert.notEqual(result.status,0,duration);assert.match(result.stderr,/duration_ms must be finite/,duration);
 });
 const source=`
import importlib.util,sys
sys.dont_write_bytecode=True
spec=importlib.util.spec_from_file_location('regression_evidence',${JSON.stringify(script)})
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
for value in (float('nan'),float('inf'),float('-inf')):
 try: module.json_bytes({'duration':value})
 except ValueError: pass
 else: raise AssertionError('non-finite JSON was accepted')
assert module.json_bytes({'duration':1.25})
`;
 const serialization=spawnSync('python3',['-c',source],{encoding:'utf8'});
 assert.equal(serialization.status,0,serialization.stderr);
 const workflow=readFileSync(join(root,'.github/workflows/application.yml'),'utf8');
 assert.equal((workflow.match(/allow_nan=False/g)||[]).length,4,'both envelopes and both result writers must forbid NaN');
});

test('core workflow writes a bound execution envelope and result metadata',()=>{
 const body=workflowRun('Run complete core tests against the packaged runtime',
  'Test native boundary, recovery, and acceptance predicates before credentials');
 for(const code of [0,6])withTemp(temp=>{
  const bin=join(temp,'bin');mkdirSync(bin);
  writeFileSync(join(bin,'git'),'#!/bin/sh\nprintf "%s\\n" "$TEST_HEAD"\n',{mode:0o755});
  writeFileSync(join(bin,'npm'),'#!/bin/sh\nprintf "core output\\n"\nexit "$NPM_CODE"\n',{mode:0o755});
  const result=spawnSync('bash',['-c',body],{cwd:temp,encoding:'utf8',env:{...process.env,
   PATH:bin+':'+process.env.PATH,GITHUB_RUN_ID:String(runId),GITHUB_RUN_ATTEMPT:String(runAttempt),
   TEST_HEAD:sha,NPM_CODE:String(code)}});
  assert.equal(result.status,code,result.stderr);
  const values=JSON.parse(readFileSync(join(temp,'artifacts/core-tests/results.json'),'utf8'));
  assert.equal(values.status,code===0?'passed':'failed');assert.equal(values.exitCode,code);
  assert.equal(values.sourceCommit,sha);assert.equal(values.command,'npm test');
  assert.equal(values.runId,runId);assert.equal(values.runAttempt,runAttempt);
  const log=readFileSync(join(temp,'artifacts/core-tests/test.log'),'utf8');
  assert.match(log,/^MAVISO_EXECUTION_ENVELOPE /);assert.match(log,/core output/);
 });
});

test('Swift and tee statuses are both recorded and either failure fails the step',()=>{
 const body=workflowRun('Test native boundary, recovery, and acceptance predicates before credentials',
  'Produce canonical same-job regression evidence before credentials');
 for(const [swiftCode,teeCode] of [[0,0],[7,0],[0,9],[7,9]])withTemp(temp=>{
  const bin=join(temp,'bin');mkdirSync(bin);
  writeFileSync(join(bin,'git'),'#!/bin/sh\nprintf "%s\\n" "$TEST_HEAD"\n',{mode:0o755});
  writeFileSync(join(bin,'swift'),'#!/bin/sh\nprintf "swift output\\n"\nexit "$SWIFT_CODE"\n',{mode:0o755});
  writeFileSync(join(bin,'tee'),'#!/bin/sh\nfor arg do target="$arg"; done\n/bin/cat >> "$target"\nexit "$TEE_CODE"\n',{mode:0o755});
  const result=spawnSync('bash',['-c',body],{cwd:temp,encoding:'utf8',env:{...process.env,
   PATH:bin+':'+process.env.PATH,GITHUB_RUN_ID:String(runId),GITHUB_RUN_ATTEMPT:String(runAttempt),
   TEST_HEAD:sha,SWIFT_CODE:String(swiftCode),TEE_CODE:String(teeCode)}});
  const expected=swiftCode||teeCode;
  assert.equal(result.status,expected,result.stderr);
  const values=JSON.parse(readFileSync(join(temp,'artifacts/swift-tests/results.json'),'utf8'));
  assert.equal(values.status,expected===0?'passed':'failed');
  assert.equal(values.exitCode,expected);assert.equal(values.swiftExitCode,swiftCode);assert.equal(values.teeExitCode,teeCode);
  assert.equal(values.runId,runId);assert.equal(values.runAttempt,runAttempt);assert.equal(values.sourceCommit,sha);
  const log=readFileSync(join(temp,'artifacts/swift-tests/test.log'),'utf8');
  assert.match(log,/^MAVISO_EXECUTION_ENVELOPE /);assert.match(log,/swift output/);
 });
});

test('verified upload explicitly rejects every absent or empty required regression input',()=>{
 const workflow=readFileSync(join(root,'.github/workflows/application.yml'),'utf8');
 const name='Require nonempty verified archive and canonical regression evidence';
 const start=workflow.indexOf('      - name: '+name),upload=workflow.indexOf('      - name: Upload verified runnable app archive and matching evidence',start);
 assert(start>=0&&upload>start,'nonempty-input guard must precede verified upload');
 const block=workflow.slice(start,upload),match=block.match(/        run: \|\n([\s\S]*)$/);assert(match);
 const body=match[1].split('\n').map(line=>line.startsWith('          ')?line.slice(10):line).join('\n');
 const required=[...block.matchAll(/^            "([^"]+)"$/gm)].map(item=>item[1]);
 for(const path of ['artifacts/regression-evidence/ci-regression-binding.json',
  'artifacts/regression-evidence/postbuild-regression-summary.json','artifacts/regression-evidence/skipped-tests-review.json',
  'artifacts/regression-evidence/core-tests/test.log','artifacts/regression-evidence/core-tests/results.json',
  'artifacts/regression-evidence/swift-tests/test.log','artifacts/regression-evidence/swift-tests/results.json',
  'artifacts/regression-evidence/regression-evidence.py'])assert(required.includes(path),path);
 withTemp(temp=>{
  for(const path of required){mkdirSync(dirname(join(temp,path)),{recursive:true});writeFileSync(join(temp,path),'required\n');}
  const execute=()=>spawnSync('bash',['-c',body],{cwd:temp,encoding:'utf8'});
  assert.equal(execute().status,0);
  for(const path of required){
   const target=join(temp,path);rmSync(target);
   const missing=execute();assert.notEqual(missing.status,0,path);assert.match(missing.stderr,/absent or empty/);
   writeFileSync(target,'required\n');writeFileSync(target,'');
   const empty=execute();assert.notEqual(empty.status,0,path);assert.match(empty.stderr,/absent or empty/);
   writeFileSync(target,'required\n');
  }
 });
});
