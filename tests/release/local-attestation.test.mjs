import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {sourceApplicationBuild,validateLocalEvidence} from '../../scripts/local-release-attestation.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
test('candidate build number comes from the native build source',async()=>{
 assert.equal(sourceApplicationBuild('APP_VERSION=0.1.3\nAPP_BUILD=27\n'),'27');
 assert.throws(()=>sourceApplicationBuild('APP_BUILD=0\n'),/Expected one positive APP_BUILD/);
 assert.throws(()=>sourceApplicationBuild('APP_BUILD=2\nAPP_BUILD=3\n'),/Expected one positive APP_BUILD/);
});
const crc32=bytes=>{let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return(crc^0xffffffff)>>>0;};
function png(color){
 const chunk=(type,data)=>{const name=Buffer.from(type),length=Buffer.alloc(4),checksum=Buffer.alloc(4);length.writeUInt32BE(data.length);checksum.writeUInt32BE(crc32(Buffer.concat([name,data])));return Buffer.concat([length,name,data,checksum]);};
 const header=Buffer.alloc(13);header.writeUInt32BE(1,0);header.writeUInt32BE(1,4);header[8]=8;header[9]=6;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.from([0,color,40,80,255]))),chunk('IEND',Buffer.alloc(0))]);
}
async function fixture(){
 const root=await mkdtemp(path.join(tmpdir(),'maviso-attestation-')),receipts=[],screenshots=[],candidate={sourceCommit:'a'.repeat(40),productionInputFingerprint:'b'.repeat(64),version:{shortVersion:'0.1.3',build:'3'}};
 const addJson=async(id,value,claim)=>{const bytes=Buffer.from(JSON.stringify(value)+'\n'),relative=`${id}.json`;await writeFile(path.join(root,relative),bytes);receipts.push({id,kind:'json',path:relative,sha256:hash(bytes),claim,assertions:[{pointer:'/proofType',equals:value.proofType},{pointer:'/candidate/sourceCommit',equals:candidate.sourceCommit}]});};
 const json={passed:true,status:'passed',dispatches:1,run:{id:77,branch:'main'},checks:[{name:'native UI',passed:true}],screenshots:['one','two','three','four','five']},jsonBytes=Buffer.from(JSON.stringify(json)+'\n');await writeFile(path.join(root,'receipt.json'),jsonBytes);
 receipts.push({id:'dispatch',kind:'json',path:'receipt.json',sha256:hash(jsonBytes),claim:'One real dispatch and its recorded native profile were checked.',assertions:[{pointer:'/dispatches',equals:1},{pointer:'/run/branch',equals:'main'}]});
 const criteria=[];for(let i=1;i<=26;i++){const id=`A${String(i).padStart(2,'0')}`,rawId=`raw-${id.toLowerCase()}`,raw=Buffer.from(`candidate-bound proof material for ${id}`),rawPath=`${rawId}.bin`;await writeFile(path.join(root,rawPath),raw);receipts.push({id:rawId,kind:'file',path:rawPath,sha256:hash(raw),claim:`Digest-bound source material for acceptance item ${id}.`});const proofId=`proof-${id.toLowerCase()}`;await addJson(proofId,{proofType:'criterion',criterionId:id,result:'passed',candidate,sourceEvidenceSha256:hash(raw)},`Candidate-bound result and source digest for ${id}.`);criteria.push({id,status:'passed',summary:`Candidate-specific evidence was reviewed for ${id} and linked to its source digest.`,evidence:[proofId,rawId]});}
 for(let i=0;i<5;i++){const bytes=png(20+i),imagePath=`screen-${i}.png`;await writeFile(path.join(root,imagePath),bytes);const imageId=`image-${i}`,imageSha=hash(bytes);receipts.push({id:imageId,kind:'png',path:imagePath,sha256:imageSha,claim:'Captured native screenshot bytes for a representative acceptance state.'});const review={screenshotSha256:imageSha,candidate,review:{outcome:'accepted',summary:'Manually inspected the actual captured UI state and readable content.'}},reviewBytes=Buffer.from(JSON.stringify(review)+'\n'),reviewPath=`review-${i}.json`;await writeFile(path.join(root,reviewPath),reviewBytes);const reviewId=`review-${i}`;receipts.push({id:reviewId,kind:'json',path:reviewPath,sha256:hash(reviewBytes),claim:'Human review receipt is bound to this exact screenshot digest.',assertions:[{pointer:'/screenshotSha256',equals:imageSha},{pointer:'/review/outcome',equals:'accepted'}]});screenshots.push({id:`shot-${i}`,imageReceiptId:imageId,reviewReceiptId:reviewId});}
 const commandSha256='c'.repeat(64),stdoutSha256='d'.repeat(64),bundleA='e'.repeat(64),bundleB='f'.repeat(64),dataSha256='1'.repeat(64),common={candidate};
 await addJson('proof-regression',{...common,proofType:'regression',sourceCommit:candidate.sourceCommit,runId:'node-run-441',exitCode:0,testsDiscovered:441,failures:0,commandSha256,stdoutSha256},'Candidate-bound completed regression output with run identity and log digest.');
 await addJson('proof-success',{...common,proofType:'successful-upgrade',fromVersion:'0.1.2',toVersion:'0.1.3',previousBundleSha256:bundleA,installedBundleSha256:bundleB,exitCode:0},'Candidate-bound successful old-to-new client update receipt.');
 await addJson('proof-data',{...common,proofType:'data-preserved',fromVersion:'0.1.2',toVersion:'0.1.3',beforeDataSha256:dataSha256,afterDataSha256:dataSha256},'Candidate-bound before/after data digest for successful update.');
 await addJson('proof-failed',{...common,proofType:'failed-update',attemptedPackageSha256:'2'.repeat(64),result:'rejected',installedBeforeSha256:bundleA,installedAfterSha256:bundleA},'Candidate-bound rejected update retained the exact installed bundle.');
 await addJson('proof-rollback',{...common,proofType:'rollback',fromVersion:'0.1.3',restoredVersion:'0.1.2',previousBundleSha256:bundleA,restoredBundleSha256:bundleA,exitCode:0},'Candidate-bound rollback restored the previous bundle digest.');
 await addJson('proof-license',{...common,proofType:'license-source',conclusion:'verified-source-and-license',sourceManifestSha256:'3'.repeat(64),noticesSha256:'4'.repeat(64),reviewedComponentCount:37},'Candidate-bound source and notice review conclusion with digests.');
 const evidence={receipts,screenshots,criteria,regression:{status:'passed',summary:'The clean regression run completed with no failures and candidate-bound logs.',candidate,evidence:['proof-regression']},update:{successfulUpgrade:{status:'passed',summary:'The target candidate installed over a prior client version.',evidence:['proof-success']},dataPreserved:{status:'passed',summary:'The prior user data digest is identical after successful upgrade.',evidence:['proof-data']},failedUpdate:{status:'passed',summary:'The rejected update retained the exact installed bundle.',evidence:['proof-failed']},rollback:{status:'passed',summary:'The rollback restored the prior bundle digest and version.',evidence:['proof-rollback']}},licenseSource:{status:'passed',conclusion:'verified-source-and-license',evidence:['proof-license']}};
 return{root,packet:{schemaVersion:1,candidate,evidence}};
}

