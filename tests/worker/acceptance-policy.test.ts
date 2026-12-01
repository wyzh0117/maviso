import test from'node:test';import assert from'node:assert/strict';import{readFileSync}from'node:fs';import{createAcceptanceFetch}from'../../workers/tasks/src/acceptance-policy.ts';import{ModelAdapter}from'../../packages/models/src/deepseek.ts';
test('native formal harness omits an empty path prefix so the official DeepSeek policy is valid',async()=>{
 // main.swift derives pathPrefix = URL(baseURL).path with a trailing slash removed, so the
 // official DeepSeek origin yields "" rather than a nil prefix. The harness must therefore
 // OMIT the key: forwarding "" is rejected as an invalid private acceptance policy, which
 // stopped the offline synthetic flow before any catalog request could be made.
 const source=readFileSync('apps/macos/Tests/MavisoIntegrationTest/FormalLiveGate.swift','utf8');
 assert.match(source,/func formalAcceptancePolicy\(maximum:Int,origin:String,pathPrefix:String\)->\[String:Any\]/);
 assert.match(source,/if !pathPrefix\.isEmpty\{policy\["allowedModelPathPrefix"\]=pathPrefix\}/,'a non-empty prefix is forwarded unchanged');
 // main.swift's separate unscoped full-gate live policy also derives its prefix from the base URL
 // (and is empty for the default DeepSeek target), but that path is explicitly parked for this
 // Qwen-only closure and remains untouched. The Qwen-bound invalid-key gate keeps its literal
 // /compatible-mode/v1 form.
 assert.match(source,/"allowedModelPathPrefix":modelTarget\.pathPrefix,"scope":"invalid-key-v1"/,'the invalid-key gate keeps its literal prefix');
 const formalStart=source.indexOf('func runFormalOnly(secret:String)async{'),formalEnd=source.indexOf('func runFormalNativeGate(',formalStart);
 assert.ok(formalStart>=0&&formalEnd>formalStart,'runFormalOnly must exist before runFormalNativeGate');
 const formalOnly=source.slice(formalStart,formalEnd);
 assert.match(formalOnly,/acceptancePolicy:formalAcceptancePolicy\(maximum:17,origin:modelTarget\.origin,pathPrefix:modelTarget\.pathPrefix\)/);
 assert.doesNotMatch(formalOnly,/"allowedModelPathPrefix":modelTarget\.pathPrefix/,'the raw derived prefix must never be forwarded verbatim by the formal flow');
 assert.doesNotMatch(formalOnly,/"allowedModelPathPrefix"/,'the formal flow must not set the key literally at all');
 const main=readFileSync('apps/macos/Tests/MavisoIntegrationTest/main.swift','utf8');
 assert.match(main,/var pathPrefix:String\{URL\(string:baseURL\)!\.path\.replacingOccurrences\(of:"\/\+\$",with:""\)\}/);
 for(const baseURL of ['https://api.deepseek.com','https://api.deepseek.com/v1','https://maas.qianwenaiapi.com/compatible-mode/v1']){
  const prefix=new URL(baseURL).pathname.replace(/\/+$/,'');
  const policy:any={maximumModelRequests:17,allowedModelOrigin:new URL(baseURL).origin,scope:'formal-keychain-ui-v1'};
  if(prefix!=='')policy.allowedModelPathPrefix=prefix;
  assert.equal(typeof createAcceptanceFetch(policy,async()=>new Response('{}')),'function',baseURL);
 }
 let calls=0;
 const formal=createAcceptanceFetch({maximumModelRequests:17,allowedModelOrigin:'https://api.deepseek.com',scope:'formal-keychain-ui-v1'},async()=>{calls++;return new Response('{}')});
 for(const [path,method] of [['/v1/models','GET'],['/v1/chat/completions','POST'],['/v1/tools/search','POST'],['/v1/tools/fetch','POST'],['/models','GET'],['/chat/completions','POST']])await formal('https://api.deepseek.com'+path,{method});
 assert.equal(calls,6);
 assert.throws(()=>createAcceptanceFetch({maximumModelRequests:17,allowedModelOrigin:'https://api.deepseek.com',allowedModelPathPrefix:'',scope:'formal-keychain-ui-v1'}),/Invalid private acceptance policy/);
 let prefixedCalls=0;
 const prefixed=createAcceptanceFetch({maximumModelRequests:17,allowedModelOrigin:'https://api.deepseek.com',allowedModelPathPrefix:'/v1',scope:'formal-keychain-ui-v1'},async()=>{prefixedCalls++;return new Response('{}')});
 await prefixed('https://api.deepseek.com/v1/models');
 await assert.rejects(prefixed('https://api.deepseek.com/v1/tools/search',{method:'POST'}),{code:'acceptance_endpoint'},'official tools stay bound to the empty-prefix form');
 await assert.rejects(prefixed('https://api.deepseek.com/models'),{code:'acceptance_endpoint'});
 assert.equal(prefixedCalls,1);
});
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


