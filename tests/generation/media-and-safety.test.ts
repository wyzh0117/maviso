import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import AdmZip from 'adm-zip';
import {GenerationError,planGeneration,renderGeneration as renderGenerationProduct} from '../../packages/generation/src/index.ts';
import {renderGenerationForTests as renderGeneration} from '../fixtures/generation/rendering.ts';
import {sampleRequest,samplePlan} from '../fixtures/generation/sample.ts';
import {adopted} from '../../packages/generation/src/planning.ts';
const fixture=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../fixtures/generation');
const hash=(v:Buffer)=>createHash('sha256').update(v).digest('hex');
async function root(t:any){const dir=await mkdtemp(path.join(tmpdir(),'maviso-generation-media-'));t.after(()=>rm(dir,{recursive:true,force:true}));await mkdir(path.join(dir,'assets'));await writeFile(path.join(dir,'assets/poster.png'),await readFile(path.join(fixture,'poster.png')));return dir;}

test('selected inline image is a real embedded asset and relative standard HTML image',async t=>{const dir=await root(t);const req=sampleRequest();req.snapshot.sections[0].blocks[0].html+='<figure><img src="assets/poster.png" alt="Synthetic blue image"><figcaption>图注保持 100%</figcaption></figure>';req.snapshot.media.push({id:'image-a',kind:'image',title:'Synthetic blue image',state:'verified',relativePath:'assets/poster.png'});const result=await renderGeneration(req,samplePlan(),{documentRoot:dir,outputDir:'image-output'});const bytes=await readFile(path.join(dir,result.outputs.find(o=>o.kind==='pptx')!.relativePath));const zip=new AdmZip(bytes);assert.ok(zip.getEntries().some(e=>/^ppt\/media\/image/.test(e.entryName)));const html=await readFile(path.join(dir,result.outputs.find(o=>o.kind==='html')!.relativePath),'utf8');assert.match(html,/<img src="assets\/[a-f0-9]+\.png"/);assert.ok(html.includes('图注保持 100%'));});
test('verified local video embeds only when complete tool report and actual file hash match',async t=>{const dir=await root(t);const video=await readFile(path.join(fixture,'synthetic.mp4'));await writeFile(path.join(dir,'assets/clip.mp4'),video);const req=sampleRequest();req.snapshot.media.push({id:'video-a',kind:'video',title:'Synthetic blue video, 0.3 seconds',state:'verified',relativePath:'assets/clip.mp4',posterPath:'assets/poster.png',verification:{checkedAt:'2026-10-27T00:00:00Z',toolVersions:{ffprobe:'6',ffmpeg:'6'},decoded:true,sha256:hash(video),actualDuration:.3,actualTracks:['video'],reasons:[]}});req.snapshot.sections[0].blocks[0].mediaId='video-a';const result=await renderGeneration(req,samplePlan(),{documentRoot:dir,outputDir:'video-output'});const zip=new AdmZip(await readFile(path.join(dir,result.outputs.find(o=>o.kind==='pptx')!.relativePath)));const arranged=await readFile(path.join(dir,'video-output/arranged.html'),'utf8');assert.match(arranged,/<video[^>]*src="assets\/[a-f0-9]+\.mp4"/,'portable source companion must materialize a mediaId-only block');const embedded=zip.getEntries().find(e=>e.entryName.endsWith('.mp4'));assert.ok(embedded);assert.equal(hash(embedded.getData()),hash(video));assert.ok((zip.readAsText('ppt/slides/slide1.xml').match(/<p:pic>/g)??[]).length>=2,'real static poster must remain visible to PDF renderers that omit video objects');await writeFile(path.join(dir,'assets/clip.mp4'),Buffer.from('tampered'));await assert.rejects(()=>renderGeneration(req,samplePlan(),{documentRoot:dir,outputDir:'tampered'}),/changed|hash|reverify/);req.snapshot.media.at(-1)!.verification=undefined;await assert.rejects(()=>renderGeneration(req,samplePlan(),{documentRoot:dir,outputDir:'no-report'}),/report|verification/i);});
test('online/unverified media stays a visible cover/title/link, never a fake embedded video',async t=>{const dir=await root(t);const req=sampleRequest();req.snapshot.media.push({id:'online',kind:'video',title:'Online teaching clip',url:'https://example.org/video',state:'link_only',posterPath:'assets/poster.png'});req.snapshot.sections[0].blocks[0].mediaId='online';const result=await renderGeneration(req,samplePlan(),{documentRoot:dir,outputDir:'online'});const zip=new AdmZip(await readFile(path.join(dir,result.outputs.find(o=>o.kind==='pptx')!.relativePath)));assert.ok(!zip.getEntries().some(e=>/\.mp4$/.test(e.entryName)));const xml=zip.readAsText('ppt/slides/slide1.xml');assert.match(xml,/link only, not embedded/);assert.match(xml,/Online teaching clip/);assert.ok(result.warnings.some(w=>w.includes('link_only')));});
test('merged table cells survive as editable structures',async t=>{const dir=await root(t);const req=sampleRequest();req.snapshot.sections[0].blocks[1].html='<table><tr><th colspan="2">Exact combined title</th></tr><tr><td rowspan="2">合并</td><td>001.20</td></tr><tr><td>2.00</td></tr></table>';const result=await renderGeneration(req,samplePlan(),{documentRoot:dir,outputDir:'merged'});const zip=new AdmZip(await readFile(path.join(dir,result.outputs.find(o=>o.kind==='pptx')!.relativePath)));const xml=zip.readAsText('ppt/slides/slide2.xml');assert.match(xml,/gridSpan="2"/);assert.match(xml,/rowSpan="2"/);assert.match(xml,/001\.20/);assert.match(xml,/2\.00/);});
test('HTML/Markdown retain ordered list semantics and treat model markup as text',async t=>{const dir=await root(t);const req=sampleRequest('md');req.snapshot.sections[0].blocks[0].html='<ol start="3"><li>项目 3</li><li>项目 4</li></ol><p>&lt;script&gt;alert(1)&lt;/script&gt;</p>';const plan=samplePlan();plan.pages[0].body=['<script>alert(1)</script>'];const result=await renderGeneration(req,plan,{documentRoot:dir,outputDir:'semantics'});const md=await readFile(path.join(dir,result.outputs.find(o=>o.kind==='md')!.relativePath),'utf8');assert.ok(!md.includes('<script>'));assert.match(md,/<ol/);assert.match(md,/start="3"/);assert.match(md,/<li>项目 3<\/li>/);});
test('a required ID attached to an empty block is rejected instead of metadata-only preservation',async t=>{const dir=await root(t);const req=sampleRequest();req.snapshot.sections[0].blocks[0].html='<script>removed</script>';await assert.rejects(()=>renderGenerationProduct(req,samplePlan(),{documentRoot:dir,outputDir:'empty',sofficePath:path.join(dir,'missing-soffice'),pdfRendererPath:path.join(dir,'missing-pdfkit')}),error=>error instanceof GenerationError&&error.code==='unrepresented_block');});
test('cancellation at a real stage prevents publication and cleans private staging',async t=>{const dir=await root(t);const c=new AbortController();await assert.rejects(()=>renderGenerationProduct(sampleRequest(),samplePlan(),{documentRoot:dir,outputDir:'cancel',sofficePath:path.join(dir,'missing-soffice'),pdfRendererPath:path.join(dir,'missing-pdfkit'),signal:c.signal,onProgress:s=>{if(s==='rendering-pdf')c.abort();}}),{name:'AbortError'});assert.ok(!(await readdir(dir)).some(f=>f==='cancel'||f.startsWith('.maviso-generation-')));});
test('arranged-source companions reuse standard serializers and copied local provenance survives folder moves',async t=>{const dir=await root(t);await mkdir(path.join(dir,'sources'));await writeFile(path.join(dir,'sources/original.txt'),'Synthetic original 123.40');const req=sampleRequest('html');req.snapshot.sources[0].url=undefined;req.snapshot.sources[0].relativePath='sources/original.txt';const result=await renderGeneration(req,samplePlan(),{documentRoot:dir,outputDir:'portable'});const arranged=result.outputs.find(o=>o.relativePath.endsWith('/arranged.html'));assert.ok(arranged);const html=await readFile(path.join(dir,arranged.relativePath),'utf8');assert.match(html,/data-maviso-section/);const local=html.match(/href="(sources\/[a-f0-9]+\.txt)"/);assert.ok(local);assert.equal(await readFile(path.join(dir,'portable',local[1]),'utf8'),'Synthetic original 123.40');assert.match(html,/<table(?:\s|>)/);});
test('header-valid but truncated raster is rejected by full decoding before publication',async t=>{const dir=await root(t);const bytes=await readFile(path.join(fixture,'poster.png'));await writeFile(path.join(dir,'assets/corrupt.png'),bytes.subarray(0,48));const req=sampleRequest();req.snapshot.media.push({id:'corrupt-image',kind:'image',title:'Corrupt image',state:'unverified',relativePath:'assets/corrupt.png'});req.snapshot.sections[0].blocks[0].mediaId='corrupt-image';await assert.rejects(()=>renderGeneration(req,samplePlan(),{documentRoot:dir,outputDir:'corrupt-output'}),/decode|image|corrupt/i);assert.ok(!(await readdir(dir)).includes('corrupt-output'));});
test('staged image hash is rechecked after decoder execution',async t=>{const dir=await root(t);const helper=path.join(dir,'mutating-decoder');await writeFile(helper,'#!/bin/sh\nwhile [ "$#" -gt 0 ]; do if [ "$1" = "-i" ]; then shift; printf changed > "$1"; exit 0; fi; shift; done\nprintf "test decoder\\n"\n',{mode:0o755});const req=sampleRequest();req.snapshot.media.push({id:'image-a',kind:'image',title:'Image',state:'unverified',relativePath:'assets/poster.png'});req.snapshot.sections[0].blocks[0].mediaId='image-a';await assert.rejects(()=>renderGenerationProduct(req,samplePlan(),{documentRoot:dir,outputDir:'changed-image',ffmpegPath:helper,sofficePath:path.join(dir,'missing-soffice'),pdfRendererPath:path.join(dir,'missing-pdfkit')}),error=>error instanceof GenerationError&&error.code==='image_hash_mismatch');});

