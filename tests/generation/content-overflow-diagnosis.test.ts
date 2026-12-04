import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {GenerationError,generate,renderGeneration} from '../../packages/generation/src/index.ts';
import {designFor,documentLayoutDesign,layoutPage,textHeight,type LayoutOverflowObservation} from '../../packages/generation/src/renderers.ts';
import {materialize} from '../../packages/generation/src/content.ts';
import {validatePlan} from '../../packages/generation/src/planning.ts';
import type {ContentOverflowDiagnosis} from '../../packages/generation/src/content-overflow-diagnosis.ts';
import {samplePlan,sampleRequest} from '../fixtures/generation/sample.ts';
import {generationOptionsForTests,renderGenerationForTests} from '../fixtures/generation/rendering.ts';
import type {GenerationPlan,GenerationRequest} from '../../packages/contracts/src/index.ts';

function textFixture(text:string,pages=1):{request:GenerationRequest;plan:GenerationPlan}{
 const request=sampleRequest();request.brief.targetPages=pages;request.brief.requiredBlockIds=[];
 request.snapshot.sections[0].blocks[0].html='<p>'+text+'</p>';
 const base=samplePlan().pages[0];
 const plan=samplePlan();plan.pages=Array.from({length:pages},(_,index)=>({...base,id:'page-'+index,title:index===0?'首页':'续页',body:[text,text],blockIds:[],sourceIds:[],mediaIds:[]}));
 return{request,plan};
}
function compositeFixture():{request:GenerationRequest;plan:GenerationPlan}{
 const request=sampleRequest();request.brief.targetPages=6;request.brief.requiredBlockIds=['block-composite'];request.snapshot.subtitle='甲'.repeat(700);request.snapshot.media=[{id:'block-media',kind:'web',title:'Synthetic block media',url:'https://example.org/block-media',state:'unverified',sourceId:'source-a'}];
 request.snapshot.sections[0].blocks=[{id:'block-composite',kind:'paragraph',sourceId:'source-a',mediaId:'block-media',html:'<table><tr><th>字段</th><th>数值</th></tr><tr><td>港口</td><td>上海</td></tr><tr><td>箱量</td><td>123.40</td></tr></table><blockquote>甲方应在确认后完成必要的复核，并保留审批及引用信息。</blockquote>'}];
 const page=(index:number,body:string[],blockIds:string[]=[]):GenerationPlan['pages'][number]=>({id:'page-'+index,title:'合成内容',body,blockIds,sourceIds:[],mediaIds:[],layout:'table'});
 const pages=[page(0,[0,110,220,330].map(start=>request.snapshot.subtitle!.slice(start,start+110)),['block-composite']),page(1,[request.snapshot.subtitle!.slice(600,620)]),...Array.from({length:4},(_,index)=>page(index+2,[request.snapshot.subtitle!.slice(620+index*10,630+index*10)]))];pages[5].mediaIds=['block-media'];
 const plan:GenerationPlan={title:'合成布局',pages};
 return{request,plan};
}
function nearBoundaryFixture():{request:GenerationRequest;plan:GenerationPlan}{
 const request=sampleRequest(),blockId='block-r17-shape';request.brief.targetPages=6;request.brief.requiredBlockIds=[blockId];request.snapshot.subtitle='甲'.repeat(700);request.snapshot.media=[];
 const table=(text:string)=>'<table><tbody><tr><td>'+text+'</td></tr></tbody></table>';
 request.snapshot.sections[0].blocks=[{id:blockId,kind:'paragraph',sourceId:'source-a',html:'<p>'+'甲'.repeat(50)+'</p>'+table('甲'.repeat(60))+'<p>'+'甲'.repeat(88)+'</p>'+table('甲'.repeat(109))+'<p>'+'i'.repeat(62)+'</p>'}];
 const pages=Array.from({length:6},(_,index)=>({id:'page-'+(index+1),title:'海运',body:[request.snapshot.subtitle!.slice(index,index+1)],blockIds:index===2?[blockId]:[],sourceIds:[],mediaIds:[],layout:index===2?'table' as const:'text' as const}));
 return{request,plan:{title:'海运入门',pages}};
}
async function root(t:any){const directory=await mkdtemp(join(tmpdir(),'maviso-content-overflow-'));t.after(()=>rm(directory,{recursive:true,force:true}));return directory;}
async function capture(t:any,request:GenerationRequest,plan:GenerationPlan,callback?:(value:ContentOverflowDiagnosis)=>void){
 const directory=await root(t);let diagnosis:ContentOverflowDiagnosis|undefined;let original:unknown;
 try{await renderGeneration(request,plan,{documentRoot:directory,outputDir:'output',onContentOverflow:value=>{diagnosis=value;callback?.(value);}});}catch(error){original=error;}
 assert.ok(original instanceof GenerationError);assert.equal(original.code,'content_overflow');
 assert.equal(original.message,'Page page-0 content cannot fit without overflow. Increase target pages or revise the plan; no required text was truncated.');
 assert.ok(diagnosis,'the formal callback must receive the original failure and projected replay');
 assert.deepEqual(await readdir(directory),[],'diagnosis must not publish partial output');
 return{diagnosis:diagnosis!,original:original as GenerationError};
}
function allItems(diagnosis:ContentOverflowDiagnosis){return diagnosis.pages.flatMap(page=>page.overflowItems);}
function assertWellFormed(value:unknown):void{
 if(typeof value==='string'){for(let index=0;index<value.length;index++){const code=value.charCodeAt(index);if(code>=0xD800&&code<=0xDBFF){assert.ok(index+1<value.length&&value.charCodeAt(index+1)>=0xDC00&&value.charCodeAt(index+1)<=0xDFFF);index++;}else assert.ok(code<0xDC00||code>0xDFFF);}return;}
 if(Array.isArray(value)){value.forEach(assertWellFormed);return;}
 if(value&&typeof value==='object')for(const [key,child] of Object.entries(value)){assertWellFormed(key);assertWellFormed(child);}
}

