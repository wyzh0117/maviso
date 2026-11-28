import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { ModelAdapter, ModelAdapterError, researchURL } from '../../packages/models/src/index.ts';
import { pinnedPublicFetch, publicDNSAnswers } from '../../packages/models/src/deepseek.ts';
import type { ModelConnection } from '../../packages/models/src/index.ts';

const config: ModelConnection = { id: 'test', name: 'Test', provider: 'deepseek', protocol: 'openai', baseURL: 'https://api.deepseek.com', model: 'deepseek-flash', credentialOrigin: 'https://api.deepseek.com', timeoutMs: 1000, maxOutputTokens: 128, thinking: 'disabled' };
const prompt = { messages: [{ role: 'user' as const, content: 'Synthetic public test' }] };
const success = (text = 'Hello') => new Response(JSON.stringify({ model: 'deepseek-flash', choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 2 } }), { headers: { 'content-type': 'application/json' } });
function queue(responses: Array<Response | (() => Response | Promise<Response>)>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetcher = async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const item = responses.shift();
    if (!item) throw new Error('Unexpected request');
    return typeof item === 'function' ? item() : item;
  };
  return { calls, fetch: fetcher as typeof fetch };
}
const errorCode = (code: string) => (e: unknown) => e instanceof ModelAdapterError && e.code === code;
function sse(text: string, width = 1, onCancel = () => {}) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) { controller.close(); return; }
      controller.enqueue(bytes.slice(offset, offset + width)); offset += width;
    }, cancel() { onCancel(); }
  }), { headers: { 'content-type': 'text/event-stream' } });
}

