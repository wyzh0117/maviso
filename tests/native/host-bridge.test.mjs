import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const script=readFileSync(new URL('../../apps/macos/Sources/MavisoNative/Resources/HostBridge.js',import.meta.url),'utf8');
function boot(){const posted=[],timers=[];const window={webkit:{messageHandlers:{mavisoHost:{postMessage:r=>posted.push(r)}}},dispatchEvent(){}};window.top=window;vm.runInNewContext(script,{window,location:{protocol:'maviso:',host:'app'},setTimeout:(f,ms)=>{timers.push(ms);return timers.length},clearTimeout(){},CustomEvent:class {}});return{host:window.maviso,posted,timers};}
test('mutating native operations wait for authoritative completion instead of timing out before picker or import',async()=>{const{host,posted,timers}=boot();const result=host.request('document.open',{});assert.deepEqual(timers,[]);host.receive({id:posted[0].id,result:{documentRef:'ok'}});assert.equal((await result).documentRef,'ok');});
test('quick native controls remain bounded and typed error codes are retained',async()=>{const{host,posted,timers}=boot();const promise=host.request('browser.reload',{});assert.deepEqual(timers,[15000]);host.receive({id:posted[0].id,error:{code:'resource_grant_required',message:'Select resource folder'}});await assert.rejects(promise,e=>e.code==='resource_grant_required');});
