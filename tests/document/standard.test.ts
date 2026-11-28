import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML, serializeHTML, parseMarkdown, serializeMarkdown, sanitizeContentHTML, documentAssetPaths } from '../../packages/document/src/index.ts';
import { assertDocument } from '../../packages/contracts/src/index.ts';
const rich='<h1>标题</h1><h2>章一</h2><table><tr><td colspan="2" rowspan="2"><p>12.50</p><img src="assets/a.png" alt="cell"><table><tr><td>nested</td></tr></table></td></tr><tr></tr></table><p>Note <a href="#note-1">1</a></p><aside id="note-1"><p>source <a href="#ref-1">↩</a></p></aside>';
test('standard HTML retains nested merged cells and note links without private JSON',()=>{
 const doc=parseHTML(rich,'报告');assertDocument(doc);const html=serializeHTML(doc);
 assert.match(html,/colspan="2"/);assert.match(html,/rowspan="2"/);assert.match(html,/assets\/a.png/);assert.match(html,/#note-1/);assert.doesNotMatch(html,/<script|application\/json/);
 const clean=html.replace(/ data-[\w-]+="[^"]*"/g,'');const reopened=parseHTML(clean);const again=serializeHTML(reopened);
 assert.equal((again.match(/<table/g)||[]).length,2);assert.match(again,/nested/);assert.match(again,/note-1/);assert.equal(reopened.title,'报告');
});
test('ordinary HTML hyperlinks stay inline without being promoted into source records',()=>{
 const doc=parseHTML('<p>Before <a href="https://example.com/article">external link</a> between <a href="related.html">local link</a> after</p>');
 assert.equal(doc.sources.length,0);
 assert.equal(doc.sections[0].blocks[0].sourceId,undefined);
 assert.match(doc.sections[0].blocks[0].html,/Before <a href="https:\/\/example\.com\/article">external link<\/a> between <a href="related\.html">local link<\/a> after/);
 assert.match(serializeHTML(doc),/Before <a href="https:\/\/example\.com\/article">external link<\/a> between <a href="related\.html">local link<\/a> after/);
});
test('blank or metadata-only HTML stays blank without exposing head template content',()=>{
 const blank=parseHTML('');
 const metadata=parseHTML('<!doctype html><html><head>\n<title>Document title</title><meta charset="utf-8"><template><p>Head template</p></template>\n</html>');
 assert.equal(metadata.title,'Document title');
 assert.deepEqual(blank.sections[0].blocks,[]);
 assert.deepEqual(metadata.sections[0].blocks,[]);
});
test('sanitizer removes executable schemes, active content, external media and file paths',()=>{
 const html=sanitizeContentHTML('<p onclick="evil()">ok<script>evil()</script></p><iframe src="https://x"></iframe><img src="file:///etc/passwd"><img src="https://evil/a"><img src="../secret"><a href="javascript:evil()">bad</a><a href="https://example.com">link</a><video src="assets/movie.mp4" controls></video>');
 assert.doesNotMatch(html,/onclick|script|iframe|file:|evil\/a|\.\.\/|javascript:/);assert.match(html,/https:\/\/example.com/);assert.match(html,/assets\/movie.mp4/);
});
test('nested media sources and video posters are discovered as portable local assets',()=>{
 const doc=parseHTML('<video controls poster="assets/poster.png"><source src="assets/clip%20one.mp4?download=1#t=2" type="video/mp4"></video><audio controls><source src="assets/sound.mp3" type="audio/mpeg"></audio>');
 assert.deepEqual(doc.media.map(media=>[media.kind,media.relativePath]),[
  ['video','assets/clip one.mp4'],['audio','assets/sound.mp3'],['image','assets/poster.png']
 ]);
 assert.deepEqual(documentAssetPaths(doc).sort(),['assets/clip one.mp4','assets/poster.png','assets/sound.mp3']);
 const output=serializeHTML(doc);
 assert.doesNotMatch(output,/<video|<audio/);assert.match(output,/href="assets\/clip one\.mp4"/);assert.match(output,/href="assets\/sound\.mp3"/);
});
test('parser-discovered unverified media and every player in a block fail closed',()=>{
 const doc=parseHTML('<div><video controls><source src="assets/one%20clip.mp4?download=1#t=2"></video><video src="assets/two.mp4"></video><audio><source src="assets/sound.mp3"></audio></div>');
 assert.equal(doc.sections[0].blocks[0].mediaId,undefined);
 const output=serializeHTML(doc);
 assert.doesNotMatch(output,/<video|<audio|<source/);
 assert.match(output,/href="assets\/one clip\.mp4"/);assert.match(output,/href="assets\/two\.mp4"/);assert.match(output,/href="assets\/sound\.mp3"/);
 assert.doesNotMatch(serializeMarkdown(doc),/<video|<audio|<source/);
});
test('a same-path media footer of the wrong kind cannot expose an unverified player',()=>{
 const doc=parseHTML('<video controls src="assets/clip.mp4"></video><footer data-maviso-metadata><h2>来源与原文件</h2><ul><li data-media-record="true" data-media-id="web" data-media-kind="web" data-media-state="unverified"><span data-media-title="true">Wrong kind</span><a data-media-local="true" href="assets/clip.mp4">本地资源</a></li></ul></footer>');
 assert.ok(doc.media.some(media=>media.kind==='video'&&media.relativePath==='assets/clip.mp4'));
 assert.doesNotMatch(serializeHTML(doc),/<video/);
});
test('a wrong-kind same-path footer record does not hide or duplicate the body image',()=>{
 const doc=parseHTML('<img src="assets/cover.png" alt="Cover"><footer data-maviso-metadata><h2>来源与原文件</h2><ul><li data-media-record="true" data-media-id="wrong" data-media-kind="video" data-media-state="unverified"><span data-media-title="true">Wrong kind</span><a data-media-local="true" href="assets/cover.png">本地资源</a></li></ul></footer>');
 const images=doc.media.filter(media=>media.kind==='image'&&media.relativePath==='assets/cover.png');
 assert.equal(images.length,1);assert.ok(doc.media.some(media=>media.kind==='video'&&media.relativePath==='assets/cover.png'));
});
test('encoded legacy footer and body references produce one normalized media record',()=>{
 const reference='assets/clip%20one.mp4?download=1#t=2';
 const doc=parseHTML(`<video><source src="${reference}"></video><footer data-maviso-metadata><h2>来源与原文件</h2><ul><li data-media-record="true" data-media-id="clip" data-media-kind="video" data-media-state="unverified"><span data-media-title="true">Clip</span><a data-media-local="true" href="${reference}">本地资源</a></li></ul></footer>`);
 assert.equal(doc.media.length,1);assert.equal(doc.media[0].relativePath,'assets/clip one.mp4');assert.doesNotMatch(serializeHTML(doc),/<video/);
});
test('an unverified nested source cannot survive as a playable video player',()=>{
 const doc=parseHTML('<p>Intro</p>');doc.media=[{id:'partial',kind:'video',title:'Partial clip',relativePath:'assets/partial.mp4',state:'downloading'}];
 doc.sections[0].blocks.push({id:'partial-block',kind:'video',mediaId:'partial',html:'<video controls><source src="assets/partial.mp4" type="video/mp4"></video>'});
 for(const output of [serializeHTML(doc),serializeMarkdown(doc)]){
  assert.doesNotMatch(output,/<video/);assert.match(output,/href="assets\/partial\.mp4"/);assert.match(output,/尚未验证或未完成|不代表完整/);
 }
});
test('Markdown roundtrip retains complex tables as standard HTML and plain text',()=>{
 const doc=parseMarkdown('# Notes\n\nHello **world**\n\n'+rich);const md=serializeMarkdown(doc);
 assert.match(md,/world/);assert.match(md,/<table/);assert.match(md,/colspan="2"/);assert.match(serializeHTML(parseMarkdown(md)),/nested/);
});
test('HTML save/reopen keeps source linkage and review issues without footer growth',()=>{let doc=parseHTML('<p>Adopted content</p>','Review');doc.sources=[{id:'source-1',title:'Original source',relativePath:'sources/original.docx',capturedAt:'2026-10-27T00:00:00Z',locator:'word/document.xml'}];doc.sections[0].blocks[0].sourceId='source-1';doc.originals=[{relativePath:'sources/original.docx',sha256:'abc',format:'docx'}];doc.issues=[{code:'unsupported_equation',severity:'review',message:'Equation requires review',originalPath:'sources/original.docx',sourceLocator:'word/document.xml/p[2]'}];for(let i=0;i<3;i++)doc=parseHTML(serializeHTML(doc));assert.equal(doc.sections.flatMap(s=>s.blocks).length,1);assert.equal(doc.sources.length,1);assert.equal(doc.originals.length,1);assert.equal(doc.issues[0]?.code,'unsupported_equation');assert.equal(doc.sections[0].blocks[0].sourceId,doc.sources[0].id);assert.match(serializeHTML(doc),/Equation requires review/);});
test('serializer refuses unsafe original and issue links even in externally supplied snapshots',()=>{const d=parseHTML('<p>safe</p>');d.originals=[{relativePath:'javascript:alert(1)',sha256:'a',format:'doc'}];d.issues=[{code:'x',severity:'review',message:'unsafe',originalPath:'javascript:alert(1)'}];assert.doesNotMatch(serializeHTML(d),/href="javascript:/);assert.doesNotMatch(serializeMarkdown(d),/href="javascript:/);});
test('Markdown save/reopen does not accumulate generated titles or source footers',()=>{let d=parseHTML('<p>Only paragraph</p>','A *literal* title');d.sources=[{id:'s',title:'Original',url:'https://example.com/a',capturedAt:'2026-10-27T00:00:00Z'}];d.sections[0].blocks[0].sourceId='s';for(let i=0;i<3;i++)d=parseMarkdown(serializeMarkdown(d));assert.equal(d.title,'A *literal* title');assert.equal(d.sections.flatMap(s=>s.blocks).length,1);assert.equal(d.sources.length,1);assert.equal(d.sections[0].blocks[0].sourceId,d.sources[0].id);});
test('mediaId-only blocks materialize portable media while incomplete video stays an explicit fallback',()=>{const d=parseHTML('<p>Body</p>');d.media=[{id:'image',kind:'image',title:'Image title',relativePath:'assets/image.png',state:'unverified'},{id:'video',kind:'video',title:'Partial video',relativePath:'assets/partial.mp4',posterPath:'assets/poster.png',url:'https://example.com/watch',state:'downloading'},{id:'audio',kind:'audio',title:'Audio title',relativePath:'assets/audio.mp3',state:'verified',verification:{checkedAt:'2026-10-27',toolVersions:{ffmpeg:'test'},sha256:'a',decoded:true,reasons:[]}}];d.sections[0].blocks.push(...d.media.map(m=>({id:'block-'+m.id,kind:m.kind==='image'?'image' as const:m.kind==='video'?'video' as const:'audio' as const,html:`<p>${m.title}</p>`,mediaId:m.id})));for(const output of [serializeHTML(d),serializeMarkdown(d)]){assert.match(output,/<img[^>]+src="assets\/image.png"/);assert.match(output,/<audio[^>]+src="assets\/audio.mp3"/);assert.doesNotMatch(output,/<video[^>]+src="assets\/partial.mp4"/);assert.match(output,/href="assets\/partial.mp4"/);assert.match(output,/尚未验证|未完成|不代表完整/);assert.match(output,/https:\/\/example.com\/watch/);}});
test('unused collected media library survives standard reopen without becoming adopted blocks',()=>{let d=parseHTML('<p>Only adopted paragraph</p>');d.media=[{id:'unused',kind:'video',title:'Collected not adopted',relativePath:'assets/pending.mp4',posterPath:'assets/cover.png',url:'https://example.com/library',state:'failed',error:'download incomplete'},{id:'online',kind:'web',title:'Web card',url:'https://example.com/web',state:'link_only'}];for(let i=0;i<3;i++)d=parseHTML(serializeHTML(d));assert.equal(d.sections.flatMap(s=>s.blocks).length,1);assert.equal(d.media.length,2);assert.equal(d.media.find(m=>m.title==='Collected not adopted')?.state,'failed');assert.equal(d.media.find(m=>m.title==='Collected not adopted')?.posterPath,'assets/cover.png');assert.ok(d.sections[0].blocks.every(b=>!b.mediaId));assert.match(serializeMarkdown(d),/assets\/pending.mp4/);});
test('HTML roundtrip only restores media from the media library list',()=>{
 const doc=parseHTML('<p>Amount 123.40</p><img src="assets/picked.png" alt="Embedded image">');
 const originalPath='sources/original.html';
 doc.originals=[{relativePath:originalPath,sha256:'a'.repeat(64),format:'html'}];
 doc.sources=[
  {id:'original',title:'Original source',relativePath:originalPath,capturedAt:'2026-10-27T00:00:00Z'},
  {id:'picked',title:'Image source',relativePath:'assets/picked.png',capturedAt:'2026-10-27T00:00:00Z'},
 ];
 doc.issues=[{code:'review',severity:'review',message:'Check the original',originalPath}];
 doc.media.push({id:'media-picked',kind:'image',title:'Picked image',relativePath:'assets/picked.png',state:'unverified',sourceId:'picked'});
 doc.sections[0].blocks.push({id:'image-block',kind:'image',html:'<p>Picked image</p>',mediaId:'media-picked'});
 const html=serializeHTML(doc);
 const plain=html.replace(/ data-[\w-]+="[^"]*"/g,'');
 for(const [variant,input] of [['canonical',html],['without data attributes',plain]]){
  const reopened=parseHTML(input);
  assert.deepEqual(reopened.media.map(({title,relativePath})=>[title,relativePath]),[
   ['Embedded image','assets/picked.png'],['Picked image','assets/picked.png'],
  ],variant);
  assert.match(serializeHTML(reopened),/123\.40/);
 }
});
test('adopted media IDs reconnect on reopen without duplicated materialized media',()=>{let d=parseHTML('<p>intro</p>');d.media=[{id:'img',kind:'image',title:'Picked',relativePath:'assets/picked.png',state:'unverified'}];d.sections[0].blocks.push({id:'picked-block',kind:'image',html:'<p>Picked</p>',mediaId:'img'});for(let i=0;i<3;i++)d=parseHTML(serializeHTML(d));const b=d.sections[0].blocks.find(b=>b.mediaId)!;assert.ok(b);assert.equal(b.mediaId,d.media[0].id);assert.equal((serializeHTML(d).match(/<img/g)||[]).length,1);assert.equal(d.sections[0].blocks.length,2);});
test('saved verified media reopens without carrying either player or fallback into the caption',()=>{
 const doc=parseHTML('<p>Intro</p>');
 doc.media.push({id:'clip',kind:'video',title:'Clip',relativePath:'assets/clip.mp4',state:'verified'});
 doc.sections[0].blocks.push({id:'clip-block',kind:'video',mediaId:'clip',html:'<p>Caption</p>'});
 for(const decoded of [false,true]){
  doc.media[0].verification={checkedAt:'2026-11-18',toolVersions:{ffmpeg:'test'},sha256:'a',decoded,reasons:[]};
  const html=serializeHTML(doc);
  assert.equal(html.includes('<video '),decoded);
  const reopened=parseHTML(html);
  assert.equal(reopened.media[0].state,'unverified');
  assert.equal(reopened.sections[0].blocks[1].html,'<p>Caption</p>');
 }
});
test('quoted excerpts and before/after context survive as readable ordinary HTML, including sources without URLs',()=>{let d=parseHTML('<blockquote>Quoted text</blockquote>');d.sources=[{id:'quoted',title:'Page quote',url:'https://example.com/page',capturedAt:'2026-10-27',excerpt:'A <quoted> line\nsecond line',contextBefore:'Before & context',contextAfter:'After context',locator:'paragraph 4'},{id:'offline',title:'Offline quote',capturedAt:'2026-10-27',excerpt:'No URL excerpt'}];d.sections[0].blocks[0].sourceId='quoted';for(let i=0;i<2;i++)d=parseMarkdown(serializeMarkdown(d));assert.equal(d.sources.length,2);assert.equal(d.sources[0].excerpt,'A <quoted> line\nsecond line');assert.equal(d.sources[0].contextBefore,'Before & context');assert.equal(d.sources[0].contextAfter,'After context');assert.equal(d.sources[1].excerpt,'No URL excerpt');const plain=serializeHTML(d).replace(/ data-[\w-]+="[^"]*"/g,'');assert.match(plain,/A &lt;quoted&gt; line/);assert.match(plain,/Before &amp; context/);assert.doesNotMatch(plain,/application\/json/);});
test('source records preserve cached local path plus original URL and distinct quotes from one page',()=>{let d=parseHTML('<p>Body</p>');d.sources=[{id:'one',title:'First quote',relativePath:'sources/page.html',url:'https://example.com/page',capturedAt:'2026-10-27',excerpt:'First excerpt'},{id:'two',title:'Second quote',url:'https://example.com/page',capturedAt:'2026-10-27',excerpt:'Second excerpt'}];d=parseHTML(serializeHTML(d));assert.equal(d.sources.length,2);assert.equal(d.sources[0].relativePath,'sources/page.html');assert.equal(d.sources[0].url,'https://example.com/page');assert.equal(d.sources[1].excerpt,'Second excerpt');});
test('editable HTML cannot resurrect verified video and metadata removal keeps library links outside body',()=>{let d=parseHTML('<p>Body only</p>');d.media=[{id:'video',kind:'video',title:'Saved video',relativePath:'assets/full.mp4',url:'https://example.com/v',state:'verified',verification:{checkedAt:'2026-10-27',toolVersions:{ffmpeg:'test'},sha256:'a',decoded:true,fragmentsComplete:true,reasons:[]}}];const html=serializeHTML(d);const reopened=parseHTML(html);assert.equal(reopened.media[0].state,'unverified');assert.equal(reopened.media[0].verification,undefined);const stripped=parseHTML(html.replace(/ data-[\w-]+="[^"]*"/g,''));assert.ok(stripped.sections.flatMap(s=>s.blocks).every(b=>!b.html.includes('Saved video')));assert.match(serializeHTML(stripped),/assets\/full.mp4/);});
test('Markdown quote provenance retains literal formatting characters across blank lines',()=>{const d=parseHTML('<p>Body</p>');d.sources=[{id:'quote-blank',title:'Quote',capturedAt:'2026-10-27',excerpt:'first\n\n**literal asterisks** <not markup>',contextBefore:'before\n\n_under_score_',contextAfter:'after\r\n\r\n# not heading'}];const reopened=parseMarkdown(serializeMarkdown(d));assert.equal(reopened.sources[0].excerpt,d.sources[0].excerpt);assert.equal(reopened.sources[0].contextBefore,d.sources[0].contextBefore);assert.equal(reopened.sources[0].contextAfter,d.sources[0].contextAfter);});

test('Markdown serialization uses readable syntax while preserving section boundaries',()=>{
 const doc=parseHTML('<h1>Smoke Test Markdown</h1><p>Paragraph with <strong>bold</strong>, <em>emphasis</em>, and <a href="https://example.test/ref" title="reference">a link</a>.</p><ol><li>First ordered</li><li>Second ordered</li></ol><ul><li>First bullet</li><li>Second bullet</li></ul><pre><code>const answer = 42;\n</code></pre><table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>A</td><td>1</td></tr></tbody></table>','edit-sample');
 const md=serializeMarkdown(doc);
 assert.match(md,/<section data-maviso-section=/);const content=md.slice(md.indexOf('</h2>')+5,md.indexOf('</section>'));assert.doesNotMatch(content,/<(?:p|ol|ul|pre|table)\b/);assert.doesNotMatch(md,/<footer data-maviso-metadata=/);
 assert.match(md,/^# Smoke Test Markdown$/m);assert.match(md,/\*\*bold\*\*/);assert.match(md,/\*emphasis\*/);assert.match(md,/\[a link\]\(https:\/\/example\.test\/ref "reference"\)/);
 assert.match(md,/^1\. First ordered$/m);assert.match(md,/^- First bullet$/m);assert.match(md,/```[\s\S]*const answer = 42;[\s\S]*```/);
 assert.match(md,/^\| Name \| Value \|$/m);assert.match(md,/^\| --- \| --- \|$/m);assert.match(md,/^\| A \| 1 \|$/m);
 const reopened=parseMarkdown(md);assert.equal(reopened.title,'edit-sample');assert.equal(reopened.sections.length,1);assert.equal(reopened.sections[0].title,'正文');
 assert.ok(reopened.sections[0].blocks.some(block=>block.kind==='heading'&&block.html.includes('Smoke Test Markdown')));
 assert.ok(reopened.sections[0].blocks.some(block=>block.kind==='list'&&block.html.includes('First ordered')));
 assert.ok(reopened.sections[0].blocks.some(block=>block.kind==='list'&&block.html.includes('First bullet')));
 assert.ok(reopened.sections[0].blocks.some(block=>block.html.includes('<pre><code>const answer = 42;')));
 assert.ok(reopened.sections[0].blocks.some(block=>block.kind==='table'&&block.html.includes('<td>A</td>')));
});
test('Markdown serialization keeps meaningful source metadata and attributed raw HTML roundtrippable',()=>{
 const doc=parseHTML('<aside id="callout" title="Keep this"><p>Purposeful <strong>HTML</strong> note.</p><a href="#target" title="jump">Jump</a></aside>','Annotated');
 doc.originals=[{relativePath:'sources/original.md',sha256:'a'.repeat(64),format:'md'}];doc.sources=[{id:'source-1',title:'Reference',url:'https://example.test/source',capturedAt:'2026-11-01T00:00:00Z'}];
 const md=serializeMarkdown(doc);assert.match(md,/<aside id="callout" title="Keep this">/);assert.match(md,/<a href="#target" title="jump">Jump<\/a>/);assert.match(md,/<footer data-maviso-metadata=/);
 const reopened=parseMarkdown(md);assert.equal(reopened.originals[0]?.relativePath,'sources/original.md');assert.equal(reopened.originals[0]?.sha256,'a'.repeat(64));assert.equal(reopened.sources[0]?.title,'Reference');
 assert.match(reopened.sections[0].blocks[0]?.html??'',/id="callout"/);assert.match(reopened.sections[0].blocks[0]?.html??'',/title="jump"/);
});
test('Markdown fenced code preserves literal tags, quotes, and an embedded fence',()=>{
 const source=parseHTML('<pre><code>const html = "&lt;tag title=&quot;x&quot;&gt;value&lt;/tag&gt;";\nconst fence = "&#96;&#96;&#96;";\n</code></pre>','Code');
 const md=serializeMarkdown(source),tick=String.fromCharCode(96);
 assert.ok(md.includes(tick.repeat(4)));
 const reopened=parseMarkdown(md);
 assert.ok(reopened.sections[0].blocks.some(block=>block.html.includes('&lt;tag title="x"&gt;value&lt;/tag&gt;')));
 assert.ok(reopened.sections[0].blocks.some(block=>block.html.includes(tick.repeat(3))));
});
test('Markdown link destinations and GFM table pipes are escaped without losing meaning',()=>{
 const links=parseHTML('<p><a href="https://example.test/ref(1)" title="reference">Link</a></p>','Links');
 assert.match(serializeMarkdown(links),/https:\/\/example\.test\/ref%281%29/);
 const table=parseHTML('<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>first</td><td>left|right</td></tr></tbody></table>');
 const md=serializeMarkdown(table);
 assert.ok(md.includes('| first | left'+String.fromCharCode(92)+'|right |'));
 assert.ok(parseMarkdown(md).sections[0].blocks.some(block=>block.html.includes('<td>left|right</td>')));
});
test('Markdown plain text keeps HTML-looking strings and entity references literal',()=>{
 const literals=parseHTML('<p>&lt;tag&gt; &lt;script&gt;alert(1)&lt;/script&gt; &amp;copy;</p>','Literal');
 const literalHTML=parseMarkdown(serializeMarkdown(literals)).sections[0].blocks[0].html;
 assert.match(literalHTML,/&lt;tag&gt;/);assert.match(literalHTML,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);assert.match(literalHTML,/&amp;copy;/);
});
test('Markdown text at block start keeps bullet and ordered markers literal',()=>{
 const markers=parseHTML('<p>- bullet-looking</p><p>+ plus-looking</p><p>1. ordered-looking</p><p>2) ordered-paren-looking</p>','Markers');
 const markdown=serializeMarkdown(markers),reopened=parseMarkdown(markdown);
 assert.equal(reopened.sections[0].blocks.length,4);
 assert.deepEqual(reopened.sections[0].blocks.map(block=>block.kind),['paragraph','paragraph','paragraph','paragraph']);
 assert.ok(markdown.includes(String.fromCharCode(92)+'- bullet-looking'));
 assert.ok(markdown.includes(String.fromCharCode(92)+'+ plus-looking'));
 assert.ok(markdown.includes('1'+String.fromCharCode(92)+'. ordered-looking'));
 assert.ok(markdown.includes('2'+String.fromCharCode(92)+') ordered-paren-looking'));
});
test('Markdown save and reopen keeps literal thematic-break and setext lines as paragraph text',()=>{
 for(const text of ['---','----','- - -','***','___','Title\n---','Title\n===']){
  const source=parseHTML('<p>seed</p>','Literal markers');source.sections[0].blocks[0].html='<p>'+text+'</p>';
  const reopened=parseMarkdown(serializeMarkdown(source));
  assert.equal(reopened.sections[0].blocks.length,1,JSON.stringify(text));
  assert.equal(reopened.sections[0].blocks[0].kind,'paragraph',JSON.stringify(text));
  assert.equal(reopened.sections[0].blocks[0].html,'<p>'+text+'</p>',JSON.stringify(text));
 }
});
test('Markdown keeps adjacent paragraph blocks distinct after serialization',()=>{
 const source=parseHTML('<p>first paragraph</p><p>second paragraph</p>','Paragraphs');
 const reopened=parseMarkdown(serializeMarkdown(source));
 assert.deepEqual(reopened.sections[0].blocks.map(block=>block.html),['<p>first paragraph</p>','<p>second paragraph</p>']);
});
test('GFM tables keep pipes in inline code and link destinations inside their cells',()=>{
 const source=parseHTML('<table><thead><tr><th>Header</th></tr></thead><tbody><tr><td><code>left|right</code></td></tr><tr><td><a href="https://e.test/a|b">link</a></td></tr><tr><td><a href="https://e.test/title" title="left|right">titled link</a></td></tr><tr><td><img src="assets/image.png" alt="image" title="left|right"></td></tr></tbody></table>');
 const reopened=parseMarkdown(serializeMarkdown(source));
 const html=reopened.sections[0].blocks[0].html;
 assert.match(html,/<code>left\|right<\/code>/);
 assert.match(html,/href="https:\/\/e\.test\/a%7Cb"/);
 assert.match(html,/href="https:\/\/e\.test\/title" title="left\|right"/);
 assert.match(html,/<img[^>]+title="left\|right"/);
});
test('Markdown fenced code keeps literal Maviso section markup as code',()=>{
 const source=parseHTML('<pre><code>&lt;section data-maviso-section="code-example"&gt;\n&lt;h2&gt;Example&lt;/h2&gt;\n&lt;p&gt;x&lt;/p&gt;\n&lt;/section&gt;\n</code></pre>','Code wrapper');
 const reopened=parseMarkdown(serializeMarkdown(source));
 assert.deepEqual(reopened.sections[0].blocks.map(block=>block.html),source.sections[0].blocks.map(block=>block.html));
});

test('standard HTML and Markdown preserve explicitly empty leading sections',async t=>{
 const doc=parseHTML('<p>Retained body</p>','Section headings');
 doc.sections[0].title='Main content';
 doc.sections.unshift({id:'empty-one',title:'First section',blocks:[]},{id:'empty-two',title:'Second section',blocks:[]});
 for(const [format,reopened] of [
  ['HTML',parseHTML(serializeHTML(doc))],
  ['Markdown',parseMarkdown(serializeMarkdown(doc))]
 ] as const){
  await t.test(format,()=>{
   assert.deepEqual(reopened.sections.map(section=>[section.title,section.blocks.length]),
    [['First section',0],['Second section',0],['Main content',1]]);
   assert.match(reopened.sections[2].blocks[0].html,/Retained body/);
  });
 }
 const prefaced=parseHTML('<p>Original preface</p><section data-maviso-section="explicit"><h2>Empty explicit section</h2></section>');
 assert.deepEqual(prefaced.sections.map(section=>[section.title,section.blocks.length]),[['正文',1],['Empty explicit section',0]]);
 assert.match(prefaced.sections[0].blocks[0].html,/Original preface/);
});

test('subtitle and the editor’s allowlisted formats survive HTML and Markdown roundtrips', () => {
  const doc = parseHTML('<p style="text-align: center"><span style="font-size: 24px">中文</span><span style="background: url(unsafe)">正文</span></p>', '内容');
  doc.subtitle = '简介 & 测试';
  for (const reopened of [parseHTML(serializeHTML(doc)), parseMarkdown(serializeMarkdown(doc))]) {
    assert.equal(reopened.subtitle, doc.subtitle);
    assert.equal(reopened.title, doc.title);
    assert.equal(reopened.sections.length, 1);
    assert.equal(reopened.sections[0].blocks.length, 1);
    assert.match(reopened.sections[0].blocks[0].html, /<p style="text-align: ?center"><span style="font-size: ?24px">中文<\/span><span>正文<\/span><\/p>/);
  }
});

test('video use interval preserves the webpage, actual media address, and media association across both formats',()=>{
 const doc=parseHTML('<h1>Sources</h1><h2>Details</h2>');
 const media={
  id:'video-record',kind:'video' as const,title:'Public player',state:'link_only' as const,
  url:'https://example.com/video-page',captureURL:'https://example.com/movie.mp4',
  duration:11,videoRange:{start:1.25,end:7.5}
 };
 doc.media.push(media);
 doc.sections[0].blocks.push({id:'video-block',kind:'video',html:'<p>Clip</p>',mediaId:media.id});
 for(const reopen of [()=>parseHTML(serializeHTML(doc)),()=>parseMarkdown(serializeMarkdown(doc))]){
  const reopened=reopen();
  assert.equal(reopened.media.length,1);
  const [saved]=reopened.media;
  assert.deepEqual(saved.videoRange,media.videoRange);
  assert.equal(saved.url,media.url);
  assert.equal(saved.captureURL,media.captureURL);
  assert.equal(saved.relativePath,undefined);
  assert.equal(saved.state,'link_only');
  assert.equal(reopened.sections.flatMap(section=>section.blocks).find(block=>block.kind==='video')?.mediaId,saved.id);
 }
 assert.throws(()=>assertDocument({...doc,media:[{...media,videoRange:{start:5,end:12}}]}),/video range/);
});

test('saved generation requirements remap selected blocks and visual references across real portable reopen', () => {
  const doc = parseHTML('<p>正文</p><p>保留表格附近的数据</p>', '生成测试');
  const block = doc.sections[0].blocks[1];
  doc.media.push({id:'reference',kind:'image',title:'视觉参考',relativePath:'assets/ref.png',state:'unverified'});
  doc.generationDraft = {format:'docx',audience:'听众',takeaway:'必须看见的数据',targetPages:2,
    requiredBlockIds:[block.id],mustKeep:'123.40',exclude:'未知来源',visualDescription:'清楚',
    contentBalance:'balanced',referenceImageIds:['reference'],aspectRatio:'4:3',pageSize:'Letter',notes:'说明 & <字>'};
  for (const reopened of [parseHTML(serializeHTML(doc)), parseMarkdown(serializeMarkdown(doc))]) {
    assert.ok(reopened.generationDraft);
    const {requiredBlockIds,referenceImageIds,...draft}=reopened.generationDraft;
    assert.equal(reopened.sections[0].blocks[1].id,requiredBlockIds[0]);
    assert.equal(reopened.media[0].id,referenceImageIds[0]);
    assert.equal(reopened.media[0].relativePath,'assets/ref.png');
    assert.equal(draft.notes,doc.generationDraft.notes);
    assert.equal(draft.format,'docx');
    assert.equal(draft.pageSize,'Letter');
  }
});