test('actual first text overflow preserves exact page/item measurements and original error',async t=>{
 const text='国'.repeat(2000),fixture=textFixture(text,1);fixture.plan.pages[0].body=[text];
 const {diagnosis,original}=await capture(t,fixture.request,fixture.plan);
 assert.equal(diagnosis.schema,'maviso.formal.content-overflow.v1');assert.equal(diagnosis.code,original.code);
 assert.equal(diagnosis.collection.algorithm,'layoutPage.units.v1');assert.equal(diagnosis.guard.version,'content-overflow.strict-guard.v1');
 assert.equal(diagnosis.guard.maxContentY,6.65);assert.equal(diagnosis.layout.itemGapAfter,.16);
 assert.equal(diagnosis.firstFailure.pageId,'page-0');assert.equal(diagnosis.firstFailure.pageIndex,0);assert.equal(diagnosis.firstFailure.itemIndex,0);
 assert.equal(diagnosis.firstFailure.kind,'text');assert.equal(diagnosis.firstFailure.projected,false);assert.equal(diagnosis.firstFailure.origin.type,'plan-body');assert.equal(diagnosis.firstFailure.origin.bodyIndex,0);
 const metrics=diagnosis.firstFailure.text!;assert.equal(metrics.codePoints,2000);assert.equal(metrics.utf16CodeUnits,2000);assert.ok(Math.abs(metrics.units-2100)<1e-9);
 const width=13.333333-2*.65,lines=Math.ceil(2100*19/(width*72));assert.equal(metrics.lines,lines);
 const expectedHeight=lines*19*1.35/72+.06;assert.equal(diagnosis.firstFailure.measuredHeight,expectedHeight);
 const titleHeight=30*1.35/72+.06,start=.45+titleHeight+.34;
 assert.equal(diagnosis.firstFailure.y,start);assert.equal(diagnosis.firstFailure.availableBefore,6.65-start);
 assert.equal(diagnosis.firstFailure.endY,start+expectedHeight);assert.equal(diagnosis.firstFailure.overflowBy,start+expectedHeight-6.65);
 assert.equal(diagnosis.firstFailure.fontPt,19);assert.equal(diagnosis.firstFailure.lineHeight,1.35);
 assert.equal(diagnosis.totalOverflowItems,1);assert.equal(allItems(diagnosis).length,1);assert.equal(diagnosis.overflowItemsTruncated,false);
 assert.equal(diagnosis.unevaluatedTail.itemsAfterFirstFailureNotActuallyLaidOut,0);assert.equal(diagnosis.unevaluatedTail.pagesAfterFirstFailureNotActuallyLaidOut,1-1);
 assert.equal(diagnosis.truncated,false);assert.equal(metrics.windowTruncated,true);assert.ok(metrics.window.length<text.length);
});

