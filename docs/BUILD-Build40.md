# Build 40 — 构建与复现说明（候选，未通过 App 验收）

本文件描述 **Build40 当前候选 r19（待全新验收，尚未构建或冻结）**。R18 已完成本地回归、identity/update、两组 formal-offline（各 31/31）、11/11 secret-free native gates（320/320）、invalid-key 与 G04 六条 dispatch；formal-live 在第 9/17 次请求后等待 owned export panel 激活时以 `native_wait_timeout` 失败，managed runner 返回码为 1，组合观察 16/24 次请求，SA 未运行。r18 generic release scan 保持 blocked；独立 marker 分类收据不改变扫描状态。R19 harness activation patch 的零调用探索性 preflight 使用留存的 R18 App 字节，经过两次 activation request 和 100 次 poll 后仍未呈现 owned panel，失败发生在请求网络前。R19 候选尚未构建或冻结；本轮结果不得移植为 R19 验收。R17 源码提交 `8a9fead77522ac086a52125f0d3becb9c297aabb` 已 source-only 同步至私有 `codex/maviso-v12` feature branch；后续提交未同步，main、tag、release 均未改动。所有旧证据留在各自目录。这不是 release 批准。**完整的 App 级验收（C01–C08 / G01–G06 / O01–O04）、r19 真实 Qwen、SA 72/80、Reader 外部打开与 GitHub CI 仍未完成**。`verificationState` 保持 `NOT_YET_REAL_APP_VERIFIED`。不要把本文件当作 Build40 验收通过的证据。

## 1. 身份

| 项目 | 值 |
| --- | --- |
| 版本 | `0.1.5`（未改版本号） |
| 构建号 | `40`（Build39 → Build40） |
| 身份清单 | `artifacts/candidate-build40-20261204-final-r19/CANDIDATE.json` |
| 源码快照 | `artifacts/candidate-build40-20261204-final-r19/source-snapshot.json` |
| sourceCommit / sourceTree / sourceSnapshotSHA256 / sourceFileCount | 只从上述 `CANDIDATE.json` 读取 |
| 分支 | `codex/maviso-v12` |

> 这些值刻意**不**硬编码在本文件里。本文件本身属于 commit 内容，写入自身所在的提交哈希会造成自指，
> 任何一次文档改动都会立刻让记录失效。唯一权威来源是 `CANDIDATE.json`，它由
> `scripts/build40-record-candidate.mjs` 在 clean 提交上按 `git rev-parse HEAD`、`git ls-tree`
> 逐 blob 哈希与磁盘字节重新生成；`artifacts/` 不受版本控制，不会反过来改变源码树。

### 1.1 提交构成（更正上一版的不实说法）

Build40 的起点是 Keychain 恢复的两个提交：`2ef3ad8`（Recover from a Keychain call that never returns）与 `1048339`（Never start queued Keychain work on an abandoned generation）。上一版本文档把 Build40 写成"只携带上面两个提交"，这是**错误**的：`1048339` 之后还有候选身份/证据/预算/路径前缀等收口提交。

历史 r11 指针提交相对 `1048339` 共 **28 个提交**（该计数只描述 r11）；当前 r19 提交不重复硬编码提交数：

1. 建立 Build40 候选身份并记录诚实验证状态；
2. 要求"没有物理点击生成按钮"的零调用声明；
3. 按实际观察记录 Build40 恢复证据；
4. 指向最终 ZIP 回读；
5. 明确恢复证据绑定的实际对象；
6. 说明 tsc 日志实际包含什么；
7. 把正式验收请求预算提升到 17 并完成空前缀修复；
8. 本轮第一段：剪贴板快照深拷贝、formal-only watchdog、Build40 身份台账跟随重冻结、offline staging/run 的 production digest 传递。
9. 本轮第二段：让 `WorkerConnection` 把 `MAVISO_OFFLINE_PRODUCTION_SHA256` 复制进显式构造的 worker 环境（第一段只传到 `NativeHostServices`，worker 仍收不到），并建立中间候选 `-r3`。
10. 本轮第三段（r4）：修正 r3 文档的证据指针（identity/offline 目录）、修复 identity checker 历史复核只切 manifest 却偷偷使用当前 dist 的问题（历史模式必须显式绑定留存字节或 `--app/--zip`，缺失即 fail-closed）、把默认候选与全部文档 retarget 到 `-r4`，并在独立证据目录重跑离线两组。
11. 本轮第四段（watchdog/cleanup 修复）：把 formal-only watchdog 从固定累计 720 秒改成空闲截止（600 秒无 progress 才触发，7200 秒绝对上界），`mark()` 每记录一个 native 阶段就 `progress()`，`FormalLiveGate` 成功路径也上报；凭据清理判定改为 cleared / failed_but_cleaned / interrupted_but_cleaned / failed 四态（后续 cleanup-verdict 修复新增 `failed_but_cleaned`，把“验收失败但清理已确认”与“清理失败/残留”分开），中断路径先拒绝符号链接再删本次运行自己的 `private-test-session`；补 `pasteboard-restore.test.mjs` 对 idle<terminal 与四态契约的机器可读绑定，并在本文档写下契约说明。
12. 本轮第五段（r5）：把默认候选与全部 tracked 文档/脚本/测试的"当前候选"指针从 `-r4` retarget 到 `-r5`，重建 App 与可信 Release harness、记录 `-r5` 候选身份并重签 update manifest；但 formal-offline run-01 失败、run-02 未运行，后续导出修复也未重建可信 r5 App/harness，故 r5 冻结未完成。
13. 导出同步第一段：按本次 requestId 建立导出目录基线，等待新目录、文件稳定与最终 SHA，旧 notice 不再提前判定完成。
14. 导出同步第二段：完成判定同时绑定本次 worker 成功回执与 PPTX/DOCX/PDF/HTML=16/15/15/14 独立文件计数，基线枚举 fail-closed，并补齐确定性负例。
15. 导出同步第三段：baseline notice 读取失败（nil）与成功读取的空串分离，baseline 未知时后续 notice 保持中性，避免假失败。
16. 本轮第六段（r6）：把默认候选与 tracked 文档/脚本/硬编码当前候选测试从 `-r5` retarget 到 `-r6`，明确 r5 历史证据不得迁移、r6 在指针提交时待验收；后续重建、冻结与两组 formal-offline 只写 r6 全新证据，不在本提交预写结果。
17. 清理判定补强：把“验收失败但清理已确认”从清理失败中分离为 `failed_but_cleaned`，launcher 仍强制非零退出，不放宽成功门槛。
18. formal-only 诊断第一段：仅在显式 formal scope 内为 `unsupported_body` 生成有界、去凭据的 `plan-validation-diagnosis.json`，由既有 native helper 在删除私有 session 前安全复制；不改变 validator、prompt、模型重试或原错误语义。
19. formal-only 诊断第二段：修复 Unicode well-formed/精确 UTF-8 字节边界、普通/nearest/slim/ultra 字段安全表示，以及 worker 初始化失败时的 formal capability 事务性隔离；第二轮独立审查为 APPROVE，但不等同完整 generation/UI/SA 全绿。
20. 本轮第七段（r7）：把默认候选与 tracked 文档/脚本/硬编码当前候选测试从 `-r6` retarget 到 `-r7`，如实记录 r6 formal-live 的 `unsupported_body` 失败；r7 仅为诊断候选且指针提交时待验收，后续重建、完整回归与两组 formal-offline 只写 r7 全新证据。
21. 本轮第八段（r8）：把默认候选与 tracked 文档/脚本/硬编码当前候选测试从 `-r7` retarget 到 `-r8`，如实记录 r7 真实 formal-live 在 11/17 次请求后因 PDF 正文 HTML `<table>` 被 `unsupported_body` 拒绝，并记录已独立 APPROVE 的纯文本计划 payload 修复（`evidenceText`/`renderHtml`）；r8 指针提交时待重建与验收，后续只写 r8 全新证据。
22. r8 formal-offline 保存/重开竞态修复（提交 `de168999`）：把保存面板从“visible 且 attached”提升为 owned 主 panel + key、嵌套 Go-to-Folder 子 sheet + enabled `PathTextField` 焦点、路径/目录/文件名/URL 精确校验与 fresh 文件/grant；只改 IntegrationTest 测试支持与静态契约，未改产品源码，未放宽保存、`123.40` 或重开断言。修复报告与独立 APPROVE 审查见 `artifacts/build40-final-r8-formal-offline/`。
23. 本轮第九段（r9）：把默认候选与 tracked 文档/脚本/硬编码当前候选测试从 `-r8` retarget 到 `-r9`，如实记录 r8 保存/重开竞态失败机制、r9 readiness 修复与尚待验收；r9 仅在此指针提交后重建、冻结与运行，后续只写 r9 全新证据。
24. r9 真实失败与 content_overflow 诊断：如实记录 r9 formal-live 第 9/17 次真实请求后产品以 `content_overflow` 失败（不是 `unsupported_body`，也没有 plan 诊断），并新增仅限 `formal-keychain-ui-v1` 的有界、去凭据 `content-overflow-diagnosis.json`（actual/projected 区分、Unicode/精确字节上界、0600、拒绝覆盖、harness 在删除私有 session 前安全复制）；未改 prompt、validator、`6.65` 页高 guard、字号或自动重试。独立审查 APPROVE 代码，但明确旧 14:24–14:29 build 不得作为 r10 冻结证据。
25. 本轮第十段（r10）：把默认候选与 tracked 文档/脚本/硬编码当前候选测试从 `-r9` retarget 到 `-r10`，如实记录 r9 `content_overflow` 失败与 r10 仅新增诊断且尚待验收；r10 只在指针提交后从最终 commit 重新 build、冻结与运行，后续只写 r10 全新证据。
26. r10 真实失败与原生 panel 激活修复（`19d0c148`）：r10 真实 formal-live 在 8/17 次请求后于首次 PPTX 导出目录面板失败；修复仅在 IntegrationTest 测试支持中，在展示前激活 application/host，在导航与确认前按真实 observation 有界激活 application 或 owned non-key panel，并保留严格 readiness、精确路径/grant、导出 receipt/SHA 与保存/重开断言。独立审查 APPROVE；真实 run-01 前置条件失败现场保留，run-02 聚焦 AppKit 通过不迁移为 r11 offline 通过。
27. 本轮第十一段（r11）：把默认候选与 tracked 文档/脚本/硬编码当前候选测试从 `-r10` retarget 到 `-r11`，如实记录 r10 真实导出面板 inactive/non-key 失败与 r11 harness 激活协调修复；r11 后续结果只绑定 r11 全新证据。
28. 本轮第十二段（r12）：按 G04 合同加入取消快照的新任务重试、精确六条真实 dispatch 的 Native/launcher/release 校验与确定性负例；默认候选、身份工具、测试和当前文档从 r11 retarget 到 r12。r11 的 5/6 G04 结果保留为历史失败，r12 尚待全新证据验收。
29. 本轮第十三段（r13）：修正两组 local frozen-candidate 测试仍生成三 POST G04 fixture 的问题，让它们复用精确六 POST 共享 fixture；默认身份指针、Build40 文档与 release notes 从 r12 retarget 到 r13。r12 完整 Node 回归的 12 个失败保留为历史，r13 必须从干净提交重新 build 与回归。
30. 本轮第十四段（r14）：修复 shipped-lifecycle harness 在宽大的 NSOpen/Save panel 文件列表中遍历受限而漏掉 panel chrome 的问题；保留原有 AX 身份与确认控件断言，并增加合成 AX 树回归。r14 的本地回归、两组 formal-offline 与 11/11 secret-free native gates 通过；真实 G04 在第五条 POST 后因 stale completion 上下文超时而失败，formal-live 未启动，原始证据保留。
31. 本轮第十五段（r16）：恢复 G04 stale-success 等待的显式 90 秒上限，并保留 `tasks.get` stale-poll 控制；r15 前次运行在 5 条 POST 记录、4 条 response outcome 后，于成功事件捕获前被 20 秒默认等待超时。r16 的 G04 六条 dispatch 通过，但后续 formal-live 在第 9/17 次请求后以 `content_overflow` 失败；未运行 SA。
32. 本轮第十六段（r17）：修正 G04 stale-poll 等待并验证六条 dispatch；formal-live 在第 9/17 次请求后因六页 PPTX `content_overflow` 失败，结果留作历史，随后仅 source-sync 到私有 feature branch。
33. 本轮第十七段（r18）：在共享测量/输出布局下为 fresh-model PPTX 增加有界 `.14` 英寸 inter-item spacing fallback；默认身份指针与活动构建文档 retarget 到 r18。
34. 本轮第十八段（r19）：为 owned native export panel activation 增加 harness 聚焦修复，并将默认身份指针与活动构建文档 retarget 到 r19；零调用探索性 preflight 在两次 activation request、100 次 poll 后仍未呈现 panel，且未发出网络请求；候选尚未构建或冻结。

