# Build 38 — 构建与复现说明（候选，未通过 App 验收）

本文件描述 **Build38 候选**。状态：**源码已合入、Node/Swift 回归已通过、App 与 ZIP 已构建并自校验**；但 **真实 App 级验收尚未执行**。不要把本文件当作 Build38 验收通过的证据。

## 1. 身份

| 项目 | 值 |
| --- | --- |
| 版本 | `0.1.5`（未改为 1.2.0） |
| 构建号 | `38`（Build37 → Build38） |
| sourceCommit | 见 `artifacts/candidate-build38-20261201/CANDIDATE.json` 的 `candidate.sourceCommit` |
| sourceTree | 同上，`candidate.sourceTree` |
| sourceSnapshotSHA256 | 同上，`candidate.sourceSnapshotSHA256` |
| 源码文件数 | 同上，`sourceFileCount` |
| 分支 | `codex/maviso-v12` |

> 这些值刻意**不**硬编码在本文件里。本文件本身属于 commit 内容，写入自身所在的提交哈希会造成自指，
> 任何一次文档改动都会立刻让记录失效。唯一权威来源是 `CANDIDATE.json`，它由构建后按
> `git rev-parse HEAD` 与逐 blob 哈希重新生成，且 `artifacts/` 不受版本控制，不会反过来改变源码树。

源码历史（保留原作者 wyzh0117 与原始提交信息）：

1. `0dafc3f` Mark PDF embedded attachments and visible annotations for review
2. `bcdaec7` Fix PDF scan payload isolation, encryption and quadratic slicing
3. `16d9492` Extend C01 acceptance fixtures with the reviewer-fixed edge cases
4. Raise the candidate to Build 38 and pin the C01 PDF fixture contract
5. Record the Build 38 candidate identity and its honest verification state（本文件）

合入方式为 **fast-forward**，因为 `1d24c6f` 正是 `0dafc3f` 的父提交。因此上述三个提交的 SHA、作者与提交历史与隔离分支逐字节一致，未做 cherry-pick 重写。

## 2. 产物与哈希

| 产物 | 路径 |
| --- | --- |
| App 可执行文件 | `dist/Maviso.app/Contents/MacOS/Maviso` |
| ZIP | `dist/Maviso-macos26-arm64.zip` |
| 身份清单 | `artifacts/candidate-build38-20261201/CANDIDATE.json` |
| 源码快照 | `artifacts/candidate-build38-20261201/source-snapshot.json` |

**哈希不写进本文件。** 本文件属于 commit 内容，而 App/ZIP 的字节每次重新打包都会变，
把 SHA-256 抄进文档必然在下次构建后过期（本文件确实一度把 ZIP 写成上一次构建的
`f14b4698…`）。权威值只有一处：`CANDIDATE.json` 的 `candidate.appSHA256` 与
`candidate.archiveSHA256`，并可用 `node scripts/build38-identity-check.mjs` 现场核对磁盘字节。

签名与分发状态：**ad-hoc 签名**（`Signature=adhoc`，`TeamIdentifier=not set`），**未公证**，未发布，未推送，未触发 CI。`MavisoProofOnly=false`（非 proof 包）。

已用 `codesign --verify --deep --strict` 校验通过；ZIP 内 `Maviso.app/Contents/Info.plist` 与 `Contents/MacOS/Maviso` 已独立解压比对，与构建目录逐字节一致。

## 3. 构建步骤

```sh
export MAVISO_NATIVE_SCRATCH_PATH="$PWD/apps/macos/.build/b38-native"
bash scripts/native-build.sh --full
```

`native-build.sh` 中 `APP_BUILD=38`。构建会先 `npm run build` 生成 `dist/workspace` 与 `dist/worker`，再打包完整运行库（Node / LibreOffice / FFmpeg / yt-dlp）。

## 4. 已实际执行的验证

| 项目 | 结果 |
| --- | --- |
| `tsc --noEmit` | 0 错误 |
| 完整 Node 套件 | 658 测试，649 通过，0 失败，9 跳过 |
| Swift 套件 | 439 测试，0 失败 |
| document + native + release 聚焦门 | 276 测试，270 通过，0 失败 |
| `codesign --verify --deep --strict` | 通过 |
| 候选安全策略 `candidateIsSafe` | safe |

