import {lstat,realpath,mkdir,readFile,writeFile,rename,rm} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
async function safePath(target:string,job:string,directory:boolean):Promise<void>{
 if(target!==job&&!target.startsWith(job+path.sep))throw new Error('Converter path escapes private job');
 const relative=path.relative(job,target);let cursor=job;
 for(const part of relative.split(path.sep).filter(Boolean)){cursor=path.join(cursor,part);if((await lstat(cursor)).isSymbolicLink())throw new Error('Converter symlink rejected');}
 const s=await lstat(target);if(directory?!s.isDirectory():!s.isFile())throw new Error('Unexpected converter file type');
 if(await realpath(target)!==target)throw new Error('Converter path is not canonical');
}
export async function validateInvocation(cwd:string,args:string[]):Promise<{job:string;args:string[]}>{
 const job=await realpath(cwd),s=await lstat(job);
 if(!/^\.maviso-(?:import|generation|preview)-[A-Za-z0-9_-]+$/.test(path.basename(job))||!s.isDirectory()||s.uid!==process.getuid?.()||(s.mode&0o077)!==0)throw new Error('Converter requires an owned private converter job (0700)');
 if(args.length!==6&&args.length!==10)throw new Error('Unsupported converter invocation');
 const expected=['--headless','--nologo','--nodefault','--norestore'];
 if(!args[0].startsWith('-env:UserInstallation=')||expected.some((v,i)=>args[i+1]!==v))throw new Error('Unsafe converter flags');
 const profile=fileURLToPath(args[0].slice('-env:UserInstallation='.length));
 if(profile!==path.join(job,'profile'))throw new Error('Converter profile escapes private job');
 await safePath(profile,job,true);
 const normalized=[`-env:UserInstallation=${pathToFileURL(profile).href}`,...expected];
 if(args.length===6){if(args[5]!=='--version')throw new Error('Unsupported converter mode');return{job,args:[...normalized,'--version']};}
 if(args[5]!=='--convert-to'||args[7]!=='--outdir')throw new Error('Unsupported conversion format');
 const out=args[8],input=args[9];
 if(path.basename(job).startsWith('.maviso-preview-')){
  const formats:Record<string,string>={'document.pptx':'pdf:impress_pdf_Export','document.docx':'pdf:writer_pdf_Export'};
  if(path.dirname(input)!==job||formats[path.basename(input)]!==args[6]||out!==path.join(job,'preview'))throw new Error('Only fixed PPTX/DOCX preview inputs and matching PDF output are allowed');
 }else if(path.basename(job).startsWith('.maviso-import-')){
  if(!['docx:Office Open XML Text','pdf:writer_pdf_Export'].includes(args[6])||![path.join(job,'converted'),path.join(job,'preview')].includes(out)||input!==path.join(job,'input.doc'))throw new Error('Only import job input/output paths and formats are allowed');
 }else{
  const formats:Record<string,string>={'document.pptx':'pdf:impress_pdf_Export','document.docx':'pdf:writer_pdf_Export','document.html':'pdf:writer_pdf_Export'};
  if(path.dirname(input)!==job||formats[path.basename(input)]!==args[6]||out!==path.join(job,'preview'))throw new Error('Only fixed generation documents and matching PDF filters are allowed');
 }
 await safePath(out,job,true);await safePath(input,job,false);
 return{job,args:[...normalized,...args.slice(5)]};
}
export async function secureProfile(job:string,template:string):Promise<void>{
 const user=path.join(job,'profile','user');await mkdir(user,{recursive:true,mode:0o700});await safePath(user,job,true);
 const config=path.join(user,'registrymodifications.xcu');
 try{const s=await lstat(config);if(s.isSymbolicLink()||!s.isFile())throw new Error('Unsafe converter profile config');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 // Replace the directory entry, never truncate an inode a prior converter could hard-link.
 const temporary=path.join(user,`.maviso-registry-${randomUUID()}.tmp`);
 try{await writeFile(temporary,await readFile(template),{mode:0o600,flag:'wx'});await rename(temporary,config);}
 finally{await rm(temporary,{force:true});}
}
