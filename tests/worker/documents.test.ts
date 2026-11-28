import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,writeFile,readFile,mkdir,rm,realpath,copyFile,truncate,symlink,utimes,lstat}from'node:fs/promises';import{tmpdir}from'node:os';import{dirname,join}from'node:path';
import {createHash}from'node:crypto';
import {DocumentStore}from'../../workers/tasks/src/documents.ts';
import {serializeHTML}from'../../packages/document/src/index.ts';
import type {GenerationResult,DocumentSnapshot}from'../../packages/contracts/src/index.ts';
import {sampleRequest,samplePlan}from'../fixtures/generation/sample.ts';
const tools={sofficePath:'soffice',ffmpegPath:process.env.MAVISO_FFMPEG_PATH??'ffmpeg',ffprobePath:process.env.MAVISO_FFPROBE_PATH??'ffprobe'};
const tempRoot=async(prefix:string)=>realpath(await mkdtemp(join(tmpdir(),prefix)));
test('private checkpoint survives restart; stale versions cannot regress recovery; originals untouched on failed import',async()=>{const root=await tempRoot('maviso-store-');try{const store=new DocumentStore(root,tools);const opened=await store.create('Draft');const draft=structuredClone(opened.snapshot);draft.version=2;draft.sections[0].blocks.push({id:'b1',kind:'paragraph',html:'<p>Unsaved text</p>'});await store.checkpoint(opened.documentRef,draft);await store.checkpoint(opened.documentRef,opened.snapshot);const second=new DocumentStore(root,tools);const list=await second.recovery();assert.equal(list.length,1);const recovered=await second.recover(opened.documentRef);assert.equal(recovered.snapshot.version,2);assert.match(recovered.snapshot.sections[0].blocks[0].html,/Unsaved text/);const input=join(root,'broken.doc');await writeFile(input,'not a DOC');await assert.rejects(store.open(input));assert.equal(await readFile(input,'utf8'),'not a DOC');}finally{await rm(root,{recursive:true,force:true})}});
test('recovery state remains authoritative when the derived HTML cannot be updated after commit',async()=>{const root=await tempRoot('maviso-recovery-commit-');try{const store=new DocumentStore(root,tools),opened=await store.create('Atomic recovery'),entry=store.entry(opened.documentRef),first=structuredClone(opened.snapshot);first.version++;first.sections[0].blocks.push({id:'first',kind:'paragraph',html:'<p>First committed edit</p>'});await store.checkpoint(opened.documentRef,first);await rm(join(entry.root,'recovery.html'));await mkdir(join(entry.root,'recovery.html'));const next=structuredClone(first);next.version++;next.sections[0].blocks.push({id:'second',kind:'paragraph',html:'<p>Newest edit survives derivative failure</p>'});await store.checkpoint(opened.documentRef,next);const state=JSON.parse(await readFile(join(entry.root,'recovery-state.json'),'utf8'));assert.equal(state.snapshot.version,next.version);const restarted=new DocumentStore(root,tools),recovered=await restarted.recover(opened.documentRef);assert.equal(recovered.snapshot.version,next.version);assert.match(recovered.snapshot.sections[0].blocks.at(-1)?.html??'',/Newest edit survives derivative failure/);}finally{await rm(root,{recursive:true,force:true})}});
test('legacy HTML newer than an unmarked JSON checkpoint is migrated without losing the last edit',async()=>{const root=await tempRoot('maviso-legacy-recovery-');try{const store=new DocumentStore(root,tools),opened=await store.create('Legacy recovery'),entry=store.entry(opened.documentRef),first=structuredClone(opened.snapshot);first.version++;first.sections[0].blocks.push({id:'legacy-old',kind:'paragraph',html:'<p>Older JSON edit</p>'});await store.checkpoint(opened.documentRef,first);const state=JSON.parse(await readFile(join(entry.root,'recovery-state.json'),'utf8'));delete state.recoveryStateVersion;const newer=structuredClone(first);newer.version++;newer.sections[0].blocks.push({id:'legacy-new',kind:'paragraph',html:'<p>Newest edit existed only in legacy HTML</p>'});await writeFile(join(entry.root,'recovery-state.json'),JSON.stringify(state));await writeFile(join(entry.root,'recovery.html'),serializeHTML(newer));const restarted=new DocumentStore(root,tools);assert.equal((await restarted.recovery()).length,1);const recovered=await restarted.recover(opened.documentRef);assert.equal(recovered.snapshot.id,opened.snapshot.id);assert.equal(recovered.snapshot.version,newer.version);assert.match(recovered.snapshot.sections[0].blocks.at(-1)?.html??'',/Newest edit existed only in legacy HTML/);const migrated=JSON.parse(await readFile(join(entry.root,'recovery-state.json'),'utf8'));assert.equal(migrated.recoveryStateVersion,2);assert.equal(migrated.snapshot.version,newer.version);}finally{await rm(root,{recursive:true,force:true})}});
test('HTML-only legacy recovery is discoverable and upgraded to authoritative JSON',async()=>{const root=await tempRoot('maviso-html-only-recovery-');try{const store=new DocumentStore(root,tools),opened=await store.create('HTML only'),entry=store.entry(opened.documentRef),draft=structuredClone(opened.snapshot);draft.version++;draft.sections[0].blocks.push({id:'html-only',kind:'paragraph',html:'<p>Recovered from legacy HTML alone</p>'});await store.checkpoint(opened.documentRef,draft);await rm(join(entry.root,'recovery-state.json'));const restarted=new DocumentStore(root,tools);assert.deepEqual((await restarted.recovery()).map(item=>item.documentRef),[opened.documentRef]);const recovered=await restarted.recover(opened.documentRef);assert.match(recovered.snapshot.sections[0].blocks[0].html??'',/Recovered from legacy HTML alone/);const migrated=JSON.parse(await readFile(join(entry.root,'recovery-state.json'),'utf8'));assert.equal(migrated.recoveryStateVersion,2);assert.match(migrated.snapshot.sections[0].blocks[0].html,/Recovered from legacy HTML alone/);}finally{await rm(root,{recursive:true,force:true})}});
test('marked JSON remains authoritative when a complete legacy HTML derivative is stale',async()=>{const root=await tempRoot('maviso-stale-html-recovery-');try{const store=new DocumentStore(root,tools),opened=await store.create('Authoritative JSON'),entry=store.entry(opened.documentRef),draft=structuredClone(opened.snapshot);draft.version++;draft.sections[0].blocks.push({id:'json-new',kind:'paragraph',html:'<p>JSON is newer than stale HTML</p>'});await store.checkpoint(opened.documentRef,draft);await writeFile(join(entry.root,'recovery.html'),serializeHTML(opened.snapshot));const restarted=new DocumentStore(root,tools),recovered=await restarted.recover(opened.documentRef);assert.equal(recovered.snapshot.version,draft.version);assert.match(recovered.snapshot.sections[0].blocks[0].html??'',/JSON is newer/);}finally{await rm(root,{recursive:true,force:true})}});
test('oversized recovery evidence fails closed without overwriting either candidate snapshot',async()=>{const root=await tempRoot('maviso-oversized-recovery-');try{const store=new DocumentStore(root,tools),opened=await store.create('Oversized recovery'),entry=store.entry(opened.documentRef),draft=structuredClone(opened.snapshot);draft.version++;await store.checkpoint(opened.documentRef,draft);const state=JSON.parse(await readFile(join(entry.root,'recovery-state.json'),'utf8'));delete state.recoveryStateVersion;await writeFile(join(entry.root,'recovery-state.json'),JSON.stringify(state));const html=join(entry.root,'recovery.html');await truncate(html,32*1024*1024+1);const restarted=new DocumentStore(root,tools);await assert.rejects(restarted.recover(opened.documentRef),/size limit/);assert.equal((await (await import('node:fs/promises')).stat(html)).size,32*1024*1024+1);await rm(html);const data=join(entry.root,'recovery-state.json');await truncate(data,24*1024*1024+1);await writeFile(html,serializeHTML(opened.snapshot));await assert.rejects(restarted.recover(opened.documentRef),/size limit/);assert.equal((await (await import('node:fs/promises')).stat(data)).size,24*1024*1024+1);assert.equal(await readFile(html,'utf8'),serializeHTML(opened.snapshot));}finally{await rm(root,{recursive:true,force:true})}});
test('malformed marked JSON is preserved instead of rolling back to stale legacy HTML',async()=>{const root=await tempRoot('maviso-malformed-authority-');try{const store=new DocumentStore(root,tools),opened=await store.create('Malformed authority'),entry=store.entry(opened.documentRef),draft=structuredClone(opened.snapshot);draft.version++;await store.checkpoint(opened.documentRef,draft);const data=join(entry.root,'recovery-state.json'),html=join(entry.root,'recovery.html'),malformed='{"recoveryStateVersion":2,"snapshot":';await writeFile(data,malformed);await writeFile(html,serializeHTML(opened.snapshot));const restarted=new DocumentStore(root,tools);await assert.rejects(restarted.recover(opened.documentRef));assert.equal(await readFile(data,'utf8'),malformed);assert.equal(await readFile(html,'utf8'),serializeHTML(opened.snapshot));}finally{await rm(root,{recursive:true,force:true})}});
test('an impossible saved version cannot silently disable later recovery checkpoints',async()=>{const root=await tempRoot('maviso-recovery-version-');try{const store=new DocumentStore(root,tools),opened=await store.create('Recovery version'),entry=store.entry(opened.documentRef),first=structuredClone(opened.snapshot);first.version++;await store.checkpoint(opened.documentRef,first);const data=join(entry.root,'recovery-state.json'),state=JSON.parse(await readFile(data,'utf8'));state.savedVersion=100;await writeFile(data,JSON.stringify(state));const restarted=new DocumentStore(root,tools),recovered=await restarted.recover(opened.documentRef),next=structuredClone(recovered.snapshot);next.version++;next.sections[0].blocks.push({id:'after-recovery',kind:'paragraph',html:'<p>Checkpoint remains writable</p>'});await restarted.checkpoint(opened.documentRef,next);const again=new DocumentStore(root,tools),latest=await again.recover(opened.documentRef);assert.equal(latest.snapshot.version,next.version);assert.match(latest.snapshot.sections[0].blocks.at(-1)?.html??'',/Checkpoint remains writable/);}finally{await rm(root,{recursive:true,force:true})}});
test('recovery and discard reject symlinked document directories without touching external files',async()=>{const root=await tempRoot('maviso-recovery-symlink-');try{const external=join(root,'external'),privateRoot=join(root,'private');await mkdir(external);await mkdir(privateRoot);const owner=new DocumentStore(external,tools),opened=await owner.create('External recovery'),entry=owner.entry(opened.documentRef),draft=structuredClone(opened.snapshot);draft.version++;await owner.checkpoint(opened.documentRef,draft);await symlink(entry.root,join(privateRoot,opened.documentRef),'dir');const attacker=new DocumentStore(privateRoot,tools);assert.deepEqual(await attacker.recovery(),[]);await assert.rejects(attacker.recover(opened.documentRef),/not owned/);await assert.rejects(attacker.discardRecovery(opened.documentRef),/not owned/);assert.equal(JSON.parse(await readFile(join(entry.root,'recovery-state.json'),'utf8')).snapshot.version,draft.version);}finally{await rm(root,{recursive:true,force:true})}});
test('JSON truncated immediately after the authority marker cannot adopt stale HTML',async()=>{const root=await tempRoot('maviso-truncated-authority-');try{const store=new DocumentStore(root,tools),opened=await store.create('Truncated authority'),entry=store.entry(opened.documentRef),draft=structuredClone(opened.snapshot);draft.version++;await store.checkpoint(opened.documentRef,draft);const data=join(entry.root,'recovery-state.json'),html=join(entry.root,'recovery.html'),truncated='{"recoveryStateVersion":2';await writeFile(data,truncated);await writeFile(html,serializeHTML(opened.snapshot));const restarted=new DocumentStore(root,tools);await assert.rejects(restarted.recover(opened.documentRef));assert.equal(await readFile(data,'utf8'),truncated);assert.equal(await readFile(html,'utf8'),serializeHTML(opened.snapshot));}finally{await rm(root,{recursive:true,force:true})}});
test('legacy migration keeps newer JSON when the HTML derivative is older',async()=>{const root=await tempRoot('maviso-legacy-json-newer-');try{const store=new DocumentStore(root,tools),opened=await store.create('Legacy JSON newer'),entry=store.entry(opened.documentRef),draft=structuredClone(opened.snapshot);draft.version++;draft.sections[0].blocks.push({id:'new-json',kind:'paragraph',html:'<p>Newest legacy JSON edit</p>'});await store.checkpoint(opened.documentRef,draft);const data=join(entry.root,'recovery-state.json'),html=join(entry.root,'recovery.html'),state=JSON.parse(await readFile(data,'utf8'));delete state.recoveryStateVersion;await writeFile(data,JSON.stringify(state));await writeFile(html,serializeHTML(opened.snapshot));const older=new Date('2026-01-01T00:00:00Z'),newer=new Date('2026-01-01T00:00:01Z');await utimes(html,older,older);await utimes(data,newer,newer);const restarted=new DocumentStore(root,tools),recovered=await restarted.recover(opened.documentRef);assert.equal(recovered.snapshot.version,draft.version);assert.match(recovered.snapshot.sections[0].blocks.at(-1)?.html??'',/Newest legacy JSON edit/);assert.equal(JSON.parse(await readFile(data,'utf8')).recoveryStateVersion,2);}finally{await rm(root,{recursive:true,force:true})}});
test('divergent legacy snapshots at the same version fail closed without overwriting either',async()=>{const root=await tempRoot('maviso-legacy-conflict-');try{const store=new DocumentStore(root,tools),opened=await store.create('Legacy conflict'),entry=store.entry(opened.documentRef),draft=structuredClone(opened.snapshot);draft.version++;draft.sections[0].blocks.push({id:'conflict',kind:'paragraph',html:'<p>JSON variant</p>'});await store.checkpoint(opened.documentRef,draft);const data=join(entry.root,'recovery-state.json'),state=JSON.parse(await readFile(data,'utf8'));delete state.recoveryStateVersion;await writeFile(data,JSON.stringify(state));const html=join(entry.root,'recovery.html'),other=structuredClone(draft);other.sections[0].blocks[0].html='<p>HTML variant</p>';await writeFile(html,serializeHTML(other));const timestamp=new Date('2026-01-01T00:00:00Z');await utimes(data,timestamp,timestamp);await utimes(html,timestamp,timestamp);const before=await readFile(data,'utf8'),restarted=new DocumentStore(root,tools);await assert.rejects(restarted.recover(opened.documentRef),/conflict/);assert.equal(await readFile(data,'utf8'),before);assert.equal(await readFile(html,'utf8'),serializeHTML(other));}finally{await rm(root,{recursive:true,force:true})}});
test('invalid recovery authority markers fail closed instead of overwriting newer legacy HTML',async()=>{
 const base=await tempRoot('maviso-invalid-recovery-version-');
 try{
  for(const [index,marker] of ['2',null,3].entries()){
   const root=join(base,String(index)),store=new DocumentStore(root,tools),opened=await store.create('Invalid recovery version'),entry=store.entry(opened.documentRef),draft=structuredClone(opened.snapshot);
   draft.version++;draft.sections[0].blocks.push({id:'json-edit',kind:'paragraph',html:'<p>Older JSON edit</p>'});await store.checkpoint(opened.documentRef,draft);
   const data=join(entry.root,'recovery-state.json'),html=join(entry.root,'recovery.html'),state=JSON.parse(await readFile(data,'utf8'));state.recoveryStateVersion=marker;
   const newer=structuredClone(draft);newer.version++;newer.sections[0].blocks.push({id:'html-edit',kind:'paragraph',html:'<p>Newer HTML edit must survive</p>'});
   await writeFile(data,JSON.stringify(state));await writeFile(html,serializeHTML(newer));
   const older=new Date('2026-01-01T00:00:00Z'),newerTime=new Date('2026-01-01T00:00:01Z');await utimes(data,older,older);await utimes(html,newerTime,newerTime);
   const before=await readFile(data,'utf8'),restarted=new DocumentStore(root,tools);await assert.rejects(restarted.recover(opened.documentRef),/version/);
   assert.equal(await readFile(data,'utf8'),before);assert.equal(await readFile(html,'utf8'),serializeHTML(newer));
  }
 }finally{await rm(base,{recursive:true,force:true});}
});

