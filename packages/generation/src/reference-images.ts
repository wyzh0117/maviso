import path from 'node:path';
import {promises as fs} from 'node:fs';
import type {GenerationRequest} from '../../contracts/src/index.ts';
import type {CapabilityStatus} from '../../models/src/index.ts';
import {abort,fail} from './planning.ts';
import {safeInput,sha256,prepareMedia} from './files.ts';
import type {PlanRejectionDiagnosis} from './plan-diagnosis.ts';
export interface PlanningOptions {documentRoot?:string;ffmpegPath?:string;imageCapability?:CapabilityStatus;onPlanRejected?:(diagnosis:PlanRejectionDiagnosis)=>void}
export interface ReferenceImage {id:string;sha256:string;mimeType:string;byteLength:number;width:number;height:number;dataURL:string}
/** Only explicitly selected visual references may leave the machine as pixels. */
export async function referenceImages(request:GenerationRequest,options:PlanningOptions,signal?:AbortSignal):Promise<ReferenceImage[]>{
 const ids=request.brief.referenceImageIds;if(!ids.length)return [];abort(signal);
 if(options.imageCapability==='unsupported'||options.imageCapability==='failed')fail('vision_unavailable','This connection does not have supported image/vision input. Select a vision-capable model or remove the reference images.');
 if(ids.length>4||new Set(ids).size!==ids.length)fail('reference_limit','Select at most four distinct reference images (combined maximum 8 MiB).');
 if(!options.documentRoot)fail('reference_root_required','A documentRoot is required to securely read the selected reference image pixels.');
 const root=await fs.realpath(options.documentRoot);const selected=ids.map(id=>request.snapshot.media.find(m=>m.id===id)!);let total=0,actualTotal=0;
 for(const asset of selected){abort(signal);const file=await safeInput(root,asset.relativePath!);const stat=await fs.stat(file);total+=stat.size;if(total>8*1024*1024)fail('reference_limit','Selected reference image files exceed the combined 8 MiB limit.');const report=asset.verification;if(!report?.decoded||!/^[0-9a-f]{64}$/i.test(report.sha256)||!Object.keys(report.toolVersions??{}).length||report.reasons?.length)fail('reference_unverified','A selected reference image needs a successful decoder report and source hash before it can be sent.');const bytes=await fs.readFile(file);actualTotal+=bytes.length;if(actualTotal>8*1024*1024)fail('reference_limit','Selected reference image bytes exceed the combined 8 MiB limit.');if(sha256(bytes)!==report.sha256)fail('reference_hash_mismatch','A selected reference image changed since verification; source hash does not match.');}
 const stage=await fs.mkdtemp(path.join(root,'.maviso-reference-'));
 try{const prepared=await prepareMedia(root,stage,selected,signal,options.ffmpegPath);const result:ReferenceImage[]=[];let preparedTotal=0;for(const asset of selected){abort(signal);const image=prepared.get(asset.id)!;const bytes=await fs.readFile(image.path!);preparedTotal+=bytes.length;if(preparedTotal>8*1024*1024)fail('reference_limit','Prepared reference images exceed the combined 8 MiB limit.');const hash=sha256(bytes);if(hash!==asset.verification!.sha256||hash!==image.asset.verification?.sha256)fail('reference_hash_mismatch','Reference image bytes changed during preparation.');const ext=path.extname(image.path!).toLowerCase();const mimeType=ext==='.jpg'?'image/jpeg':ext==='.png'?'image/png':ext==='.gif'?'image/gif':undefined;if(!mimeType)fail('reference_type','Vision references currently require PNG, JPEG or GIF. Convert the selected image explicitly before sending.');result.push({id:asset.id,sha256:hash,mimeType,byteLength:bytes.length,width:image.width!,height:image.height!,dataURL:'data:'+mimeType+';base64,'+bytes.toString('base64')});}abort(signal);return result;}finally{await fs.rm(stage,{recursive:true,force:true});}
}
