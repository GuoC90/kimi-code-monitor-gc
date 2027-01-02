# KCM 底座自有插件化调研与设计借鉴报告
**—— Token/额度统计设计 · 上下文压缩经济学 · 双环落点 · 全新自研演进路线**

> **历史注记（v4.0.1.14 起）**：本仓库已彻底移除 Chrome/Edge 浏览器扩展端；文中关于扩展弹窗、Web 分享卡片导出、Web 收藏/自动归档的内容仅作历史调研留档，不再实现。现行整页看板契约以 `docs/DESIGN.md` §13 为准。
>
> **文档性质**：独立前瞻调研与设计分析（留存供决策参考）。本轮**不修改任何代码与配置**，也不改动现行设计真源 `docs/DESIGN.md`。
> **调研与数据基准日**：2026-12-25（星数与 push 时间取自该日 GitHub REST API 实时响应；本机数据取自本机实时只读扫描）。
> **底座版本**：本仓库 KCM 本地 fork `4.0.1.8`（上游 `bfjnbvf/kimi-code-monitor` `v4.0.1`，MIT `Copyright (c) 2026 十叶`）。
> **修订记录（2026-12-25 第 2 版）**：按老板复核意见更新第 4 章相关算法契约（其余数据与案例调研不变）：①把「**准备交接文档**」与「**立即带交接去新开会话**」解耦——前者是本地生成、不改上下文、不打断当前会话的可叠加旁路保险动作，新增独立动作枚举 `prepare_handoff`，并支持后续「刷新交接文档」保持新鲜；②**5h 额度高危（`quotaHigh5h`）无论是否临近压缩触发线，都主动推「准备交接文档」**；③回答「5h 高危还有必要压缩吗」——结合官方源码实证（配额耗尽异常 `retryable=false` 直接失败不重试、普通 429 退避仅数秒即放弃，见 4.3.3），**5h 高危推荐位默认不再主动推原地压缩**，原地压缩退回常设手动工具入口（仅当已开加油包/缓存热且用户明确要留在原会话时自取）。仅改动本调研文档，未改任何代码。
> **实施挂接（2026-12-25 起）**：老板指令「更新计划方案，然后开干吧」后，经理解确认「理解正确」、grilling 4 题拍板（L-B / 多个渠道都显示 / 默认档授权分析选 balanced / 撤双环改为输入框提示）与跨模型计划评审 APPROVE，实施契约已落入 **`docs/DESIGN.md` §11** 并进入 TDD 实现；本报告 v2 规则与 §11 一致，落地实施以 DESIGN §11 为准。

---

## 0. 一页结论（先看这里）

### 0.1 老板提出的四件事，直接给答案

| 议题 | 明确结论 | 最硬的证据 / 关键数字 |
|---|---|---|
| **① Token 统计与模型额度借鉴谁** | 不做「20 家 CLI 通用 Token 报表」（`ccusage` 20k★ 已经把含 Kimi 在内的 20+ 源做全了）；做 **Kimi Code 原生的「上下文与额度经济驾驶舱」**。重点吸收 6 家之长：`claude-hud`（插件化分发+两行极简横条+强沙箱）、`CodexBar`（围绕重置规划+外围常驻+按需展开）、`Claude-Code-Usage-Monitor`（数字带 provenance 来源标签+统一快照契约+多账户隔离）、`cc-switch`（Coexist 多账号并存、配额挂渠道卡而非模型输入框）、`ccstatusline`（模块化 widget+版本固定防慢启动）、`ccusage`（四桶分列+离线锁定刊例价+窄屏紧凑）。**坚决不碰** `tokscale` 前端（`AGPL-3.0-only`）和 `CCometixLine` 代码（无许可证）。 | 实时星数：`cc-switch` 163.8k★、`claude-hud` 29.4k★、`CodexBar` 23.9k★、`ccusage` 20.0k★、`ccstatusline` 13.8k★、`Claude-Code-Usage-Monitor` 8.8k★。当前 KCM 把「含缓存重读」总 Token（如 11,385.5M）放主位，新处理量只有 252.9M（相差约 45 倍），视觉严重夸大真实工作量；订阅与按量、渠道与账号的口径需要按 provenance 和显式渠道隔离重构。 |
| **② 压缩提示算法怎么改：压几次新开更划算？** | 你的直觉**方向正确，但边界要划清**——最优解既不是「见压缩就新开」，也不是现在的「比官方早 6% 催你手动 `/compact`」，而是**「主续命建议 + 可叠加交接准备动作」双层模型**：**第 1 次压缩（且未跨任务阶段）→ 让官方兜底或做有具体重点的原地定向压缩最划算**；**已压缩 ≥2 次再次逼近触发线（逼近第 3 次）→ 默认建议「准备交接文档 / 带交接去新开会话」**；**阶段已收口/用户已开新方向且上下文 ≥35% → 建议带交接开新会话**；**5h 额度高危（`quotaHigh5h`：≥80% 或配速预计提前耗尽）无论是否临近压缩触发线，都主动推「准备交接文档」**（本地生成、0 模型调用、**不自动新开、不中断当前会话**，先备好保险再决定继续干、换渠道还是等重置）；**5h 高危推荐位默认不再主动推原地压缩**（官方源码证实配额耗尽时压缩 `retryable=false` 直接失败不重试，强压极易撞墙；原地压缩退回常设手动工具入口，见 4.3.3 与 4.5）。 | ①纯 auto 全组中位（n=15/7/5）`tokensAfter` 为 41,587→45,460→47,791（严格单调上升），`keptUsers` 为 5→10→16；**干净同会话配对**（两次压缩间有新模型请求 `cycTurns>0`）第 1→2 次（n=8）`after` 40,429→44,779.5（**8/8=100% 上升**）、保留用户原话 4.5→11 条，第 2→3 次（n=5）44,099→47,791（**5/5=100% 上升**）、原话 10→16 条；压缩后第一次 `measured` 全组中位 35.6k→38.9k→**50.3k**（n=11/7/5；纯 auto 全组为 36.1k→39.1k→50.3k；新会话初始全组中位仅 32.8k）。另有 1 对零新工作重复手动压缩（40.9k 压完反变 41.2k）单独列为负收益个案。②冷缓存压缩单次平均重读 **79.5 万未缓存 token**、等值刊例中位 **$1.67**，热缓存压缩只要 **$0.24**（差约 7 倍）；而新开+3k 交接首轮全冷启动只要 ~3.6 万 token（**$0.07**，差 **约 23 倍**）。③本机 12/31（38.7%）压缩是冷缓存压缩，贡献全部压缩刊例成本的 **77.9%**。 |
| **③ 输入框的两环放输入框还是左侧栏** | **主展示移到左侧栏固定资源区（首选整合左下角现有 KCM 固定卡位，不挤压会话列表上方），输入框工具栏平时对额度零常驻注入、只留官方上下文环**；输入框仅在 5h 高危时保留一枚「文字型小额胶囊/按需提示行」（如 `5h 剩 12%`，点击进用量看板而非上下文弹窗），兼顾就近提醒。 | ①官方上下文环是**不带字的裸圆环**，左边放两个同款圆环形成「三个圈并排」，格式塔相似性导致第一眼分不清哪个是上下文；②圆环现在是**没有绑任何 click 事件的 `<div>`**（不可点、不可键盘聚焦），样式却长得像可点的官方按钮；③**压缩预警时双环被药丸互斥替换掉**——最需要看「5h 还剩多少、烧不烧得起压缩」的那一刻额度消失了；④双环按 `modelAlias` **模糊子串匹配渠道**（本机同时有 `Kimi For Coding` 和 `Kimi For Coding2`，子串重叠），切模型时环上的百分比静默换源跳变；⑤左栏默认宽 270px（220–480px）足够放带倒计时和配速刻度的双层横条，信息密度远高于 16px 圆环。 |
| **④ 完全以 KCM 为底座改成自己的自研插件** | **法律上**：MIT 允许你改名、深度重构、闭源/私有分发和商业化，但必须保留 `Copyright (c) 2026 十叶` 与 MIT 许可全文（放在 `LICENSE`/`NOTICE`/「关于与开源许可」页）；注意**代码 MIT 不覆盖美术资产 IP**——截图里皮卡丘等第三方角色图集对外分发有版权风险，自研品牌默认换原创吉祥物；Rive 运行时、`.riv` 与 preview 依赖（`docxodus`/`word-extractor`/`xlsx`）许可证逐项核对留档。**产品上**：主战场桌面客户端，主推荐 **「官方 `kimi.plugin.json` 托管注册（设置→插件可见可启停）+ 单一轻量 DOM 增强 loader」**，把 KCM 最值钱的增量账本、官方接口读取、计价配速抽成纯逻辑核复用，UI、注入安装与更新链自研重做，摆脱「客户端一升级就掉、补丁链和官方开关两张皮」的包袱。 | 官方 `kimi.plugin.json` 支持 `skills`/`agents`/`commands`/`hooks`/`mcpServers`/`systemPrompt`，hooks 写在 manifest 里**随官方插件开关自动启停**（官方文档实锤）；且官方 Hooks 有 **`PreCompact`（matcher `manual`/`auto`）和 `PostCompact` 和 `SessionHeartbeat`（60 秒心跳）**，天然能做压缩计数与冷却联动而无需改全局 `config.toml` 或往模型上下文灌字。 |

### 0.2 本轮调研挖出的 5 个「不看源码/数据绝对想不到」的硬事实

1. **现在 KCM 的「压缩提醒」基本没起作用，甚至藏着「压两次」的反效果**：
   - 本机 31 次主会话压缩里，**27 次是官方自动触发（auto），4 次手动，带自定义保留重点（instruction）的比例是 0/31（0%）**——KCM 药丸预填的那句固定套话并没有真正变成用户的压缩策略。
   - 更危险的是官方规则（`sessions.html`）：**「如果请求后已发生自动压缩，不带 instruction 的 `/compact` 会被跳过，带 instruction 的仍会执行。」** KCM 预填的字符串是 `/compact 保留当前任务目标……重点保留：`（尾部带文字，官方判定为**有 instruction**）——如果你在官方刚自动压完、上下文已经降到约 4 万时点这个药丸发送，它会**对这 4 万 token 再压一次**！
2. **「反复压缩带入更多上下文」在官方源码里有两个精确的作用机制，不只是感觉**：
   - **机制 A（用户原话跨代累积）**：`compactionRetention.ts` 把保留下的用户消息**原对象（`origin.kind='user'`）**留在上下文里；下一次压缩 `collectCompactableUserMessages` 又把这些旧保留消息和新用户消息**一起重新收集**，按 20k token 预算（首条 + 前 2k + 尾 18k）挑选——只要没超过 20k 截断线，**你历史上说过的用户要求会一代代永远钉在头上，并叠加新周期的用户消息**。这就是实测**全组中位数** `keptUsers` 从 6 → 12 → 16 条逐代抬升、且干净同会话配对中 8/8 会话保留条数增加的原因（详见 4.3 表 B-1/B-3 分口径数据）。
   - **机制 B（摘要的摘要 + 高召回长文提示）**：`fullCompactionService.ts` 送给摘要模型的 `prefixToSummarize` **包含上一轮压缩生成的摘要消息（`origin.kind='compaction_summary'`），源码没有任何剔除逻辑**；而官方 `compaction-instruction.md` 要求保留精确命令、精确返回值、错误行、完整后续计划（追求高召回），且**没有长度预算和「删掉已解决事项」的规则** → 模型每次都在旧摘要上再写一份更全的总结。实测第 2 次摘要字符中位比第 1 次**多 23%**（5,604 → 6,889 字符），`summaryOutputTokens` 中位 4,618 → 5,497。
   - （对比：OpenCode 官方源码注释里记录了他们自己踩过的同一个坑——旧版 `preserve-first` 更新提示让 `Additional Context` 段「grew on every update」，后来被迫加固定 7 段模板、限制文件最多 15 个、删掉已答问题，并对旧格式摘要**强制做一次降详细度重写**。）
3. **`cacheWarmth` 在现行 KCM 提醒算法里是个「算了不用」的摆设**：
   - `reminder.js:163-168` 计算了 `cacheWarmth`（warm/edge/cool），但决定压缩等级 `level`/`kind` 的代码在 `144-161` 行早已执行完，`cacheWarmth` 只被塞进返回值，**没有任何提醒分支消费它**，`session-widgets.js` 也没有针对缓存冷暖改变建议。于是「缓存还热着要不要趁现在压」和「缓存已冷、硬压要重读 80 万 token」在现有算法里待遇完全一样。
4. **工具栏双环在「最需要额度的时刻」和「用户想点它的时候」都是失灵的**：
   - `session-widgets.js` 的 `addEventListener` 一共只绑了 7 处（`openDash` 打开看板 1 处、`document` 级 `keydown`/`pointerdown` 关弹层 2 处、压缩药丸 `pillEl` 1 处、下方「填入 /compact」「余量」「查看配速」3 个按钮各 1 处），**`ringsWrapEl` 和两个圆环 item 一个监听器都没有**（`makeQuotaRingItem` 用的是 `<div>` 而非 `<button>`）。官方圆环就在右边能点开详情，你做的两个环点不动，用户预期直接落空。
   - 预警时 `isCompact=true` 直接把 `toolbarSlotEl` 内容替换为 `pillEl`（`session-widgets.js:438-455`），双环消失。
5. **OpenAI Codex 官方已经把「不做模型摘要、直接重置新窗口」写进了代码主路径**：
   - `codex-rs/core/src/compact_token_budget.rs` 原文注释：**"Token-budget compaction skips model/server summarization and installs a fresh context window instead."**（跳过模型/服务端摘要，直接安装全新上下文窗口），且 `tasks/compact.rs` 注明 **"this reset never sends a model request"**（这个重置不发模型请求），保留的是结构化 `WorldState` 与保留消息。它和 Amp 官方「砍掉 compaction 改做 Handoff」、Anthropic Harness 早期的「Context reset + structured handoff artifact」指向同一个方向：**当交接载体足够结构化、且磁盘历史可按指针回查时，干净重置优于层层叠摘要。**

---

## 1. 调研范围、方法与证据分级

### 1.1 证据标签（全文通用）
- **`[官方源码]`**：Kimi Code 官方开源仓 `MoonshotAI/kimi-code`（MIT，8,483★）与本地安装二进制 `~/.kimi-code/bin/kimi` 中内嵌的未混淆模块（模块路径注释如 `../../packages/agent-core-v2/src/...`），以及桌面客户端 `desktop-dist` 资源文件。关键源码同时核对了 GitHub raw URL 可公开访问（HTTP 200）。
- **`[官方文档]`**：`kimi.com/code/docs` 与 `platform.kimi.ai/docs` 官方页面（本轮用 FetchURL 实抓正文，不凭记忆）。
- **`[本机实测]`**：对 `~/.kimi-code/sessions/<工作区>/<会话>/agents/main/wire.jsonl`（共 **123 个主会话文件**，全部 wire 含子代理共 583 个）做只读流式扫描，约 1.3–1.6 秒扫完，零写盘、不读取/输出用户对话正文（只统计 token 字段、时间戳、字符长度与计数）。压缩前后的配对严格在同一文件内按**事件行号区间**切分，杜绝跨会话串数据。
- **`[外部源码/官方博客]`**：通过 GitHub API/raw 实读 `opencode`、`codex`、`gemini-cli`、`cline` 源码文件，以及 Amp、Anthropic、OpenAI、OpenClaw 模式库官方页面。
- **`[模型推算]`**：基于官方刊例价与明确假设做的等值成本测算（公式与单价全部公开写明，不把推算冒充实扣账单）。

### 1.2 样本与口径边界（诚实声明，防误读）
- **本机压缩样本规模**：123 个主会话中，106 个（86.2%）从未发生过压缩；17 个（13.8%）发生过至少一次压缩，合计 **31 次主会话压缩事件**（另有子代理 wire 中 3 次压缩，未混入主会话统计）。按第 1/2/3 次分组，样本量分别为 **n=17 / 9 / 5**。
- 因此：「第 1→2→3 次压缩后基线单调上升」有**同会话严格配对**（9 个会话全部上升、5 个会话全部上升）与**官方源码因果**双重支撑，方向可信；但「52.9% 的压缩会话会压到第 2 次以上」「冷缓存占比 38.7%」是你**个人这台机器、这段时间工作习惯**下的比例，不外推为全体 Kimi 用户的普遍比例。第 3 组 n=5 的中位数波动较大（例如摘要字符中位回落到 3,601 是单个小摘要拉动中位的样本波动），正文会同时给出 P25/P75 或分布而不只挑顺眼的数。
- **订阅额度口径红线**：Kimi 官方文档公开的是「5 小时滚动速率窗口 + 月总额度（周限额已取消）」，**没有公开订阅内 token 折算额度的精确权重公式**（且官方明确 K3.2 Flash 的 token 配额是 K3.1 Pro 等模型的数倍）。因此本报告**绝不写「压缩一次扣 X% 5h 额度」这种编造的数字**；所有涉及美元/人民币的数字均标明是**按开放平台 K3.1 Pro 刊例价折算的「等值成本标尺」**，用于横向比较方案优劣，不等于订阅内实际账单。
- **许可证核实纪律**：Stars 高不代表能抄代码。本轮对 `tokscale`（根 MIT，但 `packages/frontend/package.json` 明文 `"license": "AGPL-3.0-only"`）、`CCometixLine`（无 LICENSE 文件）和 `langfuse`/`litellm`（MIT 核心 + 商业子目录导致 GitHub 显示 `NOASSERTION`）逐一核查了许可证原文，结论严格区分「可学习思想」与「禁止复制代码」。

---

## 2. 以 KCM 为底座：哪些资产是真金，哪些是要拆的脚手架

要「完全以 KCM 为底座改成自己的插件」，第一步是看清 KCM 现在不是一个插件，而是**六个运行面拼在一起的套件**：

| 运行面 | 代码与安装方式 | 对「自研桌面插件」的价值判断 |
|---|---|---|
| **桌面补丁面板** | `src/panel-app/` + `dist-patch/kcm/`，安装器写 `desktop-dist` 外部资源与 `index.html` `<script>` 标签（不改 `app.asar`），带自动重部署 watcher 与锁 | **核心运行面，但安装形态建议升级**。UI 渲染、`bridge.js` 事件总线、`direct.js` kap 直连可复用思路；`index.html` 补丁标签与自动重装 watcher 是脆弱根源，长期应收敛到官方托管 loader |
| **用量与额度中心（v4.0.1.3–4.0.1.8 新增）** | `src/usage-center/`（约 20 个纯 ESM 模块，无新增 npm 依赖） | **全仓库最值钱的自研底座资产**。增量账本、官方上下文摘要读取、整数计价、配速、原生 CSS 变量视觉契约都已在真机验证 |
| **Web 浏览器扩展（MV3）** | `manifest.json` + `src/background*` + `src/content/` + `src/popup/`，注入 `kimi web`（默认 58627 端口） | 与桌面共用 `src/content/render.js` 等逻辑，但宿主环境、授权与存储不同。按你拍板的「桌面客户端为主」，自研首期**不必同步维护 MV3 扩展**，避免双线回归拖累 |
| **CLI HUD** | `src/cli-hud/`，走官方 `tui.toml` `[status_line].command` | 独立的终端副产品，成本低、不碰 DOM。若你用 TUI 多，可作为自研插件的一个可选衍生命令；不用就不带进首发 |
| **管理技能与组件托管** | `skill/`（`SKILL.md`、`kcmctl.mjs`、`doctor.mjs`、`fork-managed.json`）管理 `panel`/`pet`/`preview`/`search` 的下载与版本 | 与上游 `bfjnbvf` 仓库 release URL、版本线强绑定。**自研品牌化必须切掉上游 `fork-managed` 与上游 release 依赖**，改为自有版本与自有发布源；安装器里「官方安装通道 + doctor 自检 + 失败回滚」的思路值得保留 |
| **按需增强组件（pet / preview / search）** | `components/pet`、`components/preview`（TS + `docxodus`/`word-extractor`/`xlsx`）、`components/search`（Python SQLite FTS5） | 与「Token/额度/上下文经济」核心定位无关，首发自研插件**建议不捆绑**（要保留文件预览或全文搜索就作为独立官方插件各管各的，降低你插件的审核与维护面） |

### 2.1 `usage-center` 里可以直接继承的四大核心资产
1. **字节游标增量账本（`wire-ledger.js` + `kap-source.js` + `controller.js`）**
   - 通过 kap 接口 HTTP `206 Range` 按文件字节偏移增量读取 `wire.jsonl`，文件 `stat` 大小未变直接跳过、只读增长尾部；本机实测 572 个 wire 文件枚举+`stat` 约 **7ms**（目录枚举 5.34ms + 572 次 stat 1.85ms），未变文件零字节读取，热扫描秒级内完成。
   - 已实证正确的账本铁律（这些坑别的项目还在踩）：
     - 主代理只写 `agents/main/wire.jsonl`，每个子代理写自己的 `agents/<agentId>/wire.jsonl`，**枚举所有 `agents/*/wire.jsonl` 累加天然等于「主代理+子代理」总量且不重复**（历史预研对全量文件 `(agentId, time, model, 四桶, scope)` 签名验证跨文件重复 0 次）。
     - 必须以 `usage.record` 为准，**不能用 `step.end.usage`**——实测 32,708 个带 usage 的 `step.end` 里，唯一不一致的是 `finishReason: "interrupted"`（用户打断）时 `step.end.usage` 被清零，而 `usage.record` 如实记录了真实消耗。
     - `usageScope` 三种口径已实测分清：`turn`（对话轮内工具循环模型调用）/ `session`（压缩 LLM 调用）/ `prediction`（回合后后台预测/预填）。本轮 31 次压缩与 31 条 `usageScope=session` 记录**严格 1:1 配对**再次验证。
     - `token_counting.rebased` 是重估值（`measured:false`）不能当实测写入；`llm.request.maxTokens` 是最大输出上限而不是上下文窗口大小；上下文窗口取 `max_context_size` 或官方 `context/summary` 的 `tokens.max`。
2. **同源上下文接口读取（`kap-source.js` 的 `readContextSummary`）**：`GET /api/v1/sessions/:id/context/summary?agent_id=main` 返回官方同精度整数 `tokens.used`/`tokens.max` 和按角色分组的 `groups[{role,tokens,count}]`（系统提示词、工具定义、用户消息、压缩摘要、系统提醒、模型回复、工具结果、技能），比从 wire 里猜估算值准得多。安全白名单已限定只提取 `loop_control` 的 `compaction_trigger_ratio`、`reserved_context_size` 两个数值键，不碰 token/密钥字段。
3. **计价与配速纯函数（`pricing.js` + `quota-pace.js`）**：整数纳元计价（避免浮点累加误差）、缓存节省金额 `cacheSavedNano`（缓存读按命中/未命中价差折算）、峰谷成本拆分（DeepSeek 高峰 2 倍价）、5h 与月窗口双层配速（近 2h 样本取连续非下降后缀斜率、跨度 <10 分钟不硬算斜率、防窗口重置 pct 跌落污染）。
4. **原生视觉 Token 契约（DESIGN §10.13 已真机定稿）**：字体统一 `var(--font-ui)`，字号一律用宿主 `var(--text-xs/sm/base/lg)` 变量（随用户 `--ui-shift` 字号设置自动缩放，**不写死 px 字号**），卡底 `var(--color-surface)`、浮层 `var(--color-surface-raised)`、强调 `var(--color-accent)`、警示配套 `--color-warning` / `--color-warning-soft` / `--color-warning-bd`。这套契约在真机截图里效果干净，自研 UI 应直接沿用。

### 2.2 转为自研时必须修掉的现状问题（信息架构与账本债）
1. **主指标被「缓存重读」灌水（观感虚高约 45 倍）**：DESIGN §10.13 真机截图显示看板全历史指标带主数字为 `历史累计 Token 11,385.5M`（副标 `含缓存重读 · 新处理 252.9M`）。>95% 的体量是 KV cache 前缀反复重读的计数（ agent 每一轮工具循环都把整段历史重读一遍），并不是模型实际新读/新写了 113 亿字内容。把它放最大字号主位，对「我消耗了多少、钱/额度花在哪」有强误导。
   - **注（尊重老板既定拍板）**：左下今日卡主数字用「含缓存重读总 Token」、全历史指标带主数字用「四桶总和」都是你此前在 grilling 中**亲自拍板选定**的。自研新品定位是你的品牌，建议重新给你一个更清晰的默认方案对比，但**不擅自把你历史拍板当成错误一笔抹掉**：具体建议是把主数字与副标的层级做「可切换口径按钮 `[新处理 | 含重读]`」，并在副标用同等可读的字号常驻 `新处理 252.9M · 缓存重读占比 97.8%`，让用户不用点开 tooltip 就能看到真实新处理量。
2. **账本丢掉了「压缩次数与压缩历史」**：`wire-ledger.js:514-521` 处理 `context.apply_compaction` 时只覆盖保存 `compactionTokensAfter`、`compactionAt`、`compactionTokensBefore` 三个单值（第二次压缩直接覆盖第一次！）。官方事件里明明还带了 `summaryOutputTokens`、`keptUserMessageCount`、`keptHeadUserMessageCount`、`appendedInjectionCount`、`droppedCount`、`retentionStrategy`、`wireLines`、`source`（在相邻 `full_compaction.begin` 上），账本全扔了。**没有压缩次数和代际数据，任何「压几次该不该新开」的算法都是无米之炊。**
3. **同一份上下文信息有 3 个入口、同一份额度信息有 4 处展示，职责重叠**：
   - 上下文信息出现在：输入框官方裸圆环 `ctx-trigger`、右侧官方检查器 `上下文` 卡（含构成条、`压缩上下文` 按钮）、KCM 回退上下文弹层。右栏官方卡已经做得很好，KCM 不需要再造第四个上下文构成弹层去抢戏。
   - 额度/消耗信息出现在：输入框双环、左栏「模型与用量」入口打开的整页看板、左下「今日概览」卡、（切模型时的）DS 余额徽章。缺乏统一的「哪一层看什么」分工。

---

## 3. 议题一：Token 统计与模型额度——高星优秀案例设计与吸收清单

### 3.1 重点案例设计拆解（星数为 2026-12-25 抓取时刻 GitHub API 快照，星数随时间小幅波动属正常）

#### A. `claude-hud` —— 29,439★ · MIT（`jarrodwatts/claude-hud`）
- **定位**：Claude Code 官方插件市场直接安装的 HUD 插件，显示在输入框下方常驻两行（通过 `/hud` 命令把官方 status line 指向它）。
- **最值得学的设计**：
  1. **默认只有两行、横条而非圆环**：
     ```
     [Opus] │ my-project git:(main*)
     Context █████░░░░░ 45% │ Usage ██░░░░░░░░ 25% (resets in 1h 30m)
     ```
     第 1 行放身份与环境（模型、渠道标签如 Bedrock/Vertex、项目、git 分支），第 2 行放两个最核心指标（上下文占用 + 订阅额度），**每一个都带名称文字、横向进度条、百分比和重置倒计时**——扫一眼 1 秒读懂，绝不会把上下文和额度混为一谈。工具调用（`◐ Edit: auth.ts | ✓ Read ×3`）、运行中的子代理、TODO 进度都是**按需开启的可选行**，默认不堆出来。
  2. **安全沙箱做到极致（对你做「自己的插件」极具参考价值）**：HUD 逻辑跑在锁死的 Node 进程里，用 **Node Permission Model（权限模型）**禁止起子进程、禁止读凭据、禁止往数据目录以外写文件，再加 **import fence（导入栅栏）**屏蔽 `node:http`/`net` 等网络模块和危险全局函数；必需的 `git`/`jj` 查询交给一个很小的独立执行器。支持 `CLAUDE_HUD_DISABLE=1` 单次启动禁用。
  3. **配置体验对话化且可逆**：用户敲 `/hud` 直接说「把工具活动显示出来」「用紧凑布局」「帮我看看为什么空白」，它给出预览、用户批准后落盘，且支持 **undo 上一次修改**、回放上一次真实渲染解释原因、生成**脱敏后的 bug 报告**（发出去前全文给用户看）。
- **吸收边界**：Kimi Code 的 TUI status line 走 `status_line.command`（宿主每秒重跑一次脚本），桌面 DOM 面板不走 status line；因此我们**学习它的「两行信息分层 + 可选行按需展开 + 沙箱最小权限 + 可逆预览式配置 + 一键禁用」理念**，代码全部自研。它的配置安全设计也提醒我们：自研 loader 解析 wire 时只做只读、不执行 wire 里出现的任何命令字符串、不把未转义文本拼进 `innerHTML`（现有 KCM `render.js` 有 `escapeHtml` 和 `textContent` 惯例，继续保持 `textContent` 优先）。

#### B. `steipete/CodexBar` —— 23,886★ · MIT
- **定位**：macOS 菜单栏常驻的 AI 编程额度工具（还支持 Linux 桌面/托盘），slogan 核心主张 **"Plan around resets"（围绕重置做规划）**。
- **最值得学的设计**：
  1. **外围常驻、扫一眼即得、点击才出详情**：额度放在系统菜单栏这个**全局外围 chrome**，而不是塞进每个会话的输入框。菜单栏图标本身做成动态用量条图标（一格画用量的小图标），下拉菜单里才放完整窗口与重置时间、账户余额、消费记录。
  2. **围绕重置规划**：不只告诉你「已用 53%」，而是告诉你距离下次重置还有多久、按这个烧法能不能撑到重置，以及「窗口快重置了还剩很多没用 → 适合现在开长任务」。
  3. **多 provider 合并与渠道切换**：支持每个 provider 一个菜单栏图标，也支持 **Merge Icons** 合并成一个图标加 provider 切换器——对多账号/多渠道用户既不全糊在一起，也不把屏幕占满。
  4. **状态叠加与自适应刷新**：上游服务故障时叠 incident 徽章提醒（避免把官方服务异常误判成自己没额度）；有活动才积极刷新，空闲退避；隐私上复用已有 OAuth/会话而不存密码。
- **吸收边界**：不引入独立的 Swift/Qt 常驻 App，也不自己起后台轮询守护进程。学它的「**额度是账号级资源、放在全局外围常驻位置；配速围绕重置规划；多账号合并但可切**」三条原则，正好用于支撑双环迁往左栏的论证。

#### C. `ccusage` —— 20,037★ · MIT（`ccusage/ccusage`）
- **定位**：跨 20+ AI 编程工具（已含 Claude Code、Codex、OpenCode、Amp、Kimi、Qwen、Gemini CLI、DeepSeek Harness 等）的终端 Token 与成本报表。
- **最值得学的设计**：
  - **四桶严格分列**：cache creation（缓存写入）与 cache read（缓存读取）分开统计展示，不揉成一个笼统「输入」。
  - **多维度正交拆解**：按日/月/会话/`5h blocks`（5 小时计费活跃块与实时监控）/`--breakdown` 单模型成本拆分/`--instances` 按项目拆分；`--json` 统一结构化导出供外部程序消费。
  - **定价可信与离线可复现**：内置价格数据可 `--offline` 离线运行（锁定 LiteLLM 价格快照版本），支持在 `ccusage.json` 里按原始模型名**覆盖自定义单价**（遇到官方改价、第三方中转加价或新模型未收录时不用等发版）；支持 `--no-cost` 隐藏金额列（对用订阅、不想看虚高美元数字的人非常贴心）。
  - **窄屏自适应**：终端宽度 <100 字符自动切换紧凑表格保留关键列，`--compact` 专为截图分享优化。
- **警示点（反面也要学）**：官方发行版默认每个 UTC 日最多发一次遥测 ping（版本、OS、CPU 架构、首个子命令、随机安装 ID；可用 `DO_NOT_TRACK=1` 关闭）。**你的自研插件应该坚持「默认零遥测、代码可审计、所有数据只在本机」**——这既是 KCM README 已有的好承诺，也是你和同类工具竞争时值得写进 README 第一条的信任卖点。
- **战略启示**：`ccusage` 已经把「广度（支持多少 CLI）」卷到头了，而且已经支持 Kimi。你的自研插件**千万不要去拼支持多少种 CLI**，而要拼它永远做不深的 **Kimi 原生纵深**：官方 `/usages` 窗口、Kimi 托管缓存保温曲线、`context/summary` 分组构成、压缩代际经济学、交接草稿闭环。

