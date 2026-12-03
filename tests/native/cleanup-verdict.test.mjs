import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

/**
 * Executable contract for the acceptance cleanup verdict.
 *
 * The launcher's only cleanup classifier is the Python heredoc in
 * scripts/native-integration-test.sh. This test extracts that exact code (or,
 * before the stable markers are introduced, the same heredoc by its invocation)
 * and runs it in a temporary directory. It never touches Keychain, the network,
 * the harness, or the current workspace evidence.
 */
const source=readFileSync('scripts/native-integration-test.sh','utf8');

function extractClassifier(script){
  const marker=script.indexOf('# cleanup-verdict-classifier-begin');
  const anchor=marker>=0?marker:script.indexOf('cleanup_verdict="$(python3');
  assert.ok(anchor>=0,'the cleanup verdict classifier must remain discoverable');
  const open=script.indexOf("<<'PY'\n",anchor);
  assert.ok(open>=0,'the cleanup verdict classifier must remain a heredoc');
  const end=script.indexOf('\nPY\n',open);
  assert.ok(end>open,'the cleanup verdict classifier heredoc must be closed');
  return script.slice(open+"<<'PY'\n".length,end);
}

function extractMapping(script){
  const begin=script.indexOf('# cleanup-verdict-mapping-begin'),end=script.indexOf('# cleanup-verdict-mapping-end');
  if(begin>=0&&end>begin)return script.slice(begin,end);
  const start=script.indexOf('case "$cleanup_verdict" in');
  assert.ok(start>=0,'the cleanup verdict case mapping must remain discoverable');
  const stop=script.indexOf('esac',start);
  assert.ok(stop>start,'the cleanup verdict case mapping must be closed');
  return script.slice(start,stop+4);
}

const classifier=extractClassifier(source),mapping=extractMapping(source);

function formalEvidence({status='failed',gateStatus='failed',credentialStore='unique temporary real Keychain item',credentialCleanup='deleted and absent',gateWorkerStopped=true,ownedWorkerStopped=true,gate=true}={}){
  const result={status,checks:[{name:'formal native flow',passed:status==='passed'}],screenshots:[],ownedWorkerStopped};
  if(gate===true)result.liveModelGate={status:gateStatus,credentialStore,credentialCleanup,workerStopped:gateWorkerStopped,keychainCreated:true};
  else if(gate==='non-dict')result.liveModelGate='passed';
  // gate===false leaves liveModelGate absent.
  return result;
}

function memoryEvidence({status='passed',gateStatus='passed',credentialCleanup='cleared',keychainPersistence='not used'}={}){
  return {status,checks:[{name:'native model gate',passed:status==='passed'}],screenshots:[],ownedWorkerStopped:false,
    liveModelGate:{status:gateStatus,credentialStore:'in-memory native test session',credentialCleanup,keychainPersistence,workerStopped:false,keychainCreated:false}};
}

function writeRecovery(temp,recovery){
  if(recovery===null||recovery==='missing')return;
  const path=join(temp,'keychain-recovery.txt');
  if(recovery==='symlink'){
    const target=join(temp,'recovery-target.txt');
    writeFileSync(target,'recovered_and_absent\n');
    symlinkSync(target,path);
    return;
  }
  writeFileSync(path,recovery+'\n');
}

function writeKeychainCleanup(temp,cleanup){
  if(cleanup===null||cleanup==='missing')return;
  const path=join(temp,'keychain-cleanup.txt');
  if(cleanup==='symlink'){
    const target=join(temp,'cleanup-target.txt');
    writeFileSync(target,'true\n');
    symlinkSync(target,path);
    return;
  }
  writeFileSync(path,cleanup+'\n');
}

function placeSession(temp,session){
  const path=join(temp,'private-test-session');
  if(session==='dir')mkdirSync(path);
  else if(session==='symlink')symlinkSync(join(temp,'missing-session'),path);
  else if(session==='file')writeFileSync(path,'not a directory\n');
}

