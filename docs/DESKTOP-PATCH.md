# Kimi Code 桌面端 · 用量面板补丁（Light 版）

> 状态：首版完成，本机实测中。补丁包使用桌面专用入口 `src/panel-app/`（原 Chrome 扩展端已于 v4.0.1.14 移除）。
>
> **推荐的完整流程是技能**：把 README 头部的提示词发给桌面客户端里的 Kimi——它会按 [docs/SKILL-INSTALL.md](SKILL-INSTALL.md) 装好 `kimi-code-monitor` 运维技能（Release 技能包，固定名），再按技能引导完成面板安装、自检、答疑与外部账户配置（技能文档见 `skill/SKILL.md`）。本文的下述提示词是"不带技能"的裸安装方式，功能等价、体验朴素。

## 这是什么

把 Kimi Code Monitor 的侧栏面板以**补丁**形式装进 Kim Code 桌面客户端：会话侧栏底部显示额度、token、缓存命中、速度、按天消耗图表与吉祥物。不改客户端代码逻辑，只往 `Contents/Resources/desktop-dist/` 放一个 `kcm/` 目录并在 `index.html` 注入一行 `<script>` 标签；原始 `index.html` 自动备份，`--uninstall` 可完整还原。

**分发方式：提示词。** 把下面的安装提示词发给桌面客户端里的 Kimi Code，它自己下载、解压、执行安装脚本。客户端自动更新会整体替换 `desktop-dist`（补丁随之消失，属预期），把同一段提示词再发一遍即可重装。

## 数据来源（三层）

1. **实时**：面板直连客户端内嵌的本地服务（kap-server），WS 事件流 + REST 轮询，与客户端页面同机回环。另有两类明确的外发请求：安装时使用本机 access token 请求 `https://api.kimi.com/coding/v1/usages` 获取加油包余额；外部账户模块开启时，每 60 秒读取客户端已配置的供应商 key 并请求对应厂商的官方余额端点。凭据只进请求头，不写进快照或日志；收起外部账户模块可停止厂商余额轮询；
2. **历史预填与自动刷新**：安装时仍立即全量扫描 `~/.kimi-code/sessions`（Kimi Code 自己的会话日志，桌面端与 CLI 共享），生成 `usage-daily.js`——安装器优先借客户端自带的 Node，无需另装。该文件里既带按天/按小时统计，也带**按会话的「代理 × 模型」汇总**（切会话时的本地恢复底数）；在 fork v3.7.2.1 本地构建中，之后由独立的 SessionStart / SessionHeartbeat hook 自动检查，日志有变化时最多每 5 分钟重扫一次，无变化跳过。新 hook 在客户端下次启动时加载，客户端全关时不刷新；需要立即补齐时，跑载荷里的 `kcm/scan.mjs`（无参即原地重写）或技能脚本 `refresh-stats.mjs`，面板 30 秒内自己跟上。上游 v3.7.2 基线包不包含这项 fork 自动刷新能力；
3. **页内积累**：面板把每轮用量按天攒进页面 localStorage（存于客户端用户数据目录，**客户端更新不会清掉**），与历史文件逐字段取大合并并保留子代理桶，避免重复累计。

## 安装提示词

正式版（v3.5.0 起可直接复制）：

```text
请帮我安装 Kimi Code 桌面客户端的用量监控面板补丁：

1. 取得补丁包：使用本 fork 仓库 `releases/desktop/kimi-code-monitor-desktop-v4.0.1.38.zip`（若从克隆仓库本地构建：`npm ci && npm run build && npm run pack:patch`，生成根目录 `kimi-code-monitor-desktop-v4.0.1.38.zip`）。本 fork 版本以仓库 `releases/` 与本地构建为准，不要使用上游 `bfjnbvf/kimi-code-monitor` 的同名 URL（上游无此 fork 版本，会 404）
2. 校验：发行清单见仓库 `releases/SHA256SUMS`。macOS 执行 `shasum -a 256 kimi-code-monitor-desktop-v4.0.1.38.zip`（或把 zip 放到本地 releases/desktop/ 目录结构下后执行 `shasum -a 256 -c releases/SHA256SUMS --ignore-missing`），Windows 执行 `Get-FileHash .\kimi-code-monitor-desktop-v4.0.1.38.zip -Algorithm SHA256`，将结果与清单中 releases/desktop/kimi-code-monitor-desktop-v4.0.1.38.zip 对应行比较；再确认 zip 能列出 install.mjs、install.sh、install.cmd、client-app.mjs、scan.mjs、fetch-wallet.mjs、kcm/。页面 URL 里的短哈希只用于缓存失效，不能替代 SHA-256 校验
3. 解压到一个临时目录
4. 在该目录执行：bash install.sh（Windows：install.cmd；客户端不在默认位置时追加 --app "<客户端目录>"）。不需要安装 Node——壳会优先借客户端自带的 Node，系统有 Node 也可用
5. 完成后把这些告诉我：
   - 安装器的完整输出
   - 客户端版本（macOS：/Applications/Kimi Code.app/Contents/Info.plist 的 CFBundleShortVersionString；Windows：安装目录里 Kimi Code.exe 的文件版本）
   - 若弹出了系统权限确认框，弹的是什么、你怎么处理的
6. 提醒我重载客户端（macOS Cmd+R，Windows Ctrl+R），面板会出现在会话侧栏底部

要求：只运行补丁包里的安装入口（macOS `bash install.sh` / Windows `install.cmd`，它们只改 desktop-dist 并自动备份）；任何一步失败都不要尝试其他修改，把报错原样告诉我。
```