#### D. `farion1231/cc-switch` —— 163,767★ · MIT
- **定位**：超 star 的跨平台桌面 All-in-One 助手（管 Claude Code / Codex / Gemini / Kimi Code / DeepSeek Harness 等十几个工具的 provider 切换、MCP/Skills 管理、会话与用量统计）。Kimi Code 在其矩阵里属于 **Coexist（多 provider 并存）** 模式。
- **最值得学的设计**：
  1. **Coexist（并存）而非 Switch（二选一）心智**：对 Kimi Code 这类允许配置文件里同时存在多个 provider 的工具，它的界面按「并存列表」呈现多个渠道卡片，而不是「全局只能选一个渠道」。这正好对上你本机同时配置 `kimi-code`、`Kimi For Coding`、`Kimi For Coding2` 的真实情况。
  2. **配额和余额挂在「渠道/provider 卡片与系统托盘」上**（其 README 原文："remaining subscription quota and account balances show right on provider cards and in the tray"）——**额度归属账户/渠道，而不是归属某个模型或某次输入**。这跟本报告第 5 章给双环的建议完全一致。
  3. **改动可预览、有备份、最小侵入**：切换 provider 时只替换 endpoint/key/model 等连接字段，保留用户自己加的 hooks/MCP/插件/注释；编辑器直接展示改动后的配置预览，首次改写前自动备份；「Projects」功能可以把整套 provider + MCP + Skills 配置存成项目快照一键切换（并显示未保存修改离开警告）。
  4. **Usage dashboard 无需劫持流量也能统计**：不开本地路由代理，直接扫各工具本地会话日志统计请求、token、缓存、热力图与请求日志（避免为了统计把全部 API 流量经手第三方代理的隐私与安全顾虑）。

#### E. `Claude-Code-Usage-Monitor` —— 8,839★ · MIT（`Maciek-roboblog/Claude-Code-Usage-Monitor`）
- **定位**：从早期烧 token 实时预测工具演进为 v4「Usage Ops Companion（用量运维伴侣）」。
- **最值得学的设计（v4 的信任层设计，强烈建议吸收进自研数据层）**：
  1. **Provenance（数据出处）标签**：界面上和导出数据里的每个数字都区分 `official`（官方接口/状态快照）、`local_estimate`（本地日志推算）、`experimental`（实验算法）、`unknown` 四种置信度。**官方快照过期/取不到时，降级显示本地估算但必须明确打上「估算」标签，绝不把估算伪装成官方余额。**
  2. **统一版本化快照契约（Versioned Snapshot Contract）**：`--once`、`--compact`、`--write-state` 全部走同一个版本化 snapshot 构建器，GUI、托盘、外部状态栏都消费这份契约，保证不同界面看到的数字一致。
  3. **多账户/多目录隔离**：`--data-paths` / `CLAUDE_CONFIG_DIR` 支持多来源扫描但**不把不相关账户合并进同一个 5 小时窗口**（合并账户算 5h 窗口会算出根本不存在的额度消耗）。
  4. **本地长期用量仓库**：本地持久化历史仓库让统计数据在 CLI 默认 30 天日志清理后仍然留存（KCM 的 IndexedDB 增量账本也是这个思路，自研可保留并加可导出 JSON/CSV）。
  5. **预测保护（limit-hit freeze）**：一旦触限（撞上限额墙），立刻冻结「按原速率还能跑多久」的外推预测，防止模型在已经 0% 额度时还外推出虚假的未来曲线。自定义计划还会分析近 8 天（192 小时）真实用量自动拟合个人限额，而不是只让用户手填静态上限。

#### F. `sirmalloc/ccstatusline` —— 13,837★ · MIT 与 `junhoyeo/tokscale` —— 6,089★（根 MIT / 前端 AGPL）
- **`ccstatusline` 可借鉴点**：
  - 把状态信息拆成独立 **widget**，支持多行排列、拖拽增删排序、每个 widget 独立配色、自定义分隔符与宽度策略、TUI 里**实时预览**配置效果；导出 JSON 配置后，导入前提供预览再决定「替换还是合并」，不会一键覆盖用户调好的布局。
  - **固定版本安装的性能账（实测数据）**：作者实测在 Windows 热缓存下，`bunx -y ccstatusline@latest` 每次重绘中位耗时 **633ms**，而固定版本 `@2.2.27` 只要 **202ms**（每次渲染白等 430ms 去解析 `@latest`！），npm `npx ccstatusline@latest` 更高达 1082ms——所以它主推「**全局固定安装（pinned global install）**」，把状态栏命令写成直接调用本地已安装的确定版本。
  - **对自研插件的直接启示**：① loader 脚本引用带内容哈希或固定版本参数（KCM 现在的 `loader.js?v=<hash>` 就是这个原理，保持）；② 安装/升级走原子替换已构建好的本地 bundle，绝不在每次页面加载时去网络拉最新代码或动态装依赖；③ 布局自定义用「配置备份 + 导入前 diff 预览 + 一键恢复默认」三件套。
- **`tokscale` 可借鉴点（仅限思想与指标分类）**：
  - 10 个正交视图（Overview / Models / Daily / Hourly / Sessions / Projects / Stats 等）把「模型维度」「时间维度（日/小时）」「会话维度」「项目维度」「概览指标」彻底解耦；小时分布能揭示用户的「深夜烧 token 高峰」；跨源去重意识强（例如 Codex rollout 的多个归档副本只算一次）。
  - **许可证红线（已读原文核实）**：仓库根 `LICENSE` 是 MIT，但 `packages/frontend/package.json` 明确写 **`"license": "AGPL-3.0-only"`**（README 徽章也写明 `MIT + AGPL-3.0`）。**自研插件绝不打开、不复制、不改写它 `packages/frontend` 的任何代码与 SVG/图表结构表达**，只看高层指标维度清单后自己用原生 SVG/DOM 画。
  - 另注意 `RooCodeInc/Roo-Code`（24,215★）虽常被引用，但 API 显示已于 **2026-05-15 归档（archived=true）**，引用其设计时只作历史参考，不作为活跃维护样板。

#### G. Kimi 生态内直接相关项目（小而关键）：`OrderG-X/kimi-quota-statusline`（7★ MIT）与 `CCometixLine`（3,594★ 无许可）
- **`kimi-quota-statusline`（Kimi 官方插件形态的直接先例，已核实源码级 README 说明）**：
  - **它怎么装**：直接在 Kimi Code 里跑 `/plugins install https://github.com/OrderG-X/kimi-quota-statusline` 装成官方插件，再运行斜杠命令 `/kimi-quota-statusline:install` 自动备份 `tui.toml`、写入 `[status_line].command` 并跑 `kimi doctor` 校验——**证明了「官方 `kimi.plugin.json` 托管 + 插件 commands 完成宿主侧配置」这条路线在 Kimi Code 上完全真实可行**（虽然它接管的是 TUI 状态栏而非桌面 DOM）。
  - **数据口径纪律（正面）**：额度直连官方 `GET https://api.kimi.com/coding/v1/usages`（与 `/usage` 命令同源，读 `limit_5h`/`limit_month_total` 的 `used_ratio` 和 `reset_time`）；官方数据超 10 分钟没更新就**压暗并加 `~` 过期标记**；按 K3 官方价估算金额时明确标注「等值估算，套餐内实际不扣费」；性能预算苛刻（单次运行 <50ms，300ms 预算内，靠 mtime 缓存 + 尾部扫描）。
  - **一条血泪教训（极其重要，直接救你的自研项目一次）**：该插件作者在 v1.1.2 **删掉了「用本地 token 数折算官方额度百分比」的功能**，README 原话解释原因：**「与官方窗口非线性，校准漂移曾致误显」（it is not linear with the official window and its calibration drifted, causing misleading readings）**。这从第三方实战侧印证了我们的铁律：**官方额度百分比永远只读官方 `/usages` 接口，本地 token 账本只做结构与金额等值分析，绝不用来推算 5h/月官方 %。**
  - **两个反面教材（我们不要学）**：
    1. 它写了一个「额度提醒 hook」：每条用户消息把实时额度用 `additionalContext` **静默注入模型上下文**，让模型在回复末尾亮出 ⏱ 提醒。为了提醒「省额度」，每轮对话都往上下文里塞一段变化文字——**既消耗输入 token，又可能因为插在固定位置之外而干扰前缀复用，还污染模型注意力**。自研插件**坚决不把额度提醒注入模型上下文**，只在本地 UI 层展示给人看。
    2. 它的额度条标签仍写 `5h / 7d / mo`（虽然代码兼容读取 `limit_7d` 与旧 `limits[]`，并注明按接口返回显示），而官方 Membership 文档已明确「**周额度已取消（legacy 和 new 均取消）**」。自研 UI 默认只展示接口真实返回的有效窗口（当前为 `5h` 与 `月总额`），旧字段仅做隐藏兼容解析，不把「7d/周额度」字样摆回界面误导用户。
- **`CCometixLine`（3,594★，GitHub `license: None`）**：根目录 15 个文件中**没有任何 LICENSE 文件**。没有许可证就意味着默认保留所有权利（All Rights Reserved），**不能复制、改写或 vendor 它的 Rust 代码**。这是本轮专门核实出来的合规典型，列出来提醒自研时「网上公开代码 ≠ 可以随便抄」。

### 3.2 横向提炼：值得吸收进自研插件的 10 条核心设计原则

| # | 设计原则 | 借鉴来源 | 在你的自研插件里具体怎么落 |
|---|---|---|---|
| 1 | **官方额度只信官方，本地账本只做结构分析，所有数字带 provenance 标签** | Claude-Usage-Monitor 信任层 + `kimi-quota-statusline` 失败教训 + CodexBar | 5h/月百分比与 `reset_time` 只读 `/usages` 接口；数据超 10 分钟未更新显示 `~` 压暗并附上次更新时间；明细数字标 `官方` 或 `本地账本` 或 `按刊例估算` 小标签。token 永远不反推官方 % |
| 2 | **围绕重置配速规划，而不只看已用 %** | CodexBar（Plan around resets）+ 现有 `quota-pace.js` | 侧栏/看板用「双层进度条」（底条=已用 %，内嵌竖刻度线=时间已过 %）+ 右侧状态短词（`节奏宽裕` / `用速偏快` / `可能提前触限`）+ `距重置 XhYm`；无有效样本（<10 分钟斜率）时只显示读数不编配速结论 |
| 3 | **新处理量与缓存重读量分层，缓存写入与缓存读取分列** | `ccusage` 四桶纪律 + KCM 11,385M vs 252.9M 教训 | 指标带/左卡明确区分「新处理 Token（`inputOther + inputCacheCreation + output`）」与「缓存重读（`inputCacheRead`）」，缓存命中率独立显示；提供 `[新处理 | 含缓存重读]` 口径切换，默认口径由你最终决定（尊重你此前拍板） |
| 4 | **订阅、按量、加油包三种经济形态分开表达，不画假 ¥0 也不漏现金风险** | `ccusage --no-cost` + 官方 Membership Extra Usage 规则 + KCM §10.3 教训 | 订阅模型：显示窗口配速、额度余量、Token 结构；按量模型（DeepSeek 等）：显示 `约 ¥X`、缓存已省 `≈¥Y`、峰谷占比；**新增「加油包（Extra Usage）视角」**：当 5h 已用 ≥80% 或开启加油包开关时，提示「超出订阅后将按接近 API 价现金扣费，且费用随缓存命中率波动」，并估算当前缓存命中率下的等值现金消耗（对应官方 Console 在 5h >80% 时弹出购买加油包按钮的规则） |
| 5 | **多账号/渠道显式隔离与 Coexist 并存，不做模糊猜测** | `cc-switch` Coexist 卡与 provider 卡额度 + Claude-Usage-Monitor 多源隔离 | 左侧额度区放**显式渠道选择器**（分段按钮或下拉，默认选中「当前焦点渠道」，旁边可一键切看其它账号）；`modelAlias` 前缀 → 渠道 ID 用**精确映射表**（精确匹配 provider 段，未命中显示「未绑定」而不是回退第一行有读数的渠道），杜绝 `Kimi For Coding2` 模型误显 `Kimi For Coding` 额度 |
| 6 | **额度放资源位（左栏/菜单栏），上下文放任务位（输入框/会话），视觉编码分开** | CodexBar 菜单栏 + `cc-switch` provider 卡 + `claude-hud` 带字横条 | 左栏用「名称 + 双层横条 + 已用% + 重置倒计时」表达额度；上下文只用官方 `ctx-trigger`（或文字 `上下文 67%`），不与额度共用无字圆环语言 |
| 7 | **渐进披露三层界面，砍掉重复入口与装饰** | `claude-hud` 默认两行 + 可选行；`CodexBar` 菜单栏图标→详情菜单 | 一层常驻（左栏小卡：当前渠道 5h/月配速 + 今日新处理/成本 ≤3 行）；二层看板（点左栏「模型与用量」进入整页看板，围绕 4 个问题组织：额度够不够花？钱花哪了？哪个模型/会话最烧？缓存省了多少？）；三层对账明细（`<details>` 默认收起的四桶、scope 拆分、未读取会话计数 `已读 X/Y`）。看板不再放「DeepSeek 深蓝 Hero」喧宾夺主 |
| 8 | **正交视图、分开排行、图表不叠字** | `tokscale` 指标分类 + KCM §10.12 已验证契约 | 会话消耗榜保持「订阅用量」与「按量费用」两个独立 tab（不把订阅 token 和人民币混排一个榜）；趋势三图并排同屏（Token 日趋势 / 按量成本 / 24 小时分布）不藏模式下拉；柱顶不印数字，精确值走固定定位 tooltip 并支持键盘方向键读取 |
| 9 | **统一版本化 Snapshot 契约 + 自适应刷新** | Claude-Usage-Monitor `--write-state` + CodexBar adaptive refresh + KCM 增量账本实测 | 定义单一 `UsageSnapshot`（含 `schemaVersion`、`channelId`、`capturedAt`、`stale`、`source` 来源枚举、窗口/四桶/成本字段），左栏卡、看板、轻提示全部从同一快照取值；刷新沿用「事件触发 + 去抖 tail + `stat` 未变零读 + 页面隐藏/空闲退避」，零新增常驻后台进程 |
| 10 | **安全沙箱心态 + 零遥测 + 可逆配置** | `claude-hud` 权限模型/import fence + `ccstatusline` 导入预览备份 | 所有外部文本（会话标题、摘要草稿）进 DOM 一律用 `textContent`，不用 `innerHTML` 拼未转义字符串；不执行任何本地会话文件里的命令；默认零遥测；所有设置/布局修改提供预览与恢复默认；loader 支持宿主设置禁用后立即清理全部 DOM 与定时器 |

### 3.3 自研插件推荐的「信息架构默认配置」（桌面首发）
结合上述 10 条原则，给你一个干净、不重复、不跟官方抢位置的默认布局（第 5 章会专门展开双环迁移细节）：

- **左侧栏（全局资源层）**：
  - 上方「模型与用量」入口保留（作为整页看板的唯一开关，不再新增第 2 个、第 3 个左栏文字入口去挤占会话树——目前你的左栏顶部已经有 `新建会话 / 搜索 / 模型与用量 / 激活码` 四项了）。
  - 左下角现有 KCM 固定卡位升级为 **「额度与今日」一体卡**（账号会员徽章上方，位置固定、不随会话树滚动）：
    - 第 1 行：当前渠道名/账号标签 + 右侧小切换按钮（多渠道时可切）+「详情 ›」（打开看板配速卡）；
    - 第 2–3 行：`5h` 与 `月` 各一条双层配速条（左侧标签 + 右侧 `已用 X%`，下方小字 `时间已过 Y% · 距重置 ZhYm` 或一句大白话 `节奏宽裕`）；
    - 第 4 行：今日一行（保留你习惯的今日 Token 与 DS 成本，副标把「新处理 X」写清楚）+ 极简状态点（`● 空闲` / `● 生成中`），Pet 保留在右侧小舞台（大小可调/可关，不挤数字）。原「今日概览」里已有的 DeepSeek 今日成本保留，额度窗口信息放进来后左下与输入框完全不重复。
- **输入框工具栏（任务执行层）**：
  - **完全恢复官方原生配置**：`+`、`权限模式` … `官方上下文圆环 ctx-trigger`、`模型选择器`、`发送按钮`。
  - KCM 的「双额度圆环」「DS 满弧余额徽章」默认不再常驻这里。DeepSeek 按量模型的余额信息放左栏一体卡副行（切到按量模型时左栏卡顺带显示 DS 可用余额，位置固定不跳变）或看板右卡，不需要占输入框位置。
- **会话内按需提示（只在需要决策时出现的轻提示，不占常驻面积）**：
  - 平时（上下文充裕、额度安全）：输入框下方**零 DOM、零高度**。
  - 触发第 4 章定义的「续命决策窗口」或「5h 高危」时：只出现**一行安静的无框提示**（或左侧额度卡内高亮 + 输入框上方一条细提示），写清「现在发生什么 + 为什么 + 一个主按钮（一键生成交接草稿）+ 一个次按钮（填入定向 `/compact`）」。上下文详情想看就看官方圆环/右栏官方上下文卡，不再弹自研重复弹层（自研弹层仅在官方 DOM 找不到时兜底）。

---

## 4. 议题二：上下文压缩提示算法——诊断、真实经济账与自研算法

这是本次调研最核心的一章。你在 grilling 里明确交代：**「这个应该是你分析之后给我答案」**。这一章先用源码和本机账本把事实钉死，再给出明确的、带优先级和默认值的决策算法，不留模棱两可的开放题。

### 4.1 现行 KCM 算法精确画像与四大缺陷（全部有代码行号佐证）

#### 现行逻辑（`src/usage-center/reminder.js`）
1. **预算公式与官方完全同源（`computeCompactionBudget`，`reminder.js:27-47`）**：
   - `triggerRatio` 读 `loopControl.compaction_trigger_ratio`，有效范围 `[0.5, 0.99]`，默认 `0.85`；
   - `reserved` 读 `loopControl.reserved_context_size`，默认 `50_000`；
   - `triggerTokens = min(ceil(max * ratio), reserved>0 && reserved<max ? max-reserved : max)`；
   - `freeSpace = max(0, triggerTokens - used)`，`autoCompactBuffer = max(0, max - triggerTokens)`。
   - 对 1M 窗口（`max = 1,048,576`），`ceil(1048576*0.85) = 891,290`，`max - 50,000 = 998,576`，取较小者 → **触发线 `891,290` tokens（85%）**；按公式 `autoCompactBuffer = max - triggerTokens` 得精确缓冲 **`1,048,576 - 891,290 = 157,286` tokens（恰好占窗口 15.0%）**。官方截图里显示 `~154k / 15.0%`：其中百分比 `15.0%` 与公式精确吻合；绝对值 `~154k` 是宿主格式化器换算/取整显示（若按 1024 进制折算 `157,286 / 1024 ≈ 153.6k` 四舍五入即 `154k`，若宿主实时返回的 `tokens.max` 不是 1,048,576 也会按同一公式得出别的绝对值——所以自研一律实时取接口 `tokens.max` 代入公式，绝不写死常量）。
2. **等级判定（`assessSessionReminder`，`reminder.js:144-161`）**：
   - `stepsLeftEstimate = floor(freeSpace / median(recentStepDeltas 尾部≤8个正整数))`；
   - **Level 2（强提醒）**：`freeRatio ≤ 0.015`（余量 ≤ 窗口的 1.5%，1M 窗口即 ≤15,729 token）或 `stepsLeftEstimate ≤ 2`；
   - **Level 1（一般提醒）**：`freeRatio ≤ 0.06`（余量 ≤ 窗口的 6%，1M 窗口即 ≤62,914 token）或 `stepsLeftEstimate ≤ 6`；
   - 若同时有 `quotaRisk`（5h 配速风险）但已有压缩提醒，压缩优先，只在 `title` 附一句；若额度风险单独存在，`level=1, kind='quota'`。
3. **动作（`reminder.js:90-107` + `session-widgets.js:331-349, 426-455`）**：
   - 工具栏双环/余额徽章**立即让位**给 `.kcm-uc-toolbar-pill` 药丸，文案 `压缩 · 余量 ~XX` 或 `即将压缩 · 余量 ~XX`；
   - 点击药丸往输入框填固定草稿：`/compact 保留当前任务目标、已修改文件与验证结论、未完成的下一步，重点保留：`（英文同理），**不自动发送**；输入框已有非空草稿则转剪贴板保护；
   - 压缩中或已排队（`compactionPhase in ('compacting','queued')`）时抑制提醒。

#### 四大缺陷（为什么你说它「跟官方一致，完全没有优化」是对的，而且问题比想象更深）
1. **触发语义上完全寄生官方触发线，只做了「提前 6% 按同一个按钮」**：85% 时官方自己就会压缩；KCM 在余量 ≤6%（即 `used ≥ 79%`）时跳出来催你手动 `/compact`。但官方在 85% 自动压和你在 79% 手动压，**只要不改变保留重点，压缩次数是一样的**，并没有帮你少压一次；反而可能因为手动压完继续跑而更早进入下一轮循环，或者在任务本来只剩一两步就结束时让你白压一次。
2. **固定后缀套话两头不讨好**：
   - 它带了固定的引导语（`保留当前任务目标、已修改文件与验证结论、未完成的下一步`）——这恰恰和官方默认 `compaction-instruction.md` 的要求（保留目标、文件路径、验证状态、forward plan）**高度重合**，模型看了跟没给定制重点差不多；真正的价值本应是「用户这次特别想保的那 1–2 件事」，结果那部分留空让用户自己想，**本机 31 次压缩里自定义 instruction 实际使用次数为 0（0/31）**，证明这条路在真实使用中没被用起来。
   - 更严重的是前面提过的**官方去重规则漏洞**：官方文档明确「上下文若刚被自动压缩过，不带 instruction 的 `/compact` 跳过，**带 instruction 的仍执行**」。KCM 这句草稿永远带尾部文字，一旦状态同步有几秒延迟（或用户在药丸刚弹出时快速点击、官方刚好在后台自动压完了），用户发送后就会**在刚压缩到 ~4 万 token 的上下文上再执行一次全量压缩**，白白多花一次压缩调用和缓存重建。`compactionBusy` 只挡了 `'compacting'/'queued'`，**挡不住 `idle` 状态下「上一轮刚自动压缩完」的窗口期**。
3. **`cacheWarmth` 算而不用 + `stepsEst` 样本偏差**：
   - 如前所述，`cacheWarmth`（25m/30m 经验保温边界）在 `reminder.js:163` 算出来却完全没进入决策（`:144-161`），提示里从不区分「现在压很便宜（缓存热）」与「现在硬压要重读几十万冷 token」。
   - `stepsEst` 只取**同一轮（turn）内相邻主请求的正增量**中位数（为避免跨轮用户消息注入污染步增长——这个设计初衷能理解），但代价是**过滤掉了真正消耗上下文的大头**：跨轮新用户输入后的文件读取/大工具结果（OpenCode 实测注释指出单步增长中位几千 token，但 20 次里有 1 次并发大文件读取会涨 25k+，真实会话单步 p99 增长可达 ~22k）。用轮内温和步长外推「还剩几步」，会在一次大 `Read`/大 `grep` 后直接越过预估步数。所以步数只能当粗略参考，不能当触发主键。
4. **账本根本没记「压过几次」**：`wire-ledger.js:514-521` 每次压缩直接覆盖上一次的 `compactionTokensAfter/Before/At`，既不累加 `compactionCount`，也不存 `keptUserMessageCount` 或历史序列。算法连「这是本会话第几次压缩」都不知道，自然永远做不出「压第 1 次」和「压第 3 次」的区别对待。**这是你那句批评在工程上的最直接根因。**

---

### 4.2 官方压缩机制源码级拆解（Kimi 到底怎么压、压完留下什么）

以下结论来自 `MoonshotAI/kimi-code` 开源仓（`main` 分支）与本机 `~/.kimi-code/bin/kimi` 内嵌源码双向核对（`packages/agent-core-v2/src/...`），非推测。

#### （1）什么时候压：`strategy.ts`
- 默认配置 `DEFAULT_COMPACTION_CONFIG = { triggerRatio: 0.85, blockRatio: 0.85, reservedContextSize: 50_000, maxCompactionPerTurn: Infinity, maxOverflowCompactionAttempts: 3 }`。
- `shouldCompact(usedSize)` 返回 **`usedSize >= maxSize * triggerRatio` OR `shouldUseReservedContext(usedSize)`**；而 `shouldUseReservedContext` 是 **`usedSize + reservedSize >= maxSize`**！
  - 也就是说：即使有人把 `compaction_trigger_ratio` 调到 `0.95`，只要 `reserved_context_size = 50_000`，用到 `max - 50k`（1M 窗口约 95.2%）照样触发。两个条件是「或」的关系（取更早到达者）。
  - `model.maxInputSize ?? model.model.maxContextSize` 作为 `maxSize`（注意 `maxInputSize` 优先于 `maxContextSize`！若模型配了更小的 `maxInputSize`，压缩预算按 `maxInputSize` 算——而 `reminder.js` 用的是 `nativeTokens.max`，绝大多数场景一致，但若模型存在 `maxInputSize` 差异需以 `context/summary` 的 `tokens.max` 为准并核对配置）。
- `maxCompactionPerTurn = Infinity` + `get checkAfterStep() { return this.config.triggerRatio !== this.config.blockRatio; }`：默认 `triggerRatio == blockRatio = 0.85` 时 `checkAfterStep=false`；若用户配置了不同比例则开启 step 后检查。上下文溢出（provider 报 context length 超限）或摘要输出被窗口挤爆时还有重试压缩与**缩减前缀重试**（`shrinkCompactionHistoryAfterOverflow` 截掉前部消息，`droppedCount` 累加，`maxAttempts` 默认 5 次），防止一次压缩卡死。

#### （2）送给摘要模型的是什么：`planCompactionCut` + `fullCompactionService.ts`
- 先取 `originalHistory`（当前完整请求消息列表），找**最后一条带非 partial 有效 usage 的 assistant 消息**作为 `anchorIndex`；`summaryPrefix = messages.slice(0, anchorIndex + 1)`（即截至该锚点的**全部历史消息**）；若该 assistant 带未闭合 `toolCalls`，为它们补 `toolStubs` 占位结果以保持 tool call/result 配对完整，`compactedCount` 顺延过随后的 tool 消息。
- 压缩请求输入 = `prefixToSummarize` + 活跃 `toolStubs` + `instructionMessage`（`renderCompactionInstruction` 渲染 `compaction-instruction.md`，把用户自定义提示作为 `Optional user instruction:` 拼进末尾）。**如果历史里已有上一次压缩的 `summaryMessage`，它就在 `prefixToSummarize` 里原样送给模型——没有任何过滤！**
- 若摘要请求因超出窗口/输出空间不足失败，会砍掉前面一部分历史（`shrinkCompactionHistoryAfterOverflow`），记录 `droppedCount` 后重试。`droppedCount > 0` 不仅影响输入，**还会改变保留策略分支**（见下）！
- 官方 `compaction-instruction.md` 的要求特征：**自由格式（"Do not impose rigid section headings; let the shape follow the task"）**、**高召回细节导向**（明确要求保留 exact commands、exact file paths、concrete values returned、key lines or error text、schema/signature、未解问题、"The forward plan — and this is the moment to invest in it" 写出后续完整序列与已决定的方案细节、可直接提交的 patch/查询/答案骨架）。这本身是一篇非常好的**单次**交接总结提示，但**没有任何长度上限、没有「只留未解决项、删掉已被新事实取代的旧条目」的反膨胀条款、也没有「这是第 N 次压缩请合并精简而非累加」的指令**。这就是多次压缩摘要容易越写越长的提示词根因。

#### （3）压完后上下文里到底装了什么：`compactionHandoff.ts` + `compactionRetention.ts` + `contextRecovery.ts` + `reminderService.ts`
压完后的消息数组严格按下面顺序拼装：

```
最终历史 = [
  ...beforeSummary,   // A. 逐字保留的真实用户消息（中间可插 elision 省略提示）
  summaryMessage,     // B. 前缀说明 + 模型 summary + Context Recovery 恢复页脚
  ...retainedSuffix   // C. 保留的未压缩尾部 afterSummary + 压缩期间新增 exemptTail（含工具/助手/系统提醒原文）
] (+ 视工具配对情况插入 continuation 系统提醒)
```

- **A. `beforeSummary`（`retainHeadTail`）——理解「反复压缩带入更多上下文」的第一把钥匙**：
  - 常量：`COMPACT_USER_MESSAGE_MAX_TOKENS = 20_000`，`HEAD_TOKENS = 2_000`，`TAIL_TOKENS = 18_000`。
  - `collectCompactableUserMessages(prefix)` 过滤条件：`role === 'user'` 且 `origin.kind` 属于 `keep`（普通用户输入 `user`，或用户手动斜杠触发的 `skill_activation` / `plugin_command`），**剔除** `compaction_summary`、`injection`（系统提醒/hook 注入）、`shell_command`、`task`、`cron_job`、`hook_result`、`retry` 等。
  - **致命累积点**：第一次压缩后留在 `beforeSummary` 里的那些用户消息，它们的 `origin` **仍然是 `{ kind: 'user' }`，没有被改写成任何「已保留」标记**。下一次压缩时，`collectCompactableUserMessages` 把它们**和新一轮产生的用户消息一起全部挑出来**，再跑 `selectCompactionUserMessages`：
    - 若 `rest`（除第一条外的用户消息）总量 **≤ 20,000 token** → **一条不丢全部保留**（`head: []`, `tail: [first, ...rest]`）！
    - 若 > 20,000 token → 第一条 `first` 永远保留，再加头部 2k token 和尾部 18k token，中间插省略标记。
  - 结论：**只要用户历史真实发言累计没超过 20k token 上限（中文对话几十轮往往也就几千到一万多 token），官方策略是「所有历史用户原话永久逐字保留」，你压多少次，前面的话一句都不少，只会把新周期的话继续叠上去！** 上限 20k 被填满后虽然不再无限涨，但也会长期背着接近 20k 的历史用户消息（其中很多是早已完成阶段的要求）。
  - 另外 `droppedCount > 0`（压缩输入被砍过前缀）时会走另一分支：`takeUnsummarizedLeadingMessages` + `takePinnedLeadingMessages` + `retainSuffixMessages`，逻辑更保守地保护未总结部分与首尾，计算也更复杂。
- **B. `summaryMessage`（`contextSummary`）——固定前缀 + 模型摘要 + 恢复页脚**：
  - 代码：`summaryText = COMPACTION_SUMMARY_PREFIX + "\n" + summary`（前缀告诉模型「对话已压缩，以下是你自己的工作摘要，不要重做已完成的事，未验证的要先检查，前文保留的用户消息是原样保留的」）；然后拼上 `recoveryFooter`（`## Context Recovery` 模板），得到 `contextSummary` 注入上下文。
  - `contextRecovery.ts` 的 `renderContextRecoveryPointer` 会遍历 `pointer.windows`（`wireLines` 历史区间状态累加）**列出每一代窗口的行号区间**：
    ```
    window 1: lines ...–...   ← ...
    window 2: lines ...–...   ← the conversation this note summarizes
    window 3 (the one you are in now) starts at line ...
    ```
    同时页脚教模型怎么去 `wire.jsonl` 里用 Grep 找关键词、用 `Read(line_offset=N, n_lines=1)` 读长 JSON 行、注意 `context.undo`/`context.clear`/`context.apply_compaction` 边界以及超 50k 字符工具结果的外部化 `output_path`。
  - 本机实测：模型 `summary` 与注入用 `contextSummary` 的字符差中位数为 **2,978 字符**（min 2,962，max 3,038），第 1 代中位 2,978 → 第 2 代 3,006 → 第 3 代 3,036（每多一代 window 列表多一行，线性增长几十字符，量级不大但确实只增不减）。
  - **重要提醒**：`context.apply_compaction` 事件里 `summary` 字段与 `contextSummary` 字段不一样长（如某样本 `summary` 3,973 字符、`contextSummary` 6,951 字符）——自研账本分析摘要膨胀时应明确区分「模型输出的摘要」与「实际进上下文的完整摘要块（含前缀+页脚）」，且估算 token 用官方 `summaryOutputTokens` 或实测值，不要用 `len(str)/4` 粗估中文（中文 1 字通常 >1 token，按 `/4` 会严重低估 2–3 倍！）。本报告正文因此统一同时报告**字符数中位**与 **`summaryOutputTokens` 官方 token 数**，不自己换算。