test('formal Keychain UI scope preserves exact official routes and the real seventeen-request ceiling',async()=>{
 let calls=0;const events:any[]=[];
 const policy={maximumModelRequests:17,allowedModelOrigin:'https://api.deepseek.com',scope:'formal-keychain-ui-v1'} as any;
 const guarded=createAcceptanceFetch(policy,async(_input,init)=>{calls++;assert.equal(init?.redirect,'error');return new Response('{}')},event=>events.push(event));
 assert.throws(()=>createAcceptanceFetch({...policy,maximumModelRequests:16}),/Invalid private acceptance policy/,'formal sixteen is no longer the exact required maximum');
 assert.doesNotThrow(()=>createAcceptanceFetch({...policy,maximumModelRequests:17}),'formal seventeen is the exact required maximum');
 assert.throws(()=>createAcceptanceFetch({...policy,maximumModelRequests:18}),/Invalid private acceptance policy/,'formal eighteen exceeds the exact required maximum');
 for(const [path,method] of [['/models','GET'],['/chat/completions','POST'],['/v1/tools/search','POST'],['/v1/tools/fetch','POST']])await guarded('https://api.deepseek.com'+path,{method});
 for(let i=4;i<17;i++)await guarded('https://api.deepseek.com/chat/completions',{method:'POST'});
 assert.equal(calls,17);assert.deepEqual(events.map(e=>e.count),Array.from({length:17},(_,i)=>i+1));assert(events.every(e=>e.maximum===17));
 const observed=events.length;
 await assert.rejects(guarded('https://api.deepseek.com/models'),{code:'acceptance_budget'});
 assert.equal(calls,17,'the refused eighteenth request must not reach transport');assert.equal(events.length,observed,'the refused eighteenth request must not be observed');
});

test('formal scope fails closed for foreign recipients, credentials in URLs and non-allowlisted routes',async()=>{
 let calls=0;const guarded=createAcceptanceFetch({maximumModelRequests:17,allowedModelOrigin:'https://api.deepseek.com',scope:'formal-keychain-ui-v1'} as any,async()=>{calls++;return new Response('{}')});
 for(const url of ['http://api.deepseek.com/models','https://evil.example/models','https://user@api.deepseek.com/models','https://api.deepseek.com/models?q=x','https://api.deepseek.com/models#fragment'])await assert.rejects(guarded(url));
 for(const [path,method] of [['/v1/files','POST'],['/models','POST'],['/v1/tools/search','GET'],['/chat/completions/other','POST']])await assert.rejects(guarded('https://api.deepseek.com'+path,{method}));
 assert.equal(calls,0);assert.throws(()=>createAcceptanceFetch({maximumModelRequests:17,allowedModelOrigin:'https://api.deepseek.com',scope:'unknown'} as any));
});

test('formal scope stops all subsequent dispatch after invalid authentication or insufficient balance',async()=>{
 for(const status of [401,402]){let calls=0;const guarded=createAcceptanceFetch({maximumModelRequests:17,allowedModelOrigin:'https://api.deepseek.com',scope:'formal-keychain-ui-v1'} as any,async()=>{calls++;return new Response('',{status})});
  assert.equal((await guarded('https://api.deepseek.com/models')).status,status);
  await assert.rejects(guarded('https://api.deepseek.com/chat/completions',{method:'POST'}),{code:'acceptance_terminal'});assert.equal(calls,1);
 }
});

test('compatible acceptance preserves a prefixed model origin and exact two-request sequence',async()=>{
 const origin='https://maas.qianwenaiapi.com',prefix='/compatible-mode/v1';let calls=0;const fetcher=createAcceptanceFetch({maximumModelRequests:2,allowedModelOrigin:origin,allowedModelPathPrefix:prefix},async()=>{calls++;return new Response('{}')});
 await assert.rejects(fetcher('https://api.deepseek.com/models'),{code:'acceptance_recipient'});
 await assert.rejects(fetcher(origin+'/models'),{code:'acceptance_endpoint'});
 await fetcher(origin+prefix+'/models');
 await assert.rejects(fetcher(origin+'/compatible-mode/v1/models'),{code:'acceptance_sequence'});
 await fetcher(origin+'/compatible-mode/v1/chat/completions',{method:'POST'});
 await assert.rejects(fetcher(origin+'/compatible-mode/v1/chat/completions',{method:'POST'}),{code:'acceptance_budget'});
 assert.equal(calls,2);assert.throws(()=>createAcceptanceFetch({maximumModelRequests:2,allowedModelOrigin:origin,allowedModelPathPrefix:'/v1/../admin'}));
});
test('public research bypasses the credentialed model acceptance transport',async()=>{
 let modelCalls=0,publicCalls=0;const guarded=createAcceptanceFetch({maximumModelRequests:2,allowedModelOrigin:'https://maas.qianwenaiapi.com'},async()=>{modelCalls++;return new Response('{}')});
 const publicFetch:typeof fetch=async input=>{publicCalls++;const url=new URL(input instanceof Request?input.url:String(input));assert.equal(url.hostname,'www.bing.com');assert.equal(new Headers(input instanceof Request?input.headers:undefined).has('authorization'),false);return new Response('<li class="b_algo"><h2><a href="https://example.com/">Public</a></h2><div class="b_caption"><p>Excerpt</p></div></li>',{headers:{'content-type':'text/html'}})};
 const adapter=new ModelAdapter({id:'qwen',name:'Qwen',provider:'openai-compatible',protocol:'openai',baseURL:'https://maas.qianwenaiapi.com/compatible-mode/v1',model:'qwen3.8-flash',credentialOrigin:'https://maas.qianwenaiapi.com',timeoutMs:1000,maxOutputTokens:128},'synthetic-secret',{fetch:guarded,publicFetch,lookup:async()=>[{address:'93.184.216.34',family:4}]});
 const rows=await adapter.search('public example',1);assert.equal(rows[0].url,'https://example.com/');assert.equal(modelCalls,0);assert.equal(publicCalls,1);
});

