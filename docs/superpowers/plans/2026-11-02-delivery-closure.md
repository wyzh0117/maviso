# Maviso 0.1.1 delivery closure plan

> **当前计划已更新为末尾 Final three-phase delivery。** 既有勾选任务和Global constraints是当时执行记录；新用户已把最终GitHub／tag／Release／客户端更新纳入下一轮范围。本轮只文档，不执行。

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

**历史分组 1 — Offline baseline and platform closure**

- The selected synthetic, source, build and relocated CLI checks are recorded; keep their historical failures and limits intact. This round's additional offline regressions and explicit exclusions are recorded in the local handoff §18.
- The original CUA request remains unknown until the platform or original CUA host correlates it and returns terminal request/elicitation state, whether native work was dispatched and its terminal/cancel acknowledgement, and confirmation that no queued late work remains.
- Until that evidence exists, continue only documentation and static review independent of the target App. Do not bind, launch, attach to, or operate either Maviso target in the shared desktop CUA session.

**历史分组 2 — Isolated no-provider candidate UI**

- Entry condition: Phase 1 platform closure is recorded and the exact candidate identity is refreshed in the local handoff.
- Then use the existing no-provider acceptance checklist (evidence ID 20261106-codex-resume/package, file NO-PROVIDER-ACCEPTANCE-CHECKLIST.md) with a fresh isolated scope and synthetic documents/images only. Record actual window identity, native picker/import, saved-byte and HTML round-trip results, and normal cleanup.
- No provider calls or credential entry belong in this phase. Synthetic module tests or CLI success do not replace the candidate's actual UI evidence.

**历史分组 3 — Real provider and release review**

- The only current provider proposal is a two-request text preflight: one model-list request and one short synthetic text completion, with a two-request cap and proposed US$2 cap. It is not authorized; the actual candidate model selection, Base URL, final route, ledger enforcement, secure credential path and user approval are all prerequisites. See [the project decision record](../../../../../Maviso_开发文档_v1.0_20261027.md) §18.0.
- The separate image/research/structured-generation/error-and-cancel workflow in `FormalLiveGate` can make up to 16 requests and includes additional service routes. Its model, route, fees and budget have not been separately verified or approved. Do not fold it into the text preflight proposal.
- Start either workflow only with a fresh, specifically authorized credential path, confirmed request budget and durable attempt accounting. Historical remaining-budget estimates are not new authorization. Stop further dispatch on 401/402 and reserve unknown calls.
- Keep actual provider behavior, formal signing/notarization, runtime source provenance, license/notice review and final package acceptance as separate gates. Do not claim a completed release from a provisional package or selected offline tests.

## Final three-phase delivery（2026-11-06，当前唯一阶段划分）

本次只回写文档，不开发、不运行测试／App、不调用真实服务、不提交、不 push、不创建 tag 或 Release。下一轮是本次更新的最终收尾任务：在同一次开发任务内持续完成下列三阶段及实际交付，不再把每个验收子项拆成新的用户任务。无法控制的外部前提须如实报告，不能保证一次必然完成，也不能把“离线包已生成”当作完成。

> **历史快照：截至 2026-11-06。** 下列 HEAD、工作树、build 与 updater 观察仅记录当日状态；当前进展见后文 2026-11-07 更新。

当前源码入口：`仓库根目录`，分支 `codex/a-product-baseline-20261105`；本次只读核对 HEAD 为 `7f2ab63407f56d20a0feb923b60b28939c8e3983`，修改前工作树干净。下一轮开工须重新核对，不能覆盖并发或未提交工作。

2026-11-06 DeepSeek 证据已核对 `REPORT.md` 和三份脱敏 `ledger.jsonl`：7 次 dispatch、7 个 HTTP 200、0 次自动重试；官方模型目录、流式精确文本、合成图片、官方 Search、Fetch、生产结构化规划六类场景各有通过证据。首轮规划业务失败 `invalid_plan` 保留，原始回复未保存，具体原因不可追溯；独立结构化诊断成功不抹去失败。计划保留 `block-p`／`block-t` 引用但没有直接重复 `123.40`，未验证本轮真实计划经生产渲染器生成的最终成品，更未验证当前候选 App 的原生端到端。历史或离线 renderer 成功不能代替这个闭环。

证据位置：证据 ID `DEEPSEEK-PROVIDER-2026-11-06`（文件 `REPORT.md` 及 `runs/` 下三份脱敏账本），以及工作树 `docs/acceptance/model-api.md`。7/100 是该轮请求范围的记录，不是账户余额，也不重置旧轮 unknown 预留；下一轮先核对可沿用的范围、账本和费用边界，不能自动把剩余 93 次解释为任意调用授权。

当前 notice 内部候选仍为 0.1.1 build 1，包 SHA256 `ba8586504e9459d114f97293d75337893c3d95801452a678a68589fad98a2b55`，主程序 SHA256 `8310f0dde91e0b58ec48ba7f1743e0f030d8d0fe6e4fcfbcc2abdec8d22157a0`；详见接手记录 §18。它绑定较早产品输入 `ccb7b712…` 和后续 notice 变更，不是 HEAD 自动重编的证明。最终如生产输入改变，必须重建、重绑源码／Runtime fingerprint／工件摘要并验收；仅文档／测试变化也须写明与二进制的差别。

