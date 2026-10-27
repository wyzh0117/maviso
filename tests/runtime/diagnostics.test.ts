import test from 'node:test';
import assert from 'node:assert/strict';
import { compactSandboxDenials, safeCrashFields } from './diagnostics.ts';
test('sandbox diagnostics preserve distinct denials instead of repeated ancestor floods',()=>{
 const repeated='stamp Sandbox: soffice(123) deny(1) file-read-data /private\n';
 const result=compactSandboxDenials(repeated.repeat(1000)+'stamp Sandbox: soffice(123) deny(1) mach-lookup example.synthetic\n');
 assert.equal(result.split('\n').filter(Boolean).length,2);assert.match(result,/example.synthetic/);assert(!result.includes('stamp'));
});
test('crash evidence includes cause but excludes environment, user and arbitrary fields',()=>{
 const result=safeCrashFields({procName:'soffice',pid:12,exception:{type:'SIGABRT'},termination:{indicator:'Abort'},asi:{HIServices:['registration failed']},environment:{KEY:'secret'},userID:123,threads:[{frames:[{symbol:'_RegisterApplication',imageIndex:1,private:'secret'}]}],faultingThread:0});
 assert.match(JSON.stringify(result),/registration failed/);assert(!JSON.stringify(result).includes('secret'));assert(!('userID' in result));
});
