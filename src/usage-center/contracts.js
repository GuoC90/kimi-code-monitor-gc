/**
 * 「用量与额度中心」（无职能路由）跨模块共享契约与常量。
 *
 * 本文件只放常量、纯校验归一函数与 JSDoc 类型定义，不碰 DOM、不碰网络、不读密钥。
 * 所有运行面（controller / 账本 / 看板 / 三件套 / 测试）共享此处的字段命名真源。
 */

export const UC_SCHEMA_VERSION = 4;
export const UC_DB_NAME = 'kcm-usage-center';
export const UC_SETTINGS_KEY = 'kcm.uc.settings';
export const UC_LAST_HANDOFF_KEY = 'kcm.uc.lastHandoff';
export const UC_CACHE_PROFILES_KEY = 'kcm:uc:cache-profiles';
export const UC_CACHE_PROBE_JOBS_KEY = 'kcm:uc:cache-probe-jobs';
export const UC_POLICY_MODES = Object.freeze(['steady', 'balanced', 'saving']);
export const UC_OVERLAY_ROOT_ID = 'kcm-uc-overlay';
export const UC_ENTRY_BUTTON_ID = 'kcm-uc-entry';

export const BUCKET_KEYS = Object.freeze(['inputOther', 'inputCacheRead', 'inputCacheCreation', 'output']);
export const B = Object.freeze({
  INPUT_OTHER: 0,
  CACHE_READ: 1,
  CACHE_WRITE: 2,
  OUTPUT: 3
});

export const SCOPES = Object.freeze({
  TURN_MAIN: 'turnMain',
  TURN_SUB: 'turnSub',
  SESSION: 'session',
  PREDICTION: 'prediction',
  UNASSIGNED: 'unassigned'
});

export const DEFAULT_UC_SETTINGS = Object.freeze({
  footerCostEnabled: true,
  footerSubTokensEnabled: true,
  footerSubLatestOnly: true,
  footerIncludeHistoryCost: false,
  composerDockEnabled: true,
  reminderEnabled: true,
  policyMode: 'balanced'
});

export const MAX_TURN_WINDOW = 100;
export const PRICE_BOOK_VERSION = 'deepseek-public-cny-2026-12-24';

/**
 * 已在桌面宿主 desktop-dist/assets/main-*.js 中核实的选择器：
 * - 侧栏容器 aside.side（loader.js 生产挂载用 aside.side > .col）
 * - 左栏按钮区 .sidebar-actions
 * - 回复气泡 class:"a-msg turn-anchor" data-turn-id=... 内含 .a-msg-ft
 * - 输入框卡片 .composer-card（dock 插到其后的兄弟行，不进内部统计行）
 */
export const SELECTORS = Object.freeze({
  sidebarRoot: 'aside.side',
  sidebarActions: '.sidebar-actions',
  turnAnchor: '.a-msg.turn-anchor[data-turn-id]',
  turnFooter: '.a-msg-ft',
  composerCard: '.composer-card',
  composerToolbarRight: '.toolbar-right',
  contextTrigger: 'button.ctx-trigger',
  modelPillLabel: 'button.model-pill .mp-name',
  modelDropdownList: 'div.mqs-list[role="radiogroup"]',
  modelDropdownOption: '.mqs-row[data-row-key]',
  modelDropdownChecked: '.mqs-row[role="radio"][aria-checked="true"][data-row-key]',
  composerEditor: 'textarea, .ProseMirror[contenteditable], [contenteditable="true"], [contenteditable=""]'
});

export function normalizeUcSettings(raw) {
  const out = { ...DEFAULT_UC_SETTINGS };
  if (!raw || typeof raw !== 'object') return out;
  for (const key of Object.keys(out)) {
    if (key === 'policyMode') {
      if (UC_POLICY_MODES.includes(raw[key])) out.policyMode = raw[key];
      continue;
    }
    if (typeof raw[key] === 'boolean') out[key] = raw[key];
  }
  return out;
}

/**
 * @typedef {[number, number, number, number]} FourBuckets
 * 固定顺序：[inputOther, inputCacheRead, inputCacheCreation, output]，均为非负整数。
 * 注意 inputOther 是未缓存输入，不能拿 KCM bucket.input（总输入）替代。
 */

/**
 * 一次模型用量的计价结果（由 ctx.classifyUsage 返回）。
 * @typedef {Object} UsageCostResult
 * @property {'priced'|'subscription'|'unpriced'|'unreadable'} kind
 * @property {number} costNano 当 kind==='priced' 时的精确整数纳元（1 元 = 1e9 纳元），其余为 0
 * @property {number} pricedTokens 当 kind==='priced' 时的已计价 Token 合计（四桶之和）
 * @property {{ inputOther: number, cacheRead: number, cacheWrite: number, output: number }} [bucketCostNano]
 *   kind==='priced' 时各桶各自精确金额（纳元），供按量分桶费用构成；非 priced 可省略。
 * @property {boolean} [isPeak] kind==='priced' 时该次调用是否处于北京时间高峰
 * @property {number} [cacheSavedNano] kind==='priced' 时缓存读按（未命中刊例价−命中刊例价）折算的节省纳元
 * @property {string} [modelKey] 归一后的模型键（alias 或回填别名）
 */

