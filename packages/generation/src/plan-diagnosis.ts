import type {GenerationRequest} from '../../contracts/src/index.ts';

/** Formal-only plan rejection diagnosis. It is derived from the already parsed
 * plan and the adopted request snapshot; it never carries messages, headers,
 * credentials, connection configuration or a provider response body. */
export const PLAN_REJECTION_SCHEMA='maviso.formal.plan-rejection.v1' as const;
export const PLAN_NORMALIZATION_DESCRIPTION='NFKC + \\s+ -> space + trim';
export const MAX_PLAN_DIAGNOSIS_BYTES=262144;
export const MAX_FAILURES=40;
export const MAX_FIRST_RAW_CHARS=6000;
export const MAX_FAILURE_RAW_CHARS=600;
export const MAX_EVIDENCE_CANDIDATES=3;
export const MAX_WINDOW_CHARS=240;

export interface EvidencePart{kind:'documentTitle'|'documentSubtitle'|'block'|'source';id:string;field:string;text:string}
export interface RejectionFlags{htmlEntities:boolean;htmlTags:boolean;curlyQuotes:boolean;typographicDashes:boolean;zeroWidth:boolean;tableSeparator:boolean}
export interface FailureSummary{pageId:string;pageIndex:number;itemIndex:number;raw:string;normalized:string;rawTruncated:boolean;normalizedTruncated:boolean;nfkcChanged:boolean;whitespaceChanged:boolean;flags:RejectionFlags}
export interface NearestEvidence{partIndex:number;kind:string;id:string;field:string;normalizedLength:number;commonPrefix:number;commonSuffix:number;firstMismatch:number;bodyWindow:string;evidenceWindow:string}
export interface FailureDetail extends FailureSummary{matchesBriefField:string[];matchesPlanMetadata:string[];nearestEvidence:NearestEvidence[];numbersNotInEvidence:string[];urlsNotAdopted:string[]}
export interface PlanRejectionDiagnosis{
 schema:typeof PLAN_REJECTION_SCHEMA;
 capturedAt:string;
 code:'unsupported_body';
 requestId:string;
 inputVersion:number;
 format:string;
 targetPages:number;
 pageCount:number;
 normalization:typeof PLAN_NORMALIZATION_DESCRIPTION;
 evidencePartCount:number;
 firstFailure:FailureDetail;
 allFailures:FailureSummary[];
 allFailuresTruncated:boolean;
 totalFailures:number;
 requiredBlockIdsIncluded:boolean;
 emptyPageCandidates:{pageId:string;pageIndex:number}[];
 unvalidatedTail:{firstFailurePageIndex:number;firstFailureItemIndex:number;pagesAfterFailureNotChecked:number;firstUncheckedPageIndex:number|null;itemsAfterFailureNotCheckedInSamePage:number};
 limits:{maxFailures:number;maxFirstRawChars:number;maxFailureRawChars:number;maxEvidenceCandidates:number;maxWindowChars:number;maxFileBytes:number};
 limitations:string[];
}
export interface PlanDiagnosisContext{
 evidence:EvidencePart[];
 adoptedUrls:Set<string>;
 supportedNumbers:Set<string>;
 normalize:(text:string)=>string;
 numbersIn:(text:string)=>string[];
 now?:()=>Date;
}

function record(value:unknown):value is Record<string,unknown>{return!!value&&typeof value==='object'&&!Array.isArray(value);}
const TRUNCATION_MARK='\u2026[truncated]';
const graphemes=new Intl.Segmenter('en',{granularity:'grapheme'});

/** Replace only unpaired surrogates; valid pairs and every other scalar stay unchanged. */
export function wellFormedDiagnosisText(value:string):string{
 let result='';for(let index=0;index<value.length;index++){
  const code=value.charCodeAt(index);
  if(code>=0xD800&&code<=0xDBFF){
   const next=index+1<value.length?value.charCodeAt(index+1):0;
   if(next>=0xDC00&&next<=0xDFFF){result+=value[index]+value[index+1];index++;}else result+='\uFFFD';
  }else result+=code>=0xDC00&&code<=0xDFFF?'\uFFFD':value[index];
 }
 return result;
}

/** Bound by Unicode scalars without splitting a grapheme. The marker is added
 * only for actual length truncation; U+FFFD replacement is not mislabeled. */