完整套件尚未重新跑通：历史 436 项中 388 通过、36 失败、12 skipped。后续定向子集及历史失败 crosswalk 不能改写成全套通过；旧全量命令曾触及带 `ps` 的自有进程夹具，排除参数还曾放错位置。下一轮须先审查测试副作用、修正测试选择／执行边界，再运行与最终产品相关的完整安全回归；未经批准的进程查询／App／网络／Keychain 不能隐藏在测试中。无法跑的项目明确列明原因与产品影响，不以静默 skip 或减少发现数补绿。

CUA 就是让模型操作电脑的工具。上一次电脑操作请求被中止，但记录没有明确的结束结果。这是测试工具记录不完整，不等于 Maviso App 故障；目前也没有证据证明那次请求至今仍在队列里。旧文档要求“必须找平台人员开内部证明才可继续”的文字属于当时的保守执行约束，不再作为已核实的产品强制要求。

下一轮先通过正常可用接口检查结束／取消记录、待确认提示及当前现场，判断能否用全新自有实例、私有合成数据和精确窗口身份安全隔离复测；能证明安全隔离时记录依据后做一次最小复测。不要盲目重发旧调用，不重复结果不明的输入，也不能绕过明确的用户／系统拒绝。只有确实不能排除未知动作影响本次现场时，暂停相应桌面动作，并继续其他独立工作；不要把所有开发永久挂在找不到的内部状态上。

若确需用户操作，给一个步骤：请回到那次电脑操作的提示，若仍有“取消／结束”按钮就点一次，并正常关闭那次专用测试窗口，然后回复“已结束”。没有可见提示时不要要求用户找 request ID 或理解底层队列；报告具体工具缺口和可安全实施的替代检查条件，不把假设写成已确认仍在排队。不得关闭归属不明的用户应用。

**原生检查尽早开始：** 开工先核对工作树、当前可用 App 路径／版本／二进制摘要和实例归属，紧接着检查电脑操作工具状态；安全隔离条件具备后优先启动一次最小原生窗口／工作区检查，尽早发现窗口绑定、启动参数、文件面板和权限问题，不等离线开发、所有打包都做完。先用身份可证的现有候选作有限检查，最终改变的包仍需重验。若现有包不能安全隔离，先修正受支持的启动配置或准备隔离候选；不关闭保护，不触碰真实用户数据。发生阻塞立即报告“哪个动作、哪个 App、实际错误、已执行到哪里、最小用户步骤”，同时继续不依赖它的实现、渲染、来源和文档工作。

### 阶段一：剩余实现与成品验证

- 先落实上述开工最小原生检查，再与其并行收敛剩余实现，不能用离线工作无限推迟实机。核对全部 A01–A26 和当前代码差异，不重做已有可靠证据，也不把缺口留给下一次任务。
- 走通真实生产规划到最终成品：使用已验证 origin／模型及安全凭据，在明确请求／费用范围内获得合格计划，解析所引用的真实合成内容，调用生产 renderer／导出链路生成 PPTX、PDF、style-guide 及既有承诺的 DOCX、HTML／Markdown。验证文件能打开、关键内容可编辑、数字 `123.40`、表格、引用和指定图片确实到达输出；检查代表页可读、无静默删料、截断、溢出或错引。仅 block ID、JSON schema、HTTP 200 或文件存在都不算成品通过。
- 对 `invalid_plan` 的当前错误路径给出可复现的安全校验与可读提示，拒绝坏计划、取消和迟到结果不能生成伪成品或覆盖新版本。保留历史原因未知，不补造首轮回复，不靠无限或隐藏重试通过。
- 收敛模型保存／安全输入、能力状态、资料发现／采纳、网页选区／Side Chat、复杂文档保留、媒体完整性、编辑并发、取消／恢复、导出和保存重开中的实际缺口。原生输入／持久凭据必须由当前候选实际验证，不能借独立 host fixture 当作产品通过。
- 审查回归执行边界，处理 36 项失败与其后 crosswalk，修复仍有产品影响的问题并保留发现／通过／失败／skip 数量；解决完整回归的合法执行方式。同步准备可复现构建、匹配源码材料和 Maviso 自己的更新方案。
- **完成条件：** 当前实现的核心生成产物可实际使用，早期原生检查已有结果；每个剩余失败有处理结论，未完成项只限明确的外部前提或下阶段真实闭环，不再以单一 adapter 探测／静态包代替本阶段。证据包含源码／模型／请求账本、输入及输出摘要、代表页、错误和取消结果。

### 阶段二：当前候选原生闭环与回归

