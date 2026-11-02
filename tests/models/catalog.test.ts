import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelAdapter, ModelAdapterError } from '../../packages/models/src/index.ts';
import type { ModelConnection } from '../../packages/models/src/index.ts';

const connection: ModelConnection = {
  id: 'catalog-test', name: 'Catalog test', provider: 'openai-compatible', protocol: 'openai',
  baseURL: 'https://models.example/openai/v1/', model: 'synthetic-chat',
  credentialOrigin: 'https://models.example', timeoutMs: 1000, maxOutputTokens: 128
};
function queue(responses: Response[]) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetcher = async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const response = responses.shift();
    if (!response) throw new Error('Unexpected request');
    return response;
  };
  return { calls, fetch: fetcher as typeof fetch };
}
const code = (value: string) => (error: unknown) => error instanceof ModelAdapterError && error.code === value;

test('model catalog uses the configured HTTPS origin and only returns bounded searchable descriptors', async () => {
  const fake = queue([new Response(JSON.stringify({ object: 'list', data: [
    { id: 'gpt-synthetic-2', name: 'Synthetic GPT 2', owned_by: 'test', input_modalities: ['text', 'unknown'], output_modalities: ['text', 7, 'unknown-capability'] },
    { id: 'gpt-synthetic-1', name: 'Synthetic GPT 1' },
    { id: 'gpt-synthetic-2', name: 'Duplicate ignored' },
    { id: 'invalid\nmodel', name: 'Invalid ID' },
    { name: 'Missing ID' }
  ] }))]);
  const models = await new ModelAdapter(connection, 'synthetic-secret', { fetch: fake.fetch }).listModels();
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].url, 'https://models.example/openai/v1/models');
  assert.equal(fake.calls[0].init.method, 'GET');
  assert.equal(fake.calls[0].init.redirect, 'manual');
  assert.equal(new Headers(fake.calls[0].init.headers).get('authorization'), 'Bearer synthetic-secret');
  assert.deepEqual(models, [
    { id: 'gpt-synthetic-2', name: 'Synthetic GPT 2', input_modalities: ['text'], output_modalities: ['text'] },
    { id: 'gpt-synthetic-1', name: 'Synthetic GPT 1' }
  ]);
  assert.equal(JSON.stringify(models).includes('synthetic-secret'), false);
});

test('catalog errors never reflect the API key, provider body, or raw transport error', async () => {
  const fake = queue([new Response(JSON.stringify({ error: { message: 'synthetic-secret internal account details' } }), { status: 401 })]);
  await assert.rejects(new ModelAdapter(connection, 'synthetic-secret', { fetch: fake.fetch }).listModels(), error => {
    assert.ok(code('authentication')(error));
    assert.equal(JSON.stringify(error).includes('synthetic-secret'), false);
    assert.equal(String(error).includes('internal account details'), false);
    return true;
  });
  assert.equal(fake.calls.length, 1);
});

test('catalog discovery rejects redirects and malformed/oversized catalogs rather than publishing partial results', async () => {
  const redirected = queue([new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/models' } })]);
  await assert.rejects(new ModelAdapter(connection, 'synthetic-secret', { fetch: redirected.fetch }).listModels(), code('redirect_refused'));
  const malformed = queue([new Response(JSON.stringify({ object: 'list', data: { id: 'not-an-array' } }))]);
  await assert.rejects(new ModelAdapter(connection, 'synthetic-secret', { fetch: malformed.fetch }).listModels(), code('invalid_response'));
  const empty = queue([new Response(JSON.stringify({ object: 'list', data: [] }))]);
  await assert.rejects(new ModelAdapter(connection, 'synthetic-secret', { fetch: empty.fetch }).listModels(), code('invalid_response'));
  const oversized = queue([new Response(JSON.stringify({ object: 'list', data: Array.from({ length: 5001 }, (_, i) => ({ id: `model-${i}` })) }))]);
  await assert.rejects(new ModelAdapter(connection, 'synthetic-secret', { fetch: oversized.fetch }).listModels(), code('invalid_response'));
});

test('catalog discovery honors cancellation and credential-origin validation before networking', async () => {
  const fake = queue([]);
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(new ModelAdapter(connection, 'synthetic-secret', { fetch: fake.fetch }).listModels(cancelled.signal), code('cancelled'));
  assert.throws(() => new ModelAdapter({ ...connection, credentialOrigin: 'https://other.example' }, 'synthetic-secret', { fetch: fake.fetch }), code('invalid_configuration'));
  assert.equal(fake.calls.length, 0);
});