合入方式为 **fast-forward**：隔离 worktree 的 `1048339` 直接快进到 `codex/maviso-v12`，两个 Keychain 修复提交的 SHA、作者与提交信息与隔离分支逐字节一致，未做 cherry-pick 重写。

## 2. Keychain 恢复修复（Build40 的原有改动）

Build40 原本的改动落在 `apps/macos/Sources/MavisoNative/KeychainVault.swift`（另有 `NativeHostServices.swift` 的调用点与 `ServiceSecurityTests.swift` 的测试）。问题不是"超时没报错"，而是超时之后**已经放弃的那次调用仍然能造成后果**。

### 2.1 超时只是看门狗，不是因果断言

旧文案让用户"确认 Mac 已解锁"，但锁屏只是 Security 卡住的其中一种可能。新类型 `KeychainOperationTimeout` 只说"响应超时"。写入与读取的文案刻意不同：读取放弃后不返回任何结果；写入的 `SecItemUpdate` 无法取消，**迟到的回执仍可能落地**，因此文案说"未能确认结果"，并明确"迟到的回执不会被采用"，它**不会**承诺"什么都没写"。

### 2.2 被放弃的代际不再执行排队的工作

`DispatchQueue.async` 无法取消已经阻塞在 `SecItem*` 里的调用，所以看门狗超时后不是等它，而是**退休它所在的那一代队列**：下一次操作换一条新的串行队列，不排在可能永不返回的调用后面。关键是**被退休那一代里还没开始的工作一律不启动**；若让退休代继续排空，一条更旧的 `SecItemUpdate` 可能在新操作之后才落地，把旧密钥重新写回去。

### 2.3 并发有背压，不是越卡越开线程

`liveAbandoned` 统计"已经超时但仍在 Security 里"的调用数，上限 `maximumAbandonedGenerations`（默认 2）。超过上限的新请求**立即**失败，而不是再开一条可能阻塞的线程。写入还有独立顺序闸门：只要存在未返回的 `abandonedMutations`，新的写入直接拒绝，读取不受影响。

### 2.4 迟到的结果被丢弃

`KeychainOperationAttempt` 用 `settled` 保证 `CheckedContinuation` 最多恢复一次。看门狗已经放弃的调用即使返回，也只记 `lateDropped`，**不会**把陈旧的值恢复给调用方。

### 2.5 任务入口先确认存在性

`NativeHostServices` 的 `tasks.start` 先 `vault.has` 再 `vault.read`：卡住的 Security 调用变成一次快速、无凭据的拒绝，任务**不会**被发送到本地任务进程。`models.list` 的超时降级为 `credentialStates:"unknown"`，恢复后又回到真实状态。

### 2.6 本轮新增：剪贴板深拷贝恢复与 formal-only watchdog

`fillPublicField` 曾在 `clearContents()` 之后把旧 `NSPasteboardItem` 实例写回通用剪贴板。当剪贴板非空时，AppKit 抛出不能被 Swift `catch` 的 `NSInvalidArgumentException`（"already associated with another pasteboard"）：async `defer` 被击穿，main queue 不再 drain，formal-offline 停在 Base URL 输入附近且永不退出。本轮修复：

- 新增 `apps/macos/Tests/AcceptanceSupport/PasteboardSnapshot.swift`：`snapshotPasteboardItems` 在 `clearContents()` **之前**把每个旧 item 的所有可读 `types`/`data` 深拷贝到新的 `NSPasteboardItem`；`restorePasteboard` 清空后写入这些新实例。
- `LiveModelGate.swift` 的 `fillPublicField` 改用上述 helper；**仍然恢复剪贴板**，没有改成不恢复，也没有删除/放宽 focus、strict native click 或 value committed 断言。
- 新增 `apps/macos/Tests/MavisoNativeTests/PasteboardSnapshotTests.swift`：只在私有命名 pasteboard（`app.maviso.test.pasteboard.*`）上操作，绝不读写用户通用剪贴板。旧实现下 3 个用例产生 4 个失败，其中 round-trip 直接复现 `NSInvalidArgumentException: ... already associated with another pasteboard`；深拷贝后 3/0。RED/GREEN 原始输出见 `artifacts/build40-final-formal-offline/red-green/`。
- 新增 `tests/native/pasteboard-restore.test.mjs` 与 `tests/native/offline-production-digest.test.mjs` 作为源码静态契约：前者禁止把旧实例写回、要求 snapshot 在 clear 之前且 restore 永不缺席；后者要求 `--formal-offline` 把 `MAVISO_OFFLINE_PRODUCTION_SHA256` 转发进 worker 环境。
- `RuntimeDiagnostics.swift` 新增 `startFormalOnlyWatchdog`，使用 `DispatchQueue.global`（不依赖 main actor/main queue），在 `runFormalOnly` 第一次 `await` 之前启动；到期则写 sanitized `watchdog-results.json` 并 `exit(124)`。它是最后兜底，不替代正常失败路径，也不掩盖错误。
- 该 deadline 是**空闲超时**而非整轮预算：`mark()` 每记录一个 native 阶段都会调用 `FormalOnlyWatchdog.shared.progress()` 重置计时。取值依据：`idleSeconds=600` 比单个生成任务的终态等待 `terminalSeconds=420` 多 180 秒余量（`tests/native/pasteboard-restore.test.mjs` 对二者做机器可读绑定），只有完全停止上报的阶段才会触发；`hardCeilingSeconds=7200` 是绝对上界，依据是 r4 实测 11/17 请求约 700 秒、整轮外推 1200–1600 秒，取 4–6 倍余量，因为外层 runner 没有自己的超时。计时使用 `ProcessInfo.systemUptime`，机器休眠期间不推进，休眠恢复后继续使用剩余预算。原先固定 720 秒累计计时会在合法长流程中途误杀（r4 真实运行即如此）。
- 凭据清理判定改为四态：`cleared`（成功路径，同时要求 `results.status=passed` 与 `liveModelGate.status=passed` 双成功，且 `credentialStore`/`credentialCleanup`/`keychainPersistence`、`keychain-cleanup.txt=true`、`workerStopped`/`ownedWorkerStopped=true`、会话根已删、`keychain-recovery` 已确认不存在等清理证据全部成立）；`failed_but_cleaned`（`results.status=failed` 但上述清理证据全部确认；它只说明凭据已清干净，不表示验收通过，launcher 强制非零退出；不要求 `liveModelGate.status=failed`，因为最终失败可能发生在 gate 之后）；`interrupted_but_cleaned`（watchdog 或宿主中断导致没有 `results.json`，但 Keychain 已确认不存在且临时公开配置目录已安全移除；保留原中断退出码 124/130/143）；`failed`（结果不可解析/状态未知、证据矛盾、存在残留或无法确认）。`keychain-recovery.txt` 与 `keychain-cleanup.txt` 只接受非符号链接的普通文件；中断路径会先拒绝符号链接/非目录，再删除本次运行自己的 `private-test-session`，因为 `exit(124)` 绕过了进程内的清理。`tests/native/cleanup-verdict.test.mjs` 在临时目录直接执行内嵌分类器并校验 case 映射，覆盖四态、损坏/未知结果、残留、恢复失败/符号链接、worker 未确认、存储类型不符与 gate 缺失；`release-verify.mjs` 与 local-frozen-candidate 验证不消费该注记，仍只接受成功运行，成功门槛未变。
- 离线 staging 改为逐文件检查：**每个 staged 文件的 link count 必须为 1，且 inode 不得与 production bundle 相同**；`cp -c` 克隆可接受，硬链接一律拒绝。staged worker 的 production 副本哈希在写入前后都与 `dist` 对应文件比对。
- 离线运行环境由 `run-formal-offline.sh` 导出 `MAVISO_OFFLINE_PRODUCTION_SHA256`；`FormalLiveGate` 仅在 `--formal-offline` 且值为 64-hex 时把它传给 `NativeHostServices`，`WorkerConnection` 再把该白名单键复制进显式构造的 worker 环境，使 prelude 的 `productionDigestVerified` 为 true，并在运行后再次校验。仅导出到 harness 进程并不够：子进程环境由 `WorkerConnection` 重建，不会自动继承父进程变量。

