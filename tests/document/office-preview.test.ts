import test from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import {chmod, lstat, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile, realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createDeflateRaw} from 'node:zlib';
import {performance} from 'node:perf_hooks';
import {previewOfficeDocument, discardOfficePreview, finalizeOwnedOfficePreview} from '../../packages/document/src/office-preview.ts';
import {validateInvocation} from '../../runtime/soffice-policy.ts';
import {WorkerService, parseRequest} from '../../workers/tasks/src/service.ts';
import {safeJobError} from '../../workers/tasks/src/jobs.ts';

async function temp(t: any): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'maviso-office-preview-')));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return dir;
}

function officePackage(format: 'pptx'|'docx'): Buffer {
  const zip = new AdmZip();
  const type = format === 'pptx'
    ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'
    : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
  const part = format === 'pptx' ? 'ppt/presentation.xml' : 'word/document.xml';
  zip.addFile('[Content_Types].xml', Buffer.from(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/${part}" ContentType="${type}"/></Types>`));
  zip.addFile(part, Buffer.from(format === 'pptx'
    ? '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldIdLst/></p:presentation>'
    : '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>'));
  return zip.toBuffer();
}

function forgeUncompressedSize(zipBytes:Buffer, entryName:string, size:number):Buffer {
  const bytes = Buffer.from(zipBytes), end = bytes.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06]));
  assert.ok(end >= 0, 'ZIP end record exists');
  const count = bytes.readUInt16LE(end + 10), directoryOffset = bytes.readUInt32LE(end + 16);
  let offset = directoryOffset, changed = false;
  for (let i = 0; i < count; i++) {
    assert.equal(bytes.readUInt32LE(offset), 0x02014b50, 'central directory record is valid');
    const nameLength = bytes.readUInt16LE(offset + 28), extraLength = bytes.readUInt16LE(offset + 30), commentLength = bytes.readUInt16LE(offset + 32);
    const name = bytes.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    if (name === entryName) { bytes.writeUInt32LE(size, offset + 24); changed = true; }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  assert.ok(changed, `central directory includes ${entryName}`);
  return bytes;
}

async function zipWithUnderdeclaredDeflateBomb(format:'pptx'|'docx',actualSize:number):Promise<Buffer>{
  const deflater=createDeflateRaw({level:1}),compressedChunks:Buffer[]=[];
  deflater.on('data',(chunk:Buffer)=>compressedChunks.push(Buffer.from(chunk)));
  const source=Readable.from((async function*(){
    const block=Buffer.alloc(1024*1024,0x61);let remaining=actualSize;
    while(remaining>0){const size=Math.min(block.length,remaining);yield block.subarray(0,size);remaining-=size;}
  })());
  await pipeline(source,deflater);
  const compressed=Buffer.concat(compressedChunks),base=officePackage(format),end=base.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06]));
  assert.ok(end>=0);
  const centralOffset=base.readUInt32LE(end+16),entryCount=base.readUInt16LE(end+10),oldCentral=base.subarray(centralOffset,end),localPrefix=base.subarray(0,centralOffset);
  const name=Buffer.from('word/media/large-bomb.bin'),local=Buffer.alloc(30),central=Buffer.alloc(46);
  local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);local.writeUInt16LE(8,8);local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(1,22);local.writeUInt16LE(name.length,26);
  central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x0800,8);central.writeUInt16LE(8,10);central.writeUInt32LE(compressed.length,20);central.writeUInt32LE(1,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(centralOffset,42);
  const localEntry=Buffer.concat([local,name,compressed]),centralEntry=Buffer.concat([central,name]),newCentralOffset=localPrefix.length+localEntry.length;
  const eocd=Buffer.alloc(22);eocd.writeUInt32LE(0x06054b50,0);eocd.writeUInt16LE(entryCount+1,8);eocd.writeUInt16LE(entryCount+1,10);eocd.writeUInt32LE(oldCentral.length+centralEntry.length,12);eocd.writeUInt32LE(newCentralOffset,16);
  return Buffer.concat([localPrefix,localEntry,oldCentral,centralEntry,eocd]);
}

