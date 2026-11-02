# Maviso 0.1.1 development and release gate

This is a sanitized current development record. Earlier acceptance documents retain their historical dates and counts. A synthetic provider is an intercepted HTTP fixture, not a real service claim.

## Repository and source authority

- Authoritative origin: `https://github.com/wyzh0117/maviso.git`, private, default branch `main`. Authenticated repository access is available; no credentials are recorded here.
- Remote `main`: `64d381ff6c96999d844d06801a9aa721f5a58217`; remote `native-proof`: `edf8bd4fc89455a41a7fb6f56d8c40d2f5c62abe`. No tags existed at the inventory.
- The 260-file source handoff matches every tracked file at `edf8bd4`. The final local freeze contains 315 verified source files; 71 baseline paths changed, 56 were added. Baseline `.npmrc` was deliberately preserved because it was outside the frozen scope, rather than interpreting omission as deletion.
- Recovery commit `850f162b6350f6d7850a77bf229dfee2b7714bda` preserves that exact source snapshot. New closure changes are separate. The original internal candidate and all old evidence remain unchanged.
- Work is isolated on `delivery/0.1.1`. No repository instructions or extra project skills were found in this recovered tree. Dependencies and runtime are reused; none were installed.

## Requirement coverage

| Spec IDs / flow | Implementation | Evidence to refresh on new HEAD | Remaining boundary |
|---|---|---|---|
| A01, model-free local work | Workspace, Editor, DocumentStore | workspace/document tests | AI requires an explicitly selected connection. |
| A02–A03, file browser/layout | Library, FileGrants, Workspace layout | library/UI/native policy suites | Native folder chooser and foreground layout smoke remain separate. |
| A04–A05, faithful import | document/ooxml, office-preview, OriginalPreview | import/format/native HostServices suites | Unsupported OOXML objects stay disclosed; this is not a replacement Word editor. |
| A06–A08, selection and independent tabs | state, Research, native BrowserController | interaction, native browser boundaries, pending-chat close test | Actual external browser capture is a native UI gate. |
| A09, A13, adopted sources only | selectedGenerationSnapshot, worker ai, generation adopted/materialize | synthetic Workspace discovery→explicit insertion→generation; workflow privacy tests | Search results alone never become adopted content. |
| A10–A12, honest media completeness | media capture/network/verify | decode, duration, truncation and cancellation suites | No new public-video service requests this round. |
| A14–A15, config/capabilities/credential boundary | ModelSettings, native model services, ModelAdapter | rendered config save/discovery; native memory-store tests; success/error/SSE reflection regressions | Synthetic RPC does not verify the shipped secure dialog or persistent Keychain UI. |
| A16–A17, theme and output palette | native theme startup, Workspace/theme.css, deterministic renderer | theme/native/UI tests and rendered output tests | Earlier GUI screenshots belong to their recorded candidate, not automatically to 0.1.1. |
| A18–A19, conflict/version/cancel | generation planning, JobManager, useJobs, native close | overflow, stale snapshot, concurrent start/quit/cancel and close-version regressions | Complex layout quality is not established by one simple synthetic page. |
| A20–A22, actual files and provenance | generation renderers/files/style-guide, exportOutputs | editable XML, rendered PDF/PNG, HTML/MD, relocated companion tests | Actual Microsoft Office playback/opening and external application compatibility remain separate. |
| A23, external edit conflict | persistence atomicSave, DocumentStore | hash conflict and extension-before-write tests | User must choose a new target or reload after a conflict. |
| A24, platform fallback | native materials/theme policy | native transparency/fallback tests | No system preference or TCC setting is changed for this run. |
| A25, standard document reopen | standard serializers and DocumentStore | synthetic HTML save/reopen with content assertion | Native file chooser itself is not replaced by this synthetic evidence. |
| A26, reuse style rules | style-guide with output digest and inspected geometry | generation style/visual tests | Another real model continuing the deck has not been re-run. |

## Reproduced closure defects

- Same-event-turn catalog/save clicks issued two native operations before React could render disabled controls. A synchronous component operation owner now protects all model operations; configuration regression: 11/11 passed.
- A private Worker data root could be canonical for previews but aliased for documents. Generation then failed its output-root boundary check before media/rendering. DocumentStore now receives the already-resolved approved root; a symlink-root regression pins the contract.
- Pending task IDs were absent from rendered jobs when quitting or closing a chat. Pending starts and active records are now checked synchronously; close owns new task/file operations and verifies the exact protected document version before approval.
- Successful provider content could reflect its Authorization credential into a reply, result or file. The adapter now rejects such successful values; streamed possible credential prefixes are withheld across SSE frames. Adapter/catalog regression: 35/35 passed with synthetic values and no external requests.

