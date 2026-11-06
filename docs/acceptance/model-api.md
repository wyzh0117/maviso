# Model and research adapter acceptance

> **7 请求 adapter 记录是 2026-11-06 历史快照；本轮成品／App 集成要求见本文后续更新。** 当前累计口径见 2026-11-07 记录。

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

The run ledger is local evidence record DEEPSEEK-PLAN-DIAG-1. This is direct adapter evidence, not full application, native UI, packaged App, or whole-suite acceptance. Record the continuation and cumulative ledger separately; do not replace the older checkpoints above.

### 2026-11-06 independent `--remaining` continuation (20:55:41 CST)

The separate three-check continuation passed all three checks in three requests; `retryRefusals=0`:

- A synthetic 320×180 PNG (691 bytes) was identified as blue in response to a neutral question.
- Official DeepSeek Search returned one public HTTPS result.
- Fetch returned 9,405 characters from the fixed public visual document.

Evidence: local evidence record DEEPSEEK-PLAN-DIAG-2. At this checkpoint the first two runs totaled six requests and five passing checks; the later structured diagnosis is recorded below.

### 2026-11-06 independent structured diagnosis (20:58:39 CST)

One additional HTTP 200 was recorded in local evidence record DEEPSEEK-PLAN-DIAG-3. Production planning accepted a two-page plan with `finishReason=stop`; both required adopted-block references, `block-p` and `block-t`, were present. The ledger records `replyContainsExactAmount=false`: the production contract references the original table through adopted block IDs, so this verifies reference retention in the plan only, not an amount in a rendered deliverable.

The same production path first returned `invalid_plan` and later succeeded. The original first response was not retained, so its specific cause cannot be recovered and this is not described as a stable pass. The round totaled 7/100 requests, seven HTTP 200 responses, zero automatic retries, and passing evidence for all six target scenarios; one of seven business attempts remains recorded as the initial `invalid_plan` failure. This does not verify the rendered artifact, native App/UI, Keychain, or end-to-end application workflow.

## 2026-11-06 后续必须完成：真实计划到成品与当前App集成

本次只回写文档，不开发、不运行测试／App、不调用真实服务、不提交、不 push、不创建 tag 或 Release。下一轮是本次更新的最终收尾任务：在同一次开发任务内持续完成下列三阶段及实际交付，不再把每个验收子项拆成新的用户任务。无法控制的外部前提须如实报告，不能保证一次必然完成，也不能把“离线包已生成”当作完成。

> **历史快照：截至 2026-11-06。** 下列 HEAD、工作树、build 与 updater 观察仅记录当日状态；当前进展见后文 2026-11-07 更新。

当前源码入口：`仓库根目录`，分支 `codex/a-product-baseline-20261105`；本次只读核对 HEAD 为 `7f2ab63407f56d20a0feb923b60b28939c8e3983`，修改前工作树干净。下一轮开工须重新核对，不能覆盖并发或未提交工作。

2026-11-06 DeepSeek 证据已核对 `REPORT.md` 和三份脱敏 `ledger.jsonl`：7 次 dispatch、7 个 HTTP 200、0 次自动重试；官方模型目录、流式精确文本、合成图片、官方 Search、Fetch、生产结构化规划六类场景各有通过证据。首轮规划业务失败 `invalid_plan` 保留，原始回复未保存，具体原因不可追溯；独立结构化诊断成功不抹去失败。计划保留 `block-p`／`block-t` 引用但没有直接重复 `123.40`，未验证本轮真实计划经生产渲染器生成的最终成品，更未验证当前候选 App 的原生端到端。历史或离线 renderer 成功不能代替这个闭环。

证据位置：证据 ID `DEEPSEEK-PROVIDER-2026-11-06`（文件 `REPORT.md` 及 `runs/` 下三份脱敏账本），以及工作树 `docs/acceptance/model-api.md`。7/100 是该轮请求范围的记录，不是账户余额，也不重置旧轮 unknown 预留；下一轮先核对可沿用的范围、账本和费用边界，不能自动把剩余 93 次解释为任意调用授权。

