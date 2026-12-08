<p align="center">
  <img src="docs/images/logo.png" alt="满视 Maviso Logo" width="160">
</p>

<h1 align="center">满视 Maviso</h1>

<p align="center">
  简体中文 | <a href="README.en.md">English</a>
</p>

<p align="center">
  <strong>以文档为起点、以常见文件为出口的 macOS 多媒体工作台：导入文档、发现并引用资料、整理成稿，再生成可编辑的 PPTX / DOCX / PDF / HTML 成品。</strong>
</p>

<p align="center">
  <a href="https://github.com/wyzh0117/maviso/releases/download/v0.1.5/Maviso-macos26-arm64.zip"><strong>⬇ 下载 Maviso v0.1.5（macOS 26+ / Apple Silicon）</strong></a>
  ·
  <a href="https://github.com/wyzh0117/maviso/releases/tag/v0.1.5">Release 页面</a>
</p>

<p align="center">
  <img src="docs/images/screenshot-workspace-light.png" alt="满视 Maviso 工作台界面（浅色）" width="900">
</p>

<p align="center"><em>工作台（Light）：左侧媒体库与文件，中间整理稿，右侧发现资料与对话；未配置模型时也可先本地导入与编辑。</em></p>

---

## 功能说明

### 主要功能

- **文档导入与整理稿编辑** — 导入 DOCX、Markdown、TXT、HTML、PDF 及本地图片/音频/视频素材，转换成章节化的整理稿；标题、段落、列表、表格、图片与引用均可编辑，支持撤销/重做、保存重开与检查点恢复。无法可靠解析的复杂对象会保留为“待核对”占位并标明来源定位，不会静默丢失。
- **发现资料与内置浏览器** — AI 根据当前章节生成检索问题并返回候选资料；资料在右侧受控浏览器中打开，拖选网页文字后可通过悬浮按钮“引用选定文字”将其带来源地插入当前章节。每个条目可“加入媒体”收藏或“插入本节”编入正文。
- **媒体库与媒体处理** — 按图片/视频/音频/网页筛选当前文档的媒体，查看封面、时长与获取状态；支持媒体替换、在线媒体回退为链接引用，以及对可获取媒体的完整解码校验（校验依据会如实显示，未验证的不会伪装成已下载文件）。
- **Side Chat 与模型配置** — 在右侧页签中按“当前章节 / 整份整理稿 / 选中文字”范围与模型讨论，回复可复制、插入本节或作为改写建议预览（需用户确认后才修改正文）。模型连接支持 OpenAI-compatible 服务（含 Qwen 系列），可自动获取模型列表；API Key 只保存在 macOS 钥匙串，不写入文档、日志或导出文件。
- **填写式生成成品** — 填写受众、核心一句话、目标页数/时长、必须保留、排除项、视觉描述、强调色与参考图后生成结构化规划，可预览、调序和改写，然后导出 **PPTX、DOCX、PDF、HTML** 四种常见格式。PPTX 同时输出与实际成品参数绑定的风格说明，方便后续续页时保持一致。
- **标准文件与安全更新** — 不创建专有文件格式：整理稿以标准 HTML/Markdown 加普通素材文件夹保存，换任何编辑器都能打开。应用内更新会先校验签名清单与文件哈希再替换；Light / Dark 双主题、两侧栏可折叠调宽、原生 macOS 玻璃材质。

### 界面一览

**发现资料：检索结果与整理稿对照**

<img src="docs/images/screenshot-research.png" alt="发现资料与整理稿编辑界面" width="900">

先检索、打开来源核对，再把选定内容插入整理稿；引用块保留原文与来源，分析文字与引用原文分开存放。

**内置浏览器阅读模式：边读边引用**

<img src="docs/images/screenshot-browser.png" alt="内置浏览器阅读界面" width="900">

网页在右侧页签内打开阅读视图，滚动与队列状态按页签保留；随时可以回到中间的整理稿继续编排。

**生成成品：规划预览与导出**

<img src="docs/images/screenshot-generation.png" alt="PPTX 成品预览与生成要求界面" width="900">

右侧填写生成要求，中间预览真实页面版面（含逐页规划与风格说明入口），确认后导出所选格式。

---

## 首次使用说明

1. **下载与安装**：点击上方“下载”，打开 [Release 页面](https://github.com/wyzh0117/maviso/releases/tag/v0.1.5) 核对 `SHA256SUMS` 中的 ZIP 哈希，解压后将 `Maviso.app` 放到“应用程序”文件夹。需要 macOS 26 或更新版本、Apple 芯片（arm64）Mac。
2. **首次打开**：本版本为 ad-hoc 签名、未经过 Apple 公证。若 Gatekeeper 阻止首次打开，请到“系统设置 → 隐私与安全性”中允许，或在 Finder 中右键点击 App 选择“打开”；请不要为了安装而关闭系统保护。
3. **先本地，后模型**：打开后没有配置任何模型也能正常使用 —— 导入文档、编辑整理稿、保存本地文件都不需要联网配置。
4. **配置模型（需要 AI 时）**：进入“设置”，选择 OpenAI-compatible 协议，填写 Base URL，点击“输入 API Key 并获取模型”，保存连接后即可在发现资料、Side Chat 与生成环节使用。密钥仅存入钥匙串。
5. **开始整理**：导入一份文档（或直接新建整理稿），在中间区域编排章节与内容，在右侧“发现资料”中检索并引用外部资料，最后切到“生成成品”填写要求并导出。

---

## 辅助说明

- **更新方式**：从本版本起可在应用内检查更新（会校验签名与哈希）；也可以手动下载新 ZIP，先退出正在运行的 Maviso 再替换 `Maviso.app`。现有文档与钥匙串中的模型设置会保留，建议保留上一版本备份以便回滚。
- **文件与隐私**：整理稿保存在你选择的位置，App 不会把整份文件在未提示的情况下上传；只有在发现资料、对话与生成等明确动作时才向你配置的模型/检索服务发送相应范围的内容。API Key 不进入文档、导出包、普通日志与网页存储。
- **已知限制**：未公证意味着发布者身份未经 Apple 背书；复杂 DOCX 不保证无损往返编辑；PDF 导入以文本层为主、嵌入附件与批注会标记为待核对（不含 OCR）；在线视频受站点登录、DRM 与可用编码限制，无法获取时会保留链接与失败原因；模型输出质量与各 Office 软件的打开效果可能存在差异，重要成品请在目标软件中复核。本版本完整验收仍在持续补充中，请以 Release 页当前结论为准。
- **版本与校验**：当前发布为 **v0.1.5（Build 40）**，资产校验值见同页 `SHA256SUMS`；应用内版本信息与安装包一致。
- **第三方许可**：随包附带第三方声明（应用内 Notices 目录及仓库 `licenses/`），打包了 Node.js 工作进程、LibreOffice、FFmpeg/FFprobe 与 yt-dlp。
- **开发者构建**：需要 Node.js ≥ 24.22.1；`npm ci && npm test && npm run typecheck && npm run build`。原生构建需 macOS 26 / Xcode 26，详见 `docs/` 与各模块说明。
- **代码许可证**：本仓库暂未包含独立的 `LICENSE` 文件；下载二进制的校验与使用方式以 Release 页为准。
- **反馈**：发现问题请在 GitHub Issues 中附上系统版本、复现步骤与脱敏后的日志（不要粘贴 API Key）。

<p align="center">
  <a href="https://github.com/wyzh0117/maviso/releases/download/v0.1.5/Maviso-macos26-arm64.zip"><strong>⬇ 下载 Maviso v0.1.5</strong></a>
</p>
