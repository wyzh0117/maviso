/** Runtime data contracts. These are NOT a user project/file format. */
export type Theme = 'light' | 'dark';
export type MediaCaptureState = 'link_only' | 'resolving' | 'downloading' | 'verifying' | 'verified' | 'unverified' | 'failed' | 'cancelled';
export type MediaKind = 'image' | 'video' | 'audio' | 'web';
export type BlockKind = 'paragraph' | 'heading' | 'list' | 'table' | 'image' | 'video' | 'audio' | 'quote' | 'object';
export interface SourceRef { id:string; title:string; url?:string; relativePath?:string; capturedAt:string; locator?:string; excerpt?:string; contextBefore?:string; contextAfter?:string }
export interface MediaVerification { checkedAt:string; toolVersions:Record<string,string>; sha256:string; decoded:boolean; expectedDuration?:number; actualDuration?:number; expectedTracks?:string[]; actualTracks?:string[]; fragmentsComplete?:boolean; reasons:string[] }
export interface MediaAsset { id:string; kind:MediaKind; title:string; summary?:string; sourceId?:string; relativePath?:string; url?:string; captureURL?:string; posterPath?:string; state:MediaCaptureState; duration?:number; videoRange?:{start:number;end:number}; error?:string; verification?:MediaVerification }
export function validVideoRange(range:MediaAsset['videoRange'],duration?:number):boolean {
  return !!range&&Number.isFinite(range.start)&&Number.isFinite(range.end)&&range.start>=0&&range.end>range.start
    &&(duration===undefined||Number.isFinite(duration)&&range.end<=duration);
}
export interface ContentBlock { id:string; kind:BlockKind; html:string; sourceId?:string; mediaId?:string; review?:string }
export interface Section { id:string; title:string; blocks:ContentBlock[] }
export interface OriginalFile { relativePath:string; sha256:string; format:string }
export interface ImportIssue { code:string; severity:'info'|'review'|'error'; message:string; sourceLocator?:string; blockId?:string; originalPath?:string }
export interface DocumentSnapshot { id:string; version:number; title:string; subtitle?:string; generationDraft?:GenerationBrief; sections:Section[]; sources:SourceRef[]; media:MediaAsset[]; originals:OriginalFile[]; issues:ImportIssue[] }
export interface ImportResult { snapshot:DocumentSnapshot; issues:ImportIssue[]; provenance:{inputSha256:string;originalPath:string;detectedFormat:string;converterVersion?:string;parserVersion:string;sourcePreview?:string}; coverage:Record<string,number> }
export type OutputFormat='pptx'|'docx'|'pdf'|'html'|'md';
export type GenerationTone='professional'|'conversational'|'academic'|'inspirational';
export interface GenerationBrief { format:OutputFormat; audience:string; takeaway:string; targetPages:number; durationMinutes?:number; tone?:GenerationTone; requiredBlockIds:string[]; mustKeep:string; exclude:string; visualDescription:string; accentColor?:string; contentBalance:'text'|'balanced'|'images'; referenceImageIds:string[]; aspectRatio:'16:9'|'4:3'; fontPreference?:string; notes?:string; pageSize:'A4'|'Letter' }
export interface PlanPage { id:string; title:string; body:string[]; blockIds:string[]; sourceIds:string[]; mediaIds:string[]; layout:'title'|'text'|'image'|'table'|'summary'; review?:string }
export interface GenerationPlan { title:string; pages:PlanPage[]; visualDesign?:{backgroundColor:string;textColor:string;accentColor:string;rationale:string} }
export interface GenerationRequest { id:string; snapshot:DocumentSnapshot; brief:GenerationBrief; connectionId:string; plan?:GenerationPlan }
export interface OutputFile { relativePath:string; kind:string; sha256:string }
export interface GenerationResult { requestId:string; inputVersion:number; plan:GenerationPlan; outputs:OutputFile[]; previewPaths:string[]; styleGuidePath?:string; styleGuideText?:string; warnings:string[] }
export type JobStatus='queued'|'running'|'succeeded'|'failed'|'cancelled';
export interface JobEvent { jobId:string; stage:string; status:JobStatus; progress?:{completed:number;total?:number;unit:string}; message?:string }
export interface JobRecord extends JobEvent { kind:string; inputVersion?:number; createdAt:string; updatedAt:string; result?:unknown; error?:{code:string;message:string;retryable:boolean;httpStatus?:number} }
export interface FileEntry { ref:string; name:string; isDirectory:boolean; supported:boolean; size?:number }

