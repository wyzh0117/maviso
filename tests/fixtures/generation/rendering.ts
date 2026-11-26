import {existsSync,lstatSync,realpathSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {renderGeneration,type RenderOptions} from '../../../packages/generation/src/index.ts';
import type {GenerationPlan,GenerationRequest} from '../../../packages/contracts/src/index.ts';

const appRelative=path.join('Maviso.app','Contents','Resources','Helpers','MavisoRenderPDF');
const relocated=path.resolve('dist/native-acceptance/Relocated 满视 Workspace',appRelative);
const product=path.resolve('dist',appRelative);

function inside(root:string,target:string):boolean {
 const relative=path.relative(root,target);
 return relative!==''&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);
}
function requireFile(file:string,executable=false):void {
 const stat=lstatSync(file);
 if(stat.isSymbolicLink()||!stat.isFile()||realpathSync(file)!==file)throw new Error('PDF test renderer must be a real file in the candidate app bundle.');
 if(executable&&(stat.mode&0o111)===0)throw new Error('Bundled PDF test renderer is not executable.');
}
function verifyBundleRenderer(candidate:string,candidateDistRoot:string):string {
 const file=path.resolve(candidate);
 const expectedSuffix=path.join('Maviso.app','Contents','Resources','Helpers','MavisoRenderPDF');
 if(!file.endsWith(expectedSuffix))throw new Error('macOS PDF tests require Maviso.app/Contents/Resources/Helpers/MavisoRenderPDF.');
 const bundle=path.dirname(path.dirname(path.dirname(path.dirname(file))));
 const dist=realpathSync(path.resolve(candidateDistRoot));
 if(!inside(dist,bundle))throw new Error('macOS PDF renderer must come from this candidate dist bundle.');
 requireFile(file,true);
 for(const relative of ['Contents/Info.plist','Contents/MacOS/Maviso','Contents/Resources/Runtime/node/bin/node','Contents/Resources/Worker/worker.cjs']){
  const required=path.join(bundle,relative);requireFile(required,relative.endsWith('/Maviso')||relative.endsWith('/node'));
 }
 const signature=spawnSync('codesign',['--verify','--strict',file],{encoding:'utf8'});
 if(signature.error||signature.status!==0)throw new Error('Bundled PDF test renderer has an invalid code signature; rebuild it or select a verified candidate.');
 return file;
}
export function pdfRendererPathForTests(platform=process.platform,override=process.env.MAVISO_TEST_PDF_RENDERER,candidateDistRoot=path.resolve('dist')):string {
 if(platform!=='darwin')return 'pdftoppm';
 const candidates=override?[path.resolve(override)]:[relocated,product];
 const selected=candidates.find(existsSync);
 if(!selected)throw new Error('macOS generation tests require the built candidate Maviso.app PDFKit renderer; set MAVISO_TEST_PDF_RENDERER to its in-dist helper path.');
 return verifyBundleRenderer(selected,candidateDistRoot);
}
export function testRendererDelegateCommand(platform=process.platform,override=process.env.MAVISO_TEST_PDF_RENDERER,candidateDistRoot=path.resolve('dist')):string {
 const renderer=pdfRendererPathForTests(platform,override,candidateDistRoot);
 if(renderer==='pdftoppm')return 'mkdir "$2"\nexec pdftoppm -png -r 110 "$1" "$2/page"';
 const quoted="'"+renderer.replaceAll("'","'\\''")+"'";
 return 'exec '+quoted+' "$1" "$2"';
}
export function generationOptionsForTests(options:RenderOptions):RenderOptions {
 return {...options,pdfRendererPath:options.pdfRendererPath??pdfRendererPathForTests()};
}
export function renderGenerationForTests(input:GenerationRequest,plan:GenerationPlan,options:RenderOptions) {
 return renderGeneration(input,plan,generationOptionsForTests(options));
}
