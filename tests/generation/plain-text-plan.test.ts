import test from 'node:test';
import assert from 'node:assert/strict';
import {planGeneration,validatePlan} from '../../packages/generation/src/index.ts';
import {samplePlan,sampleRequest} from '../fixtures/generation/sample.ts';

/** Build40 r7 formal-live run-01 regression: a visual PDF table block exposed only
 * its <table> HTML source, so the model copied that markup into body and the
 * unchanged validator rejected it as unsupported_body. This deterministic test
 * fails if the planning payload again exposes raw HTML as body evidence or the
 * prompt omits the plain-text excerpt contract. */
const ORGANIZER='ORGANIZER-REGENERATE-7892CD30';
const TABLE_HTML='<table><thead><tr><th>Evidence</th><th>Status</th></tr></thead><tbody><tr><td>Public documentation page '+ORGANIZER+'</td><td>Opened &amp; adopted</td></tr><tr><td>Synthetic amount</td><td>123.40</td></tr></tbody></table>';
const TABLE_PLAIN='Evidence Status Public documentation page '+ORGANIZER+' Opened & adopted Synthetic amount 123.40';

function tableRequest(format:'pptx'|'docx'|'pdf'|'html'='pdf'){
 const request=sampleRequest(format);
 request.snapshot.sections[0].blocks[1].html=TABLE_HTML;
 return request;
}

function capturedPayload(messages:any[]):any{
 const user=messages.at(-1)?.content;
 return JSON.parse(Array.isArray(user)?user.find((part:any)=>part.type==='text').text:user);
}

test('the planning contract exposes decoded plain-text evidence separately from render-only HTML',async()=>{
 const request=tableRequest();
 let system='',payload:any;
 await planGeneration(request,{complete:async reply=>{
  system=String(reply.messages[0].content);
  payload=capturedPayload(reply.messages as any[]);
  return {text:JSON.stringify(samplePlan()),finishReason:'stop',model:'synthetic'};
 }});
 for(const rule of [
  [/evidenceText/, 'the canonical plain-text evidence field must be named'],
  [/<table>/, 'the prompt must explicitly forbid HTML table markup in body'],
  [/renderHtml/, 'the prompt must name the render-only block HTML field'],
  [/layout[- ]only/i, 'renderHtml must be described as layout-only, not evidence'],
  [/Markdown tables?/, 'Markdown tables must be forbidden in body'],
  [/code fences?/i, 'Markdown code fences must be forbidden in body'],
  [/empty array/, 'an empty body for referenced visual blocks must be allowed'],
  [/plan\/page titles|page titles? and visualDesign\.rationale/i, 'plan/page titles and rationale must be forbidden as body'],
  [/verbatim contiguous/, 'body must remain a verbatim contiguous excerpt']
 ] as const) assert.match(system,rule[0],rule[1]);

 const blocks=payload.sections.flatMap((section:any)=>section.blocks);
 const table=blocks.find((block:any)=>block.id==='block-t');
 assert.ok(table,'the visual table block remains in the model payload');
 assert.equal(table.evidenceText,TABLE_PLAIN,'the model must receive the decoded plain-text evidence');
 assert.equal(table.renderHtml,TABLE_HTML,'the sanitized visual HTML stays available for layout only');
 assert.equal('html' in table,false,'block source HTML must not look like copyable body evidence');
 assert.equal(JSON.stringify(payload).includes('"html"'),false,'no block HTML field may appear anywhere in the planning payload');
 for(const block of blocks)for(const [key,value] of Object.entries(block))if(typeof value==='string'&&value.includes('<table>'))assert.equal(key,'renderHtml','visual HTML may only live in the dedicated render field');

 const copied=samplePlan();copied.pages[1].body=[table.renderHtml];
 assert.throws(()=>validatePlan(copied,request),(error:any)=>{assert.equal(error.code,'unsupported_body');return true;},'copying renderHtml into body must stay unsupported');
 const excerpt=samplePlan();excerpt.pages[1].body=[TABLE_PLAIN];
 assert.doesNotThrow(()=>validatePlan(excerpt,request),'a verbatim plain-text excerpt must pass');
 const empty=samplePlan();empty.pages[1].body=[];
 assert.doesNotThrow(()=>validatePlan(empty,request),'a referenced visual page may keep body empty');
});

test('HTML table, Markdown, code fences and paraphrase remain rejected; plain excerpt and empty body pass',()=>{
 const request=tableRequest();
 for(const body of [TABLE_HTML,'| Evidence | Status |','\u0060\u0060\u0060\nEvidence Status\n\u0060\u0060\u0060','The page states the amount is 123.40.']){
  const plan=samplePlan();plan.pages[1].body=[body];
  assert.throws(()=>validatePlan(plan,request),(error:any)=>{assert.equal(error.code,'unsupported_body');return true;},body);
 }
 const normalized=samplePlan();normalized.pages[1].body=['  '+TABLE_PLAIN+'  '];
 assert.doesNotThrow(()=>validatePlan(normalized,request),'existing NFKC/whitespace normalization stays unchanged');
 const empty=samplePlan();empty.pages[1].body=[];
 assert.doesNotThrow(()=>validatePlan(empty,request),'a page with blockIds may have an empty body');
});

test('PPTX, DOCX, PDF and HTML keep the same plain-text body contract',()=>{
 for(const format of ['pptx','docx','pdf','html'] as const){
  const request=tableRequest(format);
  for(const body of [TABLE_HTML,'| Evidence | Status |','A paraphrased summary of the table.']){
   const plan=samplePlan();plan.pages[1].body=[body];
   assert.throws(()=>validatePlan(plan,request),(error:any)=>{assert.equal(error.code,'unsupported_body');return true;},format+': '+body);
  }
  const excerpt=samplePlan();excerpt.pages[1].body=[TABLE_PLAIN];
  assert.doesNotThrow(()=>validatePlan(excerpt,request),format+' accepts a verbatim plain-text excerpt');
  const empty=samplePlan();empty.pages[1].body=[];
  assert.doesNotThrow(()=>validatePlan(empty,request),format+' accepts a referenced visual page with empty body');
 }
});