function id():string { return globalThis.crypto.randomUUID(); }
export function newDocument(title:string):DocumentSnapshot {
  return {id:id(),version:1,title,sections:[{id:id(),title:'正文',blocks:[]}],sources:[],media:[],originals:[],issues:[]};
}
export function isGenerationDraft(value:unknown):value is GenerationBrief {
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const draft=value as Record<string,unknown>;
  const text=['audience','takeaway','mustKeep','exclude','visualDescription'];
  const optional=['accentColor','fontPreference','notes'];
  const shortText=(v:unknown)=>typeof v==='string'&&v.length<=10000;
  const ids=(v:unknown,limit:number)=>Array.isArray(v)&&v.length<=limit&&v.every(id=>typeof id==='string'&&id.length<=512);
  const allowed=new Set([...text,...optional,'format','targetPages','durationMinutes','tone','requiredBlockIds','referenceImageIds','contentBalance','aspectRatio','pageSize']);
  return Object.keys(draft).every(key=>allowed.has(key))
    &&text.every(key=>shortText(draft[key]))
    &&optional.every(key=>draft[key]===undefined||shortText(draft[key]))
    &&(draft.tone===undefined||['professional','conversational','academic','inspirational'].includes(String(draft.tone)))
    &&['pptx','docx','pdf','html','md'].includes(String(draft.format))
    &&Number.isSafeInteger(draft.targetPages)
    &&(draft.durationMinutes===undefined||Number.isSafeInteger(draft.durationMinutes))
    &&ids(draft.requiredBlockIds,20000)&&ids(draft.referenceImageIds,4)
    &&['text','balanced','images'].includes(String(draft.contentBalance))
    &&['16:9','4:3'].includes(String(draft.aspectRatio))
    &&['A4','Letter'].includes(String(draft.pageSize));
}
export function assertDocument(doc:DocumentSnapshot):void {
  if(!doc || !doc.id || !Number.isSafeInteger(doc.version) || doc.version<1 || typeof doc.title!=='string' || (doc.subtitle!==undefined&&(typeof doc.subtitle!=='string'||doc.subtitle.length>4000)) || !Array.isArray(doc.sections) || !Array.isArray(doc.sources) || !Array.isArray(doc.media) || !Array.isArray(doc.originals) || !Array.isArray(doc.issues)) throw new Error('Invalid document structure');
  if(doc.generationDraft!==undefined&&!isGenerationDraft(doc.generationDraft))throw new Error('Invalid saved generation requirements');
  const all=new Set<string>();
  const add=(x:string)=>{if(!x||all.has(x))throw new Error('Invalid or duplicate ID: '+x);all.add(x);};
  const sources=new Set(doc.sources.map(x=>x.id)), media=new Set(doc.media.map(x=>x.id));
  for(const s of doc.sources)add(s.id);
  for(const m of doc.media){add(m.id);if(m.sourceId&&!sources.has(m.sourceId))throw new Error('Unknown media source');if(m.videoRange!==undefined&&(m.kind!=='video'||!validVideoRange(m.videoRange,m.duration)))throw new Error('Invalid video range');}
  let count=0;
  for(const s of doc.sections){add(s.id);if(typeof s.title!=='string'||!Array.isArray(s.blocks))throw new Error('Invalid section');for(const b of s.blocks){add(b.id);if(++count>20_000||typeof b.html!=='string'||b.html.length>4_000_000)throw new Error('Document exceeds supported limits');if(b.review!==undefined&&(typeof b.review!=='string'||b.review.length>4000))throw new Error('Invalid block review');if(b.mediaId&&!media.has(b.mediaId))throw new Error('Unknown media reference');if(b.sourceId&&!sources.has(b.sourceId))throw new Error('Unknown source reference');}}
}
export function reviseDocument(doc:DocumentSnapshot,change:(draft:DocumentSnapshot)=>void):DocumentSnapshot {
  const next=structuredClone(doc);change(next);next.id=doc.id;next.version=doc.version+1;assertDocument(next);return next;
}
export function freezeSnapshot(doc:DocumentSnapshot):DocumentSnapshot {
  assertDocument(doc);const result=structuredClone(doc);
  const freeze=(o:unknown):void=>{if(o&&typeof o==='object'){Object.freeze(o);for(const v of Object.values(o))freeze(v);}};
  freeze(result);return result;
}
/**
 * The single readiness rule for a generation request: the brief facts that must
 * hold before either entry point may offer generation. It stays document
 * independent on purpose — the document-bound checks (must-keep blocks, visual
 * references) live on in validateBrief — and callers hand it an effectiveBrief,
 * so format, tone and duration already follow the chosen output.
 */
export function briefProblem(brief:GenerationBrief):string|undefined {
  if(!brief.takeaway?.trim())return 'Takeaway is required';
  if(!Number.isInteger(brief.targetPages)||brief.targetPages<1||brief.targetPages>40)return 'Target pages must be between 1 and 40';
  if(brief.tone!==undefined&&!['professional','conversational','academic','inspirational'].includes(brief.tone))return 'Unsupported generation tone';
  if(brief.accentColor&&!/^#[0-9a-f]{6}$/i.test(brief.accentColor))return 'Accent color must be a six-digit hex value';
  if(brief.durationMinutes!==undefined&&(!Number.isFinite(brief.durationMinutes)||brief.durationMinutes<=0||brief.durationMinutes>240))return 'Duration must be 1–240 minutes';
  if(!['pptx','docx','pdf','html','md'].includes(brief.format))return 'Unsupported output format';
  return;
}
export function validateBrief(brief:GenerationBrief,doc:DocumentSnapshot):void {
  assertDocument(doc);
  const problem=briefProblem(brief);
  if(problem)throw new Error(problem);
  const blocks=new Set(doc.sections.flatMap(s=>s.blocks.map(b=>b.id)));
  if(!Array.isArray(brief.requiredBlockIds)||brief.requiredBlockIds.some(id=>!blocks.has(id)))throw new Error('Required block is not in this document');
  const images=new Set(doc.media.filter(m=>m.kind==='image'&&m.relativePath&&m.state==='verified').map(m=>m.id));
  if(!Array.isArray(brief.referenceImageIds)||brief.referenceImageIds.some(id=>!images.has(id)))throw new Error('Reference image is unavailable');
}
