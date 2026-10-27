import test from 'node:test';import assert from 'node:assert/strict';
import { candidateServices, diagnoseSyntheticConverter } from './converter-diagnosis.ts';
test('converter diagnosis has only observed exact Mach names, no broad policy operations',()=>{
 assert.equal(candidateServices.length,5);assert.equal(new Set(candidateServices).size,5);
 for(const value of candidateServices){assert.match(value,/^com\.apple\.[A-Za-z0-9_.@]+$/);assert(!/securityd|network|\*/.test(value));}
});
test('converter diagnosis refuses non-Mac before any fixture or executable access',async()=>{
 if(process.platform!=='darwin')await assert.rejects(diagnoseSyntheticConverter('/not-runtime','/not-job'),/real macOS/);
});
