import test from 'node:test';
import assert from 'node:assert/strict';
import {newDocument} from '../../packages/contracts/src/index.ts';
import {CheckpointQueue} from '../../apps/workspace/src/checkpoint-queue.ts';
test('close flush waits for inflight recovery and persists latest active draft next',async()=>{
 let release!:()=>void;const blocker=new Promise<void>(r=>release=r),versions:number[]=[];
 const queue=new CheckpointQueue(async value=>{versions.push(value.snapshot.version);if(value.snapshot.version===1)await blocker});
 const old=newDocument('Draft');old.version=1;queue.enqueue({documentRef:'doc',snapshot:old});const first=queue.flush();
 const latest=structuredClone(old);latest.version=2;latest.title='last keystroke';queue.enqueue({documentRef:'doc',snapshot:latest});const close=queue.flush();
 let closed=false;void close.then(()=>{closed=true});await Promise.resolve();assert.equal(closed,false);release();await Promise.all([first,close]);assert.deepEqual(versions,[1,2]);
});
test('recovery failure rejects close and retains latest pending snapshot for explicit retry',async()=>{
 let fail=true;const titles:string[]=[];const queue=new CheckpointQueue(async value=>{if(fail)throw new Error('disk full');titles.push(value.snapshot.title)});
 const snapshot=newDocument('unsaved');queue.enqueue({documentRef:'doc',snapshot});await assert.rejects(queue.flush(),/disk full/);fail=false;await queue.flush();assert.deepEqual(titles,['unsaved']);
});
