import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import AdmZip from 'adm-zip';
import {importDocument} from '../../packages/document/src/index.ts';
import {safeJobError} from '../../workers/tasks/src/jobs.ts';

const EDITABLE='DOC、DOCX、HTML、Markdown、TXT 和 PDF 文字层';
async function temp(t: any) {
 const dir=await mkdtemp(join(tmpdir(),'maviso-format-test-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 return dir;
}
function minimalPdf():Buffer {
 const chunks:string[]=['%PDF-1.4\n'];
 const offsets=[0];
 for(const body of ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [] /Count 0 >>']){
  offsets.push(Buffer.byteLength(chunks.join('')));
  chunks.push(`${offsets.length-1} 0 obj\n${body}\nendobj\n`);
 }
 const xref=Buffer.byteLength(chunks.join(''));
 chunks.push('xref\n0 3\n0000000000 65535 f \n');
 for(const offset of offsets.slice(1))chunks.push(`${String(offset).padStart(10,'0')} 00000 n \n`);
 chunks.push(`trailer\n<< /Size 3 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
 return Buffer.from(chunks.join(''));
}
function minimalPptx():Buffer {
 const zip=new AdmZip();
 zip.addFile('[Content_Types].xml',Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="xml" ContentType="application/xml"/>
 <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
</Types>`));
 zip.addFile('_rels/.rels',Buffer.from(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`));
 zip.addFile('ppt/presentation.xml',Buffer.from(`<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst/><p:sldSz cx="9144000" cy="5143500"/></p:presentation>`));
 return zip.toBuffer();
}
function minimalDocx(documentXml='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>small</w:t></w:r></w:p></w:body></w:document>'):Buffer {
 const zip=new AdmZip();
 zip.addFile('[Content_Types].xml',Buffer.from(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`));
 zip.addFile('_rels/.rels',Buffer.from(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`));
 zip.addFile('word/document.xml',Buffer.from(documentXml));
 return zip.toBuffer();
}
async function assertFailedImportPreservesSource(input:string,out:string,expectedCode:string,expectedMessage:string) {
 const before=await readFile(input);let caught:unknown;
 await assert.rejects(importDocument(input,out), (error:any)=>{
  caught=error;
  assert.equal(error.code,expectedCode);
  return true;
 });
 assert.equal(safeJobError(caught).message,expectedMessage,'the worker must expose only the safe user-facing diagnosis');
 assert.deepEqual(await readFile(input),before,'failed imports must not mutate the selected source');
 try { assert.deepEqual(await readdir(out),[],'failed imports must not publish partial output files'); }
 catch(error:any) { if(error.code!=='ENOENT')throw error; }
}

test('a structurally valid PDF diagnoses the missing text extractor explicitly',async t=>{
 const root=await temp(t),input=join(root,'source.pdf'),output=join(root,'output');
 await writeFile(input,minimalPdf());
 await assertFailedImportPreservesSource(input,output,'import_unsupported_pdf','无法导入此 PDF：当前环境缺少 PDF 文字层提取组件。原文件未修改。');
});

test('PDF extraction preserves original bytes and reports empty pages with no OCR',async t=>{
 const root=await temp(t),input=join(root,'source.pdf'),output=join(root,'output'),renderer=join(root,'extractor');
 const original=minimalPdf();await writeFile(input,original);
 await writeFile(renderer,`#!${process.execPath}\nrequire('node:fs').writeFileSync(process.argv[4],JSON.stringify(['First <tag>\\nSecond line','']));\n`,{mode:0o700});
 const result=await importDocument(input,output,{pdfRendererPath:renderer});
 assert.deepEqual(result.coverage,{pages:2,textPages:1});
 assert.match(result.snapshot.sections[0].blocks[0].html,/First &lt;tag&gt;<br ?\/?>(?:Second line)/);
 assert.deepEqual(result.snapshot.sections[1].blocks,[]);
 assert.ok(result.issues.some(issue=>issue.code==='pdf_page_without_text'&&issue.sourceLocator==='PDF:page:2'));
 assert.deepEqual(await readFile(join(output,result.provenance.originalPath)),original);
 assert.deepEqual(await readFile(input),original);
});

test('a validated PowerPoint OPC package is diagnosed explicitly as non-editable',async t=>{
 const root=await temp(t),input=join(root,'source.pptx'),output=join(root,'output');
 await writeFile(input,minimalPptx());
 await assertFailedImportPreservesSource(input,output,'import_unsupported_pptx',`Maviso 暂不支持导入 PowerPoint（PPTX）进行编辑；当前可编辑导入 ${EDITABLE}。`);
});

test('a truncated PPTX or arbitrary ZIP is not mislabeled as an identifiable PPTX',async t=>{
 const root=await temp(t),input=join(root,'damaged.pptx'),output=join(root,'output');
 await writeFile(input,Buffer.from('PK\x03\x04truncated'));
 await assertFailedImportPreservesSource(input,output,'import_pptx_parse_failed',`无法解析此 PowerPoint（PPTX）文件；原文件未修改。请确认文件完整。当前可编辑导入 ${EDITABLE}。`);
});

test('a corrupt but ZIP-shaped DOCX gets a distinct safe parse failure',async t=>{
 const root=await temp(t),input=join(root,'corrupt.docx'),output=join(root,'output');
 await writeFile(input,minimalDocx('<w:document><broken></w:document>'));
 await assertFailedImportPreservesSource(input,output,'import_docx_parse_failed',`无法解析此 DOCX 文件；原文件未修改。请确认文件完整。当前可编辑导入 ${EDITABLE}。`);
});

test('a corrupt compound-file DOC gets the same distinct parse-failure category',async t=>{
 const root=await temp(t),input=join(root,'corrupt.doc'),output=join(root,'output');
 const bytes=Buffer.from(await readFile(join(process.cwd(),'tests/fixtures/documents/complex.doc')));
 bytes.writeUInt32LE(0xfffffff0,48);
 await writeFile(input,bytes);
 await assertFailedImportPreservesSource(input,output,'import_doc_parse_failed',`无法解析此 DOC 文件；原文件未修改。请确认文件完整。当前可编辑导入 ${EDITABLE}。`);
});

test('a PDF extension alone or an invalid PDF signature does not claim the file is a PDF',async t=>{
 const root=await temp(t),input=join(root,'not-really.pdf'),output=join(root,'output');
 await writeFile(input,Buffer.from('%PDF-1.4\ntruncated without xref or EOF'));
 await assert.rejects(importDocument(input,output),(error:any)=>{
  assert.equal(error.code,'import_unsupported_format');
  assert.match(error.message,new RegExp(EDITABLE));
  assert.notEqual(error.code,'import_unsupported_pdf');
  return true;
 });
});

test('an arbitrary ZIP is not misclassified as PPTX and DOCX source remains unchanged',async t=>{
 const root=await temp(t),input=join(root,'arbitrary.pptx'),output=join(root,'output'),zip=new AdmZip();
 zip.addFile('notes.txt',Buffer.from('not an Office package'));
 await writeFile(input,zip.toBuffer());
 const before=await readFile(input);
 await assert.rejects(importDocument(input,output),(error:any)=>error.code==='import_pptx_parse_failed');
 assert.deepEqual(await readFile(input),before);
 try { assert.deepEqual(await readdir(output),[]); }
 catch(error:any) { if(error.code!=='ENOENT')throw error; }
});

test('DOCX content must parse before any imported assets are published',async t=>{
 const root=await temp(t),input=join(root,'corrupt.docx'),output=join(root,'output');
 await writeFile(input,minimalDocx('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'));
 const before=await readFile(input);
 await assert.rejects(importDocument(input,output),(error:any)=>error.code==='import_docx_parse_failed');
 assert.deepEqual(await readFile(input),before);
 try { assert.deepEqual(await readdir(output),[]); }
 catch(error:any) { if(error.code!=='ENOENT')throw error; }
});

test('import progress reports ordered real stages without invented percentages',async t=>{
 const root=await temp(t),input=join(root,'source.txt'),output=join(root,'output'),stages:string[]=[];
 await writeFile(input,'first paragraph\n\nsecond paragraph');
 const result=await importDocument(input,output,{onStage:stage=>stages.push(stage)});
 assert.equal(result.snapshot.sections[0].blocks.length,2);
 assert.deepEqual(stages,['checking','reading','detecting','parsing','checking-references','preserving','publishing','complete']);
 assert.ok(stages.every(stage=>typeof stage==='string'&&!stage.includes('%')));
});
