import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,chmodSync,readFileSync,rmSync,mkdirSync,existsSync,symlinkSync,realpathSync,readdirSync} from 'node:fs';
import {join,relative,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
function fakeRecoveryHarness(temp){const bin=join(temp,'MavisoIntegrationTest'),call=join(temp,'fixture-call.txt');writeFileSync(bin,'#!/bin/sh\n[ "$1" = --formal-keychain-fixture ] && [ "$3" = cleanup ] || exit 9\n[ -f "$2/scope.json" ] || exit 10\nprintf "%s\\n" "$2" > "$FIXTURE_CALL"\n');chmodSync(bin,0o755);return{bin,call};}
test('secret-enabled acceptance refuses building and removes key from ordinary tool environments',()=>{
 const temp=mkdtempSync(join(tmpdir(),'maviso-secret-lifetime-'));try{
  const probe=join(temp,'probe'),uname=join(temp,'uname');writeFileSync(uname,'#!/bin/sh\nif [ -n "${MAVISO_MODEL_TEST_KEY:-}" ];then echo inherited > "$PROBE_FILE";else echo absent > "$PROBE_FILE";fi\nprintf Darwin\n');chmodSync(uname,0o755);
  const key='public-synthetic-key-lifetime-sentinel';
  const result=spawnSync('bash',['scripts/native-integration-test.sh','--build-only'],{encoding:'utf8',env:{...process.env,PATH:temp+':'+process.env.PATH,PROBE_FILE:probe,MAVISO_MODEL_TEST_KEY:key}});
  const missing=spawnSync('bash',['scripts/native-integration-test.sh','--run-only'],{encoding:'utf8',env:{...process.env,PATH:temp+':'+process.env.PATH,PROBE_FILE:probe,NATIVE_LIVE_REQUIRED:'1',MAVISO_MODEL_TEST_KEY:''}});
  assert.equal(missing.status,65);assert.match(missing.stderr,/skipped live gate cannot pass/);
  assert.equal(result.status,64);assert.match(result.stderr,/--run-only/);assert.equal(readFileSync(probe,'utf8').trim(),'absent');assert(!result.stdout.includes(key));assert(!result.stderr.includes(key));
 }finally{rmSync(temp,{recursive:true,force:true})}
});
test('Keychain recovery inspects direct live scopes and child private sessions without deleting evidence roots',()=>{
 const temp=mkdtempSync(join(tmpdir(),'maviso-keychain-recovery-'));try{
  const {bin,call}=fakeRecoveryHarness(temp),direct=join(temp,'direct');mkdirSync(direct);writeFileSync(join(direct,'scope.json'),'{}');writeFileSync(join(direct,'keychain-owner.json'),'{}');
  let result=spawnSync('bash',['scripts/native-keychain-recover.sh',bin,direct],{encoding:'utf8',env:{...process.env,FIXTURE_CALL:call}});
  assert.equal(result.status,0,result.stderr);assert.equal(readFileSync(join(direct,'keychain-recovery.txt'),'utf8').trim(),'recovered_and_absent');assert.equal(readFileSync(call,'utf8').trim(),realpathSync(direct));assert(existsSync(direct));
  rmSync(call);const out=join(temp,'child');mkdirSync(out);const session=join(out,'private-test-session');mkdirSync(session);const expectedSession=realpathSync(session);writeFileSync(join(session,'scope.json'),'{}');writeFileSync(join(session,'keychain-owner.json'),'{}');
  result=spawnSync('bash',['scripts/native-keychain-recover.sh',bin,out],{encoding:'utf8',env:{...process.env,FIXTURE_CALL:call}});
  assert.equal(result.status,0,result.stderr);assert.equal(readFileSync(join(out,'keychain-recovery.txt'),'utf8').trim(),'recovered_and_absent');assert.equal(readFileSync(call,'utf8').trim(),expectedSession);assert(!existsSync(session));
 }finally{rmSync(temp,{recursive:true,force:true})}
});
test('Keychain recovery fails closed when ownership metadata is missing, unsafe or cleanup already failed',()=>{
 const temp=mkdtempSync(join(tmpdir(),'maviso-keychain-recovery-'));try{
  const {bin,call}=fakeRecoveryHarness(temp),empty=join(temp,'empty');mkdirSync(empty);
  let result=spawnSync('bash',['scripts/native-keychain-recover.sh',bin,empty],{encoding:'utf8',env:{...process.env,FIXTURE_CALL:call}});
  assert.equal(result.status,0,result.stderr);assert.equal(readFileSync(join(empty,'keychain-recovery.txt'),'utf8').trim(),'confirmed_absent');assert(!existsSync(call));
  writeFileSync(join(empty,'keychain-cleanup.txt'),'false\n');result=spawnSync('bash',['scripts/native-keychain-recover.sh',bin,empty],{encoding:'utf8',env:{...process.env,FIXTURE_CALL:call}});
  assert.notEqual(result.status,0);assert.equal(readFileSync(join(empty,'keychain-recovery.txt'),'utf8').trim(),'failed');assert(!existsSync(call));
  rmSync(join(empty,'keychain-cleanup.txt'));writeFileSync(join(empty,'results.json'),'{');result=spawnSync('bash',['scripts/native-keychain-recover.sh',bin,empty],{encoding:'utf8',env:{...process.env,FIXTURE_CALL:call}});
  assert.notEqual(result.status,0);assert.equal(readFileSync(join(empty,'keychain-recovery.txt'),'utf8').trim(),'failed');assert(!existsSync(call));rmSync(join(empty,'results.json'));
  for(const value of ['[]','null','{"liveModelGate":true}','{"liveModelGate":[]}','{"liveModelGate":null}']){
   writeFileSync(join(empty,'results.json'),value);result=spawnSync('bash',['scripts/native-keychain-recover.sh',bin,empty],{encoding:'utf8',env:{...process.env,FIXTURE_CALL:call}});
   assert.notEqual(result.status,0,value);assert.equal(readFileSync(join(empty,'keychain-recovery.txt'),'utf8').trim(),'failed',value);assert(!existsSync(call));
  }
  rmSync(join(empty,'results.json'));
  const externalMarker=join(temp,'external-marker.txt');writeFileSync(externalMarker,'KEEP');rmSync(join(empty,'keychain-recovery.txt'));symlinkSync(externalMarker,join(empty,'keychain-recovery.txt'));
  result=spawnSync('bash',['scripts/native-keychain-recover.sh',bin,empty],{encoding:'utf8',env:{...process.env,FIXTURE_CALL:call}});
  assert.notEqual(result.status,0);assert.equal(readFileSync(externalMarker,'utf8'),'KEEP');assert(!existsSync(call));rmSync(join(empty,'keychain-recovery.txt'));
  const externalResults=join(temp,'external-results.json');writeFileSync(externalResults,'{}');symlinkSync(externalResults,join(empty,'results.json'));
  result=spawnSync('bash',['scripts/native-keychain-recover.sh',bin,empty],{encoding:'utf8',env:{...process.env,FIXTURE_CALL:call}});
  assert.notEqual(result.status,0);assert.equal(readFileSync(join(empty,'keychain-recovery.txt'),'utf8').trim(),'failed');assert.equal(readFileSync(externalResults,'utf8'),'{}');assert(!existsSync(call));rmSync(join(empty,'results.json'));rmSync(join(empty,'keychain-recovery.txt'));
  const logScope=join(temp,'log-scope');mkdirSync(logScope);writeFileSync(join(logScope,'scope.json'),'{}');const externalLog=join(temp,'external-log.txt');writeFileSync(externalLog,'KEEP');symlinkSync(externalLog,join(logScope,'keychain-recovery.log'));
  result=spawnSync('bash',['scripts/native-keychain-recover.sh',bin,logScope],{encoding:'utf8',env:{...process.env,FIXTURE_CALL:call}});
  assert.notEqual(result.status,0);assert.equal(readFileSync(externalLog,'utf8'),'KEEP');assert(!existsSync(call));
  const unsafe=join(temp,'unsafe');mkdirSync(unsafe);writeFileSync(join(unsafe,'scope.json'),'{}');writeFileSync(join(temp,'owner.json'),'{}');symlinkSync(join(temp,'owner.json'),join(unsafe,'keychain-owner.json'));
  result=spawnSync('bash',['scripts/native-keychain-recover.sh',bin,unsafe],{encoding:'utf8',env:{...process.env,FIXTURE_CALL:call}});
  assert.notEqual(result.status,0);assert.equal(readFileSync(join(unsafe,'keychain-recovery.txt'),'utf8').trim(),'failed');assert(!existsSync(call));
 }finally{rmSync(temp,{recursive:true,force:true})}
});
test('native final gates remove document-review scratch on failure and signals',()=>{
 const temp=mkdtempSync(join(tmpdir(),'maviso-final-gate-cleanup-'));try{
  const binDir=join(temp,'bin'),resources=join(temp,'resources'),app=join(temp,'Maviso.app');mkdirSync(binDir);mkdirSync(resources);mkdirSync(app);
  writeFileSync(join(binDir,'python3'),'#!/bin/sh\nif [ "$1" = -u ] && [ "$2" = -m ] && [ "$3" = http.server ];then exec /bin/sleep 60;fi\nexec /usr/bin/python3 "$@"\n');writeFileSync(join(binDir,'curl'),'#!/bin/sh\nexit 0\n');chmodSync(join(binDir,'python3'),0o755);chmodSync(join(binDir,'curl'),0o755);
  const harness=join(temp,'fake-harness');writeFileSync(harness,`#!/bin/sh
out=""
previous=""
for argument in "$@";do
 if [ "$previous" = --output ];then out="$argument";fi
 previous="$argument"
done
[ -n "$out" ] || exit 90
mkdir -p "$out"
case " $* " in
 *" --acceptance-gaps-preflight "*) printf '%s\\n' '{"status":"partial_ui_passed","checks":[{"passed":true}]}' > "$out/results.json";exit 0;;
 *" --document-review-preflight "*)
  case "$REVIEW_SCENARIO" in
   fail) printf '%s\\n' '{"status":"failed","checks":[{"passed":false}]}' > "$out/results.json";exit 17;;
   term) kill -TERM "$PPID";exit 0;;
   int) kill -INT "$PPID";exit 0;;
  esac;;
esac
printf '%s\\n' '{"status":"passed","checks":[{"passed":true}]}' > "$out/results.json"
`);chmodSync(join(binDir,'python3'),0o755);chmodSync(join(binDir,'curl'),0o755);chmodSync(harness,0o755);
  for(const scenario of ['fail','term','int']){
   const home=join(temp,'home-'+scenario),downloads=join(home,'Downloads'),out=join(temp,'out-'+scenario);mkdirSync(downloads,{recursive:true});
   const result=spawnSync('bash',['scripts/native-final-gates.sh',harness,resources,out,app],{encoding:'utf8',timeout:15000,env:{...process.env,HOME:home,PATH:binDir+':'+process.env.PATH,GITHUB_ACTIONS:'',REVIEW_SCENARIO:scenario}});
   assert.notEqual(result.status,0,scenario+': '+(result.stderr??''));assert.deepEqual(readdirSync(downloads).filter(name=>name.startsWith('maviso-document-review-')),[],scenario);
   if(scenario==='fail')assert(existsSync(join(out,'gates/document-review/results.json')));
  }
  const staleOut=join(temp,'out-stale');mkdirSync(join(staleOut,'gates/workspace'),{recursive:true});const staleResult=join(staleOut,'gates/workspace/results.json');writeFileSync(staleResult,'{"status":"passed","checks":[{"passed":true}]}\n');
  const stale=spawnSync('bash',['scripts/native-final-gates.sh',harness,resources,staleOut,app],{encoding:'utf8',timeout:15000,env:{...process.env,HOME:join(temp,'home-stale'),PATH:binDir+':'+process.env.PATH,GITHUB_ACTIONS:'',REVIEW_SCENARIO:'fail'}});
  assert.notEqual(stale.status,0);assert.equal(readFileSync(staleResult,'utf8'),'{"status":"passed","checks":[{"passed":true}]}\n');
 }finally{rmSync(temp,{recursive:true,force:true})}
});
test('native final gates pass canonical absolute output for a relative output directory',()=>{
 const temp=mkdtempSync(join(tmpdir(),'maviso-final-gate-relative-'));try{
  const binDir=join(temp,'bin'),resources=join(temp,'resources'),app=join(temp,'Maviso.app'),home=join(temp,'home'),out=join(temp,'out-relative'),shippedOutput=join(temp,'shipped-output.txt');mkdirSync(binDir);mkdirSync(resources);mkdirSync(app);mkdirSync(join(home,'Downloads'),{recursive:true});
  writeFileSync(join(binDir,'python3'),'#!/bin/sh\nif [ "$1" = -u ] && [ "$2" = -m ] && [ "$3" = http.server ];then exec /bin/sleep 60;fi\nexec /usr/bin/python3 "$@"\n');writeFileSync(join(binDir,'curl'),'#!/bin/sh\nexit 0\n');chmodSync(join(binDir,'python3'),0o755);chmodSync(join(binDir,'curl'),0o755);
  const harness=join(temp,'harness');writeFileSync(harness,`#!/bin/sh
out=""
previous=""
for argument in "$@";do
 if [ "$previous" = --output ];then out="$argument";fi
 previous="$argument"
done
[ -n "$out" ] || exit 90
mkdir -p "$out"
case " $* " in
 *" --acceptance-gaps-preflight "*) printf '%s\\n' '{"status":"partial_ui_passed","checks":[{"passed":true}]}' > "$out/results.json";printf '%s\\n' '{}' > "$out/c08-cold-reopen-input.json";exit 0;;
 *" --document-review-preflight "*) printf '%s\\n' '{"status":"document_review_preflight_passed","checks":[{"passed":true}]}' > "$out/results.json";exit 0;;
 *" --shipped-lifecycle-preflight "*)
  case "$out" in /*) ;; *) echo '--output must be a canonical absolute directory' >&2;exit 70;; esac
  printf '%s\\n' "$out" > "$SHIPPED_OUTPUT_CALL"
  printf '%s\\n' '{"status":"passed","checks":[{"passed":true}]}' > "$out/shipped-lifecycle-results.json";exit 0;;
esac
printf '%s\\n' '{"status":"passed","checks":[{"passed":true}]}' > "$out/results.json"
`);chmodSync(harness,0o755);
  const relativeOut=relative(process.cwd(),out);assert(!isAbsolute(relativeOut));
  const result=spawnSync('bash',['scripts/native-final-gates.sh',harness,resources,relativeOut,app],{encoding:'utf8',timeout:15000,env:{...process.env,HOME:home,PATH:binDir+':'+process.env.PATH,GITHUB_ACTIONS:'',SHIPPED_OUTPUT_CALL:shippedOutput}});
  assert.equal(result.status,0,result.stderr);
  const received=readFileSync(shippedOutput,'utf8').trim();
  assert.equal(received,realpathSync(join(out,'gates/shipped-lifecycle')));
  assert(isAbsolute(received));
 }finally{rmSync(temp,{recursive:true,force:true});}
});
test('native final gates reject pre-existing log and summary symlinks without touching their targets',()=>{
 const temp=mkdtempSync(join(tmpdir(),'maviso-final-gate-links-'));try{
  const binDir=join(temp,'bin'),resources=join(temp,'resources'),app=join(temp,'Maviso.app'),home=join(temp,'home');mkdirSync(binDir);mkdirSync(resources);mkdirSync(app);mkdirSync(join(home,'Downloads'),{recursive:true});
  writeFileSync(join(binDir,'python3'),'#!/bin/sh\nif [ "$1" = -u ] && [ "$2" = -m ] && [ "$3" = http.server ];then exec /bin/sleep 60;fi\nexec /usr/bin/python3 "$@"\n');writeFileSync(join(binDir,'curl'),'#!/bin/sh\nexit 0\n');chmodSync(join(binDir,'python3'),0o755);chmodSync(join(binDir,'curl'),0o755);
  const harness=join(temp,'harness');writeFileSync(harness,`#!/bin/sh
out=""
previous=""
for argument in "$@";do
 if [ "$previous" = --output ];then out="$argument";fi
 previous="$argument"
done
[ -n "$out" ] || exit 90
mkdir -p "$out"
case " $* " in
 *" --acceptance-gaps-preflight "*) printf '%s\\n' '{"status":"partial_ui_passed","checks":[{"passed":true}]}' > "$out/results.json";printf '%s\\n' '{}' > "$out/c08-cold-reopen-input.json";exit 0;;
 *" --document-review-preflight "*) printf '%s\\n' '{"status":"document_review_preflight_passed","checks":[{"passed":true}]}' > "$out/results.json";exit 0;;
 *" --shipped-lifecycle-preflight "*) printf '%s\\n' '{"status":"passed","checks":[{"passed":true}]}' > "$out/shipped-lifecycle-results.json";exit 0;;
esac
printf '%s\\n' '{"status":"passed","checks":[{"passed":true}]}' > "$out/results.json"
`);chmodSync(harness,0o755);
  const env={...process.env,HOME:home,PATH:binDir+':'+process.env.PATH,GITHUB_ACTIONS:''},control=join(temp,'out-control');
  const baseline=spawnSync('bash',['scripts/native-final-gates.sh',harness,resources,control,app],{encoding:'utf8',timeout:15000,env});
  assert.equal(baseline.status,0,baseline.stderr);assert.equal(readFileSync(join(control,'gate-summary.json'),'utf8').includes('"status": "passed"'),true);
  const external=join(temp,'external.txt');writeFileSync(external,'KEEP');
  for(const kind of ['log','summary']){
   const out=join(temp,'out-'+kind);mkdirSync(join(out,'logs'),{recursive:true});const link=kind==='log'?join(out,'logs/workspace.log'):join(out,'gate-summary.json');symlinkSync(external,link);
   const result=spawnSync('bash',['scripts/native-final-gates.sh',harness,resources,out,app],{encoding:'utf8',timeout:15000,env});
   assert.notEqual(result.status,0,kind);assert.match(result.stderr,kind==='log'?/Native gate log already exists: workspace/: /Native gate summary already exists\./);assert.equal(readFileSync(external,'utf8'),'KEEP');
  }
 }finally{rmSync(temp,{recursive:true,force:true});}
});
test('native final gates quietly disable CI notifications and fail closed when verification fails',()=>{
 const temp=mkdtempSync(join(tmpdir(),'maviso-final-gate-quiet-'));try{
  const binDir=join(temp,'bin'),resources=join(temp,'resources'),app=join(temp,'Maviso.app'),home=join(temp,'home');mkdirSync(binDir);mkdirSync(resources);mkdirSync(app);mkdirSync(join(home,'Downloads'),{recursive:true});
  const launchctl=join(binDir,'launchctl'),state=join(temp,'service-state'),harnessCalls=join(temp,'harness-calls');
  writeFileSync(state,'1\n');writeFileSync(launchctl,`#!/bin/sh
printf '%s\\n' "$*" >> "$LAUNCHCTL_CALLS"
case "$1" in
 disable) exit "\${DISABLE_STATUS:-0}";;
 print) read -r loaded < "$SERVICE_STATE";[ "$loaded" = 1 ];;
 bootout) if [ "\${BOOTOUT_STATUS:-0}" = 0 ];then printf '0\\n' > "$SERVICE_STATE";fi;exit "\${BOOTOUT_STATUS:-0}";;
 print-disabled) [ "\${INSPECT_STATUS:-0}" = 0 ] || exit "$INSPECT_STATUS";if [ "\${DISABLED_VERIFIED:-1}" = 1 ];then printf '"com.apple.UserNotificationCenterAgent" => disabled\\n';else printf '"com.apple.UserNotificationCenterAgent" => enabled\\n';fi;;
 *) exit 91;;
esac
`);chmodSync(launchctl,0o755);
  writeFileSync(join(binDir,'python3'),'#!/bin/sh\nif [ "$1" = -u ] && [ "$2" = -m ] && [ "$3" = http.server ];then exec /bin/sleep 60;fi\nexec /usr/bin/python3 "$@"\n');writeFileSync(join(binDir,'curl'),'#!/bin/sh\nexit 0\n');writeFileSync(join(binDir,'sleep'),'#!/bin/sh\nexit 0\n');
  const harness=join(temp,'harness');writeFileSync(harness,`#!/bin/sh
printf 'called\\n' >> "$HARNESS_CALLS"
[ "\${HARNESS_MODE:-pass}" = pass ] || exit 31
out=""
previous=""
for argument in "$@";do
 if [ "$previous" = --output ];then out="$argument";fi
 previous="$argument"
done
[ -n "$out" ] || exit 90
mkdir -p "$out"
case " $* " in
 *" --acceptance-gaps-preflight "*) printf '%s\\n' '{"status":"partial_ui_passed","checks":[{"passed":true}]}' > "$out/results.json";printf '%s\\n' '{}' > "$out/c08-cold-reopen-input.json";exit 0;;
 *" --document-review-preflight "*) printf '%s\\n' '{"status":"document_review_preflight_passed","checks":[{"passed":true}]}' > "$out/results.json";exit 0;;
 *" --shipped-lifecycle-preflight "*) printf '%s\\n' '{"status":"passed","checks":[{"passed":true}]}' > "$out/shipped-lifecycle-results.json";exit 0;;
esac
printf '%s\\n' '{"status":"passed","checks":[{"passed":true}]}' > "$out/results.json"
`);for(const name of ['python3','curl','sleep'])chmodSync(join(binDir,name),0o755);chmodSync(harness,0o755);
  let index=0;
  const run=(githubActions,overrides={},mode='pass')=>{
   const currentCalls=join(temp,'calls-'+(++index));const env={...process.env,HOME:home,PATH:binDir+':'+process.env.PATH,GITHUB_ACTIONS:githubActions,LAUNCHCTL_CALLS:currentCalls,SERVICE_STATE:state,HARNESS_CALLS:harnessCalls,HARNESS_MODE:mode,...overrides};
   if(githubActions===undefined)delete env.GITHUB_ACTIONS;
   const result=spawnSync('bash',['scripts/native-final-gates.sh',harness,resources,join(temp,'out-'+index),app],{encoding:'utf8',timeout:15000,env});
   return{result,calls:currentCalls};
  };
  for(const value of [undefined,'','false','TRUE','1','true ']){
   const {result,calls:currentCalls}=run(value,{},'fail');assert.notEqual(result.status,0,String(value));assert(!existsSync(currentCalls),String(value));
  }
  const uid=process.getuid(),service='gui/'+uid+'/com.apple.UserNotificationCenterAgent',success=run('true');assert.equal(success.result.status,0,success.result.stderr);assert.match(success.result.stdout,/CI quiet desktop verified/);assert(existsSync(harnessCalls));
  assert.deepEqual(readFileSync(success.calls,'utf8').trim().split('\n'),['disable user/'+uid+'/com.apple.UserNotificationCenterAgent','print '+service,'bootout '+service,'print '+service,'print-disabled user/'+uid]);
  rmSync(harnessCalls);writeFileSync(state,'1\n');
  for(const [name,overrides,error] of [
   ['disable',{DISABLE_STATUS:'9'},/cannot disable/],
   ['unload',{BOOTOUT_STATUS:'9'},/did not unload/],
   ['state',{DISABLED_VERIFIED:'0'},/is not disabled/],
   ['inspect',{INSPECT_STATUS:'9'},/cannot inspect disabled launch services/]
  ]){
   const {result,calls:currentCalls}=run('true',overrides);assert.notEqual(result.status,0,name);assert.match(result.stderr,error,name);assert(!existsSync(harnessCalls),name);assert(existsSync(currentCalls),name);writeFileSync(state,'1\n');
  }
 }finally{rmSync(temp,{recursive:true,force:true});}
});
test('acceptance cleanup still scans credentials when preference restoration fails',()=>{
 const source=readFileSync('scripts/native-integration-test.sh','utf8'),cleanup=source.slice(source.indexOf('cleanup(){'),source.indexOf('trap cleanup EXIT'));
 assert.match(cleanup,/defaults write com\.apple\.universalaccess reduceTransparency -bool "\$ORIGINAL" 2>\/dev\/null \|\| true/);
 assert.ok(cleanup.indexOf('session-credential-cleanup.txt')<cleanup.indexOf('secret-literal-scan.txt'));
});
test('acceptance literal scanner detects credentials inside OOXML ZIP members by signature',()=>{
 const temp=mkdtempSync(join(tmpdir(),'maviso-ooxml-scan-')),out=join(temp,'evidence'),root=join(temp,'root');mkdirSync(out);mkdirSync(root);try{
  const source=readFileSync('scripts/native-integration-test.sh','utf8'),prefix='MAVISO_MODEL_TEST_KEY="$NATIVE_SECRET" python3 - "$OUT" "$ROOT" <<\'PY\'\n';
  assert(source.includes(prefix));const python=source.split(prefix)[1].split('\nPY\n')[0],secret='public-synthetic-ooxml-secret-sentinel';
  const make=spawnSync('python3',['-c','import pathlib,sys,zipfile\np=pathlib.Path(sys.argv[1])\nwith zipfile.ZipFile(p,"w",zipfile.ZIP_DEFLATED) as z:z.writestr("word/document.xml",sys.argv[2])',join(out,'synthetic.docx'),secret],{encoding:'utf8'});assert.equal(make.status,0,make.stderr);
  const scan=spawnSync('python3',['-c',python,out,root],{encoding:'utf8',env:{...process.env,MAVISO_MODEL_TEST_KEY:secret}});
  assert.notEqual(scan.status,0);assert.equal(readFileSync(join(out,'secret-literal-scan.txt'),'utf8').trim(),'failed; release blocked; matching artifacts removed');assert(!existsSync(join(out,'synthetic.docx')));assert(!scan.stdout.includes(secret));assert(!scan.stderr.includes(secret));
 }finally{rmSync(temp,{recursive:true,force:true})}
});
