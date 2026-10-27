import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {parseHTML} from 'linkedom';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {ModelConnection} from '../../packages/models/src/types.ts';

for(const firstConnection of [true,false])test(`${firstConnection?'first':'existing'} native-confirmed reordered/normalized settings enable credentials while failed, cancelled and concurrent drafts survive`,async(t)=>{
 const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
 Object.assign(window,{location:{protocol:'maviso:',href:'maviso://app/'}});
 Object.defineProperty(window.document,'oninput',{value:null,configurable:true});
 Object.defineProperty(globalThis,'MessageChannel',{value:class{port1:{onmessage?:()=>void}={};port2={postMessage:()=>setTimeout(()=>this.port1.onmessage?.(),0)}},configurable:true,writable:true});
 for(const [name,value] of Object.entries({window,document:window.document,navigator:window.navigator,HTMLElement:window.HTMLElement,Node:window.Node,Event:window.Event,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
 const connection:ModelConnection={id:'native-config',name:'Public synthetic',provider:'deepseek',protocol:'openai',baseURL:'https://api.deepseek.com',model:'deepseek-flash',credentialOrigin:'https://api.deepseek.com',timeoutMs:60000,maxOutputTokens:256};
 let server:{connections:ModelConnection[];defaultId?:string;credentialStates:Record<string,string>}={connections:firstConnection?[]:[connection],defaultId:firstConnection?undefined:connection.id,credentialStates:{[connection.id]:'missing'}};
 let mode:'save'|'cancel'|'fail'|'pending'='save',release:(()=>void)|undefined;
 const notices:string[]=[];
 const nativeSaved=(input:ModelConnection)=>Object.fromEntries(Object.entries({...input,baseURL:input.baseURL.replace(/\/+$/,''),model:input.model.trim(),credentialOrigin:new URL(input.baseURL).origin}).sort(([a],[b])=>a.localeCompare(b))) as unknown as ModelConnection;
 Object.assign(window,{maviso:{request:async(method:string,params:{connection:ModelConnection;setDefault:boolean})=>{
  assert.equal(method,'models.save');
  if(mode==='cancel')return null;if(mode==='fail')throw new Error('Synthetic save refusal');
  if(mode==='pending')await new Promise<void>(resolve=>{release=resolve});
  server={...server,connections:[nativeSaved(params.connection)],defaultId:params.setDefault?params.connection.id:server.defaultId};return structuredClone(server);
 }}});
 const bundle=await build({stdin:{contents:`import React,{act,useState} from 'react';import {createRoot} from 'react-dom/client';import {ModelSettings} from './apps/workspace/src/ModelSettings.tsx';export {act};function Harness({initial,read,report}){const [models,setModels]=useState(initial);return React.createElement(ModelSettings,{models,reload:async()=>setModels(read()),report,run:async()=>undefined,cancel:async()=>{},jobs:{}})}export function mount(el,initial,read,report){const root=createRoot(el);root.render(React.createElement(Harness,{initial,read,report}));return root}`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'esm',platform:'browser',define:{'process.env.NODE_ENV':'"development"'}});
 const directory=await mkdtemp(join(tmpdir(),'maviso-model-save-')),file=join(directory,'test.mjs');await writeFile(file,bundle.outputFiles[0].text);const ui=await import(pathToFileURL(file).href);let root:any;
 t.after(async()=>{if(root)await ui.act(async()=>root.unmount());await rm(directory,{recursive:true,force:true})});
 await ui.act(async()=>{root=ui.mount(window.document.getElementById('root'),server,()=>structuredClone(server),(message:string)=>notices.push(message))});
 const button=(title:string)=>Array.from(window.document.querySelectorAll('button')).find(e=>e.textContent===title) as any;
 const input=(title:string)=>Array.from(window.document.querySelectorAll('label.field')).find(e=>e.querySelector('span')?.textContent===title)!.querySelector('input') as any;
 const set=async(title:string,value:string)=>{await ui.act(async()=>{const field=input(title);if(!field.getAttribute('type'))field.setAttribute('type','text');Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value')!.set!.call(field,value);field.dispatchEvent(new window.Event('input',{bubbles:true}))})};
 const dirty=()=>window.document.querySelector('.connection-footer .muted')!.textContent==='有未保存更改';
 if(firstConnection){await ui.act(async()=>button('添加连接').click());await set('配置名称','Public synthetic');}
 await set('Base URL','https://api.deepseek.com/');await set('模型 ID',' deepseek-flash ');assert.equal(dirty(),true);
 await ui.act(async()=>button('保存连接').click());
 assert.equal(dirty(),false,'native normalization and JSON key ordering must not create a phantom draft');
 assert.equal(input('Base URL').value,'https://api.deepseek.com');assert.equal(input('模型 ID').value,'deepseek-flash');
 assert.equal(button('在安全窗口中设置').disabled,false);assert.equal(button('验证能力').disabled,false);
 await set('模型 ID','draft-after-save');mode='fail';await ui.act(async()=>button('保存连接').click());
 assert.equal(input('模型 ID').value,'draft-after-save');assert.equal(dirty(),true);assert.equal(notices.at(-1),'Synthetic save refusal');
 mode='cancel';const priorNotices=notices.length;await ui.act(async()=>button('保存连接').click());
 assert.equal(input('模型 ID').value,'draft-after-save');assert.equal(dirty(),true);assert.equal(notices.slice(priorNotices).some(n=>n.includes('已保存')),false,'cancel must not acknowledge a saved configuration');
 mode='pending';await ui.act(async()=>button('保存连接').click());await set('模型 ID','typed-during-save');
 assert.ok(release);await ui.act(async()=>{release!();await new Promise(resolve=>setTimeout(resolve,0))});
 assert.equal(server.connections[0].model,'draft-after-save');assert.equal(input('模型 ID').value,'typed-during-save','native save completion must not erase newer input');assert.equal(dirty(),true);assert.equal(button('在安全窗口中设置').disabled,true);
});