本机测试版（未发布前，把第一二步换成本地路径）：

```text
请帮我安装 Kimi Code 桌面客户端的用量监控面板补丁：

1. 补丁包在本地：`<补丁包本地绝对路径>`（如 `kimi-code-monitor-desktop-v4.0.1.38.zip`）
2. 解压到一个临时目录，在其中执行：bash install.sh（Windows：install.cmd）。不需要系统 Node（安装入口会借客户端自带的 Node）
3. 完成后把这些告诉我：安装器的完整输出、客户端版本（macOS 读 Info.plist 的 CFBundleShortVersionString；Windows 读 Kimi Code.exe 的文件版本）、是否弹出权限确认
4. 提醒我重载客户端（macOS Cmd+R，Windows Ctrl+R）

要求：只运行补丁包里的安装入口（macOS `bash install.sh` / Windows `install.cmd`）；任何一步失败都不要尝试其他修改，把报错原样告诉我。
```

## 卸载提示词

```text
请卸载 Kimi Code 桌面客户端的用量面板补丁：在之前解压的补丁目录执行 bash install.sh --uninstall（Windows：install.cmd --uninstall），把输出告诉我，并提醒我重载客户端（macOS Cmd+R，Windows Ctrl+R）。如果找不到原目录，重新下载/解压同一个补丁包后执行同样命令即可。
```

## 卸载与数据保留

- 直接执行补丁包 `install.sh --uninstall` / `install.cmd --uninstall`：从 `index.html.bak-kcm` 还原 `desktop-dist/index.html`（无备份时仅移除注入行），并删除整个 `desktop-dist/kcm/` 补丁目录（含其中的宠物运行副本）。
- 面板写在页面 localStorage 中的布局配置与按天积累数据保留在客户端用户数据目录，裸补丁卸载不会清除，重装后继续按新语义合并使用。
- 裸补丁卸载**不会**删除长期宠物库 `$KIMI_CODE_HOME/kcm/pets/`（默认 `~/.kimi-code/kcm/pets/`）。若通过运维技能执行 `kcmctl.mjs uninstall pet` 或 `kcmctl.mjs uninstall panel`，则会先关闭宠物并删除已下载素材与运行副本——这是组件管理「用户数据默认保留」的明确例外，执行前技能会说明实际清理范围（见 [docs/COMPONENTS.md](COMPONENTS.md)）。

## 明确不做 / 边界

- 不修改客户端程序逻辑（app.asar 不动），只放静态资源 + 一行 script 标签；
- 注入面板的配置存桌面页面 localStorage；
- 安装零前提：只需要装了客户端（安装入口优先借客户端自带的 Node）。没有 sessions 目录的机器跳过预填，面板从安装时刻开始积累（面板锁位会如实显示「统计积累中」与状态行）；
- 客户端大版本更新若改动侧栏 DOM 或本地服务接口，面板可能挂载失败（表现为不显示，无残缺 UI）——把安装提示词再发一遍，智能体会报告客户端版本，等待适配。


## 官方插件注册与开关说明（v4.0.1.12 起）

KCM 现已通过官方通道注册为 Kimi Code 官方插件（id `kcm-usage`，列表显示名「KCM 用量监控」），叠加在现有桌面补丁之上：

- **在哪里看**：客户端「设置 → 插件 → 我的插件 → 自定义」列表可看到「KCM 用量监控」（显示版本为三段 SemVer `4.0.1+38`，对应面板迭代版本 `4.0.1.38`）、中文简介与版本号。**注意**：若插件由外部命令行安装而桌面客户端一直在运行，需重启桌面客户端，或在「我的插件 → 安装自定义插件」里选择本地 `official-plugin/` 路径再执行一次官方安装，桌面主进程的插件列表缓存才会刷新显示。附带两个斜杠命令 `/kcm-usage:open`（打开看板指引）与 `/kcm-usage:status`（只读查看开关状态）；运行中的会话若未立即出现新斜杠命令，执行一次 `/plugins reload` 或新开一个会话即可。
- **官方开关怎么管界面**：开关状态由现有配额后台进程 `accounts.mjs watch` 内嵌的只读接口 `http://127.0.0.1:17891/plugin-state` 实时读取（不新增全局 hook、不随官方插件 hook 启停）。页面每 4 秒及窗口聚焦/切回时查询一次：
  - 关闭开关：数秒内 KCM 左栏面板、「模型与用量」入口、会话内提示全部移除并停止后台直连轮询与 WebSocket，**不刷新页面**。再次刷新页面也保持隐藏（本地缓存记住关闭态）。
  - 重新打开开关：若当前页面已卸载过面板，会自动刷新一次页面（仅这一次、仅由你主动打开开关触发）以干净重建；若本页从未加载过面板，直接挂载不刷新。
  - 未安装或已卸载官方插件：KCM 桌面补丁照常可用，不会因开关接口未注册而被误关。
- **回滚与卸载**：在「设置 → 插件」关闭开关即可停止使用官方插件（桌面包也可随时用 4.0.1.11 及以前的面板发行包覆盖回滚为无门控 loader）。绝不手工编辑 `~/.kimi-code/plugins/installed.json`。
