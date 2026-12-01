# Build 39 — 构建与复现说明（候选，未通过 App 验收）

本文件描述 **Build39 候选**。状态：**源码已合入、Node/Swift 回归已通过、App 与 ZIP 已构建并自校验、生成入口 guard 已在真实 App 上做零调用验证**；**完整的 App 级验收（C01 全量、PDF 保真、真实模型生成）仍未执行**。不要把本文件当作 Build39 验收通过的证据。

## 1. 身份

| 项目 | 值 |
| --- | --- |
| 版本 | `0.1.5`（未改版本号） |
| 构建号 | `39`（Build38 → Build39） |
| sourceCommit | 见 `artifacts/candidate-build39-20261201/CANDIDATE.json` 的 `candidate.sourceCommit` |
| sourceTree | 同上，`candidate.sourceTree` |
| sourceSnapshotSHA256 | 同上，`candidate.sourceSnapshotSHA256` |
| 源码文件数 | 同上，`sourceFileCount` |
| 分支 | `codex/maviso-v12` |

> 这些值刻意**不**硬编码在本文件里。本文件本身属于 commit 内容，写入自身所在的提交哈希会造成自指，
> 任何一次文档改动都会立刻让记录失效。唯一权威来源是 `CANDIDATE.json`，它由
> `scripts/build39-record-candidate.mjs` 在 clean 提交上按 `git rev-parse HEAD`、`git ls-tree`
> 逐 blob 哈希与磁盘字节重新生成；`artifacts/` 不受版本控制，不会反过来改变源码树。

源码历史（保留原作者 wyzh0117 与原始提交信息）：

1. `dee49e1` Guard the native 生成成品 action with the same brief rule as the pane
2. `9980d8f` Prove the guard follows the effective brief, not the raw draft
3. Raise the candidate to Build 39 and record its honest verification state（本文件与身份检查）

合入方式为 **fast-forward**：`06cac94` 是 `dee49e1` 的父提交，因此两个修复提交的 SHA、作者与
提交历史与隔离分支 `agent/generate-guard-20261201` 逐字节一致，未做 cherry-pick 重写。

## 2. 本版修复：生成入口 guard 与校验规则单一来源

Build39 只携带 `dee49e1` + `9980d8f` 这一个修复：**原生标题栏的「生成成品」与面板内的
「生成预览」必须遵循同一条就绪规则**。Build38 的问题是标题栏按钮只看 `doc && !generating &&
!fileBusy && !settings`，不看 brief 本身，于是当核心结论为空、页数越界、强调色非法时，
标题栏仍然亮着可点的「生成成品」。

修法是把校验规则提取成唯一实现，而不是在第二处复制条件：

- `packages/contracts/src/index.ts` 新增 `briefProblem(brief)`，返回首个问题原因或 `undefined`。
  `validateBrief` 改为先取 `briefProblem` 再抛错，因此**界面预判与 worker 实际拒绝用的是同一段
  代码**，不存在两套条件各自漂移。`validateBrief` 保留文档相关校验（必留块、参考图），
  `briefProblem` 刻意与文档无关。
- `apps/workspace/src/Generation.tsx` 新增 `briefReady(brief, doc)`，对 `effectiveBrief` 求值。
  因为 `effectiveBrief` 在格式不是 pptx 时会丢弃 `durationMinutes`，**DOCX/PDF/HTML 不会被
  残留的 PPTX 时长禁用**；切回 PPTX 时同一个存储值又会重新生效。面板按钮与警告文案都改用这一条。
- `apps/workspace/src/Workspace.tsx` 的 `canGenerate` 增加 `briefReady(brief, doc)`，
  `host.state` 上报给原生标题栏；标题栏按钮与原生 `primary` 动作同源。`nativeAction` 的
  `primary` 分支在 `generate` 阶段显式判 `canGenerate`，所以即使原生侧发出动作也不会启动任务。
  保存（`stage.organize` 的 `primary`）不受该 guard 影响。

这是"防呆"而非"防线"：`generate()` 内部仍然调用 `validateBrief`，服务端仍会独立拒绝。
guard 只是让界面不再提供一个会被拒绝的入口。

### 回归覆盖

