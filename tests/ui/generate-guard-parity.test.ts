import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { mkdtemp,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newDocument } from '../../packages/contracts/src/index.ts';

// The native title bar and the in-page brief button are two entry points to the
// same generation requirement. This fixture drives the real Workspace through
// its native bridge and compares the two entry points after each brief change.
test('native header generation matches the in-page button for every incomplete requirement',{timeout:60000},async t=>{
 class TestMessageChannel {port1={onmessage:undefined as (()=>void)|undefined};port2={postMessage:()=>setTimeout(()=>this.port1.onmessage?.(),0)}}
 Object.defineProperty(globalThis,'MessageChannel',{value:TestMessageChannel,writable:true,configurable:true});
 const {window}=parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
 Object.defineProperty(window.document,'oninput',{value:null,configurable:true});
 Object.assign(window,{innerWidth:1440,innerHeight:900,location:{protocol:'maviso:',href:'maviso://app/'},localStorage:{getItem:()=>null,setItem:()=>{}},getSelection:()=>null,requestAnimationFrame:(fn:()=>void)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,ResizeObserver:class{observe(){}disconnect(){}}});
 const snapshot=newDocument('Generate guard'),calls:{method:string;params:any}[]=[],events=new Map<string,Set<(payload:any)=>void>>();
 const emit=(type:string,payload:unknown)=>{for(const handler of events.get(type)??[])handler(payload)};
 const bridge={request:async(method:string,params:Record<string,unknown>={})=>{
  calls.push({method,params:structuredClone(params)});
  if(method==='host.ready')return {theme:'light',nativeHeader:true,recovery:[]};
  if(method==='models.list')return {connections:[{id:'model',name:'UI fixture model',provider:'openai-compatible',protocol:'openai',baseURL:'https://example.org/v1',model:'fixture',credentialOrigin:'https://example.org',timeoutMs:60000,maxOutputTokens:4096}],defaultId:'model',credentialStates:{model:'set'}};
  if(method==='document.new')return {snapshot,documentRef:'guard-document',pathLabel:'未命名整理稿'};
  if(method==='document.checkpoint')return {ok:true};
  if(method==='host.state')return {applied:true};
  if(method==='tasks.start')return {jobId:'generate-job',kind:String(params.kind),status:'queued',stage:'starting',createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:00Z'};
  if(method==='tasks.get')return {jobId:'generate-job',kind:'generate',status:'running',stage:'planning',createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:00Z'};
  throw new Error('Unsupported UI fixture method: '+method);
 },on:(type:string,handler:(payload:any)=>void)=>{const set=events.get(type)??new Set();set.add(handler);events.set(type,set);return()=>set.delete(handler)}};
 Object.assign(window,{maviso:bridge});
 for(const [name,value] of Object.entries({window,document:window.document,navigator:window.navigator,HTMLElement:window.HTMLElement,HTMLInputElement:window.HTMLInputElement,HTMLTextAreaElement:window.HTMLTextAreaElement,Node:window.Node,DOMParser:window.DOMParser,Event:window.Event,MouseEvent:window.Event,localStorage:window.localStorage,requestAnimationFrame:window.requestAnimationFrame,cancelAnimationFrame:window.cancelAnimationFrame,ResizeObserver:window.ResizeObserver,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,name,{value,writable:true,configurable:true});
 const workspace=fileURLToPath(new URL('../../apps/workspace/src/Workspace.tsx',import.meta.url));
 const bundle=await build({stdin:{contents:`import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {Workspace} from ${JSON.stringify(workspace)};export {act};export function mount(el){const root=createRoot(el);root.render(React.createElement(Workspace));return root;}`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'esm',platform:'browser',define:{'process.env.NODE_ENV':'"development"'}});
 const temporary=await mkdtemp(join(tmpdir(),'maviso-generate-guard-')),modulePath=join(temporary,'bundle.mjs');await writeFile(modulePath,bundle.outputFiles[0].text);
 const ui=await import(modulePath);let root:any;
 t.after(async()=>{if(root)await ui.act(async()=>root.unmount());await rm(temporary,{recursive:true,force:true})});
 const settle=async(ms=160)=>ui.act(async()=>{await new Promise(resolve=>setTimeout(resolve,ms))});
 const field=(name:string)=>window.document.querySelector('[aria-label="'+name+'"]')??Array.from(window.document.querySelectorAll('label.field')).find(node=>node.querySelector('span')?.textContent===name)?.querySelector('input,textarea,select');
 const set=async(name:string,value:string)=>ui.act(async()=>{const node=field(name) as any;assert.ok(node,'field: '+name);if(node.tagName==='INPUT'&&!node.getAttribute('type'))node.setAttribute('type','text');const proto=node.tagName==='TEXTAREA'?window.HTMLTextAreaElement.prototype:window.HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value')?.set?.call(node,value);if(node.tagName==='INPUT'&&node.getAttribute('type')==='number')Object.defineProperty(node,'valueAsNumber',{value:Number(value),configurable:true});node.dispatchEvent(new window.Event('input',{bubbles:true}));node.dispatchEvent(new window.Event('change',{bubbles:true}));});
 // linkedom exposes HTMLSelectElement.value as a getter, so the chosen option is assigned by defining
 // the instance property, matching the established synthetic-workflow select helper.
 const choose=async(name:string,value:string)=>ui.act(async()=>{const node=field(name) as any;assert.ok(node,'select: '+name);assert.equal(node.tagName,'SELECT','expected a select for '+name);
  Object.defineProperty(node,'value',{value,configurable:true,writable:true});assert.equal(node.value,value,'select '+name+' took '+value);
  node.dispatchEvent(new window.Event('input',{bubbles:true}));node.dispatchEvent(new window.Event('change',{bubbles:true}));});
 const footerButton=()=>Array.from(window.document.querySelectorAll('.brief-footer button')).find(node=>node.textContent?.includes('生成预览')) as any;
 const lastState=()=>calls.filter(call=>call.method==='host.state').at(-1)?.params as {canGenerate:boolean;canSave:boolean;stage:string;settings:boolean}|undefined;
 const parity=async(label:string)=>{
  await settle();
  const state=lastState();assert.ok(state,'host.state was reported for '+label);
  const webEnabled=footerButton()?.disabled===false;
  if(state!.stage==='generate'){
   const headerPrimary=window.document.querySelector('.workspace-header .button.primary') as any;
   assert.equal(headerPrimary?.disabled,state!.canGenerate===false,'the hidden web header primary follows the same rule after '+label);
  }
  assert.equal(state!.canGenerate,webEnabled,'native 生成成品 must match the in-page button after '+label+'; native='+state!.canGenerate+'; web='+webEnabled+'; notice='+window.document.querySelector('.notice')?.textContent);
  return state!.canGenerate;
 };
 await ui.act(async()=>{root=ui.mount(window.document.getElementById('root'));await new Promise(resolve=>setTimeout(resolve,0))});
 await settle();
 assert.equal(lastState()?.canGenerate,false,'no document means no native generation');
 await ui.act(async()=>{emit('host.action',{action:'new'});await new Promise(resolve=>setTimeout(resolve,10))});
 await settle();
 assert.equal(lastState()?.stage,'organize');
 await ui.act(async()=>{emit('host.action',{action:'stage.generate'});await new Promise(resolve=>setTimeout(resolve,10))});
 await settle();
 assert.equal(lastState()?.stage,'generate');
 assert.equal(await parity('opening the generate stage with an empty takeaway'),false,'an empty takeaway blocks both entry points');
 const englishBefore=calls.filter(call=>call.method==='tasks.start').length;
 await ui.act(async()=>{emit('host.action',{action:'primary'});await new Promise(resolve=>setTimeout(resolve,20))});
 await settle();
 assert.equal(calls.filter(call=>call.method==='tasks.start').length,englishBefore,'an unavailable native generation action starts no task');
 assert.doesNotMatch(window.document.querySelector('.notice')?.textContent??'',/Takeaway is required/,'the guard keeps English contract errors away from the user');
 await set('希望记住的一句话 · 必填','Use adopted sources only.');
 assert.equal(await parity('a valid takeaway'),true,'a complete brief enables both entry points');
 await set('希望记住的一句话 · 必填','   \n\t  ');
 assert.equal(await parity('a whitespace-only takeaway'),false);
 await set('希望记住的一句话 · 必填','Use adopted sources only.');
 await set('目标页数','0');
 assert.equal(await parity('zero target pages'),false);
 await set('目标页数','41');
 assert.equal(await parity('41 target pages'),false);
 // The page field truncates what the user types, so 8.5 reaches the rule as 8;
 // the contract test covers a fractional brief that never passed through the input.
 await set('目标页数','8.5');
 assert.equal(await parity('a fractional page count coerced by the number field'),true);
 await set('目标页数','8');
 assert.equal(await parity('a whole page count inside the range'),true);
 await set('强调色色值','red;execute()');
 assert.equal(await parity('a malformed accent colour'),false);
 await set('强调色色值','#5e6ad2');
 assert.equal(await parity('a six-digit accent colour'),true);
 await set('讲述时长（分钟）','0');
 assert.equal(await parity('a zero-minute deck'),false);
 await set('讲述时长（分钟）','241');
 assert.equal(await parity('a 241-minute deck'),false);
 await set('讲述时长（分钟）','90');
 assert.equal(await parity('a deck duration inside the range'),true);
 // effectiveBrief drops duration for non-deck formats: a deck-typed out-of-range duration must not
 // block DOCX/PDF/HTML, and switching back to PPTX must block again on the same stored value.
 await set('讲述时长（分钟）','241');
 assert.equal(await parity('a 241-minute deck'),false);
 for(const [format,label] of [['docx','Word'],['pdf','PDF'],['html','HTML']] as const){
  await choose('输出格式',format);
  assert.equal(await parity('a 241-minute duration carried into '+label),true,label+' ignores the PPTX-only duration');
 }
 await choose('输出格式','pptx');
 assert.equal(await parity('the stored 241-minute duration once PPTX is chosen again'),false);
 await set('讲述时长（分钟）','90');
 assert.equal(await parity('a duration back inside the range'),true);
 await ui.act(async()=>{emit('host.action',{action:'settings'});await new Promise(resolve=>setTimeout(resolve,10))});
 await settle();
 // Model settings replace the whole workspace, so the pane button is not a live
 // entry point there; the native header still must not offer generation.
 assert.equal(window.document.querySelector('.workspace-grid')?.hasAttribute('hidden'),true);
 assert.equal(lastState()?.canGenerate,false,'hidden workspace settings block the native generate action');
 await ui.act(async()=>{emit('host.action',{action:'settings'});await new Promise(resolve=>setTimeout(resolve,10))});
 await settle();
 assert.equal(lastState()?.stage,'generate');assert.equal(lastState()?.settings,false);
 assert.equal(await parity('closing model settings'),true,'returning to a valid brief re-enables both entry points');
 const startsBefore=calls.filter(call=>call.method==='tasks.start').length;
 await ui.act(async()=>{emit('host.action',{action:'primary'});await new Promise(resolve=>setTimeout(resolve,20))});
 await settle();
 const started=calls.filter(call=>call.method==='tasks.start');
 assert.equal(started.length,startsBefore+1,'a valid brief lets the native 生成成品 action submit exactly one generation');
 assert.equal(started.at(-1)!.params.kind,'generate');
 assert.equal(started.at(-1)!.params.input.brief.takeaway,'Use adopted sources only.');
 assert.equal(await parity('a generation already running'),false,'a running job blocks both entry points');
});
