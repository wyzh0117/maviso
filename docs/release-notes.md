# Maviso 0.1.1 internal preview

> **Unreleased／仅文档范围更新，2026-11-06。** 下方0次真实provider和暂停Release是旧时点记录；最新为7次adapter探测，仍未当前App端到端。没有执行本次发布。

Native macOS 26+ application for Apple silicon. This is a private internal preview with a local ad-hoc signature; it is **not notarized** and does not change repository visibility.

This update restores the verified local workbench improvements to the authoritative Git history and closes model-operation duplication, task/file ownership during close, canonical private-data paths, successful credential reflection, and renderer scratch-file publication. Font caches are no longer deliverables; symlinks and unsafe asset paths remain rejected.

The ordinary workspace has a synthetic-provider integration path covering configuration, discovery, explicit source adoption, actual document rendering, export, save and reopen. It runs production UI/Worker/adapter/renderer modules with intercepted HTTP and memory-only native choices. It is not certification of the shipped secure credential dialog, persistent Keychain settings UI or current provider service behavior. New real-service requests were not made for this update; earlier bounded smoke evidence is separately dated.

Node, document converters and media tools are bundled. Online AI/search needs a configured service and credentials. The ordinary application separates Keychain credentials from public model configuration; no key belongs in editor state, exported files or logs. Unsupported complex source objects remain linked to preserved originals. Unknown media completeness is not promoted to verified.

Release inputs must include exact checksums, the sanitized verification receipt, third-party notices and required matching source/rebuild material for redistributed components. Raw test/build logs are kept outside selected release assets. Reused FFmpeg binaries and exact license build configuration retain a historical local configure prefix, disclosed for private asset review with a prepared neutral-prefix rebuild path before broader redistribution. No required license record or binary was patched to hide it. LibreOffice rendering does not certify every Microsoft Office version, font substitution or embedded-media playback. Reused runtime provenance is retained separately from fresh application verification; no upstream LibreOffice source change is claimed by this closure.

Merge, tag, upload, Release publication and branch cleanup wait for the coordinator's two-project delivery gate. Formal signing/notarization, full real-service generation/research and all-version Office compatibility are not claimed.

## 2026-11-06 internal notice candidate status

A fresh notice-preserving internal ZIP is available at `dist/provisional-notice-repack-20261106/Maviso-0.1.1-build1-macos26-arm64-ccb7b712-notice-d4a615c1-internal.zip` (433,219,321 bytes; SHA-256 `ba8586504e9459d114f97293d75337893c3d95801452a678a68589fad98a2b55`). The app bundle is `app.maviso.Maviso`, version 0.1.1 build 1, arm64; the main executable SHA-256 is `8310f0dde91e0b58ec48ba7f1743e0f030d8d0fe6e4fcfbcc2abdec8d22157a0` and CDHash is `9da0d04c39c923d537a286e29467e5e04146776e`. It is ad-hoc signed, has no TeamIdentifier, and is not notarized.

Fresh extraction passed CRC/path preflight and strict/deep signature verification for the app and nested LibreOffice. The extracted app tree matched the repackaged tree (17,571 files, 1,148 directories, 23 symlinks; no xattr-name differences). This is static package verification only. It does not establish app launch, native UI, Finder, provider, or release acceptance. The ZIP file itself is mode 0644. A first repack attempt did not preserve the packaged Runtime `licenses/THIRD_PARTY_NOTICES.md` mode 0600 and was superseded; this candidate preserves the notice file mode. Outside the updated outer signing blob, the main Mach-O bytes match the base build; it was not recompiled.

The Runtime fingerprint is `d4a615c1796da59eae0c7fb363b516053b807f9177029b92b206137e5871e7f6`. A local offline verification covered 37 pinned source inputs totaling 508,811,609 bytes. The addendum archive SHA-256 is `ed6cd07b6cc3b52c61dca8010307a9081bb5bea5a160ec9befcccc3c9f9c3ffc`; the separate LibreOffice core archive SHA-256 is `296ba78e7ab0d381b94c3d6342f4ebb2320ee5097ca58781b9b744cab90b9785`. The release index and top-level manifest SHA-256 both equal `4742ede6b8635f3f5e0c82ca8654baf9b5209c7e656856e57a4420043e9c51b0`. The verification receipt is recorded under evidence ID 20261106-notice-repackage-candidate-da0c304, file SOURCE-ADDENDUM-VERIFICATION.json; this is not legal clearance. Node source archive/signature verification, complete corresponding-source inventory, publisher provenance, and license review remain open.

