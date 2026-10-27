// Uses only the extracted application and Node standard library. No Homebrew,
// project node_modules, compiler, developer converter or network is required.
import assert from 'node:assert/strict';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';
import {access,copyFile,mkdir,mkdtemp,readFile,readdir,realpath,rm,writeFile} from 'node:fs/promises';
import {constants} from 'node:fs';import {spawnSync} from 'node:child_process';import {tmpdir} from 'node:os';
if(process.platform!=='darwin'||process.arch!=='arm64')throw new Error('Relocated runtime needs actual macOS arm64');
if(process.env.MAVISO_DEEPSEEK_TEST_KEY)throw new Error('Relocation smoke must be secret-free');
const app=await realpath(process.argv[2]),out=path.resolve(process.argv[3]),resources=path.join(app,'Contents/Resources'),runtime=path.join(resources,'Runtime'),repo=path.resolve(fileURLToPath(new URL('../..',import.meta.url)));
assert(app.includes('Relocated 满视 Workspace'));await mkdir(out,{recursive:true});
const base=await realpath(await mkdtemp(path.join(tmpdir(),'maviso-relocation-'))),checks={};
const env={PATH:'/usr/bin:/bin:/usr/sbin:/sbin',HOME:base,TMPDIR:base,LANG:'en_US.UTF-8'};
function run(bin,args,options={}){const result=spawnSync(bin,args,{encoding:'utf8',env,timeout:100_000,maxBuffer:2_000_000,...options});assert.equal(result.error,undefined,`${path.basename(bin)} failed to execute`);assert.equal(result.status,0,`${path.basename(bin)} exited ${result.status}: ${result.stderr}`);return result.stdout;}
const evidence={status:'running',scope:'actual ZIP extracted in Unicode/space path; bundled tools only; no model calls',checks};
try{
 for(const file of ['node/bin/node','bin/ffmpeg','bin/ffprobe','bin/yt-dlp','bin/soffice'])await access(path.join(runtime,file),constants.X_OK);
 assert.match(run(path.join(runtime,'node/bin/node'),['--version']),/^v24\.22\.1/);checks.node=true;
 assert.match(run(path.join(runtime,'bin/ffmpeg'),['-version']),/ffmpeg version/);assert.match(run(path.join(runtime,'bin/ffprobe'),['-version']),/ffprobe version/);checks.mediaVersions=true;
 const input=path.join(repo,'tests/fixtures/generation/synthetic.mp4');
 assert(JSON.parse(run(path.join(runtime,'bin/ffprobe'),['-v','error','-show_streams','-of','json',input])).streams.length>0);
 run(path.join(runtime,'bin/ffmpeg'),['-v','error','-xerror','-err_detect','explode','-i',input,'-f','null','-']);checks.actualMediaDecode=true;
 assert.match(run(path.join(runtime,'bin/yt-dlp'),['--ignore-config','--no-plugin-dirs','--no-remote-components','--js-runtimes',`node:${runtime}/node/bin/node`,'--version']),/^2026\./);checks.ytdlp=true;
 const job=await mkdtemp(path.join(base,'.maviso-import-'));for(const name of ['profile/user','converted','preview'])await mkdir(path.join(job,name),{recursive:true,mode:0o700});
 const flags=[`-env:UserInstallation=${pathToFileURL(path.join(job,'profile')).href}`,'--headless','--nologo','--nodefault','--norestore'];
 await copyFile(path.join(repo,'tests/fixtures/documents/complex.doc'),path.join(job,'input.doc'));
 assert.match(run(path.join(runtime,'bin/soffice'),[...flags,'--version'],{cwd:job}),/LibreOffice 26\.8\.1/);
 run(path.join(runtime,'bin/soffice'),[...flags,'--convert-to','docx:Office Open XML Text','--outdir',path.join(job,'converted'),path.join(job,'input.doc')],{cwd:job});assert.equal((await readFile(path.join(job,'converted/input.docx'))).subarray(0,2).toString(),'PK');checks.actualBinaryDOCImport=true;
 run(path.join(runtime,'bin/soffice'),[...flags,'--convert-to','pdf:writer_pdf_Export','--outdir',path.join(job,'preview'),path.join(job,'input.doc')],{cwd:job});
 const pdf=path.join(job,'preview/input.pdf');assert.equal((await readFile(pdf)).subarray(0,5).toString(),'%PDF-');checks.actualPDFConversion=true;
 const rendered=path.join(job,'rendered');run(path.join(resources,'Helpers/MavisoRenderPDF'),[pdf,rendered]);
 const pages=(await readdir(rendered)).filter(x=>/^page-\d+\.png$/.test(x));assert(pages.length>0);for(const page of pages)assert.equal((await readFile(path.join(rendered,page))).subarray(1,4).toString(),'PNG');checks.actualBundledPDFKitPages=pages.length;
 evidence.status='passed';
}catch(error){evidence.status='failed';evidence.error=String(error.message);throw error;}
finally{await writeFile(path.join(out,'runtime-results.json'),JSON.stringify(evidence,null,2)+'\n');await rm(base,{recursive:true,force:true});}
