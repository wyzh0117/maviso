import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp, mkdir, readFile, readdir, realpath, rm, stat, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import AdmZip from 'adm-zip';
import {WorkerService} from '../../workers/tasks/src/service.ts';
import {previewOfficeDocument, type OfficePreviewResult} from '../../packages/document/src/office-preview.ts';

const pdf = Buffer.from('%PDF-1.4\n' + '% synthetic preview fixture\n'.repeat(12) + '%%EOF\n');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=', 'base64');

async function fixture(t:TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'maviso-preview-lifecycle-')));
  t.after(() => rm(root, {recursive:true, force:true}));
  const dataRoot = join(root, 'data'), source = join(root, 'source.docx'), bin = join(root, 'fake-soffice');
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'));
  zip.addFile('word/document.xml', Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>'));
  await writeFile(source, zip.toBuffer());
  await writeFile(bin, `#!${process.execPath}\nimport fs from 'node:fs';import path from 'node:path';const args=process.argv.slice(2);if(args.includes('--version')){console.log('LibreOffice fake test adapter');process.exit(0)}fs.writeFileSync(path.join(args[args.indexOf('--outdir')+1],'document.pdf'),Buffer.from(${JSON.stringify(pdf.toString('base64'))},'base64'));\n`, {mode:0o700});
  const service = new WorkerService();
  await service.handle('initialize', {dataRoot, tools:{sofficePath:bin, ffmpegPath:'/usr/bin/false', ffprobePath:'/usr/bin/false'}});
  const create = () => service.handle('document.preview', {inputPath:source, format:'docx'}) as Promise<OfficePreviewResult>;
  const directory = (ref:string) => join(dataRoot, 'previews', ref);
  const pages = async (ref:string) => {
    const folder = join(directory(ref), 'pages');
    await mkdir(folder, {mode:0o700});
    await writeFile(join(folder, 'page-1.png'), png, {mode:0o600});
    await writeFile(join(folder, 'page-2.png'), png, {mode:0o600});
    return folder;
  };
  return {root, dataRoot, source, bin, service, create, directory, pages};
}

test('shutdown removes successful session previews, not originals, saves, outputs, recovery or another session preview', async t => {
  const f = await fixture(t), first = await f.create(), second = await f.create();
  const other = await previewOfficeDocument({inputPath:f.source, format:'docx', dataRoot:f.dataRoot, sofficePath:f.bin});
  const document = await f.service.handle('document.new', {title:'Preserved draft'}) as any;
  const documentRoot = join(f.dataRoot, document.documentRef);
  const saved = join(f.root, 'saved.html');
  await f.service.handle('document.save', {documentRef:document.documentRef, snapshot:document.snapshot, targetPath:saved, format:'html'});
  document.snapshot.version++;
  document.snapshot.sections[0].blocks.push({id:'unsaved-edit',kind:'paragraph',html:'<p>Unsaved synthetic edit</p>'});
  await f.service.handle('document.checkpoint', {documentRef:document.documentRef, snapshot:document.snapshot});
  await mkdir(join(documentRoot, 'outputs'));
  const output = join(documentRoot, 'outputs', 'generated.txt');
  await writeFile(output, 'generated output sentinel');
  const protectedFiles = [f.source, saved, output, join(documentRoot, 'recovery.html'), join(documentRoot, 'recovery-state.json'), join(f.directory(other.previewRef), 'preview.pdf')];
  const before = await Promise.all(protectedFiles.map(file => readFile(file)));
  await f.service.shutdown();
  for (const ref of [first.previewRef, second.previewRef]) await assert.rejects(stat(f.directory(ref)), {code:'ENOENT'});
  assert.deepEqual(await Promise.all(protectedFiles.map(file => readFile(file))), before);
  await f.service.shutdown();
});

test('worker rejects an unowned real preview nonce without deleting it', async t => {
  const f = await fixture(t);
  const other = await previewOfficeDocument({inputPath:f.source, format:'docx', dataRoot:f.dataRoot, sofficePath:f.bin});
  await assert.rejects(f.service.handle('document.preview.discard', {previewRef:other.previewRef}), /preview.*(owned|session|unavailable)/i);
  assert.deepEqual(await readFile(join(f.directory(other.previewRef), 'preview.pdf')), pdf);
});

