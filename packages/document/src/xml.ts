import {XMLParser,XMLValidator} from 'fast-xml-parser';
export interface XNode {name:string;uri:string;qualified:string;attrs:Record<string,string>;children:XNode[];text?:string}
const decode=(s:string)=>s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(_,v:string)=>{if(v[0]==='#'){const n=v[1]?.toLowerCase()==='x'?parseInt(v.slice(2),16):parseInt(v.slice(1),10);return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):'�';}return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"} as Record<string,string>)[v]||'';});
export function parseXML(data:Buffer|string):XNode {
 if(data.length>16_000_000)throw new Error('XML part exceeds 16 MB limit');const xml=Buffer.isBuffer(data)?data.toString('utf8'):data;
 if(/<!\s*(DOCTYPE|ENTITY)/i.test(xml))throw new Error('DTD and DOCTYPE declarations are forbidden');
 let depth=0,nodes=0;for(const m of xml.matchAll(/<!--[\s\S]*?-->|<[^>]*>/g)){const t=m[0];if(/^<\?|^<!/.test(t))continue;if(t.startsWith('</'))depth--;else if(!t.endsWith('/>'))depth++;if(depth>128||++nodes>200_000)throw new Error('XML structural limit exceeded');}
 const valid=XMLValidator.validate(xml);if(valid!==true)throw new Error('Malformed XML: '+valid.err.msg);
 const raw=new XMLParser({preserveOrder:true,ignoreAttributes:false,parseTagValue:false,parseAttributeValue:false,trimValues:false,processEntities:false,allowBooleanAttributes:false}).parse(xml);
 const convert=(list:any[],inherited:Record<string,string>,depth:number):XNode[]=>{if(depth>128)throw new Error('XML depth limit exceeded');const out:XNode[]=[];for(const item of list){if(item['#text']!==undefined){out.push({name:'#text',qualified:'#text',uri:'',attrs:{},children:[],text:decode(String(item['#text']))});continue;}const q=Object.keys(item).find(k=>k!==':@'&&!k.startsWith('?'));if(!q)continue;const attrs:Record<string,string>={};const ns={...inherited};for(const [k,v]of Object.entries(item[':@']||{})){const name=k.slice(2);attrs[name]=decode(String(v));if(name==='xmlns')ns['']=String(v);else if(name.startsWith('xmlns:'))ns[name.slice(6)]=String(v);}const bits=q.split(':');const prefix=bits.length>1?bits[0]:'';out.push({name:bits.at(-1)!,qualified:q,uri:ns[prefix]||'',attrs,children:convert(item[q]||[],ns,depth+1)});}return out;};
 const root=convert(raw,{xml:'http://www.w3.org/XML/1998/namespace'},0).find(n=>n.name!=='#text');if(!root)throw new Error('XML document has no root');return root;
}
export const attribute=(n:XNode|undefined,name:string):string|undefined=>n&&Object.entries(n.attrs).find(([k])=>k.split(':').at(-1)===name)?.[1];
export const child=(n:XNode|undefined,name:string):XNode|undefined=>n?.children.find(c=>c.name===name);
export const children=(n:XNode|undefined,name:string):XNode[]=>n?.children.filter(c=>c.name===name)||[];
export function descendants(n:XNode,name:string):XNode[]{return n.children.flatMap(c=>[...(c.name===name?[c]:[]),...descendants(c,name)]);}
export const textOf=(n:XNode):string=>n.text??n.children.map(textOf).join('');
