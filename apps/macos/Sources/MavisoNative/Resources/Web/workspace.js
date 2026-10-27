const host=window.maviso;
const slot=document.querySelector('#browser-slot'), status=document.querySelector('#status'), message=document.querySelector('#browser-message');
window.__nativeEvents=[];
function frame(){const r=slot.getBoundingClientRect();return host.request('browser.setFrame',{x:r.x,y:r.y,width:r.width,height:r.height,visible:true});}
async function openPage(){try{await host.request('browser.navigate',{url:document.querySelector('#address').value});}catch(e){message.textContent=e.message;message.className='error';}}
for(const type of ['browser.state','browser.failed','browser.blocked','browser.quote','theme.changed'])host.on(type,payload=>{
 window.__nativeEvents.push({type,payload});
 if(type==='theme.changed')document.documentElement.dataset.theme=payload.theme;
 if(type==='browser.state'){if(payload.url)document.querySelector('#address').value=payload.url;document.querySelector('#back').disabled=!payload.canGoBack;document.querySelector('#forward').disabled=!payload.canGoForward;if(payload.loading){message.textContent='正在打开网页…';message.className='';}else if(!message.classList.contains('error'))message.textContent='独立网页 · 不共享本机桥接';}
 if(type==='browser.failed'||type==='browser.blocked'){message.textContent=payload.message;message.className='error';}
 if(type==='browser.quote'){const quote=document.createElement('blockquote');quote.textContent=payload.text;const source=document.createElement('a');source.href=payload.url;source.textContent='来源：'+payload.title;source.contentEditable='false';quote.append(document.createElement('br'),source);document.querySelector('#editor').append(quote);status.textContent='已插入原文引用 · 保留来源';}
});
host.on('host.resize',frame);new ResizeObserver(frame).observe(slot);
document.querySelector('#go').addEventListener('click',openPage);document.querySelector('#address').addEventListener('keydown',e=>{if(e.key==='Enter')openPage();});
for(const action of ['back','forward','reload'])document.querySelector('#'+action).addEventListener('click',()=>host.request('browser.'+action,{}));
host.request('host.ready',{}).then(async info=>{document.documentElement.dataset.theme=info.theme;status.textContent='本机工作区 · 原生连接已建立';await frame();window.__workspaceReady=true;});
