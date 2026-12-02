import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePlan,planGeneration,generate} from '../../packages/generation/src/index.ts';
import {diagnoseUnsupportedBody,type PlanRejectionDiagnosis} from '../../packages/generation/src/plan-diagnosis.ts';
import {formalEvidenceRequest,formalEvidencePlan,formalPlanWithBody,FORMAL_DECODED_WEB_TITLE,FORMAL_ENTITY_WEB_TITLE,FORMAL_RAW_HTML_WEB_TITLE,FORMAL_PARAPHRASE,FORMAL_QUOTE,FORMAL_TABLE_TEXT} from '../fixtures/generation/formal-evidence.ts';

const FORBIDDEN_KEYS=/^(?:messages?|headers?|authorization|api[-_]?key|credential|credentials|connection|connectionId|baseURL|baseUrl|secret)$/i;

function failingAdapter(plan:unknown){
 let calls=0;
 return {calls:()=>calls,adapter:{complete:async()=>{calls++;return {text:JSON.stringify(plan),finishReason:'stop',model:'synthetic-plan'};}}};
}

async function rejectWith(plan:unknown,onPlanRejected?:(diagnosis:PlanRejectionDiagnosis)=>void){
 const request=formalEvidenceRequest(),fake=failingAdapter(plan);
 try{await planGeneration(request,fake.adapter,undefined,onPlanRejected?{onPlanRejected}:{});assert.fail('the plan must be rejected');}
 catch(error){return {error:error as Error&{code?:string},calls:fake.calls()};}
}

function collectForbiddenKeys(value:unknown,path:string,found:string[]):void{
 if(Array.isArray(value)){value.forEach((entry,index)=>collectForbiddenKeys(entry,path+'['+index+']',found));return;}
 if(!value||typeof value!=='object')return;
 for(const [key,child] of Object.entries(value as Record<string,unknown>)){if(FORBIDDEN_KEYS.test(key))found.push(path?path+'.'+key:key);collectForbiddenKeys(child,path?path+'.'+key:key,found);}
}

function assertWellFormedStrings(value:unknown):void{
 if(typeof value==='string'){
  for(let index=0;index<value.length;index++){
   const code=value.charCodeAt(index);
   if(code>=0xD800&&code<=0xDBFF){assert.ok(index+1<value.length&&value.charCodeAt(index+1)>=0xDC00&&value.charCodeAt(index+1)<=0xDFFF,'high surrogate must have its pair');index++;}
   else assert.ok(code<0xDC00||code>0xDFFF,'low surrogate must follow its pair');
  }
  return;
 }
 if(Array.isArray(value)){value.forEach(assertWellFormedStrings);return;}
 if(value&&typeof value==='object')for(const [key,child] of Object.entries(value)){assertWellFormedStrings(key);assertWellFormedStrings(child);}
}

function diagnoseRaw(raw:string,evidence='adopted evidence'):PlanRejectionDiagnosis{
 const request=formalEvidenceRequest();
 const plan={title:'Synthetic',pages:[{id:'page',title:'Page',body:[raw],blockIds:[],mediaIds:[]} ]};
 return diagnoseUnsupportedBody(plan,request,{evidence:[{kind:'source',id:'evidence',field:'text',text:evidence}],adoptedUrls:new Set(),supportedNumbers:new Set(),normalize:value=>value.normalize('NFKC'),numbersIn:()=>[],now:()=>new Date('2026-12-02T00:00:00Z')});
}

test('near-exact entity, raw HTML and paraphrase are rejected while decoded text and normalization pass',()=>{
 const request=formalEvidenceRequest();
 assert.doesNotThrow(()=>validatePlan(formalEvidencePlan(),request),'the decoded near-exact baseline must pass');
 for(const [label,body] of [['entity',FORMAL_ENTITY_WEB_TITLE],['raw HTML',FORMAL_RAW_HTML_WEB_TITLE],['paraphrase',FORMAL_PARAPHRASE]] as const){
  assert.throws(()=>validatePlan(formalPlanWithBody(4,body),request),(error:any)=>{assert.equal(error.code,'unsupported_body',label);return true;},label);
 }
 const normalized='  '+FORMAL_DECODED_WEB_TITLE.replace('EXAMPLE','ＥＸＡＭＰＬＥ').replace(' - ','\u00A0-\u3000')+'\n';
 assert.doesNotThrow(()=>validatePlan(formalPlanWithBody(4,normalized),request),'NFKC and whitespace normalization must keep the decoded text accepted');
});

