import {chmod, mkdir, open, readFile, writeFile} from 'node:fs/promises';
import {generateKeyPairSync, createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {join} from 'node:path';

const directory=join(homedir(),'Library','Application Support','Maviso Release Signing');
const privatePath=join(directory,'update-ed25519-private.pem');
const trustPath=new URL('../apps/macos/Sources/MavisoNative/UpdateTrust.swift',import.meta.url);
await mkdir(directory,{mode:0o700});
await chmod(directory,0o700);
const trust=await readFile(trustPath,'utf8');
if(!trust.includes('@@UPDATE_KEY_ID@@')||!trust.includes('@@UPDATE_PUBLIC_KEY@@'))throw new Error('Update trust anchor is already configured; refusing to replace it.');
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const publicDER=publicKey.export({format:'der',type:'spki'});
const rawPublic=publicDER.subarray(publicDER.length-32);
const keyID=createHash('sha256').update(rawPublic).digest('hex').slice(0,16);
const handle=await open(privatePath,'wx',0o600);
try{await handle.writeFile(privateKey.export({format:'pem',type:'pkcs8'}));await handle.sync()}finally{await handle.close()}
await chmod(privatePath,0o600);
const updated=trust.replace('@@UPDATE_KEY_ID@@',keyID).replace('@@UPDATE_PUBLIC_KEY@@',rawPublic.toString('base64'));
await writeFile(trustPath,updated,{mode:0o644});
process.stdout.write(`Created internal update signing key outside the repository.\nKey ID: ${keyID}\nPublic key SHA-256: ${createHash('sha256').update(rawPublic).digest('hex')}\nPrivate key path: ${privatePath}\n`);
