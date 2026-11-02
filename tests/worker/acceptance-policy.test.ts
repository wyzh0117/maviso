import test from'node:test';import assert from'node:assert/strict';import{createAcceptanceFetch}from'../../workers/tasks/src/acceptance-policy.ts';import{ModelAdapter}from'../../packages/models/src/deepseek.ts';
test('acceptance fetch enforces actual total request ceiling, exact official recipient and safe event fields',async()=>{let calls=0;const events:any[]=[];const fetcher=createAcceptanceFetch({maximumModelRequests:2,allowedModelOrigin:'https://api.deepseek.com'},async(_input,init)=>{calls++;assert.equal(init?.redirect,'error');return new Response('{}')},e=>events.push(e));await assert.rejects(fetcher('https://evil.example/chat/completions',{headers:{Authorization:'Bearer synthetic-secret'}}));assert.equal(calls,0);await fetcher('https://api.deepseek.com/models');await fetcher('https://api.deepseek.com/chat/completions',{method:'POST',headers:{Authorization:'Bearer synthetic-secret'},body:'private-prompt'});await assert.rejects(fetcher('https://api.deepseek.com/models'),{code:'acceptance_budget'});assert.equal(calls,2);assert(!JSON.stringify(events).includes('secret'));assert(!JSON.stringify(events).includes('prompt'));assert.equal(events.at(-1).count,2);assert.throws(()=>createAcceptanceFetch({maximumModelRequests:17,allowedModelOrigin:'https://api.deepseek.com'}));});
test('zero-budget isolated acceptance rejects the first provider request before transport',async()=>{let calls=0;const fetcher=createAcceptanceFetch({maximumModelRequests:0,allowedModelOrigin:'https://api.deepseek.com'},async()=>{calls++;return new Response('{}')});await assert.rejects(fetcher('https://api.deepseek.com/models'),{code:'acceptance_budget'});assert.equal(calls,0);});
test('bounded live acceptance allows only the two exact model endpoints',async()=>{
 let calls=0;const fetcher=createAcceptanceFetch({maximumModelRequests:2,allowedModelOrigin:'https://api.deepseek.com'},async()=>{calls++;return new Response('{}')});
 for(const path of ['/v1/tools/search','/v1/tools/fetch','/models/other','/chat/completions/other','/v1/tools/anything','/v1/models','/v1/chat/completions']){
  await assert.rejects(fetcher('https://api.deepseek.com'+path),{code:'acceptance_endpoint'},path);
 }
 await assert.rejects(fetcher('https://api.deepseek.com/models',{method:'POST'}),{code:'acceptance_endpoint'});
 await assert.rejects(fetcher('https://api.deepseek.com/chat/completions',{method:'GET'}),{code:'acceptance_endpoint'});
 await assert.rejects(fetcher(new Request('https://api.deepseek.com/models',{method:'POST'})),{code:'acceptance_endpoint'});
 await assert.rejects(fetcher(new Request('https://api.deepseek.com/chat/completions',{method:'GET'})),{code:'acceptance_endpoint'});
 assert.equal(calls,0,'rejected endpoints must not reach transport');
 await fetcher('https://api.deepseek.com/models');
 await fetcher('https://api.deepseek.com/chat/completions',{method:'POST'});
 await assert.rejects(fetcher('https://api.deepseek.com/chat/completions',{method:'POST'}),{code:'acceptance_budget'});
 assert.equal(calls,2,'the model-list plus text-completion budget is exactly two requests');
 assert.throws(()=>createAcceptanceFetch({maximumModelRequests:3,allowedModelOrigin:'https://api.deepseek.com'}),'live acceptance budget cannot exceed two requests');
});
test('live acceptance requires one catalog GET before one completion POST and rejects duplicates',async()=>{
 let calls=0;const newFetcher=()=>createAcceptanceFetch({maximumModelRequests:2,allowedModelOrigin:'https://api.deepseek.com'},async()=>{calls++;return new Response('{}')});
 const outOfOrder=newFetcher();await assert.rejects(outOfOrder('https://api.deepseek.com/chat/completions',{method:'POST'}),{code:'acceptance_sequence'});assert.equal(calls,0);
 const fetcher=newFetcher();await fetcher('https://api.deepseek.com/models');await assert.rejects(fetcher('https://api.deepseek.com/models'),{code:'acceptance_sequence'});await fetcher('https://api.deepseek.com/chat/completions',{method:'POST'});await assert.rejects(fetcher('https://api.deepseek.com/chat/completions',{method:'POST'}),{code:'acceptance_budget'});assert.equal(calls,2);
});
test('live gate prevents the model adapter from retrying a 429 catalog request',async()=>{
 const calls:Array<{path:string;method:string}>=[];const guarded=createAcceptanceFetch({maximumModelRequests:2,allowedModelOrigin:'https://api.deepseek.com'},async(input,init)=>{const url=new URL(input instanceof Request?input.url:String(input));calls.push({path:url.pathname,method:String(init?.method??'GET')});return new Response('',{status:429,headers:{'retry-after':'0'}})});
 const adapter=new ModelAdapter({id:'test',name:'Test',provider:'deepseek',protocol:'openai',baseURL:'https://api.deepseek.com',model:'synthetic-model',credentialOrigin:'https://api.deepseek.com',timeoutMs:1000,maxOutputTokens:128},'synthetic-secret',{fetch:guarded});
 await assert.rejects(adapter.listModels());assert.deepEqual(calls,[{path:'/models',method:'GET'}]);
});
test('live gate prevents the model adapter from retrying a 503 completion request',async()=>{
 const calls:Array<{path:string;method:string}>=[];const guarded=createAcceptanceFetch({maximumModelRequests:2,allowedModelOrigin:'https://api.deepseek.com'},async(input,init)=>{const url=new URL(input instanceof Request?input.url:String(input));const method=String(init?.method??'GET');calls.push({path:url.pathname,method});if(url.pathname==='/models')return new Response(JSON.stringify({data:[{id:'synthetic-model',input_modalities:['text'],output_modalities:['text']}]}),{headers:{'content-type':'application/json'}});return new Response('',{status:503,headers:{'retry-after':'0'}})});
 const adapter=new ModelAdapter({id:'test',name:'Test',provider:'deepseek',protocol:'openai',baseURL:'https://api.deepseek.com',model:'synthetic-model',credentialOrigin:'https://api.deepseek.com',timeoutMs:1000,maxOutputTokens:128},'synthetic-secret',{fetch:guarded});
 await adapter.listModels();await assert.rejects(adapter.complete({messages:[{role:'user',content:'synthetic'}]}));assert.deepEqual(calls,[{path:'/models',method:'GET'},{path:'/chat/completions',method:'POST'}]);
});