### 2.7 r5 run-01 的导出完成同步竞态：是 harness 缺陷，不是产品导出失败

**判定。** `run-01-nonempty` 第 19 项检查的失败是 **harness 的完成判定缺陷**，既不是产品导出失败，也不是"重跑就会消失的随机环境抖动"。`run-03-repro` 在同一候选、同一流程上 31/31 通过，只说明它在这一次时序里赢得了竞态，不能证明缺陷不存在。run-01 现场与 run-03 通过记录都保留；run-03 不当作 run-01 的修复。

**根因。** 旧 `FormalLiveGate.formalExportActual` 用 `document.querySelector('.notice')?.textContent.includes('导出')` 作为"导出完成"。`.notice` 在 `apps/workspace/src/Workspace.tsx` 中是常驻节点，成功提示会保留到下一次 `report()` 覆盖它，点击"导出文件"不会清空。于是从第二次导出起，上一次的"已导出到 …"提示立即满足谓词，`wait` 在首个 100 ms 轮询就返回，随后对目标目录的 16/15/14 文件校验**没有任何等待**。run-01 第 3 次导出在 worker 创建目录之前约 0.6 秒读取文件并抛出 `HostError`（桥接成 NSError 后只剩 `errorCode=0`）；worker 之后仍把目录与 16 个文件完整写出，而它失败时会删除整个 destination，这反证产品导出成功。`workers/tasks/src/documents.ts` 的 `exportOutputs` 与 `NativeHostServices.swift` 的 `outputs.save` 本来就是异步的。

**修复（只改 harness/测试支持代码，不改产品）。**
- 新增 `apps/macos/Tests/AcceptanceSupport/FormalExportSync.swift`。在点击"导出文件"**之前**捕获基线：本次 `requestId` 派生的目标目录名、`approved-generated-export` 已有导出目录及其普通文件计数、当前 `.notice` 文本；若目标目录已存在于基线中，直接以 `destination_existed_before_export` 拒绝复用旧目录。
- 用**既有** `wait("native export complete", seconds: 60)` 做有界等待；每个 100 ms 轮询要求：本次新目录出现、manifest 中每个预期文件是普通可读文件且大小大于 0、并且同一文件的 `(size, mtime)` 在相邻两次轮询中保持一致（可读稳定状态）。达到稳定后才逐文件重算 SHA-256，并保留原有的路径包含、PPTX style-guide 绑定当前 PPTX 哈希等全部断言。**没有固定 sleep、没有盲目重试、没有放宽文件或哈希断言**。
- **完成同时绑定本次 worker 成功回执（B2）。** 点击前安装 `WorkspaceWindowController` 既有的 `acceptanceResponseObserver` 验收响应观察缝；只在 `method=outputs.save`、`params.requestId` 等于本次 requestId、且桥接成功结果含 `pathLabel`（必须等于本次 `Maviso-<requestId 前 8 位>`）和 `files`（必须等于本次 manifest 文件数）时记录回执。该结果是 worker `exportOutputs` 在全部复制与二次摘要校验成功后返回的值；旧 notice、目录已存在或文件仅稳定都不构成成功。未观察到回执时 60 秒有界失败为 `worker_receipt_missing`（`errorCode=9`），回执不匹配为 `worker_receipt_mismatch`（`errorCode=10`），因此不会再出现"最终复检后 worker 失败并删目录仍 PASS"的假通过窗口。
- UI notice 仅作辅助：未变化的旧 notice 不构成完成信号；若 notice 在本次导出期间发生变化，则必须包含本次目标目录名，否则以 `notice_changed_without_destination` 失败。**baseline 或 current 的 notice 读取失败（nil）、current 为空/缺失均记为中性 `unknown`**；baseline 为 nil 时后续任何 current 都不得产生 `changed_without_destination`，且 nil 与“读取成功但为空”的基线不同（后者仍是真实变化）。不会在目的地已成功时误报 `notice_changed_without_destination`（P2）。完成判据始终是"本次新目录 + 预期文件稳定 + 本次 worker 成功回执 + 最终 SHA"。
- **独立文件数契约（B3）。** `FormalExportFormatContract` 按格式硬断言 PPTX=16、DOCX=15、PDF=15、HTML=14：先用该常量校验本次 manifest 长度，再在 `verify()` 中独立枚举实际导出目录的普通文件，逐路径检查"无额外/无符号链接、预期文件齐全、实际数等于契约数"，最后仍逐文件保留 SHA-256。缺失、额外、重复 manifest 与未知格式均有确定性负例；manifest 长度不再自证通过。
- **基线枚举 fail-closed（P4）。** `FormalExportBaseline.capture` 不再用 `try?` 吞掉目录枚举错误；approved 路径存在但不是目录、或任一目录枚举失败，均以 `baseline_unreadable`（`errorCode=13`）拒绝，避免静默得到空基线后复用旧目录。
- 失败诊断：`FormalExportSyncFailure` 以 `CustomNSError` 桥接，带非零 `errorCode` 与结构化 `diagnostic`（`stage`、`waitObject`、`failureCategory`、`timedOut`、预期/已出现/稳定/实际文件计数、`noticeState`），不写路径、文件名、notice 原文或凭据。`native-failure.json` 在导出同步失败时得到 `category=export_sync_failure` 与 `exportSyncFailure`；`HostError` 只通过固定消息白名单映射成 `hostReason`。60 秒有界超时仍保留，并区分 `new_export_directory` / `expected_files` / `file_stability` / `worker_receipt` 四类等待对象。
- 不改变 17 请求预算、corrected retry、`formal-keychain-ui-v1` scope/origin/path-prefix，以及 600 秒空闲 / 7200 秒硬上界的 formal-only watchdog。

**RED/GREEN 与验证（r5 竞态修复，历史）。** 先把旧判定原样抽成可测试状态，再新增 7 个确定性 Swift 测试：旧 notice 仍在而新目录尚未出现时，RED 为 **7 个用例 / 22 个失败**（核心断言是 `complete` 而非 `waiting(new_export_directory)`）；GREEN 为 **7/0**。修复后的全量 `swift test` 为 **168 测试 / 0 失败**；新增 6 个子测试的 Node 静态契约（基线顺序、稳定等待、哈希/style、诊断、17 预算与 watchdog）与相关既有静态契约合计 **23/0**；`tsc --noEmit` 0 错误；Release harness 在独立 scratch 编译成功。RED/GREEN 原始日志、机制、测试计数与残余风险见 `artifacts/build40-final-r5-formal-offline/export-race-fix-report.md`。

**本轮 B2/B3/P2/P4 加固。** 在旧实现上先加四项可编译 RED 断言（notice nil 被判 changed、文件稳定即完成、目录多一个文件仍 verify 通过、approved 非目录静默返回空基线）：**11 用例 / 6 失败**（`export-hardening-red.log`）。实现回执门、格式计数、notice 中性与基线 fail-closed 后，聚焦组 **14/0**（`export-hardening-green.log`），全量 `swift test` **175/0**（`evidence/export-hardening-swift-full.log`），Node export-sync **8/0**（`export-hardening-node-export-sync.log`），连同既有静态契约聚焦 **25/0**（`export-hardening-node.log`），`tsc --noEmit` exit 0（`export-hardening-tsc.log`），Release harness 独立 scratch 编译成功 77.96 s（`evidence/export-hardening-release-build.log`）。

**第二轮审查 baseline-nil 补强。** 第二轮独立审查指出：baseline notice 读取失败（nil）被折叠为 `""`，当随后 current 是旧 notice 时仍会得到 `changed_without_destination`，在 worker 回执/文件/SHA 成功后形成假失败（P2-B1）。修复为 `guard let rawBaseline = baseline else { self = .unknown; return }`：baseline 未知时对任意 current 均保持中性；baseline 为成功读取的空串时仍保留原有真实变化语义。确定性 RED：baseline nil + current oldNotice / nil / newNotice、以及 nil 与空基线区分，**15 用例 / 5 失败**（`export-hardening-red-baseline-nil.log`，失败全部来自新增的 `testUnknownBaselineNoticeStaysNeutralForEveryCurrentValue`）；修复后聚焦 **15/0**（`export-hardening-green-baseline-nil.log`），全量 `swift test` **176/0**（`evidence/export-hardening-swift-full-baseline-nil.log`），Node export-sync **8/0**（`export-hardening-node-export-sync-baseline-nil.log`），Node 聚焦合计 **25/0**（`export-hardening-node-baseline-nil.log`），`tsc --noEmit` exit 0（`export-hardening-tsc-baseline-nil.log`），Release harness 独立 scratch 增量编译成功 15.53 s（`evidence/export-hardening-release-build-baseline-nil.log`）。