test('concurrent and repeated known discard is idempotent and never revisits a replaced path', async t => {
  const f = await fixture(t), result = await f.create(), directory = f.directory(result.previewRef);
  const discard = () => f.service.handle('document.preview.discard', {previewRef:result.previewRef});
  assert.deepEqual(await Promise.all([discard(), discard()]), [{discarded:true}, {discarded:true}]);
  await mkdir(directory, {mode:0o700});
  await writeFile(join(directory, 'preview.pdf'), pdf);
  assert.deepEqual(await discard(), {discarded:true});
  await f.service.shutdown();
  assert.deepEqual(await readFile(join(directory, 'preview.pdf')), pdf, 'completed ownership cannot authorize deleting replacement files');
});

test('completed ownership history is bounded and cannot reclaim an evicted nonce', async t => {
  const f=await fixture(t),first=await f.create(),directory=f.directory(first.previewRef);
  await f.service.handle('document.preview.discard',{previewRef:first.previewRef});
  for(let index=0;index<128;index++){
    const next=await f.create();
    await f.service.handle('document.preview.discard',{previewRef:next.previewRef});
  }
  await mkdir(directory,{mode:0o700});
  await writeFile(join(directory,'preview.pdf'),pdf);
  await assert.rejects(f.service.handle('document.preview.discard',{previewRef:first.previewRef}),/preview.*(owned|session|unavailable)/i);
  await f.service.shutdown();
  assert.deepEqual(await readFile(join(directory,'preview.pdf')),pdf);
});

test('shutdown cleans narrowly validated native PNG pages as well as the worker PDF', async t => {
  const f = await fixture(t), result = await f.create();
  await f.pages(result.previewRef);
  await f.service.shutdown();
  await assert.rejects(stat(f.directory(result.previewRef)), {code:'ENOENT'});
});

test('discard recovers the exact native renderer staging directory left by an interrupted render', async t => {
  const f=await fixture(t),result=await f.create(),directory=f.directory(result.previewRef),staging=join(directory,`.maviso-preview-${randomUUID().toUpperCase()}`);
  await mkdir(staging,{mode:0o700});
  await writeFile(join(staging,'page-1.png'),Buffer.from([137,80,78]),{mode:0o600});
  await writeFile(join(staging,'page-2.png'),Buffer.alloc(0),{mode:0o600});
  await f.service.handle('document.preview.discard',{previewRef:result.previewRef});
  await assert.rejects(stat(directory),{code:'ENOENT'});
  await f.service.shutdown();
});

test('native renderer staging rejects symlink or unknown children before deletion', async t => {
  const f=await fixture(t),result=await f.create(),directory=f.directory(result.previewRef),staging=join(directory,`.maviso-preview-${randomUUID().toUpperCase()}`),external=join(f.root,'outside.png');
  await mkdir(staging,{mode:0o700});
  await writeFile(join(staging,'page-1.png'),png);
  await writeFile(external,png);
  await symlink(external,join(staging,'page-2.png'));
  await assert.rejects(f.service.handle('document.preview.discard',{previewRef:result.previewRef}));
  assert.deepEqual(await readFile(external),png);
  assert.deepEqual(await readFile(join(directory,'preview.pdf')),pdf);
  assert.deepEqual((await readdir(staging)).sort(),['page-1.png','page-2.png']);
  await rm(join(staging,'page-2.png'));
  await writeFile(join(staging,'render.log'),'preserve');
  await assert.rejects(f.service.handle('document.preview.discard',{previewRef:result.previewRef}));
  assert.deepEqual(await readFile(join(staging,'render.log'),'utf8'),'preserve');
  assert.deepEqual(await readFile(join(directory,'preview.pdf')),pdf);
  await rm(staging,{recursive:true});
  const unknown=join(directory,'.maviso-preview-not-a-uuid');
  await mkdir(unknown,{mode:0o700});
  await writeFile(join(unknown,'page-1.png'),png);
  await assert.rejects(f.service.handle('document.preview.discard',{previewRef:result.previewRef}));
  assert.deepEqual(await readFile(join(directory,'preview.pdf')),pdf);
  await f.service.shutdown().catch(()=>{});
});