- 对最终准备交付的候选记录源码提交、生产输入 fingerprint、Runtime 来源、版本／build、App／ZIP／主程序摘要和签名方式。实现改动后重建并重新核对；历史 r3、旧 helper 或较早同版本包不能继承新候选的通过结论。
- 通过正常产品入口完成安装／启动、工作区和目录浏览、原生文件与媒体选择／导入、模型选择与安全配置保存读回、能力不支持提示、真实规划／研究／生成、资料显式采纳、导出、HTML／素材移动保存重开和清缓存重开。检查 `123.40`、图片／视频引用、PPTX／DOCX／PDF／style-guide、Light／Dark、窄窗口、取消、外部修改和退出恢复。
- 生产候选若支持受审查的合成 transport，可用它覆盖适用的无 Key 子项；不支持就准确保留未验收并用获准真实服务完成必要子项，不能把独立宿主结果套入。无 provider 本地功能不得强迫联网或输入 Key。
- 完成全量相关安全回归、必要的原生回归及代码独立复核，明确 Office／编解码的实际范围。失败、unknown、未运行逐项留下，不能用演示、CLI 或截图数量代替真实用户流程。
- **完成条件：** A01–A26 都有对应当前候选的结果、证据层和限制；核心使用流程无未处理阻塞。自有窗口正常关闭、Worker／原 Popen 回收、专用临时数据／凭据清理有证据；不影响用户文档、其他 App 或未授权钥匙串条目。

### 阶段三：GitHub 同步、tag、release、客户端更新与交付

- 用户已把 GitHub 同步、tag、Release 和客户端实际更新纳入下一轮交付范围。历史“永不 push／等待协调 gate”的旧暂停语句不是要求再拆一次发布任务；本轮文档维护仍禁止这些动作。下一轮在完成证据和必要集中确认后持续完成交付，不擅自公开仓库、强推、移动已有 tag 或删除分支。
- 按下文已核对的 Maviso 仓库与发布架构确认远端最新分支／tag／Release、安装版本和目标版本，提交审阅后的源码／文档并安全同步 main／约定发布分支。版本、build、tag、源码提交、实际 App 和发布工件保持一致；重新读取并验证远端结果，不以本地 commit 当作已同步 GitHub。
- 完成匹配 Runtime／Node／LibreOffice 等再分发组件的来源、notices、对应源码／构建材料审阅和固定摘要；37 项 pin 校验并不自动等于法律／上游身份全部完成。确定签名／公证渠道并验证实际下载包的安装行为，不能用 ad-hoc strict 签名通过冒充已公证正式分发。
- 使用真实验收证据和正确发布资产创建不覆盖旧版本的新 tag／Release，校验发布页资产、下载摘要、版本和来源材料。核查并实现用户所需的 Maviso 客户端更新方案，完成旧版到新版的实际更新、数据／配置保留、失败保留旧版和回退验证；只有下载链接而没有客户端实测不算完成。
- **完成条件：** 远端源码提交、tag、Release URL／资产及 SHA256、可安装的目标 App、客户机旧→新更新和回退记录、许可证／源码材料、验收矩阵、已知限制与用户说明全部对应。仍有账号、费用或外部服务阻塞则精确说明，不宣称发行完成或保证一次必然完成。

本机只读确认 `origin` 指向 `github.com/wyzh0117/maviso.git`；本地无 tag，缓存 `origin/main=64d381…`、`origin/native-proof=edf8bd4…`。本轮未联网查询 GitHub，不能据缓存断言远端没有 tag／Release、仍停在旧提交或当前可见性。下一轮发布前重新读取真实远端并保留既有可见性，默认不改历史记录所述的 private 状态。

实际 `.github/workflows/release.yml` 由 main 上 `release/publish.json` 变更触发，不是推 tag 就会自动完整发布。它校验 `acceptanceRunId`／源码提交／归档摘要，下载成功验收的精确 artifact，先原子创建新 tag ref，再另行创建 Release 并上传资产；整个发布不是一个事务，现有 tag 不覆盖。tag 成功但 Release／资产失败时，先只读核对远端部分状态和 tag 对应提交，再经授权恢复缺失的 Release／资产；不盲目重跑创建 tag，不移动／覆盖旧 tag，也不以另造版本掩盖失败。当前本地候选不能伪装成该 CI 产物或填造 run ID。下一轮需完成可用的受信发布路径：用获准 CI 获得所需证据，或审查后支持等价、来源绑定的本地验收资产路径，保留验证强度，不绕过 verifier。新增 CI 费用与所需账号权限集中确认；本轮不触发 workflow。

当前 `package.json=0.1.1`，打包脚本把 `CFBundleVersion` 写为 `1`；未发现 App 源码、Package.swift 或 Info 生成逻辑接入 Sparkle、SUFeedURL、appcast 或客户端检查更新。**Maviso 没有被证明已有 Noltri 的更新器。** 下一轮先核对安装版／远端版，落实 Maviso 自己的更新流程和单调版本／build。客户端更新属于必须交付项：下一轮核查并实现用户所需的版本检查、受信下载及安装更新方案，并做实际更新验收。不能因为当前没有更新器，就默认改成只给下载链接或手动覆盖安装而视为完成。若需要应用内自动更新，须在同轮实现并审计来源／签名校验、完整下载、原子替换和失败恢复；现有旧版没有入口时，设计受信的引导升级，再验证带更新能力的客户端升级到下一测试版。若缺更新签名密钥、Developer ID／公证账号、私有Release访问渠道、安装权限或新增费用条件，逐项说明缺什么、必要授权和可执行方案，明确交用户决定是否接受替代方式，不静默缩减范围。不得把GitHub长期token打包进客户端，也不以关闭系统保护解决更新。

