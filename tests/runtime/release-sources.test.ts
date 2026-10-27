import test from 'node:test';import assert from 'node:assert/strict';import path from 'node:path';import {readFile,mkdtemp,rm,writeFile,symlink} from 'node:fs/promises';import {tmpdir} from 'node:os';import {spawnSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'../..');
test('source addendum pins actual macOS copyleft versions and upstream build source without changing runtime',async()=>{
 const m=JSON.parse(await readFile(path.join(root,'release/runtime-sources.json'),'utf8'));
 assert.equal(m.runtimeSourceFingerprint,'aaeced4378d3026b72535532c936be5eeb10947064f184354648df223ea6b1fd');
 const byId=new Map(m.artifacts.map((a:any)=>[a.id,a]));
 for(const [id,version] of [['mutagen','1.48.1'],['certifi','2026.10.23'],['pyinstaller','6.22.0'],['cpython','3.14.7']])assert.equal((byId.get(id) as any).version,version);
 for(const a of m.artifacts){assert.match(a.filename,/^[A-Za-z0-9][A-Za-z0-9._-]+$/);assert.match(a.sha256,/^[a-f0-9]{64}$/);assert(a.bytes>0);assert.equal(new URL(a.url).protocol,'https:');}
 assert(!m.artifacts.some((a:any)=>['readline','libintl','libidn2','libunistring'].includes(a.id)));
});
test('source script validates pins without network and verify-only fails closed on missing cache',async()=>{
 const script=path.join(root,'scripts/release-runtime-sources.sh');
 const check=spawnSync('bash',[script,'--check'],{cwd:root,encoding:'utf8'});assert.equal(check.status,0,check.stderr);
 const dir=await mkdtemp(path.join(tmpdir(),'maviso-source-cache-'));
 try{const verify=spawnSync('bash',[script,'--verify-addendum',dir],{cwd:root,encoding:'utf8'});assert.equal(verify.status,65);assert.match(verify.stderr,/Missing or symlinked/);}
 finally{await rm(dir,{recursive:true,force:true});}
});
test('FFmpeg addendum ships both the original build script and its checksum helper',async()=>{
 const script=await readFile(path.join(root,'scripts/release-runtime-sources.sh'),'utf8');
 assert(script.includes('scripts/runtime-ffmpeg.sh'));assert(script.includes('scripts/runtime-download.sh'));
 assert(!script.includes('eval '));assert(!script.includes('gh release'));
});

test('source verification rejects changed cached bytes and symlinks without downloading',async()=>{
 const m=JSON.parse(await readFile(path.join(root,'release/runtime-sources.json'),'utf8')),first=m.artifacts.find((a:any)=>a.scope==='addendum');
 const dir=await mkdtemp(path.join(tmpdir(),'maviso-source-tamper-')),file=path.join(dir,first.filename),other=path.join(dir,'original');
 try{await writeFile(file,'wrong bytes');const run=()=>spawnSync('bash',[path.join(root,'scripts/release-runtime-sources.sh'),'--verify-addendum',dir],{cwd:root,encoding:'utf8'});
 assert.equal(run().status,65);await rm(file);await writeFile(other,'unchanged');await symlink(other,file);assert.equal(run().status,65);assert.equal(await readFile(other,'utf8'),'unchanged');
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('binary source inventory refuses any unpinned executable before parsing archive contents',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'maviso-inspect-input-'));
 try{const file=path.join(dir,'not-ytdlp');await writeFile(file,'untrusted');const r=spawnSync('python3',[path.join(root,'tests/runtime/inspect-ytdlp-archive.py'),file],{encoding:'utf8'});assert.notEqual(r.status,0);assert.match(r.stderr,/Refusing any asset/);}
 finally{await rm(dir,{recursive:true,force:true});}
});