Initial synthetic fixture corrections (browser form default action, `/v1` routing, a visible-content-only model plan and an existing chosen export directory) are recorded separately from product fixes. They are not counted as product fixes. Historical full/targeted failures are retained; later success does not establish one root cause for all of them.

## Verification status

The first bare JS baseline executed 388 tests: 344 passed, 33 failed, 11 skipped. Missing runtime/PDFKit paths explain the rendering group; five old fixtures/assertions assumed obsolete recovery behavior. Raw logs remain in the project-local acceptance evidence and are not release assets. Final new-HEAD JS/native/build counts belong to the fresh sanitized execution receipt. The preliminary bare baseline used system Node 22.23.2 and is investigative only; final verification uses bundled Node 24.22.1.

The test command now discovers both TypeScript and MJS suites in the existing test directories, including prior MJS suites outside `tests/native`. No tests are removed to obtain a pass.

Latest targeted checks before broad verification: 33/33 related UI/model/preview/worker-stop cases passed under Node 24.22.1; adapter/catalog 35/35 passed. Third independent focused review found no remaining Important/Critical in the reviewed closure changes. These counts are not summed into a full-suite total.

The full Workspace flow exposed renderer font-cache symlinks in the generated outputs manifest. Publication now retains only declared root artifacts and ordinary nested files; two real-renderer regressions verify scratch exclusion and rejection of a symlink replacing `document.md`. A separate 7/7 targeted run covered those boundaries plus the complete workspace export/save/reopen flow.

Final ownership regressions cover pending and bound-but-uncommitted chat IDs, media/file operations before React busy state commits, close processing ownership, and keeping the editor inert/browser hidden until native `applied:true` acknowledgement. New file operations cannot begin during close; new document edits are compared with the exact protected version.

## Real-service plan — not executed

The previous bounded model round completed four official requests total (two cloud, two native acceptance-host). That host was not the shipped credential settings UI. Old temporary credentials were destroyed; none are reused or retrieved. No real requests are made in this development round.

A future fresh-credential acceptance can be bounded to five official requests: model catalog (1), declarative discovery query planning (1), Search (1), Fetch for one synthetic public source (1), and structured document planning (1). Rendering, explicit adoption, export and save/reopen then run locally. This requires a fresh specifically authorized credential path; ordinary Keychain persistence needs its own concrete confirmation. Search/Fetch are real DeepSeek capabilities, but are not certified by intercepted fixtures. A failure stops the remaining requests rather than spending the whole budget.

## Delivery gate and branch safety

Proposed version: **0.1.1**, tag `v0.1.1`; package was 0.1.0 and no tag existed. Native bundle version now reads package metadata. This is an internal ad-hoc, unnotarized preview; paid signing, notarization and public-store readiness are not claimed.

| Ref | Current unique-work status | Safe final disposition prerequisite |
|---|---|---|
| main | Initial repository state, separate clean checkout | Merge tested delivery history without discarding its commits. |
| native-proof | 60 commits beyond initial main; authoritative handoff history, ancestor of delivery | Delete only after its exact tip is proven reachable from new main. |
| delivery/0.1.1 | Recovered snapshot and current new work | Commit/review/test, merge to main, verify release tag, then detach retained build worktree before deleting branch. |

No push, merge, tag, Release, approval or branch deletion is performed by this preparation. The coordinator must first confirm both projects have reached the delivery gate. Preserve any dirty worktree and unique commits; never force-push, overwrite tags or infer safety from branch names.

Before that gate: record exact commit/test counts, finish independent review, scan Git and release inputs for secrets/private paths, verify third-party notices/source obligations, and select sanitized release assets. Raw test logs, personal compile paths and real documents are not automatically published. Existing native scripts require hosted evidence for their release path; do not silently lower that gate. A coordinated private internal Release must explicitly state any local-evidence alternative and unnotarized limitations.

## Whole-branch review closure

An independent review of `edf8bd4..1239d6f` found four additional Important issues in the recovered work. Each received a failing regression before its fix: late body/title input during a successful document switch; a FIFO waiting for a PDF writer; undelivered preview leases retained after copy/render failure; and undisclosed ordinary relative links. The focused re-review found no remaining definite Important/Critical in these repairs.

