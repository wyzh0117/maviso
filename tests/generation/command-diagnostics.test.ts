import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {command} from '../../packages/generation/src/files.ts';

async function failingRenderer(root:string,name:string,stderr:string):Promise<string>{
 const executable=path.join(root,name);
 await writeFile(executable,`#!/bin/sh\nprintf '%s\\n' '${stderr}' >&2\nexit 71\n`,{mode:0o700});
 return executable;
}

test('renderer failures classify explicit permission markers without exposing stderr content',async t=>{
 if(process.platform==='win32')return t.skip('This subprocess fixture targets the macOS/Linux runtime.');
 const root=await mkdtemp(path.join(tmpdir(),'maviso-command-diagnostics-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const deniedText='Operation not permitted at /Users/test/Private.docx TOKEN_SENTINEL_123'+(' PRIVATE_TRAILING_SENTINEL'.repeat(5000));
 const denied=await failingRenderer(root,'permission-marker',deniedText);
 await assert.rejects(command(denied,[],undefined,30_000,root),error=>{
  assert.ok(error instanceof Error);
  assert.match(error.message,/exit 71/);
  assert.match(error.message,/signal none/);
  assert.match(error.message,/diagnostic permission-denial-marker/);
  assert.doesNotMatch(error.message,/Private\.docx|TOKEN_SENTINEL_123/);
  assert.ok(error.message.length<512,'diagnostic output must stay bounded');
  return true;
 });
 const appFailure=await failingRenderer(root,'unclassified-marker','LibreOffice failure at /Users/test/Private.docx TOKEN_SENTINEL_123');
 await assert.rejects(command(appFailure,[],undefined,30_000,root),error=>{
  assert.ok(error instanceof Error);
  assert.match(error.message,/exit 71/);
  assert.match(error.message,/signal none/);
  assert.match(error.message,/diagnostic unclassified-stderr/);
  assert.doesNotMatch(error.message,/Private\.docx|TOKEN_SENTINEL_123/);
  return true;
 });
});
