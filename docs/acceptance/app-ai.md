# Production AI workflow acceptance

> **最新当前候选门槛见末尾2026-11-06最终闭环清单。** 下方10月历史真实／合成workflow结果不是当前notice候选的App端到端通过。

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

## 2026-11-06 最终候选原生／成品闭环验收清单

本次只回写文档，不开发、不运行测试／App、不调用真实服务、不提交、不 push、不创建 tag 或 Release。下一轮是本次更新的最终收尾任务：在同一次开发任务内持续完成下列三阶段及实际交付，不再把每个验收子项拆成新的用户任务。无法控制的外部前提须如实报告，不能保证一次必然完成，也不能把“离线包已生成”当作完成。

> **历史快照：截至 2026-11-06。** 下列 HEAD、工作树、build 与 updater 观察仅记录当日状态；当前进展见后文 2026-11-07 更新。

当前源码入口：`仓库根目录`，分支 `codex/a-product-baseline-20261105`；本次只读核对 HEAD 为 `7f2ab63407f56d20a0feb923b60b28939c8e3983`，修改前工作树干净。下一轮开工须重新核对，不能覆盖并发或未提交工作。

2026-11-06 DeepSeek 证据已核对 `REPORT.md` 和三份脱敏 `ledger.jsonl`：7 次 dispatch、7 个 HTTP 200、0 次自动重试；官方模型目录、流式精确文本、合成图片、官方 Search、Fetch、生产结构化规划六类场景各有通过证据。首轮规划业务失败 `invalid_plan` 保留，原始回复未保存，具体原因不可追溯；独立结构化诊断成功不抹去失败。计划保留 `block-p`／`block-t` 引用但没有直接重复 `123.40`，未验证本轮真实计划经生产渲染器生成的最终成品，更未验证当前候选 App 的原生端到端。历史或离线 renderer 成功不能代替这个闭环。

证据位置：证据 ID `DEEPSEEK-PROVIDER-2026-11-06`（文件 `REPORT.md` 及 `runs/` 下三份脱敏账本），以及工作树 `docs/acceptance/model-api.md`。7/100 是该轮请求范围的记录，不是账户余额，也不重置旧轮 unknown 预留；下一轮先核对可沿用的范围、账本和费用边界，不能自动把剩余 93 次解释为任意调用授权。

当前 notice 内部候选仍为 0.1.1 build 1，包 SHA256 `ba8586504e9459d114f97293d75337893c3d95801452a678a68589fad98a2b55`，主程序 SHA256 `8310f0dde91e0b58ec48ba7f1743e0f030d8d0fe6e4fcfbcc2abdec8d22157a0`；详见接手记录 §18。它绑定较早产品输入 `ccb7b712…` 和后续 notice 变更，不是 HEAD 自动重编的证明。最终如生产输入改变，必须重建、重绑源码／Runtime fingerprint／工件摘要并验收；仅文档／测试变化也须写明与二进制的差别。

完整套件尚未重新跑通：历史 436 项中 388 通过、36 失败、12 skipped。后续定向子集及历史失败 crosswalk 不能改写成全套通过；旧全量命令曾触及带 `ps` 的自有进程夹具，排除参数还曾放错位置。下一轮须先审查测试副作用、修正测试选择／执行边界，再运行与最终产品相关的完整安全回归；未经批准的进程查询／App／网络／Keychain 不能隐藏在测试中。无法跑的项目明确列明原因与产品影响，不以静默 skip 或减少发现数补绿。

**原生检查尽早开始：** 开工先核对工作树、当前可用 App 路径／版本／二进制摘要和实例归属，紧接着检查电脑操作工具状态；安全隔离条件具备后优先启动一次最小原生窗口／工作区检查，尽早发现窗口绑定、启动参数、文件面板和权限问题，不等离线开发、所有打包都做完。先用身份可证的现有候选作有限检查，最终改变的包仍需重验。若现有包不能安全隔离，先修正受支持的启动配置或准备隔离候选；不关闭保护，不触碰真实用户数据。发生阻塞立即报告“哪个动作、哪个 App、实际错误、已执行到哪里、最小用户步骤”，同时继续不依赖它的实现、渲染、来源和文档工作。

