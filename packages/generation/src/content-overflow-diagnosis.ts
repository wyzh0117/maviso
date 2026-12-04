import type {GenerationPlan,GenerationRequest} from '../../contracts/src/index.ts';
import type {Element,PageContent} from './content.ts';
import type {PreparedMedia} from './files.ts';
import {boundDiagnosisText} from './plan-diagnosis.ts';
import {measureElement,measureText,mediaLabel,type Design,type ElementMeasurement,type LayoutOverflowObservation,type TextMeasurement} from './renderers.ts';

export const CONTENT_OVERFLOW_SCHEMA='maviso.formal.content-overflow.v1' as const;
export const CONTENT_OVERFLOW_ALGORITHM='layoutPage.units.v1' as const;
export const CONTENT_OVERFLOW_GUARD='content-overflow.strict-guard.v1' as const;
export const MAX_CONTENT_OVERFLOW_DIAGNOSIS_BYTES=262144;
export const MAX_OVERFLOW_PAGES=40;
export const MAX_OVERFLOW_ITEMS=80;
export const MAX_TABLE_CELLS=64;
export const MAX_TABLE_ROWS=256;
export const MAX_OVERFLOW_WINDOW_CHARS=240;

export interface DiagnosisText extends TextMeasurement{window:string;windowStart:number;windowTruncated:boolean}
export interface EvidenceIdentity{kind:'block'|'source'|'media';id:string;field:string}
export interface OverflowOrigin{type:'plan-body'|'block'|'page-media'|'review';bodyIndex:number|null;blockId:string|null;mediaId:string|null;evidenceIds:EvidenceIdentity[]}
export interface OverflowItem{
 pageId:string;pageIndex:number;itemIndex:number;kind:Element['kind'];projected:boolean;origin:OverflowOrigin;role:string;
 fontPt:number;lineHeight:number;y:number;measuredHeight:number;availableBefore:number;endY:number;overflowBy:number;
 text?:DiagnosisText;
 table?:{rows:number;columns:number;rowHeights:number[];rowHeightsTruncated:boolean;cellCount:number;cellsTruncated:boolean;cells:({rowIndex:number;columnIndex:number;colspan:number;rowspan:number;availableWidth:number}&DiagnosisText)[]};
 media?:{mediaId:string;assetKind:string;state:string;embedded:boolean;hasImageOrPoster:boolean;reservedMediaHeight:number;captionCodePoints:number;captionLines:number;captionHeight:number};
}
export interface OverflowPage{
 pageId:string;pageIndex:number;planLayout:string;bodyCount:number;itemCount:number;blockIds:string[];mediaIds:string[];sourceIds:string[];idsTruncated:boolean;
 title:TextMeasurement;contentStartY:number;availableHeight:number;projectedFinalY:number;overflowItems:OverflowItem[];
}
export interface ContentOverflowDiagnosis{
 schema:typeof CONTENT_OVERFLOW_SCHEMA;capturedAt:string;code:'content_overflow';requestId:string;inputVersion:number;format:string;targetPages:number;pageCount:number;
 collection:{mode:'original-throw-plus-pure-projected-replay';algorithm:typeof CONTENT_OVERFLOW_ALGORITHM;algorithmVersion:1;unit:'inch';projectedReplay:true};
 guard:{version:typeof CONTENT_OVERFLOW_GUARD;comparison:'endY > maxContentY';maxContentY:number;itemGapAfter:number};
 layout:{officeDocument:boolean;pageWidth:number;pageHeight:number;margin:number;contentX:number;contentWidth:number;titleY:number;titleGapAfter:number;maxContentY:number;footerY:number;itemGapAfter:number;fontFamily:string;titlePt:number;bodyPt:number;headingPt:number;tablePt:number;captionPt:number;footerPt:number;lineHeight:number};
 firstFailure:OverflowItem;pages:OverflowPage[];totalOverflowItems:number;overflowItemsTruncated:boolean;pagesTruncated:boolean;
 unevaluatedTail:{itemsAfterFirstFailureNotActuallyLaidOut:number;pagesAfterFirstFailureNotActuallyLaidOut:number;firstUncheckedPageIndex:number|null};
 truncated:false;limits:{maxPages:number;maxOverflowItems:number;maxTableCellsPerItem:number;maxTableRowsPerItem:number;maxEvidenceIdsPerItem:number;maxWindowChars:number;maxFileBytes:number};limitations:string[];
}