test('later pages and items are projections, never additional actual throw locations',async t=>{
 const fixture=textFixture('国'.repeat(2000),2),{diagnosis}=await capture(t,fixture.request,fixture.plan),items=allItems(diagnosis);
 assert.equal(items.length,4);assert.deepEqual(items.map(item=>[item.pageIndex,item.itemIndex,item.projected]),[[0,0,false],[0,1,true],[1,0,true],[1,1,true]]);
 assert.equal(diagnosis.firstFailure.pageIndex,0);assert.equal(diagnosis.firstFailure.itemIndex,0);assert.equal(diagnosis.firstFailure.projected,false);
 assert.equal(diagnosis.unevaluatedTail.itemsAfterFirstFailureNotActuallyLaidOut,1);assert.equal(diagnosis.unevaluatedTail.pagesAfterFirstFailureNotActuallyLaidOut,1);assert.equal(diagnosis.unevaluatedTail.firstUncheckedPageIndex,1);
 assert.equal(diagnosis.pages[1].overflowItems.every(item=>item.projected),true);
});

test('cumulative body items and gaps identify the real later first throw',async t=>{
 const text='国'.repeat(200),fixture=textFixture(text,1);fixture.plan.pages[0].body=Array.from({length:30},()=>text);
 const {diagnosis}=await capture(t,fixture.request,fixture.plan),first=diagnosis.firstFailure,page=diagnosis.pages[0],height=textHeight(text,13.333333-2*.65,19,designFor(fixture.request,fixture.plan));
 assert.ok(first.itemIndex>0&&first.itemIndex<30);assert.equal(first.projected,false);assert.equal(first.origin.type,'plan-body');assert.equal(first.origin.bodyIndex,first.itemIndex);
 assert.equal(first.y,page.contentStartY+first.itemIndex*(height+.16));assert.equal(first.overflowBy,first.y+height-6.65);assert.equal(diagnosis.totalOverflowItems,30-first.itemIndex);
 assert.equal(diagnosis.unevaluatedTail.itemsAfterFirstFailureNotActuallyLaidOut,30-first.itemIndex-1);assert.equal(allItems(diagnosis).slice(1).every(item=>item.projected),true);
});

test('review caption overflow retains review origin and caption font',async t=>{
 const request=sampleRequest();request.brief.targetPages=1;request.brief.requiredBlockIds=['block-p'];request.snapshot.sections[0].blocks[0].html='<p>'+'国'.repeat(500)+'</p>';request.snapshot.sections[0].blocks[0].review='待'.repeat(1000);
 const plan=samplePlan();plan.pages=[{...plan.pages[0],body:[],blockIds:['block-p'],sourceIds:['source-a']}];const directory=await root(t);let diagnosis:ContentOverflowDiagnosis|undefined;
 await assert.rejects(renderGeneration(request,plan,{documentRoot:directory,outputDir:'output',onContentOverflow:value=>{diagnosis=value;}}),{code:'content_overflow'});
 const first=diagnosis!.firstFailure;assert.equal(first.kind,'text');assert.equal(first.role,'caption');assert.equal(first.origin.type,'review');assert.equal(first.fontPt,11);assert.equal(first.itemIndex,1);assert.equal(first.projected,false);
});