The targeted Node checks passed 3/3 and Swift checks passed 2/2, including the synthetic HTTP 402 classification assertion. The full `npm test` suite was not rerun; the historical result remains 436 total / 388 passed / 36 failed / 12 skipped. The test-only commit is `83ada90c9b612fe5b135250edf4e342cbeb566fe`; targeted tests did not modify the production code under test or Runtime binary. No App/UI, CUA, Keychain, or real provider test was run. The old CUA request lifecycle remains unknown, and actual provider requests remain 0. This remains a blocked internal candidate, not a public release.

## Unreleased — 最后开发与交付范围（2026-11-06）

本次只回写文档，不开发、不运行测试／App、不调用真实服务、不提交、不 push、不创建 tag 或 Release。下一轮是本次更新的最终收尾任务：在同一次开发任务内持续完成下列三阶段及实际交付，不再把每个验收子项拆成新的用户任务。无法控制的外部前提须如实报告，不能保证一次必然完成，也不能把“离线包已生成”当作完成。

> **历史快照：截至 2026-11-06。** 下列 HEAD、工作树、build 与 updater 观察仅记录当日状态；当前进展见后文 2026-11-07 更新。

当前源码入口：`仓库根目录`，分支 `codex/a-product-baseline-20261105`；本次只读核对 HEAD 为 `7f2ab63407f56d20a0feb923b60b28939c8e3983`，修改前工作树干净。下一轮开工须重新核对，不能覆盖并发或未提交工作。

2026-11-06 DeepSeek 证据已核对 `REPORT.md` 和三份脱敏 `ledger.jsonl`：7 次 dispatch、7 个 HTTP 200、0 次自动重试；官方模型目录、流式精确文本、合成图片、官方 Search、Fetch、生产结构化规划六类场景各有通过证据。首轮规划业务失败 `invalid_plan` 保留，原始回复未保存，具体原因不可追溯；独立结构化诊断成功不抹去失败。计划保留 `block-p`／`block-t` 引用但没有直接重复 `123.40`，未验证本轮真实计划经生产渲染器生成的最终成品，更未验证当前候选 App 的原生端到端。历史或离线 renderer 成功不能代替这个闭环。

证据位置：证据 ID `DEEPSEEK-PROVIDER-2026-11-06`（文件 `REPORT.md` 及 `runs/` 下三份脱敏账本），以及工作树 `docs/acceptance/model-api.md`。7/100 是该轮请求范围的记录，不是账户余额，也不重置旧轮 unknown 预留；下一轮先核对可沿用的范围、账本和费用边界，不能自动把剩余 93 次解释为任意调用授权。

当前 notice 内部候选仍为 0.1.1 build 1，包 SHA256 `ba8586504e9459d114f97293d75337893c3d95801452a678a68589fad98a2b55`，主程序 SHA256 `8310f0dde91e0b58ec48ba7f1743e0f030d8d0fe6e4fcfbcc2abdec8d22157a0`；详见接手记录 §18。它绑定较早产品输入 `ccb7b712…` 和后续 notice 变更，不是 HEAD 自动重编的证明。最终如生产输入改变，必须重建、重绑源码／Runtime fingerprint／工件摘要并验收；仅文档／测试变化也须写明与二进制的差别。

完整套件尚未重新跑通：历史 436 项中 388 通过、36 失败、12 skipped。后续定向子集及历史失败 crosswalk 不能改写成全套通过；旧全量命令曾触及带 `ps` 的自有进程夹具，排除参数还曾放错位置。下一轮须先审查测试副作用、修正测试选择／执行边界，再运行与最终产品相关的完整安全回归；未经批准的进程查询／App／网络／Keychain 不能隐藏在测试中。无法跑的项目明确列明原因与产品影响，不以静默 skip 或减少发现数补绿。

后续三阶段：剩余实现与成品验证；当前候选原生闭环与回归；GitHub 同步、tag、release、客户端更新与交付。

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

