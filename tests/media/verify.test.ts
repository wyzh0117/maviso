import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm,writeFile} from 'node:fs/promises';import {tmpdir}from'node:os';import {delimiter,join}from'node:path';import{existsSync}from'node:fs';import {execFileSync}from'node:child_process';
import {verifyMedia,strictDownloadArguments,expectedFromMetadata} from '../../packages/media/src/index.ts';
const findTool=(name:string)=>process.env[`MAVISO_${name.toUpperCase()}_PATH`]??process.env.PATH?.split(delimiter).map(dir=>join(dir,name)).find(existsSync)??`/usr/bin/${name}`;const tools={ffmpegPath:findTool('ffmpeg'),ffprobePath:findTool('ffprobe')};
test('strict yt-dlp arguments abort missing fragments and disable ambient configs/plugins/code downloads',()=>{
 const a=strictDownloadArguments('https://example.org/clip.m3u8','/tmp/output',tools.ffmpegPath);
 for(const flag of ['--abort-on-unavailable-fragments','--abort-on-error','--ignore-config','--no-plugin-dirs','--no-remote-components'])assert.ok(a.includes(flag),flag);
 assert.ok(a.includes('dash,m3u8:native'));assert.ok(!a.includes('--skip-unavailable-fragments'));assert.equal(a.at(-2),'--');
});
test('metadata cannot claim protected/live/unknown selection as complete source',()=>{
 assert.throws(()=>expectedFromMetadata({is_live:true}),/live/i);assert.throws(()=>expectedFromMetadata({has_drm:true}),/protected|DRM/i);
 assert.deepEqual(expectedFromMetadata({duration:2,vcodec:'h264',acodec:'none'}).tracks,['video']);
 assert.equal(expectedFromMetadata({vcodec:'h264',acodec:'aac'}).duration,undefined);
});
test('real full FFmpeg decode verifies original silent video, mismatches fail and unknown remote duration stays unverified',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'maviso-media-'));t.after(()=>rm(dir,{recursive:true,force:true}));const file=join(dir,'silent.mp4');
 execFileSync(tools.ffmpegPath,['-v','error','-f','lavfi','-i','color=c=blue:s=160x90:r=10','-t','2','-c:v','mpeg4','-pix_fmt','yuv420p','-an',file]);
 const good=await verifyMedia(file,{duration:2,tracks:['video']},tools);assert.equal(good.state,'verified');assert.equal(good.verification.decoded,true);
 const unknown=await verifyMedia(file,{tracks:['video']},tools);assert.equal(unknown.state,'unverified');
 const local=await verifyMedia(file,{},tools,{localFile:true});assert.equal(local.state,'verified');assert.equal(local.verification.actualDuration,2);assert.deepEqual(local.verification.actualTracks,['video']);
 const missingAudio=await verifyMedia(file,{duration:2,tracks:['video','audio']},tools);assert.equal(missingAudio.state,'failed');
 const truncated=await verifyMedia(file,{duration:8,tracks:['video']},tools);assert.equal(truncated.state,'failed');
 const missingSegment=await verifyMedia(file,{duration:2,tracks:['video'],fragmentsExpected:3,fragmentsDownloaded:2},tools);assert.equal(missingSegment.state,'failed');
 const bad=join(dir,'broken.mp4');await writeFile(bad,'not a video');await assert.rejects(verifyMedia(bad,{duration:2,tracks:['video']},tools));
 const c=new AbortController();c.abort();await assert.rejects(verifyMedia(file,{duration:2,tracks:['video']},{...tools,signal:c.signal}),{name:'AbortError'});
});