const bounded=(value:string,max=120)=>boundDiagnosisText(value,max).text;
function diagnosisText(value:string,measured:TextMeasurement):DiagnosisText{const window=boundDiagnosisText(value,MAX_OVERFLOW_WINDOW_CHARS);return{...measured,window:window.text,windowStart:0,windowTruncated:window.truncated};}
function originFor(content:PageContent,element:Element,itemIndex:number):OverflowOrigin{
 const bodyElements=content.page.body.map((text,bodyIndex)=>({text,bodyIndex})).filter(item=>item.text.trim());
 if(element.kind==='text'&&!element.blockId){
  if(element.role==='caption'&&content.page.review)return{type:'review',bodyIndex:null,blockId:null,mediaId:null,evidenceIds:[]};
  return{type:'plan-body',bodyIndex:bodyElements[itemIndex]?.bodyIndex??null,blockId:null,mediaId:null,evidenceIds:content.page.sourceIds.slice(0,3).map(id=>({kind:'source',id:bounded(id),field:'title'}))};
 }
 if(element.blockId)return{type:'block',bodyIndex:null,blockId:bounded(element.blockId),mediaId:element.kind==='media'?bounded(element.mediaId):null,evidenceIds:[{kind:'block',id:bounded(element.blockId),field:'html'}]};
 if(element.kind==='media')return{type:'page-media',bodyIndex:null,blockId:null,mediaId:bounded(element.mediaId),evidenceIds:[{kind:'media',id:bounded(element.mediaId),field:'metadata'}]};
 return{type:'review',bodyIndex:null,blockId:null,mediaId:null,evidenceIds:[]};
}
function makeItem(content:PageContent,pageIndex:number,itemIndex:number,y:number,max:number,lineHeight:number,measurement:ElementMeasurement,media:Map<string,PreparedMedia>,projected:boolean):OverflowItem{
 const element=content.elements[itemIndex],item:OverflowItem={pageId:bounded(content.page.id),pageIndex,itemIndex,kind:element.kind,projected,origin:originFor(content,element,itemIndex),role:element.kind==='text'?element.role:element.kind,fontPt:measurement.fontPt,lineHeight,y,measuredHeight:measurement.h,availableBefore:max-y,endY:y+measurement.h,overflowBy:y+measurement.h-max};

 if(element.kind==='text')item.text=diagnosisText(element.text,measurement.text!);
 else if(element.kind==='table'){
  const cells=[] as NonNullable<OverflowItem['table']>['cells'];let flatIndex=0;
  for(let rowIndex=0;rowIndex<element.rows.length;rowIndex++)for(let columnIndex=0;columnIndex<element.rows[rowIndex].length;columnIndex++){
   const cell=element.rows[rowIndex][columnIndex],measured=measurement.cells![flatIndex++];if(cells.length<MAX_TABLE_CELLS)cells.push({rowIndex,columnIndex,colspan:cell.colspan,rowspan:cell.rowspan,availableWidth:measured.availableWidth,...diagnosisText(cell.text,measured.text)});
  }
  item.table={rows:element.rows.length,columns:element.columns,rowHeights:(measurement.rowHeights??[]).slice(0,MAX_TABLE_ROWS),rowHeightsTruncated:(measurement.rowHeights?.length??0)>MAX_TABLE_ROWS,cellCount:measurement.cells?.length??0,cellsTruncated:(measurement.cells?.length??0)>MAX_TABLE_CELLS,cells};
 }else{
  const prepared=media.get(element.mediaId)!,caption=measurement.caption!;item.text=diagnosisText(mediaLabel(prepared),caption);
  item.media={mediaId:bounded(element.mediaId),assetKind:bounded(prepared.asset.kind,40),state:bounded(prepared.asset.state,80),embedded:prepared.embedded,hasImageOrPoster:measurement.hasImageOrPoster===true,reservedMediaHeight:measurement.reservedMediaHeight!,captionCodePoints:caption.codePoints,captionLines:caption.lines,captionHeight:caption.measuredHeight};
 }
 return item;
}
function retainActual<T>(values:T[],limit:number,isActual:(value:T)=>boolean):T[]{
 const selected=values.slice(0,limit);if(values.length>limit&&!selected.some(isActual)){const index=values.findIndex(isActual);if(index>=0)selected[selected.length-1]=values[index];}
 return selected.sort((left,right)=>values.indexOf(left)-values.indexOf(right));
}

/** Builds a report only after the original renderer has thrown. Every item other
 * than that one actual throw is explicitly a pure deterministic projection. */