**本轮收尾复核。** 中断现场按原样审查后，未发现需要改写的功能性缺陷；实现与测试保留，文档只补充复核记录。为复核确定性，上一轮用旧 notice 谓词对当前 7 个用例做独立注入 RED（`notice.contains("导出")` 即 `complete`）：**7 用例 / 18 失败**，核心仍是旧 notice 让新导出提前 `complete`，且目录未创建时旧即读路径报 `fileMissing` 而非 `directoryMissing`（`export-race-final-red-legacy-notice.log`）；恢复实现后同一组用例 GREEN **7/0**（`export-race-final-green.log`）。原始 7/22 RED 日志保留。最新全量 `swift test` **176/0**（聚焦 15/0）、Node 静态契约 **25/0**（export-sync 新增 8）、`tsc --noEmit` 0 错误、Release harness 独立 scratch 编译成功、候选身份检查 26/0；日志路径见 §5。**本轮仍未重跑完整 offline/native/SA，也未重建 App 或 r5 可信 harness。**

**边界。** r5 导出修复收尾时**没有**重建 App、没有重建 r5 可信 Release harness、没有重跑完整 offline/native/SA，也没有移动当时的 `-r5` 候选指针。因此 r5 运行证据仍绑定旧 harness；本次 r6 指针提交后才允许在全新目录重建与验证修复后的 harness。r5 原始 161/0 的 `evidence/regression-swift.log` 已被 168/175 全量日志覆盖且字节不可恢复（严禁重建伪造）；**r6 必须使用全新证据目录**，不复用/覆盖 r5 任何证据。

### 2.8 r6 真实失败与 formal-only 诊断（历史实现审查，不是 r7/r8/r9 验收）

r6 formal-live 的第 8 次请求在 HTTP 200 后被产品 validator 以 `unsupported_body` 拒绝；原 offending item 未持久化，不能从该次运行反推具体类别。随后增加的诊断只覆盖显式 formal scope：worker 在私有 home 写出去凭据、有 UTF-8 字节上界的 `plan-validation-diagnosis.json`，native harness 在清理前通过 `FormalPlanDiagnosisArtifact.copy` 做普通文件/大小/schema/权限检查后复制到输出目录。成功或无诊断时必须报告 absent，不能伪造文件。

第二轮独立审查 `artifacts/build40-final-r6-real-model/plan-diagnostic-review-round2.md` 对 Unicode/精确字节边界和初始化 capability 隔离给出 SPEC/PASS、QUALITY/PASS、APPROVE。该审查只批准诊断候选线，不是完整 generation、UI、SA 或 release 通过；r7 当时仍须重新构建 harness 并跑完整回归与两组 formal-offline（r7 随后完成，见 §2.9 与其 refreeze-report）。

### 2.9 r7 真实失败与 r8 纯文本计划修复（历史失败 + 已审查修复，不是 r8/r9 验收）

r7 真实 formal-live 在 2026-12-02T18:25:41Z → 18:34:50Z 对 `qwen3.8-flash` 发出 **11/17** 次请求（2 GET + 9 POST，全部 HTTP 200），随后在 **PDF 计划生成**处失败：第 11 次请求返回 200，但 worker 终态为 `unsupported_body`，24 checks / 23 passed，`liveModelGate.status=failed`，**没有自动重试**。失败前已完成 3 次 PPTX 计划与 DOCX 导出的 15/15 逐文件 SHA；未产生 PDF/HTML 导出，也未伪造。证据只作历史、不得迁移：`artifacts/build40-final-r7-real-model/formal-live-run-01/` 的 `results.json`、`native-job-failure.json`、`plan-validation-diagnosis.json`、`diagnosis-offending-item.json`、`plan-diagnosis-analysis.md`。

根因（仅由留存诊断支持）：PDF p3 item0 的 body 是 **235 字符的 `<table><thead>…</table>` HTML 源文本**，`normalized` 与 `raw` 逐字节相同（`nfkcChanged=false`、`whitespaceChanged=false`、`flags.htmlTags=true`）；最近证据 block 的 validator 可见文本为 337 字符纯文本，`commonPrefix=commonSuffix=firstMismatch=0`。validator 的"逐字连续摘录"规则**正确拒绝**了带标签的 HTML 源；不是归一化、数字/URL 越界、凭据或传输问题，也不是诊断缺失。产品未持久化 provider 响应体，因此不能从该次运行外推模型系统性地偏好 HTML。

r8 修复（提交 `d1481bcf`，独立审查 `artifacts/build40-final-r7-real-model/plain-text-plan-review.md` 为 SPEC/QUALITY PASS、APPROVE）：`packages/generation/src/planning.ts` 的模型 block payload 改为 `{…,evidenceText:visibleHTMLText(block.html),renderHtml:sanitizeHtml(block.html,RENDER_HTML_OPTIONS)}`，**不再暴露 `html` 字段**；`evidenceText` 与 validator 的 `evidenceParts` 使用同一函数、同一输入、同一 NFKC/空白归一化。`PLAN_SYSTEM_PROMPT` 明确 evidenceText 是唯一 canonical block 证据、renderHtml 只用于 layout，并禁止 HTML/XML、Markdown 表格、code fence、renderHtml 源码、plan/page title、rationale、brief 与新句进入 body；视觉 block 允许空 body，但必须引用 block/media（含全部 requiredBlockId）。`validatePlan`、requiredBlockId、`empty_page`、四格式与 sanitize 选项**均未放宽**；离线 fixture 与 UI synthetic fixture 只把过滤字段从 `b.html` 换成 `b.evidenceText`。

边界：残余风险是模型仍能看到 sanitized `renderHtml` 并可能复制（validator 仍会拒绝，测试已固定该行为）；prompt 有一处非阻塞措辞 nit（"rendered verbatim from renderHtml" 可更精确）；token 约增加 1–2k。**模型是否遵守新 prompt 尚未在真实 formal-live 中验证（r8 未运行 17 请求门，r9 也未运行）；若仍复现同类 `unsupported_body`，应先在留存诊断确认 offending item 仍是 HTML 类，再评估进一步弱化模型可见的 renderHtml，不应放宽 validator。**

### 2.10 r8 formal-offline 保存/重开失败与 r9 保存面板 readiness 修复（不是 r9 验收）

**r8 失败现场。** r8 完成 App/harness 重建、identity/update 与完整回归（Node 741/732/0/9、Swift 185/0、npm build exit 0、relocation 7/7 与 5/5、identity 26/0），但 formal-offline `run-01-nonempty` 在 `OFFLINE / formal native flow` 的 **formal native HTML save and reopen** 场景以 harness exit 1 结束：28 项已记录检查 / 27 通过 / 15 synthetic dispatch，`results.status=offline_fixture_failed`。点击 `primary` 后产品通过 `beginSheetModal` 呈现保存 sheet；旧 harness 只以 `visible && sheetParent === controller.window` 判定“面板出现”，不等待 panel 成为 key，也不确认 ⌘⇧G 的 Go-to-Folder 子 sheet 出现，路径文本因此落进文件名输入框，面板把 `/` 变成 `:` 并提交 `:Users:…:saved-synthetic.html`（4,877 bytes，含 `123.40`），`saved-synthetic/` 为空且无 `native-save-grant.json`；随后 `guardPickerInput` 以 `key=38237 owned=false` 拒绝。判定为 **harness 测试支持代码的原生 picker 同步竞态**，不是产品保存或纯文本计划修复失败；期望路径未保存、重开断言未执行，因此 r8 不能写成通过，run-02 按协议未运行，所有 r8 证据保留在 `artifacts/build40-final-r8-formal-offline/run-01-nonempty/` 且不得迁移为 r9 证据。

**r9 修复（`de168999`，独立审查 `save-picker-race-review.md` 为 SPEC/QUALITY PASS、APPROVE）。** `SavePickerReadiness` 把阶段拆成 owned 主 panel + key、嵌套 Go-to-Folder 子 sheet visible/key + enabled `PathTextField` 焦点、路径字段精确等于目标、返回主 panel、landed directory、文件名与 `panel.url` 目标精确匹配；`navigatePicker` 在发送 ⌘⇧G 与路径输入前分别有界等待，路径逐 chunk 重做焦点守卫，提交前校验 `saveTarget`，任一不满足即失败关闭。Formal 保存前要求 `saved-synthetic/formal-roundtrip.html` 与 `native-save-grant.json` 均不存在（fresh），保存后等待新文件 + grant + dirty 清除并校验 `exactFileMatches=true`；重开 panel 也等待 key/readiness；`123.40` 与重开完成断言未放宽。没有修改 `apps/macos/Sources`、`packages`、`workers` 或产品保存逻辑；新增诊断 `save-picker-diagnostic.json` 只写阶段/焦点类别/匹配布尔值，不写路径或字段值原文。

**证据缺口。** RED 阶段未保留 legacy 占位实现或 RED 日志，报告的 `10 tests / 20 assertion failures` **无法独立复核**（审查 §4、§5 R1）；不重建、不伪造。GREEN 独立复核为 Swift 10/0、Node 新增 5/0、native 静态契约 97/91/0/6、`tsc` exit 0、Release scratch 编译通过；聚焦保存 preflight 2/2（真实 AppKit 保存）与导入 preflight 51/51 只证明共享 picker 路径，不替代两组 formal-offline。**r9 的两组 formal-offline 必须使用全新目录与 r9 harness 重新产生保存/重开证据。**

### 2.11 r9 真实 content_overflow 失败与 r10 诊断候选（历史失败 + 已审查新增，不是 r10 验收）

