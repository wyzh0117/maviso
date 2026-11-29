import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {safeJobError} from '../../workers/tasks/src/jobs.ts';
import {WorkerService} from '../../workers/tasks/src/service.ts';
import {validatePlan} from '../../packages/generation/src/planning.ts';
import {samplePlan,sampleRequest} from '../fixtures/generation/sample.ts';

const editable='DOC、DOCX、HTML、Markdown、TXT 和 PDF 文字层';
const cases=[
 ['import_unsupported_pdf','无法导入此 PDF：当前环境缺少 PDF 文字层提取组件。原文件未修改。'],
 ['import_unsupported_pptx',`Maviso 暂不支持导入 PowerPoint（PPTX）进行编辑；当前可编辑导入 ${editable}。`],
 ['import_doc_parse_failed',`无法解析此 DOC 文件；原文件未修改。请确认文件完整。当前可编辑导入 ${editable}。`],
 ['import_docx_parse_failed',`无法解析此 DOCX 文件；原文件未修改。请确认文件完整。当前可编辑导入 ${editable}。`],
 ['import_pptx_parse_failed',`无法解析此 PowerPoint（PPTX）文件；原文件未修改。请确认文件完整。当前可编辑导入 ${editable}。`],
 ['import_unsupported_format',`当前支持 ${editable}导入。`],
] as const;

test('safe worker errors retain explicit Maviso import diagnoses without exposing parser details',()=>{
 for(const [code,message] of cases){
  const safe=safeJobError(Object.assign(new Error('raw parser detail /private/input.docx'),{code}));
  assert.equal(safe.code,code);
  assert.equal(safe.message,message);
  assert.equal(safe.retryable,false);
  assert.doesNotMatch(safe.message,/raw parser|private|input\.docx/);
  if(code!=='import_unsupported_pdf')assert.match(safe.message,new RegExp(editable));
 }
});

test('invalid generation plans produce a readable error without leaking plan details',()=>{
 const plan=samplePlan();(plan as any).privateDetail='/private/response.json SECRET_SENTINEL';
 let failure:unknown;try{validatePlan(plan,sampleRequest());}catch(error){failure=error;}
 assert.ok(failure instanceof Error);
 const safe=safeJobError(failure);
 assert.equal(safe.code,'invalid_plan');
 assert.equal(safe.retryable,true,'a user may explicitly retry; the worker must not retry the request automatically');
 assert.match(safe.message,/页面规划不符合要求/);
 assert.match(safe.message,/未生成成品/);
 assert.doesNotMatch(safe.message,/private|response\.json|SECRET_SENTINEL/i);
});

test('image support failures retain a safe, actionable diagnostic',()=>{
 const providerDetail='SYNTHETIC_SECRET_SENTINEL: rejected image /private/reference.png';
 const safe=safeJobError(Object.assign(new Error(providerDetail),{code:'vision_unavailable',status:400}));
 assert.deepEqual(safe,{
  code:'vision_unavailable',
  message:'当前模型无法使用选定的图像参考。请选择支持图像的模型，或取消勾选参考图后重试。未生成新成品。',
  retryable:false,
 });
 assert.doesNotMatch(safe.message,/SYNTHETIC_SECRET_SENTINEL|private|reference\.png/);
});

test('changed verified media reports recovery without exposing file details',()=>{
 const detail='Synthetic media changed: /private/reference.mp4';
 assert.deepEqual(safeJobError(Object.assign(new Error(detail),{code:'media_hash_mismatch'})),{
  code:'media_hash_mismatch',
  message:'媒体文件与核验版本不一致。请重新核验或移除该媒体后再生成。',
  retryable:false,
 });
});

test('generation failures keep safe actionable categories without leaking raw details',()=>{
 const expected=['invalid_visual_design','invented_url','unsupported_number','invalid_review','unsupported_body','empty_page','missing_required','incomplete_plan','invalid_json','missing_visual_design','stale_snapshot','reference_limit','reference_root_required','reference_unverified','reference_hash_mismatch','reference_type','unsafe_path','missing_media','invalid_media','image_hash_mismatch','invalid_image','unverified_media','unsupported_media','unsupported_table','invalid_table','table_overflow','unrepresented_block','invalid_font','pptx_verification','pptx_overflow','output_exists','unsafe_output','output_changed','tool_unavailable','pdf_failed','rendered_page_mismatch','preview_failed'] as const;
 for(const code of expected){
  const safe=safeJobError(Object.assign(new Error('PRIVATE_SENTINEL /private/response.json'),{code}));
  assert.equal(safe.code,code);
  assert.ok(safe.message.length>0);
  assert.doesNotMatch(safe.message,/PRIVATE_SENTINEL|private|response\.json/);
 }
});

test('Worker returns an actionable page conflict without publishing partial output',async t=>{
 const root=await mkdtemp(join(tmpdir(),'maviso-worker-overflow-'));
 const service=new WorkerService();
 t.after(async()=>{await service.shutdown();await rm(root,{recursive:true,force:true});});
 await service.handle('initialize',{dataRoot:root,tools:{sofficePath:'unused',ffmpegPath:'unused',ffprobePath:'unused'}});
 const document=await service.handle('document.new',{}) as {documentRef:string;snapshot:{id:string}};
 const request=sampleRequest();
 request.snapshot.id=document.snapshot.id;
 request.snapshot.sections[0].blocks[0].html='<p>'+'必须保留数值 123.40。'.repeat(500)+'</p>';
 request.brief.targetPages=1;
 const plan=samplePlan();
 plan.pages=[{...plan.pages[0],blockIds:request.brief.requiredBlockIds}];
 const job=await service.handle('tasks.start',{kind:'generate',documentRef:document.documentRef,input:{...request,plan}}) as {jobId:string};
 await assert.rejects(service.jobs.wait(job.jobId),{code:'content_overflow'});
 const failure=service.jobs.get(job.jobId);
 assert.equal(failure.status,'failed');
 assert.equal(failure.result,undefined);
 assert.match(failure.error!.message,/增加页数或调整页面规划/);
 const location=await service.handle('document.root',{documentRef:document.documentRef}) as {root:string};
 assert.deepEqual(await readdir(join(location.root,'outputs')),[]);

 for(const [code,action] of [['title_overflow',/缩短标题/],['source_overflow',/减少单页的来源数量/]] as const){
  const error=safeJobError(Object.assign(new Error('raw layout detail /private/input'),{code}));
  assert.equal(error.code,code);
  assert.match(error.message,action);
  assert.doesNotMatch(error.message,/raw layout|private\/input/);
 }
});