export function diagnoseContentOverflow(request:GenerationRequest,plan:GenerationPlan,pages:PageContent[],media:Map<string,PreparedMedia>,design:Design,officeDocument:boolean,actual:LayoutOverflowObservation,options:{now?:()=>Date}={}):ContentOverflowDiagnosis{
 const pageIndex=pages.findIndex(page=>page===actual.content),width=officeDocument?6.75:design.width-2*design.margin,max=officeDocument?9.4:6.65;
 if(pageIndex<0||actual.maxContentY!==max)throw new Error('The actual overflow is not part of this validated render.');
 const allPages:OverflowPage[]=[];let actualItem:OverflowItem|undefined,total=0;
 for(let index=0;index<pages.length;index++){
  const content=pages[index],title=measureText(content.page.title,width,design.titleSize,design),contentStartY=.45+title.measuredHeight+.34;let y=contentStartY;const overflowItems:OverflowItem[]=[];
  for(let itemIndex=0;itemIndex<content.elements.length;itemIndex++){
   const isActual=index===pageIndex&&itemIndex===actual.itemIndex,measurement=isActual?actual.measurement:measureElement(content.elements[itemIndex],width,design,media),itemY=isActual?actual.y:y,h=measurement.h;
   if(itemY+h>max){const item=makeItem(content,index,itemIndex,itemY,max,design.lineHeight,measurement,media,!isActual);overflowItems.push(item);total++;if(isActual)actualItem=item;}
   y+=h+design.itemGapAfter;
  }
  if(overflowItems.length){const ids=[...content.page.blockIds,...content.page.mediaIds,...content.page.sourceIds];allPages.push({pageId:bounded(content.page.id),pageIndex:index,planLayout:bounded(content.page.layout,40),bodyCount:content.page.body.length,itemCount:content.elements.length,blockIds:content.page.blockIds.slice(0,40).map(id=>bounded(id)),mediaIds:content.page.mediaIds.slice(0,40).map(id=>bounded(id)),sourceIds:content.page.sourceIds.slice(0,40).map(id=>bounded(id)),idsTruncated:content.page.blockIds.length>40||content.page.mediaIds.length>40||content.page.sourceIds.length>40||ids.length>120,title,contentStartY,availableHeight:max-contentStartY,projectedFinalY:y,overflowItems});}
 }
 if(!actualItem)throw new Error('The original overflow was not reproduced by the shared pure measurement.');
 const isActualPage=(page:OverflowPage)=>page.pageIndex===pageIndex,isActualItem=(item:OverflowItem)=>!item.projected;
 const selectedPages=retainActual(allPages,MAX_OVERFLOW_PAGES,isActualPage),allItems=allPages.flatMap(page=>page.overflowItems),selectedItems=new Set(retainActual(allItems,MAX_OVERFLOW_ITEMS,isActualItem));
 const retainedPages=selectedPages.map(page=>({...page,overflowItems:page.overflowItems.filter(item=>selectedItems.has(item))}));
 return{
  schema:CONTENT_OVERFLOW_SCHEMA,capturedAt:(options.now?.()??new Date()).toISOString(),code:'content_overflow',requestId:bounded(request.id,200),inputVersion:request.snapshot.version,format:request.brief.format,targetPages:request.brief.targetPages,pageCount:pages.length,
  collection:{mode:'original-throw-plus-pure-projected-replay',algorithm:CONTENT_OVERFLOW_ALGORITHM,algorithmVersion:1,unit:'inch',projectedReplay:true},
  guard:{version:CONTENT_OVERFLOW_GUARD,comparison:'endY > maxContentY',maxContentY:max,itemGapAfter:design.itemGapAfter},
  layout:{officeDocument,pageWidth:design.width,pageHeight:design.height,margin:design.margin,contentX:officeDocument?.75:design.margin,contentWidth:width,titleY:.45,titleGapAfter:.34,maxContentY:max,footerY:officeDocument?10.1:6.82,itemGapAfter:design.itemGapAfter,fontFamily:bounded(design.font),titlePt:design.titleSize,bodyPt:design.bodySize,headingPt:design.bodySize+2,tablePt:design.tableSize,captionPt:design.captionSize,footerPt:design.footerSize,lineHeight:design.lineHeight},
  firstFailure:actualItem,pages:retainedPages,totalOverflowItems:total,overflowItemsTruncated:selectedItems.size<total,pagesTruncated:selectedPages.length<allPages.length,
  unevaluatedTail:{itemsAfterFirstFailureNotActuallyLaidOut:Math.max(0,actual.content.elements.length-actual.itemIndex-1),pagesAfterFirstFailureNotActuallyLaidOut:Math.max(0,pages.length-pageIndex-1),firstUncheckedPageIndex:pageIndex+1<pages.length?pageIndex+1:null},
  truncated:false,limits:{maxPages:MAX_OVERFLOW_PAGES,maxOverflowItems:MAX_OVERFLOW_ITEMS,maxTableCellsPerItem:MAX_TABLE_CELLS,maxTableRowsPerItem:MAX_TABLE_ROWS,maxEvidenceIdsPerItem:3,maxWindowChars:MAX_OVERFLOW_WINDOW_CHARS,maxFileBytes:MAX_CONTENT_OVERFLOW_DIAGNOSIS_BYTES},
  limitations:['Only firstFailure was reached by the original renderer; every later overflow item is marked projected=true.','Projection uses the same pure measurement helpers and inputs without rendering again or retrying.','No request conversation, transport metadata, secret material, provider payload, full plan, document root or absolute path is retained.','Best-effort diagnosis and write failures never replace the original job error.']
 };
}
