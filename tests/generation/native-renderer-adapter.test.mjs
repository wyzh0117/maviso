import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,realpathSync} from 'node:fs';
import {chmod,mkdtemp,readFile,rm,writeFile,readdir,mkdir,symlink} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pdfRendererPathForTests,testRendererDelegateCommand} from '../fixtures/generation/rendering.ts';

function syntheticTwoPagePDF(){
 const content=[Buffer.from('BT /F1 24 Tf 72 720 Td (Synthetic preview page 1) Tj ET'),Buffer.from('BT /F1 24 Tf 72 720 Td (Synthetic preview page 2) Tj ET')];
 const objects=[
  Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
  Buffer.from('<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>'),
  Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>'),
  Buffer.concat([Buffer.from('<< /Length '+content[0].length+' >>\nstream\n'),content[0],Buffer.from('\nendstream')]),
  Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>'),
  Buffer.concat([Buffer.from('<< /Length '+content[1].length+' >>\nstream\n'),content[1],Buffer.from('\nendstream')]),
  Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
 ];
 let pdf=Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');const offsets=[0];
 for(let i=0;i<objects.length;i++){offsets.push(pdf.length);pdf=Buffer.concat([pdf,Buffer.from((i+1)+' 0 obj\n'),objects[i],Buffer.from('\nendobj\n')]);}
 const xref=pdf.length;let tail='xref\n0 '+offsets.length+'\n0000000000 65535 f \n';
 for(const offset of offsets.slice(1))tail+=String(offset).padStart(10,'0')+' 00000 n \n';
 tail+='trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
 return Buffer.concat([pdf,Buffer.from(tail)]);
}

test('non-macOS renderer tests retain the pdftoppm fallback',()=>{
 assert.equal(pdfRendererPathForTests('linux'),'pdftoppm');
 assert.match(testRendererDelegateCommand('linux'),/exec pdftoppm -png -r 110/);
});

