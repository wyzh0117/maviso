import test from 'node:test';import assert from 'node:assert/strict';import {diagnoseSyntheticAppKit} from './appkit-diagnosis.ts';
test('AppKit matrix refuses non-Mac before any filesystem or process access',async()=>{
 if(process.platform!=='darwin')await assert.rejects(diagnoseSyntheticAppKit('/not-office','/not-job','not-policy'),/real macOS/);
});
