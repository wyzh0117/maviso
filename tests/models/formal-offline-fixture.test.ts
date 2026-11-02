import test from'node:test';import assert from'node:assert/strict';import{createRequire}from'node:module';
import{ModelAdapter,type ModelConnection}from'../../packages/models/src/index.ts';import{planGeneration}from'../../packages/generation/src/planning.ts';import{sampleRequest}from'../fixtures/generation/sample.ts';
const{offlineFetch}=createRequire(import.meta.url)('../fixtures/ai/formal-offline-provider.cjs');
const config:ModelConnection={id:'offline',name:'Synthetic',provider:'deepseek',protocol:'openai',baseURL:'https://api.deepseek.com',credentialOrigin:'https://api.deepseek.com',model:'deepseek-flash',maxOutputTokens:4096,timeoutMs:1000};
test('offline native provider drives real adapter capability/chat/research/plan/error contracts without network',async()=>{
 const adapter=new ModelAdapter(config,'OFFLINE_INVALID_MODEL_FIXTURE',{fetch:offlineFetch});
 const report=await adapter.checkCapabilities({includeImage:true,imageDataURL:'data:image/png;base64,iVBORw0KGgo='});for(const name of ['authentication','text','structuredOutput','image'] as const)assert.equal(report[name].status,'verified');
 let streamed='';const chat=await adapter.complete({messages:[{role:'user',content:'Synthetic question'}],onDelta:x=>{streamed+=x}});assert.equal(chat.text,'OK');assert.equal(streamed,'OK');
 const found=await adapter.search('synthetic',1);assert.equal(found.length,1);assert.equal((await adapter.fetchPage(found[0].url)).url,found[0].url);
 const planned=await planGeneration(sampleRequest(),adapter);assert.ok(planned.pages.length>0);assert.equal(planned.visualDesign?.backgroundColor,'#FFFFFF');
 const bad=new ModelAdapter({...config,model:'maviso-invalid-model-for-acceptance'},'OFFLINE_INVALID_MODEL_FIXTURE',{fetch:offlineFetch});await assert.rejects(bad.complete({messages:[{role:'user',content:'Synthetic error'}]}),{code:'invalid_request',status:400});
 await assert.rejects(offlineFetch('https://outside.example/models'),/fixture/);
});

test('offline Worker transport guard refuses TCP/TLS/UDP before any operating-system socket call',async()=>{
 const {spawnSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');const fixture=fileURLToPath(new URL('../fixtures/ai/formal-offline-provider.cjs',import.meta.url));
 const child=spawnSync(process.execPath,['-e',`const assert=require('node:assert/strict'),fixture=require(process.argv[1]);assert.equal(typeof fixture.installOfflineNetworkGuard,'function');const stats=fixture.installOfflineNetworkGuard();for(const run of [()=>require('node:net').connect({host:'127.0.0.1',port:9}),()=>require('node:tls').connect({host:'127.0.0.1',port:9}),()=>require('node:dgram').createSocket('udp4').send('synthetic',9,'127.0.0.1'),()=>require('node:dns').lookup('offline.invalid'),()=>require('node:dns').promises.resolve('offline.invalid')])assert.throws(run,{code:'OFFLINE_SOCKET_REFUSED'});console.log(JSON.stringify(stats()));`,fixture],{encoding:'utf8',timeout:5000});
 assert.equal(child.status,0,child.stderr);const result=JSON.parse(child.stdout);assert.equal(result.installed,true);assert.equal(result.blockedConnectAttempts,2);assert.equal(result.blockedDatagramAttempts,1);assert.equal(result.blockedDNSAttempts,2);
});