发布资产至少包括最终 App 的安装包／ZIP、SHA256SUMS、源码提交与构建／验收清单、脱敏验收摘要、release notes、notices 和所需对应源码／addendum、安装／更新／回退说明；若实现 updater，另含匹配版本的更新元数据与签名。不要上传原始日志、凭据、私密路径、用户文件或临时缓存。验证上传后下载所得包与已验收包相同。回退要保留旧包、记录兼容数据／配置备份，验证新版本启动失败、下载截断或签名不符时不破坏旧版；不删除用户资料或旧 Keychain 数据。

正常外部分发默认目标是受认可的 Developer ID 签名、公证并验证下载后的实际安装。若账号／证书不可用，必须集中明确用户接受的内部交付渠道和安装限制；不能将 ad-hoc 内部候选当作已满足正式分发。Apple 账号、证书／私钥和公证凭据只能通过正常安全工具使用，不进聊天／仓库／命令行／日志；新增会员或服务费用需明确确认。不承诺所有 Office 版本、任意复杂 DOCX 无损或所有视频站点／编解码器。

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

- **Stage 1 — generation:** c29 Runtime passed its 11-check macOS smoke, and the existing one-shot runner was rebound to that verified stage without changing the CLI mode. The production renderer passed the offline synthetic-plan checks for PPTX/PDF/style-guide/DOCX/HTML/Markdown, CJK, `123.40`, table, citation and image; as of this earlier 11/7 checkpoint there was no saved real provider plan or new live request; the later single dispatch is recorded under STAGE1-RENDER-20261107-R1. Runtime receipt（证据 ID `RUNTIME-C29-SMOKE`；文件 `mac-smoke-passed-c29f21.json`） · synthetic render summary（证据 ID `RENDER-C29-SYNTH`；文件 `SUMMARY.json`）.
- **Stage 2 — current candidate/regression:** the second 0.1.2/build 2 candidate uses Runtime c29. Native HTML open, PNG picker import, standard HTML save and same-folder reopen with matching relative assets/sources, Dark-mode content retention, normal exit and cleanup were observed. The AX folder control timed out, so the user selected the exact Output file in the same panel; the post-open snapshot verified the saved result. This is bounded evidence, not a fully automated acceptance. The first candidate’s HTML-import refusal remains historical. Latest full Node suite: 448 tests, 439 pass, 0 fail, 9 platform skips, exit 0; source-status notes the two docs-only link edits after its path-only snapshot. Candidate result（证据 ID `NATIVE-CANDIDATE-2`；文件 `RESULT.json`） · saved files（证据 ID `NATIVE-CANDIDATE-2`；文件 `SAVED-FILES.json`） · preflight（证据 ID `NATIVE-CANDIDATE-2`；文件 `PREFLIGHT.json`） · Node result（证据 ID `SECURE-REGRESSION-R1-NODE-FINAL`；文件 `node-final-r2.result.txt`） · skip list（证据 ID `SECURE-REGRESSION-R1-NODE-FINAL`；文件 `node-final-r2.skips.txt`）.
- **Regression and update status (source HEAD `1148b600`):** the full Node suite passed 448 tests, 439 pass/0 fail/9 platform skips (evidence ID `SECURE-REGRESSION-R1-NODE`, file `node-final-r2.result.txt`); the full Swift suite passed 110/110 `MavisoNativeTests` (ID `SECURE-REGRESSION-R1-SWIFT`, file `swift-final-r2.result.txt`; integration harness compiled but did not run). Node used the existing `dist` helper binaries; the c29 Runtime smoke is separately recorded as ID `RUNTIME-C29-SMOKE`, file `mac-smoke-passed-c29f21.json`. Third candidate: ZIP digest prefix `c10cebd0…`, main executable prefix `851f884f…`, Runtime fingerprint `c29f21c18a13d1044e7ff5f0ae8e9b6c2bc36f326ce5468c138b58191da92c3b`; artifact record ID `20261106-delivery-updater`, file `rootfix-source-and-artifact-manifest.json`, SHA-256 `37f9ea6730be763720b41d80974c5e50e5b2f3a7a68e5343288fee7de92596af`. Tampered-signature rejection passed with the prior version and data digest unchanged (same ID, file `helper-negative-rootfix.json`). The manual private-download and client-signature installation path is implemented. In isolation, the helper returned exit 0 and the app rollback menu reported `rolledBack`; the corrected receipt binds the observed live `0.1.2 build 2` bundle on disk to main SHA `851f884f…` and the restored `0.1.1` bundle to `8310f0dd…`, with the synthetic sentinel unchanged. A separate isolated reopen of the restored old binary exited and cleaned up successfully; rollback itself does not relaunch it. The old `0.1.1` copy had no updater menu, so its update used the helper bootstrap; this does not verify an ordinary installer-menu update or touch the normal user profile. Evidence ID `20261106-delivery-updater`: `helper-update-rollback-rootfix.json` SHA-256 `7a06d6cbda1f6bdfcbf632b5ca29bce2e807dedfa5a800ef45b5954d1cc3b37d`; `helper-old-reopen-rootfix.json` SHA-256 `63b45440ecfedd502a305bdd6e63c50a1da55d0f082d363da6edb49dc9b1ed97`; tampered-signature rejection `helper-negative-rootfix.json` SHA-256 `0e1d1dfa87d4f37923dadfd9bce03d465d8e383bd8690dbae37d9718153d5eb9`; candidate manifest `rootfix-source-and-artifact-manifest.json` SHA-256 `37f9ea6730be763720b41d80974c5e50e5b2f3a7a68e5343288fee7de92596af`. User-accepted route: private GitHub manual download followed by client signature verification/install, free-only CI, and no Apple Developer ID/notarization or formal public distribution. Only the single authorized Stage 1 dispatch occurred; the Stage 2 native smoke made no provider request. Production/real-user-data update, tag, Release, and publication remain unverified.
- **Stage 3 — delivery:** corrected evidence confirms the isolated helper update and app rollback on a temporary `0.1.1` copy; production and real-user-data update remain unverified. The user-accepted channel is private GitHub manual download with client signature verification/install, free-only CI, and no Apple notarization/formal public distribution. No tag, Release, or publication is verified. Current A01–A26 evidence status and limits: latest checkpoint（证据 ID `LOCAL-CLOSURE-2026-11-06`；文件 `CHECKPOINT.md`）.

