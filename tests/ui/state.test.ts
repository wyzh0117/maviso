import {DOMParser as TestDOMParser} from 'linkedom';
Object.defineProperty(globalThis,'DOMParser',{value:TestDOMParser,configurable:true,writable:true});
import test from 'node:test';
import assert from 'node:assert/strict';
import { newDocument } from '../../packages/contracts/src/index.ts';
import { createHistory, edit, undo, redo, moveBlock, removeBlock, insertMedia, insertQuote, mediaUseCount, assetURL, browserURL, clampWidth, browserFrame, selectedGenerationSnapshot,settledChatDraft } from '../../apps/workspace/src/state.ts';

test('editing preserves merged and nested table HTML through undo and redo with monotonic versions',()=>{
  const d=newDocument('Test');d.sections[0].blocks=[{id:'table',kind:'table',html:'<table><tr><td rowspan="2"><table><tr><td>A</td></tr></table></td><td>B</td></tr><tr><td>C</td></tr></table>'}];
  const h=createHistory(d);const e=edit(h,x=>{x.title='Edited'});assert.equal(e.present.sections[0].blocks[0].html,d.sections[0].blocks[0].html);
  const u=undo(e);assert.equal(u.present.title,'Test');assert.ok(u.present.version>e.present.version);const r=redo(u);assert.equal(r.present.title,'Edited');assert.ok(r.present.version>u.present.version);
});
test('removing one media usage preserves the asset and another usage, and cross-section moves preserve identity',()=>{
  let h=createHistory(newDocument('Media'));h=edit(h,d=>{d.sections.push({id:'second',title:'Second',blocks:[]});d.media.push({id:'asset',kind:'image',title:'Picture',relativePath:'assets/pic.png',state:'verified'})});
  h=edit(h,d=>{insertMedia(d,d.sections[0].id,'asset');insertMedia(d,d.sections[0].id,'asset');insertMedia(d,'second','asset')});assert.equal(mediaUseCount(h.present,'asset'),2);
  const first=h.present.sections[0].blocks[0].id;h=edit(h,d=>moveBlock(d,first,'second',0));assert.equal(h.present.sections[1].blocks[0].id,first);
  h=edit(h,d=>removeBlock(d,first));assert.equal(mediaUseCount(h.present,'asset'),1);assert.equal(h.present.media.length,1);
});
test('quotes keep exact source text and provenance separate from escaped presentation',()=>{
 const d=newDocument('Quotes');insertQuote(d,d.sections[0].id,{url:'https://example.org/a',title:'Source',text:'A < B\nsecond line',capturedAt:'2026-10-27T00:00:00Z'});
 assert.equal(d.sources[0].excerpt,'A < B\nsecond line');assert.match(d.sections[0].blocks[0].html,/A &lt; B/);assert.equal(d.sections[0].blocks[0].sourceId,d.sources[0].id);assert.equal(d.sources[0].locator,undefined);
});
test('asset resolver rejects escapes, schemes, encoded traversal and only scopes safe relative paths',()=>{
 assert.equal(assetURL('abc','assets/a b.png'),'maviso-file://abc/assets/a%20b.png');
 for(const p of ['../secret','/etc/passwd','https://evil.test/p','assets/../../x','assets/%2e%2e/x','assets/%2fetc','a\\b','assets/x?query','assets/x#hash'])assert.equal(assetURL('abc',p),undefined,p);
 assert.equal(browserURL('example.org'),'https://example.org/');assert.equal(browserURL('javascript:alert(1)'),undefined);assert.equal(browserURL('file:///private/a'),undefined);
});
test('resizing preserves an usable document and clips browser frames to the web viewport',()=>{
 assert.equal(clampWidth('left',1000,1280,364),420);assert.equal(clampWidth('right',620,900,244),354);
 assert.equal(clampWidth('right',419,920,200),418);
 assert.equal(clampWidth('right',417,920,200),417);
 assert.equal(clampWidth('left',201,920,418),200);
 assert.equal(clampWidth('left',199,920,418),200);
 assert.equal(clampWidth('left',419,1440,620),419);
 assert.equal(clampWidth('right',571,920,48),570);
 assert.deepEqual(browserFrame({x:-5,y:20,width:400,height:900},800,600),{x:0,y:20,width:395,height:580,visible:true});
 assert.equal(browserFrame({x:1000,y:0,width:200,height:200},800,600).visible,false);
});
test('generation receives only used or explicit reference media without changing the source document',()=>{
 const d=newDocument('Generation');d.media=[{id:'used',kind:'image',title:'Used',state:'verified'},{id:'unused',kind:'web',title:'Not in content',state:'link_only'},{id:'reference',kind:'image',title:'Reference',state:'verified'}];d.sections[0].blocks=[{id:'b',kind:'image',html:'<figure/>',mediaId:'used'}];
 const s=selectedGenerationSnapshot(d,['reference']);assert.deepEqual(s.media.map(m=>m.id),['used','reference']);assert.equal(d.media.length,3);assert.ok(Object.isFrozen(s));
});

