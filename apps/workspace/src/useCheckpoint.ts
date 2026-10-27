import { useCallback,useEffect,useRef } from 'react';
import type { DocumentSnapshot } from '../../../packages/contracts/src/index.ts';
import { request,messageOf } from './bridge.ts';
import {CheckpointQueue} from './checkpoint-queue.ts';
/** Serial private recovery writes; never writes the user's standard document. */
export function useCheckpoint(doc:DocumentSnapshot|undefined,documentRef:string|undefined,dirty:boolean,report:(message:string)=>void){
 const queue=useRef<CheckpointQueue|undefined>(undefined),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),reportRef=useRef(report);reportRef.current=report;
 if(!queue.current)queue.current=new CheckpointQueue(value=>request('document.checkpoint',{documentRef:value.documentRef,snapshot:value.snapshot}));
 const flushLatest=useCallback(async(snapshot:DocumentSnapshot|undefined,ref:string|undefined)=>{clearTimeout(timer.current);if(snapshot&&ref)queue.current!.enqueue({documentRef:ref,snapshot});await queue.current!.flush()},[]);
 useEffect(()=>{clearTimeout(timer.current);if(!doc||!documentRef)return;if(!dirty){queue.current!.discard(documentRef,doc.version);return;}queue.current!.enqueue({documentRef,snapshot:doc});timer.current=setTimeout(()=>void queue.current!.flush().catch(e=>reportRef.current(`恢复备份失败；请手动保存：${messageOf(e)}`)),700);return()=>clearTimeout(timer.current)},[doc?.version,doc?.id,documentRef,dirty]);
 return flushLatest;
}
