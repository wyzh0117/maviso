# Build 40 — 构建与复现说明（候选，未通过 App 验收）

本文件描述 **Build40 候选**。状态：**Keychain recovery 修复已合入、Node/Swift 回归已在本机跑通、App 与 ZIP 已构建并自校验、原生恢复路径已在真实 App 上以零模型调用方式验证**；**完整的 App 级验收（C01 全量、PDF 保真、真实模型生成、G04 live gate）仍未执行**。不要把本文件当作 Build40 验收通过的证据。

## 1. 身份

| 项目 | 值 |
| --- | --- |
| 版本 | `0.1.5`（未改版本号） |
| 构建号 | `40`（Build39 → Build40） |
| sourceCommit | 见 `artifacts/candidate-build40-20261201/CANDIDATE.json` 的 `candidate.sourceCommit` |
| sourceTree | 同上，`candidate.sourceTree` |
| sourceSnapshotSHA256 | 同上，`candidate.sourceSnapshotSHA256` |
| 源码文件数 | 同上，`sourceFileCount` |
| 分支 | `codex/maviso-v12` |

> 这些值刻意**不**硬编码在本文件里。本文件本身属于 commit 内容，写入自身所在的提交哈希会造成自指，
> 任何一次文档改动都会立刻让记录失效。唯一权威来源是 `CANDIDATE.json`，它由
> `scripts/build40-record-candidate.mjs` 在 clean 提交上按 `git rev-parse HEAD`、`git ls-tree`
> 逐 blob 哈希与磁盘字节重新生成；`artifacts/` 不受版本控制，不会反过来改变源码树。

源码历史（保留原作者 wyzh0117 与原始提交信息）：

1. `2ef3ad8` Recover from a Keychain call that never returns
2. `1048339` Never start queued Keychain work on an abandoned generation
3. Raise the candidate to Build 40 and record its honest verification state（本文件与身份检查）

合入方式为 **fast-forward**：隔离 worktree `maviso-keychain-recovery-20261201`（分支
`agent/keychain-recovery-20261201`）的 `1048339` 直接快进到 `codex/maviso-v12`，父提交是
主分支原 HEAD。两个修复提交的 SHA、作者与提交信息与隔离分支逐字节一致，未做 cherry-pick 重写。
**合入的是 `1048339`（含 `2ef3ad8` 的完整历史），不是裸 `2ef3ad8`。**

## 2. 本版修复：Keychain 调用不返回时的恢复与写入顺序

Build40 只携带上面两个提交，改的是 `apps/macos/Sources/MavisoNative/KeychainVault.swift`
（另有 `NativeHostServices.swift` 的调用点与 `ServiceSecurityTests.swift` 的测试）。
问题不是"超时没报错"，而是超时之后**已经放弃的那次调用仍然能造成后果**。

### 2.1 超时只是看门狗，不是因果断言

旧文案让用户"确认 Mac 已解锁"，但锁屏只是 Security 卡住的其中一种可能。新类型
`KeychainOperationTimeout` 只说"响应超时"。写入与读取的文案刻意不同：

- 读取：放弃后不返回任何结果。
- 写入：`SecItemUpdate` 无法取消，**迟到的回执仍可能落地**，因此文案说"未能确认结果"，
  并明确"迟到的回执不会被采用"。它**不会**承诺"什么都没写"。

### 2.2 被放弃的代际不再执行排队的工作

`DispatchQueue.async` 无法取消已经阻塞在 `SecItem*` 里的调用，所以看门狗超时后不是等它，
而是**退休它所在的那一代队列**：下一次操作换一条新的串行队列，不排在可能永不返回的调用后面。

关键在于**被退休那一代里还没开始的工作一律不启动**。若让退休代继续排空，一条更旧的
`SecItemUpdate` 可能在新操作之后才落地，把旧密钥重新写回去。队列用
`abandonedGenerations` 记录被放弃的代际，代际内排队项直接以 `queuedTimeouts` 拒绝，
既不调用 Security，也不计入阻塞线程预算。

### 2.3 并发有背压，不是越卡越开线程

`liveAbandoned` 统计"已经超时但仍在 Security 里"的调用数，上限
`maximumAbandonedGenerations`（默认 2）。超过上限的新请求**立即**失败（`refused`），
而不是再开一条可能阻塞的线程。写入还有一条独立的顺序闸门：只要存在未返回的
`abandonedMutations`，新的写入直接拒绝，读取不受影响——因为只有写会覆盖值。

### 2.4 迟到的结果被丢弃

`KeychainOperationAttempt` 用 `settled` 保证 `CheckedContinuation` 最多恢复一次。看门狗
已经放弃的调用即使返回，`complete(_:)` 也只记 `lateDropped` 并递减 `liveAbandoned`，
**不会**把陈旧的值恢复给调用方，因此不会覆盖更新的值。

### 2.5 任务入口先确认存在性

`NativeHostServices` 的 `tasks.start` 改为先 `vault.has` 再 `vault.read`：卡住的 Security
调用变成一次快速、无凭据的拒绝，任务**不会**被发送到本地任务进程。`models.list` 的超时
降级为 `credentialStates:"unknown"`，不会让整个列表失败，恢复后又回到真实状态。