- **C. `afterSummary` + `exemptTail` 与压缩后的提醒重注入**：
  - `afterSummary` 基底是 `history.slice(compactedCount)`（切点之后未纳入本次摘要的消息，开头孤立 tool result 用 `dropLeadingToolResults` 剔除）；`retainSuffixMessages` 在 `postCompactionBudget` 预算内保留它。
  - `postCompactionMessageBudget(baseOverheadTokens)`（`strategy.ts`）公式：`softTarget = min(triggerRatio*max, max-reserved)`（即触发线 85% 对应的 ~89.1 万 token），`softBudget = max(0, softTarget - overhead)`，`hardBudget = max(0, max - min(2048, 0.05*max) - overhead)`，返回 `max(softBudget, min(hardBudget, 4096))` —— 注意这个预算非常大（数十万 token 级），它约束的是「保留用户消息 + 尾部」别顶穿触发线，**不是一个「压缩后应该控制在多少 token」的目标值**！真正控制压完大小的只有「用户消息 20k 上限 + 模型自由摘要长度 + 实际 suffix 长度」。
  - `exemptTail` 保护的是 `originalRaw.length` 之后的消息（`protectedStart = compactionProtectedTailStart(...)`）——即**在压缩运行的这 1–3 分钟里，外部/后台/排队新追加进会话的消息**会被原样保留在摘要之后（`suffix` 拼接 `exemptTail`），并统计 `appendedInjectionCount`。
  - 压缩触发历史替换（`ContextSpliced` 事件）后，`reminderService` 把 `compactionRearmPending` 置真，在下一次 `step.starting` 钩子里调用 `inject(..., afterCompaction=true)` **把所有还活跃的上下文提醒项重新注入一遍**（日期变化、工作区移动、各插件/技能的 reminder 等，origin 为 `injection`）。这解释了为什么官方上下文弹窗里「系统提醒」分组在压缩后很快又能涨到几万 token（本机真机截图中「系统提醒」一项就显示 **~27.1k，占 2.6%**）。

---

### 4.3 本机真实账本实测（123 个主会话，全量可复现）

以下所有数字均来自本轮对 `~/.kimi-code/sessions/*/*/agents/main/wire.jsonl`（123 个文件）的只读实测。解析逐行独立容错（`err_lines = 0`），严格按文件内事件行号区间归属周期，同一文件的压缩序号从 1 递增。

#### 表 A：压缩发生频率与触发方式
| 指标 | 实测值 | 说明 |
|---|---|---|
| 主会话总数 / 从未压缩数 | **123 / 106**（86.2% 未压过） | 说明日常大多数会话在 1M 窗口下其实压不到触发线 |
| 发生过压缩的主会话数 | **17**（占 13.8%） | — |
| 这 17 个会话的压缩次数分布 | **1 次：8 个；2 次：4 个；3 次：5 个**（最大观测 3 次） | 在「会压缩」的会话中，**≥2 次压缩的有 9/17 = 52.9%**——只要开始压，一半以上还会继续压 |
| 主会话压缩总事件 / 子代理压缩总事件 | **31 次** / **3 次**（子代理发生在独立子代理 wire 内） | 子代理压缩不混进主会话上下文指标 |
| `source` 来源 | **`auto` 27 次（87.1%），`manual` 4 次（12.9%）** | 近九成是官方自动压的 |
| 带非空自定义 `instruction` 的压缩 | **0 / 31（0%）** | 没有任何一次压缩带了用户指定的保留重点 |

#### 表 B-1：全组横截面中位数（所有压缩事件，各代独立统计，非同一批配对样本）
> 说明：以下每格都是对「发生过第 k 次压缩的全部事件」求中位数（各代 n=17 / 9 / 5；`meas` 因压缩后未产生 measured 事件而有缺失，实际 n 单独标出）。它反映**总体分布随代际的横截面变化**，不等同于同一批会话的纵向增长率——纵向增长结论只看下方「表 B-3 同会话配对子集」，涨幅一律用同一子集的前后中位或配对单值比值计算，绝不混用全组中位。

| 指标（全组中位，非配对） | 第 1 次压缩（n=17） | 第 2 次压缩（n=9） | 第 3 次压缩（n=5） | 趋势解读 |
|---|---|---|---|---|
| 压缩前 `tokensBefore` 中位（P25–P75） | 892,585（842,381 – 893,666） | 891,778（869,909 – 894,441） | 892,780（892,647 – 906,302） | 除 1 次异常早期重复压缩外，绝大多数顶在 85% 触发线 `891,290` 附近 |
| **压缩后 `tokensAfter` 中位** | **41,469** | **44,099** | **47,791** | 全组中位单调上升 |
| 压缩后 `tokensAfter` P25–P75 | 37,562 – 46,228 | 41,153 – 47,150 | 45,624 – 54,867 | 第 3 次 P25（45,624）已非常接近第 1 次 P75（46,228），中间 50% 区间整体上移 |
| `tokensAfter / tokensBefore` 比值中位 | 4.75% | 5.14% | 5.35% | 压缩留下的比例逐代抬升 |
| **逐字保留用户消息条数 `keptUsers` 中位** | **6** | **12** | **16** | 全组中位 6→12→16 与「用户消息跨代重选累积」（4.2 机制 A）方向一致（纵向配对见下表） |
| 模型原始 `summary` 字符中位 | 5,604 | 6,889 | 3,601 | 第 2 次比第 1 次多 23%（第 3 次 n=5 波动较大，不据此下「第 3 次摘要必短」结论） |
| 实际注入 `contextSummary` 字符中位 | 8,570 | 9,895 | 6,637 | 含前缀+页脚（固定约 3,000 字符净增量） |
| `summaryOutputTokens` 中位 | 4,618.5 | 5,497.0 | 4,993 | 第 2 代压缩输出 token 中位高于第 1 代 |
| 压缩后第一次 `token_counting.measured` 中位 | 35,638（n=11） | 38,933（n=7） | **50,318**（n=5） | 上下文计量口径全组中位 35.6k→38.9k→50.3k；对照**新会话首次 measured 中位 32,848**（n=93，P25=31,584，P75=33,679） |
| 压缩后首个 turn 请求真实总输入中位 | 34,868（命中率中位 **81.7%**） | 38,561（命中率 **78.8%**） | **49,495**（命中率 **80.9%**） | 同口径全组中位第 3 次比第 1 次高；首 turn 命中率稳定在 ~79–82%（低于稳态热缓存 ~99%） |

#### 表 B-2：纯官方自动压缩（`source='auto'`，剔除手动干预）的全组中位数
为了排除「手动提前压/乱压」对全组中位的影响，单独只看 `source='auto'` 的事件（第 1/2/3 次分别为 n=15 / 7 / 5）：

| 指标（纯 auto 全组中位） | 第 1 次（n=15） | 第 2 次（n=7） | 第 3 次（n=5） |
|---|---|---|---|
| 压缩前 `tokensBefore` 中位 | 892,779 | 892,789 | 892,780 |
| **压缩后 `tokensAfter` 中位** | **41,587** | **45,460** | **47,791** |
| **`keptUsers` 条数中位** | **5** | **10** | **16** |
| 压缩后第一次 `token_counting.measured` 中位 | 36,126.5 | 39,133.5 | 50,318 |

可以看到：纯 `auto` 的三代在**压缩前起点几乎一模一样**（`tokensBefore` 都是 ~89.28 万，精确顶在 85% 触发线）的前提下，压后留下的 `tokensAfter`（4.16 万→4.55 万→4.78 万）、保留用户原话条数（5→10→16）和压缩后 `measured`（3.61 万→3.91 万→5.03 万）**三条曲线全部严格单调上升**。这排除了「第 2、3 次压前本来就更大」的解释。

#### 表 B-3：严格同会话配对子集（纵向因果验证，只用配对子集自身的中位数）

先说明一个配对中剔除异常但单列披露的样本：全部 9 个 `1→2` 配对中，有 **1 对**（会话 `b903bf30...`）在两次压缩之间**没有任何新的模型对话请求（`cycTurns=0`）**（详见表后「负收益重复压缩个案」专栏）。为透明起见，下面**同时给出「全部配对」与「剔除零新工作重复压缩后的干净配对（`cycTurns > 0`）」两套数字**，并补充纯 `auto` 干净配对——结论在所有口径下方向一致，不藏着任何不利切片：

| 配对口径（全部严格同 `sessionId` 按行号顺序配对） | 配对数 n | `tokensAfter` 前→后中位 | `after` 上升占比 | 配对单值 `after后/after前` 比值中位 | `keptUsers` 前→后中位 | `keptUsers` 增加占比 |
|---|---|---|---|---|---|---|
| **全部 `1→2` 配对**（含 1 对零新工作重复压） | 9 | 40,985 → 44,099 | **9/9（100%）** | 1.108 | 5 → 12 | 8/9（1 对持平，即零新工作对） |
| **干净 `1→2` 配对**（两次压缩间 `cycTurns > 0`） | **8** | **40,429 → 44,779.5** | **8/8（100%）** | **1.109** | **4.5 → 11.0** | **8/8（100%）** |
| **纯 `auto` 干净 `1→2` 配对**（两次均为 auto 且 `cycTurns > 0`） | 7 | 40,993 → 45,460 | **7/7（100%）** | 1.109 | 4 → 10 | **7/7（100%）** |
| **`2→3` 配对**（本机 5 对的 `cycTurns` 均 ≥279，全部为干净周期） | 5 | 44,099 → 47,791 | **5/5（100%）** | 1.051 | 10 → 16 | **5/5（100%）** |

- **口径读法**：看「干净 `1→2` 配对」这一行——`after` 中位从 **40,429 → 44,779.5（上升 4,350.5 token，约 +10.8%）**，`keptUsers` 中位从 **4.5 → 11.0 条**，且这两个指标的上升占比都是 **8/8 = 100%**（keptUsers 前中位 4.5 来自 8 个样本第 4/5 名的均值）。纯 `auto` 干净配对（n=7）同样给出 `after` 40,993→45,460、`keptUsers` 4→10，说明这个规律**不是手动压缩行为带出来的假象**。
- **结论**：在两次压缩之间确实跑了新工作（有真实模型对话请求）的前提下，**同一批会话第 2 次压缩留下的上下文和用户原话数量全部高于第 1 次、第 3 次又全部高于第 2 次**，并伴随官方源码因果（旧用户原话重选累积 + 旧摘要参与再总结 + 页脚窗口累加）。这才是支撑「反复压缩会带入更多上下文」的严谨证据链。

#### 特别专栏：本机真实发生的一次「负收益重复压缩」活标本（为什么冷却与防膨胀闸门必需）
在对本机 31 次主会话压缩逐一检查 `before` 与 `after` 时发现：**31 次里只有 1 次压缩前 `tokensBefore` 低于 70 万**（就是下面这次 `40,904` 的连续重复压缩；**其余 30 次**压缩的 `tokensBefore` 最小值为 **723,718**，即约 72.37 万），同时它也是全样本**唯一一次压缩后 `tokensAfter ≥ tokensBefore`（越压越大）**的事件：
- 现场位置：`~/.kimi-code/sessions/wd_example_000000000000/session_00000000-0000-0000-0000-000000000000/agents/main/wire.jsonl` 内两条 `context.apply_compaction` 记录**相隔仅 9 行 JSONL**（中间只有一条 `full_compaction.complete` 和一条 `full_compaction.begin`，没有任何 `context.append_message` 新用户消息，也没有任何新模型 turn 请求）。
- 第 1 次：手动裸 `/compact`（`source='manual'`，`instruction` 为空），`tokensBefore = 723,718` → `tokensAfter = 40,985`，`keptUserMessageCount = 38`（38 条用户原话全部保留），耗时约 **123.5s**。
- 第 2 次：紧接着又一次 `source='manual'` 且 `instruction` 为空的 `/compact`，`tokensBefore = 40,904` → `tokensAfter = 41,153`（**反增 249 token，压缩比 1.006**），`keptUserMessageCount` 仍为 38，又耗时 **40.4s**。
- **为什么会这样**：上一压已经把 38 条真实用户消息以 `origin.kind='user'` 原样留在了上下文里（4.2 机制 A），第二次压缩没有新工作可压，只是在 38 条保留原话 + 新写摘要 + 页脚的基础上重新拼了一遍，摘要写得略有差异就让总 token 不降反升。白烧一次模型摘要调用、白等 40 秒，上下文反而多了 249 token。
- **对自研算法的双重价值**：
  1. 这种「刚压完又紧接着手动压一次」的浪费正是 4.5 节 **P0 冷却硬抑制 + 预约/刚压完不预填带 instruction 的 `/compact`** 要 100% 消灭的目标（官方规则下，第二次手动裸 `/compact` 是在第一次刚完成后发出的，官方「无 instruction 跳过」只覆盖「自动压缩后」，**不覆盖「手动压缩后再手动 `/compact`」**——所以这次手动重复压缩真的被执行了！）；
  2. 自研账本在看板「压缩复盘」里应该像 Gemini CLI 的 `COMPRESSION_FAILED_INFLATED_TOKEN_COUNT` 防膨胀闸门一样，**显式标记 `tokensAfter >= tokensBefore` 的压缩为「负收益压缩（未释放上下文）」**，让用户一眼看见哪次压缩白花了钱和时间。

#### 表 C：压缩本身的直接代价——耗时、token 吞吐与刊例等值成本
配对方法：每个 `context.apply_compaction` 配对其前一个 `full_compaction.begin` 行号之后、本事件行号及 5 秒宽限之内的所有 `usageScope='session'` 记录。实测 **31/31 次压缩每次恰好对应 1 条 `usageScope=session` 的 `usage.record`**（归属无歧义）。`inputCacheCreation` 在这 31 条里全部为 0，因此未缓存输入近似等于 `inputOther`。

刊例标尺单价（`kimi-k3.1-pro` 国际开放 API 价，作为统一比较标尺）：
- 未缓存输入（cache miss）**$2.00 / MTok**、缓存命中（cache hit）**$0.20 / MTok**（1/10 价差，`platform.kimi.ai/docs/guide/context-caching` 一手页面确认）；
- 输出 **$10.00 / MTok**（官方价格页 `platform.kimi.ai/docs/pricing/chat` 为 JS 动态表格，FetchURL 文本抽取未含表格行，$10 单价由多家独立价格站对官方页的同步快照交叉一致确认；本报告仅用其作统一比例标尺，不当作订阅实扣金额）；
- 单次等值成本公式 = `inputOther×$2e-6 + inputCacheRead×$0.2e-6 + output×$10e-6`。

| 指标 | 实测结果 | 解读 |
|---|---|---|
| 单次压缩调用的总输入量（`inputOther+cacheRead`） | 约 **89 万 token**（中位各代均为 86.7 万–89.5 万） | 压缩就是把快装满的上下文发给模型读一遍再写总结 |
| **冷热缓存极端分化** | 非缓存输入占比分布两极化：第 1 次 17 个样本占比列表 `[96,96,100,100,0,0,0,0,96,96,27,97,33,0,1,0,0]%` | 要么缓存还热（接近 0% 未缓存），要么缓存已冷/前缀已变（**96%–100% 全部未命中缓存**）！中间状态很少 |
| **热缓存压缩（非缓存占比 <50%，n=19/31）** | 平均 `inputOther` 仅 **3.7 万**（37k），单次等值成本中位 **$0.241**，19 次合计 **$5.58** | 热缓存下压缩确实便宜（主要是缓存读 $0.2/M） |
| **冷缓存压缩（非缓存占比 ≥50%，n=12/31 = 38.7%）** | 平均 `inputOther` 高达 **79.5 万**（795k），单次等值成本中位 **$1.669**，12 次合计 **$19.63** | **占压缩次数 38.7% 的冷缓存压缩，贡献了全部压缩刊例成本的 77.9%（$19.63 / $25.20）！冷热单次成本相差约 7 倍！** |
| 单次压缩等值成本范围（全部 31 次） | 最低 **$0.034**，中位 **$0.334**，最高 **$1.809** | — |
| 31 次压缩合计吞吐 | 总输入 **26.17M tokens**（其中未缓存 `inputOther` **10.24M**、缓存读 `cacheRead` **15.77M**）+ 输出 **0.157M** tokens；总刊例等值 **$25.20** | 光「压缩」这一件事就处理了两千六百多万 token 的输入量 |
| 压缩耗时（`full_compaction.begin` → `apply_compaction`） | 第 1 次中位 **97.8s**（P90 **189.8s**）；第 2 次中位 **77.1s**（P90 **206.7s**）；第 3 次中位 **35.9s**（P90 **110.7s**） | 触发一次压缩，用户常常要干等 **1.5 到 3.4 分钟**，会话处于压缩态不能继续干活 |

#### 表 D：压缩换来的真实收益（公平呈现，不为了捧「新开」而踩扁「压缩」）
压缩的价值同样巨大，必须用数据讲公道话：
- 单次压缩把约 **89.2 万** token 压到 **4.1–4.8 万**，一次性释放约 **85 万 token** 的可用上下文空间。
- 实测两次相邻压缩之间的「续航周期」：
  - 通往第 2 次压缩的周期（n=9）：期间经历 **turn 模型请求数中位 272 次**（min=0，max=564），`turn.prompt` 中位 **13 个**，相隔时间中位 **699.6 分钟（约 11.7 小时）**。注意 min=0——有 **1 次**压缩后在没有任何新 `usageScope=turn` 请求的情况下就直接又发生了下一次压缩（连续空转压缩或压缩后立即触发溢出/手动压），这正是「无新工作却重复压缩」的极端浪费个案。
  - 通往第 3 次压缩的周期（n=5）：期间经历 **turn 模型请求数中位 334 次**（范围 279–756 次），`turn.prompt` 中位 **30 个**，相隔分钟中位 **217.5 分钟**。

**这组数据说明什么？**
- 一次压缩换来的空间足够支撑**数百次模型请求**的长期执行。所以如果一个原子任务才刚开始推进、正做到关键处（例如跨 20 个文件的大重构改了一半），**在 40%–60% 就盲目开新会话，把几十万 token 的现场细节丢掉，让新会话重新读文件、重新定位、重新试错，绝对比原地压一次更亏**。
- 真正该「新开胜过原地压」的，是**「第 2/3 次以上反复压缩带来的基线膨胀与摘要复利失真」叠加「任务本来可以按阶段切开」**的场景。这就是下一节经济账模型和 4.5 决策规则的出发点。

#### 4.3.1 模型推算：「新开会话 + 一键本地交接草稿」的直接账 `[模型推算]`
假设（全部透明写出，未来可用真机 A/B 校准）：
- 交接草稿由插件**纯本地代码**从 wire 账本、工具事件元数据、TODO/会话状态与 `state.json` 标题直接拼装：**0 次模型调用，0 压缩 token，毫秒级生成，无 1–3 分钟压缩阻塞**。
- 草稿长度预算控制在 **3k tokens 左右**（约 1.5k–2.5k 中文字 + 文件路径清单，设硬上限截断非关键项，模板见 4.6 节）。
- 新开会话首轮上下文 = 基础系统提示+工具定义底座（本机实测新会话初始 measured 中位 **32,848**，取约 3.3 万）+ 交接草稿（约 0.3 万）≈ **3.6 万 token（35.8k–36k）**。新会话前缀全新，首轮这部分输入基本全未命中前缀缓存（保守按全未命中算）。
- 首轮输入等值成本 = `35,800 / 1,000,000 × $2.00` = **$0.072**（即使模型首轮再输出 2,000 token 解释开工计划，也只加 `$0.02` → **$0.092**）。

| 对比维度 | 冷缓存原地压缩（本机实测中位水平） | 新开会话 + 本地交接草稿（模型推算） | 新开相对冷压缩的比值 |
|---|---|---|---|
| 生成动作本身的模型调用 | **1 次大模型摘要调用**（输出 ~5k token） | **0 次**（本地代码生成草稿） | — |
| 动作本身读入的未缓存输入 | 平均 **79.5 万 token** | 首轮对话输入 ~**3.6 万 token**（含底座） | **约为 1/22** |
| 动作本身等值成本（含输出） | 中位 **$1.669**（热缓存也要 $0.241） | 首轮约 **$0.072–0.092** | **约为新开的 18–23 倍（纯输入 $1.67 对 $0.072 约 23 倍）** |
| 用户等待阻塞 | 中位 **36–98 秒**，P90 常达 **110–207 秒** | **秒级**（生成草稿零等待；新会话首轮 TTFT 远短于 89 万 prefill） | 体验差异巨大 |
| 续跑起点上下文基线 | 实测压缩后 measured 第 1 次 **35.6k** → 第 2 次 **38.9k** → 第 3 次 **50.3k**，且含旧摘要与历史保留用户原话 | 稳定 **~35k–37k**（底座 + 干净交接），无多代摘要叠加、无 12–16 条旧用户消息钉子 | 第 2/3 代压缩后，新开基线更低且更干净 |
| 信息完整度与风险 | 细节保留更全，但经历 LLM 摘要改写（多次压缩后 telephone-game 失真）；首轮前缀部分失配（命中率降到 ~79–82%） | 交接只带结构化要点，**可能漏掉脑子里的隐性细节**；但末尾附**原会话 `wire.jsonl` 只读路径指针**，新会话可按需精确回查原始记录 | 新开的主要成本在「补读少量文件/查老日志」，不在首轮窗口 |

**为什么 `新开+交接` 在「细节补查」后往往仍然划算？**
就算新会话开工后需要重新读 **5 个关键文件**（额外多消耗假设 80,000 未缓存输入 token，刊例约 `0.08M×$2 = $0.16`），加上首轮的 `$0.07`，**合计也就 ~$0.23**——仍和一次**热缓存**压缩（$0.24）差不多，却不到一次**冷缓存**压缩（$1.69）的 **1/7**！
同时，Kimi 官方摘要里本来就带有 `Context Recovery` 指针让模型去 `wire.jsonl` 按需检索历史（官方源码注释和 OpenClaw 回放都证明：**带落盘历史指针的按需检索，远比让模型靠记忆里的摘要硬撑更保事实**——见 4.4 节 OpenClaw 实测召回 55.4% → 68.9% 的跃升）。新开会话同样可以在交接草稿里带上老会话的 `wire.jsonl` 路径，**老会话文件在磁盘上一个字节都不会少**（官方文档确认 `/new` 只是新开一个会话、旧会话完整保留可随时 `/sessions` 切回）。

#### 4.3.2 订阅额度与加油包（Extra Usage）视角的账（不混淆概念）
- **纯订阅内额度（不花现金）**：官方 Membership 文档确认：
  - 只有 **5 小时滚动速率窗口**（原文："too many requests in a short time trigger rate limiting, which recovers automatically once the window rolls over"）和**月总额度**（达到后冻结至月度重置或升级）；周限额已全部取消。
  - 所有登录设备与 API Key 共享同一配额；不同模型的配额不同（官方 FAQ 明确 K3.2 Flash 的 token 配额是 K2.8/K3.1 Pro 等模型的**数倍**，套餐上新设计如此）。
  - 因此，一次冷缓存压缩在 1–3 分钟内集中向模型塞入 ~80 万未缓存 token，对 **5h 短时速率窗口**是极强的瞬时冲击。若此时 5h 窗口已接近上限，这次压缩本身就可能触发限流，让用户卡在「想省空间反而先被限速」的尴尬境地。
  - 但官方**没有公布订阅内按 token/缓存命中折算速率的具体权重**，所以我们只说「冷缓存大输入压缩对 5h 短时窗口压力大、新开+本地交接可让这笔模型调用开销归零」，**不写编造的扣额百分比**。
- **已开启加油包（Extra Usage）或纯 API 按量**：官方文档明确「Billing depends on the request's input/output volume and **cache hit rate**; Extra Usage pricing is close to the Kimi Open Platform's official API」（按实际读写量与缓存命中率计费，价格接近开放平台 API 价）。此时**缓存命中率就是钱**：热缓存压缩 $0.24 vs 冷缓存压缩 $1.69 vs 新开首轮 $0.07 的刊例差距就是真实的现金差距。而且官方说复杂多步任务示例约 ¥1.6——**一次冷缓存压缩的刊例输入成本（$1.69 ≈ ¥12 量级，按汇率 ~7.1 折算仅作直观参考）就抵得上好几次普通复杂任务示例的花费**（再次强调：汇率与 Extra Usage 具体人民币定价以平台页面实时展示为准，这里只用美元刊例统一标尺计算比值，比值约 23 倍与汇率无关，不受汇率假设影响）。

#### 4.3.3 源码实证：5h 高危时硬压缩，大概率撞上「直接失败」而非「等窗口恢复」

老板追问「5h 高危除了推交接文档，还有必要压缩吗」，本报告进一步挖了官方压缩请求的报错重试源码（`fullCompactionService.ts` 与错误类型定义模块，本机 `~/.kimi-code/bin/kimi` 内嵌源码逐行核对）与官方 Membership 文档，得到以下硬事实：

1. **配额真耗尽（5h 窗口打满）→ `retryable = false`，压缩立即失败，0 次重试、不等窗口恢复**
   - 官方错误类源码：`APIProviderQuotaExhaustedError = class extends APIStatusError` 的构造器调用 `super(options === void 0 ? 429 : options.statusCode, message, false, ...)` —— 第三个参数（`retryable` 标志）**硬编码为 `false`**。
   - `isProviderRateLimitError(error)` 第一行就是 `if (error instanceof APIProviderQuotaExhaustedError) return false;`（配额耗尽不被当作可重试瞬时限流）；`isRetryableGenerateError` 对 `ChatProviderError`/`LlmErrorMessage` 直接返回 `error.retryable`（这里为 `false`）。
   - **业务后果**：压缩调用本身要吃掉 ~89 万 token 的输入吞吐，在 5h 已经接近上限时最容易把窗口顶穿。一旦顶穿，压缩**当场报错失败**（触发 `full_compaction.cancel` / 错误事件），上下文原封不动停在高位，你既没有完成压缩，当前会话依然处于限额状态。
2. **就算只是普通 429 / 瞬时限流或过载，也只退避重试最多 4 次、总等待约 7.5–9.4 秒就放弃**
   - 重试代码（`fullCompactionService`）：`maxAttempts = resolvedModel.compactionMaxAttempts ?? 5`（`attemptsUsed` 初值为 1，`attemptsUsed >= maxAttempts` 即 `return void 0` 放弃重试）。因此默认 `maxAttempts=5` 意味着**1 次首发 + 最多 4 次重试**。
   - 退避函数 `retryBackoffDelay`：`BASE_DELAY_MS = 500`（0.5 秒）、`RETRY_FACTOR = 2`（翻倍）、`MAX_DELAY_MS = 32_000`（封顶 32 秒）、`JITTER_FACTOR = 0.25`（0–25% 随机抖动）。4 次重试（`retryCount` 取 0、1、2、3）的基础间隔依次为 **0.5s、1s、2s、4s**，基础总和 **7.5 秒**，加最大 25% 抖动后总和上限 **9.375 秒**。
   - 也就是说：面对一个以「几十分钟」为尺度的 5 小时滚动窗口耗尽，这套默认重试总共只等 **不到 10 秒**就宣布压缩失败取消（除非你单独把模型 `compactionMaxAttempts` 调大，或 provider 配了 `infiniteRetry` 策略）。
   - **未开启加油包时，Kimi 会员订阅限流不是「再撑几秒就恢复」**——官方会员文档说的是「5 小时滚动速率窗口，窗口滚动后自动恢复」；只有**开启了 Extra Usage（加油包）**的用户，订阅额度耗尽后才会**无缝改扣加油包余额、任务不停不报错**（官方文档明确：「Once enabled, even if your subscription quota is maxed out, Extra Usage is consumed seamlessly and tasks don't stop or error out」）。
3. **本机实测压缩生命周期事件计数**：扫描全部 123 个主会话 `wire.jsonl`：`full_compaction.begin` 共 **32** 次，成功落盘 `context.apply_compaction` **31** 次，`full_compaction.cancel` **1** 次（该唯一一次 cancel 的错误文本中未包含 `429`/`rate`/`limit` 关键词，非限流报错特征）。说明历史里 32 次启动的压缩中即有 1 次未完成落盘（取消/中断）。
4. **结论（直接回答老板「还有必要压缩吗」）**：
   - **在 `quotaHigh5h === true`（5h 高危）区间，默认主动推原地压缩「没必要」**：它把一次 ~89 万输入的大模型调用押在最可能限流的时刻，没开加油包时极易直接失败，帮不上自救；在**推荐位**（`primary`/`secondary`）里不再放原地压缩，而是**主动推「准备交接文档」**。
   - **保留压缩的唯一合理场景是「用户主动、满足前提地自取」**：把「定向压缩草稿」放进**左栏「额度与今日」一体卡或看板的常设手动工具区**（平时就在那里安静存在，但不靠 5h 高危提醒弹出来推你点）。只有当你**已开启加油包**（压缩不会撞 5h 失败，只花现金）且**缓存正热**（热压缩等值 ~$0.24、未缓存平均仅 ~3.7 万）且你明确不想离开当前会话时，手动点它才有真实收益。
   - 反过来看「**准备交接文档**」：它由本地代码生成（**0 模型调用、0 限流风险、毫秒级完成**），只写剪贴板/插件数据目录文件，**原会话上下文与进度一根毫毛都不动**——所以在 5h 高危的所有场景（近触发线、不近触发线）推它都稳赚不亏：备好了是保险，用不上也不浪费任何模型额度。

---

### 4.4 外部优秀方案与工业界实证（源码与官方一手文章，按可借鉴机制分类）

