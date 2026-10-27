import test from 'node:test';
import assert from 'node:assert/strict';
import { newDocument, reviseDocument, freezeSnapshot, assertDocument } from '../../packages/contracts/src/index.ts';

test('new documents are readable empty sections without inventing headings from text', () => {
  const doc = newDocument('未命名文档');
  assert.equal(doc.title, '未命名文档'); assert.equal(doc.version, 1);
  assert.equal(doc.sections.length, 1); assert.equal(doc.sections[0].blocks.length, 0);
  assert.doesNotThrow(() => assertDocument(doc));
});

test('generation snapshot is independent and deeply frozen while newer document revision changes', () => {
  const doc = newDocument('Snapshot');
  doc.sections[0].blocks.push({id:'p1',kind:'paragraph',html:'<p>Old text</p>'});
  const captured=freezeSnapshot(doc);
  const edited=reviseDocument(doc, draft => {draft.sections[0].blocks[0].html='<p>New text</p>';});
  assert.equal(edited.version,2); assert.equal(doc.version,1);
  assert.equal(captured.sections[0].blocks[0].html,'<p>Old text</p>');
  assert.throws(()=>{captured.sections[0].blocks[0].html='tampered';},TypeError);
});

test('removing one media use keeps the actual asset and other usage intact',()=>{
  const doc=newDocument('Repeated use');
  doc.media.push({id:'a1',kind:'image',title:'Synthetic',state:'verified',relativePath:'assets/image.png'});
  doc.sections[0].blocks.push({id:'m1',kind:'image',html:'<img src="assets/image.png" alt="Synthetic">',mediaId:'a1'},{id:'m2',kind:'image',html:'<img src="assets/image.png" alt="Synthetic">',mediaId:'a1'});
  const next=reviseDocument(doc,draft=>{draft.sections[0].blocks.splice(0,1);});
  assert.equal(next.media.length,1);assert.equal(next.sections[0].blocks[0].mediaId,'a1');assert.equal(doc.sections[0].blocks.length,2);
});

test('duplicate IDs and nonexistent asset/source references are rejected before jobs consume a snapshot',()=>{
  const doc=newDocument('Invalid');
  doc.sections[0].blocks.push({id:'x',kind:'paragraph',html:'<p>a</p>'},{id:'x',kind:'paragraph',html:'<p>b</p>'});
  assert.throws(()=>assertDocument(doc),/duplicate/i);
  doc.sections[0].blocks.pop();doc.sections[0].blocks[0].mediaId='missing';
  assert.throws(()=>assertDocument(doc),/media/i);
  delete doc.sections[0].blocks[0].mediaId;doc.sections[0].blocks[0].sourceId='missing';
  assert.throws(()=>assertDocument(doc),/source/i);
});
