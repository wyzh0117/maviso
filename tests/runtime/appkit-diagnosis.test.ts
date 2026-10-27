import test from 'node:test';import assert from 'node:assert/strict';import {diagnoseSyntheticAppKit} from './appkit-diagnosis.ts';
test('AppKit matrix refuses non-Mac before any filesystem or process access',async()=>{
 if(process.platform!=='darwin')await assert.rejects(diagnoseSyntheticAppKit('/not-office','/not-job','not-policy'),/real macOS/);
});
test('follow-up AppKit A/B tests only the registration broker explicitly named in crash logs',async()=>{
 const module=await import('./appkit-diagnosis.ts');
 assert.deepEqual((module as unknown as {appKitCandidateServices:string[]}).appKitCandidateServices,['com.apple.coreservices.launchservicesd']);
});