function minimalPDF(): Buffer {
  const chunks = ['%PDF-1.4\n'];
  const offsets = [0];
  for (const body of ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [] /Count 0 >>']) {
    offsets.push(Buffer.byteLength(chunks.join('')));
    chunks.push(`${offsets.length-1} 0 obj\n${body}\nendobj\n`);
  }
  const xref = Buffer.byteLength(chunks.join(''));
  chunks.push('xref\n0 3\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) chunks.push(`${String(offset).padStart(10, '0')} 00000 n \n`);
  chunks.push(`trailer\n<< /Size 3 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.from(chunks.join(''));
}

async function fakeSoffice(root: string, mode: 'ok'|'bad-pdf'|'hang'|'exit71-permission'|'exit71-opaque' = 'ok'): Promise<{bin:string; marker:string}> {
  const bin = join(root, `fake-soffice-${mode}`), marker = join(root, `invocations-${mode}.json`);
  const policy = pathToFileURL(resolve('runtime/soffice-policy.ts')).href;
  const code = `#!${process.execPath}\nimport fs from 'node:fs';\nimport path from 'node:path';\nimport {validateInvocation} from ${JSON.stringify(policy)};\nconst checked=await validateInvocation(process.cwd(),process.argv.slice(2));\nif(process.env.MAVISO_PREVIEW_TEST_SECRET)throw Error('secret leaked');\nconst args=process.argv.slice(2);\nfs.writeFileSync(${JSON.stringify(marker)},JSON.stringify({args,job:checked.job,format:args[6]||'version'}));\nif(args.at(-1)==='--version'){process.stdout.write('LibreOffice fake test adapter\\n');process.exit(0)}\n${mode === 'exit71-permission' ? "if(args.includes('--convert-to')){process.stderr.write('Operation not permitted: PRIVATE_SENTINEL /synthetic/private/path\\n');process.exit(71)}" : mode === 'exit71-opaque' ? "if(args.includes('--convert-to')){process.stderr.write('PRIVATE_SENTINEL opaque converter detail\\n');process.exit(71)}" : mode === 'hang' ? 'setInterval(()=>{},1000);' : `const input=args.at(-1),out=args[args.indexOf('--outdir')+1];\nfs.writeFileSync(path.join(out,path.basename(input,path.extname(input))+'.pdf'),${JSON.stringify(mode === 'ok' ? minimalPDF().toString('base64') : '%PDF-1.4\\nno trailer')},'base64');\n`}`;
  await writeFile(bin, code, {mode: 0o700});
  await chmod(bin, 0o700);
  return {bin, marker};
}

test('PPTX preview copies the native-granted source, preserves it, and returns a private nonce/hash reference', async t => {
  const root = await temp(t), dataRoot = join(root, 'private'), source = join(root, 'original.pptx');
  const input = officePackage('pptx'), tools = await fakeSoffice(root);
  await writeFile(source, input); await (await import('node:fs/promises')).mkdir(dataRoot, {mode: 0o700});
  const originalHash = createHash('sha256').update(await readFile(source)).digest('hex');
  process.env.MAVISO_PREVIEW_TEST_SECRET = 'must-not-reach-converter';
  try {
    const result = await previewOfficeDocument({inputPath: source, dataRoot, format: 'pptx', sofficePath: tools.bin});
    assert.match(result.previewRef, /^[0-9a-f-]{36}$/);
    assert.equal(result.format, 'pptx');
    const pdfPath = join(dataRoot, 'previews', result.previewRef, 'preview.pdf');
    const pdf = await readFile(pdfPath);
    assert.equal(createHash('sha256').update(pdf).digest('hex'), result.sha256);
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await lstat(join(dataRoot, 'previews', result.previewRef))).mode & 0o777, 0o700);
    assert.equal((await lstat(pdfPath)).mode & 0o777, 0o600);
    assert.equal(createHash('sha256').update(await readFile(source)).digest('hex'), originalHash);
    const observation = JSON.parse(await readFile(tools.marker, 'utf8'));
    assert.equal(observation.args[6], 'pdf:impress_pdf_Export');
    assert.equal(observation.args.at(-1), join(observation.job, 'document.pptx'));
    assert.equal(JSON.stringify(observation).includes('must-not-reach-converter'), false);
    assert.equal((await readdir(dataRoot)).includes(observation.job.split('/').at(-1)), false, 'temporary conversion job is removed after publishing the PDF');
  } finally { delete process.env.MAVISO_PREVIEW_TEST_SECRET; }
});