/**
 * @typedef {Object} UcSettings
 * @property {boolean} footerCostEnabled 按量尾栏显示估算费用
 * @property {boolean} footerSubTokensEnabled 订阅尾栏显示步数与缓存
 * @property {boolean} footerSubLatestOnly 订阅尾栏仅最新完成轮显示（默认 true）
 * @property {boolean} footerIncludeHistoryCost 显示启用前已结束轮按量费用（默认 false）
 * @property {boolean} composerDockEnabled 在输入框下方按需显示压缩/交接建议行（平时不占行，工具栏永不注入；关闭则输入框区域零提示节点，默认 true）
 * @property {boolean} reminderEnabled 启用上下文与额度续命提醒（默认 true）
 * @property {'steady'|'balanced'|'saving'} policyMode 非 5h 高危多代压缩策略档位（默认 balanced）
 */

/**
 * @typedef {Object} DaySummary
 * @property {FourBuckets} b 当日全部 usageScope 调用四桶合计
 * @property {FourBuckets} subB 当日订阅模型调用四桶合计（供订阅用量榜）
 * @property {Object<string, { b: FourBuckets, costNano: number }>} hours 当日按本地小时（"0".."23"）稀疏聚合
 * @property {Object<string, FourBuckets>} models 当日按归一模型键的四桶拆分
 * @property {Object<string, number>} modelCostNano 当日按模型可计价金额纳元稀疏映射
 * @property {number} requests 当日有效 usage.record 条数
 * @property {{ turnMain: number, turnSub: number, session: number, prediction: number, unassigned: number }} scopes 条数拆分
 * @property {number} pricedTokens 当日可计价 Token 合计
 * @property {number} unpricedCount 当日未定价调用条数
 * @property {number} unreadableCount 当日不可读调用条数
 * @property {number} subTokens 当日非主代理调用的总 Token 合计
 * @property {number} costNano 当日全部 scope 可计价金额纳元总和
 * @property {{ costNano: number, pricedTokens: number, bucketAmountsNano: { inputOther: number, cacheRead: number, output: number }, models: string[], calls: number, unpricedCount: number, unreadableCount: number, cacheSavedNano: number, peakCostNano: number, offPeakCostNano: number }} api
 *   当日可计价（本价格册即 DeepSeek 第一方按量）调用聚合、缓存节省、峰谷拆分与未定价/不可读计数。
 */

/**
 * @typedef {Object} SessionMainSummary
 * 主代理已结束轮（settled）精确累计（仅主代理文件填充，子代理文件保持 0）。
 * @property {FourBuckets} totalB
 * @property {number} costNano
 * @property {number} preActivationCostNano 其中 endedAt < activationAt 轮的金额
 * @property {number} unpricedCount
 * @property {number} unreadableCount
 * @property {number} settledTurnCount
 * @property {number|null} startedAt
 * @property {number|null} lastEndedAt
 */

/**
 * @typedef {Object} TurnSummary
 * @property {string} turnId String(turnId) 归一后的轮次键
 * @property {number} [steps] 该轮已观测 step.begin 步数（无 step.begin 时至少为 1）
 * @property {boolean} settled
 * @property {boolean} [implicitClosed]
 * @property {string} [reason]
 * @property {number|null} endedAt
 * @property {FourBuckets} b
 * @property {number} costNano
 * @property {number} unpricedCount
 * @property {number} unreadableCount
 * @property {number} pricedTokens
 * @property {boolean} hasSubscription
 * @property {string[]} models
 */

/**
 * @typedef {Object} OpenTurnAgg
 * @property {string} turnId
 * @property {number} steps
 * @property {string} [lastModel] 该轮最近一次 usage.record 归一模型键（供进行中尾注判模型类型）
 * @property {FourBuckets} b
 * @property {number} costNano
 * @property {number} unpricedCount
 * @property {number} unreadableCount
 * @property {number} pricedTokens
 * @property {boolean} hasSubscription
 * @property {string[]} models
 * @property {number} lastUsageTime
 * @property {number} startedAt
 */

/**
 * @typedef {Object} CostByDayEntry
 * 按日全部 scope 按量开销（供 Top 5 与三段 hover 拆分）。
 * @property {number} pricedNano
 * @property {{ mainTurn: number, subagent: number, background: number }} groupNano
 *   background 含 session（压缩）、prediction（后台预测）与 unassigned 的可计价金额。
 * @property {number} pricedTokens
 * @property {boolean} hasUnpricedOrUnreadable
 */

