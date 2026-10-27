/** Opt-in REAL network acceptance, never part of the ordinary offline test suite.
 * Supply DEEPSEEK_API_KEY in process environment using an authorized secret-safe launcher.
 * Run: MAVISO_LIVE_TEST=1 node tests/models/live-deepseek.ts
 * Evidence contains only synthetic/public inputs and sanitized responses, no headers.
 */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ModelAdapter, ModelAdapterError } from '../../packages/models/src/index.ts';
import type { ModelConnection, ModelReply } from '../../packages/models/src/index.ts';

if (process.env.MAVISO_LIVE_TEST !== '1') throw new Error('Opt-in required: MAVISO_LIVE_TEST=1');
const key = process.env.DEEPSEEK_API_KEY;
if (!key) throw new Error('DEEPSEEK_API_KEY must be supplied in process environment');
const out = resolve(process.env.MAVISO_EVIDENCE_DIR ?? 'artifacts/acceptance/model-api');
const imagePath = process.env.MAVISO_SYNTHETIC_IMAGE;
if (!imagePath) throw new Error('MAVISO_SYNTHETIC_IMAGE must identify the synthetic red-square/blue-circle MAVISO 42 fixture');
const image = 'data:image/png;base64,' + (await readFile(imagePath)).toString('base64');
await mkdir(out, { recursive: true });
const connection: ModelConnection = { id: 'live-acceptance', name: 'Temporary acceptance', provider: 'deepseek', protocol: 'openai', baseURL: 'https://api.deepseek.com', model: 'deepseek-flash', credentialOrigin: 'https://api.deepseek.com', timeoutMs: 45_000, maxOutputTokens: 256, thinking: 'disabled' };
const requests: any[] = []; const tests: any[] = []; let active = '';
const sanitize = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll(key, '[REDACTED]'));
const save = async () => writeFile(resolve(out, 'production-live.json'), JSON.stringify(sanitize({ stage: 'Production Node adapter acceptance — not native UI acceptance', startedAt, requestLimit: 12, maxOutputTokens: 256, requests, tests }), null, 2) + '\n');
const startedAt = new Date().toISOString();
const observedFetch: typeof fetch = async (input, init) => {
  if (requests.length >= 12) throw new Error('Live acceptance request limit reached');
  const url = String(input); assert.equal(new URL(url).origin, 'https://api.deepseek.com'); assert.equal(init?.redirect, 'manual');
  const payload = init?.body ? JSON.parse(String(init.body)) : undefined;
  assert.ok(!payload?.max_tokens || payload.max_tokens <= 256);
  const record: any = { test: active, path: new URL(url).pathname, requestedAt: new Date().toISOString(), maxOutputTokens: payload?.max_tokens ?? 0 };
  requests.push(record); await save(); const began = performance.now();
  const response = await fetch(input, init); record.status = response.status; record.headersSeconds = +( (performance.now() - began) / 1000).toFixed(3);
  if (!payload?.stream) {
    try { const data = await response.clone().json(); if (data.usage) record.usage = data.usage; if (data.choices?.[0]?.message?.content) record.syntheticReply = data.choices[0].message.content; } catch { /* No body or invalid JSON; production adapter decides outcome. */ }
  }
  await save(); return response;
};
const adapter = (changes: Partial<ModelConnection> = {}) => new ModelAdapter({ ...connection, ...changes }, key, { fetch: observedFetch });
async function check(name: string, run: () => Promise<unknown>) {
  if (process.env.MAVISO_LIVE_ONLY === 'capabilities' && !name.includes('capabilities')) return;
  active = name; const began = performance.now();
  try { const result = await run(); tests.push({ name, passed: true, elapsedSeconds: +((performance.now() - began) / 1000).toFixed(3), result }); console.log(JSON.stringify({ test: name, passed: true })); }
  catch (error) { const safe = error instanceof ModelAdapterError ? { code: error.code, status: error.status, message: error.message } : { message: 'Acceptance assertion failed; no credential or raw error recorded.' }; tests.push({ name, passed: false, error: safe }); console.log(JSON.stringify({ test: name, passed: false, error: safe })); }
  await save();
}
await check('real authentication + independently verified text/JSON/image capabilities', async () => {
  const result = await adapter().checkCapabilities({ includeImage: true, imageDataURL: image });
  for (const mode of ['authentication', 'text', 'structuredOutput', 'image'] as const) assert.equal(result[mode].status, 'verified');
  const visionText = requests.at(-1).syntheticReply.toLowerCase();
  for (const expected of ['red', 'blue', 'maviso', '42']) assert.ok(visionText.includes(expected));
  return result;
});
await check('real streamed Side Chat', async () => {
  const deltas: string[] = [];
  const reply = await adapter().complete({ messages: [{ role: 'user', content: 'Return exactly: MAVISO STREAM READY' }], onDelta: text => deltas.push(text) });
  assert.equal(reply.text.trim(), 'MAVISO STREAM READY'); assert.equal(deltas.join(''), reply.text); assert.equal(reply.finishReason, 'stop');
  requests.at(-1).usage = reply.usage; return { ...reply, deltaCount: deltas.length };
});
await check('real structured plan tied to synthetic document block identifiers', async () => {
  const reply = await adapter().complete({ messages: [{ role: 'user', content: 'Create JSON for a two-page public information presentation from this synthetic document: block b1 says "Solar panels generate electricity from sunlight."; block b2 says "Store excess electricity in batteries." Return only JSON with pages array, each item exactly {title:string,blockIds:string[]}; cover b1 and b2 once each and use no other blockIds. Example {"pages":[{"title":"Solar","blockIds":["b1"]},{"title":"Storage","blockIds":["b2"]}]}'}], json: true });
  const value = JSON.parse(reply.text); assert.equal(value.pages.length, 2); assert.deepEqual(value.pages.flatMap((p: any) => p.blockIds).sort(), ['b1', 'b2']);
  return { plan: value, usage: reply.usage };
});
await check('real public search with source URLs', async () => {
  const results = await adapter().search('DeepSeek vision site:api-docs.deepseek.com', 2); assert.ok(results.length > 0); assert.ok(results.every(r => r.url.startsWith('https://')));
  return results.map(({ title, url, snippet }) => ({ title, url, snippet }));
});
await check('real public page fetch', async () => {
  const result = await adapter().fetchPage('https://api-docs.deepseek.com/guides/vision/'); assert.ok(result.content.length > 100); return { url: result.url, title: result.title, contentCharacters: result.content.length };
});
await check('real user cancellation after first streamed text', async () => {
  const cancel = new AbortController(); let chars = 0;
  await assert.rejects(adapter().complete({ signal: cancel.signal, messages: [{ role: 'user', content: 'Count from 1 to 100 separated by spaces. No other text.' }], onDelta(text) { chars += text.length; cancel.abort(); } }), (error: unknown) => error instanceof ModelAdapterError && error.code === 'cancelled');
  assert.ok(chars > 0); return { clientCancelled: true, partialCharacters: chars, completed: false, serverBillingCancellation: 'not observable' };
});
await check('real invalid-model API rejection remains an error', async () => {
  await assert.rejects(adapter({ model: 'maviso-deliberate-invalid-model', maxOutputTokens: 16 }).complete({ messages: [{ role: 'user', content: 'Hello' }] }), (error: unknown) => error instanceof ModelAdapterError && error.code === 'invalid_request' && error.status === 400);
  return { controlledInvalidInput: true, observedLiveHTTP: 400, safeErrorCode: 'invalid_request' };
});
await save();
console.log(JSON.stringify({ tests: tests.length, passed: tests.filter(t => t.passed).length, requests: requests.length, evidence: resolve(out, 'production-live.json') }));
if (tests.some(t => !t.passed)) process.exitCode = 1;
