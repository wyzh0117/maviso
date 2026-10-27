import {readdir,lstat,realpath,writeFile} from 'node:fs/promises';import path from 'node:path';import {execFileSync} from 'node:child_process';
const root=await realpath(process.argv[2]);const files=[];const lines=[];const failures=[];
async function walk(dir){for(const entry of await readdir(dir,{withFileTypes:true})){const p=path.join(dir,entry.name);if(entry.isDirectory())await walk(p);else if(entry.isFile())files.push(p);else if(entry.isSymbolicLink()){const dest=await realpath(p);if(!dest.startsWith(root+'/'))failures.push(`symlink escapes runtime: ${p}`);}}}await walk(root);
const mach=[];for(const p of files){if(execFileSync('/usr/bin/file',['-b',p],{encoding:'utf8'}).includes('Mach-O'))mach.push(p);}
for(const p of mach){const arch=execFileSync('/usr/bin/lipo',['-archs',p],{encoding:'utf8'}).trim();if(!arch.split(' ').includes('arm64'))failures.push(`missing arm64: ${p}`);
 const linked=execFileSync('/usr/bin/otool',['-L',p],{encoding:'utf8'});lines.push(linked);
 const rpaths=[];const load=execFileSync('/usr/bin/otool',['-l',p],{encoding:'utf8'});for(const match of load.matchAll(/cmd LC_RPATH\s+cmdsize \d+\s+path (.*?) \(offset/g))rpaths.push(match[1]);
 for(const row of linked.split('\n').slice(1)){const dep=row.trim().split(' (compatibility')[0];if(!dep||dep.endsWith(':'))continue;
 if(dep.startsWith('/System/Library/')||dep.startsWith('/usr/lib/'))continue;
 if(dep.startsWith('@loader_path/')){const actual=path.resolve(path.dirname(p),dep.slice(13));if(!files.includes(actual))failures.push(`missing loader dependency ${dep} in ${p}`);continue;}
 if(dep.startsWith('@executable_path/')){const relative=dep.slice(17);const candidates=[path.resolve(path.dirname(p),relative),path.resolve(root,'LibreOffice.app/Contents/MacOS',relative)];if(!candidates.some(c=>files.includes(c)))failures.push(`missing executable dependency ${dep} in ${p}`);continue;}
 if(dep.startsWith('@rpath/')){const name=dep.slice(7);const candidates=rpaths.flatMap(rp=>[rp.replace('@loader_path',path.dirname(p)).replace('@executable_path',path.join(root,'LibreOffice.app/Contents/MacOS'))]).map(rp=>path.resolve(rp,name));if(!candidates.some(c=>files.includes(c))&&!files.some(f=>f.endsWith('/'+name)))failures.push(`unresolved rpath dependency ${dep} in ${p}`);continue;}
 // otool prints an install-name as first entry for dylibs; allow only bundle-relative variants above.
 failures.push(`external dependency ${dep} in ${p}`);
 }
}
await writeFile(path.join(root,'evidence','link-closure.txt'),lines.join('\n'));
await writeFile(path.join(root,'evidence','link-closure.json'),JSON.stringify({architecture:'arm64',machObjects:mach.length,failures},null,2)+'\n');
if(failures.length)throw new Error(failures.join('\n'));
