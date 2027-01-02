# Kimi Code Monitor 设计

## 1. 目标与定位

- 面向 Kimi Code 桌面客户端的本地补丁：在客户端侧栏注入用量/额度面板（下称 KCM 面板）、输入框下方提示条与交接卡，提供本地历史统计、账号额度/余额、桌面面板宠物，以及叠加上层的官方插件 `kcm-usage`。
- 优先级：数据诚实 > 账号与凭据安全 > 共享实现 > 客户端更新后可恢复 > 失败不阻断客户端正常工作。
- 浏览器扩展端（MV3 弹窗/内容脚本/后台）已整体移除；当前仅桌面端交付，`src/content/*` 等共享渲染模块只服务桌面补丁。

## 2. 约束与红线

- 保留 MIT `LICENSE` 与 `Copyright (c) 2026 十叶`；不改品牌名、`author`、`package.json name`。
- 不改 `app.asar`；桌面补丁只写 `desktop-dist/kcm/`，并向 `index.html` 注入唯一 loader 标签（可卸载还原）。不迁官方 `kimi.plugin.json` 托管替代桌面补丁链（官方插件仅叠加）。
- 凭据不进源码、日志、文档、测试夹具、快照或缓存；页面不读 `server.token`、不读 `config.toml` 密钥文本、不手拼 `Authorization`；配置/模型信息走无密钥接口 `/api/v1/config`、`/api/v1/models`、`/api/v1/providers`。
- 动作安全：绝不自动发送 `/compact` 或任何消息，绝不触发模型调用/Enter；交接卡只在本地生成/复制/预览/下载，不自动新开或切换会话、不写输入框；后台算法绝不自动生成/复制/下载。
- 用量中心：不做职能路由/提示词注入/`config.toml [secondary_model]` 改写/模型白名单拦截；不改 `[secondary_model]`；不引 React/zod/图表库/新增 npm 运行时依赖；不新增常驻进程、监听端口（`/plugin-state` 内嵌于既有 watcher）；`src/content*` 不引用 `usage-center`；`src/usage-center/*.js` 禁出现 `Authorization:`、`api_key:`、`innerHTML=`、`fetch(config.toml)`。
- `usage-center` 渲染路径一律 `textContent`/`replaceChildren`、无 `innerHTML=`；全部文案入 `messages.js` 且中英键严格对称。左栏/面板历史 `content/*` 与 `panel-app` 保留既有模板拼接，但动态值统一经 `escapeHtml`。

## 3. 运行架构与构建

### 3.1 源码与构建流水线

- `src/` 纯 ESM。`npm run build`（esbuild）只打 `dist/panel-app.js`；`npm run pack:patch` 先 `npm run build` 刷新 `dist/panel-app.js`，再 stage 产出 `dist-patch/` 与 `kimi-code-monitor-desktop-vX.Y.Z.zip`（`dist/` 与 `dist-patch/kcm/panel-app.js` 字节一致）。
- 主要目录：`src/content/`（面板渲染、widget-structure、panel-state、宠物面板、usage-daily、utils 等）、`src/panel-app/`（桌面入口、bridge、direct、pets、patch 安装器）、`src/usage-center/`（用量中心，随 `src/panel-app.js` 打包为 IIFE）、`src/metrics.js`、`src/cli-usage.js`、`src/session-files.js`、`src/providers.js`、`src/transcript.js`、`src/i18n.js`、`src/billing-cycle.js`、`src/pet/`。
- 桌面安装（`src/panel-app/patch/install.mjs`，`install.sh`/`install.cmd` 只找运行时）：验证可写并备份 `index.html` → 暂存替换 `desktop-dist/kcm/` → 扫描历史/余额/账号快照 → 装 home 工具与 hook → 按载荷哈希注入 `/kcm/loader.js?v=<hash>`（原子替换+复读校验）。`loader.js` 负责 kap 源解析、快照轮询、资产映射、挂载、看门狗。
- `payloadHash` 的 `EXCLUDED_FROM_HASH` 含周期快照：`usage-daily.js`、`usage-daily-version.js`、`wallet.js`、`quota-accounts.js`、`pending-pet.js`、`fetch-wallet.mjs`、`pet/` 等。
- 版本一致性由 `tests/release-sync.test.js` 守（`package.json`/`package-lock.json`/`components/panel/component.json`/`KCM_VERSION`/官方插件映射/`CHANGELOG.md` 等）。`npm run release -- panel` 发版会同步 component/package/lock/`KCM_VERSION`/根 `CHANGELOG.md`/`official-plugin/kimi.plugin.json`（SemVer）与 `docs/DESKTOP-PATCH.md` 版本号。

### 3.2 本地托管组件与薄模块收口

- `LOCAL_MANAGED_COMPONENTS = ['skill', 'panel']`：上游 `panel` 组件安装唯一真源为本地 `install.mjs`（`components/panel/adapter.mjs` 调本地安装/开关/卸载）；写 `desktop-dist` 共用 `redeploy.lock`。
- `kcmctl`：跨进程互斥锁 `~/.kimi-code/kcm/kcmctl.lock`（活 PID 永不按年龄抢占；`update --all` 技能 reexec 继承父锁；`check-update` 迁移 `installed.json` 共用同锁）；本地托管组件的 `version`/`sha256` 以本地 zip 真值为准；`downloadPackage` 短路读本地 zip，缺失/sha 不符 fail-closed 不回落上游；`installSkill` 拒装无 `fork-managed.json` 的外来包；`preview`/`search`/`pet` 仍走上游 registry。
- 本地薄模块：渠道额度由 Node `patch/accounts.mjs`（15s 单实例 watcher）写 `quota-accounts.js`；`panel-app/quota-channels.js` 组装多账号行；面板头像宠物走 `content/pet-avatar.js` + `pet-panel.js`（有图集用本地头像，无素材回退上游 Rive）；`billing-cycle.js` 导出 `billingCycleRange`；加油包只认 `amountLeft`。
- `usage-center` 通过上游薄钩子挂载：`src/panel-app.js`（`kcm:panel-ready` 后 try/catch 挂载）、`bridge.js`（`safeDispatch` finally 通知）、`direct.js`（复用单定时器/单在途外部刷新）。

## 4. 数据流与状态

### 4.1 用量、额度与历史扫描

- kap 协议：`server_hello.payload.protocol_version` 决定——旧服务 `subscribe`+`turn.*`；协议 2 `subscribe_v2`（`transcript.js` 归一 `transcript.reset`/`transcript.ops`）；无旧握手的 1.3.4/1.3.5 走 `subscribe + response` 归一协议 3（`turns`/`turn.updated`/`turn.ended`/代理模型/计时）。对话正文不透传给面板。
- 历史：`~/.kimi-code/sessions` 的 `wire.jsonl` → `usage-daily.js`（`refresh-stats.mjs` `REFRESH_INTERVAL_MS = 5 分钟`，SessionStart/SessionHeartbeat 驱动，游标增量缓存 schema v2 比较 `mtimeMs`，失败保留旧文件）；历史快照只恢复折线与速度样本不重复累计；页内积累存 localStorage 防双算。
- 额度区口径：主账号（OAuth）+ 客户端配置 Kimi provider（`/api/v1/providers`，`type==='kimi'` 或宿主 `api.kimi.com`，除 `managed:kimi-code` 外）；DeepSeek 等外部厂商只在「外部账户」模块。有效展示口径为 **5h 滚动窗口 + 月总额**（`limit_month_total`/`monthTotal`）；`quotaWeek` 模块保留但默认在 `orderHidden`（可手动开启）。
- provider key 只在内存；OAuth provider 用量走 kap `/api/v1/oauth/usage?provider=<id>`；按 Kimi `userId` 去重剔除主账号；`accounts.json`（`~/.kimi-code/kcm/accounts.json`）保留 `add/remove/rename/list`。
- `quota-accounts.js`：`accounts`（provider 行）+ `oauthAccounts`；loader 每 10s 拉取并在 focus/回前台（≥5s）补拉；`accounts` 清空回单账号视图；失败保留上次成功行。
- `accounts.mjs` watcher：15s 串行轮询；`accounts.sh poll` 用 `quota-watch.lock`（随机 token、孤儿预留 30s 可替换、正式锁 60s 过期、每轮刷新心跳）；所有客户端退出 120s 后自停，最长 24h，不注册 launchd；kap-server 经 `<home>/server/instances/*.json` 活 pid + `server.token` 在 `127.0.0.1` 发现。
- 余额：活数据优先、快照兜底；只接受 `amountLeft`（`amount` 是面值），无可靠剩余金额显示 `--`；`fetch-wallet.mjs` 归一失败 fail-closed 不覆盖旧快照。

### 4.2 配置、素材与 KCM hooks

- 布局/展示配置存运行面本地存储；桌面宠物素材存 IndexedDB（`CodexPetStore`），终端安装经 `~/.kimi-code/kcm/pending-pet.js` → watcher `bridgePendingPet` 搬到 `desktop-dist/kcm/pending-pet.js` → loader 轮询（20s）→ `petInstall` 消息入库；`accounts.json` 跨更新保留，卸载不删。
- KCM hook 由 `config.toml` 标记块管理：按 `command` 整词匹配 `<home>/kcm/accounts.sh`（参数 `poll`）、`refresh-stats.sh`、`redeploy.sh`，忽略多行字符串内文本与 `.backup`；块前注 `# kimi-code-monitor:hooks-sep-{0|1}` 保证 install→remove 逐字节还原；读写用独立 `config-hooks.lock`。
- KCM hook 事件：`SessionStart` + `SessionHeartbeat`（每 60s）；统计与自动重装共用 `redeploy.lock`。hook 在客户端启动时加载，`Cmd+R` 不重载 hook。

## 5. 桌面版本变化自动 redeploy

