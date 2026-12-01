import test from 'node:test';
import assert from 'node:assert/strict';
import {newDocument,briefProblem,validateBrief} from '../../packages/contracts/src/index.ts';

const brief={format:'pptx' as const,audience:'本科生',takeaway:'理解运输链',targetPages:8,requiredBlockIds:[],mustKeep:'',exclude:'',visualDescription:'',contentBalance:'balanced' as const,referenceImageIds:[],aspectRatio:'16:9' as const,pageSize:'A4' as const};
const escape=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

test('the shared readiness check accepts a complete brief and rejects whitespace-only takeaways',()=>{
 assert.equal(briefProblem(brief),undefined);
 assert.match(String(briefProblem({...brief,takeaway:''})),/required/i);
 assert.match(String(briefProblem({...brief,takeaway:'   \n\t '})),/required/i);
});

test('the shared readiness check accepts only integer page counts between 1 and 40',()=>{
 for(const targetPages of [0,-1,41,8.5,NaN,Infinity] as number[])assert.match(String(briefProblem({...brief,targetPages})),/page/i,'pages '+String(targetPages));
 for(const targetPages of [1,40])assert.equal(briefProblem({...brief,targetPages}),undefined);
});

test('the shared readiness check accepts only a six-digit hex accent colour when one is set',()=>{
 for(const accentColor of ['#12345','#1234567','#12345g','red','red;execute()'])assert.match(String(briefProblem({...brief,accentColor})),/color/i,'accent '+accentColor);
 for(const accentColor of [undefined,'','#5e6ad2','#A1B2C3'])assert.equal(briefProblem({...brief,accentColor}),undefined,'accent '+String(accentColor));
});

test('the shared readiness check accepts only a 1-240 minute duration for a timed deck',()=>{
 for(const durationMinutes of [0,-1,241,NaN,Infinity] as number[])assert.match(String(briefProblem({...brief,durationMinutes})),/duration/i,'duration '+String(durationMinutes));
 for(const durationMinutes of [undefined,0.5,1,240])assert.equal(briefProblem({...brief,durationMinutes}),undefined,'duration '+String(durationMinutes));
});

test('the shared readiness check never disagrees with the contract the worker enforces',()=>{
 const doc=newDocument('Input');
 const drafts=[
  {takeaway:''},
  {takeaway:'   '},
  {targetPages:0},
  {targetPages:41},
  {targetPages:8.5},
  {targetPages:NaN},
  {accentColor:'red;execute()'},
  {accentColor:'#12345'},
  {durationMinutes:0},
  {durationMinutes:241},
  {format:'key' as never},
  {tone:'sarcastic' as never},
 ] as const;
 for(const draft of drafts){
  const problem=briefProblem({...brief,...draft});
  assert.ok(problem,'shared check reports '+JSON.stringify(draft));
  assert.throws(()=>validateBrief({...brief,...draft},doc),new RegExp(escape(problem)),'contract rejects '+JSON.stringify(draft)+' with the same reason');
 }
 assert.doesNotThrow(()=>validateBrief(brief,doc));
});
