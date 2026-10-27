import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyReleaseEvidence} from '../../scripts/release-verify.mjs';
const sha='a'.repeat(40),digest='b'.repeat(64);
function fixture(){return {manifest:{tag:'v0.1.0',sourceCommit:sha,acceptanceRunId:123,archiveSHA256:digest},run:{id:123,status:'completed',conclusion:'success',head_sha:sha,head_branch:'native-proof',path:'.github/workflows/application.yml',event:'push',repository:{id:1435368889,full_name:'wyzh0117/maviso',private:true}},results:{status:'passed',checks:[{name:'native UI',passed:true}],screenshots:['1','2','3','4','5'],liveModelGate:{status:'passed',maximum:16,http:[{count:1,maximum:16,method:'POST',path:'/chat/completions'}]}},literalScan:'passed',keychainCleanup:'true',actualArchiveSHA256:digest};}
type Evidence=ReturnType<typeof fixture>;
test('releases only exact tested private-repo commit and scanned live acceptance archive',()=>{
 assert.deepEqual(verifyReleaseEvidence(fixture()),{tag:'v0.1.0',sourceCommit:sha,acceptanceRunId:123,archiveSHA256:digest});
});
test('rejects missing live acceptance, failed checks, leaked archive and undeleted key',()=>{
 for(const change of [(x:Evidence)=>x.results.liveModelGate.status='not_requested',(x:Evidence)=>x.results.checks[0].passed=false,(x:Evidence)=>x.literalScan='failed',(x:Evidence)=>x.keychainCleanup='false',(x:Evidence)=>x.actualArchiveSHA256='c'.repeat(64),(x:Evidence)=>x.results.screenshots=[],(x:Evidence)=>x.results.liveModelGate.http=[{count:17,maximum:16,method:'POST',path:'/chat/completions'}]]){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f));}
});
test('rejects foreign/untrusted workflow, mismatched run or mutable tag inputs',()=>{
 for(const change of [(x:Evidence)=>x.run.repository.private=false,(x:Evidence)=>x.run.repository.id=1,(x:Evidence)=>x.run.event='pull_request',(x:Evidence)=>x.run.path='.github/workflows/native.yml',(x:Evidence)=>x.run.head_sha='d'.repeat(40),(x:Evidence)=>x.run.id=124,(x:Evidence)=>x.run.conclusion='failure',(x:Evidence)=>x.manifest.tag='../main',(x:Evidence)=>x.manifest.sourceCommit='main']){const f=fixture();change(f);assert.throws(()=>verifyReleaseEvidence(f));}
});

test('release workflow retains verified source addendum beside exact tested binary before publishing',async()=>{
 const {readFile}=await import('node:fs/promises');
 const workflow=await readFile(new URL('../../.github/workflows/release.yml',import.meta.url),'utf8');
 assert(workflow.includes('bash scripts/release-runtime-sources.sh --addendum-only release-download'));
 const publish=workflow.split('gh release create')[1];
 assert(publish.includes('release-download/maviso-runtime-source-addendum.tar.gz'));
 assert(workflow.includes('sha256sum Maviso-macos26-arm64.zip libreoffice-26.8.1.1.tar.xz maviso-runtime-source-addendum.tar.gz native-acceptance.json > SHA256SUMS'));
 assert(workflow.indexOf('--addendum-only')<workflow.indexOf('gh release create'));
});

test('native live credentials follow a successful complete secret-free UI baseline',async()=>{
 const {readFile}=await import('node:fs/promises');const workflow=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const gate=workflow.indexOf('Complete bundled UI baseline without live credentials');
 const live=workflow.indexOf('MAVISO_DEEPSEEK_TEST_KEY:');
 assert(gate>0&&gate<live);const baseline=workflow.slice(gate,live);
 assert(baseline.includes("NATIVE_LIVE_REQUIRED: '0'"));assert(baseline.includes('artifacts/native-baseline'));
 assert(baseline.includes('bash scripts/native-integration-test.sh --run-only'));
 assert(!baseline.includes('continue-on-error: true'));
});

test('public media acceptance separates honest unverified fallback from complete-media success before secrets',async()=>{
 const {readFile}=await import('node:fs/promises');const workflow=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const gate=workflow.indexOf('Exercise one public CC0 clip through the packaged worker');
 assert(gate>0&&gate<workflow.indexOf('MAVISO_DEEPSEEK_TEST_KEY:'));
 assert(workflow.includes('public-video-smoke.mjs "$APP" "$OUT"'));
 assert(workflow.includes("r.actualPublicTransfer!==true||r.actualDecode!==true"));
 assert(workflow.includes("r.status!=='unverified'||r.sourceCompletenessVerified!==false||r.honestFallback!==true"));
 assert(!workflow.includes('public-video-smoke.mjs "$APP" "$OUT" || true'));
});

test('failure-only candidate retention is short-lived, scanned and cleaned, never eligible for release',async()=>{
 const {readFile}=await import('node:fs/promises');
 const workflow=await readFile(new URL('../../.github/workflows/application.yml',import.meta.url),'utf8');
 const release=await readFile(new URL('../../.github/workflows/release.yml',import.meta.url),'utf8');
 assert(workflow.includes("steps.native_acceptance.outcome == 'failure' && steps.evidence_safety.outputs.candidate == 'true'"));
 const candidate=workflow.slice(workflow.indexOf('name: Retain scan-clean unverified candidate only after failed live acceptance'),workflow.indexOf('name: Upload verified runnable app archive'));
 assert(candidate.includes('name: maviso-unverified-candidate'));
 assert(candidate.includes('retention-days: 1'));
 assert(candidate.includes('dist/Maviso-macos26-arm64.zip'));
 assert(!candidate.includes('path: artifacts/'));
 assert(workflow.includes('node scripts/candidate-safety.mjs "$GITHUB_OUTPUT"'));
 const guard=await readFile(new URL('../../scripts/candidate-safety.mjs',import.meta.url),'utf8');
 assert(guard.includes("private-test-session"));assert(guard.includes("keychain-cleanup.txt"));
 assert(release.includes('--name maviso-macos26-arm64-verified'));
 assert(!release.includes('--name maviso-unverified-candidate'));
 const failed=fixture();failed.run.conclusion='failure';failed.results.liveModelGate.status='failed';
 assert.throws(()=>verifyReleaseEvidence(failed),/did not complete successfully/);
});
