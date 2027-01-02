# 源码结构

> 仓库自 v4.0.1.14 起为纯桌面客户端（补丁面板 + 整页看板 + 官方插件联动）与 CLI HUD 项目；原 Chrome / Edge 浏览器扩展端已彻底移除。

源码在 `src/`（ES modules）。`npm run build` 用 esbuild 打出桌面面板入口 `dist/panel-app.js`（`dist/hud.cjs` 与 `dist/quota-worker.cjs` 由 `npm run hud:build` 单独产出）。`npm test` 先构建再跑全部测试（含发版守卫），`npm run lint` 做引用检查。

## 主要目录与模块

- `src/panel-app.js` + `src/panel-app/`：桌面补丁面板——`panel-app.js`（入口与 `window.__kcmTeardownAll`）、`bridge.js`（本地 kap 推送总线与消息分发）、`direct.js`（kap-server 直连：WS 事件流 + REST 轮询 + 外部账户抓取）、`quota-channels.js`（渠道额度与多账号行合并）、`accounts.js`（本地账号存档与账单日）、`pets.js`（面板宠物配置）、`shims.js`（`chrome.*` 前缀白名单存储替代）、`cache-probe-http.js`（缓存探针 HTTP 传输层，key 不落盘）、`patch/`（`loader.js` 注入器与官方插件 `/plugin-state` 门控、`install.mjs` 跨 macOS/Windows 安装器、`accounts.mjs` 常驻配额 watcher 与 `/plugin-state` 端点、`scan.mjs` 历史扫描、`fetch-wallet.mjs` 余额快照、`redeploy.mjs` 等）。
- `src/usage-center/`：用量与额度中心——`entry.js`（左栏「模型与用量」入口、整页覆盖层与 `buildViewModel`）、`page-view.js` / `page-styles.js` / `messages.js`（整页卡片级自由布局看板、SVG 柱图/折线与方块热力图、四组设置弹窗）、`layout-config.js`（12 栏卡片布局配置）、`wire-ledger.js`（字节游标增量账本与 `mergeSummaries`）、`controller.js`（tail 调度与缓存）、`ledger-store.js`（IndexedDB 游标缓存）、`kap-source.js`（同源 HTTP 206 Range 读取与 `context/summary`）、`pricing.js`（整数纳元计价、缓存节省与模型分组）、`quota-pace.js`（窗口配速计算）、`reminder.js`（续命决策 P0 / P1–P2 额度高危 / P3 / P3c 冷缓存 / P3b 热缓存多压缩 / P4 / P5、缓存冷热与 `/compact` 草稿）、`handoff-draft.js`（本地脱敏交接文档与验证信号解析）、`handoff-card.js`（本地交接卡 Local V2 模板）、`session-widgets.js`（回复尾栏与常驻提示行/交接预览卡）、`composer-draft.js`（草稿插入与剪贴板）、`cache-probe.js`（非订阅缓存探针状态机）、`model-channel-source.js`（渠道模型下拉来源）、`today-summary.js`（今日汇总快照）。
- `src/content/` 共享渲染与结构模块（供桌面面板复用）：`render.js`、`widget-structure.js`、`panel-state.js`、`pet-panel.js`、`usage-daily.js`、`utils.js`、`data-boundary.js`、`walkthrough.js`（对应样式 `content.css` 由桌面补丁注入）。
- `src/metrics.js`、`src/billing-cycle.js`、`src/quota-plans.js`：共享纯函数（用量解析、日期/账期汇总、`buildHeatmapData` 方块热力图数据、配置迁移归一化）。
- `src/cli-usage.js`、`src/session-files.js`、`src/providers.js`、`src/transcript.js`、`src/host-patterns.js`：CLI 长期统计汇总、会话目录布局、外部 provider 端点解析、协议帧归一化与本机端口常量。
- `src/i18n.js`：中英文案 `t()` / `statusText`。
- `src/pet/`：宠物图集与素材下载（`sprites.js`、`panel-avatar-sprite.js`、`install.js`、`store.js`）。
- `src/cli-hud/`：终端 CLI HUD 状态栏与配额 worker。
- `official-plugin/`：官方插件源目录（`kimi.plugin.json`、`commands/`、`locales/`），由 `scripts/install-official-plugin.mjs` 经官方通道安装。
- `components/`（`panel` / `pet` / `preview` / `search`）与 `skill/`：组件适配器与管理技能（`kcmctl.mjs`、`doctor.mjs`），`skill/MAINTENANCE.md` 顶部 5 行与 `release/bridge.json` 为冻结桥接字段。
