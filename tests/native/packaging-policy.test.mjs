import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
test('full package refuses missing components and unsuccessful runtime evidence',()=>{
 const root=mkdtempSync(join(tmpdir(),'maviso-package-'));const validate=()=>spawnSync('bash',['-c','source scripts/native-package-policy.sh; require_full_native_inputs "$1"','test',root],{encoding:'utf8'});
 try{
  assert.notEqual(validate().status,0);
  for(const name of ['workspace/index.html','worker/worker.cjs','runtime/node/bin/node','runtime/bin/soffice','runtime/bin/ffmpeg','runtime/bin/ffprobe','runtime/bin/yt-dlp','runtime/bin/soffice.mjs','runtime/policy/soffice-policy.ts','runtime/policy/soffice.sb','runtime/policy/registrymodifications.xcu','runtime/LibreOffice.app/Contents/Info.plist','runtime/evidence/mac-smoke.json','runtime/evidence/packaging-source.sha256']){const p=join(root,'dist',name);mkdirSync(dirname(p),{recursive:true});writeFileSync(p,'x');chmodSync(p,0o755);}
  writeFileSync(join(root,'dist/runtime/evidence/packaging-source.sha256'),'a'.repeat(64));
  const evidence=join(root,'dist/runtime/evidence/mac-smoke.json');writeFileSync(evidence,JSON.stringify({status:'failed'}));assert.notEqual(validate().status,0);
  writeFileSync(evidence,JSON.stringify({status:'passed'}));assert.equal(validate().status,0,validate().stderr);
  chmodSync(join(root,'dist/runtime/bin/soffice'),0o644);assert.notEqual(validate().status,0);
 }finally{rmSync(root,{recursive:true,force:true})}
});