- `tests/contracts/brief-ready.test.ts`：`briefProblem` 与 `validateBrief` 对 12 组非法 brief
  必须给出**同一条**原因，正常 brief 必须放行。空/纯空白的 takeaway、0/负/41/小数/NaN/∞ 页数、
  非六位十六进制强调色、0/负/241/NaN/∞ 时长、未知格式与 tone 都在其中。
- `tests/ui/generate-guard-parity.test.ts`：用 esbuild + linkedom 驱动**真实的 `Workspace`**，
  经原生桥逐项比对该两个入口的启用状态，覆盖空/空白 takeaway、0 与 41 页、非法强调色、
  0 与 241 分钟、DOCX/PDF/HTML 忽略 PPTX 时长、切回 PPTX 重新拦截、模型设置遮挡、
  生成中禁用，以及"合法 brief 时原生动作恰好提交一次 `tasks.start`"。
  该 fixture 全程走假桥，**不发起任何真实模型调用**。

## 3. 产物与哈希

| 产物 | 路径 |
| --- | --- |
| App 可执行文件 | `dist/Maviso.app/Contents/MacOS/Maviso` |
| ZIP | `dist/Maviso-macos26-arm64.zip` |
| 身份清单 | `artifacts/candidate-build39-20261201/CANDIDATE.json` |
| 源码快照 | `artifacts/candidate-build39-20261201/source-snapshot.json` |

**哈希不写进本文件。** App/ZIP 的字节每次重新打包都会变，把 SHA-256 抄进文档必然在下次构建后过期。
权威值只有一处：`CANDIDATE.json` 的 `candidate.appSHA256` 与 `candidate.archiveSHA256`，
并可用 `node scripts/build39-identity-check.mjs` 现场核对磁盘字节。

签名与分发状态：**ad-hoc 签名**（`Signature=adhoc`，`TeamIdentifier=not set`），**未公证**，
未发布，未推送，未触发 CI。`MavisoProofOnly=false`（非 proof 包）。

## 4. 构建步骤

```sh
export MAVISO_NATIVE_SCRATCH_PATH="$PWD/apps/macos/.build/b39-native"
bash scripts/native-build.sh --full
node scripts/build39-record-candidate.mjs
```

`native-build.sh` 中 `APP_BUILD=39`。构建会先 `npm run build` 生成 `dist/workspace` 与
`dist/worker`，再打包完整运行库（Node / LibreOffice / FFmpeg / yt-dlp）。
构建号提升落在它真实的定义处：`native-build.sh` 的 `APP_BUILD`、`local-frozen-candidate.py` 的
`BUILD`、`ShippedLifecycleGate.swift` 的 `CFBundleVersion` 断言，以及 producer 合成 fixture 的
精确值——后者随之移动，而不是放宽断言。

## 5. 已实际执行的验证

| 项目 | 结果 |
| --- | --- |
| `tsc --noEmit` | 0 错误 |
| 完整 Node 套件 | 见 `artifacts/build39/node-suite.log`，0 失败 |
| Swift 套件 | 147 测试，0 失败 |
| `codesign --verify --deep --strict` | 通过 |
| 生成入口 guard 真机零调用验证 | 15 个场景全部通过；见第 7 节。**未点击任何 enabled 的生成按钮** |

环境说明：新 worktree 默认没有 `dist/runtime` 在 `PATH`、也没有 `MAVISO_FFMPEG_PATH` 等变量。
未设置时会出现 `spawn soffice ENOENT` 与 `Required packaged media tool is unavailable` 一类
**环境性失败**，那不是产品缺陷。上表结果均在设置项目自带运行库后取得：

```sh
export PATH="$PWD/dist/runtime/bin:$PWD/dist/runtime/node/bin:$PATH"
export MAVISO_FFMPEG_PATH="$PWD/dist/runtime/bin/ffmpeg"
export MAVISO_FFPROBE_PATH="$PWD/dist/runtime/bin/ffprobe"
export MAVISO_YTDLP_PATH="$PWD/dist/runtime/bin/yt-dlp"
```

宿主 `node` 为 v22、低于 `package.json` 的 `>=24.22.1` 要求，因此测试统一用打包运行库的
`dist/runtime/node/bin/node`（v24.22.1）。

## 6. 尚未验证（必须由真实 App 验收补上）

- **没有任何 Build39 的完整 App 级验收结果。** C01 全量、PDF 保真各场景都必须在 Build39 自己的
  App/ZIP 上重跑。