#### （1）Amp（Sourcegraph）：砍掉 Compaction，改做 Handoff（与老板拍板的交接动作高度一致）
- 一手来源：Amp 官方博客 [Handoff (No More Compaction)](https://ampcode.com/news/handoff)（2025-10-23）与官方指南 [Context Management](https://ampcode.com/guides/context-management)。
- **核心做法与原文观点**：
  - 官方明确写：**"We have removed compaction from Amp and replaced it with something that we think works a lot better: Handoff."** 批评 compaction「有损（lossy）」，而且「encourages long, meandering threads, in which you just compact once you run out of context window, **stacking summary on top of summary**」（鼓励冗长漫无线程，上下文一满就压，摘要一层叠一层）。他们想要的范式是 **focused threads（聚焦的线程）**。
  - Handoff 的工作方式：用户指定**下一个线程的目标**（如 `/handoff now implement this for teams as well`、`/handoff execute phase one of the created plan`），Amp 用另一个模型分析当前线程，提取与下一任务相关的信息和相关文件，**生成一段启动新线程的 prompt 草稿，放进新线程的输入框编辑器里，由用户审阅修改后再发送（"appear as a draft in the new thread so you can still review and edit it before sending"）**。
  - 配套两个关键防膨胀机制（官方指南实载）：
    - **Referencing Threads（线程引用）**：在新线程里通过 URL 或 `@@` 引用旧线程，Amp 提供 `read_thread` 工具由**第二个模型按需从旧线程提取特定内容**（例如「从线程 T-1234 提取最终可用的那条 SQL」），**而不是把旧线程全文塞进新线程**。旧线程变成可按需查询的外部知识库。
    - **Edit & Restore（编辑与回滚）**：双击/按键编辑早期消息会重置上下文到该点之后（消除「错误岔路」在上下文里的永久影响）；`r` 恢复到某条消息之前。**说明「回滚到干净节点重开一段」和「交接新开」常常比一路压缩到底更有效。**
- **对本项目的直接印证**：老板在 grilling 里拍板的「**一键生成交接草稿（本地生成、可复制/写文件/预填草稿，不自动发送）**」和 Amp Handoff 的核心交互（面向下一目标提取 → 形成草稿 → 人审阅后再发）完全同构。不同之处在于：Amp 用另一个 LLM 来分析提取（花 token 但语义提取深），我们的主路径用**本地确定性模板提取 + 可选模型精修草稿**（默认零 token 成本，想要更高语义质量时由你手动触发一次总结草稿，选择权在你）。
- **补充说明（诚实标注来源级别）**：部分行业媒体/百科（如 Latent Space Wiki、Tessl 评论文）提到 Amp 后续演进中也引入了接近上下文上限时的自动化处理，但 Amp 当前官方 `context-management` 指南页面展示的 Handoff 仍是「用户给目标 → 模型起草 → 用户在编辑器审阅提交」的手动确认形态。本报告以 Amp 当前官方文档页为准，不把媒体转述当作 Amp 官方现行承诺。

#### （2）OpenAI Codex（`openai/codex`，139,899★ · Apache-2.0）：多条压缩路线并存，旗舰试验「跳过摘要直接重置」
- 已实读源码：`codex-rs/core/src/compact.rs`（raw `main` 可达，38,789 字符）、`codex-rs/core/src/compact_token_budget.rs`（2,995 字符全文）、`codex-rs/core/src/tasks/compact.rs`（2,914 字符全文）。
- **传统本地压缩（`compact.rs`）**：`COMPACT_USER_MESSAGE_MAX_TOKENS = 20_000`；保留用户消息的顺序是**从后往前（`.rev()`）取最近的**用户消息（与 Kimi 的「保首条 + 前 2k + 尾 18k」不同，Codex 更偏重新近用户意图）；`SUMMARY_PREFIX` 写明「另一个语言模型已经开始解决这个问题并产出了思考摘要……基于已有成果继续，避免重复劳动」。文件中还区分 `is_summary_message` 与 `is_real_user_or_agent_message`。
- **重大发现——Token-Budget Compaction（`compact_token_budget.rs` 全文实锤）**：
  - 当 `Feature::TokenBudget` 开启时（见 `tasks/compact.rs` 的 `ctx.config.features.enabled(Feature::TokenBudget)` 分支），无论是手动压缩（`run_manual_compact_task`）还是**自动内联压缩（`run_inline_auto_compact_task`）**，最终都走 `run_compact_task_inner` → 直接调用 **`sess.start_new_context_window(step_context, world_state, &trace)`**。
  - 源码注释原话：**"Token-budget compaction skips model/server summarization and installs a fresh context window instead. It is still modeled as compaction so compact hooks and `ContextCompaction` turn items observe the same lifecycle as local or remote compaction."**
  - `tasks/compact.rs` 注释原话：**"Preparing the context may wait; this reset never sends a model request."**
  - 也就是说：OpenAI 官方正在把「**跳过 LLM 总结、直接换全新上下文窗口（携带结构化 `world_state` 世界状态基线）**」做成与本地/远端压缩**同等生命周期（同样触发 PreCompact/PostCompact hooks 与压缩事件）的一等公民**！这从 coding agent 第一梯队工业实现上强有力地支持了「重置 + 结构化状态传递」路线。
- **多次压缩失真的公开讨论留档（附核验边界）**：
  - GitHub Issue [openai/codex#14347](https://github.com/openai/codex/issues/14347)（2026-03）标题即 *Extend compaction prompt to reduce loss over multiple compactions*，作者指出：自动压缩默认提示只有简短几行、聚焦近期工作，**同一会话压 2–3 次后早期推理与决策全部丢失，模型甚至不知道之前发生过压缩（"The model does not even know there WAS a previous compaction"）**，用户被迫在「每个大任务后重开会话（丢失热上下文）」和「忍受渐进失忆」之间二选一。
  - Discussion [#17330](https://github.com/openai/codex/discussions/17330) 与社区源码摘录留档了 Codex 的官方警告文案：**"Heads up: Long threads and multiple compactions can cause the model to be less accurate. Start a..."**（长线程与多次压缩会导致模型准确度下降，请新开会话）。**核验说明**：本轮直接读取当前 `main` 分支的 `compact.rs` 未搜到该原句字符串（`less accurate`/`Heads up` 均 0 命中，可能因为版本重构后移至其它模块或已调整），因此此处如实标注该句引用自公开 Discussion/gist 留档，不冒充在最新 `compact.rs` 里逐字 grep 到。
- **OpenAI Responses API 官方压缩文档**（[Compaction](https://developers.openai.com/api/docs/guides/compaction)，已 FetchURL）：
  - 支持服务端阈值压缩 `context_management: [{ type: "compaction", compact_threshold: 200_000 }]` 与显式触发，产出加密的、**不透明（opaque, not intended to be human-interpretable）**的 `compaction` item 携带状态与推理信息继续后续轮次。
  - 官方文档明确写出两个与本报告直接相关的事实：①压缩后的窗口里**通常不只包含 compaction item，还包含上一窗口保留下来的 retained items**；②压缩窗口**会改变后续请求的前缀（"The compacted window can change the prefix for later requests"）**——官方层面直接承认压缩与前缀缓存变动的关系。

#### （3）OpenCode（`anomalyco/opencode`，235,928★ · MIT）：本轮最值得逐条精读学习的压缩工程
已直接读取其默认分支 `dev` 上的 `packages/core/src/session/compaction.ts`（65,261 字符）与 `packages/schema/src/config/compaction.ts`。它现在的版本已经远强于 2025 年旧 gist 里记录的简单 summarize 逻辑，核心设计亮点如下（**注意：只学机制思想，自研代码自写**）：

1. **可调 Buffer 与保尾 token 预算（而非死卡 20k 用户消息）**：
   - 默认 `Settings = { auto: true, keep: 15_000, background: true }`：`keep` 是**摘要旁逐字保留的最近对话 token 预算**（默认 15,000 token，可配置，通过 `Config.Compaction.Keep.tokens` 下发）。
   - `buffer`（安全余量）支持写 `"20%"` 百分比或固定 token 数；未设时 `RESERVE_SHARE = 0.15`（15%）且 `RESERVE_MIN = 16_000`（至少留 1.6 万 token）。源码注释给出实测依据：**"Single steps grew by up to ~22k tokens at p99 in real sessions"**——留 15% / ≥16k 余量是为了在真实单步增长下，到触发点时**完整未截断的原始对话依然能塞进摘要请求并原样命中缓存**，不需要砍历史。对比 Kimi 的 `max*0.85`（留 15% 大窗口空间，但有 `max-50k` 硬顶）与 KCM 的 `freeRatio 6%` 提醒（1M 下 6% = 62.9k，远大于 OpenCode 的 lead 逻辑需求，说明两者触发目的完全不同）。
2. **后台预计算摘要（Background Precompute）——把 1–3 分钟阻塞消灭于无形**：
   - 思路：到线前提前在后台把摘要写好存着，等上下文真触线时**直接原子换入已备好的摘要**（`precompute` 函数注释：*"Summarize in the background as the context nears the threshold, so automatic compaction can swap it in."*）。
   - 提前量按**摘要期间的实际 token 增长**定，而不是按窗口百分比定：
     - 常量 `PRECOMPUTE_LEAD = 60_000`。源码注释原话解释为什么：`Writing one takes 30–60 s, and in that time the conversation grows by a few thousand tokens at the median but by 25k or more one time in twenty, when large file reads arrive together. How far ahead to start depends on that growth, not on the window, so the lead is fixed.`
     - 翻译成人话：写摘要要 30–60 秒，这期间对话中位只涨几千 token，但 20 次里有 1 次因为大文件一起读会涨 25k+，所以**提前量取决于这段时间涨多少，跟你的窗口是 200k 还是 1M 没关系，固定 60k**。
   - **缓存寿命闸门（`CACHE_LIFETIME` / `CACHE_MARGIN`）——防冷缓存烧钱预计算**：
     - `CACHE_LIFETIME = 5 * 60_000`（5 分钟，注释说明除非模型自设 `cache.ttl` 否则缓存这么久过期）；`CACHE_MARGIN = 30_000`（30 秒）。
     - 启动后台预计算前检查：自最近一次响应以来的时间 `age` 若超过 `cacheLifetime - CACHE_MARGIN`（即缓存只剩不到 30 秒寿命，很可能马上冷却）→ **不启动预计算**（`return`），避免刚花 30–60 秒生成摘要、却先把 80 万 token 缓存前缀重读一遍的亏本买卖。
   - **防过期/防膨胀换入与失败熔断**：
     - `PRECOMPUTED_TAIL_SHARE = 0.4`：后台预计算时存了当时的 `keepID`，换入时检查从 `keepID` 到现在的 verbatim tail 长度是否超预算的 40%——超过说明预计算之后上下文涨太多了，旧摘要配不上现在的尾部，**弃用预计算改为现场重新总结**，保证换入上下文不会超过预算的约 2/3。
     - `PRECOMPUTE_MAX_FAILURES = 2`：后台摘要连续失败 2 次后，到下一次压缩前不再启动新的后台预计算（防止后台默默反复失败烧 token）。
3. **反膨胀的 7 段结构化模板 + 增量对账更新规则 + 历史包袱重写（含官方踩坑注释）**：
   - `SUMMARY_TEMPLATE` 固定 7 段（不适用的段可省）：`## Objective`（1–2 句）/ `## Requirements`（用户定的约束、偏好、范围边界）/ `## Decisions`（已定决策及原因）/ `## Work State`（拆成 `Completed` / `Active` / `Blocked` 子项）/ `## Next Move`（有序下一步）/ `## Relevant Files`（**最多列 15 个最重要的文件/目录，按重要性排序，不要罗列所有读过的文件**，每条附一句为什么重要）/ `## Important Context`（下一步离开它就干不了、又不容易自己查到的硬事实）。
   - `SUMMARY_RULES`（**每条都值得写进 Kimi 的 `/compact <instruction>` 里**）：
     - 简洁单行短 bullet，不写散文长段落、不嵌套列表；
     - **优先短引用而非详细复述；下一步能从代码或列出的文件里查到的信息，完全可以不写进摘要**；
     - 保留精确的文件路径、符号名、命令、报错字符串、URL 和标识符；
     - **只带仍然未回答或仍需行动的用户问题/请求；新历史里已经答完或解决掉的绝不重复带入**（若必须带未决请求，原样引用精确措辞）；
     - 保留 consequential 工作流状态（改动处于未提交 uncommitted、已提交 committed、已推送 pushed、评审中还是已合并 merged）；
     - 不要在摘要里提「摘要过程」或「上下文被压缩过」这件事本身。
   - 明确指令把非用户给定的环境噪音挡在摘要外：`SUMMARY_RULES` 前的 shared 规则写明「Summarize only what the user and the assistant said and did. Leave out instructions and setup... such as `AGENTS.md`... The next agent receives current versions of all of these separately.」（**AGENTS.md/仓库规范下一轮会自动以最新版本注入，不必再花摘要 token 复述一遍！** 这一点 Kimi 的摘要也很容易犯——把 AGENTS.md 内容复述进摘要，既占 token 又会造成旧版规范残留）。同时要求不带 wrapper 标签（`<conversation-checkpoint>` 等）和开场白。
   - **源码自曝「累加式摘要膨胀」历史 Bug（注释提到 issue #48058，2026-09）**：
     - `buildPrompt(update=true)` 里注释原话：*"Before #48058 (Sep 2026), summaries kept nearly everything: every file touched, per-edit changelogs, restated AGENTS.md conventions, and an 'Additional Context' section that grew on every update. The preserve-first update prompt would carry that detail forward indefinitely..."*
     - 他们的修法非常值得 Kimi 侧借鉴：①更新规则改为「**新历史优先（Newer history always takes precedence）**，旧信息仅在不与新历史冲突/不被取代/不使过期时保留；对继续干活不再相关的内容可以删」；②对账 Work State 和 Next Move（完成的移出 Active、删已解决 blocker 和已答问题）；③**对旧版高详细度格式写出来的 checkpoint 强制做一次降详细度重写（`legacy` 分支）**，把它压回当前紧凑标准，之后才能稳定不再膨胀。
   - **与 Kimi 落地的差异（关键现实约束）**：OpenCode 是自己掌控 harness 和消息队列，所以能**后台预生成摘要并在触线时原子替换历史**。而我们是 Kimi Code 外部的插件/官方插件扩展，**官方并没有开放「后台预生成摘要然后无感替换主会话历史」的公开接口**（只有官方自己的 `:compact` 触发命令和 `/compact` 指令）。所以 OpenCode 的后台预计算**不能直接照搬成插件后台偷跑模型调用**（那既违背「不自动触发模型调用」的红线，也无法替换宿主历史）。我们吸收的是它的**三个可迁移精华**：①提前量按「压缩耗时期间的 p90 上下文增量」定而非固定百分比；②缓存剩余寿命闸门决定「现在压贵不贵」；③把那套 7 段反膨胀 `SUMMARY_RULES` 浓缩进我们给用户生成的 **`/compact <instruction>` 自定义指令**里，让官方手动/预约压缩时按反膨胀规则写摘要。

#### （4）Gemini CLI（`google-gemini/gemini-cli`，110,227★ · Apache-2.0）：工具输出先瘦身 + 压缩防膨胀闸门 + 自检
已实读 `packages/core/src/context/chatCompressionService.ts`（31,310 字符）与 `contextCompressionService.ts`：
- **更早触发阈值 + 分层保留**：`DEFAULT_COMPRESSION_TOKEN_THRESHOLD = 0.5`（压缩阈值为窗口 50%，远高于「憋到 85%」的做法，但注意 Gemini 配套保留了大量原文尾部）；`COMPRESSION_PRESERVE_THRESHOLD = 0.3`（最近 30% 的对话历史逐字保留）；`RECENT_TURNS_PROTECTED = 3`（最近 3 轮工具响应完整保真）；`COMPRESSION_FUNCTION_RESPONSE_TOKEN_BUDGET = 50_000`（保留历史里工具响应的 token 预算 5 万）。`findCompressSplitPoint` 从最新往最旧累计工具响应 token，在预算内切分，不拆散工具调用与结果配对。
- **先做零模型成本的确定性工具输出折叠（`collapseOlderFunctionResponses`）**：当历史字节大小超过 `COLLAPSE_HISTORY_BYTE_THRESHOLD` 时，**即使 token 估算还没到模型压缩阈值**，也会先把较早的 functionResponse 折叠/截断（受 `getTruncateToolOutputThreshold()` 约束，单条旧响应有字节上限如 2KB 级注释；检索类豁免工具累计不超过 `MAX_EXEMPT_RETRIEVAL_HISTORY_BYTES = 64KB`，最近受保护轮次不动；丢弃二进制内容用明确 `[Binary content omitted...]` 标记替换）。这印证了 Anthropic 说的「工具结果清理是最轻、最安全的压缩第一刀」。
- **旧快照锚定（`anchorInstruction`）**：若历史里已有 `<state_snapshot>`，给摘要模型的指令是：`A previous <state_snapshot> exists in the history. You MUST integrate all still-relevant information from that snapshot into the new one, updating it with the more recent events. Do not lose established constraints or critical knowledge.`（整合仍然相关的旧快照并用近期事件更新，不丢既定约束）。
- **Phase 3：Probe 自检（Self-Correction）与防膨胀硬闸门**：
  - Phase 3 会把 `historyForSummarizer + [model: 刚生成的 summary] + 批评提示` 再发一次轻量模型调用（`LlmRole.UTILITY_COMPRESSOR`，`promptId: promptId-verify`），提示词要求它**批判性评估刚生成的 `<state_snapshot>` 是否漏掉了具体技术细节、文件路径、工具结果或用户约束**，有遗漏就输出 FINAL 改进版，没遗漏就原样复述一遍。若返回为空，报 `COMPRESSION_FAILED_EMPTY_SUMMARY` 并放弃压缩。
  - **防膨胀硬闸门（`COMPRESSION_FAILED_INFLATED_TOKEN_COUNT`）**：拿到 `finalSummary` 后构造完整新初始历史并调 `calculateRequestTokenCount` 算真实 token 数 `newTokenCount`，**如果 `newTokenCount > originalTokenCount`（压完反而更大），直接返回 `newHistory: null` 不应用这次压缩**！
  - **对 Kimi 自研插件的取舍建议**：Kimi 官方 harness 内部我们改不了（它自己执行压缩请求），所以 Gemini 的 Phase 3 自检不能直接塞进官方压缩流程；但①**「工具结果先清理」思想**可以转化为给用户的日常防膨胀建议（用子代理/ `/btw` 隔离大输出探索、少读无关大文件）；②**「压缩后必须验证有没有省下来」思想**可以直接用于自研账本统计——在 `PostCompact` 或 `context.apply_compaction` 后检查 `tokensAfter / tokensBefore` 比值，若一次压缩压完根本没降多少（例如压缩比 >30%，说明切点/尾部保留异常或摘要爆炸）就在看板「压缩复盘」里标记出来供用户复盘。

#### （5）Cline（`cline/cline`，72,341★ · Apache-2.0）：真压缩与字面量命令的坑
- 已实读 `apps/vscode/src/core/controller/slash/condense.ts`（680 字符全文）与 `newTask.ts`：
  - `condense.ts` 文件头注释记录了一个真实 Bug（`CLINE-2503`）：旧版 `/condense` 把字面文本 `/compact` 当普通 prompt 发给模型，结果模型**即兴编了一段假总结，而真实上下文根本没有被压缩**（*"The model does not treat `/compact` as a command, so the old behavior produced an improvised fake summary without actually compacting the context"*），后来改为调用 SDK 的 `controller.compactTask()` 真正触发压缩生命周期。
  - **对 KCM 自研插件的直接警示**：在 Kimi Code 中，只有用户真正在输入框作为斜杠命令提交 `/compact ...`（由客户端解析为压缩指令）才会走官方压缩；如果把「/compact ...」混在一大段普通中文指令里发出去，模型只会把它当文本回答！KCM 现行把 `/compact ...` 放在草稿开头是对的（客户端能识别开头 slash 命令），自研交接草稿里则**千万不要把 `/compact` 字样放在非命令意图的首行**，以免用户粘贴交接草稿到新会话时被误解析成压缩命令！这是一个非常细节但真实重要的交互坑——**交接草稿第一行应是普通 Markdown 标题或「请按以下交接继续工作：」，绝不能以 `/` 开头！**

#### （6）Anthropic 官方上下文工程与 Harness 实验（含模型代际自我修正，价值极高）
- 一手文章 1：[Effective Context Engineering for AI Agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)（2025-09，已 FetchURL 全文）：
  - 提出 **context rot**：needle-in-a-haystack 研究表明 token 数量增加时模型准确回忆能力下降，Transformer 的 n² 注意力关系使「注意力预算」成为稀缺资源——**context 是边际收益递减的有限资源**。
  - 三种长程任务策略的**适用场景分工**（官方明确对比表式结论）：
    - **Compaction**：保持对话流连续（*"maintains conversational flow for tasks requiring extensive back-and-forth"*）——Claude Code 保留架构决策、未解决 bug、实现细节并附上最近访问的 5 个文件；建议调提示词时**先最大化召回（recall），再迭代提高精确度（precision）删冗余**；指出**清理工具结果（tool result clearing）是最安全、最轻量的压缩**。
    - **Structured Note-Taking（结构化笔记 / agentic memory）**：定期把笔记持久化到上下文外的文件（如 `NOTES.md`、memory tool），上下文重置后读回笔记继续数小时任务——**最适合里程碑清晰的迭代式开发（excels for iterative development with clear milestones）**。
    - **Sub-agent architectures（子代理隔离）**：主代理拿高层计划，子代理用干净上下文做深读/探索（可消耗数万 token），只返回 **1,000–2,000 token** 的蒸馏结论——**最适合可并行的复杂研究/检索分析**。这解释了为什么 KCM 账本里主会话 `wire.jsonl` 不混子代理正文（子代理只把 `resultSummary` 返回给主会话）本身就是抗 context rot 的设计。
  - **Just-in-time context（按需检索）**：上下文里只放轻量标识符（文件路径、查询语句、URL），运行到需要时再用工具拉取，而不是预先把所有可能相关的东西塞进去；用渐进披露（progressive disclosure）让 agent 自己探索发现。
- 一手文章 2：[Harness design for long-running application development](https://www.anthropic.com/engineering/harness-design-long-running-apps)（初版 2026-03-24，页面 2026-10-18 更新，已 FetchURL 全文）：
  - 早期实验用 Sonnet 4.5 时发现 **"context anxiety"（上下文焦虑）**：模型接近自己以为的上下文上限时会**提前草草收尾工作**。解决办法是 **Context resets（彻底清空上下文开新 agent）+ structured handoff（结构化交接产物）**，并明确指出：*"While compaction preserves continuity, it doesn't give the agent a clean slate, which means context anxiety can still persist."*（压缩保住了连续性，但没给模型一张干净的白纸，context anxiety 仍可能存在）。
  - **关键自我修正（必须如实写进报告，不能只挑前半句支持自己观点）**：同一篇官方文章后段明确写——换用 **Opus 4.5** 后，context anxiety 基本被模型自身消除（*"Opus 4.5 largely removed that behavior on its own, so I was able to drop context resets from this harness entirely"*），他们**去掉了 context resets，改回一个连续会话跑完整个构建、用自动 compaction 应对增长**；到 **Opus 4.6** 时又因为模型长上下文检索与规划能力提升，把 harness 里的 sprint 分解结构都删掉简化了（结论：*"every component in a harness encodes an assumption about what the model can't do on its own... those assumptions can quickly go stale as models improve"*）。
  - **对 KCM 自研插件的深刻启示**：
    1. 「压几次新开」不是放之四海皆准的宗教——**它高度依赖当前模型的长上下文行为特性**。Sonnet 4.5 时代新开重置不可或缺；更强的模型在单次连续压缩下反而更连贯。
    2. 因此自研插件的决策器**不能把阈值写死成不可调常量**，而要做成「有明确默认值（按 Kimi K3/K3.1 Pro/K3.2 Flash 实测校准）+ 暴露策略档位（`稳健连续` / `均衡（默认）` / `激进省流`）+ 按模型别名记忆适配」的可调系统；并且未来判断「值不值得新开」时，除了 token 账，还应观察「压缩后模型是否更容易重复已做工作/遗忘路径」的行为信号（见 4.5.5 影子评估指标）。
- 旁证：[Chroma Technical Report: Context Rot](https://www.trychroma.com/research/context-rot)（2025-07-14，Kelly Hong / Anton Troynikov 等）评估 18 个主流模型，结论是指令遵循/检索类任务的表现随输入长度增长普遍下降（即使在远未到窗口物理上限的位置）。以及 [OpenAI 官方 Model Spec/实践与 Amp 引用的《200k Tokens Is Plenty》](https://ampcode.com/guides/context-management)（Amp 指南文末延伸阅读即指向此文）——都在强调「更少的上下文通常带来更高质量，专注 > 冗长」。

#### （7）Anchored Structured Context Compaction 与 OpenClaw 实测回放（用证据破除「换个固定模板就能解决一切」的幻觉）
- 来源：[Awesome Agentic Patterns — Anchored Structured Context Compaction](https://agentic-patterns.com/patterns/anchored-structured-context-compaction/)（2026-12-12 更新，作者 Nikola Balic，已 FetchURL 全文；其引用的上游实现为 MIT 许可的 `openclaw/openclaw` 仓库提交 `c8f846db87bea6926e97d940eb772b07e619e6da`——**注**：直接 FetchURL 该 GitHub commit diff 页时返回渲染内容只含文件统计列表，未完整渲染 commit message，故下列回放数字按该模式页披露口径引用并标明样本局限）。
- **模式设计**：
  - 四段锚定状态块：`Immutable Goal & Hard Constraints`（目标与硬约束由 **harness 代码从用户原话逐字复制，摘要模型永远不许改写它**）、`Verified Facts & Decisions`（已定决策+理由、失败过的方案及原因，避免重开已关闭议题/重试已失败方案）、`Artifact Registry`（精确文件路径、记录 ID、schema 版本、URL——**由代码从工具结果里提取，不靠摘要模型的记忆**）、`Completed Steps & Open Blockers`。
  - 每次压缩只做 **增量合并（Merge only the new span）**：把「当前块 + 本次被逐出的新增历史片段」交给模型合并更新，而不是把全部历史重写一篇；切块严格按 turn 边界切，绝不切断 tool call 与对应 tool result；块本身设 token 预算，超预算把陈旧细节归档到外部文件只留指针（archive stale detail to files）。
- **最有价值的部分——它自己公布的「诚实证据等级（Evidence Grade: medium）与最新回放数据」**：
  - 在 Claude Opus 5.5 上对生产会话做回放（探针问题测试压缩后的记忆）：
    - 固定分区 checkpoint 块把探针召回从 **51.2% 提升到 55.4%**（有提升，但幅度不算巨大）；
    - **加上对落盘历史存储的查找（lookup of the stored history）后，召回升到 68.9%**（从 +4.2 个百分点变成 +17.7 个百分点——**真正大幅挽回事实的不是模板本身，而是磁盘原文指针 + 按需回查**！）；
    - 在留出窗口（held-out windows）上，三次压缩后「第一个窗口的事实」保留率，旧自由摘要只有 **16.3%**，固定块也只有 **15.0%**（作者诚实注明：这些留出链全部来自**同一个会话**，样本非常窄，不能外推，但足以说明「摘要的摘要」三次以后早期细节流失是物理规律级别地严重）。
  - 文中还明确指出三大失效模式：①**迭代摘要漂移（Iterative summarization drift）**——精确字符串和负面结论（「方法 X 因为 Y 失败过」）最先消失，路径变成「配置文件」这样的模糊词；②**约束被摘要抹掉**——早期用户定的规则被摘要模型判成低信号删掉；③**块膨胀（Block bloat）**——只合并不清理时，10 次以上压缩后状态块自己就把窗口填满，反而导致**压缩越来越频繁**！
  - **对本项目的落地启示（非常直接）**：
    1. Kimi 官方压缩后自带的 `Context Recovery` 页脚，本质就是这个模式里「召回跃升到 68.9% 的落盘历史指针」——官方已经做了对的一半（留了指针），另一半没做好的地方在于**把大量旧用户原话和不断膨胀的自由摘要留在了活动上下文里**。
    2. 我们做「新开会话 + 本地一键交接草稿」时，**把「代码确定性收集的精确文件路径清单 + 保留的原会话 `wire.jsonl` 只读指针」作为标配写进草稿**——这样新会话既有干净的起点（没有旧摘要层层套娃），又继承了「原对话一字未丢、随时可按需 Grep 回查」的磁盘恢复能力（在磁盘上按 sessionId 组织的只读 `wire.jsonl` 天然就是完整、append-only 的事件溯源日志）。
    3. 对「仍需原地压缩」的场景，给用户生成的 `/compact <instruction>` 里明确注入「**未完成请求原样保留、已解决项删除、失败方案连同原因保留、精确路径/命令/错误码不模糊化、控制篇幅不超过约 1500–2500 字**」——用 OpenCode 的规则治 Kimi 自由摘要的膨胀，用 Anchored 的思想保精确标识符。

---

### 4.5 自研压缩与续命决策算法（给老板的明确答案与完整规则）

#### 4.5.0 一句话总原则（必须先理解的现实前提）
> **Kimi Code 官方什么时候触发自动压缩（默认 85% 触发线），我们的外部插件改不了、也不应该去改（不修改 `config.toml [loop_control]`）。插件真正能优化的，是在官方替你压缩之前，替你算清楚「这一次到底值不值得干预、该用哪种方式续命」，并帮你把交接/压缩草稿准备好。**

所以新算法不再是「离 85% 还差 6% 时弹个按钮叫你按 `/compact`」，而是**「续命策略决策器（Context Continuation Router）」**。它先给出当前最推荐的**主行动**，并且**明确区分「准备交接文档」和「带交接去新开」**——决策器主输出为以下**五种互斥状态之一**：

| 决策输出 `action`（=`primary`） | 含义与对当前会话的影响 | 何时推荐（默认 `balanced` 档） | 提示 UI 与按钮组 |
|---|---|---|---|
| `none`（继续跑/静默） | 上下文充足、刚压完保护期或无高危，不打断当前会话 | P0 抑制态、P6 常规态 | 零自动弹出的压缩提示 UI；**左栏额度卡上仍保留常设安静的「交接文档」手动小按钮随时可点** |
| `prepare_handoff`（**准备交接文档**，v2 新增） | **旁路准备保险**：本地代码生成交接文档（复制剪贴板 + 备份到插件数据目录 `.md` 文件），**0 模型调用、不改上下文、不切会话、不打断当前任务**；后续可点「刷新交接文档」重算最新文件/命令状态 | **所有 5h 高危场景（`quotaHigh5h=true`）无论是否临近压缩触发线都主推此项**（P1、P2） | 出现安静提示行/卡片：主按钮「一键生成交接文档（不影响当前会话）」；次按钮按 `secondary`（`quota_only`→「查看配速与渠道」；`handoff_new`→「带交接去新会话」）。生成后反馈已保存位置与「刷新」入口，**不自动点新建会话、不自动发消息** |
| `compact_focused`（原地定向压缩） | 建议带具体事实锚点与反膨胀指令的 `/compact` 草稿（用户审阅后手发） | **仅限非 5h 高危场景**：非 5h 高危的第 1–2 次压缩临近线（P5a/P5b）等 | 轻提示行：主按钮「填入定向 `/compact` 草稿」，次按钮「生成/准备交接文档」 |
| `handoff_new`（带交接去新开会话） | 在交接文档基础上明确走向「换一个新会话/换余量更足渠道继续」的指引（仍不自动发送，预填草稿须过守卫） | 阶段已收口且上下文已明显累积（P4）；多次压缩临近且用户想直接换窗的场景 | 轻提示行：主按钮「生成新会话交接草稿并指引新开」，次按钮按 `secondary` |
| `quota_only`（仅额度配速提示） | 只谈 5h/月配速与重置/渠道切换，不谈压缩 | 作为 P1（5h 高危未近压缩线）的**次按钮**或其它额度查看入口（5h 高危下主推荐已升级为更实用的 `prepare_handoff`） | 只显示「查看配速与渠道 / 等重置」建议，**绝不建议压缩上下文** |

> **为什么「准备交接文档」要独立于「立即新开」（v2 核心认知升级）**：此前把生成交接草稿绑死在「新开」动作上，导致「还没临近压缩线」时不敢推交接（怕逼用户白丢上下文）。事实上**生成交接文档是零副作用的旁路动作**：原会话可以继续跑、上下文一点没变，你只是手里多备了一份随时能用的交接说明。它跟「原地继续干」「等窗口重置」「换渠道」都能**同时进行，完全不互斥**。
> **另外两条不变的原则**：①「上下文占用高」和「5h 额度快耗尽」是两回事——压缩 4 万的上下文省不了多少 5h 额度，压缩本身还烧 token；②**5h 高危下推荐位不推原地压缩**（见 4.3.3 源码证据：配额耗尽 `retryable=false` 直接失败），原地压缩只保留在非 5h 高危的算法推荐位，以及左栏/看板常设的手动工具入口（供已开加油包且缓存热、明确想留原会话的用户自取）。

---

#### 4.5.1 必须先补的账本与状态字段（纯函数 fold，TDD 可单测）

在现有 `wire-ledger.js` 基础上（未来实施时改，本轮只出契约设计）扩展 `summary.context` 结构：

```ts
// ContextContinuationState（会话级，main 代理口径，持久化到 IndexedDB 游标账本，schemaVersion 升级一次）
{
  compactionCount: number,            // 本会话当前上下文链上累计压缩次数（遇 context.clear 清零此链计数，另记 totalCompactions 历史总次数）
  totalCompactions: number,           // 本 sessionId 整个生命周期压缩总次数
  lastCompactionAt: number | null,    // 最近一次 context.apply_compaction 时间戳
  lastCompactionSource: 'auto' | 'manual' | 'unknown',
  lastCompactionInstruction: boolean, // 上次压缩是否带用户自定义 instruction
  lastTokensBefore: number | null,
  lastTokensAfter: number | null,     // 上次压缩事件 tokensAfter
  lastKeptUserMessageCount: number | null,
  baselineMeasuredAfterComp: number | null, // 压缩后第一次 token_counting.measured 的 tokens（更贴近真实起点）
  recentCompactions: Array<{           // 最近 ≤12 次压缩环形记录（用于展示代际基线抬升，不无限增长）
    time: number, source: string, tokensBefore: number | null, tokensAfter: number | null,
    keptUsers: number | null, durationMs: number | null,
    nonCacheInputTokens: number | null, cacheReadTokens: number | null, outputTokens: number | null
  }>,
  compactionsSinceLastPromptBoundary: number, // 当前用户大任务阶段内已压缩次数（用户发送新 prompt 时不直接清零，结合 taskBoundary 判；遇 context.clear 清零）
  lastTurnPromptAt: number | null,    // 最近一次用户 turn.prompt 时间（注意与模型请求 lastRequestAt 区分）
  turnInputDeltasAll: number[],       // 最近 ≤30 个主 turn 请求的真实输入环比增量（用于估保守余量，剔除负差与压缩回落点本身）
  p90StepDelta: number | null,        // 上述正增量序列的 P90（保守单步增长，不再只看中位数；样本 <5 个时回退默认 20_000）
  pendingCompactInstructionQueued: boolean, // 是否已观测到预约中的 /compact（pending_compaction / hasPendingCompaction）
  lastCompactAttemptSuggestedAt: number | null // 插件上次弹续命建议的时间（用于用户忽略后免打扰冷却）
}
```

字段来源与坑规避：
- `compactionCount` / `lastKeptUserMessageCount` / `recentCompactions` 直接 fold `context.apply_compaction`（官方事件 schema 里已有这些字段，只是现有 ledger 没读）。
- `source`（`auto`/`manual`）在 `full_compaction.begin` 事件上（本机实测 `source` 值为 `auto`/`manual`），用「最近一次早于 `apply_compaction` 且在 20 分钟内的 `begin`」配对；`full_compaction.begin` 的 `instruction` 非空字符串 → `lastCompactionInstruction = true`。
- 压缩调用的四桶消耗直接 fold `usageScope === 'session'` 的 `usage.record`（本机实测 31/31 严格 1:1，回退逻辑同样按 `begin` 行号区间归属，避免跨周期串账）。
- 注意 `/undo`：官方文档说明「上次压缩之前的 prompt 不可 undo，代码改动不回滚」。若 wire 出现 `context.undo`，不要减少历史 `totalCompactions`（因为压缩仍然发生过、成本已经花过），但若 `context.clear` 发生则重置当前活动链的 `compactionCount = 0`（新上下文链）。本机当前 123 个主会话中 `context.clear` 事件为 0（`/new` 是直接建新会话目录与新 `wire.jsonl`）。

#### 4.5.2 上下文真实占用 `contextUsed` 的取值优先级（与现行保持一致的正确部分）
延续 `reminder.js` 已验证正确的同源优先级：
1. 官方 `context/summary` 返回的同精度整数配对 `nativeContext.tokens.used` 与 `nativeContext.tokens.max`（最新鲜，带 `measuredAt` 新鲜度检查，若拉取失败或超 5 分钟未更新则降级）；
2. 实时 bridge 圆环快照 `liveRingUsage.used/max`；
3. wire 账本最近 `measuredTokens` / `lastInputTokens`（按时间最新者，且 `time > lastCompactionAt` 优先，避免拿压缩前的旧 measured 冒充压缩后占用——**这点很关键**：现有 `resolveContextTokens` 按时间排没错，但如果压缩后还没产生新的 measured，`contextSummary.tokens` 还停在压缩前的 89 万！必须保证当 `lastCompactionAt > tokenTimestamp` 时优先用 `compactionTokensAfter` 或触发一次 `readContextSummary` 刷新，否则刚压完还会误判「上下文 85% 继续弹压缩药丸」！**这是现行代码另一个潜在 bug 级隐患**：`reminder.js:111-130` 优先取 `input.tokensUsed`（上游传入）或 `contextSummary` 按时间最新候选，若 `input.nativeContext` 和 `liveRingUsage` 都为空而调用方传了缓存的旧 `tokensUsed`，压缩后 1 分钟内都可能显示旧占用）。统一的清洗与 DOM 兜底规则已在 **4.5.4 步骤 0 第 1 条**用精确表达式定义（并配 7.4 第 1 条测试锁定），实现时以该公式为唯一准绳。

#### 4.5.3 决策输入信号（全部本地计算，不注入模型、不发额外 LLM 请求）

| 信号 | 计算方式 | 取值/边界 |
|---|---|---|
| `budget` | `computeCompactionBudget({ tokensUsed, maxTokens, loopControl })`（沿用现行正确的原生公式） | 含 `freeSpace`、`freeRatio = freeSpace / max`、`triggerRatioUsed = used / triggerTokens` |
| `modelKind` | 现有 `pricing.js` 的 `modelKindOf(modelAlias)` | `'subscription'` / `'priced'` / `'unpriced'` |
| `cacheWarmth` | **真正用起来**（修现行闲置缺陷）：仅 `subscription` 时按 `idleMs = now - lastTurnRequestAt`（`lastTurnRequestAt` 只用 `usageScope === 'turn'` 的主代理请求，不含压缩 `session` 调用和 `prediction`，防止压缩动作本身伪造主会话缓存保温——DESIGN §10.5 已验证此规则正确） | `<25m` → `'warm'`；`25–30m` → `'edge'`；`≥30m` → `'cool'`；非订阅/无时间 → `'na'`。**同时结合最近一次请求的实测命中率 `lastCacheHitRatio` 交叉校正**：若 `idleMs < 25m` 但上一次 `lastCacheHitRatio` 已经 `<0.5`（说明前缀因其它原因已断，比如刚切过模型或上下文被外力改动），标为 `'broken'`（前缀已断）而非盲信时间 `'warm'` |
| `quotaHigh5h`（订阅 5h 高危布尔量，唯一命名） | 现有 `computeWindowPace` 输出 + 官方 5h 已用百分比 `fiveHourPct` | 布尔公式见 4.5.4 步骤 0 统一定义：`fiveHourPct >= 80`（对齐官方 Console 在 >80% 提示购买加油包的口径）或（`paceKnown && risk` 且按燃尽速率预计在 ≤45 分钟内触限，且 `fiveHourPct >= 50`）；**4.5 决策器与 5.4 输入框额度提示共用同一个 `quotaHigh5h` 函数**，保证算法说高危时 UI 一定同步、不分叉 |
| `taskBoundary`（阶段收口信号） | **纯本地可解释启发式打分**（0–5 分，≥3 分判为「阶段已收口/宜切分」），只读事件元数据与状态、**不把对话正文写入持久账本**： | 打分项（满分 5）：①当前 agent 空闲（`busyPhase === 'idle'` 或无 `openTurn`）且最近一个已完成 turn 的 `finishReason` 正常非中断（+1）；②近 2 个已完成 turn 内出现了验证通过类工具结果信号（Bash 跑 `npm test`/`pytest`/`lint`/`build`/`doctor` 退出码 0，或 git `commit` 成功退出码 0）（+1.5）；③TODO/计划状态无未完成项（若本地可读 todo 状态或回复尾状态明确全 done）（+1）；④用户最近一条 `turn.prompt` 明显是新话题/新任务起点（启发：与当前 `cwd` 文件编辑链无延续、或带「接下来/下一个需求/另外/现在改做」等切换词，弱信号只加 0.5，**拿不准绝不硬猜**，UI 同时给「一键纠正」按钮）（+0.5~1）；⑤距上次模型请求已空闲 ≥20 分钟且上一轮已完整结束（任务自然暂停窗口，+1）。**若当前 turn 正在流式生成中（busy）→ `taskBoundary` 强制判「未收口」**，因为中途打断交接会丢在途进度 |
| `compactionPhase` / 冷却态 | 来自 bridge `full_compaction.begin` / `context.apply_compaction` / `full_compaction.complete` + `hasPendingCompaction` | `compactionPhase` 枚举严格为 `'idle' \| 'queued' \| 'compacting'`（与现行 `entry.js` 状态一致）；压缩后冷却**不混入该枚举**，统一由 4.5.4 的 `inCooldown` 纯函数布尔量表达 |
| 用户忽略冷却 | 记录用户上次对同类提示点「忽略/关闭」的时间 | 同一档位提醒被用户手动关闭后，**在上下文再涨 `+5% max`（或 20 分钟）之前不再自动弹出同一档位提示**，但主按钮入口仍可在手动查看配额卡时找到。绝不对着用户反复弹窗 |

#### 4.5.4 决策规则树（纯函数、参数结构化、严格短路且数学完备）

> 设计目标：让实现者把本节直接翻译成 TypeScript/JavaScript 纯函数时**只有一种译法**——所有中间量先算成单一布尔/数值符号，规则表自上而下短路、第一条命中即返回；每条规则显式给出 `primary` 与 `secondary`，**不存在不可达分支，也不存在「两个并列不知道主选谁」的模糊态**。所有阈值全部来自 `policy` 参数对象，不写死在 if 语句里。

**函数签名与返回契约**：
`decideContinuation(rawInput, now, policy = CONTINUATION_POLICIES.balanced)` 返回：
`{ action, primary, secondary, reasonCodes, metrics }`
- `primary`：唯一首选动作枚举 **`'none' | 'quota_only' | 'prepare_handoff' | 'compact_focused' | 'handoff_new'`**（共 5 个合法值，`v2` 新增 `prepare_handoff`）；`action` 恒等于 `primary`。
- `secondary`：一个明确的备选动作枚举（同上五种之一）或 `null`。
- UI 渲染契约（**主按钮样式只绑定 `primary`**）：
  - `primary === 'none'` → 自动弹出的压缩/交接提示行零 DOM（左栏额度卡常设「交接文档」手动小按钮不受影响，始终可用）；
  - `primary === 'quota_only'` → 提示行只展示额度配速建议与「查看渠道与配速」按钮（**绝不显示压缩按钮**）；
  - **`primary === 'prepare_handoff'` → 主按钮「一键生成交接文档（不影响当前会话）」**：点击后纯本地生成草稿，**复制到剪贴板 + 原子写入插件数据目录备份文件**（`~/.kimi-code/<自有插件id>/handoffs/<时间戳>-<shortSid>.md`），toast 提示「交接文档已备好（已复制并保存到本地文件），当前会话可继续；需要换窗/换渠道时粘贴即可」，并在提示行保留一个轻量「刷新交接文档」按钮（重算最新文件清单/命令退出码，同样 0 模型调用）与「查看全文」预览（预览面板内再提供「预填到新会话草稿」可选出口，走 4.6 路由守卫）。**整个 `prepare_handoff` 主按钮流程绝不调用模型、绝不触发发送、绝不自动切换会话、绝不覆盖输入框已有草稿**；次按钮按 `secondary` 渲染（`'handoff_new'` → 「带交接去新会话/换渠道」；`'quota_only'` → 「查看配速与渠道」）；
  - `primary === 'compact_focused'` → 主按钮「填入定向 `/compact` 草稿」，次按钮按 `secondary` 渲染（`'handoff_new'` 或 `'prepare_handoff'` → 「准备交接文档」）；
  - `primary === 'handoff_new'` → 主按钮「一键生成新会话交接草稿并指引新开」，次按钮按 `secondary` 渲染（`'prepare_handoff'` → 「只生成交接文档不新开」，`'compact_focused'` → 「仍要原地定向压缩」，`'none'` → 「继续当前任务（本次忽略）」）。

**步骤 0：统一中间量定义（在进入 P0 之前按 0→5 顺序算完，所有规则只引用这里产出的符号）**

0. **宿主返回对象 → 规则符号字段映射（先拆包成标量，防止把对象当字符串比较或把绝对时间戳当间隔）**：
   - 输入参数里传入的是**原始返回对象**：`pace`（`computeWindowPace(...)` 返回对象）与 `cacheWarmthObj`（自研版 `computeCacheWarmth(...)` 返回对象）。先显式映射出本函数内部使用的标量：
     ```js
     // pace 的真实字段（核对 src/usage-center/quota-pace.js:96-106）：{ usedPct, elapsedRatio, resetInMs, paceRatio, paceKnown, risk, projectedExhaustMs, projectedAtResetPct, remainingPct }
     // 注意 projectedExhaustMs 是绝对 epoch 毫秒时间戳（now + remainingPct/pctPerMs），不是「距触限毫秒数」，必须减 now；Infinity/NaN 归一为 null
     const paceKnown = pace?.paceKnown === true;
     const paceRisk = pace?.risk === true;
     const projectedExhaustInMs = (typeof pace?.projectedExhaustMs === 'number' && Number.isFinite(pace.projectedExhaustMs))
       ? (pace.projectedExhaustMs - now) : null;
     // cacheWarmthObj 的真实结构（核对 src/usage-center/reminder.js:59-72）：{ state, idleMs, lastCacheHitRatio }
     // 自研扩展后的 state 枚举：'warm' | 'edge' | 'cool' | 'broken' | 'na'（非订阅或缺时间='na'，前缀断流交叉校正='broken'）
     const cacheWarmthState = typeof cacheWarmthObj?.state === 'string' ? cacheWarmthObj.state : 'na';
     ```
   - 以下规则表、7.4 测试与 5.4 UI **只使用映射后的标量符号**（`paceKnown`、`paceRisk`、`projectedExhaustInMs`、`cacheWarmthState`），绝不直接拿 `cacheWarmthObj` 对象去 `=== 'warm'`，也不直接拿 `projectedExhaustMs` 绝对时间戳去和 `45 * 60_000` 比较。
1. **陈旧用量清洗（先于一切预算计算，防拿压缩前旧数误报）**：设候选用量为 `rawUsed`、其采样时间为 `tokenSampleAt`（优先级同 4.5.2：新鲜 `nativeContext.tokens.used` > `liveRingUsage.used` > wire `measured`；每个候选必须携带自己的时间戳）。
   - 若 `lastCompactionAt` 非空且（`tokenSampleAt` 为 `null` 或 `tokenSampleAt < lastCompactionAt`）→ 该 `rawUsed` 是**上次压缩之前**采的旧数，**立即弃用**：若 `lastTokensAfter` 为正整数则令 `used = lastTokensAfter`（后台同时异步触发一次 `readContextSummary(sessionId)` 刷新）；若 `lastTokensAfter` 也不可用则令 `used = null`。
   - 否则 `used = rawUsed`。`max = maxTokens`（同源 `tokens.max`）。
2. **预算与统一提前量**（`computeCompactionBudget` 公式同 4.1，`freeSpace = max(0, triggerTokens - used)`，`freeRatio = freeSpace / max`）：
   ```text
   若 (turnInputDeltasAll?.length ?? 0) >= 5 且 p90StepDelta 为正数:
       rawLead = min(max(round(p90StepDelta * 4), 30_000), 120_000)
       leadTokens = min(rawLead, round(max * 0.12))
   否则:
       leadTokens = min(round(policy.defaultLeadTokens), round(max * 0.06))   // 均衡档 defaultLeadTokens = 60_000
   nearTrigger = (used !== null) && (max !== null) && (max > 0) && (freeSpace <= leadTokens)
   ```
   说明：1M 窗口样本不足时 `leadTokens = min(60_000, 62_914) = 60,000`（距触发线还差 ≤6 万 token 算临近）。`leadTokens` 借鉴 OpenCode `PRECOMPUTE_LEAD`「按压缩/反应窗口期内的 token 增长定提前量、不只看百分比」的思想，但用途是**提前提醒人做选择**而非后台偷跑模型调用。
3. **订阅 5h 高危唯一布尔量 `quotaHigh5h`**（算法与 5.4 输入框提示共用同一实现）：
   `quotaHigh5h = (fiveHourPct !== null && fiveHourPct >= 80) || (paceKnown === true && paceRisk === true && projectedExhaustInMs !== null && projectedExhaustInMs <= 45 * 60_000 && fiveHourPct !== null && fiveHourPct >= 50)`
4. **压缩后冷却唯一布尔公式 `inCooldown`**（括号显式固定，只有这一种解释）：
   `inCooldown = (lastCompactionAt !== null) && ((now - lastCompactionAt) >= 0) && ((now - lastCompactionAt) < 30 * 60_000) && (used !== null) && (triggerTokens !== null) && (used < 0.45 * triggerTokens)`
   - **精确语义**：仅在「距上次压缩不足 **30 分钟**」**并且**「当前上下文仍低于压缩触发线的 **45%**」（1M 窗口约 40.1 万 token）时处于冷却。两个条件是与关系（AND），30 分钟是无条件硬上限，不存在「45 分钟上限只挂在一支上」的歧义。
   - **快涨退出机制（防过度压制）**：假如压缩后 10 分钟内模型疯狂并发读大文件，上下文从 4 万涨到了 45 万（越过 `0.45 * triggerTokens`），`inCooldown` **立即变为 `false`**，后续规则正常判断（临近触发线时照常提醒），绝不会因为「才过 10 分钟」就把真正逼近触发线的场景压掉。
5. **策略参数对象 `CONTINUATION_POLICIES`（三档全部结构化，代码里只读 `policy.*`）**：

| 参数名（`policy.*`） | `steady`（稳健连续） | `balanced`（均衡，默认推荐） | `saving`（激进省流） |
|---|---|---|---|
| `compactionCountThreshold`（P3 强推新开的已压缩次数门槛） | `3`（已压 ≥3 次才强推新开） | **`2`（已压 ≥2 次即逼近第 3 次时强推）** | `1`（已压 ≥1 次即逼近第 2 次时可推） |
| `boundaryMinRatio`（P4 阶段收口建议新开的 `used/max` 门槛） | `0.50` | **`0.35`** | `0.25` |
| `defaultLeadTokens`（样本不足时默认提前量基数） | `50_000` | **`60_000`** | `80_000` |
| `p5cPreferCompactWhenCool`（P5c 冷缓存逼近第 2 次压缩时是否偏好原地压） | `true`（原地压优先） | **`false`（新开交接优先）** | `false`（新开交接优先） |

**主规则优先级短路表（自上而下检查，第一条条件为 `true` 即返回对应行，后续行不再判断）**

| 优先级 | 精确触发条件（只引用步骤 0 已定义符号与 `policy`） | 返回 `primary`（= `action`） | 返回 `secondary` | 设计理由与展示要点 |
|---|---|---|---|---|
| **P0** | `compactionPhase === 'compacting' \|\| compactionPhase === 'queued' \|\| pendingCompactInstructionQueued === true \|\| inCooldown === true \|\| used === null \|\| max === null \|\| max <= 0` | `'none'` | `null` | 压缩中、已预约压缩、刚压完冷却期、或无可靠用量/窗口时一律不催。`queued` 态如需反馈只在左栏配额卡 tooltip 写「已预约压缩」静态小字，**绝不放填入 `/compact` 的按钮**。直接堵死「官方刚自动压完，KCM 又弹带 instruction 的 `/compact` 让上下文再压一次」的灾难，也拦截 `b903` 那种手动刚压完又裸手动压的负收益场景 |
| **P1** | `modelKind === 'subscription' && quotaHigh5h === true && nearTrigger === false` | **`'prepare_handoff'`** | `(taskBoundaryScore >= 3 && used >= policy.boundaryMinRatio * max) ? 'handoff_new' : 'quota_only'` | **5h 高危但离压缩触发线还远 → 主动推「准备交接文档」（v2 修订）**：此时不推原地压缩（省不了已消耗的 5h，还要多烧一次 ~89 万输入的压缩调用），也不必逼用户现在新开（上下文没满，新开白丢现场）。但**本地准备一份交接文档零成本零打扰**，必须主动推！文案示例：「5h 额度偏紧（已用 X%），当前会话上下文还不算满。建议先一键备好交接文档放在手边（0 token、不影响当前继续干）：万一等下撞限流或你想换渠道/等重置后接着干，直接带上它继续。」次按钮默认「查看配速与渠道」（`quota_only`）；若阶段已收口则次按钮给「带交接去新会话」（`handoff_new`）。**该行 `primary`/`secondary` 均不含 `compact_focused`** |
| **P2** | `modelKind === 'subscription' && quotaHigh5h === true && nearTrigger === true` | **`'prepare_handoff'`** | `'handoff_new'` | **5h 高危且已临近压缩触发线 → 主推「准备交接文档」而非压缩，也不硬推立刻新开（v2 修订）**：马上到触发线意味着官方随时会自动压（或你想手动压），但在 5h 高危期，任何压缩调用都极易触发限流——源码已证配额耗尽 `retryable=false` 直接失败、普通 429 也只退避几秒就放弃。因此先把交接文档备好（0 模型调用、会话原封不动）是当前最稳的动作。主按钮只生成交接文档并复制/存本地，不强制用户现在离开；次按钮为 `handoff_new`（「带交接去新会话/换余量更足渠道」，附提示「新开不退回已消耗 5h，但省去眼前大额压缩并可用其它渠道继续」）。**该行推荐位同样不含 `compact_focused`**；若用户已开加油包且缓存正热、坚持原地压，可去左栏常设手动工具区自取 |
| **P3** | `compactionCount >= policy.compactionCountThreshold && nearTrigger === true`（不限 `modelKind`） | `'handoff_new'` | `'compact_focused'` | **多次压缩边际退化核心规则（默认 `balanced`：`compactionCount >= 2` 即逼近第 3 次）**。数据支撑只用同口径：纯 `auto` 全组 `tokensAfter` 中位 41,587→45,460→47,791（起点 `tokensBefore` 几乎同为 89.28 万）、`keptUsers` 5→10→16；干净 `1→2` 配对（n=8）`after` 40,429→44,779.5（+10.8%）、`keptUsers` 4.5→11；干净 `2→3` 配对（n=5）44,099→47,791、`keptUsers` 10→16。摘要经三代套娃失真递增，而新开带指针草稿基线稳定在 ~3.6 万且可回查原盘。用户选 `secondary` 原地压仍允许，不硬拦 |
| **P4** | `taskBoundaryScore >= 3 && used >= policy.boundaryMinRatio * max`（阶段已收口且上下文累积已不低，默认 `used >= 0.35*max`） | `'handoff_new'` | `'none'` | **阶段已收口无需死等 85%**：验证通过/已 commit/当前需求交付后进入下一任务或新方向时，继续背几十万旧上下文每轮都在为已完成历史付缓存重读与注意力成本。此时交接最易写干净、信息损失最小。`secondary = 'none'` 对应次按钮「继续当前任务（本次忽略）」；若阶段判断误报，点一次即按「用户忽略冷却」规则免打扰 |
| **P5a** | `nearTrigger === true && cacheWarmthState === 'warm'` | `'compact_focused'` | `'handoff_new'` | 走到 P5 说明未满足 P1–P4（非 5h 高危截留、未达 P3 压缩代数门槛、未达 P4 收口）。此时**缓存确认温热**（`subscription` 空闲 <25m 且上次实测命中率 ≥0.5；非订阅 `cacheWarmthState` 为 `'na'` 不会进此支）：第 1/2 次压缩趁缓存热做原地定向压缩最划算（热缓存单次等值中位仅 $0.24，约为冷缓存 1/7）。主按钮填「定向压缩草稿」（含真实锚点与反膨胀指令），次按钮给交接。附透明说明：「不手动压的话官方到触发线也会自动压；手动压的意义在于指定保留重点与精简摘要，而不是非压不可」 |
| **P5b** | `nearTrigger === true && cacheWarmthState !== 'warm' && compactionCount === 0` | `'compact_focused'` | `'handoff_new'` | **第 1 次压缩但缓存冷/临界/已断/未知**（非订阅模型 `cacheWarmthState='na'` 时也走此分支，因为第 1 次压缩保留完整上下文细节的价值最大、压后基线最干净，本机纯 auto 第 1 次压后能腾出 ~85 万空间支撑中位数百次请求）。`primary` 仍为 `compact_focused`，但必须在按钮 `title` 与说明里亮出冷缓存成本：「当前前缀缓存可能已冷却，原地压缩预计重读较多未缓存输入（按当前已用估算约 X 万 token；订阅/按量折算见说明）」，同时给同等易点的 `handoff_new` 次按钮供切换。（**产品取舍明示**：对 `priced`/`unpriced` 按量模型在第 1 次压缩也默认 `compact_focused` 为主，是有意把「第 1 次压缩保现场细节、避免新会话重探索」排在现金节省之前，同时用冷缓存成本提示 + 显著交接次按钮让用户一键改选；若老板日后希望按量首轮冷缓存也直接默认推交接，可在 `policy` 加一个 `p5bPreferHandoffForPriced` 参数切换，不改规则结构。） |
| **P5c** | `nearTrigger === true && cacheWarmthState !== 'warm' && compactionCount >= 1` | `policy.p5cPreferCompactWhenCool ? 'compact_focused' : 'handoff_new'` | `policy.p5cPreferCompactWhenCool ? 'handoff_new' : 'compact_focused'` | **逼近第 2 次压缩且缓存不热**（`balanced` 档下走到这里必然是 `compactionCount === 1`：`compactionCount >= 2` 已被 P3 截走）：既要付一次冷缓存全量重读，又会触发第 2 代基线与 `keptUsers` 抬升，故默认主推荐 `handoff_new`，次按钮保留原地定向压。`steady` 档因 `p5cPreferCompactWhenCool=true` 在此支反转回原地压优先（同一行表达式确定，无散文歧义） |
| **P6** | 兜底（以上全部未命中） | `'none'` | `null` | 上下文未进临近窗口、无额度高危、未达阶段收口条件 → 安静继续跑，零压缩/交接提示 |

**完备性与互斥性自检（供评审与 TDD 直接核对）**：
- **互斥**：严格按 P0→P6 顺序短路，第一命中行即终止，因此任意输入只产生一行输出、不存在两个分支同时返回不同 `primary` 的情况。
- **完备（任意合法 `compactionCount` 非负整数都有落点）**：设到达 P5 的输入满足 `nearTrigger === true`（因为 `nearTrigger === false` 时 P3/P5 的条件不可能命中，只会落到 P6 或已被 P1/P4 截走；P0 保证 `used/max` 有效，P1 已截走所有 `subscription && quotaHigh5h && !nearTrigger`）。在 `nearTrigger === true` 前提下：`cacheWarmthState === 'warm'` 必落 P5a；`cacheWarmthState !== 'warm'` 时 `compactionCount` 为非负整数，要么 `=== 0`（落 P5b），要么 `>= 1`（落 P5c）。三者条件 `{ warm }` 与 `{ !warm ∧ count=0 }` 与 `{ !warm ∧ count≥1 }` 构成对全部输入空间的数学划分，**P6 仅在非临近态触发，P5 无死区无遗漏**。
- **`modelKind` 各取值可达性**：`subscription` 可命中 P1/P2（5h 高危专属）以及 P3–P6；`priced` 与 `unpriced` 不会进 P1/P2（二者是订阅 5h 专属规则，有意隔离），会正常进入 **P3（多次压缩退化）/ P4（阶段收口）/ P5a–c（临近触发冷热与代数分支）/ P6**——按量模型的压/新开权衡统一在 P3–P5 显式完成，**不再把按量规则藏在 P2 内导致永不执行**（注意 `cacheWarmth` 目前仅订阅计算为 warm/edge/cool，按量默认 `'na'`，因此在 P5 中自然落入 P5b（`compactionCount===0` 第 1 次压原地为主）或 P5c（逼近第 2 次压主推开新交接）——这正好符合按量模型冷缓存重读直接花现金、反复压缩更不划算的经济逻辑）。若未来要为 DeepSeek 按量模型单独接入真实缓存 TTL 信号（而非 `'na'`），只需让 `computeCacheWarmth` 支持对应 provider 实测保温参数即可，规则树无需改动。

**视图层两道独立硬守卫（与纯函数解耦，专门防旧缓存数据/旧 props 残留药丸）**：在 `session-widgets` 渲染入口拿到 `lastCompactionAt`（来自账本/事件最新真值）与当前渲染用的 `tokenSampleAt`（当前 `tokensUsed` 对应采样时间）后，**在调用任何阈值计算之前**先执行下面两条无其它条件挂载的短路：
```js
// 1) 纯时间硬守卫：刚完成压缩 90 秒内无条件不显示任何压缩药丸或压缩提示行（不看 freeRatio / used）
if (lastCompactionAt && now - lastCompactionAt < 90_000) { removeCompactUi(); return; }
// 2) 陈旧采样硬守卫：手上用量是本次压缩之前采的旧值时，在拿到压缩后新用量前同样强制隐藏
if (lastCompactionAt && tokenSampleAt != null && tokenSampleAt < lastCompactionAt) { removeCompactUi(); return; }
```
这里第一行的条件是**纯时间条件**，即使 `tokensUsed` 卡在压缩前的 `891_000`（此时 `freeRatio≈0`），也会**无条件触发移除药丸**，从机制上避免旧版或错误百分比守卫在陈旧高占用下失效。

**与「用户忽略冷却」的交互**：当用户对当前出现的提示点「忽略/关闭」时，记录 `dismissedAt` 与当时的 `usedAtDismiss = used`；在「`now - dismissedAt < 20 * 60_000` 且 `used < usedAtDismiss + 0.05 * max`」期间，即使后续条件命中 P1–P5，视图层也不自动弹出提示（`decideContinuation` 纯函数仍如实返回规则结果，由视图层读取 `dismissal` 状态决定是否显示，保持纯函数无隐式全局状态）；若 `used` 又涨了 5% 窗口或过了 20 分钟则恢复可显示（`compactionPhase` 变为 P0 状态时本就不显示）。

---

#### 4.5.5 关于「后台预计算」「Hook 辅助」与「不偷跑模型」的边界说明
- **官方插件 Hook 能帮什么（已查官方 `hooks.html` 一手核实）**：
  - `PreCompact`：matcher 为 `manual` 或 `auto`，**观察型事件，文档明确「return values are completely ignored」（返回值完全被忽略）**——所以插件 Hook **不能靠 `PreCompact` 去拦截或改写官方自动压缩内容/指令**（不要对它有不切实际的期待，也不能像 Claude 某些 Hook 玩法那样假设能注入指令）。
  - `PostCompact`：matcher 为 `manual` 或 `auto`，**观察型事件**，压缩完成后触发。
  - `SessionHeartbeat`：**每 60 秒触发一次**（仅在配置了该事件时才启动计时器，payload 含 `uptime_ms`）。
  - `SessionStart`（matcher `startup`/`resume`）与 `UserPromptSubmit`：支持 `hookSpecificOutput.additionalContext` 注入模型上下文（**我们坚决不用它往上下文灌额度/压缩广告**；`SessionStart` 只在你主动点「生成交接」后新开会话需要挂载背景时才考虑——但按老板拍板由草稿/交接文件承载，连这个也不用，保持上下文最干净）。
- **因此自研插件推荐的 Hook 用法（干净、零上下文污染、官方开关原生控制）**：
  - 在 `kimi.plugin.json` 的 `hooks` 里声明 `PostCompact` 与 `SessionHeartbeat` 两个**轻量本地 Node 脚本**（timeout 设小，如 3–5 秒；脚本绝不联网、绝不调 LLM、只读 `session_id` 等 stdin JSON）：
    - `PostCompact` 脚本：往插件自己的本地状态目录（如 `~/.kimi-code/<自有插件id>/state/compactions/<sessionId>.json`）原子写一条「刚刚完成一次压缩，time=now，source=stdin 里的触发来源字段」的小 JSON 标记（官方文档确认该事件的 matcher 按 `manual`/`auto` 过滤，但**stdin JSON 里对应来源的具体字段键名未在事件表列出，实施时以真实 stdin 抓包为准、不硬编未验证键名**；几行几十字节，毫秒级写完退出）。
    - `SessionHeartbeat` 脚本（可选，60s 一次）：检查当前会话是否有新的 `context.apply_compaction` 行号（按文件大小/mtime O(1) 检查）并更新同一个轻量状态缓存，供 DOM loader 每秒低频读取（或直接读现有 bridge `context.apply_compaction` 事件 + ledger 增量 tail，Hook 状态文件只作冗余校验——避免重复维护两套账本！）。
  - **更简洁的首选方案**：其实桌面 DOM loader 已经能通过 `bridge.js` 实时收到 `full_compaction.begin` / `context.apply_compaction` 事件（现行 `entry.js:562-565` 和 `bridge-feed.js` 已经在转发这类事件！），`wire-ledger.js` 增量 tail 每 5 秒也能读到精确四桶与 `tokensAfter`。**所以首选是直接复用现有 bridge + ledger 通道记录 `compactionCount` 与冷却态，不额外新增任何 Hook 进程拉起**；`PreCompact`/`PostCompact` manifest Hook 只在你决定把插件做成「即使不开桌面面板页也能跨 TUI/CLI/Web 记录压缩计数」时才加上（因为官方插件 hooks 在 CLI/TUI/Desktop 都会跑，而 DOM loader 只在桌面渲染进程里跑）。这一点区分写清楚，能帮你在未来实施时省掉不必要的进程拉起开销。

---

### 4.6 「一键生成交接草稿」落地规格（老板 grilling 拍板动作的产品化设计）

老板拍板：插件提供「**一键生成交接草稿/交接文档**」（本地生成、可复制/写文件/预填草稿，不自动发送）。**v2 进一步区分两种触发形态**（老板第二轮复核拍板）：
- **`prepare_handoff`（准备交接文档，默认推荐形态）**：在 5h 高危等风险窗口由算法主动推，或用户随时点左栏卡常设「交接文档」小按钮触发——**只生成文档**（默认复制剪贴板 + 备份到插件数据目录 `.md` 文件，同时提供「刷新交接文档」本地重算更新），**完全不碰当前会话、不预填输入框、不切换路由**，把「什么时候离开、去哪个会话/渠道继续」的决定权完整留给用户。
- **`handoff_new`（带交接去新开会话）**：用户明确选择换窗继续时触发——生成同一份交接文档后，按下方「三个安全出口」引导粘贴到新会话、引用交接文件路径，或在严格守卫下预填新会话草稿。
下面给出交接文档具体长什么样、怎么保证不超 3k token、怎么保证不丢关键事实和隐私。

#### 4.6.1 草稿内容结构（固定 6 段 + 只读回查指针，硬预算控制）
模板融合 OpenCode `SUMMARY_TEMPLATE`（精炼、上限约束、只带未决项）与 Anchored Compaction（目标与文件清单由代码确定性提供）的思想，**完全本地生成**：

```markdown
请按以下交接继续工作（这是从上一个会话整理出的工作交接，旧会话完整记录仍在本机磁盘上可按需回查，不要重头重做已完成的工作）：

## 1. 当前目标
- <用户最近一次未收口请求的核心意图，本地截取最近真实用户 prompt 的首句/前 100 字原文，超长截断标…>

## 2. 硬约束与已定边界
- <从 AGENTS.md 无需重复——会自动加载；这里只列用户在会话里口头补充的硬约束/禁令/指定范围：本地启发式筛出含「不要/禁止/必须/只改/保留/别动」等词的真实用户 prompt 短句 ≤5 条，逐条截断 ≤80 字>

## 3. 进度与已完成验证
- 已完成：<最近 1–3 个已完成 turn 的助手最终文本首句摘要片段（截断 ≤100 字/条，标明来源为助手自述）>
- 已跑命令与结果：<最近 ≤8 条非只读 Bash 工具命令的关键命令行（截断 ≤100 字）+ 退出码 0/非0（来自工具结果 exit code 元数据，不看全文），例如 `npm test` → exit 0>
- 注意：未经退出码/结果佐证的「已完成」一律视为待复核。

## 4. 关键文件与改动范围（代码从工具调用记录确定性提取，不靠记忆）
- 最近修改/写入的文件（最多 12 个，按最近修改时间倒序，来自 Edit/Write 工具入参路径去重）：
  - `<相对路径1>`
  - `<相对路径2>`
  - ...
- 工作区 git 状态：<仅当本地可只读获取时附 `git status --short` 的变更文件计数与是否未提交，不自动执行任何写操作>

## 5. 未解决问题与下一步
- 未完成事项：<当前仍处 pending/in_progress 的 TODO 标题（若插件能读到宿主 todo 状态则填，读不到则省略该行并提示用户补充一句）>
- 建议下一步：1) <留一条清晰的引导语，或直接取当前未完成 TODO 第 1 项>；2) <第二项>。（发送前你可以直接在这里改写成你的具体要求）

## 6. 原始历史回查指针（只读，不要全量读入）
- 原会话标题：<state.json 的 title 字段，仅标题不取 lastPrompt>
- 原会话 ID：<sessionId>
- 主代理完整事件日志：<绝对路径 ~/.kimi-code/sessions/<ws>/<sessionId>/agents/main/wire.jsonl>
- 回查方法提示：如需要核对某条旧命令的完整原始输出、报错原文或早期原话，用 Grep 在该文件按关键词定位行号后按行读取（`type: "context.append_message"` 为用户消息，`context.append_loop_event` 内的 `tool.call`/`tool.result` 为工具调用与结果）；不要一次性全文读入。
```

**为什么这样设计既省又准？**
- **代码负责硬事实，模型不用猜路径**：文件清单、命令与退出码、会话路径指针全部由插件从 `wire.jsonl` 结构化事件里**用代码提取**（Anchored 模式的核心思想：Artifact Registry 由代码从工具结果提取，不靠摘要模型记忆）→ 路径 100% 真实存在、零幻觉，而且提取成本为 0 token。
- **代码负责截断预算**：对文本片段全部设条数上限与字符上限（如 6 段合计硬限制在 **≤4,500 字符 / ≤2,200 tokens 左右**），超长时优先丢弃最早的「已完成细节」而保留「目标、硬约束、未完成项、文件指针」。真正的大体量细节留在磁盘 `wire.jsonl` 里，由新会话的模型**按需（just-in-time）Grep 回查**——这正好用上了 OpenClaw 回放里「指针回查让召回从 55.4% 跃升到 68.9%」的原理！
- **诚实标注「助手自述 vs 已验证」**：Anthropic 上下文工程与官方 `compaction-instruction.md` 都强调未验证的「完成」必须标未验证。本地模板没有模型判断力去分辨助手是不是在吹牛，所以模板里明确把第 3 段助手结论标为「助手自述摘要（发送前可删改）」，把有退出码佐证的命令结果单独列出，**宁可老实标注也不替旧模型打包票**。

#### 4.6.2 可选增强：「让当前模型帮我精修这份交接」（给想要更高语义质量的你一个可选按钮，不默认跑）
- 纯本地模板胜在 0 token、秒出、零隐私外发；局限是代码提取的自然语言连贯性不如模型。
- 因此卡片上提供**第二个可选小按钮**：「填入精修交接指令草稿」——点击后往**当前会话输入框**填入一段草稿（不自动发送），内容类似：「请把当前进展整理成一份 1500 字以内的交接摘要供新开会话使用，严格按目标/硬约束与已否定方案/改动文件清单/已验证命令与结论/未解决问题与下一步 6 段写，不要复述 AGENTS.md 已含内容，只保留未完成事项并附精确文件路径。」
- 你手动发送后，当前模型基于它脑子里完整上下文写一份高质量交接（这是它最后产出的一份轻量输出，约 1.5k token，比让它做官方 89 万 token 全量压缩划算得多，因为输出本身也是精炼交接而非塞回当前上下文继续滚），你复制到新会话即可。
- **主按钮默认仍是 0 token 本地一键草稿**（符合你拍板且最省最快），精修按钮作为可选增强并存，用户随时按任务难度挑。

#### 4.6.3 三个出口与「绝不自动发送/绝不污染草稿」安全契约
1. **出口 1：一键复制交接草稿（默认主按钮，最稳零风险）**
   - 点击后写系统剪贴板（失败回退 `execCommand('copy')`），toast 反馈「已复制交接草稿，点左上角「新建会话」后粘贴发送即可（旧会话完整保留，随时可切回）」。
   - **不自动切换会话、不自动点「新建会话」按钮、不自动模拟键盘**——用户完全掌控何时离开当前会话。
2. **出口 2：写入交接文件（推荐给超长交接或想跨多轮引用的场景）**
   - 把完整 Markdown 交接写到插件自己的用户数据目录：`~/.kimi-code/<自有插件id>/handoffs/<YYYY-MM-DD-HHmmss>-<shortSid>.md`（**默认绝不写进当前工作区仓库根目录**，避免在工作区留下未跟踪的 `handoff.md` 污染你的 `git status` 和后续提交！）。
   - 写完后剪贴板里只放一段**超短引导消息 + 交接文件路径**（如「请先阅读交接文件 `<路径>`（约 3k tokens）再继续以下任务：<用户填的一句话目标>」）。这样新会话首条消息甚至可以更短，模型用 `Read` 工具按需读交接文件。
3. **出口 3：预填到新会话输入框草稿（便利功能，必须做严格会话一致性守卫）**
   - 如果用户点「去新会话并填入草稿」：先由用户确认（或明确点击该按钮视为确认触发「新建会话」跳转），然后在跳转完成后**每 200ms 轮询、最多等 5 秒**检查：
     - 当前路由会话 ID 已经变化、且**不等于原会话 `sessionId`**（确认真的进了新会话，绝不是还停在旧会话！）；
     - 新会话输入框编辑器内容**为空**（若已有草稿，绝不覆盖，转复制到剪贴板并提示）；
   - 满足两条才调用 `composer-draft` 的安全插入函数（textarea 原生 value setter + `input` 事件 / contenteditable `insertText`），**只填入不发送**；任一条不满足或超时 → 自动降级为「已复制到剪贴板，请手动粘贴」，绝不往未知输入框写文字。
   - 在代码未实施前（本轮只是调研），文档明确标注此出口的可行性边界：**桌面端「新建会话」后的 URL 路由与输入框挂载时序需在实施期用 jsdom + 真机实测确认**；在上述守卫未验证通过前，默认只开放「出口 1 复制」与「出口 2 写文件+短引导」，不盲目自动跳转填草稿（安全优先）。

#### 4.6.4 隐私与敏感信息过滤
- 交接草稿在本地生成、只进用户剪贴板或本地文件，**默认不外发任何服务器**（除非用户自己把它发到模型会话里——这本来就是用户日常 prompt 行为）。
- 生成草稿时做一层**密钥脱敏正则过滤**（对提取的用户 prompt 片段、命令行参数片段）：匹配 `sk-[A-Za-z0-9_-]{10,}`、`Bearer\s+[A-Za-z0-9._-]+`、`(api[_-]?key|token|secret|password)\s*[:=]\s*["']?[^\s"']{8,}` 等模式时替换为 `<REDACTED>`，防止用户在交接草稿里把贴过的 API key 带进新会话或交接文件。文档与 UI 同时提醒「交接草稿可能包含文件路径与命令片段，粘贴前请快速过目」。

---

## 5. 议题三：输入框的两环，放输入框还是放左侧栏？

### 5.1 先把讨论对象和桌面真实现状钉清楚

- **「两环」是什么**：v4.0.1.7（DESIGN §10.12）按你当时「工具栏红框位置被完全留空、没利用上」的意见加上的两个 16px 小圆环（`5h` 与 `月`），插在输入框卡片 `.composer-card .toolbar-right` 里官方上下文圆环 `button.ctx-trigger` 的**左侧**。每个环旁边带 `5h`/`月` 文字和百分比（如 `5h 70%`、`月 48%`），颜色按已用比例分三档：`<70%` 蓝（ok）、`70–84%` 琥珀（warn）、`≥85%` 红（danger）。
- **它与周围元素的三种切换关系（`session-widgets.js:426-485`）**：
  1. 切到按量模型（如 DeepSeek，`currentModelKind === 'priced'`）→ 双环消失，换成「满弧圆环图标 + `余额 ¥XXX.XX`」徽章；
  2. 进入压缩预警（`reminderEnabled && assessment.level > 0 && kind === 'compact'`）→ **双环或余额徽章整个被压缩药丸（`.kcm-uc-toolbar-pill`）替换**，解除后再换回来；
  3. 点右侧官方裸圆环 `ctx-trigger` → 打开官方上下文详情；**点 KCM 的两个额度圆环本身 → 没有任何反应**（已核实 `makeQuotaRingItem` 用 `div` 元素且全函数没有给它挂任何 click 监听；只有 `title` 悬停提示显示重置时间）。
- **桌面四个相关区域的现状（结合本机真机截图 `v4017-chat-toolbar.jpg`、`v4017-toolbar-rings-crop.jpg`、`v4016-leftcard-crop.jpg` 与桌面 CSS/JS 实测）**：
  - **输入框工具栏**：左侧是 `+`、权限模式胶囊（如「完全自动」）；右侧依次是 `黄环 5h 70%`、`蓝环 月 48%`、**官方无文字裸蓝圆环**、`K3.2 Flash · High ▾`、停止/发送圆按钮。DESIGN 实测该右侧槽位常态可用宽度约 **330 CSS px** 量级。
  - **左侧栏（官方 `sidebarWidth` 默认约 270 CSS px，可调范围约 220–480px）**：
    - 顶部固定按钮：`新建会话`、`搜索`、`模型与用量`（KCM 看板入口）、`激活码`（另一个插件入口）；
    - 中部：`进行中 / 已完成 / 项目` 分段 tab + 项目/会话树（你的项目较多，会话列表本身就很占纵向高度）；
    - 底部固定 KCM 卡片：「今日概览」（今日 Token 含缓存重读大数字 + `含缓存重读` 副标、Pikachu 宠物图、`DeepSeek 今日 约¥X.XX`、底部 `● 空闲 · XXXtok/s`）；
    - 最底部账号行：头像 + `登月者1714` + 会员档位徽章（如 `Allegretto`）+ 设置齿轮。
  - **右侧栏（官方上下文检查器卡，宽 280px）**：官方已有完整 `上下文` 卡——标题 `已用 67% · 共 1M`、彩色堆叠构成条、系统提示词/工具定义/用户消息/压缩摘要/系统提醒/模型回复/工具结果/技能八类占用、可用空间 `~186k 18.1%`、自动压缩缓冲 `~154k 15.0%`、以及官方 `压缩上下文` 按钮。也就是说**上下文详情在桌面端已经有原生、专业、持续更新的家**，KCM 不需要在输入框附近再围着上下文打转。

---

### 5.2 判断「放哪更好」的底层逻辑：先分清两个资源的性质

1. **上下文占用 = 会话级、任务内的局部状态**。它的变化完全由当前会话的对话与工具输出决定；你在输入框打字时关心「还能不能装下这句话/这次任务」。所以它属于**输入框与会话旁**，官方 `ctx-trigger` 放这里是对的。
2. **5h / 月额度 = 账号/渠道级的全局预算**。它跨所有会话共享、按订阅渠道区分；你关心它是为了决定「现在适不适合开长任务、用哪个渠道/模型、要不要等重置、要不要花加油包钱」。它**不专属于某一次输入框输入**。
   - 这就是为什么 `CodexBar` 把额度放在系统菜单栏、`cc-switch` 把配额和余额挂在 **provider 卡片与托盘**、`Claude-Code-Usage-Monitor` 把 5h 窗口视为账户级预算单位——行业优秀实践一致把「额度预算」放在**账号/资源维度**的位置，而不是「单条消息输入动作」的位置。
3. **格式塔相似性原理（Similarity）与视觉编码冲突（截图实锤）**：
   - 人类视觉系统对「相同形状、相同大小、相邻排列」的图形会自动归为**同一类指标**。输入框里现在并排放着：〔黄圈〕`5h 70%` 〔蓝圈〕`月 48%` 〔蓝圈（无字）〕——三个完全同几何参数（`viewBox 20`、宽 16、`r=7`、线宽 `2.5`）的圆环排成一排。
   - 看真机特写截图就能直观感受到：你的视线必须先读完小字 `5h`、`月` 再回头确认「那第三个没字的圈是什么？」，才能分清楚三个圈的含义；而且圆圈旁边还跟了一个 `K3.2 Flash` 模型胶囊，视觉噪音明显高于官方原生一条线。
   - **更严重的是圆环根本表达不了「配速」**：例如 `5h` 已用 70%，但 5 小时窗口已经过了 85%（1 小时后马上重置）——按配速算这是很宽裕的状态（`paceRatio ≈ 0.82`），可圆环按固定阈值 `>=70%` 照样给你涂成**琥珀色警告**！反之已用 60% 但窗口才过了 10%，圆环涂蓝色（看着很安全），实际上按这个烧法半小时后就要爆额度。**把最需要「时间维度配速」表达的额度画成单一百分比圆环，是编码选型本身的错位。**

### 5.3 放输入框 vs 放左侧栏：10 个维度的公平对比（双方优点都写透）

| 对比维度 | 放输入框工具栏（现状双环） | 放左侧栏固定资源区 | 谁占优 |
|---|---|---|---|
| **1. 扫一眼能否分清指标含义** | 与官方无字上下文裸环形成「三环并排」，几何完全同构；必须读 12px 小标签区分，认知负荷高 | 可用「标签 + 横条 + 数值 + 文字说明」自然区分额度与上下文，不与官方环抢同一视觉语言 | **左侧栏明显占优** |
| **2. 能否表达「配速与重置」这个核心信息** | 16px 圆环只能表达单一 %；重置倒计时和燃尽风险只能藏进 hover `title`（还要鼠标停上去等一会儿）；70% 已用易误报琥珀焦虑 | 220–480px（默认 270px）宽度足够画双层配速条（已用填充 + 时间刻度线）+ 常驻小字 `剩 2h14m 重置 · 节奏宽裕/偏快`，**不用 hover 就能读懂配速** | **左侧栏明显占优** |
| **3. 关键时刻信息会不会消失（互斥缺陷）** | **硬伤**：压缩预警触发时，双环被压缩药丸整体替换消失（`session-widgets.js:438-455`）。而恰恰在决定「要不要做一次 ~89 万 token 的压缩、5h 还扛不扛得住」的瞬间，你正在看的额度数字没了 | 固定在左栏卡片里，**上下文怎么预警、怎么弹交接按钮，额度读数都一直在那里**，两条信息可以同时对照决策 | **左侧栏明显占优** |
| **4. 可点击性与可访问性** | 两个环是**死 `<div>`**（不可点击、不在 Tab 顺序里、无 `button` 角色），但外观模仿右侧可点击的官方圆环，诱导点击却无反馈 | 可做成语义正确的 `<button>`/链接区域，点击直接进入「模型与用量」看板对应渠道配速卡，键盘 Tab 可达、`aria-label` 完整 | **左侧栏明显占优** |
| **5. 多账号/多渠道归属与稳定性** | 靠 `selectQuotaRowForModel` 按当前 `modelAlias` 的 provider 前缀做**双向子串模糊匹配**（`lbl.includes(provider)` 或 `provider.includes(lbl)`），匹配不到再回退第一个有 `fiveHourPct` 的行。本机同时有 `kimi-code`、`Kimi For Coding`、`Kimi For Coding2` 等渠道时：①`Kimi For Coding2` 的 provider 串包含 `kimi for coding`，模糊 `includes` 可能先命中排在前面的 `Kimi For Coding` 行；②切一下模型，环上的百分比就静默换了一份数据（刚才 53%，切完变 18%），用户极易误以为「刚切模型怎么掉了 35% 额度」 | 采用**显式渠道选择器**（分段切换或下拉显示渠道全名，如 `主账号` / `Kimi For Coding` / `Kimi For Coding2`），数字绑定你亲手选定的渠道，不随模型下拉框背后偷偷换源；可按需设「跟随当前模型渠道」开关但映射规则改为**精确 provider 段匹配** | **左侧栏明显占优** |
| **6. 空间拥挤与界面跳动** | 工具栏空间寸土寸金：双环+标签+百分占比宽约 110–130px；切到 DeepSeek 或进入压缩预警时，DOM 内容从双环换成宽度不同的余额徽章或长文案药丸（`即将压缩 · 余量 ~15.2k` 更长），**会把右边的模型选择器 `K3.2 Flash · High` 和发送按钮往左右推挤、跳动**；窗口变窄或模型名变长时模型名被挤压截断 | 左栏纵向卡片高度固定（两行进度条高度固定），切换渠道时只变数字不变卡片骨架尺寸；完全不占用输入框工具栏宽度，模型选择器再也不会被挤 | **左侧栏明显占优** |
| **7. 做「选模型/发大任务前」决策时的就近性** | **输入框最大、最真实的优势**：你要点模型下拉框或点发送键的那一刻，额度和上下文就在手边同一视野里（Fitts 定律、动作前最后一眼确认）。尤其在「这条大需求用哪个渠道跑更划算」时，模型和它的渠道额度同框对照很自然 | 左下角离输入框右下角有一段视线距离（不过桌面左下和输入框都在屏幕下半区，余光可及；如果放在左栏顶部离输入框就更远） | **输入框占优（可折中弥补，见下）** |
| **8. 与左栏现有元素的重复与拥挤风险** | 不与左栏争空间 | 左栏已经有 `模型与用量` 入口、`今日概览 + Pet` 卡、顶部 4 个入口按钮。若**简单粗暴在会话列表上方再插一块独立双环大卡**，会把会话列表往下压、让左栏显得塞满 | 取决于落点：**整合左下卡则不拥挤，另起炉灶插顶部则拥挤**（见 5.4 落点设计） |
| **9. 上下文与额度「要不要一起对照看」** | 3 个环并排天然把上下文占用和额度放一起看了——但代价是第 1 条的混淆 | 只要保留「输入框在额度高危时弹一个**文字型小胶囊**（如 `5h 剩 12%`）」或「左栏额度卡同时标当前会话上下文%」，两者照样能同框对照，而且标签清晰 | 持平（可通过折中方案兼得） |
| **10. 使用习惯迁移成本** | 已经在用，无需改变习惯 | 位置变了，初期两天需要低头看一眼左栏找额度；但换来长期认知清晰度 | 输入框短期略占优（权重很低） |

---

### 5.4 明确结论与推荐布局

#### 结论一句话
**额度主展示放左侧栏更好（首选整合进左下角现有 KCM 固定卡位，做成「额度与今日」一体卡，不往会话列表上方硬塞新卡）；输入框工具栏把双额度圆环撤掉，还给官方干净的上下文环与模型选择器；同时在输入框保留「平时完全隐藏、5h 额度高危时才出现的文字型轻提示」，把「输入框就近提醒」这个唯一硬优势用低噪音方式补回来。**

为什么不是「保留输入框双环 + 左栏也放一套」两边都常驻？——那正是 KCM §10.3 批评过的「上下重复、左栏与 dock 复读」老毛病：同一份 5h%/月% 在屏幕左下和输入框右下角同时常驻，违反单一事实展示原则，信息重复只会制造视觉噪音。正确做法是**「主展示常驻一处（左栏），异常提醒按需另一处（输入框高危才出现，且形态是文字胶囊而非圆环）」**。

#### 左侧栏具体落点：首选整合左下卡，不挤会话列表（含 ASCII 对比草图）

**首选方案 L-B：整合左下角固定卡为「额度与今日」一体卡（不随会话树滚动，与账号会员徽章上下相邻）**
```text
┌─ 左侧栏（默认约 270px 宽）─────────────┐
│ ⊕ 新建会话                            │
│ ⌕ 搜索                                │
│ ▤ 模型与用量                   （入口保留）│
│ （激活码等其他插件入口保持原样）          │
│ [进行中] [已完成] [项目]               │
│ 项目 / 会话树（完整保留高度，不被挤压）   │
│  ……滚动区域……                         │
│                                       │
│ ┌─ 额度与今日 ──────────── 详情 › ───┐ │  ← 固定底部卡（整合原今日概览卡）
│ │ 渠道: [主账号 ▾]         （多渠道才显示）│
│ │ 5h   ▓▓▓▓▓▓▓▓▓▓▓░░░░░░│░░░ 已用 70% │ │  ← 双层配速条：深色填充=已用，竖线=时间已过
│ │      节奏偏快 · 1h 52m 后重置        │ │  ← 常驻大白话（无需 hover）/ 无样本只写重置
│ │ 月    ▓▓▓▓▓▓▓▓░░░░░░░░│░░░░ 已用 48% │ │
│ │      节奏宽裕 · 12 天后重置          │ │
│ │ ─────────────────────────────────  │ │
│ │ 今日 626M（含重读）· 新处理 14.2M    │ │  ← 保留你习惯的今日大数与 DS 行，副标补清新处理
│ │ DeepSeek 今日 约¥2.12      (Pet 小图)│ │  ← 切到按量模型时此行区域顺带可显示余额
│ │ ● 空闲 · 143 tok/s                  │ │
│ └────────────────────────────────────┘ │
│ (头像) 登月者1714   [Allegretto]    ⚙  │
└───────────────────────────────────────┘

┌─ 输入框工具栏（恢复原生，无 KCM 常驻节点）──────────────────────────┐
│ +   [完全自动]                  (官方裸环)  K3.2 Flash · High ▾   ⏹  ↑ │
└──────────────────────────────────────────────────────────────────────┘
```
- **优点**：位置固定在左下余光区、紧邻账号与会员档位（语义上「我是谁、我剩多少额度」连在一起）；原有今日概览和 Pet 都保留不丢功能；卡片骨架高度稳定不跳动；会话列表上方一寸空间都不抢。
- **Pet 兼容**：现在 Pet 舞台约占卡片右侧 ~50×50 区域，加上两行配速条后卡片整体高度会增加约 44–60px。若你希望左栏更紧凑，可让 Pet 缩小一档（如默认 60%–80%）或在设置里「收起宠物只留额度数字」——做成用户可选项，不强制删你的皮卡丘。

**备选方案 L-A（若你不想改动左下今日卡 + Pet 现有布局）：挂在左栏「模型与用量」入口正下方的「可折叠窄配额条」**
```text
│ ▤ 模型与用量                       › │  ← 原有入口不动
│   ▸ 额度：5h 余 30% · 月余 52%        │  ← 默认收起为一行 12px 摘要（约 26px 高，点击展开）
```
- 点这一行展开为两条双层配速条（同上图的 `5h`/`月` 两条），再点收起。默认收起只占一行高度，对会话列表影响极小；展开看配速细节。
- **取舍**：不如 L-B 直观（默认收起要多点一下才看到进度条），但**完全不碰你现有的今日卡/Pet 卡布局**。如果你更看重「左下卡一点都别动」，选 L-A 也完全合理；**本报告默认首选 L-B**，因为额度既然要放左栏主位，「随时扫一眼就看到进度条」正是它比输入框强的核心价值之一，收起来就丢掉了一半优势。

#### 输入框保留什么：两种「按需文字提示」触发条件（平时严格零 DOM）
平时输入框工具栏和下方**对额度完全零注入**。只在以下两种情况出现**文字型提示（坚决不再画第三个圆环）**：
1. **5h 额度高危提醒（就近防烧穿）**：当前模型所属渠道（用精确 provider 段映射）为订阅渠道且 **`quotaHigh5h === true`** 时（**直接调用 4.5.4 步骤 0 定义的同一个 `quotaHigh5h` 函数**，不在 UI 里另写一套 ≥85% 阈值，保证决策器与胶囊口径 100% 一致）→ 在模型胶囊左侧或输入框上方提示行出现一枚琥珀色文字小胶囊 **`5h 剩 {Math.max(0, 100 - Math.round(fiveHourPct))}%`**（文案显示「剩余百分比」，而不是圆环，也不是含义模糊的「已用%」。注意：`quotaHigh5h` 的两个 OR 分支都要求 `fiveHourPct !== null`，因此在 `quotaHigh5h === true` 分支里 `fiveHourPct` **必然有非空数值**，直接格式化即可，不写不可达的「`fiveHourPct` 暂缺」分支）。点击它打开「模型与用量」看板的配速卡（**绝不打开官方上下文弹窗**——那会让想看额度的人看到上下文构成，串台）。`quotaHigh5h === false` 或非订阅渠道时，此胶囊完全不存在。若同时命中下方「续命决策提示」，按互斥规则只显示续命提示那一行（把 `5h` 风险并入其中），绝不两条一起弹。
2. **续命决策提示（第 4 章 P2–P5 触发时）**：输入框下方出现一行按需提示（此时它自然包含上下文/额度综合判断与「一键生成交接草稿」/「填入定向 `/compact` 草稿」按钮），此时不需要再单独叠加 `5h 剩 X%` 胶囊——把额度风险一句话并进提示里即可（例如「5h 已用 91% 且逼近压缩线：建议带交接新开，避免大压缩触发限流」），严格做到**同一时刻输入框附近最多一行提示**（延续 §10.11 你已经认可过的「上下互斥绝不双响」好原则）。

#### DeepSeek 按量模型在左栏怎么显示（解决现在工具栏左右跳的问题）
- 切到按量模型（DeepSeek 等）时，左栏「额度与今日」卡里的 `5h`/`月` 进度条区不需要消失跳动——订阅额度是你账号自己的资源，**不管你当前会话用不用 DeepSeek，你的 Kimi 5h/月额度依然存在**！
  - 现在输入框双环的逻辑是「切到 DeepSeek 就把 5h/月双环藏起来换成 DS 余额」，这隐含了一个错误暗示：「用 DeepSeek 时 Kimi 额度不用看了」。其实在多模型混用工作流里（主会话 DeepSeek 按量 + 子代理或另一个会话跑 Kimi 订阅），你仍然关心订阅额度还剩多少。
  - 推荐：**左栏 `5h`/`月` 配速条始终稳定展示当前所选渠道的订阅额度**（除非你主动切换渠道选择器）；当焦点模型为按量模型时，把卡片里的 `DeepSeek 今日` 那一行扩展为 `DeepSeek 今日 约¥2.12 · 余额 ¥290.31`（或单独小行），不隐藏订阅配速条、不画「无上限的假满弧圆环」。

#### 设置项与迁移兼容契约（防止强行覆盖用户自定义）
- 吸取 KCM 自身历史教训（DESIGN §10.11.6 记录过 `normalizeWidgetConfig` 版本号写死导致每次启动重复迁移覆盖用户拖拽配置的 bug）：
  - 提供明确设置项 **`额度双环显示位置`**：`左侧栏（推荐）` / `输入框工具栏（经典）` / `仅输入框高危提醒` / `全部关闭`，默认 `左侧栏`。
  - 设置迁移遵循「**只迁移未自定义过的默认值，不碰用户显式改过的布局配置**」，迁移操作幂等（带 schema version 防重复执行），且用户随时一键切回经典双环（若选经典模式，顺手把经典双环修成真正的 `<button>` 可点击打开用量看板、修掉渠道模糊匹配为精确映射——即使保留旧位置也应该是修好缺陷的版本，而不是把 bug 原样保留）。

---

## 6. 议题四：完全以 KCM 为底座，改成「你自己的全新自研插件」

### 6.1 先把「自研」和「MIT 合规、第三方资产授权」的边界划清楚（重要，尤其你打算当作自己的作品来做）

#### （1）上游 KCM 代码：MIT 给你极大自由，但有一条不能省的义务
- 本仓库 `LICENSE` 原文为 MIT，版权行 **`Copyright (c) 2026 十叶`**，`manifest.json` 里 `author: "十叶"`。
- MIT 许可证明确允许：使用、复制、修改、合并、出版、分发、再许可（sublicense）和销售，**包括闭源和商业化**。所以你「完全以这个为底座、改成自己的品牌、按全新自研产品去演进」在代码许可上**完全合法**。
- **唯一必须履行的法定义务**：在所有副本或实质部分（substantial portions）中包含原版权声明（`Copyright (c) 2026 十叶`）和 MIT 许可声明全文。
- **具体怎么落地才既体面又合规**：
  - 产品层彻底品牌化：新的产品中文/英文名（不要用 `Kimi Code Monitor` 或容易与上游混淆的名字）、新图标、新包名、`kimi.plugin.json` 的 `name`/`author`/`homepage`、`package.json` 的 `name`、UI 标题与设置页、更新地址、本地存储 key 前缀（把 `ksb-` / `kcm.uc.` / `kimi-code-monitor` 等改为自有前缀）全部换成你的品牌。
  - 在根目录 `LICENSE` 里**保留上游原始 MIT 段（含 `Copyright (c) 2026 十叶`）**，紧接着在下面加上你自己的版权段（`Copyright (c) 2026 <你的名字/品牌>`，声明你对后续新增/修改部分的版权）；同时在「设置 → 关于与开源许可」或 `NOTICE` 文件中写一句大方的致谢与来源说明：`本项目基于开源项目 Kimi Code Monitor（MIT License, Copyright (c) 2026 十叶）深度重构与自研扩展`。**这既不损伤你产品的独立品牌感，又 100% 守住法律底线和社区口碑。**

#### （2）容易踩坑的地方：代码是 MIT，不代表里面的图片、吉祥物、依赖库也是你的版权！
本轮专门核查了仓库里的非代码资产与组件依赖，这些比上游代码更容易给「对外发布的自有插件」惹麻烦：

| 资产/依赖 | 位置与现状 | 许可/授权边界与建议 |
|---|---|---|
| **像素宠物图集（含皮卡丘等角色形象）** | 截图 `v4016-leftcard-crop.jpg` 中左下卡用的是**皮卡丘（Pokémon）形象**，README 写明「支持 Codex 官方图集」，素材来自上游图集播放器与画廊下载（`src/pet/sprites.js`、`install.js`、`components/pet`） | **角色形象版权（如宝可梦皮卡丘属于 Nintendo/Creatures/Game Freak 相关权利方，Codex 吉祥物属 OpenAI 相关权利方）不因代码是 MIT 就授权给你商用或贴牌分发**。你自己本机养着玩没问题；但如果你的插件要作为「自研作品」对外发给别人装，**默认内置吉祥物务必换成你自己原创的角色/图标**（第三方图集可以作为「用户自行导入本地素材」的高级功能保留，但默认包和默认截图里不要带第三方知名 IP 形象） |
| **Rive 动画运行时与 `.riv` 文件** | `rive/rive.js`、`rive/rive.wasm`、`rive/kimi_avatar_default-*.riv`、`kimi_avatar_web-*.riv` | `rive.js` 文件开头是 webpack 通用 banner（未见独立版权声明头）；Rive 开源运行时本身为 MIT 许可（上游 `rive-app/rive-wasm`），但 `.riv` 模型文件是 Kimi 官方头像资产或相关美术作品——**若自研插件不再需要 Rive 吉祥物驱动，建议首发直接移除整个 `rive/` 目录与 WASM 加载**（既甩掉 ~MB 级二进制与 CSP 复杂度，又规避 `.riv` 资产授权不确定性）；若保留动态吉祥物，换成自制 Rive 文件或纯 CSS/SVG 原创动画 |
| **文件预览组件依赖** | `components/preview/package.json`：`docxodus ^17.2.0`、`word-extractor ^1.0.4`、`xlsx https://cdn.sheetjs.com/xlsx-0.20.3/...`、`buffer ^6.0.3` | `xlsx`（SheetJS CE）为 Apache-2.0，`buffer` 为 MIT（常见已知，发版前仍应核包内 LICENSE）；`docxodus` 与 `word-extractor` 的许可证及传递依赖需在引入前用 `node_modules/<pkg>/LICENSE` 或 registry 元数据逐一核验。**首发自研核心只做「用量/额度/上下文经济」，建议直接不把 preview 和 search 打进主插件包**（保持主包小而纯，预览和搜索各自作为独立插件按需装） |
| **图标与截图素材** | `icons/icon*.png`、README 截图 `docs/screenshots/*` | 上游图标若带原项目识别特征，自研品牌应重新设计自己的图标与 README 截图，不沿用上游 `icon128.png` |
| **外部参考代码许可红线** | 本轮外部预研 | 绝不复制 `tokscale` 的 `packages/frontend`（`AGPL-3.0-only`）；绝不复制 `CCometixLine`（无 LICENSE）；不触碰 `langfuse` 的 `ee/` 与 `litellm` 的 `litellm/enterprise/` 商业目录代码；`cline`/`codex`/`gemini-cli` 是 Apache-2.0（若未来真要复制其实质代码片段需保留版权与许可声明并注明修改，**本项目建议只学习机制思想后全部自写代码**，零许可证传染风险） |

### 6.2 四种插件承载形态的真实能力与取舍（基于官方文档与本机实测事实）

先明确一个最容易被忽悠的官方事实（已由官方 `plugins.html` 文档和本机 `kimi-plugin-kit` 工程文档双重证实）：
> **`kimi.plugin.json` 没有任何字段可以让客户端自动把某个 JS loader 加载进桌面客户端的主界面渲染进程。** 官方 `plugins.html` 明确列出：不支持的运行时字段如 `tools`、`apps`、`inject`、`configFile` 会被诊断忽略。官方插件原生支持的能力是：`skills`、`agents`（子代理）、`commands`（斜杠命令）、`hooks`（生命周期钩子）、`mcpServers`、`sessionStart.skill`、`systemPrompt` / `systemPromptPath` / `skillInstructions`，以及官方设置面板里的插件安装/启停/卸载/MCP 单独开关与多语言 `interface.locales` 展示。

这意味着：**只要你的插件想在桌面客户端的左栏或输入框旁边画出自研 DOM 界面（卡片、进度条、提示行），就必然涉及「渲染层脚本注入/DOM 增强」这一层。** 区别在于这层 DOM 增强的「户口」和「开关」放在哪里：

| 形态 | 怎么装、怎么管 | 能否画左栏/输入框 DOM UI | 官方「设置 → 插件」开关能否控制 UI 显隐 | 客户端升级抗风险与维护成本 | 适用判断 |
|---|---|---|---|---|---|
| **形态 A：纯官方能力插件（无 DOM）** | `kimi.plugin.json` + `commands`/`skills`/`hooks`/`mcpServers`；`/plugins install` 装进 `$KIMI_CODE_HOME/plugins/managed/<id>` 并写入 `installed.json`（官方安装器写入，绝不手改） | **不能画固定 DOM UI**（只能通过命令/技能输出、MCP 工具打开本地/外部网页到内置浏览器看，或写 TUI `status_line`） | **100% 原生控制**（官方管 hooks/MCP/skills 启停） | **最高**：不碰任何宿主 HTML/JS，升级不会掉 | 适合做 `/usage`、`/handoff` 查询工具与数据后端；**单独用它满足不了你要求的看板与界面卡片** |
| **形态 B：官方托管插件 + 轻量 DOM 增强 loader（Route B）** | 插件本体 100% 走官方 `kimi.plugin.json` 安装进 `managed/<id>` 并登记 `installed.json`；渲染层 DOM loader 通过宿主一个 `<script>` 引导标签加载；loader 自身实现与官方启用状态联动的生命周期（查官方 enabled → mount / teardown） | **能**（可画左栏卡、按需提示行、整页看板覆盖层） | **可以做到联动**（官方开关关掉插件后 hooks 立即停；DOM loader 主动轮询/监听官方 enabled 状态后自动卸载全部 DOM 与定时器，实现一致开关体验） | **中高（需正视引导标签维护）**：宿主 `index.html` 上的引导 `<script>` 标签不受官方开关直接控制，且**客户端升级可能重写 `index.html` 抹掉引导标签**（本机 `kimi-plugin-kit` 工程文档也如实指出这一点） | **本报告主推荐**（设置里可见可装卸，能力完整，长期演进清晰） |
| **形态 C：继续 KCM 式桌面补丁安装器（改 `desktop-dist` + 自动重装 watcher）** | 沿用 KCM `install.mjs`/`loader.js` 往 `desktop-dist` 写 `kcm/`（可改名自有目录如 `<brand>/`）并在 `index.html` 挂标签，后台 watcher 监听客户端升级后自动重装 | **能**（现状就是） | **默认完全脱节**：用户在「设置 → 插件」里根本看不到你这个「补丁插件」，更没法用官方开关关它（除非你手动桥接） | **已在你机器上跑通，但本质脆弱**：客户端一更新就可能掉标签（你电脑上专门有 `kcm-redeploy` 技能处理「桌面端更新后用量面板没了」就是活证据）；还要长期维护 watcher、安装锁、自动扫描、四份 bundle 字节一致同步（KCM 每次发版都要核对 4 处 `panel-app.js` SHA-256 一致，负担很重） | 短期本机自用求稳可做过渡；作为「全新自研对外作品」不推荐长期把它当主架构 |
| **形态 D：官方插件托管 + TUI `status_line` / 内置浏览器看板（折中轻 UI）** | 官方 `kimi.plugin.json` 托管；界面主要靠 TUI 状态栏或 MCP 工具/命令拉起本地 HTTP 页面在客户端「内置浏览器」标签里打开（左栏不常驻 DOM 卡） | 会话内无 DOM 小卡（或只有按需打开的独立看板页） | 官方开关控制后端/页面服务；浏览器页即看即关 | **最高**（若不开常驻 DOM，连引导标签都不用往 `index.html` 塞） | 如果你哪天觉得「连 DOM loader 的引导标签维护都嫌烦」，这是最干净的退路——但对「双环/左栏卡放哪」这类问题而言就没有左侧栏常驻卡了 |

> **关于本机 `kimi-plugin-kit` 的准确定位说明**：你机器上已安装了托管插件 `kimi-plugin-kit`（位于 `~/.kimi-code/plugins/managed/kimi-plugin-kit/`），它提供了一套完整的 Kimi 插件工程规范、五类官方对齐 UI 模板（`left-entry`、`right-entry`、`session-info-entry`、`side-widget`、`full-page`）、生命周期测试 harness 和打包检查脚本（`check.py`/`install-plugin.py`）。它的规范在本机生态里非常实用（特别是 `/plugin-state` 官方开关状态接口联动 DOM mount/teardown、denylist 打包秘密扫描、`installed.json` 对称校验），**值得在自研实施时直接借用它的检查脚本与测试 harness 做质量门**；但表述上要严谨——它是托管插件与工程规范集合，不是 Moonshot 官方文档本身，**官方机制的事实以 `kimi.com/code/docs` 官方文档为准**（如官方文档说 manifest hooks 随插件启停、plugins 装在 `managed/`、官方字段列表等）。另外注意 `kimi-plugin-kit` 的检查规则里有一条它的自家硬规则（如要求有 loader 必须配 `commands` 兜底、manifest `hooks` 不放全局 `config.toml` 等）——这些规则本身非常合理（官方文档同样建议插件 hook 写 manifest），采纳它们对你只有好处。

#### 形态 B 中两个必须正视的现实细节（不回避困难）
1. **引导 `<script>` 标签怎么进 `index.html`、会不会被官方/安全策略拦？**
   - 本机 `kimi-plugin-kit` 文档披露：它的 Hook 会拦截用 `Edit`/`Write` 工具往真实 `.app/.../desktop-dist/index.html` **新增脚本 URL**（但修改已有标签的 `?v=` 哈希或删除标签不拦）；并说明该 Hook 不是 OS 沙箱，自带维护脚本须「默认只读（`--status` 只报状态），写入必须显式 `--apply`、卸载 `--remove`」。
   - KCM 现有的 `install.mjs` 也是通过安装脚本往 `index.html` 注入 `<script src="/kcm/loader.js?v=...">` 并已成功实机运行（所以路径本身在桌面端是可行的）。
   - 因此采用形态 B 时：把引导标签的安装收敛为**插件内一个显式的安装/修复脚本**（只在用户主动点击「安装到桌面界面/修复界面入口」并知情同意后执行，执行前备份、写后校验、卸载干净移除标签），平时绝不后台偷偷改客户端文件。
   - **客户端升级后引导标签被抹掉怎么办**：与其像 KCM 现在那样起一个常驻文件系统 watcher 去自动改 `index.html`（复杂且容易和客户端更新器打架），不如提供**「状态自检 + 用户一键修复」**：插件每次会话启动时用只读 `SessionStart` Hook（官方托管，自动随插件启停！）或 `doctor` 命令检查引导标签是否还在；不在了就提示一句「客户端更新覆盖了界面入口，点这里一键恢复（或运行 `/品牌:repair`）」，修复完请用户方便时按一次 `Cmd+R` 刷新。**把自动写客户端文件的 watcher 砍掉，换成用户知情的一键恢复**，安全感和维护成本会好一个数量级。
2. **怎么让「设置 → 插件」开关真正管住 DOM UI（实现开关联动闭环）**：
   - 官方安装记录写在 `$KIMI_CODE_HOME/plugins/installed.json`（含 `root`、`enabled` 等字段——注意官方文档也提醒插件改动需 `/reload` 或新会话生效于 CLI 能力，而桌面 UI 的 `installed.json` 可能被运行中的桌面进程内存快照缓存，所以 `kimi-plugin-kit` 才提供了本地 `/plugin-state` 状态接口思想）。
   - 自研 loader 最稳妥的做法：暴露一个轻量只读状态查询（优先读本机 HTTP `/plugin-state` 接口或读取官方 `installed.json` 中本插件 `id` 的 `enabled` 字段，取实时性更可靠者），每 2–5 秒低频或随官方心跳检查一次；一旦发现 `enabled === false` 或记录消失 → **立即 `teardown()`：移除全部注入的 DOM 节点、断开所有 `MutationObserver`/`ResizeObserver`、清除全部 `setTimeout`/`setInterval`、注销全局事件监听与键盘监听、移除注入的 `<style>`（或停用样式标签）**；再恢复 `enabled === true` 时干净地重新 `mount()`。做到「官方设置里一关，桌面上干干净净，一分钟后台进程都不多跑」。

---

### 6.3 路线主推荐与分阶段过渡（主战场：桌面客户端）

**主推荐路线：以「形态 B（官方 `kimi.plugin.json` 托管注册 + 单一轻量 DOM 增强 loader）」作为自研产品的目标架构，复用 KCM 的数据与纯逻辑核，UI 与安装链自研；落地时允许分两小步走，避免大爆炸重写。**

- **为什么不把「形态 C（纯桌面补丁）」当终态**：虽然它今天就能跑，但你要的是「改为我自己的插件、按全新自研看待」。一个在别人「设置 → 插件」列表里看不见、关不掉、卸载靠跑脚本、客户端一升级还得靠后台 watcher 抢救界面的工具，用户心智里始终是「破解补丁」而不是「插件」。形态 B 让你的产品名出现在官方插件管理器里，能正式分发、正式启停、通过官方 `/plugins install` 安装，产品身份完全不一样。
- **为什么不纯做「形态 A（纯官方无 DOM）」**：纯官方能力（hooks/commands/skills/MCP）非常适合做**续命交接和用量查询的后半段**（例如 `/你的品牌:handoff` 命令直接引导生成/润色交接草稿、`PostCompact`/`SessionHeartbeat` hook 记录状态、MCP 工具供模型查当前配额），但它**画不出左栏常驻卡片和输入框下方的提示 UI**——而你对双环位置、界面观感的关注说明桌面可视化界面是你产品体验的核心，不能完全放弃 DOM。
- **Web 扩展与 CLI HUD 怎么定位（尊重你拍板的「桌面客户端为主」）**：
  - **首发（v1 目标）**：只做桌面客户端官方托管插件（含桌面 DOM 增强）。把仓库里 MV3 `background.js`、`content.js`（Web 版专用分支）、`popup`、以及上游 skill 托管链从主发布包中剥离（源码可以在早期分支归档保留，但不再作为每版必测必发包）。
  - **CLI HUD**：因为 `src/cli-hud` 已经是独立入口（走官方 `status_line.command`），如果你自己在 TUI 里也用 Kimi，可以把它留作一个**可选附属命令**（`/你的品牌:install-hud`，走 `kimi doctor` 校验修改 `tui.toml` 的官方安全链）；不主动给不用 TUI 的用户改 `tui.toml`。
  - **Web 浏览器扩展**：等桌面版稳定后若确有需要，再用同一套 `UsageSnapshot` 数据契约单独做一个精简 Web 扩展，**绝不在 v1 同时背桌面、Web、CLI、五个托管组件四条战线**。

---

## 7. 自研目标架构蓝图、KCM 复用映射与分阶段路线

### 7.1 目标分层架构（全部本地优先、无重型新依赖、纯 ESM 核心 + 薄宿主适配）

```text
┌─────────────────────────────────────────────────────────────────────┐
│ L4 官方插件宿主接入层（受官方「设置 → 插件」开关原生控制的部分）             │
│  kimi.plugin.json                                                   │
│   ├─ interface（displayName/shortDescription/locales 多语言品牌信息）   │
│   ├─ commands/：/brand:handoff、/brand:usage、/brand:repair（兜底入口） │
│   ├─ skills/：可选（用量口径说明、交接使用指引，按需调用不默认强塞）         │
│   ├─ hooks/：可选轻量 PostCompact/SessionHeartbeat 状态标记（观察型、    │
│   │          零 additionalContext 注入、禁用插件即被官方停掉）            │
│   └─ mcpServers（可选，后期）：给模型提供只读「查本机用量统计」工具         │
│        ▲ 官方启停联动（enabled=false 时 loader 自动 teardown）           │
│  DOM 增强 loader（唯一渲染层入口，引导标签显式安装/可干净移除）            │
│   └─ 生命周期管理器：mount / teardown 幂等，MutationObserver 自愈挂载，   │
│      路由切换清理旧会话挂件，定时器与监听器统一登记统一释放                 │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ 只消费统一快照（订阅式更新）
┌──────────────────────────────▼──────────────────────────────────────┐
│ L3 自研表现层（原生 CSS 变量 + 原生 DOM/SVG，零 AGPL/无许可代码）          │
│  ├─ 左栏「额度与今日」一体卡（首选 L-B；或 L-A 可折叠窄条）：显式渠道选择器  │
│  │   + 5h/月双层配速条 + 重置倒计时 + 新处理/含重读清晰副标 + 今日成本      │
│  ├─ 整页「模型与用量」看板：4 个核心问题分区 + 三图并排 + 订阅/按量分榜      │
│  │   + 默认收起的四桶与对账明细（<details>）                            │
│  └─ 会话内按需轻提示（平时零 DOM，最多一行，绝不双响）：续命决策卡          │
│      （主按钮「一键生成交接草稿」/「填入定向压缩草稿」+ 明确次按钮）          │
└──────────────────────────────▲──────────────────────────────────────┘
                               │
┌──────────────────────────────┴──────────────────────────────────────┐
│ L2 统一快照契约层：UsageSnapshot v1（单一事实源）                       │
│  { schemaVersion, channelId, channelLabel, capturedAt, stale,         │
│    provenance: { quota: 'official'|'unavailable', context: 'official-summary'|'ring'|'ledger', cost: 'official-price-estimate'|'ledger' },│
│    quotaWindows: { fiveHour, month }, quotaSamples, extraUsageBalance, │
│    context: { used, max, triggerTokens, freeSpace, compactionCount,   │
│               lastCompactionAt, cacheWarmth, taskBoundaryScore },      │
│    pricing, todayOverview, ledgerHealth: { read, total, skipped } }   │
└──────────────────────────────▲──────────────────────────────────────┘
                               │ 输入纯数据
┌──────────────────────────────┴──────────────────────────────────────┐
│ L1 领域纯函数层（零 DOM、零网络、零密钥读取，全部 Node 单测覆盖）          │
│  ├─ pricing.js（整数纳元计价、缓存节省 cacheSavedNano、峰谷、模型经济分类）│
│  ├─ quota-pace.js（窗口配速、燃尽预测、风险判定、limit-hit 冻结）         │
│  └─ context-economics.js【新自研，替代旧 reminder.js】                 │
│      · computeCompactionBudget（官方预算公式对齐）                      │
│      · computeCacheWarmth（真正接入成本分支 + 实测命中率交叉校正）         │
│      · assessTaskBoundary（可解释阶段收口评分，支持用户手动覆盖）         │
│      · decideContinuation（P0–P6 优先级短路决策树 + 三档策略参数表）      │
│      · buildHandoffDraft（本地确定性交接草稿生成器 + 密钥脱敏 + 字符预算）│
│      · buildFocusedCompactPrompt（带真实路径/目标锚点与反膨胀规则的指令） │
└──────────────────────────────▲──────────────────────────────────────┘
                               │ fold / 读取结果
┌──────────────────────────────┴──────────────────────────────────────┐
│ L0 数据与账本层（只读本地会话与官方公开同源接口，密钥零接触）              │
│  ├─ wire-ledger（增量游标账本核心：补 compactionCount/压缩历史/命令退出码│
│  │   与修改文件路径索引（只记路径与退出码，不持久化正文大文本））           │
│  ├─ kap-source（只读：HTTP 206 Range 读 wire、/context/summary 官方分组 │
│  │   与 tokens、/api/v1/config 白名单 loop_control、state.json 的 title）│
│  ├─ 官方额度源（/coding/v1/usages 同源 used_ratio/reset_time，10m 过期） │
│  └─ 存储适配器（设置存独立命名空间 localStorage/官方插件配置目录；账本游标│
│      缓存 IndexedDB；交接文件默认写插件数据目录 ~/.kimi-code/<id>/...）   │
└─────────────────────────────────────────────────────────────────────┘
```

### 7.2 KCM 现有文件 → 自研新架构的复用/改造/退役映射表

| KCM 现有模块 | 处理方式 | 说明 |
|---|---|---|
| `src/usage-center/wire-ledger.js`（835 行增量 fold） | **复用核心 + 扩展**（抽掉特定存储耦合） | 保留字节游标、半截行处理、`usage.record` 四桶与 scope 拆分、防重复逻辑；补 `compactionCount`/`recentCompactions`/`lastKeptUserMessageCount` 等字段与 `mergeSummaries` 透传；schema 版本升级自动重建一次游标缓存 |
| `src/usage-center/kap-source.js`（379 行） | **复用** | 保留 HTTP 206 Range 读取、`readContextSummary` 白名单归一、`loopControl` 白名单（只挑两个数值键）、`readSessionCwd` 取 `title`（不取 `lastPrompt`）；检查是否残留 `/api/v1/fs:content` 读 `state.json` 的鉴权路径合规性，只读公开同源接口、不手拼 `Authorization` 读密钥 |
| `src/usage-center/controller.js`（596 行调度） | **精简复用** | 保留增量 tail 调度、去抖、空闲退避与活动唤醒；去掉与旧 `page-view`/`today` 旧契约紧耦合的冗余触发，统一改为 emit 新 `UsageSnapshot` |
| `src/usage-center/pricing.js`（326 行） | **直接复用** | 整数纳元、`classifyUsage`、`cacheSavedNano`、`modelKindOf` 都很干净 |
| `src/usage-center/quota-pace.js`（107 行） | **直接复用 + 微调展示** | 补测试锁死月窗口 `minRiskUsedPct` 传参为 80 的约定；在 UI 明确「线性/近期快照估算，以官方滚动窗口为准」 |
| `src/usage-center/reminder.js`（190 行） | **替换为 `context-economics.js`** | 旧 `assessSessionReminder` 退役；保留 `computeCompactionBudget` 与 `decideCompactDraftAction`（非空草稿转剪贴板保护）两个正确小函数到新模块；删掉固定空话模板与旧 6%/1.5% 静态催促阈值，换上 P0–P6 决策树与两枚新草稿生成器 |
| `src/usage-center/session-widgets.js`（794 行）+ `widget-styles.js` | **重写精简** | 去掉工具栏双环/DS 徽章/压缩药丸三态互斥槽位逻辑与回退上下文弹层大壳；改成「左下额度与今日一体卡 DOM」+「按需一行续命提示行」两个轻组件（预计代码量减半）；保留并复用 `composer-draft.js` 的安全草稿插入与剪贴板降级 |
| `src/usage-center/composer-draft.js`（127 行） | **直接复用 + 加会话 ID 守卫** | 保留不触发 Enter/不自动发送、非空草稿保护转复制；新增「新会话 URL 路由 id ≠ 原 id 才允许写入」守卫 |
| `src/usage-center/turn-footer.js`（183 行） | **保留但默认收敛** | 按量轮尾栏 `本轮 约 ¥X` 保留（清晰有用）；订阅轮尾栏保留现有 `footerSubTokensEnabled`/`footerSubLatestOnly` 开关，避免默认每轮刷 token 噪音 |
| `src/usage-center/page-view.js`（1105 行）+ `page-styles.js` | **重构布局、复用 SVG 绘图原语** | 保留原生 `--color-*`/`--text-*` 变量、`makeTable` 数值右对齐、三图并排无柱顶数字、tooltip 定位、消耗去向真实标题；把首屏聚焦到「额度配速与渠道」主卡 + 新处理/缓存重读清晰指标带；全历史与今日口径加 `[新处理 \| 含重读]` 切换 |
| `src/usage-center/bridge-feed.js`（287 行）+ `entry.js`（1233 行） | **大幅瘦身重写** | 保留 `getFocusedSessionId` 的安全路由规则（主页 `/` 返回空防串旧会话、`/sessions/` 解析、hash 兼容、畸形路径判空）和过滤 `kcmReplay` 历史重放事件的好逻辑；`entry.js` 1233 行里大量左卡刷新/今日跨午夜/弹层管理状态机在统一 `UsageSnapshot` 后应收敛至少一半 |
| `src/panel-app/bridge.js`、`direct.js`、`shims.js` | **复用通道思想，收敛存储前缀** | 复用 kap WS 事件与本地直连通道；`shims.js` 的 `PANEL_STORAGE_PREFIXES` 改成自有品牌前缀白名单（注意同步迁移策略） |
| `src/panel-app/patch/install.mjs`、`loader.js`、自动重装 watcher | **退役/替换** | 替换为官方 `/plugins install`（走 `install-plugin.py` 或官方安装流程写入 `managed` 与 `installed.json`）+ 显式 `--apply`/`--remove`/`--status` 引导标签维护脚本 + `/brand:repair` 用户触发恢复，砍掉常驻自动重装 watcher |
| `skill/`（上游托管链、`fork-managed.json`、上游 release 下载） | **解耦剥离** | 自研插件直接走官方 `kimi.plugin.json` 分发（GitHub repo/zip URL `/plugins install`），不再经过上游 `skill` 中转下载 panel 包 |

### 7.3 建议的分阶段演进路线（供未来开工参考；本轮严格不动代码）

> 未来每一步真要写代码时，都重新走 Coding Flow 完整流程（更新 `docs/DESIGN.md`、TDD 先红后绿、跨模型评审、版本号升级与实装核验）。这里给出的是你拿着调研报告决定下一步时的施工顺序建议。

- **阶段 P0：先止血现行 KCM 里最确定的 4 个坑（若你想立刻改善现状再做；也可以跳过直接进自研新仓）**
  - 若继续沿用本仓库短期自用，最值得优先修的 4 件事（改动小、收益立竿见影）：
    1. `wire-ledger` 补记 `compactionCount` 和 `recentCompactions`（不再让后一次压缩覆盖前一次记录）；
    2. `reminder` 加「刚压缩完冷却/低占用硬抑制」与「非新鲜上下文占用不弹压缩提醒」，**绝不让带 instruction 后缀的 `/compact` 在自动压缩刚结束后触发二次压缩**；
    3. `selectQuotaRowForModel` 模糊子串匹配改为精确 provider 段匹配（修 `Kimi For Coding` / `Kimi For Coding2` 串号风险），压缩预警期不要把双环完全藏没（至少保留一行文字额度）；
    4. 把闲置的 `cacheWarmth` 接入成本提示。
  - 如果老板已经决定全面自研新品牌，可以跳过在旧品牌上迭代 P0，直接把上述修复**作为新自研插件 `context-economics` 和左栏卡的出厂设计**（本报告第 4、5 章已经包含了全部修复设计）。

- **阶段 P1：立品牌、切上游脐带、冻结数据契约（纯基础工程，不改 UI 外观大动）**
  - 定自有品牌 id、名称、图标、存储前缀；保留 MIT 版权与 `NOTICE`；清理第三方 IP 默认素材与 `rive/`（若不再用）；把外部发布/下载 URL 全部切到自有源或完全本地安装。
  - 抽离 L1 纯函数与 L0 账本核心（不依赖 DOM 的纯 ESM 模块），冻结 `UsageSnapshot v1` 契约与 `channelId` 精确映射表。
  - **验收**：所有纯函数模块在 Node `--test` 下独立通过，不 import 任何 DOM 顶层副作用模块（吸取 DESIGN §10.11.6 记录过 `entry.js` 顶层 import 含 `ResizeObserver` 模块导致 Node 单测崩溃的教训——纯逻辑层绝不反向 import UI 模块，用回调/接口注入解耦）。

- **阶段 P2：实现新上下文经济算法 + 左栏「额度与今日」一体卡 + 按需交接草稿（核心产品价值落地）**
  - TDD 实现 `context-economics.js`（P0–P6 规则、三档参数、冷却抑制、缓存冷热判断、本地确定性交接草稿生成器、密钥脱敏、字符预算截断、定向 `/compact` 反膨胀指令生成器）。
  - 实现左栏 L-B 一体卡（或按你最终选择做 L-A）与输入框「平时零额度节点、仅 5h 高危/续命窗口出现一行提示」的新契约；提供「经典双环位置」可逆开关。
  - 先上**影子统计模式**（插件本地记录：提醒出现了多少次、你点了哪个按钮、提醒后 30 分钟内有没有照样触发官方 auto 压缩、拦截了几次压缩后重复提醒），跑 1–2 周用真实使用数据校准三档阈值。
  - **验收**：
    - 全部规则分支单测覆盖（特别是：自动压缩刚发生 10 秒且旧 `tokensUsed` 尚未刷新时 UI 不弹药丸；缓存热 vs 冷给出不同成本文案；`compactionCount` 达阈值才强推新开；阶段收口误报时用户点「继续本任务」后不再重复骚扰）；
    - 真机 KimiCU 截图核验：左栏配速条与倒计时清晰、输入框恢复原生整洁、模型选择器不跳位、DeepSeek 与多 Kimi 渠道切换不串号。

- **阶段 P3：迁移为官方 `kimi.plugin.json` 托管插件，打通「设置 → 插件」全生命周期**
  - 编写合法 `kimi.plugin.json`（`name`/`version`/`description`/`license`/`interface.displayName`/`shortDescription`/`locales`、`commands`、`hooks`（若采用）、`skills`（若有）路径全部 `./` 相对且显式声明），不带官方忽略的 `inject`/`tools` 等字段。
  - 走官方安装通道（设置 → 插件 → Custom 输入本地目录，或 `/plugins install <本地路径>`，或 `install-plugin.py` 走官方 TUI pty 安装）安装进 `$KIMI_CODE_HOME/plugins/managed/<id>/` 并核对 `installed.json` 由官方写入。
  - 实现 DOM loader 对官方启用状态的完整 mount/teardown 闭环；提供 `--status`（默认只读）/`--apply`/`--remove` 的引导标签维护脚本与 `/brand:repair` 命令；保留斜杠命令兜底入口。
  - **验收（必须真机逐项过）**：
    1. 「设置 → 插件」列表能看到你的产品名、版本与中文简介（**插件图标是否显示在列表中不作为硬性验收项**：官方 `plugins.html` 列出的 `interface` 字段只有 `displayName`/`shortDescription`/`longDescription`/`developerName`/`websiteURL`/`locales` 等，未承诺顶层插件图标字段，`iconUrl` 仅见于 `mcpOverrides`/`skillOverrides`；若桌面端实际显示默认或自定义图标则如实记录）；Space/开关切换 `enabled` 后，**桌面上的左栏卡与提示 UI 在约定时间内干净消失与恢复，无残留 `<style>`、无残留定时器**（可用 Performance/任务管理器观察禁用后 CPU 归零）；
    2. `/plugins disable <id>` + `/reload`（或桌面等效操作）后 CLI hooks/commands 同步停用；
    3. 完整卸载流程：先移除/清理引导标签再执行官方移除，确认 `desktop-dist/index.html` 无残留标签、`managed` 记录由官方处理、你的源码目录不被误删（官方文档说明 Removing 只删安装记录、保留 managed 副本与源目录——卸载清理脚本可把残留 managed 缓存目录的处理向用户说明清楚，不静默乱删）；
    4. 模拟客户端升级覆盖 `index.html` 场景：引导标签丢失后，插件状态自检能发现并提示一键 `/brand:repair`，不需要后台常驻 watcher 偷改文件；
    5. 打包前跑秘密扫描（确保没有 API key/OAuth token/本机私密路径硬编码进发布包）与许可证检查（上游 MIT 全文在位、无 `node_modules` 冗余与 AGPL 代码混入）。

### 7.4 未来实施时建议优先写的测试场景（先 RED 后 GREEN 的测试清单草案）
为这份调研算法把边界测试提前想全，未来 TDD 时可以直接照着写测试文件：
1. **防二次压缩与陈旧用量（专门覆盖陈旧 `tokensUsed = 891_000`）**：`lastCompactionAt = now - 20_000`（20 秒前刚 auto 压缩）、压缩后真实 `used = 42_000`（`tokenSampleAt = lastCompactionAt + 1_000`），但调用方同时误传了压缩前缓存的旧值 `rawUsed = 891_000`（`rawTokenSampleAt = lastCompactionAt - 60_000`）→ ①纯函数步骤 0 丢弃 `891_000` 采用压缩后值，`action === 'none'` 且 `primary === 'none'`；②视图层渲染时**即使故意传入错误的 `tokensUsed = 891_000`（使 `freeRatio ≈ 0`）与 `tokenSampleAt = lastCompactionAt + 1_000`**，纯时间硬守卫 `now - lastCompactionAt < 90_000` 仍强制调用 `removeCompactUi()`，断言药丸与提示行 DOM 节点数为 0；③模拟 `now - lastCompactionAt = 100_000`（超过 90 秒但在 30 分钟冷却内，`used = 42_000 < 0.45*triggerTokens`）→ `inCooldown === true`，纯函数仍返回 `primary === 'none'`。
2. **冷却快涨立即退出（防过度压制，使用 1M 窗口精确整数核验）**：固定 `max = 1_048_576`、`triggerTokens = 891_290`、样本不足走默认 `leadTokens = 60_000`；`lastCompactionAt = now - 10 * 60_000`（10 分钟前压缩，`compactionCount = 1`）、`modelKind = 'subscription'`、`quotaHigh5h = false`、`taskBoundaryScore = 0`、`cacheWarmthState = 'cool'`、`policy = balanced`：①正向用例 `used = 846_726`（精确余量 `freeSpace = 891_290 - 846_726 = 44_564 <= 60_000` → `nearTrigger === true`，且 `used = 846_726 > 0.45 * 891_290 = 400_780.5` → `inCooldown === false`）→ 命中 P5c 返回 `primary === 'handoff_new'`（非 `none`，证明冷却没有在上下文快涨时压制提醒）；②反向对照 `used = 713_032`（精确余量 `freeSpace = 891_290 - 713_032 = 178_258 > 60_000`）→ `inCooldown` 同样为 `false`（因已超 `0.45 * triggerTokens`），但 `nearTrigger === false`，在上述非高危非收口条件下命中 P6 返回 `primary === 'none'`（证明 `0.80*trigger` 不会被误判为临近）。
3. **压缩代数拐点（同口径参数）**：固定 `modelKind = 'subscription'`、`nearTrigger = true`、`taskBoundaryScore = 0`、非 5h 高危：①`cacheWarmth = 'warm'` 时 `compactionCount = 0` 与 `1` 均 `primary === 'compact_focused'`；②`compactionCount = 2`（默认 `balanced` 的 `compactionCountThreshold = 2`）无论 warm 与否均 `primary === 'handoff_new'` 且 `secondary === 'compact_focused'`；③`steady` 档（`threshold = 3`）下 `compactionCount = 2` 且 `cacheWarmth = 'cool'` → 命中 P5c 且 `p5cPreferCompactWhenCool === true` 返回 `primary === 'compact_focused'`。
4. **5h 高危联动（v2：两种场景都主推准备交接文档，推荐位零压缩）**：`modelKind = 'subscription'`、`quotaHigh5h = true`（`fiveHourPct = 88`）：①上下文 `used/max = 0.45` 且**未进 `nearTrigger`**（远离触发线）且 `taskBoundaryScore = 0` → 必须输出 `primary === 'prepare_handoff'`、`secondary === 'quota_only'`（**主动推准备交接文档**，不强推压缩也不逼立即新开），视图层主按钮为「一键生成交接文档（不影响当前会话）」且**无 `/compact` 按钮**；模拟点击主按钮 → 断言仅调用剪贴板写入与本地备份文件写入（各 1 次），**模型调用 0 次、原会话 ID 未变、输入框草稿未动、未跳转新建会话路由**，并出现「刷新交接文档」入口；②上下文已 `nearTrigger === true`（如 `used = triggerTokens - leadTokens`）→ 命中 P2 输出 `primary === 'prepare_handoff'`、`secondary === 'handoff_new'`，`[primary, secondary]` 集合中**不包含 `compact_focused`**（5h 高危推荐位不推原地压缩），理由含「配额耗尽直接失败风险、先本地备交接保险」；③`used/max = 0.15` 且 5h 高危 → 同样命中 P1 输出 `primary === 'prepare_handoff'`；④**`pace` 真实返回对象字段映射单测（覆盖 `fiveHourPct < 80` 的第二分支，防把绝对时间戳当间隔）**：传入模拟 `computeWindowPace` 返回对象 `pace = { paceKnown: true, risk: true, projectedExhaustMs: now + 20 * 60_000 }` 与 `fiveHourPct = 65`、`modelKind = 'subscription'` → 步骤 0 映射后 `paceKnown === true`、`paceRisk === true`、`projectedExhaustInMs === 1_200_000`，断言 `quotaHigh5h === true`（且非临近压缩时命中 P1 给 `prepare_handoff`）；同对象改为 `projectedExhaustMs: now + 50 * 60_000`（`projectedExhaustInMs = 3_000_000 > 2_700_000`）→ 断言 `quotaHigh5h === false`；另测 `projectedExhaustMs: Infinity` → `projectedExhaustInMs === null` 且不抛错。
5. **按量/未定价模型分支可达性（防 P2 按量死分支回归）**：`modelKind = 'priced'`（如 DeepSeek）且 `fiveHourPct` 为 null → ①`compactionCount = 2`、`nearTrigger = true` → 必须命中 P3 返回 `handoff_new`；②`compactionCount = 0`、`nearTrigger = true`、`cacheWarmth = 'na'` → 必须命中 P5b 返回 `compact_focused`；③`compactionCount = 1`、`nearTrigger = true`、`cacheWarmth = 'na'`（`balanced` 档）→ 必须命中 P5c 返回 `handoff_new`；④`modelKind = 'unpriced'` 同组用例同样不抛错且返回合法枚举。
6. **缓存冷热分支（明确原始返回对象与映射标量分离）**：`modelKind = 'subscription'`，设 `cacheWarmthObj = computeCacheWarmth(...)` 原始返回对象：①`idleMs = 15m` 且 `lastCacheHitRatio = 0.995` → 原始对象断言 `cacheWarmthObj.state === 'warm'`，经步骤 0 映射后 `cacheWarmthState === 'warm'`，在 P5 命中 P5a；②`idleMs = 35m` → `cacheWarmthObj.state === 'cool'`、`cacheWarmthState === 'cool'`，不落入 `cacheWarmthState === 'warm'`，且 P5b 按钮说明带冷缓存重读成本提示；③`idleMs = 10m` 但 `lastCacheHitRatio = 0.2` → 自研校正逻辑输出 `cacheWarmthObj.state === 'broken'`（不盲信 25m 时间窗），映射 `cacheWarmthState === 'broken'`，落入 `cacheWarmthState !== 'warm'` 分支。
7. **完备性属性测试（property test）**：对随机生成 10,000 组输入（覆盖 `compactionCount ∈ 0..8`、随机 `used/max ∈ 0..1.1`、`modelKind ∈ subscription/priced/unpriced`、随机 `compactionPhase`、随机 `cacheWarmth`、随机 `quotaHigh5h`）断言：`decideContinuation` 返回值 `primary` 与 `action` 相等且属于**五元合法枚举 `{ 'none', 'quota_only', 'prepare_handoff', 'compact_focused', 'handoff_new' }`**、`secondary` 为该五元枚举之一或 `null`、**永不抛异常且永不返回 `undefined`**；并断言**凡是 `modelKind === 'subscription' && quotaHigh5h === true`（且非 P0 抑制）的输入，`[primary, secondary]` 中均不包含 `'compact_focused'`、`primary` 恒为 `'prepare_handoff'`**（把「5h 高危只推准备交接、推荐位零压缩」固化为全局不变量）；同时验证 `P5b` 条件与 `P5c` 条件在到达 P5 的输入上互斥且并集为全集。
8. **渠道精确绑定**：`modelAlias = 'Kimi For Coding2/k3.1-pro'`，渠道列表同时含 `Kimi For Coding` 与 `Kimi For Coding2` → 必须精确选中 `Kimi For Coding2` 行，绝不因 `includes` 子串错选前一个；未知 provider → 显示未绑定而非偷用第一行数据。
9. **交接草稿质量与安全**：草稿不以 `/` 开头（防被当 slash 命令解析）；总长度 ≤ 设定字符硬上限；不含 `sk-...` 测试假密钥（脱敏为 `<REDACTED>`）；修改文件清单来自工具调用路径去重且 ≤12 个；末尾含原会话 `wire.jsonl` 绝对路径与 `sessionId`；草稿含「未验证的助手自述」标识区分；非空输入框草稿绝不覆盖（返回 clipboard 模式且剪贴板写入 1 次、原输入框值不变、零 `keydown Enter` 事件）；负收益标记测试（`tokensAfter >= tokensBefore` 的事件在账本复盘中标记为负收益）。

---

## 8. 附录

### 附录 A：本轮引用的一手 URL 与源码锚点清单（均经本轮实际访问或读取）

#### A1. 外部优秀项目仓库（星数与许可证 2026-12-25 GitHub API 实测）
- claude-hud（29,439★，MIT）：https://github.com/jarrodwatts/claude-hud （README 实读）
- CodexBar（23,886★，MIT）：https://github.com/steipete/CodexBar （README 实读）
- ccusage（20,037★，MIT）：https://github.com/ccusage/ccusage （`apps/ccusage/README.md` 实读；原 `ryoppippi/ccusage` 重定向至此）
- cc-switch（163,767★，MIT）：https://github.com/farion1231/cc-switch （README Features / Usage & Cost Tracking 段实读）
- ccstatusline（13,837★，MIT）：https://github.com/sirmalloc/ccstatusline （README 实读，含冷启动性能实测表）
- Claude-Code-Usage-Monitor（8,839★，MIT）：https://github.com/Maciek-roboblog/Claude-Code-Usage-Monitor （README v4.0.0 Key Features 实读）
- tokscale（6,089★，根 MIT + `packages/frontend` AGPL-3.0-only）：https://github.com/junhoyeo/tokscale ；子包许可证据：https://github.com/junhoyeo/tokscale/blob/main/packages/frontend/package.json
- claude-pace（249★，MIT）：https://github.com/Astro-Han/claude-pace
- kimi-quota-statusline（7★，MIT）：https://github.com/OrderG-X/kimi-quota-statusline （README 中英全文实读）
- CCometixLine（3,594★，无 LICENSE 文件）：https://github.com/Haleclipse/CCometixLine
- langfuse（39,018★，MIT 核心 + `ee/` 商业许可）：https://github.com/langfuse/langfuse （`LICENSE` 原文实读）
- litellm（65,724★，MIT 核心 + `litellm/enterprise/` 商业许可）：https://github.com/BerriAI/litellm （`LICENSE` 原文实读）
- Helicone（6,329★，Apache-2.0）：https://github.com/Helicone/helicone
- claude-code-router（38,703★，MIT，方向排除）：https://github.com/musistudio/claude-code-router
- t3code（110,622★，MIT）中用户要求展示 Kimi 订阅配额的社区讨论（生态需求旁证）：https://github.com/pingdotgg/t3code/discussions/36167
- 上游 KCM（149★，MIT）：https://github.com/bfjnbvf/kimi-code-monitor

#### A2. 上下文压缩 / Handoff 机制源码与官方文章
- Kimi Code 官方开源仓（8,483★，MIT）：https://github.com/MoonshotAI/kimi-code
  - `strategy.ts`：https://github.com/MoonshotAI/kimi-code/blob/main/packages/agent-core-v2/src/features/compaction/strategy.ts （raw HTTP 200 已核实）
  - `compaction-instruction.md`：https://github.com/MoonshotAI/kimi-code/blob/main/packages/agent-core-v2/src/features/compaction/compaction-instruction.md （raw HTTP 200 已核实）
  - `compactionRetention.ts`：https://github.com/MoonshotAI/kimi-code/blob/main/packages/agent-core-v2/src/agent/contextMemory/compactionRetention.ts （raw HTTP 200 已核实）
  - `compactionHandoff.ts`：https://github.com/MoonshotAI/kimi-code/blob/main/packages/agent-core-v2/src/agent/contextMemory/compactionHandoff.ts
  - `fullCompactionService.ts`：https://github.com/MoonshotAI/kimi-code/blob/main/packages/agent-core-v2/src/features/compaction/fullCompactionService.ts
  - `contextRecovery.ts` / `context-recovery-footer.md`：同目录 `src/features/compaction/` 下（本地二进制内嵌源码已逐行读取）
- opencode（235,928★，MIT，默认分支 `dev`）：
  - 压缩核心源码（本轮实读）：https://github.com/anomalyco/opencode/blob/dev/packages/core/src/session/compaction.ts
  - 压缩配置 schema：https://github.com/anomalyco/opencode/blob/dev/packages/schema/src/config/compaction.ts
- codex（139,899★，Apache-2.0）：
  - `compact.rs`（本轮实读）：https://github.com/openai/codex/blob/main/codex-rs/core/src/compact.rs
  - `compact_token_budget.rs`（本轮全文实读，Token-Budget 跳过摘要换新窗口）：https://github.com/openai/codex/blob/main/codex-rs/core/src/compact_token_budget.rs
  - `tasks/compact.rs`（本轮实读，`Feature::TokenBudget` 分支）：https://github.com/openai/codex/blob/main/codex-rs/core/src/tasks/compact.rs
  - 多次压缩失真讨论 Issue #14347：https://github.com/openai/codex/issues/14347
  - Better compaction Discussion #17330：https://github.com/openai/codex/discussions/17330
  - OpenAI API Compaction 官方文档：https://developers.openai.com/api/docs/guides/compaction
- gemini-cli（110,227★，Apache-2.0，本轮实读源码）：
  - `chatCompressionService.ts`：https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/context/chatCompressionService.ts
  - `contextCompressionService.ts`：https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/context/contextCompressionService.ts
- cline（72,341★，Apache-2.0，本轮实读源码）：
  - `condense.ts`（CLINE-2503 假 `/compact` 教训）：https://github.com/cline/cline/blob/main/apps/vscode/src/core/controller/slash/condense.ts
  - `newTask.ts`：https://github.com/cline/cline/blob/main/apps/vscode/src/core/controller/task/newTask.ts
- 第三方压缩研究综述与 badlogic 对比 gist（含 Codex/Claude/OpenCode/Amp 早期实现对比与评论实测）：https://gist.github.com/badlogic/cd2ef65b0697c4dbe2d13fbecb0a0a5f
- Amp 官方：
  - Handoff (No More Compaction)：https://ampcode.com/news/handoff
  - Context Management 官方指南：https://ampcode.com/guides/context-management
- Anthropic 官方工程博客：
  - Effective Context Engineering for AI Agents：https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
  - Harness design for long-running application development（含 context anxiety、context reset 及 Opus 4.5/4.6 迭代修正）：https://www.anthropic.com/engineering/harness-design-long-running-apps
- Chroma Context Rot 技术报告（2025-07-14）：https://www.trychroma.com/research/context-rot
- Anchored Structured Context Compaction 模式页（含 OpenClaw 回放数据、Evidence Grade 与样本局限披露）：
  - https://agentic-patterns.com/patterns/anchored-structured-context-compaction/
  - 其引用的 OpenClaw 提交：https://github.com/openclaw/openclaw/commit/c8f846db87bea6926e97d940eb772b07e619e6da
- Letta（记忆型 agent 平台参考，Apache-2.0，25,816★）：https://github.com/letta-ai/letta

#### A3. Kimi Code 官方文档与本机宿主事实来源
- Membership（周限额取消、5h 滚动窗口、月总额、K3.2 Flash 配额倍数、Extra Usage 规则与月消费上限）：https://www.kimi.com/code/docs/en/kimi-code/membership.html
- Sessions & Context（`/new`、`/clear`、`/fork`、`/compact` 提示与忙碌预约/自动压缩后跳过规则、会话目录结构、导出的敏感性提示）：https://www.kimi.com/code/docs/en/kimi-code-cli/guides/sessions.html
- Slash Commands（`/compact` 别名与参数、`/undo` 不可跨压缩回退、`/btw` 侧边 fork 对话、`/usage`、`/export-md` 等）：https://www.kimi.com/code/docs/en/kimi-code-cli/reference/slash-commands.html
- Plugins 官方文档（manifest 支持字段、`inject` 等忽略字段、`managed` 安装与 `installed.json`、启停联动 hooks 与 MCP、路径安全与不上传的安装语义）：https://www.kimi.com/code/docs/en/kimi-code-cli/customization/plugins.html
- Hooks 官方文档（事件全集：`PreCompact`/`PostCompact` 纯观察且 `PreCompact` 返回值完全被忽略、`SessionHeartbeat` 60 秒、`additionalContext` 仅 `SessionStart`/`UserPromptSubmit`、fail-open 设计）：https://www.kimi.com/code/docs/en/kimi-code-cli/customization/hooks.html
- Context Caching 官方定价与 TTL 规则（k3.1-pro 缓存命中 $0.2/MTok 为未命中 1/10、未命中 $2/MTok、5m 写 $2/MTok、1h 写 $4/MTok、默认 5m、命中免费滑动续期、前缀任何变化导致后续不可复用）：https://platform.kimi.ai/docs/guide/context-caching
- 模型价格页（K3 系列 1,048,576 上下文、`kimi-k3.2-flash` 未在开放 API 上架提示、缓存写按 TTL 分开计费说明；表格为 JS 渲染）：https://platform.kimi.ai/docs/pricing/chat
- 本机宿主与工具包只读核实路径：
  - KCM 源码：`src/usage-center/{reminder,wire-ledger,session-widgets,quota-pace,pricing,contracts}.js`、`docs/DESIGN.md` §7–§9、`LICENSE`、`components/preview/package.json`。
  - Kimi Code 二进制内嵌源码与资源：`~/.kimi-code/bin/kimi`、`/Applications/Kimi Code.app/Contents/Resources/desktop-dist/assets/*.css` 与 `main-*.js`（`sidebarWidth` 默认 270、最小 220、`ctx-trigger` 样式与 `ContextComposition` 原生预算公式常量 `0.85`/`5e4`）。
  - 本机已安装托管插件 `kimi-plugin-kit`（工程规范与模板）：`~/.kimi-code/plugins/managed/kimi-plugin-kit/skills/kimi-plugin-kit/SKILL.md`（其规则作为工程实践参考，非 Moonshot 官方文档替代）。

---

### 附录 B：本机压缩统计可复现只读脚本（供老板或未来维护者随时复核本报告核心数字）

下面这段脚本**完全只读**：只扫描 `~/.kimi-code/sessions/*/*/agents/main/wire.jsonl`，不读取/打印任何对话正文或摘要文本（只算字符长度和 token 数字段），不写任何文件，逐行容错（兼容 macOS 自带 Python 3.9）。在本机运行约 1–2 秒，可复现本报告**表 A、表 B-1、表 B-2、表 B-3（含所有配对前后中位与升降占比）、负收益个案、表 C（含耗时与成本范围/合计/冷热占比）、表 D 周期指标与 4.3.1 的新会话初始基线**。分位数统一取排序后下标 `min(n-1, int(n*q))`（与正文计算口径一致）；`cycTurns` 指两次压缩之间 `inputOther+inputCacheRead > 0` 的主代理 `usageScope='turn'` 请求条数。

<!-- REPRO-SCRIPT-START -->
```python
import glob, json, os, statistics
from collections import Counter, defaultdict

files = sorted(glob.glob(os.path.expanduser("~/.kimi-code/sessions/*/*/agents/main/wire.jsonl")))

def nums(xs):
    return sorted(x for x in xs if isinstance(x, (int, float)))

def med(xs):
    v = nums(xs)
    return round(statistics.median(v), 1) if v else None

def med3(xs):
    v = nums(xs)
    return round(statistics.median(v), 3) if v else None

def pct(xs, q):
    v = nums(xs)
    return round(v[min(len(v) - 1, int(len(v) * q))], 1) if v else None

def t_tot(u):
    return (u.get("inputOther") or 0) + (u.get("inputCacheRead") or 0) + (u.get("inputCacheCreation") or 0)

sess_counts = Counter()
rows = []
fresh_meas, fresh_ft_in = [], []

for fp in files:
    sid = fp.split("/agents/")[0].split("/")[-1]
    evs = []  # (lineNo, kind, time, payload)
    with open(fp, encoding="utf-8", errors="replace") as f:
        for ln, line in enumerate(f, 1):
            if '"type"' not in line:
                continue
            if not ('"usage.record"' in line or 'compaction' in line
                    or '"token_counting.measured"' in line or '"turn.prompt"' in line):
                continue
            try:
                o = json.loads(line)
            except Exception:
                continue
            t = o.get("type")
            if t not in ("context.apply_compaction", "full_compaction.begin", "usage.record",
                         "token_counting.measured", "turn.prompt"):
                continue
            if o.get("agentId") not in (None, "main"):
                continue
            ts = o.get("time") if isinstance(o.get("time"), (int, float)) else 0
            if t == "usage.record":
                sc = o.get("usageScope")
                if sc == "session":
                    evs.append((ln, "u_sess", ts, o.get("usage") or {}))
                elif sc == "turn":
                    evs.append((ln, "u_turn", ts, o.get("usage") or {}))
            elif t == "context.apply_compaction":
                evs.append((ln, "apply", ts, o))
            elif t == "full_compaction.begin":
                evs.append((ln, "begin", ts, o))
            elif t == "token_counting.measured":
                evs.append((ln, "meas", ts, o.get("tokens")))
            elif t == "turn.prompt":
                evs.append((ln, "prompt", ts, None))

    comp_idx = [i for i, e in enumerate(evs) if e[1] == "apply"]
    sess_counts[len(comp_idx)] += 1
    first_apply_ln = evs[comp_idx[0]][0] if comp_idx else 10**12

    # 新会话初始基线（首次压缩之前的首次 measured 与首个 turn 输入）
    fm = next((e[3] for e in evs if e[1] == "meas" and e[0] < first_apply_ln
               and isinstance(e[3], (int, float)) and e[3] > 0), None)
    if fm:
        fresh_meas.append(fm)
    ft = next((e for e in evs if e[1] == "u_turn" and e[0] < first_apply_ln and t_tot(e[3]) > 0), None)
    if ft:
        fresh_ft_in.append(t_tot(ft[3]))

    for pos, ei in enumerate(comp_idx):
        ln, _, ts, o = evs[ei]
        ord_ = pos + 1
        prev_ln = evs[comp_idx[pos - 1]][0] if pos > 0 else -1
        prev_ts = evs[comp_idx[pos - 1]][2] if pos > 0 else None
        next_ln = evs[comp_idx[pos + 1]][0] if pos + 1 < len(comp_idx) else 10**12

        b_cands = [b for b in evs if b[1] == "begin" and prev_ln < b[0] < ln and 0 <= ts - b[2] <= 1_200_000]
        b = b_cands[-1] if b_cands else None
        lo_b = b[0] if b else prev_ln
        us = [u[3] for u in evs if u[1] == "u_sess" and lo_b < u[0] <= ln]
        io = sum(u.get("inputOther") or 0 for u in us)
        cr = sum(u.get("inputCacheRead") or 0 for u in us)
        cc = sum(u.get("inputCacheCreation") or 0 for u in us)
        out = sum(u.get("output") or 0 for u in us)
        tot_in = io + cr + cc

        turns_after = [e for e in evs if e[1] == "u_turn" and ln < e[0] < next_ln and t_tot(e[3]) > 0]
        first_in = t_tot(turns_after[0][3]) if turns_after else None
        first_hit = ((turns_after[0][3].get("inputCacheRead") or 0) / first_in) if first_in else None
        meas_after = next((e[3] for e in evs if e[1] == "meas" and ln < e[0] < next_ln
                           and isinstance(e[3], (int, float)) and e[3] > 0), None)
        summ = o.get("summary") if isinstance(o.get("summary"), str) else ""
        csum = o.get("contextSummary") if isinstance(o.get("contextSummary"), str) else ""
        before = o.get("tokensBefore")
        after = o.get("tokensAfter")
        cyc_turns = len([e for e in evs if e[1] == "u_turn" and prev_ln < e[0] < ln
                         and ((e[3].get("inputOther") or 0) + (e[3].get("inputCacheRead") or 0)) > 0])

        rows.append({
            "sid": sid, "ord": ord_, "ln": ln, "time": ts,
            "before": before, "after": after,
            "ratio": (after / before) if (before and after) else None,
            "kept": o.get("keptUserMessageCount"),
            "sumChars": len(summ), "csumChars": len(csum), "sumOut": o.get("summaryOutputTokens"),
            "src": (b[3].get("source") if b else None),
            "hasInstr": bool(b and isinstance(b[3].get("instruction"), str) and b[3]["instruction"].strip()),
            "u_n": len(us), "io": io, "cr": cr, "cc": cc, "out": out,
            "noncache": ((io + cc) / tot_in) if tot_in > 0 else None,
            "cost": (io * 2.0 + cr * 0.2 + cc * 2.0 + out * 10.0) / 1e6,
            "durS": ((ts - b[2]) / 1000.0) if (b and ts >= b[2]) else None,
            "meas": meas_after, "firstIn": first_in, "firstHit": first_hit,
            "cycTurns": cyc_turns,
            "cycPrompts": len([e for e in evs if e[1] == "prompt" and prev_ln < e[0] < ln]),
            "cycMin": ((ts - prev_ts) / 60000.0) if prev_ts else None,
        })

# ===== 表 A =====
n_gt0 = {k: v for k, v in sess_counts.items() if k > 0}
ge2 = sum(v for k, v in n_gt0.items() if k >= 2)
tot_comp_sess = sum(n_gt0.values())
print("== 表A ==")
print(f"主会话={len(files)} 无压缩={sess_counts[0]}({round(sess_counts[0]/len(files)*100,1)}%) "
      f"有压缩={tot_comp_sess}({round(tot_comp_sess/len(files)*100,1)}%) 分布={dict(sorted(n_gt0.items()))} 总压缩事件={len(rows)}")
print(f">=2次压缩占比={ge2}/{tot_comp_sess}={round(ge2/tot_comp_sess*100,1)}% "
      f"source={dict(Counter(str(r['src']) for r in rows))} 带instruction={sum(1 for r in rows if r['hasInstr'])}/{len(rows)}")
print(f"严格1:1 session-usage配对={sum(1 for r in rows if r['u_n']==1)}/{len(rows)} cc全0={all(r['cc']==0 for r in rows)}")

# ===== 表 B-1（全组中位） =====
print("== 表B-1 全组中位 ==")
for od in (1, 2, 3):
    s = [r for r in rows if r["ord"] == od]
    mh = [r["firstHit"] for r in s if r["firstHit"] is not None]
    print(f"第{od}次 n={len(s)} before中位={med([r['before'] for r in s])} "
          f"beforeP25={pct([r['before'] for r in s],0.25)} beforeP75={pct([r['before'] for r in s],0.75)} | "
          f"after中位={med([r['after'] for r in s])} afterP25={pct([r['after'] for r in s],0.25)} afterP75={pct([r['after'] for r in s],0.75)} "
          f"ratio中位%={round(statistics.median(nums([r['ratio'] for r in s]))*100,2)} | "
          f"kept中位={med([r['kept'] for r in s])} sumChars={med([r['sumChars'] for r in s])} csumChars={med([r['csumChars'] for r in s])} "
          f"sumOut={med([r['sumOut'] for r in s])} | meas中位={med([r['meas'] for r in s])}(n={len(nums([r['meas'] for r in s]))}) "
          f"首turn输入={med([r['firstIn'] for r in s])} 首turn命中%={round(statistics.median(mh)*100,1) if mh else None}")

# ===== 表 B-2（纯 auto 全组中位） =====
print("== 表B-2 纯auto全组 ==")
for od in (1, 2, 3):
    s = [r for r in rows if r["ord"] == od and r["src"] == "auto"]
    print(f"auto第{od}次 n={len(s)} before中位={med([r['before'] for r in s])} after中位={med([r['after'] for r in s])} "
          f"kept中位={med([r['kept'] for r in s])} meas中位={med([r['meas'] for r in s])}")

# ===== 表 B-3（配对子集）与负收益个案 =====
print("== 表B-3 同会话配对 ==")
by_sid = defaultdict(list)
for r in sorted(rows, key=lambda x: (x["sid"], x["ln"])):
    by_sid[r["sid"]].append(r)

def pair_stat(label, pick, pred):
    pr = []
    for v in by_sid.values():
        if len(v) <= max(a for a, _ in pick):
            continue
        pair = [v[i] for i, _ in pick]
        if pred(pair):
            pr.append((pair[0], pair[-1]))
    if not pr:
        print(label, "无样本")
        return
    n = len(pr)
    a_up = sum(1 for a, b in pr if b["after"] is not None and a["after"] is not None and b["after"] > a["after"])
    k_valid = [(a["kept"], b["kept"]) for a, b in pr if isinstance(a["kept"], (int, float)) and isinstance(b["kept"], (int, float))]
    k_up = sum(1 for x, y in k_valid if y > x)
    k_eq = sum(1 for x, y in k_valid if y == x)
    ar = med3([b["after"] / a["after"] for a, b in pr if a["after"] and b["after"]])
    print(f"{label}: n={n} after {med([a['after'] for a,b in pr])}->{med([b['after'] for a,b in pr])} "
          f"上升={a_up}/{n}({round(a_up/n*100,1)}%) 比值中位={ar} | "
          f"kept {med([x for x,_ in k_valid])}->{med([y for _,y in k_valid])} 增加={k_up}/{len(k_valid)} 持平={k_eq}")

pair_stat("全部1->2", [(0, 1), (1, 1)], lambda p: True)
pair_stat("干净1->2(cycTurns>0)", [(0, 1), (1, 1)], lambda p: p[1]["cycTurns"] > 0)
pair_stat("纯auto干净1->2", [(0, 1), (1, 1)], lambda p: p[1]["cycTurns"] > 0 and p[0]["src"] == "auto" and p[1]["src"] == "auto")
pair_stat("全部2->3", [(1, 1), (2, 1)], lambda p: True)
pair_stat("干净2->3(cycTurns>0)", [(1, 1), (2, 1)], lambda p: p[1]["cycTurns"] > 0)

neg = [r for r in rows if r["after"] is not None and r["before"] is not None and r["after"] >= r["before"]]
low_b = [r for r in rows if isinstance(r["before"], (int, float)) and r["before"] < 700_000]
others_b = [r["before"] for r in rows if isinstance(r["before"], (int, float)) and r["before"] >= 700_000]
print(f"负收益压缩(after>=before) n={len(neg)} 明细={[(r['before'], r['after'], r['src'], r['cycTurns'], med([r['durS']])) for r in neg]}")
print(f"before<70万的压缩 n={len(low_b)}；其余压缩before最小值={min(others_b) if others_b else None}")

# ===== 表 C（代价：耗时与成本） =====
print("== 表C 代价 ==")
cold = [r for r in rows if (r["noncache"] or 0) >= 0.5]
warm = [r for r in rows if (r["noncache"] or 0) < 0.5]
tot_c = sum(r["cost"] for r in rows)
for od in (1, 2, 3):
    s = [r for r in rows if r["ord"] == od]
    print(f"第{od}次耗时s: 中位={med([r['durS'] for r in s])} P90={pct([r['durS'] for r in s],0.9)} "
          f"u_io中位={med([r['io'] for r in s])} u_cr中位={med([r['cr'] for r in s])} u_out中位={med([r['out'] for r in s])}")
print(f"冷缓存 n={len(cold)}/{len(rows)}({round(len(cold)/len(rows)*100,1)}%) 平均io={round(sum(r['io'] for r in cold)/max(1,len(cold)))} "
      f"单次成本中位$={med3([r['cost'] for r in cold])} 总成本$={round(sum(r['cost'] for r in cold),2)}")
print(f"热缓存 n={len(warm)}/{len(rows)} 平均io={round(sum(r['io'] for r in warm)/max(1,len(warm)))} "
      f"单次成本中位$={med3([r['cost'] for r in warm])} 总成本$={round(sum(r['cost'] for r in warm),2)}")
print(f"冷成本占比%={round(sum(r['cost'] for r in cold)/tot_c*100,1)} 单次成本min/中位/max$={round(min(r['cost'] for r in rows),3)}/{med3([r['cost'] for r in rows])}/{round(max(r['cost'] for r in rows),3)}")
print(f"{len(rows)}次合计: io={sum(r['io'] for r in rows)}({round(sum(r['io'] for r in rows)/1e6,2)}M) "
      f"cr={sum(r['cr'] for r in rows)}({round(sum(r['cr'] for r in rows)/1e6,2)}M) out={sum(r['out'] for r in rows)}({round(sum(r['out'] for r in rows)/1e6,3)}M) "
      f"总等值$={round(tot_c,2)}")

# ===== 表 D（周期续航）与新会话基线 =====
print("== 表D 周期与新会话基线 ==")
for target_od in (2, 3):
    s = [r for r in rows if r["ord"] == target_od]
    ct = nums([r["cycTurns"] for r in s])
    print(f"通往第{target_od}次的周期 n={len(s)} cycTurns中位={med(ct)}(min={min(ct) if ct else None},max={max(ct) if ct else None}) "
          f"cycPrompts中位={med([r['cycPrompts'] for r in s])} cycMin中位={med([r['cycMin'] for r in s])}")
print(f"新会话首次measured n={len(fresh_meas)} 中位={med(fresh_meas)} P25={pct(fresh_meas,0.25)} P75={pct(fresh_meas,0.75)}")
print(f"新会话首个turn输入 n={len(fresh_ft_in)} 中位={med(fresh_ft_in)} P25={pct(fresh_ft_in,0.25)} P75={pct(fresh_ft_in,0.75)}")
print(f"页脚+前缀字符开销(contextSummary-summary)中位={med([r['csumChars']-r['sumChars'] for r in rows])} "
      f"min={min(r['csumChars']-r['sumChars'] for r in rows)} max={max(r['csumChars']-r['sumChars'] for r in rows)}")
```
<!-- REPRO-SCRIPT-END -->

---

### 附录 C：本报告与现行 `docs/DESIGN.md`、老板既往拍板的关系

1. **不替代现行设计真源**：`docs/DESIGN.md` §10 仍是现行 KCM `4.0.1.8` 插件的实现契约真源。本报告是面向「未来自研独立插件」的调研与前瞻设计分析，本轮不改 `DESIGN.md`、不改代码。本报告不采用任何职能路由、58731 常驻服务或旧阈值方案。
2. **尊重老板既往亲自拍板的偏好，并提出新选项供你重新选择而非偷偷推翻**：
   - 你此前拍板过：左下卡「今日 Token」用**含缓存重读总 Token**（§10.11.1）、看板全历史指标带主数字用**四桶累计总 Token**（§10.13.1）、工具栏红框处放**双额度圆环**（§10.12）。
   - 本报告站在「**全新自研一个属于你的新产品**」视角，用外部优秀实践和代码级 UX 分析对这些点给出了不同的优化建议（例如双环迁往左栏、主数字旁清晰露出新处理量或提供口径切换），但这些都作为**新产品设计建议与设置选项**呈现——你可以在新产品上采用新方案，也可以保留你喜欢的旧习惯（报告里专门设计了保留经典双环位置的开关与今日总 Token 的兼容展示）。
3. **本报告独立确定的设计红线（未来自研实施时同样建议遵守）**：
   - 绝不自动发送 `/compact` 或任何用户消息，绝不模拟回车，绝不自动触发模型调用来偷跑摘要；
   - 绝不把额度数字或压缩广告通过 `additionalContext` / Hook / `systemPrompt` 注入模型上下文（省 token 的工具自己先不浪费 token）；
   - 不修改 `config.toml` 的 `[secondary_model]` 模型池、不做职能路由；如确需配置插件自身 Hook，走官方插件 manifest `hooks`（随官方启停），不写全局污染配置；
   - 官方额度百分比只信官方 `/usages` 读数，本地 token 永不折算官方额度百分比；
   - 所有插件 UI 在官方插件被禁用或卸载时必须 100% 干净退场（DOM、监听器、定时器、`<style>`、后台脚本全部清零）；
   - 上游 MIT 版权声明与许可全文永久保留，第三方代码严守许可证（AGPL / 无许可 / 商业 `ee` 代码零复制），默认内置美术素材不含第三方角色 IP。
