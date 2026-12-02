import type {GenerationPlan,GenerationRequest} from '../../../packages/contracts/src/index.ts';

/** Near-exact Build40 r6 evidence: the block HTML carries the escaped entity while
 * the adopted source title and validator-visible text carry the decoded ampersand.
 * This is a deterministic fixture only; it never calls a model or the network. */
export const FORMAL_DECODED_WEB_TITLE='EXAMPLE Definition & Meaning - Merriam-Webster';
export const FORMAL_ENTITY_WEB_TITLE='EXAMPLE Definition &amp; Meaning - Merriam-Webster';
export const FORMAL_RAW_HTML_WEB_TITLE='<p>EXAMPLE Definition &amp; Meaning - Merriam-Webster</p>';
export const FORMAL_PARAPHRASE='EXAMPLE is a dictionary entry published by Merriam-Webster.';
export const FORMAL_QUOTE='Example Domain is a public documentation placeholder.';
export const FORMAL_TABLE_TEXT='Public documentation page Opened and adopted';

export function formalEvidenceRequest():GenerationRequest{
 return {
  id:'plan-diagnosis-fixture',connectionId:'synthetic-formal-connection',
  snapshot:{id:'formal-evidence-document',version:17,title:'未命名整理稿',sections:[{id:'section-a',title:'正文',blocks:[
   {id:'block-web',kind:'paragraph',html:'<p>'+FORMAL_ENTITY_WEB_TITLE+'</p>',sourceId:'source-web'},
   {id:'block-para',kind:'paragraph',html:'<p>'+FORMAL_QUOTE+' Synthetic amount 123.40.</p>',sourceId:'source-a'},
   {id:'block-table',kind:'table',html:'<table><thead><tr><th>Evidence</th><th>Status</th></tr></thead><tbody><tr><td>Public documentation page</td><td>Opened and adopted</td></tr></tbody></table>',sourceId:'source-a'}
  ]}],sources:[
   {id:'source-web',title:FORMAL_DECODED_WEB_TITLE,url:'https://www.merriam-webster.com/dictionary/example',capturedAt:'2026-12-02T00:00:00Z'},
   {id:'source-a',title:'Example Domain',url:'https://example.com',capturedAt:'2026-12-02T00:00:00Z'}
  ],media:[],originals:[],issues:[]},
  brief:{format:'pptx',audience:'Synthetic testers reviewing evidence quality',takeaway:'Separate verified public evidence from synthetic acceptance data',targetPages:6,requiredBlockIds:['block-web','block-para','block-table'],mustKeep:'Keep 123.40, the evidence table, the Example Domain quotation and its source URL',exclude:'Unverified claims or invented sources',visualDescription:'Clear evidence briefing with restrained color, readable tables and the verified reference image',accentColor:'#2255AA',contentBalance:'balanced',referenceImageIds:[],aspectRatio:'16:9',pageSize:'A4',tone:'professional',fontPreference:'sans-serif',notes:'Formal synthetic acceptance fixture only.'}
 };
}

export function formalEvidencePlan():GenerationPlan{
 return {title:'证据简报',pages:[
  {id:'page-web',title:'网页证据',body:[],blockIds:['block-web'],sourceIds:['source-web'],mediaIds:[],layout:'text'},
  {id:'page-para',title:'合成证据',body:[],blockIds:['block-para'],sourceIds:['source-a'],mediaIds:[],layout:'text'},
  {id:'page-table',title:'证据表格',body:[],blockIds:['block-table'],sourceIds:['source-a'],mediaIds:[],layout:'table'},
  {id:'page-title',title:'标题页',body:['未命名整理稿'],blockIds:[],sourceIds:[],mediaIds:[],layout:'title'},
  {id:'page-decoded',title:'解码标题页',body:[FORMAL_DECODED_WEB_TITLE],blockIds:[],sourceIds:['source-web'],mediaIds:[],layout:'text'},
  {id:'page-quote',title:'引文页',body:[FORMAL_QUOTE],blockIds:[],sourceIds:[],mediaIds:[],layout:'text'}
 ]};
}

export function formalPlanWithBody(pageIndex:number,body:string):GenerationPlan{
 const plan=formalEvidencePlan();plan.pages[pageIndex].body=[body];return plan;
}