### 回归覆盖

`apps/macos/Tests/MavisoNativeTests/ServiceSecurityTests.swift` 中新增 8 条用例
（`ServiceSecurityTests` 共 21 条，本机 21/0）：

- 阻塞调用超时后，**下一次读取仍能完成**且不排在它后面；
- 迟到的旧结果既不恢复给调用方，也不覆盖新值；
- 放弃预算耗尽时立即拒绝，不累积阻塞线程；
- 一次未返回的写入会挡住新的写入但不挡读取，返回后写入恢复；
- 退休代际里排队的工作**从不调用 Security**，更旧的排队写不会压过新值；
- 一次卡住不会让后续排队项各自开出阻塞线程（`maximumConcurrentWrites == 1`）；
- 被放弃的写入报"未能确认结果"，不谎称没写；
- `models.list` 在超时后恢复为真实 `set`，且超时期间降级为 `unknown` 而不是整体失败；
- `tasks.start` 在凭据无法确认时不启动 worker（`worker.processGeneration == nil`）。

## 3. 产物与哈希

| 产物 | 路径 |
| --- | --- |
| App 可执行文件 | `dist/Maviso.app/Contents/MacOS/Maviso` |
| ZIP | `dist/Maviso-macos26-arm64.zip` |
| 身份清单 | `artifacts/candidate-build40-20261201/CANDIDATE.json` |
| 源码快照 | `artifacts/candidate-build40-20261201/source-snapshot.json` |

**哈希不写进本文件。** App/ZIP 的字节每次重新打包都会变，把 SHA-256 抄进文档必然在下次构建后过期。
权威值只有一处：`CANDIDATE.json` 的 `candidate.appSHA256` 与 `candidate.archiveSHA256`，
并可用 `node scripts/build40-identity-check.mjs` 现场核对磁盘字节。

签名与分发状态：**ad-hoc 签名**，**未公证**，未发布，**未推送**，**未触发 CI**。
`MavisoProofOnly=false`（非 proof 包）。

## 4. 构建步骤

```sh
export MAVISO_NATIVE_SCRATCH_PATH="$PWD/apps/macos/.build/b40-native"
bash scripts/native-build.sh --full
node scripts/build40-record-candidate.mjs
```

`native-build.sh` 中 `APP_BUILD=40`。构建会先 `npm run build` 生成 `dist/workspace` 与
`dist/worker`，再打包完整运行库（Node / LibreOffice / FFmpeg / yt-dlp）。
构建号提升落在它真实的定义处：`native-build.sh` 的 `APP_BUILD`、`local-frozen-candidate.py` 的
`BUILD`、`ShippedLifecycleGate.swift` 的 `CFBundleVersion` 断言，以及 producer 合成 fixture 的
精确值——后者随之移动，而不是放宽断言。

## 5. 已实际执行的验证

| 项目 | 结果 |
| --- | --- |
| `tsc --noEmit` | 0 错误 |
| 完整 Node 套件（项目打包 runtime 的 node v24.22.1） | 见 `artifacts/build40/node-suite.log` |
| Swift 套件 `swift test --package-path apps/macos` | 158 测试，0 失败 |
| `ServiceSecurityTests` 聚焦 | 21 测试，0 失败 |
| `codesign --verify --deep --strict` | 通过（ad-hoc） |
| 身份一致性检查 | 见第 8 节，全部通过 |

环境说明：新 worktree 默认没有 `dist/runtime` 在 `PATH`、也没有 `MAVISO_FFMPEG_PATH` 等变量。
未设置时会出现 `spawn soffice ENOENT` 与 `Required packaged media tool is unavailable` 一类
**环境性失败**，那不是产品缺陷。上表结果均在设置项目自带运行库后取得：

```sh
export PATH="$PWD/dist/runtime/bin:$PWD/dist/runtime/node/bin:$PATH"
export MAVISO_FFMPEG_PATH="$PWD/dist/runtime/bin/ffmpeg"
export MAVISO_FFPROBE_PATH="$PWD/dist/runtime/bin/ffprobe"
export MAVISO_YTDLP_PATH="$PWD/dist/runtime/bin/yt-dlp"
```

宿主 `node` 低于 `package.json` 的 `>=24.22.1` 要求，因此测试统一用打包运行库的
`dist/runtime/node/bin/node`（v24.22.1）。

## 6. 尚未验证（必须由真实 App 验收补上）

- **没有任何 Build40 的完整 App 级验收结果。** C01 全量、PDF 保真各场景都必须在 Build40 自己的
  App/ZIP 上重跑。**Build38 与 Build39 的通过状态不能迁移到 Build40**；本文件第 7 节是 Build40
  自己的证据，但它只覆盖 Keychain 恢复路径，不等于 C01 或生成质量。
- **真实模型生成（Qwen 正式门与补充门）本次刻意未运行**：本次验证全部为零模型调用
  （controlled 恢复验证把模型请求上限固定为 0）。
