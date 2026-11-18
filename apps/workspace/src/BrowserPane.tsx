import { useEffect,useRef } from 'react';
import { request,messageOf,on } from './bridge.ts';
import { browserFrame,browserURL } from './state.ts';
import { Icon,IconButton,Empty } from './ui.tsx';
export interface BrowserTab {id:string;kind:'browser';title:string;url:string;draft:string;status?:'loading'|'loaded'|'failed';loading?:boolean;canGoBack?:boolean;canGoForward?:boolean;error?:string}
export function BrowserPane({tab,visible,update,report}:{tab:BrowserTab;visible:boolean;update:(change:Partial<BrowserTab>)=>void;report:(message:string)=>void}){
 const slot=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  const el=slot.current;if(!visible||!el)return;
  let frame=0,stopped=false,observer:ResizeObserver|undefined;
  const publish=()=>{
   const bounds=browserFrame(el.getBoundingClientRect(),window.innerWidth,window.innerHeight);
   return request<{applied:boolean}>('browser.setFrame',{tabId:tab.id,...bounds});
  };
  const send=()=>{
   if(stopped)return;
   cancelAnimationFrame(frame);
   frame=requestAnimationFrame(()=>{if(!stopped)void publish().catch(()=>{});});
  };
  void request('browser.activate',{tabId:tab.id}).then(async()=>{
   if(stopped)return;
   const first=await publish();
   if(stopped)return;
   if(!first.applied)throw new Error('网页视图尚未激活，请切换后重试。');
   observer=new ResizeObserver(send);
   observer.observe(el);window.addEventListener('resize',send);window.addEventListener('scroll',send,true);
  }).catch(e=>{if(!stopped)report(messageOf(e));});
  return()=>{
   stopped=true;observer?.disconnect();cancelAnimationFrame(frame);
   window.removeEventListener('resize',send);window.removeEventListener('scroll',send,true);
   void request('browser.setFrame',{tabId:tab.id,x:0,y:0,width:0,height:0,visible:false}).catch(()=>{});
  };
 },[tab.id,visible,report]);
 async function navigate(){const url=browserURL(tab.draft);if(!url){report('请输入有效的 HTTP 或 HTTPS 网页地址。');return;}update({url,draft:url});try{await request('browser.navigate',{tabId:tab.id,url})}catch(e){update({error:messageOf(e)})}}
 return <div className="browser-pane"><form className="browser-toolbar" onSubmit={e=>{e.preventDefault();void navigate()}}><div className="browser-navigation"><IconButton label="网页后退" icon="left" disabled={!tab.canGoBack} onClick={()=>request('browser.back',{tabId:tab.id}).catch(e=>report(messageOf(e)))}/><IconButton label="网页前进" icon="right" disabled={!tab.canGoForward} onClick={()=>request('browser.forward',{tabId:tab.id}).catch(e=>report(messageOf(e)))}/><IconButton label="刷新网页" icon="refresh" onClick={()=>request('browser.reload',{tabId:tab.id}).catch(e=>report(messageOf(e)))}/><span>{tab.loading?'载入中':'网页'}</span><IconButton label="引用网页选中文字" icon="quote" onClick={()=>request('browser.quoteSelection',{tabId:tab.id}).catch(e=>report(messageOf(e)))}/></div><div className="address-field"><Icon name="web"/><input aria-label="网页地址" placeholder="输入网址并回车" value={tab.draft} onChange={e=>update({draft:e.target.value})}/><button type="submit" aria-label="打开网址"><Icon name="right"/></button></div></form>{tab.error&&<div className="inline-error" role="alert">{tab.error}<button onClick={()=>navigator.clipboard.writeText(tab.url).catch(e=>report(messageOf(e)))}>复制链接</button></div>}<div className="browser-content-slot" ref={slot} data-testid={`browser-slot-${tab.id}`}>{!tab.url&&<Empty icon="web" title="在这里核对来源">输入网址。网页在隔离的原生浏览视图中打开；选中文字后悬停即可引用。</Empty>}</div></div>;
}
