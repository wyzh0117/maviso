import type {ContentBlock,MediaAsset,MediaKind} from '../../contracts/src/index.ts';

export interface MediaElementLike {
  readonly localName:string;
  getAttribute(name:string):string|null;
  closest?(selector:string):{readonly localName:string}|null;
}

export function canonicalReference(value:string):string {
  try{return /^[a-z][a-z\d+.-]*:/i.test(value)?value:decodeURIComponent(value.split(/[?#]/)[0]);}
  catch{return value;}
}

export function mediaNodeKind(element:MediaElementLike):MediaKind|undefined {
  const tag=element.localName.toLowerCase();
  if(tag==='img')return 'image';
  if(tag==='video'||tag==='audio')return tag;
  if(tag==='source'){
    const parent=element.closest?.('video,audio')?.localName.toLowerCase();
    return parent==='video'||parent==='audio'?parent:undefined;
  }
  return undefined;
}

export function blockMediaKind(block:Pick<ContentBlock,'kind'>):MediaKind|undefined {
  if(block.kind==='image'||block.kind==='video'||block.kind==='audio')return block.kind;
  if(block.kind==='quote')return 'web';
  return undefined;
}

function matchMediaReference(element:MediaElementLike,attribute:'src'|'poster',media:MediaAsset[]):MediaAsset|undefined {
  const value=element.getAttribute(attribute);
  if(!value)return undefined;
  const kind=attribute==='poster'?'image':mediaNodeKind(element);
  if(!kind)return undefined;
  const reference=canonicalReference(value);
  return media.find(item=>item.kind===kind&&(attribute==='poster'
    ?[item.relativePath,item.posterPath,item.url]
    :[item.relativePath,item.url]
  ).some(path=>!!path&&canonicalReference(path)===reference));
}

export function matchMediaNode(element:MediaElementLike,media:MediaAsset[]):MediaAsset|undefined {
  const explicit=element.getAttribute('data-media-id');
  if(explicit!==null)return media.find(item=>item.id===explicit&&item.kind===mediaNodeKind(element));
  return matchMediaReference(element,'src',media);
}

export function matchMediaPoster(element:MediaElementLike,media:MediaAsset[]):MediaAsset|undefined {
  return matchMediaReference(element,'poster',media);
}