test('failed discard retains ownership so shutdown can retry after the unsafe entry is removed', async t => {
  const f = await fixture(t), result = await f.create(), directory = f.directory(result.previewRef);
  const unsafe = join(directory, 'user-notes.txt');
  await writeFile(unsafe, 'do not delete this file');
  await assert.rejects(f.service.handle('document.preview.discard', {previewRef:result.previewRef}));
  assert.equal(await readFile(unsafe, 'utf8'), 'do not delete this file');
  assert.deepEqual(await readFile(join(directory, 'preview.pdf')), pdf);
  await rm(unsafe);
  await f.service.shutdown();
  await assert.rejects(stat(directory), {code:'ENOENT'});
});

test('failed shutdown reports cleanup failure, cleans other owned previews, and can be retried', async t => {
  const f = await fixture(t), blocked = await f.create(), clean = await f.create();
  const unsafe = join(f.directory(blocked.previewRef), 'user-notes.txt');
  await writeFile(unsafe, 'retain on failure');
  await assert.rejects(f.service.shutdown());
  assert.deepEqual(await readFile(join(f.directory(blocked.previewRef), 'preview.pdf')), pdf);
  assert.equal(await readFile(unsafe, 'utf8'), 'retain on failure');
  await assert.rejects(stat(f.directory(clean.previewRef)), {code:'ENOENT'});
  await rm(unsafe);
  await Promise.all([f.service.shutdown(), f.service.shutdown()]);
  await assert.rejects(stat(f.directory(blocked.previewRef)), {code:'ENOENT'});
});

test('discard and shutdown share one cleanup operation for the same preview', async t => {
  const f = await fixture(t), result = await f.create();
  await f.pages(result.previewRef);
  await Promise.all([f.service.handle('document.preview.discard', {previewRef:result.previewRef}), f.service.shutdown()]);
  await assert.rejects(stat(f.directory(result.previewRef)), {code:'ENOENT'});
});

test('invalid page names or symlinks block all deletion and preserve external files', async t => {
  const f = await fixture(t), result = await f.create(), pages = await f.pages(result.previewRef);
  const external = join(f.root, 'user-page.png');
  await writeFile(external, png);
  await symlink(external, join(pages, 'page-3.png'));
  await assert.rejects(f.service.handle('document.preview.discard', {previewRef:result.previewRef}));
  assert.deepEqual(await readFile(external), png);
  assert.deepEqual((await readdir(pages)).sort(), ['page-1.png', 'page-2.png', 'page-3.png']);
  assert.deepEqual(await readFile(join(f.directory(result.previewRef), 'preview.pdf')), pdf);
  await rm(join(pages, 'page-3.png'));
  await writeFile(join(pages, 'notes.png'), png);
  await assert.rejects(f.service.handle('document.preview.discard', {previewRef:result.previewRef}));
  assert.deepEqual((await readdir(pages)).sort(), ['notes.png', 'page-1.png', 'page-2.png']);
  await rm(join(pages, 'notes.png'));
  await f.service.handle('document.preview.discard', {previewRef:result.previewRef});
  await assert.rejects(stat(f.directory(result.previewRef)), {code:'ENOENT'});
});

test('a page unlink failure preserves ownership and retries only the remaining generated files', async t => {
  const f = await fixture(t), result = await f.create(), pages = await f.pages(result.previewRef);
  const original = fs.promises.unlink;
  let injected = false;
  fs.promises.unlink = (async file => {
    if (String(file) === join(pages, 'page-2.png')) {injected = true; throw Object.assign(new Error('synthetic unlink failure'), {code:'EIO'});}
    return original(file);
  }) as typeof original;
  syncBuiltinESMExports();
  try {await assert.rejects(f.service.handle('document.preview.discard', {previewRef:result.previewRef}));}
  finally {fs.promises.unlink = original; syncBuiltinESMExports();}
  assert.equal(injected, true, 'the failure occurs at the actual generated-file unlink boundary');
  assert.deepEqual(await readdir(pages), ['page-2.png']);
  assert.deepEqual(await readFile(join(f.directory(result.previewRef), 'preview.pdf')), pdf);
  await f.service.handle('document.preview.discard', {previewRef:result.previewRef});
  await assert.rejects(stat(f.directory(result.previewRef)), {code:'ENOENT'});
});

