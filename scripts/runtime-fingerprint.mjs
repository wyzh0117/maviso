// Stable production-input identity, usable on Linux and macOS before downloading runtime bytes.
import path from 'node:path';import {readdir,lstat,readFile} from 'node:fs/promises';import {createHash} from 'node:crypto';
if(process.argv.length!==2&&!(process.argv.length===3&&process.argv[2]==='--list'))process.exit(64);
const root=path.resolve(import.meta.dirname,'..');
async function collect(relative){
 const info=await lstat(path.join(root,relative));if(info.isSymbolicLink())throw new Error(`Symlinked production input rejected: ${relative}`);
 if(info.isFile())return [relative];if(!info.isDirectory())throw new Error(`Unsupported production input: ${relative}`);
 return (await Promise.all((await readdir(path.join(root,relative))).map(name=>collect(`${relative}/${name}`)))).flat();
}
const files=[...await collect('runtime'),'scripts/package-runtime.sh','scripts/native-package-policy.sh','scripts/publish-runtime.sh','scripts/runtime-fingerprint.mjs',...(await readdir(path.join(root,'scripts'))).filter(name=>/^runtime-.*\.sh$/.test(name)).map(name=>`scripts/${name}`)].sort();
const hash=createHash('sha256'),details=[];
for(const file of files){const info=await lstat(path.join(root,file));if(!info.isFile()||info.isSymbolicLink())throw new Error(`Invalid production input: ${file}`);const digest=createHash('sha256').update(await readFile(path.join(root,file))).digest('hex');hash.update(file+'\0'+digest+'\n');details.push({path:file,sha256:digest});}
console.log(process.argv[2]==='--list'?JSON.stringify(details,null,2):hash.digest('hex'));
