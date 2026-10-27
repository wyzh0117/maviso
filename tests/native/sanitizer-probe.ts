// Compiled only for native acceptance, never into the signed application.
// This imports the real production modules: no reimplementation or sanitizer mock.
import DOMPurify from 'dompurify';
import {cleanHTML,displayHTML,serializeEditor} from '../../apps/workspace/src/sanitize.ts';
import {assetURL} from '../../apps/workspace/src/state.ts';
export function inspect(html:string,documentRef?:string){
 const cleaned=cleanHTML(html);
 const removed=DOMPurify.removed.map(item=>'attribute' in item?{attribute:item.attribute?.name,value:item.attribute?.value}:{element:item.element?.nodeName});
 const displayed=displayHTML(html,documentRef),root=document.createElement('div');root.innerHTML=displayed;
 const images=Array.from(root.querySelectorAll('img')).map(image=>({src:image.getAttribute('src'),local:image.getAttribute('data-local-src')}));
 return {supported:DOMPurify.isSupported,version:DOMPurify.version,documentRef:documentRef??null,cleaned,removed,displayed,images,serialized:serializeEditor(root),resolvedExample:assetURL(documentRef,'assets/public.png')??null};
}
export function cases(){
 const html='<table><tbody><tr><td>Public fixture<img src="assets/public.png" alt="public"></td></tr></tbody></table>';
 const valid=inspect(html,'public-document'),withoutReference=inspect(html),hostile=inspect('<img src="javascript:alert(1)"><img src="file:///private/secret"><img src="../outside.png"><img src="maviso-file://other-document/assets/private.png"><img src="data:image/svg+xml,%3Csvg%3E%3C/svg%3E"><img src="data:text/html,active"><img src="data:image/png;base64,iVBORw0KGgo=">','public-document');
 const editedRoot=document.createElement('div');editedRoot.innerHTML=valid.displayed;editedRoot.querySelector('td')?.append(' EDIT-ROUNDTRIP');
 const editedHTML=serializeEditor(editedRoot),reopened=inspect(editedHTML,'public-document');
 return {valid,withoutReference,hostile,editedHTML,reopened,checks:[
  {name:'real WebKit sanitizer retains valid relative image input',passed:valid.supported&&valid.cleaned.includes('src="assets/public.png"')},
  {name:'real WebKit display scopes inline image to current document',passed:valid.images[0]?.src==='maviso-file://public-document/assets/public.png'&&valid.images[0]?.local==='assets/public.png'},
  {name:'real WebKit editor serialization restores ordinary relative image',passed:valid.serialized.includes('src="assets/public.png"')&&!valid.serialized.includes('maviso-file:')&&!valid.serialized.includes('data-local-')&&editedHTML.includes('EDIT-ROUNDTRIP')&&editedHTML.includes('src="assets/public.png"')&&reopened.images[0]?.src==='maviso-file://public-document/assets/public.png'},
  {name:'missing document authority and hostile inline URIs remain unresolvable',passed:withoutReference.images.every(i=>i.src===null)&&hostile.images.every(i=>i.src===null)}
 ]};
}
