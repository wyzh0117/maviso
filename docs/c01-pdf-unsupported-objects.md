# C01 PDF 不支持对象保真 — 实现说明

分支：`agent/pdf-fidelity-20261201`（基点 `1d24c6f`，提交 `ca53c51`）
独立 worktree：`worktrees/maviso-pdf-fidelity-20261201`

本文件只说明这条独立开发分支做了什么、如何复验。**它不代表 C01 已通过，也不代表最终候选已改变。**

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

- `tests/document/pdf-fidelity.test.ts`（5 个用例，先失败后通过）：
  混合文档逐对象上报、干净文档不上报、隐藏注释不上报、
  ObjStm 压缩对象仍能上报、局部损坏不中断导入且保留成功部分。
- `tests/fixtures/documents/c01-pdf-fixture.ts` 以代码合成标准 PDF（真实 xref，
  其中一个变体使用交叉引用流），**不使用任何 App 截图或第三方文件**。
  PDFKit 读回验证：含对象版本 2 页 / 4 个注释，干净版本 1 页 / 0 注释，
  压缩版本 1 页 / 3 个注释。
- 类型检查 `tsc --noEmit` 通过（exit 0）。
- `tests/document/` 123 个用例中 119 通过；4 个失败与基点 `1d24c6f` 完全相同，
  均为本机未安装 LibreOffice（`spawn soffice ENOENT`），非本改动引入。
- 全量套件对比：把 `dist/` 产物补齐后，本分支的失败集合与基点**完全一致**（34 项，
  `comm -23` 无差集），即零新增失败。补齐前多出的 13 项全部是因为新 worktree 没有
  被 gitignore 的 `dist/`（`Maviso.app`、`dist/worker/worker.cjs` 等），与代码无关：
  单独拷入 `dist/worker/worker.cjs` 后 `tests/worker/isolated-slow-shutdown.test.mjs`
  立刻从 0/2 变成 2/2 通过。
- 真实语料抽样 160 个 PDF（系统与用户文档）：0 个误报，1 个真实命中
  （一份带数字签名表单域的判决书，2 个 `Widget`）。

## 在真实 App 复验

```bash
node --experimental-strip-types scripts/write-c01-pdf-fixtures.mjs
```

生成：

- `dist/native-acceptance/test-fixtures/c01-pdf-unsupported.pdf` — 主样本
- `dist/native-acceptance/test-fixtures/c01-pdf-compressed.pdf` — ObjStm 变体
- `dist/native-acceptance/test-fixtures/c01-pdf-plain.pdf` — 反例（不得上报）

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
