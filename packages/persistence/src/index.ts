import {createHash,randomUUID}from'node:crypto';import{createReadStream,constants}from'node:fs';
import{open,readFile,realpath,lstat,mkdir,rename,unlink,copyFile,chmod}from'node:fs/promises';
import{resolve,relative,dirname,basename,join,isAbsolute}from'node:path';
const conflict=()=>Object.assign(new Error('The file changed externally; reload or save a copy.'),{code:'conflict'});
const aborted=()=>Object.assign(new Error('Save cancelled'),{name:'AbortError',code:'cancelled'});
export async function hashFile(file:string):Promise<string>{const hash=createHash('sha256');for await(const data of createReadStream(file))hash.update(data);return hash.digest('hex');}
export async function resolveWithin(root:string,path:string,allowMissing=false):Promise<string>{
 if(!path||isAbsolute(path)||path.includes('\\')||path.includes('\0')||/^[a-z][\w+.-]*:/i.test(path)||path.split('/').some(x=>x==='..'||x===''))throw new Error('Unsafe relative path');
 const realRoot=await realpath(root),candidate=resolve(realRoot,path);if(!candidate.startsWith(realRoot+'/'))throw new Error('Path escapes document folder');
 let current=realRoot;for(const part of path.split('/')){if(part==='.')throw new Error('Unsafe relative path');current=join(current,part);try{if((await lstat(current)).isSymbolicLink())throw new Error('Symbolic links are not permitted for document assets');}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT'&&allowMissing)continue;throw e;}}
 return candidate;
}
const queues=new Map<string,Promise<unknown>>();
export async function atomicSave(file:string,content:string,options:{expectedHash?:string;signal?:AbortSignal}={}):Promise<string>{
 const previous=queues.get(file)??Promise.resolve();let finish!:()=>void;const lock=new Promise<void>(r=>finish=r);queues.set(file,lock);
 try{await previous.catch(()=>{});if(options.signal?.aborted)throw aborted();
  const check=async()=>{try{const s=await lstat(file);if(s.isSymbolicLink()||!s.isFile())throw conflict();if(!options.expectedHash||await hashFile(file)!==options.expectedHash)throw conflict();}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT'){if(options.expectedHash)throw conflict();}else throw e;}};
  await check();const temp=join(dirname(file),'.'+basename(file)+'.'+randomUUID()+'.tmp');
  try{const handle=await open(temp,'wx',0o600);try{await handle.writeFile(content,'utf8');await handle.sync();}finally{await handle.close();}
   if(options.signal?.aborted)throw aborted();await check();await rename(temp,file);
   // Directory fsync is best effort only after the atomic rename is already durable as a file.
   try{const dir=await open(dirname(file),'r');try{await dir.sync();}finally{await dir.close();}}catch{}
   return createHash('sha256').update(content).digest('hex');
  }finally{await unlink(temp).catch(()=>{});}
 }finally{finish();if(queues.get(file)===lock)queues.delete(file);}
}
export async function copyAssets(sourceRoot:string,destinationRoot:string,paths:string[],signal?:AbortSignal):Promise<void>{
 if(paths.length>10000)throw new Error('Too many assets');
 for(const path of new Set(paths)){if(signal?.aborted)throw aborted();const source=await resolveWithin(sourceRoot,path),destination=await resolveWithin(destinationRoot,path,true);await mkdir(dirname(destination),{recursive:true});
  const sourceHash=await hashFile(source);try{if(await hashFile(destination)===sourceHash)continue;throw conflict();}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  const temp=destination+'.'+randomUUID()+'.tmp';try{await copyFile(source,temp,constants.COPYFILE_EXCL);if(await hashFile(temp)!==sourceHash)throw new Error('Asset changed while copying');await rename(temp,destination);if(path.startsWith('originals/'))await chmod(destination,0o400);}finally{await unlink(temp).catch(()=>{});}
 }
}