- 触发链：`SessionStart + SessionHeartbeat` → `redeploy.sh`（轻量 shell 预检）→ `redeploy.mjs`（完整检查与安装）。不用 launchd/文件监听。目标：版本变化或补丁被清除后自动恢复，成功后只自动重载一次。
- 持久缓存：`~/.kimi-code/kcm/desktop-patch/`（临时目录完成后替换，同源同真实路径不自拷），恢复不依赖仓库或 `/tmp`；替换载荷保留 `usage-daily.js`、`usage-daily-version.js`、`wallet.js`、`quota-accounts.js`、`pending-pet.js`。
- 预检顺序：① `redeploy-disabled` 存在→退出；② 客户端版本读不到→退出；③ `redeploy-retry-after` 未到期→退出；④ `redeploy-version` 与客户端一致且 `VERSION`、loader、panel-app、content.css、唯一 loader 标签俱在→退出；⑤ 否则启动 `redeploy.mjs`。稳态不启 Node、不联网、不写文件。
- `redeploy.mjs`：版本 `?`/空白先归一；版本变或不健康先过稳定窗口再缓存安装；`--from-redeploy` 跳过 wallet 与账号即时网络请求；失败退避 10 分钟（尝试开始即写 `redeploy-retry-after`）；重载用一次 `osascript` 激活并发 `Cmd+R`，失败只记录不杀进程。
- 状态文件：`redeploy-version`、`redeploy-retry-after`、`redeploy-state.json`、`redeploy.log`（限量无凭据）、`redeploy.lock/`（原子目录锁带 PID：空 PID 新锁仅 5s 宽限；存活 PID 的锁不因年龄被清；死进程/无主锁经原子 rename 抢占清理）、`redeploy-app`、`redeploy-disabled`。
- 卸载：先写 tombstone，等共享锁移除 hooks/标记块/`redeploy.sh`/缓存/状态；tombstone 永久保留防自动装回，账号数据不动。
- 组件回滚：`components/panel/adapter.mjs` 的 snapshot/restore 除 `desktop-dist`（`kcm`、`index.html`、`index.html.bak-kcm`）外，还快照 `config.toml`（0600）、home/kcm 工具脚本（accounts/pet-install/refresh-stats/redeploy 的 sh+mjs）与 `redeploy-disabled`/`automation-paused`/`redeploy-app`/`redeploy-version`/`redeploy-retry-after`/`local-managed-meta.json` 存在性，失败回滚按原样恢复/删除。

## 6. 失败与安全策略

- 安装写前验权限，载荷与 `index.html` 暂存替换；自动安装先写退避防重装风暴。
- 周期快照计入 `EXCLUDED_FROM_HASH`；外部 provider 失败保留最后成功值或明确降级，不伪造在线/余额。
- 字节游标缓存必须比较物理 `prevSize` 与 `mtimeMs`：`stat.size < prevSize || (stat.size === prevSize && mtimeChanged)` 判重写从 0 重扫；增量读要求 `size > prev.size && prev.offset === prev.size`；半行无新增消费时提交最新物理 `size`/`mtimeMs`。
- 密钥与隐私：`config`/`providers` 响应与假 key 处理后输出不含密钥串；`loopControl` 白名单只挑 `compaction_trigger_ratio`、`reserved_context_size`；`readSessionCwd` 只读 `state.json` 的 `cwd`/`title`，不读 `lastPrompt`/正文；`redactSecrets` 过滤 `sk-`/`Bearer`/key=value（字段归一化时先脱敏再截断，最终输出前整体再脱敏）；KAP 发现须实例心跳新鲜（≤90s）+ PID 存活 + 无令牌 `GET /api/v1/meta` 的 `server_id` 匹配后才附带 `server.token`，所有 KAP 请求 `redirect:'error'`；`config.toml` 原子写保留原文件 mode（新建默认 0600），`accounts.json` 以 0600 原子落盘（写暂存即 0600，无 0644 窗口）。

## 7. 用量与额度中心

### 7.1 模块边界、存储与设置

- 模块（`src/usage-center/`）：`contracts.js`、`format.js`（`formatCompactTokens`、`formatInt`、`parseNativeRingUsage`、`formatBudgetTokens`）、`messages.js`（自带中英字典，默认 locale 经 `getKcmLocale()`）、`pricing.js`、`wire-ledger.js`、`ledger-store.js`、`kap-source.js`、`controller.js`、`quota-pace.js`、`reminder.js`、`handoff-draft.js`、`handoff-card.js`、`composer-draft.js`、`today-summary.js`、`bridge-feed.js`、`cache-probe.js`、`model-channel-source.js`、`layout-config.js`、`entry.js`。
- IndexedDB：独立库 `kcm-usage-center`（v1，store `files` 存 `FileLedgerRecord`，store `meta` 存 `activationAt`/已知路径/缓存表）。`UC_SCHEMA_VERSION = 4`（旧版本记录被过滤并重建一次；Node `scan.mjs` 缓存 schema v2）。
- localStorage：`kcm.uc.settings`（7 键：`footerCostEnabled`、`footerSubTokensEnabled`、`reminderEnabled`、`composerDockEnabled`、`footerIncludeHistoryCost`、`footerSubLatestOnly: true`、`policyMode: 'balanced'`）、`kcm.uc.quotaSamples`、`kcm.ucenter.tokenBasis`（默认 `'gross'`，独立键）、`kcm:uc:cache-profiles`、`kcm:uc:cache-probe-jobs`、`kcm.uc.layout`、`kcm.quotaLabelAliases`、`kcm.officialPluginEnabled`。
- `layout-config` 相关纯函数导出见 §8.2；`normalizeUcSettings` 白名单归一，`UC_POLICY_MODES`、`UC_LAST_HANDOFF_KEY`。

### 7.2 账本（`wire-ledger.js`）不变量

- 四桶 `b = [inputOther, inputCacheRead, inputCacheCreation, output]`（不得把 `bucket.input` 当未缓存输入）；`usageScope`：`'turn'`（归 `openStep.turnId`）、`'session'`（压缩）、`'prediction'`；无 `openStep` 的 turn 记录计 `unassigned`。
- 信封：`step.begin`/`step.end` 外层 `type='context.append_loop_event'`；`turn.ended` 是顶层事件；`turnId` 一律字符串；以 `usage.record` 为准。DOM `.a-msg[data-turn-id]` 是 `item_id` 而非数字 turnId；`idToTurn` 由 `step.begin.uuid` 与 `tool.call.toolCallId`（不 `JSON.parse` 参数体，字节扫描）映射，`MAX_ID_TURN_KEYS = 3000`；`resolveTurnIdForDomAnchor` 依次查 `turns[domId] → idToTurn[domId] → 冒号前缀`。
- 轮结算：`settleTurn`（`turn.ended` 或更大轮开启）幂等计入 `sessionMain` 与 `turns`（最近 `MAX_TURN_WINDOW = 100` 轮）；settled 后迟到同轮 usage 直接增量加 `sessionMain`。
- 日账：`daily[day]` 含 `b/requests/models/costNano/api`；`costByDay` 分 mainTurn/subagent/background；扩展字段 `steps`、`day.api.cacheSavedNano/peakCostNano/offPeakCostNano`、`day.hours`、`day.modelCostNano`；`UC_SCHEMA_VERSION` 保持 4。
- `summary.context`：`lastRequestAt`、`lastCacheHitRatio`、`recentStepDeltas`（≤30）、`lastModelAlias`、`compactionCount`（当前链，`clear` 归 0）、`totalCompactions`（累计不清）、`lastCompactionSource/HadInstruction/DurationMs`、`lastKeptUserMessageCount`、`lastSummaryOutTokens`、`recentCompactions`（≤12 条 `{time,tokensBefore,tokensAfter,keptUsers,source,durationMs}`）、`turnInputDeltasAll`（≤30 主 turn 正增量）、`lastTurnPromptAt`、`lastTurnPromptGapMs`（最近一次主会话新 `turn.prompt` 距当时上次主请求回包的间隔毫秒，无历史主请求为 `null`，`context.clear` 重置，仅更新的 `turn.prompt` 覆盖）、`compactionAt`。
- 主事件守卫 `state.isMain && !(obj.agentId != null && obj.agentId !== 'main')`；`full_compaction.begin` 配对窗口 `0 <= time - begin.at <= 1_200_000` 才写 duration/source，否则 `unknown`/`false`/`null`；`context.clear` 重置当前链计量字段与游标，保留 `totalCompactions` 与 `recentCompactions`。
- 首轮缓存守卫：`handleUsage` 的 `turnMain` 分支先取 `hadPrevMainRequest = lastRequestAt > 0`；首条主请求 `lastCacheHitRatio = null`（不判 `broken`）。`lastCacheHitRatio = cacheRead / (b0+b1+b2)` 仅由主代理 `usageScope==='turn'` 更新。
- `profile.bind` 事件写 `state.lastConfigModelAlias`，主代理下当 `lastModelAlias` 为空或 `time` 不早于 `lastModelAliasAt` 时写 `context.lastModelAlias`。
- KPI：`emptyKpis` 含 `subagentTokens`、`mainSessionTokens`（二者相加 = `totalTokens`，`subagentTokens` 只累加 `day.subTokens`，不混 `day.subB`）；`rangeKpis` 聚合 `unpricedCount`/`unreadableCount`、`cacheSavedNano`。
- 查询按文件现算 `mergeSummaries`（零全局计数器）；`ingestChunk` 只消费 `\n` 结尾完整行并自增 `state.offset`；`scan.mjs` 增量缓存与无缓存全扫 `deepEqual`。扫描记录带路由指纹 `routeFingerprint`，路由映射变化后旧记录强制全量重扫重算费用；单文件扫描期间固定分类器与指纹，若中途路由刷新则丢弃本轮重扫，不混用新旧计价器；原始桶非法（非数值/非整数/非法别名键）一律按 `unreadable` 记，订阅分类器不得绕过；单行长度超过 `chunkBytes`（默认 4MB）时读取窗口倍增直到消费完整行（不再卡死游标）。

### 7.3 计价与模型归并（`pricing.js`）

- `classifyUsage` 先判订阅：`provider.type==='kimi'` 或 host `api.kimi.com`/`api.kimi.ai` 或 `managed:kimi-code` → `'subscription'`（计 tok 不计钱，不进 unpriced/unreadable）；其余非 `api.deepseek.com` 或未收录模型、`inputCacheCreation > 0` → `'unpriced'`；原始桶非数值/NaN → `'unreadable'`。
- 费率（元/M，低谷/高峰）：`deepseek-v4-flash`（含 `-vision-exp`）命中 0.02/0.04、未命中 1/2、输出 4/8；`deepseek-v4-pro` 0.15/0.30、4.5/9、13.5/27。高峰为北京时间周一至周五 9–12、14–18。`rateNano = round(rateYuanPerM * 1000)`，整数运算（超安全整数用 BigInt）；priced 返回 `isPeak`、`cacheSavedNano = cacheRead * (rateUncached - rateCacheRead)`。
- `groupModelsForDisplay` / `displayLabelOf` / `baseModelIdOf`：按底层 `baseModelId` 合并 `b/costNano/totalTokens` 并重算命中率，混合 kind 标 `'mixed'`；`modelKindOf` 返回 `'subscription'|'priced'|'unpriced'`。

### 7.4 配速与额度样本（`quota-pace.js`）