test('formal diagnosis records the entity mismatch without changing code, message or request count',async()=>{
 const plan=formalPlanWithBody(4,FORMAL_ENTITY_WEB_TITLE);
 let diagnosis:PlanRejectionDiagnosis|undefined;
 const withCallback=await rejectWith(plan,value=>{diagnosis=value;});
 const withoutCallback=await rejectWith(plan);
 assert.equal(withCallback.error.code,'unsupported_body');
 assert.equal(withCallback.error.message,withoutCallback.error.message,'the callback must not alter the original message');
 assert.equal(withCallback.calls,1,'diagnosis collection must not retry or dispatch another model request');
 assert.equal(withoutCallback.calls,1);
 assert.ok(diagnosis,'the callback must receive a diagnosis');
 const first=diagnosis.firstFailure;
 assert.equal(diagnosis.schema,'maviso.formal.plan-rejection.v1');
 assert.equal(diagnosis.code,'unsupported_body');
 assert.equal(diagnosis.requestId,'plan-diagnosis-fixture');
 assert.equal(diagnosis.inputVersion,17);
 assert.equal(diagnosis.format,'pptx');
 assert.equal(diagnosis.targetPages,6);
 assert.equal(diagnosis.pageCount,6);
 assert.equal(first.pageId,'page-decoded');
 assert.equal(first.pageIndex,4);
 assert.equal(first.itemIndex,0);
 assert.equal(first.raw,FORMAL_ENTITY_WEB_TITLE);
 assert.equal(first.normalized,FORMAL_ENTITY_WEB_TITLE);
 assert.equal(first.nfkcChanged,false);
 assert.equal(first.whitespaceChanged,false);
 assert.equal(first.flags.htmlEntities,true);
 assert.equal(first.flags.htmlTags,false);
 assert.equal(first.flags.curlyQuotes,false);
 assert.equal(first.flags.zeroWidth,false);
 assert.equal(first.matchesBriefField.length,0);
 assert.equal(first.matchesPlanMetadata.length,0);
 assert.ok(first.nearestEvidence.length>=1&&first.nearestEvidence.length<=3);
 const mismatch=first.nearestEvidence.find(candidate=>candidate.bodyWindow.includes('&amp;'));
 assert.ok(mismatch,'the nearest evidence window must show the escaped entity');
 assert.ok(mismatch!.evidenceWindow.includes('&'));
 assert.ok(mismatch!.commonPrefix>0,'the mismatch must retain the shared prefix length');
 assert.equal(mismatch!.firstMismatch,mismatch!.commonPrefix);
 assert.equal(diagnosis.allFailures.length,1);
 assert.equal(diagnosis.allFailuresTruncated,false);
 assert.equal(diagnosis.totalFailures,1);
 assert.equal(diagnosis.requiredBlockIdsIncluded,true);
 assert.deepEqual(diagnosis.emptyPageCandidates,[]);
 assert.deepEqual(diagnosis.unvalidatedTail,{firstFailurePageIndex:4,firstFailureItemIndex:0,pagesAfterFailureNotChecked:1,firstUncheckedPageIndex:5,itemsAfterFailureNotCheckedInSamePage:0});
 assert.deepEqual(diagnosis.limits,{maxFailures:40,maxFirstRawChars:6000,maxFailureRawChars:600,maxEvidenceCandidates:3,maxWindowChars:240,maxFileBytes:262144});
 const encoded=JSON.stringify(diagnosis);
 assert.ok(!encoded.includes('synthetic-formal-connection'),'connection configuration must never enter the diagnosis');
 assert.ok(!encoded.includes('SYNTHETIC_SECRET_SENTINEL'));
 assert.ok(!encoded.includes('Bearer '));
 const forbidden:string[]=[];collectForbiddenKeys(diagnosis,'',forbidden);
 assert.deepEqual(forbidden,[],'diagnosis must not contain messages, headers, credential or connection fields');
});