<!-- 2026-11-07-candidate3-native-follow-up -->
### 2026-11-07 candidate 3 native follow-up

Evidence ID 20261107-candidate3-native-synthetic; receipt SHA-256 d50dc4f31753a8bb8b69311260a9dbab82fee17c73fb5769491bdb0503980fcd. The isolated 0.1.2 build 2 candidate opened synthetic HTML, imported a generated PNG, saved and reopened HTML with relative references intact; Dark remained selected. The accessibility folder control timed out, so the user selected the saved output in the same app. Editing was not verified. Model view was read-only; no key was entered, save was disabled, and no provider request occurred. Normal app/Worker exit and owned-root cleanup passed.

Stage 1 later completed one authorized live plan request and independent artifact audit (ID STAGE1-RENDER-20261107-R1; 18 confirmed, 16 unknown, 34/100). The ordinary install menu opened its signed manifest selector in a corrected exact-root attempt, but no manifest was selected; the owned selector was canceled and cleaned, with no staging, rollback, or swap. The predecessor remained build 1/main unchanged. An earlier identity mismatch was safely stopped; after user authorization, the coordinator observed the app close after choosing “关闭并保留恢复稿”; no document save was selected, and recovery-file bytes were not inspected (receipt ID 20261107-updater-menu-historical-closure). No ordinary-menu update, normal-profile update, real-data update, tag, Release, or publication is verified.

### 2026-11-10 stage checkpoint

- **Native document/media:** isolated 0.1.2/build 2 evidence covers synthetic HTML open, generated PNG import/insert, HTML save, and reopen with two relative assets. Editing did not succeed, and the fixture did not exercise 123.40. No AI connection or provider request was used.
- **Isolation boundary:** redirecting HOME and CFFIXED_USER_HOME without the app isolation flag did not prove preferences isolation; the default Documents panel was canceled without choosing a file. A later isolated attempt at a protected Documents parent timed out and reported it inaccessible. The temporary-directory negative updater test produced the actual signature-rejection message without changing the baseline.
- **Source and root-fix candidate:** source checkpoint `b65b44af5ec2c011d686668302e569ab19d92a61` passed Node 449 (438 passed, 0 failed, 11 skipped) and Swift 111/111. Root-fix 0.1.3/build 3 is identified by ZIP SHA-256 `56e51982692b500e11b1499b36d3f1604b09b0e0ead529d95f6762629f908061` and main SHA-256 `fdecef3df8f6dd02e0012f48a65e0fa244235c8e9518dab0fad349bb219d0a51`; a corrected disposable predecessor is ready. The private user secure handoff remains pending, so this exact build has no updater UI result yet.
- **Earlier updater attempt:** the preceding 0.1.3/build 3 pair passed local strict signature/manifest checks, its menu accepted the verified confirmation, then stalled during prepare with no helper, state file, payload, or swap. The cause was `/private/var` being passed as a system alias while the host accepts canonical `/var`. Source now passes the isolated session's canonical root and adds an alias-versus-canonical regression case. The earlier attempt is a failed updater run, not a successful update.
- **Direct document UI:** the earlier candidate (bundle main SHA-256 `92a387c34b3fcabc1658ea0f630a648c4accc2330af177d7c30efa917d7c16ca`; archive SHA-256 `6a96c8a3d95d358fe935cf1de3946e4acd50980c90b8554fc059149249f55368`) passed synthetic HTML edit, PNG insert, save, and native reopen with `123.40`; receipt `TARGET-DIRECT-REOPEN-RECEIPT.json`. It was a direct launch, not an updater install, and does not establish UI acceptance of the newer root-fix hashes.
- **Delivery/security:** no ref was pushed or deleted and no visibility, tag, Release, log, or artifact setting was changed. Local isolated sanitation now covers the three internal workspace references as well as the previously approved spec references. The repository remains private; 86 tainted Actions runs and 100 active artifacts remain untouched pending an explicit retention/deletion decision.