- `computeWindowPace({ usedPct, resetMs, windowMs, now, samples })`：`startMs = resetMs - windowMs`，`elapsedRatio = clamp((now-startMs)/windowMs, 0, 1)`；斜率取近 2h 样本中跨度 ≥10 分钟、末端 pct > 起点的首尾斜率（`deltaPct > 0`，忽略重置下降段）；无有效斜率且 `elapsedRatio >= 0.02` 回退 `usedPct/elapsedMs`；否则 `paceKnown = false`。
- `risk = paceKnown && usedPct >= 50 && projectedExhaustMs < resetMs - 5*60_000`；返回 `{ usedPct, elapsedRatio, paceRatio, paceKnown, risk, projectedExhaustMs, projectedAtResetPct, resetInMs, remainingPct }`（`usedPct` 钳制 0–100，无效输入提前返回分支同样钳制）。`monthWindowMs(resetMs, now)` 前推一个日历月（`setDate(1)` 后回退月份并钳制到上月天数，29–31 号锚点不溢出）。
- 样本：`bridge-feed.js` 按渠道 ID 持久化 `kcm.uc.quotaSamples`（`{[channelId]:[{t,pct}]}`，每渠道间隔 ≥30s、留 6h、上限 120 点，防原型键）；UI 严格按当前绑定渠道取样本。

### 7.5 缓存冷热、缓存探针与压缩字段

- `KIMI_CACHE_WARMTH`：订阅 `edgeStartMs = 25m`、`cliffStartMs = 30m`；`computeCacheWarmth`：`idleMs<edge → warm`，`<cliff → edge`，`>=cliff → cool`；非订阅无合法 profile → `'na'`。
- `computeCacheWarmthState`：默认 `WARM_HIT_MIN_RATIO = 0.5` 校正 `base==='warm' && hit < 0.5 → 'broken'`。额外支持过渡态 `'warming'`（`缓存升温中`）：`lastTurnPromptGapMs >= cliffThreshold`（本轮从冷状态起步）且 `active`（工作态）且未超兜底窗（`now - lastTurnPromptAt < cliffThreshold`）时，回包前（`lastRequestAt < lastTurnPromptAt` 或为空）返回 `'warming'`；回包后若 `hit < 0.5` 且 `now - lastRequestAt < cliffThreshold` 仍返回 `'warming'`，直到已完成主请求 `hit >= 0.5` 落回 `'warm'`。`active=false`、超兜底窗或热会话续聊（gap < cliff）均不进入/不滞留 `'warming'`；`cacheWarmthColorPair` 对 `'warming'` 返回暖橙锚点 `{#ea580c, #f97316}`。
- `computeCacheProfileForModel({ modelKind, modelAlias, cacheProfiles })`：订阅恒 `{25m,30m,source:'subscription'}`；非订阅先查 `cacheProfiles[alias]`（`'measured'`）；DeepSeek 无记录用 `{30m,60m,source:'deepseek-default'}`；其余 `null`。
- 探针（`cache-probe.js`）：`PROBE_GAP_MINUTES = [5,15,25,35,50,70,100,140,190,260,360,480,600,720,960,1200,1440]`；`CACHE_PROBE_TIMING = { warmHitMin:0.7, coldHitMax:0.3, maxGapMin:1440 }`；`buildPrefixText(seed)` 生成 2,200 词（约 8,380 tokens），只存 seed；`deriveProfileFromProbe` 用真实 `actualGapMs` 推 `edgeStartMs`/`cliffStartMs`（`max(edgeStartMs, cliffStartMs)`）。
- `createCacheProbeController`：无内部 `setInterval`（由 entry 30s `tick()` 与 focus/visibilitychange 驱动）；并发上限 3 预置 17 个基线；残留 `warming`/`measuring` 任务恢复为 error 不重发；完成后写 profiles（最多 50 项）；`cancelProbe` 不写部分 profile；`dispose()` 后迟到回包不写回。
- HTTP 唯一出口 `src/panel-app/cache-probe-http.js`（注入 `transport`）：`createCacheProbeTransport` 校验回环 baseUrl、60s 超时、实时读 provider key 不缓存、拒绝 anthropic/非 http(s)、非 2xx 仅抛 `HTTP <status>`、`shortError` 脱敏 `sk-`。

### 7.6 续接决策（全部导出在 `reminder.js`）

- `CONTINUATION_POLICIES`：`compactionCountThreshold` steady/balanced/saving = 3/2/1；`boundaryMinRatio` = 0.60/0.45/0.35；`boundaryScoreThreshold = 3`；`defaultLeadTokens` = 18k/24k/32k；`p5cPreferCompactWhenCool` = true/false/false；`normalizePolicyMode` 非法回退 `'balanced'`。`COLD_HANDOFF_MIN_TOKENS = 130_000`。
- `computeCompactionBudget`：默认 `ratio=0.85`（有效 `[0.5,0.99]`）、`reserved=50_000`；`triggerTokens = min(ceil(max*ratio), reserved>0 && reserved<max ? max-reserved : max)`；`freeSpace = max(0, triggerTokens - used)`；`autoCompactBuffer = max(0, max-triggerTokens)`。
- `computeP90`（不足 5 样本 null）；`computeLeadTokens`：样本 ≥5 时 `min(clamp(round(p90*2),16000,40000), round(max*0.05))`，否则 `min(policy.defaultLeadTokens, round(max*0.06))`（兜底 24000）。
- `computeTaskBoundaryScore`：`agentBusy===true → 0`；否则 `lastEndedAt>0` +1、`verificationSignal===true` +2、`now - max(lastEndedAt, lastRequestAt) >= 25*60_000` +1（0–4，阈值 3）。
- `isVerificationCommand(command)` 白名单：`npm test`、`npm run test*`、`node --test`、`vitest`、`jest`、`pytest`、`mocha`、`python -m pytest|unittest`、`go|cargo|mvn test`、`npm run lint|typecheck|type-check|build`、`eslint`、`tsc`、`git commit`。
- `computeQuotaHigh5h({ fiveHourPct, pace, now })`：`pct >= 80 || (paceKnown && paceRisk && 0 <= projectedExhaustInMs <= 2_700_000 && pct >= 50)`。
- `computeMonthQuotaRisk({ monthPct, monthResetMs, now, minElapsedDays=1, pctCeiling=105 })`：返回 `{ monthHigh, reason, daysLeft, avgDailyPct, projectedAtResetPct }`，`projectedAtResetPct = pct + (pct/elapsedDays)*daysLeft`，唯一判据 `projectedAtResetPct > 105`；非订阅由 `decideContinuation` 外层排除（非订阅 `monthHigh` 恒 false）；月窗口用短月钳制口径（29–31 号锚点不溢出）。
- `computeInCooldown`：`0 <= now - lastCompactionAt < 1_800_000`（30 分钟）且 `used < 0.45*triggerTokens`。
- `matchQuotaRowExact(rows, modelAlias)`：`provider = alias.split('/')[0].toLowerCase()`；先按 `kimi-current`/`kimi-code`/`managed:kimi-code` 映射主行，再按 `providerId`/去 `provider:` 前缀 id 匹配，最后按 `label` 精确或前缀边界匹配（`label.length >= 3` 且下一字符非 `[a-z0-9]`）；无匹配返回 `null`，绝不回退第一行。
- `decideContinuation(rawInput, now, policy)` → `{action, primary, secondary, reasonCodes, metrics}`，`action/primary ∈ none|quota_only|prepare_handoff|compact_focused|handoff_new`。`agentBusy` 取工作态白名单 `['thinking','executing','subagent']` 或 `isWorkingSession`（compactionPhase 或 lastTurnPromptAt>lastEndedAt）。`used` 候选顺序 `[native, liveRing, tokensUsed, resolveContextTokens]`；已压缩要求候选时间 ≥ `lastCompactionAt`，否则回退 `compactionTokensAfter`。
- 优先级（严格按序）：
  1. **P0**：`compactionBusy || used===null || !budget || max===null` → `('none', null, ['suppressed'])`。
  2. **P1/P2 订阅额度高危**（`subscription && (quotaHigh5h || monthHigh)`，推荐位恒 `prepare_handoff` 零压缩）：`!nearTrigger` → primary `prepare_handoff`，secondary 按 `taskBoundaryScore>=阈值 && used>=boundaryMinRatio*max ? 'handoff_new' : 'quota_only'`；`nearTrigger` → `('prepare_handoff','handoff_new')`。
  3. **冷却**：`inCooldown` → `('none', null, ['suppressed'])`（不压额度高危）。
  4. **P3**：`compactionCount >= compactionCountThreshold && nearTrigger` → `('handoff_new','compact_focused', ['multi_compaction_handoff'])`。
  5. **P3c 冷缓存大上下文**：`!agentBusy && used >= 130_000 && (cacheWarmthState ∈ {cool, broken} || edgeLongIdle)` → `('handoff_new','compact_focused', ['cold_cache_context_handoff'])`（`edgeLongIdle = edge && now-lastRequestAt >= 30m`）。
  6. **P3b 热缓存多压缩背负**：`!agentBusy && compactionCount >= compactionCountThreshold && used >= boundaryMinRatio*max` → `('handoff_new','compact_focused', ['multi_compaction_carry_handoff'])`。
  7. **P4 阶段收口**：`cacheWarmthState ∉ {warm, na, warming} && taskBoundaryScore>=阈值 && used>=boundaryMinRatio*max` → `('handoff_new','none', ['task_boundary_handoff'])`。
  8. **P5**：`nearTrigger && warm` → `('compact_focused','handoff_new')`；`nearTrigger && 非warm 且非warming && compactionCount===0` → 同上；`nearTrigger && 非warm 且非warming && compactionCount>=1` → 按 `p5cPreferCompactWhenCool` 选择 `compact_focused` 或 `handoff_new`（`warming` 期间冷压缩分支不触发）。
  9. 兜底 `('none', null, ['not_near_trigger'])`。

### 7.7 输入框常驻提示条 `.kcm-uc-inline-bar`（`session-widgets.js` / `widget-styles.js`）