The switch now performs a final DOM commit/checkpoint after all asynchronous opening/old-preview cleanup and before replacing history. PDF copying uses nonblocking open with FD validation on a background task. Failed construction releases only this attempt's registered ownership; directory collisions are not deleted, and cleanup failure retains exact retry records. The three PDF tests passed; late-input/link cases passed 3/3. Ordinary relative attachments remain an explicit unsupported portability boundary, with locatable review warnings; no sibling file is silently read or elevated to a research source.

The bundled production Node 24.22.1 rejects the development Rolldown addon because of Team IDs. Its signature was preserved. An existing development Node 25.8.1 successfully loads the installed addon and builds UI/Worker offline; it satisfies the declared Node floor. Runtime tests still use bundled Node 24.22.1. No dependency reinstall or security-setting change was used. Native release builds accept a separate scratch directory and map source paths, allowing the distribution scan to check actual bytes before any upload.

## Frozen verification result

The tested commit is `59981523a5106655986386332135a695d9d5528c`. All production inputs and the complete native package tree are identical to the release build and native-tested commit `d0ea0681c05edd5c9756319370d69b941a499dfc`; only two UI fixtures changed afterward. Subsequent delivery documentation does not alter these production inputs. The machine-readable sanitized receipt is [2026-11-02-verification.json](2026-11-02-verification.json).

| Check | Actual result |
|---|---|
| Complete JS, shipped Node 24.22.1 | 420 discovered, 409 passed, 0 failed, 11 skipped, exit 0 |
| Complete native XCTest, no filter | 99 discovered, 99 passed, 0 failed, 0 skipped, exit 0 |
| Typecheck / UI+Worker / native release build | All exit 0; build Node 25.8.1, shipped Node 24.22.1 |
| Actual packaged Worker, model budget 0 | PPTX and DOCX each render one real PDF/PNG page and export; HTML save/reopen passed; Worker exits 0 |
| New archive | 432,477,309 bytes; SHA256 `dbca30387f91769c92cd319dc7c38af2fbdfdfef5e1606891ceb1a5e734e167a`; all 17,583 file/link entries match the built app |
| Preservation | All 315 old frozen source files match; old candidate retained without rehashing its large ZIP |

The 11 JS skips are explicit: two pinned yt-dlp network/playlist cases remain assigned to runtime acceptance, and nine non-macOS refusal cases cannot execute on this macOS host. They are not passed tests. The initial complete run at d0ea was 406 passed / 3 failed / 11 skipped. Its three UI fixture failures were preserved: a bridge stub did not return the real `host.closeReady` `{applied:true}` response, and a same-content reopen assertion returned before the file operation finished. The repaired fixtures retained assertions and passed 10/10 before the final complete run. No product protection was changed for those failures.

An initial packaged smoke also failed on the second export. Stage records show both generation jobs succeeded. Synthetic IDs `offline-pptx` and `offline-docx` shared the first eight characters, producing the same protected export directory. Changing only the helper input to normal UUIDs closed this fixture collision. Source and diagnostic-bundle DOCX checks passed independently; the final unmodified shipped bundle passed both formats and save/reopen. Historical failed logs remain in local evidence; they are not reclassified as unrun or as product renderer failures.

The final focused independent review found no definite Important/Critical in the two fixture changes or the export-collision diagnosis. No dedicated historical DOCX harness was rerun. These backend and rendered-component checks are not a foreground native UI acceptance or a new real-provider certification.

## Publishable asset and source gate

The new 0.1.1 internal candidate is separately preserved in project evidence under `20261102-development-closure/delivery-0.1.1-5998152/`. It is locally ad-hoc signed, not notarized, and has not been uploaded. Strict signatures checked on the app, own executable, renderer and shipped Node pass. Its 67 npm notice files and 11 runtime license/source files are present; copied runtime license bytes match the preserved source runtime. No new dependencies were added.

The distribution scan found no first-party private build paths. Four unchanged FFmpeg files retain the earlier local configure prefix: `Runtime/bin/ffmpeg`, `Runtime/bin/ffprobe`, and `Runtime/licenses/ffmpeg/config.h` / `config.mak`. Other upstream components contain upstream/example build prefixes. LibreOffice's private-key-header pattern is a string-marker hit, with zero complete contiguous PEM key blocks, and its bytes match the preserved upstream file. A pattern scan is not proof against every secret type. Raw logs and environment dumps are not selected Release assets. Do not silently strip license build configuration or patch a signed third-party binary; choose a documented internal-only treatment or rebuild FFmpeg at a neutral prefix and revalidate the changed runtime before publication.