<!-- 2026-11-07-current-stage-follow-up -->
### 2026-11-07 current-stage follow-up — internal validation only

Stage 1 later completed one authorized live plan request and independent artifact audit (ID STAGE1-RENDER-20261107-R1; 18 confirmed, 16 unknown, 34/100).

Stage 2 candidate 3 (0.1.2 build 2) opened synthetic HTML, imported a generated PNG with the native picker, saved and reopened the HTML with relative references intact; Dark mode remained selected. Editing was not verified. Model view was read-only; no key was entered, save was disabled, and the native run made no provider request. App/Worker exit and isolated-root cleanup passed. Receipt ID 20261107-candidate3-native-synthetic; SHA-256 d50dc4f31753a8bb8b69311260a9dbab82fee17c73fb5769491bdb0503980fcd.

Stage 3 ordinary install menu opened the signed manifest selector in a corrected exact-root attempt, but no manifest was selected. The owned selector was canceled and cleaned; no staging, rollback, or swap occurred, and predecessor remained build 1/main unchanged. An earlier identity mismatch was safely stopped; after explicit user authorization, the coordinator observed the app close after choosing “关闭并保留恢复稿”; no document save was selected, and recovery-file bytes were not inspected (receipt ID 20261107-updater-menu-historical-closure). Incident/corrected-attempt receipts: f3b7cdf6985f98e4fe13bde757c4dc9b597cff2100ae64cd7ccbcfde6006e33d and e7bff375cfffa89c248efe44f5eee4bdb55156ec26b3bed7fc8e71715574a39b.

No ordinary-menu update, real-user-data update, tag, Release, or publication is verified. The private source branch has no Actions run for the synchronized SHA; CI validation remains pending, and no final release artifact is claimed.

## 2026-11-10 current internal checkpoint

This remains a private, unpublished candidate. Source checkpoint `b65b44af5ec2c011d686668302e569ab19d92a61` passed the full local Node suite (449 tests: 438 passed, 0 failed, 11 skipped) and Swift suite (111 passed, 0 failed). The root-fix 0.1.3/build 3 candidate is identified by ZIP SHA-256 `56e51982692b500e11b1499b36d3f1604b09b0e0ead529d95f6762629f908061` and main executable SHA-256 `fdecef3df8f6dd02e0012f48a65e0fa244235c8e9518dab0fad349bb219d0a51`. A corrected disposable predecessor is ready. The private user secure handoff is pending, so this root-fix candidate has not received its updater UI run. No tag, GitHub Release, or public publication is verified.

The bounded 0.1.2/build 2 isolated UI run opened synthetic HTML, imported and inserted a generated PNG, saved HTML, and reopened it with two relative image assets resolving. Editing attempts failed; the fixture did not contain 123.40. The model view was unconfigured and read-only, with no Keychain save, credential entry, or provider request. This does not establish full native acceptance.

A separate direct launch of the preceding 0.1.3/build 3 folder-picker candidate passed the bounded HTML edit → PNG insert → save → reopen flow with `123.40` present and the synthetic PNG visible after reopen. Candidate identity: bundle main SHA-256 `92a387c34b3fcabc1658ea0f630a648c4accc2330af177d7c30efa917d7c16ca`; signed archive SHA-256 `6a96c8a3d95d358fe935cf1de3946e4acd50980c90b8554fc059149249f55368`. Receipt: `TARGET-DIRECT-REOPEN-RECEIPT.json`. This was a direct launch with the explicit isolated-document acceptance mode; it was not installed through the updater and does not establish UI acceptance of the newer root-fix hashes or updater success.

The preceding candidate's updater accepted its verified confirmation but stalled in prepare with no helper, state, payload, or swap. The isolated-root cause was the app passing `/private/var`, a system alias rejected by the host's validator, while canonical `/var` was accepted. Source now passes the session's canonical root and adds an alias-versus-canonical regression case. The root-fix build is ready with a corrected disposable predecessor; its updater UI run awaits the private user secure handoff. HOME+CFFIXED_USER_HOME-only launch did not prove preference isolation; the default Documents panel was canceled without selecting a file. A protected Documents parent timed out and then reported inaccessible; the temporary-directory negative test showed the actual untrusted-signature rejection and left the baseline unchanged. No successful updater install, data-preservation result, or rollback is established.

