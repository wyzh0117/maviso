import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,readdir,stat,cp} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {createHash} from 'node:crypto';import AdmZip from 'adm-zip';
import {importDocument,serializeHTML,serializeMarkdown,parseHTML,parseMarkdown} from '../../packages/document/src/index.ts';
import {assertDocument} from '../../packages/contracts/src/index.ts';
const fixture=(n:string)=>path.resolve('tests/fixtures/documents',n);const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
async function temp(t:any){const p=await mkdtemp(path.join(os.tmpdir(),'maviso-doc-test-'));t.after(()=>rm(p,{recursive:true,force:true}));return p;}
test('imports ORIGINAL complex DOCX with merged nested table, image and linked notes',async t=>{
 const out=await temp(t),before=await readFile(fixture('complex.docx'));const r=await importDocument(fixture('complex.docx'),out);assertDocument(r.snapshot);const html=serializeHTML(r.snapshot);
 assert.equal((html.match(/<table/g)||[]).length,2);assert.match(html,/colspan="3"/);assert.match(html,/rowspan="2"/);assert.match(html,/N00/);assert.match(html,/12345.67/);assert.match(html,/FOOTNOTE_SENTINEL/);assert.match(html,/href="#fn-/);assert.match(html,/ENDNOTE_SENTINEL/);
 assert.ok(r.issues.some(i=>i.code==='unsupported_equation'));assert.ok(r.coverage.tables>=2);assert.ok(r.coverage.images>=1);
 assert.equal(hash(await readFile(path.join(out,r.provenance.originalPath))),hash(before));assert.equal(hash(await readFile(fixture('complex.docx'))),hash(before));assert.equal((await stat(path.join(out,r.provenance.originalPath))).mode&0o222,0);
 const asset=r.snapshot.media.find(a=>a.kind==='image'&&a.relativePath);assert.ok(asset);assert.ok((await readFile(path.join(out,asset.relativePath!))).length>0);
 const moved=await temp(t);await cp(out,moved,{recursive:true});const reopened=parseHTML(html.replace(/ data-[\w-]+="[^"]*"/g,''));assert.match(serializeHTML(reopened),/N00/);assert.ok((await readFile(path.join(moved,asset.relativePath!))).length>0);
});
test('unknown markup remains an explicit source-linked review placeholder',async t=>{const out=await temp(t);const r=await importDocument(fixture('unknown.docx'),out);assert.ok(r.issues.some(i=>i.code==='unsupported_object'));assert.match(serializeHTML(r.snapshot),/待核对|未支持|无法编辑/);assert.ok(r.issues.every(i=>i.originalPath===r.provenance.originalPath));});
test('genuine binary DOC uses actual hardened converter and reports noneditable objects',async t=>{
 const out=await temp(t);const r=await importDocument(fixture('complex.doc'),out);assert.equal(r.provenance.detectedFormat,'doc');assert.match(r.provenance.converterVersion!,/LibreOffice/);assert.match(serializeHTML(r.snapshot),/N00/);assert.match(serializeHTML(r.snapshot),/rowspan="2"/);assert.ok(r.issues.some(i=>/legacy|embedded|image_format/.test(i.code)));assert.ok(r.provenance.sourcePreview);assert.match((await readFile(path.join(out,r.provenance.sourcePreview!))).subarray(0,8).toString(),/%PDF/);
});
test('DTD is rejected without publishing files',async t=>{
 const out=await temp(t);for(const [name,xml] of [['dtd.docx','<!DOCTYPE d [<!ENTITY x SYSTEM "file:///etc/passwd">]><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>']] as const){const z=new AdmZip(await readFile(fixture('complex.docx')));z.updateFile('word/document.xml',Buffer.from(xml));const f=path.join(out,name);await writeFile(f,z.toBuffer());await assert.rejects(importDocument(f,path.join(out,'result')),/DTD|DOCTYPE/i);}
 assert.deepEqual(await readdir(path.join(out,'result')),[]);
});
test('external relationship is never fetched and becomes a visible source review',async t=>{
 const out=await temp(t),z=new AdmZip(await readFile(fixture('complex.docx')));let rel=z.readAsText('word/_rels/document.xml.rels');rel=rel.replace(/Target="media\/image1.png"/,'Target="http://127.0.0.1:9/exfil" TargetMode="External"');z.updateFile('word/_rels/document.xml.rels',Buffer.from(rel));const f=path.join(out,'external.docx');await writeFile(f,z.toBuffer());const r=await importDocument(f,path.join(out,'result'));assert.ok(r.issues.some(i=>i.code==='external_relationship'));assert.doesNotMatch(serializeHTML(r.snapshot),/<img[^>]+src="http/);
});
test('cancelled import preserves source and cleans only its staging directory',async t=>{const out=await temp(t);await writeFile(path.join(out,'keep.txt'),'keep');const a=new AbortController();a.abort();await assert.rejects(importDocument(fixture('complex.docx'),out,{signal:a.signal}),/cancel|abort/i);assert.equal(await readFile(path.join(out,'keep.txt'),'utf8'),'keep');assert.deepEqual(await readdir(out),['keep.txt']);});
test('fake DOC and malformed CFB reject with descriptive errors',async t=>{const out=await temp(t);const f=path.join(out,'fake.doc');await writeFile(f,'not word');await assert.rejects(importDocument(f,path.join(out,'result')),/binary|format|DOC/i);const c=Buffer.from(await readFile(fixture('complex.doc')));c.writeUInt32LE(0xfffffff0,48);await writeFile(f,c);await assert.rejects(importDocument(f,path.join(out,'result')),/CFB|compound|sector/i);});
test('plain TXT and Markdown import work without a model or office process',async t=>{const out=await temp(t);for(const ext of ['txt','md','html']){const f=path.join(out,'source.'+ext);await writeFile(f,ext==='html'?'<h1>plain</h1><p>hello</p>':'# plain\n\nhello');const r=await importDocument(f,path.join(out,ext),{sofficePath:'/does/not/exist'});assert.match(serializeHTML(r.snapshot),/hello/);assert.equal(r.provenance.detectedFormat,ext);}});
for(const [extension,serialize] of [['html',serializeHTML],['md',serializeMarkdown]] as const){
 test(`saved standard ${extension} reopens its own title when filename differs`,async t=>{
  const root=await temp(t),file=path.join(root,'Disk label.'+extension);
  const saved=parseHTML('<h1>Body heading stays</h1><p>Body paragraph</p>','BUILD9-NARROW-NATIVE & 要点');
  await writeFile(file,serialize(saved));
  const {snapshot}=await importDocument(file,path.join(root,'reopened'));
  assert.equal(snapshot.title,saved.title);
  assert.deepEqual(snapshot.sections[0].blocks.map(block=>block.html),saved.sections[0].blocks.map(block=>block.html));
 });
}
test('plain HTML and Markdown keep the file-based import title and body heading',async t=>{
 const root=await temp(t);
 for(const [extension,text] of [['html','<title>External page name</title><h1>Body heading</h1><p>Body paragraph</p>'],['md','# Body heading\n\nBody paragraph']] as const){
  const file=path.join(root,'Disk label.'+extension);
  await writeFile(file,text);
  const {snapshot}=await importDocument(file,path.join(root,extension));
  assert.equal(snapshot.title,'Disk label');
  assert.match(snapshot.sections[0].blocks[0].html,/Body heading/);
 }
});
test('unspecified titles and nonstandard wrapper shapes keep their existing fallback',async()=>{
 assert.equal(parseHTML('<header data-maviso-title="true"><h1></h1></header><article><section data-maviso-section="title-test"><h2>正文</h2></section></article>','Disk label').title,'Disk label');
 assert.equal(parseHTML('<header data-maviso-title="true"><h1>External page name</h1></header><article><h1>Body heading</h1></article>','Disk label').title,'Disk label');
});
test('standard Markdown restores literal title punctuation and escaped entities',async t=>{
 const root=await temp(t);
 const punctuation=String.fromCharCode(92,96,42,95,91,93);
 const titles=['Status #','Notes ~~draft~~','Escaped '+punctuation+' < > & " \' &amp; &#39;'];
 for(const title of titles){
  const snapshot=parseHTML('<h1>Body heading</h1><p>Body paragraph</p>',title);
  const text=serializeMarkdown(snapshot),file=path.join(root,'Disk label.md');
  await writeFile(file,text);
  const reopened=await importDocument(file,path.join(root,'restored'));
  assert.equal(reopened.snapshot.title,title);
  assert.match(reopened.snapshot.sections[0].blocks[0].html,/Body heading/);
 }
 const noncanonical='# Plain &copy;\n\n<section data-maviso-section="authored"><h2>Body</h2>\n\nParagraph\n</section>';
 assert.equal(parseMarkdown(noncanonical,'Disk label').title,'Disk label');
});
test('zero-section standard title recovery requires document structure',()=>{
 const empty=parseHTML('<p>Example</p>','Archive #');
 empty.sections=[];
 assert.equal(parseHTML(serializeHTML(empty),'Disk label').title,'Archive #');
 assert.equal(parseMarkdown(serializeMarkdown(empty),'Disk label').title,'Disk label');
 const titleCopy=structuredClone(empty);
 titleCopy.sources=[{id:'provenance',title:'Fixture origin',capturedAt:'2026-11-19T00:00:00Z'}];
 const reopened=parseMarkdown(serializeMarkdown(titleCopy),'Disk label');
 assert.equal(reopened.title,'Archive #');
 assert.equal(reopened.sections[0].blocks.length,0);
 assert.equal(reopened.sources[0].title,'Fixture origin');
});
test('HTML import preserves an explicit body after omitted head tags',async t=>{
 const root=await temp(t),source=path.join(root,'material.html');
 await writeFile(source,'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Maviso QA 交付样例</title><body><h1>核对表</h1><p>合成资料</p><table><tr><td>123.40</td></tr></table></body></html>');
 const {snapshot}=await importDocument(source,path.join(root,'result'));
 const blocks=snapshot.sections.flatMap(section=>section.blocks);
 assert.deepEqual(blocks.map(block=>block.kind),['heading','paragraph','table']);
 assert.match(blocks[2].html,/<td>123\.40<\/td>/);
});
test('HTML import preserves implicit body content and still requires permission for local media',async t=>{
 const root=await temp(t),source=path.join(root,'material.html'),output=path.join(root,'result');
 const image=await readFile(path.resolve('tests/fixtures/generation/poster.png'));
 await writeFile(path.join(root,'poster.png'),image);
 const contents='<p>正文 <a href="https://example.com/reference">资料</a></p><img src="poster.png" alt="合成图">';
 for(const html of [
  `<!doctype html><html><head><title>Metadata title</title></head>${contents}</html>`,
  `<!doctype html><html><head><title>Metadata title</title><template><p>Hidden template</p></template>${contents}</html>`,
  `<head><title>Metadata title</title>${contents}`,
  `<!doctype html><html><meta charset="utf-8"><title>Metadata title</title>${contents}</html>`,
  `<!-- <html> is only an example in this comment -->${contents}`,
 ]){
  await writeFile(source,html);
  await assert.rejects(importDocument(source,output),{code:'resource_grant_required'});
  const {snapshot,provenance}=await importDocument(source,output,{resourceRoot:root});
  const blocks=snapshot.sections.flatMap(section=>section.blocks);
  assert.deepEqual(blocks.map(block=>block.kind),['paragraph','image']);
  assert.match(blocks[0].html,/<a href="https:\/\/example\.com\/reference">资料<\/a>/);
  assert.equal(blocks[0].sourceId,undefined);
  assert.doesNotMatch(blocks.map(block=>block.html).join(''),/Metadata title|Hidden template|an example in this comment/);
  assert.deepEqual(await readFile(path.join(output,snapshot.media[0].relativePath!)),image);
  assert.equal(await readFile(path.join(output,provenance.originalPath),'utf8'),html);
 }
});
test('HTML anchors stay inline without fetches or source promotion and disclose unavailable local links',async t=>{
 const out=await temp(t),f=path.join(out,'linked.html');
 await writeFile(f,'<p>Before <a href="https://example.com/article">external</a> between <a href="related.html">local</a> after</p>');
 const r=await importDocument(f,path.join(out,'result'));const block=r.snapshot.sections[0].blocks[0];
 assert.equal(r.snapshot.sources.filter(s=>s.relativePath!=='sources/'+r.provenance.inputSha256+'.html').length,0);
 assert.equal(block.sourceId,undefined);assert.equal(r.issues.length,1);assert.equal(r.issues[0].code,'local_link_not_copied');assert.equal(r.issues[0].blockId,block.id);
 assert.match(block.html,/Before <a href="https:\/\/example\.com\/article">external<\/a> between <a href="related\.html">local<\/a> after/);
 assert.match(serializeHTML(r.snapshot),/Before <a href="https:\/\/example\.com\/article">external<\/a> between <a href="related\.html">local<\/a> after/);
});
test('relocated HTML and Markdown reopen shared media, without making exported figures editable captions',async t=>{
 const source=await temp(t),moved=await temp(t),output=await temp(t);
 const image=await readFile(path.resolve('tests/fixtures/generation/poster.png'));
 const sourceBytes=Buffer.from('Preserved source file.');
 const doc=parseHTML('<p>Editable body</p>');
 const sourceID='image-source',mediaID='shared-image';
 doc.originals.push({relativePath:'source.txt',format:'txt',sha256:hash(sourceBytes)});
 doc.sources.push({id:sourceID,title:'Picture origin',relativePath:'source.txt',capturedAt:'2026-11-18T00:00:00Z'});
 doc.media.push({id:mediaID,kind:'image',title:'Poster',relativePath:'poster.png',sourceId:sourceID,state:'unverified'});
 const caption='<p>Authored caption</p><figure><figcaption>Authored figure</figcaption></figure>';
 doc.sections[0].blocks.push({id:'with-caption',kind:'image',html:caption,mediaId:mediaID,sourceId:sourceID});
 doc.sections.push({id:'second',title:'Second section',blocks:[{id:'without-caption',kind:'image',html:'',mediaId:mediaID}]});
 await writeFile(path.join(source,'poster.png'),image);
 await writeFile(path.join(source,'source.txt'),sourceBytes);
 for(const [ext,serialize] of [['html',serializeHTML],['md',serializeMarkdown]] as const){
  const filename='document.'+ext;
  await writeFile(path.join(source,filename),serialize(doc));
  await cp(source,moved,{recursive:true});
  const input=path.join(moved,filename),dest=path.join(output,ext);
  await assert.rejects(importDocument(input,dest),{code:'resource_grant_required'});
  const {snapshot}=await importDocument(input,dest,{resourceRoot:moved});
  assert.equal(snapshot.media.length,1);
  const asset=snapshot.media[0],first=snapshot.sections[0].blocks[1],second=snapshot.sections[1].blocks[0];
  assert.equal(first.mediaId,asset.id);
  assert.equal(second.mediaId,asset.id);
  assert.equal(first.sourceId,snapshot.sources.find(s=>s.title==='Picture origin')?.id);
  assert.equal(first.html,caption);
  assert.equal(second.html,'');
  assert.deepEqual(await readFile(path.join(dest,asset.relativePath!)),image);
  const original=snapshot.originals.find(o=>o.format==='txt')!;
  assert.deepEqual(await readFile(path.join(dest,original.relativePath)),sourceBytes);
  const exported=serializeHTML(snapshot);
  assert.equal((exported.match(/data-media-rendered=/g)??[]).length,2);
  assert.equal((exported.match(/<img /g)??[]).length,2);
  assert.equal(parseHTML(exported).sections[0].blocks[1].html,caption);
 }
 const olderCopy=parseHTML(serializeHTML(doc).replace(/<footer\b[\s\S]*?<\/footer>/,''));
 assert.equal(olderCopy.sections[0].blocks[1].mediaId,undefined);
 assert.match(olderCopy.sections[0].blocks[1].html,/<img src="poster\.png"/);
 const edited=serializeHTML(doc)
  .replace('Poster — 图像尚未验证 <a href="poster.png">','Edited figure caption <a href="poster.png">')
  .replace(/(<figure\b(?=[^>]*data-media-rendered="shared-image")(?=[^>]*data-media-id="shared-image")[^>]*>)[\s\S]*?<\/figure>/,
   '$1<figcaption>Edited figure without links</figcaption></figure>');
 const editedDoc=parseHTML(edited);
 assert.match(editedDoc.sections[0].blocks[1].html,/Edited figure caption <a href="poster\.png">/);
 assert.match(editedDoc.sections[1].blocks[0].html,/Edited figure without links/);
 assert.match(serializeHTML(editedDoc),/Edited figure caption <a href="poster\.png">/);
 assert.match(serializeMarkdown(editedDoc),/Edited figure without links/);
});
test('Word external hyperlink stays at its original inline position without source promotion or warning',async t=>{
 const out=await temp(t),z=new AdmZip(await readFile(fixture('complex.docx')));
 const document='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:t>Before </w:t></w:r><w:hyperlink r:id="rIdExternalLink"><w:r><w:t>linked phrase</w:t></w:r></w:hyperlink><w:r><w:t> after</w:t></w:r></w:p><w:p/><w:sectPr/></w:body></w:document>';
 z.updateFile('word/document.xml',Buffer.from(document));
 z.updateFile('word/_rels/document.xml.rels',Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdExternalLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/article" TargetMode="External"/></Relationships>'));
 const f=path.join(out,'linked.docx');await writeFile(f,z.toBuffer());const r=await importDocument(f,path.join(out,'result'));
 const block=r.snapshot.sections[0].blocks[0];assert.equal(block.sourceId,undefined);assert.equal(r.snapshot.sections[0].blocks.length,2);
 assert.match(block.html,/Before <a href="https:\/\/example\.com\/article">linked phrase<\/a> after/);
 assert.equal(r.snapshot.sources.filter(s=>s.relativePath!==r.provenance.originalPath).length,0);
 assert.doesNotMatch(JSON.stringify(r.issues),/example\.com\/article/);
 assert.match(serializeHTML(r.snapshot),/Before <a href="https:\/\/example\.com\/article">linked phrase<\/a> after/);
 assert.match(r.snapshot.sections[0].blocks[1].html,/<p><br\s*\/?><\/p>/);assert.equal(r.snapshot.sections[0].blocks[1].sourceId,undefined);
});
test('missing footnote body is a visible review placeholder with a working note target',async t=>{const out=await temp(t),z=new AdmZip(await readFile(fixture('complex.docx')));z.deleteFile('word/footnotes.xml');const f=path.join(out,'missing-note.docx');await writeFile(f,z.toBuffer());const r=await importDocument(f,path.join(out,'result'));assert.ok(r.issues.some(i=>i.code==='missing_note'));assert.match(serializeHTML(r.snapshot),/id="fn-2"/);});
test('unknown WordprocessingML content element cannot silently vanish',async t=>{const out=await temp(t),z=new AdmZip(await readFile(fixture('complex.docx')));z.updateFile('word/document.xml',Buffer.from(z.readAsText('word/document.xml').replace('<w:body>','<w:body><w:altChunk r:id="missingChunk"/>')));const f=path.join(out,'unknown-word.docx');await writeFile(f,z.toBuffer());const r=await importDocument(f,path.join(out,'result'));assert.ok(r.issues.some(i=>i.code==='unsupported_object'&&i.message.includes('altChunk')));});
test('DOCX link relations cannot escape the archive even with encoded traversal',async t=>{const out=await temp(t),z=new AdmZip(await readFile(fixture('complex.docx')));z.updateFile('word/_rels/document.xml.rels',Buffer.from(z.readAsText('word/_rels/document.xml.rels').replace('Target="media/image1.png"','Target="%2e%2e/%2e%2e/secret"')));const f=path.join(out,'escape.docx');await writeFile(f,z.toBuffer());await assert.rejects(importDocument(f,path.join(out,'result')),/escapes/);});
test('document-level original records survive import without artificial per-block provenance',async t=>{const out=await temp(t);const r=await importDocument(fixture('complex.docx'),out);const source=r.snapshot.sources.find(s=>s.relativePath===r.provenance.originalPath)!;assert.ok(source);assert.ok(r.snapshot.originals.some(o=>o.relativePath===r.provenance.originalPath));assert.ok(source.capturedAt);assert.ok(r.snapshot.sections.flatMap(s=>s.blocks).every(b=>b.sourceId===undefined));assert.ok(r.snapshot.media.every(m=>m.sourceId===undefined));});
test('repeated binary DOC imports tolerate regenerated PDF metadata',async t=>{const out=await temp(t);const first=await importDocument(fixture('complex.doc'),out);await new Promise(r=>setTimeout(r,1100));const second=await importDocument(fixture('complex.doc'),out);assert.equal(first.provenance.originalPath,second.provenance.originalPath);assert.ok(second.provenance.sourcePreview);});
test('legacy OOXML horizontal merges retain a real colspan and all cell content',async t=>{const out=await temp(t),z=new AdmZip(await readFile(fixture('complex.docx')));z.updateFile('word/document.xml',Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:tcPr><w:hMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>H_START</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:hMerge/></w:tcPr><w:p><w:r><w:t>H_CONTINUE</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>H_THIRD</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>'));const f=path.join(out,'horizontal.docx');await writeFile(f,z.toBuffer());const r=await importDocument(f,path.join(out,'result'));const html=serializeHTML(r.snapshot);assert.match(html,/colspan="2"/);assert.match(html,/H_START/);assert.match(html,/H_CONTINUE/);assert.match(html,/H_THIRD/);});
test('exported HTML folder reopened into a new folder preserves original DOC bytes, notes and source links',async t=>{const initial=await temp(t),moved=await temp(t),out=await temp(t);const first=await importDocument(fixture('complex.doc'),initial);await writeFile(path.join(initial,'arranged.html'),serializeHTML(first.snapshot));await cp(initial,moved,{recursive:true});const reopened=await importDocument(path.join(moved,'arranged.html'),out,{sofficePath:'/must/not/execute',resourceRoot:moved});const original=reopened.snapshot.originals.find(o=>o.format==='doc');assert.ok(original,'earlier DOC original must survive HTML reimport');assert.ok(reopened.snapshot.originals.some(o=>o.format==='html'));assert.deepEqual(await readFile(path.join(out,original.relativePath)),await readFile(fixture('complex.doc')));assert.match(serializeHTML(reopened.snapshot),/FOOTNOTE_SENTINEL/);assert.ok(reopened.snapshot.sources.some(s=>s.relativePath===original.relativePath));for(const source of reopened.snapshot.sources.filter(s=>s.relativePath))assert.ok((await stat(path.join(out,source.relativePath!))).isFile());});
test('HTML reimport retains original DOCX and copied linked source HTML without following its links',async t=>{const source=await temp(t),out=await temp(t);const original=await readFile(fixture('complex.docx'));await writeFile(path.join(source,'original.docx'),original);await writeFile(path.join(source,'quoted.html'),'<p>Saved quote</p><img src="http://127.0.0.1:9/must-not-fetch">');const d=parseHTML('<p>Body</p>');d.originals=[{relativePath:'original.docx',sha256:hash(original),format:'docx'}];d.sources=[{id:'saved',title:'Saved source',relativePath:'quoted.html',url:'https://example.com/source',capturedAt:'2026-10-27',excerpt:'Quoted excerpt'}];await writeFile(path.join(source,'saved.md'),(await import('../../packages/document/src/index.ts')).serializeMarkdown(d));const result=await importDocument(path.join(source,'saved.md'),out,{resourceRoot:source});assert.ok(result.snapshot.originals.some(o=>o.format==='docx'));const quoted=result.snapshot.sources.find(s=>s.title==='Saved source')!;assert.equal(quoted.url,'https://example.com/source');assert.equal(quoted.excerpt,'Quoted excerpt');assert.match(await readFile(path.join(out,quoted.relativePath!),'utf8'),/must-not-fetch/);});
test('HTML originals cannot use symlinks outside the folder or silently accept changed original hashes',async t=>{const source=await temp(t),out=await temp(t),outside=await temp(t);const original=await readFile(fixture('complex.docx'));await writeFile(path.join(outside,'original.docx'),original);await (await import('node:fs/promises')).symlink(path.join(outside,'original.docx'),path.join(source,'original.docx'));const d=parseHTML('<p>Body</p>');d.originals=[{relativePath:'original.docx',sha256:hash(original),format:'docx'}];await writeFile(path.join(source,'saved.html'),serializeHTML(d));await assert.rejects(importDocument(path.join(source,'saved.html'),out,{resourceRoot:source}),/original|folder|source/i);await rm(path.join(source,'original.docx'));await writeFile(path.join(source,'original.docx'),Buffer.from('changed'));await assert.rejects(importDocument(path.join(source,'saved.html'),out,{resourceRoot:source}),/hash|original/i);});


test('ordinary relative links are explicitly disclosed without reading an unselected sibling file',async t=>{
 const {realpath}=await import('node:fs/promises');const {tmpdir}=await import('node:os');
 const dir=await realpath(await mkdtemp(path.join(tmpdir(),'maviso-relative-link-')));t.after(()=>rm(dir,{recursive:true,force:true}));
 await writeFile(path.join(dir,'private.txt'),'SYNTHETIC_PRIVATE_LINK_CONTENT');await writeFile(path.join(dir,'index.html'),'<p>Read <a href="private.txt">the related file</a>.</p>');
 const imported=await importDocument(path.join(dir,'index.html'),path.join(dir,'output'));
 const issue=imported.issues.find(i=>i.code==='local_link_not_copied');assert.ok(issue,'a retained but unavailable link cannot look silently portable');
 assert.ok(imported.snapshot.sections.some(s=>s.blocks.some(b=>b.id===issue.blockId)));assert.match(issue.message,/private\.txt/);
 assert.equal(JSON.stringify(imported.snapshot).includes('SYNTHETIC_PRIVATE_LINK_CONTENT'),false);assert.match(imported.snapshot.sections[0].blocks[0].html,/href="private\.txt"/);
});
