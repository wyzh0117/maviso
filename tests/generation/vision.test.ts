import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parseHTML,parseMarkdown} from '../../packages/document/src/standard.ts';
import {planGeneration,validatePlan,generate} from '../../packages/generation/src/index.ts';
import {renderGenerationForTests as renderGeneration,generationOptionsForTests} from '../fixtures/generation/rendering.ts';
import {sampleRequest,samplePlan} from '../fixtures/generation/sample.ts';
import type {GenerationRequest} from '../../packages/contracts/src/index.ts';
import {DocumentStore} from '../../workers/tasks/src/documents.ts';
const hash=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
const design={backgroundColor:'#F8FAFC',textColor:'#172033',accentColor:'#2244AA',rationale:'Use the actual blue reference image as a restrained accent; keep the freeform brief’s clear whitespace.'};
async function fixture(t:any){const root=await mkdtemp(path.join(tmpdir(),'maviso-vision-'));t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(path.join(root,'assets'));const bytes=await readFile('tests/fixtures/generation/poster.png');await writeFile(path.join(root,'assets/reference.png'),bytes);const request=sampleRequest();request.brief.referenceImageIds=['reference'];request.snapshot.media.push({id:'reference',kind:'image',title:'Blue visual reference',state:'verified',relativePath:'assets/reference.png',verification:{checkedAt:new Date().toISOString(),toolVersions:{ffmpeg:'test input report; pipeline redecodes'},decoded:true,sha256:hash(bytes),reasons:[]}});return {root,request,bytes};}
const planned=()=>({...samplePlan(),visualDesign:{...design}});
test('selected reference sends actual bounded image pixels and excludes unused image assets',async t=>{const {root,request,bytes}=await fixture(t);let calls=0;const plan=await planGeneration(request,{complete:async req=>{calls++;const user=req.messages.find(m=>m.role==='user')!;assert.ok(Array.isArray(user.content));const images=user.content.filter(p=>p.type==='image_url');assert.equal(images.length,1);assert.equal(images[0].image_url.url,'data:image/png;base64,'+bytes.toString('base64'));const payload=JSON.parse(user.content.find(part=>part.type==='text')!.text);
assert.deepEqual(payload.media.map((asset:{id:string})=>asset.id),[]);
assert.equal(payload.referenceImages[0].id,'reference');
assert.ok(!JSON.stringify(req.messages).includes('SECRET_UNUSED_MEDIA'));return {text:JSON.stringify(planned()),finishReason:'stop',model:'synthetic'};}},undefined,{documentRoot:root});assert.equal(calls,1);assert.deepEqual(plan.visualDesign,design);});
test('reference image planning rejects missing root, source hash mismatch, over-limit count/bytes and unsupported vision',async t=>{const {root,request}=await fixture(t);const adapter={complete:async()=>{throw Error('MUST_NOT_CALL');}};await assert.rejects(()=>planGeneration(request,adapter),/root|reference/i);await assert.rejects(()=>planGeneration(request,adapter,undefined,{documentRoot:root,imageCapability:'unsupported'}),/vision|image.*support/i);const stale=structuredClone(request);stale.snapshot.media.at(-1)!.verification!.sha256='0'.repeat(64);await assert.rejects(()=>planGeneration(stale,adapter,undefined,{documentRoot:root}),/hash|changed/i);const count=structuredClone(request);for(let i=1;i<=4;i++)count.snapshot.media.push({...count.snapshot.media.at(-1)!,id:'reference-'+i});count.brief.referenceImageIds=count.snapshot.media.filter(m=>m.id.startsWith('reference')).map(m=>m.id);await assert.rejects(()=>planGeneration(count,adapter,undefined,{documentRoot:root}),/four|4|limit/i);await writeFile(path.join(root,'assets/reference.png'),Buffer.alloc(8*1024*1024+1));await assert.rejects(()=>planGeneration(request,adapter,undefined,{documentRoot:root}),/8|limit|large/i);});
test('provider image rejection has no text-only downgrade and missing model visual intent is rejected',async t=>{const {root,request}=await fixture(t);await assert.rejects(()=>planGeneration(request,{complete:async()=>{throw Object.assign(Error('provider body must not leak'),{code:'invalid_request'});}},undefined,{documentRoot:root}),/vision|image.*accept/i);await assert.rejects(()=>planGeneration(request,{complete:async()=>({text:JSON.stringify(samplePlan()),finishReason:'stop',model:'synthetic'})},undefined,{documentRoot:root}),/visual|design/i);});
test('model-derived visual colors survive validation and actually affect rendered inspected PPTX',async t=>{const {root,request}=await fixture(t);request.brief.accentColor=undefined;const plan=validatePlan(planned(),request);const result=await renderGeneration(request,plan,{documentRoot:root,outputDir:'styled'});const style=await readFile(path.join(root,result.styleGuidePath!),'utf8');
assert.equal(result.styleGuideText,style);
const guide=result.outputs.find(output=>output.kind==='style-guide')!;
const pptx=result.outputs.find(output=>output.kind==='pptx')!;
assert.equal(guide.sha256,hash(Buffer.from(style)));
assert.equal(pptx.sha256,hash(await readFile(path.join(root,pptx.relativePath))));
assert.ok(style.includes(pptx.sha256));for(const color of ['#F8FAFC','#172033','#2244AA'])assert.ok(style.includes(color));assert.ok(style.includes(design.rationale));assert.ok(!result.warnings.some(w=>/metadata.*not image pixels/i.test(w)));});
test('imported visual reference keeps portable source links without adding a factual citation',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'maviso-reference-source-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const bytes=await readFile('tests/fixtures/generation/poster.png');
 const input=path.join(root,'reference-origin.png');
 await writeFile(input,bytes);
 const store=new DocumentStore(path.join(root,'documents'),{
  sofficePath:'soffice',ffmpegPath:process.env.MAVISO_FFMPEG_PATH??'ffmpeg',ffprobePath:process.env.MAVISO_FFPROBE_PATH??'ffprobe',
 });
 const {documentRef}=await store.create();
 const documentRoot=store.entry(documentRef).root;
 const {media:[reference],sources:[referenceSource]}=await store.importMedia(documentRef,[input]);
 assert.equal(reference.state,'verified');
 assert.equal(reference.sourceId,referenceSource.id);
 reference.title='Selected visual asset';
 const request=sampleRequest();
 request.snapshot.media[0].sourceId='unused-source';
 request.snapshot.media.push(reference);
 request.snapshot.sources.push(referenceSource);
 request.brief.referenceImageIds=[reference.id];
 const factualSource=request.snapshot.sources[0];
 delete factualSource.url;
 factualSource.relativePath='originals/facts.txt';
 const facts='Synthetic source table row 123.40';
 await mkdir(path.join(documentRoot,'originals'));
 await writeFile(path.join(documentRoot,factualSource.relativePath),facts);

 const result=await renderGeneration(request,planned(),{documentRoot,outputDir:'portable'});
 const output=path.join(documentRoot,'portable');
 const sourcePath='sources/'+hash(bytes)+'.png';
 const assetPath='assets/'+hash(bytes)+'.png';
 const factsPath='sources/'+hash(Buffer.from(facts))+'.txt';
 assert.deepEqual(result.plan.pages.map(page=>page.sourceIds),[['source-a'],['source-a']]);
 assert.deepEqual(result.outputs.filter(file=>file.kind==='source-file').map(file=>file.relativePath).sort(),
  [sourcePath,factsPath].sort().map(file=>'portable/'+file));
 assert.deepEqual(await readFile(path.join(output,sourcePath)),bytes);
 assert.deepEqual(await readFile(path.join(output,assetPath)),bytes);
 assert.equal(await readFile(path.join(output,factsPath),'utf8'),facts);
 for(const [file,parse] of [['arranged.html',parseHTML],['arranged.md',parseMarkdown]] as const){
  const content=await readFile(path.join(output,file),'utf8');
  const reopened=parse(content);
  const source=reopened.sources.find(source=>source.title===referenceSource.title);
  assert.ok(source);
  assert.equal(source.relativePath,sourcePath);
  assert.equal(reopened.media.length,1);
  assert.equal(reopened.media[0].title,reference.title);
  assert.equal(reopened.media[0].relativePath,assetPath);
  assert.equal(reopened.media[0].sourceId,source.id);
  assert.equal(reopened.sources.length,2);
  assert.ok(!content.includes('SECRET_UNUSED_'));
 }
 const html=await readFile(path.join(output,'document.html'),'utf8');
 assert.ok(html.includes('href="'+factsPath+'"'));
 for(const content of [html,await readFile(path.join(output,'document.md'),'utf8'),await readFile(path.join(output,'sources.md'),'utf8')]){
  assert.ok(content.includes(factualSource.title));
  assert.ok(!content.includes(referenceSource.title));
  assert.ok(!content.includes('SECRET_UNUSED_'));
 }
});
test('generate forwards local reference options and explicit user accent overrides model color',async t=>{const {root,request}=await fixture(t);let received=false;const result=await generate(request,{complete:async req=>{received=Array.isArray(req.messages[1].content)&&req.messages[1].content.some(p=>p.type==='image_url');return {text:JSON.stringify(planned()),finishReason:'stop',model:'synthetic'};}},generationOptionsForTests({documentRoot:root,outputDir:'wrapper'}));assert.ok(received);const style=await readFile(path.join(root,result.styleGuidePath!),'utf8');assert.ok(style.includes('#2255AA'));});
test('visual design rejects unsupported fields, invalid colors and unreadable foreground/background',()=>{for(const change of [(d:any)=>d.css='body{}',(d:any)=>d.backgroundColor='red',(d:any)=>{d.textColor='#FFFFFF';d.backgroundColor='#FFFFFF';}]){const plan=planned();change(plan.visualDesign);assert.throws(()=>validatePlan(plan,sampleRequest()),/visual|design|color|contrast/i);}});
test('reference preparation cancellation cleans decoded staging and never sends a model request',async t=>{const {root,request}=await fixture(t);const decoder=path.join(root,'slow-decoder');await writeFile(decoder,'#!/bin/sh\nsleep 5\n',{mode:0o755});const controller=new AbortController();let called=false;const pending=planGeneration(request,{complete:async()=>{called=true;throw Error('MUST_NOT_CALL');}},controller.signal,{documentRoot:root,ffmpegPath:decoder});setTimeout(()=>controller.abort(),30);await assert.rejects(()=>pending,{name:'AbortError'});assert.equal(called,false);const {readdir}=await import('node:fs/promises');assert.ok(!(await readdir(root)).some(name=>name.startsWith('.maviso-reference-')));});
test('reference file changed during a model request cannot silently replace the image used for planning',async t=>{const {root,request,bytes}=await fixture(t);await assert.rejects(()=>generate(request,{complete:async()=>{await writeFile(path.join(root,'assets/reference.png'),await readFile('tests/fixtures/generation/alternate.png'));return {text:JSON.stringify(planned()),finishReason:'stop',model:'synthetic'};}},{documentRoot:root,outputDir:'changed-reference'}),/hash|changed/i);});

test('a visual reference can be cited as content only when adopted separately', async t=>{
 const {request}=await fixture(t);
 const plan=planned();
 plan.pages[0].mediaIds=['reference'];
 assert.throws(()=>validatePlan(plan,request),/reference|structure|invalid/i);
 request.snapshot.sections[0].blocks[0].html+='<p><img src="assets/reference.png" alt="selected image"></p>';
 assert.doesNotThrow(()=>validatePlan(plan,request));
});