History sanitation, including three internal workspace references, is verified only in a private isolated copy; existing source worktree refs remain unchanged and GitHub remains private. The Actions inventory contains 86 tainted runs and 100 active artifacts; no GitHub history was deleted. Public release remains on hold pending root-fix candidate acceptance, an explicit Actions-history retention/deletion decision, and the complete delivery gate.


## 2026-11-10 final local safety checkpoint — private hold

The packaging-only privacy fix is recorded in source commit `617dfcf22a2d997e3bfa36733d16ad37b1c7a469`. Candidate 0.1.3/build 3 ZIP SHA-256 is `b5c2fb23feb345df7c96e4a412cc9f02e9e7b9ba064211963ca0cb201c06b642`; main executable SHA-256 is `c332b7424099096ceb4b7fcd93e3a92882dfe5253054d7237769167ecfd95a02`. Local strict code-signature verification passed; the app is ad-hoc signed and not notarized. Engineering reports a signed, ZIP-bound update manifest (SHA-256 prefix `d44cf9ff`).

Independent archive scan covered 18,950 entries and 1,045,538,151 expanded bytes without extraction. It found no home/internal path literals, traversal paths, duplicate names, escaping symlinks, or CRC/read errors. The three runtime build-evidence files carrying machine-local references were removed and first-party debug symbols stripped; the shared runtime files otherwise remain byte-identical.

**Publication remains held:** the pinned yt-dlp 2026.10.26 source and build-source commit `f264a6cbd1f630894da0f368df00f8aae50140e0` contain a potential third-party AWS credential pair in `yt_dlp/extractor/shahid.py`. The app bundles the exact official standalone binary for that version; it was not deep-decoded or tested against a live service. No verified upstream remediation is available in the latest release metadata. Do not publish until the third-party credential risk is resolved.

No new UI/provider acceptance, paid request, Key handoff, or remote GitHub action occurred. The secure Key handoff remains pending. Actions cleanup has not been authorized: 86 affected runs and 100 active artifacts remain; the 20 unaffected artifact payloads were not downloaded or scanned. Two analysis tool outputs unintentionally displayed upstream credential material; values are omitted from repository records and are not repeated here.

## 2026-11-10 verified candidate checkpoint — local QA only

Maviso 0.1.3/build3 (`main` SHA-256 `c332b7424099096ceb4b7fcd93e3a92882dfe5253054d7237769167ecfd95a02`; ZIP SHA-256 `b5c2fb23feb345df7c96e4a412cc9f02e9e7b9ba064211963ca0cb201c06b642`) passed the isolated native document flow and the bounded updater install/rollback checks. A separate disposable startup-health test restored its predecessor. The synthetic Keychain save remains blocked on macOS login Keychain UI, with the exact test item absent and no provider requests.

