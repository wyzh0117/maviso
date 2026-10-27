import { useCallback, useEffect, useRef, useState } from 'react';
import type { JobRecord } from '../../../packages/contracts/src/index.ts';
import {TaskSlots,acceptJobUpdate} from './jobs.ts';
import { request,on,messageOf } from './bridge.ts';
export type JobCompletion=(result:unknown,job:JobRecord)=>void;
export function useJobs(report:(message:string)=>void){
 const [jobs,setJobs]=useState<Record<string,JobRecord>>({});const records=useRef<Record<string,JobRecord>>({}),callbacks=useRef(new Map<string,JobCompletion>()),handled=useRef(new Set<string>()),slots=useRef(new TaskSlots()),pollWarnings=useRef(new Set<string>());const reportRef=useRef(report);reportRef.current=report;
 const accept=useCallback((job:JobRecord)=>{if(!job?.jobId)return;const previous=records.current[job.jobId];if(!acceptJobUpdate(previous,job))return;slots.current.finish(job);records.current[job.jobId]=job;setJobs({...records.current});if(['succeeded','failed','cancelled'].includes(job.status)&&!handled.current.has(job.jobId)){const callback=callbacks.current.get(job.jobId);if(!callback)return;handled.current.add(job.jobId);callbacks.current.delete(job.jobId);if(job.status==='succeeded'){try{callback(job.result,job)}catch(e){reportRef.current(messageOf(e))}}else if(job.status==='failed')reportRef.current(job.error?.message??job.message??'任务失败，输入已保留。');}},[]);
 useEffect(()=>on<JobRecord>('job.updated',accept),[accept]);
 useEffect(()=>{const timer=setInterval(()=>{for(const job of Object.values(records.current))if(['queued','running'].includes(job.status))request<JobRecord>('tasks.get',{jobId:job.jobId}).then(value=>{pollWarnings.current.delete(job.jobId);accept(value)}).catch(e=>{if(!pollWarnings.current.has(job.jobId)){pollWarnings.current.add(job.jobId);reportRef.current(`暂时无法查询任务状态，尚未确认完成：${messageOf(e)}`)}});},2000);return()=>clearInterval(timer)},[accept]);
 const run=useCallback(async(kind:string,input:unknown,documentRef:string|undefined,slot:string,complete:JobCompletion)=>{if(!slots.current.reserve(slot))return;try{const job=await request<JobRecord>('tasks.start',{kind,input,documentRef});slots.current.bind(slot,job.jobId);callbacks.current.set(job.jobId,complete);accept(records.current[job.jobId]??job);return job;}catch(e){slots.current.release(slot);reportRef.current(messageOf(e));throw e;}},[accept]);
 const cancel=useCallback(async(jobId:string)=>{try{await request('tasks.cancel',{jobId});const actual=await request<JobRecord>('tasks.get',{jobId});accept(actual);}catch(e){reportRef.current(messageOf(e))}},[accept]);
 return {jobs,run,cancel};
}
