Maviso 文档验收说明（候选源码快照）

此 ZIP 仅为源码候选快照，未包含本候选对应的 Release app、runtime 二进制或可直接运行的 UI harness。请勿双击本目录中的旧 .command 脚本来验收本 ZIP：它们固定的是先前候选的资源和哈希。

当前候选新增 live-only 模型验收限制：只允许 https://api.deepseek.com 的 GET /models 后接 POST /chat/completions，各一次；重复请求会在传输前拒绝，重定向也会拒绝，总请求数最多 2。默认产品网络路径、瞬时错误重试行为和 0 请求离线模式不变。验收模型须由当次目录明确声明 text 输入与 text 输出，未声明或无可用模型时在生成前失败。

本轮没有输入密钥或发起真实模型请求；没有包含密钥、个人测试日志、Release app 或 runtime 二进制。正式 app 与此源码快照未重新构建绑定。
