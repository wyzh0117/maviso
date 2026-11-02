Maviso V6 空白首页模型设置取消验收（手动、无密钥）

在已登录且解锁的 macOS 桌面会话中打开“终端”，输入 `bash `，再把 `run-model-cancel-preflight.command` 拖入终端并回车；不要双击生产版 Maviso。脚本校验测试程序哈希和候选资源，拒绝实时密钥环境变量，并在 Downloads 创建全新输出目录。

检查范围只有空白首页、空模型设置、原生安全输入框及取消两次；不会输入密钥、请求 API、导入文档、调用 worker/转换器或读取正式应用数据。内建 watchdog 最长 180 秒。若出现额外系统权限提示、哈希/路径检查失败或超时，请停止，不要改安全设置；把终端结果目录中的 `results.json`（若有）和 `manual-runtime.log` 交回审阅。
