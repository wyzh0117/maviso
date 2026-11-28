import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { mkdtemp,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newDocument,type GenerationPlan,type GenerationResult,type JobRecord } from '../../packages/contracts/src/index.ts';

function resultFor(request:{id:string;snapshot:{version:number};plan?:GenerationPlan},jobId:string):GenerationResult{
 const plan=request.plan??{title:'Model plan',pages:[{id:'page-1',title:'Generated page',body:['Generated body'],blockIds:[],sourceIds:[],mediaIds:[],layout:'text' as const}]};
 const base='outputs/'+request.id+'/';
 return {requestId:request.id,inputVersion:request.snapshot.version,plan,previewPaths:[base+'preview-1.png'],outputs:[
  {relativePath:base+'document.pptx',kind:'pptx',sha256:'a'.repeat(64)},
  {relativePath:base+'preview-1.png',kind:'preview',sha256:'b'.repeat(64)}
 ],warnings:[]};
}
function succeeded(jobId:string,result:GenerationResult):JobRecord{return {jobId,kind:'generate',status:'succeeded',stage:'complete',createdAt:'2026-11-28T00:00:00Z',updatedAt:'2026-11-28T00:00:01Z',result}}

test('generation locks plan controls and preserves an edit that races the completion callback',async t=>{
 class TestMessageChannel {port1={onmessage:undefined as (()=>void)|undefined};port2={postMessage:()=>setTimeout(()=>this.port1.onmessage?.(),0)}}
 Object.defineProperty(globalThis,'MessageChannel',{value:TestMessageChannel,writable:true,configurable:true});
 const {window}=parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
 Object.defineProperty(window.document,'oninput',{value:null,configurable:true});
 Object.assign(window,{innerWidth:1440,innerHeight:900,location:{protocol:'maviso:',href:'maviso://app/'},localStorage:{getItem:()=>null,setItem:()=>{}},getSelection:()=>null,requestAnimationFrame:(fn:()=>void)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,ResizeObserver:class{observe(){}disconnect(){}}});
 const snapshot=newDocument('Plan race'),calls:{method:string;params:any}[]=[];
 let generationStarts=0,releaseSecond:((job:JobRecord)=>void)|undefined;
 const bridge={request:async(method:string,params:Record<string,unknown>={})=>{
  calls.push({method,params:structuredClone(params)});
  if(method==='host.ready')return {theme:'light',recovery:[]};
  if(method==='models.list')return {connections:[{id:'model',name:'UI fixture model',provider:'openai-compatible',protocol:'openai',baseURL:'https://example.org/v1',model:'fixture',credentialOrigin:'https://example.org',timeoutMs:60000,maxOutputTokens:4096}],defaultId:'model',credentialStates:{model:'set'}};
  if(method==='document.new')return {snapshot,documentRef:'document',pathLabel:'未命名整理稿'};
  if(method==='document.checkpoint')return {ok:true};
  if(method==='host.state')return {};
  if(method==='tasks.start'&&params.kind==='generate'){
   const request=params.input as Parameters<typeof resultFor>[0],id=++generationStarts;
   const job=succeeded('generation-'+id,resultFor(request,'generation-'+id));
   if(id===1)return job;
   return await new Promise<JobRecord>(resolve=>{releaseSecond=resolve});
  }
  throw new Error('Unsupported UI fixture method: '+method);
 },on:()=>()=>{}};
 Object.assign(window,{maviso:bridge});
 for(const [name,value] of Object.entries({window,document:window.document,navigator:window.navigator,HTMLElement:window.HTMLElement,Node:window.Node,DOMParser:window.DOMParser,Event:window.Event,MouseEvent:window.Event,localStorage:window.localStorage,requestAnimationFrame:window.requestAnimationFrame,cancelAnimationFrame:window.cancelAnimationFrame,ResizeObserver:window.ResizeObserver,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,name,{value,writable:true,configurable:true});
 const workspace=fileURLToPath(new URL('../../apps/workspace/src/Workspace.tsx',import.meta.url));
 const bundle=await build({stdin:{contents:`import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {Workspace} from ${JSON.stringify(workspace)};export {act};export function mount(el){const root=createRoot(el);root.render(React.createElement(Workspace));return root;}`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'esm',platform:'browser',define:{'process.env.NODE_ENV':'"development"'}});
 const temporary=await mkdtemp(join(tmpdir(),'maviso-plan-race-')),modulePath=join(temporary,'bundle.mjs');await writeFile(modulePath,bundle.outputFiles[0].text);
 const ui=await import(modulePath);let root:any;
 t.after(async()=>{if(root)await ui.act(async()=>root.unmount());await rm(temporary,{recursive:true,force:true})});
 const button=(text:string)=>{const node=Array.from(window.document.querySelectorAll('button')).find(item=>item.textContent?.trim().endsWith(text)||item.getAttribute('aria-label')===text) as any;assert.ok(node,'button '+text+'; buttons='+Array.from(window.document.querySelectorAll('button')).map(item=>item.textContent?.trim()).join('|')+'; notice='+window.document.querySelector('.notice')?.textContent);return node};
 const setInput=async(node:any,value:string)=>{await ui.act(async()=>{if(node.tagName==='INPUT'&&!node.getAttribute('type'))node.setAttribute('type','text');const proto=node.tagName==='TEXTAREA'?window.HTMLTextAreaElement.prototype:window.HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value')?.set?.call(node,value);node.dispatchEvent(new window.Event('input',{bubbles:true}));node.dispatchEvent(new window.Event('change',{bubbles:true}));});};
 const wait=async(check:()=>boolean,description:string)=>{const until=Date.now()+5000;while(!check()&&Date.now()<until)await ui.act(async()=>{await new Promise(resolve=>setTimeout(resolve,10))});assert.ok(check(),description+'; notice='+window.document.querySelector('.notice')?.textContent)};
 await ui.act(async()=>{root=ui.mount(window.document.getElementById('root'));await new Promise(resolve=>setTimeout(resolve,0))});
 await ui.act(async()=>{button('新建空白稿').click();await new Promise(resolve=>setTimeout(resolve,10))});
 await ui.act(async()=>{button('生成成品').click();await new Promise(resolve=>setTimeout(resolve,0))});
 await setInput(window.document.querySelector('.brief-fields textarea'),'Keep the latest plan edit');
 const pages=window.document.querySelector('.brief-fields input[type=number]') as any;
 await ui.act(async()=>{Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value')?.set?.call(pages,'1');Object.defineProperty(pages,'valueAsNumber',{value:1,configurable:true});pages.dispatchEvent(new window.Event('input',{bubbles:true}));pages.dispatchEvent(new window.Event('change',{bubbles:true}));});
 await wait(()=>!button('生成预览').disabled,'generation button enabled');
 await ui.act(async()=>{button('生成预览').click();await new Promise(resolve=>setTimeout(resolve,10))});
 await wait(()=>!!window.document.querySelector('.actual-preview'),'initial preview rendered');
 await ui.act(async()=>{button('编辑规划').click()});
 const title=window.document.querySelector('.plan-editor input') as any;
 await setInput(title,'Before regeneration');
 await wait(()=>!!button('按修改后的规划生成'),'edited plan offers regeneration');
 let secondJob:JobRecord|undefined;
 await ui.act(async()=>{
  button('按修改后的规划生成').click();
  const propsKey=Object.keys(title).find(key=>key.startsWith('__reactProps$'));
  assert.ok(propsKey,'React input props available for controlled race injection');
  (title as any)[propsKey].onChange({target:{value:'Concurrent plan edit'}});
 });
 assert.equal(generationStarts,2);
 assert.equal(title.value,'Concurrent plan edit');
 assert.equal(title.disabled,true);
 assert.equal(Array.from(window.document.querySelectorAll('.plan-editor input,.plan-editor textarea,.plan-editor select,.plan-editor button')).every((node:any)=>node.disabled),true,'every plan control is disabled while generation is busy');
 const submitted=calls.filter(call=>call.method==='tasks.start'&&call.params.kind==='generate')[1];
 assert.equal(submitted.params.input.plan.title,'Before regeneration','the in-flight request keeps its original immutable plan');
 assert.ok(releaseSecond);
 secondJob=succeeded('generation-2',resultFor(submitted.params.input,'generation-2'));
 await ui.act(async()=>{releaseSecond!(secondJob!);await new Promise(resolve=>setTimeout(resolve,20))});
 await wait(()=>window.document.querySelector('.notice')?.textContent?.includes('规划修改已保留')===true,'completion reports preserved concurrent edit');
 await ui.act(async()=>{button('编辑规划').click()});
 assert.equal((window.document.querySelector('.plan-editor input') as any).value,'Concurrent plan edit');
 assert.match(window.document.querySelector('.preview-pane')?.textContent??'',/规划已有修改/);
 assert.equal(button('导出文件').disabled,true);
 assert.equal(button('按修改后的规划生成').disabled,false);
});
