import path from 'node:path';
import {promises as fs} from 'node:fs';
import type {GenerationRequest,GenerationPlan,GenerationResult,OutputFile} from '../../contracts/src/index.ts';
import type {ModelAdapter} from '../../models/src/index.ts';
import {validatePlan,planGeneration,snapshotRequest,checkBinding,adopted,abort,fail,reportPlanRejection} from './planning.ts';
import {materialize,provenance,escape,blockMediaIds,type Element,type PageContent} from './content.ts';
import {prepareMedia,renderPDF,sha256,within,type PreparedMedia} from './files.ts';
import {designFor,documentLayoutDesign,writePPTX,writeDOCX,standardHTML,standardMarkdown,inspectPPTX,layoutPage,type Design,type LayoutOverflowObservation,type LayoutOverflowObserver} from './renderers.ts';
import {diagnoseContentOverflow,type ContentOverflowDiagnosis} from './content-overflow-diagnosis.ts';
import {writeArranged} from './arranged.ts';
import {styleGuide} from './style-guide.ts';
export {validatePlan,planGeneration,GenerationError} from './planning.ts';
export type {PlanningOptions} from './reference-images.ts';
export type {PlanRejectionDiagnosis} from './plan-diagnosis.ts';
export type {ContentOverflowDiagnosis} from './content-overflow-diagnosis.ts';
import type {PlanningOptions} from './reference-images.ts';
export interface RenderOptions extends PlanningOptions {documentRoot:string;outputDir:string;sofficePath?:string;ffmpegPath?:string;pdfRendererPath?:string;signal?:AbortSignal;onProgress?:(stage:string)=>void;onContentOverflow?:(diagnosis:ContentOverflowDiagnosis)=>void}
async function ensureParent(root:string,destination:string):Promise<void>{const rel=path.relative(root,path.dirname(destination));let current=root;for(const segment of rel.split(path.sep).filter(Boolean)){current=path.join(current,segment);try{const stat=await fs.lstat(current);if(!stat.isDirectory()||stat.isSymbolicLink())fail('unsafe_output','Output path crosses a symlink or non-directory.');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;await fs.mkdir(current);}}}
const COMPACT_PPTX_ITEM_GAP_AFTER=.14;
function generatedPptxPlanThatFits(request:GenerationRequest,plan:GenerationPlan,pages:PageContent[],blocks:Map<string,{review?:string}>,media:Map<string,PreparedMedia>,design:Design):GenerationPlan|undefined{
 let overflow=false;
 for(const page of pages)try{layoutPage(page,design,media);}catch(error){const code=(error as {code?:string})?.code;if(code==='content_overflow')overflow=true;else if(code==='source_overflow'||code==='title_overflow')return undefined;else throw error;}
 if(!overflow)return plan;

 const blockElements=new Map<string,Element[]>(),htmlById=new Map<string,string>();
 for(const content of pages){
  const groups=new Map<string,Element[]>();
  for(const element of content.elements)if(element.blockId){const group=groups.get(element.blockId)??[];group.push(element);groups.set(element.blockId,group);}
  for(const [id,elements] of groups)if(!blockElements.has(id))blockElements.set(id,elements);
  for(const block of content.htmlBlocks)if(!htmlById.has(block.id))htmlById.set(block.id,block.html);
 }
 const candidate=structuredClone(plan),blockOrder=plan.pages.flatMap(page=>page.blockIds);
 const reviewFor=(ids:string[])=>{const values=new Set<string>();for(const id of ids){const review=blocks.get(id)?.review;if(typeof review==='string'&&review.trim())values.add(review.trim());}return [...values].join(' / ').slice(0,1000);};
 const contentFor=(pageIndex:number,ids:string[]):PageContent|undefined=>{
  const source=candidate.pages[pageIndex],page={...source,blockIds:[...ids]};
  const elements:Element[]=source.body.filter(text=>text.trim()).map(text=>({kind:'text',text,role:'body'}));
  const seenMedia=new Set<string>();
  for(const id of ids){const content=blockElements.get(id);if(!content)return undefined;for(const element of content){elements.push(element);if(element.kind==='media')seenMedia.add(element.mediaId);}}
  for(const id of source.mediaIds)if(!seenMedia.has(id)){elements.push({kind:'media',mediaId:id});seenMedia.add(id);}
  const review=reviewFor(ids);if(review){page.review=review;elements.push({kind:'text',text:'待核对：'+review,role:'caption'});}else delete page.review;
  return{page,elements,sources:[],htmlBlocks:ids.flatMap(id=>{const html=htmlById.get(id);return html===undefined?[]:[{id,html}];})};
 };
 const fits=(pageIndex:number,ids:string[]):boolean|undefined=>{const content=contentFor(pageIndex,ids);if(!content)return undefined;try{layoutPage(content,design,media);return true;}catch(error){const code=(error as {code?:string})?.code;if(code==='content_overflow')return false;if(code==='source_overflow'||code==='title_overflow')return undefined;throw error;}};
 let moved=0;
 // ponytail: cap automatic packing at 1,000 block occurrences; larger repairs keep the strict overflow path.
 for(let pageIndex=0;pageIndex<candidate.pages.length-1;pageIndex++){
  const page=candidate.pages[pageIndex],status=fits(pageIndex,page.blockIds);
  if(status===undefined)return undefined;
  if(status)continue;
  const fixedContent=page.body.some(text=>text.trim())||page.mediaIds.length>0;
  const maxMove=page.blockIds.length-(fixedContent?0:1);
  if(maxMove<=0)return undefined;
  let low=1,high=maxMove,best=0;
  while(low<=high){const count=Math.floor((low+high)/2),prefix=page.blockIds.slice(0,page.blockIds.length-count),fit=fits(pageIndex,prefix);if(fit===undefined)return undefined;if(fit){best=count;high=count-1;}else low=count+1;}
  if(!best||moved+best>1000)return undefined;
  const suffix=page.blockIds.slice(page.blockIds.length-best),next=candidate.pages[pageIndex+1].blockIds;
  if(suffix.some(id=>next.includes(id)))return undefined;
  page.blockIds=page.blockIds.slice(0,page.blockIds.length-best);candidate.pages[pageIndex+1].blockIds=[...suffix,...next];moved+=best;
 }
 if(!moved||JSON.stringify(candidate.pages.flatMap(page=>page.blockIds))!==JSON.stringify(blockOrder))return undefined;
 for(const page of candidate.pages)delete page.review;
 const adjusted=validatePlan(candidate,request);
 const adjustedPages=materialize(request,adjusted);
 try{for(const page of adjustedPages)layoutPage(page,design,media);}catch(error){const code=(error as {code?:string})?.code;if(code==='content_overflow'||code==='source_overflow'||code==='title_overflow')return undefined;throw error;}
 return adjusted;
}
async function renderGenerationInternal(input:GenerationRequest,inputPlan:GenerationPlan,options:RenderOptions,packFreshPptx:boolean):Promise<GenerationResult>{abort(options.signal);checkBinding(inputPlan,input);const request=snapshotRequest(input);let plan=validatePlan(inputPlan,request);const progress=(stage:string)=>{abort(options.signal);options.onProgress?.(stage);abort(options.signal);};progress('validating-input');const root=await fs.realpath(options.documentRoot);const destination=path.isAbsolute(options.outputDir)?path.resolve(options.outputDir):path.resolve(root,options.outputDir);if(!within(root,destination))fail('unsafe_output','Output directory must be inside documentRoot.');await ensureParent(root,destination);try{await fs.lstat(destination);fail('output_exists','Output destination already exists; choose a new request output directory.');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}const stage=await fs.mkdtemp(path.join(path.dirname(destination),'.maviso-generation-'));let published=false;
 try{const selected=adopted(request);let pages=materialize(request,plan);const blocks=new Map(selected.blocks.map(block=>[block.id,block]));const usedMediaIds=new Set([...pages.flatMap(p=>p.elements.flatMap(e=>e.kind==='media'?[e.mediaId]:[])),...plan.pages.flatMap(p=>p.blockIds.flatMap(id=>{const block=blocks.get(id)!;return blockMediaIds(block,selected.media);})),...request.brief.referenceImageIds]);progress('checking-media');const media=await prepareMedia(root,stage,request.snapshot.media.filter(m=>usedMediaIds.has(m.id)),options.signal,options.ffmpegPath);let d=designFor(request,plan);if(packFreshPptx&&request.brief.format==='pptx'){const adjusted=generatedPptxPlanThatFits(request,plan,pages,blocks,media,d);if(adjusted!==undefined){plan=adjusted;pages=materialize(request,plan);}else{const compactDesign={...d,itemGapAfter:COMPACT_PPTX_ITEM_GAP_AFTER},compacted=generatedPptxPlanThatFits(request,plan,pages,blocks,media,compactDesign);if(compacted!==undefined){plan=compacted;pages=materialize(request,plan);d=compactDesign;}}}const warnings=['Actual Microsoft PowerPoint opening, font substitution and embedded-media playback remain an external compatibility gate. LibreOffice preview is not PowerPoint certification.'];for(const page of plan.pages)if(page.review)warnings.push('Page '+page.id+': 待核对：'+page.review);for(const m of media.values())if(!m.embedded)warnings.push(m.asset.title+': '+m.asset.state+'; exported as a title/cover/link, not a complete local media file.');if(request.brief.referenceImageIds.length)warnings.push('Selected reference images are retained with decoded hashes. AI planning sends their actual pixels; a manually supplied plan skips AI. When present, the validated visual design controls real output colors, but pixel-perfect matching is not claimed.');progress('laying-out');const usedSources=[...new Map(pages.flatMap(p=>p.sources.map(s=>[s.id,s] as const))).values()];
 const factualSourceIds=new Set(usedSources.map(source=>source.id));
 const mediaSourceIds=new Set([...media.values()].map(item=>item.asset.sourceId));
 const referenceSourceIds=new Set(request.snapshot.media.filter(item=>request.brief.referenceImageIds.includes(item.id)).map(item=>item.sourceId));
 const portableSources=new Map([...selected.sources,...request.snapshot.sources.filter(source=>referenceSourceIds.has(source.id))].map(source=>[source.id,source]));
 const arrangedSources=usedSources.concat([...portableSources.values()].filter(source=>mediaSourceIds.has(source.id)&&!factualSourceIds.has(source.id)));
 const sourceLinks=await writeArranged(request,plan,media,arrangedSources,root,stage,options.signal);
 const html=standardHTML(request,plan,pages,media,d,sourceLinks);await fs.writeFile(path.join(stage,'document.html'),html);await fs.writeFile(path.join(stage,'document.md'),standardMarkdown(plan,pages,media));await fs.writeFile(path.join(stage,'sources.md'),'# Sources / 来源\n\n'+usedSources.map(s=>'## '+escape(s.title)+'\n\n'+escape(provenance(s))+'\n\nID: '+escape(s.id)+'\n\nCaptured: '+s.capturedAt+(s.excerpt?'\n\n'+escape(s.excerpt):'')).join('\n\n')+'\n\n## Media / 媒体\n\n'+[...media.values()].map(m=>'- '+escape(m.asset.id)+': '+escape(m.asset.title)+'; state='+m.asset.state+'; '+(m.relativePath??m.asset.url??'no playable local file')).join('\n')+'\n');
 let actualOverflow:LayoutOverflowObservation|undefined;const overflowObserver:LayoutOverflowObserver|undefined=options.onContentOverflow?failure=>{actualOverflow??=failure;}:undefined,officeDocument=request.brief.format!=='pptx',layoutDesign=officeDocument?documentLayoutDesign(d):d;
 let renderInput:string,inspection:ReturnType<typeof inspectPPTX>|undefined,layouts:Awaited<ReturnType<typeof writePPTX>>|undefined;progress('writing-document');
 try{
  if(request.brief.format==='pptx'){renderInput=path.join(stage,'document.pptx');layouts=await writePPTX(renderInput,request,plan,pages,media,d,options.signal,overflowObserver);inspection=inspectPPTX(await fs.readFile(renderInput),pages,d);}
  else if(['docx','pdf'].includes(request.brief.format)){renderInput=path.join(stage,'document.docx');await writeDOCX(renderInput,request,pages,media,d,options.signal,overflowObserver);}
  else{for(const page of pages)layoutPage(page,layoutDesign,media,true,overflowObserver);renderInput=path.join(stage,'document.html');}
 }catch(error){
  if((error as {code?:string})?.code==='content_overflow'&&options.onContentOverflow&&actualOverflow){try{options.onContentOverflow(diagnoseContentOverflow(request,plan,pages,media,layoutDesign,officeDocument,actualOverflow));}catch{/* Best-effort formal diagnosis never replaces the original error. */}}
  throw error;
 }
 progress('rendering-pdf');const rendered=await renderPDF(renderInput,stage,options.sofficePath??'soffice',options.pdfRendererPath??'pdftoppm',plan.pages.length,options.signal);if(/Dev|alpha|beta/i.test(rendered.rendererVersion))warnings.push('The current LibreOffice renderer is a development build ('+rendered.rendererVersion+'); release-runtime compatibility remains pending.');progress('verifying-output');let styleGuidePath:string|undefined,styleGuideText:string|undefined,pptxHash:string|undefined;if(inspection&&layouts){pptxHash=sha256(await fs.readFile(path.join(stage,'document.pptx')));styleGuidePath='style-guide.md';styleGuideText=styleGuide(request,plan,pages,d,inspection,layouts,pptxHash,rendered.previews,rendered.rendererVersion);await fs.writeFile(path.join(stage,styleGuidePath),styleGuideText);}
 // Converters may leave font caches or other private scratch entries in HOME.
 // Publish only declared artifacts, and never follow a link while hashing them.
 const artifactDirectories=new Set(['assets','sources','previews']);
 const artifactFiles=new Set(['document.html','document.md','document.pdf','arranged.html','arranged.md','sources.md',...(request.brief.format==='pptx'?['document.pptx','style-guide.md']:['docx','pdf'].includes(request.brief.format)?['document.docx']:[])]);
 for(const entry of await fs.readdir(stage,{withFileTypes:true})){
  if(!artifactDirectories.has(entry.name)&&!artifactFiles.has(entry.name)){await fs.rm(path.join(stage,entry.name),{recursive:true,force:true});continue;}
  if(entry.isSymbolicLink()||(artifactDirectories.has(entry.name)?!entry.isDirectory():!entry.isFile()))fail('unsafe_output','Generated artifacts must be ordinary files and directories.');
 }
 const outputs:OutputFile[]=[];const relativeOutput=path.relative(root,destination).split(path.sep).join('/');const walk=async(dir:string,prefix=''):Promise<void>=>{for(const entry of await fs.readdir(dir,{withFileTypes:true})){const relative=prefix+entry.name;if(entry.isSymbolicLink()||(!entry.isDirectory()&&!entry.isFile()))fail('unsafe_output','Generated artifacts must be ordinary files and directories.');if(entry.isDirectory())await walk(path.join(dir,entry.name),relative+'/');else{const bytes=await fs.readFile(path.join(dir,entry.name));const kind=relative==='style-guide.md'?'style-guide':relative==='sources.md'?'sources':relative.startsWith('arranged.')?'arranged-'+path.extname(relative).slice(1):relative.startsWith('sources/')?'source-file':relative.startsWith('previews/')?'preview':relative.startsWith('assets/')?'asset':path.extname(relative).slice(1);outputs.push({relativePath:relativeOutput+'/'+relative,kind,sha256:sha256(bytes)});}}};await walk(stage);
 const guide=outputs.find(output=>output.kind==='style-guide');
 if(pptxHash!==undefined&&outputs.find(output=>output.kind==='pptx')?.sha256!==pptxHash)fail('output_changed','The generated PPTX changed before publication.');
 if(styleGuideText!==undefined&&guide?.sha256!==sha256(Buffer.from(styleGuideText)))fail('output_changed','The generated style guide changed before publication.');
 if(styleGuideText!==undefined&&Buffer.byteLength(styleGuideText)>512*1024)styleGuideText=undefined;
 abort(options.signal);await fs.rename(stage,destination);published=true;return {requestId:request.id,inputVersion:request.snapshot.version,plan,outputs,previewPaths:rendered.previews.map(p=>relativeOutput+'/'+p),...(styleGuidePath?{styleGuidePath:relativeOutput+'/'+styleGuidePath,...(styleGuideText!==undefined?{styleGuideText}:{})}:{}),warnings};
 }finally{if(!published)await fs.rm(stage,{recursive:true,force:true});}}
export async function renderGeneration(input:GenerationRequest,inputPlan:GenerationPlan,options:RenderOptions):Promise<GenerationResult>{return renderGenerationInternal(input,inputPlan,options,false);}
export async function generate(request:GenerationRequest,adapter:Pick<ModelAdapter,'complete'>,options:RenderOptions):Promise<GenerationResult>{const immutable=snapshotRequest(request);const edited=(immutable as GenerationRequest&{plan?:GenerationPlan}).plan;let plan:GenerationPlan;if(edited){try{plan=validatePlan(edited,immutable);}catch(error){reportPlanRejection(error,edited,immutable,options);throw error;}}else plan=await planGeneration(immutable,adapter,options.signal,options);return await renderGenerationInternal(immutable,plan,options,!edited&&immutable.brief.format==='pptx');}
