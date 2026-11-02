import{performance}from'node:perf_hooks';
import{terminateProcessGroups}from'../../../packages/process/src/groups.ts';
import{WorkerService,parseRequest,MAX_MESSAGE_BYTES}from'./service.ts';
import{safeJobError}from'./jobs.ts';

let buffer=Buffer.alloc(0),closed=false,stopping=false,shutdownPromise:Promise<void>|undefined;
let shutdownWatchdog:ReturnType<typeof setTimeout>|undefined,forcedExit:ReturnType<typeof setTimeout>|undefined;
const service=new WorkerService(value=>send(value));
// This fixed delay is only forwarded by the explicit isolated-acceptance CLI.
// It lets the real app smoke exercise a worker that remains alive after SIGTERM.
const isolatedAcceptanceSlowShutdown=process.env.MAVISO_ISOLATED_TEST_SLOW_WORKER_SHUTDOWN==='1';
function send(value:unknown):void{if(!stopping)process.stdout.write(JSON.stringify(value)+'\n');}

function stopWorker():Promise<void>{
  if(shutdownPromise)return shutdownPromise;
  stopping=true;closed=true;buffer=Buffer.alloc(0);process.stdin.destroy();
  shutdownWatchdog=setTimeout(()=>{
    terminateProcessGroups();
    forcedExit=setTimeout(()=>process.exit(124),500);
  },3_500);
  const finish=(exitCode:number)=>{
    if(shutdownWatchdog)clearTimeout(shutdownWatchdog);
    if(forcedExit)clearTimeout(forcedExit);
    terminateProcessGroups();process.exitCode=exitCode;
  };
  const delay=isolatedAcceptanceSlowShutdown?new Promise<void>(resolve=>setTimeout(resolve,1_200)):Promise.resolve();
  shutdownPromise=delay.then(()=>service.shutdown()).then(()=>finish(0),()=>finish(1));
  return shutdownPromise;
}

async function consume(line:string,receivedAt:number):Promise<void>{
  let id:string|undefined;
  try{
    const request=parseRequest(line);id=request.id;
    const result=await service.handle(request.method,request.params,receivedAt);
    send({id,result});
    if(request.method==='shutdown')void stopWorker();
  }catch(error){send({id:id??null,error:safeJobError(error)});}
}

process.stdin.on('data',chunk=>{
  if(closed)return;
  buffer=Buffer.concat([buffer,chunk]);
  if(buffer.length>MAX_MESSAGE_BYTES&&!buffer.includes(10)){
    send({id:null,error:{code:'message_too_large',message:'Private request exceeded the supported limit.'}});
    void stopWorker();return;
  }
  let index:number;
  while((index=buffer.indexOf(10))>=0){
    const line=buffer.subarray(0,index);buffer=buffer.subarray(index+1);
    if(line.length>MAX_MESSAGE_BYTES){send({id:null,error:{code:'message_too_large',message:'Private request exceeded the supported limit.'}});continue;}
    const receivedAt=performance.now();
    void consume(line.toString('utf8'),receivedAt);
  }
});

process.stdin.on('end',()=>{void stopWorker();});
process.on('SIGTERM',()=>{void stopWorker();});
process.on('uncaughtException',()=>{
  send({type:'worker.error',payload:{message:'Local worker stopped unexpectedly. Recovery files are retained.'}});
  void stopWorker().then(()=>{process.exitCode=1;});
});
process.on('unhandledRejection',()=>{
  send({type:'worker.error',payload:{message:'Local worker operation failed. Recovery files are retained.'}});
});
