import {readdir,realpath,writeFile} from 'node:fs/promises';import path from 'node:path';import {execFileSync} from 'node:child_process';import {parseLoadCommands} from './macho-policy.ts';
const root=await realpath(process.argv[2]),files=[],lines=[],loadLines=[],failures=[],mach=[];
async function walk(dir){for(const entry of await readdir(dir,{withFileTypes:true})){const p=path.join(dir,entry.name);if(entry.isDirectory())await walk(p);else if(entry.isFile())files.push(p);else if(entry.isSymbolicLink()){try{const dest=await realpath(p);if(!dest.startsWith(root+'/'))failures.push(`symlink escapes runtime: ${p}`);}catch{failures.push(`broken runtime symlink: ${p}`);}}}}await walk(root);
for(const p of files){if(execFileSync('/usr/bin/file',['-b',p],{encoding:'utf8'}).includes('Mach-O'))mach.push(p);}
const commands=new Map();
for(const p of mach){const arch=execFileSync('/usr/bin/lipo',['-archs',p],{encoding:'utf8'}).trim();if(!arch.split(' ').includes('arm64')){failures.push(`missing arm64: ${p}`);continue;}
 lines.push(execFileSync('/usr/bin/otool',['-arch','arm64','-L',p],{encoding:'utf8'}));
 const load=execFileSync('/usr/bin/otool',['-arch','arm64','-l',p],{encoding:'utf8'});loadLines.push(load);commands.set(p,parseLoadCommands(load));
}
const executableDirs=[path.join(root,'LibreOffice.app/Contents/MacOS'),path.join(root,'node/bin'),path.join(root,'bin')];
const expand=(value,loader)=>executableDirs.map(exe=>value.replace('@loader_path',path.dirname(loader)).replace('@executable_path',exe));
async function containedExisting(candidate){try{const actual=await realpath(candidate);return actual.startsWith(root+'/')&&files.includes(actual);}catch{return false;}}
for(const [p,{dependencies,rpaths}] of commands){
 // A dlopened image can inherit its executable's rpaths, not arbitrary basename matches.
 const inherited=[...commands].filter(([f])=>executableDirs.includes(path.dirname(f))).flatMap(([f,c])=>c.rpaths.flatMap(r=>expand(r,f)));
 for(const dep of dependencies){
  if(dep.startsWith('/System/Library/')||dep.startsWith('/usr/lib/'))continue;
  let candidates=[];
  if(dep.startsWith('@loader_path/'))candidates=[path.resolve(path.dirname(p),dep.slice(13))];
  else if(dep.startsWith('@executable_path/'))candidates=executableDirs.map(d=>path.resolve(d,dep.slice(17)));
  else if(dep.startsWith('@rpath/'))candidates=[...rpaths.flatMap(r=>expand(r,p)),...inherited].map(r=>path.resolve(r,dep.slice(7)));
  else {failures.push(`external dependency ${dep} in ${p}`);continue;}
  if(!(await Promise.all(candidates.map(containedExisting))).some(Boolean))failures.push(`unresolved dependency ${dep} in ${p}; candidates: ${candidates.join(', ')}`);
 }
}
await writeFile(path.join(root,'evidence','link-closure.txt'),lines.join('\n'));
await writeFile(path.join(root,'evidence','macho-load-commands.txt'),loadLines.join('\n'));
await writeFile(path.join(root,'evidence','link-closure.json'),JSON.stringify({architecture:'arm64',machObjects:mach.length,installIDs:[...commands].map(([file,c])=>({file,ids:c.ids})),failures},null,2)+'\n');
if(failures.length)throw new Error(failures.join('\n'));
