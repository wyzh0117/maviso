import {randomUUID} from 'node:crypto';
import {chmodSync,closeSync,fchmodSync,fsyncSync,linkSync,lstatSync,openSync,renameSync,rmSync,writeSync} from 'node:fs';
import {basename,join} from 'node:path';
import {wellFormedDiagnosisText} from '../../../packages/generation/src/plan-diagnosis.ts';

function record(value:unknown):value is Record<string,unknown>{return!!value&&typeof value==='object'&&!Array.isArray(value);}
/** Shared Unicode well-formed JSON conversion used by every formal diagnosis sink. */
export function unicodeSafeDiagnosisJSON(value:unknown):unknown{
 if(typeof value==='string')return wellFormedDiagnosisText(value);
 if(Array.isArray(value))return value.map(unicodeSafeDiagnosisJSON);
 if(record(value)){const result:Record<string,unknown>=Object.create(null);for(const [key,child] of Object.entries(value))result[wellFormedDiagnosisText(key)]=unicodeSafeDiagnosisJSON(child);return result;}
 return value;
}

/** Writes a completely serialized document beside its fixed destination, fsyncs
 * it as 0600, then atomically publishes it. noOverwrite uses an exclusive hard
 * link so an existing destination cannot be replaced even in a check/use race. */
export function writeBoundedDiagnosisJSON(home:string|undefined,fileName:string,json:string,maximumBytes:number,noOverwrite:boolean):boolean{
 if(typeof home!=='string'||!home||!fileName||basename(fileName)!==fileName)return false;
 let temp:string|undefined;
 try{
  const homeStat=lstatSync(home);if(!homeStat.isDirectory()||homeStat.isSymbolicLink())return false;
  const target=join(home,fileName);
  try{const existing=lstatSync(target);if(noOverwrite||existing.isSymbolicLink()||!existing.isFile())return false;}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')return false;}
  const bytes=Buffer.from(json,'utf8');if(!bytes.length||bytes.length>maximumBytes)return false;
  temp=join(home,'.'+fileName+'.'+process.pid+'.'+randomUUID()+'.tmp');
  const fd=openSync(temp,'wx',0o600);
  try{let offset=0;while(offset<bytes.length){const count=writeSync(fd,bytes,offset,bytes.length-offset);if(count<=0)return false;offset+=count;}fchmodSync(fd,0o600);fsyncSync(fd);}finally{closeSync(fd);}
  const written=lstatSync(temp);if(!written.isFile()||written.isSymbolicLink()||written.size!==bytes.length||(written.mode&0o777)!==0o600)return false;
  if(noOverwrite)linkSync(temp,target);else{chmodSync(temp,0o600);renameSync(temp,target);}
  const final=lstatSync(target);if(!final.isFile()||final.isSymbolicLink()||final.size!==bytes.length||(final.mode&0o777)!==0o600){try{rmSync(target,{force:true});}catch{}return false;}
  chmodSync(target,0o600);return true;
 }catch{return false;}
 finally{if(temp){try{rmSync(temp,{force:true});}catch{}}}
}