export function boundDiagnosisText(value:string,maxScalars:number):{text:string;truncated:boolean}{
 const safe=wellFormedDiagnosisText(value);let text='',count=0,truncated=false;
 for(const part of graphemes.segment(safe)){
  const length=Array.from(part.segment).length;
  if(count+length>maxScalars){truncated=true;break;}
  text+=part.segment;count+=length;
 }
 return {text:truncated?text+TRUNCATION_MARK:text,truncated};
}
function text(value:unknown,max:number):string{return typeof value==='string'?boundDiagnosisText(value,max).text:'';}
function bounded(value:string,max:number):{text:string;truncated:boolean}{return boundDiagnosisText(value,max);}
function uniqueBounded(values:string[],maxItems:number,maxChars:number):string[]{const seen=new Set<string>(),result:string[]=[];for(const value of values){if(result.length>=maxItems)break;const trimmed=bounded(value,maxChars).text;if(!seen.has(trimmed)){seen.add(trimmed);result.push(trimmed);}}return result;}

function flagsFor(raw:string):RejectionFlags{
 return {
  htmlEntities:/&(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/i.test(raw),
  htmlTags:/<\/?[a-z][^<>]*>/i.test(raw),
  curlyQuotes:/[\u2018\u2019\u201a\u201b\u201c\u201d\u201e\u201f]/.test(raw),
  typographicDashes:/[\u2012\u2013\u2014\u2015\u2212]/.test(raw),
  zeroWidth:/[\u200b\u200c\u200d\u2060\ufeff]/.test(raw),
  tableSeparator:/[|]/.test(raw)
 };
}

function windowFor(value:string,mismatch:number):string{
 const text=wellFormedDiagnosisText(value),center=Math.max(0,Math.min(mismatch,text.length)),radius=Math.floor(MAX_WINDOW_CHARS/2),start=Math.max(0,center-radius),end=Math.min(text.length,center+radius);let window='';
 for(const part of graphemes.segment(text)){
  const segmentStart=part.index,segmentEnd=segmentStart+part.segment.length;
  if(segmentEnd<=start)continue;if(segmentStart>=end)break;
  if(segmentStart>=start&&segmentEnd<=end)window+=part.segment;
 }
 return (start>0?'\u2026':'')+window+(end<text.length?'\u2026':'');
}

function nearestEvidence(normalized:string,evidence:EvidencePart[]):NearestEvidence[]{
 const candidates=evidence.map((part,partIndex)=>{
  const evidence=part.text,minimum=Math.min(normalized.length,evidence.length);
  let commonPrefix=0;while(commonPrefix<minimum&&normalized[commonPrefix]===evidence[commonPrefix])commonPrefix++;
  let commonSuffix=0;while(commonSuffix<minimum-commonPrefix&&normalized[normalized.length-1-commonSuffix]===evidence[evidence.length-1-commonSuffix])commonSuffix++;
  return {partIndex,kind:text(part.kind,40),id:text(part.id,120),field:text(part.field,80),normalizedLength:evidence.length,commonPrefix,commonSuffix,firstMismatch:commonPrefix,bodyWindow:windowFor(normalized,commonPrefix),evidenceWindow:windowFor(evidence,commonPrefix)};
 });
 candidates.sort((left,right)=>(right.commonPrefix+right.commonSuffix)-(left.commonPrefix+left.commonSuffix)||left.partIndex-right.partIndex);
 return candidates.slice(0,MAX_EVIDENCE_CANDIDATES);
}

interface Candidate{page:Record<string,unknown>;pageIndex:number;itemIndex:number;raw:string;normalized:string}

function summarize(candidate:Candidate,maxRawChars:number):FailureSummary{
 const nfkc=candidate.raw.normalize('NFKC'),raw=bounded(candidate.raw,maxRawChars),normalized=bounded(candidate.normalized,maxRawChars);
 return {pageId:text(candidate.page.id,120),pageIndex:candidate.pageIndex,itemIndex:candidate.itemIndex,raw:raw.text,normalized:normalized.text,rawTruncated:raw.truncated,normalizedTruncated:normalized.truncated,nfkcChanged:nfkc!==candidate.raw,whitespaceChanged:candidate.normalized!==nfkc,flags:flagsFor(candidate.raw)};
}

/** Diagnose only the validator's existing unsupported_body predicate. It does
 * not relax, replace or rerun validation, and it never mutates the plan or request. */
export function diagnoseUnsupportedBody(planValue:unknown,request:GenerationRequest,context:PlanDiagnosisContext):PlanRejectionDiagnosis{
 const plan=record(planValue)?planValue:{},pages=Array.isArray(plan.pages)?plan.pages as unknown[]:[],failures:Candidate[]=[];
 for(let pageIndex=0;pageIndex<pages.length;pageIndex++){
  const page=pages[pageIndex];if(!record(page)||!Array.isArray(page.body))continue;
  for(let itemIndex=0;itemIndex<page.body.length;itemIndex++){
   const raw=page.body[itemIndex];if(typeof raw!=='string')continue;
   const normalized=context.normalize(raw);if(normalized&&!context.evidence.some(part=>part.text.includes(normalized)))failures.push({page,pageIndex,itemIndex,raw,normalized});
  }
 }
 if(!failures.length)throw new Error('No unsupported_body failure is present in this plan.');
 const first=failures[0],firstPageBody=Array.isArray(first.page.body)?first.page.body.length:0,briefFields:[string,string|undefined][]=[['audience',request.brief.audience],['takeaway',request.brief.takeaway],['mustKeep',request.brief.mustKeep],['exclude',request.brief.exclude],['visualDescription',request.brief.visualDescription],['fontPreference',request.brief.fontPreference],['notes',request.brief.notes]];
 const matchesBriefField=briefFields.filter(([,value])=>typeof value==='string'&&value.trim()&&context.normalize(value)===first.normalized).map(([name])=>name);
 const matchesPlanMetadata:string[]=[];
 if(record(plan)&&text(plan.title,240)&&context.normalize(text(plan.title,240))===first.normalized)matchesPlanMetadata.push('planTitle');
 if(context.normalize(text(first.page.title,240))===first.normalized)matchesPlanMetadata.push('pageTitle');
 if(record(plan.visualDesign)&&typeof plan.visualDesign.rationale==='string'&&context.normalize(plan.visualDesign.rationale)===first.normalized)matchesPlanMetadata.push('visualRationale');
 const numbersNotInEvidence=uniqueBounded(context.numbersIn(first.raw).filter(token=>!context.supportedNumbers.has(token)),20,120);
 const urlsNotAdopted=uniqueBounded((first.raw.match(/https?:\/\/[^\s<>"']+/g)??[]).filter(url=>!context.adoptedUrls.has(url)),10,512);
 const requiredBlockIdsIncluded=(()=>{const included=new Set<string>();for(const page of pages){if(!record(page)||!Array.isArray(page.blockIds))continue;for(const id of page.blockIds)if(typeof id==='string')included.add(id);}return request.brief.requiredBlockIds.every(id=>included.has(id));})();
 const emptyPageCandidates:{pageId:string;pageIndex:number}[]=[];
 for(let pageIndex=0;pageIndex<pages.length;pageIndex++){
  const page=pages[pageIndex];if(!record(page))continue;
  const blockIds=Array.isArray(page.blockIds)?page.blockIds:[],mediaIds=Array.isArray(page.mediaIds)?page.mediaIds:[],body=Array.isArray(page.body)?page.body:[];
  if(blockIds.length===0&&mediaIds.length===0&&body.every(item=>typeof item!=='string'||!item.trim()))emptyPageCandidates.push({pageId:text(page.id,120),pageIndex});
 }
 const included=failures.slice(0,MAX_FAILURES).map(candidate=>summarize(candidate,MAX_FAILURE_RAW_CHARS));
 const diagnosis:PlanRejectionDiagnosis={
  schema:PLAN_REJECTION_SCHEMA,
  capturedAt:(context.now?.()??new Date()).toISOString(),
  code:'unsupported_body',
  requestId:text(request.id,200),
  inputVersion:request.snapshot.version,
  format:request.brief.format,
  targetPages:request.brief.targetPages,
  pageCount:pages.length,
  normalization:PLAN_NORMALIZATION_DESCRIPTION,
  evidencePartCount:context.evidence.length,
  firstFailure:{...summarize(first,MAX_FIRST_RAW_CHARS),matchesBriefField,matchesPlanMetadata,nearestEvidence:nearestEvidence(first.normalized,context.evidence),numbersNotInEvidence,urlsNotAdopted},
  allFailures:included,
  allFailuresTruncated:failures.length>MAX_FAILURES,
  totalFailures:failures.length,
  requiredBlockIdsIncluded,
  emptyPageCandidates,
  unvalidatedTail:{firstFailurePageIndex:first.pageIndex,firstFailureItemIndex:first.itemIndex,pagesAfterFailureNotChecked:Math.max(0,pages.length-first.pageIndex-1),firstUncheckedPageIndex:first.pageIndex+1<pages.length?first.pageIndex+1:null,itemsAfterFailureNotCheckedInSamePage:Math.max(0,firstPageBody-first.itemIndex-1)},
  limits:{maxFailures:MAX_FAILURES,maxFirstRawChars:MAX_FIRST_RAW_CHARS,maxFailureRawChars:MAX_FAILURE_RAW_CHARS,maxEvidenceCandidates:MAX_EVIDENCE_CANDIDATES,maxWindowChars:MAX_WINDOW_CHARS,maxFileBytes:MAX_PLAN_DIAGNOSIS_BYTES},
  limitations:[
   'Captured only in formal acceptance scope; no request messages, headers, credentials, connection configuration, or provider response body.',
   'This diagnosis does not replace product validation; the original unsupported_body error, code, message and job status are unchanged.',
   'Content fields are bounded and any truncation is marked explicitly; diagnosis collection is best-effort and never retries.'
  ]
 };
 return diagnosis;
}