test('formal request outcomes record only bounded status/category/phase/duration without secret inputs',async()=>{
 const outcomes:any[]=[];let calls=0;
 const guarded=createAcceptanceFetch({maximumModelRequests:17,allowedModelOrigin:'https://api.deepseek.com',scope:'formal-keychain-ui-v1'},async()=>{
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

test('invalid-key scope permits exactly one Qwen catalog GET and no retry or completion',async()=>{
 const origin='https://maas.qianwenaiapi.com',prefix='/compatible-mode/v1';let calls=0;
 const guarded=createAcceptanceFetch({maximumModelRequests:1,allowedModelOrigin:origin,allowedModelPathPrefix:prefix,scope:'invalid-key-v1'},async()=>{calls++;return new Response('',{status:401})});
 await assert.rejects(guarded(origin+prefix+'/chat/completions',{method:'POST'}),{code:'acceptance_endpoint'});
 await assert.rejects(guarded(origin+prefix+'/models',{method:'POST'}),{code:'acceptance_endpoint'});
 await assert.rejects(guarded('https://api.deepseek.com/models'),{code:'acceptance_recipient'});
 assert.equal(calls,0);
 assert.equal((await guarded(origin+prefix+'/models')).status,401);
 await assert.rejects(guarded(origin+prefix+'/models'),{code:'acceptance_terminal'});
 assert.equal(calls,1);
 for(const maximumModelRequests of [0,2,6,16])assert.throws(()=>createAcceptanceFetch({maximumModelRequests,allowedModelOrigin:origin,allowedModelPathPrefix:prefix,scope:'invalid-key-v1'}));
 assert.throws(()=>createAcceptanceFetch({maximumModelRequests:1,allowedModelOrigin:'https://api.deepseek.com',scope:'invalid-key-v1'}));
 assert.throws(()=>createAcceptanceFetch({maximumModelRequests:1,allowedModelOrigin:origin,allowedModelPathPrefix:'/v1',scope:'invalid-key-v1'}));
});

test('generation-race scope permits only six exact Qwen completion requests',async()=>{
 const origin='https://maas.qianwenaiapi.com',prefix='/compatible-mode/v1';let calls=0;
 const guarded=createAcceptanceFetch({maximumModelRequests:6,allowedModelOrigin:origin,allowedModelPathPrefix:prefix,scope:'generation-race-v1'},async()=>{calls++;return new Response('{}')});
 await assert.rejects(guarded(origin+prefix+'/models'),{code:'acceptance_endpoint'});
 await assert.rejects(guarded(origin+'/v1/tools/search',{method:'POST'}),{code:'acceptance_endpoint'});
 await assert.rejects(guarded(origin+prefix+'/chat/completions',{method:'GET'}),{code:'acceptance_endpoint'});
 assert.equal(calls,0);
 for(let index=0;index<6;index++)await guarded(origin+prefix+'/chat/completions',{method:'POST'});
 await assert.rejects(guarded(origin+prefix+'/chat/completions',{method:'POST'}),{code:'acceptance_budget'});
 assert.equal(calls,6);
 for(const maximumModelRequests of [0,1,2,5,7,16])assert.throws(()=>createAcceptanceFetch({maximumModelRequests,allowedModelOrigin:origin,allowedModelPathPrefix:prefix,scope:'generation-race-v1'}));
 assert.throws(()=>createAcceptanceFetch({maximumModelRequests:6,allowedModelOrigin:'https://api.deepseek.com',scope:'generation-race-v1'}));
 assert.throws(()=>createAcceptanceFetch({maximumModelRequests:6,allowedModelOrigin:origin,allowedModelPathPrefix:'/v1',scope:'generation-race-v1'}));
});