test('large emoji and combining-character windows are scalar/grapheme safe with true truncation',async t=>{
 const prefix='a'.repeat(233),family='👨‍👩‍👧‍👦',text=prefix+family+'é'+'国'.repeat(1000),fixture=textFixture(text,1);fixture.plan.pages[0].body=[text];
 const {diagnosis}=await capture(t,fixture.request,fixture.plan),metrics=diagnosis.firstFailure.text!;
 assert.equal(metrics.codePoints,Array.from(text).length);assert.equal(metrics.utf16CodeUnits,text.length);
 assert.equal(metrics.window,prefix+family+'…[truncated]');assert.equal(metrics.windowTruncated,true);assert.equal(metrics.windowStart,0);
 assert.ok(!metrics.window.includes('é'),'a grapheme that crosses the scalar limit must remain whole and be omitted');
 assertWellFormed(JSON.parse(JSON.stringify(diagnosis)));assert.equal(diagnosis.truncated,false);
});

test('table overflow retains shared row/cell measurements and block evidence identity',async t=>{
 const request=sampleRequest(),long='国'.repeat(2000);request.brief.targetPages=1;request.brief.requiredBlockIds=['block-t'];request.snapshot.sections[0].blocks[1].html='<table><tr><th>Header</th><th>Value</th></tr><tr><td colspan="2">'+long+'</td></tr></table>';
 const plan=samplePlan();plan.pages=[{...plan.pages[1],id:'page-0',blockIds:['block-t'],body:[],sourceIds:['source-a']}];
 const directory=await root(t);let diagnosis:ContentOverflowDiagnosis|undefined;
 await assert.rejects(renderGeneration(request,plan,{documentRoot:directory,outputDir:'output',onContentOverflow:value=>{diagnosis=value;}}),{code:'content_overflow'});
 const item=diagnosis!.firstFailure;assert.equal(item.kind,'table');assert.equal(item.origin.type,'block');assert.equal(item.origin.blockId,'block-t');
 assert.deepEqual(item.origin.evidenceIds,[{kind:'block',id:'block-t',field:'html'}]);assert.equal(item.fontPt,15);
 assert.equal(item.table!.rows,2);assert.equal(item.table!.columns,2);assert.equal(item.table!.cellCount,3);assert.equal(item.table!.rowHeights.reduce((a,b)=>a+b,0),item.measuredHeight);
 assert.equal(item.table!.cellsTruncated,false);assert.equal(item.table!.cells[2].lines>1,true);assert.equal(item.table!.cells[2].windowTruncated,true);
});

test('link-only media overflow exposes reserved and caption heights without provider data',async t=>{
 const request=sampleRequest(),title='M'.repeat(3000);request.brief.targetPages=1;request.brief.requiredBlockIds=[];request.snapshot.media=[{id:'web-media',kind:'web',title,url:'https://example.org/evidence',state:'unverified'}];request.snapshot.sections[0].blocks[0].mediaId='web-media';
 const plan=samplePlan();plan.pages=[{...plan.pages[0],id:'page-0',body:[],blockIds:[],sourceIds:[],mediaIds:['web-media'],layout:'image'}];
 const directory=await root(t);let diagnosis:ContentOverflowDiagnosis|undefined;
 await assert.rejects(renderGeneration(request,plan,{documentRoot:directory,outputDir:'output',onContentOverflow:value=>{diagnosis=value;}}),{code:'content_overflow'});
 const item=diagnosis!.firstFailure;assert.equal(item.kind,'media');assert.equal(item.origin.type,'page-media');assert.equal(item.origin.mediaId,'web-media');
 assert.equal(item.media!.assetKind,'web');assert.equal(item.media!.state,'unverified');assert.equal(item.media!.embedded,false);assert.equal(item.media!.reservedMediaHeight,.5);
 assert.equal(item.measuredHeight,.5+item.media!.captionHeight);assert.equal(item.media!.captionLines,item.text!.lines);assert.equal(item.text!.windowTruncated,true);
 assert.ok(!JSON.stringify(diagnosis).includes('connectionId'));
});