当前 notice 内部候选仍为 0.1.1 build 1，包 SHA256 `ba8586504e9459d114f97293d75337893c3d95801452a678a68589fad98a2b55`，主程序 SHA256 `8310f0dde91e0b58ec48ba7f1743e0f030d8d0fe6e4fcfbcc2abdec8d22157a0`；详见接手记录 §18。它绑定较早产品输入 `ccb7b712…` 和后续 notice 变更，不是 HEAD 自动重编的证明。最终如生产输入改变，必须重建、重绑源码／Runtime fingerprint／工件摘要并验收；仅文档／测试变化也须写明与二进制的差别。

完整套件尚未重新跑通：历史 436 项中 388 通过、36 失败、12 skipped。后续定向子集及历史失败 crosswalk 不能改写成全套通过；旧全量命令曾触及带 `ps` 的自有进程夹具，排除参数还曾放错位置。下一轮须先审查测试副作用、修正测试选择／执行边界，再运行与最终产品相关的完整安全回归；未经批准的进程查询／App／网络／Keychain 不能隐藏在测试中。无法跑的项目明确列明原因与产品影响，不以静默 skip 或减少发现数补绿。


**阶段一的provider／成品工作项（不新增阶段）**

- 先落实上述开工最小原生检查，再与其并行收敛剩余实现，不能用离线工作无限推迟实机。核对全部 A01–A26 和当前代码差异，不重做已有可靠证据，也不把缺口留给下一次任务。
- 走通真实生产规划到最终成品：使用已验证 origin／模型及安全凭据，在明确请求／费用范围内获得合格计划，解析所引用的真实合成内容，调用生产 renderer／导出链路生成 PPTX、PDF、style-guide 及既有承诺的 DOCX、HTML／Markdown。验证文件能打开、关键内容可编辑、数字 `123.40`、表格、引用和指定图片确实到达输出；检查代表页可读、无静默删料、截断、溢出或错引。仅 block ID、JSON schema、HTTP 200 或文件存在都不算成品通过。
- 对 `invalid_plan` 的当前错误路径给出可复现的安全校验与可读提示，拒绝坏计划、取消和迟到结果不能生成伪成品或覆盖新版本。保留历史原因未知，不补造首轮回复，不靠无限或隐藏重试通过。
- 收敛模型保存／安全输入、能力状态、资料发现／采纳、网页选区／Side Chat、复杂文档保留、媒体完整性、编辑并发、取消／恢复、导出和保存重开中的实际缺口。原生输入／持久凭据必须由当前候选实际验证，不能借独立 host fixture 当作产品通过。
- 审查回归执行边界，处理 36 项失败与其后 crosswalk，修复仍有产品影响的问题并保留发现／通过／失败／skip 数量；解决完整回归的合法执行方式。同步准备可复现构建、匹配源码材料和 Maviso 自己的更新方案。
- **完成条件：** 当前实现的核心生成产物可实际使用，早期原生检查已有结果；每个剩余失败有处理结论，未完成项只限明确的外部前提或下阶段真实闭环，不再以单一 adapter 探测／静态包代替本阶段。证据包含源码／模型／请求账本、输入及输出摘要、代表页、错误和取消结果。


当前App安全配置、Keychain及端到端按阶段二验证；发行／更新按阶段三。历史环境凭据入口不是本次建议的输入方式；按当前安全输入与账本要求执行。

**必须完成的问题：** 当前真实计划到成品、当前候选原生导入／媒体选择／模型保存／导出／保存重开／退出、回归与越界夹具处理、源码／工件一致性、分发材料／签名渠道、GitHub／tag／Release、客户端实际更新与回退、全量权威文档回写。不能以演示、adapter、历史候选或“已打包”代替。

**可明确接受但不能隐藏的限制：** 首轮旧回复未留存导致 invalid_plan 根因不可追溯；任意 DOCX／所有 Office 版本／所有编解码器／任意视频站点／跨模型像素完全一致不作统一保证。前提是当前承诺的核心路径实测可用，未支持项有可读提示、原件／链接退路和验收记录；缺图片导入、核心成品渲染、保存重开或客户端更新不是可用这些限制豁免的缺口。

必要确认在开工核对后一次集中列出：可继续使用的安全测试凭据和请求／费用硬顶；Apple 签名／公证账号与新增费用；GitHub 写入／所需 CI 权限和新增费用；确需改变更新渠道或应用内安装权限的用户选择。已获授权、可逆、范围内的实现／检查不要逐步反复问；仓库公开化、强推／移动已有 tag、删除分支／用户数据、系统安全设置变更仍不是默认授权。真实凭据不从旧泄露值、环境、历史文件或聊天读取／复用，优先正常安全输入或已有无回显 TTY；原生持久 Keychain 使用须有明确范围，测试仅用专用条目并验证清理。401／402 停止，unknown 计入保留，不自动重复可能已扣费请求。

