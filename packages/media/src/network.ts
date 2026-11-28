/** Public-only media transport. No model credential is accepted by this module.
 * The loopback proxy protects destinations requested through it; yt-dlp must be
 * launched with its explicit --proxy URL and native HTTP/HLS/DASH downloaders.
 * This is not an OS sandbox or a guarantee about a compromised downloader.
 */
import http,{type ClientRequest,type IncomingMessage}from'node:http';
import https,{type RequestOptions}from'node:https';
import net,{isIP,type Socket}from'node:net';
import{lookup}from'node:dns/promises';
import{randomBytes,timingSafeEqual}from'node:crypto';
import{Transform}from'node:stream';

export interface PublicAddress{address:string;family:4|6}
/** Dependency seams are for tests/internal callers only, never URL/bridge input. */
export interface NetworkDependencies{
 resolve?:(hostname:string)=>Promise<PublicAddress[]>;
 secureResolve?:(hostname:string)=>Promise<PublicAddress[]>;
 request?:(secure:boolean,options:RequestOptions,callback:(response:IncomingMessage)=>void)=>ClientRequest;
 connect?:(options:{host:string;port:number;family:4|6})=>Socket;
}
const MAX_BODY=64*1024*1024,MAX_PROXY_BYTES=5*1024**3,MAX_TUNNEL_MS=600_000;
const failure=(code:string,message:string)=>Object.assign(new Error(message),{code});
const denied=()=>failure('network_destination_denied','Media destinations must resolve only to public internet addresses.');
const cancelled=()=>Object.assign(failure('cancelled','Media request cancelled.'),{name:'AbortError'});
const checkAbort=(signal?:AbortSignal)=>{if(signal?.aborted)throw cancelled();};
export function isPublicAddress(value:string):boolean{
 if(value.includes('%'))return false;const kind=isIP(value);
 if(kind===4){const[a,b,c]=value.split('.').map(Number);return !(a===0||a===10||a===127||a>=224||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&(b===168||(b===0&&(c===0||c===2))||(b===88&&c===99)))||(a===198&&(b===18||b===19||(b===51&&c===100)))||(a===203&&b===0&&c===113));}
 if(kind!==6)return false;
 // Allow global-unicast IPv6 only; reject mapped, transition and reserved ranges.
 const canonical=new URL('http://['+value+']/').hostname.slice(1,-1).toLowerCase();
 const first=parseInt(canonical.split(':')[0]||'0',16);
 const second=parseInt(canonical.split(':')[1]||'0',16);return first>=0x2000&&first<=0x3fff&&!(first===0x2001&&(second<=0x01ff||second===0x0db8))&&first!==0x2002&&first!==0x3fff;
}
function checkedURL(value:URL|string):URL{
 let url:URL;try{url=new URL(value.toString());}catch{throw denied();}
 const host=url.hostname.toLowerCase().replace(/^\[|\]$/g,'').replace(/\.$/,'');
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!host||host.includes('%')||host==='localhost'||/\.(localhost|local|internal|home|lan|onion)$/.test(host)||(!isIP(host)&&!host.includes('.')))throw denied();
 if(isIP(host)&&!isPublicAddress(host))throw denied();
 const port=Number(url.port||(url.protocol==='https:'?'443':'80'));if(!Number.isInteger(port)||port<1||port>65535)throw denied();
 // A terminal dot must not bypass either hostname policy or Host/SNI binding.
 url.hostname=isIP(host)===6?'['+host+']':host;url.hash='';return url;
}
async function timeout<T>(promise:Promise<T>,ms:number,signal?:AbortSignal):Promise<T>{let timer:ReturnType<typeof setTimeout>|undefined,abort:(()=>void)|undefined;try{return await Promise.race([promise,new Promise<T>((_,reject)=>{timer=setTimeout(()=>reject(failure('timeout','Media destination resolution timed out.')),ms);abort=()=>reject(cancelled());signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();})]);}finally{if(timer)clearTimeout(timer);if(abort)signal?.removeEventListener('abort',abort);}}
function fakeAddress(address:string):boolean{const[a,b]=address.split('.').map(Number);return a===198&&b>=18&&b<=19;}
function dnsName(value:unknown):string|undefined{
 if(typeof value!=='string'||!value||value.length>253||/[\u0000-\u0020]/.test(value))return undefined;
 const name=value.toLowerCase().replace(/\.$/,'');return name&&!name.includes('..')?name:undefined;
}
export function publicDNSAnswers(value:unknown,hostname:string,type:'A'|'AAAA'):PublicAddress[]{
 if(!value||typeof value!=='object'||(value as any).Status!==0||!Array.isArray((value as any).Answer))return[];
 const origin=dnsName(hostname);if(!origin)return[];
 const rows=(value as any).Answer.filter((row:any)=>row&&typeof row==='object')as Record<string,unknown>[];
 const names=new Set([origin]);
 for(let pass=0;pass<rows.length&&names.size<=64;pass++){
  let changed=false;
  for(const row of rows){const name=dnsName(row.name),target=dnsName(row.data);if(row.type===5&&name&&target&&names.has(name)&&!names.has(target)){names.add(target);changed=true;}}
  if(!changed)break;
 }
 return rows.flatMap(row=>{
  const name=dnsName(row.name),address=typeof row.data==='string'?row.data:'';
  return row.type===(type==='A'?1:28)&&name&&names.has(name)&&isIP(address)===(type==='A'?4:6)?[{address,family:type==='A'?4 as const:6 as const}]:[];
 });
}
async function publicDNS(hostname:string,signal?:AbortSignal):Promise<PublicAddress[]>{
 const query=async(type:'A'|'AAAA')=>new Promise<PublicAddress[]>((yes,no)=>{
  checkAbort(signal);const abort=()=>req.destroy(cancelled()),cleanup=()=>signal?.removeEventListener('abort',abort);const req=https.request({hostname:'1.1.1.1',port:443,path:'/dns-query?name='+encodeURIComponent(hostname)+'&type='+type,method:'GET',servername:'cloudflare-dns.com',agent:false,rejectUnauthorized:true,headers:{Accept:'application/dns-json',Host:'cloudflare-dns.com'}},res=>{
   if(res.statusCode!==200){cleanup();res.resume();no(failure('network','Public DNS resolution failed.'));return;}
   let size=0;const chunks:Buffer[]=[];res.on('data',chunk=>{size+=chunk.length;if(size>65536){req.destroy(failure('network','Public DNS response exceeded its limit.'));return;}chunks.push(chunk);});res.once('error',error=>{cleanup();no(error)});res.once('end',()=>{cleanup();try{const payload=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(payload.Status!==0||!Array.isArray(payload.Answer))yes([]);else yes(publicDNSAnswers(payload,hostname,type));}catch{no(failure('network','Public DNS returned an invalid response.'));}});
  });req.once('error',error=>{cleanup();no(error)});req.setTimeout(10000,()=>req.destroy(failure('timeout','Public DNS resolution timed out.')));signal?.addEventListener('abort',abort,{once:true});req.end();
 });
 const ipv4=await query('A');return ipv4.length?ipv4:query('AAAA');
}
async function resolvePublic(url:URL,deps:NetworkDependencies,signal?:AbortSignal):Promise<PublicAddress>{
 checkAbort(signal);const hostname=url.hostname.replace(/^\[|\]$/g,'');let addresses:PublicAddress[];
 if(isIP(hostname))addresses=[{address:hostname,family:isIP(hostname)as 4|6}];
 else addresses=await timeout(deps.resolve?deps.resolve(hostname):lookup(hostname,{all:true,verbatim:true}).then(rows=>rows.map(row=>({address:row.address,family:row.family as 4|6}))),10000,signal);
 checkAbort(signal);
 // TUN proxies use this benchmarking range for synthetic DNS answers; verify the real public answer over pinned HTTPS.
 if(addresses.length&&addresses.every(a=>isIP(a.address)===4&&fakeAddress(a.address)))addresses=await timeout(deps.secureResolve?deps.secureResolve(hostname):publicDNS(hostname,signal),10000,signal);
 if(!Array.isArray(addresses)||!addresses.length||addresses.length>64||addresses.some(a=>!a||!isPublicAddress(a.address)||isIP(a.address)!==a.family))throw denied();
 // No second name lookup occurs: the checked address itself becomes connect host.
 return addresses[0];
}
function requestOptions(url:URL,address:PublicAddress,method:string,headers:http.OutgoingHttpHeaders):RequestOptions{
 return{protocol:url.protocol,hostname:address.address,family:address.family,port:Number(url.port||(url.protocol==='https:'?443:80)),method,path:url.pathname+url.search,servername:url.hostname.replace(/^\[|\]$/g,''),rejectUnauthorized:true,agent:false,headers:{...headers,host:url.host,connection:'close'}};
}
const request=(deps:NetworkDependencies,secure:boolean,options:RequestOptions,callback:(response:IncomingMessage)=>void)=>deps.request?deps.request(secure,options,callback):(secure?https:http).request(options,callback);
function headerData(headers:HeadersInit|undefined):Record<string,string>{const result:Record<string,string>={};for(const[name,value]of new Headers(headers)){if(!['accept','accept-language','user-agent','range','if-range','if-none-match','if-modified-since'].includes(name))throw failure('invalid_request','Credential or unsupported media request headers are not accepted.');result[name]=value;}return result;}
function nodeResponseStream(source:Transform,onCancel:()=>void):ReadableStream<Uint8Array>{
 let controller:ReadableStreamDefaultController<Uint8Array>|undefined,cancelled=false,finished=false;
 const pump=()=>{if(cancelled||finished||!controller)return;while(controller.desiredSize!==null&&controller.desiredSize>0){const chunk=source.read()as Buffer|null;if(chunk===null)break;controller.enqueue(new Uint8Array(chunk));}};
 const detach=()=>{source.off('readable',pump);source.off('end',end);source.off('error',error);};
 const end=()=>{if(cancelled||finished)return;finished=true;detach();controller?.close();};
 const error=(failure:Error)=>{if(cancelled||finished)return;finished=true;detach();controller?.error(failure);};
 source.on('readable',pump);source.once('end',end);source.once('error',error);
 return new ReadableStream<Uint8Array>({start(value){controller=value;pump();},pull(){pump();},cancel(){if(cancelled||finished)return;cancelled=true;detach();onCancel();}});
}
export async function safeResourceFetch(value:URL,init:{signal?:AbortSignal;headers?:HeadersInit;maxBytes?:number}={},deps:NetworkDependencies={}):Promise<Response>{
 const url=checkedURL(value),headers=headerData(init.headers);const max=init.maxBytes===undefined?MAX_BODY:Math.max(1,Math.min(MAX_BODY,Math.floor(init.maxBytes)));if(!Number.isFinite(max))throw failure('invalid_request','Invalid response size limit.');const address=await resolvePublic(url,deps,init.signal);checkAbort(init.signal);
 return await new Promise<Response>((yes,no)=>{
  let upstream:IncomingMessage|undefined,body:Transform|undefined,ended=false,bodyCancelled=false;const req=request(deps,url.protocol==='https:',requestOptions(url,address,'GET',headers),res=>{
   upstream=res;const code=res.statusCode??502;
   if(code<200||code>599){const error=failure('invalid_response','Media server returned an unsupported HTTP status.');res.destroy();req.destroy();finish(error);return;}
   if(code>=300&&code<400){const error=failure('redirect_refused','Media redirects are not followed by the direct resource transport.');res.destroy();req.destroy();finish(error);return;}
   const declared=Number(res.headers['content-length']);if(Number.isFinite(declared)&&declared>max){const error=failure('response_too_large','Media response exceeds the supported size.');res.destroy();req.destroy();finish(error);return;}
   let size=0;body=new Transform({transform(chunk,_encoding,callback){size+=chunk.length;if(size>max)callback(failure('response_too_large','Media response exceeds the supported size.'));else callback(null,chunk);}});
   const responseHeaders=new Headers();for(const[name,value]of Object.entries(res.headers))if(value!==undefined&&!['set-cookie','proxy-authenticate','connection','transfer-encoding'].includes(name))responseHeaders.set(name,Array.isArray(value)?value.join(', '):value);
   body.once('error',()=>{res.destroy();req.destroy();});res.once('error',error=>body?.destroy(error));res.once('aborted',()=>body?.destroy(failure('network','Media response ended before completion.')));res.once('end',cleanup);res.once('close',()=>{if(!res.complete&&!bodyCancelled)body?.destroy(failure('network','Media response ended before completion.'));cleanup();});
   if(code===204||code===205||code===304){res.resume();yes(new Response(null,{status:code,headers:responseHeaders}));}
   else{const transformed=body,responseBody=nodeResponseStream(transformed,()=>{bodyCancelled=true;cleanup();res.unpipe(transformed);res.destroy();req.destroy();transformed.destroy();});res.pipe(transformed);yes(new Response(responseBody,{status:code,headers:responseHeaders}));}
  });
  const abort=()=>{const error=cancelled();body?.destroy(error);upstream?.destroy(error);req.destroy(error);finish(error);};
  const timer=setTimeout(()=>{const error=failure('timeout','Media resource request timed out.');body?.destroy(error);upstream?.destroy(error);req.destroy(error);finish(error);},60000);
  const cleanup=()=>{if(ended)return;ended=true;clearTimeout(timer);init.signal?.removeEventListener('abort',abort);};
  const finish=(error:Error)=>{cleanup();no(error);};
  req.once('error',()=>finish(init.signal?.aborted?cancelled():failure('network','Media resource connection failed.')));
  req.setTimeout(20000,()=>req.destroy(failure('timeout','Media connection became inactive.')));
  init.signal?.addEventListener('abort',abort,{once:true});if(init.signal?.aborted)abort();else req.end();
 });
}
function forwardedHeaders(input:http.IncomingHttpHeaders):http.OutgoingHttpHeaders{
 const excluded=new Set(['proxy-authorization','proxy-authenticate','authorization','cookie','connection','keep-alive','upgrade','te','trailer','transfer-encoding','host','x-forwarded-for','forwarded']);
 for(const token of(input.connection??'').split(','))excluded.add(token.trim().toLowerCase());
 return Object.fromEntries(Object.entries(input).filter(([key])=>!excluded.has(key)));
}
export async function createMediaProxy(options:{signal?:AbortSignal;dependencies?:NetworkDependencies}={}):Promise<{url:string;close:()=>Promise<void>}>{
 checkAbort(options.signal);const deps=options.dependencies??{},token=randomBytes(32).toString('hex'),expected=Buffer.from('Basic '+Buffer.from('maviso:'+token).toString('base64'));const sockets=new Set<Socket>();let closed=false,totalBytes=0;
 const authenticated=(req:IncomingMessage)=>{const header=req.headers['proxy-authorization'];if(typeof header!=='string'||header.length>256)return false;const value=Buffer.from(header);return value.length===expected.length&&timingSafeEqual(value,expected);};
 const track=(socket:Socket)=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));socket.setTimeout(20000,()=>socket.destroy());const timer=setTimeout(()=>socket.destroy(),MAX_TUNNEL_MS);timer.unref();socket.once('close',()=>clearTimeout(timer));};
 const consume=(size:number)=>{totalBytes+=size;if(totalBytes>MAX_PROXY_BYTES){void close();return false;}return true;};
 const server=http.createServer({maxHeaderSize:16384},(incoming,outgoing)=>{void(async()=>{
  if(closed){outgoing.writeHead(503).end();return;}if(!authenticated(incoming)){outgoing.writeHead(407,{'Proxy-Authenticate':'Basic realm="Maviso media job"','Connection':'close'}).end('Proxy authentication required.');incoming.resume();return;}
  if(!['GET','HEAD','POST'].includes(incoming.method??'')){outgoing.writeHead(405,{'Connection':'close'}).end('Method unavailable.');incoming.resume();return;}
  let url:URL,address:PublicAddress;try{url=checkedURL(incoming.url??'');address=await resolvePublic(url,deps,options.signal);if(closed||incoming.destroyed)throw cancelled();}catch{outgoing.writeHead(403,{'Connection':'close'}).end('Destination refused.');incoming.resume();return;}
  const headers=forwardedHeaders(incoming.headers);if(Number(headers['content-length']??0)>2*1024*1024){outgoing.writeHead(413,{'Connection':'close'}).end();incoming.resume();return;}
  const upstream=request(deps,url.protocol==='https:',requestOptions(url,address,incoming.method!,headers),response=>{
   const status=response.statusCode??502;
   if(status<200||status>599){response.resume();outgoing.writeHead(502,{'Connection':'close'}).end('Media upstream returned an unsupported HTTP status.');upstream.destroy();return;}
   const safeHeaders={...response.headers};delete safeHeaders['proxy-authenticate'];delete safeHeaders['proxy-authorization'];delete safeHeaders['set-cookie'];safeHeaders.connection='close';outgoing.writeHead(status,safeHeaders);
   response.on('data',chunk=>{if(!consume(chunk.length))response.destroy();});response.once('error',()=>outgoing.destroy());response.pipe(outgoing);
  });
  upstream.once('upgrade',(_response,socket)=>{socket.destroy();if(!outgoing.headersSent)outgoing.writeHead(502,{'Connection':'close'}).end('Media upgrade responses are not supported.');});
  upstream.once('socket',track);upstream.setTimeout(20000,()=>upstream.destroy());const deadline=setTimeout(()=>upstream.destroy(),MAX_TUNNEL_MS);deadline.unref();upstream.once('close',()=>clearTimeout(deadline));
  upstream.once('error',()=>{if(!outgoing.headersSent)outgoing.writeHead(502,{'Connection':'close'}).end('Media upstream unavailable.');else outgoing.destroy();});
  incoming.once('aborted',()=>upstream.destroy());outgoing.once('close',()=>upstream.destroy());let bodyBytes=0;
  incoming.on('data',chunk=>{bodyBytes+=chunk.length;if(bodyBytes>2*1024*1024){incoming.destroy();upstream.destroy();}});incoming.pipe(upstream);
 })().catch(()=>{if(!outgoing.headersSent)outgoing.writeHead(502,{'Connection':'close'}).end('Media request failed.');else outgoing.destroy();});});
 server.on('connection',socket=>{if(closed||sockets.size>=32){socket.destroy();return;}track(socket);});
 server.on('connect',(incoming,client,head)=>{void(async()=>{
  const reject=(status:number)=>{client.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);};
  if(closed){reject(503);return;}if(!authenticated(incoming)){reject(407);return;}
  let url:URL,address:PublicAddress;try{if(!incoming.url||/[/?#@\\]/.test(incoming.url))throw denied();url=checkedURL('https://'+incoming.url);if(Number(url.port||443)!==443)throw denied();address=await resolvePublic(url,deps,options.signal);if(closed||client.destroyed)throw cancelled();}catch{reject(403);return;}
  const upstream=(deps.connect??net.connect)({host:address.address,family:address.family,port:443});track(upstream);let established=false;
  upstream.once('connect',()=>{if(closed){upstream.destroy();client.destroy();return;}established=true;client.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);client.pipe(upstream);upstream.pipe(client);});
  client.on('data',chunk=>{if(!consume(chunk.length))upstream.destroy();});upstream.on('data',chunk=>{if(!consume(chunk.length))upstream.destroy();});
  upstream.once('error',()=>{if(!established)reject(502);else client.destroy();});client.once('error',()=>upstream.destroy());client.once('close',()=>upstream.destroy());upstream.once('close',()=>client.destroy());
 })().catch(()=>client.destroy());});
 server.headersTimeout=15000;server.requestTimeout=30000;server.keepAliveTimeout=1000;server.on('clientError',(_error,socket)=>socket.destroy());
 let closePromise:Promise<void>|undefined;
 const close=():Promise<void>=>{if(closePromise)return closePromise;closed=true;options.signal?.removeEventListener('abort',abort);for(const socket of sockets)socket.destroy();closePromise=new Promise<void>(resolve=>server.close(()=>resolve()));server.closeAllConnections();return closePromise;};
 const abort=()=>{void close();};
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>{server.removeListener('error',reject);resolve();});});server.on('error',()=>{void close();});
 options.signal?.addEventListener('abort',abort,{once:true});if(options.signal?.aborted){await close();throw cancelled();}
 const port=(server.address()as net.AddressInfo).port;return{url:`http://maviso:${token}@127.0.0.1:${port}`,close};
}