- **Build38 的验收证据、截图与结论不能迁移到 Build39。** 本节第 7 条的 guard 验证是 Build39 自己的
  证据，但它只覆盖生成入口的启用/禁用状态，不等于生成质量或 C01 通过。
- 真实模型生成（真实 Qwen 正式门与补充门）本次**刻意未运行**：所有验证均为零模型调用。
- 因此 `verificationState` 保持 `NOT_YET_REAL_APP_VERIFIED`。

## 7. 生成入口 guard 真机验证（零调用）

在 Build39 自己的 App 上，用 agent-desktop 读取原生标题栏「生成成品」的 `enabled` 状态与页面内
「生成预览」的禁用状态，逐项比对。**只读状态，不发起生成**：合法的 enabled 按钮仅做 readback，
不物理点击，避免误触真实计费调用。

| 场景 | 期望 | 实测 |
| --- | --- | --- |
| 空 takeaway | 两个入口都 disabled | 通过 |
| 纯空格 takeaway | 两个入口都 disabled | 通过 |
| 目标页数 0 / 41 | 两个入口都 disabled | 通过 |
| 目标页数恢复 8 | 两个入口都 enabled | 通过（只读回读） |
| 非法强调色 `#12345g` | 两个入口都 disabled | 通过 |
| 六位十六进制强调色 | 两个入口都 enabled | 通过（只读回读） |
| PPTX 时长为 0 / 241 分钟 | 两个入口都 disabled | 通过 |
| DOCX/PDF/HTML 携带 241 分钟残留时长 | **不被时长禁用** | 通过（只读回读） |
| 切回 PPTX | 存储的 241 分钟重新生效，两个入口 disabled | 通过 |
| 时长恢复 90 分钟 | 两个入口都 enabled | 通过（只读回读） |
| 打开模型设置 | 标题栏不提供生成入口 | 通过（disabled） |
| 回到整理内容 | 标题栏主按钮变回「保存更改」且可用 | 通过（enabled，不受 guard 影响） |

上表是 15 条剧本化断言（含正反交替），全部通过。两点必须说清楚：

- **"不被时长禁用"不是空过。** 时长字段只在 PPTX 下渲染，所以 DOCX 里读不到它是**预期**而非证据。
  真正的证据是同一条 241 分钟：在 PPTX 下两个入口 disabled → 切到 DOCX 后 enabled →
  切回 PPTX 后又 disabled。值在格式切换过程中被保留，因此这条断言不可能因为"值被丢掉"而假通过。
  构建脚本会在每次改动后**回读**字段值，值没落地就直接报错，不允许断言建立在陈旧状态上。
- **enabled 只回读、不点击。** 合法的「生成成品/生成预览」全程只读取 `enabled` 状态，
  没有一次物理点击，因此没有发起任何真实模型调用。

截图与身份绑定见 `artifacts/candidate-build39-20261201/guard-ui/`，每张截图都记录当时的
`CFBundleVersion`、`CFBundleShortVersionString`、sourceCommit 与 App 可执行文件 SHA-256，
使截图不可能被误认成其他构建的证据。运行用的是 ZIP 解压出来的 App（不是构建目录里的副本），
解压后可执行文件哈希与 `CANDIDATE.json` 的 `candidate.appSHA256` 逐字节一致。

## 8. 身份一致性检查

```sh
node scripts/build39-identity-check.mjs        # 或 --json
```

只读、离线、不启动 App。它会：

1. 重新计算 `dist` 里 App 可执行文件与 ZIP 的 SHA-256，与 `CANDIDATE.json` 比对；
2. 读取 `source-snapshot.json`，**重算** `MAVISO-SOURCE-SNAPSHOT` 摘要与文件数；
3. 校验 commit/tree 为 40 位 git 对象号、三个摘要为 64 位 SHA-256（二者不可混淆）；
4. 校验产品身份仍是 `0.1.5` / `39` / 非 proof / ad-hoc / 未公证；
5. 校验 `verificationState` 未被改成已验收；
6. 确认这份文档没有硬编码 64 位哈希——本仓库曾把 ZIP 记成上一次构建的值，正是这条会拦住的漂移；
7. 确认文档里没有把 Build38 的证据写成 Build39 的通过。

任一项不满足即以非零码退出。