test('callback and diagnosis failures cannot replace the original error or retry rendering',async t=>{
 const fixture=textFixture('国'.repeat(2000),1);fixture.plan.pages[0].body=fixture.plan.pages[0].body.slice(0,1);
 const {original}=await capture(t,fixture.request,fixture.plan,()=>{throw new Error('sink failed with private detail');});
 assert.equal(original.code,'content_overflow');assert.match(original.message,/Page page-0/);assert.doesNotMatch(original.message,/sink failed|private detail/);
});

test('fresh generated PPTX moves whole blocks within six pages while edited and indivisible overflow still fail',async t=>{
 const fixture=compositeFixture(),originalPages=structuredClone(fixture.plan.pages),directory=await root(t),adapter={complete:async()=>({text:JSON.stringify(fixture.plan),finishReason:'stop',model:'synthetic'})};
 const baseline=materialize(fixture.request,validatePlan(fixture.plan,fixture.request)),design=designFor(fixture.request,fixture.plan);
 assert.throws(()=>layoutPage(baseline[0],design,new Map()),(error:any)=>error.code==='content_overflow');
 const result=await generate(fixture.request,adapter,generationOptionsForTests({documentRoot:directory,outputDir:'generated-fit',sofficePath:join(process.cwd(),'dist/runtime/bin/soffice')}));
 assert.equal(result.plan.pages.length,6);assert.deepEqual(result.plan.pages.map(page=>[page.id,page.title,page.body,page.sourceIds,page.mediaIds,page.layout]),originalPages.map(page=>[page.id,page.title,page.body,page.sourceIds,page.mediaIds,page.layout]));
 assert.deepEqual(result.plan.pages.flatMap(page=>page.blockIds),fixture.plan.pages.flatMap(page=>page.blockIds));assert.deepEqual(result.plan.pages[0].blockIds,[]);assert.deepEqual(result.plan.pages[1].blockIds,['block-composite']);
 const finalPages=materialize(fixture.request,result.plan);assert.deepEqual(finalPages[1].sources.map(source=>source.id),['source-a']);assert.ok(finalPages[1].elements.some(element=>element.kind==='table'));assert.ok(finalPages[1].elements.some(element=>element.kind==='text'&&element.role==='quote'));assert.ok(finalPages[1].elements.some(element=>element.kind==='media'&&element.mediaId==='block-media'&&element.blockId==='block-composite'));assert.ok(finalPages[5].elements.some(element=>element.kind==='media'&&element.mediaId==='block-media'&&!element.blockId));
 assert.ok(result.outputs.some(output=>output.kind==='pptx'));assert.equal(result.previewPaths.length,6);assert.ok((await readFile(join(directory,result.styleGuidePath!),'utf8')).includes('内容块间距 0.16 英寸'));

 const edited=compositeFixture(),editedDirectory=await root(t);(edited.request as GenerationRequest&{plan?:GenerationPlan}).plan=edited.plan;let editedModelCalls=0,editedDiagnosis:ContentOverflowDiagnosis|undefined;
 await assert.rejects(generate(edited.request,{complete:async()=>{editedModelCalls++;throw new Error('edited plan must not call model');}},generationOptionsForTests({documentRoot:editedDirectory,outputDir:'edited-plan',onContentOverflow:value=>{editedDiagnosis=value;}})),(error:any)=>error instanceof GenerationError&&error.code==='content_overflow');assert.equal(editedModelCalls,0);assert.equal(editedDiagnosis?.layout.itemGapAfter,.16);assert.deepEqual(await readdir(editedDirectory),[]);

 const impossible=compositeFixture();impossible.request.snapshot.sections[0].blocks[0].html='<blockquote>'+'国'.repeat(2000)+'</blockquote>';const impossibleDirectory=await root(t);let diagnosis:ContentOverflowDiagnosis|undefined;
 await assert.rejects(generate(impossible.request,{complete:async()=>({text:JSON.stringify(impossible.plan),finishReason:'stop',model:'synthetic'})},generationOptionsForTests({documentRoot:impossibleDirectory,outputDir:'indivisible-overflow',onContentOverflow:value=>{diagnosis=value;}})),(error:any)=>error instanceof GenerationError&&error.code==='content_overflow');assert.equal(diagnosis?.firstFailure.origin.blockId,'block-composite');assert.equal(diagnosis?.layout.itemGapAfter,.16);assert.deepEqual(await readdir(impossibleDirectory),[]);
});

