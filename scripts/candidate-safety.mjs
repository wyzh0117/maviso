// A failed candidate is never release acceptance. No credentials or network.
import {readFile,appendFile,lstat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
export async function candidateIsSafe(root){
 try{
  const out=join(root,'artifacts/native-integration');
  const plain=async path=>{const s=await lstat(path);if(!s.isFile()||s.isSymbolicLink())throw Error('Not a plain file');return readFile(path,'utf8');};
  const absent=async path=>{try{await lstat(path);return false;}catch(e){if(e.code==='ENOENT')return true;throw e;}};
  const marker=JSON.parse(await plain(join(out,'artifact-upload-safe.json')));
  if(marker.safe!==true||marker.literalScan!=='passed'||(await plain(join(out,'secret-literal-scan.txt'))).trim()!=='passed')return false;
  if(!['confirmed_absent','recovered_and_absent'].includes((await plain(join(out,'keychain-recovery.txt'))).trim()))return false;
  for(const name of ['invalid-key','generation-race'])if(!['confirmed_absent','recovered_and_absent'].includes((await plain(join(out,'integration-gates',name,'keychain-recovery.txt'))).trim()))return false;
  if(JSON.parse(await plain(join(out,'results.json'))).status!=='failed')return false;
  if(!await absent(join(out,'temporary-keychain-service.txt'))){
   if(!/^app\.maviso\.integration\.[A-Za-z0-9-]+$/.test((await plain(join(out,'temporary-keychain-service.txt'))).trim()))return false;
   if((await plain(join(out,'keychain-cleanup.txt'))).trim()!=='true')return false;
  }else if(!await absent(join(out,'keychain-cleanup.txt'))&&(await plain(join(out,'keychain-cleanup.txt'))).trim()!=='true')return false;
  for(const name of ['private-test-session','import-preflight-session','import-session-0','import-session-1','import-session-2'])if(!await absent(join(out,name)))return false;
  const archive=join(root,'dist/Maviso-macos26-arm64.zip'),stat=await lstat(archive);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size===0)return false;
  const match=(await plain(archive+'.sha256')).match(/^([a-f0-9]{64})  dist\/Maviso-macos26-arm64\.zip\s*$/);
  if(!match)return false;
  const hash=createHash('sha256');for await(const data of createReadStream(archive))hash.update(data);
  return hash.digest('hex')===match[1];
 }catch{return false;}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3)throw Error('Expected GitHub output file');
 await appendFile(process.argv[2],`candidate=${await candidateIsSafe(process.cwd())}\n`);
}