### 2026-11-10 final package safety gate

- Packaging-only source change: `617dfcf22a2d997e3bfa36733d16ad37b1c7a469`; apply to the isolated sanitized history without importing its unsanitized parent.
- Candidate 0.1.3/build 3 ZIP SHA-256 `b5c2fb23feb345df7c96e4a412cc9f02e9e7b9ba064211963ca0cb201c06b642`; main executable SHA-256 `c332b7424099096ceb4b7fcd93e3a92882dfe5253054d7237769167ecfd95a02`. Strict app signature check passed; engineering reports the signed update manifest is bound to the ZIP (digest prefix `d44cf9ff`).
- Local archive scan passed path hygiene after stripping first-party debug symbols and removing the three path-bearing runtime evidence reports. Shared runtime bytes are unchanged. Candidate acceptance does not include a new updater UI run.
- **Release blocker:** pinned yt-dlp 2026.10.26 sources (`yt-dlp-2026.10.26.tar.gz`, build commit `f264a6cbd1f630894da0f368df00f8aae50140e0`) include a potential third-party AWS credential pair in `yt_dlp/extractor/shahid.py`; the app contains the exact standalone binary for that version. No key was tested or rotated. Hold publication until verified remediation.
- Secure Key handoff and Actions cleanup decision remain pending; no provider call, paid request, remote write, branch deletion, run/artifact deletion, or release occurred. The 20 unaffected Actions artifacts remain unscanned by payload; their metadata identifies evidence and small runtime bundles only. Two analysis outputs displayed upstream credential material; this record contains no values.

## 2026-11-10 verified local closure checkpoint

The 0.1.3/build3 candidate passed the bounded isolated document flow, normal-menu install, manual rollback, bad-signature rejection, and separate disposable startup-health rollback. Synthetic Keychain save remains blocked by the macOS login Keychain UI; the exact synthetic item was absent and no provider request, real key, or paid API was used. The pinned yt-dlp 2026.10.26 runtime remains an independent release blocker. A disposable arm64 binary/source proof with Shahid omitted passed tested boolean-only patterns, but public-media smoke, pinned Runtime integration, and release provenance remain incomplete; the current candidate still uses the original pin.

The exact 86 authorized Actions runs and their 100 active artifacts were backed up, digest/CRC verified, and removed. Readback found 21 unaffected runs and 20 unaffected artifacts unchanged. The repository remains private; main is unchanged, with three branches, zero tags, and zero releases. Old boundary commits remain reachable through untouched development refs, so run cleanup did not rewrite or remove Git history.

