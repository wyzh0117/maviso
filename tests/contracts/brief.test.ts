import test from 'node:test';
import assert from 'node:assert/strict';
import {newDocument,validateBrief} from '../../packages/contracts/src/index.ts';
const brief={format:'pptx' as const,audience:'本科生',takeaway:'理解运输链',targetPages:8,requiredBlockIds:[],mustKeep:'',exclude:'不虚构数据',visualDescription:'留白和准确的示意图',contentBalance:'balanced' as const,referenceImageIds:[],aspectRatio:'16:9' as const,pageSize:'A4' as const};
test('generation checks audience, takeaway, finite page bounds and actual must-keep IDs',()=>{
 const doc=newDocument('Input');doc.sections[0].blocks.push({id:'p1',kind:'paragraph',html:'<p>required</p>'});
 assert.doesNotThrow(()=>validateBrief({...brief,requiredBlockIds:['p1']},doc));
 assert.doesNotThrow(()=>validateBrief({...brief,audience:''},doc));
 assert.throws(()=>validateBrief({...brief,takeaway:''},doc),/required/i);
 for(const targetPages of [0,NaN,41])assert.throws(()=>validateBrief({...brief,targetPages},doc),/page/i);
 assert.throws(()=>validateBrief({...brief,requiredBlockIds:['missing']},doc),/block/i);
});
test('brief accepts explicit tone and rejects unsupported values',()=>{
 const doc=newDocument('Input');
 assert.doesNotThrow(()=>validateBrief({...brief,tone:'academic'},doc));
 assert.throws(()=>validateBrief({...brief,tone:'sarcastic' as never},doc),/tone/i);
 assert.doesNotThrow(()=>validateBrief({...brief,tone:undefined},doc));
});
test('brief accepts free visual direction but not invalid color or unavailable image references',()=>{
 const doc=newDocument('Input');
 assert.doesNotThrow(()=>validateBrief({...brief,visualDescription:'',accentColor:undefined},doc));
 assert.throws(()=>validateBrief({...brief,accentColor:'red;execute()'},doc),/color/i);
 assert.throws(()=>validateBrief({...brief,referenceImageIds:['not-adopted']},doc),/image/i);
});
