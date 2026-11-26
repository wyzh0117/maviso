import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {parseHTML} from 'linkedom';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {newDocument} from '../../packages/contracts/src/index.ts';

const first='123e4567-e89b-42d3-a456-426614174001',second='123e4567-e89b-42d3-a456-426614174002';
const deferred=<T>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(yes=>{resolve=yes});return{promise,resolve}};

// Render the real Workspace. Only the native-process RPC boundary is replaced.
// This fake owns nonces so missing, duplicate and wrong-order cleanup is observable.
async function mount(t:TestContext,dirtyDocument=false){
 Object.defineProperty(globalThis,'MessageChannel',{value:class {port1:{onmessage?:()=>void}={};port2={postMessage:()=>setTimeout(()=>this.port1.onmessage?.(),0)}},writable:true,configurable:true});
 const {window}=parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
 const calls:{method:string;params:Record<string,unknown>}[]=[],events=new Map<string,Set<(value:any)=>void>>(),owned=new Set<string>();
 const state={discard:async(_ref:string):Promise<void>=>{},previewCount:0,saveCancelled:false,checkpointFailure:false,nextCloseAck:undefined as Promise<unknown>|undefined,nextMediaImport:undefined as Promise<unknown>|undefined,nextPreview:undefined as Promise<void>|undefined};
 Object.assign(window,{innerWidth:1440,innerHeight:900,location:{protocol:'maviso:',href:'maviso://app/'},localStorage:{getItem:()=>null,setItem:()=>{}},getSelection:()=>null,requestAnimationFrame:(fn:()=>void)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,ResizeObserver:class{observe(){}disconnect(){}}});
 const bridge={request:async(method:string,params:Record<string,unknown>={})=>{
  calls.push({method,params});
  if(method==='host.ready')return{theme:'light',recovery:[]};
  if(method==='models.list')return{connections:[],credentialStates:{}};
  if(method==='document.new')return{snapshot:newDocument('Synthetic draft'),documentRef:'draft',pathLabel:'draft.html'};
  if(method==='document.save')return state.saveCancelled?null:{documentRef:'draft',pathLabel:'saved.html',sha256:'saved-hash'};
  if(method==='document.checkpoint'&&state.checkpointFailure)throw new Error('checkpoint failed');
  if(method==='media.import')return state.nextMediaImport??{media:[],sources:[]};
  if(method==='files.chooseDirectory')return{directoryRef:'folder',pathLabel:'/Synthetic'};
  if(method==='files.list')return{directoryRef:'folder',pathLabel:'/Synthetic',entries:['one','two'].map(name=>({ref:name,name:name+'.pptx',isDirectory:false,supported:true}))};
  if(method==='files.preview'){const previewRef=++state.previewCount===1?first:second;if(state.nextPreview)await state.nextPreview;owned.add(previewRef);return{previewRef,pageCount:2,pathLabel:params.fileRef+'.pptx'}}
  if(method==='files.preview.discard'){const ref=String(params.previewRef);assert.ok(owned.has(ref),'cleanup must refer to a live native lease');await state.discard(ref);owned.delete(ref);return{discarded:true}}
  if(method==='host.closeReady'&&state.nextCloseAck)return state.nextCloseAck;
  if(['host.state','host.closeReady','browser.setFrame','document.checkpoint'].includes(method))return{applied:true};
  throw new Error('Unexpected native method '+method);
 },on:(type:string,handler:(value:any)=>void)=>{const set=events.get(type)??new Set();set.add(handler);events.set(type,set);return()=>set.delete(handler)}};
 Object.assign(window,{maviso:bridge});
 for(const[name,value]of Object.entries({window,document:window.document,navigator:window.navigator,HTMLElement:window.HTMLElement,Node:window.Node,DOMParser:window.DOMParser,Event:window.Event,MouseEvent:window.Event,localStorage:window.localStorage,requestAnimationFrame:window.requestAnimationFrame,cancelAnimationFrame:window.cancelAnimationFrame,ResizeObserver:window.ResizeObserver,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,name,{value,writable:true,configurable:true});
 const workspace=fileURLToPath(new URL('../../apps/workspace/src/Workspace.tsx',import.meta.url));
 const bundle=await build({stdin:{contents:`import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {Workspace} from ${JSON.stringify(workspace)};export {act};export function mount(el){const root=createRoot(el);root.render(React.createElement(Workspace));return root;}`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'esm',platform:'browser',define:{'process.env.NODE_ENV':'"development"'}});
 const temporary=await mkdtemp(join(tmpdir(),'maviso-preview-ui-')),modulePath=join(temporary,'bundle.mjs');await writeFile(modulePath,bundle.outputFiles[0].text);const ui=await import(pathToFileURL(modulePath).href);let root:any;
 t.after(async()=>{if(root)await ui.act(async()=>root.unmount());await rm(temporary,{recursive:true,force:true})});
 await ui.act(async()=>{root=ui.mount(window.document.getElementById('root'))});
 const button=(text:string)=>{const result=Array.from(window.document.querySelectorAll('button')).find((el:any)=>el.getAttribute('aria-label')===text||el.textContent?.endsWith(text)) as any;assert.ok(result,'button exists: '+text);return result};
 const click=async(text:string)=>ui.act(async()=>{button(text).click()});
 const emit=(type:string,payload:unknown)=>{for(const handler of events.get(type)??[])handler(payload)};
 if(dirtyDocument){await click('新建空白稿');await ui.act(async()=>{(window.document.querySelector('.insert-row button') as any).click()});}
 await click('文件');await click('选择父文件夹');await click('预览文件 one.pptx');
 return{window,calls,owned,state,ui,click,button,emit,image:()=>window.document.querySelector('.original-preview-page img')?.getAttribute('src')};
}

test('failed preview discard keeps the visible lease and can be retried',async t=>{
 const app=await mount(t);let fail=true;app.state.discard=async()=>{if(fail)throw new Error('synthetic cleanup failure')};
 await app.click('关闭预览');
 assert.equal(app.image(),`maviso-file://${first}/pages/page-1.png`,'a rejected discard must not lose the only preview reference');
 assert.match(app.window.document.querySelector('.notice')!.textContent!,/synthetic cleanup failure/);
 fail=false;await app.click('关闭预览');assert.equal(app.image(),undefined);assert.equal(app.owned.size,0);
 assert.equal(app.calls.filter(call=>call.method==='files.preview.discard').length,2);
});

test('repeated preview close shares the pending native discard and keeps the page until confirmation',async t=>{
 const app=await mount(t),pending=deferred<void>();app.state.discard=()=>pending.promise;
 await app.ui.act(async()=>{app.button('关闭预览').click();app.button('关闭预览').click()});
 assert.equal(app.calls.filter(call=>call.method==='files.preview.discard').length,1);
 assert.equal(app.image(),`maviso-file://${first}/pages/page-1.png`);
 await app.ui.act(async()=>pending.resolve());assert.equal(app.image(),undefined);assert.equal(app.owned.size,0);
});

test('switching previews does not create an untracked replacement when old cleanup fails',async t=>{
 const app=await mount(t);app.state.discard=async()=>{throw new Error('old preview still busy')};
 await app.click('预览文件 two.pptx');
 assert.equal(app.state.previewCount,1,'release old ownership before allocating the next preview');
 assert.deepEqual([...app.owned],[first]);assert.equal(app.image(),`maviso-file://${first}/pages/page-1.png`);
 app.state.discard=async()=>{};await app.click('预览文件 two.pptx');
 assert.deepEqual([...app.owned],[second]);assert.equal(app.image(),`maviso-file://${second}/pages/page-1.png`);
});

test('simultaneous replacement clicks do not allocate two previews',async t=>{
 const app=await mount(t),pending=deferred<void>();app.state.discard=()=>pending.promise;
 await app.ui.act(async()=>{app.button('预览文件 two.pptx').click();app.button('预览文件 two.pptx').click()});
 assert.equal(app.state.previewCount,1);assert.equal(app.calls.filter(c=>c.method==='files.preview.discard').length,1);
 await app.ui.act(async()=>pending.resolve());assert.equal(app.state.previewCount,2);assert.deepEqual([...app.owned],[second]);
});

test('normal native close releases the current preview before approval and ignores the same request while pending',async t=>{
 const app=await mount(t),pending=deferred<void>();app.state.discard=()=>pending.promise;
 await app.ui.act(async()=>app.emit('host.closeRequested',{requestId:'normal-close'}));
 assert.equal(app.calls.filter(c=>c.method==='files.preview.discard').length,1);
 assert.equal(app.calls.some(c=>c.method==='host.closeReady'),false,'close must wait for cleanup within its budget');
 await app.ui.act(async()=>app.emit('host.closeRequested',{requestId:'normal-close'}));
 assert.equal(app.calls.some(c=>c.method==='host.closeReady'),false,'duplicate notification must not cancel the real close');
 await app.ui.act(async()=>pending.resolve());
 assert.deepEqual(app.calls.filter(c=>c.method==='host.closeReady').map(c=>c.params),[{requestId:'normal-close',approved:true}]);assert.equal(app.owned.size,0);
});

test('failed close cleanup retains its lease but does not permanently veto document-safe native close',async t=>{
 const app=await mount(t);app.state.discard=async()=>{throw new Error('cleanup unavailable')};
 await app.ui.act(async()=>app.emit('host.closeRequested',{requestId:'close-failed-cleanup'}));
 assert.equal(app.calls.filter(c=>c.method==='files.preview.discard').length,1);
 assert.ok(app.calls.some(c=>c.method==='host.closeReady'&&c.params.approved===true));
 assert.deepEqual([...app.owned],[first]);assert.equal(app.image(),`maviso-file://${first}/pages/page-1.png`);
 app.state.discard=async()=>{};await app.click('关闭预览');assert.equal(app.owned.size,0);
});

test('unresponsive cleanup is bounded so a normal close is not permanently blocked',async t=>{
 const app=await mount(t),pending=deferred<void>();app.state.discard=()=>pending.promise;
 await app.ui.act(async()=>{app.emit('host.closeRequested',{requestId:'close-timeout'});await new Promise(resolve=>setTimeout(resolve,1800))});
 assert.equal(app.calls.filter(c=>c.method==='files.preview.discard').length,1);
 assert.ok(app.calls.some(c=>c.method==='host.closeReady'&&c.params.approved===true));
 assert.deepEqual([...app.owned],[first]);
 await app.ui.act(async()=>pending.resolve());assert.equal(app.owned.size,0);
});


test('cancelling a dirty native close never discards its preview',async t=>{
 const app=await mount(t,true);await app.ui.act(async()=>app.emit('host.closeRequested',{requestId:'cancel-close'}));
 assert.ok(app.window.document.querySelector('[role=dialog]'));await app.click('继续编辑');
 assert.equal(app.calls.filter(c=>c.method==='files.preview.discard').length,0);
 assert.deepEqual(app.calls.filter(c=>c.method==='host.closeReady').map(c=>c.params),[{requestId:'cancel-close',approved:false}]);
 assert.deepEqual([...app.owned],[first]);
});

test('cancelled save keeps preview and close choices until a successful save precedes cleanup',async t=>{
 const app=await mount(t,true);app.state.saveCancelled=true;
 await app.ui.act(async()=>app.emit('host.closeRequested',{requestId:'save-close'}));
 const save=()=>Array.from(app.window.document.querySelectorAll('[role=dialog] button')).find(el=>el.textContent?.endsWith('保存整理稿')) as any;
 await app.ui.act(async()=>save().click());
 assert.ok(app.window.document.querySelector('[role=dialog]'));assert.equal(app.calls.some(c=>c.method==='files.preview.discard'||c.method==='host.closeReady'),false);
 app.state.saveCancelled=false;await app.ui.act(async()=>save().click());
 const relevant=app.calls.filter(c=>['document.save','files.preview.discard','host.closeReady'].includes(c.method));
 assert.deepEqual(relevant.map(c=>c.method),['document.save','document.save','files.preview.discard','host.closeReady']);
 assert.equal(relevant.at(-1)?.params.approved,true);assert.equal(app.owned.size,0);
});

test('checkpoint failure retains preview and does not approve native close',async t=>{
 const app=await mount(t,true);app.state.checkpointFailure=true;
 await app.ui.act(async()=>app.emit('host.closeRequested',{requestId:'failed-checkpoint'}));await app.click('关闭并保留恢复稿');
 assert.equal(app.calls.some(c=>c.method==='files.preview.discard'||c.method==='host.closeReady'),false);
 assert.ok(app.window.document.querySelector('[role=dialog]'));assert.deepEqual([...app.owned],[first]);
});


test('native close cannot approve in the same turn as a preview starts before busy state renders',async t=>{
 const app=await mount(t),pending=deferred<void>();app.state.nextPreview=pending.promise;
 await app.ui.act(async()=>{app.button('预览文件 two.pptx').click();app.emit('host.closeRequested',{requestId:'during-preview'})});
 assert.deepEqual(app.calls.filter(c=>c.method==='host.closeReady').map(c=>c.params),[{requestId:'during-preview',approved:false}]);
 await app.ui.act(async()=>pending.resolve());assert.deepEqual([...app.owned],[second]);
 await app.click('关闭预览');assert.equal(app.owned.size,0);
});


test('a native quote arriving after checkpoint during close cleanup cannot receive stale approval',async t=>{
 const app=await mount(t,true);await app.click('保存整理稿');
 const pending=deferred<void>();app.state.discard=()=>pending.promise;
 await app.ui.act(async()=>app.emit('host.closeRequested',{requestId:'edit-after-checkpoint'}));
 assert.equal(app.calls.filter(c=>c.method==='files.preview.discard').length,1,'cleanup starts after document protection');
 await app.ui.act(async()=>app.emit('browser.quote',{tabId:'discover',url:'https://example.com/quote',title:'Synthetic reference',text:'New edit while close is waiting',capturedAt:'2026-11-02T00:00:00Z'}));
 await app.click('插入引用');
 await app.ui.act(async()=>pending.resolve());
 assert.equal(app.calls.some(c=>c.method==='host.closeReady'&&c.params.approved===true),false);
 assert.ok(app.window.document.querySelector('[role=dialog]'),'new edits leave a retry/cancel decision');
 assert.match(app.window.document.querySelector('[data-testid=document-editor]')?.textContent??'',/New edit while close is waiting/);
 await app.click('继续编辑');
 assert.ok(app.calls.some(c=>c.method==='host.closeReady'&&c.params.approved===false));
});


test('close ownership blocks media import while preview cleanup is pending',async t=>{
 const app=await mount(t,true);await app.click('保存整理稿');const pending=deferred<void>();app.state.discard=()=>pending.promise;
 await app.ui.act(async()=>app.emit('host.closeRequested',{requestId:'close-before-media'}));
 await app.click('导入本地媒体');
 try{assert.equal(app.calls.filter(c=>c.method==='media.import').length,0);}
 finally{await app.ui.act(async()=>pending.resolve());}
});

test('native close sees a synchronous media operation before busy state commits',async t=>{
 const app=await mount(t,true),pending=deferred<unknown>();app.state.nextMediaImport=pending.promise;
 await app.ui.act(async()=>{app.button('导入本地媒体').click();app.emit('host.closeRequested',{requestId:'close-during-media'});});
 try{assert.deepEqual(app.calls.filter(c=>c.method==='host.closeReady').map(c=>c.params),[{requestId:'close-during-media',approved:false}]);}
 finally{await app.ui.act(async()=>pending.resolve({media:[],sources:[]}));}
});


test('editor remains inert while native close acknowledgement is still pending',async t=>{
 const app=await mount(t),pending=deferred<unknown>();app.state.nextCloseAck=pending.promise;
 await app.ui.act(async()=>app.emit('host.closeRequested',{requestId:'native-cleanup-pending'}));
 try{assert.ok(app.calls.some(c=>c.method==='host.closeReady'&&c.params.approved===true));assert.ok(app.window.document.querySelector('.app-shell')?.hasAttribute('inert'));}
 finally{await app.ui.act(async()=>pending.resolve({applied:true}));}
});