下一轮不要停在计划、离线子集通过或“等用户回来再单开验收任务”。在同一次任务持续三阶段；有真正外部阻塞时给准确动作、目标、已完成结果和一个最小用户步骤，同时完成其他独立工作。受阻不能虚构通过或保证一定一次完成。每次状态改变同步现有接手文档、总体规格／矩阵、三阶段计划、决策／回写要求、验收清单和 release notes；保留原始失败与历史计数，以明确日期和证据路径区分当前状态。最后对所有修改文件独立读回，记录源码／发布操作和证据匹配，不能只更新聊天总结。本文维护任务到文档核验结束为止，不开始下一轮开发。


### 当前阶段状态补记（2026-11-06）

> **历史快照：截至 2026-11-06。** 本节保留当日状态；当前进展见下方 2026-11-07 更新。

- **阶段一（生成／成品）：** 生产 renderer 的离线合成 smoke 已生成 PPTX、PDF、style-guide、DOCX、HTML、Markdown；CJK、`123.40`、表格、引用、图片及 Heiti SC 检查通过。它明确是 synthetic plan。本阶段没有新增真实 provider 请求；历史 DeepSeek 7 次诊断调用仍保留，首轮 `invalid_plan` 原因未知，原始计划未保存，真实 plan→最终工具链成品仍未证明。 合成 run（证据 ID `RENDER-C29-SYNTH`；文件 `SUMMARY.json`）
- **阶段二（当前候选／回归）：** 首个 0.1.2/build 2 候选 ZIP `c9b852ac…`、main `ada2baa9…`、Runtime `ca8dad31…` 的 isolated native run 中，A01 的 synthetic HTML 被选中并点 Open，但 App isolation guard 拒绝；媒体导入和 save/reopen 未运行。Swift selected regression 109/109（integration harness 仅编译，未执行）；Node 441 项的 432 pass/0 fail/9 platform skips 是 wrapper 更新前的历史正向记录。当前源码树首次全量 Node 实跑为 448 项、437 pass、2 fail、9 skip、exit 1：一个执行环境 PATH 未含 `rg`，fake app lifecycle 与清理本身通过，但 smoke script 内部调用 `rg` 时 clean PATH 未包含 `rg`；另一个是测试静态 regex 只接受 `guard let`，源码现用 `guard var` 做隔离保存目标规范化。修正后的 targeted checks 3/3 通过，full rerun 正在进行；这些是测试/执行环境修复，原 exit1 保留。旧 `ca8dad31…` Runtime full smoke 以 status 78 因私有 fontconfig 目录检查失败；源码 wrapper 已改用 job 内新建 0700 fontconfig/cache root，新 stage fingerprint `c29f21c1…` 的 Runtime verify 与完整 mac-smoke 已通过（11 项，Keychain exact cleanup `-25300`）。旧 `ca8dad31…` 失败收据仍保留。 候选 UI 结果（证据 ID `NATIVE-CANDIDATE-1-FAILED`；文件 `RESULT.json`） · Swift 结果（证据 ID `SECURE-REGRESSION-R1-SWIFT-109-HISTORICAL`；文件 `swift-final.log`） · Node 历史结果（证据 ID `SECURE-REGRESSION-R1-NODE-441-HISTORICAL`；文件 `full-node-fixed-result.txt`） · 当前 exit 1 日志（证据 ID `SECURE-REGRESSION-R1-NODE-FIRST-FAIL`；文件 `node-final.stdout.log`） · 命令（证据 ID `SECURE-REGRESSION-R1-NODE-FIRST-FAIL`；文件 `node-final.command.txt`） · exit（证据 ID `SECURE-REGRESSION-R1-NODE-FIRST-FAIL`；文件 `node-final.exit`） · 失败详情（证据 ID `SECURE-REGRESSION-R1-NODE-FIRST-FAIL`；文件 `node-final.result.txt`） · 修正 focused 3/3（证据 ID `SECURE-REGRESSION-R1-NODE-FOCUSED-3`；文件 `node-focused-r2.stdout.log`） · 旧 Runtime smoke 失败（证据 ID `RUNTIME-CA8DAD31-FAILED`；文件 `mac-smoke.json`） · c29 Runtime smoke（证据 ID `RUNTIME-C29-SMOKE`；文件 `mac-smoke-passed-c29f21.json`） · 已绑定 c29 的 runner（证据 ID `RENDER-C29-RUNNER`；文件 `runner-one-shot-generation.mjs`）
- **阶段三（交付）：** 尚无最终 App、客户端成功升级／数据保留／失败恢复／回退的实测包；未创建 tag、GitHub Release 或发布资产。逐项 A01–A26 状态及限制见阶段 checkpoint（证据 ID `LOCAL-CLOSURE-2026-11-06`；文件 `CHECKPOINT.md`）; one-shot runner 已绑定 c29 并完成零请求安全自检及新离线 renderer smoke，原 CLI 命令保持不变；仍无真实计划/replay。

