import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
test('full package refuses missing components and unsuccessful runtime evidence',()=>{
 const fingerprint='a'.repeat(64);
 const root=mkdtempSync(join(tmpdir(),'maviso-package-'));
 const validate=()=>spawnSync('bash',['-c','source scripts/native-package-policy.sh; require_full_native_inputs "$1" "$1/dist/runtime" "$2"','test',root,fingerprint],{encoding:'utf8'});
 try{
  assert.notEqual(validate().status,0);
  for(const name of ['workspace/index.html','worker/worker.cjs','runtime/node/bin/node','runtime/bin/soffice','runtime/bin/ffmpeg','runtime/bin/ffprobe','runtime/bin/yt-dlp','runtime/bin/soffice.mjs','runtime/policy/soffice-policy.ts','runtime/policy/soffice.sb','runtime/policy/registrymodifications.xcu','runtime/LibreOffice.app/Contents/Info.plist','runtime/evidence/mac-smoke.json','runtime/evidence/packaging-source.sha256']){const p=join(root,'dist',name);mkdirSync(dirname(p),{recursive:true});writeFileSync(p,'x');chmodSync(p,0o755);}
  mkdirSync(join(root,'runtime'));
  for(const file of ['soffice','soffice.mjs','soffice-policy.ts','soffice.sb','registrymodifications.xcu','artifacts.tsv','THIRD_PARTY_NOTICES.md'])writeFileSync(join(root,'runtime',file),'x');
  mkdirSync(join(root,'dist/runtime/licenses'));
  writeFileSync(join(root,'dist/runtime/evidence/inputs.tsv'),'x');
  writeFileSync(join(root,'dist/runtime/licenses/THIRD_PARTY_NOTICES.md'),'x');
  writeFileSync(join(root,'dist/runtime/evidence/packaging-source.sha256'),fingerprint);
  const evidence=join(root,'dist/runtime/evidence/mac-smoke.json');writeFileSync(evidence,JSON.stringify({status:'failed'}));assert.notEqual(validate().status,0);
  writeFileSync(evidence,JSON.stringify({status:'passed',productionInputFingerprint:fingerprint}));
  const wrapper=join(root,'dist/runtime/bin/soffice.mjs');
  writeFileSync(wrapper,'stale wrapper with unchanged evidence');
  const stale=validate();
  assert.equal(stale.status,78);
  assert.match(stale.stderr,/runtime file does not match production source: bin\/soffice\.mjs/);
  writeFileSync(wrapper,'x');
  const matched=validate();
  assert.equal(matched.status,0,matched.stderr);
  chmodSync(join(root,'dist/runtime/bin/soffice'),0o644);assert.notEqual(validate().status,0);
 }finally{rmSync(root,{recursive:true,force:true})}
});
test('full package strictly signs the bundled yt-dlp Python framework before the outer app',()=>{
 const script=readFileSync(new URL('../../scripts/native-build.sh',import.meta.url),'utf8');
 const treeGate='runpy.run_path(str(extractor), run_name="maviso_onedir_inventory")["inventory"]';
 const pinnedTree='pin["distributionTreeSha256"]';
 const treeCompare='actual["treeSha256"] != pin["distributionTreeSha256"]';
 const frameworkPath='PYTHON_FRAMEWORK="$PYTHON_ONEDIR/_internal/Python.framework"';
 const signer='codesign --force --sign - "$PYTHON_FRAMEWORK"';
 const verify='codesign --verify --strict "$PYTHON_FRAMEWORK"';
 const outerSign='codesign --force --sign - "$APP"';
 const copiedRuntimeGate='require_full_native_inputs "$ROOT" "$RUNTIME_COPY" "$EXPECTED_RUNTIME_FINGERPRINT"';
 const signerIndex=script.indexOf(signer);
 const verifyIndex=script.indexOf(verify,signerIndex+signer.length);
 const outerSignIndex=script.indexOf(outerSign);
 assert.ok(script.includes(frameworkPath));
 assert.ok(script.includes(treeGate));
 assert.ok(script.includes(pinnedTree));
 assert.ok(script.includes(treeCompare));
 assert.ok(script.indexOf(copiedRuntimeGate)>script.indexOf('python3 scripts/native-package-sanitize.py sanitize "$APP"'));
 assert.ok(script.indexOf(copiedRuntimeGate)<script.indexOf(treeGate));
 assert.ok(script.indexOf(treeGate)<signerIndex);
 assert.ok(signerIndex>script.indexOf('python3 scripts/native-package-sanitize.py sanitize "$APP"'));
 assert.ok(signerIndex<outerSignIndex);
 assert.ok(verifyIndex>signerIndex);
 assert.ok(verifyIndex<outerSignIndex);
 assert.match(script,/\[\[ -d "\$PYTHON_FRAMEWORK" && ! -L "\$PYTHON_FRAMEWORK" \]\]/);
 assert.doesNotMatch(script,/^\s*codesign --deep --force/m);
});
