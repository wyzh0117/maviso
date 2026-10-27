(() => {
  if (window.top !== window || location.protocol !== 'maviso:' || location.host !== 'app') return;
  let sequence=0;const pending=new Map(),listeners=new Map();
  const host={
    request(method,params={}) {return new Promise((resolve,reject)=>{
      const id=String(++sequence);const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Native host timed out'));},15000);
      pending.set(id,{resolve,reject,timer});window.webkit.messageHandlers.mavisoHost.postMessage({id,method,params});
    });},
    receive(message) {const entry=pending.get(message.id);if(!entry)return;clearTimeout(entry.timer);pending.delete(message.id);message.error?entry.reject(new Error(message.error.message)):entry.resolve(message.result);},
    emit(message) {for(const callback of listeners.get(message.type)||[])callback(message.payload);window.dispatchEvent(new CustomEvent('maviso:'+message.type,{detail:message.payload}));},
    on(type,callback) {const set=listeners.get(type)||new Set();set.add(callback);listeners.set(type,set);return()=>set.delete(callback);}
  };
  Object.defineProperty(window,'maviso',{value:Object.freeze(host),writable:false,configurable:false});
})();
