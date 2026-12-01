# C01 PDF 不支持对象保真 — 实现说明

原开发分支：`agent/pdf-fidelity-20261201`（基点 `1d24c6f`，提交 `0dafc3f` + `bcdaec7` + `16d9492`）
原独立 worktree：`worktrees/maviso-pdf-fidelity-20261201`

**已合入**：这三个提交已以 fast-forward 方式合入 `codex/maviso-v12`（保留原作者与提交 SHA），
随后 `dcb81c0` 把构建号提升到 Build38 并把下面的 fixture 契约固化为测试。

本文件说明这项修复做了什么、如何复验。**它不代表 C01 已通过，也不代表 Build38 已通过 App 验收。**

## 缺口

`packages/document/src/index.ts` 的 PDF 分支此前只产出两类提示：

- `pdf_text_layer_only`（全文级：表格、图片、版式请核对原件）
- `pdf_page_without_text`（整页无文字）

DOCX 走 `packages/document/src/ooxml.ts` 时，对嵌入对象、批注、公式等会有**逐个对象**的
`unsupported_object` 占位块（`待核对：… <a>查看原文件</a>（定位）`）。
PDF 没有等价机制：嵌入附件（EmbeddedFile/Filespec）、可见注释、表单域在导入后**完全消失**，
只剩一句全局"按页提取文字"。规范 C01 要求"无法可靠提取的浮动对象…保留原貌或原稿定位，
明确标记待核对"，因此这是真实缺口。

## 做法

新增 `packages/document/src/pdf-objects.ts`，对**未经修改的原文件字节**做保守的结构扫描：

1. 按 `N 0 obj … endobj` 逐个读取间接对象；stream 负载按 `/Length` 跳过，
   绝不解码页面内容、绝不提取附件字节、绝不执行任何嵌入内容。
2. 打开 `/Type /ObjStm`（FlateDecode）容器，Word / LibreOffice 生成的 PDF 正是这样打包对象的。
3. 只上报两类**可确证**的对象：
   - `pdf_embedded_attachment`：`/Type /Filespec` 且 `/EF` 指向真实 `/Type /EmbeddedFile` 流，
     或 `/Subtype /FileAttachment` 注释指向这样一个 Filespec。
   - `pdf_unsupported_annotation`：`/Type /Annot` 且 subtype 属于固定表白名单
     （Widget、Text、FreeText、Square、Stamp、Highlight、Ink、Screen、Movie、3D、RichMedia…）。
   - `/F` 的第 2 位为隐藏位，隐藏注释**不**上报（看不见的对象不该说"看不到"）。
4. 局部结构损坏时只追加一条 `pdf_object_scan_failed`，**不影响已经成功的文字导入**。

导入时每个对象生成一个 `kind:'object'` 的内容块，复用 DOCX 完全相同的通用协议：

```html
<span data-review="…">待核对：… <a href="<原文件>">查看原文件</a>（PDF:page:1/obj:12）<br>…</span>
```

- `ImportIssue.code` 沿用同一套字符串字段，`severity:'review'`、`originalPath`、`sourceLocator`、`blockId` 齐全。
- 占位块**追加在该页文字之后**，页面顺序与段落顺序不变；文字内容一字不改。
- UI 无需任何新分支：`Editor.tsx` 已有的 `b.review` 提示与 `doc.issues` 折叠列表自动生效。
- 保存/重开走既有的 `data-review` 序列化，往返后 `review` 与 issues 都保留。

## 不做的事

- 不把所有 PDF 都标成"含不支持对象"：干净文档的 `coverage` 仍是 `{pages,textPages}`，
  与改动前逐字节一致。
- 不替换为固定正文，不 OCR，不重排，不修改原文件字节。
- 不改动 `closeout-executor` 或任何冻结候选的验收驱动。

## 验证

独立复核（reviewer，非提交者）在实际工作树上重跑，结论如下。

- `tests/document/pdf-fidelity.test.ts`（9 个用例）全部通过：
  混合文档逐对象上报、干净文档不上报、隐藏注释不上报、ObjStm 压缩对象仍能上报、
  局部损坏不中断导入、**附件负载内的伪对象不被解析**、**带 /DecodeParms 的合法 ObjStm
  不误报损坏**、**加密 PDF 不误报损坏**、**字面量字符串里的 "stream" 不被当作流关键字**。
- 类型检查 `npx tsc --noEmit` 通过（exit 0）。
- 全量套件与本基线对比：失败集合是基点的**子集**（`comm -13` 为空），
  即零新增失败；本机失败的 46 项全部来自缺少 LibreOffice / `dist` 构建产物等环境原因。
- 真实语料 633 个 PDF（系统与用户文档）复扫：**0 次抛出**，总耗时 254 ms，单文件最大 16 ms；
  3 个文档命中（2 个 Widget 表单域、36 个 Widget 表单、11 个 FreeText），
  与 PDFKit 独立读回的注释数**逐一吻合**；2 个仍被标为局部损坏（另外 3 个加密文档已修复）。
- 独立 PDF 工具读回：6 个 fixture 全部通过 Ghostscript `-sDEVICE=nullpage`；
  macOS PDFKit 读回页数与注释数（2 页/4 注释、1 页/3 注释、1 页/0 注释、
  1 页/1 注释、1 页/1 FileAttachment、1 页/1 注释）与断言一致。

### 复核发现并已修复的缺陷（本分支追加提交）

