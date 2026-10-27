# Production AI workflow acceptance

**2026-10-27 UTC. This covers actual Node job/workflow execution and rendered files, not native macOS GUI or Microsoft PowerPoint compatibility.**

## Frozen integration contract

`workers/tasks/src/ai.ts` exports:

- `runChat(input: ChatInput, adapter: Pick<ModelAdapter, 'complete'>, ctx: JobContext): Promise<ChatResult>`.
- `runDiscovery(input: DiscoveryInput, adapter: Pick<ModelAdapter, 'complete' | 'search' | 'fetchPage'>, ctx: JobContext): Promise<DiscoveryResult>`.

These match the inputs and outputs consumed by `apps/workspace/src/Research.tsx`. Chat uses `prompt`, optional `selectedText`, history and an immutable snapshot; it returns `{reply, context:{version,sectionId,scope}}`. Optional selected block IDs can further narrow—but not expand—the declared scope. Discovery returns `{queries,resources}` with the UI's title/URL/kind/summary/reason fields.

The source document is frozen before the first await. Model input excludes other sections, original paths, raw source excerpts/context, hidden/script markup and unadopted media. Selected-text scope sends only validated actual selected text. History and source text are JSON data under one fixed system instruction, not promoted instructions. Media metadata is explicitly not image/audio/video understanding. No workflow applies generated content or executes returned commands.

Streaming is forwarded through `ctx.delta`; only an uncancelled `finishReason: 'stop'` may become a completed chat reply. Discovery validates a declarative plan with at most two queries; each search requests four results, at most eight unique public links are returned, and at most two candidates are fetched. Credential-bearing requests still go only through the ModelAdapter's approved origin boundary. Local/private literal URLs, credential-bearing URLs and unsafe protocols are rejected before Fetch API use. Provider fetch security remains responsible for hostname DNS/rebinding enforcement.

A failed search is an error, not a fabricated empty success. A failed page fetch retains only the real search result, explicitly labeled `正文抓取失败，仅保留检索摘要与来源链接`. Auth/balance/cancellation failures stop further work. Media-looking URLs remain un-downloaded links; no duration, thumbnail, full-media completion or visual understanding is invented. Displayed progress reflects real completed work and returned-source counts.

## Test evidence

TDD covered the missing implementation and four reproduced regressions: hidden markup, mutable discovery filter after await, `localhost.` alias validation, and stale partial progress on successful discovery. Final focused verification:

```sh
node --test tests/worker/ai.test.ts tests/models/adapter.test.ts
# 46 passed: 20 workflow + 26 adapter tests
npm run typecheck
# exit 0 at workflow handoff
```

The suite verifies selection boundaries, frozen versions, untrusted-history treatment, context privacy, cancellation, truncated replies, strict query schemas, source normalization, source-only fallback, empty results, network failures, media honesty, eight-result/two-fetch bounds, and account-failure termination.

## Genuine workflow run

A bounded authorized run used only synthetic solar-energy text and public web sources, through the production `JobManager`, AI workflows, ModelAdapter and generation package. **Three scenarios passed with six actual API requests**:

1. **Scoped streaming chat:** returned `Batteries can store excess electricity for later use (b2).` The job retained the input snapshot version and emitted genuine deltas.
2. **Discovery:** one model-planned query, one real search, and two successful page-fetch requests. Four real source links were returned; the two not fetched remained explicitly search-only.
3. **Generation:** one real structured model plan was schema/ID validated, then produced an actual two-slide PPTX, PDF, two rendered PNG previews, standard HTML/Markdown, arranged drafts, sources and matching hash-bearing PPT style guide.

The rendered pages were visually inspected: both original facts and source lines are readable; no clipping/overlap was observed. This small synthetic fixture is intentionally simple and does not establish complex-document layout quality.

Sanitized handoff evidence is retained by the parent under `app-workflow/evidence.json`, with actual artifacts under `app-workflow/artifacts/solar-pptx/`. The existing provider JSON boolean-type mismatch and its successful focused recheck remain in the earlier adapter evidence; they were not erased or presented as automatic schema guarantees.

## Clearly labeled controlled failures

`app-workflow/controlled-failures.json` captures **five actual production job/workflow demonstrations using injected dependency faults and zero API requests**:

- Truncated streamed chat → failed, no completed result.
- Malformed query JSON → failed before search.
- Search transport failure → failed, not a fake empty success.
- Page-fetch failure → successful honest search-only fallback, never `正文已抓取`.
- Cancellation after a delta → cancelled, no completed reply.

These are reproducible controlled fault demonstrations, **not claims of real provider outages, balance depletion, or native UI screenshots**. The final HTML report may render the recorded states/events beside the genuine success evidence with those labels preserved.

## Remaining boundaries

- Native Keychain/settings/browser integration and UI screenshots require the main app/native acceptance.
- Actual PowerPoint opening, font substitution and media playback remain a separate compatibility gate.
- This renderer run used a LibreOffice development build; release-runtime compatibility is not inferred.
- The initial generation run was text-only; the separate genuine image-conditioned run below closes the reference-pixel path for the tested Flash connection, not arbitrary compatible providers.
- Credential cleanup remains parent-coordinated after all authorized acceptance ends; no key is in this document or delivered evidence.

## Genuine selected-reference-image closure

A separate **single real API request** ran the updated production `generate()` pipeline with one synthetic 512×256 PNG. The request's actual `image_url` bytes were SHA-256 matched to the file; FFmpeg decoded and verified it, with no unused images sent. The model correctly described the reference's red square, blue circle and near-black text, and returned concrete visual design: white `#FFFFFF`, near-black `#111111`, red accent `#E00000`. These colors were found in the actual PPTX XML and visibly applied in both rendered pages. The style guide contains the exact model rationale and matching PPTX hash.

The generated PPTX, PDF and two PNGs are retained under the parent's `image-plan/rendered/` evidence; `image-plan/evidence.json` records the genuine response, input image hash and output validation. Both PNGs were visually inspected: readable original facts and no observed clipping/overlap. No image metadata-only downgrade, simulated model response, generic-provider image-capability assumption, or pixel-perfect matching claim was used.

Final verification at 08:16 UTC: **179/179 repository tests passed**, `npm run typecheck` exited 0. Model/workflow-focused tests remain 46/46. These are repository/worker validations, not a substitute for the separate native UI gate.

## Final bounded usage snapshot

Across provider baseline, production adapter, workflows and image-conditioned generation: **32 recorded acceptance requests**, plus one earlier unauthenticated connectivity request (HTTP 401), for **33 actual endpoint requests**. Known usage is **3,119 input + 514 output = 3,633 tokens**, with seven successful search/fetch requests. Conservative peak listed-rate estimate for known usage is **$0.0068025**, plus two cancelled generations capped at 256 output tokens each; estimated total remains below $0.01. No account balance was queried. Final literal-key scan included code/evidence and uncompressed Office archive entries and passed. A SHA-256 manifest freezes the sanitized evidence bundle.