**r9 失败现场。** r9 的两组 formal-offline 在自身 r9 冻结上通过（31/31、17/17），但真实 formal-live 在 2026-12-03T05:24:44Z → 05:30:39Z 对 `qwen3.8-flash` 发出 **9/17** 次请求（2 GET + 7 POST，全部 HTTP 200）后失败：第 9 次是 organizer 编辑后的 PPTX 重生成（`generation-input-pptx-C3DECA82`，document version 18，targetPages=6），HTTP 200 后 generate job 终态为 **`content_overflow`**；`packages/generation/src/renderers.ts` 的 `layoutPage` 在 `y+h` 超过 `6.65` 英寸时拒绝写出，不截断必留内容。本次 `results.json` 为 17 checks / 16 pass / 1 fail，只完成首个 PPTX 的 16/16 导出，未生成 DOCX/PDF/HTML、保存/重开、invalid-key 或 corrected retry；没有自动重试或降低断言。证据在 `artifacts/build40-final-r9-real-model/formal-live-run-01/`（`failure-analysis.md`、`execution-report.md`、`native-job-failure.json`）。

**失败类别边界。** 这是 `content_overflow`，不是 `unsupported_body`；`plan-validation-diagnosis.json` 在输出根与 WorkerHome 均不存在（`diagnosis-verification.json` verdict=absent）。该 absence 不证明历史 HTML/`unsupported_body` 问题已修复，也不能从本次运行反推具体溢出 page/item：旧版本只保留固定 native failure metadata，没有 offending item。

**r10 新增诊断（提交 `5b36f55`）。** 只在 `acceptancePolicy.scope === 'formal-keychain-ui-v1'` 的 formal 运行安装：`packages/generation/src/renderers.ts` 在首个 `y+h>max` 处记录 actual observation 后仍抛原错误；`packages/generation/src/content-overflow-diagnosis.ts` 用同一测量/布局公式回放 plan，输出 `schema=content-overflow.v1`、guard 版本、首个失败 page/item/kind、`actual` 与 `projected` 标记、`measuredHeight/availableBefore/overflowBy`、未评估 tail 与有界文本窗口；worker 仅在 formal 且 `code=content_overflow` 时写 `content-overflow-diagnosis.json`（UTF-8 ≤256 KiB、0600、原子 no-overwrite、普通 HOME 目录，失败只吞掉、不改 job、不重试）；harness 在删除私有 session 前通过共享 bounded copier 安全复制（拒绝 symlink/FIFO/非普通/超限/非法 JSON，目标 0600）。成功、其他错误、非 formal 或初始化失败均不生成文件。**prompt、validator、`6.65` guard、字号、布局参数与请求数均未改变。**

**审查与构建时效。** `artifacts/build40-final-r9-real-model/content-overflow-diagnostic-review.md` 独立复核为 SPEC/QUALITY PASS、代码 APPROVE；同时判定当前 14:24–14:29 worker/App/ZIP/harness 早于 14:25 最终源码、结构上不是最终源码的构建产物（P2，r10 冻结阻断），必须从最终 commit 干净重建。该审查还要求 r10 的 run-summary 分别报告 plan 与 contentOverflow 诊断的 absent/present，不得复用 `unsupported_body` 的 absent 结论；这是 r10 证据工具要求，不是产品通过。

**证据缺口（不伪造）。** 诊断实现报告声称的 RED 8 tests / 1 pass / 7 fail 没有保存原始 RED 日志，无法从当前现场独立重放；r9 的 formal-live 也没有保存具体溢出 page/item。r10 只能以全新构建、全新回归与全新 formal-offline 证据证明新增诊断没有改变产品行为；真实模型是否仍复现 `content_overflow` 必须另行授权，不在本轮。

### 2.12 r10 真实导出面板失败与 r11 激活协调（历史失败 + 已审查 harness 修复，不是 r11 验收）

**r10 失败现场。** r10 自身的重冻结、identity/update、完整 Node 768/759/0/9、Swift 204/0 与两组 formal-offline 31/31、17/17 已通过，但真实 formal-live 是另一道门：在 2026-12-03 的 run-01 中，恰好 8 次真实请求（2 GET + 6 POST，全部 HTTP 200）完成首次 PPTX 六页预览后，点击“导出文件”得到真实 NSOpenPanel，却在 `owned picker panel is visible and key` 等待 10 秒超时。`native-failure.json` 记录 `applicationActive=false`、`frontmostIsHarness=false`、`ownedWindowKey=false`、`deficiency=applicationNotActive`，且 main panel present/attached/visible=true、key=false。harness 因此没有发布 Go-to-Folder 路径键入，也没有批准 panel；结果为 15 checks / 14 pass / 1 fail，无 request-scoped export、receipt、DOCX/PDF/HTML、保存/重开、corrected retry、invalid-key 或 G04。失败但清理完成（`failed_but_cleaned`），不是模型、validator 或布局失败。原始现场在 `artifacts/build40-final-r10-real-model/formal-live-run-01/`，不得迁移为 r11 通过。

**r11 harness 修复（`19d0c148`）。** 新增 `NativePanelActivationCoordinator` 与 AppKit adapter：展示前要求真实 application active、frontmost harness、host visible/key，并真实调用 `NSApp.activate`、`makeKeyAndOrderFront`、`NSRunningApplication.activate`；展示后在共享 `navigatePicker`/`confirmNativePanel` 边界，仅在真实 observation 显示 application/frontmost 缺失时激活一次，或恰有一个 visible/owned/attached main panel 且 non-key 时请求一次 `panel.makeKey()`。API 返回只记 attempt，绝不伪造 ready；后续 observation 仍须通过既有 `SavePickerReadiness`，持续外部抢占会有界 timed_out。共享 observe-only 路径、Go-to-Folder sheet、path focus/enabled、精确目录/文件名/URL、grant、worker receipt、16/15/15/14、SHA、保存/`123.40`/重开断言均未放宽；产品 `apps/macos/Sources` 与 `NativeDialogs.swift` 无差异。诊断只含安全类别、布尔状态、计数与 frontmost bundle/pid，不含窗口标题、路径、字段内容或凭据。

**聚焦证据与边界。** 独立审查确认 Node RED 7 tests / 4 pass / 3 fail、Swift wait-only RED 15 tests / 12 pass / 3 个失败测试（13 个失败断言），修复后 Swift 15/15、Node 27/21/0/6、tsc 与 Release scratch exit 0；真实 AppKit save 2/2、import 51/51、export-directory 2/2，其中 export run-02 先由 Finder 前置制造 inactive/non-key，再一次 application activation 后由真实 observation 恢复 owned panel key。原 run-01 前置条件失败仍保留，run-01/run-02 harness 哈希不同。上述只是修复准入证据；r11 必须从指针提交重新 build 并跑完整回归与两组 formal-offline，不能把聚焦 AppKit 结果当作本轮通过。

## 3. 产物与哈希

| 产物 | 路径 |
| --- | --- |
| App 可执行文件 | `dist/Maviso.app/Contents/MacOS/Maviso` |
| ZIP | `dist/Maviso-macos26-arm64.zip` |
| 身份清单 | `artifacts/candidate-build40-20261204-final-r19/CANDIDATE.json` |
| 源码快照 | `artifacts/candidate-build40-20261204-final-r19/source-snapshot.json` |

**哈希不写进本文件。** App/ZIP 的字节每次重新打包都会变，把 SHA-256 抄进文档必然在下次构建后过期。权威值只有一处：`CANDIDATE.json` 的 `candidate.appSHA256` 与 `candidate.archiveSHA256`，并可用 `node scripts/build40-identity-check.mjs` 现场核对磁盘字节。

签名与分发状态：**ad-hoc 签名**，**未公证**，未发布、未创建 tag、未触发 CI。r17 frozen source commit 曾 source-only 快进到私有 `codex/maviso-v12` feature branch；当前 r19 tracked changes 尚未提交或同步，任何 App/ZIP 均未上传。`MavisoProofOnly=false`（非 proof 包）。`githubCiVerified=false`。

更新资产：r11 重冻结前的 `dist/Maviso-update.json` 与 `dist/SHA256SUMS` 属于 r10，已留存到 `artifacts/build40-final-r11-formal-offline/retired-update-manifests/`；r12 至 r18 的原始文件也分别保存在其候选证据目录。r19 重冻结时须先复核旧归档，再对 r19 ZIP 重新签名并生成新 `dist/SHA256SUMS`；不得覆盖旧证据，也不得把任何旧清单当作本轮身份。

## 4. 构建与冻结步骤

```sh
export MAVISO_NATIVE_SCRATCH_PATH="$PWD/apps/macos/.build/b40-r19-native"
CONFIGURATION=release \
NATIVE_INTEGRATION_BUILD_ARTIFACTS="$PWD/artifacts/build40-final-native-r19" \
  bash scripts/native-integration-test.sh --build-only

node scripts/build40-record-candidate.mjs --out artifacts/candidate-build40-20261204-final-r19
node scripts/build40-identity-check.mjs --json
```

`native-build.sh` 中 `APP_BUILD=40`。构建会先 `npm run build` 生成 `dist/workspace` 与 `dist/worker`，再打包完整运行库（Node / LibreOffice / FFmpeg / yt-dlp）。`native-integration-test.sh --build-only` 同时编译可信 Release harness、执行版本内的重定位 smoke，并把 harness 路径写入 `dist/native-acceptance/executable-path.txt`。构建号提升落在它真实的定义处：`native-build.sh` 的 `APP_BUILD`、`local-frozen-candidate.py` 的 `BUILD`、`ShippedLifecycleGate.swift` 的 `CFBundleVersion` 断言，以及 producer 合成 fixture 的精确值——后者随之移动，而不是放宽断言。

## 5. r5–r18 历史验证与 r19 待验收项