test('macOS bundle path policy is portable and rejects external or symlinked helpers',async t=>{
 const root=realpathSync(await mkdtemp(path.join(tmpdir(),'maviso-pdf-renderer-path-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const dist=path.join(root,'dist');
 const app=path.join(dist,'Maviso.app');
 const helper=path.join(app,'Contents/Resources/Helpers/MavisoRenderPDF');
 const required=[
  path.join(app,'Contents/Info.plist'),
  path.join(app,'Contents/MacOS/Maviso'),
  path.join(app,'Contents/Resources/Runtime/node/bin/node'),
  path.join(app,'Contents/Resources/Worker/worker.cjs'),
  helper
 ];
 for(const file of required)await mkdir(path.dirname(file),{recursive:true});
 await writeFile(required[0],'synthetic Info.plist');
 await writeFile(required[1],'#!/bin/sh\nexit 0\n');
 await writeFile(required[2],'#!/bin/sh\nexit 0\n');
 await writeFile(required[3],'synthetic worker');
 await writeFile(helper,'#!/bin/sh\nexit 0\n');
 await chmod(required[1],0o755);await chmod(required[2],0o755);await chmod(helper,0o755);
 const signed=spawnSync('codesign',['--force','--sign','-',helper],{encoding:'utf8'});
 assert.equal(signed.error,undefined,signed.error?.message);assert.equal(signed.status,0,signed.stderr);
 assert.equal(pdfRendererPathForTests('darwin',helper,dist),helper);
 assert.match(testRendererDelegateCommand('darwin',helper,dist),/MavisoRenderPDF/);
 assert.equal(pdfRendererPathForTests('linux',helper,dist),'pdftoppm');
 const arbitrary=path.join(root,'arbitrary','pdftoppm');
 await mkdir(path.dirname(arbitrary),{recursive:true});await writeFile(arbitrary,'#!/bin/sh\nexit 0\n');await chmod(arbitrary,0o755);
 assert.throws(()=>pdfRendererPathForTests('darwin',arbitrary,dist),/Maviso\.app/);
 const external=path.join(root,'external','Maviso.app/Contents/Resources/Helpers/MavisoRenderPDF');
 await mkdir(path.dirname(external),{recursive:true});await writeFile(external,'#!/bin/sh\nexit 0\n');await chmod(external,0o755);
 assert.throws(()=>pdfRendererPathForTests('darwin',external,dist),/candidate dist/);
 await writeFile(helper,'#!/bin/sh\nexit 1\n');
 assert.throws(()=>pdfRendererPathForTests('darwin',helper,dist),/invalid code signature/);
 const alias=path.join(dist,'linked/Maviso.app/Contents/Resources/Helpers/MavisoRenderPDF');
 await mkdir(path.dirname(alias),{recursive:true});await symlink(helper,alias);
 assert.throws(()=>pdfRendererPathForTests('darwin',alias,dist),/real file/);
});
test('the selected bundled PDFKit or Linux fallback helper satisfies both CLI wrapper contracts',async t=>{
 if(process.platform!=='darwin'){
  const probe=spawnSync('pdftoppm',['-v'],{stdio:'ignore'});
  if(probe.error)return t.skip('Linux fallback path is asserted separately; pdftoppm is unavailable.');
 }else if(!process.env.MAVISO_TEST_PDF_RENDERER&&![path.resolve('dist/native-acceptance/Relocated 满视 Workspace/Maviso.app/Contents/Resources/Helpers/MavisoRenderPDF'),path.resolve('dist/Maviso.app/Contents/Resources/Helpers/MavisoRenderPDF')].some(existsSync)){
  return t.skip('Candidate Maviso.app PDFKit helper is not built; bundle path policy remains covered separately.');
 }
 const renderer=pdfRendererPathForTests();
 const job=await mkdtemp(path.join(tmpdir(),'maviso-renderer-contract-'));
 t.after(()=>rm(job,{recursive:true,force:true}));
 const input=path.join(job,'two-page.pdf');await writeFile(input,syntheticTwoPagePDF());
 const oldSecret=process.env.MAVISO_TEST_SECRET,oldOptions=process.env.NODE_OPTIONS;
 process.env.MAVISO_TEST_SECRET='sentinel-secret';process.env.NODE_OPTIONS='--trace-warnings';
 t.after(()=>{if(oldSecret===undefined)delete process.env.MAVISO_TEST_SECRET;else process.env.MAVISO_TEST_SECRET=oldSecret;if(oldOptions===undefined)delete process.env.NODE_OPTIONS;else process.env.NODE_OPTIONS=oldOptions;});
 const wrappers=[
  {name:'custom',checks:'[ "$#" -eq 2 ] || exit 9\n[ ! -e "$2" ] || exit 12\n'},
  {name:'clean-env',checks:'[ -z "${MAVISO_TEST_SECRET-}" ] || exit 10\n[ -z "${NODE_OPTIONS-}" ] || exit 11\n[ "$#" -eq 2 ] || exit 9\n[ ! -e "$2" ] || exit 12\n'}
 ];
 for(const item of wrappers){
  const helper=path.join(job,item.name),output=path.join(job,item.name+'-pages');
  const body='#!/bin/sh\n'+item.checks+testRendererDelegateCommand()+'\n';
  await writeFile(helper,body,{mode:0o700});
  const env={PATH:[job,'/usr/bin','/bin','/usr/sbin','/sbin'].join(path.delimiter),HOME:job,TMPDIR:job,LANG:'en_US.UTF-8'};
  const result=spawnSync(helper,[input,output],{cwd:job,env,encoding:'utf8'});
  assert.equal(result.error,undefined,result.error?.message);assert.equal(result.status,0,result.stderr);
  assert.equal(existsSync(output),true);
  const names=(await readdir(output)).filter(name=>/^page-\d+\.png$/.test(name)).sort();
  assert.deepEqual(names,['page-1.png','page-2.png']);
  for(const name of names){
   const png=await readFile(path.join(output,name));
   assert.equal(png.subarray(1,4).toString(),'PNG');
   assert.equal(png.subarray(12,16).toString(),'IHDR');
   assert.ok(png.readUInt32BE(16)>=300&&png.readUInt32BE(20)>=300);
  }
 }
});
