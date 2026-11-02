import test from 'node:test';
import assert from 'node:assert/strict';
import {safeJobError} from '../../workers/tasks/src/jobs.ts';

const editable='DOC、DOCX、HTML、Markdown 和 TXT';
const cases=[
 ['import_unsupported_pdf',`Maviso 暂不支持导入 PDF 进行编辑；当前可编辑导入 ${editable}。`],
 ['import_unsupported_pptx',`Maviso 暂不支持导入 PowerPoint（PPTX）进行编辑；当前可编辑导入 ${editable}。`],
 ['import_doc_parse_failed',`无法解析此 DOC 文件；原文件未修改。请确认文件完整。当前可编辑导入 ${editable}。`],
 ['import_docx_parse_failed',`无法解析此 DOCX 文件；原文件未修改。请确认文件完整。当前可编辑导入 ${editable}。`],
 ['import_pptx_parse_failed',`无法解析此 PowerPoint（PPTX）文件；原文件未修改。请确认文件完整。当前可编辑导入 ${editable}。`],
 ['import_unsupported_format',`当前仅支持导入并编辑 ${editable}。`],
] as const;

test('safe worker errors retain explicit Maviso import diagnoses without exposing parser details',()=>{
 for(const [code,message] of cases){
  const safe=safeJobError(Object.assign(new Error('raw parser detail /private/input.docx'),{code}));
  assert.equal(safe.code,code);
  assert.equal(safe.message,message);
  assert.equal(safe.retryable,false);
  assert.doesNotMatch(safe.message,/raw parser|private|input\.docx/);
  assert.match(safe.message,new RegExp(editable));
 }
});
