import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {parseHTML} from 'linkedom';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

test('first browser frame is sent after native activation even when animation frames are held',async t=>{
 const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
 let width=400;
 window.HTMLElement.prototype.getBoundingClientRect=() => ({x:1000,y:110,width,height:500,top:110,left:1000,right:1000+width,bottom:610,toJSON(){return this}}) as DOMRect;
 const sent:Array<{method:string,params:Record<string,unknown>}>=[];
 const activateApprovals:Array<()=>void>=[];
 let frameApplied!:(state:{applied:boolean})=>void;
 const pendingFrame = new Promise<{applied:boolean}>(resolve=>{frameApplied=resolve;});
 let firstPositive=true;
 Object.assign(window,{innerWidth:1440,innerHeight:824,location:{protocol:'maviso:',href:'maviso://app/index.html'},maviso:{async request(method:string,params:Record<string,unknown>){sent.push({method,params});if(method==='browser.activate'){await new Promise<void>(resolve=>activateApprovals.push(resolve));return {active:true};}if(method==='browser.setFrame'&&params.visible&&firstPositive){firstPositive=false;return pendingFrame;}return {applied:true};}}});
 const scheduled=new Map<number,FrameRequestCallback>();
 let nextFrame=0,observers=0;
 const browserEnvironment={window,document:window.document,navigator:window.navigator,HTMLElement:window.HTMLElement,Node:window.Node,Event:window.Event,
  MessageChannel:class {port1:{onmessage?:()=>void}={};port2={postMessage:()=>setTimeout(()=>this.port1.onmessage?.(),0)}},
  requestAnimationFrame:(fn:FrameRequestCallback)=>{scheduled.set(++nextFrame,fn);return nextFrame;},cancelAnimationFrame:(id:number)=>scheduled.delete(id),
  ResizeObserver:class{ notify:()=>void; constructor(callback:()=>void){observers++;this.notify=callback;} observe(){queueMicrotask(this.notify);} disconnect(){} },IS_REACT_ACT_ENVIRONMENT:true};
 for(const [name,value] of Object.entries(browserEnvironment))Object.defineProperty(globalThis,name,{value,writable:true,configurable:true});
 const bundled=await build({stdin:{contents:`import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {BrowserPane} from './apps/workspace/src/BrowserPane.tsx';export {act};export const show=(root,visible,id='scoped')=>root.render(React.createElement(BrowserPane,{tab:{id,kind:'browser',title:'Local',url:'',draft:''},visible,update(){},report(m){throw Error(m)}}));export function mount(el){const root=createRoot(el);show(root,true);return root;}`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'node',format:'esm'});
 const stage=await mkdtemp(join(tmpdir(),'maviso-first-frame-test-')); const entry=join(stage,'browser.mjs');
 await writeFile(entry,bundled.outputFiles[0].text);
 const ui=await import(pathToFileURL(entry).href);
 let root:ReturnType<typeof ui.mount>;
 t.after(async()=>{if(root)await ui.act(async()=>root.unmount());await rm(stage,{recursive:true,force:true});});
 await ui.act(async()=>{root=ui.mount(window.document.getElementById('root'));});
 assert.equal(sent.filter(item=>item.method==='browser.activate').length,1);
 assert.equal(sent.filter(item=>item.method==='browser.setFrame').length,0);
 await ui.act(async()=>activateApprovals[0]());
 const frame=sent.find(item=>item.method==='browser.setFrame');
 assert.deepEqual(frame?.params,{tabId:'scoped',x:1000,y:110,width:400,height:500,visible:true});
 assert.equal(observers,0,'resize observation waits until the first frame is acknowledged');
 width=370;
 await ui.act(async()=>frameApplied({applied:true}));
 assert.equal(observers,1,'observation starts from geometry after acknowledgement');
 assert.equal(scheduled.size,1);
 for(const callback of scheduled.values())callback(0);
 scheduled.clear();
 assert.equal(sent.filter(item=>item.method==='browser.setFrame'&&item.params.visible).at(-1)?.params.width,370);
 await ui.act(async()=>ui.show(root,true,'leaving'));
 assert.equal(activateApprovals.length,2);
 await ui.act(async()=>ui.show(root,true,'current'));
 assert.equal(activateApprovals.length,3);
 await ui.act(async()=>activateApprovals[1]());
 assert.equal(sent.some(item=>item.method==='browser.setFrame'&&item.params.tabId==='leaving'&&item.params.visible),false);
 await ui.act(async()=>activateApprovals[2]());
 assert.equal(sent.some(item=>item.method==='browser.setFrame'&&item.params.tabId==='current'&&item.params.visible),true);
});
