import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,writeFile,readFile,mkdir,rm,realpath}from'node:fs/promises';import{tmpdir}from'node:os';import{dirname,join}from'node:path';
import {createHash}from'node:crypto';
import {DocumentStore}from'../../workers/tasks/src/documents.ts';
import {serializeHTML}from'../../packages/document/src/index.ts';
import type {GenerationResult,DocumentSnapshot}from'../../packages/contracts/src/index.ts';
import {sampleRequest,samplePlan}from'../fixtures/generation/sample.ts';
const tools={sofficePath:'soffice',ffmpegPath:process.env.MAVISO_FFMPEG_PATH??'ffmpeg',ffprobePath:process.env.MAVISO_FFPROBE_PATH??'ffprobe'};
const tempRoot=async(prefix:string)=>realpath(await mkdtemp(join(tmpdir(),prefix)));
test('private checkpoint survives restart; stale versions cannot regress recovery; originals untouched on failed import',async()=>{const root=await tempRoot('maviso-store-');try{const store=new DocumentStore(root,tools);const opened=await store.create('Draft');const draft=structuredClone(opened.snapshot);draft.version=2;draft.sections[0].blocks.push({id:'b1',kind:'paragraph',html:'<p>Unsaved text</p>'});await store.checkpoint(opened.documentRef,draft);await store.checkpoint(opened.documentRef,opened.snapshot);const second=new DocumentStore(root,tools);const list=await second.recovery();assert.equal(list.length,1);const recovered=await second.recover(opened.documentRef);assert.equal(recovered.snapshot.version,2);assert.match(recovered.snapshot.sections[0].blocks[0].html,/Unsaved text/);const input=join(root,'broken.doc');await writeFile(input,'not a DOC');await assert.rejects(store.open(input));assert.equal(await readFile(input,'utf8'),'not a DOC');}finally{await rm(root,{recursive:true,force:true})}});
test('standard save CAS preserves external edits and copies ordinary relative assets',async()=>{const root=await tempRoot('maviso-save-');try{const store=new DocumentStore(join(root,'private'),tools),opened=await store.create('Portable');const draft=structuredClone(opened.snapshot);draft.version=2;const entry=store.entry(opened.documentRef);await mkdir(join(entry.root,'assets'));await writeFile(join(entry.root,'assets','note.txt'),'ordinary asset');draft.sources.push({id:'src',title:'Note',relativePath:'assets/note.txt',capturedAt:new Date().toISOString()});draft.sections[0].blocks.push({id:'b1',kind:'paragraph',sourceId:'src',html:'<p>Portable content</p>'});const folder=join(root,'export');await mkdir(folder);const saved=await store.save(opened.documentRef,draft,join(folder,'draft.html'),'html');assert.match(await readFile(join(folder,'draft.html'),'utf8'),/Portable content/);assert.equal(await readFile(join(folder,'assets/note.txt'),'utf8'),'ordinary asset');await writeFile(join(folder,'draft.html'),'external');await assert.rejects(store.save(opened.documentRef,draft,join(folder,'draft.html'),'html',saved.sha256),{code:'conflict'});assert.equal(await readFile(join(folder,'draft.html'),'utf8'),'external');assert.equal((await store.recovery()).length,0,'explicit successful save clears its own recovery state');}finally{await rm(root,{recursive:true,force:true})}});
test('save rejects a format and target-extension mismatch before touching the original',async()=>{const root=await tempRoot('maviso-save-format-');try{const store=new DocumentStore(join(root,'private'),tools),opened=await store.create('Format safety'),target=join(root,'original.docx'),original=Buffer.from('original Office bytes must remain unchanged');await writeFile(target,original);const draft=structuredClone(opened.snapshot);draft.version++;await assert.rejects(store.save(opened.documentRef,draft,target,'html'),/format.*extension/i);assert.deepEqual(await readFile(target),original);assert.deepEqual((await (await import('node:fs/promises')).readdir(root)).sort(),['original.docx','private']);}finally{await rm(root,{recursive:true,force:true})}});
test('document references are opaque and no caller-supplied asset paths escape',async()=>{const root=await tempRoot('maviso-ref-');try{const store=new DocumentStore(root,tools);assert.throws(()=>store.entry('../outside'));const opened=await store.create('safe');const draft=structuredClone(opened.snapshot);draft.media.push({id:'m',title:'unsafe',kind:'image',state:'verified',relativePath:'../../escape'});await assert.rejects(store.checkpoint(opened.documentRef,draft));}finally{await rm(root,{recursive:true,force:true})}});
test('an external HTML change during imported image verification is never adopted as snapshot baseline',async()=>{const root=await tempRoot('maviso-open-race-');try{const html=join(root,'source.html'),poster=join(root,'poster.png');await (await import('node:fs/promises')).copyFile('tests/fixtures/generation/poster.png',poster);const original='<p>ORIGINAL CONTENT</p><img src="poster.png">';await writeFile(html,original);const probe=join(root,'probe');await writeFile(probe,`#!/bin/sh\nprintf '<p>EXTERNAL CHANGE</p>' > "${html}"\nexec /usr/bin/ffprobe "$@"\n`,{mode:0o700});const store=new DocumentStore(join(root,'private'),{...tools,ffmpegPath:'/usr/bin/ffmpeg',ffprobePath:probe});const opened=await store.open(html,root);assert.match(opened.snapshot.sections[0].blocks[0].html,/ORIGINAL/);assert.equal(await readFile(html,'utf8'),'<p>EXTERNAL CHANGE</p>');await assert.rejects(store.save(opened.documentRef,opened.snapshot,html,'html',opened.sha256),{code:'conflict'});assert.equal(await readFile(html,'utf8'),'<p>EXTERNAL CHANGE</p>');}finally{await rm(root,{recursive:true,force:true})}});
test('completed ordinary outputs remain exportable after worker restart without AI and reject changed bytes or forged manifest paths',async()=>{
 const root=await tempRoot('maviso-output-recovery-');try{
  const {createHash}=await import('node:crypto');const store=new DocumentStore(join(root,'private'),tools),opened=await store.create('Completed');const entry=store.entry(opened.documentRef),recoverable=structuredClone(opened.snapshot);recoverable.version++;await store.checkpoint(opened.documentRef,recoverable);const id='generated-1',relative='outputs/'+id+'/document.md';await mkdir(join(entry.root,'outputs',id),{recursive:true});await writeFile(join(entry.root,relative),'# Actual completed content\n');
  const result={requestId:id,inputVersion:1,plan:{title:'Completed',pages:[]},outputs:[{relativePath:relative,kind:'md',sha256:createHash('sha256').update('# Actual completed content\n').digest('hex')}],previewPaths:[],warnings:[]};await store.recordOutput(opened.documentRef,result);
  const second=new DocumentStore(join(root,'private'),tools);await second.recover(opened.documentRef);const destination=join(root,'export');await mkdir(destination);const saved=await second.exportOutputs(opened.documentRef,id,destination);assert.equal(await readFile(join(destination,saved.pathLabel,'document.md'),'utf8'),'# Actual completed content\n');await assert.rejects(readFile(join(destination,saved.pathLabel,'.maviso-export.json')));
  await writeFile(join(entry.root,relative),'changed after validation');const destination2=join(root,'export2');await mkdir(destination2);await assert.rejects(second.exportOutputs(opened.documentRef,id,destination2),/changed/);
  const manifest=join(entry.root,'outputs',id,'.maviso-export.json');await writeFile(manifest,JSON.stringify({...result,outputs:[{...result.outputs[0],relativePath:'recovery.html'}]}));const third=new DocumentStore(join(root,'private'),tools);await third.recover(opened.documentRef);await assert.rejects(third.exportOutputs(opened.documentRef,id,destination2),/Invalid output/);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('export rejects source mutation between validation and copy rather than approving different bytes',async()=>{
 const {default:fs}=await import('node:fs'),{syncBuiltinESMExports}=await import('node:module'),{createHash}=await import('node:crypto');
 const root=await tempRoot('maviso-export-race-'),originalStream=fs.createReadStream;
 try{
  const store=new DocumentStore(join(root,'private'),tools),opened=await store.create('Export integrity'),entry=store.entry(opened.documentRef),id='generated-race',relative='outputs/'+id+'/document.md',source=join(entry.root,relative),good='# Approved bytes\n',bad='# Changed during export\n';
  await mkdir(join(entry.root,'outputs',id),{recursive:true});await writeFile(source,good);const canonicalSource=await realpath(source);
  await store.recordOutput(opened.documentRef,{requestId:id,inputVersion:1,plan:{title:'Integrity',pages:[]},outputs:[{relativePath:relative,kind:'md',sha256:createHash('sha256').update(good).digest('hex')}],previewPaths:[],warnings:[]});
  const destination=join(root,'export');await mkdir(destination);let changed=false;
  // Controlled filesystem race: change only this source after the first hash has
  // consumed approved bytes but before the export performs its separate copy.
  fs.createReadStream=((file,...args)=>{const stream=originalStream(file,...args);if(String(file)===canonicalSource&&!changed){changed=true;stream.prependOnceListener('end',()=>fs.writeFileSync(source,bad));}return stream;}) as typeof fs.createReadStream;syncBuiltinESMExports();
  await assert.rejects(store.exportOutputs(opened.documentRef,id,destination),/changed|digest/i);
  assert(changed);assert.deepEqual(await (await import('node:fs/promises')).readdir(destination),[]);
 }finally{fs.createReadStream=originalStream;syncBuiltinESMExports();await rm(root,{recursive:true,force:true});}
});
test('DocumentStore forwards real import stages while keeping source bytes untouched',async()=>{const root=await tempRoot('maviso-import-progress-');try{const source=join(root,'source.txt'),bytes=Buffer.from('alpha\n\nbeta'),stages:string[]=[];await writeFile(source,bytes);const store=new DocumentStore(join(root,'private'),tools);const opened=await store.open(source,undefined,stage=>stages.push(stage));assert.equal(opened.snapshot.sections[0].blocks.length,2);assert.deepEqual(stages,['checking','reading','detecting','parsing','checking-references','preserving','publishing','complete']);assert.deepEqual(await readFile(source),bytes);}finally{await rm(root,{recursive:true,force:true})}});
test('TXT same-file save requires a text-loss confirmation and retains CAS conflict protection',async()=>{const root=await tempRoot('maviso-save-txt-');try{const source=join(root,'notes.txt'),original='alpha\n\nbeta\n';await writeFile(source,original);const store=new DocumentStore(join(root,'private'),tools),opened=await store.open(source);const draft=structuredClone(opened.snapshot);draft.version=opened.snapshot.version+1;draft.sections[0].blocks[0].html='<p>changed line</p>';await assert.rejects(store.save(opened.documentRef,draft,source,'txt',opened.sha256),{code:'text_loss_confirmation_required'});assert.equal(await readFile(source,'utf8'),original,'denied text-loss confirmation must not change the original');const saved=await store.save(opened.documentRef,draft,source,'txt',opened.sha256,true);assert.equal(await readFile(source,'utf8'),'changed line\n\nbeta');await writeFile(source,'external change');await assert.rejects(store.save(opened.documentRef,draft,source,'txt',saved.sha256,true),{code:'conflict'});assert.equal(await readFile(source,'utf8'),'external change');}finally{await rm(root,{recursive:true,force:true})}});

test('clean documents do not prompt; saving A clears only A while B and unsaved C survive restart',async()=>{
 const root=await tempRoot('maviso-recovery-save-scope-');
 try{
  const store=new DocumentStore(join(root,'private'),tools),a=await store.create('A'),b=await store.create('B'),c=await store.create('C');
  assert.deepEqual(await store.recovery(),[],'creating clean documents must not create recovery prompts');await store.checkpoint(a.documentRef,a.snapshot);assert.deepEqual(await store.recovery(),[],'checkpointing an unchanged clean snapshot is a no-op');
  const source=join(root,'clean.txt');await writeFile(source,'clean source');const clean=await store.open(source);
  assert.equal((await store.recovery()).some(item=>item.documentRef===clean.documentRef),false,'opening a clean source must not create a recovery prompt');
  const draft=(opened:typeof a,marker:string)=>{const next=structuredClone(opened.snapshot);next.version=opened.snapshot.version+1;next.sections[0].blocks.push({id:`block-${marker}`,kind:'paragraph',html:`<p>${marker}</p>`});return next;};
  const aDraft=draft(a,'saved A'),bDraft=draft(b,'unsaved B'),cDraft=draft(c,'unsaved C');
  await store.checkpoint(a.documentRef,aDraft);await store.checkpoint(b.documentRef,bDraft);await store.checkpoint(c.documentRef,cDraft);
  await store.save(a.documentRef,aDraft,join(root,'saved-a.html'),'html');
  const restarted=new DocumentStore(join(root,'private'),tools),pending=await restarted.recovery();
  assert.deepEqual(pending.map(item=>item.documentRef).sort(),[b.documentRef,c.documentRef].sort());
  assert.match((await restarted.recover(b.documentRef)).snapshot.sections[0].blocks[0].html,/unsaved B/);
  assert.match((await restarted.recover(c.documentRef)).snapshot.sections[0].blocks[0].html,/unsaved C/);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('directly imported media formats survive HTML save and reopen',async()=>{
 const root=await tempRoot('maviso-media-roundtrip-');
 try{
  const bitmap=Buffer.alloc(58);
  bitmap.write('BM',0,'ascii');
  bitmap.writeUInt32LE(58,2);
  bitmap.writeUInt32LE(54,10);
  bitmap.writeUInt32LE(40,14);
  bitmap.writeInt32LE(1,18);
  bitmap.writeInt32LE(1,22);
  bitmap.writeUInt16LE(1,26);
  bitmap.writeUInt16LE(24,28);
  bitmap.writeUInt32LE(4,34);
  bitmap.set([0,0,255,0],54);
  const samples=[
   {ext:'bmp',bytes:bitmap},
   {ext:'mov',bytes:Buffer.from('synthetic video')},
   {ext:'m4v',bytes:Buffer.from('synthetic video')},
   {ext:'mkv',bytes:Buffer.from('synthetic video')},
   {ext:'opus',bytes:Buffer.from('synthetic audio')}
  ];
  const inputPaths=samples.map(({ext})=>join(root,'sample.'+ext));
  const output=join(root,'export','draft.html');
  for(let i=0;i<samples.length;i++)await writeFile(inputPaths[i],samples[i].bytes);
  await mkdir(dirname(output),{recursive:true});

  const store=new DocumentStore(join(root,'private'),tools);
  const opened=await store.create('Media round trip');
  const imported=await store.importMedia(opened.documentRef,inputPaths);
  const draft=structuredClone(opened.snapshot);
  const image=imported.media[0];
  draft.version++;
  draft.sources.push(...imported.sources);
  draft.media.push(...imported.media);
  draft.sections[0].blocks.push({
   id:'bmp-block',kind:'image',html:'<p>Imported bitmap</p>',mediaId:image.id,sourceId:image.sourceId
  });

  await store.save(opened.documentRef,draft,output,'html');
  const reopened=await store.open(output,dirname(output));
  const reopenedRoot=store.entry(reopened.documentRef).root;
  for(const sample of samples){
   const retained=reopened.snapshot.media.find(item=>item.title==='sample.'+sample.ext);
   assert.ok(retained?.relativePath,
    'reopened HTML must retain the imported '+sample.ext+' path');
   assert.equal(retained.relativePath.endsWith('.'+sample.ext),true);
   assert.deepEqual(await readFile(join(reopenedRoot,retained.relativePath)),sample.bytes);
  }
  assert.equal(reopened.snapshot.issues.some(issue=>issue.code==='missing_local_media'),false);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('reopening legacy local audio revalidates the retained file before enabling playback',async()=>{
 const root=await tempRoot('maviso-media-revalidate-');
 try{
  const samples=4000,wav=Buffer.alloc(44+samples*2);
  wav.write('RIFF',0);wav.writeUInt32LE(36+samples*2,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(samples*2,40);
  const input=join(root,'legacy-tone.wav'),output=join(root,'export','legacy.html');await writeFile(input,wav);await mkdir(dirname(output),{recursive:true});
  const store=new DocumentStore(join(root,'private'),tools),opened=await store.create('Legacy media'),imported=await store.importMedia(opened.documentRef,[input]),draft=structuredClone(opened.snapshot);
  draft.version++;draft.sources.push(...imported.sources);draft.media.push(...imported.media);
  const legacy=draft.media[0];legacy.state='unverified';delete legacy.verification;delete legacy.duration;delete legacy.error;
  await store.save(opened.documentRef,draft,output,'html');
  const reopened=await store.open(output,dirname(output)),asset=reopened.snapshot.media.find(item=>item.title==='legacy-tone.wav');
  assert.equal(asset?.state,'verified');assert.equal(asset?.verification?.decoded,true);assert.equal(asset?.duration,0.5);assert.match(asset?.verification?.sha256??'',/^[a-f0-9]{64}$/);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('reopening a replaced shorter local video clears its stale trim range',async()=>{
 const root=await tempRoot('maviso-video-range-revalidate-');
 try{
  const {execFile}=await import('node:child_process'),{promisify}=await import('node:util'),run=promisify(execFile);
  const input=join(root,'long.mp4'),short=join(root,'short.mp4'),output=join(root,'export','video.html');
  await run(tools.ffmpegPath,['-v','error','-f','lavfi','-i','color=c=blue:s=64x64:r=10','-t','2','-c:v','mpeg4','-pix_fmt','yuv420p','-an',input]);
  await run(tools.ffmpegPath,['-v','error','-f','lavfi','-i','color=c=red:s=64x64:r=10','-t','0.5','-c:v','mpeg4','-pix_fmt','yuv420p','-an',short]);
  await mkdir(dirname(output),{recursive:true});
  const store=new DocumentStore(join(root,'private'),tools),opened=await store.create('Video range'),imported=await store.importMedia(opened.documentRef,[input]),draft=structuredClone(opened.snapshot);
  draft.version++;draft.sources.push(...imported.sources);draft.media.push(...imported.media);draft.media[0].duration=2;draft.media[0].videoRange={start:1.5,end:2};
  await store.save(opened.documentRef,draft,output,'html');
  await writeFile(join(dirname(output),draft.media[0].relativePath!),await readFile(short));
  const reopened=await store.open(output,dirname(output)),asset=reopened.snapshot.media.find(item=>item.title==='long.mp4');
  assert.equal(asset?.state,'verified');assert.equal(asset?.duration,0.5);assert.equal(asset?.videoRange,undefined);
 }finally{await rm(root,{recursive:true,force:true})}
});

test('123.40 and adopted source references survive HTML save, reopen, output export and reopen without a renderer',async t=>{
 const root=await tempRoot('maviso-12340-roundtrip-');
 try{
  const request=sampleRequest('html'),fixture=structuredClone(request.snapshot);
  fixture.sources=fixture.sources.filter(source=>source.id==='source-a');
  fixture.media=[];
  const input=join(root,'fixture.html'),savedPath=join(root,'saved.html'),exportDirectory=join(root,'export');
  await mkdir(exportDirectory);await writeFile(input,serializeHTML(fixture));
  const store=new DocumentStore(join(root,'private'),tools),opened=await store.open(input);
  const assertReference=(snapshot:DocumentSnapshot)=>{
   const block=snapshot.sections.flatMap(section=>section.blocks).find(item=>item.html.includes('123.40'));
   assert.ok(block,'the required 123.40 table cell survives');
   assert.ok(block.sourceId,'the table retains its source association');
   const source=snapshot.sources.find(item=>item.id===block.sourceId);
   assert.equal(source?.title,'Synthetic source / 教学样本');
   assert.equal(source?.url,'https://example.org/shipping');
   assert.equal(source?.locator,'Table 1');
  };
  assertReference(opened.snapshot);
  const draft=structuredClone(opened.snapshot);draft.version++;
  const saved=await store.save(opened.documentRef,draft,savedPath,'html');
  const savedBytes=await readFile(savedPath);
  assert.equal(createHash('sha256').update(savedBytes).digest('hex'),saved.sha256);
  const reopened=await store.open(savedPath,root);assertReference(reopened.snapshot);

  const requestId='roundtrip-12340',relativePath='outputs/'+requestId+'/document.html',outputBytes=Buffer.from(serializeHTML(fixture));
  await mkdir(join(store.entry(opened.documentRef).root,'outputs',requestId),{recursive:true});
  await writeFile(join(store.entry(opened.documentRef).root,relativePath),outputBytes);
  const outputHash=createHash('sha256').update(outputBytes).digest('hex');
  const result:GenerationResult={requestId,inputVersion:draft.version,plan:samplePlan(),outputs:[{relativePath,kind:'html',sha256:outputHash}],previewPaths:[],warnings:[]};
  await store.recordOutput(opened.documentRef,result);
  const exported=await store.exportOutputs(opened.documentRef,requestId,exportDirectory);
  const exportPath=join(exportDirectory,exported.pathLabel,'document.html'),exportBytes=await readFile(exportPath);
  assert.deepEqual(exportBytes,outputBytes,'output export retains the declared generated HTML bytes');
  assertReference((await store.open(exportPath,dirname(exportPath))).snapshot);
  t.diagnostic(JSON.stringify({scope:'DocumentStore and document HTML serializer only; no App, UI, provider, generation planner or external renderer',savedSha256:saved.sha256,outputSha256:outputHash,exportedSha256:createHash('sha256').update(exportBytes).digest('hex'),exportedFiles:exported.files,requiredValue:'123.40',sourceUrl:'https://example.org/shipping',sourceLocator:'Table 1'}));
 }finally{await rm(root,{recursive:true,force:true});}
});
