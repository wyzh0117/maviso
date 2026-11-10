import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,rm,symlink,mkdir,rename} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'../..');
test('packaging rejects non-macOS before downloads or output changes',{skip:process.platform==='darwin'},()=>{
 const p=spawnSync('bash',['scripts/package-runtime.sh'],{cwd:root,encoding:'utf8'});
 assert.equal(p.status,78);assert.match(p.stderr,/macOS 26.*arm64/);
});
test('runtime artifacts pin upstream URLs or explicit local-only hashes',async()=>{
 const text=await readFile(path.join(root,'runtime/artifacts.tsv'),'utf8');
 const lines=text.split('\n').filter(s=>s&&!s.startsWith('#'));const ids=new Set<string>();
 for(const line of lines){const [id,file,hash,size,url]=line.split('|');assert.equal(line.split('|').length,5);assert(!ids.has(id));ids.add(id);assert.match(hash,/^[a-f0-9]{64}$/);assert.match(size,/^[0-9]+$/);if(url==='local-cache'){assert(['ytdlp','ytdlp-source'].includes(id));}else{assert(new URL(url).protocol==='https:');assert(!url.includes('/latest/'));assert.equal(path.basename(new URL(url).pathname),file);}}
 assert.deepEqual([...ids].sort(),['ffmpeg','libreoffice','node','ytdlp','ytdlp-source','ytdlp-licenses'].sort());
 assert.match(text,/ytdlp\|yt-dlp_macos\|9667d2822ce3bc2e39a4f1097dbae2582b36622c24c08619f07815e7768645f1\|22471296\|local-cache/);
 assert.match(text,/ytdlp-source\|yt-dlp-2026\.10\.26-no-shahid-source\.tar\.gz\|bfdb583fccec53b665a48066e2a8c2fd6e235c7864b4ff706be6e901cf380cb5\|3164496\|local-cache/);
 assert.match(text,/89c682593d76cd44233fa53b1563264e7de9cbb189cad169135c5b4fadfbc0a7/);
 assert.match(text,/9667d2822ce3bc2e39a4f1097dbae2582b36622c24c08619f07815e7768645f1/);
});
test('packaging rejects every case-insensitive Shahid extractor name',async()=>{
 const text=await readFile(path.join(root,'scripts/package-runtime.sh'),'utf8');assert.match(text,/! grep -Fiq 'shahid'/);
});
test('verified cache rejects replaced bytes and symlinks without executing downloads',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'maviso-runtime-test-'));
 try{const file=path.join(dir,'artifact');await writeFile(file,'known bytes');const hash=createHash('sha256').update('known bytes').digest('hex');
 const run=(h:string)=>spawnSync('bash',['scripts/runtime-download.sh','--verify',file,h,'11'],{cwd:root,encoding:'utf8'});
 assert.equal(run(hash).status,0);await writeFile(file,'evil bytes!');assert.notEqual(run(hash).status,0);
 assert.notEqual(run('x'.repeat(64)).status,0);await rm(file);await writeFile(path.join(dir,'target'),'known bytes');await symlink(path.join(dir,'target'),file);assert.notEqual(run(hash).status,0);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('FFmpeg configure explicitly selects the SDK and receives no inherited credentials',async()=>{
 const text=await readFile(path.join(root,'scripts/runtime-ffmpeg.sh'),'utf8');
 assert.match(text,/--sysroot="\$SDKROOT"/);assert.match(text,/\/usr\/bin\/env -i/);assert.match(text,/xcrun --sdk macosx --show-sdk-path/);
});
test('sandbox System reads cannot include the writable Data volume alias',async()=>{
 const text=await readFile(path.join(root,'runtime/soffice.sb'),'utf8');assert(!text.includes('(subpath "/System")'));assert(text.includes('(subpath "/System/Library")'));
});
test('FFmpeg license check accepts real wrapped LGPL output, rejects GPL and nonfree builds',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'maviso-license-test-'));const file=path.join(dir,'license.txt');
 try{const LGPL='configuration: --disable-gpl --disable-nonfree\nmodify it under the terms of the GNU Lesser General Public\nLicense as published by the Free Software Foundation; either\nversion 2.1 of the License, or (at your option) any later version.\n';
 const run=()=>spawnSync('bash',['scripts/runtime-check-license.sh',file],{cwd:root,encoding:'utf8'});
 await writeFile(file,LGPL);assert.equal(run().status,0);
 await writeFile(file,LGPL.replace('--disable-gpl','--enable-gpl'));assert.notEqual(run().status,0);
 await writeFile(file,LGPL.replace('--disable-nonfree','--enable-nonfree'));assert.notEqual(run().status,0);
 await writeFile(file,'GNU General Public License version 3');assert.notEqual(run().status,0);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('synthetic sandbox preflight rejects non-Mac before compilation or policy experiments',{skip:process.platform==='darwin'},()=>{
 const p=spawnSync(process.execPath,['tests/runtime/mac-sandbox-preflight.mjs'],{cwd:root,encoding:'utf8'});
 assert.equal(p.status,78);assert.match(p.stderr,/macOS.*arm64/);
});
test('Keychain probe is restricted to one synthetic item and never prints its data',async()=>{
 const text=await readFile(path.join(root,'tests/runtime/keychain-probe.c'),'utf8');
 assert.match(text,/com\.maviso\.runtime-smoke\./);assert.match(text,/kSecAttrService/);assert.match(text,/kSecAttrAccount/);
 assert.match(text,/kSecUseAuthenticationUIFail/);assert(!text.includes('kSecMatchLimitAll'));assert.match(text,/SecItemCopyMatching/);assert.match(text,/SecItemDelete/);
 assert(!text.includes('CFShow('));assert(!text.includes('CFDataGetBytePtr(result)'));
});
test('production fingerprint is stable and changes with path or byte changes',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'maviso-fingerprint-'));
 try{await Promise.all([mkdir(path.join(dir,'scripts')),mkdir(path.join(dir,'runtime'))]);
 await writeFile(path.join(dir,'scripts/runtime-fingerprint.mjs'),await readFile(path.join(root,'scripts/runtime-fingerprint.mjs')));
 await writeFile(path.join(dir,'scripts/package-runtime.sh'),'#!/bin/bash\n');await writeFile(path.join(dir,'scripts/publish-runtime.sh'),'#!/bin/bash\n# verify staged and final signature\n');await writeFile(path.join(dir,'runtime/policy.txt'),'deny');
 const run=()=>spawnSync(process.execPath,['scripts/runtime-fingerprint.mjs'],{cwd:dir,encoding:'utf8'});
 const a=run();assert.equal(a.status,0);assert.match(a.stdout.trim(),/^[a-f0-9]{64}$/);assert.equal(run().stdout,a.stdout);
 await writeFile(path.join(dir,'scripts/publish-runtime.sh'),'#!/bin/bash\n# changed publisher\n');assert.notEqual(run().stdout,a.stdout,'production fingerprint must bind the publisher invoked by packaging');await writeFile(path.join(dir,'scripts/publish-runtime.sh'),'#!/bin/bash\n# verify staged and final signature\n');
 await writeFile(path.join(dir,'runtime/policy.txt'),'allow');assert.notEqual(run().stdout,a.stdout);
 await writeFile(path.join(dir,'runtime/policy.txt'),'deny');await rename(path.join(dir,'runtime/policy.txt'),path.join(dir,'runtime/renamed.txt'));assert.notEqual(run().stdout,a.stdout);
 await symlink(path.join(dir,'runtime/renamed.txt'),path.join(dir,'runtime/link.txt'));assert.notEqual(run().status,0);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('dyld bootstrap reads the root directory only, never its whole subtree',async()=>{
 const text=await readFile(path.join(root,'runtime/soffice.sb'),'utf8');assert(text.includes('(literal "/")'));assert(!text.includes('(subpath "/")'));
});
test('office IPC socket path is fixed to the private cwd and converter gate precedes media build',async()=>{
 const wrapper=await readFile(path.join(root,'runtime/soffice.mjs'),'utf8');assert.match(wrapper,/OSL_SOCKET_PATH:'\.'/);assert.match(wrapper,/cwd:job/);
 const pack=await readFile(path.join(root,'scripts/package-runtime.sh'),'utf8');assert(pack.indexOf('--converter-only')>0);assert(pack.indexOf('--converter-only')<pack.indexOf('bash scripts/runtime-ffmpeg.sh'));
});
test('headless Office resolves CJK from fixed system fonts with a private job cache',async()=>{
 const wrapper=await readFile(path.join(root,'runtime/soffice.mjs'),'utf8');
 assert.match(wrapper,/<dir>\/System\/Library\/Fonts<\/dir>/);assert.match(wrapper,/<dir>\/System\/Library\/Fonts\/Supplemental<\/dir>/);
 assert.match(wrapper,/<cachedir prefix="xdg">fontconfig<\/cachedir>/);assert.match(wrapper,/FONTCONFIG_FILE:fontconfig\.config/);assert.match(wrapper,/FONTCONFIG_PATH:fontconfig\.configDir/);assert.match(wrapper,/XDG_CACHE_HOME:fontconfig\.cacheHome/);
 assert.match(wrapper,/mkdtemp\(path\.join\(canonicalJob,'\.maviso-fontconfig-'\)\)/);assert.match(wrapper,/HOME:job/);assert.match(wrapper,/stat\.uid!==process\.getuid\?\./);assert.match(wrapper,/stat\.mode&0o077/);assert.match(wrapper,/realpath\(directory\)!==directory/);assert.match(wrapper,/await assertPrivateDirectory\(cacheDir\)/);
});
test('only job-local Unix bind is admitted; IP and outbound permissions remain absent',async()=>{
 const policy=await readFile(path.join(root,'runtime/soffice.sb'),'utf8');
 assert(policy.includes('(allow network-bind (local unix-socket (subpath (param "JOB"))))'));
 assert(policy.includes('(deny network*)'));assert(!policy.includes('(allow network-outbound'));assert(!policy.includes('(allow network-inbound'));assert(!policy.includes('(local ip'));
 const source=await readFile(path.join(root,'tests/runtime/unix-probe.c'),'utf8');assert(source.includes('AF_UNIX'));assert(source.includes('AF_INET'));assert(source.includes('outsideUnixBindAllowed'));
});
test('AppKit uses only the individually proven registration broker, never broad service lookup',async()=>{
 const policy=await readFile(path.join(root,'runtime/soffice.sb'),'utf8');
 const names=[...policy.matchAll(/\(global-name "([^"]+)"\)/g)].map(match=>match[1]).sort();
 assert.deepEqual(names,[
  'com.apple.cfprefsd.daemon','com.apple.cfprefsd.agent','com.apple.FontObjectsServer','com.apple.FontRegistry',
  'com.apple.windowserver.active','com.apple.CoreServices.coreservicesd','com.apple.lsd.mapdb','com.apple.system.logger',
  'com.apple.coreservices.launchservicesd',
 ].sort());
 assert(!policy.includes('(allow mach-lookup)'));assert(!policy.includes('global-name-prefix'));
});