<!-- 2026-11-07-current-stage-refresh -->
### Latest status update (2026-11-07)

- **Stage 1 — generation:** c29 Runtime passed its 11-check macOS smoke, and the existing one-shot runner was rebound to that verified stage without changing the CLI mode. The production renderer passed the offline synthetic-plan checks for PPTX/PDF/style-guide/DOCX/HTML/Markdown, CJK, `123.40`, table, citation and image. At this checkpoint, there was no saved real provider plan or new live request; the subsequent single live plan and artifact audit are recorded below. Runtime receipt（证据 ID `RUNTIME-C29-SMOKE`；文件 `mac-smoke-passed-c29f21.json`） · synthetic render summary（证据 ID `RENDER-C29-SYNTH`；文件 `SUMMARY.json`）.
- **Stage 2 — current candidate/regression:** the second 0.1.2/build 2 candidate uses Runtime c29. Native HTML open, PNG picker import, standard HTML save and same-folder reopen with matching relative assets/sources, Dark-mode content retention, normal exit and cleanup were observed. The AX folder control timed out, so the user selected the exact Output file in the same panel; the post-open snapshot verified the saved result. This is bounded evidence, not a fully automated acceptance. The first candidate’s HTML-import refusal remains historical. Latest full Node suite: 448 tests, 439 pass, 0 fail, 9 platform skips, exit 0; source-status notes the two docs-only link edits after its path-only snapshot. Candidate result（证据 ID `NATIVE-CANDIDATE-2`；文件 `RESULT.json`） · saved files（证据 ID `NATIVE-CANDIDATE-2`；文件 `SAVED-FILES.json`） · preflight（证据 ID `NATIVE-CANDIDATE-2`；文件 `PREFLIGHT.json`） · Node result（证据 ID `SECURE-REGRESSION-R1-NODE-FINAL`；文件 `node-final-r2.result.txt`） · skip list（证据 ID `SECURE-REGRESSION-R1-NODE-FINAL`；文件 `node-final-r2.skips.txt`）.
- **Regression and update status (source HEAD `1148b600`):** the full Node suite passed 448 tests, 439 pass/0 fail/9 platform skips (evidence ID `SECURE-REGRESSION-R1-NODE`, file `node-final-r2.result.txt`); the full Swift suite passed 110/110 `MavisoNativeTests` (ID `SECURE-REGRESSION-R1-SWIFT`, file `swift-final-r2.result.txt`; integration harness compiled but did not run). Node used the existing `dist` helper binaries; the c29 Runtime smoke is separately recorded as ID `RUNTIME-C29-SMOKE`, file `mac-smoke-passed-c29f21.json`. Third candidate: ZIP digest prefix `c10cebd0…`, main executable prefix `851f884f…`, Runtime fingerprint `c29f21c18a13d1044e7ff5f0ae8e9b6c2bc36f326ce5468c138b58191da92c3b`; artifact record ID `20261106-delivery-updater`, file `rootfix-source-and-artifact-manifest.json`, SHA-256 `37f9ea6730be763720b41d80974c5e50e5b2f3a7a68e5343288fee7de92596af`. Tampered-signature rejection passed with the prior version and data digest unchanged (same ID, file `helper-negative-rootfix.json`). The manual private-download and client-signature installation path is implemented. In isolation, the helper returned exit 0 and the app rollback menu reported `rolledBack`; the corrected receipt binds the observed live `0.1.2 build 2` bundle on disk to main SHA `851f884f…` and the restored `0.1.1` bundle to `8310f0dd…`, with the synthetic sentinel unchanged. A separate isolated reopen of the restored old binary exited and cleaned up successfully; rollback itself does not relaunch it. The old `0.1.1` copy had no updater menu, so its update used the helper bootstrap; this does not verify an ordinary installer-menu update or touch the normal user profile. Evidence ID `20261106-delivery-updater`: `helper-update-rollback-rootfix.json` SHA-256 `7a06d6cbda1f6bdfcbf632b5ca29bce2e807dedfa5a800ef45b5954d1cc3b37d`; `helper-old-reopen-rootfix.json` SHA-256 `63b45440ecfedd502a305bdd6e63c50a1da55d0f082d363da6edb49dc9b1ed97`; tampered-signature rejection `helper-negative-rootfix.json` SHA-256 `0e1d1dfa87d4f37923dadfd9bce03d465d8e383bd8690dbae37d9718153d5eb9`; candidate manifest `rootfix-source-and-artifact-manifest.json` SHA-256 `37f9ea6730be763720b41d80974c5e50e5b2f3a7a68e5343288fee7de92596af`. User-accepted route: private GitHub manual download followed by client signature verification/install, free-only CI, and no Apple Developer ID/notarization or formal public distribution. Apart from the single Stage 1 dispatch documented below, no additional real provider requests were made for this checkpoint. Production/real-user-data update, tag, Release, and publication remain unverified.
- **Stage 3 — delivery:** corrected evidence confirms the isolated helper update and app rollback on a temporary `0.1.1` copy; production and real-user-data update remain unverified. The user-accepted channel is private GitHub manual download with client signature verification/install, free-only CI, and no Apple notarization/formal public distribution. No tag, Release, or publication is verified. Current A01–A26 evidence status and limits: latest checkpoint（证据 ID `LOCAL-CLOSURE-2026-11-06`；文件 `CHECKPOINT.md`）.