test('the private recovery filename is rejected as a save target without disturbing recovery or later approved files',async()=>{
 const root=await tempRoot('maviso-reserved-recovery-target-');
 try{
  const store=new DocumentStore(join(root,'private'),tools),opened=await store.create('Reserved recovery target'),entry=store.entry(opened.documentRef),draft=structuredClone(opened.snapshot);
  draft.version++;draft.sections[0].blocks.push({id:'draft',kind:'paragraph',html:'<p>Recoverable draft</p>'});await store.checkpoint(opened.documentRef,draft);
  const reserved=join(entry.root,'recovery.html'),before=await readFile(reserved,'utf8'),alias=join(root,'alias');await symlink(entry.root,alias,'dir');
  await assert.rejects(store.save(opened.documentRef,draft,reserved,'html',createHash('sha256').update(before).digest('hex')),{code:'reserved_recovery_target'});
  await assert.rejects(store.save(opened.documentRef,draft,join(alias,'Recovery.HTML'),'html'),{code:'reserved_recovery_target'});
  assert.equal(await readFile(reserved,'utf8'),before);assert.equal(JSON.parse(await readFile(join(entry.root,'recovery-state.json'),'utf8')).snapshot.version,draft.version);
  const next=structuredClone(draft);next.version++;next.sections[0].blocks.push({id:'approved',kind:'paragraph',html:'<p>Approved external file</p>'});const target=join(root,'export','recovery.html');await mkdir(dirname(target),{recursive:true});
  const saved=await store.save(opened.documentRef,next,target,'html');assert.equal(await readFile(target,'utf8'),serializeHTML(next));assert.equal(saved.sha256,createHash('sha256').update(await readFile(target)).digest('hex'));
  await store.discardRecovery(opened.documentRef);assert.equal(await readFile(target,'utf8'),serializeHTML(next));
 }finally{await rm(root,{recursive:true,force:true});}
});