test('brief and plan metadata matches identify copied non-evidence text',async()=>{
 const request=formalEvidenceRequest();
 const cases:[string,string,string,string][]=[
  ['takeaway',request.brief.takeaway,'matchesBriefField','takeaway'],
  ['mustKeep',request.brief.mustKeep,'matchesBriefField','mustKeep'],
  ['plan title',formalEvidencePlan().title,'matchesPlanMetadata','planTitle'],
  ['page title','解码标题页','matchesPlanMetadata','pageTitle']
 ];
 for(const [label,body,list,value] of cases){
  let diagnosis:PlanRejectionDiagnosis|undefined;
  const {error}=await rejectWith(formalPlanWithBody(4,body),value=>{diagnosis=value;});
  assert.equal((error as any).code,'unsupported_body',label);
  assert.ok(diagnosis,label);
  assert.ok((diagnosis!.firstFailure as any)[list].includes(value),label+' must be diagnosed as '+value);
 }
 const plan=formalPlanWithBody(4,'A restrained evidence briefing.');
 plan.visualDesign={backgroundColor:'#FFFFFF',textColor:'#111111',accentColor:'#3366CC',rationale:'A restrained evidence briefing.'};
 let rationale:PlanRejectionDiagnosis|undefined;
 const {error}=await rejectWith(plan,value=>{rationale=value;});
 assert.equal((error as any).code,'unsupported_body');
 assert.ok(rationale!.firstFailure.matchesPlanMetadata.includes('visualRationale'));
});

test('all failed items, masked required blocks, empty pages and the unvalidated tail are reported',async()=>{
 const plan=formalEvidencePlan();
 plan.pages[1].body=[FORMAL_ENTITY_WEB_TITLE];
 plan.pages[2].blockIds=[];
 plan.pages[2].body=[FORMAL_TABLE_TEXT];
 plan.pages[3].body=[];plan.pages[3].blockIds=[];
 plan.pages[4].body=[FORMAL_PARAPHRASE];
 plan.pages[5].body=['<p>'+FORMAL_QUOTE+'</p>'];
 let diagnosis:PlanRejectionDiagnosis|undefined;
 const {error}=await rejectWith(plan,value=>{diagnosis=value;});
 assert.equal((error as any).code,'unsupported_body');
 assert.equal(diagnosis!.firstFailure.pageId,'page-para');
 assert.deepEqual(diagnosis!.allFailures.map(failure=>[failure.pageId,failure.pageIndex,failure.itemIndex]),[['page-para',1,0],['page-decoded',4,0],['page-quote',5,0]]);
 assert.equal(diagnosis!.requiredBlockIdsIncluded,false,'missing block-table is masked by the earlier body rejection');
 assert.deepEqual(diagnosis!.emptyPageCandidates,[{pageId:'page-title',pageIndex:3}]);
 assert.equal(diagnosis!.unvalidatedTail.pagesAfterFailureNotChecked,4);
 assert.equal(diagnosis!.unvalidatedTail.firstUncheckedPageIndex,2);
 assert.equal(diagnosis!.allFailures[0].flags.htmlEntities,true,'every failed body item carries its own flags');
 assert.equal(diagnosis!.allFailures[1].normalized,FORMAL_PARAPHRASE);
});

test('normalization flags and zero-width/curly typography are recorded for failing items',async()=>{
 for(const [label,body,check] of [
  ['nfkc','ＥＸＡＭＰＬＥ Definition & Meaning - Merriam-Webster （改写）',(failure:any)=>failure.nfkcChanged===true],
  ['whitespace','  '+FORMAL_ENTITY_WEB_TITLE+'  ',(failure:any)=>failure.whitespaceChanged===true],
  ['zero width',FORMAL_DECODED_WEB_TITLE.slice(0,10)+'\u200B'+FORMAL_DECODED_WEB_TITLE.slice(10),(failure:any)=>failure.flags.zeroWidth===true],
  ['curly quotes','“'+FORMAL_QUOTE+'”',(failure:any)=>failure.flags.curlyQuotes===true]
 ] as const){
  let diagnosis:PlanRejectionDiagnosis|undefined;
  const {error}=await rejectWith(formalPlanWithBody(4,body),value=>{diagnosis=value;});
  assert.equal((error as any).code,'unsupported_body',label);
  assert.ok(check(diagnosis!.firstFailure),label);
 }
});