test('fresh near-boundary PPTX compacts one measured gap; render-only and supplied plans keep 0.16in',async t=>{
 const fixture=nearBoundaryFixture(),validated=validatePlan(fixture.plan,fixture.request),baseline=materialize(fixture.request,validated),design=designFor(fixture.request,validated),page=baseline[2];let actual:LayoutOverflowObservation|undefined;
 assert.equal(page.page.body.length,1);assert.equal(page.page.blockIds.length,1);assert.equal(page.page.mediaIds.length,0);assert.equal(page.elements.length,6);assert.equal(page.elements.at(-1)?.kind,'text');assert.equal((page.elements.at(-1) as any).role,'body');assert.equal((page.elements.at(-1) as any).text.length,62);
 assert.equal(design.itemGapAfter,.16);assert.throws(()=>layoutPage(page,design,new Map(),false,value=>{actual=value;}),(error:any)=>error.code==='content_overflow');assert.equal(actual?.itemIndex,5);assert.ok(Math.abs(actual!.y+actual!.measurement.h-6.7125)<1e-9);assert.equal(actual!.maxContentY,6.65);
 const compactDesign={...design,itemGapAfter:.14},compactLayout=layoutPage(page,compactDesign,new Map());assert.ok(compactLayout.items.at(-1)!.y+compactLayout.items.at(-1)!.h<=6.65);assert.ok(compactLayout.items.at(-1)!.y+compactLayout.items.at(-1)!.h>6.60);
 const directory=await root(t),result=await generate(fixture.request,{complete:async()=>({text:JSON.stringify(fixture.plan),finishReason:'stop',model:'synthetic'})},generationOptionsForTests({documentRoot:directory,outputDir:'near-boundary',sofficePath:join(process.cwd(),'dist/runtime/bin/soffice')}));
 assert.deepEqual(result.plan.pages,fixture.plan.pages);assert.equal(result.previewPaths.length,6);assert.ok(result.outputs.some(output=>output.kind==='pptx'));assert.ok((await readFile(join(directory,result.styleGuidePath!),'utf8')).includes('内容块间距 0.14 英寸'));

 const renderOnlyDirectory=await root(t);let renderOnlyDiagnosis:ContentOverflowDiagnosis|undefined;
 await assert.rejects(renderGeneration(fixture.request,validated,{documentRoot:renderOnlyDirectory,outputDir:'render-only',onContentOverflow:value=>{renderOnlyDiagnosis=value;}}),(error:any)=>error instanceof GenerationError&&error.code==='content_overflow');assert.equal(renderOnlyDiagnosis?.firstFailure.itemIndex,5);assert.equal(renderOnlyDiagnosis?.layout.itemGapAfter,.16);assert.deepEqual(await readdir(renderOnlyDirectory),[]);

 const manual=nearBoundaryFixture(),manualDirectory=await root(t);(manual.request as GenerationRequest&{plan?:GenerationPlan}).plan=manual.plan;let manualCalls=0,manualDiagnosis:ContentOverflowDiagnosis|undefined;
 await assert.rejects(generate(manual.request,{complete:async()=>{manualCalls++;throw new Error('manual plan must not call model');}},generationOptionsForTests({documentRoot:manualDirectory,outputDir:'manual-plan',onContentOverflow:value=>{manualDiagnosis=value;}})),(error:any)=>error instanceof GenerationError&&error.code==='content_overflow');assert.equal(manualCalls,0);assert.equal(manualDiagnosis?.layout.itemGapAfter,.16);assert.deepEqual(await readdir(manualDirectory),[]);

 const officeRequest=sampleRequest('html'),officeBlockId='block-office-gap';officeRequest.brief.targetPages=6;officeRequest.brief.requiredBlockIds=[officeBlockId];officeRequest.snapshot.subtitle='甲'.repeat(700);officeRequest.snapshot.media=[];
 const officeRows=[83,83,124,124,124].map(length=>'<tr><td>'+'甲'.repeat(length)+'</td></tr>').join('');officeRequest.snapshot.sections[0].blocks=[{id:officeBlockId,kind:'paragraph',sourceId:'source-a',html:'<p>'+'甲'.repeat(40)+'</p><table><tbody>'+officeRows+'</tbody></table><p>'+'甲'.repeat(80)+'</p><p>'+'甲'.repeat(80)+'</p><p>'+'i'.repeat(62)+'</p>'}];
 const officePages=Array.from({length:6},(_,index)=>({id:'office-'+(index+1),title:'海运',body:[officeRequest.snapshot.subtitle!.slice(index,index+1)],blockIds:index===2?[officeBlockId]:[],sourceIds:[],mediaIds:[],layout:index===2?'table' as const:'text' as const})),officePlan:GenerationPlan={title:'海运入门',pages:officePages},officeDirectory=await root(t);let officeDiagnosis:ContentOverflowDiagnosis|undefined;
 await assert.rejects(generate(officeRequest,{complete:async()=>({text:JSON.stringify(officePlan),finishReason:'stop',model:'synthetic'})},generationOptionsForTests({documentRoot:officeDirectory,outputDir:'office-gap',onContentOverflow:value=>{officeDiagnosis=value;}})),(error:any)=>error instanceof GenerationError&&error.code==='content_overflow');assert.equal(officeDiagnosis?.layout.officeDocument,true);assert.equal(officeDiagnosis?.layout.itemGapAfter,.16);assert.deepEqual(await readdir(officeDirectory),[]);
 assert.equal(documentLayoutDesign(designFor(officeRequest,officePlan)).itemGapAfter,.16);
});