function classify({evidence,formal=true,recovery='recovered_and_absent',cleanup='true',session='absent',rawResults,results='present',gateFailed=false}={}){
  const temp=mkdtempSync(join(tmpdir(),'maviso-cleanup-verdict-'));
  try{
    const resultsPath=join(temp,'results.json'),sessionPath=join(temp,'private-test-session');
    if(results!=='missing')writeFileSync(resultsPath,rawResults===undefined?JSON.stringify(evidence):rawResults);
    writeRecovery(temp,recovery);
    writeKeychainCleanup(temp,cleanup);
    placeSession(temp,session);
    const run=spawnSync('python3',['-',resultsPath,sessionPath,formal?'1':'0',gateFailed?'1':'0'],{input:classifier,encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
    return run.stdout.trim();
  }finally{rmSync(temp,{recursive:true,force:true});}
}

function runMapping(initialStatus,verdict){
  const temp=mkdtempSync(join(tmpdir(),'maviso-cleanup-mapping-')),out=join(temp,'out');
  mkdirSync(out);
  try{
    const body=['OUT='+JSON.stringify(out),'cleanup_verdict='+JSON.stringify(verdict),'status='+initialStatus,mapping,'printf \'%s\\n\' "$status"'].join('\n')+'\n';
    const scriptPath=join(temp,'mapping.sh');
    writeFileSync(scriptPath,body);
    const run=spawnSync('bash',[scriptPath],{encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
    return {status:Number(run.stdout.trim()),marker:readFileSync(join(out,'session-credential-cleanup.txt'),'utf8').trim()};
  }finally{rmSync(temp,{recursive:true,force:true});}
}

test('C1 failed results with a failed gate but confirmed cleanup is failed_but_cleaned',()=>{
  assert.equal(classify({evidence:formalEvidence()}),'failed_but_cleaned');
});

test('C9 failed results with a passed gate is failed_but_cleaned, never cleared',()=>{
  assert.equal(classify({evidence:formalEvidence({status:'failed',gateStatus:'passed'})}),'failed_but_cleaned');
});

test('C10 passed results with a passed gate and complete cleanup is cleared',()=>{
  assert.equal(classify({evidence:formalEvidence({status:'passed',gateStatus:'passed'})}),'cleared');
});

test('C2 a passed result cannot be cleared while any cleanup evidence is unconfirmed',()=>{
  const passed={status:'passed',gateStatus:'passed'};
  for(const [name,options] of [
    ['credentialCleanup pending',{evidence:formalEvidence({...passed,credentialCleanup:'cleanup_pending'})}],
    ['keychain-cleanup false',{evidence:formalEvidence(passed),cleanup:'false'}],
    ['keychain-cleanup missing',{evidence:formalEvidence(passed),cleanup:'missing'}],
    ['keychain-cleanup symlink',{evidence:formalEvidence(passed),cleanup:'symlink'}],
    ['gate workerStopped false',{evidence:formalEvidence({...passed,gateWorkerStopped:false})}],
    ['ownedWorkerStopped false',{evidence:(()=>{const value=formalEvidence(passed);value.ownedWorkerStopped=false;return value;})()}],
    ['session remains',{evidence:formalEvidence(passed),session:'dir'}],
    ['recovery failed',{evidence:formalEvidence(passed),recovery:'failed'}],
    ['recovery missing',{evidence:formalEvidence(passed),recovery:null}],
    ['recovery symlink',{evidence:formalEvidence(passed),recovery:'symlink'}]
  ])assert.equal(classify(options),'failed',name);
});

test('results.status=passed still requires a passed gate and matching formal/in-memory stores',()=>{
  assert.equal(classify({evidence:formalEvidence({status:'passed',gateStatus:'failed'})}),'failed','gate failed');
  assert.equal(classify({evidence:formalEvidence({status:'passed',gateStatus:'passed',gate:false})}),'failed','gate missing');
  assert.equal(classify({evidence:formalEvidence({status:'passed',gateStatus:'passed',gate:'non-dict'})}),'failed','gate non-dict');
  assert.equal(classify({evidence:formalEvidence({status:'passed',gateStatus:'passed',credentialStore:'in-memory native test session'})}),'failed','formal store mismatch');
  assert.equal(classify({evidence:formalEvidence({status:'passed',gateStatus:'passed',credentialCleanup:'cleared'})}),'failed','formal cleanup mismatch');
  assert.equal(classify({evidence:memoryEvidence({status:'passed',gateStatus:'passed',keychainPersistence:'used'}),formal:false}),'failed','in-memory persistence mismatch');
});

test('unknown, missing or non-object result statuses fail closed',()=>{
  for(const status of ['partial_ui_passed','document_review_preflight_passed','','unknown']){
    const evidence=formalEvidence({status,gateStatus:'passed'});
    assert.equal(classify({evidence}),'failed',String(status));
  }
  const missingStatus=formalEvidence({status:'passed',gateStatus:'passed'});delete missingStatus.status;
  assert.equal(classify({evidence:missingStatus}),'failed','missing status');
  assert.equal(classify({rawResults:'{"status":"passed"',evidence:undefined}),'failed','damaged JSON');
  assert.equal(classify({rawResults:'[]',evidence:undefined}),'failed','array JSON');
  assert.equal(classify({rawResults:'null',evidence:undefined}),'failed','null JSON');
});

test('damaged or contradictory evidence always fails rather than claiming cleanup',()=>{
  const failed=formalEvidence();
  for(const [name,options] of [
    ['gate missing',{evidence:formalEvidence({gate:false})}],
    ['gate non-dict',{evidence:formalEvidence({gate:'non-dict'})}],
    ['formal store mismatch',{evidence:formalEvidence({credentialStore:'in-memory native test session'})}],
    ['formal cleanup mismatch',{evidence:formalEvidence({credentialCleanup:'cleanup_pending'})}],
    ['keychain-cleanup false',{evidence:failed,cleanup:'false'}],
    ['keychain-cleanup missing',{evidence:failed,cleanup:'missing'}],
    ['recovery failed',{evidence:failed,recovery:'failed'}],
    ['recovery missing',{evidence:failed,recovery:null}],
    ['recovery symlink',{evidence:failed,recovery:'symlink'}],
    ['session remains',{evidence:failed,session:'dir'}],
    ['session is a file',{evidence:failed,session:'file'}],
    ['gate workerStopped false',{evidence:formalEvidence({gateWorkerStopped:false})}],
    ['ownedWorkerStopped false',{evidence:(()=>{const value=formalEvidence();value.ownedWorkerStopped=false;return value;})()}],
    ['results.json damaged',{evidence:undefined,rawResults:'{"status":'}]
  ])assert.equal(classify(options),'failed',name);
});

test('an interrupted run with confirmed recovery is interrupted_but_cleaned only when cleanup is complete',()=>{
  assert.equal(classify({evidence:undefined,results:'missing',recovery:'confirmed_absent'}),'interrupted_but_cleaned');
  assert.equal(classify({evidence:undefined,results:'missing',recovery:'recovered_and_absent'}),'interrupted_but_cleaned');
  assert.equal(classify({evidence:undefined,results:'missing',recovery:'failed'}),'failed','recovery failed');
  assert.equal(classify({evidence:undefined,results:'missing',recovery:null}),'failed','recovery missing');
  assert.equal(classify({evidence:undefined,results:'missing',recovery:'symlink'}),'failed','recovery symlink');
  assert.equal(classify({evidence:undefined,results:'missing',recovery:'recovered_and_absent',session:'dir'}),'failed','session remains');
  assert.equal(classify({evidence:undefined,results:'missing',recovery:'recovered_and_absent',session:'symlink'}),'failed','session symlink');
});

test('a failed supplemental gate before formal results is failed_but_cleaned',()=>{
  assert.equal(classify({evidence:undefined,results:'missing',recovery:'recovered_and_absent',gateFailed:true}),'failed_but_cleaned');
  assert.equal(classify({evidence:undefined,results:'missing',recovery:'failed',gateFailed:true}),'failed');
});

test('in-memory acceptance uses the same four states with its own store, cleanup and persistence evidence',()=>{
  assert.equal(classify({evidence:memoryEvidence({status:'passed',gateStatus:'passed'}),formal:false}),'cleared');
  assert.equal(classify({evidence:memoryEvidence({status:'failed',gateStatus:'failed'}),formal:false}),'failed_but_cleaned');
  assert.equal(classify({evidence:memoryEvidence({status:'failed',gateStatus:'passed'}),formal:false}),'failed_but_cleaned');
  assert.equal(classify({evidence:memoryEvidence({status:'passed',gateStatus:'passed',keychainPersistence:'used'}),formal:false}),'failed');
  assert.equal(classify({evidence:memoryEvidence({status:'failed',gateStatus:'failed',credentialCleanup:'deleted and absent'}),formal:false}),'failed');
});

test('case mapping forces failed_but_cleaned to a nonzero status and preserves interruption codes',()=>{
  const cleared=runMapping(0,'cleared');
  assert.equal(cleared.status,0,'cleared keeps the successful path');
  assert.match(cleared.marker,/^cleared;/);

  const failedButCleaned=runMapping(0,'failed_but_cleaned');
  assert.equal(failedButCleaned.status,1,'a failed acceptance must never be promoted to success');
  assert.match(failedButCleaned.marker,/^failed_but_cleaned;/);

  const failed=runMapping(0,'failed');
  assert.equal(failed.status,1);
  assert.equal(failed.marker,'failed');

  for(const code of [124,130,143]){
    const interrupted=runMapping(code,'interrupted_but_cleaned');
    assert.equal(interrupted.status,code,'the interruption code must be preserved');
    assert.match(interrupted.marker,/^interrupted_but_cleaned;/);
  }

  const nonzeroCleared=runMapping(5,'cleared');
  assert.equal(nonzeroCleared.status,5,'cleared must not rewrite an underlying nonzero exit');

  const unknown=runMapping(0,'unknown_verdict');
  assert.equal(unknown.status,1);
  assert.equal(unknown.marker,'failed');
});
