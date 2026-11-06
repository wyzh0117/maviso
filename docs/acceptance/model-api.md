# Model and research adapter acceptance

**2026-10-27 UTC — production Node adapter evidence, not native UI acceptance.**

## Integration surface

`packages/models/src/index.ts` exports `ModelAdapter`, `ModelAdapterError`, and the configuration/message/capability/usage/research types. Instantiate the adapter **inside one worker/native job** using its ephemeral credential. Never pass the adapter to the renderer or retain it across jobs.

- `complete({messages, signal?, json?, onDelta?}) → ModelReply`; `onDelta` selects genuine SSE.
- `models(signal?) → ModelCatalog` normalizes actual account metadata.
- `checkCapabilities({signal?, includeImage?, imageDataURL?})` independently checks auth/text/JSON and an optional explicit image. Metadata alone leaves image **unverified**; declared text-only models are **unsupported**. Auth/balance failure stops later probes.
- `search(query, count?, signal?) → SearchResult[]` and `fetchPage(url, signal?) → FetchedPage` are DeepSeek-only. Generic OpenAI-compatible configurations return **unsupported**, without sending a credential.

Configuration is serializable and contains no secret. The ephemeral secret occupies only a private field for the job lifetime. HTTPS and exact saved credential-origin binding are validated before dispatch. DeepSeek requires `https://api.deepseek.com`, with root or `/v1` base path. All redirects are refused. Native settings own explicit consent for changing a credential destination; the adapter cannot grant it.

Model/page content is untrusted data. Renderers must escape/sanitize it, and generation must validate schemas and referenced IDs. `json:true` parses JSON but neither executes returned code nor validates a generation schema. `finishReason: 'length'` is preserved and must not be treated as a finished artifact.

## Bounded lifecycle

- Configured output: 1–32,768 tokens; timeout: 1–300,000 ms; request/response cap: 16 MiB. Live tests used at most 256 output tokens.
- At most one retry for explicit transient HTTP 408/429/500/502/503/504, with finite Retry-After handling. No automatic retry on ambiguous transport failure, after successful HTTP response, or after streamed content.
- Cancellation, timeout, truncated stream, invalid JSON, auth/balance failure and unavailable service have distinct safe error codes. No provider error body, headers, secret, or raw cause is exposed.
- SSE success requires `[DONE]`. Cancelled/interrupted partial text is never returned as a completed reply. Client cancellation does not prove immediate provider billing cancellation.

## Offline verification

TDD initially failed because the implementation was absent. A later regression was observed before fixing capability probes continuing after HTTP 401/402. Verification at this integration checkpoint:

```sh
node --test tests/models/adapter.test.ts  # 26 passed
npm test                               # 36 passed
npm run typecheck                      # exit 0
```

Coverage: destination binding, gateway rejection, redirects, caps, secret-safe errors/serialization, captured real SSE replay split into single bytes, UTF-8/CRLF, empty-choices usage chunks, cancellation before dispatch/midstream/during backoff, timeout, bounded retries, malformed/empty JSON, separate capability states, and research normalization.

Transient/network/timeout/balance fixtures are **controlled simulations**, not observations of provider outages or depleted user balance. No rate-limit/load test was performed. The rest of the application remains under concurrent development; these counts are a checkpoint, not a final whole-app verdict.

## Genuine adapter acceptance

Opt-in `tests/models/live-deepseek.ts` uses environment-supplied credentials, a synthetic PNG and public sources. It is excluded from ordinary offline tests. Use `MAVISO_LIVE_TEST=1`, a secret-safe environment launcher, `MAVISO_SYNTHETIC_IMAGE`, and an external `MAVISO_EVIDENCE_DIR`; never put a credential on the command line. `MAVISO_LIVE_ONLY=capabilities` permits the focused four-request recheck.

| Scenario | Observed result |
|---|---|
| Account catalog | HTTP 200; Flash text+image, V4-Pro text only |
| Exact text | HTTP 200, exact sentinel |
| Structured capability | Initial valid JSON contained number `1` instead of required boolean `true`; correctly marked failed. Explicit boolean instruction then passed; wrong-type regression retained. |
| Real image | Correct red square, blue circle and `MAVISO 42` |
| Streaming Side Chat | Exact `MAVISO STREAM READY`, actual deltas and usage |
| Structured plan | Two pages, synthetic IDs `b1` and `b2` each used once |
| Search/fetch | Real public URLs and official-guide Markdown |
| Cancellation | Aborted after first real delta; no completed reply |
| Deliberately invalid model | Genuine HTTP 400 mapped to `invalid_request` |

Initial production run: 10 requests, 6/7 scenario groups passed; the only failure was the JSON boolean-type mismatch. Focused capability recheck: 4 requests, passed. Initial failure evidence is preserved, not overwritten. JSON format support must never be interpreted as a strict application-schema guarantee.

