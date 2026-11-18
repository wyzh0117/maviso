(() => {
  'use strict';
  // Executed only in WKContentWorld("MavisoSelection"). No page-world host bridge.
  const send = value => window.webkit.messageHandlers.selectionCapture.postMessage(value);
  let armed = false, escaped = false, shortcutStale = false, lastText = '';
  const clear = () => { lastText=''; send({type:'clear'}); };
  const sensitive = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
  const snapshot = () => {
    const selection = window.getSelection();
    if (escaped || sensitive() || !selection || selection.isCollapsed || !selection.rangeCount) return null;
    const text = selection.toString(); if (!text.trim() || text.length > 32000) return null;
    const rects=[];
    for (let i=0;i<selection.rangeCount;i++) {
      const range=selection.getRangeAt(i);
      if ([range.startContainer,range.endContainer].some(n=>n.parentElement?.closest('input,textarea,select,[contenteditable]'))) return null;
      if (Array.from(document.querySelectorAll('input,textarea,select,[contenteditable]')).some(node=>range.intersectsNode(node))) return null;
      for (const r of range.getClientRects()) if (r.width>0 && r.height>0) rects.push({x:r.x,y:r.y,width:r.width,height:r.height});
    }
    return rects.length ? {type:'selection',text,rects:rects.slice(0,200),title:document.title.slice(0,512)} : null;
  };
  document.addEventListener('mousedown',e=>{if(e.isTrusted){armed=false;escaped=false;shortcutStale=false;clear();}},true);
  document.addEventListener('mouseup',e=>{if(e.isTrusted){armed=true;}},true);
  document.addEventListener('selectionchange',()=>{escaped=false;shortcutStale=false;clear();},true);
  document.addEventListener('mousemove',e=>{
    if(!e.isTrusted || e.buttons!==0 || !armed) return;
    const s=snapshot();
    if(s && s.rects.some(r=>e.clientX>=r.x && e.clientX<=r.x+r.width && e.clientY>=r.y && e.clientY<=r.y+r.height)) {
      lastText=s.text; send(s);
    }
    // Native quote control owns the short transition from selected text to button.
  },true);
  document.addEventListener('scroll',()=>{shortcutStale=true;clear();},true);
  document.addEventListener('keydown',e=>{
    if(!e.isTrusted)return;
    if(e.key==='Escape'){escaped=true;armed=false;clear();}
    // Option can change the character to œ; retain the logical key for other layouts.
    if((e.code==='KeyQ' || e.key==='q') && e.altKey && e.metaKey && !e.ctrlKey && !e.shiftKey && !e.repeat && !e.isComposing && !shortcutStale){
      const selected=snapshot();
      if(selected){e.preventDefault();send({...selected,type:'keyboard-quote'});}
    }
  },true);
})();