CUA 就是让模型操作电脑的工具。上一次电脑操作请求被中止，但记录没有明确的结束结果。这是测试工具记录不完整，不等于 Maviso App 故障；目前也没有证据证明那次请求至今仍在队列里。旧文档要求“必须找平台人员开内部证明才可继续”的文字属于当时的保守执行约束，不再作为已核实的产品强制要求。

下一轮先通过正常可用接口检查结束／取消记录、待确认提示及当前现场，判断能否用全新自有实例、私有合成数据和精确窗口身份安全隔离复测；能证明安全隔离时记录依据后做一次最小复测。不要盲目重发旧调用，不重复结果不明的输入，也不能绕过明确的用户／系统拒绝。只有确实不能排除未知动作影响本次现场时，暂停相应桌面动作，并继续其他独立工作；不要把所有开发永久挂在找不到的内部状态上。

若确需用户操作，给一个步骤：请回到那次电脑操作的提示，若仍有“取消／结束”按钮就点一次，并正常关闭那次专用测试窗口，然后回复“已结束”。没有可见提示时不要要求用户找 request ID 或理解底层队列；报告具体工具缺口和可安全实施的替代检查条件，不把假设写成已确认仍在排队。不得关闭归属不明的用户应用。

| 必需项 | 已有证据／本轮边界 | 下一轮完成条件与证据 |
|---|---|---|
| A01–A03 本地文档、目录和布局 | 有离线回归；新候选原生流程未验 | 无模型仍能导入编辑；目录完整；拖宽／折叠／窄窗可操作，实际窗口记录 |
| A04–A05 复杂 DOCX | 有 fixture／Office 子项；不等于任意无损 | 表格、图片、合并／嵌套、脚注等逐项核对；不支持对象定位并保留原件，实际样例输出 |
| A06–A08 选区、网页与多页聊天 | 有边界回归，最终前台未验 | 多行选区引用准确，Esc／滚动／导航无旧引用，各页状态保留 |
| A09 显式采纳 | DeepSeek Search／Fetch adapter 已通过 | 当前 App 未采纳材料排除；已采纳材料来源、引用与生成可追踪 |
| A10–A13 媒体状态及共享引用 | 有合成／CLI，真实 UI 和下载范围未验 | 轨道／长度／损坏／取消实测；未知完整性不升级，移除一处不删其他引用或原件 |
| A14–A15 模型能力与密钥目的地 | 7 请求覆盖六类 adapter；不是设置／Keychain UI | 当前候选安全输入、模型选择和保存读回；图片不支持独立提示；改 Base URL 不复用旧密钥，无日志／导出泄漏 |
| A16–A17 主题与成品色板 | 有主题／renderer 子项 | 当前 App 的 Light／Dark 草稿保留；暗色预览不改变成品色板 |
| A18–A19 冲突、并发、取消 | 有合成回归；当前真实生成未验 | 不静默删必留内容；输入版本固定，迟到／取消结果不覆盖新稿；invalid_plan 安全失败 |
| A20–A22 成品与素材移动 | 本轮真实计划尚未渲染；旧离线输出有限 | 当前规划→生产渲染→PPTX／DOCX／PDF／style-guide；数字123.40／图表引用可见，嵌入／链接策略明确；HTML／MD携素材移动可读 |
| A23–A25 外部修改、降级、恢复 | 有回归／策略；最终入口未验 | 实际外部编辑冲突不覆盖；降低透明度可操作；清缓存后重开不依赖私有项目状态 |
| A26 跨模型续页 | 旧示例不等于永久一致 | 用成品／代表页／风格说明验证可复用规则并记录偏差；新模型或付费服务仅在授权范围内，否则明确未覆盖，不伪造跨模型一致 |
| R01 源码／工件／回归 | 当前 HEAD 与旧二进制不是自动同一构建 | 最终提交、编译输入、版本、包摘要、测试发现／pass／fail／skip 一一对应；越界夹具已合法处理 |
| R02 来源／许可／签名 | notice候选有静态包和37 pin；ad-hoc未公证 | 匹配分发组件的源码／notices／构建材料；最终选定渠道的签名、公证、下载安装验证 |
| R03 GitHub／tag／Release | 11/7 已 API 确认私有分支同步到 cac837f8…；private=true，main 未变，0 tags／Releases／Actions runs；无发布 | 安全同步、唯一新tag、Release及资产链接／摘要实际核实；不改仓库可见性，不覆盖旧版本 |
| R04 客户端更新／回退 | 11/6 快照：未发现 updater 接入；11/7：私有包验签安装及临时 0.1.1 副本 helper 更新／App 回退、旧版单独重开已验；真实用户资料／普通 installer menu 未验 | 实现用户所需的客户端更新并实测旧→新、数据保留、失败保留旧版和回退；条件不足须列缺项和方案交用户决定，不能默认仅手动覆盖就算完成 |
| R05 回写与可使用交付 | 当前证据和权威文档正在回写；完整用户流程及可发布资产未交付 | 所有结果回写权威文件，提供用户操作说明、最终资产、已知限制、剩余外部条件；正常用户能实际完成主流程 |