test('generation matches encoded inline media references without adopting unused library entries',()=>{
 const d=newDocument('Encoded generation');d.media=[{id:'inline',kind:'image',title:'Inline',relativePath:'assets/clip one.png',state:'unverified'},{id:'unused',kind:'image',title:'Unused',relativePath:'assets/unused.png',state:'unverified'}];
 d.sections[0].blocks=[{id:'inline-block',kind:'paragraph',html:'<p><img src="assets/clip%20one.png?download=1#preview"> <a href="sources/a%20b.docx?download=1#x">source</a></p>'}];
 d.sources=[{id:'inline-source',title:'Inline source',relativePath:'sources/a%20b.docx',capturedAt:'2026-01-01T00:00:00Z'},{id:'unused-source',title:'Unused source',relativePath:'sources/unused.docx',capturedAt:'2026-01-01T00:00:00Z'}];
 assert.equal(mediaUseCount(d,'inline'),1);assert.equal(mediaUseCount(d,'unused'),0);
 const snapshot=selectedGenerationSnapshot(d,[]);assert.deepEqual(snapshot.media.map(media=>media.id),['inline']);assert.deepEqual(snapshot.sources.map(source=>source.id),['inline-source']);
});

test('a video poster path cannot make the video look used by an inline image',()=>{
 const d=newDocument('Poster matching');d.media=[
  {id:'movie',kind:'video',title:'Movie',relativePath:'assets/movie.mp4',posterPath:'assets/cover.png',state:'verified'},
  {id:'cover',kind:'image',title:'Cover',relativePath:'assets/cover.png',state:'verified'}
 ];
 d.sections[0].blocks=[{id:'cover-block',kind:'paragraph',html:'<p><img src="assets/cover.png"></p>'}];
 assert.equal(mediaUseCount(d,'movie'),0);assert.equal(mediaUseCount(d,'cover'),1);
 assert.deepEqual(selectedGenerationSnapshot(d,[]).media.map(media=>media.id),['cover']);
});

test('collected but unused source excerpts are not sent in generation input',()=>{
 const d=newDocument('Private research');d.sources=[{id:'chosen',title:'Chosen',url:'https://example.org/a',capturedAt:'2026-10-27'},{id:'not-used',title:'Private candidate',excerpt:'Do not send',url:'https://example.org/private',capturedAt:'2026-10-27'}];d.media=[{id:'media',kind:'web',title:'Unused',sourceId:'not-used',state:'link_only'}];d.sections[0].blocks=[{id:'b',kind:'quote',html:'<blockquote>chosen</blockquote>',sourceId:'chosen'}];assert.deepEqual(selectedGenerationSnapshot(d,[]).sources.map(s=>s.id),['chosen']);
});

test('a completed reply clears only the submitted draft, never new typing',()=>{assert.equal(settledChatDraft('sent prompt','sent prompt'),'');assert.equal(settledChatDraft('next thought','sent prompt'),'next thought')});
test('generation and media counts include inline imported image/video paths without adopting unrelated library entries',()=>{const d=newDocument('Inline media');d.media=[{id:'image',kind:'image',title:'inline',relativePath:'assets/a&b.png',state:'unverified',sourceId:'s1'},{id:'unused',kind:'image',title:'private',relativePath:'assets/not-used.png',state:'unverified'}];d.sources=[{id:'s1',title:'Image source',relativePath:'sources/original.docx',capturedAt:'2026-10-27'},{id:'link',title:'Cited webpage',url:'https://example.org/cited',capturedAt:'2026-10-27'},{id:'private',title:'Unused',url:'https://example.org/private',capturedAt:'2026-10-27'}];d.sections[0].blocks=[{id:'inline',kind:'paragraph',html:'<p>Text <img src="assets/a&amp;b.png"><a href="https://example.org/cited">source</a></p>'}];assert.equal(mediaUseCount(d,'image'),1);const s=selectedGenerationSnapshot(d,[]);assert.deepEqual(s.media.map(m=>m.id),['image']);assert.deepEqual(s.sources.map(x=>x.id),['s1','link']);});
