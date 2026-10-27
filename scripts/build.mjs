import {build} from'esbuild';import {execFileSync}from'node:child_process';import {mkdir,copyFile}from'node:fs/promises';
execFileSync(process.execPath,['node_modules/vite/bin/vite.js','build','--config','apps/workspace/vite.config.ts'],{stdio:'inherit'});
await mkdir('dist/worker',{recursive:true});await build({entryPoints:['workers/tasks/src/main.ts'],outfile:'dist/worker/worker.cjs',bundle:true,platform:'node',format:'cjs',target:'node24',sourcemap:false,legalComments:'eof'});
await import('./notices.mjs');
console.log('Built trusted workspace and private stdio worker; native/runtime validation is a separate gate.');
