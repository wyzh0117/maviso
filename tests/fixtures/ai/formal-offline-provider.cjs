// Test fixture only. Never opens a socket or falls back to a real transport.
// It reads only synthetic prompt bodies, never headers, environment or credentials.
const reply=text=>new Response(JSON.stringify({model:'deepseek-flash',choices:[{message:{content:text},finish_reason:'stop'}],usage:{prompt_tokens:0,completion_tokens:0}}),{headers:{'content-type':'application/json'}});
async function offlineFetch(input,init={}){
 const url=new URL(input instanceof Request?input.url:String(input));
 if(url.origin!=='https://api.deepseek.com'||url.username||url.password||url.search||url.hash)throw Error('offline fixture refused recipient');
 const route=url.pathname.replace(/^\/v1(?=\/(?:models|chat\/completions)$)/,'');const method=String(init.method??'GET').toUpperCase();
 if(route==='/models'&&method==='GET')return new Response(JSON.stringify({object:'list',data:[{id:'deepseek-flash',name:'Offline synthetic model',input_modalities:['text','image'],output_modalities:['text']}]}));
 if(method!=='POST')throw Error('offline fixture refused method');const body=JSON.parse(String(init.body??'{}'));
 if(route==='/v1/tools/search')return new Response(JSON.stringify({results:[{title:'Offline synthetic reference',url:'https://example.com/synthetic-reference',summary:'Original synthetic reference text, used only in the offline fixture.'}]}));
 if(route==='/v1/tools/fetch')return new Response(JSON.stringify({title:'Offline synthetic reference',content:'Original synthetic fetched content. No public page was fetched.'}));
 if(route!=='/chat/completions')throw Error('offline fixture refused route');
 if(body.model==='maviso-invalid-model-for-acceptance')return new Response('{}',{status:400});
 const messages=body.messages??[],system=messages.find(m=>m.role==='system')?.content??'',user=messages.find(m=>m.role==='user')?.content??'';
 const userText=typeof user==='string'?user:user.filter(p=>p.type==='text').map(p=>p.text).join('\n');
 if(userText.includes('List integers slowly'))return new Promise((_resolve,reject)=>{const signal=init.signal;const abort=()=>reject(signal?.reason??new DOMException('Cancelled','AbortError'));if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true})});
 if(body.stream)return new Response('data: '+JSON.stringify({choices:[{delta:{content:'OK'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 if(String(system).includes('Plan a document')){
  const raw=typeof user==='string'?user:user.find(p=>p.type==='text')?.text;const data=JSON.parse(raw);const required=new Set(data.requirements.requiredBlockIds??[]);const blocks=data.sections.flatMap(s=>s.blocks).filter(b=>b.mediaId||String(b.html).replace(/<[^>]*>/g,'').trim()||required.has(b.id));const n=data.requirements.targetPages;
  if(!Number.isInteger(n)||n<1||n>20)throw Error('offline fixture refused page count');
  return reply(JSON.stringify({title:'Offline synthetic document',visualDesign:{backgroundColor:'#FFFFFF',textColor:'#111111',accentColor:'#3366CC',rationale:'Synthetic offline palette; no model visual understanding is claimed.'},pages:Array.from({length:n},(_,i)=>({id:'offline-page-'+i,title:i?'Synthetic continuation':'Synthetic content',body:i?['Synthetic continuation']:[],blockIds:i?[]:blocks.map(b=>b.id),sourceIds:i?[]:data.sources.map(s=>s.id),mediaIds:[],layout:'text'}))}));
 }
 if(userText.includes('MAVISO_CAPABILITY_OK'))return reply('MAVISO_CAPABILITY_OK');
 if(userText.includes('"ok":true'))return reply('{"ok":true}');
 if(Array.isArray(user)&&user.some(p=>p.type==='image_url'))return reply('A synthetic blue and red image.');
 return reply('{"queries":["synthetic offline reference"]}');
}
function installOfflineNetworkGuard(report=()=>{}){
 const net=require('node:net'),dgram=require('node:dgram'),dns=require('node:dns');
 const counts={installed:true,blockedConnectAttempts:0,blockedDatagramAttempts:0,blockedDNSAttempts:0};
 const snapshot=()=>({...counts});
 const refused=kind=>function(){counts[kind]++;report(snapshot());throw Object.assign(new Error('Offline fixture refuses socket transport'),{code:'OFFLINE_SOCKET_REFUSED'})};
 net.Socket.prototype.connect=refused('blockedConnectAttempts');
 dgram.Socket.prototype.send=refused('blockedDatagramAttempts');
 dgram.Socket.prototype.connect=refused('blockedDatagramAttempts');
 for(const target of [dns,dns.promises])for(const name of ['lookup','lookupService','resolve','resolve4','resolve6','resolveAny','resolveCaa','resolveCname','resolveMx','resolveNaptr','resolveNs','resolvePtr','resolveSoa','resolveSrv','resolveTxt','reverse'])if(typeof target[name]==='function')target[name]=refused('blockedDNSAttempts');
 report(snapshot());return snapshot;
}
module.exports={offlineFetch,installOfflineNetworkGuard};
