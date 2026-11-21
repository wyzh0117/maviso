import { useCallback, useEffect, useRef, useState } from 'react';
import type { JobRecord } from '../../../packages/contracts/src/index.ts';
import {TaskSlots,acceptJobUpdate,isTerminal} from './jobs.ts';
import { request,on,messageOf } from './bridge.ts';
export type JobCompletion=(result:unknown,job:JobRecord)=>void;
export type JobAccepted=(job:JobRecord)=>void;
const stoppedMessage='本地任务进程已停止；未完成的结果未应用，输入和草稿已保留，可以重试。';
export function useJobs(report:(message:string)=>void){
 const [jobs,setJobs]=useState<Record<string,JobRecord>>({});
 const records=useRef<Record<string,JobRecord>>({}),callbacks=useRef(new Map<string,JobCompletion>()),handled=useRef(new Set<string>()),slots=useRef(new TaskSlots()),pollWarnings=useRef(new Set<string>()),early=useRef(new Map<string,JobRecord>()),epoch=useRef(0);
 const reportRef=useRef(report);reportRef.current=report;
 const accept=useCallback((incoming:JobRecord)=>{
  if(!incoming?.jobId)return;const previous=records.current[incoming.jobId];
  // A terminal result is immutable, including worker-stop failure. A queued old
  // success cannot revive it. Reusing the canonical record still permits a
  // completion callback installed just after an early terminal event.
  const job=acceptJobUpdate(previous,incoming)?incoming:previous!;
  slots.current.finish(job);records.current[job.jobId]=job;setJobs({...records.current});
  if(isTerminal(job)&&!handled.current.has(job.jobId)){
   const callback=callbacks.current.get(job.jobId);if(!callback)return;
   handled.current.add(job.jobId);callbacks.current.delete(job.jobId);
   if(job.status==='succeeded'){try{callback(job.result,job)}catch(e){reportRef.current(messageOf(e))}}
   else if(job.status==='failed')reportRef.current(job.error?.message??job.message??'任务失败，输入已保留。');
  }
 },[]);
 useEffect(()=>on<JobRecord>('job.updated',job=>{
  if(!job?.jobId)return;
  if(records.current[job.jobId]||callbacks.current.has(job.jobId)){accept(job);return;}
  // A worker can emit before tasks.start replies. Buffer only; unknown/stale
  // IDs must not enter the UI's running set or block Close after a restart.
  const old=early.current.get(job.jobId);if(acceptJobUpdate(old,job))early.current.set(job.jobId,job);
  if(early.current.size>128)early.current.delete(early.current.keys().next().value!);
 }),[accept]);
 useEffect(()=>on('worker.stopped',()=>{
  epoch.current++;const pending=slots.current.slots.size>0;slots.current.clear();callbacks.current.clear();early.current.clear();pollWarnings.current.clear();
  const next={...records.current};let interrupted=false;
  for(const [id,job]of Object.entries(next))if(!isTerminal(job)){
   const {result:_uncommitted,...rest}=job;next[id]={...rest,status:'failed',stage:'worker_stopped',updatedAt:new Date().toISOString(),error:{code:'worker_stopped',message:stoppedMessage,retryable:true}};handled.current.add(id);interrupted=true;
  }
  records.current=next;setJobs(next);if(pending||interrupted)reportRef.current(stoppedMessage);
 }),[]);
 useEffect(()=>{
  const timer=setInterval(()=>{const currentEpoch=epoch.current;for(const job of Object.values(records.current))if(!isTerminal(job))request<JobRecord>('tasks.get',{jobId:job.jobId}).then(value=>{
   if(currentEpoch!==epoch.current)return;pollWarnings.current.delete(job.jobId);accept(value);
  }).catch(e=>{if(currentEpoch!==epoch.current)return;if(!pollWarnings.current.has(job.jobId)){pollWarnings.current.add(job.jobId);reportRef.current(`暂时无法查询任务状态，尚未确认完成：${messageOf(e)}`)}});},2000);
  return()=>clearInterval(timer);
 },[accept]);
 const run=useCallback(async(kind:string,input:unknown,documentRef:string|undefined,slot:string,complete:JobCompletion,onAccepted?:JobAccepted)=>{
  if(!slots.current.reserve(slot))return;const currentEpoch=epoch.current;
  try{
   const job=await request<JobRecord>('tasks.start',{kind,input,documentRef});
   if(currentEpoch!==epoch.current){early.current.delete(job.jobId);throw Object.assign(new Error(stoppedMessage),{code:'worker_stopped'});}
   const buffered=early.current.get(job.jobId);early.current.delete(job.jobId);const accepted=buffered??job;
   slots.current.bind(slot,job.jobId);callbacks.current.set(job.jobId,complete);
   try{onAccepted?.(accepted)}catch(error){reportRef.current(messageOf(error))}
   accept(accepted);return records.current[job.jobId];
  }catch(e){if(currentEpoch===epoch.current){slots.current.release(slot);reportRef.current(messageOf(e));}throw e;}
 },[accept]);
 const cancel=useCallback(async(jobId:string)=>{
  if(records.current[jobId]&&isTerminal(records.current[jobId]))return;const currentEpoch=epoch.current;
  try{await request('tasks.cancel',{jobId});if(currentEpoch!==epoch.current)return;const actual=await request<JobRecord>('tasks.get',{jobId});if(currentEpoch===epoch.current)accept(actual);}
  catch(e){if(currentEpoch===epoch.current)reportRef.current(messageOf(e))}
 },[accept]);
 const hasPendingStarts=useCallback((slot?:string)=>slot===undefined?[...slots.current.slots.values()].some(id=>id===undefined):slots.current.slots.has(slot)&&slots.current.slots.get(slot)===undefined,[]);
 const getActiveJobs=useCallback(()=>Object.values(records.current).filter(job=>!isTerminal(job)),[]);
 const getSlotJob=useCallback((slot:string)=>{const id=slots.current.slots.get(slot);return id?records.current[id]:undefined},[]);
 return {jobs,run,cancel,hasPendingStarts,getActiveJobs,getSlotJob};
}
