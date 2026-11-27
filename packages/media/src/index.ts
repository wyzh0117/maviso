import{safeResourceFetch,createMediaProxy}from'./network.ts';
import{trackProcessGroup}from'../../process/src/groups.ts';
import {spawn} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,rm,stat,rename,mkdir,readdir,writeFile,lstat} from 'node:fs/promises';
import {isIP} from 'node:net';
import {sanitizeContentHTML} from '../../document/src/index.ts';
import {dirname,join,extname,resolve,relative} from 'node:path';
import type {MediaAsset,MediaCaptureState,MediaVerification} from '../../contracts/src/index.ts';
export interface MediaTools {ffmpegPath:string;ffprobePath:string;ytDlpPath?:string;nodePath?:string;signal?:AbortSignal}
export interface MediaExpectation {duration?:number;tracks?:string[];fragmentsExpected?:number;fragmentsDownloaded?:number;formatId?:string;protocol?:string}
function abort():Error{return Object.assign(new Error('Media task cancelled'),{name:'AbortError',code:'cancelled'});}
export async function runTool(executable:string,args:string[],options:{signal?:AbortSignal;cwd?:string;timeoutMs?:number;onLine?:(line:string)=>void}={}):Promise<string>{
 if(options.signal?.aborted)throw abort();
 return new Promise((yes,no)=>{
  let output='',size=0,ended=false,timedOut=false,stopping=false;const lineBuffers={stdout:'',stderr:''};const line=(kind:'stdout'|'stderr',text:string)=>{const combined=lineBuffers[kind]+text;const parts=combined.split(/[\r\n]+/);lineBuffers[kind]=parts.pop()??'';for(const value of parts)options.onLine?.(value);};const child=spawn(executable,args,{cwd:options.cwd,shell:false,detached:process.platform!=='win32',env:{PATH:dirname(executable)+':/usr/bin:/bin',HOME:options.cwd??'/tmp',TMPDIR:options.cwd??'/tmp',LANG:'en_US.UTF-8'},stdio:['ignore','pipe','pipe']});
  const untrack=trackProcessGroup(child.pid);child.once('error',untrack);let killer:ReturnType<typeof setTimeout>|undefined;
  const kill=()=>{if(stopping)return;stopping=true;try{process.platform==='win32'?child.kill('SIGTERM'):process.kill(-child.pid!,'SIGTERM');}catch{}killer=setTimeout(()=>{try{process.platform==='win32'?child.kill('SIGKILL'):process.kill(-child.pid!,'SIGKILL');}catch{}},500);killer.unref();};
  const timer=setTimeout(()=>{timedOut=true;kill();},options.timeoutMs??120000);timer.unref();
  options.signal?.addEventListener('abort',kill,{once:true});
  const finish=(error?:Error)=>{if(ended)return;ended=true;clearTimeout(timer);for(const value of Object.values(lineBuffers))if(value)options.onLine?.(value);options.signal?.removeEventListener('abort',kill);error?no(error):yes(output);};
  child.stdout.on('data',b=>{size+=b.length;if(size>8*1024*1024){kill();return;}const text=b.toString();output+=text;line('stdout',text);});
  child.stderr.on('data',b=>{size+=b.length;if(size>8*1024*1024)kill();line('stderr',b.toString());});
  child.on('error',()=>finish(Object.assign(new Error('Required packaged media tool is unavailable'),{code:'tool_unavailable'})));
  child.on('close',code=>{if(stopping&&child.pid&&process.platform!=='win32'){try{process.kill(-child.pid,'SIGKILL');}catch{}}if(killer)clearTimeout(killer);untrack();if(options.signal?.aborted)return finish(abort());if(timedOut)return finish(Object.assign(new Error('Media tool timeout'),{code:'timeout'}));if(code!==0||size>8*1024*1024)return finish(Object.assign(new Error('Media tool rejected or could not complete this file'),{code:'media_failed'}));finish();});
 });
}
async function sha256(file:string):Promise<string>{const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');}
export function expectedFromMetadata(info:any):MediaExpectation{
 if(info?.is_live===true||info?.live_status==='is_live'||info?.live_status==='is_upcoming')throw new Error('Live content is not a complete video');
 if(info?.has_drm===true||info?.requested_formats?.some((f:any)=>f.has_drm))throw new Error('DRM protected media is not downloadable');
 const selected=Array.isArray(info?.requested_formats)?info.requested_formats:[info];const tracks=new Set<string>();
 for(const f of selected){if(f?.vcodec&&f.vcodec!=='none')tracks.add('video');if(f?.acodec&&f.acodec!=='none')tracks.add('audio');}
 return {duration:typeof info?.duration==='number'&&Number.isFinite(info.duration)&&info.duration>0?info.duration:undefined,tracks:[...tracks],formatId:typeof info?.format_id==='string'?info.format_id:undefined,protocol:typeof info?.protocol==='string'?info.protocol:undefined};
}
export function strictDownloadArguments(url:string,outDir:string,ffmpegPath:string,nodePath?:string):string[]{
 return ['--ignore-config','--no-plugin-dirs','--no-remote-components','--no-js-runtimes',...(nodePath?['--js-runtimes','node:'+nodePath]:[]),'--no-playlist','--abort-on-error','--abort-on-unavailable-fragments','--downloader','dash,m3u8:native','--retries','2','--fragment-retries','2','--socket-timeout','20','--no-continue','--no-overwrites','--ffmpeg-location',dirname(ffmpegPath),'--format','bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best','--merge-output-format','mp4','--paths',outDir,'--output','media.%(ext)s','--newline','--progress','--progress-template','download:MVPROGRESS:%(info.format_id)s:%(progress.fragment_index)s:%(progress.fragment_count)s','--print','after_move:filepath','--',url];
}
export async function verifyMedia(file:string,expected:MediaExpectation,tools:MediaTools,options:{localFile?:boolean}={}):Promise<{state:MediaCaptureState;verification:MediaVerification}>{
 if(tools.signal?.aborted)throw abort();
 const info=await lstat(file);if(info.isSymbolicLink()||!info.isFile()||info.size<1||info.size>5*1024**3)throw new Error('Invalid media file size');
 const args=['-v','error','-protocol_whitelist','file,pipe','-show_format','-show_streams','-of','json',file];
 const probe=JSON.parse(await runTool(tools.ffprobePath,args,{signal:tools.signal}));
 const actualTracks=[...new Set<string>((probe.streams??[]).map((s:any)=>s.codec_type).filter((s:string)=>['audio','video'].includes(s)))];
 if(!actualTracks.length)throw new Error('No playable media tracks');
 const duration=Number(probe.format?.duration),actualDuration=Number.isFinite(duration)&&duration>0?duration:undefined;
 const reasons:string[]=[];
 if(expected.tracks?.some(t=>!actualTracks.includes(t)))reasons.push('Missing expected audio/video track');
 if(expected.duration!==undefined&&(actualDuration===undefined||Math.abs(actualDuration-expected.duration)>Math.max(0.5,expected.duration*0.02)))reasons.push('Actual duration differs from selected source');
 let fragmentsComplete:boolean|undefined;
 if(expected.fragmentsExpected!==undefined){fragmentsComplete=expected.fragmentsExpected>0&&expected.fragmentsExpected===expected.fragmentsDownloaded;if(!fragmentsComplete)reasons.push('Missing source fragments');}
 await runTool(tools.ffmpegPath,['-v','error','-xerror','-err_detect','explode','-protocol_whitelist','file,pipe','-i',file,'-map','0:v?','-map','0:a?','-f','null','-'],{signal:tools.signal,timeoutMs:600000});
 const verified=reasons.length===0&&actualDuration!==undefined&&actualTracks.length>0&&(options.localFile===true||expected.duration!==undefined&&Boolean(expected.tracks?.length));
 const versions=await Promise.all([runTool(tools.ffmpegPath,['-version'],{signal:tools.signal}),runTool(tools.ffprobePath,['-version'],{signal:tools.signal})]);
 const state:MediaCaptureState=reasons.length?'failed':verified?'verified':'unverified';
 if(state==='unverified')reasons.push('File fully decodes, but source duration or expected tracks are unknown');
 return {state,verification:{checkedAt:new Date().toISOString(),toolVersions:{ffmpeg:versions[0].split('\n')[0],ffprobe:versions[1].split('\n')[0]},sha256:await sha256(file),decoded:true,expectedDuration:expected.duration,actualDuration,expectedTracks:expected.tracks,actualTracks,fragmentsComplete,reasons}};
}
export interface CaptureInput {assetId:string;url:string;kind:'video'|'audio';title:string;sourceId?:string}
export async function captureMedia(input:CaptureInput,documentRoot:string,tools:MediaTools,onState:(state:MediaCaptureState)=>void=()=>{}):Promise<{media:MediaAsset}>{
 const base:MediaAsset={id:input.assetId,kind:input.kind,title:input.title,url:input.url,sourceId:input.sourceId,state:'link_only'};
 if(!/^[\w-]{1,100}$/.test(input.assetId))throw new Error('Invalid asset ID');
 let url:URL;try{url=publicURL(input.url);}catch{throw new Error('Invalid or private media URL');}
 if(!['https:','http:'].includes(url.protocol)||url.username||url.password||['localhost','127.0.0.1','[::1]','0.0.0.0','169.254.169.254'].includes(url.hostname))throw new Error('Unsupported or private media URL');
 if(!tools.ytDlpPath)throw new Error('Bundled downloader unavailable');
 const assets=join(documentRoot,'assets');await mkdir(assets,{recursive:true});const stage=await mkdtemp(join(assets,'.capture-'));let proxy:Awaited<ReturnType<typeof createMediaProxy>>|undefined;
 try{
  onState('resolving');proxy=await createMediaProxy({signal:tools.signal});const args=['--proxy',proxy.url,...strictDownloadArguments(input.url,stage,tools.ffmpegPath,tools.nodePath)];
  const metadata=JSON.parse(await runTool(tools.ytDlpPath,[...args.slice(0,args.indexOf('--newline')),'--dump-single-json','--skip-download','--',input.url],{signal:tools.signal,cwd:stage}));
  const expected=expectedFromMetadata(metadata);if(expected.protocol&&!expected.protocol.split('+').every(p=>['http','https','m3u8','m3u8_native','http_dash_segments','dash'].includes(p)))throw new Error('Unsupported network media protocol');if(expected.duration&&expected.duration>24*3600)throw new Error('Media exceeds supported duration');
  const progress=new Map<string,{index:number;total:number}>();onState('downloading');
  await runTool(tools.ytDlpPath,args,{signal:tools.signal,cwd:stage,timeoutMs:3600000,onLine:line=>{const m=line.match(/MVPROGRESS:([^:]+):(\d+):(\d+)/);if(m)progress.set(m[1],{index:Number(m[2]),total:Number(m[3])});}});
  const candidates=(await readdir(stage)).filter(p=>/^media\.(mp4|mkv|webm|mov|m4a|mp3|ogg|opus|wav)$/i.test(p));if(candidates.length!==1)throw new Error('Downloader did not produce one complete file');
  if(progress.size){expected.fragmentsExpected=[...progress.values()].reduce((n,p)=>n+p.total,0);expected.fragmentsDownloaded=[...progress.values()].reduce((n,p)=>n+p.index,0);}
  onState('verifying');const file=join(stage,candidates[0]),directFile=expected.duration===undefined&&expected.tracks?.length===0&&expected.fragmentsExpected===undefined,check=await verifyMedia(file,expected,tools,{localFile:directFile});
  if(check.state==='failed'){onState('failed');return {media:{...base,state:'failed',error:check.verification.reasons.join('; '),verification:check.verification}};}
  const destination=join(assets,input.assetId+'-'+check.verification.sha256.slice(0,12)+extname(file));await rename(file,destination);
  const version=(await runTool(tools.ytDlpPath,['--ignore-config','--no-plugin-dirs','--version'],{signal:tools.signal,cwd:stage})).trim();check.verification.toolVersions.ytDlp=version;
  onState(check.state);return {media:{...base,state:check.state,relativePath:relative(documentRoot,destination).split('\\').join('/'),duration:check.verification.actualDuration,verification:check.verification}};
 }catch(error){const cancelled=tools.signal?.aborted||(error as Error).name==='AbortError';onState(cancelled?'cancelled':'failed');return {media:{...base,state:cancelled?'cancelled':'failed',error:cancelled?'已取消；来源链接保留。':'无法完整获取或校验；保留在线来源，可重试或导入已有文件。'}};}
 finally{await proxy?.close();await rm(stage,{recursive:true,force:true});}
}
export async function verifyImage(file:string,tools:MediaTools):Promise<MediaVerification>{
 if(tools.signal?.aborted)throw abort();const info=await lstat(file);if(info.isSymbolicLink()||!info.isFile()||info.size<1||info.size>64*1024*1024)throw new Error('Invalid image size');
 const probe=JSON.parse(await runTool(tools.ffprobePath,['-v','error','-protocol_whitelist','file,pipe','-show_streams','-of','json',file],{signal:tools.signal}));const stream=probe.streams?.find((s:any)=>s.codec_type==='video');if(!stream||!Number.isSafeInteger(stream.width)||!Number.isSafeInteger(stream.height)||stream.width<1||stream.height<1||stream.width*stream.height>32_000_000)throw new Error('Invalid image dimensions');
 await runTool(tools.ffmpegPath,['-v','error','-xerror','-err_detect','explode','-max_alloc','268435456','-threads','1','-protocol_whitelist','file,pipe','-i',file,'-map','0:v:0','-f','null','-'],{signal:tools.signal,timeoutMs:60000});
 const version=await runTool(tools.ffmpegPath,['-version'],{signal:tools.signal});return{checkedAt:new Date().toISOString(),toolVersions:{ffmpeg:version.split('\n')[0]},sha256:await sha256(file),decoded:true,reasons:[]};
}
function publicURL(value:string):URL{const u=new URL(value);const h=u.hostname.toLowerCase().replace(/^\[|\]$/g,'').replace(/\.$/,'');const ip=isIP(h);const invalid=()=>{throw new Error('Only public HTTP(S) resources are supported');};if(!['http:','https:'].includes(u.protocol)||u.username||u.password||!h||h==='localhost'||/\.(localhost|local|internal)$/.test(h)||(!h.includes('.')&&!ip))invalid();if(ip===4){const[a,b]=h.split('.').map(Number);if(a===0||a===10||a===127||a>=224||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===100&&b>=64&&b<=127))invalid();}if(ip===6&&(h==='::'||h==='::1'||/^(fc|fd|fe[89ab])/.test(h)||h.startsWith('::ffff:')))invalid();u.hash='';return u;}
export async function captureResource(input:{assetId:string;url:string;kind:'image'|'web';title:string;sourceId?:string},documentRoot:string,tools:MediaTools,onState:(state:MediaCaptureState)=>void=()=>{},options:{fetch?:typeof fetch}={}):Promise<{media:MediaAsset}>{
 if(!/^[\w-]{1,100}$/.test(input.assetId)||!['image','web'].includes(input.kind))throw new Error('Invalid resource request');const url=publicURL(input.url);const base:MediaAsset={id:input.assetId,kind:input.kind,title:input.title,sourceId:input.sourceId,url:url.href,state:'link_only'};const assets=join(documentRoot,'assets');await mkdir(assets,{recursive:true});const stage=await mkdtemp(join(assets,'.capture-'));const controller=new AbortController(),cancel=()=>controller.abort();tools.signal?.addEventListener('abort',cancel,{once:true});if(tools.signal?.aborted)cancel();const timer=setTimeout(cancel,60000);timer.unref();
 try{onState('downloading');const headers={Accept:input.kind==='image'?'image/png,image/jpeg,image/gif,image/webp':'text/html,text/plain'};const response=options.fetch?await options.fetch(url,{redirect:'error',credentials:'omit',signal:controller.signal,headers}):await safeResourceFetch(url,{signal:controller.signal,headers,maxBytes:input.kind==='image'?32*1024*1024:4*1024*1024});if(!response.ok||!response.body)throw new Error('Resource fetch failed');const type=(response.headers.get('content-type')??'').split(';')[0].trim().toLowerCase();const extensions:Record<string,string>={'image/png':'.png','image/jpeg':'.jpg','image/gif':'.gif','image/webp':'.webp'};if(input.kind==='image'&&!extensions[type]||input.kind==='web'&&!['text/html','text/plain'].includes(type))throw new Error('Unsupported response content');const limit=input.kind==='image'?32*1024*1024:4*1024*1024;let size=0;const chunks:Uint8Array[]=[];for await(const data of response.body as any){size+=data.length;if(size>limit)throw new Error('Resource exceeds size limit');chunks.push(data);}const bytes=Buffer.concat(chunks);if(controller.signal.aborted)throw abort();let output:Buffer,extension:string,verification:MediaVerification|undefined;
 if(input.kind==='image'){extension=extensions[type];const temporary=join(stage,'image'+extension);await writeFile(temporary,bytes);onState('verifying');verification=await verifyImage(temporary,{...tools,signal:controller.signal});output=bytes;}else{extension='.html';const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),content=sanitizeContentHTML(type==='text/plain'?'<pre>'+escape(text)+'</pre>':text);output=Buffer.from('<!doctype html><html><head><meta charset="utf-8"><title>'+escape(input.title)+'</title></head><body><h1>'+escape(input.title)+'</h1><p>Saved source: <a href="'+escape(url.href)+'">'+escape(url.href)+'</a> · '+new Date().toISOString()+'</p>'+content+'</body></html>');}
 const hash=createHash('sha256').update(output).digest('hex'),relativePath='assets/'+input.assetId+'-'+hash.slice(0,12)+extension;await writeFile(join(stage,'complete'),output,{flag:'wx',mode:0o600});if(controller.signal.aborted)throw abort();await rename(join(stage,'complete'),join(documentRoot,relativePath));const state=input.kind==='image'?'verified':'unverified';onState(state);return{media:{...base,relativePath,state,...(verification?{verification}:{})}};
 }catch{const state=tools.signal?.aborted?'cancelled':'failed';onState(state);return{media:{...base,state,error:state==='cancelled'?'已取消；在线来源保留。':'资源未完整取得或验证；在线来源保留，可重试。'}};}finally{clearTimeout(timer);tools.signal?.removeEventListener('abort',cancel);await rm(stage,{recursive:true,force:true});}
}
