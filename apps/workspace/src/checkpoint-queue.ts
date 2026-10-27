import type {DocumentSnapshot} from '../../../packages/contracts/src/index.ts';
export interface Checkpoint {documentRef:string;snapshot:DocumentSnapshot}
/** One serial recovery lane, with latest-version coalescing per document. */
export class CheckpointQueue {
 #pending=new Map<string,Checkpoint>();#running?:Promise<void>;#send:(value:Checkpoint)=>Promise<unknown>;
 constructor(send:(value:Checkpoint)=>Promise<unknown>){this.#send=send;}
 enqueue(value:Checkpoint){const old=this.#pending.get(value.documentRef);if(!old||old.snapshot.version<=value.snapshot.version)this.#pending.set(value.documentRef,{documentRef:value.documentRef,snapshot:structuredClone(value.snapshot)});}
 discard(documentRef:string,throughVersion:number){const old=this.#pending.get(documentRef);if(old&&old.snapshot.version<=throughVersion)this.#pending.delete(documentRef);}
 flush():Promise<void>{if(this.#running)return this.#running;this.#running=this.#drain().finally(()=>{this.#running=undefined});return this.#running;}
 async #drain(){while(this.#pending.size){const value=this.#pending.values().next().value!;this.#pending.delete(value.documentRef);try{await this.#send(value)}catch(error){this.enqueue(value);throw error;}}}
}