No release was published. The pinned yt-dlp 2026.10.26 runtime remains a release blocker. A disposable arm64 binary/source proof with Shahid omitted passed tested boolean-only patterns, but public-media smoke, pinned Runtime integration, and release provenance remain incomplete; the candidate still uses the original pin. The repository remains private and its existing Git history remains intact. See [`docs/native-local-handoff.md`](native-local-handoff.md#2026-11-10-final-local-qa-and-safety-checkpoint) for the verified package scan, exact receipt and backup digests, Actions cleanup counts, and live GitHub ref readback.


## 2026-11-10 combined candidate follow-up — local QA only

The combined `0.1.3/build3` package is built from App source checkpoint `6dc8aaf`; its identity is main executable `9d730915…`, ZIP `d4e251de…`, update manifest `4bfc3d15…`, Runtime fingerprint `7e889c6b…`. Strict code-signature checks passed. Later documentation and test-only commits do not change this package provenance. No release or remote ref update occurred.

The current document edit/PNG insert/save/reopen receipt is `NATIVE-UI-DOCUMENT-ACCEPTANCE-20261110.json` (SHA-256 `12aa2f8457ac051d50068e098bb6e205fc50b807c63024bc5916d2f5c6fb39b9`). The valid menu upgrade reached the exact target and Worker with backup/sentinel intact; manual swap restored and reopened exact `0.1.2/2`. The latest bad-signature package was refused before helper or swap; old app, backup, and sentinel remained unchanged. Final updater receipt: `NATIVE-UPDATER-ACCEPTANCE-20261110.json` (SHA-256 `22aa02b3cff17fd93b7a63ec74f06fdce0f0bf8abb09edea9c7f44f434befed8`); isolated app, Worker, helper, and staging cleanup are confirmed.

The CUA-launched ordinary desktop process lacked private `CFFIXED_USER_HOME` and argument overrides; the main process used the login HOME and the Worker ran outside the synthetic profile. The default unsaved config and recovery-count badge (13) were visible; the badge was not opened. No key input, document open, generation/discovery action, or observed Keychain operation occurred; the app exited. This attempt is invalid as an isolation pass and may have read startup metadata. Explicit isolated mode worked in the separate document-acceptance path. The formal credential UI retry (`FORMAL-CREDENTIAL-UI-RETRY-20261110.json`, SHA prefix `0e571558…b2d3`) timed out at the native secure sheet after click: accepted bridge count stayed at baseline 3, no credential-update dispatch occurred. Synthetic seed/readback/cleanup passed, `updateCount=0`, Worker/session cleanup completed, and real API requests were zero; shipped-App secure save/readback remains unverified.

A bounded HLS diagnostic observed playlist 4 and missing segment 3, rejected that incomplete result, then recovered against the same playlist. Focused download passed 3/3 after warm-up. Engineering’s test-only fixes in `tests/native/model-discovery-boundary.test.mjs` and `tests/ui/workspace.test.ts` passed 6/6. Final isolated serial suite on the copied signed candidate is 444/456 passed, 3 failed, 9 skipped: HLS missing-fragment `missingRequests` at 60.3s, proxy/private-segment media-tool timeout at 62.0s, and Worker-descendant SIGTERM marker not ready at 5.1s. Focused clean-Runtime HLS retry passed 3/3 after warm-up (60.03s), proxy/private-segment passed in the earlier serial run (93.5s), and focused isolated SIGTERM passed 2/2. Full suite remains non-green.

### 2026-11-10 final serial test readback

Engineering’s isolated serial suite on the copied signed candidate completed in 142s: 456 total, 444 passed, 3 failed, 9 skipped. Remaining failures: HLS missing-fragment request absent at 60.3s; authenticated proxy/private-segment media tool timed out at 62.0s; Worker-descendant SIGTERM child-start marker missed at 5.1s. The two test-only assertion fixes passed 6/6. Focused clean-Runtime HLS retry passed 3/3 after warm-up (actual 404/recovery), the proxy/private-segment case passed in an earlier serial run (93.5s), and focused isolated SIGTERM passed 2/2. Full-run timing cause is unconfirmed; no production timeout was changed and no further full retry is planned. The full suite is not green.


## 2026-11-10 final release-gate status

The combined local candidate remains 0.1.3/build3, built from App source 6dc8aaf (main 9d730915…, ZIP d4e251de…, manifest 4bfc3d15…, Runtime 7e889c6b…). Native document, normal-menu update/manual rollback, bad-signature rejection, and isolated theme-retention receipts are recorded in docs/native-local-handoff.md. Secure credential cancellation passed, but save/readback did not; A04–A05 remain unverified in the App.

The final isolated serial suite is 444/456 passed, 3 failed, 9 skipped. Focused retries passed, but the full suite is not green. Local render artifact audit supports 54/54 ledger matches only; the raw summary remains failed and exact saved-plan replay still mismatches its input snapshot. The strict local inspector reports sourceBound:false and releaseAccepted:false. No hosted exact-commit application run, tag, Release, or publication exists. Keep this build local; do not describe it as release-ready.


A separate relocated onedir feasibility check is not part of this release candidate: first --version output took 34.5 seconds, while subsequent loopback fixtures took 1.0–2.1 seconds. The owner-only onedir preview archive is 22,311,758 bytes, SHA-256 cfe751dc881f0c3d29d3a1b55fecb98260d2f9197afb19606017a88fad33dbc9, with receipt SHA-256 136d5a95238326036bce0a47dac11b7c103e9c36263d728e006a12684bcfcf82. Tree/mode/symlink roundtrip, clean-path, license-parity, and closure checks passed; it remains unintegrated preview evidence and no production runtime or package changed.

## Unreleased internal validation checkpoint — 2026-11-10

A new local 0.1.3/build3 candidate was assembled from source cee011c with Runtime fingerprint c099008cff054017a4cda1717572eed7102c3d9c32341a34587cbf18aedf212e. Candidate ZIP SHA-256: e395be0f7cdeb3be81a2ba963c571d636c3cfe97f04a473526510e5490e588ae. This remains an internal candidate, not a release. The exact package has not passed App UI acceptance; its launch-bound receipt recorded no UI controls. The current serial suite is 459 total / 448 passed / 2 failed / 9 skipped, with two synthetic child-process startup timeouts under review. Do not present the older d4e251de… candidate’s UI receipts as validation of this build.


See the c099 source-addendum readback in docs/native-local-handoff.md: the offline 43-pin addendum SHA-256 is 1535fb28d8a83332c19c04a913af98b0e8834a04a47e7cd8c025a6a3120dd953; it excludes the separately scoped LibreOffice source archive and does not change the signed App ZIP.

### Final internal test checkpoint — 2026-11-10

The exact e395 candidate’s final isolated serial run passed 450/459 tests with 9 platform skips and 0 failures (102.8s; receipt SHA-256 f08d6b36946341742a758037fdd0825c184fbe0e64cbabfc6d5ae8a81a394128). Earlier synthetic startup timeouts did not recur without concurrent load; cause is unproven. This is not UI acceptance or a release: the e395 App window was not bound, canonical signature review remains open, and secure App credential save/readback was not verified.



### Python.framework strict-signature readback — 2026-11-10

On the exact e395 App, whole-bundle deep strict verification exits 0, but standalone strict verification exits 1 for Python.framework, Versions/3.14, and Versions/3.14/Python. Each reports the same condition: the code has no resources although its signature indicates resources should be present. The Resources symlink resolves to the existing Versions/3.14/Resources/Info.plist. Receipt SHA-256 f1519675e81a422edb433d474e1c3a09be28ed151cf72157912f4253a7ecbb57. At the e395 checkpoint, Engineering was investigating a disposable correction; the signed e395 App and build stage remained unchanged. This was a release blocker for e395. The signer-gated d279 candidate later passed strict framework and whole-App checks; e395 itself remains unchanged. See the latest checkpoint for current release gates.

### 2026-11-10 signer-gated package checkpoint

The 0.1.3/build3 candidate ZIP `acece7fdbad8fb0e106504386d11ca8979e00886a721adf92d03d47b2d9834ed` passed preflight, signed-manifest verification, strict signature/closure checks, and 14/14 loopback media checks. It has no GUI acceptance; source-bound release acceptance is false. The local signature is ad hoc and not notarized. This remains an internal candidate, not a release; see docs/native-local-handoff.md for exact hashes and the staging correction receipt.


### 2026-11-10 rollback-recovery candidate

Latest local 0.1.3/build3 is source `e3f37fd`, ZIP `7828a8c0…`, main `c7c0379d…`, and manifest `df7fe4ed…`. Package/preflight/signature/Runtime checks passed, including 6/6 focused rollback tests; no App UI was bound or interacted with, and the recovery modal was not exercised. The older d279/acece7 candidate remains historical. Source-bound release acceptance is false; release remains held. Exact hashes and receipts are in docs/native-local-handoff.md.

One isolated startup/exit check passed on this exact package with Worker/session and private-staging cleanup confirmed; no UI binding, menu, or modal was tested. Receipt SHA-256 `445d478d3d194139f668d22e86de35c8e302735bc63416447aba2ac865e262b8`.


### 2026-11-10 automatic-install recovery candidate

Latest local candidate is source `ff9d3b8`, ZIP `b98c90d1…`, manifest `e5674099…`, main `620de5b3…`. Exact package checks passed, focused Swift tests 10/10; isolated startup/exit passed with cleanup. No UI/menu/modal test occurred. Manual-recovery alerts cover recoveryRequired only; successful automatic rollback notification remains an untested pre-existing gap. The e3f37fd candidate is historical; release remains held with sourceBound/releaseAccepted false. See docs/native-local-handoff.md for exact receipt hashes and closure reuse boundary.
