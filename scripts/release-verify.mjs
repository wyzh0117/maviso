// A fail-closed release gate: no network calls, no credentials, no release mutation.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
export function verifyReleaseEvidence(input){
 const {manifest:m,run:r,results:e,literalScan,keychainCleanup,actualArchiveSHA256}=input;
 assert(m && /^v\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(m.tag),'Invalid immutable release version');
 assert(/^[a-f0-9]{40}$/.test(m.sourceCommit),'Release requires an exact source commit');
 assert(Number.isSafeInteger(m.acceptanceRunId)&&m.acceptanceRunId>0,'Invalid acceptance run');
 assert(/^[a-f0-9]{64}$/.test(m.archiveSHA256),'Release requires expected archive SHA-256');
 assert(r?.id===m.acceptanceRunId&&r.status==='completed'&&r.conclusion==='success','Acceptance workflow did not complete successfully');
 assert(r.repository?.id===1435368889&&r.repository.full_name==='wyzh0117/maviso'&&r.repository.private===true,'Unexpected repository or visibility');
 assert(r.head_sha===m.sourceCommit&&r.head_branch==='native-proof'&&r.path==='.github/workflows/application.yml'&&['push','workflow_dispatch'].includes(r.event),'Artifact is not the trusted full application acceptance run');
 assert(e?.status==='passed'&&Array.isArray(e.checks)&&e.checks.length>0&&e.checks.every(x=>x.passed===true),'Native acceptance checks failed');
 assert(Array.isArray(e.screenshots)&&e.screenshots.length>=5,'Actual native UI evidence missing');
 assert(e.liveModelGate?.status==='passed'&&e.liveModelGate.maximum===16,'Bounded real model acceptance missing');
 const http=e.liveModelGate.http;
 assert(Array.isArray(http)&&http.length>0&&http.length<=16&&http.every((x,i)=>x.count===i+1&&x.maximum===16&&['GET','POST'].includes(x.method)&&['/models','/v1/models','/chat/completions','/v1/chat/completions','/v1/tools/search','/v1/tools/fetch'].includes(x.path)),'Invalid bounded official API accounting');
 assert(literalScan.trim()==='passed','Credential literal scan did not pass');
 assert(keychainCleanup.trim()==='true','Temporary native Keychain cleanup unverified');
 assert(actualArchiveSHA256===m.archiveSHA256,'Download archive differs from approved acceptance bytes');
 return {tag:m.tag,sourceCommit:m.sourceCommit,acceptanceRunId:m.acceptanceRunId,archiveSHA256:m.archiveSHA256};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  assert(process.argv.length===5,'Usage: release-verify.mjs manifest.json run.json downloaded-artifact-directory');
  const directory=resolve(process.argv[4]),evidence=join(directory,'artifacts/native-integration');
  const json=async p=>JSON.parse(await readFile(p,'utf8'));
  const hash=createHash('sha256');for await(const chunk of createReadStream(join(directory,'dist/Maviso-macos26-arm64.zip')))hash.update(chunk);
  const result=verifyReleaseEvidence({manifest:await json(process.argv[2]),run:await json(process.argv[3]),results:await json(join(evidence,'results.json')),literalScan:await readFile(join(evidence,'secret-literal-scan.txt'),'utf8'),keychainCleanup:await readFile(join(evidence,'keychain-cleanup.txt'),'utf8'),actualArchiveSHA256:hash.digest('hex')});
  console.log(JSON.stringify(result));
 }catch(error){console.error('Release verification failed:',error.message);process.exitCode=1;}
}
