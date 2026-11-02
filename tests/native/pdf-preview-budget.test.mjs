import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('PDF preview enforces a page pixel budget before bitmap allocation and a byte budget before writes',()=>{
 const renderer=readFileSync('apps/macos/Sources/MavisoNative/PDFPreviewRenderer.swift','utf8');
 const host=readFileSync('apps/macos/Sources/MavisoNative/NativeHostServices.swift','utf8');
 assert.match(renderer,/maxPixelsPerPage\s*(?::\s*Int64)?\s*=\s*16_000_000/);
 assert.match(renderer,/maxPNGBytesPerPage\s*=\s*64\s*\*\s*1024\s*\*\s*1024/);
 assert.match(renderer,/maxTotalPNGBytes\s*(?::\s*Int64)?\s*=\s*512\s*\*\s*1024\s*\*\s*1024/);
 const dimensions=renderer.indexOf('PDFPreviewBudget.rasterSize('),allocation=renderer.indexOf('NSBitmapImageRep(');
 assert.ok(dimensions>=0&&dimensions<allocation,'pixel dimensions must be checked before allocating the bitmap');
 const byteCheck=renderer.indexOf('try budget.accountPNG('),write=renderer.indexOf('png.write(to:staging.appendingPathComponent');
 assert.ok(byteCheck>=0&&byteCheck<write,'encoded page and aggregate bytes must be checked before writing the PNG');
 assert.match(renderer,/defer\s*\{\s*if !complete\s*\{\s*try\? FileManager\.default\.removeItem\(at:staging\)/);
 assert.match(host,/size<=PDFPreviewBudget\.maxPNGBytesPerPage/);
 assert.match(host,/total>PDFPreviewBudget\.maxTotalPNGBytes/);
});