- 位置：`composerCard` 后兄弟位置一行；输入框工具栏永不注入；无忽略按钮；`getStats()` 固定 6 键 `{ activeTimers, hasObserver, footerNodes, inlineBarMounted, handoffCardOpen, handoffInFlight }`。
- 整行隐藏条件：`!settings.composerDockEnabled` 或 `!(lastRequestAt > 0)`（无主请求即使额度告警也整行隐藏）。`showAlert = settings.reminderEnabled && compactionPhase ∉ {queued,compacting} && now-compactionAt >= 90_000 && (tokenSampleAt 非有效数值 或 tokenSampleAt >= compactionAt) && primary !== 'none' && primary !== 'quota_only'`；否则 idle 常驻行（`data-mode="idle"`，只渲染 `status`+`feedback`，不创建 `right`/dot 子树，0 按钮）。
- 结构：`status`（`.kcm-uc-inline-status`）含 `warmth`（`.kcm-uc-warmth-tag` = 文本 + `.kcm-uc-warmth-suffix`）与 `tail`（`.kcm-uc-comp-tail`）；alert 另含 `right`（`.kcm-uc-inline-right`：dot + headline + space + 最多 2 按钮）+ `feedback`。`space` 恒空串（`:empty` 折叠，不显示「上下文余」）。
- 左段文案：非 working 后缀 `（闲 X分）`，working 后缀 `（进行中）`（例外：`warm` 且 idleMs < 60s 无后缀；`broken`/`na` 在非 working 无后缀、working 时也无后缀）；base：无 lastRequestAt `缓存 —`（整行已隐藏）/ `warm→缓存热`/`edge→缓存将冷`/`cool→idle 缓存已冷 / working 缓存冷`/`broken→缓存已失效`/`na→缓存未标定`；`warming` 在忙/闲均显示 `缓存升温中`（`cache warming`）且无后缀，且跳过边界验证拉取；tail ` · 未压缩` / ` · 已压 N 次`。
- 按钮：`resolveBarActions` 把 `compact_focused→「定向压缩」`（`.kcm-uc-compact-draft-btn`）、`prepare_handoff|handoff_new→「生成交接稿」`（`.kcm-uc-prepare-handoff-btn`），去重取前 2；无 `quotaBtn`/「查看配速」/「新开接续说明」。
- `compactBarHeadline`：① `prepare_handoff`：双高危且 proj 有效 `{ch}5h P5% · 月→预计PROJ%`，仅 5h `{ch}5h P5% 偏紧`，仅月 `月 PM%→预计PROJ%`；② `compact_focused` → `临近自动压缩`；③ 其余 `compCount>0` 或冷 reason → `建议新开`；④ `compCount===0 && task_boundary_handoff` → `阶段已收口`；⑤ 兜底 `临近压缩`。
- tooltip：长句标题（`已压 N 次，建议新开` / `缓存已冷/已失效/将冷，建议新开` / `阶段已收口，建议新开` / `临近压缩，建议新开`）、渠道 5h/月/月预计、上下文已用%、距触发线余量、压缩次数、缓存依据；working 写「进行中」。
- 配色（两段独立着色）：`cacheWarmthColorPair` 锚点 `warmStart {#ea580c,#f97316}`、`edge {#ca8a04,#eab308}`、`cool {#0284c7,#38bdf8}`、`broken {#dc2626,#f87171}`、`na {#6b7280,#9ca3af}`，warm/edge 按 idleMs 线性插值；`compactionStatusColorPair`：`>=2` 且告警红 `{#dc2626,#f87171}`、idle 非告警中性灰 `{#6b7280,#9ca3af}`、`>=1` 黄 `{#ca8a04,#eab308}`、其余绿 `{#16a34a,#4ade80}`。CSS 变量 `--kcm-warmth-light/dark`、`--kcm-comp-light/dark` 写在 `bar` 上；`@container (max-width:540px)` 隐藏 warm 后缀，`≤360px` right 允许换行。
- 渠道绑定：`widgets.update` 传独立 `channelModelAlias`/`channelModelKind` 供额度绑定、kind 与缓存 profile（缺省回退 `current*`）；`computeAssessment` 用 `matchQuotaRowExact` 精确绑定当前渠道。
- 后台 P4 facts 预拉仅 `primary === 'none'` 且非 warm/na 时以非 deep 调用；连续提醒（`primary` 非 none）不预拉（`verificationSignal=false`）。

### 7.8 交接卡 Local V2（`handoff-card.js` + `handoff-draft.js`）

- 定位：「生成交接稿」首次生成与预览卡「刷新数据」都调用纯函数 `buildLocalHandoffCard`（零 I/O、0 模型调用、0 额度、不改输入框、不自动发送/压缩/新开）。`buildHandoffDraft` 与 `PACK_ORDER` 仅保留导出兼容。
- 常量：`MAX_HANDOFF_CHARS = 6_000`、`MAX_EXTRACT_BYTES = 1_500_000`、`DEEP_HANDOFF_MAX_BYTES = 6_000_000`；导出 `redactSecrets`、`extractTailHandoffFacts`、`commandStatusText`、`parseCompactionSections`、`clipCleanText`、`isVerificationCommand`、`computeTurnVerificationSignal`。单向依赖 `handoff-card.js → handoff-draft.js`。
- 唯一聚合字段 `handoffEvidence`（三处白名单 `normalizeHandoffEvidence`）：
  - `latestUser { text≤1200, unanswered, promptId, time }`（从后往前取首个真实实质非纯 ack 输入）；`userQuotes` ≤2 条 `{text≤240, promptId, time}`。
  - `commands` ≤5 条 `{ toolCallId, command≤240, status/completed/failed, isVerify, errorSnippet, time/resultTime, familyKeys, grep }`；`extractTailHandoffFacts.commands` 同样带 `time`/`resultTime`/`familyKeys`（`familyKeysOf` 口径），`normalizeHandoffEvidence` 保留 `familyKeys`；`isRecoveredInFacts` 要求后续 `completed && !failed` 且时间有效且 `lTime > cTime` 且族键包含。
  - `activePlan` 唯一候选 `{ path≤500, planId, toolCallId, existsChecked }`；`keyFiles` ≤3 条非 .md Edit/Write 绝对路径；`git { cwd, root, branch, head≤80, headVerified, gitStatus:'not-read' }`。
- 深读：`loadHandoffFactsForSession(sid, { deep })` 非 deep 尾部 1.5MB/2.2s，deep 分段向前扩读（步长 1.5MB、O(n) 总读取、`carry` 拼接跨块行）上限 6MB/3.0s；提前停止条件：真实用户 prompt 后有真实顶层 `context.apply_compaction`（逐行 JSON.parse）或读到文件头。外层 `FACTS_TIMEOUT_MS = 2_500`、`FACTS_TIMEOUT_MS_DEEP = 3_600`；用户入口全部 deep。`.git`/HEAD 独立增强（预算 ≤240ms，`HEAD` 纯文本解析含 packed-refs/gitdir/拒绝 `..` 逃逸；失败 `headVerified=false` 不伪造）。`filterExistingHandoffFiles` ≤250ms 并行 HEAD 过滤。
- Local V2 模板（≤6000；字段归一化时先脱敏再按上限截断、句子边界截断加 `…`，最终整卡输出前整体 `redactSecrets`）：`# 工作交接卡（现场核验版）` + 生成时间/纯本地 0 模型声明 + 标题/ID/扫描范围；`## 1. 最新指令与用户原话`、`## 2. 验证与失败证据（本地精确提取）`（`最近验证：\`cmd\` → 状态（其后无新的代码文件改动记录|验证后又有代码文件改动，需重跑确认）`；`lastCodeEditAt` 仅非文档代码文件）、`## 3. 当前计划、改动文件与工作区锚点`（计划仅在 `existsChecked===true` 时输出路径；`cwd/root/branch/HEAD`，禁用 checkout/reset 声明）、`## 4. 官方摘要主线`（仅 `level<3` 且存在摘要，标「非最新指令」不取 next）、`## 5. 新会话 3 步现场确认与回查（必做）`（git 状态、Read 计划与文件+Todo 诚实附注、重跑验证）+ 原会话日志路径与回查锚。超长降级 `level 0→4`：丢 userQuotes → 丢 keyFiles → 丢第 4 块 → 回查锚减到 1 条 → 按行装入。
- 预览卡 `handoffCardEl`（`data-kcm-uc-owner`）：单卡幂等、Esc/外部 pointerdown 关闭、头部 `×` 关闭按钮（`aria-label="关闭预览"`）、可编辑 `textarea` + 底部按钮「刷新数据」「下载 .md」「复制全文」（复制按钮复位用独立 `copyReset` timer，不占用常驻条 `feedback` 清空槽）；「刷新数据」只更新 textarea 与 `UC_LAST_HANDOFF_KEY` 不覆盖剪贴板；普通刷新不改写已打开卡。日志读取失败/超时（`readFailed`）时 `prepareHandoffFlow`/`compactFocusFlow` 中止并在常驻条提示「读取日志失败，未改动剪贴板与交接稿 / 未填入压缩草稿」，不写 `UC_LAST_HANDOFF_KEY`、不覆盖剪贴板/输入框；预览卡「刷新数据」遇 `readFailed` 保留正文与存档并提示「读取日志失败，正文与存档保持不变」；`invalidateAsyncFlows`（`flowGen+=1`、清 inFlight、关卡）在 dispose/开关全关/切会话时调用；两 flow 各自防连点并校验 `flowGen` 与 `startSessionId`。

### 7.9 定向压缩草稿（`reminder.js` / `composer-draft.js`）

- `buildCompactDraft(input, localeInput)`：goal ≤80 字、最多 6 文件、最多 2 条各 ≤60 字约束；单行 bullet、1500–2500 字、只留未解决、精确路径/命令/报错不改写、无方括号占位、结尾保留光标引导 `重点保留：`/`Prioritize: `。
- `decideCompactDraftAction(currentDraftText, compactPrompt)`：草稿为空 → `{mode:'insert', text}`，非空 → `{mode:'clipboard', text}`。
- `insertCompactDraft`：在 `composerCard` 内找编辑器（ProseMirror `.ProseMirror[contenteditable]` 优先，兼容 textarea/contenteditable）；空编辑器插入，否则 `writeClipboard`（三级降级）；绝不发 Enter。

## 8. 桌面 UI 契约

### 8.1 左栏：模块化布局 v9 与额度行（`metrics.js` / `render.js` / `quota-channels.js`）

