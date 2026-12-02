import {randomUUID} from 'node:crypto';
import {closeSync,chmodSync,fchmodSync,fsyncSync,lstatSync,openSync,renameSync,rmSync,writeSync} from 'node:fs';
import {join} from 'node:path';
import {MAX_PLAN_DIAGNOSIS_BYTES as GENERATION_MAX,PLAN_REJECTION_SCHEMA,boundDiagnosisText,wellFormedDiagnosisText} from '../../../packages/generation/src/plan-diagnosis.ts';

export const PLAN_DIAGNOSIS_FILE='plan-validation-diagnosis.json';
export const MAX_PLAN_DIAGNOSIS_BYTES=GENERATION_MAX;
function record(value:unknown):value is Record<string,unknown>{return!!value&&typeof value==='object'&&!Array.isArray(value);}
function bounded(value:string,max:number):{text:string;truncated:boolean}{return boundDiagnosisText(value,max);}
function text(value:unknown,max:number):string|undefined{return typeof value==='string'?bounded(value,max).text:undefined;}
function integer(value:unknown):number|undefined{return typeof value==='number'&&Number.isSafeInteger(value)?value:undefined;}
function bool(value:unknown):boolean|undefined{return typeof value==='boolean'?value:undefined;}
function strings(value:unknown,maxItems:number,maxChars:number):string[]{return Array.isArray(value)?value.filter((entry):entry is string=>typeof entry==='string').slice(0,maxItems).map(entry=>bounded(entry,maxChars).text):[];}
function boundedField(source:Record<string,unknown>,key:string,max:number):{text:string|undefined;truncated:boolean}{
 const value=source[key],result=typeof value==='string'?bounded(value,max):undefined;
 return {text:result?.text,truncated:result?bool(source[key+'Truncated'])===true||result.truncated:true};
}
function unicodeSafeJSON(value:unknown):unknown{
 if(typeof value==='string')return wellFormedDiagnosisText(value);
 if(Array.isArray(value))return value.map(unicodeSafeJSON);
 if(record(value)){const result:Record<string,unknown>=Object.create(null);for(const [key,child] of Object.entries(value))result[wellFormedDiagnosisText(key)]=unicodeSafeJSON(child);return result;}
 return value;
}

function slimDiagnosis(diagnosis:unknown,originalBytes:number):Record<string,unknown>{
 const source=record(diagnosis)?diagnosis:{},first=record(source.firstFailure)?source.firstFailure:undefined,failures=Array.isArray(source.allFailures)?source.allFailures.filter(record):[],flags=first&&record(first.flags)?first.flags:{};
 const firstRaw=first?boundedField(first,'raw',600):undefined,firstNormalized=first?boundedField(first,'normalized',600):undefined;
 return {
  schema:PLAN_REJECTION_SCHEMA,
  capturedAt:text(source.capturedAt,80),
  code:'unsupported_body',
  requestId:text(source.requestId,200),
  inputVersion:integer(source.inputVersion),
  format:text(source.format,16),
  targetPages:integer(source.targetPages),
  pageCount:integer(source.pageCount),
  truncated:true,
  truncation:{reason:'maximum-file-bytes',maxBytes:MAX_PLAN_DIAGNOSIS_BYTES,originalBytes},
  firstFailure:first?{
   pageId:text(first.pageId,120),pageIndex:integer(first.pageIndex),itemIndex:integer(first.itemIndex),
   raw:firstRaw!.text,normalized:firstNormalized!.text,rawTruncated:firstRaw!.truncated,normalizedTruncated:firstNormalized!.truncated,
   nfkcChanged:bool(first.nfkcChanged),whitespaceChanged:bool(first.whitespaceChanged),
   flags:{htmlEntities:bool(flags.htmlEntities),htmlTags:bool(flags.htmlTags),curlyQuotes:bool(flags.curlyQuotes),typographicDashes:bool(flags.typographicDashes),zeroWidth:bool(flags.zeroWidth),tableSeparator:bool(flags.tableSeparator)},
   matchesBriefField:strings(first.matchesBriefField,8,80),matchesPlanMetadata:strings(first.matchesPlanMetadata,8,80),
   nearestEvidence:(Array.isArray(first.nearestEvidence)?first.nearestEvidence.filter(record):[]).slice(0,3).map(entry=>({partIndex:integer(entry.partIndex),kind:text(entry.kind,40),id:text(entry.id,120),field:text(entry.field,40),normalizedLength:integer(entry.normalizedLength),commonPrefix:integer(entry.commonPrefix),commonSuffix:integer(entry.commonSuffix),firstMismatch:integer(entry.firstMismatch),bodyWindow:text(entry.bodyWindow,240),evidenceWindow:text(entry.evidenceWindow,240)})),
   numbersNotInEvidence:strings(first.numbersNotInEvidence,20,120),urlsNotAdopted:strings(first.urlsNotAdopted,10,512)
  }:undefined,
  allFailures:failures.slice(0,10).map(entry=>{const raw=boundedField(entry,'raw',240),normalized=boundedField(entry,'normalized',240);return {pageId:text(entry.pageId,120),pageIndex:integer(entry.pageIndex),itemIndex:integer(entry.itemIndex),raw:raw.text,normalized:normalized.text,rawTruncated:raw.truncated,normalizedTruncated:normalized.truncated,nfkcChanged:bool(entry.nfkcChanged),whitespaceChanged:bool(entry.whitespaceChanged)};}),
  allFailuresTruncated:bool(source.allFailuresTruncated)===true||failures.length>10,totalFailures:integer(source.totalFailures),
  requiredBlockIdsIncluded:bool(source.requiredBlockIdsIncluded),
  emptyPageCandidates:(Array.isArray(source.emptyPageCandidates)?source.emptyPageCandidates.filter(record):[]).slice(0,10).map(entry=>({pageId:text(entry.pageId,120),pageIndex:integer(entry.pageIndex)})),
  unvalidatedTail:record(source.unvalidatedTail)?{firstFailurePageIndex:integer(source.unvalidatedTail.firstFailurePageIndex),firstFailureItemIndex:integer(source.unvalidatedTail.firstFailureItemIndex),pagesAfterFailureNotChecked:integer(source.unvalidatedTail.pagesAfterFailureNotChecked),firstUncheckedPageIndex:integer(source.unvalidatedTail.firstUncheckedPageIndex)}:undefined,
  limits:{maxFileBytes:MAX_PLAN_DIAGNOSIS_BYTES},
  limitations:['Diagnosis exceeded the maximum file size and was deterministically truncated; the original unsupported_body error and job status are unchanged.']
 };
}