1. **附件负载被当成对象图解析**：`endstream`/`endobj` 谁先出现决定"是否流"的判据
   在附件负载含 `endobj` 字节时失效，于是负载里的 `1 0 obj` 被解析成幽灵对象，
   既凭空多报一个 `Widget`，又**遮蔽了同号的真实对象**。
   现改为用规范的 `\stream` 关键字（且其后必须跟行尾）判定，负载整段跳过。
2. **加密 PDF 被误报"局部结构损坏"**：密文无法 inflate 被当作损坏，
   实测 5 个加密文档里 4 个中招，等于告诉读者一份完好的文件损坏了。现按 `/Encrypt`
   识别并只记为"无法读取"，不再上报扫描失败。
3. **合法 `/DecodeParms` 被判为损坏**：带 PNG predictor 的 `/ObjStm` 是正常产出，
   却被标成损坏。现改为**保守跳过**该容器（不猜测），不再声称文件损坏。
4. **扫描是二次复杂度**：每个对象都重新扫描到文件尾，1.9 MB / 8000 页 PDF 要 1.6 s；
   改为按对象自身区间搜索后为线性，同样文档 20 ms，16k 页 48 ms。
5. **字面量字符串中的 "stream" 被误判为流关键字**（复核过程中自己引入、随即修复，
   由新用例锁定）。

上述 5 项均已先写失败用例再修复，未删除或放宽任何既有断言。
## 在真实 App 复验

```bash
node --experimental-strip-types scripts/write-c01-pdf-fixtures.mjs
```

生成：

- `dist/native-acceptance/test-fixtures/c01-pdf-unsupported.pdf` — 主样本
- `dist/native-acceptance/test-fixtures/c01-pdf-compressed.pdf` — ObjStm 变体
- `dist/native-acceptance/test-fixtures/c01-pdf-plain.pdf` — 反例（不得上报）
- `dist/native-acceptance/test-fixtures/c01-pdf-nested.pdf` — 附件负载含伪对象：只许 1 条附件，且**不得**有扫描失败
- `dist/native-acceptance/test-fixtures/c01-pdf-predicted.pdf` — 带 /DecodeParms：**不得**被判损坏
- `dist/native-acceptance/test-fixtures/c01-pdf-encrypted.pdf` — 加密文档：**不得**被判损坏

在 App 里导入主样本应看到：第 1 页先显示提取文字，随后 3 个待核对占位块（表单域、便注、嵌入附件），
每个都带"查看原文件"链接和 `PDF:page:1/obj:N` 定位；第 2 页只有普通段落、没有占位块。
导入反例应只有 `pdf_text_layer_only` 一条提示。

## SA fixture 的最小改法（不放宽标准）

现状：`apps/macos/Tests/MavisoIntegrationTest/ImportGate.swift` 的
`makeMixedPDFFixture` 用 AppKit 画一份 PDF，只含文字/表格/图片，**没有任何嵌入对象**，
所以它断言不出这条能力；`C01-MIXED-PDF/unsupported-notice` 保持 pending 是诚实的。

最小收紧（只增加断言，不删改已有断言）：

1. 在 `importPhase` 里导入 fixtures 目录的 `c01-pdf-unsupported.pdf`（或先用上面的脚本生成），
   再断言
   `issues.contains { $0.code == "pdf_embedded_attachment" || $0.code == "pdf_unsupported_annotation" }`，
   且 `sourceLocator` 形如 `PDF:page:1/obj:`。
2. 断言快照里第 1 页第一个块的 `kind == "paragraph"`（文字顺序未被占位块挤掉），
   后续块存在 `kind == "object"` 且 html 含“待核对”和原文件链接。
3. 增加反例导入 `c01-pdf-plain.pdf`，断言**没有**上述两类 code，只有 `pdf_text_layer_only`——
   这条防的是"把所有 PDF 一律标脏"。

三条都不放宽任何既有断言，也不删除 `pdf_text_layer_only` 的检查。

## 合入后的状态（Build38）

- 上面三条 App 级断言**已实施**（`ImportGate.swift` 的 `checkC01PDFUnsupportedObjects` /
  `runC01PDFFidelityImports`，由 `06cac94` 接通），但 `C01-MIXED-PDF/unsupported-notice` 在
  Build38 上**从未真实运行过**，因此仍然是 **pending**，不能写成通过。
- Build39 也没有运行它：Build39 只携带生成入口 guard 的修复，且本次验证为零模型调用。
- Build40 同样没有运行它：Build40 只携带 Keychain 恢复的修复，验证同样为零模型调用。
  这条 App 级断言必须在 Build40 自己的 App 上单独复验。
- 单元测试侧已经把这些 fixture 的期望**固化为契约**（`tests/document/pdf-fidelity.test.ts` 的
  `C01 fixture … keeps its documented import contract` 与 plain < encrypted < unsupported 对照用例），
  六个 fixture 逐一声明了附件数、注释数、coverage 形状、无扫描失败、每个对象一个占位块。
- native 侧新增严格断言（`tests/native/import-diagnostics.test.mjs`）：混排 PDF 必须保持
  无注释、无嵌入文件（对照件身份），且 App 级运行的 fixture 必须与单元测试使用同一模块的字节。
- 该契约经变异测试验证：回退加密修复会失败 3 条断言，回退 `/DecodeParms` 修复会失败 2 条，
  说明这些断言针对的正是它们声称的缺陷，不是空过。