- `quota5h`、`quotaMonth`、`pet` 等为平级独立 `.ksb-module`（各带 `.ksb-module-badge` ≡ 菜单，支持拖拽、`show` 三态、`span` 半宽/整宽），额度不内嵌 `pet`；`pet` 唯一原生四槽模板。
- `LAYOUT_CONFIG_VERSION = 9`：`migrateDesktopLayoutRestoreConfig` 对 `version>=9` 仅归一化；`8→9` 经 `applyDesktopDsSlotSwap` 一次性对调（`header.stat==='dsDaily'` 时置 `header.stat='dsBalance'`、`external.stat='dsDaily'`）；`version===7` 命中半宽残留指纹（`quota5h.span===1 && quotaMonth.span===1`、均在 `orderFull` 相邻、`show!=='hidden'`）改回 `span:2` 并升版本；仅 `version < 7` 且命中 washed 指纹（`orderFull.length === 1 && orderFull[0] === 'pet'`、`pet.show === 'full'` 且 `input/cache/output/speed/usageChart/agents` 全 hidden）才恢复默认布局并保留 `pet.stat`（缺省补 `speed`）/`ballLink`/`cacheHint`/`pace`/`resetFormat` 偏好（`version === 8` 仅归一化 + DS 槽位对调，不得重置用户布局）。迁移仅桌面 `standaloneMode`。
- 默认桌面布局（`show:'full'`）：`header`(span2, `stat:'dsBalance'`) → `usageChart`(span2, `chartRange:'today'`) → `quota5h`(span2) → `quotaMonth`(span2) → `speed`(span2) → `duration`(span1)+`external`(span1, `stat:'dsDaily'`) → `agents`(span2) → `pet`(span2；全新默认 `pet.stat='daily'`，washed `<7` 恢复布局缺省补 `'speed'`)；`orderMini: []`；`orderHidden: ['quotaWeek','input','cache','output']`。
- `render.js`：`CHART_RANGES` 含 `'today'`（桌面 `today/day/week/month/cycle`）；`STAT_DEFS.dsDaily`（`display:'DS 今日'`）、`STAT_DEFS.dsBalance`；`today` 大字优先非 loading `todayOverview.totalTokens`，否则今日逐时和；`resolveHeaderDataLink`（dsDaily→DeepSeek 充值页，dsBalance→DeepSeek 余额页，balance→Kimi 页）。
- `today-summary.js`：`computeTodayOverview`/`buildTodayOverviewFromMerged` 返回 `{dayKey, totalTokens, newTokens, uncachedInput, cacheRead, cacheWrite, output, dsCostNano, dsCalls, loading, updatedAt}`；`resolveTodayOverviewSnapshot` 防闪 `--`；`todayDataReady` 仅 ready/partial 且刷新过且同日。左卡新鲜度复用 2s housekeepingTick（启动 ≥4s 首扫、之后 ≥60s、跨午夜立即、失败冷却 ≥10s）。
- 额度多账号行（仅 `standaloneMode && rows.length>=2`）：标题行为 `<button class="ksb-quota-multihead">`（`aria-expanded`/`aria-controls`/SVG 箭头），点击三组联动收缩只留当前模型账号行（回退 `kimi-current`）/展开全部，详见 §8.6；圆环行 `.ksb-quota-row.ksb-quota-ring-row`（`.ksb-quota-ring` svg `r=13`、`stroke-width 3.2`、`pathLength="100"`、`stroke-dasharray="${pct} 100"`、`.ksb-quota-pace-dot`；`.ksb-quota-row-meta` label + sub 含小钟与 `.ksb-reset`；不渲染 `.ksb-progress`）；`>=80%` `ksb-high` 告警红；倒计时 `.ksb-reset-full/.ksb-reset-short` 切换（≤70px 隐藏）；`QUOTA_STALE_MS = 5*60_000`，超期 label 加 `~`；`data-qrow-id` 高亮 `ksb-quota-row-active`；`ksb-standalone` 限定桌面 CSS。
- 渠道别名：`src/panel-app/quota-labels.js`（`QUOTA_LABEL_ALIASES_KEY = 'kcm.quotaLabelAliases'`、`readQuotaLabelAliases`、`writeQuotaLabelAlias`、`quotaRowLabelWithAlias`；trim 非空生效、`maxlength=24`、拒绝原型键）；`accounts.js` 内联别名输入（`input.ksb-channel-alias-input`、`data-act="reset-alias"`）刷新不重建视图。

### 8.2 整页看板「模型与用量」（`layout-config.js` / `page-view.js` / `page-styles.js`）

- 覆盖层 `#kcm-uc-overlay`（`position:fixed`，左缘 `aside.side` 右缘，`z-index:1200`），`.kcm-uc-root` 内单 `<style data-kcm-uc>`；无返回按钮，靠左栏 toggle、会话/新建/搜索/收藏点击、`pathname` 变化、Esc（非输入态）关闭；关闭销毁子树并停定时器。
- 固定吸顶联动控件条 `nav.kcm-uc-control-bar`（`position:sticky; top:0`，不参与拖动）：`refs.rangeTitle` + `.kcm-uc-basis-seg`（新处理|含重读，`tokenBasis` 默认 `'gross'`，持久化 `kcm.ucenter.tokenBasis`）+ `.kcm-uc-seg`（7 天|15 天）+ `trend.rangeTotal` + 右侧官方读数标签与「刷新额度」`.kcm-uc-quota-refresh`。顶栏含区间分段（7天/30天/全部）、`日期`（`kcm-uc-date-toggle`/`kcm-uc-date-from/to`）、`.kcm-uc-refresh`、`.kcm-uc-open-settings`（显示设置）、`.kcm-uc-layout-toggle`（自定义布局/完成）。
- 卡片级自由布局（12 栏网格 `.kcm-uc-modules`，gap 16px）：模块 id 固定 `today/statTotal/statInput/statCacheHit/statCost/buckets/scope/trendTokens/trendCost/trendHourly/heatmap/rangeSummary/models/sessions/details` + 动态 `quota:<channelId>`（无渠道 `quota:empty`）。默认顺序：`quota:*` → `today` → 四张统计卡 → `buckets` → `scope` → 三张趋势卡 → `heatmap` → `rangeSummary` → `models` → `sessions` → `details`；默认宽度（12 栏）：quota 6（empty 12）、today 12、四统计卡 3、buckets/scope 12、三趋势卡 4、heatmap 7、rangeSummary 5、models/sessions/details 12；宽度模式 `default/half/full`（wrapper `--kcm-span`、`data-span`）；响应式 `>1100px` 12 栏、`≤1100px` 两栏、`≤620px` 单栏。
- 持久化 `localStorage['kcm.uc.layout']` JSON `{version:1, order, hidden, spans}`；导出 `UC_LAYOUT_KEY`、`FIXED_MODULE_IDS`、`DEFAULT_MODULE_SPANS`、`defaultModuleOrder`、`defaultSpanOf`、`normalizeLayoutConfig`、`reorderVisibleOrder`、`hideModule`/`showModule`/`setModuleSpan`/`resetLayoutConfig`、`resolveSpan`、`readLayoutConfig`/`writeLayoutConfig`。
- DOM：`div.kcm-uc-module[data-module-id][data-kind] > div.kcm-uc-module-content + button.kcm-uc-module-badge`；`applyLayoutState` 最小移动保焦点；`focusQuota()` 滚到首个可见 quota 模块。
- 编辑态（`root.is-layout-editing`）：角标显示（24px）、虚线轮廓、禁选中；`layoutEditBar` 含「恢复默认布局」；`hiddenTray` 列出已隐藏模块与「显示」；≡ 菜单 `.kcm-uc-module-menu`（默认宽度/半宽/整宽 + 隐藏模块）；拖拽 document 捕获阶段托管 pointer + mouse 回退（移动 ≥5px 激活、就近落位、`pointercancel` 只取消）；Esc 逐级退出（先关菜单→退编辑→关看板）。
- 模块内容：
  - `quota:*` 渠道卡：全部渠道同屏（渠道名/当前药丸/5h+月双层配速条与刻度/风险药丸/倒计时/sparkline），不含 scope 条。
  - `today` 卡片：「今日速览」+提示+`本地账本`。
  - 区间四卡 `statTotal/statInput/statCacheHit/statCost`：`.kcm-uc-stat-card` 带环比、主数值、`.kcm-uc-spark` 迷你折线、起止日期；卡 1 含重读与新处理双数字；`rangeKpis` 驱动区间切换；下方 `buckets` 四桶条（图例含 0）与 `scope` 按调用次数细条。
  - 趋势三卡 `trendTokens/trendCost/trendHourly`：`trendTokens` 内嵌 `.kcm-uc-stack-mode`（按模型|按四桶，默认 model），只在最高柱标一次 `峰值 MM-DD · X`；SVG `viewBox="0 0 460 212"`、`day===todayKey` `.is-today`；tooltip `position:fixed`、Esc `stopPropagation`、scroll 隐藏。
  - `heatmap`：140 天连续窗口（20 周列、周一开头、7 行补齐、`data-level` 0–4、`data-cell-date`）、`.kcm-uc-heat-months` 月份行（span `grid-column:wi+1`）、容器 `--heat-cols`、方块约 22px、`.kcm-uc-heat-body` 2×2 grid、`--heat-cols` 自适应；`rangeSummary` 同 140 天范围汇总。
  - `models`：6 列 `模型 25% | 新处理 15% | 用量构成 22% | 缓存率 14% | 占比 11% | 按量估算 13%`，表头排序、默认前 8 可展开；`sessions`：`data-top-tab="sub|cost"` 默认 `sub`、前 5/展开前 20、行点击展开 `.kcm-uc-session-detail-row`、行内「打开会话 →」调 `onOpenSession`（白名单 `/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/` 先关覆盖层再 `location.assign('/sessions/'+encodeURIComponent(sid))`）；会话行第 2 列 `.kcm-uc-session-title` + `.kcm-uc-session-sub`；`cwdCache {v:2,name,title,createdAt}`，`wm_` 哈希不算项目名（仅过滤 `/^\s*wm_[0-9a-f-]{10,}$/i` 且真实 `state.json.cwd` 优先）。
  - `details`：`<details class="kcm-uc-details">` 默认收起（模型四桶、逐日、scope、全历史缓存节省、口径说明）。
- `buildViewModel`：`sharedQuota`、`activeChannelId`（`matchQuotaRowExact` 无匹配 `''`）、`rangeDailySeries`（严格所选区间）、`todayOverview`、`heatmapOverview`（固定 140 天）、`dailySeries[].models`/`modelsTable` 按 `baseModelId` 合并。
- 表格：`.kcm-uc-table-fixed`（`table-layout:fixed`、百分比列宽、ellipsis）、`.kcm-uc-num-cell` 右对齐；模型按量估算/会话成本主金额 2 位小数，明细/tooltip 4 位。

### 8.3 视觉 token、字体、主题与交互

