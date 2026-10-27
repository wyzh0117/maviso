import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {assetURL} from '../../apps/workspace/src/state.ts';

// Exercise the exact URI RegExp passed to production DOMPurify. Linkedom does
// not implement DOMPurify's supported browser DOM; actual clean/display/edit
// serialization is separately asserted by the real native WebKit probe.
const source=readFileSync(new URL('../../apps/workspace/src/sanitize.ts',import.meta.url),'utf8');
const literal=source.match(/ALLOWED_URI_REGEXP:(\/[^\n]+?\/i)\}/)?.[1];
assert.ok(literal,'Production sanitizer URI policy must be explicitly tested');
const policy=runInNewContext(literal) as RegExp;
test('production sanitizer URI policy keeps ordinary relative images and source links',()=>{
 for(const value of ['assets/public.png','assets/with space.png','originals/source.docx','./assets/image.png','#footnote','https://example.org/a','http://example.org/a'])assert.equal(policy.test(value),true,value);
});
test('a hyphenated protocol cannot masquerade as a relative filename delimiter',()=>{
 for(const value of ['maviso-file://other/assets/private.png','custom-scheme:payload','javascript:alert(1)','file:///private/secret','vbscript:code','data:text/html,active'])assert.equal(policy.test(value),false,value);
 // Sanitizing markup is not a grant: the stricter resolver still rejects
 // traversal, absolute and cross-document custom-scheme asset references.
 for(const value of ['../outside.png','/private/file','maviso-file://other/assets/private.png'])assert.equal(assetURL('current-document',value),undefined,value);
});