test('a non-file recovery derivative cannot turn a committed save into a failure',async()=>{
 const root=await tempRoot('maviso-save-recovery-directory-');
 try{
  const store=new DocumentStore(join(root,'private'),tools),opened=await store.create('Derivative directory'),entry=store.entry(opened.documentRef),first=structuredClone(opened.snapshot);
  first.version++;await store.checkpoint(opened.documentRef,first);const derivative=join(entry.root,'recovery.html');await rm(derivative);await mkdir(derivative);
  const draft=structuredClone(first);draft.version++;draft.sections[0].blocks.push({id:'committed-save',kind:'paragraph',html:'<p>Save remains successful</p>'});const target=join(root,'saved.html');
  const saved=await store.save(opened.documentRef,draft,target,'html');assert.equal(await readFile(target,'utf8'),serializeHTML(draft));assert.equal((await (await import('node:fs/promises')).stat(derivative)).isDirectory(),true);
  await assert.rejects(readFile(join(entry.root,'recovery-state.json')),{code:'ENOENT'});assert.deepEqual(await store.recovery(),[]);
  await store.save(opened.documentRef,draft,target,'html',saved.sha256);assert.equal(await readFile(target,'utf8'),serializeHTML(draft));
 }finally{await rm(root,{recursive:true,force:true});}
});

