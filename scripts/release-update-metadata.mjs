// Publish only already-signed public update metadata for the exact verified release archive.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash,createPublicKey,verify} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,open,readFile,writeFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';

const manifestFields=['schemaVersion','keyID','bundleIdentifier','version','build','executable','assetName','archiveSHA256','signature'];
const archiveName='Maviso-macos26-arm64.zip';
const sha=/^[a-f0-9]{64}$/;
const boundedInt=value=>value.length<=19&&BigInt(value)<=9_223_372_036_854_775_807n;

async function readJSON(file){
 try{return JSON.parse(await readFile(file,'utf8'));}
 catch{throw new Error('Invalid release metadata JSON');}
}

async function verifyUpdateManifest(manifest,verified){
 assert(manifest&&typeof manifest==='object'&&!Array.isArray(manifest)
  &&Object.keys(manifest).length===manifestFields.length&&manifestFields.every(key=>Object.hasOwn(manifest,key)),
 'Invalid update manifest fields');
 assert(manifest.schemaVersion===1&&manifestFields.slice(1).every(key=>typeof manifest[key]==='string'),
 'Invalid update manifest field types');
 assert(manifest.bundleIdentifier==='app.maviso.Maviso'&&manifest.executable==='Maviso'
  &&manifest.assetName===archiveName&&sha.test(manifest.archiveSHA256),
 'Invalid update bundle or archive identity');
 assert(/^\d+\.\d+\.\d+$/.test(manifest.version)&&manifest.version.split('.').every(boundedInt)
  &&/^[1-9]\d*$/.test(manifest.build)&&boundedInt(manifest.build)
  &&manifest.version===verified.tag.slice(1).split('-')[0],
 'Invalid update version/build or release tag mismatch');
 assert(manifest.archiveSHA256===verified.archiveSHA256,'Update manifest does not bind the verified archive digest');

 const trust=await readFile(new URL('../apps/macos/Sources/MavisoNative/UpdateTrust.swift',import.meta.url),'utf8');
 const keyIDs=[...trust.matchAll(/^\s*public static let keyID="([a-f0-9]{16})"$/gm)];
 const keys=[...trust.matchAll(/^\s*public static let publicKeyBase64="([A-Za-z0-9+/]{43}=)"$/gm)];
 assert(keyIDs.length===1&&keys.length===1,'Cannot read the pinned client update trust');
 const keyID=keyIDs[0][1],rawKey=Buffer.from(keys[0][1],'base64');
 assert(rawKey.length===32&&createHash('sha256').update(rawKey).digest('hex').slice(0,16)===keyID
  &&manifest.keyID===keyID,'Update key does not match the pinned client key');
 assert(/^[A-Za-z0-9+/]{86}==$/.test(manifest.signature),'Invalid update signature encoding');
 const signature=Buffer.from(manifest.signature,'base64');
 assert(signature.length===64&&signature.toString('base64')===manifest.signature,'Invalid update signature encoding');
 const key=createPublicKey({key:{kty:'OKP',crv:'Ed25519',x:rawKey.toString('base64url')},format:'jwk'});
 const payload=Buffer.from(['MAVISO-UPDATE',...manifestFields.slice(0,-1).map(name=>manifest[name]),''].join('\n'));
 assert(verify(null,payload,key,signature),'Update signature is not trusted by the client key');
}

function inspectBundlePlist(fd){
 const python=`import json, os, plistlib, stat, zipfile
with os.fdopen(3, 'rb') as archive, zipfile.ZipFile(archive) as app_zip:
    entries = app_zip.infolist()
    matches = [entry for entry in entries if entry.filename == 'Maviso.app/Contents/Info.plist']
    if len(entries) > 60000 or len(matches) != 1:
        raise SystemExit(65)
    entry = matches[0]
    if (not stat.S_ISREG(entry.external_attr >> 16) or not 0 < entry.file_size <= 1048576
        or entry.flag_bits & 1 or entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
        raise SystemExit(65)
    with app_zip.open(entry) as raw:
        data = raw.read(1048577)
    if len(data) != entry.file_size:
        raise SystemExit(65)
    info = plistlib.loads(data)
    keys = ['CFBundleIdentifier', 'CFBundleExecutable', 'CFBundleShortVersionString', 'CFBundleVersion',
            'CFBundlePackageType', 'MavisoProofOnly']
    print(json.dumps({key: info.get(key) for key in keys}))
`;
 const result=spawnSync('/usr/bin/python3',['-I','-c',python],{stdio:['ignore','pipe','pipe',fd],encoding:'utf8',timeout:20_000,maxBuffer:16*1024});
 assert(!result.error&&result.status===0,'Accepted ZIP lacks a single bounded regular product Info.plist');
 return JSON.parse(result.stdout);
}

async function verifyArchive(path,manifest){
 assert(basename(path)===manifest.assetName,'Staged archive basename differs from the signed update asset');
 const archive=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try {
  const before=await archive.stat({bigint:true});
  assert(before.isFile()&&before.size>0n&&before.size<=2_000_000_000n,'Accepted ZIP is not a bounded regular file');
  const hash=createHash('sha256');
  for await(const chunk of archive.createReadStream({autoClose:false}))hash.update(chunk);
  assert(hash.digest('hex')===manifest.archiveSHA256,'Staged archive digest differs from the verified update asset');
  const info=inspectBundlePlist(archive.fd);
  assert(info.CFBundleIdentifier===manifest.bundleIdentifier&&info.CFBundleExecutable===manifest.executable
   &&info.CFBundleShortVersionString===manifest.version&&info.CFBundleVersion===manifest.build
   &&info.CFBundlePackageType==='APPL'&&info.MavisoProofOnly===false,
  'Archive product identity differs from the signed update metadata');
  const after=await lstat(path,{bigint:true});
  assert(after.isFile()&&['dev','ino','size','mtimeNs','ctimeNs'].every(field=>after[field]===before[field]),
  'Staged archive changed during update metadata verification');
 }finally{await archive.close();}
}

try {
 const [publishPath,verifiedPath,archivePath]=process.argv.slice(2);
 assert(process.argv.length===5,'Usage: release-update-metadata.mjs publish.json verified.json staged-app.zip');
 const [publish,verified]=await Promise.all([readJSON(publishPath),readJSON(verifiedPath)]);
 assert(publish&&verified&&typeof verified.tag==='string'&&/^v\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(verified.tag)
  &&typeof verified.sourceCommit==='string'&&/^[a-f0-9]{40}$/.test(verified.sourceCommit)
  &&Number.isSafeInteger(verified.acceptanceRunId)&&verified.acceptanceRunId>0
  &&typeof verified.archiveSHA256==='string'&&sha.test(verified.archiveSHA256)
  &&['tag','sourceCommit','acceptanceRunId','archiveSHA256'].every(field=>publish[field]===verified[field]),
 'Publication metadata does not match the original release-verification receipt');
 await verifyUpdateManifest(publish.updateManifest,verified);
 await verifyArchive(archivePath,publish.updateManifest);
 await writeFile(join(dirname(archivePath),'Maviso-update.json'),JSON.stringify(publish.updateManifest,null,2)+'\n',{flag:'wx',mode:0o644});
}catch(error){
 console.error('Release update metadata verification failed:',error.message);
 process.exitCode=1;
}