test('DOCX original-layout preview uses Writer PDF export, not editable extraction', async t => {
  const root = await temp(t), dataRoot = join(root, 'private'), source = join(root, 'original.docx'), tools = await fakeSoffice(root);
  await writeFile(source, officePackage('docx')); await (await import('node:fs/promises')).mkdir(dataRoot, {mode: 0o700});
  const result = await previewOfficeDocument({inputPath: source, dataRoot, format: 'docx', sofficePath: tools.bin});
  assert.equal(result.format, 'docx');
  const observation = JSON.parse(await readFile(tools.marker, 'utf8'));
  assert.equal(observation.args[6], 'pdf:writer_pdf_Export');
  assert.equal((await readFile(join(dataRoot, 'previews', result.previewRef, 'preview.pdf'))).subarray(0, 5).toString(), '%PDF-');
});

test('preview never asks LibreOffice to resolve external linked images or objects, but permits inert hyperlinks', async t => {
  const root = await temp(t), dataRoot = join(root, 'private'), source = join(root, 'external.docx'), tools = await fakeSoffice(root);
  await (await import('node:fs/promises')).mkdir(dataRoot, {mode: 0o700});
  const safeLinks = new AdmZip(officePackage('docx'));
  safeLinks.addFile('word/_rels/document.xml.rels', Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.test/source" TargetMode="External"/></Relationships>'));
  await writeFile(source, safeLinks.toBuffer());
  const safePreview = await previewOfficeDocument({inputPath: source, dataRoot, format: 'docx', sofficePath: tools.bin});
  await discardOfficePreview(dataRoot, safePreview.previewRef);

  const linkedObject = new AdmZip(officePackage('docx'));
  linkedObject.addFile('word/_rels/document.xml.rels', Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rImage" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://example.test/image.png" TargetMode="External"/></Relationships>'));
  await writeFile(source, linkedObject.toBuffer());
  const converterInvocations = await readFile(tools.marker);
  await assert.rejects(previewOfficeDocument({inputPath: source, dataRoot, format: 'docx', sofficePath: tools.bin}), /external|network|linked/i);
  assert.deepEqual(await readFile(tools.marker), converterInvocations, 'a linked external resource is rejected before starting the converter');
  assert.deepEqual(await readdir(join(dataRoot, 'previews')), []);
});

test('preview rejects oversized advertised per-entry and aggregate ZIP expansion before starting LibreOffice', async t => {
  const root = await temp(t), dataRoot = join(root, 'private'), source = join(root, 'oversized.docx'), tools = await fakeSoffice(root);
  await (await import('node:fs/promises')).mkdir(dataRoot, {mode: 0o700});
  const single = new AdmZip(officePackage('docx'));
  single.addFile('word/media/oversized.bin', Buffer.from('synthetic'));
  await writeFile(source, forgeUncompressedSize(single.toBuffer(), 'word/media/oversized.bin', 64 * 1024 * 1024 + 1));
  await assert.rejects(previewOfficeDocument({inputPath: source, dataRoot, format: 'docx', sofficePath: tools.bin}), /size|uncompressed|limit/i);
  await assert.rejects(readFile(tools.marker), /ENOENT/);

  const aggregate = new AdmZip(officePackage('docx'));
  for (let i = 0; i < 5; i++) aggregate.addFile(`word/media/empty-${i}.bin`, Buffer.alloc(0));
  let oversized = aggregate.toBuffer();
  for (let i = 0; i < 5; i++) oversized = forgeUncompressedSize(oversized, `word/media/empty-${i}.bin`, 60 * 1024 * 1024);
  await writeFile(source, oversized);
  await assert.rejects(previewOfficeDocument({inputPath: source, dataRoot, format: 'docx', sofficePath: tools.bin}), /size|uncompressed|limit/i);
  await assert.rejects(readFile(tools.marker), /ENOENT/);
  await assert.rejects(readdir(join(dataRoot, 'previews')), /ENOENT/);
});

test('preview bounds actual DEFLATE expansion when an entry lies about its uncompressed size', async t => {
  const root = await temp(t), dataRoot = join(root, 'private'), source = join(root, 'understated.docx'), tools = await fakeSoffice(root);
  await (await import('node:fs/promises')).mkdir(dataRoot, {mode: 0o700});
  const zip = new AdmZip(officePackage('docx'));
  zip.addFile('word/media/understated.bin', Buffer.alloc(4 * 1024 * 1024, 0x61));
  await writeFile(source, forgeUncompressedSize(zip.toBuffer(), 'word/media/understated.bin', 1));
  await assert.rejects(previewOfficeDocument({inputPath: source, dataRoot, format: 'docx', sofficePath: tools.bin}));
  await assert.rejects(readFile(tools.marker), /ENOENT/);
  await assert.rejects(readdir(join(dataRoot, 'previews')), /ENOENT/);
});

test('preview aborts a valid DEFLATE stream expanding beyond the aggregate cap despite forged tiny size headers', async t => {
  const root = await temp(t), dataRoot = join(root, 'private'), source = join(root, 'aggregate-bomb.docx'), tools = await fakeSoffice(root);
  await (await import('node:fs/promises')).mkdir(dataRoot, {mode: 0o700});
  const bomb=await zipWithUnderdeclaredDeflateBomb('docx',256*1024*1024+1);
  await writeFile(source,bomb);
  await assert.rejects(previewOfficeDocument({inputPath:source,dataRoot,format:'docx',sofficePath:tools.bin}),/expansion|size|limit|malformed/i);
  await assert.rejects(readFile(tools.marker),/ENOENT/);
  await assert.rejects(readdir(join(dataRoot,'previews')),/ENOENT/);
});

test('preview rejects unsupported, mismatched, malformed, noncanonical and symlink inputs without publishing', async t => {
  const root = await temp(t), dataRoot = join(root, 'private'), bad = join(root, 'bad.pptx'), wrong = join(root, 'wrong.docx'), link = join(root, 'link.pptx'), tools = await fakeSoffice(root);
  await (await import('node:fs/promises')).mkdir(dataRoot, {mode: 0o700});
  await writeFile(bad, Buffer.from('PK\x03\x04truncated')); await writeFile(wrong, officePackage('docx')); await symlink(bad, link);
  await assert.rejects(previewOfficeDocument({inputPath: bad, dataRoot, format: 'pptx', sofficePath: tools.bin}));
  await assert.rejects(previewOfficeDocument({inputPath: wrong, dataRoot, format: 'pptx', sofficePath: tools.bin}));
  await assert.rejects(previewOfficeDocument({inputPath: 'relative.pptx', dataRoot, format: 'pptx', sofficePath: tools.bin}));
  await assert.rejects(previewOfficeDocument({inputPath: link, dataRoot, format: 'pptx', sofficePath: tools.bin}));
  await assert.rejects(previewOfficeDocument({inputPath: wrong, dataRoot, format: 'xlsx' as any, sofficePath: tools.bin}));
  await assert.rejects(readdir(join(dataRoot, 'previews')));
});

test('converter failures report only bounded sanitized exit diagnostics and clean the private job', async t => {
  for (const [mode, category] of [['exit71-permission', 'permission-denial-marker'], ['exit71-opaque', 'unclassified-stderr']] as const) {
    const root = await temp(t), dataRoot = join(root, 'private'), source = join(root, 'original.docx'), tools = await fakeSoffice(root, mode);
    await (await import('node:fs/promises')).mkdir(dataRoot, {mode: 0o700}); await writeFile(source, officePackage('docx'));
    await assert.rejects(previewOfficeDocument({inputPath: source, dataRoot, format: 'docx', sofficePath: tools.bin}), error => {
      assert.match((error as Error).message, /exit 71/);
      assert.match((error as Error).message, new RegExp(category));
      assert.equal((error as {code?:string}).code, 'office_preview_failed');
      const ipc = safeJobError(error);
      assert.match(ipc.message, /exit 71/);
      assert.match(ipc.message, new RegExp(category));
      assert.doesNotMatch(safeJobError(Object.assign(new Error('Office preview convert failed (exit 71; signal none; permission-denial-marker) /Users/private.docx'), {code:'office_preview_failed'})).message, /private\.docx/);
      assert.equal((error as Error).message.includes('PRIVATE_SENTINEL'), false);
      assert.equal((error as Error).message.includes('/synthetic/private/path'), false);
      return true;
    });
    await assert.rejects(readdir(join(dataRoot, 'previews')), /ENOENT/);
    assert.deepEqual((await readdir(dataRoot)).filter(name => name.startsWith('.maviso-preview-')), []);
  }
});

test('cancelling the fake converter kills its owned process group and removes the private job', async t => {
  const root = await temp(t), dataRoot = join(root, 'private'), source = join(root, 'original.pptx'), tools = await fakeSoffice(root, 'hang');
  await (await import('node:fs/promises')).mkdir(dataRoot, {mode: 0o700}); await writeFile(source, officePackage('pptx'));
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 80);
  try {
    await assert.rejects(previewOfficeDocument({inputPath: source, dataRoot, format: 'pptx', sofficePath: tools.bin, signal: abort.signal}), /cancel/i);
  } finally { clearTimeout(timer); }
  await assert.rejects(readdir(join(dataRoot, 'previews')), /ENOENT/);
  assert.deepEqual((await readdir(dataRoot)).filter(name => name.startsWith('.maviso-preview-')), []);
});

test('preview rejects malformed PDFs and converter timeouts, leaving no partial artifact', async t => {
  const root = await temp(t), dataRoot = join(root, 'private'), source = join(root, 'original.pptx');
  await (await import('node:fs/promises')).mkdir(dataRoot, {mode: 0o700}); await writeFile(source, officePackage('pptx'));
  const bad = await fakeSoffice(root, 'bad-pdf');
  await assert.rejects(previewOfficeDocument({inputPath: source, dataRoot, format: 'pptx', sofficePath: bad.bin}), /PDF/i);
  await assert.rejects(readdir(join(dataRoot, 'previews')), /ENOENT/);
  const slow = await fakeSoffice(root, 'hang');
  await assert.rejects(previewOfficeDocument({inputPath: source, dataRoot, format: 'pptx', sofficePath: slow.bin, timeoutMs: 50}), /timed out/i);
  await assert.rejects(readdir(join(dataRoot, 'previews')), /ENOENT/);
});

test('converter policy accepts only fixed preview PPTX/DOCX inputs and PDF outputs', async t => {
  const root = await temp(t), job = join(root, '.maviso-preview-test_nonce');
  const fs = await import('node:fs/promises');
  await fs.mkdir(join(job, 'profile'), {recursive: true, mode: 0o700}); await fs.mkdir(join(job, 'preview'), {mode: 0o700});
  const base = [`-env:UserInstallation=${pathToFileURL(join(job, 'profile')).href}`, '--headless', '--nologo', '--nodefault', '--norestore'];
  for (const [name, format] of [['document.pptx', 'pdf:impress_pdf_Export'], ['document.docx', 'pdf:writer_pdf_Export']]) {
    await writeFile(join(job, name), officePackage(name.endsWith('.pptx') ? 'pptx' : 'docx'));
    const accepted = await validateInvocation(job, [...base, '--convert-to', format, '--outdir', join(job, 'preview'), join(job, name)]);
    assert.equal(accepted.job, job);
    await assert.rejects(validateInvocation(job, [...base, '--convert-to', name.endsWith('.pptx') ? 'pdf:writer_pdf_Export' : 'pdf:impress_pdf_Export', '--outdir', join(job, 'preview'), join(job, name)]));
  }
  await assert.rejects(validateInvocation(job, [...base, '--convert-to', 'pdf:impress_pdf_Export', '--outdir', root, join(job, 'document.pptx')]));
});

test('WorkerService exposes preview only through strict native-grant parameters and nonce-only references', async t => {
  const root = await temp(t), source = join(root, 'original.pptx'), tools = await fakeSoffice(root), service = new WorkerService();
  await writeFile(source, officePackage('pptx'));
  await service.handle('initialize', {dataRoot: root, tools: {sofficePath: tools.bin, ffmpegPath: 'ffmpeg', ffprobePath: 'ffprobe'}});
  assert.ok(parseRequest(JSON.stringify({id: 'p', method: 'document.preview', params: {inputPath: source, format: 'pptx'}})));
  await assert.rejects(service.handle('document.preview', {inputPath: source, format: 'pptx', credential: 'nope'}));
  const result = await service.handle('document.preview', {inputPath: source, format: 'pptx'}) as any;
  assert.deepEqual(Object.keys(result).sort(), ['format', 'previewRef', 'sha256']);
  assert.equal(result.format, 'pptx'); assert.match(result.previewRef, /^[0-9a-f-]{36}$/);
  await service.handle('document.preview.discard', {previewRef: result.previewRef});
  await assert.rejects(stat(join(root, 'previews', result.previewRef)));
  await assert.rejects(service.handle('document.preview.discard', {previewRef: '../original.pptx'}));
});

test('WorkerService includes time elapsed since RPC receipt in the preview deadline', async t => {
  const root = await temp(t), source = join(root, 'original.pptx'), tools = await fakeSoffice(root), service = new WorkerService();
  await writeFile(source, officePackage('pptx'));
  await service.handle('initialize', {dataRoot: root, tools: {sofficePath: tools.bin, ffmpegPath: 'ffmpeg', ffprobePath: 'ffprobe'}});
  try {
    await assert.rejects(
      service.handle('document.preview', {inputPath: source, format: 'pptx', timeoutMs: 5_000}, performance.now() - 6_000),
      /timed out/i,
    );
    await assert.rejects(readFile(tools.marker), /ENOENT/);
    await assert.rejects(readdir(join(root, 'previews')), /ENOENT/);
    assert.deepEqual((await readdir(root)).filter(name => name.startsWith('.maviso-preview-')), []);
  } finally {
    await service.shutdown();
  }
});

test('preview deadline expiring during job cleanup discards the unclaimed artifact and cleans the owned root', async () => {
  const calls:string[]=[];
  const deadlineAt=performance.now()+10;
  await assert.rejects(finalizeOwnedOfficePreview({
    resultReady:true,deadlineAt,
    removeJob:async()=>{calls.push('job');await new Promise(resolve=>setTimeout(resolve,30));},
    removeArtifact:async()=>{calls.push('artifact');},
    removePreviewRoot:async()=>{calls.push('root');},
  }),/timed out/i);
  assert.deepEqual(calls,['job','artifact','root']);
});

test('job removal failure does not skip owned artifact and preview-root cleanup', async () => {
  const calls:string[]=[],failure=Object.assign(new Error('synthetic job cleanup failure'),{code:'EIO'});
  await assert.rejects(finalizeOwnedOfficePreview({
    resultReady:true,deadlineAt:performance.now()+5_000,
    removeJob:async()=>{calls.push('job');throw failure;},
    removeArtifact:async()=>{calls.push('artifact');},
    removePreviewRoot:async()=>{calls.push('root');},
  }),error=>error===failure);
  assert.deepEqual(calls,['job','artifact','root']);
});

test('discard removes only a valid generated preview directory and never touches source files', async t => {
  const root = await temp(t), dataRoot = join(root, 'private'), source = join(root, 'original.docx'), tools = await fakeSoffice(root);
  const original = officePackage('docx');
  await (await import('node:fs/promises')).mkdir(dataRoot, {mode: 0o700}); await writeFile(source, original);
  const result = await previewOfficeDocument({inputPath: source, dataRoot, format: 'docx', sofficePath: tools.bin});
  await discardOfficePreview(dataRoot, result.previewRef);
  assert.deepEqual(await readFile(source), original);
  await assert.rejects(discardOfficePreview(dataRoot, result.previewRef));
  await assert.rejects(discardOfficePreview(dataRoot, '../original.docx'));
});
