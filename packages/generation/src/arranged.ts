import path from 'node:path';
import {promises as fs} from 'node:fs';
import {parseHTML} from 'linkedom';
import type {GenerationRequest,GenerationPlan,DocumentSnapshot,SourceRef} from '../../contracts/src/index.ts';
import {serializeHTML,serializeMarkdown} from '../../document/src/standard.ts';
import {escape,cleanHTML} from './content.ts';
import type {PreparedMedia} from './files.ts';
import {safeInput,sha256} from './files.ts';
import {abort,fail,localAVForSource,mayArchiveLocalMedia} from './planning.ts';
import {safeURL} from './renderers.ts';
function arrangedAsset(item:PreparedMedia) {
 const asset={...item.asset};
 if(item.relativePath)asset.relativePath=item.relativePath;
 else if(!mayArchiveLocalMedia(asset))delete asset.relativePath;
 if(item.posterRelativePath)asset.posterPath=item.posterRelativePath;
 return asset;
}
/** Portable source companions use the same standard-file serializer as the editor. */
export async function writeArranged(request:GenerationRequest,plan:GenerationPlan,media:Map<string,PreparedMedia>,usedSources:SourceRef[],root:string,stage:string,signal?:AbortSignal):Promise<Map<string,string>>{
 const sourceLinks=new Map<string,string>();const sources:SourceRef[]=[];
 for(const source of usedSources){
  abort(signal);const copy={...source};
  if(source.relativePath){
   const input=await safeInput(root,source.relativePath);
   const bytes=await fs.readFile(input);
   const digest=sha256(bytes);
   const linkedMedia=localAVForSource(source,request.snapshot.media);
   if(linkedMedia.length&&!linkedMedia.some(item=>mayArchiveLocalMedia(item)&&item.verification?.sha256===digest)){
    fail('media_hash_mismatch','Local media changed since verification; reverify before export.');
   }
   const ext=path.extname(input);
   const relative='sources/'+digest+(/^[.][a-zA-Z0-9]{1,10}$/.test(ext)?ext:'.bin');
   await fs.mkdir(path.join(stage,'sources'),{recursive:true});
   await fs.writeFile(path.join(stage,relative),bytes);
   copy.relativePath=relative;
   sourceLinks.set(source.id,relative);
  }
  sources.push(copy);
 }
 const used=new Set(plan.pages.flatMap(p=>p.blockIds));const snapshot:DocumentSnapshot={...structuredClone(request.snapshot),title:escape(request.snapshot.title),originals:[],issues:[],sources,media:[...media.values()].map(arrangedAsset),sections:request.snapshot.sections.map(section=>({...section,title:escape(section.title),blocks:section.blocks.filter(b=>used.has(b.id)).map(block=>{const {document}=parseHTML('<html><body>'+cleanHTML(block.html)+'</body></html>');const represented=new Set<string>();for(const node of document.querySelectorAll('img,video,audio,source')){const src=node.getAttribute('src');const id=node.getAttribute('data-media-id');const item=[...media.values()].find(m=>id===m.asset.id||!!src&&(src===m.asset.relativePath||src===m.asset.url))??(block.mediaId?media.get(block.mediaId):undefined);if(!item)continue;represented.add(item.asset.id);if(item.relativePath)node.setAttribute('src',item.relativePath);else{const span=document.createElement('span');span.textContent=item.asset.title+' · '+item.asset.state+'; link only, not embedded'+(item.asset.url?' '+item.asset.url:'');node.replaceWith(span);}if(item.posterRelativePath)node.setAttribute('poster',item.posterRelativePath);}if(block.mediaId&&!represented.has(block.mediaId)){const item=media.get(block.mediaId)!;const figure=document.createElement('figure');let visual='';if(item.relativePath&&item.asset.kind==='image')visual='<img src="'+escape(item.relativePath)+'" alt="'+escape(item.asset.title)+'">';else if(item.relativePath&&['video','audio'].includes(item.asset.kind))visual='<'+item.asset.kind+' controls src="'+escape(item.relativePath)+'"'+(item.posterRelativePath?' poster="'+escape(item.posterRelativePath)+'"':'')+'></'+item.asset.kind+'>';else if(item.posterRelativePath)visual='<img src="'+escape(item.posterRelativePath)+'" alt="'+escape(item.asset.title)+'">';const label=escape(item.asset.title+' · '+item.asset.state+(item.embedded?'':' (link only, not embedded)'));figure.innerHTML=visual+'<figcaption>'+(safeURL(item.asset.url)?'<a href="'+escape(item.asset.url!)+'">'+label+'</a>':label)+'</figcaption>';document.body.appendChild(figure);}for(const link of document.querySelectorAll('a[href]')){const href=link.getAttribute('href');const source=usedSources.find(s=>s.relativePath===href);if(source&&sourceLinks.has(source.id))link.setAttribute('href',sourceLinks.get(source.id)!);}return {...block,html:document.body.innerHTML};})})).filter(s=>s.blocks.length)};
 await fs.writeFile(path.join(stage,'arranged.html'),serializeHTML(snapshot));await fs.writeFile(path.join(stage,'arranged.md'),serializeMarkdown(snapshot));return sourceLinks;
}
