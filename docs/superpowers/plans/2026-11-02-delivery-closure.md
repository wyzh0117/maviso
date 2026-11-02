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
