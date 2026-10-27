import type { JobRecord } from '../../../packages/contracts/src/index.ts';
export const isTerminal=(job:JobRecord)=>['succeeded','failed','cancelled'].includes(job.status);
export function acceptJobUpdate(previous:JobRecord|undefined,next:JobRecord):boolean{return !previous||!isTerminal(previous);}
export class TaskSlots {slots=new Map<string,string|undefined>();reserve(slot:string):boolean{if(this.slots.has(slot))return false;this.slots.set(slot,undefined);return true;}bind(slot:string,jobId:string):void{this.slots.set(slot,jobId)}release(slot:string):void{this.slots.delete(slot)}clear():void{this.slots.clear()}finish(job:JobRecord):void{if(isTerminal(job))for(const [slot,id]of this.slots)if(id===job.jobId)this.slots.delete(slot)}}
