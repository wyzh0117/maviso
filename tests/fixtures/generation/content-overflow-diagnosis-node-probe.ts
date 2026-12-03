import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {renderGeneration} from '../../../packages/generation/src/index.ts';
import type {ContentOverflowDiagnosis} from '../../../packages/generation/src/content-overflow-diagnosis.ts';
import {writeContentOverflowDiagnosisFile} from '../../../workers/tasks/src/content-overflow-diagnosis-sink.ts';
import {samplePlan,sampleRequest} from './sample.ts';
const [mode,home]=process.argv.slice(2);assert.ok(home&&['ordinary','slim'].includes(mode));const root=await mkdtemp(join(tmpdir(),'maviso-overflow-node-probe-'));
try{
 const text='a'.repeat(233)+'👨‍👩‍👧‍👦'+'e\u0301'+'国'.repeat(1000),request=sampleRequest(),plan=samplePlan();request.brief.targetPages=1;request.brief.requiredBlockIds=[];request.snapshot.sections[0].blocks[0].html='<p>'+text+'</p>';plan.pages=[{...plan.pages[0],id:'page-0',title:'Unicode',body:[text],blockIds:[],sourceIds:[],mediaIds:[]}];
 let captured:ContentOverflowDiagnosis|undefined;await assert.rejects(renderGeneration(request,plan,{documentRoot:root,outputDir:'output',onContentOverflow:value=>{captured=value;}}),{code:'content_overflow'});assert.ok(captured);
 if(mode==='slim'){const huge=captured as any;huge.firstFailure.text.window='a'.repeat(233)+'👨‍👩‍👧‍👦'+'国'.repeat(400000);huge.discardedPadding='x'.repeat(262144);}
 assert.equal(writeContentOverflowDiagnosisFile(home,captured),true);
}finally{await rm(root,{recursive:true,force:true});}