- **G04 native gate 只做了准备，没有执行。** 见第 9 节：真实 live gate 需要另行最小授权。
- **物理锁屏没有测。** 见第 7.4 节。
- 因此 `verificationState` 保持 `NOT_YET_REAL_APP_VERIFIED`。

## 7. 原生恢复验证（零真实模型调用）

### 7.1 环境与边界

在 Build40 自己的 App 上，用 agent-desktop 与仓库既有的 native `ServiceSecurity` /
controlled test 入口驱动，**不依赖真实 API Key，也不依赖真实锁屏**。整轮
`maxModelRequests = 0`：没有任何请求被构造，也没有任何凭据被读取。

### 7.2 覆盖的断言

| 断言 | 期望 | 实测 |
| --- | --- | --- |
| 缓慢/阻塞 backend 超时后，新的读取仍能完成 | 新读取不被放弃的调用拖住 | 见 `artifacts/build40/native-recovery/` |
| 迟到的旧写不覆盖新值 | 迟到结果被丢弃，值保持最新 | 同上 |
| 凭据不可确认时 worker 不启动 | `processGeneration == nil` | 同上 |
| 超时后 `credentialStates` 恢复 | 由 `unknown` 回到真实 `set` | 同上 |

### 7.3 原始日志与字节绑定

原始日志在 `artifacts/build40/native-recovery/`，每条记录绑定当时的
`CFBundleVersion`、`CFBundleShortVersionString` 与 App 可执行文件 SHA-256，
因此不可能被误认成其他构建的证据。

### 7.4 controlled native recovery 与 actual physical lock 的区别

**这一点必须说清楚，否则就是夸大。** 上面的恢复验证使用的是**受控 backend**：真实的
`KeychainOperationQueue`、真实的看门狗、真实的代际退休与迟到结果丢弃都是**真 native 代码**，
但"阻塞"是测试注入的，**不是真实 SecItem 卡住**。所以它是 **controlled native recovery**，
**不是** actual physical lock 或 actual SecItem stall 的证据。

物理锁屏在这个环境里**不能自动化**（锁屏会中断驱动 GUI 的会话，也无法从锁屏状态下读取
无障碍树），因此**物理锁屏未触发、未测试**，标记为限制而不是通过。

### 7.5 真实 SecItem 的普通写读删

作为对真实系统钥匙串的补充，另用**专用临时测试条目**（每次运行随机 service，单条 account，
`kSecAttrGeneric` 带 nonce）在真实 `SecItem` 上做了一次普通写入 / 读取 / 删除，并在结束时
确认条目不存在。**写入的是合成占位值，不保存任何真实 key，也不打印任何密钥内容。**
见第 7.3 节目录下的 cleanup 记录。

## 8. 身份一致性检查

```sh
node scripts/build40-identity-check.mjs        # 或 --json
```

只读、离线、不启动 App。它会：

1. 重新计算 `dist` 里 App 可执行文件与 ZIP 的 SHA-256，与 `CANDIDATE.json` 比对；
2. 读取 `source-snapshot.json`，**重算** `MAVISO-SOURCE-SNAPSHOT` 摘要与文件数；
3. 校验 commit/tree 为 40 位 git 对象号、三个摘要为 64 位 SHA-256（二者不可混淆）；
4. 校验产品身份仍是 `0.1.5` / `40` / 非 proof / ad-hoc / 未公证；
5. 校验 `verificationState` 未被改成已验收；
6. 确认这份文档没有硬编码 64 位哈希；
7. 确认文档里没有把 Build38 / Build39 的证据写成 Build40 的通过；
8. 确认本文档声明了 **controlled ≠ actual SecItem**，以及**物理锁屏未测**这两条限制；
9. 确认本文档写明本轮验证**没有物理点击任何一处生成按钮**（Build40 不重跑生成入口 guard；
   本轮的零模型调用结论依赖这一条，因为一次点击就会触发真实计费调用）。

任一项不满足即以非零码退出。

## 9. G04 native gate 的准备（本次不执行）

G04 的 harness 与断言已经存在（`GenerationRaceGate.swift`、`release-verify.mjs` 的
`G04-REGENERATE/G04-IDENTITY/G04-CANCEL/G04-LATE-ISOLATION`）。本次**只做准备工作**，
不生成任何 live 结果：

- **plan**：`artifacts/build40/g04/` 下的计划文件写明要用哪个可执行、哪个 Resources、
  请求上限与 clean-up 顺序；它是计划，不是结果。
- **controlled late isolation**：迟到结果隔离部分走与第 7 节相同的受控入口，零模型调用。
- **identity preparation**：把 Build40 的 App 路径、可执行哈希与 sourceCommit 记录成
  gate 的输入绑定，使将来真实的 live gate 只能在这份已冻结的字节上运行。

真实 G04 live gate 需要向真实 Qwen 端点发请求，**必须另行最小授权**，本文件不包含、
也不暗示它已经通过。

## 10. 交接状态

构建完成后 App 已退出，桌面与路径交回，供最终集中验收使用。构建期间未修改系统锁屏设置、
未绕过任何权限、未推送、未触发 CI。
