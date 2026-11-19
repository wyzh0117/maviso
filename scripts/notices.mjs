import {copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';

const output='dist/notices';
await mkdir('dist',{recursive:true});
const stage=await mkdtemp('dist/.notices-');
const next=path.join(stage,'next');
const previous=path.join(stage,'previous');
let preserveStage=false;

try{
 const count=await writeNotices(next);
 let hasPrevious=false;
 try{
  await rename(output,previous);
  hasPrevious=true;
 }catch(error){
  if(error.code!=='ENOENT')throw error;
 }
 try{
  await rename(next,output);
 }catch(error){
  if(hasPrevious){
   try{
    await rename(previous,output);
   }catch(restoreError){
    preserveStage=true;
    throw new AggregateError([error,restoreError],'Cannot restore generated notices from '+previous);
   }
  }
  throw error;
 }
 console.log('Recorded '+count+' production dependency license inventories.');
}finally{
 if(!preserveStage)await rm(stage,{recursive:true,force:true});
}

async function writeNotices(noticeRoot){
 const lock=JSON.parse(await readFile('package-lock.json','utf8'));
 const rows=[];
 await mkdir(path.join(noticeRoot,'npm'),{recursive:true});
 for(const [location,record] of Object.entries(lock.packages)){
  if(!location||record.dev||!location.startsWith('node_modules/'))continue;
  if(location.split('/').some(part=>!part||part==='.'||part==='..'||part.includes('\\'))){
   throw new Error('Invalid installed production package location: '+location);
  }
  let pkg;
  try{
   pkg=JSON.parse(await readFile(path.join(location,'package.json'),'utf8'));
  }catch{
   throw new Error('Missing installed production package '+location);
  }
  if(typeof pkg.version!=='string'||!/^[A-Za-z0-9][A-Za-z0-9.+_-]*$/.test(pkg.version)){
   throw new Error('Invalid installed production package version: '+location);
  }
  // Lock locations keep nested copies separate even when their names and versions match.
  const noticeDir=path.posix.join('npm',location,pkg.version);
  const files=(await readdir(location)).filter(f=>/^(license|licence|notice|copying|third.party.licenses?)(\.|$|-)/i.test(f));
  if(!files.length){
   for(const file of ['README.md','package.json']){
    try{await readFile(path.join(location,file));files.push(file);}catch{}
   }
  }
  const notices=[];
  await mkdir(path.join(noticeRoot,noticeDir),{recursive:true});
  for(const file of files){
   const notice=path.posix.join(noticeDir,file);
   try{
    await copyFile(path.join(location,file),path.join(noticeRoot,notice));
    notices.push(notice);
   }catch(error){
    if(error.code!=='EISDIR')throw error;
   }
  }
  rows.push({
   name:pkg.name??location.slice(13),
   version:pkg.version,
   license:pkg.license??record.license??'See upstream notices',
   repository:typeof pkg.repository==='object'?pkg.repository.url:pkg.repository,
   notices,
  });
 }
 rows.sort((a,b)=>a.name.localeCompare(b.name));
 await writeFile(path.join(noticeRoot,'dependencies.json'),JSON.stringify(rows,null,2)+'\n');
 const markdown=rows.map(row=>{
  const links=row.notices.length
   ?row.notices.map(file=>'['+path.basename(file)+']('+file+')').join(', ')
   :'license identified by upstream package metadata; see source repository';
  return `- **${row.name} ${row.version}** — ${row.license}; ${links}${row.repository?' — '+row.repository:''}`;
 });
 await writeFile(path.join(noticeRoot,'THIRD_PARTY.md'),
  '# Bundled JavaScript dependencies\n\nThese packages are bundled into the trusted workspace or private worker. Their original license and notice files are retained alongside this inventory. Runtime executables have a separate Runtime/licenses inventory.\n\n'+markdown.join('\n')+'\n');
 await copyFile('licenses/nodable-val-parsers-MIT.txt',path.join(noticeRoot,'nodable-val-parsers-MIT.txt'));
 return rows.length;
}