test('rejects a credential origin change before any network request', () => {
  const f = queue([]);
  assert.throws(() => new ModelAdapter({ ...config, baseURL: 'https://other.example/v1' }, 'synthetic-secret', f), errorCode('invalid_configuration'));
  assert.equal(f.calls.length, 0);
});
test('DeepSeek provider refuses alternate gateway even if origin binding matches', () => {
  assert.throws(() => new ModelAdapter({ ...config, baseURL: 'https://gateway.example', credentialOrigin: 'https://gateway.example' }, 'synthetic-secret'), errorCode('invalid_configuration'));
});
test('rejects insecure URLs, URL credentials, query, and invalid token/time limits', () => {
  for (const change of [{ baseURL: 'http://api.deepseek.com' }, { baseURL: 'https://user:pass@api.deepseek.com' }, { baseURL: 'https://api.deepseek.com?secret=bad' }, { maxOutputTokens: 0 }, { timeoutMs: Infinity }]) {
    assert.throws(() => new ModelAdapter({ ...config, ...change }, 'synthetic-secret'), errorCode('invalid_configuration'));
  }
});
test('normalizes /v1 without duplication and keeps key out of payload and serialization', async () => {
  const f = queue([success()]); const a = new ModelAdapter({ ...config, baseURL: 'https://api.deepseek.com/v1/' }, 'synthetic-secret', f);
  const reply = await a.complete(prompt);
  assert.equal(f.calls[0].url, 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(f.calls[0].init.redirect, 'manual');
  assert.equal(new Headers(f.calls[0].init.headers).get('authorization'), 'Bearer synthetic-secret');
  const body = JSON.parse(String(f.calls[0].init.body));
  assert.deepEqual(body.thinking, { type: 'disabled' }); assert.equal(body.max_tokens, 128);
  assert.equal(String(f.calls[0].init.body).includes('synthetic-secret'), false);
  assert.equal(JSON.stringify(a).includes('synthetic-secret'), false);
  assert.deepEqual(reply, { text: 'Hello', model: 'deepseek-flash', finishReason: 'stop', usage: { promptTokens: 12, completionTokens: 2 } });
});
test('refuses all redirects instead of forwarding authorization', async () => {
  const f = queue([new Response(null, { status: 302, headers: { location: 'https://api.deepseek.com/elsewhere' } })]);
  await assert.rejects(new ModelAdapter(config, 'synthetic-secret', f).complete(prompt), errorCode('redirect_refused'));
  assert.equal(f.calls.length, 1);
});
test('provider errors expose safe status not reflected credentials or response bodies', async () => {
  const f = queue([new Response(JSON.stringify({ error: { message: 'Bearer synthetic-secret private content' } }), { status: 401 })]);
  await assert.rejects(new ModelAdapter(config, 'synthetic-secret', f).complete(prompt), (e: any) => e.code === 'authentication' && e.status === 401 && !JSON.stringify(e).includes('synthetic-secret') && !String(e).includes('private content'));
  assert.equal(f.calls.length, 1);
  const balance = queue([new Response(JSON.stringify({ error: { message: 'Bearer synthetic-secret private content' } }), { status: 402 })]);
  await assert.rejects(new ModelAdapter(config, 'synthetic-secret', balance).complete(prompt), (e: any) => e.code === 'insufficient_balance' && e.status === 402 && !JSON.stringify(e).includes('synthetic-secret') && !String(e).includes('private content'));
  assert.equal(balance.calls.length, 1);
});
test('JSON completion accepts JSON data and rejects truncated or empty content', async () => {
  const f = queue([success('{"title":"Synthetic"}'), success('{"title":'), success('')]); const a = new ModelAdapter(config, 'synthetic-secret', f);
  assert.deepEqual(JSON.parse((await a.complete({ ...prompt, json: true })).text), { title: 'Synthetic' });
  assert.deepEqual(JSON.parse(String(f.calls[0].init.body)).response_format, { type: 'json_object' });
  await assert.rejects(a.complete({ ...prompt, json: true }), errorCode('invalid_response'));
  await assert.rejects(a.complete(prompt), errorCode('invalid_response'));
});
test('stream decodes captured real SSE across one-byte chunks with terminal usage and DONE', async () => {
  const fixture = readFileSync(new URL('./fixtures/deepseek-stream.sse', import.meta.url), 'utf8');
  const f = queue([sse(fixture)]); const deltas: string[] = [];
  const reply = await new ModelAdapter(config, 'synthetic-secret', f).complete({ ...prompt, onDelta: value => deltas.push(value) });
  assert.equal(deltas.join(''), '1 2 3 4 5'); assert.equal(reply.text, '1 2 3 4 5');
  assert.deepEqual(reply.usage, { promptTokens: 21, completionTokens: 9 });
});
test('stream supports UTF-8 and CRLF but never exposes reasoning as answer text', async () => {
  const data = 'data: {"model":"deepseek-flash","choices":[{"delta":{"reasoning_content":"internal","content":"满视"},"finish_reason":null}]}\r\n\r\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\r\n\r\ndata: [DONE]\r\n\r\n';
  const f = queue([sse(data)]); const parts: string[] = [];
  const reply = await new ModelAdapter(config, 'synthetic-secret', f).complete({ ...prompt, onDelta: t => parts.push(t) });
  assert.equal(reply.text, '满视'); assert.deepEqual(parts, ['满视']);
});
test('stream missing DONE rejects instead of returning partial text as successful', async () => {
  const f = queue([sse('data: {"choices":[{"delta":{"content":"partial"},"finish_reason":"stop"}]}\n\n')]);
  await assert.rejects(new ModelAdapter(config, 'synthetic-secret', f).complete({ ...prompt, onDelta() {} }), errorCode('incomplete_stream'));
  assert.equal(f.calls.length, 1);
});
test('pre-cancelled request sends nothing and preserves cancelled classification', async () => {
  const f = queue([]); const c = new AbortController(); c.abort();
  await assert.rejects(new ModelAdapter(config, 'synthetic-secret', f).complete({ ...prompt, signal: c.signal }), errorCode('cancelled'));
  assert.equal(f.calls.length, 0);
});
test('mid-stream cancellation closes reader and cannot return a completion', async () => {
  let cancelled = false; const c = new AbortController();
  const f = queue([sse('data: {"choices":[{"delta":{"content":"first"}}]}\n\ndata: {"choices":[{"delta":{"content":"second"}}]}\n\ndata: [DONE]\n\n', 8, () => { cancelled = true; })]);
  const output: string[] = [];
  await assert.rejects(new ModelAdapter(config, 'synthetic-secret', f).complete({ ...prompt, signal: c.signal, onDelta(t) { output.push(t); c.abort(); } }), errorCode('cancelled'));
  assert.deepEqual(output, ['first']); assert.equal(cancelled, true); assert.equal(f.calls.length, 1);
});
test('timeout aborts the underlying request with a distinct error', async () => {
  let aborted = false;
  const fetcher = (async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => { aborted = true; reject(new DOMException('abort', 'AbortError')); }, { once: true });
  })) as typeof fetch;
  await assert.rejects(new ModelAdapter({ ...config, timeoutMs: 20 }, 'synthetic-secret', { fetch: fetcher }).complete(prompt), errorCode('timeout'));
  assert.equal(aborted, true);
});
test('retries a transient HTTP rejection once then returns the genuine next result', async () => {
  const f = queue([new Response('', { status: 429, headers: { 'retry-after': '0' } }), success('Recovered')]);
  assert.equal((await new ModelAdapter(config, 'synthetic-secret', f).complete(prompt)).text, 'Recovered');
  assert.equal(f.calls.length, 2);
});
test('retry budget is finite and does not retry ambiguous transport failures', async () => {
  const f = queue([new Response('', { status: 503, headers: { 'retry-after': '0' } }), new Response('', { status: 503 }), success('must not run')]);
  await assert.rejects(new ModelAdapter(config, 'synthetic-secret', f).complete(prompt), errorCode('service_unavailable')); assert.equal(f.calls.length, 2);
  const g = queue([() => { throw new Error('network synthetic-secret'); }, success('must not run')]);
  await assert.rejects(new ModelAdapter(config, 'synthetic-secret', g).complete(prompt), errorCode('network')); assert.equal(g.calls.length, 1);
});
test('search/fetch are official standalone endpoints with normalized public results', async () => {
  const f = queue([new Response(JSON.stringify({ results: [{ title: 'Public docs', url: 'https://example.com/page', summary: 'Public summary', snippet: 'Excerpt', content: '', rerank_score: 2.1, site_name: 'Example', date: null }, { title: 'Unsafe', url: 'javascript:alert(1)' }] })), new Response(JSON.stringify({ title: 'Public page', content: '# Public' }))]);
  const a = new ModelAdapter({ ...config, baseURL: 'https://api.deepseek.com/v1' }, 'synthetic-secret', f);
  const found = await a.search('public test', 2);
  assert.equal(f.calls[0].url, 'https://api.deepseek.com/v1/tools/search'); assert.equal(found.length, 1); assert.equal(found[0].url, 'https://example.com/page');
  const page = await a.fetchPage('https://example.com/page'); assert.equal(page.content, '# Public'); assert.equal(page.url, 'https://example.com/page');
  assert.equal(f.calls[1].url, 'https://api.deepseek.com/v1/tools/fetch');
});
test('generic compatible provider uses public research without transmitting the model key', async () => {
  const encoded = Buffer.from('https://example.com/public').toString('base64url');
  const html = `<html><body><li class="b_algo"><h2><a href="https://www.bing.com/ck/a?u=a1${encoded}">Public title</a></h2><div class="b_caption"><p>Public excerpt</p></div></li><li class="b_algo"><h2><a href="http://127.0.0.1/private">Private</a></h2></li></body></html>`;
  const page = '<html><head><title>Public page</title></head><body><nav>Menu</nav><article><h1>Verified</h1><p>Public body text.</p><script>bad()</script></article></body></html>';
  const f = queue([new Response(html, { headers: { 'content-type': 'text/html' } }), new Response(null, { status: 302, headers: { location: 'https://example.com/final' } }), new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } })]);
  const lookup = async (_hostname: string, _options: { all: true }) => [{ address: '93.184.216.34', family: 4 }];
  const a = new ModelAdapter({ ...config, provider: 'openai-compatible', baseURL: 'https://other.example/v1', credentialOrigin: 'https://other.example' }, 'synthetic-secret', { fetch: f.fetch, publicFetch: f.fetch, lookup });
  const found = await a.search('public test', 2);
  assert.deepEqual(found.map(row => row.url), ['https://example.com/public']); assert.equal(found[0].title, 'Public title');
  assert.equal(new URL(f.calls[0].url).hostname, 'www.bing.com'); assert.equal(new URL(f.calls[0].url).searchParams.get('q'), 'public test');
  assert.equal(new Headers(f.calls[0].init.headers).has('authorization'), false); assert.equal(JSON.stringify(f.calls[0]).includes('synthetic-secret'), false);
  assert.deepEqual(await a.fetchPage('https://example.com/page'), { url: 'https://example.com/page', title: 'Public page', content: 'Verified Public body text.' });
  assert.equal(f.calls[2].url, 'https://example.com/final'); assert.ok(f.calls.every(call => !new Headers(call.init.headers).has('authorization')));
});
test('public research rejects private DNS and redirect targets before requesting them', async () => {
  const f = queue([new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/private' } }), new Response('unused')]);
  const connection = { ...config, provider: 'openai-compatible' as const, baseURL: 'https://other.example/v1', credentialOrigin: 'https://other.example' };
  const lookup = async (hostname: string, _options: { all: true }) => [{ address: hostname === 'private.example' ? '10.0.0.1' : '93.184.216.34', family: 4 }];
  const a = new ModelAdapter(connection, 'synthetic-secret', { fetch: f.fetch, publicFetch: f.fetch, lookup });
  await assert.rejects(a.fetchPage('https://example.com/page'), errorCode('redirect_refused')); assert.equal(f.calls.length, 1);
  await assert.rejects(a.fetchPage('https://private.example/page'), errorCode('redirect_refused')); assert.equal(f.calls.length, 1);
});
test('public research independently verifies synthetic TUN DNS and still fails closed on private answers', async () => {
  const connection = { ...config, provider: 'openai-compatible' as const, baseURL: 'https://other.example/v1', credentialOrigin: 'https://other.example' };
  const html = '<html><body><li class="b_algo"><h2><a href="https://example.com/public">Public title</a></h2></li></body></html>';
  let secureResolutions = 0, publicRequests = 0;
  const publicFetch = async (url: string | URL | Request) => {
    publicRequests++; assert.equal(new URL(String(url)).hostname, 'www.bing.com');
    return new Response(html, { headers: { 'content-type': 'text/html' } });
  };
  const adapter = new ModelAdapter(connection, 'synthetic-secret', {
    publicFetch: publicFetch as typeof fetch,
    lookup: async () => [{ address: '198.18.0.28', family: 4 }],
    secureResolve: async hostname => { secureResolutions++; assert.equal(hostname, 'www.bing.com'); return [{ address: '93.184.216.34', family: 4 }]; }
  });
  assert.deepEqual((await adapter.search('public test', 1)).map(row => row.url), ['https://example.com/public']);
  assert.equal(secureResolutions, 1); assert.equal(publicRequests, 1);
  await assert.rejects(new ModelAdapter(connection, 'synthetic-secret', {
    publicFetch: publicFetch as typeof fetch,
    lookup: async () => [{ address: '198.19.0.1', family: 4 }],
    secureResolve: async () => [{ address: '127.0.0.1', family: 4 }]
  }).search('public test', 1), errorCode('redirect_refused'));
  await assert.rejects(new ModelAdapter(connection, 'synthetic-secret', {
    publicFetch: publicFetch as typeof fetch,
    lookup: async () => [{ address: '10.0.0.1', family: 4 }],
    secureResolve: async () => { throw new Error('ordinary private DNS must not use DoH'); }
  }).search('public test', 1), errorCode('redirect_refused'));
  assert.equal(publicRequests, 1);
});
test('public DNS follows only the queried CNAME chain and ignores unrelated addresses', () => {
  const payload = { Status: 0, Answer: [
    { name: 'www.bing.com.', type: 5, data: 'www.bing.com.edgekey.net.' },
    { name: 'unrelated.example.', type: 1, data: '127.0.0.1' },
    { name: 'www.bing.com.edgekey.net.', type: 5, data: 'edge.example.' },
    { name: 'edge.example.', type: 1, data: '23.15.241.99' },
    { name: 'edge.example.', type: 1, data: 'not-an-ip' }
  ] };
  assert.deepEqual(publicDNSAnswers(payload, 'www.bing.com', 'A'), [{ address: '23.15.241.99', family: 4 }]);
  assert.deepEqual(publicDNSAnswers(payload, 'other.example', 'A'), []);
  assert.deepEqual(publicDNSAnswers({ ...payload, Status: 2 }, 'www.bing.com', 'A'), []);
});
test('public research refuses reflected credentials and unsupported page types', async () => {
  const lookup = async (_hostname: string, _options: { all: true }) => [{ address: '93.184.216.34', family: 4 }];
  const connection = { ...config, provider: 'openai-compatible' as const, baseURL: 'https://other.example/v1', credentialOrigin: 'https://other.example' };
  const f = queue([new Response('Bearer synthetic-secret', { headers: { 'content-type': 'text/plain' } }), new Response('binary', { headers: { 'content-type': 'application/octet-stream' } })]);
  const a = new ModelAdapter(connection, 'synthetic-secret', { fetch: f.fetch, publicFetch: f.fetch, lookup });
  await assert.rejects(a.fetchPage('https://example.com/page'), errorCode('invalid_response'));
  await assert.rejects(a.fetchPage('https://example.com/page'), errorCode('invalid_response'));
});
test('public research blocks all non-public IPv4 and IPv6 special-use targets', () => {
  const blocked = [
    'http://0.0.0.0/', 'http://10.0.0.1/', 'http://127.0.0.1/', 'http://169.254.1.1/',
    'http://172.16.0.1/', 'http://192.168.1.1/', 'http://100.64.0.1/', 'http://192.0.0.1/',
    'http://192.0.2.1/', 'http://192.88.99.1/', 'http://198.18.0.1/', 'http://198.19.0.1/', 'http://198.51.100.1/',
    'http://203.0.113.1/', 'http://224.0.0.1/', 'http://240.0.0.1/', 'http://[::]/',
    'http://[::1]/', 'http://[fc00::1]/', 'http://[fd00::1]/', 'http://[fe80::1]/',
    'http://[fec0::1]/', 'http://[ff00::1]/', 'http://[100::1]/', 'http://[2001::1]/',
    'http://[2001:db8::1]/', 'http://[2002:0808:0808::1]/', 'http://[3fff:0001::1]/',
    'http://[::ffff:127.0.0.1]/', 'http://[2001:db8::192.0.2.1]/'
  ];
  for (const url of blocked) assert.equal(researchURL(url), undefined, url);
  for (const url of ['https://example.com/', 'http://93.184.216.34/', 'http://[2606:4700:4700::1111]/']) assert.ok(researchURL(url), url);
});
test('pinned public transport uses only the selected address while preserving Host', async () => {
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'text/plain'); response.end(`${request.headers.host}\n${request.url}`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    const response = await pinnedPublicFetch(`http://does-not-resolve.invalid:${address.port}/page`, [{ address: '127.0.0.1', family: 4 }], AbortSignal.timeout(2000));
    assert.equal(await response.text(), `does-not-resolve.invalid:${address.port}\n/page`);
    assert.equal(response.url, `http://does-not-resolve.invalid:${address.port}/page`);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
test('pinned public transport rejects unsupported informational HTTP status without escaping the promise', async () => {
  const server = createServer((_request, response) => { response.writeHead(101); response.end(); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    await assert.rejects(pinnedPublicFetch(`http://does-not-resolve.invalid:${address.port}/upgrade`, [{ address: '127.0.0.1', family: 4 }], AbortSignal.timeout(2000)), errorCode('invalid_response'));
  } finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
test('invalid research inputs are rejected locally rather than sent to provider', async () => {
  const f = queue([]); const a = new ModelAdapter(config, 'synthetic-secret', f);
  for (const [query, count] of [['', 1], ['test', 0], ['x'.repeat(129), 1]] as const) await assert.rejects(a.search(query, count), errorCode('invalid_request'));
  await assert.rejects(a.fetchPage('https://user:pass@example.com'), errorCode('invalid_request'));
  assert.equal(f.calls.length, 0);
});
test('capabilities keep text/JSON verification separate from metadata-only image support', async () => {
  const f = queue([new Response(JSON.stringify({ data: [{ id: 'deepseek-flash', input_modalities: ['text', 'image'] }] })), success('MAVISO_CAPABILITY_OK'), success('{"ok":true}')]);
  const r = await new ModelAdapter(config, 'synthetic-secret', f).checkCapabilities({});
  assert.equal(r.authentication.status, 'verified'); assert.equal(r.text.status, 'verified'); assert.equal(r.structuredOutput.status, 'verified'); assert.equal(r.image.status, 'unverified'); assert.equal(f.calls.length, 3);
  assert.ok(Date.parse(r.checkedAt));
});
test('explicit text-only metadata marks image unsupported without mislabeling auth as text validation', async () => {
  const f = queue([new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-pro', input_modalities: ['text'] }] })), success('MAVISO_CAPABILITY_OK'), success('{"ok":true}')]);
  const r = await new ModelAdapter({ ...config, model: 'deepseek-v4-pro' }, 'synthetic-secret', f).checkCapabilities({ includeImage: true, imageDataURL: 'data:image/png;base64,iVBORw0KGgo=' });
  assert.equal(r.image.status, 'unsupported'); assert.equal(r.text.status, 'verified'); assert.equal(f.calls.length, 3);
});
test('failed authentication stops capability probing and leaves untested modes unverified', async () => {
  const f = queue([new Response('', { status: 401 })]);
  const r = await new ModelAdapter(config, 'synthetic-secret', f).checkCapabilities({ includeImage: true });
  assert.equal(r.authentication.status, 'failed'); assert.equal(r.text.status, 'unverified'); assert.equal(f.calls.length, 1);
});
test('capability probe stops after revoked auth or exhausted balance instead of issuing later paid checks', async () => {
  for (const status of [401, 402]) {
    const f = queue([new Response(JSON.stringify({ data: [{ id: 'deepseek-flash', input_modalities: ['text', 'image'] }] })), new Response('', { status }), success('{"ok":true}')]);
    const r = await new ModelAdapter(config, 'synthetic-secret', f).checkCapabilities({ includeImage: true, imageDataURL: 'data:image/png;base64,iVBORw0KGgo=' });
    assert.equal(r.text.status, 'failed'); assert.equal(r.structuredOutput.status, 'unverified'); assert.equal(r.image.status, 'unverified'); assert.equal(f.calls.length, 2);
  }
});
test('cancel during backoff stops the retry instead of sending a duplicate request', async () => {
  const c = new AbortController(); const f = queue([new Response('', { status: 429, headers: { 'retry-after': '1' } }), success('must not run')]);
  const job = new ModelAdapter(config, 'synthetic-secret', f).complete({ ...prompt, signal: c.signal });
  setTimeout(() => c.abort(), 5);
  await assert.rejects(job, errorCode('cancelled')); assert.equal(f.calls.length, 1);
});
test('openai-compatible completion omits provider-specific thinking controls', async () => {
  const f = queue([success()]);
  await new ModelAdapter({ ...config, provider: 'openai-compatible', baseURL: 'https://other.example/openai/v1', credentialOrigin: 'https://other.example' }, 'synthetic-secret', f).complete(prompt);
  assert.equal(f.calls[0].url, 'https://other.example/openai/v1/chat/completions'); assert.equal(JSON.parse(String(f.calls[0].init.body)).thinking, undefined);
});
test('provider output-length termination is preserved for the caller, never relabeled stop', async () => {
  const f = queue([new Response(JSON.stringify({ model: 'deepseek-flash', choices: [{ message: { content: 'Partial answer' }, finish_reason: 'length' }] }))]);
  assert.equal((await new ModelAdapter(config, 'synthetic-secret', f).complete(prompt)).finishReason, 'length');
});
test('JSON syntax success with wrong boolean type remains a failed structured capability', async () => {
  const f = queue([new Response(JSON.stringify({ data: [{ id: 'deepseek-flash' }] })), success('MAVISO_CAPABILITY_OK'), success('{"ok":1}')]);
  const result = await new ModelAdapter(config, 'synthetic-secret', f).checkCapabilities({});
  assert.equal(result.text.status, 'verified'); assert.equal(result.structuredOutput.status, 'failed');
});


test('successful completions refuse reflected credentials before publishing text or model metadata',async()=>{
 for(const response of [success('Bearer synthetic-secret'),new Response(JSON.stringify({model:'synthetic-secret',choices:[{message:{content:'Safe answer'},finish_reason:'stop'}]}))]){
  await assert.rejects(new ModelAdapter(config,'synthetic-secret',queue([response])).complete(prompt),(error:any)=>error.code==='invalid_response'&&!String(error).includes('synthetic-secret'));
 }
});

test('credential reflection split across SSE frames never reaches deltas or a completed reply',async()=>{
 const secret='synthetic-secret';
 for(let split=1;split<secret.length;split++){
  const frame=(part:string)=>'data: '+JSON.stringify({choices:[{delta:{content:part},finish_reason:null}]})+'\n\n';
  const body=frame('Safe ')+frame(secret.slice(0,split))+frame(secret.slice(split))+'data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n';
  const parts:string[]=[];
  await assert.rejects(new ModelAdapter(config,secret,queue([sse(body,3)])).complete({...prompt,onDelta:t=>parts.push(t)}),errorCode('invalid_response'));
  assert.equal(parts.join(''),'Safe ','no credential prefix is emitted before detecting the full reflected key');
 }
});

test('a legitimate streamed prefix of a credential is flushed only after clean completion',async()=>{
 const body='data: '+JSON.stringify({choices:[{delta:{content:'A synthetic-'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',parts:string[]=[];
 const result=await new ModelAdapter(config,'synthetic-secret',queue([sse(body)])).complete({...prompt,onDelta:t=>parts.push(t)});
 assert.equal(result.text,'A synthetic-');assert.equal(parts.join(''),result.text);
});

test('successful search and fetch responses refuse reflected credentials in public fields',async()=>{
 for(const field of ['title','summary','snippet','content','site_name']){
  const response=new Response(JSON.stringify({results:[{title:'Safe',url:'https://example.com',...{[field]:'synthetic-secret'}}]}));
  await assert.rejects(new ModelAdapter(config,'synthetic-secret',queue([response])).search('Synthetic query'),errorCode('invalid_response'));
 }
 const response=new Response(JSON.stringify({title:'Safe',content:'Bearer synthetic-secret'}));
 await assert.rejects(new ModelAdapter(config,'synthetic-secret',queue([response])).fetchPage('https://example.com'),errorCode('invalid_response'));
});

test('legacy capability catalog cannot return a reflected credential',async()=>{
 const response=new Response(JSON.stringify({data:[{id:'synthetic-secret'}]}));
 await assert.rejects(new ModelAdapter(config,'synthetic-secret',queue([response])).models(),errorCode('invalid_response'));
});

test('failed capability preserves only typed HTTP error and elapsed time without provider content',async()=>{
 const f={fetch:async(input:any,init:any)=>String(input).endsWith('/models')?new Response(JSON.stringify({data:[{id:config.model}]})):new Response('sensitive-provider-body-synthetic-secret',{status:400})};
 const result=await new ModelAdapter(config,'synthetic-secret',f).checkCapabilities({includeImage:true,imageDataURL:'data:image/png;base64,iVBORw0KGgo='});
 assert.equal(result.text.status,'failed');assert.equal(result.text.errorCode,'invalid_request');assert.equal(result.text.httpStatus,400);assert.ok(Number.isSafeInteger(result.text.elapsedMs)&&(result.text.elapsedMs??-1)>=0);
 assert.equal(JSON.stringify(result).includes('sensitive-provider-body'),false);assert.equal(JSON.stringify(result).includes('synthetic-secret'),false);
});

test('capability diagnostics refuse arbitrary injected error labels and messages',async()=>{
 const f={fetch:async()=>{throw new ModelAdapterError('synthetic-secret' as any,'sensitive-provider-body-synthetic-secret',999999)}};
 const result=await new ModelAdapter(config,'synthetic-secret',f).checkCapabilities({});
 assert.equal(result.authentication.errorCode,'invalid_response');assert.equal(result.authentication.httpStatus,undefined);assert.equal(/sensitive-provider-body|synthetic-secret/.test(JSON.stringify(result)),false);
});

test('revoked-auth capability branch never reflects an injected error message',async()=>{
 const f={fetch:async(input:any)=>{if(String(input).endsWith('/models'))return new Response(JSON.stringify({data:[{id:config.model}]}));throw new ModelAdapterError('authentication','sensitive-provider-body-synthetic-secret',401)}};
 const result=await new ModelAdapter(config,'synthetic-secret',f).checkCapabilities({includeImage:true});
 assert.equal(/sensitive-provider-body|synthetic-secret/.test(JSON.stringify(result)),false);assert.equal(result.authentication.errorCode,'authentication');assert.equal(result.authentication.httpStatus,401);assert.equal(result.structuredOutput.status,'unverified');
});

test('official compatible connection extracts trustworthy URLs from mixed search formats and refuses redirects', async () => {
  const response = JSON.stringify({ results: [
    { title: 'Private', url: 'http://localhost/internal' },
    { title: 'Private alias', url: 'http://127.1/private' },
    { title: 'Valid JSON', url: 'https://example.com/a#section' },
    { title: 'Malformed', url: '//other.test/hidden' },
    { title: 'Credentialed', url: 'https://user:pass@example.com/secret' },
    { title: 'Other result', link: 'https://example.com/b' },
    '1. [Markdown title](https://en.wikipedia.org/wiki/Thing_(example))\n2. <https://example.com/a#different>\n3. https://example.com/c。'
  ] });
  const f = queue([new Response(response), new Response('1. https://example.com/d\n2. damaged\n3. http://example.com/e'), new Response(null,{status:302,headers:{location:'https://outside.example'}})]);
  const a = new ModelAdapter(config,'synthetic-secret',f);
  const rows=await a.search('public example',4);
  assert.deepEqual(rows.map(r=>r.url),['https://example.com/a','https://example.com/b','https://en.wikipedia.org/wiki/Thing_(example)','https://example.com/c']);
  assert.equal(rows[2].title,'Markdown title');
  assert.deepEqual((await a.search('public example')).map(r=>r.url),['https://example.com/d','http://example.com/e']);
  await assert.rejects(a.search('public example'), (error:unknown)=>error instanceof ModelAdapterError&&error.code==='redirect_refused');
  assert.ok(f.calls.every(call=>call.url==='https://api.deepseek.com/v1/tools/search'));
});