## Usage and security

Provider baseline 11 + production 14 = **25 bounded requests**. Known usage: **1,029 input + 167 output = 1,196 tokens**, plus four successful search/fetch requests. Two cancelled generations have no final usage, each bounded to 256 output tokens.

Conservative peak listed-rate estimate: **$0.0035091** for known use, plus the bounded cancellations (combined estimate below $0.005). Not an account balance statement: balance was not queried and billing/free-period conditions may differ. No purchase, top-up, subscription, persistent cloud credential, or GitHub secret was created.

Literal-key scan of code/tests/evidence passed. The temporary key remains in its protected nonrepository handoff location and authorized process memory; the root task coordinates deletion after all application acceptance ends. No credential value/path is embedded here or in the fixtures.

## Remaining application gates

The parent holds sanitized baseline/production/recheck JSON, SSE fixture, logs, synthetic PNG and usage summary for the final HTML report. Label these **production adapter acceptance**. Native Keychain/settings integration, full document→research→generation workflow, UI screenshots, and packaged macOS verification remain separate main-task gates.

## Official references

[Vision](https://api-docs.deepseek.com/guides/vision/), [Search & Fetch](https://api-docs.deepseek.com/guides/search/), [Models](https://api-docs.deepseek.com/api/list-models/), [JSON output](https://api-docs.deepseek.com/guides/json_mode/), [Thinking mode](https://api-docs.deepseek.com/guides/thinking_mode/), [Pricing](https://api-docs.deepseek.com/quick_start/pricing/).

### Later concurrent-development checkpoint (07:37 UTC)

Model tests remained **26/26** and the literal-key scan remained clean. The expanded whole-repository suite was **71/81**, with two in-progress document cases (conversion cancellation and malformed vertical-merge preservation) and eight in-progress generation/export cases failing. Whole-repository typecheck was not green: the workspace component/theme were not yet present and generation renderer API typings still needed correction. No model-package type error was reported. The main task must rerun the entire suite after integration; the earlier 36/36 checkpoint is not a current whole-app completion claim.

## 2026-11-06 direct production adapter probe — first run (20:51 CST)

The user authorized up to 100 requests for this round. This first run observed three HTTP 200 responses between 20:51:06 and 20:51:09 CST. A separate continuation is recorded below.

- `GET /models` returned `deepseek-flash` (pass).
- A real streaming `POST /chat/completions` produced three deltas. Their concatenation matched the completed response; trimming leading and trailing whitespace from the completed response yielded exactly `123.40` (pass).
- Production `planGeneration` received real JSON but rejected it as `invalid_plan` (fail). The remaining three independent checks were not run after this stop condition.

The run ledger is [`ledger.jsonl`](../../../../.maviso-acceptance-evidence/20261106-deepseek-provider/runs/2026-11-06T12-50-43.795Z-1013d285/ledger.jsonl). This is direct adapter evidence, not full application, native UI, packaged App, or whole-suite acceptance. Record the continuation and cumulative ledger separately; do not replace the older checkpoints above.

### 2026-11-06 independent `--remaining` continuation (20:55:41 CST)

The separate three-check continuation passed all three checks in three requests; `retryRefusals=0`:

- A synthetic 320×180 PNG (691 bytes) was identified as blue in response to a neutral question.
- Official DeepSeek Search returned one public HTTPS result.
- Fetch returned 9,405 characters from the fixed public visual document.

Evidence: [`ledger.jsonl`](../../../../.maviso-acceptance-evidence/20261106-deepseek-provider/runs/2026-11-06T12-55-41.076Z-d16ce401/ledger.jsonl). At this checkpoint the first two runs totaled six requests and five passing checks; the later structured diagnosis is recorded below.

### 2026-11-06 independent structured diagnosis (20:58:39 CST)

One additional HTTP 200 was recorded in [`ledger.jsonl`](../../../../.maviso-acceptance-evidence/20261106-deepseek-provider/runs/2026-11-06T12-58-39.649Z-e9ff8b9e/ledger.jsonl). Production planning accepted a two-page plan with `finishReason=stop`; both required adopted-block references, `block-p` and `block-t`, were present. The ledger records `replyContainsExactAmount=false`: the production contract references the original table through adopted block IDs, so this verifies reference retention in the plan only, not an amount in a rendered deliverable.

The same production path first returned `invalid_plan` and later succeeded. The original first response was not retained, so its specific cause cannot be recovered and this is not described as a stable pass. The round totaled 7/100 requests, seven HTTP 200 responses, zero automatic retries, and passing evidence for all six target scenarios; one of seven business attempts remains recorded as the initial `invalid_plan` failure. This does not verify the rendered artifact, native App/UI, Keychain, or end-to-end application workflow.