test('oversized HTML-only legacy recovery remains readable, protects failed saves and can be saved later',async()=>{
 const root=await tempRoot('maviso-large-legacy-html-');
 try{
  const privateRoot=join(root,'private'),ref='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',documentRoot=join(privateRoot,ref);await mkdir(documentRoot,{recursive:true});
  const html='<h1>Large legacy draft</h1>'+Array.from({length:7},()=>'<p>'+'x'.repeat(3_999_990)+'</p>').join(''),file=join(documentRoot,'recovery.html');await writeFile(file,html);
  assert(Buffer.byteLength(html)>24*1024*1024&&Buffer.byteLength(html)<32*1024*1024);
  const store=new DocumentStore(privateRoot,tools),recovered=await store.recover(ref);assert.equal(recovered.snapshot.sections.flatMap(section=>section.blocks).length,8);
  await assert.rejects(readFile(join(documentRoot,'recovery-state.json')),{code:'ENOENT'});assert.equal(await readFile(file,'utf8'),html);
  const restarted=new DocumentStore(privateRoot,tools);assert.deepEqual((await restarted.recovery()).map(item=>item.documentRef),[ref]);const reopened=await restarted.recover(ref);assert.equal(reopened.snapshot.sections.flatMap(section=>section.blocks).length,8);
  const draft=structuredClone(reopened.snapshot);draft.version++;draft.sections[0].blocks.push({id:'large-edit',kind:'paragraph',html:'<p>LARGE-LEGACY-EDIT-SURVIVES</p>'});
  const conflict=join(root,'conflict.html');await writeFile(conflict,'external bytes');await assert.rejects(restarted.save(ref,draft,conflict,'html','0'.repeat(64)),{code:'conflict'});assert.equal(await readFile(conflict,'utf8'),'external bytes');assert.match(await readFile(file,'utf8'),/LARGE-LEGACY-EDIT-SURVIVES/);
  const afterFailure=new DocumentStore(privateRoot,tools),restored=await afterFailure.recover(ref);assert.match(serializeHTML(restored.snapshot),/LARGE-LEGACY-EDIT-SURVIVES/);
  const recoveryHash=createHash('sha256').update(await readFile(file)).digest('hex'),foreign=await afterFailure.create('Foreign document');foreign.snapshot.version=restored.snapshot.version;const foreignTarget=join(root,'foreign.html');await writeFile(foreignTarget,'external foreign target');
  await assert.rejects(afterFailure.save(ref,foreign.snapshot,foreignTarget,'html','0'.repeat(64)),/identity/);assert.equal(await readFile(foreignTarget,'utf8'),'external foreign target');assert.equal(createHash('sha256').update(await readFile(file)).digest('hex'),recoveryHash);
  const sameVersion=structuredClone(restored.snapshot);sameVersion.title='Unversioned tamper';await assert.rejects(afterFailure.save(ref,sameVersion,foreignTarget,'html','0'.repeat(64)),/version increment/);assert.equal(createHash('sha256').update(await readFile(file)).digest('hex'),recoveryHash);
  const approved=join(root,'approved.html'),saved=await afterFailure.save(ref,restored.snapshot,approved,'html');assert.equal(await readFile(approved,'utf8'),serializeHTML(restored.snapshot));assert.equal(saved.sha256,createHash('sha256').update(await readFile(approved)).digest('hex'));
  await assert.rejects(readFile(file),{code:'ENOENT'});await assert.rejects(readFile(join(documentRoot,'recovery-state.json')),{code:'ENOENT'});assert.deepEqual(await afterFailure.recovery(),[]);
  const small=structuredClone(restored.snapshot);small.version++;small.sections=[{id:'small-section',title:'Small recovered document',blocks:[{id:'small-block',kind:'paragraph',html:'<p>Small authoritative JSON</p>'}]}];await afterFailure.checkpoint(ref,small);assert.equal(afterFailure.entry(ref).htmlOnlyRecovery,false);assert.equal(JSON.parse(await readFile(join(documentRoot,'recovery-state.json'),'utf8')).recoveryStateVersion,2);
  const newer=structuredClone(small);newer.version++;newer.sections[0].blocks.push({id:'json-latest-edit',kind:'paragraph',html:'<p>JSON-LATEST-EDIT-SURVIVES</p>'});const secondConflict=join(root,'second-conflict.html');await writeFile(secondConflict,'external second target');await assert.rejects(afterFailure.save(ref,newer,secondConflict,'html','0'.repeat(64)),{code:'conflict'});assert.equal(await readFile(secondConflict,'utf8'),'external second target');
  const finalRestart=new DocumentStore(privateRoot,tools),finalRecovered=await finalRestart.recover(ref);assert.match(serializeHTML(finalRecovered.snapshot),/JSON-LATEST-EDIT-SURVIVES/);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('an unchanged legacy recovery whose serialized HTML exceeds the text limit cannot be saved',async()=>{
 const root=await tempRoot('maviso-limit-legacy-html-');
 try{
  const limit=32_000_000,privateRoot=join(root,'private'),ref='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',documentRoot=join(privateRoot,ref);await mkdir(documentRoot,{recursive:true});
  const largeBlocks=Array.from({length:8},()=>'<p>'+'x'.repeat(3_999_990)+'</p>'),used=largeBlocks.reduce((total,block)=>total+block.length,0),last='<p>'+'x'.repeat(limit-1-used-7)+'</p>',html=largeBlocks.join('')+last,file=join(documentRoot,'recovery.html');await writeFile(file,html);
  const before=await readFile(file);assert.equal(html.length,limit-1);const store=new DocumentStore(privateRoot,tools),recovered=await store.recover(ref);assert(serializeHTML(recovered.snapshot).length>limit);
  const target=join(root,'limit-saved.html');await assert.rejects(store.save(ref,recovered.snapshot,target,'html'),{code:'document_output_too_large'});await assert.rejects(readFile(target),{code:'ENOENT'});
  assert.deepEqual(await readFile(file),before);const restarted=new DocumentStore(privateRoot,tools);assert.deepEqual((await restarted.recovery()).map(item=>item.documentRef),[ref]);const restored=await restarted.recover(ref);assert.equal(restored.snapshot.title,recovered.snapshot.title);assert.equal(restored.snapshot.sections.flatMap(section=>section.blocks).length,9);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('HTML-only recovery refuses an edit whose UTF-8 bytes exceed the restart read limit',async()=>{
 const root=await tempRoot('maviso-utf8-recovery-limit-');
 try{
  const privateRoot=join(root,'private'),ref='cccccccc-cccc-4ccc-8ccc-cccccccccccc',documentRoot=join(privateRoot,ref);await mkdir(documentRoot,{recursive:true});
  const html='<h1>UTF-8 legacy draft</h1>'+Array.from({length:4},()=>'<p>'+'😀'.repeat(1_999_990)+'</p>').join(''),file=join(documentRoot,'recovery.html');await writeFile(file,html);
  assert(Buffer.byteLength(html)<32*1024*1024);assert(Buffer.byteLength(html)>24*1024*1024);
  const before=createHash('sha256').update(await readFile(file)).digest('hex'),store=new DocumentStore(privateRoot,tools),recovered=await store.recover(ref),draft=structuredClone(recovered.snapshot);
  assert.equal(store.entry(ref).htmlOnlyRecovery,true);draft.version++;draft.sections[0].blocks.push({id:'utf8-overflow',kind:'paragraph',html:'<p>'+'😀'.repeat(600_000)+'</p>'});
  assert(Buffer.byteLength(serializeHTML(draft))>32*1024*1024);
  const target=join(root,'must-not-exist.html');await assert.rejects(store.save(ref,draft,target,'html'),{code:'document_output_too_large'});await assert.rejects(readFile(target),{code:'ENOENT'});
  assert.equal(createHash('sha256').update(await readFile(file)).digest('hex'),before);
  const restarted=new DocumentStore(privateRoot,tools);assert.deepEqual((await restarted.recovery()).map(item=>item.documentRef),[ref]);const restored=await restarted.recover(ref);assert.equal(restored.snapshot.version,recovered.snapshot.version);assert.equal(restored.snapshot.title,'UTF-8 legacy draft');
 }finally{await rm(root,{recursive:true,force:true});}
});

test('asset paths cannot alias an approved save target or lose a portable asset',async()=>{
 const root=await tempRoot('maviso-save-asset-collision-');
 try{
  const store=new DocumentStore(join(root,'private'),tools),opened=await store.create('Asset target collision'),entry=store.entry(opened.documentRef),draft=structuredClone(opened.snapshot),asset='ordinary source asset bytes';
  await writeFile(join(entry.root,'note.html'),asset);draft.version++;draft.sources.push({id:'asset-source',title:'Asset source',relativePath:'note.html',capturedAt:new Date().toISOString()});
  const target=join(root,'export','assets','note.html');await mkdir(dirname(target),{recursive:true});
  await assert.rejects(store.save(opened.documentRef,draft,target,'html'),{code:'asset_target_conflict'});await assert.rejects(readFile(target),{code:'ENOENT'});
  const aliases=async(left:string,right:string)=>{const probe=await mkdtemp(join(root,'alias-probe-'));try{await writeFile(join(probe,left),'');try{await lstat(join(probe,right));return true;}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error;}}finally{await rm(probe,{recursive:true,force:true});}};
  const variant=join(root,'export-case','assets','NOTE.HTML');await mkdir(dirname(variant),{recursive:true});
  if(await aliases('note.html','NOTE.HTML')){await assert.rejects(store.save(opened.documentRef,draft,variant,'html'),{code:'asset_target_conflict'});await assert.rejects(readFile(variant),{code:'ENOENT'});}else{await store.save(opened.documentRef,draft,variant,'html');assert.equal(await readFile(variant,'utf8'),serializeHTML(draft));}
  const unicodeAsset='unicode source asset bytes';await writeFile(join(entry.root,'café.html'),unicodeAsset);
  const unicodeDraft=structuredClone(draft);unicodeDraft.version++;unicodeDraft.sources.push({id:'unicode-asset-source',title:'Unicode asset source',relativePath:'café.html',capturedAt:new Date().toISOString()});
  const unicodeTarget=join(root,'export-unicode','assets','cafe\u0301.HTML');await mkdir(dirname(unicodeTarget),{recursive:true});
  if(await aliases('café.html','cafe\u0301.HTML')){await assert.rejects(store.save(opened.documentRef,unicodeDraft,unicodeTarget,'html'),{code:'asset_target_conflict'});await assert.rejects(readFile(unicodeTarget),{code:'ENOENT'});}else{await store.save(opened.documentRef,unicodeDraft,unicodeTarget,'html');assert.equal(await readFile(unicodeTarget,'utf8'),serializeHTML(unicodeDraft));}
  const foldAsset='unicode case-fold source bytes';await writeFile(join(entry.root,'ß.html'),foldAsset);
  const foldDraft=structuredClone(unicodeDraft);foldDraft.version++;foldDraft.sources.push({id:'fold-asset-source',title:'Case-fold asset source',relativePath:'ß.html',capturedAt:new Date().toISOString()});
  const foldTarget=join(root,'export-fold','assets','SS.html');await mkdir(dirname(foldTarget),{recursive:true});
  if(await aliases('ß.html','SS.html')){await assert.rejects(store.save(opened.documentRef,foldDraft,foldTarget,'html'),{code:'asset_target_conflict'});await assert.rejects(readFile(foldTarget),{code:'ENOENT'});}else{await store.save(opened.documentRef,foldDraft,foldTarget,'html');assert.equal(await readFile(foldTarget,'utf8'),serializeHTML(foldDraft));}
  const approved=join(root,'approved','draft.html');await mkdir(dirname(approved),{recursive:true});const saved=await store.save(opened.documentRef,foldDraft,approved,'html');
  assert.equal(await readFile(approved,'utf8'),serializeHTML(foldDraft));assert.equal(saved.sha256,createHash('sha256').update(await readFile(approved)).digest('hex'));
  assert.equal(await readFile(join(dirname(approved),'note.html'),'utf8'),asset);assert.equal(await readFile(join(dirname(approved),'café.html'),'utf8'),unicodeAsset);assert.equal(await readFile(join(dirname(approved),'ß.html'),'utf8'),foldAsset);
  assert.equal(await readFile(join(entry.root,'note.html'),'utf8'),asset);assert.equal(await readFile(join(entry.root,'café.html'),'utf8'),unicodeAsset);assert.equal(await readFile(join(entry.root,'ß.html'),'utf8'),foldAsset);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('importing an Office document immediately persists a recoverable baseline and exact original bytes',async()=>{const root=await tempRoot('maviso-import-recovery-');try{const source=join(root,'complex.docx');await copyFile('tests/fixtures/documents/complex.docx',source);const original=await readFile(source),store=new DocumentStore(join(root,'private'),tools),opened=await store.open(source);assert.ok(opened.snapshot.originals.length>0);const entry=store.entry(opened.documentRef),state=JSON.parse(await readFile(join(entry.root,'recovery-state.json'),'utf8'));assert.equal(state.snapshot.id,opened.snapshot.id);assert.equal(state.snapshot.originals.length,opened.snapshot.originals.length);const restarted=new DocumentStore(join(root,'private'),tools);assert.deepEqual((await restarted.recovery()).map(item=>item.documentRef),[opened.documentRef]);const recovered=await restarted.recover(opened.documentRef),relative=recovered.snapshot.originals[0].relativePath;assert.deepEqual(await readFile(join(entry.root,relative)),original);assert.deepEqual(await readFile(source),original);}finally{await rm(root,{recursive:true,force:true})}});
test('standard save CAS preserves external edits and copies ordinary relative assets',async()=>{const root=await tempRoot('maviso-save-');try{const store=new DocumentStore(join(root,'private'),tools),opened=await store.create('Portable');const draft=structuredClone(opened.snapshot);draft.version=2;const entry=store.entry(opened.documentRef);await mkdir(join(entry.root,'assets'));await writeFile(join(entry.root,'assets','note.txt'),'ordinary asset');draft.sources.push({id:'src',title:'Note',relativePath:'assets/note.txt',capturedAt:new Date().toISOString()});draft.sections[0].blocks.push({id:'b1',kind:'paragraph',sourceId:'src',html:'<p>Portable content</p>'});const folder=join(root,'export');await mkdir(folder);const saved=await store.save(opened.documentRef,draft,join(folder,'draft.html'),'html');assert.match(await readFile(join(folder,'draft.html'),'utf8'),/Portable content/);assert.equal(await readFile(join(folder,'assets/note.txt'),'utf8'),'ordinary asset');await writeFile(join(folder,'draft.html'),'external');await assert.rejects(store.save(opened.documentRef,draft,join(folder,'draft.html'),'html',saved.sha256),{code:'conflict'});assert.equal(await readFile(join(folder,'draft.html'),'utf8'),'external');assert.equal((await store.recovery()).length,0,'explicit successful save clears its own recovery state');}finally{await rm(root,{recursive:true,force:true})}});
test('block-only nested source and video poster assets are copied and survive a portable reopen',async()=>{
 const root=await tempRoot('maviso-save-block-media-');
 try{
  const store=new DocumentStore(join(root,'private'),tools),opened=await store.create('Block media'),entry=store.entry(opened.documentRef),draft=structuredClone(opened.snapshot);
  await mkdir(join(entry.root,'assets'));await copyFile('tests/fixtures/generation/synthetic.mp4',join(entry.root,'assets','clip.mp4'));await copyFile('tests/fixtures/generation/poster.png',join(entry.root,'assets','poster.png'));
  const clip=await readFile(join(entry.root,'assets','clip.mp4')),poster=await readFile(join(entry.root,'assets','poster.png'));draft.version++;
  draft.sections[0].blocks.push({id:'nested-video',kind:'video',html:'<video controls poster="assets/poster.png"><source src="assets/clip.mp4" type="video/mp4"></video>'});
  const htmlFolder=join(root,'html-export'),markdownFolder=join(root,'markdown-export');await mkdir(htmlFolder);await mkdir(markdownFolder);
  const saved=await store.save(opened.documentRef,draft,join(htmlFolder,'draft.html'),'html');assert.deepEqual(await readFile(join(htmlFolder,'assets','clip.mp4')),clip);assert.deepEqual(await readFile(join(htmlFolder,'assets','poster.png')),poster);
  await store.save(opened.documentRef,draft,join(markdownFolder,'draft.md'),'md');assert.deepEqual(await readFile(join(markdownFolder,'assets','clip.mp4')),clip);assert.deepEqual(await readFile(join(markdownFolder,'assets','poster.png')),poster);
  const reopened=new DocumentStore(join(root,'reopen-private'),tools),loaded=await reopened.open(join(htmlFolder,'draft.html'),htmlFolder);const paths=new Set(loaded.snapshot.media.flatMap(media=>[media.relativePath,media.posterPath].filter((path):path is string=>!!path)));
  assert(paths.size>=2);assert.equal(loaded.import.inputSha256,saved.sha256);assert.equal(loaded.snapshot.issues.some(issue=>issue.code==='missing_local_media'),false);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('a local media asset with an online URL is fully revalidated after restart',async()=>{
 const root=await tempRoot('maviso-revalidate-url-media-');
 try{
  const store=new DocumentStore(join(root,'private'),tools),opened=await store.create('URL and local media'),entry=store.entry(opened.documentRef),imported=await store.importMedia(opened.documentRef,[await realpath('tests/fixtures/generation/synthetic.mp4')]);
  const asset=imported.media[0];assert.equal(asset.state,'verified');asset.url='https://example.com/watch';const draft=structuredClone(opened.snapshot);draft.version++;draft.media.push(asset);draft.sources.push(...imported.sources);draft.sections[0].blocks.push({id:'url-video',kind:'video',mediaId:asset.id,html:'<p>Local clip caption</p>'});await store.checkpoint(opened.documentRef,draft);
  const validRestart=new DocumentStore(join(root,'private'),tools),valid=await validRestart.recover(opened.documentRef);assert.equal(valid.snapshot.media[0].state,'verified');assert.equal(valid.snapshot.media[0].url,asset.url);
  await truncate(join(entry.root,asset.relativePath!),8);const damagedRestart=new DocumentStore(join(root,'private'),tools),damaged=await damagedRestart.recover(opened.documentRef);assert.notEqual(damaged.snapshot.media[0].state,'verified');assert.notEqual(damaged.snapshot.media[0].verification?.decoded,true);assert.match(damaged.snapshot.media[0].error??'',/完整解码/);
  const target=join(root,'damaged.html');await damagedRestart.save(opened.documentRef,damaged.snapshot,target,'html');const output=await readFile(target,'utf8');assert.doesNotMatch(output,/<video/);assert.match(output,/尚未验证或未完成|failed/);
 }finally{await rm(root,{recursive:true,force:true});}
});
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

test('TXT save does not copy or conflict with a same-named source asset',async()=>{
 const root=await tempRoot('maviso-save-txt-asset-name-');
 try{
  const store=new DocumentStore(join(root,'private'),tools),opened=await store.create('TXT asset name'),entry=store.entry(opened.documentRef),draft=structuredClone(opened.snapshot);
  await writeFile(join(entry.root,'note.txt'),'private source bytes');draft.version++;draft.sections[0].blocks.push({id:'txt-body',kind:'paragraph',html:'<p>TXT asset name body</p>'});draft.sources.push({id:'txt-source',title:'Text source',relativePath:'note.txt',capturedAt:new Date().toISOString()});
  const target=join(root,'note.txt'),saved=await store.save(opened.documentRef,draft,target,'txt',undefined,true);
  assert.match(await readFile(target,'utf8'),/TXT asset name/);assert.doesNotMatch(await readFile(target,'utf8'),/private source bytes/);
  assert.equal(saved.sha256,createHash('sha256').update(await readFile(target)).digest('hex'));assert.equal(await readFile(join(entry.root,'note.txt'),'utf8'),'private source bytes');
 }finally{await rm(root,{recursive:true,force:true});}
});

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

test('encoded media references survive real HTML import, save and portable reopen',async()=>{
 const root=await tempRoot('maviso-encoded-import-');
 try{
  const source=join(root,'source.html'),output=join(root,'export','saved.html');await mkdir(dirname(output),{recursive:true});
  const image=await readFile(await realpath('tests/fixtures/generation/poster.png'));await writeFile(join(root,'clip one.png'),image);
  const html='<h1>Encoded media</h1><p><img src="clip%20one.png?download=1#preview" alt="portable"></p>';
  await writeFile(source,html);const store=new DocumentStore(join(root,'private'),tools),opened=await store.open(source,root),draft=structuredClone(opened.snapshot);
  assert.match(draft.sections[0].blocks[1].html,/assets\/[a-f0-9]{64}\.png\?download=1#preview/);
  draft.version++;await store.save(opened.documentRef,draft,output,'html');
  const reopened=new DocumentStore(join(root,'reopen-private'),tools),loaded=await reopened.open(output,dirname(output)),asset=loaded.snapshot.media.find(item=>item.kind==='image');
  assert.ok(asset?.relativePath);assert.deepEqual(await readFile(join(reopened.entry(loaded.documentRef).root,asset.relativePath)),image);
  assert.match(loaded.snapshot.sections[0].blocks[1].html,/assets\/[a-f0-9]{64}\.png\?download=1#preview/);assert.equal(await readFile(source,'utf8'),html);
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
