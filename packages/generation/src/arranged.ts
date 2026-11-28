import path from 'node:path';
import {promises as fs} from 'node:fs';
import {parseHTML} from 'linkedom';
import type {GenerationRequest,GenerationPlan,DocumentSnapshot,SourceRef} from '../../contracts/src/index.ts';
import {serializeHTML,serializeMarkdown} from '../../document/src/standard.ts';
import {escape,cleanHTML,mediaForNode} from './content.ts';
import {blockMediaKind,matchMediaPoster} from '../../document/src/media-references.ts';
import type {PreparedMedia} from './files.ts';
import {safeInput,sha256} from './files.ts';
import {abort,fail,localAVForSource,mayArchiveLocalMedia,referencePath} from './planning.ts';
import {safeURL} from './renderers.ts';
function arrangedAsset(item:PreparedMedia) {
 const asset={...item.asset};
 if(item.relativePath)asset.relativePath=item.relativePath;else delete asset.relativePath;
 if(item.posterRelativePath)asset.posterPath=item.posterRelativePath;else delete asset.posterPath;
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
 const used=new Set(plan.pages.flatMap(p=>p.blockIds));
 const snapshot:DocumentSnapshot={
  ...structuredClone(request.snapshot),title:escape(request.snapshot.title),originals:[],issues:[],sources,
  media:[...media.values()].map(arrangedAsset),
  sections:request.snapshot.sections.map(section=>({...section,title:escape(section.title),blocks:section.blocks.filter(b=>used.has(b.id)).map(block=>{
   const {document}=parseHTML('<html><body>'+cleanHTML(block.html)+'</body></html>');
   const represented=new Set<string>(),mediaAssets=[...media.values()].map(item=>item.asset);
   const fallbackFor=(item:PreparedMedia,posterPath?:string,withMedia=false)=>{
    const figure=document.createElement('figure');
    if(withMedia&&item.relativePath&&item.asset.kind==='image'){const image=document.createElement('img');image.setAttribute('src',item.relativePath);image.setAttribute('alt',item.asset.title);figure.appendChild(image);}
    else if(withMedia&&item.relativePath&&['video','audio'].includes(item.asset.kind)){const player=document.createElement(item.asset.kind);player.setAttribute('controls','');player.setAttribute('src',item.relativePath);if(item.asset.kind==='video'&&posterPath)player.setAttribute('poster',posterPath);figure.appendChild(player);}
    else if(posterPath){const image=document.createElement('img');image.setAttribute('src',posterPath);image.setAttribute('alt',item.asset.title);figure.appendChild(image);}
    const caption=document.createElement('figcaption'),label=document.createElement('span');
    label.textContent=item.asset.title+' · '+item.asset.state+(item.embedded?'':' (link only, not embedded)');
    if(safeURL(item.asset.url)){const link=document.createElement('a');link.setAttribute('href',item.asset.url!);link.textContent=label.textContent;caption.appendChild(link);}else caption.appendChild(label);
    figure.appendChild(caption);return figure;
   };
   for(const node of document.querySelectorAll('img,video,audio')){
    const asset=mediaForNode(node,block,mediaAssets),item=media.get(asset.id)!,poster=matchMediaPoster(node,mediaAssets);
    const posterPath=(poster?media.get(poster.id)?.relativePath:undefined)??item.posterRelativePath;
    represented.add(item.asset.id);
    for(const source of node.querySelectorAll('source'))source.remove();
    node.removeAttribute('poster');
    if(!item.relativePath){node.replaceWith(fallbackFor(item,posterPath));continue;}
    node.setAttribute('src',item.relativePath);
    if(node.localName==='video'&&posterPath)node.setAttribute('poster',posterPath);
   }
   if(block.mediaId&&!represented.has(block.mediaId)){
    const item=media.get(block.mediaId),kind=blockMediaKind(block);
    if(!item||(kind&&item.asset.kind!==kind))fail('missing_media','The block media reference is missing or has a different media kind.');
    document.body.appendChild(fallbackFor(item,item.posterRelativePath,true));
   }
   for(const link of document.querySelectorAll('a[href]')){
    const href=link.getAttribute('href');if(!href)continue;
    const source=usedSources.find(s=>!!s.relativePath&&referencePath(s.relativePath)===referencePath(href));
    if(source&&sourceLinks.has(source.id))link.setAttribute('href',sourceLinks.get(source.id)!);
   }
   return {...block,html:document.body.innerHTML};
  })})).filter(s=>s.blocks.length)
 };
 await fs.writeFile(path.join(stage,'arranged.html'),serializeHTML(snapshot));await fs.writeFile(path.join(stage,'arranged.md'),serializeMarkdown(snapshot));return sourceLinks;
}
