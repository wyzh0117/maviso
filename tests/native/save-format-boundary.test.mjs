import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('native Save As validates the selected extension again before worker dispatch',()=>{
 const host=readFileSync('apps/macos/Sources/MavisoNative/NativeHostServices.swift','utf8');
 const policy=readFileSync('apps/macos/Sources/MavisoNative/NativeSaveTargetPolicy.swift','utf8');
 assert.match(host,/NativeSaveTargetPolicy\.accepts\(format:format,fileExtension:chosen\.pathExtension\)/);
 assert.match(host,/guard (?:let|var) target,NativeSaveTargetPolicy\.accepts\(format:format,fileExtension:target\.url\.pathExtension\)/);
 assert.match(policy,/case "html":return \["html","htm"\]/);
 assert.match(policy,/case "md":return \["md","markdown"\]/);
 assert.match(policy,/case "txt":return ext=="txt"/);
 assert.doesNotMatch(policy,/docx|xlsx|pdf|pptx/i);
});

test('worker rejects a mismatched format before changing recovery, assets or destination',async t=>{
 const {DocumentStore}=await import('../../workers/tasks/src/documents.ts');
 const {mkdtemp,mkdir,readFile,readdir,rm,writeFile}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const root=await mkdtemp(join(tmpdir(),'maviso-save-boundary-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const store=new DocumentStore(join(root,'data'),{sofficePath:'/usr/bin/false',ffmpegPath:'/usr/bin/false',ffprobePath:'/usr/bin/false'});
 const created=await store.create('Synthetic format check'),snapshot=structuredClone(created.snapshot);
 snapshot.version++;snapshot.sections[0].blocks.push({id:'edit',kind:'paragraph',html:'<p>Unsaved content</p>'});
 const destination=join(root,'destination');await mkdir(destination);const target=join(destination,'keep.md');await writeFile(target,'ORIGINAL');
 await assert.rejects(store.save(created.documentRef,snapshot,target,'html'),/format.*extension/i);
 assert.equal(await readFile(target,'utf8'),'ORIGINAL');assert.deepEqual(await readdir(destination),['keep.md']);
 assert.deepEqual(await readdir(store.entry(created.documentRef).root),[],'invalid saves cannot create a checkpoint or copy assets');
 assert.equal(store.entry(created.documentRef).snapshot.version,created.snapshot.version);
});
