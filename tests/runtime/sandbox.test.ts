import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,symlink,rm,realpath} from 'node:fs/promises';import path from 'node:path';import {tmpdir} from 'node:os';import {pathToFileURL} from 'node:url';
const policy=path.resolve(import.meta.dirname,'../../runtime/soffice-policy.ts');
test('converter arguments are confined to private job with no arbitrary switches',async()=>{
 const {validateInvocation}=await import(pathToFileURL(policy).href);const base=await realpath(await mkdtemp(path.join(tmpdir(),'maviso-policy-')));const job=path.join(base,'.maviso-import-safe');
 try{await mkdir(job,{mode:0o700});await mkdir(path.join(job,'profile'));await mkdir(path.join(job,'converted'));await writeFile(path.join(job,'input.doc'),'known');
 const args=[`-env:UserInstallation=${pathToFileURL(path.join(job,'profile')).href}`,'--headless','--nologo','--nodefault','--norestore'];
 assert.equal((await validateInvocation(job,[...args,'--version'])).job,job);
 assert.equal((await validateInvocation(job,[...args,'--convert-to','docx:Office Open XML Text','--outdir',path.join(job,'converted'),path.join(job,'input.doc')])).job,job);
 await assert.rejects(validateInvocation(job,[...args,'--accept=socket,host=0.0.0.0']));
 await assert.rejects(validateInvocation(job,[...args,'--convert-to','pdf:writer_pdf_Export','--outdir',base,path.join(job,'input.doc')]));
 await assert.rejects(validateInvocation(job,[...args,'--convert-to','pdf:writer_pdf_Export','--outdir',path.join(job,'converted'),'/etc/passwd']));
 await rm(path.join(job,'profile'),{recursive:true});await symlink(base,path.join(job,'profile'));await assert.rejects(validateInvocation(job,[...args,'--version']));
 }finally{await rm(base,{recursive:true,force:true});}
});
test('generation only permits fixed document names and matching PDF export filters',async()=>{
 const {validateInvocation}=await import(pathToFileURL(policy).href);const base=await realpath(await mkdtemp(path.join(tmpdir(),'maviso-policy-')));const job=path.join(base,'.maviso-generation-safe');
 try{await mkdir(job,{mode:0o700});await mkdir(path.join(job,'profile'));await mkdir(path.join(job,'preview'));for(const ext of ['pptx','docx','html'])await writeFile(path.join(job,'document.'+ext),'known');
 const args=[`-env:UserInstallation=${pathToFileURL(path.join(job,'profile')).href}`,'--headless','--nologo','--nodefault','--norestore'];
 assert.equal((await validateInvocation(job,[...args,'--version'])).job,job);
 for(const ext of ['pptx','docx','html'])assert.equal((await validateInvocation(job,[...args,'--convert-to',ext==='pptx'?'pdf:impress_pdf_Export':'pdf:writer_pdf_Export','--outdir',path.join(job,'preview'),path.join(job,'document.'+ext)])).job,job);
 await assert.rejects(validateInvocation(job,[...args,'--convert-to','pdf:writer_pdf_Export','--outdir',path.join(job,'preview'),path.join(job,'document.pptx')]));
 await assert.rejects(validateInvocation(job,[...args,'--convert-to','docx:Office Open XML Text','--outdir',path.join(job,'preview'),path.join(job,'document.docx')]));
 await assert.rejects(validateInvocation(job,[...args,'--convert-to','pdf:writer_pdf_Export','--outdir',path.join(job,'preview'),path.join(job,'other.html')]));
 }finally{await rm(base,{recursive:true,force:true});}
});
test('profile reset never overwrites an outside file through a hard link',async()=>{
 const {secureProfile}=await import(pathToFileURL(policy).href);const {link,readFile}=await import('node:fs/promises');
 const base=await realpath(await mkdtemp(path.join(tmpdir(),'maviso-profile-test-')));const job=path.join(base,'.maviso-import-safe');
 try{await mkdir(path.join(job,'profile/user'),{recursive:true,mode:0o700});const external=path.join(base,'outside-file');const template=path.join(base,'trusted-template');await writeFile(external,'must stay unchanged');await writeFile(template,'safe profile');await link(external,path.join(job,'profile/user/registrymodifications.xcu'));
 await secureProfile(job,template);assert.equal(await readFile(external,'utf8'),'must stay unchanged');assert.equal(await readFile(path.join(job,'profile/user/registrymodifications.xcu'),'utf8'),'safe profile');
 }finally{await rm(base,{recursive:true,force:true});}
});