下表中的 r5–r18 数值与路径均为**历史证据**，不得迁移为 r19 结果。r5 原始 161/0 Swift 日志不可恢复；r6/r7/r8/r9 的失败与缺口继续按各自报告披露。r10 真实 formal-live 在 8/17 次请求后于首次 PPTX 导出目录面板以 activation/key readiness timeout 失败；r11 G04 为 5/6 POST；r12 的完整 Node 回归有 12 项旧 G04 fixture 失败；r13 native gates 为 10/11，Save As panel 控件枚举超时。r14 G04 在五条 POST 后因 stale completion 上下文超时失败；r15 G04 因等待时限错误在 stale success 捕获前失败。r16 与 r17 formal-live 在第 9/17 次请求后以 `content_overflow` 失败（16/24 combined requests）；r18 的 G04 与 native gates 通过，但 formal-live 在第 9/17 次请求后等待 owned export panel 激活时以 `native_wait_timeout` 失败（16/24 combined requests）。R18 generic release scan 保持 blocked，独立 marker 分类收据不改变该状态。各候选证据均保留在原始目录，不迁移为 r19 结果。

| 项目 | 结果 |
| --- | --- |
| r11 G04 与后续 formal-live（历史失败，不可迁移） | invalid-key 1/1 通过；G04 实测 5 POST，少于精确 6；formal-live 被停止且无最终结果。r11 不是完整真实组通过 |
| r12 完整本地回归（历史失败，不可迁移） | Node 772 tests / 751 pass / 12 fail / 9 skip；12 项失败全来自两个 local-candidate 套件使用旧三 POST G04 fixture。`tsc` 0、Swift 210/210、npm build exit 0、identity tests 12/12、Release relocation 通过，候选 identity check 退出码 0；r12 未运行 offline/UI gates |
| r13 完整本地回归（历史，已通过） | Node 772 tests / 762 pass / 0 fail / 10 skip；`tsc` 0、Swift 210/210、npm build exit 0、identity tests 12/12、Release relocation 通过 |
| r13 formal-offline run-01 / run-02（历史，已通过） | 两组各 31/31 checks、17/17 synthetic dispatches；`liveModelGate=not_run`，real model/API requests 0；各自导出与保存/重开验证通过 |
| r13 secret-free native gates（历史失败，不可迁移） | 10/11 gates，291/293 checks；`shipped-lifecycle` 截图中实际 Save As panel 可见，但 bounded AX traversal 未找到保存面板控件并超时。独立 verifier 记录 0 real model/API requests；cleanup 16/16 passed。失败证据与 verifier 在 `artifacts/build40-final-native-gates-r13/run-01/` |
| r14 完整 Node（含 generation）/ tsc / Swift / npm build（历史，通过） | Node 772 tests / 762 pass / 0 fail / 10 skip；`tsc` 0、Swift 210/210、npm build exit 0、identity tests 通过、Release relocation 通过 |
| r14 App、identity 与 formal-offline（历史，通过） | 候选与可信 Release harness 完成重建；两组 offline 各 31/31 checks、17/17 synthetic dispatches，真实 API/model requests 0 |
| r14 secret-free native gates（历史，通过） | 11/11 gates、320/320 checks；不包含真实模型请求 |
| r14 real invalid-key / G04（历史失败，不可迁移） | invalid-key 1/1 通过；G04 观察到 5 条 POST，stale-context check 超时；formal-live 未开始。失败原始证据保留于 `artifacts/build40-final-r14-real-model/run-01/` |
| r15 完整本地回归、App/harness 与 identity（历史，通过） | Node 772 tests / 762 pass / 0 fail / 10 skip；Swift 213/213、`tsc` 0、npm build、identity/update 与 Release relocation 通过；candidate 保留于 `artifacts/candidate-build40-20261204-final-r15/` |
| r15 formal-offline run-01 / run-02（历史，通过） | 两组各 31/31 checks、17/17 synthetic dispatches，真实 API/model requests 0；原始输出保留于 `artifacts/build40-final-r15-formal-offline/` |
| r15 secret-free native gates（历史，通过） | 11/11 gates、319/319 checks；不包含真实模型请求 |
| r15 real invalid-key / G04（历史失败，不可迁移） | invalid-key 1/1 通过；G04 记录 5 条 POST、4 条 response outcomes；stale-success wait 用 20 秒默认值而非原 90 秒等待，在成功事件捕获前超时；formal-live 未启动 |
| r16 完整本地回归、App/harness 与 identity（历史，通过） | 构建、回归、identity/update 与 Release relocation 通过；candidate 保留于 `artifacts/candidate-build40-20261204-final-r16/` |
| r16 formal-offline run-01 / run-02（历史，通过） | 两组各 31/31 checks、17/17 synthetic dispatches；真实 API/model requests 0 |
| r16 secret-free native gates 与 invalid-key / G04（历史，通过） | 11/11 gates、320/320 checks；invalid-key 1/1；G04 按完整六 dispatch 合同通过 |
| r16 formal-live / SA（历史失败，未完整验收） | G04 六条 dispatch 通过；formal-live 在 9/17 次模型请求后以 `content_overflow` 失败，结果为 16/17 checks；总计 16/24 invalid-key + G04 + formal 请求。SA 未运行；release scan 原始状态 blocked |
| r17 完整本地回归、App/harness 与 identity（历史，通过） | 构建、完整回归、identity/update 与 Release relocation 通过；候选保留于 `artifacts/candidate-build40-20261204-final-r17/` |
| r17 formal-offline run-01 / run-02（历史，通过） | 两组各 31/31 checks、17/17 synthetic dispatches；真实 API/model requests 0 |
| r17 secret-free native gates 与 invalid-key / G04（历史，通过） | 11/11 gates、319/319 checks；invalid-key 通过；G04 完成精确六条 dispatch |
| r17 formal-live / SA（历史失败，未完整验收） | formal-live 在第 9/17 次模型请求后的 PPTX 生成以 `content_overflow` 失败；组合 invalid-key + G04 + formal requests 为 16/24，managed runner 返回码 1；SA 未运行，release scan 保持 blocked |
| r18 formal-live / SA（历史失败，不可迁移） | G04 六条 dispatch 与 11/11 native gates（320/320 checks）通过；formal-live 在第 9/17 次请求后以 `native_wait_timeout` 失败，等待 owned native export panel activation（未生成 overflow diagnosis），组合 invalid-key + G04 + formal 请求为 16/24；managed runner 返回码 1，SA 未运行；generic release scan 保持 blocked |
| **r19 完整本地回归、App/harness 与 identity** | **待执行**；全新证据写入 r19 专属目录 |
| **r19 formal-offline run-01 / run-02** | **待执行**；使用全新目录与 r19 harness；两组须各 31/31 checks、17/17 synthetic dispatches，run-01 失败则停止 run-02 |
| **r19 secret-free native gates 与 real model gates** | **待执行**；11 个 native gates 独立通过后，再按批准预算执行 invalid-key、G04 六请求与 formal-live；失败证据原样保留且不得自动重试 |
| r10 完整回归与 formal-offline（历史，不可迁移） | Node 768 tests / 759 pass / 0 fail / 9 skip、Swift 204/0、identity 26/0、npm build exit 0、relocation 7/7 与 5/5；两组各 31/31、17/17，3×PPTX=16 + DOCX=15 + PDF=15 + HTML=14；只证明 r10 历史状态，不是 r11 结果 |
| r10 formal-live（历史失败，不可迁移） | 恰好 8/17 次真实请求后，首次 PPTX 导出目录 panel inactive/non-key，`native_wait_timeout`；15 checks / 14 pass / 1 fail；无完成导出、corrected retry、invalid-key 或 G04；失败现场与清理证据保留，不是 r11 证据 |
| r9 完整回归与 formal-offline（历史，不可迁移） | Node 746/737/0/9、Swift 195/0、identity 26/0、npm build exit 0、relocation runtime 7/7 与 launcher 5/5；两组各 31/31、17/17；只证明 r9 历史状态，不是 r11 结果 |
| r9 formal-live（历史失败，不可迁移） | 第 9/17 次真实请求 HTTP 200 后 organizer 重生成 PPTX 以 `content_overflow` 失败；17 checks / 16 pass / 1 fail；只完成首个 PPTX 16/16；无 plan 诊断、未重试；不是 r11 证据 |
| r8 完整回归（历史，不可迁移） | Node 741 tests / 732 pass / 0 fail / 9 skip，`tsc --noEmit` 0 错误，Swift 185/0，`npm run build` exit 0，Release relocation runtime 7/7 与 launcher 5/5，identity 26/0；只证明 r8 历史状态，不是 r9 结果 |
| r8 App / harness / identity / update（历史，不可迁移） | App `82612152…`、ZIP `fa3cbcb2…`、可信 harness `7225b0b5…`；identity 26/0，历史 r7 复核 27/0；update manifest 与 SHA256SUMS 重签且校验通过。**r8 的 App、harness、candidate 与 update 证据不得复用为 r9** |
| r8 formal-offline（历史失败，不可迁移） | `run-01-nonempty` 28 项已记录检查 / 27 通过 / 15 synthetic dispatch，harness exit 1，失败于原生 HTML 保存/重开（冒号文件名副作用、`saved-synthetic/` 为空、无 grant）；此前 3×PPTX + DOCX + PDF + HTML 导出逐文件 SHA 已通过（16/16、16/16、16/16、15/15、15/15、14/14）。`run-02-empty` 未运行。见 §2.10 |
| r8 保存/重开竞态修复审查（历史） | `de168999` 独立 SPEC/QUALITY PASS、APPROVE；Swift 10/0、Node 5/0、native 静态 97/91/0/6、`tsc` exit 0、Release scratch 编译通过；RED 日志缺失，`10 tests / 20 failures` 不可独立复核；聚焦保存 preflight 2/2、导入 preflight 51/51 不等于 formal-offline |
| r7 完整回归与 formal-offline（历史，不可迁移） | r7 原始报告记录 Node 738 tests / 729 pass / 0 fail / 9 skip，Swift 185/0，两组各 31/31、17/17，3×PPTX=16 + DOCX=15 + PDF=15 + HTML=14；这些只证明 r7 历史状态，不是 r9 结果 |
| r7 formal-live（历史失败，不可迁移） | 第 11/17 次真实请求返回 HTTP 200 后，PDF 计划以 `unsupported_body` 失败（p3 item0 为 235 字符 `<table>` HTML），24 checks / 23 passed，未重试，只导出 3×PPTX 与 DOCX；证据只保留在 `artifacts/build40-final-r7-real-model/` |
| r6 完整回归与 formal-offline（历史，不可迁移） | r6 原始报告记录 Node 696 tests / 687 pass / 0 fail / 9 skip，Swift 176/0，两组各 31/31、17/17；这些只证明 r6 历史状态，不是 r7 结果 |
| r6 formal-live（历史失败，不可迁移） | 第 8/17 次真实请求返回 HTTP 200 后以 `unsupported_body` 失败，13/14 checks，未重试；没有生成四格式导出。证据只保留在 `artifacts/build40-final-r6-real-model/` |
| `tsc --noEmit` | 0 错误（原始输出：`artifacts/build40-final-r5-formal-offline/evidence/regression-tsc.log`） |
| 完整 Node 套件（项目打包 runtime 的 node v24.22.1） | **688 测试 / 0 失败 / 9 skip**（原始输出：`artifacts/build40-final-r5-formal-offline/evidence/regression-node.log`；其中默认 current 回归用例需要已冻结的 r5 字节，冻结前为 skip、冻结后必须通过） |
| Swift 套件 `swift test --package-path apps/macos`（r5 **重建尝试时**，debug 配置；r5 未完成冻结） | **161 测试，0 失败**（该 r5 原始日志 `artifacts/build40-final-r5-formal-offline/evidence/regression-swift.log` 已被后续 168/175 全量运行覆盖，原始字节**不可恢复**；严禁重建伪造，后续 r6/r7/r8/r9 使用各自全新证据目录，见 §2.7） |
| 导出同步竞态 RED（旧判定原样抽取 + 旧谓词注入复核 + B2/B3/P2/P4 加固） | 原始 **7 用例 / 22 失败**（`export-race-red.log`）；旧谓词注入复核 **7 用例 / 18 失败**（`export-race-final-red-legacy-notice.log`）；第一轮加固 RED **11 用例 / 6 失败**（`export-hardening-red.log`）；第二轮 baseline-nil RED **15 用例 / 5 失败**（`export-hardening-red-baseline-nil.log`，失败全部来自新增 baseline-nil 用例） |
| 导出同步竞态 GREEN + 修复后 Swift 全量（post-r5 / 加固） | 历史聚焦 **7/0**（`export-race-final-green.log`）与全量 **168/0**（`evidence/export-race-final-swift-post-review.log`）；第一轮加固聚焦 **14/0**（`export-hardening-green.log`），全量 **175/0**；第二轮 baseline-nil 聚焦 **15/0**（`export-hardening-green-baseline-nil.log`），全量 **176/0**（`evidence/export-hardening-swift-full-baseline-nil.log`） |
| 导出同步静态契约（Node，post-r5 / 加固） | 历史 6 子测试 / 23 合计；第一轮 export-sync **8/0**；第二轮 export-sync **8/0**（`export-hardening-node-export-sync-baseline-nil.log`），连同 bounded-waits、live-gate-source、panel-confirmation 合计 **25/0**（`export-hardening-node-baseline-nil.log`） |
| `tsc --noEmit`（post-r5 / 加固） | 0 错误（`evidence/export-race-final-tsc.log`；第一轮 `export-hardening-tsc.log`；第二轮 `export-hardening-tsc-baseline-nil.log` 均 exit 0） |
| Release harness 编译（post-r5 / 加固，独立 scratch） | 历史 94.50 s（`evidence/export-race-final-release-build.log`）；第一轮 77.96 s（`evidence/export-hardening-release-build.log`）；第二轮增量 15.53 s（`evidence/export-hardening-release-build-baseline-nil.log`）；均**未替换** r5 可信 harness |
| `PasteboardSnapshotTests` 聚焦 | RED：3 个用例 4 个失败（含真实的 `NSInvalidArgumentException`）；GREEN：3 测试 0 失败 |
| 剪贴板与离线 digest 静态契约 | 3 个 Node 子测试全部通过 |
| App 与 Release harness 构建、重定位 smoke | 由 `native-integration-test.sh --build-only` 记录，构建日志与 relocation 结果在 `artifacts/build40-final-native-r5/` |
| 候选身份一致性 | r19 冻结后目标：`node scripts/build40-identity-check.mjs` 退出码 0，输出 `artifacts/build40-final-r19-formal-offline/evidence/identity-check-r19.json`；r18、r17、r16、r15 历史 identity/update 与完整回归结果留存在各自原目录；r14、r13 历史输出也保留在原目录；r11 历史 identity 26/0，见 `artifacts/build40-final-r11-formal-offline/evidence/identity-check-r11-final.json`。历史复核必须显式绑定实际留存字节，原始字节缺失时 fail-closed 披露，绝不回退当前 `dist`。失败即视为身份不一致，必须先修正再继续。
| formal-offline synthetic 演练 | r5 证据为 `run-01-nonempty`（11:19 失败：harness 导出完成同步竞态，产品导出随后成功，见 §2.7）与 `run-03-repro`（31/31、17 dispatches 通过）；`run-02-empty` 未运行。结果只以各自 `results.json` 为准，权威复核见 `artifacts/build40-final-r5-formal-offline/repro-report.md` |

