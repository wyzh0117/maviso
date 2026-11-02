import DOMPurify from 'dompurify';
import { assetURL } from './state.ts';
const tags=['p','div','span','br','strong','b','em','i','u','s','a','blockquote','sup','sub','ol','ul','li','pre','code','hr','h1','h2','h3','h4','h5','h6','figure','figcaption','img','table','caption','colgroup','col','thead','tbody','tfoot','tr','th','td','video','audio','source'];
const attrs=['href','src','poster','alt','title','rowspan','colspan','scope','width','height','controls','type','id','style'];

const disallowedControlChars=/[\u0000-\u001f\u007f-\u009f]/;
export function safeInlineStyle(tagName:string,value:string):string|undefined {
 if(tagName.toLowerCase()!=='span'||disallowedControlChars.test(value))return;
 const match=/^ *font-size *: *(12|14|16|18|24|32)px;? *$/i.exec(value);
 return match?`font-size: ${match[1]}px`:undefined;
}

if(typeof DOMPurify.addHook==='function')DOMPurify.addHook('uponSanitizeAttribute',(node,data)=>{
 if(data.attrName!=='style')return;
 const safe=safeInlineStyle(node.nodeName,data.attrValue);
 if(safe===undefined)data.keepAttr=false;
 else data.attrValue=safe;
});

export function cleanHTML(value:string):string {return DOMPurify.sanitize(value,{ALLOWED_TAGS:tags,ALLOWED_ATTR:attrs,ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false,FORBID_TAGS:['script','style','iframe','object','embed','form','input','button','svg','math'],FORBID_ATTR:['srcset','autoplay'],ALLOWED_URI_REGEXP:/^(?:(?:https?):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i});}
export function displayHTML(value:string,documentRef?:string):string {const template=document.createElement('template');template.innerHTML=cleanHTML(value);for(const el of template.content.querySelectorAll('[src],[poster]'))for(const attr of ['src','poster']){const path=el.getAttribute(attr);if(!path)continue;const resolved=assetURL(documentRef,path);if(resolved){el.setAttribute(`data-local-${attr}`,path);el.setAttribute(attr,resolved);}else if(!/^https?:\/\//i.test(path))el.removeAttribute(attr);}for(const a of template.content.querySelectorAll('a')){a.removeAttribute('target');a.setAttribute('rel','noopener noreferrer');}return template.innerHTML;}
export function serializeEditor(root:HTMLElement):string {const clone=root.cloneNode(true) as HTMLElement;for(const el of clone.querySelectorAll('[data-local-src],[data-local-poster]'))for(const attr of ['src','poster']){const path=el.getAttribute(`data-local-${attr}`);if(path){el.setAttribute(attr,path);el.removeAttribute(`data-local-${attr}`);}}return cleanHTML(clone.innerHTML);}
export function pasteSafe(event:React.ClipboardEvent<HTMLElement>):void {event.preventDefault();const html=event.clipboardData.getData('text/html');const text=event.clipboardData.getData('text/plain');const fragment=document.createElement('template');fragment.innerHTML=html?cleanHTML(html):text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\n','<br>');const selection=window.getSelection();if(!selection?.rangeCount)return;const range=selection.getRangeAt(0);if(!event.currentTarget.contains(range.commonAncestorContainer))return;range.deleteContents();const last=fragment.content.lastChild;range.insertNode(fragment.content);if(last){range.setStartAfter(last);range.collapse(true);selection.removeAllRanges();selection.addRange(range);}event.currentTarget.dispatchEvent(new Event('input',{bubbles:true}));}