### Stage 1 real-plan renderer checkpoint (2026-11-07)

Evidence ID: STAGE1-RENDER-20261107-R1. One DeepSeek Flash request returned HTTP 200 with one dispatch and no retry. Accounting is 17 prior confirmed plus this request = 18 confirmed; 16 unknown remain reserved; 34 counted of the 100-request cap. The recorded maximum output was 512 tokens and cost ceiling US$0.31; actual charge is not asserted.

The saved validated plan byte SHA-256 is f01de123b326b964a969c1b15388839d3292cc6647708d4b96d8a0ad12bfdb55. The renderer's compact object SHA-256 is f14e9f0444e9e53d9f61f7cd685bfad8bdbe5a51ca083a4b31ddecea6376f5b7; all five format ledgers bind that same object. The plan retains the required source-block references. Its contains123_40=false result is expected because the plan references block-t and the materializer reads the exact table from the adopted input snapshot.

The original run produced PPTX, DOCX, PDF, HTML and Markdown plus the PPTX style guide. An independent check matched all 54 output-file hashes to the durable format ledger; all five PDFs contain CJK and exact 123.40, and the page-to-style-guide mappings match the actual plan. The original SUMMARY passed=false is preserved: its former check incorrectly expected the synthetic page ID page-table. This does not certify App UI generation.

A zero-request replay attempt stopped before rendering because a regenerated input snapshot hash differed; the image hash matched. prepareMedia writes a per-run verification.checkedAt timestamp into the hashed snapshot. The original snapshot bytes were not retained, so the exact guard remains in place and no replay pass is claimed. No second provider request was sent.

<!-- 2026-11-07-current-request-ledger -->
### 2026-11-07 request ledger update

The 2026-11-06 seven-dispatch adapter matrix remains historical. One later authorized DeepSeek Flash plan request returned HTTP 200 with one dispatch and no retry; cumulative accounting is 18 confirmed, 16 unknown retained, 34/100 counted. The saved plan and independent artifact audit are recorded under STAGE1-RENDER-20261107-R1. Candidate 3 native model view was read-only: no saved connection was present, no key was entered, and save was disabled. The native flow sent no provider request; it does not verify credential persistence or current App generation.
