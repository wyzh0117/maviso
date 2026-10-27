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
test('original OnLoad fixture declares the QName namespace used for its script language',async()=>{
 const {readFile}=await import('node:fs/promises');const source=await readFile(new URL('./mac-smoke.mjs',import.meta.url),'utf8');
 assert(source.includes('script:language="ooo:script"'));assert(source.includes('xmlns:ooo="http://openoffice.org/2004/office"'));
});