function ultraDiagnosis(diagnosis:unknown,originalBytes:number):Record<string,unknown>{
 const source=record(diagnosis)?diagnosis:{},first=record(source.firstFailure)?source.firstFailure:{};
 return {schema:PLAN_REJECTION_SCHEMA,capturedAt:text(source.capturedAt,80),code:'unsupported_body',requestId:text(source.requestId,200),truncated:true,truncation:{reason:'maximum-file-bytes',maxBytes:MAX_PLAN_DIAGNOSIS_BYTES,originalBytes},firstFailure:{pageId:text(first.pageId,120),pageIndex:integer(first.pageIndex),itemIndex:integer(first.itemIndex)},allFailuresTruncated:true,totalFailures:integer(source.totalFailures),limitations:['Diagnosis exceeded the maximum file size; only bounded identifiers were retained.']};
}

/** Returns Unicode-well-formed JSON bounded by the formal-only 256 KiB UTF-8
 * limit. Oversized input is replaced by a smaller valid document with a true
 * root marker rather than being cut mid-string or mid-surrogate. */
export function serializePlanDiagnosis(diagnosis:unknown):{json:string;truncated:boolean}{
 let original='',serialized='';
 try{
  original=JSON.stringify(diagnosis,null,2)??'';
  if(original&&Buffer.byteLength(original,'utf8')<=MAX_PLAN_DIAGNOSIS_BYTES)serialized=JSON.stringify(unicodeSafeJSON(JSON.parse(original)),null,2);
 }catch{original='';serialized='';}
 const originalBytes=original?Buffer.byteLength(original,'utf8'):0;
 if(serialized&&Buffer.byteLength(serialized,'utf8')<=MAX_PLAN_DIAGNOSIS_BYTES)return {json:serialized,truncated:false};
 const slim=JSON.stringify(slimDiagnosis(diagnosis,originalBytes),null,2);
 if(Buffer.byteLength(slim,'utf8')<=MAX_PLAN_DIAGNOSIS_BYTES)return {json:slim,truncated:true};
 const ultra=JSON.stringify(ultraDiagnosis(diagnosis,originalBytes),null,2);
 if(Buffer.byteLength(ultra,'utf8')>MAX_PLAN_DIAGNOSIS_BYTES)throw new Error('Bounded plan diagnosis exceeded its fixed limit.');
 return {json:ultra,truncated:true};
}

/** Best-effort synchronous sink for the formal worker HOME only. The caller
 * decides whether this run is formal; failures are swallowed and never alter
 * validation, job state or retry behavior. */
export function writePlanDiagnosisFile(home:string|undefined,diagnosis:unknown):boolean{
 if(typeof home!=='string'||!home)return false;
 if(!record(diagnosis)||diagnosis.schema!==PLAN_REJECTION_SCHEMA||diagnosis.code!=='unsupported_body'||!record(diagnosis.firstFailure))return false;
 let temp:string|undefined;
 try{
  const homeStat=lstatSync(home);
  if(!homeStat.isDirectory()||homeStat.isSymbolicLink())return false;
  const target=join(home,PLAN_DIAGNOSIS_FILE);
  try{const existing=lstatSync(target);if(existing.isSymbolicLink()||!existing.isFile())return false;}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')return false;}
  const serialized=serializePlanDiagnosis(diagnosis),bytes=Buffer.from(serialized.json,'utf8');
  if(bytes.length>MAX_PLAN_DIAGNOSIS_BYTES)return false;
  temp=join(home,'.'+PLAN_DIAGNOSIS_FILE+'.'+process.pid+'.'+randomUUID()+'.tmp');
  const fd=openSync(temp,'wx',0o600);
  try{let offset=0;while(offset<bytes.length)offset+=writeSync(fd,bytes,offset,bytes.length-offset);fchmodSync(fd,0o600);fsyncSync(fd);}finally{closeSync(fd);}
  const written=lstatSync(temp);
  if(!written.isFile()||written.isSymbolicLink()||written.size>MAX_PLAN_DIAGNOSIS_BYTES)return false;
  chmodSync(temp,0o600);renameSync(temp,target);
  const final=lstatSync(target);
  if(!final.isFile()||final.isSymbolicLink()||final.size>MAX_PLAN_DIAGNOSIS_BYTES){try{rmSync(target,{force:true})}catch{}return false;}
  chmodSync(target,0o600);
  return true;
 }catch{return false;}
 finally{if(temp){try{rmSync(temp,{force:true})}catch{}}}
}
