import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

test('each production package occurrence retains its own original notice', (t) => {
 const root=mkdtempSync(join(tmpdir(),'maviso-notices-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const copies=[
  ['node_modules/example','1.0.0','top-level license'],
  ['node_modules/a/node_modules/example','2.0.0','nested license'],
  ['node_modules/b/node_modules/example','1.0.0','same version, other notice'],
 ];
 const packages={};
 for(const [location,version,notice] of copies){
  packages[location]={version};
  mkdirSync(join(root,location),{recursive:true});
  writeFileSync(join(root,location,'package.json'),JSON.stringify({name:'example',version,license:'MIT'}));
  writeFileSync(join(root,location,'LICENSE'),notice);
 }
 writeFileSync(join(root,'package-lock.json'),JSON.stringify({packages}));
 mkdirSync(join(root,'licenses'));
 writeFileSync(join(root,'licenses/nodable-val-parsers-MIT.txt'),'additional notice');
 const output=join(root,'dist/notices');
 const legacy=join(output,'npm/example/LICENSE');
 mkdirSync(join(legacy,'..'),{recursive:true});
 writeFileSync(legacy,'old overwritten notice');

 const script=fileURLToPath(new URL('../../scripts/notices.mjs',import.meta.url));
 const run=()=>spawnSync(process.execPath,[script],{cwd:root,encoding:'utf8'});
 const generated=run();
 assert.equal(generated.status,0,generated.stderr);
 const rows=JSON.parse(readFileSync(join(output,'dependencies.json'),'utf8'));
 assert.equal(rows.length,copies.length);
 assert.equal(new Set(rows.flatMap(row=>row.notices)).size,copies.length);
 const markdown=readFileSync(join(output,'THIRD_PARTY.md'),'utf8');
 for(const [i,[location,version,notice]] of copies.entries()){
  assert.equal(rows[i].version,version);
  assert.equal(rows[i].notices.length,1);
  assert.equal(readFileSync(join(output,rows[i].notices[0]),'utf8'),notice);
  assert.ok(markdown.includes('(npm/'+location+'/'+version+'/LICENSE)'));
 }
 assert.throws(()=>readFileSync(legacy),{code:'ENOENT'});

 const before=new Map(['dependencies.json','THIRD_PARTY.md',...rows.flatMap(row=>row.notices)]
  .map(file=>[file,readFileSync(join(output,file))]));
 const missingPackage=join(root,copies[1][0],'package.json');
 const donor=readFileSync(missingPackage);
 rmSync(missingPackage);
 const failed=run();
 assert.equal(failed.status,1);
 assert.match(failed.stderr,/Missing installed production package/);
 for(const [file,bytes] of before)assert.deepEqual(readFileSync(join(output,file)),bytes);
 assert.deepEqual(readdirSync(join(root,'dist')),['notices']);

 writeFileSync(missingPackage,donor);
 delete packages[copies[2][0]];
 writeFileSync(join(root,'package-lock.json'),JSON.stringify({packages}));
 const recovered=run();
 assert.equal(recovered.status,0,recovered.stderr);
 const recoveredRows=JSON.parse(readFileSync(join(output,'dependencies.json'),'utf8'));
 assert.deepEqual(recoveredRows,rows.slice(0,2));
 assert.throws(()=>readFileSync(join(output,rows[2].notices[0])),{code:'ENOENT'});
 assert.deepEqual(readdirSync(join(root,'dist')),['notices']);
});
