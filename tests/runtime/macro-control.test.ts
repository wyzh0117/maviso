import test from 'node:test';import assert from 'node:assert/strict';
import { activationProfile, proveSyntheticMacroActivation } from './macro-control.ts';
test('macro activation profile is explicitly test-only and external links remain blocked',()=>{
 assert.match(activationProfile,/DisableMacrosExecution[^]*?<value>false<\/value>/);
 assert.match(activationProfile,/MacroSecurityLevel[^]*?<value>0<\/value>/);
 assert.match(activationProfile,/BlockUntrustedRefererLinks[^]*?<value>true<\/value>/);
});
test('macro activation control refuses non-Mac before launching any process',{skip:process.platform==='darwin'},async()=>{
 await assert.rejects(proveSyntheticMacroActivation('/not-a-runtime','/not-a-job'),/real macOS arm64/);
});
