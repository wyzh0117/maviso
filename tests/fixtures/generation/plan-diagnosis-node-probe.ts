import assert from 'node:assert/strict';
import {planGeneration} from '../../../packages/generation/src/index.ts';
import type {PlanRejectionDiagnosis} from '../../../packages/generation/src/plan-diagnosis.ts';
import {writePlanDiagnosisFile} from '../../../workers/tasks/src/plan-diagnosis-sink.ts';
import {formalEvidenceRequest,formalPlanWithBody} from './formal-evidence.ts';

const [mode,home]=process.argv.slice(2);
assert.ok(home,'the probe requires an existing temporary WorkerHome');
let diagnosis:PlanRejectionDiagnosis|unknown;

if(mode==='ordinary'){
 const body='a'.repeat(599)+'😀'+'tail',plan=formalPlanWithBody(4,body);let captured:PlanRejectionDiagnosis|undefined;
 const adapter={complete:async()=>({text:JSON.stringify(plan),finishReason:'stop',model:'offline-unicode-probe'})};
 try{await planGeneration(formalEvidenceRequest(),adapter,undefined,{onPlanRejected:value=>{captured=value;}});assert.fail('the synthetic plan must be rejected');}
 catch(error){assert.equal((error as {code?:string}).code,'unsupported_body');}
 diagnosis=captured;
}else if(mode==='slim'){
 const raw='a'.repeat(599)+'😀'+'国'.repeat(400000);
 diagnosis={schema:'maviso.formal.plan-rejection.v1',capturedAt:'2026-12-02T00:00:00.000Z',code:'unsupported_body',requestId:'unicode-slim-probe',firstFailure:{pageId:'page',pageIndex:0,itemIndex:0,raw,normalized:raw,rawTruncated:false,normalizedTruncated:false},allFailures:[],limitations:[]};
}else throw new Error('Unknown offline diagnosis probe mode');

assert.ok(diagnosis,'the actual Node diagnosis path must produce a document');
assert.equal(writePlanDiagnosisFile(home,diagnosis),true,'the actual sink must write the probe document');
