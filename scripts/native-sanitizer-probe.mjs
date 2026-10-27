import {build} from 'esbuild';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
await build({entryPoints:['tests/native/sanitizer-probe.ts'],outfile:'dist/native-acceptance/sanitizer-probe.js',bundle:true,format:'iife',globalName:'__mavisoSanitizerProbe',platform:'browser',target:'safari26',sourcemap:false});
const files=['apps/workspace/src/sanitize.ts','apps/workspace/src/state.ts','tests/native/sanitizer-probe.ts','node_modules/dompurify/dist/purify.es.mjs','dist/native-acceptance/sanitizer-probe.js'];
const hashes={};for(const file of files)hashes[file]=createHash('sha256').update(await readFile(file)).digest('hex');
await writeFile('dist/native-acceptance/sanitizer-probe-hashes.json',JSON.stringify(hashes,null,2)+'\n');
