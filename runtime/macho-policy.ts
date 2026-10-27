/** Parse actual dyld load commands: LC_ID_DYLIB is this image's identity, not a file to load. */
export function parseLoadCommands(text:string):{ids:string[];dependencies:string[];rpaths:string[]}{
 const ids:string[]=[],dependencies:string[]=[],rpaths:string[]=[];
 for(const block of text.split(/(?:^|\n)Load command \d+\n/)){
  const command=block.match(/^\s*cmd\s+(LC_[A-Z_]+)\s*$/m)?.[1];
  const name=block.match(/^\s*name\s+(.*?)\s+\(offset \d+\)/m)?.[1];
  if(command==='LC_ID_DYLIB'&&name)ids.push(name);
  if(command&&/^LC_(?:LOAD|LOAD_WEAK|REEXPORT|LAZY_LOAD|LOAD_UPWARD)_DYLIB$/.test(command)&&name)dependencies.push(name);
  if(command==='LC_RPATH'){const rp=block.match(/^\s*path\s+(.*?)\s+\(offset \d+\)/m)?.[1];if(rp)rpaths.push(rp);}
 }
 return{ids,dependencies,rpaths};
}
/** One observed upstream optional Base plugin only. Never permits missing supported-runtime libraries. */
export function isUnsupportedOptionalDependency(file:string,dependency:string,upstreamSHA256:string):boolean{
 return file==='LibreOffice.app/Contents/Frameworks/intl/libfbintl.dylib'
  && dependency==='@rpath/lib/libfbclient.dylib'
  && upstreamSHA256==='ca074e0b13571efb30a31fc531c5f95e997030637325e5d5de92d67aefdf0dfc';
}