test('failed media stays in the draft but is excluded from generated source attachments',async t=>{
 const dir=await root(t);
 const video=await readFile(path.join(fixture,'synthetic.mp4'));
 const truncated=video.subarray(0,128);
 const failedPath='assets/interrupted.mp4',silentPath='assets/silent.mp4',sourcePath='assets/original.txt';
 const failedUrl='https://example.org/retained-source';
 await writeFile(path.join(dir,failedPath),truncated);
 await writeFile(path.join(dir,silentPath),video);
 await writeFile(path.join(dir,sourcePath),'unrelated original document');
 const request=sampleRequest();
 const mainSource=request.snapshot.sources[0];
 mainSource.relativePath=sourcePath;
 delete mainSource.url;
 request.snapshot.sources.push(
  {id:'failed-source',title:'Interrupted download',relativePath:failedPath,url:failedUrl,capturedAt:'2026-10-27T00:00:00Z'},
  {id:'silent-source',title:'Healthy silent video',relativePath:silentPath,capturedAt:'2026-10-27T00:00:00Z'},
 );
 request.snapshot.media.push(
  {id:'failed-video',kind:'video',title:'Interrupted download',state:'failed',relativePath:failedPath,url:failedUrl,sourceId:'failed-source',error:'文件未通过完整解码验证。'},
  {id:'silent-video',kind:'video',title:'Healthy silent video',state:'verified',relativePath:silentPath,sourceId:'silent-source',verification:{checkedAt:'2026-10-27T00:00:00Z',toolVersions:{ffprobe:'8.1.3'},decoded:true,sha256:hash(video),expectedTracks:['video'],actualTracks:['video'],reasons:[]}},
 );
 request.snapshot.sections[0].blocks.push(
  {id:'failed-video-block',kind:'video',html:'<p>Interrupted download</p>',mediaId:'failed-video',sourceId:'failed-source'},
  {id:'silent-video-block',kind:'video',html:'<p>Healthy silent video</p>',mediaId:'silent-video',sourceId:'silent-source'},
 );
 const plan=samplePlan();
 plan.pages[0].blockIds.push('failed-video-block');
 plan.pages[1].blockIds.push('silent-video-block');
 const result=await renderGeneration(request,plan,{documentRoot:dir,outputDir:'failed-media-export'});
 assert.ok(!result.outputs.some(output=>output.sha256===hash(truncated)),'no generated output may carry the truncated original');
 assert.ok(result.outputs.some(output=>output.kind==='source-file'&&output.sha256===hash(Buffer.from('unrelated original document'))));
 assert.ok(result.outputs.some(output=>output.kind==='asset'&&output.sha256===hash(video)),'healthy silent video still materializes');
 const pptx=new AdmZip(await readFile(path.join(dir,'failed-media-export/document.pptx')));
 const embedded=pptx.getEntries().filter(entry=>entry.entryName.endsWith('.mp4'));
 assert.deepEqual(embedded.map(entry=>hash(entry.getData())),[hash(video)]);
 const arranged=await readFile(path.join(dir,'failed-media-export/arranged.html'),'utf8');
 assert.match(arranged,/文件未通过完整解码验证/);
 assert.ok(arranged.includes(failedUrl));
 assert.ok(!arranged.includes(failedPath));
 assert.deepEqual(await readFile(path.join(dir,failedPath)),truncated,'draft original is retained');
 const duringDownload=structuredClone(request);
 const aliasSource='pending-source';
 duringDownload.snapshot.sources.push({id:aliasSource,title:'Pending duplicate',relativePath:silentPath,capturedAt:'2026-10-27T00:00:00Z'});
 duringDownload.snapshot.media.push({id:'pending-video',kind:'video',title:'Pending duplicate',state:'downloading',sourceId:aliasSource,relativePath:silentPath});
 duringDownload.snapshot.sections[0].blocks.push({id:'pending-block',kind:'video',html:'<p>Pending duplicate</p>',mediaId:'pending-video',sourceId:aliasSource});
 const projected=adopted(duringDownload).sources;
 assert.equal(projected.find(source=>source.id===aliasSource)?.relativePath,undefined);
 assert.equal(projected.find(source=>source.id==='silent-source')?.relativePath,silentPath,'independent verified source still uses the same file');

 await planGeneration(request,{complete:async ({messages})=>{
  const payload=JSON.parse(String(messages.at(-1)?.content));
  const source=payload.sources.find((item:{id:string})=>item.id==='failed-source');
  assert.equal(source.url,failedUrl);
  assert.equal(source.relativePath,undefined);
  assert.equal(payload.media.find((item:{id:string})=>item.id==='failed-video').state,'failed');
  assert.deepEqual(payload.referenceImages,[]);
  return {text:JSON.stringify(plan),finishReason:'stop',model:'local-test'};
 }});
});

