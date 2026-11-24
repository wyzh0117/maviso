import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,rm,symlink,mkdir,rename,chmod,stat} from 'node:fs/promises';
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
 assert.deepEqual([...ids].sort(),['ffmpeg','node','ytdlp','ytdlp-source','ytdlp-licenses'].sort());
 assert.match(text,/ytdlp\|yt-dlp-onedir-arm64\.tar\.gz\|cfe751dc881f0c3d29d3a1b55fecb98260d2f9197afb19606017a88fad33dbc9\|22311758\|local-cache/);
 assert.match(text,/ytdlp-source\|yt-dlp-2026\.10\.26-no-shahid-source\.tar\.gz\|bfdb583fccec53b665a48066e2a8c2fd6e235c7864b4ff706be6e901cf380cb5\|3164496\|local-cache/);
 assert.match(text,/89c682593d76cd44233fa53b1563264e7de9cbb189cad169135c5b4fadfbc0a7/);
 assert.match(text,/cfe751dc881f0c3d29d3a1b55fecb98260d2f9197afb19606017a88fad33dbc9/);
 const manifest=JSON.parse(await readFile(path.join(root,'release/runtime-sources.json'),'utf8'));
 assert.equal(manifest.binaryInspection.assetSHA256,'3ccc6ea07af9abcb98e9ee1865906639f036205edc5601513cd0f1e03b79b3ba');
 assert.equal(manifest.binaryInspection.distributionArchive.sha256,'cfe751dc881f0c3d29d3a1b55fecb98260d2f9197afb19606017a88fad33dbc9');
});
test('packaging rejects every case-insensitive Shahid extractor name',async()=>{
 const text=await readFile(path.join(root,'scripts/package-runtime.sh'),'utf8');assert.match(text,/! grep -Fiq 'shahid'/);
});
test('runtime verifier preserves the fixed yt-dlp path with an exact relative onedir link',async()=>{
 const pack=await readFile(path.join(root,'scripts/package-runtime.sh'),'utf8');
 const verify=await readFile(path.join(root,'scripts/runtime-verify.sh'),'utf8');
 assert.match(pack,/ln -s 'yt-dlp-onedir\/yt-dlp_macos' "\$OUT\/bin\/yt-dlp"/);
 assert.match(verify,/readlink "\$RUNTIME\/bin\/yt-dlp"\)" == 'yt-dlp-onedir\/yt-dlp_macos'/);
});
test('verified cache rejects replaced bytes and symlinks without executing downloads',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'maviso-runtime-test-'));
 try{const file=path.join(dir,'artifact');await writeFile(file,'known bytes');const hash=createHash('sha256').update('known bytes').digest('hex');
 const run=(h:string)=>spawnSync('bash',['scripts/runtime-download.sh','--verify',file,h,'11'],{cwd:root,encoding:'utf8'});
 assert.equal(run(hash).status,0);await writeFile(file,'evil bytes!');assert.notEqual(run(hash).status,0);
 assert.notEqual(run('x'.repeat(64)).status,0);await rm(file);await writeFile(path.join(dir,'target'),'known bytes');await symlink(path.join(dir,'target'),file);assert.notEqual(run(hash).status,0);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('yt-dlp onedir extraction canonicalizes symlink modes and rejects unsafe tar members',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'maviso-ytdlp-onedir-test-'));await chmod(dir,0o700);
 const helper=path.join(root,'runtime/extract-ytdlp-onedir.py');
 const python=`import io,json,sys,tarfile
archive,raw=sys.argv[1:]; rows=json.loads(raw)
with tarfile.open(archive,'w:gz',format=tarfile.PAX_FORMAT) as tar:
 root=tarfile.TarInfo('yt-dlp-onedir');root.type=tarfile.DIRTYPE;root.mode=0o755;tar.addfile(root)
 for row in rows:
  item=tarfile.TarInfo(row['name']);item.mode=row.get('mode',0o644);kind=row['kind']
  if kind=='dir':item.type=tarfile.DIRTYPE;tar.addfile(item)
  elif kind=='symlink':item.type=tarfile.SYMTYPE;item.linkname=row['target'];tar.addfile(item)
  elif kind=='hardlink':item.type=tarfile.LNKTYPE;item.linkname=row['target'];tar.addfile(item)
  elif kind=='fifo':item.type=tarfile.FIFOTYPE;tar.addfile(item)
  elif kind=='pax':item.pax_headers={'comment':'unsafe'};data=b'x';item.type=tarfile.REGTYPE;item.size=len(data);tar.addfile(item,io.BytesIO(data))
  else:
   data=row.get('data','').encode();item.type=tarfile.REGTYPE;item.size=len(data);tar.addfile(item,io.BytesIO(data))`;
 const base=[
  {name:'yt-dlp-onedir/yt-dlp_macos',kind:'file',mode:0o755,data:'synthetic executable'},
  {name:'yt-dlp-onedir/_internal',kind:'dir',mode:0o755},
  {name:'yt-dlp-onedir/_internal/runtime.dat',kind:'file',data:'runtime'},
  {name:'yt-dlp-onedir/Python.framework',kind:'dir',mode:0o755},
  {name:'yt-dlp-onedir/Python.framework/Versions',kind:'dir',mode:0o755},
  {name:'yt-dlp-onedir/Python.framework/Versions/3.14',kind:'dir',mode:0o755},
  {name:'yt-dlp-onedir/Python.framework/Versions/3.14/Python',kind:'file',mode:0o755,data:'framework'},
  {name:'yt-dlp-onedir/Python.framework/Versions/Current',kind:'symlink',mode:0o755,target:'3.14'},
  {name:'yt-dlp-onedir/Python.framework/Python',kind:'symlink',mode:0o755,target:'Versions/Current/Python'},
 ];
 async function fixture(name:string,rows:any[]){
  const archive=path.join(dir,name),manifest=path.join(dir,`${name}.tsv`);
  const created=spawnSync('python3',['-c',python,archive,JSON.stringify(rows)],{cwd:root,encoding:'utf8'});
  assert.equal(created.status,0,created.stderr);
  const bytes=await readFile(archive),sha=createHash('sha256').update(bytes).digest('hex');
  await writeFile(manifest,`ytdlp|${name}|${sha}|${bytes.length}|local-cache\n`);
  return {archive,manifest};
 }
 try{
  const valid=await fixture('valid.tar.gz',base);
  async function extract(label:string,mask:string){
   const destination=path.join(dir,`valid-${label}`),inventory=path.join(dir,`valid-${label}-inventory.json`);
   const accepted=spawnSync('/bin/sh',['-c',`umask ${mask}; exec python3 "$@"`,'sh',helper,valid.archive,destination,valid.manifest,inventory],{cwd:root,encoding:'utf8'});
   assert.equal(accepted.status,0,accepted.stderr);assert.equal(await readFile(path.join(destination,'_internal/runtime.dat'),'utf8'),'runtime');
   assert.equal((await readFile(path.join(destination,'Python.framework/Python'))).toString(),'framework');
   const receipt=JSON.parse(await readFile(inventory,'utf8'));assert.equal(receipt.regularFiles,3);assert.equal(receipt.symlinks,2);assert.match(receipt.treeSha256,/^[a-f0-9]{64}$/);
   assert.equal((await stat(inventory)).mode&0o777,0o600);return receipt;
  }
  const defaultUmask=await extract('umask-022','022'),privateUmask=await extract('umask-077','077');
  assert.equal(privateUmask.treeSha256,defaultUmask.treeSha256);
  for(const [name,rows] of [
   ['traversal.tar.gz',[...base,{name:'yt-dlp-onedir/../escape',kind:'file',data:'x'}]],
   ['escape-link.tar.gz',[...base,{name:'yt-dlp-onedir/escape',kind:'symlink',mode:0o755,target:'../../outside'}]],
   ['hardlink.tar.gz',[...base,{name:'yt-dlp-onedir/hard',kind:'hardlink',target:'yt-dlp-onedir/yt-dlp_macos'}]],
   ['special.tar.gz',[...base,{name:'yt-dlp-onedir/fifo',kind:'fifo'}]],
   ['pax.tar.gz',[...base,{name:'yt-dlp-onedir/pax',kind:'pax'}]],
   ['duplicate.tar.gz',[...base,{name:'yt-dlp-onedir/_internal/runtime.dat',kind:'file',data:'shadow'}]],
  ] satisfies [string, unknown[]][]){
   const invalid=await fixture(name,rows),out=path.join(dir,name+'.out'),receiptPath=path.join(dir,name+'.receipt');
   const rejected=spawnSync('python3',[helper,invalid.archive,out,invalid.manifest,receiptPath],{cwd:root,encoding:'utf8'});
   assert.equal(rejected.status,65,name);assert.equal(await readFile(path.join(dir,'outside')).catch(()=>null),null,name);
   assert.equal(await readFile(receiptPath).catch(()=>null),null,name);
  }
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
test('Keychain smoke records a private marker before Add and cleans uncertain results exactly',async()=>{
 const text=await readFile(path.join(root,'tests/runtime/mac-smoke.mjs'),'utf8');
 const marker=text.indexOf('await marker.writeFile(`${service}\\n`);await marker.sync()');
 const add=text.indexOf("run(keychainProbe,['create',service],keychainOptions)");
 assert(marker>=0&&add>marker);assert.match(text,/HOME:userInfo\(\)\.homedir/);assert.match(text,/keychainCreateAttempted&&!keychainDuplicate/);
 assert.match(text,/created\.status===-25299/);assert.match(text,/run\(keychainProbe,\['delete',service\]/);
 assert.match(text,/duplicateItem:true,deleteAttempted:false/);assert.match(text,/keychainCleanupVerified\|\|!keychainCreateAttempted\|\|keychainDuplicate/);
 assert.match(text,/run\(keychainProbe,\['read',service\]/);assert.match(text,/keychainCleanupSidecar=keychainSidecar/);
 assert(!text.includes('homedir()'));
});
test('production fingerprint is stable and changes with path or byte changes',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'maviso-fingerprint-'));
 try{await Promise.all([mkdir(path.join(dir,'scripts')),mkdir(path.join(dir,'runtime'))]);
 await writeFile(path.join(dir,'scripts/runtime-fingerprint.mjs'),await readFile(path.join(root,'scripts/runtime-fingerprint.mjs')));
 await writeFile(path.join(dir,'scripts/native-package-policy.sh'),'#!/bin/bash\n');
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
