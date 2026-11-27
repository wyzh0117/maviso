import { useEffect,useLayoutEffect,useRef,useState } from 'react';
import { request,messageOf } from './bridge.ts';
import { browserFrame,browserURL,type CapturedQuote } from './state.ts';
import { Icon,IconButton,Empty } from './ui.tsx';
import type { Resource } from './Research.tsx';

interface PageMedium {url:string;kind:'image'|'video'|'audio';title:string}
interface ReadingContent { url:string; title:string; text:string }
export interface BrowserTab {
 id:string; kind:'browser'; title:string; url:string; draft:string; status?:'loading'|'loaded'|'failed';
 loading?:boolean; canGoBack?:boolean; canGoForward?:boolean; error?:string; navigationGeneration?:number;
 reading?:boolean; reader?:ReadingContent; readerScrollTop?:number;
}
export function BrowserPane({tab,visible,update,quote,collect,report}:{
 tab:BrowserTab;visible:boolean;update:(change:Partial<BrowserTab>)=>void;
 quote:(quote:CapturedQuote)=>void;collect:(resource:Resource)=>void;report:(message:string)=>void;
}){
 const slot=useRef<HTMLDivElement>(null),reader=useRef<HTMLDivElement>(null);
 const latestTab=useRef(tab);latestTab.current=tab;
 const mediaRequest=useRef(0),readerRequest=useRef(0);
 const readerPage=useRef({id:tab.id,url:tab.url,generation:tab.navigationGeneration});
 const [readerBusy,setReaderBusy]=useState(false),[readerError,setReaderError]=useState(''),[selected,setSelected]=useState('');
 const [pageMedia,setPageMedia]=useState<{page:string;items:PageMedium[]}>(),[mediaBusy,setMediaBusy]=useState(false);
 const showMedia=pageMedia?.page===tab.url;
 const reading=tab.reading===true&&tab.reader?.url===tab.url;
 const showWeb=visible&&!reading&&!showMedia;
 useEffect(()=>{
  const previous=readerPage.current;readerPage.current={id:tab.id,url:tab.url,generation:tab.navigationGeneration};
  mediaRequest.current++;readerRequest.current++;setMediaBusy(false);setReaderBusy(false);setReaderError('');setPageMedia(undefined);
  if((previous.id!==tab.id||previous.url!==tab.url||previous.generation!==tab.navigationGeneration)&&latestTab.current.readerScrollTop)update({readerScrollTop:0});
 },[tab.id,tab.url,tab.navigationGeneration]);
 useLayoutEffect(()=>{
  const el=reader.current;if(!visible||!reading||showMedia||!el)return;
  el.scrollTop=tab.readerScrollTop??0;
 },[visible,reading,showMedia,tab.id,tab.url,tab.navigationGeneration,tab.reader]);
 useEffect(()=>()=>{mediaRequest.current++;readerRequest.current++},[]);
 useEffect(()=>()=>{const el=reader.current;if(el&&latestTab.current.reading&&latestTab.current.readerScrollTop!==el.scrollTop)update({readerScrollTop:el.scrollTop})},[visible]);
 useEffect(()=>{
  const el=slot.current;if(!showWeb||!el)return;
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
 },[tab.id,showWeb,report]);
 useEffect(()=>{
  setSelected('');
  if(!visible||!reading||showMedia)return;
  function selectionChanged(){
   const selection=window.getSelection();
   setSelected(selection?.anchorNode&&selection.focusNode&&reader.current?.contains(selection.anchorNode)&&reader.current.contains(selection.focusNode)
    ? selection.toString().trim().slice(0,32000) : '');
  }
  document.addEventListener('selectionchange',selectionChanged);
  return()=>document.removeEventListener('selectionchange',selectionChanged);
 },[visible,reading,showMedia,tab.url]);
 async function navigate(){
  const url=browserURL(tab.draft);
  if(!url){report('请输入有效的 HTTP 或 HTTPS 网页地址。');return;}
  update({url,draft:url,reading:false,reader:undefined,readerScrollTop:0,error:undefined});mediaRequest.current++;readerRequest.current++;setMediaBusy(false);setReaderBusy(false);setReaderError('');setPageMedia(undefined);
  try{await request('browser.navigate',{tabId:tab.id,url})}catch(e){update({error:messageOf(e)})}
 }
 async function listMedia(){
  if(showMedia){setPageMedia(undefined);return;}
  const attempt=++mediaRequest.current,page=tab.url,generation=tab.navigationGeneration,tabId=tab.id;setMediaBusy(true);
  const current=()=>mediaRequest.current===attempt&&latestTab.current.id===tabId&&latestTab.current.url===page&&latestTab.current.navigationGeneration===generation;
  try{
   const items=await request<PageMedium[]>('browser.pageMedia',{tabId:tab.id});
   if(!current())return;
   setPageMedia({page,items:[...new Map(items.map(item=>[item.url,item])).values()]});
  }catch(e){if(current())report(messageOf(e))}
  finally{if(current())setMediaBusy(false)}
 }
 function browserAction(method:'back'|'forward'|'reload'){
  update({reading:false,reader:undefined,readerScrollTop:0});mediaRequest.current++;readerRequest.current++;setMediaBusy(false);setReaderBusy(false);setReaderError('');setPageMedia(undefined);
  void request('browser.'+method,{tabId:tab.id}).catch(e=>report(messageOf(e)));
 }
 async function toggleReader(){
  setReaderError('');
  if(reading){readerRequest.current++;setReaderBusy(false);update({reading:false});return;}
  if(tab.reader?.url===tab.url){update({reading:true});return;}
  const attempt=++readerRequest.current,page=tab.url,generation=tab.navigationGeneration,tabId=tab.id;setReaderBusy(true);
  const current=()=>readerRequest.current===attempt&&latestTab.current.id===tabId&&latestTab.current.url===page&&latestTab.current.navigationGeneration===generation;
  try{
   const content=await request<ReadingContent>('browser.readingContent',{tabId:tab.id});
   if(!current()||content.url!==page)return;
   update({reader:content,reading:true});
  }catch(e){if(current())setReaderError(messageOf(e))}
  finally{if(current())setReaderBusy(false)}
 }
 function quoteReader(){
  if(!reading||!selected||!tab.reader)return;
  quote({...tab.reader,text:selected,capturedAt:new Date().toISOString()});
 }
 return <div className="browser-pane">
  <form className="browser-toolbar" onSubmit={e=>{e.preventDefault();void navigate()}}>
   <div className="browser-navigation">
    <IconButton label="网页后退" icon="left" disabled={!tab.canGoBack} onClick={()=>browserAction('back')}/>
    <IconButton label="网页前进" icon="right" disabled={!tab.canGoForward} onClick={()=>browserAction('forward')}/>
    <IconButton label="刷新网页" icon="refresh" disabled={!tab.url} onClick={()=>browserAction('reload')}/>
    <span>{tab.loading?'载入中':'网页'}</span>
    {!reading&&<IconButton label="引用网页选中文字" icon="quote" disabled={!!tab.error||!tab.url} onClick={()=>request('browser.quoteSelection',{tabId:tab.id}).catch(e=>report(messageOf(e)))}/>}
   </div>
   <div className="address-field">
    <Icon name="web"/><input aria-label="网页地址" placeholder="输入网址并回车" value={tab.draft} onChange={e=>update({draft:e.target.value})}/>
    <button type="submit" aria-label="打开网址"><Icon name="right"/></button>
   </div>
   <div className="card-actions">
    <button type="button" disabled={!tab.url||tab.loading||!!tab.error||readerBusy} onClick={()=>void toggleReader()}>{reading?'原网页':readerBusy?'读取中…':'阅读模式'}</button>
    <button type="button" disabled={!tab.url} onClick={()=>request('browser.openExternal',{url:tab.url}).catch(e=>report(messageOf(e)))}>系统浏览器</button>
    <button type="button" disabled={!tab.url||tab.loading||!!tab.error||mediaBusy} onClick={()=>void listMedia()}>{showMedia?'关闭媒体列表':mediaBusy?'读取中…':'页面媒体'}</button>
    {reading&&!showMedia&&<button type="button" disabled={!selected} onMouseDown={e=>e.preventDefault()} onClick={quoteReader}>引用选中文字</button>}
   </div>
  </form>
  {(tab.error||readerError)&&<div className="inline-error" role="alert">{tab.error||readerError}</div>}
  <div className="browser-content-slot" ref={slot} hidden={reading||showMedia} data-testid={`browser-slot-${tab.id}`}>
   {!tab.url&&<Empty icon="web" title="在这里核对来源">输入网址打开网页。选中文字后可以引用到整理稿。</Empty>}
  </div>
  {showMedia&&<section className="browser-reader" aria-label="当前网页媒体">
    {pageMedia.items.length===0&&<Empty icon="video" title="页面未公开可获取的媒体地址">可打开原网页继续核对。</Empty>}
    {pageMedia.items.map((item,index)=><article className="resource-card" key={item.url}>
      <div className="resource-body"><Icon name={item.kind}/><h3>{item.title||`${tab.title} · ${({image:'图片',video:'视频',audio:'音频'})[item.kind]} ${index+1}`}</h3>
      <p className="resource-address" title={item.url}>{item.url}</p></div>
      <div className="resource-actions"><button type="button" onClick={()=>collect({
        id:item.url,title:item.title||tab.title,kind:item.kind,url:tab.url,captureURL:item.url,summary:'来自已打开网页的媒体',reason:'网页公开的媒体地址'
      })}>收藏媒体</button></div>
    </article>)}
  </section>}
  {tab.reader&&<div className="browser-reader" ref={reader} hidden={!reading||showMedia} onScroll={e=>{const scrollTop=e.currentTarget.scrollTop;if(reading&&latestTab.current.readerScrollTop!==scrollTop)update({readerScrollTop:scrollTop})}}><h2>{tab.reader.title}</h2><p>{tab.reader.text}</p></div>}
 </div>;
}
