import { lookup as dnsLookup } from 'node:dns/promises';
import { Agent as HttpAgent, request as httpRequest } from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { parseHTML } from 'linkedom';
import type { Capability, CapabilityReport, ChatMessage, CompleteRequest, FetchedPage, ModelCatalog, ModelConnection, ModelDescriptor, ModelErrorCode, ModelReply, ModelUsage, SearchResult } from './types.ts';

const MAX_BODY_BYTES = 16 * 1024 * 1024;
const MAX_PUBLIC_BODY_BYTES = 4 * 1024 * 1024;
type PublicLookup = (hostname: string, options: { all: true }) => Promise<Array<{ address: string; family: number }>>;
const diagnosticCodes=new Set(['invalid_configuration','invalid_request','authentication','insufficient_balance','forbidden','not_found','rate_limit','service_unavailable','http_error','network','timeout','cancelled','redirect_refused','invalid_response','incomplete_stream','unsupported']);
const transientStatuses = new Set([408, 429, 500, 502, 503, 504]);
/** Safe errors never retain a provider body, Request, headers, secret, or raw cause. */
export class ModelAdapterError extends Error {
  readonly code: ModelErrorCode;
  readonly status?: number;
  readonly retryable: boolean;
  constructor(code: ModelErrorCode, message: string, status?: number, retryable = false) {
    super(message); this.name = 'ModelAdapterError'; this.code = code; this.status = status; this.retryable = retryable;
  }
}
function invalidConfiguration(): never { throw new ModelAdapterError('invalid_configuration', 'Invalid model connection or credential origin binding.'); }
function invalidRequest(message = 'The model request is invalid.'): never { throw new ModelAdapterError('invalid_request', message); }
function invalidResponse(): never { throw new ModelAdapterError('invalid_response', 'The provider returned an empty, malformed, or invalid response.'); }
function object(value: unknown): Record<string, any> | undefined { return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : undefined; }
function string(value: unknown, fallback = ''): string { return typeof value === 'string' ? value : fallback; }
function usage(value: unknown): ModelUsage | undefined {
  const item = object(value);
  return item && Number.isSafeInteger(item.prompt_tokens) && item.prompt_tokens >= 0 && Number.isSafeInteger(item.completion_tokens) && item.completion_tokens >= 0 ? { promptTokens: item.prompt_tokens, completionTokens: item.completion_tokens } : undefined;
}
function publicURL(value: string): string | undefined {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.hostname ? url.href : undefined; } catch { return undefined; }
}
function ipv6Words(value: string): number[] | undefined {
  const [left, right, extra] = value.split('::'); if (extra !== undefined) return undefined;
  const convert = (part: string) => {
    if (part.split('.').length !== 4 || isIP(part) !== 4) return part ? part.split(':').filter(Boolean).map(group => /^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : NaN) : [];
    const [a, b, c, d] = part.split('.').map(Number); return [(a << 8) | b, (c << 8) | d];
  };
  const before = convert(left ?? ''), after = convert(right ?? '');
  if (before.length + after.length > 8 || [...before, ...after].some(word => !Number.isInteger(word))) return undefined;
  return right === undefined ? before : [...before, ...Array(8 - before.length - after.length).fill(0), ...after];
}
function publicAddress(value: string): boolean {
  const host = value.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, ''); const ip = isIP(host);
  if (!ip) return host.includes('.') && host !== 'localhost' && !/\.(localhost|local|internal)$/.test(host);
  if (ip === 4) {
    const [a, b, c] = host.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || b === 88 && c === 99)) || (a === 198 && (b >= 18 && b <= 19 || b === 51 && c === 100)) || (a === 203 && b === 0 && c === 113) || (a === 100 && b >= 64 && b <= 127));
  }
  const words = ipv6Words(host); if (!words || words.length !== 8 || words[0] < 0x2000 || words[0] > 0x3fff) return false;
  return !(words[0] === 0x2001 && (words[1] === 0 || words[1] === 2 || words[1] >= 0x10 && words[1] <= 0x2f || words[1] === 0xdb8) || words[0] === 0x2002 || words[0] === 0x3fff && words[1] <= 0x0fff);
}
type PublicAddress = { address: string; family: number };
function fakeAddress(value: string): boolean { const [a, b] = value.split('.').map(Number); return a === 198 && b >= 18 && b <= 19; }
function dnsName(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value || value.length > 253 || /[\u0000-\u0020]/.test(value)) return undefined;
  const name = value.toLowerCase().replace(/\.$/, ''); return name && !name.includes('..') ? name : undefined;
}
export function publicDNSAnswers(value: unknown, hostname: string, type: 'A' | 'AAAA'): PublicAddress[] {
  const payload = object(value), origin = dnsName(hostname);
  if (!payload || payload.Status !== 0 || !origin || !Array.isArray(payload.Answer)) return [];
  const rows = payload.Answer.filter(row => row && typeof row === 'object') as Array<Record<string, unknown>>;
  const names = new Set([origin]);
  for (let pass = 0; pass < rows.length && names.size <= 64; pass++) {
    let changed = false;
    for (const row of rows) {
      const name = dnsName(row.name), target = dnsName(row.data);
      if (row.type === 5 && name && target && names.has(name) && !names.has(target)) { names.add(target); changed = true; }
    }
    if (!changed) break;
  }
  return rows.flatMap(row => {
    const name = dnsName(row.name), address = typeof row.data === 'string' ? row.data : '';
    return row.type === (type === 'A' ? 1 : 28) && name && names.has(name) && isIP(address) === (type === 'A' ? 4 : 6)
      ? [{ address, family: type === 'A' ? 4 : 6 }] : [];
  });
}
async function publicDNS(hostname: string, signal?: AbortSignal): Promise<PublicAddress[]> {
  const query = (type: 'A' | 'AAAA') => new Promise<PublicAddress[]>((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    let settled = false;
    const cleanup = () => signal?.removeEventListener('abort', abort);
    const finish = (error?: Error, addresses?: PublicAddress[]) => {
      if (settled) return; settled = true; cleanup();
      if (error) reject(error); else resolve(addresses ?? []);
    };
    const abort = () => req.destroy(signal?.reason ?? new ModelAdapterError('cancelled', 'Public DNS resolution was cancelled.'));
    const req = httpsRequest({ hostname: '1.1.1.1', port: 443, path: '/dns-query?name=' + encodeURIComponent(hostname) + '&type=' + type, method: 'GET', servername: 'cloudflare-dns.com', agent: false, rejectUnauthorized: true, headers: { Accept: 'application/dns-json', Host: 'cloudflare-dns.com' } }, response => {
      if (response.statusCode !== 200) { response.resume(); finish(new ModelAdapterError('network', 'Public DNS resolution failed.')); return; }
      let size = 0; const chunks: Buffer[] = [];
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 65536) { req.destroy(new ModelAdapterError('network', 'Public DNS response exceeded its limit.')); return; }
        chunks.push(chunk);
      });
      response.once('error', error => finish(signal?.aborted ? signal.reason as Error : error));
      response.once('end', () => {
        try {
          const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          finish(undefined, publicDNSAnswers(payload, hostname, type));
        } catch { finish(new ModelAdapterError('network', 'Public DNS returned an invalid response.')); }
      });
    });
    req.once('error', error => finish(signal?.aborted ? signal.reason as Error : error));
    req.setTimeout(10000, () => req.destroy(new ModelAdapterError('timeout', 'Public DNS resolution timed out.')));
    signal?.addEventListener('abort', abort, { once: true }); req.end();
  });
  const ipv4 = await query('A'); return ipv4.length ? ipv4 : query('AAAA');
}
export function pinnedPublicFetch(url: string, addresses: PublicAddress[], signal: AbortSignal): Promise<Response> {
  const target = new URL(url), secure = target.protocol === 'https:';
  const request = secure ? httpsRequest : httpRequest, Agent = secure ? HttpsAgent : HttpAgent;
  const lookup = (_hostname: string, options: { all?: boolean }, callback: (...args: any[]) => void) => options.all
    ? callback(null, [{ address: addresses[0].address, family: addresses[0].family }])
    : callback(null, addresses[0].address, addresses[0].family);
  const agent = new Agent({ lookup, keepAlive: false });
  return new Promise((resolve, reject) => {
    const pending = request(target, {
      method: 'GET', signal, agent,
      headers: { Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9', 'Accept-Encoding': 'identity', 'User-Agent': 'Maviso/0.1 public research' },
      ...(secure ? { servername: target.hostname.replace(/^\[|\]$/g, '') } : {})
    }, response => {
      try {
        const status = response.statusCode;
        if (status === undefined || status < 200 || status > 599) {
          response.resume(); pending.destroy();
          reject(new ModelAdapterError('invalid_response', 'The public server returned an unsupported HTTP status.')); return;
        }
        const headers = new Headers(); for (const [name, value] of Object.entries(response.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
        const body = [204, 205, 304].includes(status) ? null : Readable.toWeb(response) as unknown as BodyInit;
        const result = new Response(body, { status, statusText: response.statusMessage, headers });
        Object.defineProperty(result, 'url', { value: url }); resolve(result);
      } catch {
        response.resume(); pending.destroy();
        reject(new ModelAdapterError('invalid_response', 'The public server returned an invalid HTTP response.'));
      }
    });
    pending.once('error', reject); pending.once('close', () => agent.destroy()); pending.end();
  });
}
/** Rejects local and special-use targets before any public connection is made. */
export function researchURL(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 8192 || !/^https?:\/\/[^/\\\s]/i.test(value) || /[\\\s\u0000-\u001f]/.test(value)) return undefined;
  try {
    const url = new URL(value); const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !host || host === 'localhost' || /\.(localhost|local|internal)$/.test(host)) return undefined;
    if (!publicAddress(host)) return undefined;
    url.hash = ''; return url.href;
  } catch { return undefined; }
}
function searchResults(value: unknown, count: number): SearchResult[] {
  const results = new Map<string, SearchResult>();
  function add(rawURL: string, item?: Record<string, unknown>, label = '') {
    const url = researchURL(rawURL);
    if (results.size >= count || !url || results.has(url)) return;
    results.set(url, {
      title: string(item?.title, label), url, snippet: string(item?.snippet),
      summary: string(item?.summary), content: string(item?.content),
      ...(typeof item?.site_name === 'string' ? { siteName: item.site_name } : {}),
      ...(typeof item?.date === 'string' ? { publishedAt: item.date } : {}),
      ...(typeof item?.rerank_score === 'number' ? { score: item.rerank_score } : {})
    });
  }
  function visit(item: unknown, depth = 0) {
    if (results.size >= count || depth > 10) return;
    if (Array.isArray(item)) {
      for (const child of item) visit(child, depth + 1);
    } else if (typeof item === 'string') {
      try { if (/^\s*[\[{"]/.test(item)) return visit(JSON.parse(item), depth + 1); } catch {}
      for (const match of item.matchAll(/(?<![\w/:=])(?:\[([^\]\r\n]{1,500})\]\(<?)?(https?:\/\/[^\s<>"'，。；！？、]+)/gi)) {
        let url = match[2].replace(/[.!,;:\]}]+$/, '');
        let parentheses = 0;
        for (const character of url) parentheses += character === '(' ? 1 : character === ')' ? -1 : 0;
        while (parentheses < 0 && url.endsWith(')')) { url = url.slice(0, -1); parentheses++; }
        add(url, undefined, match[1]);
        if (results.size >= count) break;
      }
    } else {
      const row = object(item);
      if (!row) return;
      const url = row.url ?? row.link ?? row.href;
      if (typeof url === 'string') add(url.trim(), row);
      for (const key of ['results', 'items', 'links', 'sources', 'data', 'text']) if (key in row) visit(row[key], depth + 1);
    }
  }
  visit(value);
  return [...results.values()];
}
function publicText(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, limit) : '';
}
function bingResultURL(value: string): string | undefined {
  try {
    const link = new URL(value);
    if (link.hostname === 'www.bing.com' && link.pathname === '/ck/a') {
      const encoded = link.searchParams.get('u');
      if (!encoded?.startsWith('a1')) return undefined;
      const decoded = Buffer.from(encoded.slice(2), 'base64url').toString('utf8');
      return /^https?:\/\//i.test(decoded) ? decoded : undefined;
    }
    return link.href;
  } catch { return undefined; }
}
function publicSearchResults(html: string, count: number): SearchResult[] {
  const { document } = parseHTML(html); const results: SearchResult[] = []; const seen = new Set<string>();
  for (const row of document.querySelectorAll('li.b_algo')) {
    if (results.length >= count) break;
    const url = researchURL(bingResultURL(row.querySelector('h2 a')?.getAttribute('href') ?? ''));
    if (!url || seen.has(url)) continue;
    seen.add(url);
    results.push({ title: publicText(row.querySelector('h2 a')?.textContent, 500) || new URL(url).hostname, url, snippet: publicText(row.querySelector('.b_caption p')?.textContent, 2000), summary: '', content: '', siteName: new URL(url).hostname });
  }
  if (!results.length) invalidResponse();
  return results;
}
function publicPage(html: string, url: string): FetchedPage {
  const { document } = parseHTML(html);
  document.querySelectorAll('script,style,noscript,template,svg,nav,header,footer,aside,form').forEach(node => node.remove());
  document.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,div,section,article,blockquote,tr,br').forEach(node => node.append(document.createTextNode(' ')));
  const title = publicText(document.querySelector('title')?.textContent, 500);
  const content = publicText((document.querySelector('article') ?? document.querySelector('main') ?? document.body)?.textContent, 300_000);
  if (!content) invalidResponse();
  return { url, title, content };
}
function normalizeConnection(value: ModelConnection): ModelConnection {
  if (!value || value.protocol !== 'openai' || !['deepseek', 'openai-compatible'].includes(value.provider)) invalidConfiguration();
  let url: URL, binding: URL;
  try { url = new URL(value.baseURL); binding = new URL(value.credentialOrigin); } catch { invalidConfiguration(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || binding.protocol !== 'https:' || binding.username || binding.password || binding.search || binding.hash || binding.pathname !== '/' || url.origin !== binding.origin) invalidConfiguration();
  const path = url.pathname.replace(/\/+$/, '');
  if (value.provider === 'deepseek' && (url.origin !== 'https://api.deepseek.com' || !['', '/v1'].includes(path))) invalidConfiguration();
  if (!Number.isSafeInteger(value.timeoutMs) || value.timeoutMs < 1 || value.timeoutMs > 300_000 || !Number.isSafeInteger(value.maxOutputTokens) || value.maxOutputTokens < 1 || value.maxOutputTokens > 32_768) invalidConfiguration();
  if (!string(value.model).trim() || value.model.length > 256 || /[\r\n]/.test(value.model) || (value.temperature !== undefined && (!Number.isFinite(value.temperature) || value.temperature < 0 || value.temperature > 2)) || (value.thinking !== undefined && !['disabled', 'enabled'].includes(value.thinking))) invalidConfiguration();
  return Object.freeze({ id: string(value.id), name: string(value.name), provider: value.provider, protocol: 'openai', baseURL: url.origin + path, model: value.model.trim(), credentialOrigin: binding.origin, timeoutMs: value.timeoutMs, maxOutputTokens: value.maxOutputTokens, ...(value.temperature === undefined ? {} : { temperature: value.temperature }), ...(value.thinking === undefined ? {} : { thinking: value.thinking }) });
}
function validateMessages(messages: ChatMessage[]): ChatMessage[] {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 200) invalidRequest();
  return messages.map(message => {
    if (!message || !['user', 'assistant', 'system'].includes(message.role)) invalidRequest();
    if (typeof message.content === 'string') return { role: message.role, content: message.content };
    if (!Array.isArray(message.content) || message.content.length < 1 || message.content.length > 100) invalidRequest();
    return { role: message.role, content: message.content.map(part => {
      if (part?.type === 'text' && typeof part.text === 'string') return { type: 'text' as const, text: part.text };
      if (part?.type === 'image_url' && message.role === 'user' && typeof part.image_url?.url === 'string') {
        const src = part.image_url.url;
        if (!/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(src) && !publicURL(src)) invalidRequest('Image input must be a supported image data URL or public HTTP(S) URL.');
        return { type: 'image_url' as const, image_url: { url: src } };
      }
      return invalidRequest('Images are supported only in user messages.');
    }) };
  });
}
function safeHTTPError(status: number): ModelAdapterError {
  const entry: Partial<Record<number, [ModelErrorCode, string]>> = {
    400: ['invalid_request', 'The provider rejected the request parameters.'], 401: ['authentication', 'Authentication failed. Check the selected connection.'], 402: ['insufficient_balance', 'The provider reports insufficient balance. No automatic retry was made.'], 403: ['forbidden', 'The provider rejected this request under its access policy.'], 404: ['not_found', 'The model or requested resource was not found.'], 408: ['timeout', 'The provider timed out reading the request.'], 429: ['rate_limit', 'The provider rate limit was reached. Try again later.']
  };
  const [code, message] = entry[status] ?? (status >= 500 ? ['service_unavailable', 'The provider is temporarily unavailable.'] : ['http_error', 'The provider rejected the request.']);
  return new ModelAdapterError(code, message, status, transientStatuses.has(status));
}
function aborted(signal: AbortSignal): void { if (signal.aborted) throw signal.reason; }
function awaitSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => { cleanup(); reject(signal.reason); };
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    promise.then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
    if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
  });
}
async function delay(ms: number, signal: AbortSignal): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await awaitSignal(new Promise<void>(resolve => { timer = setTimeout(resolve, ms); }), signal); } finally { clearTimeout(timer); }
}
async function readText(response: Response, signal: AbortSignal, limit = MAX_BODY_BYTES): Promise<string> {
  if (!response.body) invalidResponse();
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let length = 0;
  try {
    while (true) {
      aborted(signal); const { value, done } = await awaitSignal(reader.read(), signal); if (done) break;
      length += value.byteLength; if (length > limit) invalidResponse(); chunks.push(value);
    }
    const bytes = new Uint8Array(length); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return invalidResponse(); }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

async function readJSON(response: Response, signal: AbortSignal): Promise<any> {
  const body = await readText(response, signal);
  try { return JSON.parse(body); } catch { return invalidResponse(); }
}

/** Worker/native-only adapter. Create one per job; do not pass this object to a renderer. */
export class ModelAdapter {
  #connection: ModelConnection;
  #secret: string;
  #fetch: typeof fetch;
  #publicFetch?: typeof fetch;
  #lookup: PublicLookup;
  #secureResolve?: PublicLookup;
  constructor(connection: ModelConnection, ephemeralSecret: string, options: { fetch?: typeof fetch; publicFetch?: typeof fetch; lookup?: PublicLookup; secureResolve?: PublicLookup } = {}) {
    this.#connection = normalizeConnection(connection);
    if (typeof ephemeralSecret !== 'string' || !ephemeralSecret.trim() || /[\r\n]/.test(ephemeralSecret) || ephemeralSecret.length > 8192) invalidConfiguration();
    this.#secret = ephemeralSecret.trim(); this.#fetch = options.fetch ?? globalThis.fetch; this.#publicFetch = options.publicFetch; this.#lookup = options.lookup ?? ((hostname, options) => dnsLookup(hostname, options)); this.#secureResolve = options.secureResolve;
  }
  async #request<T>(path: string, payload: unknown | undefined, externalSignal: AbortSignal | undefined, consume: (response: Response, signal: AbortSignal) => Promise<T>, standalone = false): Promise<T> {
    const controller = new AbortController();
    const cancel = () => controller.abort(new ModelAdapterError('cancelled', 'The request was cancelled. Partial output was not marked complete.'));
    if (externalSignal?.aborted) cancel(); else externalSignal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => controller.abort(new ModelAdapterError('timeout', 'The model request timed out.')), this.#connection.timeoutMs);
    const signal = controller.signal;
    try {
      aborted(signal);
      const url = (standalone ? 'https://api.deepseek.com' : this.#connection.baseURL) + path;
      if (new URL(url).origin !== this.#connection.credentialOrigin) invalidConfiguration();
      const body = payload === undefined ? undefined : JSON.stringify(payload);
      if (body && new TextEncoder().encode(body).length > MAX_BODY_BYTES) invalidRequest('The model request exceeds the local size limit.');
      for (let attempt = 0; attempt < 2; attempt++) {
        aborted(signal);
        const response = await awaitSignal(this.#fetch(url, { method: payload === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${this.#secret}`, 'Content-Type': 'application/json' }, body, redirect: 'manual', signal }), signal);
        if (response.redirected || (response.url && response.url !== url) || (response.status >= 300 && response.status < 400)) { await response.body?.cancel(); throw new ModelAdapterError('redirect_refused', 'Authenticated redirects are not allowed.'); }
        if (!response.ok) {
          const error = safeHTTPError(response.status); const retry = response.headers.get('retry-after');
          const retryMs = retry === null ? 250 : /^\d+(\.\d+)?$/.test(retry) ? Number(retry) * 1000 : Math.max(0, Date.parse(retry) - Date.now());
          await response.body?.cancel();
          if (attempt === 0 && error.retryable && Number.isFinite(retryMs) && retryMs <= 10_000) { await delay(retryMs, signal); continue; }
          throw error;
        }
        // No retry after receiving a successful response: prevents duplicate paid output.
        return await consume(response, signal);
      }
      throw new ModelAdapterError('service_unavailable', 'The bounded retry budget was exhausted.');
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      if (error instanceof ModelAdapterError) throw error;
      throw new ModelAdapterError('network', 'The provider connection failed. The request was not automatically repeated.');
    } finally { clearTimeout(timer); externalSignal?.removeEventListener('abort', cancel); }
  }
  #payload(request: CompleteRequest, maxTokens = this.#connection.maxOutputTokens): Record<string, unknown> {
    let messages = validateMessages(request.messages);
    if (request.json && !messages.some(m => JSON.stringify(m.content).toLowerCase().includes('json'))) messages = [{ role: 'system', content: 'Return only valid JSON data. Do not use Markdown code fences.' }, ...messages];
    return { model: this.#connection.model, messages, max_tokens: maxTokens, ...(request.json ? { response_format: { type: 'json_object' } } : {}), ...(request.onDelta ? { stream: true, stream_options: { include_usage: true } } : {}), ...(this.#connection.provider === 'deepseek' ? { thinking: { type: this.#connection.thinking ?? 'disabled' } } : {}), ...(this.#connection.temperature === undefined || this.#connection.thinking === 'enabled' ? {} : { temperature: this.#connection.temperature }) };
  }
  async complete(request: CompleteRequest): Promise<ModelReply> { return this.#complete(request); }
  /** Lists only sanitized provider model identifiers. The credential is sent only in the
   * native/worker request header and can never be reflected into catalog metadata. */
  async listModels(signal?: AbortSignal): Promise<ModelDescriptor[]> {
    return this.#request('/models', undefined, signal, async (response, requestSignal) => {
      const value = object(await readJSON(response, requestSignal));
      if (!value || (value.object !== undefined && value.object !== 'list') || !Array.isArray(value.data) || value.data.length === 0 || value.data.length > 5000) invalidResponse();
      const models: ModelDescriptor[] = [], seen = new Set<string>();
      for (const entry of value.data) {
        const item = object(entry), id = string(item?.id).trim();
        if (!item || !id || id.length > 256 || /[\u0000-\u001f\u007f]/.test(id) || id.includes(this.#secret) || seen.has(id)) continue;
        const rawName = string(item.name).trim();
        const name = rawName && rawName.length <= 256 && !/[\u0000-\u001f\u007f]/.test(rawName) && !rawName.includes(this.#secret) ? rawName : undefined;
        const inputModalities = Array.isArray(item.input_modalities) ? item.input_modalities.filter((x: unknown): x is 'text' | 'image' => x === 'text' || x === 'image') : undefined;
        const outputModalities = Array.isArray(item.output_modalities) ? item.output_modalities.filter((x: unknown): x is string => x === 'text' || x === 'image' || x === 'audio' || x === 'video') : undefined;
        seen.add(id);
        models.push({ id, ...(name ? { name } : {}), ...(inputModalities ? { input_modalities: inputModalities } : {}), ...(outputModalities ? { output_modalities: outputModalities } : {}) });
      }
      if (!models.length) invalidResponse();
      return models;
    });
  }
  #rejectCredentialReflection(value: unknown): void {
    const pending: unknown[] = [value];
    while (pending.length) {
      const item = pending.pop();
      if (typeof item === 'string') { if (item.includes(this.#secret)) invalidResponse(); }
      else if (item && typeof item === 'object') for (const [key, child] of Object.entries(item)) pending.push(key, child);
    }
  }
  async #complete(request: CompleteRequest, maxTokens?: number): Promise<ModelReply> {
    const payload = this.#payload(request, maxTokens);
    const reply = await this.#request('/chat/completions', payload, request.signal, async (response, signal) => {
      if (request.onDelta) return this.#stream(response, signal, request.onDelta);
      const value = object(await readJSON(response, signal)); this.#rejectCredentialReflection(value); const choice = object(value?.choices?.[0]); const message = object(choice?.message);
      const text = string(message?.content); if (!text.trim() || !choice) invalidResponse();
      return { text, model: string(value?.model, this.#connection.model), finishReason: string(choice.finish_reason, 'unknown'), ...(usage(value?.usage) ? { usage: usage(value?.usage) } : {}) } as ModelReply;
    });
    if (request.json) { try { const parsed = JSON.parse(reply.text); if (!object(parsed)) invalidResponse(); } catch { invalidResponse(); } }
    return reply;
  }
  async #stream(response: Response, signal: AbortSignal, onDelta: (text: string) => void): Promise<ModelReply> {
    if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) invalidResponse();
    const reader = response.body.getReader(); const decoder = new TextDecoder('utf-8', { fatal: true });
    let buffer = '', text = '', model = this.#connection.model, finishReason = 'unknown', totalBytes = 0, doneMarker = false;
    let receivedUsage: ModelUsage | undefined;
    let withheld = '';
    const emitPart = (part: string) => {
      const candidate = withheld + part; this.#rejectCredentialReflection(candidate);
      let suffix = Math.min(this.#secret.length - 1, candidate.length);
      while (suffix && !this.#secret.startsWith(candidate.slice(-suffix))) suffix--;
      const safe = candidate.slice(0, candidate.length - suffix);
      withheld = suffix ? candidate.slice(-suffix) : '';
      if (safe) onDelta(safe);
    };
    const frame = (raw: string) => {
      const data = raw.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
      if (!data) return; if (data.trim() === '[DONE]') { doneMarker = true; return; }
      let value: Record<string, any> | undefined; try { value = object(JSON.parse(data)); } catch { invalidResponse(); }
      if (!value || value.error) invalidResponse();
      this.#rejectCredentialReflection(value);
      if (typeof value.model === 'string') model = value.model;
      if (usage(value.usage)) receivedUsage = usage(value.usage);
      if (!Array.isArray(value.choices)) invalidResponse();
      for (const item of value.choices) {
        const choice = object(item); if (!choice) invalidResponse();
        const part = choice.delta?.content;
        if (typeof part === 'string' && part) { aborted(signal); text += part; emitPart(part); aborted(signal); }
        if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason;
      }
    };
    try {
      while (!doneMarker) {
        aborted(signal); const { value, done } = await awaitSignal(reader.read(), signal); if (done) { buffer += decoder.decode(); break; }
        totalBytes += value.byteLength; if (totalBytes > MAX_BODY_BYTES) invalidResponse(); buffer += decoder.decode(value, { stream: true });
        let match: RegExpExecArray | null;
        while ((match = /\r?\n\r?\n/.exec(buffer))) { const raw = buffer.slice(0, match.index); buffer = buffer.slice(match.index + match[0].length); frame(raw); if (doneMarker) break; }
      }
      aborted(signal);
      if (!doneMarker) throw new ModelAdapterError('incomplete_stream', 'The stream ended before completion. Partial output was not marked complete.');
      if (!text.trim()) invalidResponse();
      if (withheld) { onDelta(withheld); aborted(signal); }
      return { text, model, finishReason, ...(receivedUsage ? { usage: receivedUsage } : {}) };
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  }
  async models(signal?: AbortSignal): Promise<ModelCatalog> {
    return this.#request('/models', undefined, signal, async (response, internalSignal) => {
      const raw = object(await readJSON(response, internalSignal)); this.#rejectCredentialReflection(raw); if (!Array.isArray(raw?.data)) invalidResponse();
      const data: ModelDescriptor[] = raw.data.flatMap((item: unknown) => {
        const value = object(item); if (!value || typeof value.id !== 'string') return [];
        return [{ id: value.id, ...(typeof value.name === 'string' ? { name: value.name } : {}), ...(Array.isArray(value.input_modalities) ? { input_modalities: value.input_modalities.filter((x: unknown) => x === 'text' || x === 'image') } : {}), ...(Array.isArray(value.output_modalities) ? { output_modalities: value.output_modalities.filter((x: unknown) => typeof x === 'string') } : {}), ...(Number.isSafeInteger(value.context_window) ? { context_window: value.context_window } : {}), ...(Number.isSafeInteger(value.max_output_tokens) ? { max_output_tokens: value.max_output_tokens } : {}) }];
      });
      return { object: 'list', data };
    });
  }
  async #publicRequest<T>(value: string, externalSignal: AbortSignal | undefined, consume: (response: Response, signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController(); const signal = controller.signal;
    const cancel = () => controller.abort(externalSignal?.reason ?? new ModelAdapterError('cancelled', 'The request was cancelled.'));
    if (externalSignal?.aborted) cancel(); else externalSignal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => controller.abort(new ModelAdapterError('timeout', 'The public webpage request timed out.')), Math.min(this.#connection.timeoutMs, 30_000));
    try {
      for (let redirects = 0; redirects <= 4; redirects++) {
        aborted(signal); const url = researchURL(value); if (!url) throw new ModelAdapterError('redirect_refused', 'Only public HTTP(S) webpage redirects are allowed.');
        const target = new URL(url); const host = target.hostname.replace(/^\[|\]$/g, '');
        let addresses: PublicAddress[];
        if (isIP(host)) addresses = [{ address: host, family: isIP(host) }];
        else {
          try { addresses = await awaitSignal(this.#lookup(host, { all: true }), signal); } catch (error) { if (signal.aborted) throw signal.reason; throw new ModelAdapterError('network', 'The public webpage host could not be resolved.'); }
          // TUN proxies can synthesize this range; only those answers trigger independently pinned public DNS.
          if (Array.isArray(addresses) && addresses.length && addresses.every(entry => entry && isIP(entry.address) === 4 && fakeAddress(entry.address))) {
            try { addresses = await awaitSignal(this.#secureResolve ? this.#secureResolve(host, { all: true }) : publicDNS(host, signal), signal); }
            catch (error) { if (signal.aborted) throw signal.reason; throw new ModelAdapterError('network', 'The public webpage host could not be independently resolved.'); }
          }
          if (!Array.isArray(addresses) || !addresses.length || addresses.length > 64 || addresses.some(entry => !entry || isIP(entry.address) !== entry.family || !publicAddress(entry.address))) throw new ModelAdapterError('redirect_refused', 'The webpage resolves to a non-public network address.');
        }
        const response = await awaitSignal(this.#publicFetch ? this.#publicFetch(url, { method: 'GET', headers: { Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9', 'User-Agent': 'Maviso/0.1 public research' }, redirect: 'manual', signal }) : pinnedPublicFetch(url, addresses, signal), signal);
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location'); await response.body?.cancel();
          if (!location || redirects === 4) throw new ModelAdapterError('redirect_refused', 'The public webpage redirect is missing or exceeds the bounded redirect limit.');
          value = new URL(location, url).href; continue;
        }
        if (response.redirected || (response.url && response.url !== url)) { await response.body?.cancel(); throw new ModelAdapterError('redirect_refused', 'The public webpage request followed an unverified redirect.'); }
        if (!response.ok) { const error = safeHTTPError(response.status); await response.body?.cancel(); throw error; }
        return await consume(response, signal);
      }
      throw new ModelAdapterError('redirect_refused', 'The public webpage redirect limit was exceeded.');
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      if (error instanceof ModelAdapterError) throw error;
      throw new ModelAdapterError('network', 'The public webpage connection failed.');
    } finally { clearTimeout(timer); externalSignal?.removeEventListener('abort', cancel); }
  }
  async search(query: string, count = 5, signal?: AbortSignal): Promise<SearchResult[]> {
    if (typeof query !== 'string' || !query.trim() || [...query].length > 128 || !Number.isSafeInteger(count) || count < 1 || count > 50) invalidRequest('Search requires a 1–128 character query and 1–50 results.');
    if (this.#connection.provider !== 'deepseek' || this.#connection.credentialOrigin !== 'https://api.deepseek.com') {
      const url = new URL('https://www.bing.com/search'); url.searchParams.set('q', query.trim()); url.searchParams.set('count', String(Math.min(count, 10)));
      return this.#publicRequest(url.href, signal, async (response, internalSignal) => {
        if (!response.headers.get('content-type')?.toLowerCase().includes('text/html')) { await response.body?.cancel(); invalidResponse(); }
        const html = await readText(response, internalSignal, MAX_PUBLIC_BODY_BYTES); this.#rejectCredentialReflection(html);
        return publicSearchResults(html, count);
      });
    }
    return this.#request('/v1/tools/search', { query, count, need_content: false }, signal, async (response, internalSignal) => {
      const body = await readText(response, internalSignal);
      let raw: unknown = body;
      try { raw = JSON.parse(body); } catch {}
      this.#rejectCredentialReflection(raw);
      return searchResults(raw, count);
    }, true);
  }
  async fetchPage(url: string, signal?: AbortSignal): Promise<FetchedPage> {
    if (typeof url !== 'string' || url.length > 8192 || !researchURL(url)) invalidRequest('Page fetch requires a public HTTP(S) URL without credentials.');
    if (this.#connection.provider !== 'deepseek' || this.#connection.credentialOrigin !== 'https://api.deepseek.com') {
      return this.#publicRequest(url, signal, async (response, internalSignal) => {
        const type = response.headers.get('content-type')?.toLowerCase() ?? '';
        if (!['text/html', 'application/xhtml+xml', 'text/plain'].some(value => type.includes(value))) { await response.body?.cancel(); invalidResponse(); }
        const body = await readText(response, internalSignal, MAX_PUBLIC_BODY_BYTES); this.#rejectCredentialReflection(body);
        if (type.includes('text/plain')) { const content = publicText(body, 300_000); if (!content) invalidResponse(); return { url, title: new URL(url).hostname, content }; }
        return publicPage(body, url);
      });
    }
    return this.#request('/v1/tools/fetch', { url }, signal, async (response, internalSignal) => {
      const raw = object(await readJSON(response, internalSignal)); this.#rejectCredentialReflection(raw); if (typeof raw?.content !== 'string' || !raw.content.trim()) invalidResponse();
      return { url, title: string(raw.title), content: raw.content };
    }, true);
  }
  async checkCapabilities(options: { signal?: AbortSignal; includeImage?: boolean; imageDataURL?: string } = {}): Promise<CapabilityReport> {
    const unverified = (): Capability => ({ status: 'unverified' });
    const report: CapabilityReport = { model: this.#connection.model, checkedAt: new Date().toISOString(), authentication: unverified(), text: unverified(), image: unverified(), structuredOutput: unverified() };
    const safeFailure=(error:unknown,started:number):Capability=>({status:'failed',detail:'Capability request failed.',errorCode:error instanceof ModelAdapterError&&diagnosticCodes.has(error.code)?error.code:'invalid_response',...(error instanceof ModelAdapterError&&Number.isSafeInteger(error.status)&&error.status!>=100&&error.status!<=599?{httpStatus:error.status}:{}),elapsedMs:Math.max(0,Math.round(performance.now()-started))});
    let catalog: ModelCatalog;const authenticationStarted=performance.now();
    try { catalog = await this.models(options.signal); report.authentication = { status: 'verified', detail: 'Authenticated model catalog request succeeded.',elapsedMs:Math.max(0,Math.round(performance.now()-authenticationStarted)) }; }
    catch (error) { if (error instanceof ModelAdapterError && error.code === 'cancelled') throw error; report.authentication = safeFailure(error,authenticationStarted); return report; }
    const model = catalog.data.find(m => m.id === this.#connection.model);
    if (model?.input_modalities && !model.input_modalities.includes('image')) report.image = { status: 'unsupported', detail: 'Model catalog declares no image input.' };
    let terminalFailure = false;
    const check = async (key: 'text' | 'structuredOutput' | 'image', request: CompleteRequest, verify: (reply: ModelReply) => boolean) => {
      const started=performance.now();
      try { const reply = await this.#complete({ ...request, signal: options.signal }, Math.min(this.#connection.maxOutputTokens, 96)); report[key] = verify(reply) ? { status: 'verified', detail: 'A real bounded capability request succeeded.',elapsedMs:Math.max(0,Math.round(performance.now()-started)) } : { status: 'failed', detail: 'The returned value did not match the capability check.',errorCode:'invalid_response',elapsedMs:Math.max(0,Math.round(performance.now()-started)) }; }
      catch (error) {
        if (error instanceof ModelAdapterError && error.code === 'cancelled') throw error;
        report[key] = safeFailure(error,started);
        if (error instanceof ModelAdapterError && ['authentication', 'insufficient_balance'].includes(error.code)) {
          terminalFailure = true;
          if (error.code === 'authentication') report.authentication = safeFailure(error,started);
        }
      }
    };
    await check('text', { messages: [{ role: 'user', content: 'Return exactly MAVISO_CAPABILITY_OK and nothing else.' }] }, r => r.text.trim() === 'MAVISO_CAPABILITY_OK');
    if (terminalFailure) return report;
    await check('structuredOutput', { messages: [{ role: 'user', content: 'Return exactly this JSON object: {"ok":true}. The value of ok MUST be the JSON boolean literal true, not the number 1 or a string. No other keys or text.' }], json: true }, r => JSON.parse(r.text).ok === true);
    if (terminalFailure) return report;
    if (options.includeImage && options.imageDataURL && report.image.status !== 'unsupported') await check('image', { messages: [{ role: 'user', content: [{ type: 'text', text: 'Describe the visible image in one short sentence.' }, { type: 'image_url', image_url: { url: options.imageDataURL } }] }] }, r => Boolean(r.text.trim()));
    else if (report.image.status === 'unverified') report.image.detail = 'Image input requires an explicit real image check; catalog support alone is not verification.';
    return report;
  }
}
