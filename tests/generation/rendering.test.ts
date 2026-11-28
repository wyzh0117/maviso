import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rm,readdir,symlink,realpath,copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {existsSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import AdmZip from 'adm-zip';
import {GenerationError,renderGeneration as renderGenerationProduct,validatePlan} from '../../packages/generation/src/index.ts';
import {renderGenerationForTests as renderGeneration,testRendererDelegateCommand} from '../fixtures/generation/rendering.ts';
import {inspectPPTX,designFor} from '../../packages/generation/src/renderers.ts';
import {materialize,blockMediaIds} from '../../packages/generation/src/content.ts';
import {sampleRequest,samplePlan} from '../fixtures/generation/sample.ts';
const hash=(v:Buffer)=>createHash('sha256').update(v).digest('hex');
async function root(t:any){const dir=await realpath(await mkdtemp(path.join(tmpdir(),'maviso-generation-')));t.after(()=>rm(dir,{recursive:true,force:true}));return dir;}

test('encoded inline media references retain the adopted asset through validation and rendering',async t=>{
 const dir=await root(t);await mkdir(path.join(dir,'assets'));await copyFile(path.resolve('tests/fixtures/generation/poster.png'),path.join(dir,'assets/clip one.png'));
 const request=sampleRequest('html');request.snapshot.media=[{id:'chosen',kind:'image',title:'Encoded inline image',relativePath:'assets/clip one.png',state:'verified'}];request.snapshot.sections[0].blocks.push({id:'block-image',kind:'image',html:'<img src="assets/clip%20one.png?download=1#preview">'});
 const plan=samplePlan();plan.pages[0].blockIds.push('block-image');plan.pages[0].mediaIds=['chosen'];const validated=validatePlan(plan,request);const pages=materialize(request,validated);assert.ok(pages[0].elements.some(element=>element.kind==='media'&&element.mediaId==='chosen'));
 const result=await renderGeneration(request,validated,{documentRoot:dir,outputDir:'encoded-inline'});assert.ok(result.outputs.some(output=>output.kind==='asset'));assert.equal(result.previewPaths.length,2);
 const asset=result.outputs.find(output=>output.kind==='asset')!,assetPath=asset.relativePath.slice(asset.relativePath.indexOf('assets/'));
 for(const kind of ['arranged-html','arranged-md'] as const){const arranged=await readFile(path.join(dir,result.outputs.find(output=>output.kind===kind)!.relativePath),'utf8');assert.ok(arranged.includes(assetPath),kind+' must reference the published asset');assert.ok(!arranged.includes('clip one.png')&&!arranged.includes('clip%20one.png'),kind+' must not retain the source path');}
});

test('inline media matching keeps images distinct from video poster paths',()=>{
 const request=sampleRequest('html');
 request.snapshot.media=[
  {id:'movie',kind:'video',title:'Movie',relativePath:'assets/movie.mp4',posterPath:'assets/cover one.png',state:'verified'},
  {id:'cover',kind:'image',title:'Cover',relativePath:'assets/cover one.png',state:'verified'}
 ];
 const coverBlock={id:'block-cover',kind:'image' as const,html:'<img src="assets/cover%20one.png?download=1">'};
 const movieBlock={id:'block-movie',kind:'video' as const,html:'<video src="assets/movie.mp4" poster="assets/cover%20one.png?download=1"></video>'};
 request.snapshot.sections[0].blocks=[coverBlock,movieBlock];request.brief.requiredBlockIds=['block-cover','block-movie'];request.brief.targetPages=1;
 assert.deepEqual(blockMediaIds(coverBlock,request.snapshot.media),['cover']);
 assert.deepEqual(blockMediaIds(movieBlock,request.snapshot.media),['movie','cover']);
 const plan=samplePlan();plan.pages=[{id:'page-media',title:'媒体',body:[],blockIds:['block-cover','block-movie'],sourceIds:[],mediaIds:[],layout:'image'}];
 const validated=validatePlan(plan,request),pages=materialize(request,validated);
 assert.deepEqual(pages[0].elements.filter(element=>element.kind==='media').map(element=>element.kind==='media'?element.mediaId:''),['cover','movie']);
});

test('source-only video and audio resolve through their parent players',()=>{
 const request=sampleRequest('html');request.snapshot.media=[
  {id:'movie',kind:'video',title:'Movie',relativePath:'assets/movie.mp4',state:'verified'},
  {id:'sound',kind:'audio',title:'Sound',relativePath:'assets/sound.mp3',state:'verified'}
 ];
 request.snapshot.sections[0].blocks=[
  {id:'video-block',kind:'video',html:'<video><source src="assets/movie.mp4"></video>'},
  {id:'audio-block',kind:'audio',html:'<audio><source src="assets/sound.mp3"></audio>'}
 ];
 request.brief.requiredBlockIds=['video-block','audio-block'];request.brief.targetPages=1;
 assert.deepEqual(blockMediaIds(request.snapshot.sections[0].blocks[0],request.snapshot.media),['movie']);
 assert.deepEqual(blockMediaIds(request.snapshot.sections[0].blocks[1],request.snapshot.media),['sound']);
 const plan=samplePlan();plan.pages=[{id:'page-media',title:'媒体',body:[],blockIds:['video-block','audio-block'],sourceIds:[],mediaIds:[],layout:'image'}];
 const pages=materialize(request,validatePlan(plan,request));
 assert.deepEqual(pages[0].elements.filter(element=>element.kind==='media').map(element=>element.kind==='media'?element.mediaId:''),['movie','sound']);
});

test('wrong-kind explicit IDs and block media fallbacks fail closed',()=>{
 const request=sampleRequest('html');request.snapshot.media=[{id:'movie',kind:'video',title:'Movie',relativePath:'assets/movie.mp4',state:'verified'}];
 const explicit={id:'explicit',kind:'image' as const,html:'<img data-media-id="movie" src="assets/movie.mp4">'};
 const fallback={id:'fallback',kind:'image' as const,html:'<img src="assets/movie.mp4">',mediaId:'movie'};
 for(const block of [explicit,fallback]){
  request.snapshot.sections[0].blocks=[block];request.brief.requiredBlockIds=[block.id];request.brief.targetPages=1;
  const plan=samplePlan();plan.pages=[{id:'page-media',title:'媒体',body:[],blockIds:[block.id],sourceIds:[],mediaIds:[],layout:'image'}];
  assert.throws(()=>materialize(request,validatePlan(plan,request)),error=>error instanceof GenerationError&&error.code==='missing_media');
 }
});

test('poster-only images are staged and nested alternate sources cannot survive in arranged output',async t=>{
 const dir=await root(t);await mkdir(path.join(dir,'assets'));
 await copyFile(path.resolve('tests/fixtures/generation/poster.png'),path.join(dir,'assets/poster.png'));
 const video=await readFile(path.resolve('tests/fixtures/generation/synthetic.mp4'));await writeFile(path.join(dir,'assets/clip.mp4'),video);
 const request=sampleRequest('html');request.snapshot.media=[
  {id:'movie',kind:'video',title:'Movie',relativePath:'assets/clip.mp4',state:'verified',verification:{checkedAt:'2026-10-27T00:00:00Z',toolVersions:{ffprobe:'8.1.3'},decoded:true,sha256:hash(video),actualTracks:['video'],reasons:[]}},
  {id:'poster',kind:'image',title:'Poster',relativePath:'assets/poster.png',state:'unverified'}
 ];
 request.snapshot.sections[0].blocks=[{id:'movie-block',kind:'video',html:'<video poster="assets/poster.png"><source src="assets/clip.mp4"><source src="assets/alternate.mp4"></video>'}];
 request.brief.requiredBlockIds=['movie-block'];request.brief.targetPages=1;
 const plan=samplePlan();plan.pages=[{id:'page-media',title:'媒体',body:[],blockIds:['movie-block'],sourceIds:[],mediaIds:[],layout:'image'}];
 const result=await renderGeneration(request,validatePlan(plan,request),{documentRoot:dir,outputDir:'poster-source'});
 assert.equal(result.outputs.filter(output=>output.kind==='asset').length,2);
 const arranged=await readFile(path.join(dir,result.outputs.find(output=>output.kind==='arranged-html')!.relativePath),'utf8');
 assert.match(arranged,/<video[^>]*src="assets\/[a-f0-9]+\.mp4"/);assert.match(arranged,/<video[^>]*poster="assets\/[a-f0-9]+\.png"/);
 assert.doesNotMatch(arranged,/<source/);assert.ok(!arranged.includes('assets/clip.mp4')&&!arranged.includes('assets/alternate.mp4')&&!arranged.includes('assets/poster.png'));
});

test('unverified local AV never retains its unstaged source path in arranged output',async t=>{
 const dir=await root(t);const request=sampleRequest('html');request.snapshot.media=[{id:'movie',kind:'video',title:'Unverified local movie',relativePath:'assets/private.mp4',state:'unverified'}];
 request.snapshot.sections[0].blocks=[{id:'movie-block',kind:'video',html:'<video src="assets/private.mp4"></video>'}];request.brief.requiredBlockIds=['movie-block'];request.brief.targetPages=1;
 const plan=samplePlan();plan.pages=[{id:'page-media',title:'媒体',body:[],blockIds:['movie-block'],sourceIds:[],mediaIds:[],layout:'image'}];
 const result=await renderGeneration(request,validatePlan(plan,request),{documentRoot:dir,outputDir:'unverified-local'});
 const arranged=await readFile(path.join(dir,result.outputs.find(output=>output.kind==='arranged-html')!.relativePath),'utf8');
 assert.ok(!arranged.includes('assets/private.mp4'));assert.match(arranged,/link only, not embedded/);assert.ok(!result.outputs.some(output=>output.kind==='asset'));
});

test('PPTX uses real editable text/table, exact blocks and actual renderer previews with an inspected matching style guide',async t=>{
 const dir=await root(t);const stages:string[]=[];const result=await renderGeneration(sampleRequest(),samplePlan(),{documentRoot:dir,outputDir:path.join(dir,'exports/result'),onProgress:s=>stages.push(s)});
 assert.equal(result.inputVersion,7);assert.equal(result.previewPaths.length,2);assert.ok(stages.includes('rendering-pdf'));assert.ok(stages.includes('verifying-output'));
 const output=result.outputs.find(o=>o.kind==='pptx')!;const bytes=await readFile(path.join(dir,output.relativePath));assert.equal(output.sha256,hash(bytes));const zip=new AdmZip(bytes);const slides=zip.getEntries().filter(e=>/^ppt\/slides\/slide\d+\.xml$/.test(e.entryName));assert.equal(slides.length,2);const xml=slides.map(e=>e.getData().toString()).join('\n'),font=designFor(sampleRequest()).font;assert.match(xml,/1,234\.50/);assert.match(xml,/12\.5%/);assert.match(xml,/123\.40/);assert.match(xml,/<a:tbl>/);assert.match(xml,/<p:sp>/);assert.match(xml,/2255AA/);assert.ok(xml.includes(`<a:ea typeface="${font}"`),'actual East Asian run font must match the effective font');
 const style=await readFile(path.join(dir,result.styleGuidePath!),'utf8');for(const text of [output.sha256,'逐页映射','续页规则','字体','东亚文字运行实际字体：'+font,'图像语言','图表与表格','代表页','可复制续页提示','block-p','block-t','page-a'])assert.ok(style.includes(text),text);
 for(const p of result.previewPaths){const png=await readFile(path.join(dir,p));assert.equal(png.subarray(1,4).toString(),'PNG');assert.ok(png.length>2000);}
 assert.ok(result.warnings.some(w=>/PowerPoint/.test(w)));
});
test('DOCX has East Asian run fonts, real headings and editable table cells and exact PDF previews',async t=>{const dir=await root(t);const result=await renderGeneration(sampleRequest('docx'),samplePlan(),{documentRoot:dir,outputDir:path.join(dir,'docx')});const zip=new AdmZip(await readFile(path.join(dir,result.outputs.find(o=>o.kind==='docx')!.relativePath))),xml=zip.readAsText('word/document.xml'),font=designFor(sampleRequest('docx')).font;assert.match(xml,/<w:tbl>/);assert.match(xml,/1,234\.50/);assert.match(xml,/123\.40/);assert.match(xml,/Heading1/);assert.ok(xml.includes(`w:eastAsia="${font}"`),'DOCX East Asian font must be explicit in document runs');assert.equal(result.previewPaths.length,2);for(const preview of result.previewPaths)assert.equal((await readFile(path.join(dir,preview))).subarray(1,4).toString(),'PNG');});
test('HTML and Markdown use standard semantics, visible provenance and no active model/source markup',async t=>{const dir=await root(t);for(const format of ['html','md'] as const){const request=sampleRequest(format);request.snapshot.sections[0].blocks[0].html+='<script>alert("NO")</script>';const result=await renderGeneration(request,samplePlan(),{documentRoot:dir,outputDir:path.join(dir,format)});const text=await readFile(path.join(dir,result.outputs.find(o=>o.kind===format)!.relativePath),'utf8');assert.match(text,/<table/);assert.ok(text.includes('1,234.50'));assert.ok(text.includes('https://example.org/shipping'));assert.ok(!text.includes('<script'));assert.equal(result.previewPaths.length,2);}});
test('review annotations are derived, materialized, warned and preserved in PPTX DOCX HTML and Markdown',async t=>{
 const dir=await root(t),review='OCR 识别待核对';
 for(const format of ['pptx','docx','html','md'] as const){
  const request=sampleRequest(format);request.snapshot.sections[0].blocks[0].review=review;const plan=validatePlan(samplePlan(),request);
  assert.equal(plan.pages[0].review,review);assert.equal(plan.pages[1].review,undefined);assert.deepEqual(validatePlan(plan,request),plan);
  const pages=materialize(request,plan);assert.ok(pages[0].elements.some(element=>element.kind==='text'&&element.role==='caption'&&element.text==='待核对：'+review));assert.ok(!pages[1].elements.some(element=>element.kind==='text'&&element.text.startsWith('待核对：')));
  const result=await renderGeneration(request,plan,{documentRoot:dir,outputDir:format});assert.deepEqual(validatePlan(result.plan,request),result.plan);assert.equal(result.warnings.filter(warning=>warning==='Page page-a: 待核对：'+review).length,1);
  const output=result.outputs.find(file=>file.kind===format)!;let text:string;if(format==='pptx')text=new AdmZip(await readFile(path.join(dir,output.relativePath))).readAsText('ppt/slides/slide1.xml');else if(format==='docx')text=new AdmZip(await readFile(path.join(dir,output.relativePath))).readAsText('word/document.xml');else text=await readFile(path.join(dir,output.relativePath),'utf8');assert.ok(text.includes('待核对：'+review),format+' must carry the visible review annotation');
 }
});
test('PDF is a real Office-rendered document with actual previews',async t=>{const dir=await root(t);const result=await renderGeneration(sampleRequest('pdf'),samplePlan(),{documentRoot:dir,outputDir:path.join(dir,'pdf')});const pdf=await readFile(path.join(dir,result.outputs.find(o=>o.kind==='pdf')!.relativePath));assert.equal(pdf.subarray(0,5).toString(),'%PDF-');assert.equal(result.previewPaths.length,2);});
test('rejects overflow without silently truncating required blocks or publishing partial results',async t=>{const dir=await root(t);const request=sampleRequest();request.snapshot.sections[0].blocks[0].html='<p>'+('必留数字123.40。'.repeat(3000))+'</p>';await assert.rejects(()=>renderGeneration(request,samplePlan(),{documentRoot:dir,outputDir:path.join(dir,'overflow')}),/overflow|fit|溢出/i);assert.ok(!(await readdir(dir)).includes('overflow'));});
test('missing renderers fail clearly and existing destination stays untouched', async t => {
 const dir = await root(t);
 const missingTools = path.join(dir, 'missing-tools');
 const sofficePath = path.join(missingTools, 'soffice');
 const pdfRendererPath = path.join(missingTools, 'MavisoRenderPDF');
 const options = { documentRoot: dir, sofficePath, pdfRendererPath };

 assert.equal(existsSync(sofficePath), false);
 assert.equal(existsSync(pdfRendererPath), false);
 await assert.rejects(
  () => renderGenerationProduct(sampleRequest(), samplePlan(), { ...options, outputDir: path.join(dir, 'no-renderer') }),
  error => error instanceof Error && error.message.includes('renderer unavailable: soffice') && error.message.includes('spawn error ENOENT'),
 );

 const existing = path.join(dir, 'existing');
 await mkdir(existing);
 await writeFile(path.join(existing, 'keep.txt'), 'KEEP');
 await assert.rejects(
  () => renderGenerationProduct(sampleRequest(), samplePlan(), { ...options, outputDir: existing }),
  /exist/i,
 );
 assert.equal(await readFile(path.join(existing, 'keep.txt'), 'utf8'), 'KEEP');
});
test('missing PDFKit renderer is reached after a test-owned converter succeeds',async t=>{
 const dir=await root(t);const sofficePath=path.join(dir,'synthetic-soffice.mjs');const pdfRendererPath=path.join(dir,'missing-tools','MavisoRenderPDF');
 await mkdir(path.dirname(pdfRendererPath));
 await writeFile(sofficePath,`#!${process.execPath}
import {writeFileSync} from 'node:fs';
import path from 'node:path';
const args=process.argv.slice(2);
if(args.includes('--version')){process.stdout.write('Synthetic converter 1.0\\n');process.exit(0);}
const out=args[args.indexOf('--outdir')+1],input=args.at(-1);
if(!out||!input)process.exit(2);
writeFileSync(path.join(out,path.basename(input,path.extname(input))+'.pdf'),Buffer.concat([Buffer.from('%PDF-1.4\\n'),Buffer.alloc(600,0x20),Buffer.from('\\n%%EOF\\n')]));
`,{mode:0o700});
 assert.equal(existsSync(pdfRendererPath),false);
 await assert.rejects(()=>renderGenerationProduct(sampleRequest(),samplePlan(),{documentRoot:dir,outputDir:'missing-pdfkit',sofficePath,pdfRendererPath}),error=>error instanceof Error&&error.message.includes('MavisoRenderPDF')&&error.message.includes('spawn error ENOENT'));
 assert.equal(existsSync(path.join(dir,'missing-pdfkit')),false);
 assert.equal((await readdir(dir)).some(name=>name.startsWith('.maviso-generation-')),false);
});
test('cancelled and stale snapshot requests cannot publish results',async t=>{const dir=await root(t);const options={documentRoot:dir,sofficePath:path.join(dir,'missing-soffice'),pdfRendererPath:path.join(dir,'missing-pdfkit')};const c=new AbortController();c.abort();await assert.rejects(()=>renderGenerationProduct(sampleRequest(),samplePlan(),{...options,outputDir:path.join(dir,'cancelled'),signal:c.signal}),{name:'AbortError'});const req=sampleRequest();const plan=validatePlan(samplePlan(),req);req.snapshot.version++;await assert.rejects(()=>renderGenerationProduct(req,plan,{...options,outputDir:path.join(dir,'stale')}),error=>error instanceof GenerationError&&error.code==='stale_snapshot');});
test('invalid plans fail before staging or publishing a generated result',async t=>{const dir=await root(t),request=sampleRequest(),plan=samplePlan();plan.pages[1].blockIds=['not-adopted'];await assert.rejects(()=>renderGenerationProduct(request,plan,{documentRoot:dir,outputDir:'invalid-plan'}),error=>error instanceof GenerationError&&error.code==='invalid_plan');assert.deepEqual(await readdir(dir),[]);});
test('missing referenced image and traversal/symlink assets fail without reading beyond documentRoot',async t=>{const dir=await root(t);const outside=await mkdtemp(path.join(tmpdir(),'maviso-generation-outside-'));t.after(()=>rm(outside,{recursive:true,force:true}));await writeFile(path.join(outside,'forbidden.png'),await readFile(path.resolve('tests/fixtures/generation/poster.png')));const options={documentRoot:dir,ffmpegPath:path.join(dir,'missing-ffmpeg'),sofficePath:path.join(dir,'missing-soffice'),pdfRendererPath:path.join(dir,'missing-pdfkit')};const req=sampleRequest();req.snapshot.media.push({id:'chosen',kind:'image',title:'Chosen image',relativePath:'assets/missing.png',state:'verified'});req.snapshot.sections[0].blocks[0].mediaId='chosen';const plan=samplePlan();plan.pages[0].mediaIds=['chosen'];await assert.rejects(()=>renderGenerationProduct(req,plan,{...options,outputDir:path.join(dir,'missing')}),error=>error instanceof GenerationError&&error.code==='missing_media');req.snapshot.media.at(-1)!.relativePath=path.relative(dir,path.join(outside,'forbidden.png')).split(path.sep).join('/');await assert.rejects(()=>renderGenerationProduct(req,plan,{...options,outputDir:path.join(dir,'traversal')}),error=>error instanceof GenerationError&&error.code==='unsafe_path');await symlink(outside,path.join(dir,'linked'));req.snapshot.media.at(-1)!.relativePath='linked/forbidden.png';await assert.rejects(()=>renderGenerationProduct(req,plan,{...options,outputDir:path.join(dir,'symlink')}),error=>error instanceof GenerationError&&error.code==='unsafe_path');});
test('custom native-renderer CLI receives actual PDF and output-directory arguments',async t=>{const dir=await root(t);const helper=path.join(dir,'pdfkit-test-helper');await writeFile(helper,'#!/bin/sh\n[ "$#" -eq 2 ] || exit 9\n[ ! -e "$2" ] || exit 12\n'+testRendererDelegateCommand()+'\n',{mode:0o755});const result=await renderGeneration(sampleRequest(),samplePlan(),{documentRoot:dir,outputDir:'custom-helper',pdfRendererPath:helper});assert.equal(result.previewPaths.length,2);for(const p of result.previewPaths){const png=await readFile(path.join(dir,p));assert.equal(png.subarray(1,4).toString(),'PNG');}});
test('external renderers do not inherit worker credentials or Node loader hooks',async t=>{const dir=await root(t);const helper=path.join(dir,'clean-env-renderer');await writeFile(helper,'#!/bin/sh\n[ -z "${MAVISO_TEST_SECRET-}" ] || exit 10\n[ -z "${NODE_OPTIONS-}" ] || exit 11\n[ ! -e "$2" ] || exit 12\n'+testRendererDelegateCommand()+'\n',{mode:0o755});const old=process.env.MAVISO_TEST_SECRET,oldOptions=process.env.NODE_OPTIONS;process.env.MAVISO_TEST_SECRET='sentinel-secret';process.env.NODE_OPTIONS='--trace-warnings';t.after(()=>{if(old===undefined)delete process.env.MAVISO_TEST_SECRET;else process.env.MAVISO_TEST_SECRET=old;if(oldOptions===undefined)delete process.env.NODE_OPTIONS;else process.env.NODE_OPTIONS=oldOptions;});const result=await renderGeneration(sampleRequest(),samplePlan(),{documentRoot:dir,outputDir:'clean-env',pdfRendererPath:helper});assert.equal(result.previewPaths.length,2);});

test('generation LibreOffice invocation passes the exact bundled sandbox allowlist for actual PPTX DOCX HTML conversion',async t=>{const dir=await root(t);const helper=path.join(dir,'checked-soffice');const soffice=(process.env.PATH??'').split(path.delimiter).map(d=>path.join(d,'soffice')).find(p=>existsSync(p));assert.ok(soffice);const policy=pathToFileURL(path.resolve('runtime/soffice-policy.ts')).href;await writeFile(helper,'#!'+process.execPath+'\nimport {spawnSync} from "node:child_process";\nimport {validateInvocation} from '+JSON.stringify(policy)+';\nconst checked=await validateInvocation(process.cwd(),process.argv.slice(2));\nconst result=spawnSync('+JSON.stringify(soffice)+',checked.args,{stdio:"inherit",cwd:checked.job});process.exit(result.status??1);\n',{mode:0o755});for(const format of ['pptx','docx','html'] as const){const result=await renderGeneration(sampleRequest(format),samplePlan(),{documentRoot:dir,outputDir:'checked-'+format,sofficePath:helper});assert.equal(result.previewPaths.length,2);}});

test('PPTX inspection checks actual table-frame bounds as well as text-shape bounds',async t=>{const dir=await root(t);const req=sampleRequest(),plan=samplePlan();const result=await renderGeneration(req,plan,{documentRoot:dir,outputDir:'table-bounds'});const zip=new AdmZip(await readFile(path.join(dir,result.outputs.find(o=>o.kind==='pptx')!.relativePath)));const xml=zip.readAsText('ppt/slides/slide2.xml');assert.match(xml,/<p:xfrm>/);zip.updateFile('ppt/slides/slide2.xml',Buffer.from(xml.replace(/(<p:xfrm>\s*<a:off x="\d+" y=")\d+/, '$1'+String(7.4*914400))));assert.throws(()=>inspectPPTX(zip.toBuffer(),materialize(req,plan),designFor(req)),/beyond|overflow/i);});


for(const kind of ['scratch','artifact'] as const)test(`renderer ${kind} symlink cannot enter published generation`,async t=>{
 const dir=await root(t),sentinel=path.join(dir,'private-synthetic.txt'),helper=path.join(dir,'renderer-with-symlink');
 await writeFile(sentinel,'PRIVATE_SYNTHETIC_RENDERER_SENTINEL');
 const quote=(text:string)=>"'"+text.replaceAll("'","'\\''")+"'";
 const injection=kind==='scratch'?`mkdir -p .cache
ln -s ${quote(sentinel)} .cache/fixture-link`:`rm -f document.md
ln -s ${quote(sentinel)} document.md`;
 await writeFile(helper,`#!/bin/sh
(
${testRendererDelegateCommand()}
) || exit $?
${injection}
`,{mode:0o700});
 const options={documentRoot:dir,outputDir:path.join(dir,'result'),pdfRendererPath:helper};
 if(kind==='artifact'){
  await assert.rejects(renderGeneration(sampleRequest('html'),samplePlan(),options),(error:any)=>error.code==='unsafe_output');
  assert.equal((await readdir(dir)).includes('result'),false);
 }else{
  const result=await renderGeneration(sampleRequest('html'),samplePlan(),options);
  assert.equal(result.outputs.some(output=>output.relativePath.split('/').some(part=>part.startsWith('.'))),false,'tool cache is not a deliverable');
  assert.equal((await readdir(path.join(dir,'result'))).includes('.cache'),false,'scratch files must not survive publication');
 }
 assert.equal(await readFile(sentinel,'utf8'),'PRIVATE_SYNTHETIC_RENDERER_SENTINEL');
});
