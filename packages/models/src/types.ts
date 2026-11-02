/** Public model configuration. Secrets must never be added to this serializable type. */
export interface ModelConnection {
  id: string; name: string; provider: 'deepseek' | 'openai-compatible'; protocol: 'openai';
  baseURL: string; model: string; credentialOrigin: string;
  timeoutMs: number; maxOutputTokens: number; temperature?: number;
  thinking?: 'disabled' | 'enabled';
}
export type ChatContent = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string | ChatContent[] }
export interface CompleteRequest { messages: ChatMessage[]; signal?: AbortSignal; json?: boolean; onDelta?: (text: string) => void }
export interface ModelUsage { promptTokens: number; completionTokens: number }
export interface ModelReply { text: string; model: string; usage?: ModelUsage; finishReason: string }
export type CapabilityStatus = 'verified' | 'unsupported' | 'failed' | 'unverified';
export interface Capability { status: CapabilityStatus; detail?: string; errorCode?: ModelErrorCode; httpStatus?: number; elapsedMs?: number }
export interface CapabilityReport {
  model: string; checkedAt: string; authentication: Capability; text: Capability; image: Capability; structuredOutput: Capability;
}
export interface ModelDescriptor { id: string; name?: string; input_modalities?: ('text' | 'image')[]; output_modalities?: string[]; context_window?: number; max_output_tokens?: number }
export interface ModelCatalog { object: 'list'; data: ModelDescriptor[] }
export interface SearchResult { title: string; url: string; snippet: string; summary: string; content: string; siteName?: string; publishedAt?: string; score?: number }
export interface FetchedPage { url: string; title: string; content: string }
export type ModelErrorCode = 'invalid_configuration' | 'invalid_request' | 'authentication' | 'insufficient_balance' | 'forbidden' | 'not_found' | 'rate_limit' | 'service_unavailable' | 'http_error' | 'network' | 'timeout' | 'cancelled' | 'redirect_refused' | 'invalid_response' | 'incomplete_stream' | 'unsupported';
