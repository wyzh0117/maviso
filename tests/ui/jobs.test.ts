import test from 'node:test';import assert from 'node:assert/strict';
import { TaskSlots,acceptJobUpdate } from '../../apps/workspace/src/jobs.ts';
import type { JobRecord } from '../../packages/contracts/src/index.ts';
const job=(status:JobRecord['status']):JobRecord=>({jobId:'1',status,kind:'chat',stage:'request',createdAt:'2026-10-27',updatedAt:'2026-10-27'});
test('a task slot prevents duplicate start until actual terminal evidence',()=>{const slots=new TaskSlots();assert.equal(slots.reserve('chat'),true);assert.equal(slots.reserve('chat'),false);slots.bind('chat','1');assert.equal(slots.reserve('chat'),false);slots.finish(job('running'));assert.equal(slots.reserve('chat'),false);slots.finish(job('failed'));assert.equal(slots.reserve('chat'),true);slots.release('chat');assert.equal(slots.reserve('chat'),true)});
test('late progress and duplicate terminal updates do not re-complete a job',()=>{assert.equal(acceptJobUpdate(job('succeeded'),job('running')),false);assert.equal(acceptJobUpdate(job('succeeded'),job('succeeded')),false);assert.equal(acceptJobUpdate(undefined,job('succeeded')),true);assert.equal(acceptJobUpdate(job('running'),job('cancelled')),true)});
