import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('native Save As validates the selected extension again before worker dispatch',()=>{
 const host=readFileSync('apps/macos/Sources/MavisoNative/NativeHostServices.swift','utf8');
 const policy=readFileSync('apps/macos/Sources/MavisoNative/NativeSaveTargetPolicy.swift','utf8');
 assert.match(host,/NativeSaveTargetPolicy\.accepts\(format:format,fileExtension:chosen\.pathExtension\)/);
 assert.match(host,/guard let target,NativeSaveTargetPolicy\.accepts\(format:format,fileExtension:target\.url\.pathExtension\)/);
 assert.match(policy,/case "html":return \["html","htm"\]/);
 assert.match(policy,/case "md":return \["md","markdown"\]/);
 assert.match(policy,/case "txt":return ext=="txt"/);
 assert.doesNotMatch(policy,/docx|xlsx|pdf|pptx/i);
});

test('worker save checks format-extension pair before checkpoint, asset copy, or write',()=>{
 const worker=readFileSync('workers/tasks/src/documents.ts','utf8');
 const start=worker.indexOf('async save('),end=worker.indexOf('async importMedia(',start),save=worker.slice(start,end);
 const guard=save.indexOf('extensions[format]?.includes(extname(target).toLowerCase())');
 assert.ok(guard>=0);
 assert.ok(guard<save.indexOf('await this.checkpoint(ref,next)'));
 assert.ok(guard<save.indexOf('copyAssets('));
 assert.ok(guard<save.indexOf('atomicSave('));
});