跳过项只包括套件原有的 skip 与需要已冻结候选字节的默认 current 回归用例；它们不计入通过数。

环境说明：新 worktree 默认没有 `dist/runtime` 在 `PATH`、也没有 `MAVISO_FFMPEG_PATH` 等变量。未设置时会出现 `spawn soffice ENOENT` 与 `Required packaged media tool is unavailable` 一类**环境性失败**，那不是产品缺陷。上表结果均在设置项目自带运行库后取得：

```sh
export PATH="$PWD/dist/runtime/node/bin:$PWD/dist/runtime/bin:$PATH"
export MAVISO_FFMPEG_PATH="$PWD/dist/runtime/bin/ffmpeg"
export MAVISO_FFPROBE_PATH="$PWD/dist/runtime/bin/ffprobe"
export MAVISO_YTDLP_PATH="$PWD/dist/runtime/bin/yt-dlp"
```

宿主 `node` 低于 `package.json` 的 `>=24.22.1` 要求，因此测试统一用打包运行库的 `dist/runtime/node/bin/node`（v24.22.1）。

## 6. 尚未验证（必须由真实 App 验收补上）

- **没有任何当前 r19 候选的完整 App 级验收结果。** C01–C08、G01–G06、O01–O04 全部仍未验证；Build38/Build39/旧 Build40 的通过状态不能迁移到 r19。
- **r8/r9/r10/r11/r12/r13/r14/r15/r16/r17/r18 的结果均不得迁移到 r19.** r8 run-01 保存/重开失败且 run-02 未运行；r9 两组 offline 通过但真实 formal-live 9/17 后 content_overflow；r10 两组 offline 通过但真实 formal-live 8/17 后首次 PPTX 导出 panel inactive/non-key，15/14/1；r11 G04 实测仅 5/6 POST；r12 Node 回归有 12 项旧 fixture 失败；r13 native gates 因 shipped-lifecycle AX panel discovery 超时而 10/11；r14 G04 stale-context 超时；r15 G04 因 20 秒等待超时仅有 5 条 POST、4 条 outcomes；r16 与 r17 formal-live 均在第 9/17 次请求后的 PPTX 生成以 `content_overflow` 失败；r18 formal-live 在第 9/17 次请求后等待 owned export panel activation 时以 `native_wait_timeout` 失败。各候选结果均只作历史。
- **r15 真实 Qwen formal-live（17 请求）未启动。** r15 invalid-key 1/1 通过；G04 supplemental 在 stale-success 被捕获前超时，5 条 POST 记录、4 条 outcomes，且观察等待继承 20 秒默认值而非此前 90 秒；无自动重试。r16 与 r17 的 formal-live 均在第 9/17 次请求后以 `content_overflow` 失败；r18 在第 9/17 次请求后以 `native_wait_timeout` 失败（各 16/24 combined requests），均未运行 SA。r9 的 9/17 content_overflow、r7 的 11/17 unsupported_body 与 r6 的 8/17 失败同样只作历史。
- **r15、r16、r17 与 r18 的 release privacy scan 均保持 blocked。** r15 的独立分类发现零 valid Base64 private-key payloads 与一致的 runtime/App/ZIP 字节；r16 至 r18 的 generic marker 分类收据也单独记录字节匹配，不能将原始扫描状态改写为 pass。SA 72/80、四格式真实发布门、Reader 外部打开和 GitHub CI 尚未完成；r11 的 11/11、319/319 只属 r11 历史，不能迁移；r3 的 11/11 更早已明确 releaseBinding=not_valid_for_r4，不得复用为 r4–r19 证据。
- **r16 已通过 11 门 secret-free native gates（11/11、320/320）。** invalid-key 与六条 G04 dispatch 也通过；formal-live 后续失败，完整 App 级验收仍未完成。r11 的 11/11、319/319 只属 r11 历史，不能迁移。
- **r5 修复后的导出同步 harness 未在 r5 端到端重跑 formal-offline。** r5 只有聚焦/全量单元测试、静态契约、`tsc` 与独立 scratch 的 Release 编译；r5 的 `run-03-repro` 通过绑定的是旧 harness 字节。B2/B3/P2/P4 已在代码、确定性单元/负例与静态契约层闭环，worker 回执、实际文件计数与 notice 中性后来由 r6/r7 的新 harness 离线运行证明；r8 的同一 harness 也完成了这些导出验证，但 r8 run-01 随后在保存/重开处失败；r9 随后用自己的 r9 harness 在两组 formal-offline 中通过了这些断言。不能把 r5 单元/静态结果写成一次完整离线通过。r5 的 `run-01-nonempty` 仍保留为 harness 竞态失败记录，r6/r7/r8/r9 结果只以各自新证据为准。
- **权威本机冻结候选 verifier 未运行**：`scripts/release-verify.mjs --local-frozen-candidate` 没有 `verified` 回执，因此不能写"验收通过"。
- **GitHub CI 未通过**（`githubCiVerified=false`）：此前 Actions 受账单/支付限额阻断，不能宣称 CI 已恢复。
- **物理锁屏没有测。**
- 因此 `verificationState` 保持 `NOT_YET_REAL_APP_VERIFIED`。

