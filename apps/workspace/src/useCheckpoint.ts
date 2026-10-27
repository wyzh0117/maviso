import { useEffect,useRef } from 'react';
import type { DocumentSnapshot } from '../../../packages/contracts/src/index.ts';
import { request,messageOf } from './bridge.ts';
/** Serial private recovery writes; never writes the user's standard document. */
export function useCheckpoint(doc:DocumentSnapshot|undefined,documentRef:string|undefined,dirty:boolean,report:(message:string)=>void){
 const pending=useRef<{documentRef:string;snapshot:DocumentSnapshot}|undefined>(undefined),inflight=useRef(false),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),reportRef=useRef(report);reportRef.current=report;
 async function flush(){if(inflight.current)return;inflight.current=true;try{while(pending.current){const next=pending.current;pending.current=undefined;try{await request('document.checkpoint',next)}catch(e){reportRef.current(`恢复备份失败；请手动保存：${messageOf(e)}`);break;}}}finally{inflight.current=false;}}
 useEffect(()=>{clearTimeout(timer.current);if(!doc||!documentRef||!dirty){if(pending.current?.documentRef===documentRef)pending.current=undefined;return;}pending.current={documentRef,snapshot:structuredClone(doc)};timer.current=setTimeout(()=>void flush(),700);return()=>clearTimeout(timer.current)},[doc?.version,doc?.id,documentRef,dirty]);
}