- 字体：`font-family: var(--font-ui, ...)` + `tabular-nums`；**所有 `font-size` 一律用原生变量，禁裸 px**（左栏 `#ksb-widget` 10/14px 为局部特例）：辅助/标签/表头/图例/胶囊 `var(--text-xs, 12px)`，正文/表格/按钮/设置 `var(--text-sm, 13px)`，区块标题/次级数值/弹窗标题 `var(--text-base, 14px)`，页标题与主指标大数字 `var(--text-lg, 16px)`（weight 600）；行高 `--leading-tight/caption/normal`；不用 opacity 降文字透明度。
- 颜色：卡片 `var(--color-surface, #1f1f1f)`、浮层 `var(--color-surface-raised, #292929)`、文字 `var(--color-text)`/`--color-text-muted`、强调 `var(--color-accent, #1a88ff)`、链接 `var(--color-link)`、warning `--color-warning`/`--color-warning-soft`/`--color-warning-bd`、danger `--color-danger`；四桶色 `BUCKET_COLORS = ['rgba(96,148,232,0.85)','rgba(92,168,172,0.6)','rgba(150,124,208,0.75)','rgba(214,158,92,0.86)']`；无深蓝 Hero/大面积渐变/硬编码白底。
- `--uc-*` 主题变量共享选择器 `.kcm-uc-root, .kcm-uc-modal-backdrop`（`page-styles.js`）；标题栏拖拽修复 `#kcm-uc-overlay, .kcm-uc-header, .kcm-uc-header-right, .kcm-uc-header-right * { -webkit-app-region: no-drag }`；`.kcm-uc-btn` inline-flex 居中。
- 间距：`.kcm-uc-sec { margin-top:24px }`；模块内卡片 margin-top 重置；标题下 `margin-bottom:12px`；表格单元 padding `10px 8px`；`.kcm-uc-stat-spark { margin-top:auto; padding-top:10px }`。
- 焦点与弹窗：覆盖层打开初始焦点 `.kcm-uc-refresh`，Tab 困在覆盖层内；设置弹窗 `modalKeydownHandler`（Esc 关、Tab 首尾循环）关闭回焦 `.kcm-uc-open-settings`；`onDocClickWhileOpen` 捕获阶段监听。
- 设置弹窗四个 `<section class="kcm-uc-setting-group">`：①回复尾栏 4 checkbox；②输入框与续命提醒 2 checkbox + `policyMode` select；③ `.kcm-uc-cache-probe-box`（复用 `renderProbeBox` 与 5s timer）；④标题与说明（缓存探针测试入口提示）。`.kcm-uc-rebuild-index` 与 `.kcm-uc-close-settings` 位于弹窗底部 `.kcm-uc-modal-actions`（第 4 组 section 之外）。保留 `input[data-setting]`/`select[data-setting]` 与焦点循环；标题「显示设置 / Display settings」。

### 8.4 官方插件注册与开关联动

- `official-plugin/kimi.plugin.json`：`name:"kcm-usage"`、`version` 由 `toOfficialSemver` 映射 `4.0.1+N`、`commands:"./commands/"`、无 `hooks`/`skills`、`interface.displayName:"KCM 用量监控"`、`developerName:"十叶"`、`locales:"./locales/"`；命令仅 `/kcm-usage:open`、`/kcm-usage:status`；`scripts/install-official-plugin.mjs` 调官方 `install-plugin.py`，`tests/official-plugin-package.test.js` 锁版本同步。
- `/plugin-state`：内嵌 `accounts.mjs` 的 `runQuotaWatcher`（`127.0.0.1:17891`，`pluginStatePort` 可注入，测试传 0），随 watcher 持锁启动、`finally close()`；返回 `{plugin:'kcm-usage', version, registered, enabled}`，CORS `*`+`no-store`，非该路径 404；`EADDRINUSE` 只捕获不中断轮询。
- `loader.js` 门控：`boot()` 前 `queryOfficialState`（1.5s 超时）；仅 `registered===true && enabled===false` 禁用；`registered===false` 启用并缓存 `kcm.officialPluginEnabled='true'`；unknown 走缓存（默认 true）。每 4s + visibilitychange/focus 轮询；禁用置 `window.__kcmOfficialDisabled`、`<html>.kcm-official-disabled`、`#kcm-official-gate-css` 并调 `window.__kcmTeardownAll()`；重开清禁用态，已卸载过 `location.reload()`；禁用期不注入 rive/`panel-app.js`。
- 面板拆除：`direct.js` `stopDirectMode()`（清 interval/timeout、监听、WS、禁重连），`panel-app.js` 的 `panelDisposed` 门控与幂等 `window.__kcmTeardownAll`；账号/宠物域 `accountsDisposed`/`petsDisposed` 双检自检。

### 8.5 左栏模型渠道高亮

- 渠道高亮与底部模型文字解耦：`resolveCurrentModelAlias()` 管底部文字，`resolveChannelModelAlias()` 管渠道高亮（不借 `domMappedAlias`/`fallbackAlias`，精确 alias 缺失置空）。
- 下拉读取（`model-channel-source.js`）：`MODEL_ROW_PREFIXES`（`provider:`/`recent:`/`search:`）、`aliasFromDropdownRowKey`、`isValidChannelAlias`（须含 `/`）、`readOpenDropdownAlias`（只认 `aria-checked="true"`）+ `SELECTORS.modelDropdownList/Option/Checked`（`div.mqs-list[role="radiogroup"]`、`.mqs-row[data-row-key]`）。
- `kap-source.js` `fetchRouteMaps()` 返回 `defaultModel`；`controller.js` 存 `defaultModelSnapshot`；非会话路由优先级 `下拉有效勾选或点击 pick || pick || 有效 defaultModel || ''`，会话路由 `下拉/点击 || configOverride || wireAlias || defaultModel || ''`；document 捕获阶段 click 记录 `composerModelPick`，清旧 pick 条件：跨 routeKey、dropdownEl 引用变化、alias 失效、openAlias 变化；会话 pick 要求 `since > wireAliasAt`。

### 8.6 多账号圆环额度点击收缩/展开（`quota-accounts-visibility.js`）

- 目标与范围：仅桌面 `standaloneMode === true` 且某额度窗口 `rows.length >= 2` 的多账号圆环视图（`5h`/`week`/`month` 各模块的 `.ksb-quota-rows`）。点击标题行 `.ksb-quota-multihead` 三组联动收缩/展开：收缩每组只显示当前模型对应账号行，展开显示全部账号行；首次默认收缩并记住上次选择。不改额度拉取/刷新/补拉定时器、不改非 `standaloneMode` 视图。
- DOM 与交互契约：`quotaModuleHTML` 在 `standaloneMode` 下输出原生 `<button type="button" class="ksb-quota-multihead" aria-expanded="..." aria-controls="ksb-<prefix>-rows" title="..." hidden>`，内含原 `<span class="ksb-quota-label">` 与 `aria-hidden="true"` 的 `.ksb-quota-multihead-arrow` 内联 SVG（右向 chevron，`[aria-expanded="true"]` 时 `rotate(90deg)` 朝下）；键盘 Enter/空格靠原生 button 激活派发 click，不另写 keydown 切换。`title` 为 `t('展开全部账号')` 或 `t('收起账号列表')`（`i18n.js` EN 同步补 `Show all accounts` / `Collapse account list`），`aria-label` 为 `${labelText} · ${actionText}`。CSS 限定 `.ksb-standalone` 下按钮 reset、箭头尺寸/过渡、`:focus-visible`，并补 `.ksb-standalone .ksb-quota-ring-row[hidden] { display: none; }`（覆盖原 `display:flex`）。
- 行显隐与跟随契约：JS 在 `syncQuotaAccountsVisibility(scope = panel.els?.widget)` 中原地写 `row.hidden`（仅差值赋值、不销毁重建行 DOM，不伪造 `ksb-quota-row-active`）。`expanded` 或行数 `<2` 时全部 `hidden=false`；收缩时保留行 = `activeQuotaChannelId`（非空时）精确匹配 `dataset.qrowId` 的行 → 回退 `data-qrow-id="kimi-current"` 行 → 再回退 `rows[0]`。非 `standaloneMode` 直接返回不动行。
- 存储契约：复用面板现成 `chrome.storage.local` 通道（桌面由 `src/panel-app/shims.js` 落到 `localStorage` JSON 并在失败时自动转 `memoryStore`，键前缀 `kimi-statusbar.` 在白名单内），键 `QUOTA_ACCOUNTS_EXPANDED_STORAGE_KEY = 'kimi-statusbar.quota-accounts-expanded'`，存**布尔值**（`true` 展开 / `false` 收缩）。`panel.quotaAccountsExpanded`（默认 `false`）与 `panel.quotaAccountsExpandedLoaded`（默认 `false`）为内存态；`loadQuotaAccountsExpanded()` 用 `get({ [KEY]: false })` 异步恢复（仅 `=== true` 判展开，异常保持收缩；模块内 `toggleSeq` 代际计数防覆盖：若加载期间已发生手动 `toggle` 则不写回旧存储值、只重同步 DOM）；`toggleQuotaAccountsExpanded()` 立即翻转内存与 DOM 并 `set({ [KEY]: next }).catch(() => {})`；`syncQuotaAccountsVisibility` 在首次未加载时触发一次 `loadQuotaAccountsExpanded()`。不自写裸 `localStorage` 读写，不与 `MINI_STORAGE_KEY`（`kimi-statusbar.mini`）共用。
- 调用点与点击守卫：`renderQuotaAccounts` 在重绘行末尾调 `syncQuotaAccountsVisibility(container.parentElement)`；`renderWidgetStructure` 末尾调一次全量同步；`entry.js` `syncWidgets` 仅在 `prevChannelId !== nextChannelId` 时（原地更新 `ksb-quota-row-active` 后）调 `syncQuotaAccountsVisibility(qroot)`（独立模块避免 `entry.js` 引入 `render.js` 顶层 `ResizeObserver`）。点击在 `#ksb-widget` 根委托 `handleWidgetClick` 处理：守卫顺序 `isUserGesture` → `suppressExitClick` → `quotaAuthRequired`（`beginOAuth`）→ 重新授权横幅 → `.ksb-quota-multihead`（仅非 `editing` 时 `toggleQuotaAccountsExpanded()` 并 return）→ 原有编辑模式退出。`.ksb-region-mini` click 监听器开头对 `event.target.closest?.('.ksb-quota-multihead')` 直接 `return`（不 `stopPropagation`、不切 Mini，放行冒泡到根委托）。
- Research 预研：纯本地 DOM/CSS/存储交互，无外搜选型，自研；内部复用 `chrome.storage.local` shim 与 `renderQuotaAccounts` 缓存重绘链。只读设计顾问 `k3.1-pro@max`（agent-3）审出 Mini 冒泡与 `render.js` 顶层副作用两点并已采纳。
- 三问预检：`full`（yes=2：用户可见是、回退贵否、多解是，direction=clear，回执 `1p2uiAZshb2U`）；`tier` 中任务（`RPd182zvzZBx`），`route` `enter`（`j_iSOW2spWnC`），`decompose` schema v2 单 self 包 `quota-collapse`（回执 `ATiO0HeP-dwW`，文件集中于 multihead 模板/点击/渲染收尾/entry 同步同一状态且需严格 TDD，全 self 不并行拆派）。
- Glossary 术语：

