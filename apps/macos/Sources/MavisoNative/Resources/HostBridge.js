(() => {
  if (window.top !== window || location.protocol !== 'maviso:' || location.host !== 'app') return;
  let sequence=0;const pending=new Map(),listeners=new Map();
  const host={
    request(method,params={}) {return new Promise((resolve,reject)=>{
      if(pending.size>=64){reject(new Error('Too many pending native operations'));return;}
      const id=String(++sequence);
      // Native pickers cancel after 9 minutes and worker calls after 15 minutes.
      // Stateful operations settle only on that authoritative native response, never
      // a shorter JS timer that could report failure before a late save/import.
      const quick=method.startsWith('browser.')||method==='theme.set';
      const timer=quick?setTimeout(()=>{pending.delete(id);reject(new Error('Native host timed out'));},15000):null;
      pending.set(id,{resolve,reject,timer});try{window.webkit.messageHandlers.mavisoHost.postMessage({id,method,params});}catch(error){clearTimeout(timer);pending.delete(id);reject(error);}
    });},
    receive(message) {const entry=pending.get(message.id);if(!entry)return;clearTimeout(entry.timer);pending.delete(message.id);message.error?entry.reject(Object.assign(new Error(message.error.message),{code:message.error.code})):entry.resolve(message.result);},
    emit(message) {for(const callback of listeners.get(message.type)||[])callback(message.payload);window.dispatchEvent(new CustomEvent('maviso:'+message.type,{detail:message.payload}));},
    on(type,callback) {const set=listeners.get(type)||new Set();set.add(callback);listeners.set(type,set);return()=>set.delete(callback);}
  };
  Object.defineProperty(window,'maviso',{value:Object.freeze(host),writable:false,configurable:false});
})();