Detailed receipt hashes, the owner-only backup manifest, candidate scan scope, and open release boundary are in [`docs/native-local-handoff.md`](../../native-local-handoff.md#2026-11-10-final-local-qa-and-safety-checkpoint). No remote refs or release settings were changed.


## 2026-11-10 combined candidate checkpoint

- **Candidate identity:** App source `6dc8aaf`; main `9d730915…`; ZIP `d4e251de…`; manifest `4bfc3d15…`; Runtime fingerprint `7e889c6b…`; strict signatures checked. These values bind the package under local QA; follow-up docs/test commits are not package provenance.
- **Native closure:** exact document edit/PNG/save/reopen receipt `NATIVE-UI-DOCUMENT-ACCEPTANCE-20261110.json` (`12aa2f84…`); valid menu update to the exact target passed; manual swap restored and reopened `0.1.2/2`; latest bad-signature package refused before helper/swap with old app, backup, and sentinel unchanged.
- **Isolation/model boundary:** the CUA-launched ordinary desktop process lacked private `CFFIXED_USER_HOME` and argument overrides; main used login HOME and Worker ran outside the synthetic profile. Default unsaved config and recovery-count badge (13) were visible but not opened. No key input, document open, generation/discovery action, or observed Keychain operation; app exited. This is invalid as an isolation pass and may have read startup metadata. Explicit isolated mode worked in the separate document-acceptance path. Formal credential UI retry (`FORMAL-CREDENTIAL-UI-RETRY-20261110.json`, SHA prefix `0e571558…b2d3`) timed out at the native secure sheet after click; bridge count stayed at baseline 3, no credential update dispatched. Synthetic seed/readback/cleanup passed, `updateCount=0`, Worker/session cleanup completed, zero real API requests; shipped-App secure save/readback remains unverified.
- **Media:** bounded HLS diagnostic rejected playlist 4 with missing segment 3 and recovered on the same playlist; focused download was 3/3 after warm-up. Engineering’s full serial rerun after test-only fixes remains pending.
- **Remaining gate:** native receipts and isolated cleanup are final. Engineering’s test-only fixes in `tests/native/model-discovery-boundary.test.mjs` and `tests/ui/workspace.test.ts` passed 6/6. Final isolated serial suite on the copied signed candidate is 444/456 passed, 3 failed, 9 skipped: HLS missing-fragment `missingRequests` at 60.3s, proxy/private-segment media-tool timeout at 62.0s, and Worker-descendant SIGTERM marker not ready at 5.1s. Focused clean-Runtime HLS retry passed 3/3 after warm-up (60.03s), proxy/private-segment passed in the earlier serial run (93.5s), and focused isolated SIGTERM passed 2/2. Full suite remains non-green. Keep release, GitHub refs, tags, and publication held until full verification is green and separately authorized.
- Native final receipt: `.maviso-acceptance-evidence/20261110-history-sanitation/NATIVE-UPDATER-ACCEPTANCE-20261110.json`, SHA-256 `22aa02b3cff17fd93b7a63ec74f06fdce0f0bf8abb09edea9c7f44f434befed8`; exact isolated app/Worker/helper/staging cleanup confirmed.

### 2026-11-10 final serial test readback

Engineering’s isolated serial suite on the copied signed candidate completed in 142s: 456 total, 444 passed, 3 failed, 9 skipped. Remaining failures: HLS missing-fragment request absent at 60.3s; authenticated proxy/private-segment media tool timed out at 62.0s; Worker-descendant SIGTERM child-start marker missed at 5.1s. The two test-only assertion fixes passed 6/6. Focused clean-Runtime HLS retry passed 3/3 after warm-up (actual 404/recovery), the proxy/private-segment case passed in an earlier serial run (93.5s), and focused isolated SIGTERM passed 2/2. Full-run timing cause is unconfirmed; no production timeout was changed and no further full retry is planned. The full suite is not green.


## 2026-11-10 final three-stage closure checkpoint

- **Stage 1 — plan/render:** the historical STAGE1-RENDER-20261107-R1 artifact audit verifies 54/54 ledger files and five format events, but the original raw summary remains failed and exact saved-plan replay fails its input-snapshot match. Reuse only as render evidence; no source-bound live/replay acceptance is established.
- **Stage 2 — App/regression:** source-bound local package is 6dc8aaf / 0.1.3/build3, main 9d730915…, ZIP d4e251de…, manifest 4bfc3d15…, Runtime 7e889c6b…. Document roundtrip, menu update/manual rollback, bad-signature refusal, and A16 theme retention passed their bounded isolated flows. Secure sheet cancel passed; secure save/readback and A04–A05 remain open. Final serial suite: 444/456 passed, 3 failed, 9 skipped; no full-green claim.
- **Stage 3 — release:** strict archive preflight and signing checks pass, but sourceBound:false / releaseAccepted:false. The exact successful hosted application run and other verifier predicates are absent; the local workflow files are not installed remotely. Repository remains private; no CI or remote write occurred. Keep release held and follow the unchanged verifier after final source/package and candidate-bound gates are complete.

Detailed receipts, render limitations, Runtime source provenance, timing evidence, and the safe eventual sequence are recorded in docs/native-local-handoff.md.


The separate relocated onedir feasibility check has not changed product inputs: first --version output was 34.5 seconds, subsequent loopback checks were 1.0–2.1 seconds, and the owner-only preview archive SHA-256 cfe751dc881f0c3d29d3a1b55fecb98260d2f9197afb19606017a88fad33dbc9 (receipt SHA-256 136d5a95238326036bce0a47dac11b7c103e9c36263d728e006a12684bcfcf82) passed tree/mode/symlink, clean-path, license-parity, and 107/0 closure checks. Do not use that unintegrated disposable result as candidate or release evidence.

## 2026-11-10 rollback-recovery build checkpoint

- **Stage 1 — plan/render:** unchanged; no current-candidate one-shot or exact saved-plan replay was established.
- **Stage 2 — App/regression:** latest local candidate is e3f37fd / 0.1.3/build3, ZIP `7828a8c0…`, main `c7c0379d…`, manifest `df7fe4ed…`. Package, exact-ZIP preflight, manifest/trust-anchor, privacy, and Runtime smoke checks passed; focused rollback tests passed 6/6. Isolated startup/exit passed with cleanup, but no App UI was bound/interacted with and no recovery-modal test occurred. d279/acece7 receipts remain historical.
- **Stage 3 — release:** inspector reports `sourceBound=false` and `releaseAccepted=false`. No provider call, paid request, CI run, tag, Release, or remote mutation occurred. Keep release held until current-candidate acceptance gates are complete.

Exact hashes and receipt IDs are recorded in docs/native-local-handoff.md.

One isolated startup/exit check also passed for this exact package with Worker/session/private-staging cleanup; it did not bind a UI window or exercise menu/modal behavior. Receipt SHA-256 `445d478d3d194139f668d22e86de35c8e302735bc63416447aba2ac865e262b8`.

## 2026-11-10 automatic-install recovery build checkpoint

- **Stage 1 — plan/render:** unchanged; no current-candidate one-shot or saved-plan replay acceptance.
- **Stage 2 — App/regression:** ff9d3b8 / 0.1.3/build3, ZIP `b98c90d1…`, main `620de5b3…`, manifest `e5674099…`. Exact package checks, Runtime equivalence, and 10/10 focused Swift update tests passed; isolated startup/exit passed with cleanup. No UI/menu/modal acceptance. The 328-object closure result is reused from unchanged c099 Runtime, not rescanned for this candidate. Successful automatic rollback still lacks a user notice; that pre-existing behavior remains untested.
- **Stage 3 — release:** `sourceBound=false` / `releaseAccepted=false`; current UI and other candidate-bound gates remain open. No provider call, CI, tag, Release, or remote mutation occurred. Keep release held.

Exact candidate and startup receipts are in docs/native-local-handoff.md.

## 2026-11-10 exact c099 package closure update

- **Stage 1 — plan/render:** historical STAGE1-RENDER-20261107-R1 remains supporting artifact evidence only (54/54 ledger hashes and five format events). Its raw SUMMARY failed; exact saved-plan replay failed on the unavailable original snapshot. No current-candidate one-shot/replay was run.
- **Stage 2 — App/regression:** exact e395 candidate is source cee011c / 0.1.3/build3, main e86a37b9c8bc99483e2125875866e3758d4e0e2d774ec5c8c260ff8e73e30934, manifest 148b9da01c496bebb2e84b5bb109024aa6dc83b7761be4f6c7cdef153c772832, Runtime c099008cff054017a4cda1717572eed7102c3d9c32341a34587cbf18aedf212e. Native observed an isolated PID/Worker and ready marker but could not bind a UI window; no control was used (receipt e7616937fee1508f6d9b7f1d87b67284f107b1effc81be8f7e215bf82fb7ba57). Current App document/update/credential/theme acceptance remains open. The exact serial suite is 459/448/2/9; failures are two synthetic child-process startup timeouts under review.
- **Stage 3 — release:** Runtime standalone smoke passed (receipt aac930d3f17de63cf570c67e791342161a2ff8d769a591afddc8077dd0f3c1f1), but this is not App secure-save proof. Actions cleanup covered only the approved 86 runs; 21 logs and 20 artifacts remain with two unclassified identity-like marker classes. Old development refs and run-linked Git objects remain. The c099 source addendum is generated and verified, but strict attestation, exact candidate UI/regression, separate LibreOffice source obligations, and user-delivery gates are not complete. Repository remains private; no CI or remote write occurred.

Detailed evidence and digest-bound scan summaries are in docs/native-local-handoff.md. Do not call this build release-ready.


See the c099 source-addendum readback in docs/native-local-handoff.md: the offline 43-pin addendum SHA-256 is 1535fb28d8a83332c19c04a913af98b0e8834a04a47e7cd8c025a6a3120dd953; it excludes the separately scoped LibreOffice source archive and does not change the signed App ZIP.

### Final exact-App serial result — 2026-11-10

Exact e395 isolated serial run completed with 459 total / 450 passed / 0 failed / 9 platform skips in 102.8s; receipt SHA-256 f08d6b36946341742a758037fdd0825c184fbe0e64cbabfc6d5ae8a81a394128. Earlier synthetic startup timeouts did not recur without concurrent load; cause is not proven. Current UI, secure credential path, Python framework canonical-signature check, separate LibreOffice source boundary, and strict release acceptance remain open.



### Python.framework strict-signature readback — 2026-11-10

On the exact e395 App, whole-bundle deep strict verification exits 0, but standalone strict verification exits 1 for Python.framework, Versions/3.14, and Versions/3.14/Python. Each reports the same condition: the code has no resources although its signature indicates resources should be present. The Resources symlink resolves to the existing Versions/3.14/Resources/Info.plist. Receipt SHA-256 f1519675e81a422edb433d474e1c3a09be28ed151cf72157912f4253a7ecbb57. At the e395 checkpoint, Engineering was investigating a disposable correction; the signed e395 App and build stage remained unchanged. This was a release blocker for e395. The signer-gated d279 candidate later passed strict framework and whole-App checks; e395 itself remains unchanged. See the latest checkpoint for current release gates.

### 2026-11-10 signer-gated package checkpoint

Stage 2/3 package gates pass on the exact 0.1.3/build3 candidate: signed manifest, strict framework/App signatures, closure, and 14/14 loopback-media checks. No GUI launch or provider test occurred; source-bound release acceptance is false, and release remains held. Exact hashes and the staging correction receipt are in docs/native-local-handoff.md.
