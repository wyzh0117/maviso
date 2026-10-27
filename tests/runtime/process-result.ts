/** Diagnostic allowlist: never serializes the caller's arguments or environment. */
export function describeProcessResult(result: {status:number|null,signal:string|null,pid?:number,error?:Error,stdout?:string|null,stderr?:string|null}) {
 return {status:result.status,signal:result.signal,pid:result.pid??null,error:result.error?.message??null,stdout:(result.stdout??'').slice(-8000),stderr:(result.stderr??'').slice(-8000)};
}