test('source-only video attachments check the decoded input hash before any publication',async t=>{
 const dir=await root(t);
 const original=await readFile(path.join(fixture,'synthetic.mp4'));
 const sourcePath='assets/linked-source.mp4';
 const local=path.join(dir,sourcePath);
 const req=sampleRequest('html');
 req.snapshot.sources[0].relativePath=sourcePath;
 delete req.snapshot.sources[0].url;
 req.snapshot.media.push({
  id:'linked-video',kind:'video',title:'Linked local video',relativePath:sourcePath,state:'unverified',sourceId:'source-a',
  verification:{checkedAt:'2026-10-27T00:00:00Z',toolVersions:{ffprobe:'8.1.3'},decoded:true,sha256:hash(original),
   actualDuration:.3,actualTracks:['video'],reasons:['File fully decodes, but source duration or expected tracks are unknown']},
 });
 const plan=samplePlan();
 assert.ok(plan.pages.some(page=>page.sourceIds.includes('source-a')));
 assert.ok(!plan.pages.some(page=>page.mediaIds.length));
 await writeFile(local,original);
 const good=await renderGeneration(req,plan,{documentRoot:dir,outputDir:'unchanged-source'});
 assert.ok(good.outputs.some(output=>output.kind==='source-file'&&output.sha256===hash(original)));
 const interrupted=original.subarray(0,128);
 await writeFile(local,interrupted);
 await assert.rejects(()=>renderGeneration(req,plan,{documentRoot:dir,outputDir:'changed-source'}),
  error=>error instanceof GenerationError&&error.code==='media_hash_mismatch');
 assert.deepEqual(await readFile(local),interrupted,'never repair the source in place');
 assert.ok(!(await readdir(dir)).some(entry=>entry==='changed-source'||entry.startsWith('.maviso-generation-')));
});