test('local evidence packet binds all 26 criteria, receipt digests, and screenshot review digests',async()=>{
 const f=await fixture();try{assert.deepEqual(await validateLocalEvidence(f.packet,f.root),{receiptCount:69,screenshotCount:5,criterionCount:26});}finally{await rm(f.root,{recursive:true,force:true});}
});
test('a generic passed flag cannot replace concrete receipt assertions',async()=>{
 const f=await fixture();try{const receipt=f.packet.evidence.receipts[0];receipt.assertions=[{pointer:'/passed',equals:true},{pointer:'/status',equals:'passed'}];await assert.rejects(validateLocalEvidence(f.packet,f.root),/generic pass flag is not evidence/);}finally{await rm(f.root,{recursive:true,force:true});}
});
test('an A01–A26 pass without its own linked evidence fails closed',async()=>{
 const f=await fixture();try{f.packet.evidence.criteria[0].evidence=[];await assert.rejects(validateLocalEvidence(f.packet,f.root),/Criterion has no linked evidence/);}finally{await rm(f.root,{recursive:true,force:true});}
});
test('an unverified A01–A26 item blocks local release acceptance',async()=>{
 const f=await fixture();try{f.packet.evidence.criteria[0].status='unverified';await assert.rejects(validateLocalEvidence(f.packet,f.root),/A01 is not verified/);}finally{await rm(f.root,{recursive:true,force:true});}
});
test('a failed-update result cannot stand in for successful update and data preservation',async()=>{
 const f=await fixture();try{delete f.packet.evidence.update.successfulUpgrade;await assert.rejects(validateLocalEvidence(f.packet,f.root),/Successful client update is not verified/);}finally{await rm(f.root,{recursive:true,force:true});}
});
test('data-preservation proof must compare identical before and after digests',async()=>{
 const f=await fixture();try{const proof=f.packet.evidence.receipts.find(x=>x.id==='proof-data'),parsed=JSON.parse(await readFile(path.join(f.root,proof.path),'utf8'));parsed.afterDataSha256='5'.repeat(64);const bytes=Buffer.from(JSON.stringify(parsed)+'\n');await writeFile(path.join(f.root,proof.path),bytes);proof.sha256=hash(bytes);await assert.rejects(validateLocalEvidence(f.packet,f.root),/Update data preservation lacks candidate-bound data-preserved evidence/);}finally{await rm(f.root,{recursive:true,force:true});}
});
test('tampered screenshot bytes or a review for different bytes fail closed',async()=>{
 const f=await fixture();try{const image=f.packet.evidence.receipts.find(x=>x.kind==='png');image.sha256='0'.repeat(64);await assert.rejects(validateLocalEvidence(f.packet,f.root),/SHA-256 mismatch/);}finally{await rm(f.root,{recursive:true,force:true});}
});