按照现有三阶段计划持续完成，不为每个A项另开任务。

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
- **Regression and update status (source HEAD `1148b600`):** the full Node suite passed 448 tests, 439 pass/0 fail/9 platform skips (evidence ID `SECURE-REGRESSION-R1-NODE`, file `node-final-r2.result.txt`); the full Swift suite passed 110/110 `MavisoNativeTests` (ID `SECURE-REGRESSION-R1-SWIFT`, file `swift-final-r2.result.txt`; integration harness compiled but did not run). Node used the existing `dist` helper binaries; the c29 Runtime smoke is separately recorded as ID `RUNTIME-C29-SMOKE`, file `mac-smoke-passed-c29f21.json`. Third candidate: ZIP digest prefix `c10cebd0…`, main executable prefix `851f884f…`, Runtime fingerprint `c29f21c18a13d1044e7ff5f0ae8e9b6c2bc36f326ce5468c138b58191da92c3b`; artifact record ID `20261106-delivery-updater`, file `rootfix-source-and-artifact-manifest.json`, SHA-256 `37f9ea6730be763720b41d80974c5e50e5b2f3a7a68e5343288fee7de92596af`. Tampered-signature rejection passed with the prior version and data digest unchanged (same ID, file `helper-negative-rootfix.json`). The manual private-download and client-signature installation path is implemented. In isolation, the helper returned exit 0 and the app rollback menu reported `rolledBack`; the corrected receipt binds the observed live `0.1.2 build 2` bundle on disk to main SHA `851f884f…` and the restored `0.1.1` bundle to `8310f0dd…`, with the synthetic sentinel unchanged. A separate isolated reopen of the restored old binary exited and cleaned up successfully; rollback itself does not relaunch it. The old `0.1.1` copy had no updater menu, so its update used the helper bootstrap; this does not verify an ordinary installer-menu update or touch the normal user profile. Evidence ID `20261106-delivery-updater`: `helper-update-rollback-rootfix.json` SHA-256 `7a06d6cbda1f6bdfcbf632b5ca29bce2e807dedfa5a800ef45b5954d1cc3b37d`; `helper-old-reopen-rootfix.json` SHA-256 `63b45440ecfedd502a305bdd6e63c50a1da55d0f082d363da6edb49dc9b1ed97`; tampered-signature rejection `helper-negative-rootfix.json` SHA-256 `0e1d1dfa87d4f37923dadfd9bce03d465d8e383bd8690dbae37d9718153d5eb9`; candidate manifest `rootfix-source-and-artifact-manifest.json`, SHA-256 `37f9ea6730be763720b41d80974c5e50e5b2f3a7a68e5343288fee7de92596af`. User-accepted route: private GitHub manual download followed by client signature verification/install, free-only CI, and no Apple Developer ID/notarization or formal public distribution. Apart from the single Stage 1 dispatch documented below, no additional real provider requests were made for this checkpoint. Production/real-user-data update, tag, Release, and publication remain unverified.
- **Stage 3 — delivery:** corrected evidence confirms the isolated helper update and app rollback on a temporary `0.1.1` copy; production and real-user-data update remain unverified. The user-accepted channel is private GitHub manual download with client signature verification/install, free-only CI, and no Apple notarization/formal public distribution. No tag, Release, or publication is verified. Current A01–A26 evidence status and limits: latest checkpoint（证据 ID `LOCAL-CLOSURE-2026-11-06`；文件 `CHECKPOINT.md`）.

### Stage 1 saved-plan renderer checkpoint (2026-11-07)

