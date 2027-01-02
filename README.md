# Kimi Code Monitor（`kimi-code-monitor-gc` fork）

Kimi Code 桌面客户端的用量监控面板、「模型与用量」整页看板、本地交接与缓存续命助手、按需桌面组件（宠物 / 文件预览 / 全文搜索）以及终端状态栏（CLI HUD）。

- **主仓库（GitHub）**：[`GuoC90/kimi-code-monitor-gc`](https://github.com/GuoC90/kimi-code-monitor-gc)
- **镜像（Gitee）**：[`guochao9002/kimi-code-monitor-gc`](https://gitee.com/guochao9002/kimi-code-monitor-gc)
- **English README**：[README.en.md](README.en.md)

> **上游与 Fork 声明**
> - 本项目是 [`bfjnbvf/kimi-code-monitor`](https://github.com/bfjnbvf/kimi-code-monitor)（作者 **十叶**，MIT 许可，`Copyright (c) 2026 十叶`）的独立 fork。Fork 基点为上游 `v3.5.2`（merge commit `b976657`），后续合并过上游 `v3.7.3`（fork `3.7.3.1`），目前面板版本为 **`4.0.1.38`**。
> - 本 fork 自 `v4.0.1.14` 起**彻底移除了 Chrome / Edge 浏览器扩展端**，专注 **Kimi Code 桌面客户端**（补丁面板 + 整页看板 + 官方插件联动）与 **CLI HUD**。
> - 本仓库为**社区第三方补丁**，与 Moonshot AI（月之暗面）无隶属或官方背书关系；状态栏宿主协议以官方开源仓库 [`MoonshotAI/kimi-code`](https://github.com/MoonshotAI/kimi-code) 与 [Kimi Code 官方文档](https://www.kimi.com/code/docs/en/kimi-code/membership.html) 为准。完整引用、出处与第三方许可说明见本文末[「上游、引用与出处」](#上游引用与出处)。

---

## 主要功能

### 1. 侧栏用量与状态面板（桌面补丁）

- 官方 5 小时滚动窗口与月总额度、重置倒计时与多账号渠道行（精确匹配当前会话绑定渠道，5h/月双层配速条、`~` 过期标记）。
- 今日 Token、缓存命中率、逐时柱、生成速度、DeepSeek 今日按量估算花费与可用余额、加油包余额。
- 长按自定义模块顺序、显隐与宽窄，或进入 Mini 模式；面板头像支持 Rive 蓝球吉祥物与宠物图集。

### 2. 「模型与用量」整页看板

点击左栏「模型与用量」进入（再点一次或按 `Esc` 退出）：

- **多通道额度配速**：所有订阅渠道并排同显，5h 与月总额双层配速、倒计时与近 6h 样本轨迹；DeepSeek 按量显示估算成本与余额。
- **今日速览 + 区间概览**：今日指标固定不随区间跳动；顶栏区间统一驱动统计卡（含重读与新处理同级并排、缓存命中率、请求次数、缓存节省）、四桶构成与环比。
- **趋势与活跃热力图**：Token 日趋势（按模型堆叠 / 按四桶切换）、按量成本、24 小时分布三图同屏；近 140 天方块热力图与同窗口汇总。
- **模型与会话下钻**：模型效率表、会话消耗宽表（排序、展开四桶/分段金额、一键「打开会话」跳转），以及可自由拖拽/隐藏/调宽的卡片级自定义布局。
- **本地账本**：直接增量读取本地会话 `wire.jsonl` 的 `usage.record` 真值，不做云端上传。

### 3. 会话内底部状态条、尾栏与交接文档

- **输入框下方常驻状态条（分区合并）**：
  - 左段常驻 **缓存冷热 + 压缩状态**（如 `缓存热（闲 3分） · 未压缩`），两段独立着色：缓存按暖橙→琥珀→冰蓝连续渐变；压缩状态 0 次绿 / 1 次黄 / ≥2 次在告警态为红、非告警 idle 为中性灰（不再红色无动作）。
  - 右段在触发提醒时显示精简标签（如 `月 81%→预计113%`、`5h 90% 偏紧`、`临近自动压缩`、`建议新开`）与对应操作按钮（「定向压缩」只填草稿不自动发送；「生成交接稿」只在本地生成并复制，不自动新开）。「上下文余」短注不在底部条可见区显示（2026-12-27 老板红框指令覆盖旧契约，避免与原生上下文圆环重复）；上下文已用与距触发线余量明细仅在鼠标悬停提示中查看。
  - 窗口变窄时先收起括号里的空闲分钟/进行中后缀，仍不够再把右段整体折到下一行，左段缓存与压缩始终可见。
- **回合尾栏**：在回复底部按需显示本轮步数、缓存命中率与输出量（或按量成本）。
- **本地现场交接卡（V2）**：从本地会话 `wire.jsonl` 提取最新指令原话、精确验证与未恢复失败证据、唯一当前生效计划、工作区与基线 HEAD（经本地文件接口尽力读取）生成 5 块现场交接卡（上限 6,000 字符，脱敏），并附 3 步现场确认清单与 `toolCallId`/`promptId` 精确回查锚；全程纯本地生成、0 模型调用、不消耗模型额度，不自动压缩、不自动发送。

### 4. 按需组件与官方插件联动

- **官方插件「KCM 用量监控」**：仓库内 `official-plugin/` 提供官方 `kimi.plugin.json`（名称 `kcm-usage`）与 `/kcm-usage:open`、`/kcm-usage:status` 命令；安装后可通过桌面「设置 → 插件」的开关统一启停 KCM 界面。不装官方插件时补丁照常工作。
- **桌面宠物（`pet`）**：面板图集宠物按会话状态自动切换动作（与 Codex 图集网格和帧时长契约对齐）；支持从第三方图集画廊解析下载素材（只下素材，不执行远端脚本）。
- **文件预览增强（`preview`）**：在桌面右侧预览 DOCX、DOC、Excel、音频和视频，支持原格式渲染、历史版本对比与修订稿导出。
- **全文搜索（`search`）**：在 `⌘K` 原生搜索面板检索全部历史对话，支持按标题/正文、时间、会话状态与消息角色筛选；索引仅存本机，纯 Python 标准库 + SQLite FTS5（无需安装第三方 pip 包）。
- **CLI HUD**：给 Kimi Code 终端界面（TUI）底部加一条实时状态栏，显示额度、token、上下文与模型状态（需 Node.js 20+）。

---

## 安装（从本仓库源码构建）

> **为什么推荐从源码构建安装**：本 fork 的 `panel` 与 `skill` 走**本地构建托管**；`releases/` 下当前版本发行 zip 用 `git add -f` 跟踪（历史 zip 与根目录临时 zip 由 `.gitignore` 排除），`releases/registry.json` 与 `releases/SHA256SUMS` 一并入库。从本仓库源码（`npm ci && npm run build && npm run pack:patch`）构建安装可保证装到的是本 fork 当前代码，而不是上游 `bfjnbvf/kimi-code-monitor` 的原版包。

### 环境要求

- **Node.js 20+** 与 npm（构建桌面补丁、CLI HUD 需要；桌面安装器运行期也可借用客户端自带的 Node）。
- 目标宿主：**Kimi Code 桌面客户端**（macOS / Windows）；macOS 客户端默认路径为 `/Applications/Kimi Code.app`。

### 1. 桌面补丁面板

```bash
git clone https://github.com/GuoC90/kimi-code-monitor-gc.git
cd kimi-code-monitor-gc

npm ci                 # 安装构建与测试依赖（esbuild / eslint / jsdom）
npm run pack:patch     # 从源码构建面板载荷并生成 dist-patch/ 与桌面补丁 zip
bash dist-patch/install.sh   # macOS（Windows 在 Git Bash 下用同一脚本，或用 dist-patch\install.cmd）
```

- 客户端不在默认位置时：`bash dist-patch/install.sh --app "<客户端目录>"`（或直接运行 `node dist-patch/install.mjs --app "<客户端目录>"`）。
- 安装器会把面板载荷复制到客户端 `Contents/Resources/desktop-dist/kcm/` 并在 `index.html` 注入一行 `<script>` 标签（原始 `index.html` 自动备份为 `index.html.bak-kcm`，不改 `app.asar`）。
- 安装完成后在桌面客户端按 **`Cmd+R`**（Windows **`Ctrl+R`**）重载，面板出现在会话侧栏底部，左栏「模型与用量」入口同步出现。

也可以构建完成后，把下面这段话发给桌面客户端里的 Kimi 让它帮你执行本地安装：

```text
请进入本地克隆的 kimi-code-monitor-gc 仓库目录（先 npm ci && npm run pack:patch 构建），然后执行 bash dist-patch/install.sh 安装桌面用量面板补丁。完成后把安装器完整输出告诉我，并提醒我按 Cmd+R（Windows Ctrl+R）重载客户端。只运行 dist-patch 里的官方安装入口，不要改其它文件。
```

#### 官方插件「KCM 用量监控」（可选，用于官方设置页启停）

```bash
npm run install:official-plugin
```

或手动：在桌面客户端「设置 → 插件 → 我的插件 → 安装自定义插件」选择仓库内 `official-plugin/` 目录。

#### 卸载

```bash
bash dist-patch/install.sh --uninstall   # 从备份还原 index.html 并移除 desktop-dist/kcm/
```

#### 客户端升级后补丁消失

客户端大版本更新会整体覆盖 `desktop-dist/`（属预期行为）。更新客户端后回到本仓库重新执行 `bash dist-patch/install.sh`（必要时先 `npm run pack:patch`）并 `Cmd+R` 即可恢复；历史用量统计与用户配置保留在本地，不受影响。详见 [`docs/DESKTOP-PATCH.md`](docs/DESKTOP-PATCH.md) 与 [`docs/REDEPLOY.md`](docs/REDEPLOY.md)。

### 2. CLI HUD（终端状态栏）

```bash
git clone https://github.com/GuoC90/kimi-code-monitor-gc.git
cd kimi-code-monitor-gc
npm ci
npm run hud:install -- --width 120   # 构建并安装 CLI HUD；--width 按你的终端宽度调整
```

在 Kimi Code 中执行 `/reload-tui` 或重启终端窗口生效。详细说明见 [`docs/CLI-HUD.md`](docs/CLI-HUD.md)。

### 3. 开发与自检命令

```bash
npm run lint           # ESLint 检查 src/
npm test               # 先构建再运行全部 node:test 测试
npm run build          # 构建 dist/panel-app.js
npm run pack:cli       # 打包 CLI HUD
npm run pack:skill     # 打包管理技能
node skill/scripts/doctor.mjs   # 体检本机补丁与组件状态
```

主要目录说明：

- `src/panel-app/`、`src/content/`：桌面补丁面板与共享渲染、额度渠道、安装器脚本。
- `src/usage-center/`：「模型与用量」看板、账本、计价、缓存冷热与续命决策、底部状态条与交接文档生成。
- `src/pet/`、`components/pet/`：宠物图集播放器与素材管理。
- `components/preview/`、`components/search/`：文件预览与全文搜索组件。
- `official-plugin/`：官方插件清单、命令与多语言配置。
- `skill/`、`scripts/`：本地运维技能（`kcmctl.mjs`）、安装/构建/发版工具。
- `tests/`：`node:test` 测试套件。

---

## 数据、隐私与安全边界

- **官方额度口径**：5h / 月额度百分比只读官方额度接口，不用本地 token 数折算冒充官方百分比（避免非线性校准漂移误报）。
- **本地优先与零遥测**：长期统计只记 token 用量、缓存与模型名，不上传对话正文，不注入模型上下文，无第三方遥测；交接文档与压缩草稿在本地生成、不自动发送给模型。
- **凭据保护**：外部供应商 API key 只在内存中用于当次余额请求，不落盘到页面存储；脱敏规则会过滤 `sk-...` 等密钥片段（见测试守卫）。
- **联网边界**：只有查询官方额度、查询外部账户官方余额端点、按需下载用户点选的宠物素材，或用户在设置中手动启动缓存探针标定时才访问外部网络。

---

## 上游、引用与出处

本节把本项目的**直接上游、宿主平台官方来源、第三方开源代码依赖、设计/思路参考出处与素材来源**分开列明。原则：**Fork 代码遵循上游 MIT；参考外部项目时只学习思想/格式/口径，严格避开 copyleft 与无许可证代码复制；第三方文章版权与角色 IP 不适用本仓库 MIT。**

### A. 直接上游（代码 Fork 来源）

| 项目 | 作者 / 组织 | 仓库地址 | 许可证与版权 | 与本仓库关系 |
|---|---|---|---|---|
| **Kimi Code Monitor** | 十叶（`bfjnbvf`） | https://github.com/bfjnbvf/kimi-code-monitor | **MIT** — `Copyright (c) 2026 十叶`（见根目录 `LICENSE`，必须永久保留） | 本项目的直接上游。侧栏监控面板、额度轮询、本地统计、桌面补丁骨架、早期 Rive 吉祥物等均源自上游；本 fork 在此基础上叠加多账号渠道配速、账期、整页看板、本地账本、交接稿、组件托管与官方插件联动，并移除浏览器扩展端 |

- 合并历史溯源：fork 早期标签 `v3.3.0` → 基点升级至上游 `v3.5.2`（merge commit `b976657`）→ `2026-11-22` 合并上游 `v3.7.3`（fork `3.7.3.1`，commit `c9bf333` / `ed9aa71`）→ 独立演进到当前 `4.0.1.38`。
- CLI HUD 后台任务快照恢复修复亦参考了上游社区反馈：[上游 Issue #16](https://github.com/bfjnbvf/kimi-code-monitor/issues/16)（见 [`docs/CLI-HUD.md`](docs/CLI-HUD.md) 来源节）。

### B. 宿主平台、官方协议与官方文档出处

| 来源 | 地址 | 说明 |
|---|---|---|
| **Kimi Code 官方开源仓库**（`MoonshotAI/kimi-code`） | https://github.com/MoonshotAI/kimi-code | 官方 TUI `status-line-command.ts`（`apps/kimi-code/src/tui/utils/status-line-command.ts`）是 CLI HUD 核对官方状态栏协议、刷新节奏与超时行为的依据——**只核对协议，未复制或修改 Kimi 本体代码**；Kimi 本体许可与商标归 Moonshot AI |
| **Kimi Code 官方文档** | 会员额度：https://www.kimi.com/code/docs/en/kimi-code/membership.html ；插件规范：https://www.kimi.com/code/docs/en/kimi-code-cli/customization/plugins.html ；Hooks：https://www.kimi.com/code/docs/en/kimi-code-cli/customization/hooks.html ；斜杠命令：https://www.kimi.com/code/docs/en/kimi-code-cli/reference/slash-commands.html ；会话管理：https://www.kimi.com/code/docs/en/kimi-code-cli/guides/sessions.html | `kimi.plugin.json` 官方插件字段、斜杠命令、Hooks 事件与额度/会话行为的对照出处 |
| **Kimi 开放平台文档** | 上下文缓存：https://platform.kimi.ai/docs/guide/context-caching ；模型计价：https://platform.kimi.ai/docs/pricing/chat | 缓存命中/计费概念与公开价格估算口径参考（按量金额在界面标注「估算」） |
| **DeepSeek 官方平台** | 接口：https://api.deepseek.com ；控制台：https://platform.deepseek.com | DeepSeek 按量模型余额接口与单价估算参考 |

### C. 第三方开源软件组件（实际依赖或随仓库分发）

以下组件的代码会被打包进对应组件产物，或作为构建/测试工具链使用；它们**不被本仓库单一 MIT 声明覆盖**，按各自原许可证使用：

| 组件 | 版本（锁定见 lockfile） | 许可证 | 出处 / 仓库 | 用途（生命周期阶段） |
|---|---|---|---|---|
| `buffer` | 6.0.3 | MIT | https://github.com/feross/buffer | `preview` 预览构建的 Node `Buffer` 浏览器垫片（运行时依赖） |
| `docxodus` | 17.2.0 | MIT | https://github.com/JSv4/Docxodus | `preview` 的 DOCX 解析、原格式渲染与文档对比（运行时依赖） |
| `word-extractor` | 1.0.4 | MIT | https://github.com/morungos/node-word-extractor | `preview` 的旧版 `.doc` Word 文档文本提取（运行时依赖） |
| `xlsx`（SheetJS Community Edition） | 0.20.3 | Apache-2.0 | https://sheetjs.com/ （包直链 `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`） | `preview` 的 Excel 表格解析（运行时依赖） |
| Rive Web 运行时（`@rive-app/canvas-lite` / `rive-wasm`，仓库内置 `rive/rive.js` 与 `rive/rive.wasm`） | 随仓库内置（文件内版本标识 2.39.1） | MIT | https://github.com/rive-app/rive-wasm | 吉祥物 Rive 动画渲染（运行时随桌面补丁分发） |
| `esbuild` | 根 ^0.28.2；`preview` ^0.25.0 | MIT | https://github.com/evanw/esbuild | 面板、`preview` 与测试构建打包（仅构建期） |
| `typescript` | `preview` ^5.7.0（锁定 5.9.3） | Apache-2.0 | https://github.com/microsoft/TypeScript | `preview` TypeScript 编译（仅构建期） |
| `eslint` | ^10.8.1 | MIT | https://github.com/eslint/eslint | 源码静态检查（仅开发期） |
| `jsdom` | ^30.0.1 | MIT | https://github.com/jsdom/jsdom | `node:test` 测试用 DOM 环境（仅测试期） |

- 传递依赖许可证按各自原声明执行，详见根目录 `package-lock.json` 与 `components/preview/package-lock.json`（含 `saxes` ISC、`xmlchars` MIT、`yauzl` / `pend` / `buffer-crc32` / `base64-js` MIT、`ieee754` BSD-3-Clause 等）。
- `components/search/` 与 `src/cli-hud/` 不引入第三方 pip / npm 运行时包（搜索服务仅用 Python 3 标准库 `sqlite3` FTS5、`http.server` 等）。

### D. 设计、格式与思路参考出处（学习理念与口径，未复制实现代码）

以下来源在设计调研中被明确吸收或借鉴了思想、指标口径或格式契约，均**未复制其代码**。许可证与边界同时标注：

**用量监控、配额配速与上下文阈值**（出处汇总见 [`docs/DESIGN.md`](docs/DESIGN.md) 与 [`docs/KCM-SELF-PLUGIN-RESEARCH.md`](docs/KCM-SELF-PLUGIN-RESEARCH.md)）

| 参考项目 / 文档 | 许可证 | 出处 | 借鉴了什么 / 边界 |
|---|---|---|---|
| `ccusage` | MIT | https://github.com/ccusage/ccusage （原 `ryoppippi/ccusage`） | 学习 5h billing `blocks` 活跃窗口、cache creation 与 cache read 严格分列、模型/项目维度拆分；**不引依赖、不抄 CLI 表格代码** |
| `CodexBar` | MIT | https://github.com/steipete/CodexBar | 学习 "Plan around resets" 主张、配额 burndown 与 even-use 参考线、pace projection（配速预测）与自适应刷新思想 |
| `tokscale` | 核心 MIT；`packages/frontend` **AGPL-3.0** | https://github.com/junhoyeo/tokscale | **仅学习视图划分与指标设计**（概览/模型/小时/会话视图、小时分布与排序筛选）；**红线：`packages/frontend` AGPL 代码零复制**，不引入其 Rust 原生核 |
| `dsh-context` | Apache-2.0 | https://github.com/bowenliang123/dsh-context | 批判参考上下文压力与窗口占用表达；明确**不照搬**其面向 DeepSeek 按量省钱的 `200k/300k` 阈值到 Kimi 订阅场景 |
| `kimi-quota-statusline` | MIT | https://github.com/OrderG-X/kimi-quota-statusline | Kimi Code 官方插件形态与额度展示的公开先例；印证「官方 5h/月百分比只读 `/usages` 接口，不用本地 token 线性折算（防校准漂移误报）」的口径铁律 |
| `claude-hud`（fork `Alpaca233114514/claude-hud`） | 许可以原仓库为准 | https://github.com/Alpaca233114514/claude-hud | CLI HUD **参考紧凑布局**，没有复制实现代码（来源标注见 [`docs/CLI-HUD.md`](docs/CLI-HUD.md)） |

**交接文档、上下文压缩与长程上下文理念**（逐条吸收边界见 [`docs/KCM-SELF-PLUGIN-RESEARCH.md`](docs/KCM-SELF-PLUGIN-RESEARCH.md) 与 [`docs/DESIGN.md`](docs/DESIGN.md) §7）

| 参考项目 / 文章 | 许可证 / 版权性质 | 出处 | 借鉴了什么 / 明确不采用的部分 |
|---|---|---|---|
| Matt Pocock `handoff` skill | MIT | https://github.com/mattpocock/skills/blob/main/skills/productivity/handoff/SKILL.md | 采用时间声明、已有文档只按路径引用不复制防漂移、脱敏、suggested skills；**不采用**写临时文件 |
| `shanemhamilton/handoff-prompt-skill` | MIT | https://github.com/shanemhamilton/handoff-prompt-skill | 采用置信分级（已核实 / 供核对 / 未实时核验）、已定决策防重问、护栏与空节不静默省；**不采用**自动跑命令改写仓库 `HANDOFF.md` |
| `ostikwhy-blip/claude-code-handoff-skill` | MIT | https://github.com/ostikwhy-blip/claude-code-handoff-skill | 采用「失败尝试 / 坑防重蹈」独立小节与裁剪优先级（宁砍散文不砍目标/决策/验证）；**不采用**归档移动旧文件 |
| Block `goose` compaction prompt | Apache-2.0 | https://github.com/block/goose/blob/main/crates/oi-kit-context-management/src/prompts/compaction.md | 采用报错行/数字/路径原样引用不改述、写明选了什么否决了什么、下一步只承接已确认用户指令、剔除临时注入块；**不采用** JSON 输出格式 |
| OpenAI Codex compact 源码与文档 | 代码 **Apache-2.0**；文档版权归 OpenAI | 代码：https://github.com/openai/codex （`codex-rs/core/src/compact.rs`、`compact_token_budget.rs`）；文档：https://developers.openai.com/api/docs/guides/compaction | 参考压缩与前缀缓存关系、多次压缩失真、token 预算窗口等事实口径（本仓库不执行服务端压缩，只生成本地提示与交接稿） |
| `ykdojo/claude-code-tips` `handoff` skill | **All Rights Reserved（非开源）** | https://github.com/ykdojo/claude-code-tips/blob/main/skills/handoff/SKILL.md | **仅记录「成功与失败做法分列」概念**，未复制任何原文文字 |
| Anthropic《Effective Context Engineering for AI Agents》 | 版权文章，仅引述概念 | https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents | 参考 context rot、最小高信号 token 集、just-in-time 轻量指针检索概念 |
| Anthropic《Harness design for long-running application development》 | 版权文章，仅引述概念 | https://www.anthropic.com/engineering/harness-design-long-running-apps | 参考 context anxiety / context resets 及其在后续模型代际（Opus 4.5/4.6）中被官方自我修正的实证——因此本仓库把续命策略做成 `稳健 / 均衡（默认）/ 省 Token` 三档可调而非写死常量 |
| Amp 官方《Handoff (No More Compaction)》与《Context Management》 | 官方博客版权内容，仅理念参考 | https://ampcode.com/news/handoff ；https://ampcode.com/guides/context-management | 参考「聚焦线程 + 结构化交接」理念（交接稿生成不依赖先压缩） |
| Chroma《Context Rot》报告与 Anchored Structured Context Compaction 模式页 | 研究报告 / 模式页，仅概念旁证 | https://www.trychroma.com/research/context-rot ；https://agentic-patterns.com/patterns/anchored-structured-context-compaction/ | 上下文长度增长导致准确率下降、压缩保真边界的旁证 |

> 调研过程中还核对过边界但**明确未采用/未复制代码**的项目（如 `TokenMonitor`（GPL-3.0）、`kimi-code-dashboard`（无许可证，禁止复制）、`claude-code-router` 等）已在 [`docs/KCM-SELF-PLUGIN-RESEARCH.md`](docs/KCM-SELF-PLUGIN-RESEARCH.md) 中如实留档。

### E. 素材、格式契约与角色 IP 出处

| 素材 / 规格 | 出处与许可证 | 说明 |
|---|---|---|
| Rive 蓝球吉祥物 `.riv` 资源（`rive/kimi_avatar_default-srYjF2HV.riv`、`rive/kimi_avatar_web-PnsTWI-X.riv`） | 随上游 `bfjnbvf/kimi-code-monitor` 仓库早期引入（git 历史可追溯至 `0dd3b0a`） | 配合 MIT 的 Rive 运行时渲染；吉祥物 / Kimi 头像相关形象权利归原权利人（Moonshot AI） |
| Codex 宠物图集网格与帧时长契约 | 参考 `openai/codex`（Apache-2.0，`https://github.com/openai/codex`）`codex-rs` 宠物模型规格（见 `src/pet/panel-avatar-sprite.js` 头部注释） | 8 列网格、每格 `192×208`、v1 9 行动作表与每帧毫秒数（含 `idle` 预览表 6 倍降速、一次性动作回基底循环、`prefers-reduced-motion` 静态帧）按官方契约对齐 |
| 第三方宠物画廊来源（用户按需导入） | `awesome-codex-pet`（https://github.com/legeling/awesome-codex-pet ）、`codex-pets.net`（https://codex-pets.net ）、`petdex.dev`（https://petdex.dev ） | 安装器**只解析并下载 `pet.json` 与图集图片，绝不执行远端安装脚本**；仓库本身**不分发**这些画廊的 `.webp` 图集 |
| 用户自行导入的角色形象（例如 Pokémon 皮卡丘等） | 各角色著作权与商标归其原权利人（如 Nintendo / Game Freak / The Pokémon Company） | 仅为用户本地界面展示与个人使用；角色 IP **不随**本仓库 MIT 许可证授权再分发 |

---

## 许可证（License）

- 本仓库代码主体遵循 **MIT License**（原文见根目录 [`LICENSE`](LICENSE)），并完整保留上游版权声明：
  **`Copyright (c) 2026 十叶`**（上游 `https://github.com/bfjnbvf/kimi-code-monitor`）。
- 第三方开源依赖（MIT / Apache-2.0 / ISC / BSD-3-Clause 等）按其各自原许可证条款执行，许可声明以各包内 `LICENSE` 与 lockfile 记录为准。
- **不适用本仓库 MIT 的范围**：引用的第三方官方文档/博客文章原文版权归原出版方（上文仅作概念与事实引述并给出链接）；Kimi 与 Moonshot、Pokémon 等商标及角色形象权利归各自原权利人。不得删除或改写上游版权行。

## 更多文档

- [桌面端安装与卸载](docs/DESKTOP-PATCH.md)
- [组件规范与本地托管](docs/COMPONENTS.md)
- [CLI HUD 说明](docs/CLI-HUD.md)
- [架构说明](docs/ARCHITECTURE.md)
- [设计与调研决策记录](docs/DESIGN.md)
- [自研插件前期调研报告](docs/KCM-SELF-PLUGIN-RESEARCH.md)
- [更新记录](CHANGELOG.md)
