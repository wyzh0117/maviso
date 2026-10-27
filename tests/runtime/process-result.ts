function bounded(value:string|null|undefined):string {
 const text=value??'', marker='\n...[truncated]...\n';
 return text.length<=8000?text:text.slice(0,4000)+marker+text.slice(-(4000-marker.length));
}
/** Diagnostic allowlist: never serializes the caller's arguments or environment. */
export function describeProcessResult(result: {status:number|null,signal:string|null,pid?:number,error?:Error,stdout?:string|null,stderr?:string|null}) {
 return {status:result.status,signal:result.signal,pid:result.pid??null,error:result.error?.message??null,stdout:bounded(result.stdout),stderr:bounded(result.stderr)};
}