Evidence ID: STAGE1-RENDER-20261107-R1. One live model plan was accepted and rendered through the production generation pipeline. Its required blocks and source image were retained; all 54 artifact hashes match the original durable ledger, including PPTX, PDF, style guide, DOCX, HTML and Markdown. The ordered style-guide page/block map, editable tables, exact 123.40, citations, image, CJK text and five PDF text extractions passed independent checks. The plan itself contains block references rather than copied table values, so the source value is verified in the materialized outputs.

The original run summary remains passed=false because an old evidence check hard-coded a synthetic page ID; the actual saved plan map was verified independently. A zero-request replay was refused when the rebuilt snapshot hash differed due to per-run verification.checkedAt metadata. No second provider call was made. This is renderer evidence, not current App UI generation or overall AI acceptance.

<!-- 2026-11-07-candidate3-native-boundary -->
### 2026-11-07 candidate 3 native synthetic flow

Evidence ID 20261107-candidate3-native-synthetic; receipt SHA-256 d50dc4f31753a8bb8b69311260a9dbab82fee17c73fb5769491bdb0503980fcd. The isolated 0.1.2 build 2 candidate opened generated synthetic HTML, imported a generated PNG through the native media picker, saved HTML and reopened it in the same isolated app with relative image/source references visible; Dark mode stayed selected. Normal app/Worker exit and owned-root cleanup passed.

The reopen selection was user-assisted after the accessibility folder control timed out. Editing was not verified. The model view was read-only, no key was entered, save was disabled, and the native run made no provider request. No normal profile or Keychain contents were read. This is bounded document/media evidence, not app generation or credential persistence.

### 2026-11-10 native AI boundary

The isolated 0.1.2/build 2 UI run used an unconfigured, read-only model view. No key was entered, no Keychain setting was saved, and no provider request was made. A separate direct launch of the preceding 0.1.3/build 3 pair (main SHA-256 `92a387c34b3fcabc1658ea0f630a648c4accc2330af177d7c30efa917d7c16ca`) passed synthetic HTML edit, PNG insert, save, and reopen with `123.40` (receipt `TARGET-DIRECT-REOPEN-RECEIPT.json`); this was not an updater install and did not exercise AI. The newer root-fix candidate uses main SHA-256 `fdecef3df8f6dd02e0012f48a65e0fa244235c8e9518dab0fad349bb219d0a51`, with its updater UI handoff still pending. Neither document pass exercises current AI settings, secure credential persistence, generation, or export through the app. Those AI acceptance items remain open. Evidence is recorded under `20261110-candidate3-native-isolated-early` and `20261110-updater-home-only-aborted`.

### 2026-11-10 final local boundary update

