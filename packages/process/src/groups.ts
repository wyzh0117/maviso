/** Only subprocesses created by this worker are registered. Never accept PIDs from web/model input. */
const groups=new Set<number>();
export function trackProcessGroup(pid:number|undefined):()=>void{if(!pid||!Number.isSafeInteger(pid)||pid<=0)return()=>{};groups.add(pid);return()=>{groups.delete(pid);};}
export function terminateProcessGroups():void{for(const pid of groups){try{process.kill(process.platform==='win32'?pid:-pid,'SIGKILL');}catch{/* already exited */}}groups.clear();}