test('a final rmdir failure can retry the already empty owned directory', async t => {
  const f = await fixture(t), result = await f.create(), directory = f.directory(result.previewRef);
  const original = fs.promises.rmdir;
  let injected = false;
  fs.promises.rmdir = (async (...args:Parameters<typeof original>) => {
    if (String(args[0]) === directory) {injected = true; throw Object.assign(new Error('synthetic rmdir failure'), {code:'EIO'});}
    return original(...args);
  }) as typeof original;
  syncBuiltinESMExports();
  try {await assert.rejects(f.service.handle('document.preview.discard', {previewRef:result.previewRef}));}
  finally {fs.promises.rmdir = original; syncBuiltinESMExports();}
  assert.equal(injected, true);
  assert.deepEqual(await readdir(directory), []);
  await f.service.handle('document.preview.discard', {previewRef:result.previewRef});
  await assert.rejects(stat(directory), {code:'ENOENT'});
});

test('PNG validation rejects malformed signatures and trailing-newline names before deleting any generated leaf', async t => {
  const f = await fixture(t), result = await f.create(), pages = await f.pages(result.previewRef);
  for(const [name,bytes] of [['page-3.png',Buffer.from('not a PNG file')],['page-3.png\n',png]] as const){
    await writeFile(join(pages,name),bytes);
    await assert.rejects(f.service.handle('document.preview.discard',{previewRef:result.previewRef}));
    assert.deepEqual(await readFile(join(pages,'page-1.png')),png);
    assert.deepEqual(await readFile(join(pages,name)),bytes);
    assert.deepEqual(await readFile(join(f.directory(result.previewRef),'preview.pdf')),pdf);
    await rm(join(pages,name));
  }
  await f.service.handle('document.preview.discard',{previewRef:result.previewRef});
  await assert.rejects(stat(f.directory(result.previewRef)),{code:'ENOENT'});
});

for (const stop of ['SIGTERM', 'shutdown RPC'] as const) {
  test(`completed worker preview and native pages are removed before ${stop} exits`, async t => {
    const f = await fixture(t);
    // Optional baseline entry permits a non-mutating regression run against the
    // immutable source tree, using exactly the same real subprocess test.
    const entry = process.env.MAVISO_TEST_WORKER_ENTRY ?? resolve('workers/tasks/src/main.ts');
    const worker = spawn(process.execPath, [entry], {stdio:['pipe', 'pipe', 'pipe'], env:{PATH:process.env.PATH, HOME:f.root, TMPDIR:f.root}});
    t.after(() => {if(worker.exitCode===null&&worker.signalCode===null)worker.kill('SIGKILL');});
    const exited = new Promise<{code:number|null;signal:NodeJS.Signals|null}>(yes => worker.once('exit', (code, signal) => yes({code, signal})));
    let sequence = 0, buffer = '';
    const pending = new Map<string, (value:any) => void>();
    worker.stdout.on('data', chunk => {
      buffer += chunk.toString();
      let end:number;
      while ((end=buffer.indexOf('\n'))>=0) {
        const value=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);
        if(value.id)pending.get(value.id)?.(value);
      }
    });
    worker.once('exit', () => {for(const callback of pending.values())callback({error:{message:'worker exited before RPC response'}});pending.clear();});
    const rpc = (method:string, params:Record<string,unknown>) => new Promise<any>((yes,no) => {
      const id=String(++sequence),timer=setTimeout(()=>{pending.delete(id);no(new Error('test RPC deadline exceeded'));},5_000);
      pending.set(id,value=>{clearTimeout(timer);pending.delete(id);value.error?no(new Error(value.error.message)):yes(value.result);});
      worker.stdin.write(JSON.stringify({id,method,params})+'\n');
    });
    await rpc('initialize', {dataRoot:f.dataRoot, tools:{sofficePath:f.bin, ffmpegPath:'/usr/bin/false', ffprobePath:'/usr/bin/false'}});
    const result = await rpc('document.preview', {inputPath:f.source, format:'docx'});
    await f.pages(result.previewRef);
    const original = await readFile(f.source);
    if(stop==='SIGTERM')worker.kill('SIGTERM');else assert.deepEqual(await rpc('shutdown', {}), {stopped:true});
    let timer:ReturnType<typeof setTimeout>|undefined;
    try {
      const outcome=await Promise.race([exited,new Promise<never>((_,no)=>{timer=setTimeout(()=>no(new Error('worker did not exit within cleanup deadline')),5_000);})]);
      assert.deepEqual(outcome,{code:0,signal:null});
    } finally {if(timer)clearTimeout(timer);}
    await assert.rejects(stat(f.directory(result.previewRef)), {code:'ENOENT'});
    assert.deepEqual(await readFile(f.source), original);
  });
}
