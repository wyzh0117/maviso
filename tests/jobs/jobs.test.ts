import test from 'node:test';import assert from 'node:assert/strict';
import {JobManager} from '../../workers/tasks/src/jobs.ts';
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
test('job state comes from actual work and duplicate active key starts only one operation',async()=>{
 const events:any[]=[];let release!:()=>void,calls=0;
 const manager=new JobManager(e=>events.push(e));
 const work=async(ctx:any)=>{calls++;ctx.stage('parsing',{completed:1,total:2,unit:'parts'});await new Promise<void>(r=>release=r);return {title:'Read'};};
 const a=manager.start('import',work,{key:'same',inputVersion:3});const b=manager.start('import',work,{key:'same',inputVersion:3});
 assert.equal(a.jobId,b.jobId);assert.equal(a.status,'queued');await tick();assert.equal(calls,1);assert.equal(manager.get(a.jobId).stage,'parsing');
 release();const result=await manager.wait(a.jobId);assert.deepEqual(result,{title:'Read'});assert.equal(manager.get(a.jobId).status,'succeeded');assert.equal(manager.get(a.jobId).inputVersion,3);assert.ok(events.length>=3);
});
test('cancellation before start sends no work and cancellation during work rejects and ignores late success',async()=>{
 const manager=new JobManager();let calls=0;const before=manager.start('chat',async()=>{calls++;return 'bad';});manager.cancel(before.jobId);
 await assert.rejects(manager.wait(before.jobId),/cancel/i);await tick();assert.equal(calls,0);
 let finish!:(v:string)=>void;const during=manager.start('generate',async()=>new Promise<string>(r=>finish=r));await tick();manager.cancel(during.jobId);
 await assert.rejects(manager.wait(during.jobId),/cancel/i);finish('late');await tick();assert.equal(manager.get(during.jobId).status,'cancelled');assert.equal(manager.get(during.jobId).result,undefined);
});
test('frontend observers cannot mutate job state and raw error body never leaks',async()=>{
 const manager=new JobManager(e=>{if(e.type==='job.updated')e.payload.status='succeeded';});
 const j=manager.start('chat',async()=>{throw Object.assign(new Error('key-secret-value /private/user/file'),{code:'authentication'});});
 await assert.rejects(manager.wait(j.jobId));const r=manager.get(j.jobId);assert.equal(r.status,'failed');assert.equal(r.error?.code,'authentication');assert.doesNotMatch(JSON.stringify(r),/key-secret|private\/user/);
 r.status='queued';assert.equal(manager.get(j.jobId).status,'failed');
});
test('progress rejects fabricated fractions and streamed text follows running job only',async()=>{
 const events:any[]=[];const manager=new JobManager(e=>events.push(e));
 const j=manager.start('chat',async ctx=>{assert.throws(()=>ctx.stage('bad',{completed:3,total:2,unit:'parts'}),/progress/i);ctx.delta('hello');return 'done';});
 await manager.wait(j.jobId);assert.equal(events.filter(e=>e.type==='job.delta')[0].payload.text,'hello');
});
test('provider rejection keeps only safe HTTP classification and cannot be confused with local budget or transport failure',async()=>{
 const manager=new JobManager();
 const cases=[
  {input:{code:'invalid_request',status:400},code:'invalid_request',httpStatus:400},
  {input:{code:'not_found',status:404},code:'not_found',httpStatus:404},
  {input:{code:'acceptance_budget'},code:'acceptance_budget',httpStatus:undefined},
  {input:{code:'network'},code:'network',httpStatus:undefined},
  {input:{code:'network',status:400},code:'network',httpStatus:undefined},
  {input:{code:'invalid_request',status:'400'},code:'invalid_request',httpStatus:undefined}
 ];
 for(const sample of cases){const job=manager.start('chat',async()=>{throw Object.assign(new Error('DO_NOT_LOG synthetic provider body/key/path'),sample.input)});await assert.rejects(manager.wait(job.jobId));const result=manager.get(job.jobId);assert.equal(result.error?.code,sample.code);assert.equal((result.error as any)?.httpStatus,sample.httpStatus);assert.doesNotMatch(JSON.stringify(result),/DO_NOT_LOG|provider body/);}
});