/**
 * @typedef {Object} ContextSummary
 * @property {number|null} measuredTokens
 * @property {number} measuredAt
 * @property {number|null} turnRecordedTokens
 * @property {number} turnRecordedAt
 * @property {number|null} lastInputTokens
 * @property {number} lastInputAt
 * @property {number|null} compactionTokensAfter
 * @property {number} compactionAt
 * @property {number|null} compactionTokensBefore
 * @property {number} lastRequestAt 最近主会话 usageScope=turn 请求时间（不含压缩与 prediction，防假保温）
 * @property {number|null} lastTurnPromptGapMs 最近一次主会话新 turn.prompt 距当时上次主请求回包的间隔毫秒（无历史主请求为 null）
 * @property {number|null} lastCacheHitRatio 最近主会话 turn 请求缓存命中率 0..1
 * @property {number[]} recentStepDeltas 最近 ≤30 个同一 wire 轮内相邻主请求正步增差（排除跨轮用户消息注入）
 * @property {string} lastModelAlias 当前会话最近配置或使用的主模型 alias
 * @property {number} lastModelAliasAt
 */

/**
 * @typedef {Object} FileSummary
 * @property {Object<string, DaySummary>} daily
 * @property {Object<string, FourBuckets>} modelsTotal
 * @property {SessionMainSummary} sessionMain
 * @property {Object<string, TurnSummary>} turns 仅保留最近 MAX_TURN_WINDOW 个已 settled 轮（尾栏展示窗口）
 * @property {string[]} turnOrder 已 settled 轮 turnId 按结算先后排序，同步裁剪到最近 MAX_TURN_WINDOW 个；最后一项即最新已结束轮
 * @property {Object<string, CostByDayEntry>} costByDay
 * @property {Object<string, string>} idToTurn 尾栏气泡锚点 ID（stepUuid 或 toolCallId）→ wire turnId 映射，最多保留最近 3000 键
 * @property {ContextSummary} context
 * @property {number} lastActivityAt
 * @property {number} unassignedCount
 * @property {number} corruptLineCount
 */

/**
 * @typedef {Object} FileLedgerState
 * createFileState() 返回值，纯 JSON 可序列化（无 BigInt/Map/Set）。
 * 注意：ingestChunk(state, chunk, ctx) 内部只消费以 \n 结尾的完整行，并自行把
 * state.offset 增加已消费字节数（返回 { state, bytesConsumed }），调用方绝不再手动加 offset。
 * @property {number} offset 已消费完整行（含换行符）的字节数，半行不推进
 * @property {{ turnId: string, step: number, startedAt: number }|null} openStep
 * @property {string} lastConfigModelAlias
 * @property {string} lastStepModelAlias
 * @property {Object<string, OpenTurnAgg>} openTurns 尚未结算轮的本代理 turn 聚合
 * @property {Object<string, number>} settledTurnIds 已计入 sessionMain 的轮次幂等标记（值恒为 1）
 * @property {string[]} idKeyOrder idToTurn 的 FIFO 淘汰顺序队列（≤3000 项）
 * @property {string} lastStepKey 相邻重复 step.begin 去重键（turnId:step）
 * @property {number|null} lastMainReqInput 上一次主会话 turn 请求总输入（用于同轮步增差）
 * @property {string} lastMainReqTurnId 上一次主会话 turn 请求所属 wire turnId（跨轮不计步增）
 * @property {FileSummary} summary
 */

/**
 * @typedef {Object} FileLedgerRecord
 * IndexedDB files store 的唯一记录形状（value 即 state，不拆两份）。
 * @property {string} fileKey 相对 sessions 根的路径键（workspace/session_x/agents/a/wire.jsonl）
 * @property {string} path 绝对文件路径（kap fs:content 用）
 * @property {string} sessionId 目录名（含 session_ 前缀），与 parseWirePath 一致
 * @property {string} agentName 'main' 或其他 agent 目录名
 * @property {boolean} isMain
 * @property {string} cwdName 项目目录末段名（仅来自 state.json/目录信息，缺则空串）
 * @property {number} size 上次 HEAD 到的文件大小
 * @property {number} mtimeMs
 * @property {FileLedgerState} state
 * @property {number} updatedAt
 */

/**
 * 价格分类上下文（由 pricing.js createPriceClassifier 产出，注入 wire-ledger）。
 * @callback ClassifyUsageFn
 * @param {string} modelAlias 归一后的模型 alias
 * @param {FourBuckets} buckets [inputOther, inputCacheRead, inputCacheCreation, output]
 * @param {number} timeMs 本次调用时间戳
 * @returns {UsageCostResult}
 */