环境说明：新 worktree 默认没有 `dist/runtime` 在 `PATH`、也没有 `MAVISO_FFMPEG_PATH` 等变量。未设置时会出现 `spawn soffice ENOENT` 与 `Required packaged media tool is unavailable` 一类**环境性失败**，那不是产品缺陷。上表结果均在设置项目自带运行库后取得：

```sh
export PATH="$PWD/dist/runtime/bin:$PATH"
export MAVISO_FFMPEG_PATH="$PWD/dist/runtime/bin/ffmpeg"
export MAVISO_FFPROBE_PATH="$PWD/dist/runtime/bin/ffprobe"
export MAVISO_YTDLP_PATH="$PWD/dist/runtime/bin/yt-dlp"
```

9 个跳过项全部是既有的“非 macOS 主机”守卫用例（`native-build rejects a non-macOS host` 等），与本候选无关，不是被删除或放宽的测试。

## 5. 尚未验证（必须由真实 App 验收补上）

- **没有任何 Build38 的 App 级验收结果。** C01 全量、PDF 保真各场景都必须在 Build38 自己的 App/ZIP 上重跑。
- 旧 Build37 的验收证据、截图与结论**不能**迁移到 Build38。
- 因此 `verificationState` 保持 `NOT_YET_REAL_APP_VERIFIED`。

## 6. C01 复验用 fixture

```sh
node --experimental-strip-types scripts/write-c01-pdf-fixtures.mjs \
  "$PWD/dist/native-acceptance/test-fixtures"
```

| 文件 | 期望 |
| --- | --- |
| `c01-pdf-unsupported.pdf` | 第 1 页文字之后出现 3 个待核对占位；上报 1 个嵌入附件 + 2 个可见注释；第 2 页不加占位 |
| `c01-pdf-compressed.pdf` | FlateDecode /ObjStm 内注释仍被上报（2 个） |
| `c01-pdf-plain.pdf` | 对照件：只有 `pdf_text_layer_only`，无占位、无对象 |
| `c01-pdf-nested.pdf` | 附件负载内的伪对象不被解析：恰好 1 个嵌入附件，且**无**“结构无法解析” |
| `c01-pdf-predicted.pdf` | 带 /DecodeParms 的合法 /ObjStm **不得**被报为损坏 |
| `c01-pdf-encrypted.pdf` | 加密件**不得**被报为损坏；容器外可读注释仍上报 1 个 |

这六个期望已被单元测试固化为契约，并由 native 静态断言约束；App 级断言
（`ImportGate.swift` 的 `checkC01PDFUnsupportedObjects` / `runC01PDFFidelityImports`）
已写好并通过编译，但**尚未在真实 App 上运行**。

**跑 App 级断言时必须让 gate 找到这批 fixture。** `runC01PDFFidelityImports` 用的是
`--document-fixtures` 指定的目录（缺省为 `tests/fixtures/documents`），而写脚本默认输出到
`dist/native-acceptance/test-fixtures`。两种接法任选其一：

```sh
# A. 显式传目录（推荐，不改源码树）
… MavisoIntegrationTest --import … --document-fixtures "$PWD/dist/native-acceptance/test-fixtures"

# B. 写进默认目录
node --experimental-strip-types scripts/write-c01-pdf-fixtures.mjs "$PWD/tests/fixtures/documents"
```

若六个 fixture 一个都找不到，`runC01PDFFidelityImports` 会记录
`imported=0/6` 并判为**失败**，不会静默跳过。

## 7. 身份一致性检查

```sh
node scripts/build38-identity-check.mjs        # 或 --json
```

只读、离线、不启动 App。它会：

1. 重新计算 `dist` 里 App 可执行文件与 ZIP 的 SHA-256，与 `CANDIDATE.json` 比对；
2. 读取 `source-snapshot.json`，**重算** `MAVISO-SOURCE-SNAPSHOT` 摘要与文件数；
3. 校验 commit/tree 为 40 位 git 对象号、三个摘要为 64 位 SHA-256（二者不可混淆）；
4. 校验产品身份仍是 `0.1.5` / `38` / 非 proof / ad-hoc / 未公证；
5. 校验 `verificationState` 未被改成已验收；
6. 确认 docs 里**没有**硬编码 64 位哈希——本文件曾把 ZIP 记成上一次构建的 `f14b4698…`，
   正是这条会拦住的漂移。

任一项不满足即以非零码退出。
