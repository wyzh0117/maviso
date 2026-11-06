# Maviso 0.1.1 delivery closure plan

> For agentic workers: use superpowers:executing-plans for implementation; request independent whole-branch code review before release.

**Goal:** Bring the verified local source into its authoritative Git history and close synthetic model configuration, discovery, generation and save/exit coverage.

**Architecture:** Keep the existing React workspace, native secure bridge, private stdio Worker and deterministic renderer. Tests inject a synthetic provider at the HTTP/RPC boundary; production modules remain real. No replacement Office editor or new credential module.

**Tech Stack:** Existing Node/TypeScript/React/esbuild/linkedom and Swift/AppKit/WKWebView, bundled LibreOffice/PDFKit.

**Spec:** `docs/specification.md`, `docs/product/2026-10-28-workbench-upgrade-spec.md`, `apps/macos/INTEGRATION-PLAN.md`.

## Global constraints

- macOS 26+ arm64; preserve existing candidates and evidence.
- No dependency installation, real API calls, credential retrieval, Keychain writes or system settings changes.
- Repository is private; retain visibility. No push, merge, tag, Release or branch deletion before the coordinating delivery gate.
- Never commit machine logs, private build paths, test credentials, outputs or runtime binaries.
- Native acceptance host is not the shipped credential-settings UI. Synthetic tests do not certify current provider service behavior.

## Review focus

- A task start still waiting for its RPC reply must not be ignored when quitting or switching documents.
- Repeated submit, cancel and late success must not duplicate work or apply cancelled results.
- Clean/new drafts and edited drafts must produce the appropriate recovery/close behavior.
- Only adopted sources may enter generation; discovery must preserve search-only/failure boundaries.
- Generated output must be a real saved file and reopen with content intact; edited versions remain distinct.

## Task 1 — Recover authoritative baseline and preserve prior work

- [x] Confirm remote owner/name, visibility, branch hashes and absence of tags with authenticated read-only tools.
- [x] Fetch existing history and establish a separate development worktree.
- [x] Match all 260 tracked baseline files to the handoff manifest; verify final frozen 315-file source before controlled import. Preserve baseline `.npmrc` omitted from the frozen scope.
- [x] Run bare repository JS baseline once and preserve raw failures; classify environment and stale-fixture failures before changing production.
- [x] Commit the reviewed source recovery separately from new closure changes after privacy scanning.

## Task 2 — Model/research/generation state boundaries

Files: `apps/workspace/src/useJobs.ts`, `Workspace.tsx`, `Research.tsx`, `Generation.tsx`; tests under `tests/ui/` and `tests/worker/`.

Interfaces: use existing `TaskRun`, `JobRecord`, `models.discoverDraft`, `models.save`, `tasks.start/get/cancel`; no secret enters renderer.

- [x] Add real rendered-component tests for configuration pending/double-submit/cancel and no renderer credentials.
- [x] Add a synthetic provider flow through production catalog, discovery and generation; assert scoped requests, actual output and save/reopen.
- [x] Reproduce any close/start or late-result race before minimal production fix.
- [x] Test repeated starts/cancel/quit and version changes; cancellation cannot publish or apply a late completed result.
- [x] Correct stale test fixtures only where current contract is evidenced by real behavior tests; preserve dirty-close and recovery assertions.

## Task 3 — Build, complete verification and delivery gate

Files: version metadata/build script, sanitized Git acceptance/release docs and this plan.

- [x] Propose patch version 0.1.1 (package currently 0.1.0, no remote tags); keep native bundle metadata consistent if adopted.
- [x] Reuse existing verified runtime/dependencies in this worktree only; build actual changed UI/Worker/native products.
- [x] Run full JS, typecheck/build and full native unit suite on the resulting commit; retain discovered/pass/fail/skip counts and limitations.
- [x] Independently review the actual branch diff, then address material findings with regression tests.
- [x] Scan tracked text and release inputs for credentials/private paths; check third-party notices and runtime license source obligations.
- [x] List branches, unique commits and recovery/merge evidence before any deletion; document release inputs and manual/real-service gaps precisely.
- [x] Return the ready/not-ready gate to the coordinator. Do not execute remote delivery operations yet.

Execution evidence and remaining publication gates are recorded in `docs/acceptance/2026-11-02-development-closure.md`; completion of these preparation tasks does not authorize bypassing the coordinated Release gate.

## Current three-phase handoff (2026-11-06)

This continuation preserves the completed preparation checklist above. Current candidate identity, exact offline counts and the old CUA status live in the [local handoff record](../../../../../Codex接手-a-ma-20261105-11121204/a-ma-本地Codex接手.md) §18.

### Phase 1 — Offline baseline and platform closure

- The selected synthetic, source, build and relocated CLI checks are recorded; keep their historical failures and limits intact. This round's additional offline regressions and explicit exclusions are recorded in the local handoff §18.
- The original CUA request remains unknown until the platform or original CUA host correlates it and returns terminal request/elicitation state, whether native work was dispatched and its terminal/cancel acknowledgement, and confirmation that no queued late work remains.
- Until that evidence exists, continue only documentation and static review independent of the target App. Do not bind, launch, attach to, or operate either Maviso target in the shared desktop CUA session.

### Phase 2 — Isolated no-provider candidate UI

- Entry condition: Phase 1 platform closure is recorded and the exact candidate identity is refreshed in the local handoff.
- Then use the existing [no-provider acceptance checklist](../../../../../.maviso-acceptance-evidence/20261106-codex-resume/package/NO-PROVIDER-ACCEPTANCE-CHECKLIST.md) with a fresh isolated scope and synthetic documents/images only. Record actual window identity, native picker/import, saved-byte and HTML round-trip results, and normal cleanup.
- No provider calls or credential entry belong in this phase. Synthetic module tests or CLI success do not replace the candidate's actual UI evidence.

### Phase 3 — Real provider and release review

- The only current provider proposal is a two-request text preflight: one model-list request and one short synthetic text completion, with a two-request cap and proposed US$2 cap. It is not authorized; the actual candidate model selection, Base URL, final route, ledger enforcement, secure credential path and user approval are all prerequisites. See [the project decision record](../../../../../Maviso_开发文档_v1.0_20261027.md) §18.0.
- The separate image/research/structured-generation/error-and-cancel workflow in `FormalLiveGate` can make up to 16 requests and includes additional service routes. Its model, route, fees and budget have not been separately verified or approved. Do not fold it into the text preflight proposal.
- Start either workflow only with a fresh, specifically authorized credential path, confirmed request budget and durable attempt accounting. Historical remaining-budget estimates are not new authorization. Stop further dispatch on 401/402 and reserve unknown calls.
- Keep actual provider behavior, formal signing/notarization, runtime source provenance, license/notice review and final package acceptance as separate gates. Do not claim a completed release from a provisional package or selected offline tests.