test('edited plan unsupported_body uses the same diagnosis without a model call',async()=>{
 const request=formalEvidenceRequest();request.plan=formalPlanWithBody(4,FORMAL_ENTITY_WEB_TITLE);
 let calls=0,diagnosis:PlanRejectionDiagnosis|undefined;
 await assert.rejects(()=>generate(request,{complete:async()=>{calls++;throw new Error('MUST_NOT_CALL');}},{documentRoot:'/unused',outputDir:'/unused',onPlanRejected:value=>{diagnosis=value;}}),(error:any)=>{assert.equal(error.code,'unsupported_body');return true;});
 assert.equal(calls,0,'an edited-plan rejection must not issue a model request');
 assert.equal(diagnosis!.firstFailure.pageId,'page-decoded');
 assert.equal(diagnosis!.firstFailure.flags.htmlEntities,true);
});

test('successful validation never invokes the rejection callback',async()=>{
 const request=formalEvidenceRequest();let calls=0;
 const plan=await planGeneration(request,{complete:async()=>({text:JSON.stringify(formalEvidencePlan()),finishReason:'stop',model:'synthetic-plan'})},undefined,{onPlanRejected:()=>{calls++;}});
 assert.equal(calls,0,'a successful plan must not fabricate a diagnosis');
 assert.equal(plan.pages.length,6);
});

test('production callers without a callback receive no diagnosis and the same rejection',async()=>{
 const plan=formalPlanWithBody(4,FORMAL_PARAPHRASE);
 const first=await rejectWith(plan);
 const second=await rejectWith(plan);
 assert.equal(first.error.code,'unsupported_body');
 assert.equal(first.error.message,second.error.message);
 assert.equal(first.calls,1);
});

test('ordinary allFailures truncation retains the whole emoji at the 600-scalar boundary',async()=>{
 const body='a'.repeat(599)+'😀'+'tail';let diagnosis:PlanRejectionDiagnosis|undefined;
 const {error,calls}=await rejectWith(formalPlanWithBody(4,body),value=>{diagnosis=value;});
 assert.equal(error.code,'unsupported_body');assert.equal(calls,1);
 assert.equal(diagnosis!.firstFailure.raw,body);
 assert.equal(diagnosis!.firstFailure.rawTruncated,false);
 assert.equal(diagnosis!.allFailures[0].raw,'a'.repeat(599)+'😀…[truncated]');
 assert.equal(diagnosis!.allFailures[0].rawTruncated,true);
 assertWellFormedStrings(JSON.parse(JSON.stringify(diagnosis)));
});

test('nearest evidence windows cannot end in half of a surrogate pair',()=>{
 const diagnosis=diagnoseRaw('unsupported body','x'.repeat(119)+'😀'+'tail');
 assert.equal(diagnosis.firstFailure.nearestEvidence.length,1);
 assert.ok(diagnosis.firstFailure.nearestEvidence[0].evidenceWindow.endsWith('…'));
 assertWellFormedStrings(JSON.parse(JSON.stringify(diagnosis)));
});

test('grapheme truncation keeps combining sequences and isolated surrogates become replacements',()=>{
 const combined=diagnoseRaw('a'.repeat(599)+'e\u0301'+'tail');
 assert.equal(combined.allFailures[0].raw,'a'.repeat(599)+'…[truncated]','do not strand a combining mark or emit only its base');
 assert.equal(combined.allFailures[0].rawTruncated,true);
 const isolated=diagnoseRaw('left\uD800right\uDC00😀');
 assert.equal(isolated.firstFailure.raw,'left\uFFFDright\uFFFD😀');
 assert.equal(isolated.firstFailure.rawTruncated,false,'Unicode replacement is not misreported as length truncation');
 assertWellFormedStrings(JSON.parse(JSON.stringify({combined,isolated})));
});

test('bounded URL lists retain a complete scalar at their truncation boundary',()=>{
 const url='https://example.com/'+'a'.repeat(491)+'😀'+'tail';
 const diagnosis=diagnoseRaw(url);
 assert.equal(diagnosis.firstFailure.urlsNotAdopted.length,1);
 assert.ok(diagnosis.firstFailure.urlsNotAdopted[0].includes('😀'));
 assertWellFormedStrings(JSON.parse(JSON.stringify(diagnosis)));
});
