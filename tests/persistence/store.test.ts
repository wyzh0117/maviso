import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,readFile,writeFile,rm,mkdir,symlink} from 'node:fs/promises';import {tmpdir}from'node:os';import{join}from'node:path';
import {atomicSave,hashFile,resolveWithin,copyAssets} from '../../packages/persistence/src/index.ts';
test('atomic save detects external edits and preserves last valid content on conflict/cancel',async t=>{
 const root=await mkdtemp(join(tmpdir(),'maviso-save-'));t.after(()=>rm(root,{recursive:true,force:true}));const file=join(root,'draft.html');
 const first=await atomicSave(file,'<p>Original</p>');assert.equal(await hashFile(file),first);
 await writeFile(file,'<p>External</p>');await assert.rejects(atomicSave(file,'<p>Overwrite</p>',{expectedHash:first}),{code:'conflict'});assert.equal(await readFile(file,'utf8'),'<p>External</p>');
 const c=new AbortController();c.abort();await assert.rejects(atomicSave(file,'<p>cancelled</p>',{signal:c.signal}),{name:'AbortError'});assert.equal(await readFile(file,'utf8'),'<p>External</p>');
});
test('asset resolver rejects traversal and symlink escape and copies standard relative paths',async t=>{
 const root=await mkdtemp(join(tmpdir(),'maviso-assets-'));t.after(()=>rm(root,{recursive:true,force:true}));const source=join(root,'source'),dest=join(root,'dest');await mkdir(join(source,'assets'),{recursive:true});await mkdir(dest);await writeFile(join(source,'assets','photo.png'),'synthetic');
 await assert.rejects(resolveWithin(source,'../private'));await assert.rejects(resolveWithin(source,'/etc/passwd'));
 await symlink('/etc',join(source,'escape'));await assert.rejects(resolveWithin(source,'escape/passwd'));
 await copyAssets(source,dest,['assets/photo.png']);assert.equal(await readFile(join(dest,'assets/photo.png'),'utf8'),'synthetic');
});
test('existing destination requires matching optimistic version rather than blind replacement',async t=>{
 const root=await mkdtemp(join(tmpdir(),'maviso-conflict-'));t.after(()=>rm(root,{recursive:true,force:true}));const file=join(root,'draft.md');await writeFile(file,'keep');
 await assert.rejects(atomicSave(file,'bad'),{code:'conflict'});const hash=await hashFile(file);await atomicSave(file,'new',{expectedHash:hash});assert.equal(await readFile(file,'utf8'),'new');
});
