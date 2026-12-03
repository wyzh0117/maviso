export const generationRaceRemoteScenarios=['prior','cancelled','cancelRetry','duplicate','stale','fresh'] as const;
export const generationRaceCheckNames=[
 'G04 real Qwen credential is confined to its owned Keychain item',
 'G04 prior generation publishes an actual rendered preview',
 'G04 delayed generation cancels terminally without a result and retains the prior preview/task',
 'G04 injected late completion after cancel cannot replace the prior preview',
 'G04 cancelled snapshot retry publishes a fresh result and rejects the old late completion',
 'G04 duplicate generate submission creates one task/request and no concurrent second start',
 'G04 organizer edit and stale snapshot completion cannot publish over newer state',
 'G04 fresh generation publishes only the current organizer snapshot',
 'G04 edited-plan regeneration replaces the preview locally without another model dispatch',
 'G04 exactly six real provider dispatches are linked to required scenarios'
];
const snapshotHash='a'.repeat(64);
export function generationRaceEvidence(){
 const http=Array.from({length:6},(_,index)=>({count:index+1,maximum:6,method:'POST',path:'/compatible-mode/v1/chat/completions'}));
 const httpOutcomes=http.map((entry,index)=>({...entry,phase:index===1?'transport_failure':'response_headers',httpStatus:index===1?null:200,errorCategory:index===1?'cancelled':null,elapsedMs:index+1}));
 const remote=(name:string,count:number)=>({requestId:name+'-request',taskId:name+'-task',inputVersion:name==='cancelled'||name==='cancelRetry'?9:count+5,inputSnapshotSHA256:name==='cancelled'||name==='cancelRetry'?snapshotHash:undefined,localPlan:false,httpCount:count,httpDispatchDelta:1,taskStatus:name==='cancelled'?'cancelled':'succeeded',resultId:name==='cancelled'?null:name+'-request',previewRequestId:name==='cancelled'?'prior-request':name+'-request',previewStale:name==='stale'});
 const scenarios:Record<string,any>=Object.fromEntries(generationRaceRemoteScenarios.map((name,index)=>[name,remote(name,index+1)]));
 scenarios.cancelled.dispatchObservedBeforeCancel=true;
 scenarios.cancelRetry={...scenarios.cancelRetry,retryOfRequestId:'cancelled-request',retryOfTaskId:'cancelled-task',preRetryPreviewRequestId:'prior-request',preRetryPriorTaskStatus:'succeeded',postRetryLatePreviewRequestId:'cancelRetry-request',postRetryLateTaskStatus:'cancelled'};
 scenarios.duplicate={...scenarios.duplicate,submissionAttempts:2,taskDispatchDelta:1,modelDispatchDelta:1,secondSubmissionHTTPDelta:0,maximumConcurrentStarts:1};
 scenarios.stale={...scenarios.stale,newerDocumentVersion:99,published:false,retainedPreviewRequestId:'duplicate-request'};
 scenarios.lateCompletion={requestId:'cancelled-request',taskId:'cancelled-task',httpDispatchDelta:0,injectionCount:2,persistedStatus:'cancelled',postRetryRetainedPreviewRequestId:'cancelRetry-request'};
 scenarios.regenerated={requestId:'regenerated-request',taskId:'regenerated-task',resultId:'regenerated-request',previewRequestId:'regenerated-request',localPlan:true,taskStatus:'succeeded',httpCount:6,taskDispatchDelta:1,modelDispatchDelta:0,httpDispatchDelta:0};
 return {status:'passed',expectedModelRequests:6,maximumModelRequests:6,provider:'openai-compatible',baseURL:'https://maas.qianwenaiapi.com/compatible-mode/v1',origin:'https://maas.qianwenaiapi.com',model:'qwen3.8-flash',realNetworkRequests:6,http,httpOutcomes,counts:{generateTaskDispatches:7,modelGenerationDispatches:6,localPlanRegenerations:1,observedModelHTTPDispatches:6,cancelRequests:1,injectedLateCompletions:2,maximumConcurrentGenerateStarts:1,activeGenerateStarts:0},scenarios,credentialCleanup:'deleted and absent',workerStopped:true,checks:generationRaceCheckNames.map(name=>({name,passed:true}))};
}