- The exact 0.1.3/build3 candidate passed the isolated native document edit/import/save/reopen flow; four relative resources resolved and provider requests were zero (`TARGET-HOMEPATH-CLEAN-DIRECT-REOPEN.json`).
- The normal-menu update, manual rollback, bad-signature rejection, and separate disposable startup-health rollback have bounded local receipts; see [`docs/native-local-handoff.md`](../native-local-handoff.md#2026-11-10-final-local-qa-and-safety-checkpoint). These results do not establish real-key persistence or a public release.
- Synthetic-only Keychain save timed out while the main thread waited on macOS login Keychain UI. The exact test item was absent, no provider request occurred, and the private profile was cleaned. No real key or paid API was used.
- The 2026.10.26 yt-dlp runtime concern remains a release blocker. A disposable arm64 binary/source proof with Shahid omitted passed the tested boolean-only patterns, but public-media smoke, pinned Runtime integration, and release provenance are incomplete; the existing candidate still uses the original pin.


## 2026-11-10 combined candidate model-boundary update

The current local candidate is bound to App source `6dc8aaf` (main `9d730915…`, ZIP `d4e251de…`, manifest `4bfc3d15…`, Runtime fingerprint `7e889c6b…`). Its document edit/PNG/save/reopen receipt is `NATIVE-UI-DOCUMENT-ACCEPTANCE-20261110.json` (`12aa2f84…`).

The ordinary desktop-process attempt did not establish private app-data isolation: CUA launched it without private `CFFIXED_USER_HOME` or argument overrides; main used login HOME and Worker ran outside the synthetic profile. Default unsaved config and recovery-count badge (13) were visible; the badge was not opened. No key input, document open, generation/discovery action, or observed Keychain operation occurred; the app exited. This attempt is invalid as an isolation pass and may have read startup metadata. Explicit isolated mode worked in the separate document-acceptance path. The formal credential UI retry (`FORMAL-CREDENTIAL-UI-RETRY-20261110.json`, SHA prefix `0e571558…b2d3`) timed out at the native secure sheet after click; bridge count remained baseline 3, so no credential update dispatched. Synthetic seed/readback/cleanup passed, `updateCount=0`, Worker/session cleanup completed, and real API requests were zero. Shipped-App secure save/readback and real provider acceptance remain unverified.

The exact menu update and manual restore passed; the latest invalid signature was rejected before helper/swap (updater receipt `NATIVE-UPDATER-ACCEPTANCE-20261110.json` (SHA-256 `22aa02b3cff17fd93b7a63ec74f06fdce0f0bf8abb09edea9c7f44f434befed8`); cleanup confirmed). Engineering’s test-only fixes in `tests/native/model-discovery-boundary.test.mjs` and `tests/ui/workspace.test.ts` passed 6/6. Final isolated serial suite on the copied signed candidate is 444/456 passed, 3 failed, 9 skipped: HLS missing-fragment `missingRequests` at 60.3s, proxy/private-segment media-tool timeout at 62.0s, and Worker-descendant SIGTERM marker not ready at 5.1s. Focused clean-Runtime HLS retry passed 3/3 after warm-up (60.03s), proxy/private-segment passed in the earlier serial run (93.5s), and focused isolated SIGTERM passed 2/2. Full suite remains non-green. App AI/model acceptance remains bounded to the evidence above.

### 2026-11-10 final serial test readback

Engineering’s isolated serial suite on the copied signed candidate completed in 142s: 456 total, 444 passed, 3 failed, 9 skipped. Remaining failures: HLS missing-fragment request absent at 60.3s; authenticated proxy/private-segment media tool timed out at 62.0s; Worker-descendant SIGTERM child-start marker missed at 5.1s. The two test-only assertion fixes passed 6/6. Focused clean-Runtime HLS retry passed 3/3 after warm-up (actual 404/recovery), the proxy/private-segment case passed in an earlier serial run (93.5s), and focused isolated SIGTERM passed 2/2. Full-run timing cause is unconfirmed; no production timeout was changed and no further full retry is planned. The full suite is not green.


### 2026-11-10 final App AI and UI boundary

On exact package main 9d730915… / ZIP d4e251de…, A16 Light→Dark→Light retained the unsaved synthetic draft sentinel and selected text in isolated mode (receipt NATIVE-A16-THEME-RETENTION-20261110.json, SHA-256 9b9ab28ef61233e1aaaff76c6ce846b9bbade63a57640ef162cbae230f9a88b7). The secure credential sheet was opened and canceled in isolation; no credential was submitted and the exact synthetic item was absent after cleanup (NATIVE-SECURE-CREDENTIAL-UI-20261110.json, SHA-256 db918dcd29b4ce2e99ce9b3af8644e266c25b1407cd4ee082071df62d82ceaca). Secure save/readback remains unverified. The separate formal retry timed out before secure-entry dispatch; accepted bridge count stayed at baseline and no provider call occurred. A04–A05 remain not App-verified. See docs/native-local-handoff.md for package and regression boundaries.

### 2026-11-10 exact e395 App and provider boundary

The current staged package is 0.1.3/build3 from source cee011c, main e86a37b9c8bc99483e2125875866e3758d4e0e2d774ec5c8c260ff8e73e30934, ZIP e395be0f7cdeb3be81a2ba963c571d636c3cfe97f04a473526510e5490e588ae, manifest 148b9da01c496bebb2e84b5bb109024aa6dc83b7761be4f6c7cdef153c772832, Runtime c099008cff054017a4cda1717572eed7102c3d9c32341a34587cbf18aedf212e. Native launched the exact app in isolated mode and observed the scoped PID/Worker and ready marker; CUA then returned cgWindowNotFound. No UI control or document/model/update/key action was taken, and cleanup was confirmed (receipt SHA-256 e7616937fee1508f6d9b7f1d87b67284f107b1effc81be8f7e215bf82fb7ba57). This is no UI acceptance. Earlier d4e251de… document/update/A16 receipts bind to the prior Runtime and cannot be carried over.

One App test is authorized with a US$0.62 cap. No usable credential was securely entered, so no provider request or charge occurred. Secure credential save/readback remains unverified. The independent Runtime mac-smoke receipt for fingerprint c099… proves only an exact synthetic Keychain add/read/sandbox-denial/delete/absence sequence; it is not App UI or real credential evidence.

The prior STAGE1-RENDER-20261107-R1 records one authorized historical plan and a 54/54 artifact hash audit, but the raw SUMMARY remains failed and exact saved-plan replay stops before rendering because the original snapshot bytes are unavailable and verification.checkedAt changes the input snapshot. There is no current-candidate one-shot/replay result. A04–A05 remain not verified in the App; see the dated A01–A26 matrix in docs/specification.md.

The corrected exact-package serial suite is 459 total / 448 passed / 2 failed / 9 skipped. The remaining failures are bounded synthetic child-process startup timeouts under engineering review; the full suite is not green. The earlier default-concurrency run with a missing App fixture path is invalid harness evidence.


See the c099 source-addendum readback in docs/native-local-handoff.md: the offline 43-pin addendum SHA-256 is 1535fb28d8a83332c19c04a913af98b0e8834a04a47e7cd8c025a6a3120dd953; it excludes the separately scoped LibreOffice source archive and does not change the signed App ZIP.

### Final exact-App serial result — 2026-11-10

Exact e395 isolated serial run completed 459 total / 450 pass / 0 fail / 9 platform skips in 102.8s (receipt SHA-256 f08d6b36946341742a758037fdd0825c184fbe0e64cbabfc6d5ae8a81a394128). Two earlier synthetic startup timeouts did not reproduce without concurrent load; timing cause is not conclusively proven. The CUA launch still used no controls; current package UI and secure credential save/readback remain unverified. No model/provider call occurred. Python framework canonical-signature verification remains open.



### Python.framework strict-signature readback — 2026-11-10

On the exact e395 App, whole-bundle deep strict verification exits 0, but standalone strict verification exits 1 for Python.framework, Versions/3.14, and Versions/3.14/Python. Each reports the same condition: the code has no resources although its signature indicates resources should be present. The Resources symlink resolves to the existing Versions/3.14/Resources/Info.plist. Receipt SHA-256 f1519675e81a422edb433d474e1c3a09be28ed151cf72157912f4253a7ecbb57. At the e395 checkpoint, Engineering was investigating a disposable correction; the signed e395 App and build stage remained unchanged. This was a release blocker for e395. The signer-gated d279 candidate later passed strict framework and whole-App checks; e395 itself remains unchanged. See the latest checkpoint for current release gates.

### 2026-11-10 signer-gated candidate acceptance boundary

The current 0.1.3/build3 ZIP `acece7fdbad8fb0e106504386d11ca8979e00886a721adf92d03d47b2d9834ed` passed package, strict-signature, closure, and 14/14 loopback-media checks. It has no GUI launch, so current App UI, credential, and provider acceptance remain open. The e395 CUA bind failure and 450/0/9 suite apply only to e395. Full candidate identity and staging correction receipt are in docs/native-local-handoff.md.


### 2026-11-10 latest rollback-recovery build

The latest local package is 0.1.3/build3 from `e3f37fd`, ZIP `7828a8c0…`, main `c7c0379d…`, manifest `df7fe4ed…`. Exact archive preflight, manifest signature, strict/privacy checks, Runtime smoke/preservation, and focused rollback tests passed. No App UI was bound or interacted with, and the recovery modal was not exercised. Document, secure credential, generation/provider, and source-bound release acceptance remain unverified. The older d279/acece7 candidate is historical and supplies no acceptance evidence for this package. See docs/native-local-handoff.md for receipts.

One isolated startup/exit check on this package passed with exact ready/bundle identity and Worker/session/private-staging cleanup; it did not bind a UI window or exercise the menu/modal. Receipt SHA-256 `445d478d3d194139f668d22e86de35c8e302735bc63416447aba2ac865e262b8`.


### 2026-11-10 automatic-install recovery candidate

The latest local 0.1.3/build3 candidate is ff9d3b8 / ZIP `b98c90d1…` / main `620de5b3…` / manifest `e5674099…`. Static package checks and focused rollback tests passed 10/10; one isolated startup/exit completed with cleanup. No UI binding, menu, or modal was tested. App document, credential, generation/provider, and source-bound release acceptance remain open. The manual-recovery alert is distinct from the untested pre-existing lack of notice after a successful automatic rollback. The e3f37fd candidate is historical; see docs/native-local-handoff.md for exact receipts.