The pinned source redistribution manifest requires 37 archives totalling 508,811,609 bytes, including separate LibreOffice core source. Source preparation verified `astring-1.9.0.tar.gz`; BoringSSL transfer was about 44KB/s, projecting beyond the existing per-download time budget. Only that owned download was terminated, with exit 143 recorded; there was no checksum mismatch, installation, execution or denied permission. The other source assets and the source addendum remain incomplete. Resume the existing pinned preparation script from the verified cache or obtain a verified existing asset set; do not publish an incomplete source package as complete.

The current fail-closed Release verifier additionally requires the trusted successful hosted application workflow, five actual native screenshots, bounded live-model evidence and specific credential cleanup evidence. This development round does not satisfy or weaken it. The workflow and verifier currently name `native-proof`; the coordinator must align this trusted flow with the requested final `main` branch before retiring `native-proof`, preserving all other predicates. Real-service and ordinary persistent-credential UI testing remain outside this zero-request synthetic round. Signing/notarization and actual Microsoft Office compatibility remain separate gates.

## Branch inventory for the coordinated handoff

The authoritative repository remains private `wyzh0117/maviso`. Local `main` / `origin/main` is `64d381f` and has no commits outside delivery ancestry. `origin/native-proof` is `edf8bd4`, also an ancestor of delivery. At tested commit 5998152, delivery has four additional commits beyond native-proof and 64 beyond main; final documentation adds only documentation commits. There are two clean local worktrees: main and delivery/0.1.1. No remote branch or tag was created, changed or deleted, and no Release exists from this work.

Propose immutable tag `v0.1.1` after the coordinator's two-project gate; do not overwrite an existing tag. Before cleanup, refresh refs, prove every old branch's unique commits reachable from the final main or a verified retained bundle, preserve dirty/untracked work and never force-delete a dirty worktree. Only then may delivery/native-proof branches be retired under the user's existing authorization. No PR approval is inferred from that authorization.

## Main-only delivery continuation

Commit `14f55bd27e38d74c8b0d176a8fe611a9ec05308d` migrates trusted branch predicates and workflow push routes to main. All substantive formal Release gates are retained: maximum16 ledger, original temporary Keychain cleanup, trusted successful application run, native checks/screenshots, literal scan and exact archive hash. Actual embedded runtime predicates are exercised by new positive/negative regressions. Main/release/source targets passed17/17. A complete bundled-Node24 JS run found423 tests:412 passed,0 failed,11 skipped,exit0. Earlier420/409/0/11 remains historical, not overwritten. Native product/package and application build inputs remain identical to d0ea, so no native rebuild or repeat99-test run was needed for CI/docs-only changes.

The10 new actual-app foreground screenshots are described in [foreground-ui](2026-11-02-foreground-ui.md), with explicit non-passed UI generation/export, dirty-close cancellation and numeric-exit-status limits. No key was entered. A final unblurred edit was retained in owned recovery after original close. An unexpected second same-path instance and its exact child were individually cleaned; oldv2 remains untouched.

[Formal gate review](2026-11-02-release-gate-review.md) explains the original16 **maximum budget** and broader live/temporary-Keychain coverage. A two-request memory-proof substitution was automatically denied before execution, not retried and withdrawn as a way to pass the formal gate. A separate private-development schema remains design-only. Paid Apple membership, notarization and exhaustive Microsoft Office certification are not mandatory conditions in the existing scripts for this internal development delivery.

[Neutral FFmpeg plan](2026-11-02-ffmpeg-neutral-plan.md) needs no source/script change: put the existing BUILD argument under a neutral /tmp path and reuse the exact bundled source/toolchain; staged runtime replacement must receive new affected tests and packaging hashes. It has not run. The cloud source-asset preparer should use this repository's `release/runtime-sources.json` plus `scripts/release-runtime-sources.sh`;37 pins and fingerprint are unchanged. No Mac source download was restarted.

The old pinned runtime run in `release/acceptance-trigger.json` cannot pass the new main proof predicate. A new trusted main runtime run must be obtained rather than rewriting historical run metadata. The first eventual main push can trigger runtime/application workflows; the old runtime proof fails before the live step. Before advancing a fresh application trigger, the coordinator must separately confirm the intended fresh credential path, rather than assuming an existing repository secret is authorized or valid.