test('formal Keychain UI scope preserves exact official routes and the real sixteen-request ceiling',async()=>{
 let calls=0;const events:any[]=[];
 const policy={maximumModelRequests:16,allowedModelOrigin:'https://api.deepseek.com',scope:'formal-keychain-ui-v1'} as any;
 const guarded=createAcceptanceFetch(policy,async(_input,init)=>{calls++;assert.equal(init?.redirect,'error');return new Response('{}')},event=>events.push(event));
 for(const [path,method] of [['/models','GET'],['/chat/completions','POST'],['/v1/tools/search','POST'],['/v1/tools/fetch','POST']])await guarded('https://api.deepseek.com'+path,{method});
 for(let i=4;i<16;i++)await guarded('https://api.deepseek.com/chat/completions',{method:'POST'});
 await assert.rejects(guarded('https://api.deepseek.com/models'),{code:'acceptance_budget'});assert.equal(calls,16);assert.deepEqual(events.map(e=>e.count),Array.from({length:16},(_,i)=>i+1));assert(events.every(e=>e.maximum===16));
});

test('formal scope fails closed for foreign recipients, credentials in URLs and non-allowlisted routes',async()=>{
 let calls=0;const guarded=createAcceptanceFetch({maximumModelRequests:16,allowedModelOrigin:'https://api.deepseek.com',scope:'formal-keychain-ui-v1'} as any,async()=>{calls++;return new Response('{}')});
 for(const url of ['http://api.deepseek.com/models','https://evil.example/models','https://user@api.deepseek.com/models','https://api.deepseek.com/models?q=x','https://api.deepseek.com/models#fragment'])await assert.rejects(guarded(url));
 for(const [path,method] of [['/v1/files','POST'],['/models','POST'],['/v1/tools/search','GET'],['/chat/completions/other','POST']])await assert.rejects(guarded('https://api.deepseek.com'+path,{method}));
 assert.equal(calls,0);assert.throws(()=>createAcceptanceFetch({maximumModelRequests:16,allowedModelOrigin:'https://api.deepseek.com',scope:'unknown'} as any));
});

test('formal scope stops all subsequent dispatch after invalid authentication or insufficient balance',async()=>{
 for(const status of [401,402]){let calls=0;const guarded=createAcceptanceFetch({maximumModelRequests:16,allowedModelOrigin:'https://api.deepseek.com',scope:'formal-keychain-ui-v1'} as any,async()=>{calls++;return new Response('',{status})});
  assert.equal((await guarded('https://api.deepseek.com/models')).status,status);
  await assert.rejects(guarded('https://api.deepseek.com/chat/completions',{method:'POST'}),{code:'acceptance_terminal'});assert.equal(calls,1);
 }
});

test('formal request outcomes record only bounded status/category/phase/duration without secret inputs',async()=>{
 const outcomes:any[]=[];let calls=0;
 const guarded=createAcceptanceFetch({maximumModelRequests:16,allowedModelOrigin:'https://api.deepseek.com',scope:'formal-keychain-ui-v1'},async()=>{
  calls++;if(calls===2)throw Object.assign(new Error('sensitive-provider-body-AND-synthetic-secret'),{cause:'sensitive'});
  return new Response('sensitive-provider-body',{status:calls===1?400:200});
 },()=>{},outcome=>outcomes.push(outcome));
 await guarded('https://api.deepseek.com/chat/completions',{method:'POST',headers:{Authorization:'Bearer synthetic-secret'},body:'sensitive-prompt'});
 await assert.rejects(guarded('https://api.deepseek.com/models'));
 await guarded('https://api.deepseek.com/models');
 assert.equal(outcomes.length,3);
 assert.deepEqual(outcomes.map(({count,phase,httpStatus,errorCategory})=>({count,phase,httpStatus,errorCategory})),[
  {count:1,phase:'response_headers',httpStatus:400,errorCategory:'invalid_request'},
  {count:2,phase:'transport_failure',httpStatus:null,errorCategory:'network'},
  {count:3,phase:'response_headers',httpStatus:200,errorCategory:null}
 ]);
 for(const event of outcomes){assert.ok(Number.isSafeInteger(event.elapsedMs)&&event.elapsedMs>=0);assert.deepEqual(Object.keys(event).sort(),['count','maximum','method','path','phase','httpStatus','errorCategory','elapsedMs'].sort())}
 assert.equal(/sensitive-provider-body|synthetic-secret|sensitive-prompt|Authorization/i.test(JSON.stringify(outcomes)),false);
});
