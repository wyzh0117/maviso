# 本机隔离验收检查点

日期：2026-10-29 UTC
候选源码：`local test workspace`
基线：完整 v4.1 源码快照；仅改候选目录。

## 已完成：空白首页模型取消 UI

用户在本机手动运行隔离的 `MavisoIntegrationTest --model-cancel-preflight`。Library 中的 `results.json`（`libfile_cdaa51525e3881919ca219af2453162b`，1562 字节，SHA-256 `68f997d4fcca9eb8f86cb291bf7a6a94becc359181038b26b995bd76bfeceeb1`）记录 `status=partial_ui_passed`，8 项检查全通过，macOS 26.6.2。该结果只涵盖模型取消的 UI preflight，不包括文档导入、原件预览、编辑、导出或实际模型调用。

## 已实现、尚未运行：合成 DOCX 文档检查入口

`MavisoIntegrationTest --document-review-preflight --resources <resource-root> --output <fresh Downloads folder>` 从空白首页直接导入 `tests/fixtures/documents/complex.docx`，不走已知不稳定的“新增工作页”菜单。它检查空模型库、原始 DOCX 哈希与会话副本、复杂表格导入、候选 PDFKit 渲染结果与页边界导航、真实表格编辑、隔离 HTML 另存和源样例不变。输出只含固定阶段名及经过白名单过滤的转换器退出码/信号/错误类别，不写原始 stderr、命令参数、环境变量或文档路径。

入口在启动时只检查所列 API 凭据环境变量是否存在；存在即拒绝，不读取值。执行路径使用新的 `output/private-test-session` 与测试进程内存凭据库，不读写现有 Maviso 用户数据。测试要求系统已具有事件发送权限；缺少权限会停止，不请求权限。辅助功能状态只记录。合成文件选择器步骤禁用截图。180 秒总 watchdog 会关闭测试 controller、清空内存凭据并删除测试 session；Office 预览端到端上限 120 秒，转换器最多 100 秒，为 PDF 页面渲染预留时间。没有在本轮运行 UI、原生文件选择器、LibreOffice 或 PDF 渲染器，也未调用 API。

测试资源目录 `dist/native-acceptance/document-review-resources-v7` 单独保存本次构建的 `Workspace/` 和 `Worker/`；`Runtime`、`Helpers` 仅通过符号链接引用现有候选包资源。检查到这些目标都真实位于候选包中；没有写入原始项目或替换用户应用。

## 当前离线验证

- `npm run typecheck`：通过。
- `node --test tests/document/office-preview.test.ts`：13/13 通过；含假转换器 exit 71 脱敏、异常清理和取消回归，不调用真实 Office 转换器。
- `swift test --package-path apps/macos --skip-update --filter AcceptanceEvidenceTests.testOfficePreviewFailureDiagnosticKeepsOnlyTheValidatedSafeEnvelope`：1/1 通过；回归确认只保留匹配的安全诊断，不泄露附加路径/内容。
- `swift build --package-path apps/macos --configuration release --product MavisoIntegrationTest --skip-update -Xswiftc -enable-testing`：通过。仅构建候选测试 harness，没有启动它。
- `npm run build`：通过，生成候选 Workspace/Worker 资源。

构建的 Release harness 大小 2,484,424 字节，SHA-256 `2353ae14affadcee7af5669121b2a38ef88c875d41132bdbd58f13e1a7b509f1`。Workspace/Worker 共 4 个文件的清单 SHA-256 为 `5028804090e6e3a8405de3d741bd361f65a37d33b7c8145f6c731a590e8e7704`；候选 Maviso.app 的 `codesign --verify --deep --strict` 通过。合成 DOCX SHA-256 为 `aa3561ac98ced1a3662cfad456291289c8f4aa135f7e86d78edb8da1f458e4b1`。

## 脱敏诊断匹配回归

离线检查曾发现 Swift harness 的正则在原始安全提示前使用了双反斜杠，可能无法匹配字面括号。现已将过滤器移至仅用于验收的 `MavisoAcceptanceSupport`，修正为字面括号匹配，并增加 XCTest：只接受 `Office preview (version|convert) failed (...)` 的白名单格式，忽略越界退出码和任意追加内容。定向 XCTest 通过。

之前手动预览失败记录里的 `exit 71`、`signal none`、`permission-denial-marker` 只反映受限日志中的匹配类别，不证明是 macOS 沙箱拒绝还是转换器自身输出。真实候选转换诊断尚未运行。

## 待父任务审查的人工命令

`manual-acceptance/document-review-preflight.command` 校验候选 harness 和合成 fixture 哈希、候选资源清单哈希与每个文件、候选 app 原签名、资源 canonical path、Runtime/Helpers 指向以及输出目录权限；然后只启动上述离线 UI 检查。它不下载/安装组件、不改系统设置、不访问实时模型 API，也不替换或关闭产品应用。本轮没有执行该命令；是否让用户运行，待父任务审查后再单独决定。说明在 `manual-acceptance/README-document-review-zh.txt`。
