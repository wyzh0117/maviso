import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePlan,planGeneration} from '../../packages/generation/src/index.ts';
import {sampleRequest,samplePlan} from '../fixtures/generation/sample.ts';

test('validates a concrete plan and returns an independent editable copy',()=>{const request=sampleRequest();const plan=samplePlan();const result=validatePlan(plan,request);assert.deepEqual(result,plan);result.pages[0].title='Edited';assert.notEqual(plan.pages[0].title,'Edited');});
test('rejects omitted required content, unknown IDs, page mismatch and executable extra fields',()=>{
 for(const mutate of [(p:any)=>p.pages[1].blockIds=[],(p:any)=>p.pages[0].blockIds=['invented'],(p:any)=>p.pages.pop(),(p:any)=>p.pages[0].sourceIds=['unused-source'],(p:any)=>p.pages[0].mediaIds=['unused-media'],(p:any)=>p.code='process.exit()',(p:any)=>p.pages[0].title='https://invented.example.org']){const plan=samplePlan();mutate(plan);assert.throws(()=>validatePlan(plan,sampleRequest()));}
});
test('model sees immutable adopted content only and returns validated JSON',async()=>{const request=sampleRequest();let prompt='';const promise=planGeneration(request,{complete:async req=>{prompt=JSON.stringify(req.messages);assert.equal(req.json,true);await new Promise(r=>setTimeout(r,10));return {text:JSON.stringify(samplePlan()),finishReason:'stop',model:'synthetic'};}});request.snapshot.version=8;request.snapshot.sections[0].blocks[0].html='MUTATED_AFTER_START';const result=await promise;assert.equal(result.pages.length,2);assert.ok(prompt.includes('1,234.50'));assert.ok(prompt.includes('whitespace-normalized verbatim contiguous excerpt'));assert.ok(prompt.includes('every page must have visible content'));assert.ok(prompt.includes('never emit a page with empty blockIds, empty mediaIds, and no nonempty body items'));assert.ok(!prompt.includes('SECRET_UNUSED'));assert.ok(!prompt.includes('MUTATED_AFTER_START'));});
test('rejects pages without visible content',()=>{const plan=samplePlan();plan.pages[0].blockIds=[];plan.pages[0].body=[];plan.pages[0].mediaIds=[];assert.throws(()=>validatePlan(plan,sampleRequest()),{code:'empty_page'});});
test('rejects length-truncated, malformed, fenced and cancelled model output',async()=>{for(const reply of [{text:JSON.stringify(samplePlan()),finishReason:'length'},{text:'```json\n'+JSON.stringify(samplePlan())+'\n```',finishReason:'stop'},{text:'{',finishReason:'stop'}])await assert.rejects(()=>planGeneration(sampleRequest(),{complete:async()=>({...reply,model:'synthetic'})}));const controller=new AbortController();controller.abort();await assert.rejects(()=>planGeneration(sampleRequest(),{complete:async()=>{throw new Error('MUST_NOT_CALL');}},controller.signal),{name:'AbortError'});});
test('rejects invented factual body and accepts normalized verbatim adopted evidence only',()=>{
 const request=sampleRequest();request.snapshot.subtitle='副标题证据';request.snapshot.sources[0].excerpt='来源摘录：运费上涨。';(request.snapshot.sources[0] as any).summary='来源摘要：港口繁忙。';request.snapshot.sections[0].blocks[0].html='<p>必须保留：海运成本为\n 1,234.50 元，增长 12.5%。</p><span hidden>隐藏证据</span>';
 const plan=samplePlan();plan.pages[0].body=['  必须保留：海运成本为 1,234.50 元，增长 12.5%。  '];plan.pages[1].body=['来源摘录：运费上涨。','副标题证据','https://example.org/shipping'];assert.doesNotThrow(()=>validatePlan(plan,request));
 for(const body of ['海运成本大幅增长。','隐藏证据','SECRET_UNUSED_SOURCE','成本为 9,999.99 元','来源摘要：港口繁忙。','https://unused.example.org']){plan.pages[0].body=[body];assert.throws(()=>validatePlan(plan,request));}
});
test('rejects invented numbers in titles, body and rationale while accepting evidence or textual brief numbers',()=>{
 for(const mutate of [(p:any)=>p.title='2027 海运报告',(p:any)=>p.pages[0].title='2027 运输费用',(p:any)=>p.visualDesign={backgroundColor:'#FFFFFF',textColor:'#111111',accentColor:'#3366CC',rationale:'A layout with 99.9% invented confidence.'}]){const plan=samplePlan();mutate(plan);assert.throws(()=>validatePlan(plan,sampleRequest()),{code:'unsupported_number'});}
 const plan=samplePlan();plan.title='1,234.50 元运输费用';plan.pages[0].title='增长 12.5%';plan.pages[1].title='123.40 箱';plan.visualDesign={backgroundColor:'#FFFFFF',textColor:'#111111',accentColor:'#3366CC',rationale:'Keep 56.78 as source content, not a design measurement.'};assert.doesNotThrow(()=>validatePlan(plan,sampleRequest()));
 plan.title='目标 2 页';assert.throws(()=>validatePlan(plan,sampleRequest()),{code:'unsupported_number'},'targetPages metadata is not textual evidence');
 const request=sampleRequest();request.brief.notes='保留 42% 的用户目标';plan.title='42% 用户目标';assert.doesNotThrow(()=>validatePlan(plan,request));
});
test('derives unique bounded block reviews and revalidation is idempotent',()=>{
 const request=sampleRequest();request.snapshot.sections[0].blocks[0].review=' OCR 待核对 ';request.snapshot.sections[0].blocks[1].review='表格待核对';request.snapshot.sections[0].blocks.push({id:'block-q',kind:'paragraph',html:'<p>复核证据</p>',review:'OCR 待核对'});
 const input=samplePlan();input.pages[0].blockIds=['block-p','block-q','block-t'];const plan=validatePlan(input,request);assert.equal(plan.pages[0].review,'OCR 待核对 / 表格待核对');assert.equal(plan.pages[1].review,'表格待核对');assert.equal(input.pages[0].review,undefined);assert.deepEqual(validatePlan(plan,request),plan);
 const supplied=structuredClone(plan);supplied.pages[0].review='模型置信度高';assert.throws(()=>validatePlan(supplied,request),{code:'invalid_review'});
 const boundedRequest=sampleRequest();boundedRequest.snapshot.sections[0].blocks[0].review='x'.repeat(1100);const bounded=validatePlan(samplePlan(),boundedRequest);assert.equal(bounded.pages[0].review!.length,1000);assert.deepEqual(validatePlan(bounded,boundedRequest),bounded);
});