test('successful generation never invokes the formal overflow callback',async t=>{
 const directory=await root(t);let calls=0;const result=await renderGenerationForTests(sampleRequest(),samplePlan(),{documentRoot:directory,outputDir:'success',sofficePath:join(process.cwd(),'dist/runtime/bin/soffice'),onContentOverflow:()=>{calls++;}});
 assert.equal(result.outputs.length>0,true);assert.equal(calls,0);
});

test('legacy layout path stays callback-free and no non-overflow error fabricates a diagnosis',async t=>{
 const request=sampleRequest(),plan=validatePlan(samplePlan(),request),pages=materialize(request,plan),design=designFor(request,plan);
 const before=layoutPage(pages[0],design,new Map());const after=layoutPage(pages[0],design,new Map());assert.deepEqual(after,before);
 const directory=await root(t);let calls=0;const longTitle='题'.repeat(200),fixture=textFixture('short',1);fixture.plan.pages[0].title=longTitle;fixture.plan.pages[0].body=['short'];
 await assert.rejects(renderGeneration(fixture.request,fixture.plan,{documentRoot:directory,outputDir:'title',onContentOverflow:()=>{calls++;}}),{code:'title_overflow'});assert.equal(calls,0);
 assert.equal(textHeight('abc',12,19,design),textHeight('abc',12,19,design));
});
