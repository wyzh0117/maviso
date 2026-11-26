import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {parseHTML} from 'linkedom';
import {mkdtemp,realpath,lstat,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {WorkerService} from '../../workers/tasks/src/service.ts';
import {pdfRendererPathForTests} from '../fixtures/generation/rendering.ts';
import type {JobRecord} from '../../packages/contracts/src/index.ts';

// Real Workspace + private Worker + ModelAdapter + renderer. Only native user
// choices/credential storage and HTTP transport are fixtures. No socket opens.
async function harness(t:TestContext,options:{imageCapable?:boolean}={}) {
 const root=await realpath(await mkdtemp(path.join(tmpdir(),'maviso-synthetic-workflow-')));
 await mkdir(path.join(root,'export'));
 const originalFetch=globalThis.fetch, calls:{method:string;params:any}[]=[], http:string[]=[], events=new Map<string,Set<(p:any)=>void>>();
 const emit=(type:string,p:any)=>{for(const fn of events.get(type)??[])fn(p)};
 const state={holdOpen:undefined as Promise<void>|undefined,holdStart:undefined as Promise<void>|undefined,holdPlan:false,planStarted:false,holdDiscovery:undefined as Promise<void>|undefined,discoveryAttempt:0,aborted:false,openPath:'',savedPath:path.join(root,'draft.html'),exportDirectory:path.join(root,'export'),lease:undefined as string|undefined,imported:undefined as {media:any[];sources:any[]}|undefined,plannerContent:undefined as any[]|undefined,lastOpen:undefined as any};
 const reply=(text:string)=>new Response(JSON.stringify({choices:[{message:{content:text},finish_reason:'stop'}],model:'synthetic-model'}));
 globalThis.fetch=(async(url:RequestInfo|URL,init:RequestInit={})=>{
  const endpoint=new URL(String(url));assert.equal(endpoint.origin,'https://api.deepseek.com');const route=endpoint.pathname.replace(/^\/v1(?=\/(?:models|chat\/completions)$)/,'');http.push(route);
  const body=init.body?JSON.parse(String(init.body)):{};
  if(route==='/models')return new Response(JSON.stringify({data:[{id:'synthetic-model',name:'Synthetic model',...(options.imageCapable?{input_modalities:['text','image']}: {})}]}));
  if(route==='/v1/tools/search')return new Response(JSON.stringify({results:[{title:'Synthetic reference',url:'https://example.com/solar',summary:'Synthetic search summary'}]}));
  if(route==='/v1/tools/fetch')return new Response(JSON.stringify({title:'Synthetic reference',content:'Synthetic fetched public text.'}));
  assert.equal(route,'/chat/completions','all unlisted transport requests are blocked');
  if(state.holdPlan){state.planStarted=true;return new Promise<Response>((_resolve,reject)=>{const signal=init.signal!;const abort=()=>{state.aborted=true;reject(signal.reason)};if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});});}
  if(String(body.messages?.[0]?.content).startsWith('Plan public web research')){const attempt=++state.discoveryAttempt;if(attempt===1&&state.holdDiscovery)await state.holdDiscovery;return reply(JSON.stringify({queries:[attempt===1?'late first query':'fresh second query']}));}
  if(body.stream)return new Response('data: '+JSON.stringify({choices:[{delta:{content:'Synthetic chat answer'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
  if(String(body.messages?.[0]?.content).includes('Plan a document')) {
   const content=body.messages[1].content as any[],parts=Array.isArray(content)?content:[],payloadText=Array.isArray(content)?parts.find(part=>part.type==='text'&&part.text.startsWith('{'))?.text:content;
   state.plannerContent=Array.isArray(content)?parts:[{type:'text',text:content}];
   const data=JSON.parse(payloadText), blocks=data.sections.flatMap((s:any)=>s.blocks).filter((b:any)=>b.mediaId||b.html.replace(/<[^>]*>/g,'').trim()),plan:any={title:'Synthetic output',pages:[{id:'page-one',title:'Synthetic solar notes',body:[],blockIds:blocks.map((b:any)=>b.id),sourceIds:[...new Set(blocks.flatMap((b:any)=>b.sourceId?[b.sourceId]:[]))],mediaIds:[],layout:'text'}]};
   if(parts.some(part=>part.type==='image_url'))plan.visualDesign={backgroundColor:'#FFFFFF',textColor:'#111111',accentColor:'#2563EB',rationale:'Synthetic fixture colors derived from the selected test image.'};
   return reply(JSON.stringify(plan));
  }
  return reply('{"queries":["synthetic solar notes"]}');
 }) as typeof fetch;
 const stages:string[]=[];
 const service=new WorkerService(event=>{if(event.type==='job.updated'&&event.payload.kind==='generate')stages.push(event.payload.stage);emit(event.type,event.payload)});
 const renderer=pdfRendererPathForTests();
 const resources=renderer==='pdftoppm'?path.resolve('dist/Maviso.app/Contents/Resources'):path.dirname(path.dirname(renderer));
 await service.handle('initialize',{dataRoot:path.join(root,'data'),tools:{sofficePath:path.join(resources,'Runtime/bin/soffice'),ffmpegPath:path.join(resources,'Runtime/bin/ffmpeg'),ffprobePath:path.join(resources,'Runtime/bin/ffprobe'),pdfRendererPath:renderer}});
 let models:any={connections:[],credentialStates:{}};
 const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
 Object.defineProperty(window.document,'oninput',{value:null,configurable:true});
 Object.assign(window,{innerWidth:1440,innerHeight:900,location:{protocol:'maviso:',href:'maviso://app/'},localStorage:{getItem:()=>null,setItem:()=>{}},getSelection:()=>null,requestAnimationFrame:(f:()=>void)=>setTimeout(f,0),cancelAnimationFrame:clearTimeout,ResizeObserver:class{observe(){}disconnect(){}}});
 Object.defineProperty(globalThis,'MessageChannel',{value:class{port1:{onmessage?:()=>void}={};port2={postMessage:()=>setTimeout(()=>this.port1.onmessage?.(),0)}},configurable:true,writable:true});
 for(const [k,v]of Object.entries({window,document:window.document,navigator:window.navigator,HTMLElement:window.HTMLElement,Node:window.Node,Event:window.Event,MouseEvent:window.Event,DOMParser:window.DOMParser,localStorage:window.localStorage,requestAnimationFrame:window.requestAnimationFrame,cancelAnimationFrame:window.cancelAnimationFrame,ResizeObserver:window.ResizeObserver,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,k,{value:v,configurable:true,writable:true});
 window.maviso={request:async(method:string,params:any={})=>{
  calls.push({method,params:structuredClone(params)});
  if(method==='host.ready')return {theme:'light',recovery:[]};
  if(method==='models.list')return structuredClone(models);
  if(method==='models.discoverDraft'){
   state.lease=params.draftToken;
   const result=await service.handle('models.catalog',{...params,credential:'fixture-only-not-a-provider-credential'});
   return {status:'ready',models:result,credentialReady:true,leasePending:true,manualFallbackAllowed:false};
  }
  if(method==='models.discardDraft'){state.lease=undefined;return {discarded:true};}
  if(method==='models.save'){
   assert.equal(params.draftToken,state.lease);state.lease=undefined;
   models={connections:[params.connection],defaultId:params.connection.id,credentialStates:{[params.connection.id]:'set'}};return structuredClone(models);
  }
  if(method==='document.save')return service.handle(method,{...params,targetPath:state.savedPath});
  if(method==='document.open'){if(state.holdOpen)await state.holdOpen;state.lastOpen=await service.handle(method,{...params,inputPath:state.openPath,resourceRoot:root});return state.lastOpen;}
  if(method==='outputs.save')return service.handle(method,{...params,targetDirectory:state.exportDirectory});
  if(method==='media.import'){
   state.imported=await service.handle(method,{...params,inputPaths:[path.resolve('tests/fixtures/generation/poster.png'),path.resolve('tests/fixtures/generation/alternate.png')]}) as {media:any[];sources:any[]};
   return state.imported;
  }
  if(method==='tasks.start'){
   if(state.holdStart)await state.holdStart;
   return service.handle(method,{...params,connection:models.connections[0],credential:'fixture-only-not-a-provider-credential'});
  }
  if(['host.state','host.closeReady','browser.setFrame'].includes(method))return {applied:true};
  if(method.startsWith('host.recoveryDismissedRefs.'))return {refs:[]};
  return service.handle(method,params);
 },on:(type:string,fn:(p:any)=>void)=>{const set=events.get(type)??new Set();set.add(fn);events.set(type,set);return()=>set.delete(fn)}} as any;
 const built=await build({stdin:{contents:`import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {Workspace} from './apps/workspace/src/Workspace.tsx';export {act};export function mount(el){const root=createRoot(el);root.render(React.createElement(Workspace));return root}`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'esm',platform:'browser',define:{'process.env.NODE_ENV':'"development"'}});
 const file=path.join(root,'ui.mjs');await writeFile(file,built.outputFiles[0].text);const ui=await import(pathToFileURL(file).href);let mounted:any;
 t.after(async()=>{if(mounted)await ui.act(async()=>mounted.unmount());await service.shutdown();state.lease=undefined;globalThis.fetch=originalFetch;await rm(root,{recursive:true,force:true});});
 await ui.act(async()=>{mounted=ui.mount(window.document.getElementById('root'))});
 const button=(name:string)=>{const node=Array.from(window.document.querySelectorAll('button')).find(n=>n.getAttribute('aria-label')===name||n.textContent?.trim()===name) as any;assert.ok(node,'button: '+name);return node;};
 const click=async(name:string)=>ui.act(async()=>{const node=button(name);node.click();if(node.getAttribute('type')==='submit')node.closest('form')?.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await new Promise(resolve=>setTimeout(resolve,5))});
 const field=(name:string)=>window.document.querySelector(`[aria-label="${name}"]`)??Array.from(window.document.querySelectorAll('label.field')).find(n=>n.querySelector('span')?.textContent===name)?.querySelector('input,textarea,select');
 const set=async(name:string,value:string)=>ui.act(async()=>{const n=field(name) as any;assert.ok(n,'field: '+name);if(n.tagName==='SELECT')Object.defineProperty(n,'value',{value,configurable:true,writable:true});else{if(n.tagName==='INPUT'&&!n.getAttribute('type'))n.setAttribute('type','text');const proto=n.tagName==='TEXTAREA'?window.HTMLTextAreaElement.prototype:window.HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value')?.set?.call(n,value);if(n.tagName==='INPUT'&&n.getAttribute('type')==='number')Object.defineProperty(n,'valueAsNumber',{value:Number(value),configurable:true});}n.dispatchEvent(new window.Event('input',{bubbles:true}));n.dispatchEvent(new window.Event('change',{bubbles:true}));});
 const wait=async(check:()=>boolean,description:string,timeout=30000)=>{const until=Date.now()+timeout;while(!check()&&Date.now()<until){const failed=service.jobs.list().find(j=>j.status==='failed');if(failed)assert.fail('synthetic '+failed.kind+' failed: '+failed.error?.code+'; stages='+stages.join(','));await ui.act(async()=>{await new Promise(resolve=>setTimeout(resolve,20))});}assert.ok(check(),description+'; notice='+window.document.querySelector('.notice')?.textContent+'; task='+window.document.querySelector('.job-inline')?.textContent+'; errors='+window.document.querySelector('.inline-error')?.textContent);};
 const setup=async()=>{await set('API 协议','deepseek');await click('输入 API Key 并获取模型');assert.ok(field('模型 ID'),'synthetic catalog succeeded; error='+window.document.querySelector('.model-discovery-error')?.textContent+'; connection='+JSON.stringify(calls.find(c=>c.method==='models.discoverDraft')?.params.connection));await click('保存模型配置');assert.equal(calls.filter(c=>c.method==='models.save').length,1,'configured connection saved before AI use');await click('新建空白稿');await wait(()=>!!window.document.querySelector('[data-testid=document-editor]'),'new synthetic document initialized');};
 return {root,window,ui,calls,http,state,service,emit,button,click,field,set,wait,setup};
}

test('ordinary workspace config → discovery → adopted-source generation → export/save/reopen uses production modules', {timeout:90000}, async t=>{
 const a=await harness(t,{imageCapable:true});await a.setup();
 assert.equal(a.state.lease,undefined);assert.equal(a.window.document.querySelector('input[type=password]'),null);
 await a.ui.act(async()=>{(a.window.document.querySelector('.insert-row button') as any).click()});
 const editable=a.window.document.querySelector('.content-block .editable')!;editable.innerHTML='<p>Synthetic adopted solar content, cost 123.40.</p>';
 await a.ui.act(async()=>{editable.dispatchEvent(new a.window.Event('focusout',{bubbles:true}))});
 await a.set('检索关键词','synthetic solar');
 await a.click('开始检索');await a.wait(()=>!!a.window.document.querySelector('.resource-card'),'real discovery result reaches the UI');
 await a.set('检索关键词','changed synthetic query');assert.equal(a.window.document.querySelector('.resource-card'),null,'changing the query immediately invalidates old results');
 await a.set('检索关键词','synthetic solar');assert.equal(a.window.document.querySelector('.resource-card'),null,'returning to the old query does not revive an invalidated result');
 await a.click('开始检索');await a.wait(()=>!!a.window.document.querySelector('.resource-card'),'a fresh result belongs to the current query');
 assert.equal(a.window.document.querySelectorAll('[data-testid=document-editor] [data-media-id]').length,0,'a result is not automatically adopted');
 await a.click('插入本节');
 await a.click('导入本地媒体');await a.wait(()=>a.state.imported?.media.length===2,'two tracked synthetic images were imported and decoded by the Worker');
 const poster=a.state.imported!.media.find(m=>m.title==='poster.png')!,alternate=a.state.imported!.media.find(m=>m.title==='alternate.png')!;
 const posterSource=a.state.imported!.sources.find(s=>s.id===poster.sourceId)!,alternateSource=a.state.imported!.sources.find(s=>s.id===alternate.sourceId)!;
 const posterBytes=await readFile(path.resolve('tests/fixtures/generation/poster.png')),alternateBytes=await readFile(path.resolve('tests/fixtures/generation/alternate.png'));
 const sha256=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex'),posterHash=sha256(posterBytes),alternateHash=sha256(alternateBytes);
 assert.equal(poster.state,'verified');
 assert.equal(poster.verification?.decoded,true);
 assert.equal(poster.verification?.sha256,posterHash);
 assert.ok(poster.verification?.toolVersions?.ffmpeg);
 assert.equal(alternate.state,'verified');
 assert.equal(alternate.verification?.sha256,alternateHash);
 assert.equal(posterSource.title,'poster.png');
 assert.equal(alternateSource.title,'alternate.png');
 const posterCard=Array.from(a.window.document.querySelectorAll('.library-card')).find(card=>card.querySelector('h3')?.textContent==='poster.png')!;
 await a.ui.act(async()=>{(posterCard.querySelector('.card-actions button') as any).click()});
 await a.ui.act(async()=>a.emit('host.action',{action:'stage.generate'}));
 await a.set('输出格式','html');await a.set('听众／受众','Synthetic colleagues');await a.set('希望记住的一句话 · 必填','Use adopted sources only.');await a.set('目标页数','1');
 await a.set('视觉参考图',poster.id);
 const referenceSelect=a.field('视觉参考图') as any;
 assert.equal(referenceSelect.value,poster.id);
 assert.equal(referenceSelect.querySelectorAll('option[value="'+poster.id+'"]').length,1);
 assert.ok(referenceSelect.querySelector('option[value="'+alternate.id+'"]'));
 await a.wait(()=>!a.button('生成预览').disabled,'generation available after media import',5000);
 await a.ui.act(async()=>{a.button('生成预览').click();a.button('生成预览').click()});
 const submitted=a.calls.find(c=>c.method==='tasks.start'&&c.params.kind==='generate');assert.ok(submitted,'generation task started; notice='+a.window.document.querySelector('.notice')?.textContent+'; error='+a.window.document.querySelector('.inline-error')?.textContent+'; stage='+a.window.document.querySelector('[data-testid=stage-generate]')?.textContent+'; disabled='+a.button('生成预览').disabled+'; calls='+a.calls.map(c=>c.method).join(','));assert.equal(submitted.params.input.brief.format,'html');assert.equal(submitted.params.input.brief.targetPages,1);
 assert.deepEqual(submitted.params.input.brief.referenceImageIds,[poster.id]);
 await a.wait(()=>!!a.window.document.querySelector('.actual-preview'),'actual rendered output preview',60000);
 assert.equal(a.calls.filter(c=>c.method==='tasks.start'&&c.params.kind==='generate').length,1);
 const generate=a.calls.find(c=>c.method==='tasks.start'&&c.params.kind==='generate')!;
 assert.equal(generate.params.input.snapshot.sources.some((s:any)=>s.url==='https://example.com/solar'),true);
 const plannerParts=a.state.plannerContent!;
 const plannerText=plannerParts.filter(part=>part.type==='text').map(part=>part.text).join('\n');
 const imageParts=plannerParts.filter(part=>part.type==='image_url');
 assert.equal(imageParts.length,1,'only the explicitly selected image is sent as image data');
 const imageURL=imageParts[0].image_url.url as string;
 assert.equal(imageURL,'data:image/png;base64,'+posterBytes.toString('base64'));
 assert.deepEqual(Buffer.from(imageURL.slice(imageURL.indexOf(',')+1),'base64'),posterBytes);
 assert.ok(plannerText.includes(poster.id));
 assert.ok(plannerText.includes(posterHash));
 assert.ok(!plannerText.includes(alternate.id));
 assert.ok(!plannerText.includes('alternate.png'));
 assert.ok(!plannerText.includes(alternateHash));
 assert.equal('credential' in generate.params,false,'renderer never supplies credentials');
 const completed=a.service.jobs.list().find(j=>j.kind==='generate'&&j.status==='succeeded')!;const outputRoot=await a.service.handle('document.root',{documentRef:generate.params.documentRef}) as {root:string};
 for(const output of (completed.result as any).outputs){const info=await lstat(path.join(outputRoot.root,output.relativePath));assert.ok(info.isFile()&&!info.isSymbolicLink(),'published output must be an ordinary file: '+output.relativePath);}
 await a.click('导出文件');await a.wait(()=>a.calls.some(c=>c.method==='outputs.save'),'export called');
 await a.wait(()=>a.window.document.querySelector('.notice')?.textContent?.includes('导出')===true,'actual export completed');
 const names=await readdir(a.state.exportDirectory);assert.equal(names.length,1);const exportedRoot=path.join(a.state.exportDirectory,names[0]);
 const exportedHTML=await readFile(path.join(exportedRoot,'document.html'),'utf8');
 assert.match(exportedHTML,/123\.40/);
 assert.ok(exportedHTML.includes('Synthetic reference'));
 assert.ok(exportedHTML.includes('https://example.com/solar'));
 assert.ok(exportedHTML.includes(`assets/${posterHash}.png`));
 assert.ok(!exportedHTML.includes(alternateHash));
 const exportedImage=await readFile(path.join(exportedRoot,'assets',posterHash+'.png'));
 assert.equal(sha256(exportedImage),posterHash);
 assert.equal((completed.result as any).outputs.some((output:any)=>output.relativePath.endsWith('/assets/'+posterHash+'.png')),true);
 await a.ui.act(async()=>a.emit('host.action',{action:'stage.organize'}));
 await a.ui.act(async()=>a.emit('host.action',{action:'primary'}));await a.wait(()=>a.calls.some(c=>c.method==='document.save'),'save called');
 await a.wait(()=>a.window.document.querySelector('.save-state')?.textContent?.includes('已保存')===true,'save acknowledged');
 const savedHTML=await readFile(a.state.savedPath,'utf8');
 assert.match(savedHTML,/123\.40/);
 assert.ok(savedHTML.includes(`assets/${posterHash}.png`));
 assert.ok(savedHTML.includes('poster.png'));
 a.state.openPath=a.state.savedPath;await a.ui.act(async()=>a.emit('host.action',{action:'open'}));
 await a.wait(()=>a.calls.some(c=>c.method==='document.open'),'native-approved reopen');
 await a.wait(()=>a.window.document.querySelector('[data-testid=document-editor]')?.textContent?.includes('123.40')===true,'saved synthetic content reopened');
 await a.wait(()=>a.window.document.querySelector('.save-state.importing')===null,'native reopen operation completed before exit');
 const reopenedImage=a.state.lastOpen.snapshot.media.find((m:any)=>m.kind==='image'&&m.title==='poster.png');
 assert.ok(reopenedImage);
 assert.equal(reopenedImage.state,'verified');
 assert.equal(reopenedImage.verification?.sha256,posterHash);
 const reopenedSource=a.state.lastOpen.snapshot.sources.find((s:any)=>s.id===reopenedImage.sourceId);
 assert.ok(reopenedSource);
 assert.equal(reopenedSource.title,'poster.png');
 const reopenedRoot=await a.service.handle('document.root',{documentRef:a.state.lastOpen.documentRef}) as {root:string};
 const reopenedBytes=await readFile(path.join(reopenedRoot.root,reopenedImage.relativePath));
 assert.equal(sha256(reopenedBytes),posterHash);
 assert.equal(JSON.stringify(a.calls).includes('fixture-only-not-a-provider-credential'),false);
 assert.deepEqual(new Set(a.http),new Set(['/models','/chat/completions','/v1/tools/search','/v1/tools/fetch']));
 await a.ui.act(async()=>a.emit('host.closeRequested',{requestId:'clean-close'}));
 await a.wait(()=>a.calls.some(c=>c.method==='host.closeReady'&&c.params.approved===true),'normal clean exit approval');
});

test('native quit while tasks.start is unresolved denies close until task ownership is known',async t=>{
 const a=await harness(t);await a.setup();let release!:()=>void;a.state.holdStart=new Promise<void>(resolve=>{release=resolve});
 await a.click('开始检索');
 assert.equal(a.calls.filter(c=>c.method==='tasks.start').length,1,'a real task start RPC must be pending before testing quit; methods='+a.calls.map(c=>c.method).join(',')+'; error='+a.window.document.querySelector('.inline-error')?.textContent+'; doc='+!!a.window.document.querySelector('[data-testid=document-editor]'));
 await a.ui.act(async()=>a.emit('host.closeRequested',{requestId:'pending-start-close'}));
 try {assert.deepEqual(a.calls.filter(c=>c.method==='host.closeReady').map(c=>c.params),[{requestId:'pending-start-close',approved:false}]);}
 finally {a.state.holdStart=undefined;await a.ui.act(async()=>release());}
});

test('discovery cancellation aborts synthetic HTTP and cannot apply a late resource',async t=>{
 const a=await harness(t);await a.setup();a.state.holdPlan=true;await a.click('开始检索');await a.wait(()=>a.state.planStarted,'planner reached transport');
 await a.click('取消');await a.wait(()=>a.state.aborted,'production adapter abort signal');
 await a.wait(()=>a.window.document.querySelector('.job-inline.cancelled')!==null,'cancelled job is terminal in UI');
 assert.equal(a.window.document.querySelector('.resource-card'),null);
 assert.equal(a.calls.filter(c=>c.method==='tasks.start').length,1);
});

test('a late discovery result cannot replace the current query context',async t=>{
 const a=await harness(t);await a.setup();let release!:()=>void;a.state.holdDiscovery=new Promise<void>(resolve=>{release=resolve});
 try{
  await a.set('检索关键词','first query');await a.click('开始检索');await a.wait(()=>a.state.discoveryAttempt===1,'first discovery reached the held planner');
  await a.set('检索关键词','second query');assert.equal(a.button('开始检索').disabled,false,'changing context does not leave the new search blocked by the old start');
  await a.click('开始检索');await a.wait(()=>!!a.window.document.querySelector('.resource-card'),'fresh second query completed');
  assert.deepEqual(Array.from(a.window.document.querySelectorAll('.query-list button')).map(node=>node.textContent),['fresh second query']);
  release();await a.wait(()=>a.service.jobs.list().filter(job=>job.kind==='discover'&&job.status==='succeeded').length===2,'late first discovery reached a terminal state');
  await a.ui.act(async()=>{await new Promise(resolve=>setTimeout(resolve,25))});
  assert.deepEqual(Array.from(a.window.document.querySelectorAll('.query-list button')).map(node=>node.textContent),['fresh second query'],'late first result is not applied');
 }finally{release()}
});


test('closing a chat with a pending start keeps its task owner visible',async t=>{
 const a=await harness(t);await a.setup();let release!:()=>void;a.state.holdStart=new Promise<void>(resolve=>{release=resolve});
 await a.click('新增工作页');await a.click('新对话');await a.set('聊天草稿','Synthetic question');await a.click('发送');
 assert.equal(a.calls.filter(c=>c.method==='tasks.start').length,1);
 await a.click('关闭 对话 1');
 try {assert.ok(a.window.document.querySelector('[aria-label="关闭 对话 1"]'),'pending task must retain its chat tab');}
 finally {a.state.holdStart=undefined;await a.ui.act(async()=>release());}
});


test('native close owns the operation slot until approval and blocks a concurrent task start',async t=>{
 const a=await harness(t);await a.setup();let release!:()=>void;a.state.holdStart=new Promise<void>(resolve=>{release=resolve});
 await a.ui.act(async()=>{a.emit('host.closeRequested',{requestId:'close-owner'});const node=a.button('开始检索');node.closest('form').dispatchEvent(new a.window.Event('submit',{bubbles:true,cancelable:true}));});
 try {assert.equal(a.calls.filter(c=>c.method==='tasks.start').length,0,'no AI start may cross an active close');}
 finally {a.state.holdStart=undefined;await a.ui.act(async()=>release());}
});



test('chat close uses bound synchronous task ownership before React commits the job ID',async t=>{
 const a=await harness(t);await a.setup();a.state.holdPlan=true;
 await a.click('新增工作页');await a.click('新对话');await a.set('聊天草稿','Synthetic bound-start question');
 await a.ui.act(async()=>{
  a.button('发送').click();
  for(let tick=0;tick<30;tick++)await Promise.resolve();
  assert.equal(a.state.planStarted,true,'provider fetch is active after start binding');
  a.button('关闭 对话 1').click();
 });
 assert.ok(a.window.document.querySelector('[aria-label="关闭 对话 1"]'));
 assert.ok(a.window.document.querySelector('[aria-labelledby="close-chat-title"]'),'running job requires a cancellation choice');
});


for(const input of ['body','title'] as const)test(`successful document replacement checkpoints late old ${input} input before unmount`,async t=>{
 const a=await harness(t);await a.setup();await a.ui.act(async()=>{(a.window.document.querySelector('.insert-row button') as any).click()});
 const oldRef=a.calls.find(c=>c.method==='document.new')!;assert.ok(oldRef);
 const opened=a.service.jobs.list();void opened;
 const checkpointBefore=a.calls.filter(c=>c.method==='document.checkpoint').length;
 a.state.openPath=path.join(a.root,'new.html');await writeFile(a.state.openPath,'<h1>New synthetic file</h1><p>Replacement contents</p>');
 let release!:()=>void;a.state.holdOpen=new Promise<void>(resolve=>{release=resolve});
 await a.ui.act(async()=>a.emit('host.action',{action:'open'}));
 await a.wait(()=>a.calls.filter(c=>c.method==='document.open').length===1,'native open is in flight');
 const node=a.window.document.querySelector(input==='body'?'.content-block .editable':'[aria-label="文档标题"]') as any;assert.ok(node);
 if(input==='body'){node.innerHTML='<p>Late old draft text survives</p>';node.dispatchEvent(new a.window.Event('input',{bubbles:true}));}
 else node.value='Late old draft title survives';
 Object.defineProperty(a.window.document,'activeElement',{value:{blur:()=>node.dispatchEvent(new a.window.Event('focusout',{bubbles:true}))},configurable:true});
 await a.ui.act(async()=>{release();await new Promise(resolve=>setTimeout(resolve,30))});
 await a.wait(()=>a.window.document.querySelector('[data-testid=document-editor]')?.textContent?.includes('Replacement contents')===true,'new document eventually opens');
 const checkpoints=a.calls.filter(c=>c.method==='document.checkpoint').slice(checkpointBefore);
 assert.ok(checkpoints.some(c=>JSON.stringify(c.params.snapshot).includes(input==='body'?'Late old draft text survives':'Late old draft title survives')),'final old draft must be durable before replacement');
});
