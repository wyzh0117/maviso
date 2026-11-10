import test from 'node:test';import assert from 'node:assert/strict';import path from 'node:path';import {readFile,mkdtemp,rm,writeFile,symlink} from 'node:fs/promises';import {tmpdir} from 'node:os';import {spawnSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'../..');
test('source addendum pins clean Runtime source and exact dependency versions without changing runtime',async()=>{
 const m=JSON.parse(await readFile(path.join(root,'release/runtime-sources.json'),'utf8'));
 const fingerprint=spawnSync(process.execPath,['scripts/runtime-fingerprint.mjs'],{cwd:root,encoding:'utf8'});assert.equal(fingerprint.status,0);assert.equal(m.runtimeSourceFingerprint,fingerprint.stdout.trim());
 const byId=new Map(m.artifacts.map((a:any)=>[a.id,a]));
 for(const [id,version] of [['mutagen','1.48.1'],['certifi','2026.10.23'],['pyinstaller','6.22.0'],['cpython','3.14.7'],['openssl','3.6.3'],['sqlite','3.53.4'],['xz-liblzma','5.8.3'],['node-source','24.22.1']])assert.equal((byId.get(id) as any).version,version);
 for(const a of m.artifacts){assert.match(a.filename,/^[A-Za-z0-9][A-Za-z0-9._-]+$/);assert.match(a.sha256,/^[a-f0-9]{64}$/);assert(a.bytes>0);const type=a.sourceType??'https',origin=type==='local-cache'?a.upstreamUrl:a.url;assert.equal(new URL(origin).protocol,'https:');if(type==='local-cache')assert.equal(a.url,undefined);else assert.equal(a.upstreamUrl,undefined);}
 assert(!m.artifacts.some((a:any)=>['readline','libintl','libidn2','libunistring'].includes(a.id)));
 assert(!m.artifacts.some((a:any)=>['yt-dlp-build-source','yt-dlp-release-source'].includes(a.id)));
 assert.equal((byId.get('yt-dlp-clean-source') as any).sourceType,'local-cache');
 assert.equal(m.binaryInspection.assetSHA256,'3ccc6ea07af9abcb98e9ee1865906639f036205edc5601513cd0f1e03b79b3ba');
 assert.equal(m.binaryInspection.distributionArchive.sha256,'cfe751dc881f0c3d29d3a1b55fecb98260d2f9197afb19606017a88fad33dbc9');
 assert.equal(m.binaryInspection.excludedExtractorModulePresent,false);
});
test('source script validates pins without network and verify-only fails closed on missing cache',async()=>{
 const script=path.join(root,'scripts/release-runtime-sources.sh');
 const check=spawnSync('bash',[script,'--check'],{cwd:root,encoding:'utf8'});assert.equal(check.status,0,check.stderr);
 const dir=await mkdtemp(path.join(tmpdir(),'maviso-source-cache-'));
 try{const verify=spawnSync('bash',[script,'--verify-addendum',dir],{cwd:root,encoding:'utf8'});assert.equal(verify.status,65);assert.match(verify.stderr,/Missing or symlinked/);}
 finally{await rm(dir,{recursive:true,force:true});}
});
test('source addendum ships the runtime extractor and both FFmpeg helpers',async()=>{
 const script=await readFile(path.join(root,'scripts/release-runtime-sources.sh'),'utf8');
 assert(script.includes('scripts/runtime-ffmpeg.sh'));assert(script.includes('scripts/runtime-download.sh'));
 assert(script.includes('runtime/extract-ytdlp-onedir.py'));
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
