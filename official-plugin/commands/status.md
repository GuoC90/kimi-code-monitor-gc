---
description: 查看 KCM 用量监控官方插件与桌面面板开关状态
---

请用只读方式查看本机 KCM 状态并简明汇报：
1. 读取 `~/.kimi-code/plugins/installed.json` 中 `id === "kcm-usage"` 的记录（只看 `enabled`、`version` 与 `root` 是否存在，绝不输出任何 token 或密钥）。
2. 用 curl 或只读请求查询 `http://127.0.0.1:17891/plugin-state`（2 秒超时），汇报返回的 `registered` 与 `enabled` 字段；若请求失败，说明本地状态端点暂不可达（可能配额后台进程未启动）。

只汇报事实，不修改任何配置文件、不启停任何进程。用户附加参数（如有）：$ARGUMENTS
