import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const policy=fileURLToPath(new URL('../../scripts/native-harness-path.sh',import.meta.url));
const executable='#!/bin/sh\nexit 0\n';
function check(out,bin){return spawnSync('/bin/bash',[policy,out,bin],{encoding:'utf8'});}
async function makeExecutable(path){await mkdir(dirname(path),{recursive:true});await writeFile(path,executable,{mode:0o700});}

test('native relocation accepts only the canonical executable in its isolated harness scratch root',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'maviso-harness-path-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const out=join(root,'artifacts'),scratch=join(out,'swiftpm-harness');
 const expected=join(scratch,'out','Products','Release','MavisoIntegrationTest');
 await makeExecutable(expected);
 assert.equal(check(out,expected).status,0,'the exact canonical Release harness is accepted');

 // Classic native-engine layout (Xcode 26.6 CI): <scratch>/<triple>/<config>.
 const classicRelease=join(scratch,'arm64-apple-macosx','release','MavisoIntegrationTest');
 await makeExecutable(classicRelease);
 assert.equal(check(out,classicRelease).status,0,'the canonical classic native-engine release harness is accepted');
 const classicDebug=join(scratch,'arm64-apple-macosx','debug','MavisoIntegrationTest');
 await makeExecutable(classicDebug);
 assert.equal(check(out,classicDebug).status,0,'the canonical classic native-engine debug harness is accepted');
 const classicWrongConfig=join(scratch,'arm64-apple-macosx','Development','MavisoIntegrationTest');
 await makeExecutable(classicWrongConfig);
 assert.equal(check(out,classicWrongConfig).status,66,'a classic layout with an arbitrary configuration is rejected');
 const classicDeep=join(scratch,'nested','triple','release','MavisoIntegrationTest');
 await makeExecutable(classicDeep);
 assert.equal(check(out,classicDeep).status,66,'a classic layout deeper than a single triple component is rejected');

 const outside=join(root,'outside','MavisoIntegrationTest');
 await makeExecutable(outside);
 assert.equal(check(out,outside).status,66,'an executable outside the scratch root is rejected');
 const wrongConfig=join(scratch,'out','Products','Development','MavisoIntegrationTest');
 await makeExecutable(wrongConfig);
 assert.equal(check(out,wrongConfig).status,66,'an arbitrary product/configuration path is rejected');

 const alias=join(root,'artifacts-alias');
 await symlink(out,alias);
 assert.equal(check(alias,expected).status,66,'a symlinked artifact root is rejected');

 const outsideScratch=join(root,'outside-scratch'),outsideBinary=join(outsideScratch,'out','Products','Release','MavisoIntegrationTest');
 const secondOut=join(root,'second-artifacts');
 await makeExecutable(outsideBinary);await mkdir(secondOut,{recursive:true});
 await symlink(outsideScratch,join(secondOut,'swiftpm-harness'));
 assert.equal(check(secondOut,outsideBinary).status,66,'a symlinked harness root is rejected');

 await chmod(expected,0o600);
 assert.equal(check(out,expected).status,66,'a non-executable harness is rejected');
 await chmod(expected,0o700);
 const symlinkTarget=join(root,'symlink-target');
 await writeFile(symlinkTarget,executable,{mode:0o700});
 await rm(expected);await symlink(symlinkTarget,expected);
 assert.equal(check(out,expected).status,66,'a symlinked harness executable is rejected');
});