| 术语 | 定义 | 边界 / 不是什么 |
|---|---|---|
| 圆环额度收缩态 | `standaloneMode` 下三组圆环行共用的折叠视图：每组只留当前渠道行（兜底 `kimi-current`） | 不等于隐藏整个额度模块，也不改 `single` 单账号视图或 Mini 模式 |
| 当前模型账号行 | `data-qrow-id === panel.activeQuotaChannelId` 的圆环行 | 无匹配时的兜底行不伪造 `ksb-quota-row-active` 高亮类 |

- Decision Ledger 决策台账：

| 决策点 | 可选项 | 选择 | 理由与代价 | 谁决定 |
|---|---|---|---|---|
| 需求边界与点击目标 | 圆环区标题行点击切换，收缩只留当前账号行、展开全部 | 点 `.ksb-quota-multihead`，仅 `standaloneMode` ≥2 账号圆环视图 | 直接对应老板原话；不动拉取与非桌面端 | 老板确认（原话 + 理解确认卡「理解正确」） |
| 默认态与持久化 | 首次默认收缩并记忆 / 首次展开并记忆 / 每次固定 | 记忆上次状态，首次默认收缩 | 首次即省纵向空间，之后尊重用户习惯 | 老板确认（grilling 弹窗） |
| 多组联动 | 三组共享一个状态 / 各组独立 | 5h/本周/本月三组联动切换 | 心智简单、不出现参差高度 | 老板确认（grilling 弹窗） |
| 无匹配渠道兜底 | 回退主账号行 / 临时展开全部 / 全藏只留标题 | 回退显示 `kimi-current` 行 | 按量/未匹配模型下收缩态仍有圆环可看，且不伪造高亮 | 老板确认（grilling 弹窗） |
| 记忆存储机制 | 复用 `chrome.storage.local` 记新开关 / 共用 Mini `kimi-statusbar.mini` / 自写裸 localStorage | 复用 `chrome.storage.local`（含桌面 `shims.js` 内存兜底）记独立布尔键 | 老板批注「不要重复造轮子」后大白话确认：用现成存储位置记独立新开关，不与 Mini 牵连 | 老板确认（存储机制选项卡） |
| 按钮、行隐藏、点击守卫与发版实装细节 | A2 原生 button+SVG 箭头与 i18n；A3 JS 差值写 `hidden`+CSS `[hidden]` 覆盖；A4 编辑/授权守卫与 Mini 冒泡放行；A5 升 panel patch 版本并本地 `install.sh` 实装不 commit/push | 按 A2–A5 执行（若代码终审后改码则重新 bump/构建并验证终审后一致再装） | 可访问性原生语义、切模型原地同步、验证与实装产物一致 | 老板确认（假设确认弹窗「全部确认 (Recommended)」） |
| 终审非阻塞建议 3 条落地（2027-01-02 小修） | 全部做 / 不做 | ① 编辑守卫改真实长按进入编辑模式后的点击行为断言（授权分支保留源码顺序断言：桌面运行期 `quotaAuthRequired` 恒 false 不可从桥接触发）；② `loadQuotaAccountsExpanded` 加模块级 `toggleSeq` 代际保护；③ 补 `loaded=false` 空存储由 `syncQuotaAccountsVisibility` 自动触发单次 `get` 的测试 | 只加测试与不可达防御守卫，不改可见交互；预检 `off`（三问 yes=0，pure_fact 出处，回执 `ifC2nVeiL5MM`），小修 skip Plan（回执 `2G-M8bhaItdE`） | 老板确认（「把这个做了吧」+ 理解卡「理解正确」） |

- 测试与验收：新增 `tests/quota-accounts-collapse.test.js`（默认收缩/布尔存储读写容错、三组联动与 `aria-expanded`/`title`、匹配/空 active/未知 active 回退与恢复、单账号回退与恢复、非 standalone 不受影响、按钮与 CSS `[hidden]` 断言、Mini 区点击不切 `ksb-mini` 与编辑/授权守卫）；扩展 `tests/usage-center-entry.test.js`（渠道变化原地同步可见行、无匹配回退主行、切回恢复、节点引用不变、无变化幂等）。验证命令：`npm run lint`、`npm test`、`npm run release:verify`；实装后核对 `desktop-dist/kcm/VERSION` 并提示 Cmd+R 实机复验。

## 9. 桌面宠物

### 9.1 状态映射与播放（`src/pet/panel-avatar-sprite.js` / `src/content/pet-panel.js`）

- 图集头像走 `createPanelPet` 状态自动映射；Rive 蓝球回退分支（`PET_CLICK_ANIMS`/`petHandleClick`）保留不动；`ballLink` 点击跳转配置不变。
- `AGENT_STATE_MAP`：`idle → idle`（row 0 循环）；`thinking → running`（row 7 站立发电光）；`executing → running-right`（row 1 原地奔跑、不横移）；`replying → review`（row 8 循环）；`subagent → waving`（row 3）；`ratelimit → failed`（row 5 彩色生气循环，不加 `ksb-panel-pet-dim`）；`offline`/`unauthorized → failed` 播一遍后灰显定格（`DEAD_STATUSES = ['offline','unauthorized']`）；一轮真实结束（>1s 守卫）`jumping`（row 4 播一遍回 base），`bridge.js` 先 `setAgentStatus('idle')` 再 `petCompleteTurn()`。
- 点击与切会话：图集 `panelPet` 点击只走 `openDataLink(ballLink)`（不触发手动 waving/jumping）；只跟随当前焦点会话；切会话 `registerSessionSwitchHooks({ petCancelTurn: resetPetOnSessionSwitch })` 清 pending/frozen/dim、强制对齐目标基底不播开场。
- 工作中迷你宠物：`pet-panel.js` `wiPetMount` 用 `setStatus('executing')`。
- `STATES`（`CELL_W=192`、`CELL_H=208`、`COLS=8`）：`running-right` 默认 `{ row:1, start:1, durations:[140,140,140], fit:{maxScale:1.4,maxWidthGrowth:1.2} }`（后 3 帧 140ms 循环，跳 c0 站立帧）；`running-left` `{row:2, durations:[120×7,220], fit:{1.2,1.16}}`；`jumping` `{row:4, durations:[140,140,140,140,280], fit:{1.2,1.18}}`；其余行 `idle` `[1680,660,660,840,840,1920]`、`waving` `[140,140,140,280]`、`failed` `[140×7,240]`、`waiting` `[150×5,260]`、`running` `[120×5,220]`、`review` `[150×5,280]`。

### 9.2 跨状态尺寸补偿（对角线统一）

- `computeFrameSizeCompensation(box, refSize, cellW, cellH, limits)`：`NORM_SCALE_MIN = 0.86`、`NORM_SCALE_MAX = 1.14`、`NORM_MAX_W_GROWTH = 1.12`；`refSize` 为 `idle` 行非空帧实心（alpha≥128）宽高中位数；主指标 `sByDiag = hypot(refW,refH)/hypot(bw,bh)`，宽上限 `sByWCap = refW*maxWidthGrowth/bw`，`s = min(maxScale, sByWCap, max(NORM_SCALE_MIN, sByDiag))`；中心锁定 `transform-origin:50% 50%`，`txPct = -s*(cx - cellW/2)/cellW*100`、`tyPct = -s*(cy - cellH/2)/cellH*100`，`transform = translate(X%,Y%) scale(S)`；无效 box/refSize 返回 identity。
- `measureSpriteFrameMetrics` 按列存 `boxes`（长度 8）与 `refSize`、`fullRunRow`；LRU 缓存 `页内短键 → 结果`（`NORM_CACHE_LIMIT = 8`；普通短 URL 直接用，data URL/超长 URL 用「长度+同步摘要」短键，不把完整 data URL 当 Map 键常驻内存）；非 `window.HTMLElement` 或跨域异常返回 null（不写 transform）；支持行内 `fit` 覆盖与 `start` 列偏移；`reduced` 静态帧也走补偿。

### 9.3 奔跑整行 8 帧自动识别

- `running-right` 行始终测全部 8 列；`RUN_FULL_ROW_DURATIONS = [110,110,110,110,110,110,110,110]`（110ms/帧、880ms/圈）；`RUN_REPEAT_MAE_LIMIT = 20`。
- `fullRunRow = tallRunRow || shortDistinctRow`：`tallRunRow = runBoxes.length >= 6 && runHeight（bbox 高度中位数）>= refSize.height * 0.8`；`shortDistinctRow = runBoxes.length === COLS && !hasRepeatedRunHalf(data, cw, row)`；`hasRepeatedRunHalf` 用 `framePairMeanDiff` 检查 4 对列 `i` 与 `i+4`，**4 对全部**平均 RGB 差 `< 20` 才视为旧版重复半行（任一 ≥20 即非 legacy）；alpha 不一致像素按最大通道差 `3*255` 计入（避免白色像素对透明底差值为 0）；旧版 4 姿态×2 走列 1→2→3 三帧 140ms；8 帧互异图集走整行 8 帧。
- `normMetrics.fullRunRow` 为真时 `playStates['running-right']` 覆盖为 `{ ...STATES['running-right'], start:0, durations: RUN_FULL_ROW_DURATIONS }`（列 0 起播）；为假保持默认后 3 帧循环。

### 9.4 素材与安装

- `src/pet/install.js` `toRawGithubUrl` 把 `github.com/<o>/<r>/blob/<rest>` 转 `raw.githubusercontent.com/...`；zip 安装走 `pet-install.sh`（白名单 + unzip，含 `pet.json` + `spritesheet.webp`）；入库经 `pending-pet.js` 桥接。
- 图集行布局约定：row 1 `running-right`、row 2 `running-left`、row 3 `waving`、row 4 `jumping`、row 5 `failed`、row 6 `waiting`、row 7 `running`（`executing` 恒取 row 1）；`src/pet/sprites.js`（桌面漫游宠物）不改。
- 红帽补帧素材：基于 capvolt 图集重绘第 1 行为 8 帧互异奔跑循环（其余 8 行保持原图像素），`sprite-redhat.webp` 以 `pending-pet.js` 入库（name `Pikachu 红帽·8 帧奔跑`）；整行 8 格互不重复（前后半行 MAE 全部 >20）故走 8 帧 110ms 循环。

## 10. 验证与交付门禁

