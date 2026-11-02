export interface NativeBridge { request<T=unknown>(method:string,params?:Record<string,unknown>):Promise<T>; on<T=unknown>(type:string,handler:(payload:T)=>void):()=>void }
declare global {interface Window {maviso?:NativeBridge;mavisoInitialTheme?:'light'|'dark'}}
export function request<T=unknown>(method:string,params:Record<string,unknown>={}):Promise<T> {if(!window.maviso)return Promise.reject(new Error('此操作需要在 Maviso 原生应用中运行。浏览器预览不具备本地文件或模型权限。'));return window.maviso.request<T>(method,params);}
export function on<T>(type:string,handler:(payload:T)=>void):()=>void {return window.maviso?.on(type,handler)??(()=>{});}
export const messageOf=(e:unknown)=>e instanceof Error?e.message:String(e);
