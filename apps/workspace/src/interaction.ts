import type {ModelConnection} from '../../../packages/models/src/types.ts';
import {assetURL,browserURL} from './state.ts';
const connectionFields:readonly (keyof ModelConnection)[]=['id','name','provider','protocol','baseURL','model','credentialOrigin','timeoutMs','maxOutputTokens','temperature','thinking'];
/** Native JSON dictionaries have no property-order contract. Optional omitted
 * and undefined fields are equivalent; actual public values are not. */
export function sameConnection(a:ModelConnection|undefined,b:ModelConnection|undefined):boolean{return !!a&&!!b&&connectionFields.every(key=>a[key]===b[key]);}
export type DocumentLink={kind:'web';url:string}|{kind:'resource';path:string}|{kind:'fragment';id:string}|{kind:'unavailable'};
/** Document hrefs are not address-bar input: never prepend a web scheme to a file. */
export function documentLink(href:string|null):DocumentLink{
 if(!href)return {kind:'unavailable'};
 const value=href.trim();
 if(value.startsWith('#'))return {kind:'fragment',id:value.slice(1)};
 if(/^https?:\/\//i.test(value)){const url=browserURL(value);return url?{kind:'web',url}:{kind:'unavailable'};}
 if(/^[a-z][a-z\d+.-]*:/i.test(value)||value.startsWith('/'))return {kind:'unavailable'};
 const relative=value.replace(/^(\.\/)+/,'');
 if(!assetURL('document',relative))return {kind:'unavailable'};
 const path=decodeURIComponent(relative);
 if(path.includes('%'))return {kind:'unavailable'};
 return {kind:'resource',path};
}
export function validatedConnection(value:ModelConnection):ModelConnection{
 const next=validatedDiscoveryDraft(value);
 if(!next.name.trim()||!next.model.trim())throw new Error('请填写配置名称和模型 ID。');
 return next;
}
/** Validate an unsaved provider draft before any model ID or saved connection exists. */
export function validatedDiscoveryDraft(value:ModelConnection):ModelConnection{
 const next={...value};let url:URL;try{url=new URL(next.baseURL)}catch{throw new Error('Base URL 必须是有效的 HTTPS 地址。')}
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw new Error('Base URL 必须使用 HTTPS，且不能包含用户名、密码、查询参数或片段。');
 if(next.protocol!=='openai'||!['deepseek','openai-compatible'].includes(next.provider))throw new Error('当前仅支持 OpenAI-compatible Chat Completions 协议。');
 if(!Number.isSafeInteger(next.timeoutMs)||next.timeoutMs<1||next.timeoutMs>300000)throw new Error('超时必须在 0.001–300 秒之间。');
 if(!Number.isSafeInteger(next.maxOutputTokens)||next.maxOutputTokens<1||next.maxOutputTokens>32768)throw new Error('最大输出 tokens 必须是 1–32768 的整数。');
 if(next.temperature!==undefined&&(!Number.isFinite(next.temperature)||next.temperature<0||next.temperature>2))throw new Error('温度必须在 0–2 之间。');
 if(!next.name.trim())throw new Error('请填写配置名称。');
 if(typeof next.model!=='string'||next.model.length>256||/[\r\n]/.test(next.model))throw new Error('模型 ID 不能超过 256 个字符或包含换行。');
 if(next.provider==='deepseek'&&(url.origin!=='https://api.deepseek.com'||!['','/','/v1','/v1/'].includes(url.pathname)))throw new Error('DeepSeek 连接仅支持 https://api.deepseek.com 或其 /v1 路径。');
 next.credentialOrigin=url.origin;return next;
}