- 新行为先写可失败回归测试；交付跑 `npm run lint`（eslint src/ 0 error）与 `npm test`（构建 + 全量 Node 测试）；打包跑 `npm run pack:patch`；`npm run release:verify` 校验入库的 `releases/SHA256SUMS`（clean checkout 可跑），根 `SHA256SUMS` 仅由 `npm run pack` 后校验。桌面部署后跑 `doctor.mjs` 并做真实页面验收（`desktop-dist/kcm/`、`~/.kimi-code/kcm/panel/adapter/kcm/`、`dist-patch/kcm/`、`dist/` 四处 `panel-app.js` 字节一致）。
- 生命周期：关闭看板定时器清零、迟到结果不落盘不更新视图；`session-widgets.dispose()` 断 observer 且无 pending timer。
- 预算基线：Node 热缓存无变化 wall <150ms、RSS <80MiB、追加快照 p95 <300ms；`mergeSummaries` <20ms；`FileLedgerRecord` 持久化 <8MB。
- 许可边界：KCM MIT；ccusage/CodexBar MIT、dsh-context Apache-2.0 仅学习思想；TokenMonitor（GPL-3.0）、tokscale 前端（AGPL-3.0）零代码复制；kimi-code-dashboard（无许可）不引入。第三方出处与引用汇总见 README 与 `docs/KCM-SELF-PLUGIN-RESEARCH.md`。

## 11. 当前挂起项与设计债

- `src/panel-app/accounts.js` 与旧的 OAuth 逻辑存在同源重复，可抽公共 OAuth 核心。
- 面板宠物遇宿主布局变化时的尺寸遮挡需真实复现后再定位。

## 12. 全量复审与真机多轮收敛设计（2026-12-29 复审专项）

> 本节约束本次「全量代码审查 + 真机实测 + 边审边修实装回归」专项；与 §1–§11 红线冲突时以 §1–§2 既有产品安全红线为准（例如插件自身绝不自动发送或自动写输入框，测试者模拟用户点击按钮不等于插件自动行为）。

### 12.1 目标与收敛合同

- 覆盖：桌面补丁面板与 loader/install/watcher/redeploy/scan、用量中心看板/账本/计价/轮次花费/底部常驻行/续命提醒/交接卡/草稿保护/装配、官方插件 `kcm-usage` 与开关生命周期、CLI HUD、pet/preview/search 与 `kcmctl`/`doctor`/`refresh-stats`、构建发版守卫。
- 非目标：消费端 `Kimi.app`（`com.moonshot.kimichat`）；不执行 `git commit`/`push`/`reset`/`checkout`/`clean`/`stash`；不动 `skill/MAINTENANCE.md` 顶部 5 行桥接字段与 `release/bridge.json`；不在缺少 `npm run pack` 时重建根 `SHA256SUMS`（当前根 `SHA256SUMS` 为已删除状态）。
- 收敛轮：同时满足①7 个域包与总装配接缝均经深度审查与非本底层交叉复审；②代码终审闸 C 由非实施底层（`k3.1-pro`）给出晚于最后一次源码改码的 `VERDICT: APPROVE`；③同一版本已在真机实装且最后一次改码后 `npm test`、`lint`、`release:verify`、KPK 检查全绿；④该版本上的真机矩阵回归 + 静态交叉复审 + 真机找茬新增确认问题数为 0，且无未决「待证」项。任一环产生新确认问题或源码改动即清零计数重走闭环。零代码改动的收敛轮沿用上一轮已 APPROVE 且已实装的版本，不空跑 bump。

### 12.2 Glossary 术语

| 术语 | 定义 | 边界 / 不是什么 |
|---|---|---|
| 确认问题 | 有可复现红测试、同一时间点的真机现象+原始数据对账差异（排除已知设计口径），或 KPK `check.py` 对文件角色实际命中 error 级规则之一的缺陷 | 不含单次截图无反证猜测、DevTools 重载附带噪音、风格偏好或未查口径差异 |
| 红测试 | 先失败证明旧行为错误、修复后稳定转绿的自动化回归测试 | 不含为凑断言而改写的假测试 |
| 三方对账 | 同一时间点 T、同一 sessionId 下比较渲染层（AX/DOM/`__kcm*` 状态）、接口层（17891/kap/余额只读接口）与磁盘真值（`wire.jsonl` usage.record/事件） | 金额先按纳元对齐再按 UI 精度核对舍入；token 整数严格相等 |
| 草稿哨兵 | 在测试会话输入框放置的唯一未发送字符串（如 `KCM_DRAFT_SENTINEL_001`）用于验证不被插件覆盖/重复/串会话 | 测试结束清空，绝不由插件自动发送 |
| 收敛轮 | 满足 12.1 全部四条零新增条件的完整迭代轮 | 不等于只清零 P0/P1 |

### 12.3 Decision Ledger 决策台账

| 决策点 | 可选项 | 选择 | 理由与代价 | 谁决定 |
|---|---|---|---|---|
| 修复与部署 | 只出报告 / 边审边修实装 | 边审边修并升版实装回归 | 老板要求实装验证；代价为迭代内多轮重部署 | 老板确认 |
| 真机权限 | 仅只读 / 授权装卸重载 | 含 disable/enable、卸载重装、窗口重载与收尾冷启动 | 覆盖生命周期真实链路；事毕恢复测试临时状态 | 老板确认 |
| 测试会话消耗 | 禁止新增调用 / 专用会话触发 | 新开 `[KCM-AUDIT]` 专用会话做真实 prompt、子代理与 `/compact` | 换真实用量/压缩/缓存链路；不动老板现有会话上下文 | 老板确认 |
| 规范整改范围 | 只修功能 bug / 连同 KPK 规范 | 功能错误与 KPK 规范项一起改；业务视觉按 KPK 规则号 `@kpk-style-exempt` 豁免，不改原有入口与交互设计 | 遵循 KPK 0.2 与用户要求；hooks 迁移先写合同测试评估等价语义 | 老板确认（豁免方式 agent 假设 A2） |
| 模型渠道选择 | 固定 alias / 每次额度脚本选 | 每次派发前跑 `read_channel_quota.py` 取余量充足渠道；实施用 `deepseek-flash@max` 与 `k3.2-flash@high`；`k3.1-pro` 全程不实施专做代码终审与主交叉复审 | 避开月度已 96%+ 的渠道，保留未实施底层满足闸 C 排除规则；DeepSeek 按量余额监控低于 ¥20 停用并告知 | 老板确认（具体分配 agent 假设） |
| 闸 C 位置 | 收敛后终审 / 部署前并入闭环 | bump 后立即全量验证 + review_packet full/delta 闸 C，APPROVE 后才部署真机做零新增验证；闸 C 返工则该未部署 patch 作废再 bump 下一 patch | 保证 review_packet verify 哈希与最终实装版本一致，闸 B/C 晚于最后改码；作废 zip 与 registry 条目在最终清单标「未发布」 | agent 假设（跨模型评审 BLOCKING 修订后批准） |
| 重载与重启 | 随意 Cmd+Q / 安全边界重载 | 日常用 Cmd+R（agent 在主进程 PID 20480），安排在工具返回边界；整 App 冷启动只安排收尾唯一节点 + 外部 detach 脚本 `kill -TERM` 后等待退出并 `open -a` 拉回 + `RESUME.md` 续跑 | 防自杀中断会话；重载后重开 DevTools（reload 会关 DevTools） | agent 假设 |

### 12.4 拆解与文件所有权契约（canonical decompose 回执 `EmvowcqC2-k3`）

7 个非 self 包：`ledger-pricing`（backend/deepseek-flash@max）、`session-widgets`（frontend/k3.2-flash@high）、`board-view`（frontend/k3.2-flash@high）、`panel-data-hud`（backend/deepseek-flash@max）、`panel-ui-pet`（frontend/k3.2-flash@high）、`host-patch-plugin`（backend/deepseek-flash@max）、`ext-lifecycle`（general/k3.2-flash@high）。`owns` 严格互斥且只准写 owns 内文件（各包新测试只写 `tests/audit-*.test.js` 列名文件）。

主模型 self 独占：`src/usage-center/entry.js`、`src/panel-app.js`、`scripts/lib/` 与其余根级构建/发版脚本（含 `release.mjs`）、所有 `component.json`/`CHANGELOG.md`/`version.json`/`package.json`/`package-lock.json`/`releases/`/`dist/`/`dist-patch/` 构建产物、`official-plugin/kimi.plugin.json` 的 `version` 字段（子代理禁改 version）、`skill/SKILL.md`、`skill/fork-managed.json`、`docs/DESIGN.md`、非包 owns 的既有测试、`package.json` lint 范围与跨包接缝。禁改 `skill/MAINTENANCE.md` 与 `release/bridge.json`。

子代理运行纪律：不操作桌面 GUI、不装真机、不跑写 `dist/` 的 `npm test` 或 `hud:test`；测试使用临时 `HOME`/`KIMI_CODE_HOME` 与随机端口，禁绑真实 17891 或读写真实 `~/.kimi-code`；每波并发 ≤3，主模型每波前后核对 owns 外文件哈希。

### 12.5 真机观测面与对账契约

- 只读观测钩子：`window.__kcmUsageCenterEntry.getStats()`（含 `destroyed`、`entryActiveTimers`、`widgetStats`、`controllerStats`）、`window.__kcmUsageDaily`、`window.__kcmQuotaAccounts`、`window.__kcmWallet`、`window.__kcmPetConfig`、`window.__kcmDebug`。
- 读取通道优先级：Round 0 硬预检通过的 DevTools Console 只读表达式 → 备用 B1（临时一次性 `document.documentElement.dataset.kcmAuditProbe` 只读快照，测后干净构建覆盖撤除并核字节恢复）→ 备用 B2（外部 detach 无 `-n` 带 `--remote-debugging-port=9222` 冷启动走 CDP `Runtime.evaluate`，用完无参冷启动关闭）。
- watcher 锁心跳：`runQuotaWatcher` 持锁期间按 15s 心跳续写 `quota-watch.lock`（仅 `ownsLock()` 时写，finally 清理），防多账号慢轮询超 60s 锁新鲜度被误判死亡而双开 watcher/关闭 17891；OAuth token 写回按 token 状态 CAS 校验防旧并发请求覆盖新轮换 token；`wallet.js` 首读失败后停止自动重试（手动刷新按钮或重载恢复），loader 的 `plugin-state` 首次必查后 hidden 跳过。
- 已知设计口径（不作误报）：底部 `5h`/`月` 按当前模型别名经 `matchQuotaRowExact` 绑定具体渠道行（非恒为「主」渠道，tooltip 已标明绑定渠道名）；速度为最近有效步骤吞吐、状态为当前 idle/running（可并存）；`面板宠物` 未启用与组件卸载的清理范围以 `skill/SKILL.md` 为准。

### 12.6 仓库个人信息脱敏口径（2027-01-02）
- 入库文档与测试夹具不得出现本机真实用户名路径（`/Users/<真实用户名>`）、QQ/私人邮箱、设备主机名、真实 `session_`/`wm_` UUID 哈希；统一写 `~/.kimi-code/...`、`/Users/testdev/...` 与合成占位 UUID，仅为示例文本/测试输入，不改变业务逻辑。