## 7. 上一候选的 App 级 Keychain 恢复证据（历史，不可迁移）

以下证据属于**更早的 Build40 候选**（`candidate-build40-20261201`，sourceCommit `f7be324`），不是当前 `candidate-build40-20261204-final-r19` 的证据。保留它们是为了可追溯，不是为了给本轮候选背书：

- 受控恢复套件 21/0、真实 App 的只读凭据状态回读、scoped real-SecItem fixture 的正常/attempting-cleanup/collision-cleanup-refused 场景，以及清理证明，都记录在 `artifacts/build40/native-recovery/`。
- 这些证据绑定的 App 可执行文件哈希属于上一候选的 `CANDIDATE.json`；本轮 App 已重新构建，字节不同，**不能复用**。
- 上一候选的 G04 准备材料（`artifacts/build40/g04/`）同样是 `prepared_not_run`，不是本轮结果。

**受控不等于实际。** 恢复验证使用的是受控 backend：真实队列、真实 8 秒看门狗、真实代际退休与真实的 `NativeHostServices`/worker 判定都是真 native 代码，但"Security 卡住"是测试 backend 注入的，**不是真实 SecItem 卡住**。所以它是 **controlled native recovery**，**不是** actual physical lock 或 actual SecItem stall 的证据。物理锁屏在这个环境里不能自动化（锁屏会中断 GUI 会话），因此**物理锁屏未触发、未测试**，标记为限制而不是通过。

## 8. 身份一致性检查

```sh
node scripts/build40-identity-check.mjs          # 当前默认：artifacts/candidate-build40-20261204-final-r19
node scripts/build40-identity-check.mjs --json
node scripts/build40-identity-check.mjs --candidate-dir artifacts/candidate-build40-<date> \
  --app <retained-exe> --zip <retained-zip>   # 仅复核历史冻结的留存字节
```

只读、离线、不启动 App。它会：

1. 默认模式确认候选目录是本轮 r19 重冻结目录，并只哈希当前 `dist` 的 App 与 ZIP；
2. 历史模式（显式 `--candidate-dir` 且不是当前目录）**绝不回退到当前 `dist`**：必须提供候选目录内留存的 `Maviso.app/Contents/MacOS/Maviso` 与 `Maviso-macos26-arm64.zip`，或用 `--app`/`--zip` 显式指定留存字节；两者缺失、只给一个、或指向当前 `dist` 路径时明确 fail-closed；
3. 重新计算被绑定候选的 App 可执行文件与 ZIP 的 SHA-256，与 `CANDIDATE.json` 比对；
4. 读取 `source-snapshot.json`，**重算** `MAVISO-SOURCE-SNAPSHOT` 摘要与文件数；
5. 校验 commit/tree 为 40 位 git 对象号、三个摘要为 64 位 SHA-256（二者不可混淆）；
6. 校验产品身份仍是 `0.1.5` / `40` / 非 proof / ad-hoc / 未公证；
7. 校验 `verificationState` 未被改成已验收；
8. 确认文档没有硬编码 64 位哈希；
9. 确认文档里没有把 Build38 / Build39 的证据写成 Build40 的通过；
10. 确认本文档声明了 controlled ≠ actual SecItem、物理锁屏未测，以及没有物理点击生成按钮。

任一项不满足即以非零码退出。r19 冻结后的原始输出目标为 `artifacts/build40-final-r19-formal-offline/evidence/identity-check-r19.json`；r18 identity 与 formal-live 失败记录留在 r18 原始目录；r17、r16、r15、r14、r13 历史输出也分别留在原目录；r11 历史输出 `artifacts/build40-final-r11-formal-offline/evidence/identity-check-r11-final.json` 已通过 26/26。历史复核必须显式绑定实际留存字节，原始字节缺失时 fail-closed 披露，绝不回退当前 `dist`。失败即视为身份不一致，必须先修正再继续。

历史 r10 复核必须显式绑定 `artifacts/build40-final-r11-formal-offline/retained-r10-bytes/` 中冻结前从匹配 r10 CANDIDATE 的 dist 逐字节留存的 App executable 与 ZIP；不得使用重建后的当前 `dist`。历史 r9 ZIP 缺口继续 fail-closed，不能用 r10/r11 字节补齐。

## 9. G04 native contract（r19 待执行）

GenerationRaceGate.swift 与 release-verify.mjs --generation-race 按以下完整合同验收：prior、cancelled、cancelRetry、duplicate、stale、fresh 各对应一条按序 POST，观察计数依次为 1…6；generationRace.http 的 method/path/count 与六项 generationRace.httpOutcomes 必须按序匹配。取消前必须观察到 cancelled 的真实 dispatch。取消重试须使用同一输入快照（版本与 SHA-256 相同），同时使用不同 requestId/taskId；取消前后注入的两次迟到完成都必须保持 HTTP 增量为 0，第二次还必须保留 retry preview。重复提交的第二次点击 HTTP 增量为 0；stale/fresh 结果分别绑定对应快照。总计七个 task dispatch、六个 model request、一个本地 regeneration；本地 regeneration 的 task 增量为 1，model 与 HTTP 增量均为 0。r18 的 G04 六条 dispatch 已通过，但该结果不得迁移到 r19；r19 必须在新冻结候选上重新执行完整合同。r15 supplemental G04 的等待超时和 5 条 POST/4 条 outcomes 保留为历史。secret-free native gate 不包含 G04 supplemental 真实请求。

## 10. 交接状态与限制

- r8 的 App 与可信 Release harness 重建、identity/update 与完整回归已完成，但 formal-offline run-01 在保存/重开场景失败、run-02 未运行；r8 结果只作历史并保留在 `artifacts/build40-final-r8-formal-offline/`。r9 完成自身重冻结、完整回归与两组 formal-offline，但真实 formal-live 在 9/17 次请求后以 `content_overflow` 失败，因此 r9 不是通过候选；r9 历史结果保留在 `artifacts/build40-final-r9-formal-offline/` 与 `artifacts/build40-final-r9-real-model/`。r10 完成自身 offline 重冻结，但真实 formal-live 的导出 panel 失败现场保留在 `artifacts/build40-final-r10-real-model/`，其结果只作历史。r11 的 App/harness 重建、freeze、完整回归、identity/update 与两组 formal-offline 均完成；其真实组 G04 因 5/6 POST 不满足合同而失败。r12 完成 App/build/identity，但 12/772 Node 回归失败，且未启动 offline/UI gates。r13 完成自身构建、identity、完整本地回归与两组 formal-offline，11 门 native gates 10/11 通过但 lifecycle AX 遍历超时；其失败报告、独立 verifier 与清理结果保留在 r13 原目录。r14 完成冻结、本地回归、identity/update、两组 formal-offline 与 11/11 secret-free gates；invalid-key 通过，G04 因 5/6 POST stale-context timeout 失败，formal-live 未开始。r15 的完整回归、identity/update、两组 offline 与 11/11 secret-free gates 通过，但 G04 超时未完成，formal-live 未启动。r16 完成冻结、本地回归、identity/update、两组 offline、11/11 native gates、invalid-key 与六条 G04；formal-live 在第 9/17 次请求后以 `content_overflow` 失败（16/24 combined requests），未运行 SA。r17 完成本地回归、identity/update、两组 formal-offline（31/31 各）、11/11 secret-free native gates（319/319）、invalid-key 与 G04 六条 dispatch；formal-live 在第 9/17 次请求后的 PPTX 生成以 `content_overflow` 失败，managed runner 返回码为 1，累计 16/24 次请求，SA 未运行。其 generic release scan 保持 blocked，feature branch 仅完成 source-only sync，无 main/tag/release 推送。r18 的 G04、native gates、offline 与本地冻结通过，但 formal-live 在第 9/17 次请求后等待 native export panel 激活时以 `native_wait_timeout` 失败（16/24 combined requests），managed runner 返回码 1；未运行 SA。r19 构建、冻结、回归与验收尚未执行。
- r17 源码提交 `8a9fead77522ac086a52125f0d3becb9c297aabb` 已 source-only 同步到私有 `codex/maviso-v12` feature branch；main 与 tag 未改动，未创建 release 或上传候选包。当前 r19 修改未提交、未同步，CI 未触发。
- 未修改系统锁屏设置，未绕过任何权限。
- r16、r17 与 r18 的 release scan 原始结果均为 blocked，generic marker 分类记录为单独收据，不将其解释为 scanner pass。r18 的真实组结果只作历史；任何 r19 真实组结果须来自同一新冻结候选和 harness 的新运行。
- 证据索引：r11 的完整回归、identity 与两组 formal-offline 见 `artifacts/build40-final-r11-formal-offline/`；r12 Node 回归失败记录见 `artifacts/build40-final-r12-formal-offline/evidence/`；r13 回归、identity、offline 与 native-gate 失败分别保留在 `artifacts/build40-final-r13-formal-offline/`、`artifacts/build40-final-native-r13/` 与 `artifacts/build40-final-native-gates-r13/`。r14、r15、r16、r17、r18 的历史证据均保留在各自原始目录；r19 新证据只写入全新的 r19 目录。r10 历史 offline 与真实导出 panel 失败分别在 `artifacts/build40-final-r10-formal-offline/`、`artifacts/build40-final-r10-real-model/`。**r9 及更早历史结果均不得迁移**；r9/r8/r7/r6/r5/r4/r3/r2 的历史路径保持不动。
