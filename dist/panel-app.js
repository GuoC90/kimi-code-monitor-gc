(() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __esm = (fn, res, err) => function __init() {
    if (err) throw err[0];
    try {
      return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
    } catch (e) {
      throw err = [e], e;
    }
  };
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };

  // src/billing-cycle.js
  function localDayKey(d) {
    const y = String(d.getFullYear()).padStart(4, "0");
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }
  function billingCycleRange(anchorDay, now = /* @__PURE__ */ new Date()) {
    const day = Math.floor(Number(anchorDay));
    if (!Number.isFinite(day) || day < 1 || day > 31) return null;
    const DAY_MS = 864e5;
    const daysInMonth = (y2, m2) => new Date(y2, m2 + 1, 0).getDate();
    const anchorDate = (y2, m2) => new Date(y2, m2, Math.min(day, daysInMonth(y2, m2)));
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let y = now.getFullYear();
    let m = now.getMonth();
    let start2 = anchorDate(y, m);
    if (start2 > today) {
      const prev = new Date(y, m - 1, 1);
      y = prev.getFullYear();
      m = prev.getMonth();
      start2 = anchorDate(y, m);
    }
    const nextMonth = new Date(y, m + 1, 1);
    const reset = anchorDate(nextMonth.getFullYear(), nextMonth.getMonth());
    const resetPrevDay = new Date(reset.getFullYear(), reset.getMonth(), reset.getDate() - 1);
    return {
      startKey: localDayKey(start2),
      endKey: localDayKey(resetPrevDay),
      nextResetKey: localDayKey(reset),
      daysLeft: Math.round((reset.getTime() - today.getTime()) / DAY_MS)
    };
  }
  var init_billing_cycle = __esm({
    "src/billing-cycle.js"() {
    }
  });

  // src/metrics.js
  function toNonNegativeInteger(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
  }
  function hasOwnKey(object, key) {
    return object != null && Object.hasOwn(object, key);
  }
  function getOwnKey(object, key) {
    return hasOwnKey(object, key) ? object[key] : void 0;
  }
  function setOwnKey(object, key, value) {
    if (key === "__proto__") {
      Object.defineProperty(object, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true
      });
    } else {
      object[key] = value;
    }
    return value;
  }
  function firstDefined(source, keys) {
    for (const key of keys) {
      if (source?.[key] != null) return source[key];
    }
    return 0;
  }
  function normalizeUsage(raw) {
    const usage = raw && typeof raw === "object" ? raw : {};
    return {
      inputTokens: toNonNegativeInteger(firstDefined(usage, [
        "inputOther",
        "input_other",
        "input_tokens",
        "prompt_tokens",
        "inputTokens"
      ])),
      outputTokens: toNonNegativeInteger(firstDefined(usage, [
        "output",
        "output_tokens",
        "completion_tokens",
        "outputTokens"
      ])),
      cacheReadTokens: toNonNegativeInteger(firstDefined(usage, [
        "inputCacheRead",
        "input_cache_read",
        "cache_read_input_tokens",
        "cache_read_tokens",
        "cacheReadTokens"
      ])),
      cacheCreationTokens: toNonNegativeInteger(firstDefined(usage, [
        "inputCacheCreation",
        "input_cache_creation",
        "cache_creation_input_tokens",
        "cache_creation_tokens",
        "cacheCreationTokens"
      ]))
    };
  }
  function totalInputTokens(usage) {
    return toNonNegativeInteger(usage?.inputTokens) + toNonNegativeInteger(usage?.cacheReadTokens) + toNonNegativeInteger(usage?.cacheCreationTokens);
  }
  function emptyUsageBucket() {
    return { input: 0, output: 0, cacheRead: 0 };
  }
  function addUsageToBucket(bucket, usage) {
    const normalized = normalizeUsage(usage);
    const input = totalInputTokens(normalized);
    bucket.input += input;
    bucket.output += normalized.outputTokens;
    bucket.cacheRead += normalized.cacheReadTokens;
    return input;
  }
  function cacheReadPercentage(usage) {
    const total = totalInputTokens(usage);
    return total > 0 ? usage.cacheReadTokens / total * 100 : null;
  }
  function modelKeyOf(model, modelAlias = "") {
    const name = typeof model === "string" ? model.trim() : "";
    if (name && name !== SECONDARY_MODEL_PLACEHOLDER) return name;
    const alias = typeof modelAlias === "string" ? modelAlias.trim() : "";
    return alias || name;
  }
  function formatPercentage(value, decimals = 1) {
    if (value == null || value === "") return null;
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    const places = Math.max(0, Math.min(6, Math.floor(Number(decimals) || 0)));
    const factor = 10 ** places;
    const clamped = Math.max(0, Math.min(100, number));
    const truncated = Math.floor(clamped * factor + 1e-6) / factor;
    return truncated.toFixed(places);
  }
  function usageDayKey(date = /* @__PURE__ */ new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    const year = String(d.getFullYear()).padStart(4, "0");
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  function usageHourKey(date = /* @__PURE__ */ new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    return `${usageDayKey(d)}T${String(d.getHours()).padStart(2, "0")}`;
  }
  function sumUsageBetween(daily, startKey, endKey) {
    const total = { input: 0, output: 0, cacheRead: 0 };
    for (const [key, bucket] of Object.entries(daily || {})) {
      if (startKey && key < startKey) continue;
      if (endKey && key > endKey) continue;
      total.input += toNonNegativeInteger(bucket?.input);
      total.output += toNonNegativeInteger(bucket?.output);
      total.cacheRead += toNonNegativeInteger(bucket?.cacheRead);
    }
    total.totalTokens = total.input + total.output;
    total.cacheHitRate = total.input > 0 ? total.cacheRead / total.input : null;
    return total;
  }
  function makeCivilDate(year, month, day) {
    const date = /* @__PURE__ */ new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month - 1, day);
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
      return null;
    }
    return date;
  }
  function formatCivilDate(date) {
    const year = String(date.getUTCFullYear()).padStart(4, "0");
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date.getUTCDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  function parseDayKey(key) {
    if (typeof key !== "string") return null;
    const match = DAY_KEY_RE.exec(key);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    return makeCivilDate(year, month, day);
  }
  function listDayKeysBetween(startKey, endKey) {
    const start2 = parseDayKey(startKey);
    const end = parseDayKey(endKey);
    if (!start2 || !end || end.getTime() - start2.getTime() >= MAX_DAY_RANGE * MS_PER_DAY) return [];
    const keys = [];
    for (let ms = start2.getTime(); ms <= end.getTime(); ms += MS_PER_DAY) {
      keys.push(formatCivilDate(new Date(ms)));
    }
    return keys;
  }
  function buildHeatmapData(daily, endKey, dayCount = 90) {
    const source = daily && typeof daily === "object" ? daily : {};
    const requested = Number(dayCount);
    const count = Number.isFinite(requested) && requested > 0 ? Math.min(MAX_DAY_RANGE, Math.floor(requested)) : requested === 0 ? 0 : 90;
    const end = parseDayKey(endKey);
    if (!end || count === 0) {
      return { weeks: [], maxTotal: 0, thresholds: [0, 0, 0, 0] };
    }
    const endMs = end.getTime();
    const cells = [];
    let maxTotal = 0;
    for (let i = count - 1; i >= 0; i -= 1) {
      const date = new Date(endMs - i * MS_PER_DAY);
      const key = formatCivilDate(date);
      const bucket = getOwnKey(source, key);
      const total = toNonNegativeInteger(bucket?.input) + toNonNegativeInteger(bucket?.output);
      if (total > maxTotal) maxTotal = total;
      cells.push({ key, total, weekIndex: (date.getUTCDay() + 6) % 7 });
    }
    const thresholds = maxTotal > 0 ? [0.2, 0.4, 0.6, 0.8].map((fraction) => maxTotal * fraction) : [0, 0, 0, 0];
    const levelOf = (total) => {
      if (total <= 0 || maxTotal <= 0) return 0;
      if (total <= thresholds[0]) return 1;
      if (total <= thresholds[1]) return 2;
      if (total <= thresholds[2]) return 3;
      return 4;
    };
    const weeks = [];
    for (const cell of cells) {
      if (weeks.length === 0 || cell.weekIndex === 0) weeks.push([]);
      weeks[weeks.length - 1].push({ key: cell.key, total: cell.total, level: levelOf(cell.total) });
    }
    return { weeks, maxTotal, thresholds };
  }
  function formatTokenCount(value) {
    const number = toNonNegativeInteger(value);
    if (number >= 1e6) return `${(number / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
    if (number >= 1e3) return `${(number / 1e3).toFixed(1).replace(/\.0$/, "")}k`;
    return String(number);
  }
  function decodeSpeed(outputTokens, durationMs) {
    const output = toNonNegativeInteger(outputTokens);
    const duration = Number(durationMs);
    if (!Number.isFinite(duration) || duration < MIN_SPEED_DURATION_MS || output === 0) return null;
    return Math.round(output / (duration / 1e3));
  }
  function aggregateSpeed(samples, maxSamples = 10, minDurationMs = MIN_SPEED_DURATION_MS) {
    let totalOut = 0;
    let totalMs = 0;
    let counted = 0;
    for (let i = samples.length - 1; i >= 0 && counted < maxSamples; i -= 1) {
      const sample = samples[i];
      const ms = Number(sample?.outMs);
      const output = Number(sample?.output);
      if (Number.isFinite(ms) && ms >= minDurationMs && Number.isFinite(output) && output > 0) {
        totalOut += output;
        totalMs += ms;
        counted += 1;
      }
    }
    return totalMs > 0 ? Math.round(totalOut / (totalMs / 1e3)) : 0;
  }
  function boosterBalanceYuan(wallet) {
    if (!wallet || typeof wallet !== "object") return null;
    if (wallet.balanceCents !== null && wallet.balanceCents !== void 0 && wallet.balanceCents !== "" && Number.isFinite(Number(wallet.balanceCents))) {
      return Math.max(0, Number(wallet.balanceCents) / 100);
    }
    const status = String(wallet?.status || "").toUpperCase();
    if (status !== "STATUS_ACTIVE" && status !== "STATUS_ENABLED") return 0;
    const rawLeft = wallet?.balance?.amountLeft;
    if (rawLeft === null || rawLeft === void 0 || rawLeft === "") return null;
    const amountLeft = Number(rawLeft);
    return Number.isFinite(amountLeft) ? Math.max(0, amountLeft / 1e8) : null;
  }
  function statusAppearance(status) {
    if (status === "offline" || status === "unauthorized") return "off";
    if (status === "ratelimit") return "warn";
    if (status === "subagent") return "sub";
    if (status === "idle") return "idle";
    return "work";
  }
  function resolveHeaderDataLink(stat, dataLink) {
    const link = DATA_LINKS.includes(dataLink) ? dataLink : "subscription";
    if (link === "none") return "none";
    if (link === "deepseek") return "deepseek";
    if ((stat === "dsDaily" || stat === "dsBalance") && link === "subscription") return "deepseek";
    return link;
  }
  function defaultWidgetConfig() {
    return {
      version: 4,
      modules: {
        header: { show: "hidden", span: 2, stat: "balance", dataLink: "subscription" },
        input: { show: "full", span: 1 },
        cache: { show: "full", span: 1 },
        output: { show: "full", span: 1 },
        speed: { show: "full", span: 1 },
        duration: { show: "hidden", span: 1 },
        quota5h: { show: "mini", span: 1, pace: true, resetFormat: "countdown" },
        quotaWeek: { show: "mini", span: 1, pace: true, resetFormat: "countdown" },
        quotaMonth: { show: "mini", span: 2, pace: true, resetFormat: "countdown" },
        usageChart: { show: "full", span: 2, chartRange: "week" },
        pet: { show: "mini", span: 2, stat: "daily", sidebarTidy: true, ballLink: "none", cacheHint: false },
        agents: { show: "hidden", span: 2, hiddenAgents: [] },
        external: { show: "hidden", span: 1, hiddenAccounts: [] }
      },
      orderFull: ["input", "cache", "output", "speed", "usageChart"],
      orderMini: ["pet", "quota5h", "quotaWeek", "quotaMonth"],
      orderHidden: ["header", "duration", "external", "agents"]
    };
  }
  function normalizeWidgetConfig(raw) {
    const defaults = defaultWidgetConfig();
    const source = raw && typeof raw === "object" ? raw : {};
    const rawModules = source.modules && typeof source.modules === "object" ? { ...source.modules } : {};
    const legacy = source.header && typeof source.header === "object" ? source.header : null;
    if (legacy && !rawModules.header) {
      rawModules.header = {
        show: legacy.showInMini === true ? "mini" : legacy.showInMini === false ? "full" : void 0,
        showBalance: legacy.showBalance,
        dataLink: legacy.balanceLink || legacy.dataLink
      };
    }
    if ((!Number.isFinite(Number(source.version)) || Number(source.version) < 3) && rawModules.pet) {
      rawModules.pet = { ...rawModules.pet, span: 2 };
    }
    const preMonthConfig = !Number.isFinite(Number(source.version)) || Number(source.version) < 4;
    const modules = {};
    for (const id of WIDGET_MODULE_IDS) {
      if (id === "quotaMonth" && preMonthConfig) {
        modules[id] = { ...defaults.modules.quotaMonth };
        continue;
      }
      const fallback = defaults.modules[id];
      const entry = rawModules[id] && typeof rawModules[id] === "object" ? rawModules[id] : {};
      const normalized = {
        show: WIDGET_SHOW_STATES.includes(entry.show) ? entry.show : fallback.show,
        span: entry.span === 2 ? 2 : 1
      };
      if (entry.span == null) normalized.span = fallback.span;
      if (id === "header") {
        normalized.span = 2;
        normalized.stat = WIDGET_STAT_KEYS.includes(entry.stat) ? entry.stat : entry.showBalance === false ? "daily" : fallback.stat;
        normalized.dataLink = DATA_LINKS.includes(entry.dataLink) ? entry.dataLink : DATA_LINKS.includes(entry.balanceLink) ? entry.balanceLink : fallback.dataLink;
      }
      if (id === "usageChart") {
        normalized.chartRange = CHART_RANGES.includes(entry.chartRange) ? entry.chartRange : fallback.chartRange;
      }
      if (id === "pet") {
        normalized.stat = WIDGET_STAT_KEYS.includes(entry.stat) ? entry.stat : fallback.stat;
        normalized.sidebarTidy = typeof entry.sidebarTidy === "boolean" ? entry.sidebarTidy : fallback.sidebarTidy;
        normalized.ballLink = BALL_LINKS.includes(entry.ballLink) ? entry.ballLink : fallback.ballLink;
        normalized.cacheHint = typeof entry.cacheHint === "boolean" ? entry.cacheHint : fallback.cacheHint;
      }
      if (id.startsWith("quota")) {
        normalized.pace = typeof entry.pace === "boolean" ? entry.pace : fallback.pace;
        normalized.resetFormat = QUOTA_RESET_FORMATS.includes(entry.resetFormat) ? entry.resetFormat : fallback.resetFormat;
      }
      if (id === "agents") {
        normalized.span = 2;
        normalized.hiddenAgents = Array.isArray(entry.hiddenAgents) ? entry.hiddenAgents.filter((v) => typeof v === "string") : [];
      }
      if (id === "external") {
        normalized.hiddenAccounts = Array.isArray(entry.hiddenAccounts) ? entry.hiddenAccounts.filter((v) => typeof v === "string") : [];
        if (entry.stat === "dsDaily") normalized.stat = "dsDaily";
      }
      modules[id] = normalized;
    }
    const reconcile = (order, region, regionDefaults) => {
      const wanted = WIDGET_MODULE_IDS.filter((id) => modules[id].show === region);
      const stored = Array.isArray(order) ? [...new Set(order.filter((id) => wanted.includes(id)))] : [];
      for (const id of [...regionDefaults, ...WIDGET_MODULE_IDS]) {
        if (wanted.includes(id) && !stored.includes(id)) stored.push(id);
      }
      return stored;
    };
    const orderMini = reconcile(source.orderMini, "mini", defaults.orderMini).filter((id) => !preMonthConfig || id !== "quotaMonth");
    if (preMonthConfig) orderMini.push("quotaMonth");
    return {
      version: Math.max(4, Math.floor(Number(source.version) || 4)),
      modules,
      orderFull: reconcile(source.orderFull, "full", defaults.orderFull),
      orderMini,
      orderHidden: reconcile(source.orderHidden, "hidden", defaults.orderHidden)
    };
  }
  function quotaPercentage(detail) {
    const limit = Number(detail?.limit);
    if (!Number.isFinite(limit) || limit <= 0) return null;
    const explicitUsed = Number(detail?.used);
    const used = Number.isFinite(explicitUsed) && explicitUsed >= 0 ? explicitUsed : Math.max(0, limit - (Number(detail?.remaining) || 0));
    return used / limit * 100;
  }
  function isWashedTodayOnlyLayout(raw) {
    if (!raw || typeof raw !== "object") return false;
    const mods = raw.modules && typeof raw.modules === "object" ? raw.modules : {};
    const orderFull = Array.isArray(raw.orderFull) ? raw.orderFull : [];
    const coreHidden = ["input", "cache", "output", "speed", "usageChart", "agents"].every((id) => mods[id]?.show === "hidden");
    const fullOnlyPet = orderFull.length === 1 && orderFull[0] === "pet";
    return coreHidden && fullOnlyPet && mods.pet?.show === "full";
  }
  function buildDesktopLayoutRestoreV7(prevModules) {
    const source = prevModules && typeof prevModules === "object" ? prevModules : {};
    const modules = {};
    for (const id of WIDGET_MODULE_IDS) {
      const prev = source[id] && typeof source[id] === "object" ? source[id] : {};
      modules[id] = { ...prev };
    }
    Object.assign(modules.header, { show: "full", span: 2, stat: "dsDaily" });
    Object.assign(modules.usageChart, { show: "full", span: 2, chartRange: "today" });
    Object.assign(modules.quota5h, { show: "full", span: 2 });
    Object.assign(modules.quotaMonth, { show: "full", span: 2 });
    Object.assign(modules.speed, { show: "full", span: 2 });
    Object.assign(modules.duration, { show: "full", span: 1 });
    Object.assign(modules.external, { show: "full", span: 1 });
    Object.assign(modules.agents, { show: "full", span: 2 });
    Object.assign(modules.pet, {
      show: "full",
      span: 2,
      stat: "speed",
      cacheHint: typeof modules.pet.cacheHint === "boolean" ? modules.pet.cacheHint : true,
      sidebarTidy: false
    });
    for (const id of DESKTOP_RESTORE_ORDER_HIDDEN) {
      modules[id] = { ...modules[id], show: "hidden" };
    }
    return {
      ...normalizeWidgetConfig({
        version: LAYOUT_CONFIG_VERSION,
        modules,
        orderFull: [...DESKTOP_RESTORE_ORDER_FULL],
        orderMini: [],
        orderHidden: [...DESKTOP_RESTORE_ORDER_HIDDEN]
      }),
      version: LAYOUT_CONFIG_VERSION
    };
  }
  function applyDesktopDsSlotSwap(cfg) {
    const norm = normalizeWidgetConfig(cfg);
    const modules = { ...norm.modules };
    if (norm.modules.header?.stat === "dsDaily") {
      modules.header = { ...norm.modules.header, stat: "dsBalance" };
      modules.external = { ...norm.modules.external, stat: "dsDaily" };
    }
    return { ...normalizeWidgetConfig({ ...norm, modules }), version: LAYOUT_CONFIG_VERSION };
  }
  function defaultDesktopPanelWidgetConfig() {
    const cfg = applyDesktopDsSlotSwap(buildDesktopLayoutRestoreV7(null));
    return { ...cfg, modules: { ...cfg.modules, pet: { ...cfg.modules.pet, stat: defaultWidgetConfig().modules.pet.stat } } };
  }
  function migrateDesktopLayoutRestoreConfig(raw) {
    const ver = Number(raw?.version) || 0;
    if (ver >= LAYOUT_CONFIG_VERSION) return { ...normalizeWidgetConfig(raw), version: LAYOUT_CONFIG_VERSION };
    if (ver === 7) {
      const norm = normalizeWidgetConfig(raw);
      const orderFull = Array.isArray(norm.orderFull) ? norm.orderFull : [];
      const i5 = orderFull.indexOf("quota5h");
      const iM = orderFull.indexOf("quotaMonth");
      const adjacent = i5 >= 0 && iM >= 0 && Math.abs(i5 - iM) === 1;
      const bothHalfVisible = norm.modules.quota5h?.show !== "hidden" && norm.modules.quotaMonth?.show !== "hidden" && norm.modules.quota5h?.span === 1 && norm.modules.quotaMonth?.span === 1;
      const modules = { ...norm.modules };
      if (adjacent && bothHalfVisible) {
        modules.quota5h = { ...modules.quota5h, span: 2 };
        modules.quotaMonth = { ...modules.quotaMonth, span: 2 };
      }
      return applyDesktopDsSlotSwap({ ...norm, modules });
    }
    if (ver < 7 && isWashedTodayOnlyLayout(raw)) {
      return applyDesktopDsSlotSwap(buildDesktopLayoutRestoreV7(raw.modules));
    }
    return applyDesktopDsSlotSwap({ ...normalizeWidgetConfig(raw), version: LAYOUT_CONFIG_VERSION });
  }
  var MIN_SPEED_DURATION_MS, SECONDARY_MODEL_PLACEHOLDER, MAX_DAY_RANGE, DAY_KEY_RE, MS_PER_DAY, QUOTA_STALE_MS, WIDGET_MODULE_IDS, WIDGET_SHOW_STATES, CHART_RANGES, WIDGET_STAT_KEYS, BALL_LINKS, DATA_LINKS, QUOTA_RESET_FORMATS, BILLING_ANCHOR_STORAGE_KEY, DESKTOP_RESTORE_ORDER_FULL, DESKTOP_RESTORE_ORDER_HIDDEN, LAYOUT_CONFIG_VERSION;
  var init_metrics = __esm({
    "src/metrics.js"() {
      "use strict";
      init_billing_cycle();
      MIN_SPEED_DURATION_MS = 100;
      SECONDARY_MODEL_PLACEHOLDER = "__secondary__";
      MAX_DAY_RANGE = 366;
      DAY_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
      MS_PER_DAY = 864e5;
      QUOTA_STALE_MS = 5 * 6e4;
      WIDGET_MODULE_IDS = [
        "header",
        "input",
        "cache",
        "output",
        "speed",
        "duration",
        "quota5h",
        "quotaWeek",
        "quotaMonth",
        "usageChart",
        "pet",
        "agents",
        "external"
      ];
      WIDGET_SHOW_STATES = ["full", "mini", "hidden"];
      CHART_RANGES = ["today", "day", "week", "month", "cycle"];
      WIDGET_STAT_KEYS = ["daily", "dsDaily", "dsBalance", "input", "output", "cache", "speed", "balance"];
      BALL_LINKS = ["none", "console", "subscription", "deepseek"];
      DATA_LINKS = ["none", "console", "subscription", "deepseek"];
      QUOTA_RESET_FORMATS = ["countdown", "absolute"];
      BILLING_ANCHOR_STORAGE_KEY = "kimiBillingAnchorDay";
      DESKTOP_RESTORE_ORDER_FULL = [
        "header",
        "usageChart",
        "quota5h",
        "quotaMonth",
        "speed",
        "duration",
        "external",
        "agents",
        "pet"
      ];
      DESKTOP_RESTORE_ORDER_HIDDEN = ["quotaWeek", "input", "cache", "output"];
      LAYOUT_CONFIG_VERSION = 9;
    }
  });

  // src/transcript.js
  function serverProtocolVersion(message) {
    const version = Number(message?.payload?.protocol_version);
    return Number.isFinite(version) ? version : 1;
  }
  function stepEventKey(payload, agentId = "main") {
    const id = payload.stepId || payload.uuid || "";
    return id ? `${agentId}:${id}` : "";
  }
  function stepPayload(step) {
    return {
      usage: step.usage,
      model: step.model,
      modelAlias: step.modelAlias,
      stepId: step.stepId,
      turnId: step.turnId,
      ordinal: step.ordinal,
      state: step.state,
      finishReason: step.finishReason,
      llmTiming: step.llmTiming
    };
  }
  function event(message, agentId, type, payload) {
    return {
      type,
      session_id: message.session_id,
      agent_id: agentId,
      timestamp: message.timestamp ?? message.event_created_at,
      payload,
      kcmTranscript: true
    };
  }
  function stepEvent(message, agentId, step) {
    if (!step || typeof step !== "object") return null;
    if (step.state === "running") return event(message, agentId, "turn.step.started", stepPayload(step));
    if (!TERMINAL_STEP_STATES.has(step.state) || !step.usage) return null;
    return event(message, agentId, "turn.step.completed", stepPayload(step));
  }
  function turnEvent(message, agentId, turn) {
    if (!turn || typeof turn !== "object") return null;
    if (turn.state === "running") return event(message, agentId, "turn.started", { turnId: turn.turnId });
    if (!TERMINAL_TURN_STATES.has(turn.state)) return null;
    return event(message, agentId, "turn.ended", {
      turnId: turn.turnId,
      state: turn.state,
      durationMs: turn.durationMs
    });
  }
  function resetEvents(message, payload) {
    const agentId = payload.agent_id || "main";
    const events = [];
    for (const item of payload.snapshot?.items || []) {
      const steps = item.kind === "turn" ? item.steps || [] : item.kind === "step" ? [item] : [];
      for (const step of steps) {
        const converted = stepEvent(message, agentId, step);
        if (converted?.type === "turn.step.completed") events.push(converted);
      }
    }
    return events;
  }
  function transcriptEvents(message) {
    const payload = message?.payload;
    if (!payload || typeof payload !== "object") return [];
    if (message.type === "transcript.reset") return resetEvents(message, payload);
    if (message.type !== "transcript.ops") return [];
    const agentId = payload.agent_id || "main";
    const events = [];
    for (const op of payload.ops || []) {
      let converted = null;
      if (op.op === "step.upsert") converted = stepEvent(message, agentId, op.step);
      else if (op.op === "turn.upsert") converted = turnEvent(message, agentId, op.turn);
      if (converted) events.push(converted);
    }
    return events;
  }
  function rememberBounded(map, key, value) {
    map.delete(key);
    map.set(key, value);
    if (map.size > PROTOCOL3_CACHE_LIMIT) map.delete(map.keys().next().value);
  }
  function protocol3StepKey(agentId, turnId, stepIndex) {
    return `${agentId}\0${turnId}\0${stepIndex}`;
  }
  function protocol3Timing(timing, step, hints) {
    let streamDuration = timing?.stream_ms;
    if (streamDuration == null && Number.isFinite(hints?.firstContentAt)) {
      const streamEnd = hints.firstToolAt ?? Date.parse(step?.ended_at || "");
      const duration = streamEnd - hints.firstContentAt;
      if (Number.isFinite(duration) && duration >= 0) streamDuration = duration;
    }
    if (!timing && streamDuration == null) return void 0;
    return {
      llmFirstTokenLatencyMs: timing?.first_token_ms ?? timing?.server_first_token_ms,
      llmStreamDurationMs: streamDuration,
      llmServerDecodeMs: timing?.server_decode_ms
    };
  }
  function createProtocol3Transcript() {
    const modelsByAgent = /* @__PURE__ */ new Map();
    const timingByStep = /* @__PURE__ */ new Map();
    const timingHintsByStep = /* @__PURE__ */ new Map();
    const itemTypes = /* @__PURE__ */ new Map();
    const agentIds = /* @__PURE__ */ new Set(["main"]);
    function noteAgent(agentId) {
      if (typeof agentId === "string" && agentId) agentIds.add(agentId);
    }
    function noteTask(task) {
      noteAgent(task?.child_agent_id);
    }
    function noteItem(message, turnId, item) {
      if (!item || typeof item !== "object") return;
      const agentId = message.agent_id || "main";
      if (item.item_id) {
        rememberBounded(itemTypes, protocol3StepKey(agentId, turnId, item.item_id), item.type);
      }
      if (item.step_index != null) {
        const stepKey = protocol3StepKey(agentId, turnId, item.step_index);
        if (item.debug?.timing) rememberBounded(timingByStep, stepKey, item.debug.timing);
        const hints = timingHintsByStep.get(stepKey) || {};
        if (item.type === "reasoning" || item.type === "assistant_message") {
          const contentAt = Date.parse(item.created_at || item.started_at || "");
          if (Number.isFinite(contentAt)) {
            hints.firstContentAt = Math.min(hints.firstContentAt ?? Infinity, contentAt);
          }
        }
        if (item.type === "tool_call") {
          const toolAt = Date.parse(item.started_at || item.created_at || "");
          if (Number.isFinite(toolAt)) hints.firstToolAt = Math.min(hints.firstToolAt ?? Infinity, toolAt);
        }
        rememberBounded(timingHintsByStep, stepKey, hints);
      }
    }
    function noteTurn(message, turn) {
      for (const item of turn?.items || []) noteItem(message, turn.turn_id, item);
    }
    function protocol3StepEvent(message, turnId, step) {
      if (!step || typeof step !== "object" || !step.usage) return null;
      const agentId = message.agent_id || "main";
      const timing = timingByStep.get(protocol3StepKey(agentId, turnId, step.index));
      return event(message, agentId, "turn.step.completed", {
        usage: step.usage,
        model: modelsByAgent.get(agentId),
        stepId: `${turnId}.${step.index}`,
        turnId,
        ordinal: step.index,
        state: step.outcome,
        finishReason: step.finish_reason,
        llmTiming: protocol3Timing(
          timing,
          step,
          timingHintsByStep.get(protocol3StepKey(agentId, turnId, step.index))
        )
      });
    }
    function protocol3TurnEvent(message, turn) {
      if (!turn || typeof turn !== "object") return null;
      const agentId = message.agent_id || "main";
      if (turn.status === "running") {
        return event(message, agentId, "turn.started", { turnId: turn.turn_id });
      }
      if (turn.status !== "ended") return null;
      return event(message, agentId, "turn.ended", {
        turnId: turn.turn_id,
        state: turn.outcome,
        durationMs: turn.duration_ms
      });
    }
    function protocol3TurnEvents(message, turn, includeSteps) {
      if (!turn || typeof turn !== "object") return [];
      noteTurn(message, turn);
      const events2 = [];
      if (includeSteps) {
        for (const step of turn?.steps || []) {
          const converted = protocol3StepEvent(message, turn.turn_id, step);
          if (converted) events2.push(converted);
        }
      }
      if (turn?.status === "ended") {
        const converted = protocol3TurnEvent(message, turn);
        if (converted) events2.push(converted);
      }
      return events2;
    }
    function pruneTurn(agentId, turnId) {
      const prefix = `${agentId}\0${turnId}\0`;
      for (const key of timingByStep.keys()) {
        if (key.startsWith(prefix)) timingByStep.delete(key);
      }
      for (const key of itemTypes.keys()) {
        if (key.startsWith(prefix)) itemTypes.delete(key);
      }
      for (const key of timingHintsByStep.keys()) {
        if (key.startsWith(prefix)) timingHintsByStep.delete(key);
      }
    }
    function events(message) {
      if (!message || typeof message !== "object") return [];
      const agentId = message.agent_id || "main";
      if (message.type === "agent") {
        if (typeof message.model === "string" && message.model) {
          rememberBounded(modelsByAgent, agentId, message.model);
        }
        const agentPayload = {
          status: message.status,
          model: message.model
        };
        if (typeof message.compacting === "boolean") agentPayload.compacting = message.compacting;
        if (Object.hasOwn(message, "pending_compaction") || Object.hasOwn(message, "pendingCompaction")) {
          agentPayload.pending_compaction = message.pending_compaction ?? message.pendingCompaction ?? null;
        }
        return [event(message, agentId, "agent.status.updated", agentPayload)];
      }
      if (message.type === "task.list") {
        for (const task of message.tasks || []) noteTask(task);
        return [];
      }
      if (message.type === "task") {
        noteTask(message);
        const childId = message.child_agent_id;
        if (!childId) return [];
        const type = message.status === "running" ? "subagent.started" : message.outcome === "completed" ? "subagent.completed" : "subagent.failed";
        return [event(message, agentId, type, { subagentId: childId })];
      }
      if (message.type === "turns") {
        return (message.turns || []).flatMap((turn) => protocol3TurnEvents(message, turn, true));
      }
      if (message.type === "turn.updated") {
        const converted = protocol3StepEvent(message, message.turn_id, message.step);
        return converted ? [converted] : [];
      }
      if (message.type === "turn.started") {
        noteTurn(message, message.turn);
        const converted = protocol3TurnEvent(message, message.turn);
        return converted ? [converted] : [];
      }
      if (message.type === "turn.ended") {
        return protocol3TurnEvents(message, message.turn, true);
      }
      if (message.type === "item.started" || message.type === "item.ended") {
        noteItem(message, message.turn_id, message.item);
        if (message.item?.type !== "tool_call") return [];
        return [event(
          message,
          agentId,
          message.type === "item.started" ? "tool.call.started" : "tool.result",
          {}
        )];
      }
      if (message.type === "item.delta") {
        const itemType = itemTypes.get(protocol3StepKey(agentId, message.turn_id, message.item_id));
        if (itemType === "reasoning") return [event(message, agentId, "thinking.delta", {})];
        if (itemType === "assistant_message") return [event(message, agentId, "assistant.delta", {})];
        return [];
      }
      if (message.type === "turns.removed") {
        for (const turnId of message.turn_ids || []) pruneTurn(agentId, turnId);
        return [];
      }
      if (message.type === "session_event" && message.payload && typeof message.payload === "object") {
        return [{
          ...message.payload,
          session_id: message.session_id,
          timestamp: message.timestamp,
          kcmTranscript: true
        }];
      }
      return [];
    }
    return { events, subscribedAgentIds: () => [...agentIds] };
  }
  var TERMINAL_STEP_STATES, TERMINAL_TURN_STATES, PROTOCOL3_CACHE_LIMIT;
  var init_transcript = __esm({
    "src/transcript.js"() {
      TERMINAL_STEP_STATES = /* @__PURE__ */ new Set(["completed", "failed", "aborted", "interrupted"]);
      TERMINAL_TURN_STATES = /* @__PURE__ */ new Set(["completed", "failed", "aborted", "interrupted"]);
      PROTOCOL3_CACHE_LIMIT = 500;
    }
  });

  // src/quota-plans.js
  function parseRatioEntry(raw) {
    const rawRatio = raw?.usedRatio ?? raw?.used_ratio;
    if (rawRatio == null || rawRatio === "") return null;
    const usedRatio = Number(rawRatio);
    if (!Number.isFinite(usedRatio) || usedRatio < 0) return null;
    const resetAt = raw?.resetAt ?? raw?.reset_time;
    return {
      usedRatio,
      resetAt: typeof resetAt === "string" ? resetAt : null
    };
  }
  function monthlyTotalQuota(usages) {
    return parseRatioEntry(usages?.monthTotal ?? usages?.limit_month_total);
  }
  function weeklyQuota(usages) {
    for (const raw of [usages?.limit7d, usages?.limit_7d, usages?.limitWeek, usages?.week]) {
      const entry = parseRatioEntry(raw);
      if (entry) return entry;
    }
    const legacy = usages?.usage;
    const percentage = quotaPercentage(legacy);
    if (percentage == null) return null;
    return {
      usedRatio: percentage / 100,
      resetAt: typeof legacy?.resetTime === "string" ? legacy.resetTime : null
    };
  }
  var init_quota_plans = __esm({
    "src/quota-plans.js"() {
      init_metrics();
    }
  });

  // src/content/utils.js
  function isUserGesture(event2) {
    return event2?.isTrusted === true;
  }
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[ch]);
  }
  function fmtDuration(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return "--";
    if (ms < 1e3) return `${Math.round(ms)}ms`;
    if (ms < 6e4) return `${(ms / 1e3).toFixed(1)}s`;
    return `${(ms / 6e4).toFixed(1)}m`;
  }
  function progressClass(percentage) {
    if (percentage >= 80) return "ksb-high";
    if (percentage >= 50) return "ksb-mid";
    return "ksb-low";
  }
  function openDataLink(link) {
    if (link === "console") window.open(CONSOLE_URL, "_blank");
    else if (link === "subscription") window.open(SUBSCRIPTION_URL, "_blank");
    else if (link === "deepseek") window.open(DEEPSEEK_BALANCE_URL, "_blank");
  }
  function parseResetTime(value) {
    const time = Date.parse(value || "");
    return Number.isFinite(time) ? time : null;
  }
  var STATUS_TEXT, PET_ANSWER_STATUSES, CONSOLE_URL, SUBSCRIPTION_URL, DEEPSEEK_BALANCE_URL;
  var init_utils = __esm({
    "src/content/utils.js"() {
      STATUS_TEXT = {
        idle: "\u7A7A\u95F2",
        thinking: "\u601D\u8003\u4E2D",
        executing: "\u8C03\u7528\u4E2D",
        replying: "\u56DE\u590D\u4E2D",
        offline: "\u672A\u8FDE\u63A5",
        unauthorized: "\u672A\u6388\u6743",
        ratelimit: "\u9650\u6D41\u4E2D",
        subagent: "\u5B50\u4EE3\u7406"
      };
      PET_ANSWER_STATUSES = ["thinking", "executing", "replying", "subagent", "ratelimit"];
      CONSOLE_URL = "https://www.kimi.com/code/console";
      SUBSCRIPTION_URL = "https://www.kimi.com/membership/subscription?tab=quota";
      DEEPSEEK_BALANCE_URL = "https://platform.deepseek.com/top_up";
    }
  });

  // src/i18n.js
  function getLocale() {
    return currentLocale;
  }
  function normalizeLocaleTag(value) {
    const tag = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (tag === "zh" || tag.startsWith("zh-")) return "zh";
    if (tag === "en" || tag.startsWith("en-")) return "en";
    return "";
  }
  function syncLocaleFromPage() {
    let raw = "";
    try {
      raw = globalThis.localStorage?.getItem(PAGE_LOCALE_KEY) || "";
    } catch (error) {
      raw = "";
    }
    let next = normalizeLocaleTag(raw);
    if (!next) {
      next = globalThis.navigator?.language?.toLowerCase().startsWith("zh") ? "zh" : "en";
    }
    const changed = next !== currentLocale;
    currentLocale = next;
    if (changed) {
      try {
        if (typeof chrome !== "undefined" && chrome?.storage?.local) {
          chrome.storage.local.set({ [LOCALE_MIRROR_STORAGE_KEY]: next }).catch(() => {
          });
        }
      } catch (error) {
      }
    }
    return changed;
  }
  function t(text, vars) {
    let zh = text;
    if (text.startsWith("[")) {
      const close = text.indexOf("]");
      if (close > 1) zh = text.slice(close + 1);
    }
    let out = currentLocale === "en" ? EN[text] ?? zh : zh;
    if (vars) {
      for (const [key, value] of Object.entries(vars)) {
        out = out.replaceAll(`{${key}}`, String(value));
      }
    }
    return out;
  }
  function statusText(status) {
    return t(STATUS_TEXT[status] || status);
  }
  var PAGE_LOCALE_KEY, LOCALE_MIRROR_STORAGE_KEY, currentLocale, EN;
  var init_i18n = __esm({
    "src/i18n.js"() {
      init_utils();
      PAGE_LOCALE_KEY = "kimi-locale";
      LOCALE_MIRROR_STORAGE_KEY = "kimi-statusbar.locale";
      currentLocale = "zh";
      EN = {
        "\u4ECA\u65E5\u6982\u89C8": "Today",
        "\u8BE6\u60C5": "Details",
        "\u4ECA\u65E5 Token": "Today tokens",
        "\u542B\u7F13\u5B58\u91CD\u8BFB": "incl. cache reads",
        "DeepSeek \u4ECA\u65E5": "DeepSeek today",
        "DS \u4ECA\u65E5": "DS today",
        "DS \u4F59\u989D": "DS balance",
        "DeepSeek \u4F59\u989D": "DeepSeek balance",
        "\u989D\u5EA6\u884C\u663E\u793A\u540D": "Quota row labels",
        "\u6539 5h / \u672C\u6708 \u989D\u5EA6\u884C\u663E\u793A\u7684\u77ED\u540D\uFF08\u4EC5\u672C\u673A\u9762\u677F\u663E\u793A\uFF0C\u4E0D\u6539\u5BA2\u6237\u7AEF\u6E20\u9053\u914D\u7F6E\uFF09\uFF1B\u7559\u7A7A\u6062\u590D\u9ED8\u8BA4\u540D\u3002": "Custom short labels for 5h / monthly quota rows (local panel display only; client provider config unchanged). Leave empty to use default.",
        "\u9ED8\u8BA4\u540D": "Default",
        "\u6062\u590D": "Reset",
        "\u6253\u5F00\u6A21\u578B\u4E0E\u7528\u91CF\u770B\u677F": "Open Usage Dashboard",
        // 状态
        "\u7A7A\u95F2": "Idle",
        "\u601D\u8003\u4E2D": "Thinking",
        "\u8C03\u7528\u4E2D": "Executing",
        "\u56DE\u590D\u4E2D": "Replying",
        "\u672A\u8FDE\u63A5": "Offline",
        "\u672A\u6388\u6743": "Unauthorized",
        "\u9650\u6D41\u4E2D": "Rate limited",
        "\u5B50\u4EE3\u7406": "Subagent",
        // 模块名
        "\u6807\u9898\u884C": "Header",
        "\u8F93\u5165": "Input",
        "\u7F13\u5B58\u547D\u4E2D": "Cache hit",
        "\u8F93\u51FA": "Output",
        "\u901F\u5EA6": "Speed",
        "\u7B49\u5F85\u6709\u6548\u8017\u65F6\u6837\u672C": "Waiting for valid timing samples",
        "\u5F53\u524D\u4F1A\u8BDD\u6682\u65E0\u53EF\u7528\u4E8E\u8BA1\u7B97\u901F\u5EA6\u7684\u8017\u65F6\u6837\u672C": "No timing samples available for speed calculation in this session",
        "\u6700\u8FD1\u6709\u6548\u6B65\u9AA4\u7684\u52A0\u6743\u8F93\u51FA\u901F\u5EA6": "Weighted output speed of recent valid steps",
        "\u4E0A\u8F6E\u8017\u65F6": "Last turn",
        "5h \u989D\u5EA6": "5h quota",
        "\u672C\u5468\u989D\u5EA6": "Weekly quota",
        "\u672C\u6708\u989D\u5EA6": "Monthly quota",
        "\u6D88\u8017\u91CF": "Usage",
        "\u5BA0\u7269": "Pet",
        "\u5916\u90E8\u8D26\u6237": "External accounts",
        "\u521A\u521A": "just now",
        "{count} \u5206\u949F\u524D": "{count} min ago",
        "{count} \u5C0F\u65F6\u524D": "{count} h ago",
        "{count} \u5929\u524D": "{count} d ago",
        "\u4E0D\u652F\u6301\u4F59\u989D\u67E5\u8BE2": "balance N/A",
        "\u5728\u5BA2\u6237\u7AEF\u91CC\u6DFB\u52A0\u4F9B\u5E94\u5546\u540E\u81EA\u52A8\u663E\u793A\u4F59\u989D": "Add a provider in the client to show its balance",
        "\u5DF2\u914D\u7F6E {count} \u4E2A\u4F9B\u5E94\u5546\uFF0C\u6682\u4E0D\u652F\u6301\u4F59\u989D\u67E5\u8BE2\uFF08\u89C1\u672C\u6A21\u5757\u8BBE\u7F6E\uFF09": "{count} provider(s) configured \u2014 balance query not supported yet (see this module settings)",
        // 模块内容
        "\u4E0A\u8F6E": "Last",
        "\u672C\u5468": "Week",
        "\u672C\u6708": "Month",
        "\u4F59\u989D --": "Balance --",
        "\u4F59\u989D": "Balance",
        "\u52A0\u6CB9\u5305\u4F59\u989D": "Booster balance",
        "\u624B\u52A8\u5237\u65B0": "manual refresh",
        "\u4EE3\u7406": "Agents",
        "\u547D\u4E2D": "Hit",
        "\u4E3B": "main",
        "\u5B50": "sub",
        "\u4E3B\u4EE3\u7406": "Main agent",
        "\u2026\u7B49 {count} \u4E2A": "\u2026{count} more",
        "24h\u6D88\u8017": "24h usage",
        "\u4ECA\u65E5\u6D88\u8017": "Today's usage",
        "\u4ECA\u65E5": "Today",
        "7d\u6D88\u8017": "7d usage",
        "30d\u6D88\u8017": "30d usage",
        "\u672C\u5468\u6D88\u8017": "This week",
        "\u9700\u8FDE\u63A5": "Connect",
        "\u9700\u8FDE\u63A5 CLI": "CLI required",
        "\u8FDE\u63A5\u672C\u5730 CLI": "Connect local CLI",
        "\u5F00\u542F24h\u30017d\u300130d\u7EDF\u8BA1": "Enable 24h/7d/30d stats",
        // 独立面板状态文案（status-copy.js 的等级 → 句子，长版给锁位/短版给窄位）
        "\u6B63\u5728\u52A0\u8F7D\u6570\u636E\u7EDF\u8BA1\u2026": "Loading usage stats\u2026",
        "\u6682\u65E0\u5386\u53F2\u6570\u636E\uFF0C\u4ECE\u73B0\u5728\u5F00\u59CB\u7EDF\u8BA1": "No history yet \u2014 counting starts now",
        "\u672C\u5730\u670D\u52A1\u8FDE\u63A5\u4E2D\uFF0C\u6B63\u5728\u91CD\u8BD5\u2026": "Connecting to local service\u2026",
        "\u8FDE\u63A5\u672C\u5730\u670D\u52A1\u5931\u8D25\uFF0C\u6B63\u5728\u81EA\u52A8\u91CD\u8BD5": "Cannot reach local service \u2014 retrying",
        "\u6570\u636E\u663E\u793A\u5F02\u5E38\uFF0C\u53EF\u8BA9 Kimi \u5E2E\u5FD9\u81EA\u68C0": "Display error \u2014 ask Kimi to run a self-check",
        "\u7EDF\u8BA1\u4E2D\u2026": "Counting\u2026",
        "\u8FDE\u63A5\u4E2D\u2026": "Connecting\u2026",
        "\u5373\u5C06\u91CD\u7F6E": "Resetting soon",
        "\u5BF9\u8BDD\u7F13\u5B58": "Chat cache",
        "\u5373\u5C06\u8FC7\u671F": "Expiring soon",
        "\u5C06\u8FC7\u671F": "Expiring",
        "\u9884\u4F30\u5269\u4F59": "Est. left",
        "{n} \u5206\u949F": "{n} min",
        "\u7F13\u5B58\u63D0\u9192": "Cache reminder",
        "\u6CA1\u6709\u6253\u5F00\u7684 Kimi Web \u9875\u9762": "No Kimi Web page is open",
        "{days}\u5929{hours}\u5C0F\u65F6\u540E\u91CD\u7F6E": "Resets in {days}d {hours}h",
        "{hours}\u5C0F\u65F6{minutes}\u5206\u949F\u540E\u91CD\u7F6E": "Resets in {hours}h {minutes}m",
        "{totalMin}\u5206\u949F\u540E\u91CD\u7F6E": "Resets in {totalMin}m",
        "\u7B2C{n}\u6B65 \xB7 \u672C\u8F6E\u7ED3\u675F": "Step {n} \xB7 turn ended",
        "\u7B2C{n}\u6B65": "Step {n}",
        "\u5B50\u4EE3\u7406 {index}": "Subagent {index}",
        "\u6388\u6743\u542F\u52A8\u5931\u8D25\uFF1A{msg}": "Authorization failed to start: {msg}",
        "\u989D\u5EA6\u66F4\u65B0\u5931\u8D25\uFF1A{msg}": "Quota update failed: {msg}",
        "\u7F13\u5B58\u547D\u4E2D {pct}": "Cache hit {pct}",
        "\u5468\u65E5": "Sun",
        "\u5468\u4E00": "Mon",
        "\u5468\u4E8C": "Tue",
        "\u5468\u4E09": "Wed",
        "\u5468\u56DB": "Thu",
        "\u5468\u4E94": "Fri",
        "\u5468\u516D": "Sat",
        "\u83B7\u53D6\u5931\u8D25": "Failed",
        "\u5DF2\u542F\u7528": "Enabled",
        "\u5728\u6269\u5C55\u5F39\u7A97\u4E2D\u914D\u7F6E API Key": "Configure API Key in the extension popup",
        "API\u4F59\u989D": "API balance",
        "\u6682\u65E0\u5DF2\u914D\u7F6E\u8D26\u6237": "No accounts configured",
        // 面板交互
        "\u70B9\u51FB\u91CD\u7F6E\u5E76\u91CD\u65B0\u62C9\u53D6\u6570\u636E": "Click to reset and refetch",
        "\u6253\u5F00 Kimi Code \u63A7\u5236\u53F0": "Open Kimi Code console",
        "\u67E5\u770B / \u5145\u503C\u989D\u5EA6": "View / top up quota",
        "DeepSeek \u4F59\u989D\u9875": "DeepSeek balance page",
        "\u6253\u5F00 DeepSeek \u4F59\u989D\u9875": "Open DeepSeek balance page",
        "\u5237\u65B0\u4F59\u989D": "Refresh balance",
        "\u6570\u636E\u65F6\u95F4": "as of",
        "\u5FEB\u7167": "snapshot",
        "\u6A21\u5757\u8BBE\u7F6E": "Module settings",
        "\u9690\u85CF\u533A \xB7 \u62D6\u5230\u4E0B\u65B9\u542F\u7528": "Hidden \xB7 drag below to enable",
        "\u5C55\u5F00\u533A \xB7 \u5C55\u5F00\u65F6\u663E\u793A": "Expanded \xB7 shown when expanded",
        "\u56FA\u5B9A\u533A \xB7 \u59CB\u7EC8\u663E\u793A": "Pinned \xB7 always visible",
        "\u9690\u85CF\u533A\uFF08\u9876\u90E8\uFF09": "Hidden (top)",
        "\u5C55\u5F00\u533A\uFF08\u4E2D\u95F4\uFF09\xB7 \u5C55\u5F00\u65F6\u663E\u793A": "Expanded (middle) \xB7 shown when expanded",
        "\u56FA\u5B9A\u533A\uFF08\u5E95\u90E8\uFF09\xB7 Mini \u4E5F\u4FDD\u7559": "Pinned (bottom) \xB7 kept in Mini mode",
        "Mini \u6A21\u5F0F\uFF1A\u70B9\u51FB\u4E0B\u65B9\u533A\u57DF\u5C55\u5F00": "Mini mode: click the bottom area to expand",
        "Kimi Status \u5DF2\u8FDE\u63A5": "Kimi Status connected",
        "\u7F16\u8F91\u6A21\u5F0F\uFF1A\u62D6\u62FD\u6A21\u5757\u6392\u5E8F\uFF0C\u70B9 \u2261 \u914D\u7F6E\uFF0CEsc \u6216\u70B9\u7A7A\u767D\u5904\u5B8C\u6210": "Edit mode: drag to reorder, \u2261 to configure, Esc or click blank to finish",
        "\u663E\u793A": "Show",
        "\u9690\u85CF": "Hide",
        "\u5145\u503C\u9875": "Top-up page",
        "\u63A7\u5236\u53F0": "Console",
        "\u534A\u5BBD": "Half",
        "\u6574\u5BBD": "Full",
        "\u663E\u793A\u4EE3\u7406": "Show agents",
        "\u663E\u793A\u8D26\u6237": "Show accounts",
        "\u7EDF\u8BA1\u8303\u56F4": "Range",
        "\u5300\u901F\u53C2\u7167\u7EBF": "Pace reference",
        "\u91CD\u7F6E\u65F6\u95F4\u663E\u793A": "Reset time format",
        "\u5012\u8BA1\u65F6": "Countdown",
        "\u5177\u4F53\u65F6\u95F4": "Absolute time",
        "\u53F3\u4FA7\u6570\u636E": "Right-side stat",
        "\u70B9\u51FB\u5C0F\u7403\u8DF3\u8F6C": "Ball click link",
        "\u65E0\u8DF3\u8F6C": "None",
        "\u4FA7\u680F\u6539\u9020\uFF08\u53BB logo \u4E0A\u79FB\uFF09": "Sidebar tidy (hide logo)",
        "\u5F00\u542F": "On",
        "\u5173\u95ED": "Off",
        // 授权与连接提示
        "\u70B9\u51FB\u5B8C\u6210 Kimi \u6388\u6743": "Click to authorize Kimi",
        "\u70B9\u51FB\u6388\u6743 Kimi \u989D\u5EA6\u67E5\u8BE2": "Click to authorize quota query",
        "\u8D26\u6237 {label} \u9700\u91CD\u65B0\u6388\u6743": "Account {label} needs re-authorization",
        "\u70B9\u51FB\u6A2A\u5E45\u91CD\u65B0\u6388\u6743\uFF0C\u5176\u4ED6\u8D26\u6237\u4E0D\u53D7\u5F71\u54CD": "Click the banner to re-authorize; other accounts are unaffected",
        "\u6388\u6743\u540E\u663E\u793A\u989D\u5EA6\u4E0E\u9884\u8B66": "Quota and alerts appear after authorization",
        "\u6B63\u5728\u6253\u5F00 Kimi \u6388\u6743\u9875\u2026": "Opening Kimi authorization\u2026",
        "\u65E0\u6CD5\u5F00\u59CB\u6388\u6743": "Cannot start authorization",
        "\u6388\u6743\u4E2D\uFF0C\u5B8C\u6210\u540E\u81EA\u52A8\u6062\u590D": "Authorizing, resumes automatically",
        "\u8BF7\u5728\u65B0\u6253\u5F00\u7684\u9875\u9762\u5B8C\u6210\u6388\u6743": "Complete authorization in the new page",
        "\u6388\u6743\u542F\u52A8\u5931\u8D25": "Authorization failed to start",
        "WebSocket \u8FDE\u7EED\u91CD\u8FDE\u5931\u8D25\uFF0C\u5DF2\u6682\u505C\u81EA\u52A8\u91CD\u8FDE": "WebSocket reconnect failed repeatedly, auto-reconnect paused",
        "\u7B49\u5F85 server_hello \u8D85\u65F6\uFF0C\u6B63\u5728\u91CD\u8FDE\u2026": "server_hello timeout, reconnecting\u2026",
        // 引导
        "Mini \u6A21\u5F0F": "Mini mode",
        "\u81EA\u5B9A\u4E49\u5E03\u5C40": "Custom layout",
        "\u5B8C\u6210\uFF0C\u8FDB\u5165\u7F16\u8F91\u6A21\u5F0F": "Done \xB7 enter edit mode",
        "<b>\u70B9\u6700\u5E95\u90E8\u8FD9\u4E00\u533A\u57DF</b>\u628A\u9762\u677F\u6536\u6210\u4E00\u884C\uFF0C\u518D\u70B9\u4E00\u6B21\u5C55\u5F00\u3002\u54EA\u4E9B\u6A21\u5757\u7559\u5728 Mini \u53EF\u5728\u7F16\u8F91\u6A21\u5F0F\u91CC\u8C03\u6574\u3002": "<b>Click the bottom area</b> to collapse the panel to one line; click again to expand. Which modules stay in Mini is adjustable in edit mode.",
        "\u7A7A\u95F2\u65F6\u663E\u793A\u5F53\u524D<b>\u65F6\u95F4</b>\uFF0C\u5DE5\u4F5C\u65F6\u81EA\u52A8<b>\u8BA1\u65F6</b>\u3002\u70B9\u5C0F\u7403\u64AD\u4E00\u6BB5\u52A8\u753B\u3002": "Shows the current <b>time</b> when idle and <b>counts up</b> while working. Click the ball to play an animation.",
        '<span class="ksb-walk-hl">\u957F\u6309\u9762\u677F\u4EFB\u610F\u4F4D\u7F6E</span>\u8FDB\u5165\u7F16\u8F91\u6A21\u5F0F\uFF0C\u62D6\u52A8\u6A21\u5757\u5230\u4E0D\u540C\u533A\u57DF\u6539\u53D8\u663E\u793A\u65B9\u5F0F\uFF1B\u70B9\u6A21\u5757\u53F3\u4E0A\u89D2 <b>\u2261</b> \u8C03\u5BBD\u5EA6\u548C\u4E13\u5C5E\u8BBE\u7F6E\u3002': '<span class="ksb-walk-hl">Long-press anywhere on the panel</span> to enter edit mode. Drag modules between zones; click <b>\u2261</b> on a module for width and per-module settings.',
        // 连接提示
        "WebSocket \u8FDE\u63A5\u5EFA\u7ACB\u8D85\u65F6\uFF0C\u6B63\u5728\u91CD\u8BD5\u2026": "WebSocket connection timed out, retrying\u2026",
        "WebSocket \u8FDE\u63A5\u5931\u8D25": "WebSocket connection failed",
        "WebSocket \u5DF2\u65AD\u5F00\uFF08{code}{reason}\uFF09\uFF0C\u6B63\u5728\u91CD\u8FDE\u2026": "WebSocket closed ({code}{reason}), reconnecting\u2026",
        // 其他动态串
        "{date} \xB7 \u4E3B {main} \xB7 \u5B50 {sub}": "{date} \xB7 main {main} \xB7 sub {sub}",
        "\u8D60\u9001 {granted} \xB7 \u5145\u503C {paid}": "Granted {granted} \xB7 Paid {paid}",
        "\u91CD\u7F6E {time}": "Resets {time}",
        "\u5BBD\u5EA6": "Width",
        "\u70B9\u51FB\u6570\u636E\u8DF3\u8F6C": "Data click link",
        /* ---------- 桌面面板：副 Kimi 账号（panel-app/accounts.js） ---------- */
        "Kimi \u8D26\u53F7": "Kimi accounts",
        "\u8D26\u53F7": "Account",
        "\u5DF2\u590D\u5236": "Copied",
        "\u5C1A\u672A\u6DFB\u52A0\u526F\u8D26\u53F7": "No secondary account yet",
        "\u989D\u5EA6\u63A5\u53E3\u4E0D\u5141\u8BB8\u9875\u9762\u76F4\u8FDE\uFF08\u8DE8\u57DF\u9650\u5236\uFF09\uFF0C\u526F\u8D26\u53F7\u7531\u672C\u673A\u547D\u4EE4\u884C\u5DE5\u5177\u7BA1\u7406\uFF1A": "The quota API cannot be called from the page (CORS); secondary accounts are managed by the local CLI tool:",
        "\u989D\u5EA6\u533A\u7684\u591A\u884C\u8DDF\u968F\u5BA2\u6237\u7AEF\u91CC\u7684 Kimi \u6A21\u578B\u6E20\u9053\u81EA\u52A8\u589E\u51CF\uFF08\u540C\u4E00\u8D26\u53F7\u81EA\u52A8\u5408\u5E76\uFF09\u3002\u4E0B\u65B9\u5217\u8868\u4EC5\u4E3A\u547D\u4EE4\u884C\u6388\u6743\u7684\u72EC\u7ACB OAuth \u8D26\u53F7\u8BB0\u5F55\uFF0C\u4E0D\u5355\u72EC\u5360\u7528\u989D\u5EA6\u533A\u884C\u3002": "Quota rows follow Kimi model channels in the client (the same account is merged). The list below only holds CLI-authorized OAuth records and does not add extra quota rows by itself.",
        "OAuth \u8D26\u53F7\u8BB0\u5F55\u7531\u672C\u673A\u547D\u4EE4\u884C\u5DE5\u5177\u7EF4\u62A4\uFF08\u63A5\u53E3\u8DE8\u57DF\u9650\u5236\u9875\u9762\u4E0D\u80FD\u76F4\u8FDE\uFF09\uFF1A": "OAuth account records are maintained by the local CLI tool (page requests are blocked by CORS):",
        "\u6309\u63D0\u793A\u5728\u6D4F\u89C8\u5668\u5B8C\u6210\u6388\u6743\u5373\u53EF\uFF0C\u91CD\u590D\u6267\u884C add \u53EF\u518D\u6DFB\u52A0\u4E00\u4E2A\u526F\u8D26\u53F7\uFF1B\u79FB\u9664\u6216\u6539\u540D\u7528 remove / rename \u5B50\u547D\u4EE4\uFF08list \u67E5\u770B\u5E8F\u53F7\uFF09\u3002": "Finish authorization in the browser as prompted; run add again to add another secondary account. Use the remove / rename subcommands to remove or rename (see list for indices).",
        "\u68C0\u6D4B\u5230\u65E7\u7248\u9762\u677F\u5185\u6388\u6743\u7684\u8D26\u53F7\uFF1A\u56E0\u63A5\u53E3\u8DE8\u57DF\u9650\u5236\u5DF2\u505C\u7528\uFF0C\u8BF7\u7528\u4E0A\u65B9\u547D\u4EE4\u91CD\u65B0\u6DFB\u52A0\u3002": "A legacy in-panel authorized account was found: it no longer works due to API CORS limits. Please re-add it with the command above.",
        "\u8BE5\u753B\u5ECA\u4E0D\u5141\u8BB8\u9875\u9762\u76F4\u8FDE\uFF0C\u8BF7\u5728\u7EC8\u7AEF\u8FD0\u884C\uFF1A": "This gallery blocks direct page access (CORS). Run in a terminal:",
        "\u6211\u5DF2\u5B89\u88C5\uFF0C\u5237\u65B0": "I've installed it \u2014 refresh",
        "\u8D26\u53F7\u7BA1\u7406\u2026": "Manage\u2026",
        "\u6DFB\u52A0\u8D26\u53F7": "Add account",
        "\u9700\u91CD\u65B0\u6388\u6743": "Re-auth required",
        "\u6536\u8D77": "Collapse",
        "\u5C55\u5F00\u5168\u90E8\u8D26\u53F7": "Show all accounts",
        "\u6536\u8D77\u8D26\u53F7\u5217\u8868": "Collapse account list",
        "\u590D\u5236": "Copy",
        "\u6253\u5F00\u6388\u6743\u9875": "Open auth page",
        "\u7B49\u5F85\u6388\u6743\u2026": "Waiting for authorization\u2026",
        "\u6388\u6743\u6210\u529F\uFF0C\u8D26\u53F7\u5DF2\u6DFB\u52A0": "Authorized \u2014 account added",
        "\u6388\u6743\u5DF2\u53D6\u6D88": "Authorization cancelled",
        "\u6388\u6743\u5DF2\u8D85\u65F6\uFF0C\u8BF7\u91CD\u8BD5": "Authorization timed out \u2014 try again",
        "\u6388\u6743\u5931\u8D25\uFF1A{msg}": "Authorization failed: {msg}",
        "\u6388\u6743\u9875\u5730\u5740\u4E0D\u53D7\u4FE1\u4EFB": "Untrusted authorization page URL",
        "\u6B63\u5728\u53D1\u8D77\u6388\u6743\u2026": "Starting authorization\u2026",
        "\u672A\u77E5\u9519\u8BEF": "Unknown error",
        "\u77E5\u9053\u4E86": "Got it",
        /* ---------- 桌面面板：面板宠物配置（panel-app/pets.js） ---------- */
        "\u9762\u677F\u5BA0\u7269": "Panel pet",
        "\u5BA0\u7269\u5F62\u8C61": "Pet avatar",
        "\u9762\u677F\u5BA0\u7269\u2026": "Panel pet\u2026",
        "\u4F7F\u7528\u5BA0\u7269\u5F62\u8C61": "Use pet avatar",
        "\u7C98\u8D34\u5B89\u88C5\u547D\u4EE4\u6216\u5BA0\u7269 slug": "Paste install command or pet slug",
        "\u5B89\u88C5": "Install",
        "\u6DFB\u52A0\u5BA0\u7269": "Add pet",
        "\u5927\u5C0F": "Size",
        "\u91CD\u7F6E": "Reset",
        /* ---------- popup ---------- */
        "\u5F53\u524D": "Current",
        "\u5207\u6362": "Switch",
        "\u5207\u6362\u5931\u8D25": "Switch failed",
        "\u6539\u540D": "Rename",
        "\u91CD\u65B0\u6388\u6743": "Re-authorize",
        "\u79FB\u9664": "Remove",
        "\u79FB\u9664\u5931\u8D25": "Remove failed",
        "\u4FDD\u5B58": "Save",
        "\u6539\u540D\u5931\u8D25": "Rename failed",
        "\uFF08\u9700\u91CD\u65B0\u6388\u6743\uFF09": " (needs reauth)",
        "{name}\u5931\u8D25\uFF1A{msg}": "{name} failed: {msg}",
        "\u6539\u540D\u5931\u8D25\uFF1A{msg}": "Rename failed: {msg}",
        "\u79FB\u9664\u5931\u8D25\uFF1A{msg}": "Remove failed: {msg}",
        "\u83B7\u53D6\u5931\u8D25\uFF1A{msg}": "Failed: {msg}",
        "\u8BF7\u5728\u6388\u6743\u9875\u5B8C\u6210\u6388\u6743\u3002": "Complete authorization in the opened page.",
        "\u72B6\u6001\u67E5\u8BE2\u5931\u8D25\uFF1A{msg}": "Status query failed: {msg}",
        "\u9A8C\u8BC1\u7801\uFF1A": "Code: ",
        "\u5DF2\u5728\u65B0\u6807\u7B7E\u9875\u6253\u5F00\u6388\u6743\u9875\uFF0C\u8BF7\u5B8C\u6210\u6388\u6743\uFF1B\u5173\u95ED\u672C\u5F39\u7A97\u4E0D\u5F71\u54CD\u6388\u6743\u3002": "The authorization page opened in a new tab \u2014 complete it there; closing this popup does not affect the process.",
        "\u6388\u6743\u6210\u529F\uFF0C\u72B6\u6001\u680F\u4F1A\u81EA\u52A8\u6062\u590D\u663E\u793A\u3002": "Authorized. The status bar will resume automatically.",
        "\u6388\u6743\u672A\u5B8C\u6210\uFF08\u5DF2\u8D85\u65F6\u6216\u88AB\u53D6\u6D88\uFF09\uFF0C\u8BF7\u91CD\u8BD5\u3002": "Authorization not completed (timed out or cancelled) \u2014 please retry.",
        "\u4F59\u989D\u6570\u636E\u5F02\u5E38": "Abnormal balance data",
        "\u7A97\u53E3\u6570\u636E\u5F02\u5E38": "Abnormal window data",
        "\u4F59\u989D {total}\uFF08\u8D60\u9001 {granted} \xB7 \u5145\u503C {paid}\uFF09": "Balance {total} (granted {granted} \xB7 paid {paid})",
        "\u72B6\u6001\u8BFB\u53D6\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u5237\u65B0": "Failed to read status, please refresh",
        "\u8BF7\u5148\u7C98\u8D34 API Key": "Paste an API Key first",
        "\u6B63\u5728\u9A8C\u8BC1\u2026": "Verifying\u2026",
        "\u672A\u6388\u4E88\u57DF\u540D\u8BBF\u95EE\u6743\u9650": "Domain access not granted",
        "\u4FDD\u5B58\u5931\u8D25": "Save failed",
        "\u5DF2\u4FDD\u5B58": "Saved",
        "\u5C1A\u672A\u5B89\u88C5\u5BA0\u7269": "No pets installed",
        "\u4E0B\u8F7D\u4E2D\u2026": "Downloading\u2026",
        "\u5B89\u88C5\u6210\u529F\uFF0C\u5DF2\u5207\u6362\u4E3A\u65B0\u5BA0\u7269": "Installed \u2014 switched to the new pet",
        "\u5B89\u88C5\u5931\u8D25\uFF1A{msg}": "Install failed: {msg}",
        "\u5DF2\u4E0B\u8F7D \u2713": "Downloaded \u2713",
        "\u4E0B\u8F7D\u5931\u8D25": "Download failed",
        "\u5DF2\u590D\u5236 \u2713": "Copied \u2713",
        "\u590D\u5236\u5931\u8D25\uFF0C\u8BF7\u7528\u4E0B\u8F7D": "Copy failed \u2014 use download",
        "{date} \xB7 \u65E0\u8BB0\u5F55": "{date} \xB7 no record",
        "\uFF08\u4E3B {main} \xB7 \u5B50 {sub}\uFF09": " (main {main} \xB7 sub {sub})",
        // 账期统计（会员月度套餐周期，融入面板消耗量模块；账单日在扩展弹窗设置）
        "\u672C\u8D26\u671F": "Billing cycle",
        "\u8D26\u671F": "Cycle",
        "\u8D26\u5355\u65E5": "Billing day",
        "\u9700\u8BBE\u7F6E\u8D26\u5355\u65E5": "Set billing day first",
        "\u5269 {n} \u5929": "{n}d left",
        "{start}\u5230{end}": "{start} to {end}",
        "\u4F1A\u5458\u6BCF\u6708\u51E0\u53F7\u7EED\u8D39\uFF1B\u9762\u677F\u6D88\u8017\u91CF\u6A21\u5757\u53EF\u6309\u672C\u8D26\u671F\u7EDF\u8BA1": "The day of month your membership renews; the panel Usage module can then show the current billing cycle",
        // 官方账期用量行（网页端 token 通路，面板 quotaWeek 模块与弹窗账户板块各一行）
        "\u8D26\u671F\u7528\u91CF": "Cycle usage",
        "\u6253\u5F00 kimi.com \u5237\u65B0": "Open kimi.com to refresh",
        "\uFF08{age}\u66F4\u65B0\uFF09": " (updated {age})",
        "kimi.com \u5F53\u524D\u767B\u5F55\u8D26\u53F7 \xB7 \u5B98\u65B9\u63A5\u53E3\u6570\u636E": "Signed-in kimi.com web account \xB7 official API",
        "\u8BFB\u53D6\u5931\u8D25": "Read failed",
        "\u8BFB\u53D6\u5931\u8D25\uFF1A{msg}": "Read failed: {msg}",
        "\u5BFC\u51FA\u5931\u8D25": "Export failed",
        "\u5BFC\u51FA\u7EDF\u8BA1": "Export stats",
        "\u6388\u6743\u672C\u5730 CLI": "Authorize local CLI",
        "\u6B63\u5728\u8BFB\u53D6\u672C\u5730\u8BB0\u5F55 {pct}%": "Reading local records {pct}%",
        "\u672C\u5730\u8BB0\u5F55\u5DF2\u6388\u6743": "Local records authorized",
        "\u72B6\u6001\u8BFB\u53D6\u5931\u8D25": "Failed to read status",
        "\u8FDE\u63A5\u72B6\u6001\u5F02\u5E38\uFF0C\u8BF7\u91CD\u8BD5": "Connection abnormal, please retry",
        "\u672C\u5730\u8BB0\u5F55\u8BFB\u53D6\u5931\u8D25": "Failed to read local records",
        "\u5F53\u524D Chrome \u4E0D\u652F\u6301\u76EE\u5F55\u6388\u6743": "This Chrome does not support directory access",
        "\u6B63\u5728\u6062\u590D\u6388\u6743\u2026": "Restoring access\u2026",
        "\u8BF7\u9009\u62E9 .kimi-code \u6587\u4EF6\u5939\u2026": "Choose the .kimi-code folder\u2026",
        "\u76EE\u5F55\u9009\u62E9\u9519\u8BEF\uFF1A\u8BF7\u9009\u62E9 .kimi-code \u6587\u4EF6\u5939\u3002": "Wrong folder: choose the .kimi-code folder.",
        "\u8FDE\u63A5\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5": "Connection failed, please retry",
        "\u65AD\u5F00\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5": "Disconnect failed, please retry",
        "\u5EFA\u8BAE\u8DEF\u5F84\uFF1A<code>~/.kimi-code</code><br>\u76EE\u5F55\u9009\u62E9\u5668\u4E2D\u6309 <b>\u2318\u21E7.</b> \u663E\u793A\u9690\u85CF\u76EE\u5F55\u3002": "Suggested path: <code>~/.kimi-code</code><br>Press <b>\u2318\u21E7.</b> in the directory picker to show hidden folders.",
        "\u5EFA\u8BAE\u8DEF\u5F84\uFF1A<code>%USERPROFILE%\\.kimi-code</code><br>\u53EF\u6309 <b>Ctrl+L</b> \u540E\u7C98\u8D34\u8DEF\u5F84\u5E76\u56DE\u8F66\u3002": "Suggested path: <code>%USERPROFILE%\\.kimi-code</code><br>Press <b>Ctrl+L</b>, paste the path and press Enter.",
        "\u5EFA\u8BAE\u8DEF\u5F84\uFF1A<code>~/.kimi-code</code><br>\u76EE\u5F55\u9009\u62E9\u5668\u4E2D\u6309 <b>Ctrl+H</b> \u663E\u793A\u9690\u85CF\u76EE\u5F55\u3002": "Suggested path: <code>~/.kimi-code</code><br>Press <b>Ctrl+H</b> in the directory picker to show hidden folders.",
        // popup.html 静态串（applyPopupI18n 的叶子文本与属性）
        "\u7EDF\u8BA1\u6307\u6807": "Stats metric",
        "\u6D3B\u8DC3\u70ED\u529B\u56FE": "Activity heatmap",
        "\u8D77\u59CB\u65E5\u671F": "Start date",
        "\u7ED3\u675F\u65E5\u671F": "End date",
        "\u5206\u4EAB\u7528\u91CF": "Share usage",
        "\u53D6\u6D88": "Cancel",
        "\u5F00\u542F\u957F\u671F\u7528\u91CF\u7EDF\u8BA1": "Enable long-term usage stats",
        "\u6388\u6743\u8BFB\u53D6\u672C\u673A Kimi CLI \u4F7F\u7528\u8BB0\u5F55\uFF0C\u7528\u4E8E7\u5929\u300130\u5929\u7EDF\u8BA1\u3002\u4E0D\u4F1A\u4FDD\u5B58\u6216\u4E0A\u4F20\u5BF9\u8BDD\u5185\u5BB9\u3002": "Authorize reading local Kimi CLI usage records for 7-day and 30-day stats. Conversation content is never saved or uploaded.",
        "Kimi \u8D26\u6237": "Kimi accounts",
        "\u53BB\u6388\u6743": "Authorize",
        "\u5907\u6CE8\u540D\uFF08\u53EF\u7559\u7A7A\uFF0C\u6388\u6743\u540E\u53EF\u6539\uFF09": "Label (optional, editable after auth)",
        "+ \u6DFB\u52A0\u8D26\u6237": "+ Add account",
        "\u7C98\u8D34 API Key": "Paste API Key",
        "+ \u6DFB\u52A0\u5BA0\u7269": "+ Add pet",
        "\u7C98\u8D34\u5BA0\u7269\u5B89\u88C5 bash \u547D\u4EE4": "Paste pet install bash command",
        "\u5934\u50CF\u5927\u5C0F": "Avatar size",
        "\u653E\u5927": "Enlarge",
        "\u7F29\u5C0F": "Shrink",
        "\u65B0\u4F1A\u8BDD\u81EA\u52A8\u547D\u540D": "Auto session titles",
        "\u9759\u9ED8 {days} \u5929": "Idle {days}d",
        "\u8DF3\u8FC7": "Skip",
        "\u4E0B\u4E00\u6B65": "Next",
        "\u5F02\u5E38": "Error",
        "\u6253\u5F00": "On",
        "\u68C0\u67E5\u66F4\u65B0": "Check for updates",
        "\u63A8\u8350\u753B\u5ECA\uFF1A": "Galleries: ",
        "\u7528\u91CF\u5206\u4EAB\u5361\u7247\u9884\u89C8": "Usage share card preview",
        "\u4E0B\u8F7D PNG": "Download PNG",
        "\u590D\u5236\u56FE\u7247": "Copy image",
        "\u9762\u677F\u989D\u5EA6\u6761\u663E\u793A\u5404\u8D26\u6237\u7684 5 \u5C0F\u65F6\u4E0E\u672C\u5468\u989D\u5EA6\u3002": "The panel quota bars show each account's 5-hour and weekly quota.",
        "\u6DFB\u52A0\u540E\uFF0C\u9762\u677F\u300C\u5916\u90E8\u8D26\u6237\u300D\u6A21\u5757\u4F1A\u663E\u793A\u5BF9\u5E94\u4F59\u989D/\u989D\u5EA6\uFF0CKey \u53EA\u4FDD\u5B58\u5728\u672C\u673A\u6269\u5C55\u5B58\u50A8\u4E2D\u3002": 'After adding, the panel "External accounts" module shows its balance/quota. Keys are stored only in local extension storage.',
        "\u5230 codexpet.top \u6216 petdex.dev \u6311\u9009\u559C\u6B22\u7684\u5BA0\u7269\uFF0C\u590D\u5236\u5B83\u7684\u5B89\u88C5\u547D\u4EE4\uFF08\u90A3\u6BB5 bash\uFF09\uFF0C\u56DE\u5230\u8FD9\u91CC\u70B9\u300C+ \u6DFB\u52A0\u5BA0\u7269\u300D\u7C98\u8D34\u5373\u53EF\u3002<br><br>\u5BA0\u7269\u7D20\u6750\u6765\u81EA\u793E\u533A\u5206\u4EAB\uFF0C\u5176\u6743\u5229\u5F52\u5C5E\u4E0E\u4F7F\u7528\u9650\u5236\u4EE5\u5404\u53D1\u5E03\u9875\u9762\u4E3A\u51C6\uFF1B\u672C\u6269\u5C55\u4EC5\u63D0\u4F9B\u672C\u5730\u64AD\u653E\u529F\u80FD\uFF0C\u4E0D\u6301\u6709\u4E5F\u4E0D\u62C5\u4FDD\u7D20\u6750\u7684\u4EFB\u4F55\u6743\u5229\u3002": 'Pick a pet at codexpet.top or petdex.dev, copy its install command (the bash snippet), and paste it here via "+ Add pet".<br><br>Pet assets are shared by the community; their rights and usage limits belong to the respective publishers. This extension only provides local playback and holds no rights to the assets.',
        "\u5230 codexpet.top \u6216 petdex.dev \u6311\u9009\u559C\u6B22\u7684\u5BA0\u7269\uFF0C\u590D\u5236\u5B83\u7684\u5B89\u88C5\u547D\u4EE4\uFF08\u90A3\u6BB5 bash\uFF09\uFF0C\u56DE\u5230\u8FD9\u91CC\u70B9\u300C+ \u6DFB\u52A0\u5BA0\u7269\u300D\u7C98\u8D34\u5373\u53EF\u3002\u5B89\u88C5\u540E\u4FA7\u8FB9\u680F\u9762\u677F\u7684\u5BA0\u7269\u6A21\u5757\u4F1A\u6362\u6210\u5B83\u7684\u5F62\u8C61\uFF0C\u5E76\u968F\u5DE5\u4F5C\u72B6\u6001\u6362\u52A8\u4F5C\uFF1B\u5173\u95ED\u5F00\u5173\u5219\u56DE\u9000\u4E3A Kimi \u84DD\u7403\u3002<br><br>\u5BA0\u7269\u7D20\u6750\u6765\u81EA\u793E\u533A\u5206\u4EAB\uFF0C\u5176\u6743\u5229\u5F52\u5C5E\u4E0E\u4F7F\u7528\u9650\u5236\u4EE5\u5404\u53D1\u5E03\u9875\u9762\u4E3A\u51C6\uFF1B\u672C\u6269\u5C55\u4EC5\u63D0\u4F9B\u672C\u5730\u64AD\u653E\u529F\u80FD\uFF0C\u4E0D\u6301\u6709\u4E5F\u4E0D\u62C5\u4FDD\u7D20\u6750\u7684\u4EFB\u4F55\u6743\u5229\u3002": 'Pick a pet at codexpet.top or petdex.dev, copy its install command (the bash snippet), and paste it here via "+ Add pet". Once installed, the pet module in the sidebar panel takes on its look and animates with work status; turn the toggle off to fall back to the Kimi ball.<br><br>Pet assets are shared by the community; their rights and usage limits belong to the respective publishers. This extension only provides local playback and holds no rights to the assets.',
        /* ---------- 收藏 + 分享卡片 ---------- */
        "\u5DF2\u5F00\u542F\u5B9E\u9A8C\u6027\u300C\u591A\u6807\u7B7E\u9875\u4FA7\u680F\u300D\uFF0C\u9875\u9762\u5373\u5C06\u5237\u65B0\u4EE5\u751F\u6548\u2026": 'Enabled the experimental "Multi-tab sidebar"; refreshing the page to apply\u2026',
        "[close]\u5173\u95ED": "Close",
        "\u6536\u85CF": "Bookmark",
        "\u53D6\u6D88\u6536\u85CF": "Remove bookmark",
        "AI \u56DE\u590D": "AI reply",
        "\u672A\u547D\u540D\u4F1A\u8BDD": "Untitled session",
        "\u6309\u4F1A\u8BDD\u5206\u7EC4": "Group by session",
        "\u6700\u65E9\u5728\u524D": "Oldest first",
        "\u6700\u65B0\u5728\u524D": "Newest first",
        "\u6279\u91CF\u7BA1\u7406": "Manage",
        "\u5217\u8868": "List",
        "\u5361\u7247": "Cards",
        "\u5168\u9009": "Select all",
        "\u5220\u9664\u6240\u9009\uFF08{n}\uFF09": "Delete selected ({n})",
        "\u5B8C\u6210": "Done",
        "\u6682\u65E0\u6536\u85CF\u5185\u5BB9\u3002\u53EF\u5728 AI \u56DE\u590D\u4E0B\u65B9\u7684\u64CD\u4F5C\u680F\u4E2D\u70B9\u51FB\u661F\u6807\uFF0C\u5C06\u56DE\u590D\u52A0\u5165\u6536\u85CF\u3002": "No bookmarks yet. Click the star in the action bar below an AI reply to bookmark it.",
        "\u6536\u85CF\u8BE6\u60C5": "Bookmark detail",
        "\u7528\u6237\u63D0\u95EE": "Your question",
        "\uFF08\u6536\u85CF\u65F6\u672A\u8BB0\u5F55\u63D0\u95EE\uFF09": "(question not recorded when bookmarked)",
        "\u8DF3\u8F6C\u5230\u539F\u6587 \u2192": "Jump to original \u2192",
        "\u6536\u85CF\u76EE\u5F55": "Bookmark outline",
        "\u5BFC\u51FA\u6536\u85CF": "Export bookmarks",
        "\u6536\u85CF\u5BFC\u51FA": "Bookmark export",
        "\u5BFC\u51FA\u4E8E {date} \xB7 \u5171 {n} \u6761": "Exported {date} \xB7 {n} items",
        // 分享卡片 SVG
        "Kimi Code \u7528\u91CF": "Kimi Code Usage",
        "\u6BCF\u65E5\u6D88\u8017": "Daily usage",
        "\u5CF0\u503C {date} \xB7 {value}": "Peak {date} \xB7 {value}",
        "\u6D3B\u8DC3\u70ED\u529B\u56FE \xB7 {n} \u5929": "Activity heatmap \xB7 {n}d",
        "\u8303\u56F4\u6C47\u603B": "Summary",
        "\u6D3B\u8DC3\u5929\u6570": "Active days",
        "{a} / {b} \u5929": "{a} / {b} d",
        "\u65E5\u5747\u6D88\u8017": "Daily average",
        "{v} / \u5929": "{v} / day",
        "\u5CF0\u503C\u65E5": "Peak day",
        "\u603B\u6D88\u8017": "Total",
        /* ---------- 动态站点授权 ---------- */
        "\u6B64\u7AD9\u70B9\u672A\u542F\u7528\u9762\u677F": "Panel not enabled on this site",
        "\u5DF2\u5728\u6B64\u7AD9\u70B9\u542F\u7528\u9762\u677F": "Panel enabled on this site",
        "\u5728\u6B64\u7AD9\u70B9\u542F\u7528": "Enable on this site",
        "\u91CD\u65B0\u542F\u7528": "Re-enable",
        "\u672A\u6388\u4E88\u7AD9\u70B9\u8BBF\u95EE\u6743\u9650": "Site access not granted",
        "\u542F\u7528\u5931\u8D25": "Failed to enable",
        "\u53D6\u6D88\u5931\u8D25": "Failed to disable",
        /* ---------- 扩展功能卡片（收藏开关 / 自动归档 / 自动命名） ---------- */
        "\u6269\u5C55\u529F\u80FD": "Extensions",
        "AI \u56DE\u590D\u6536\u85CF\uFF1A\u70B9\u51FB AI \u56DE\u590D\u4E0B\u65B9\u7684\u661F\u6807\u5373\u53EF\u6536\u85CF\uFF0C\u5728\u4FA7\u680F\u968F\u65F6\u56DE\u770B\uFF1B\u5185\u5BB9\u53EA\u4FDD\u5B58\u5728\u672C\u5730\u3002<br><br>\u81EA\u52A8\u5F52\u6863\u4E0D\u6D3B\u8DC3\u5BF9\u8BDD\uFF1A\u6309\u9759\u9ED8\u5929\u6570\u628A\u4E0D\u6D3B\u8DC3\u7684\u5BF9\u8BDD\u81EA\u52A8\u79FB\u5165\u300C\u5DF2\u5B8C\u6210\u300D\uFF0C\u4FDD\u6301\u300C\u8FDB\u884C\u4E2D\u300D\u5217\u8868\u5E72\u51C0\u3002": 'AI reply bookmarks: click the star below an AI reply to bookmark it and revisit from the sidebar; content stays on this device.<br><br>Auto-archive inactive chats: moves inactive sessions to "Done" after their idle days threshold, keeping the "Open" list clean.',
        "AI \u56DE\u590D\u6536\u85CF": "AI reply bookmarks",
        "\u81EA\u52A8\u5F52\u6863\u4E0D\u6D3B\u8DC3\u5BF9\u8BDD": "Auto-archive inactive chats",
        "\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u5BF9\u8BDD": "No sessions match the rules",
        "\u70B9\u51FB\u89E3\u9501\u81EA\u52A8\u5F52\u6863": "Click to unlock auto-archive",
        "\u5355\u65E5\u5BF9\u8BDD = \u521B\u5EFA\u540E\u4E0D\u5230 2 \u5929\u7684\u77ED\u4F1A\u8BDD\uFF08\u5F53\u5929\u4E00\u6B21\u6027\u4EFB\u52A1\uFF09\uFF0C\u9759\u9ED8\u8FBE\u5230\u5929\u6570\u5373\u81EA\u52A8\u5F52\u6863": "Single-day = short sessions used within 2 days of creation (one-off tasks); archived automatically after the idle threshold.",
        "\u591A\u65E5\u5BF9\u8BDD = \u8DE8 2 \u5929\u4EE5\u4E0A\u6301\u7EED\u4F7F\u7528\u7684\u4F1A\u8BDD\uFF08\u9694\u51E0\u5929\u56DE\u6765\u4E00\u6B21\uFF09\uFF0C\u9759\u9ED8\u8FBE\u5230\u5929\u6570\u5373\u81EA\u52A8\u5F52\u6863": "Multi-day = sessions used across more than 2 days (revisited every few days); archived automatically after the idle threshold.",
        "\u6240\u6709\u5BF9\u8BDD = \u4E0D\u8BBA\u6D3B\u8DC3\u8DE8\u5EA6\uFF0C\u53EA\u8981\u9759\u9ED8\u8FBE\u5230\u5929\u6570\u5C31\u81EA\u52A8\u5F52\u6863\uFF08\u515C\u5E95\u89C4\u5219\uFF09": "Any session = regardless of active span, archived automatically once the idle threshold is reached (fallback rule).",
        "\u6BCF 24 \u5C0F\u65F6\u540E\u53F0\u81EA\u52A8\u5F52\u6863\u4E00\u6B21": "Auto-archives in the background every 24 hours",
        "\u6BCF 24 \u5C0F\u65F6\u540E\u53F0\u81EA\u52A8\u5F52\u6863\u4E00\u6B21\uFF1B\u4E0A\u6B21\uFF1A{time}\uFF0C\u5F52\u6863 {n} \u4E2A\u5BF9\u8BDD": "Auto-archives every 24 hours; last run {time}, {n} sessions archived",
        "\u8D26\u6237 {n}": "Account {n}",
        "\u53E6\u4E00\u4E2A\u7A97\u53E3\u6B63\u5728\u6388\u6743\u4E2D\uFF0C\u8BF7\u5728\u8BE5\u7A97\u53E3\u5B8C\u6210\u6216\u7A0D\u540E\u518D\u8BD5": "Another window is mid-authorization \u2014 finish there or try again later",
        "\u5F53\u524D\u73AF\u5883\u4E0D\u652F\u6301\u8D26\u53F7\u7BA1\u7406\uFF08\u7F3A\u5C11\u52A0\u5BC6\u5B58\u50A8\u80FD\u529B\uFF09": "Account management is unavailable here (secure storage missing)",
        "\u526F": "Alt",
        "\u5355\u65E5\u5BF9\u8BDD\uFF0C\u9759\u9ED8": "Single-day, idle \u2265",
        "\u591A\u65E5\u5BF9\u8BDD\uFF0C\u9759\u9ED8": "Multi-day, idle \u2265",
        "\u6240\u6709\u5BF9\u8BDD\uFF0C\u9759\u9ED8": "Any session, idle \u2265",
        "\u5929\u540E\u5F52\u6863": "days",
        "\u5DF2\u6539\u7531\u5B98\u65B9\u5B9E\u9A8C\u300CAI session titles\u300D\u5B9E\u73B0\uFF0C\u672A\u5F00\u542F\u65F6\u70B9\u51FB\u590D\u5236\u63D0\u793A\u8BCD\uFF0C\u53D1\u7ED9 Kimi \u5373\u53EF\u5F00\u542F\u3002": 'Now powered by the official Kimi CLI experiment "AI session titles". If it is not enabled yet, click Copy prompt and send it to Kimi to switch on.',
        "\u590D\u5236\u63D0\u793A\u8BCD": "Copy prompt",
        "\u5DF2\u590D\u5236\uFF0C\u7C98\u8D34\u5230 kimi \u5BF9\u8BDD\u6846\u53D1\u9001\u5373\u53EF": "Copied \u2014 paste it into the kimi chat and send",
        "\u590D\u5236\u5931\u8D25\uFF0C\u8BF7\u624B\u52A8\u64CD\u4F5C": "Copy failed \u2014 please copy manually",
        "\u91CD\u8BD5": "Retry",
        "\u6E05\u7406\u5E76\u89E3\u9501\u81EA\u52A8\u5F52\u6863": "Archive them & unlock auto-archive",
        "\u2026\u2026\u4EE5\u53CA\u5176\u4ED6 {m} \u4E2A\u5BF9\u8BDD": "\u2026 and {m} more sessions",
        "\u6709 {n} \u6761\u5BF9\u8BDD\u5F85\u5F52\u6863": "{n} sessions ready to archive",
        "\u64CD\u4F5C\u5931\u8D25": "Operation failed",
        "\u5DF2\u89E3\u9501\u81EA\u52A8\u5F52\u6863": "Auto-archive unlocked",
        "\u64CD\u4F5C\u5931\u8D25\uFF1A{msg}": "Operation failed: {msg}",
        "\u5DF2\u79FB\u5165\u300C\u5DF2\u5B8C\u6210\u300D{n} \u4E2A\u5BF9\u8BDD": 'Moved {n} sessions to "Done"',
        "\u6B63\u5728\u8BFB\u53D6\u4F1A\u8BDD\u5217\u8868\u2026": "Loading sessions\u2026",
        "\u5DF2\u5F00\u542F Kimi Web \u5B9E\u9A8C\u6027\u300C\u591A\u6807\u7B7E\u9875\u4FA7\u680F\u300D\uFF0C\u9875\u9762\u5373\u5C06\u5237\u65B0\u2026": 'Enabled the Kimi Web experimental "Multi-tab sidebar"; refreshing the page\u2026'
      };
    }
  });

  // src/content/panel-state.js
  function emptyAgentMetric() {
    return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 };
  }
  function agentDisplayName(agentId) {
    if (agentId === "main") return t("\u4E3B\u4EE3\u7406");
    const index = panel.sessionAgentOrder.indexOf(agentId);
    return index > 0 ? t("\u5B50\u4EE3\u7406 {index}", { index }) : t("\u5B50\u4EE3\u7406");
  }
  function registerSessionSwitchHooks(hooks2) {
    sessionSwitchHooks = { ...sessionSwitchHooks, ...hooks2 };
  }
  function resetForSessionSwitch() {
    sessionSwitchHooks.petCancelTurn?.();
    panel.activeSubagents.clear();
    sessionSwitchHooks.resetAgentStatusThrottle?.();
  }
  function modelDisplayName(model) {
    const name = typeof model === "string" ? model.trim() : "";
    if (name !== SECONDARY_MODEL_PLACEHOLDER) {
      return name ? String(name).replace(/^kimi-code\//, "").replace(/^kimi-/, "") : "";
    }
    const fallback = panel.secondaryModelName || "";
    return fallback ? String(fallback).replace(/^kimi-code\//, "").replace(/^kimi-/, "") : "";
  }
  function metricWeight(metric) {
    return totalInputTokens(metric) + toNonNegativeInteger(metric?.outputTokens);
  }
  function agentModelLabel(agentId) {
    const models = getOwnKey(panel.agentModels, agentId) || {};
    const top = Object.entries(models).sort((a, b) => metricWeight(b[1]) - metricWeight(a[1]))[0];
    return modelDisplayName(top ? top[0] : "");
  }
  function agentModelRows(agentId) {
    const rows = Object.entries(getOwnKey(panel.agentModels, agentId) || {}).map(([model, totals]) => ({ model, totals })).sort((a, b) => metricWeight(b.totals) - metricWeight(a.totals));
    if (rows.length) return rows;
    return [{ model: "", totals: getOwnKey(panel.agentTotals, agentId) || emptyAgentMetric() }];
  }
  function subagentModelGroups(hiddenAgents = []) {
    const hidden = new Set(hiddenAgents);
    const groups = /* @__PURE__ */ new Map();
    for (const agentId of panel.sessionAgentOrder) {
      if (agentId === "main" || hidden.has(agentId)) continue;
      for (const { model, totals } of agentModelRows(agentId)) {
        const label = modelDisplayName(model);
        let group = groups.get(label);
        if (!group) {
          group = { label, totals: emptyAgentMetric(), agents: [] };
          groups.set(label, group);
        }
        addIntoAgentMetric(group.totals, totals);
        if (!group.agents.includes(agentId)) group.agents.push(agentId);
      }
    }
    return [...groups.values()].sort((a, b) => metricWeight(b.totals) - metricWeight(a.totals));
  }
  function bucketToAgentMetric(bucket) {
    const cacheReadTokens = toNonNegativeInteger(bucket?.cacheRead);
    return {
      inputTokens: Math.max(0, toNonNegativeInteger(bucket?.input) - cacheReadTokens),
      outputTokens: toNonNegativeInteger(bucket?.output),
      cacheReadTokens,
      cacheCreationTokens: 0
    };
  }
  function addIntoAgentMetric(target, source) {
    target.inputTokens += toNonNegativeInteger(source?.inputTokens);
    target.outputTokens += toNonNegativeInteger(source?.outputTokens);
    target.cacheReadTokens += toNonNegativeInteger(source?.cacheReadTokens);
    target.cacheCreationTokens += toNonNegativeInteger(source?.cacheCreationTokens);
    return target;
  }
  function registerSessionAgent(agentId) {
    if (!getOwnKey(panel.agentTotals, agentId)) {
      setOwnKey(panel.agentTotals, agentId, emptyAgentMetric());
    }
    if (!getOwnKey(panel.agentModels, agentId)) {
      setOwnKey(panel.agentModels, agentId, /* @__PURE__ */ Object.create(null));
    }
    if (!panel.sessionAgentOrder.includes(agentId)) panel.sessionAgentOrder.push(agentId);
    return panel.agentTotals[agentId];
  }
  function seedSessionAgent(agentId, buckets) {
    const models = /* @__PURE__ */ Object.create(null);
    const total = emptyAgentMetric();
    for (const [model, bucket] of Object.entries(buckets || {})) {
      const cell = bucketToAgentMetric(bucket);
      setOwnKey(models, model, cell);
      addIntoAgentMetric(total, cell);
    }
    setOwnKey(panel.agentModels, agentId, models);
    setOwnKey(panel.agentTotals, agentId, total);
    registerSessionAgent(agentId);
    const top = Object.entries(models).sort((a, b) => metricWeight(b[1]) - metricWeight(a[1]))[0];
    if (top) setOwnKey(panel.agentModelHint, agentId, top[0]);
  }
  function noteAgentUsage(agentId, model, usage) {
    registerSessionAgent(agentId);
    const named = typeof model === "string" && model.trim() ? model.trim() : "";
    if (named) setOwnKey(panel.agentModelHint, agentId, named);
    const key = named || getOwnKey(panel.agentModelHint, agentId) || "";
    const models = panel.agentModels[agentId];
    let cell = getOwnKey(models, key);
    if (!cell) cell = setOwnKey(models, key, emptyAgentMetric());
    addIntoAgentMetric(cell, usage);
    addIntoAgentMetric(panel.agentTotals[agentId], usage);
    return cell;
  }
  function quotaPollingWanted() {
    const modules = panel.widgetConfig.modules;
    const quotaVisible = ["quota5h", "quotaWeek", "quotaMonth"].some(
      (id) => modules[id]?.show !== "hidden"
    );
    const balanceVisible = modules.header?.show !== "hidden" && modules.header?.stat === "balance";
    const petBalanceVisible = modules.pet?.show !== "hidden" && modules.pet?.stat === "balance";
    return quotaVisible || balanceVisible || petBalanceVisible;
  }
  function pushStepSample(payload, agentId = "main") {
    const usage = normalizeUsage(payload.usage || payload.token_usage);
    const timing = payload.llmTiming && typeof payload.llmTiming === "object" ? payload.llmTiming : payload;
    const streamDuration = payload.llmStreamDurationMs ?? payload.llmServerDecodeMs ?? timing.llmStreamDurationMs ?? timing.llmServerDecodeMs;
    const speed = decodeSpeed(usage.outputTokens, streamDuration);
    const stepInput = totalInputTokens(usage);
    panel.sessionSamples.push({
      agentId,
      stepId: payload.stepId || payload.uuid || "",
      input: stepInput,
      output: usage.outputTokens,
      cachePct: stepInput > 0 ? usage.cacheReadTokens / stepInput * 100 : null,
      speed,
      outMs: Number.isFinite(Number(streamDuration)) ? Number(streamDuration) : null
    });
    if (panel.sessionSamples.length > SESSION_SAMPLE_LIMIT) panel.sessionSamples.shift();
  }
  function markLastSampleTurnEnd() {
    const lastSample = panel.sessionSamples[panel.sessionSamples.length - 1];
    if (lastSample) lastSample.turnEnd = true;
  }
  function recordTurnDuration(duration) {
    panel.metrics.lastDuration = duration;
    panel.turnDurations.push(duration);
    if (panel.turnDurations.length > SESSION_SAMPLE_LIMIT) panel.turnDurations.shift();
  }
  function clearAgentModels() {
    Object.keys(panel.agentModels).forEach((key) => delete panel.agentModels[key]);
    setOwnKey(panel.agentModels, "main", /* @__PURE__ */ Object.create(null));
    Object.keys(panel.agentModelHint).forEach((key) => delete panel.agentModelHint[key]);
  }
  function resetSessionAgents() {
    Object.keys(panel.agentTotals).forEach((key) => delete panel.agentTotals[key]);
    setOwnKey(panel.agentTotals, "main", emptyAgentMetric());
    panel.sessionAgentOrder.length = 0;
    panel.sessionAgentOrder.push("main");
    clearAgentModels();
  }
  function resetMetrics() {
    panel.metrics.inputTokens = 0;
    panel.metrics.outputTokens = 0;
    panel.metrics.cacheReadTokens = 0;
    panel.metrics.cacheCreationTokens = 0;
    panel.metrics.lastDuration = 0;
    panel.metrics.agentStatus = "idle";
    panel.sessionSamples.length = 0;
    panel.turnDurations.length = 0;
    resetSessionAgents();
  }
  var SESSION_SAMPLE_LIMIT, panel, sessionSwitchHooks;
  var init_panel_state = __esm({
    "src/content/panel-state.js"() {
      init_metrics();
      init_i18n();
      SESSION_SAMPLE_LIMIT = 50;
      panel = {
        metrics: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheCreationTokens: 0,
          lastDuration: 0,
          agentStatus: "idle"
        },
        // 逐 step 样本：{ input, output, cachePct, speed, turnEnd? }，整宽模块的折线图数据源
        sessionSamples: [],
        // 逐轮耗时样本（上轮耗时模块的折线图数据源）
        turnDurations: [],
        // 当前会话按代理的计数器；'main' 为主代理，其余为子代理 id（agent-N）
        agentTotals: { main: emptyAgentMetric() },
        // 按「代理 × 模型」的拆分：agentModels[代理 id][模型名] = 该模型用量。
        // 键是原始模型名（子代理记录里可能是 __secondary__ 占位符），空串表示
        // 「归不到具体模型」（实时事件不带模型且本地汇总里也没有）。合计恒等于
        // agentTotals[代理 id]（见 seedSessionAgent / noteAgentUsage）。
        // 代理 id 与模型名均来自外部日志，模型字典一律用无原型对象。
        agentModels: { main: /* @__PURE__ */ Object.create(null) },
        // 每个代理的「当前模型」：实时事件不带模型名时用量记到它头上，
        // 否则会凭空多出一行归不到模型的用量
        agentModelHint: /* @__PURE__ */ Object.create(null),
        // 子代理显示顺序：按本会话首次出现排序；模型名来自 CLI 扫描的按代理汇总
        sessionAgentOrder: ["main"],
        // CLI 配置里的次级模型真名（config.toml [secondary_model]，需授权 .kimi-code 根目录）
        secondaryModelName: "",
        // 本地 CLI 扫描的按会话汇总：切会话时做恢复底数，键 session id。
        // 只有桌面面板 bridge.js 的 usageDaily 推送会写它；扩展侧不走这个字段
        //（桌面面板直接读页面 localStorage shim）
        cliSessionSummary: {},
        // 正在工作中的子代理（subagent.* 生命周期事件维护）
        activeSubagents: /* @__PURE__ */ new Set(),
        // 模块配置（chrome.storage.local 加载前先用默认值）
        widgetConfig: normalizeWidgetConfig(null),
        // 面板 DOM 引用缓存（cacheElements 重建；渲染层只读）
        els: null,
        // 额度与余额的最近渲染值（结构重建后用于重绘）
        lastQuotaPct: { "5h": null, week: null, month: null },
        quotaResetAt: { "5h": null, week: null, month: null },
        quotaFetchedAt: null,
        quotaPeriod: "week",
        hasWeeklyQuota: null,
        lastMonthQuota: null,
        lastWallet: null,
        // 多账号各窗口的行数据缓存（renderQuotaAccounts 写入，结构重建后重绘）
        quotaAccountRows: { "5h": [], week: [], month: [] },
        // 多账号余额行缓存（标题行余额位逐账号分行显示）
        lastWalletAccounts: [],
        // 需重新授权的账号 [{id, label}]：有可用账号但个别失效时横幅点名提示；
        // 与 quotaAuthRequired（全部不可用）区分，部分失效不影响状态灯
        quotaReauthAccounts: [],
        // 余额快照的写入时间（桌面端余额是快照制，悬停提示要标出它有多旧）
        lastWalletFetchedAt: "",
        // 本地 CLI 长期统计缓存与连接状态
        usageDailyCache: {},
        todayOverview: null,
        todayOverviewListener: null,
        activeQuotaChannelId: null,
        quotaAccountsExpanded: false,
        quotaAccountsExpandedLoaded: false,
        usageHourlyCache: {},
        cliUsageConnected: false,
        // 会员月度套餐账单日（1–31，popup 设置；null 未设置），账期模块用
        billingAnchorDay: null,
        // 外部账户最近一次拉取结果
        externalProviders: [],
        // 客户端里配了、但面板查不到用量的供应商（未适配 / 没配 key / 托管账号）。
        // 按方案 B 不进常规列表，只在编辑模式的账户清单里列出来并标注原因。
        externalUnsupported: [],
        // 未授权时状态灯恒红（WS 断开优先显示未连接）
        quotaAuthRequired: false,
        // 本轮回答进行中（pet 域写，渲染层读）
        petTurnActive: false,
        // 缓存提醒（cache-hint.js 写，render/pet-panel 读）：
        // stage 只表达时间阶段；painted 表示宠物四槽当前由提醒接管
        cacheHint: { stage: "idle", lastTouchAt: 0, painted: false, turnOpen: false }
      };
      sessionSwitchHooks = { petCancelTurn: null, resetAgentStatusThrottle: null };
    }
  });

  // src/content/quota-accounts-visibility.js
  function isQuotaAccountsExpanded() {
    return panel.quotaAccountsExpanded === true;
  }
  function loadQuotaAccountsExpanded() {
    if (panel.quotaAccountsExpandedLoaded) return Promise.resolve(isQuotaAccountsExpanded());
    panel.quotaAccountsExpandedLoaded = true;
    const storage2 = globalThis.chrome?.storage?.local;
    if (!storage2 || typeof storage2.get !== "function") return Promise.resolve(isQuotaAccountsExpanded());
    const seqAtStart = toggleSeq;
    return Promise.resolve().then(() => storage2.get({ [QUOTA_ACCOUNTS_EXPANDED_STORAGE_KEY]: false })).then((res) => {
      if (toggleSeq === seqAtStart) {
        panel.quotaAccountsExpanded = res?.[QUOTA_ACCOUNTS_EXPANDED_STORAGE_KEY] === true;
      }
      syncQuotaAccountsVisibility();
    }).catch(() => {
      syncQuotaAccountsVisibility();
    });
  }
  function toggleQuotaAccountsExpanded() {
    toggleSeq += 1;
    const next = !isQuotaAccountsExpanded();
    panel.quotaAccountsExpanded = next;
    panel.quotaAccountsExpandedLoaded = true;
    try {
      const storage2 = globalThis.chrome?.storage?.local;
      if (storage2 && typeof storage2.set === "function") {
        Promise.resolve(storage2.set({ [QUOTA_ACCOUNTS_EXPANDED_STORAGE_KEY]: next })).catch(() => {
        });
      }
    } catch {
    }
    syncQuotaAccountsVisibility();
    return next;
  }
  function syncQuotaAccountsVisibility(scope = panel.els?.widget) {
    if (panel.standaloneMode !== true || !scope?.querySelectorAll) return;
    if (!panel.quotaAccountsExpandedLoaded) void loadQuotaAccountsExpanded();
    const expanded = isQuotaAccountsExpanded();
    const actionText = expanded ? t("\u6536\u8D77\u8D26\u53F7\u5217\u8868") : t("\u5C55\u5F00\u5168\u90E8\u8D26\u53F7");
    const activeId = panel.activeQuotaChannelId != null && panel.activeQuotaChannelId !== "" ? String(panel.activeQuotaChannelId) : "";
    for (const container of scope.querySelectorAll(".ksb-quota-rows")) {
      const head = container.parentElement?.querySelector?.(".ksb-quota-multihead");
      if (head) {
        const ariaExpanded = expanded ? "true" : "false";
        if (head.getAttribute("aria-expanded") !== ariaExpanded) head.setAttribute("aria-expanded", ariaExpanded);
        if (head.getAttribute("title") !== actionText) head.setAttribute("title", actionText);
        const labelText = head.querySelector(".ksb-quota-label")?.textContent || "";
        const ariaLabel = labelText ? `${labelText} \xB7 ${actionText}` : actionText;
        if (head.getAttribute("aria-label") !== ariaLabel) head.setAttribute("aria-label", ariaLabel);
      }
      const rows = Array.from(container.querySelectorAll(".ksb-quota-row"));
      let keep = null;
      if (!expanded && rows.length >= 2) {
        keep = activeId ? rows.find((row) => String(row.dataset?.qrowId || "") === activeId) || null : null;
        if (!keep) keep = rows.find((row) => String(row.dataset?.qrowId || "") === "kimi-current") || null;
        if (!keep) keep = rows[0];
      }
      for (const row of rows) {
        const shouldHide = expanded || rows.length < 2 ? false : row !== keep;
        if (row.hidden !== shouldHide) row.hidden = shouldHide;
      }
    }
  }
  var QUOTA_ACCOUNTS_EXPANDED_STORAGE_KEY, toggleSeq;
  var init_quota_accounts_visibility = __esm({
    "src/content/quota-accounts-visibility.js"() {
      init_panel_state();
      init_i18n();
      QUOTA_ACCOUNTS_EXPANDED_STORAGE_KEY = "kimi-statusbar.quota-accounts-expanded";
      toggleSeq = 0;
    }
  });

  // src/panel-app/status-copy.js
  function summarizeStatus(s = {}) {
    if (s.dispatchError) return "error";
    if (s.fileState === "\u52A0\u8F7D\u5931\u8D25") return "error";
    const wsState = String(s.wsState || "");
    const disconnected = s.kapKnown === false || wsState.startsWith("closed") || wsState === "\u7B49kap\u6E90";
    if (disconnected) return Number(s.connectingMs) >= DISCONNECT_MS ? "failing" : "connecting";
    if (s.connected || s.usageDailyOk || s.hasAccum) return "ok";
    if (s.fileState === "\u65E0\u5386\u53F2") return "fresh";
    return "loading";
  }
  var STATUS_LONG, STATUS_SHORT, DISCONNECT_MS;
  var init_status_copy = __esm({
    "src/panel-app/status-copy.js"() {
      STATUS_LONG = {
        loading: "\u6B63\u5728\u52A0\u8F7D\u6570\u636E\u7EDF\u8BA1\u2026",
        fresh: "\u6682\u65E0\u5386\u53F2\u6570\u636E\uFF0C\u4ECE\u73B0\u5728\u5F00\u59CB\u7EDF\u8BA1",
        connecting: "\u672C\u5730\u670D\u52A1\u8FDE\u63A5\u4E2D\uFF0C\u6B63\u5728\u91CD\u8BD5\u2026",
        failing: "\u8FDE\u63A5\u672C\u5730\u670D\u52A1\u5931\u8D25\uFF0C\u6B63\u5728\u81EA\u52A8\u91CD\u8BD5",
        error: "\u6570\u636E\u663E\u793A\u5F02\u5E38\uFF0C\u53EF\u8BA9 Kimi \u5E2E\u5FD9\u81EA\u68C0"
      };
      STATUS_SHORT = {
        loading: "\u7EDF\u8BA1\u4E2D\u2026",
        fresh: "\u7EDF\u8BA1\u4E2D\u2026",
        connecting: "\u8FDE\u63A5\u4E2D\u2026",
        failing: "\u8FDE\u63A5\u4E2D\u2026",
        error: "\u5F02\u5E38"
      };
      DISCONNECT_MS = 3e4;
    }
  });

  // src/content/render.js
  function fmtCycleDate(key) {
    if (getLocale() !== "zh") return String(key).slice(5);
    const [, m, d] = String(key).split("-");
    return `${Number(m)}\u6708${Number(d)}\u65E5`;
  }
  function paceWindowMs(prefix, resetMs) {
    if (prefix === "month" && Number.isFinite(resetMs)) {
      const start2 = new Date(resetMs);
      const day = start2.getDate();
      start2.setDate(1);
      start2.setMonth(start2.getMonth() - 1);
      const daysInPrevMonth = new Date(start2.getFullYear(), start2.getMonth() + 1, 0).getDate();
      start2.setDate(Math.min(day, daysInPrevMonth));
      return resetMs - start2.getTime();
    }
    return QUOTA_WINDOW_MS[prefix];
  }
  function initRender(nextHooks) {
    hooks = { ...hooks, ...nextHooks };
  }
  function currentSpeed() {
    return aggregateSpeed(sessionSamples);
  }
  function updateProgress(prefix, percentage) {
    const clamped = Math.max(0, Math.min(100, percentage));
    const displayPercentage = formatPercentage(clamped, 0);
    panel.lastQuotaPct[prefix] = clamped;
    const target = panel.els?.quota[prefix];
    if (!target) return;
    const color = progressClass(clamped);
    if (target.fill) {
      target.fill.style.width = `${clamped}%`;
      target.fill.className = `ksb-progress-fill ${color}`;
    }
    if (target.pct) {
      target.pct.textContent = `${displayPercentage}%`;
      target.pct.className = `ksb-quota-pct ${color}`;
    }
  }
  function clearProgress(prefix) {
    panel.lastQuotaPct[prefix] = null;
    const target = panel.els?.quota[prefix];
    if (target?.fill) {
      target.fill.style.width = "0%";
      target.fill.className = "ksb-progress-fill ksb-low";
    }
    if (target?.pct) {
      target.pct.textContent = "--";
      target.pct.className = "ksb-quota-pct";
    }
    updateResetText(prefix, null);
  }
  function renderMonthlyQuota() {
    const entry = panel.lastMonthQuota;
    if (!entry) {
      clearProgress("month");
      return;
    }
    updateProgress("month", entry.usedRatio * 100);
    updateResetText("month", parseResetTime(entry.resetAt));
  }
  function updateBalance(wallet, fetchedAt) {
    if (wallet !== void 0) panel.lastWallet = wallet;
    if (fetchedAt) panel.lastWalletFetchedAt = fetchedAt;
    renderStatSlots();
  }
  function balanceSlotEl() {
    const outer = panel.els?.headerStatText;
    if (!outer) return null;
    let el = panel.els.balance;
    if (!el || el.parentElement !== outer) {
      el = document.createElement("span");
      el.className = "ksb-balance";
      el.id = "ksb-balance";
      outer.replaceChildren(el);
      panel.els.balance = el;
    }
    return el;
  }
  function paintBalanceSlot() {
    const element2 = balanceSlotEl();
    if (!element2) return;
    if (panel.lastWalletAccounts.length >= 2) {
      element2.replaceChildren();
      for (const entry of panel.lastWalletAccounts) {
        const yuan = boosterBalanceYuan(entry.wallet);
        const line = document.createElement("span");
        line.className = "ksb-balance-line";
        const name = document.createElement("span");
        name.className = "ksb-balance-name";
        name.textContent = entry.label;
        line.append(name, document.createTextNode(yuan != null ? `\xA5${yuan.toFixed(2)}` : "--"));
        element2.append(line);
      }
      return;
    }
    element2.textContent = STAT_DEFS.balance.value();
  }
  function updateBalanceAccounts(entries) {
    panel.lastWalletAccounts = Array.isArray(entries) ? entries : [];
    if ((panel.widgetConfig.modules.header?.stat || "balance") === "balance") paintBalanceSlot();
  }
  function updateTokenDisplay() {
    if (!panel.els) return;
    if (panel.els.inputTokens) panel.els.inputTokens.textContent = formatTokenCount(totalInputTokens(metrics));
    if (panel.els.outputTokens) panel.els.outputTokens.textContent = formatTokenCount(metrics.outputTokens);
  }
  function updateCacheDisplay() {
    if (!panel.els?.cachePct) return;
    const percentage = cacheReadPercentage(metrics);
    panel.els.cachePct.textContent = percentage != null ? `${formatPercentage(percentage)}%` : "--";
  }
  function updatePerfDisplay() {
    if (!panel.els) return;
    if (panel.els.speedVal) {
      const speed = currentSpeed();
      const hint = speed > 0 ? t("\u6700\u8FD1\u6709\u6548\u6B65\u9AA4\u7684\u52A0\u6743\u8F93\u51FA\u901F\u5EA6") : sessionSamples.length ? t("\u5F53\u524D\u4F1A\u8BDD\u6682\u65E0\u53EF\u7528\u4E8E\u8BA1\u7B97\u901F\u5EA6\u7684\u8017\u65F6\u6837\u672C") : t("\u7B49\u5F85\u6709\u6548\u8017\u65F6\u6837\u672C");
      panel.els.speedVal.textContent = speed > 0 ? `${speed}tok/s` : "--";
      panel.els.speedVal.title = hint;
      panel.els.speedVal.setAttribute("aria-label", `${panel.els.speedVal.textContent}\uFF0C${hint}`);
    }
    if (panel.els.durationSub && panel.els.durationVal) {
      if (metrics.lastDuration > 0) {
        panel.els.durationVal.textContent = fmtDuration(metrics.lastDuration);
        panel.els.durationSub.hidden = false;
      } else {
        panel.els.durationSub.hidden = true;
      }
    }
    if (panel.els.durationValue) {
      panel.els.durationValue.textContent = metrics.lastDuration > 0 ? fmtDuration(metrics.lastDuration) : "--";
    }
  }
  function paintAgentStatus(display) {
    if (!panel.els) return;
    if (panel.els.statusDot) panel.els.statusDot.className = `ksb-status-dot ksb-dot-${statusAppearance(display)}`;
    if (panel.els.agentStatus) panel.els.agentStatus.textContent = statusText(display);
    hooks.petUpdateStatus?.(display);
    hooks.roamPetSetStatus?.(display);
  }
  function getDisplayedAgentStatus() {
    return displayedAgentStatus;
  }
  function resetAgentStatusThrottle() {
    if (pendingStatusTimer) clearTimeout(pendingStatusTimer);
    pendingStatusTimer = null;
    pendingDisplayStatus = null;
    statusMinUntil = 0;
  }
  function setAgentStatus(status) {
    metrics.agentStatus = status;
    if (!panel.els) return;
    const display = panel.quotaAuthRequired && status !== "offline" ? "unauthorized" : status;
    if (display === displayedAgentStatus) {
      pendingDisplayStatus = null;
      if (pendingStatusTimer) {
        clearTimeout(pendingStatusTimer);
        pendingStatusTimer = null;
      }
      paintAgentStatus(display);
      return;
    }
    const wait = statusMinUntil - Date.now();
    if (wait <= 0) {
      displayedAgentStatus = display;
      statusMinUntil = Date.now() + STATUS_MIN_DISPLAY_MS;
      paintAgentStatus(display);
      return;
    }
    pendingDisplayStatus = display;
    if (!pendingStatusTimer) {
      pendingStatusTimer = setTimeout(() => {
        pendingStatusTimer = null;
        if (hooks.isDisposed()) return;
        const next = pendingDisplayStatus;
        pendingDisplayStatus = null;
        if (next == null || next === displayedAgentStatus) return;
        displayedAgentStatus = next;
        statusMinUntil = Date.now() + STATUS_MIN_DISPLAY_MS;
        paintAgentStatus(next);
      }, wait);
    }
  }
  function renderAll() {
    updateTokenDisplay();
    updateCacheDisplay();
    updatePerfDisplay();
    setAgentStatus(metrics.agentStatus);
    renderSparks();
    renderAgents();
    renderExternal();
    renderStatSlots();
  }
  function renderSparks() {
    if (!panel.els?.sparks) return;
    for (const [id, def] of Object.entries(SPARK_DEFS)) {
      const svg = panel.els.sparks[id];
      renderSpark(svg, def.values(), def.fmt, def.marks?.());
    }
  }
  function renderSpark(svg, values, fmt, marks) {
    if (!svg) return;
    const pairs = values.map((v, i) => ({ v, turn: marks?.[i] === true })).filter((p) => Number.isFinite(p.v));
    if (!pairs.length) {
      svg.replaceChildren();
      return;
    }
    const pts = pairs.map((p) => p.v);
    const max = Math.max(...pts);
    const min = Math.min(0, ...pts);
    const range = max - min || 1;
    const W = 100;
    const H = 28;
    const P = 2;
    const n = pts.length;
    const coords = pts.map((v, i) => {
      const x = n === 1 ? W / 2 : P + i / (n - 1) * (W - 2 * P);
      const y = H - P - (v - min) / range * (H - 2 * P);
      return [x, y];
    });
    const rect = svg.getBoundingClientRect();
    const kx = rect.width > 0 ? rect.width / W : 1;
    const ky = rect.height > 0 ? rect.height / H : 1;
    const dot = (x, y, r, cls) => `<circle class="${cls}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(1 / kx).toFixed(4)} ${(1 / ky).toFixed(4)})" r="${r}"/>`;
    const linePoints = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const [lastX, lastY] = coords[n - 1];
    const areaPoints = `${P},${H - P} ${linePoints} ${lastX.toFixed(1)},${H - P}`;
    const spacing = n === 1 ? W - 2 * P : (W - 2 * P) / (n - 1);
    const hits = coords.map(([x, y], i) => {
      const fx = x.toFixed(1);
      const rx = Math.max(0, Math.min(W, x - spacing / 2));
      const rw = Math.max(1, Math.min(W, x + spacing / 2) - rx);
      const label = pairs[i].turn ? t("\u7B2C{n}\u6B65 \xB7 \u672C\u8F6E\u7ED3\u675F", { n: i + 1 }) : t("\u7B2C{n}\u6B65", { n: i + 1 });
      return `<g class="ksb-spark-pt"><line class="ksb-spark-pt-line" x1="${fx}" y1="1" x2="${fx}" y2="27" stroke="url(#${svg.id}-linefade)"/>${dot(x, y, 2.6, "ksb-spark-pt-dot")}<rect class="ksb-spark-hit" x="${rx.toFixed(1)}" y="0" width="${rw.toFixed(1)}" height="28" fill="transparent"><title>${escapeHtml(label)} \xB7 ${escapeHtml(fmt(pts[i]))}</title></rect></g>`;
    }).join("");
    const turnDots = coords.map(([x, y], i) => pairs[i].turn ? dot(x, y, 2.2, "ksb-spark-dot") : "").join("");
    svg.innerHTML = `
    <defs>
      <linearGradient id="${svg.id}-vfade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="currentColor" stop-opacity="1"/>
        <stop offset="1" stop-color="currentColor" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="${svg.id}-linefade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="currentColor" stop-opacity="0"/>
        <stop offset="0.15" stop-color="currentColor" stop-opacity="1"/>
        <stop offset="0.85" stop-color="currentColor" stop-opacity="1"/>
        <stop offset="1" stop-color="currentColor" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="${svg.id}-xfade" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#ffffff" stop-opacity="0"/>
        <stop offset="0.06" stop-color="#ffffff" stop-opacity="1"/>
        <stop offset="0.94" stop-color="#ffffff" stop-opacity="1"/>
        <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
      </linearGradient>
      <mask id="${svg.id}-xmask">
        <rect x="0" y="0" width="100" height="28" fill="url(#${svg.id}-xfade)"/>
      </mask>
    </defs>
    <g mask="url(#${svg.id}-xmask)">
      <polygon class="ksb-spark-area" points="${areaPoints}" fill="url(#${svg.id}-vfade)"/>
      <polyline class="ksb-spark-line" points="${linePoints}"/>
    </g>
    ${turnDots}
    ${dot(lastX, lastY, 2.2, "ksb-spark-dot")}
    ${hits}`;
  }
  function paintChartColumns(columns, maxTokens) {
    panel.els.chartBars.replaceChildren();
    for (const { label, tokens, subTokens } of columns) {
      const mainTokens = tokens - subTokens;
      const col = document.createElement("span");
      col.className = "ksb-chart-col";
      col.title = subTokens > 0 ? t("{date} \xB7 \u4E3B {main} \xB7 \u5B50 {sub}", { date: label, main: formatTokenCount(mainTokens), sub: formatTokenCount(subTokens) }) : `${label} \xB7 ${formatTokenCount(tokens)}`;
      const stack = document.createElement("span");
      stack.className = "ksb-chart-stack";
      if (subTokens > 0 && maxTokens > 0) {
        const subBar = document.createElement("span");
        subBar.className = "ksb-chart-bar sub";
        subBar.style.height = `${subTokens / maxTokens * 100}%`;
        stack.append(subBar);
      }
      const mainBar = document.createElement("span");
      mainBar.className = subTokens > 0 ? "ksb-chart-bar flat" : "ksb-chart-bar";
      mainBar.style.height = `${Math.max(8, maxTokens > 0 ? mainTokens / maxTokens * 100 : 8)}%`;
      stack.append(mainBar);
      col.append(stack);
      panel.els.chartBars.append(col);
    }
  }
  function paintChartHitText(hitPct) {
    const fullText = hitPct ? t("\u7F13\u5B58\u547D\u4E2D {pct}", { pct: hitPct }) : "";
    if (panel.els.chartHitFull) panel.els.chartHitFull.textContent = fullText;
    if (panel.els.chartHitShort) panel.els.chartHitShort.textContent = hitPct || "";
    const box = panel.els.chartHit || panel.els.chartHitFull?.closest?.(".ksb-chart-hit");
    if (box) {
      if (fullText) {
        box.title = fullText;
        box.setAttribute("aria-label", fullText);
      } else {
        box.title = "";
        box.removeAttribute("aria-label");
      }
    }
  }
  function renderChart() {
    if (!panel.els?.chartBars || !panel.els.chartTotal) return;
    const module = panel.els.chartBars.closest(".ksb-module");
    const range = panel.widgetConfig.modules.usageChart?.chartRange || "week";
    if (range === "today") {
      module?.classList.toggle("ksb-cli-required", false);
      if (panel.els.cliLock) panel.els.cliLock.hidden = true;
      if (panel.els.chartRange) panel.els.chartRange.textContent = "";
      if (panel.els.chartLabel) {
        panel.els.chartLabel.textContent = t(CHART_RANGE_LABELS.today);
        panel.els.chartLabel.title = "";
      }
      const now = /* @__PURE__ */ new Date();
      const columns2 = [];
      let hourInput = 0;
      let hourCacheRead = 0;
      let hourTokens = 0;
      for (let h = 0; h <= now.getHours(); h += 1) {
        const d = new Date(now);
        d.setHours(h, 0, 0, 0);
        const bucket = getOwnKey(panel.usageHourlyCache, usageHourKey(d));
        const tokens = bucket ? toNonNegativeInteger(bucket.input) + toNonNegativeInteger(bucket.output) : 0;
        columns2.push({
          label: `${String(h).padStart(2, "0")}:00`,
          tokens,
          subTokens: bucket?.sub ? toNonNegativeInteger(bucket.sub.input) + toNonNegativeInteger(bucket.sub.output) : 0
        });
        hourInput += toNonNegativeInteger(bucket?.input);
        hourCacheRead += toNonNegativeInteger(bucket?.cacheRead);
        hourTokens += tokens;
      }
      const o = panel.todayOverview;
      const hasOverview = Boolean(o && o.loading !== true);
      panel.els.chartTotal.textContent = hasOverview ? formatTokenCount(Number(o.totalTokens) || 0) : hourTokens > 0 ? formatTokenCount(hourTokens) : "--";
      let hitRate = null;
      if (hasOverview) {
        const totalIn = (Number(o.uncachedInput) || 0) + (Number(o.cacheRead) || 0) + (Number(o.cacheWrite) || 0);
        hitRate = totalIn > 0 ? (Number(o.cacheRead) || 0) / totalIn * 100 : null;
      } else if (hourInput > 0) {
        hitRate = hourCacheRead / hourInput * 100;
      }
      const hitPct2 = hitRate != null ? `${formatPercentage(hitRate)}%` : "";
      paintChartHitText(hitPct2);
      const maxTokens2 = Math.max(0, ...columns2.map((c) => c.tokens));
      paintChartColumns(columns2, maxTokens2);
      return;
    }
    module?.classList.toggle("ksb-cli-required", !panel.cliUsageConnected);
    if (panel.els.cliLock) panel.els.cliLock.hidden = panel.cliUsageConnected;
    if (panel.els.chartRange) panel.els.chartRange.textContent = "";
    if (!panel.cliUsageConnected) {
      panel.els.chartTotal.textContent = panel.standaloneMode ? t(STATUS_SHORT[panel.statusLevel] || STATUS_SHORT.loading) : t("\u9700\u8FDE\u63A5");
      paintChartHitText("");
      panel.els.chartBars.replaceChildren();
      return;
    }
    const endKey = usageDayKey(/* @__PURE__ */ new Date());
    let startKey;
    let cycleTitle = "";
    if (range === "cycle") {
      const cycle = panel.billingAnchorDay ? billingCycleRange(panel.billingAnchorDay, /* @__PURE__ */ new Date()) : null;
      if (!cycle) {
        if (panel.els.chartLabel) panel.els.chartLabel.textContent = t(CHART_RANGE_LABELS.cycle);
        panel.els.chartTotal.textContent = t("\u9700\u8BBE\u7F6E\u8D26\u5355\u65E5");
        paintChartHitText("");
        panel.els.chartBars.replaceChildren();
        return;
      }
      startKey = cycle.startKey;
      cycleTitle = `${cycle.startKey} ~ ${cycle.endKey} \xB7 ${t("\u5269 {n} \u5929", { n: cycle.daysLeft })}`;
      if (panel.els.chartRange) {
        panel.els.chartRange.textContent = t("{start}\u5230{end}", {
          start: fmtCycleDate(cycle.startKey),
          end: fmtCycleDate(cycle.nextResetKey)
        });
      }
    } else {
      const days = CHART_RANGE_DAYS[range] || 7;
      const startDate = /* @__PURE__ */ new Date();
      startDate.setDate(startDate.getDate() - (days - 1));
      startKey = usageDayKey(startDate);
    }
    if (panel.els.chartLabel) {
      panel.els.chartLabel.textContent = t(CHART_RANGE_LABELS[range] || CHART_RANGE_LABELS.week);
      panel.els.chartLabel.title = cycleTitle;
    }
    panel.els.chartBars.replaceChildren();
    let sum;
    let columns;
    if (range === "day") {
      columns = [];
      sum = { totalTokens: 0, cacheHitRate: null };
      let input = 0;
      let cacheRead = 0;
      for (let i = 23; i >= 0; i -= 1) {
        const key = usageHourKey(new Date(Date.now() - i * 36e5));
        const bucket = getOwnKey(panel.usageHourlyCache, key);
        const tokens = bucket ? toNonNegativeInteger(bucket.input) + toNonNegativeInteger(bucket.output) : 0;
        columns.push({
          label: `${key.slice(5, 10)} ${key.slice(11)}:00`,
          tokens,
          subTokens: bucket?.sub ? toNonNegativeInteger(bucket.sub.input) + toNonNegativeInteger(bucket.sub.output) : 0
        });
        input += toNonNegativeInteger(bucket?.input);
        cacheRead += toNonNegativeInteger(bucket?.cacheRead);
        sum.totalTokens += tokens;
      }
      sum.cacheHitRate = input > 0 ? cacheRead / input : null;
    } else {
      sum = sumUsageBetween(panel.usageDailyCache, startKey, endKey);
      columns = listDayKeysBetween(startKey, endKey).map((key) => {
        const bucket = getOwnKey(panel.usageDailyCache, key);
        return {
          label: key.slice(5),
          tokens: bucket ? toNonNegativeInteger(bucket.input) + toNonNegativeInteger(bucket.output) : 0,
          subTokens: bucket?.sub ? toNonNegativeInteger(bucket.sub.input) + toNonNegativeInteger(bucket.sub.output) : 0
        };
      });
    }
    panel.els.chartTotal.textContent = sum.totalTokens > 0 ? formatTokenCount(sum.totalTokens) : "--";
    const hitPct = sum.cacheHitRate != null ? `${formatPercentage(sum.cacheHitRate * 100)}%` : "";
    paintChartHitText(hitPct);
    const maxTokens = Math.max(0, ...columns.map((c) => c.tokens));
    paintChartColumns(columns, maxTokens);
  }
  function renderAgents() {
    if (!panel.els?.agentsList) return;
    const hiddenAgents = panel.widgetConfig.modules.agents?.hiddenAgents || [];
    const mainWorking = panel.petTurnActive || PET_ANSWER_STATUSES.includes(metrics.agentStatus);
    const rows = [];
    const pushRow = ({ isMain, totals, working, badge, name, title }) => {
      const hasUsage = totalInputTokens(totals) > 0 || totals.outputTokens > 0;
      if (!hasUsage && !working && !isMain) return;
      const hit = cacheReadPercentage(totals);
      rows.push(`
      <div class="ksb-agent-row${isMain ? " main" : ""}" title="${escapeHtml(title)}">
        <span class="ksb-agent-id">${badge}</span>
        <span class="ksb-agent-model">${escapeHtml(name)}</span>
        <span class="ksb-agent-metric m-in">${formatTokenCount(totalInputTokens(totals))}</span>
        <span class="ksb-agent-metric m-out">${formatTokenCount(totals.outputTokens)}</span>
        <span class="ksb-agent-metric m-hit">${hit != null ? `${formatPercentage(hit)}%` : "--"}</span>
      </div>`);
    };
    if (!hiddenAgents.includes("main")) {
      for (const { model, totals } of agentModelRows("main")) {
        const label = modelDisplayName(model) || t("\u4E3B\u4EE3\u7406");
        pushRow({
          isMain: true,
          totals,
          working: mainWorking,
          badge: `<span class="ksb-agent-badge main${mainWorking ? " on" : ""}">${t("\u4E3B")}</span>`,
          name: label,
          title: `${agentDisplayName("main")} \xB7 ${label}`
        });
      }
    }
    for (const group of subagentModelGroups(hiddenAgents)) {
      const working = group.agents.some((id) => activeSubagents.has(id));
      const label = group.label || t("\u5B50\u4EE3\u7406");
      const name = group.agents.length > 1 ? `${label}\xD7${group.agents.length}` : label;
      const titleLines = group.agents.slice(0, 8).map((id) => `${agentDisplayName(id)} \xB7 ${label}`);
      if (group.agents.length > 8) titleLines.push(t("\u2026\u7B49 {count} \u4E2A", { count: group.agents.length }));
      pushRow({
        isMain: false,
        totals: group.totals,
        working,
        badge: `<span class="ksb-agent-badge sub${working ? " on" : ""}">${t("\u5B50")}</span>`,
        name,
        title: titleLines.join("\n")
      });
    }
    panel.els.agentsList.innerHTML = rows.join("");
  }
  function formatExternalValue(provider) {
    if (provider.error) {
      const age = externalAgeText(provider.fetchedAt);
      if (!age) return { main: t("\u83B7\u53D6\u5931\u8D25"), sub: "", note: provider.error };
      const ok = formatExternalValue({ ...provider, error: "" });
      return {
        main: ok.main,
        sub: ok.sub || age,
        note: [age, provider.error].filter(Boolean).join(" \xB7 ")
      };
    }
    if (provider.kind === "balance") {
      const main = `${provider.currency}${provider.total.toFixed(2)}`;
      return {
        main,
        sub: "",
        note: t("\u8D60\u9001 {granted} \xB7 \u5145\u503C {paid}", { granted: `${provider.currency}${provider.granted.toFixed(2)}`, paid: `${provider.currency}${provider.paid.toFixed(2)}` })
      };
    }
    if (provider.windows?.length) {
      const [first, second] = provider.windows;
      const reset = provider.windows.find((w) => w.resetAt)?.resetAt;
      return {
        main: `${formatPercentage(first.pct)}%`,
        sub: second ? `${second.label} ${formatPercentage(second.pct)}%` : "",
        note: [provider.plan, reset ? t("\u91CD\u7F6E {time}", { time: new Date(reset).toLocaleString() }) : ""].filter(Boolean).join(" \xB7 ")
      };
    }
    return { main: provider.plan || t("\u5DF2\u542F\u7528"), sub: "", note: "" };
  }
  function externalAgeText(at) {
    const ms = Date.now() - Number(at || 0);
    if (!Number.isFinite(ms) || ms < 0 || !at) return "";
    if (ms < 6e4) return t("\u521A\u521A");
    const minutes = Math.floor(ms / 6e4);
    if (minutes < 60) return t("{count} \u5206\u949F\u524D", { count: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return t("{count} \u5C0F\u65F6\u524D", { count: hours });
    return t("{count} \u5929\u524D", { count: Math.floor(hours / 24) });
  }
  function formatResetTime(resetAt) {
    const date = new Date(Number(resetAt));
    if (!Number.isFinite(date.getTime())) return "";
    const hhmm = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    const now = /* @__PURE__ */ new Date();
    const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
    return sameDay ? hhmm : `${date.getMonth() + 1}-${date.getDate()} ${hhmm}`;
  }
  function externalResetText(provider) {
    if (!provider.windows?.length) return "";
    return provider.windows.filter((w) => w.resetAt).map((w) => `${w.label} ${t("\u91CD\u7F6E {time}", { time: formatResetTime(w.resetAt) })}`).join(" \xB7 ");
  }
  function paintExternalHalfStat(visible) {
    if (!panel.els?.externalTitle) return;
    if (panel.widgetConfig.modules.external?.stat === "dsDaily") {
      panel.els.externalTitle.textContent = t(STAT_DEFS.dsDaily.display || STAT_DEFS.dsDaily.label);
      panel.els.externalValue.textContent = STAT_DEFS.dsDaily.value();
      if (panel.els.externalSub) panel.els.externalSub.hidden = true;
      return;
    }
    const first = visible[0];
    panel.els.externalTitle.textContent = first ? first.name : t("\u5916\u90E8\u8D26\u6237");
    if (!first) {
      panel.els.externalValue.textContent = "--";
      panel.els.externalSub.hidden = true;
    } else {
      const formatted = formatExternalValue(first);
      panel.els.externalValue.textContent = formatted.main;
      panel.els.externalSub.textContent = formatted.sub;
      panel.els.externalSub.hidden = !formatted.sub;
    }
  }
  function renderExternal() {
    const hiddenAccounts = panel.widgetConfig.modules.external?.hiddenAccounts || [];
    const visible = panel.externalProviders.filter((p) => !hiddenAccounts.includes(p.id));
    paintExternalHalfStat(visible);
    if (panel.widgetConfig.modules.header?.stat === "dsBalance") renderHeaderStat();
    if (!panel.els?.externalList) return;
    if (!visible.length) {
      const unsupportedCount = panel.externalUnsupported.length;
      const emptyText = panel.standaloneMode ? unsupportedCount ? t("\u5DF2\u914D\u7F6E {count} \u4E2A\u4F9B\u5E94\u5546\uFF0C\u6682\u4E0D\u652F\u6301\u4F59\u989D\u67E5\u8BE2\uFF08\u89C1\u672C\u6A21\u5757\u8BBE\u7F6E\uFF09", { count: unsupportedCount }) : t("\u5728\u5BA2\u6237\u7AEF\u91CC\u6DFB\u52A0\u4F9B\u5E94\u5546\u540E\u81EA\u52A8\u663E\u793A\u4F59\u989D") : t("\u5728\u6269\u5C55\u5F39\u7A97\u4E2D\u914D\u7F6E API Key");
      panel.els.externalList.innerHTML = `<div class="ksb-external-empty">${emptyText}</div>`;
      return;
    }
    const nameCounts = /* @__PURE__ */ Object.create(null);
    for (const p of visible) {
      const name = typeof p?.name === "string" ? p.name : "";
      nameCounts[name] = (getOwnKey(nameCounts, name) || 0) + 1;
    }
    const valueHtml = (provider) => {
      const age = externalAgeText(provider.fetchedAt);
      if (provider.error && !age) return t("\u83B7\u53D6\u5931\u8D25");
      if (provider.kind === "balance") {
        const kind = provider.error ? age : t("API\u4F59\u989D");
        return `<span class="ksb-external-kind">${escapeHtml(kind)}</span><span class="ksb-external-amount">${escapeHtml(provider.currency)}${provider.total.toFixed(2)}</span>`;
      }
      if (provider.windows?.length) {
        return provider.windows.map((w) => `<span class="ksb-external-kind">${escapeHtml(w.label)}</span><span class="ksb-external-amount">${formatPercentage(w.pct)}%</span>`).join('<span class="ksb-external-sep"> \xB7 </span>');
      }
      return provider.plan ? escapeHtml(provider.plan) : t("\u5DF2\u542F\u7528");
    };
    panel.els.externalList.innerHTML = visible.map((provider) => {
      const label = getOwnKey(nameCounts, provider.name) > 1 ? `${escapeHtml(provider.name)} \xB7${escapeHtml(provider.keyTail)}` : escapeHtml(provider.name);
      const formatted = formatExternalValue(provider);
      const resetText = externalResetText(provider);
      return `
        <div class="ksb-external-item">
          <div class="ksb-external-row" title="${label}${formatted.note ? ` \xB7 ${escapeHtml(formatted.note)}` : ""}">
            <span class="ksb-external-name">${label}</span>
            <span class="ksb-external-value${provider.error ? " err" : ""}">${valueHtml(provider)}</span>
          </div>
          ${resetText ? `<div class="ksb-external-reset">${escapeHtml(resetText)}</div>` : ""}
        </div>`;
    }).join("");
  }
  function findDeepSeekExternalProvider() {
    const list2 = Array.isArray(panel.externalProviders) ? panel.externalProviders : [];
    const hidden = panel.widgetConfig.modules.external?.hiddenAccounts || [];
    const isDs = (p) => Boolean(p) && p.provider === "deepseek";
    return list2.find((p) => isDs(p) && !hidden.includes(p.id)) || list2.find(isDs) || null;
  }
  function statMenuOptions() {
    return Object.entries(STAT_DEFS).filter(([key]) => panel.standaloneMode || key !== "dsDaily" && key !== "dsBalance").map(([value, def]) => [
      value,
      def.refreshable ? `${t(def.label)}\uFF08${t("\u624B\u52A8\u5237\u65B0")}\uFF09` : t(def.label)
    ]);
  }
  function dataLinkOptions() {
    return [["none", t("\u65E0\u8DF3\u8F6C")], ["console", t("\u63A7\u5236\u53F0")], ["subscription", t("\u5145\u503C\u9875")], ["deepseek", t("DeepSeek \u4F59\u989D\u9875")]];
  }
  function renderTodayOverview() {
    if (!panel.els || !panel.standaloneMode) return;
    renderHeaderStat();
    renderPetStats();
    renderChart();
    if (panel.widgetConfig.modules.external?.stat === "dsDaily") paintExternalHalfStat([]);
  }
  function renderStatSlots() {
    renderHeaderStat();
    renderPetStats();
    renderTodayOverview();
  }
  function formatClockTime(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  function balanceTooltip(def) {
    const parts = [t(def.label)];
    const link = resolveHeaderDataLink(panel.widgetConfig.modules.header?.stat, panel.widgetConfig.modules.header?.dataLink);
    if (link === "console") parts.push(t("\u6253\u5F00 Kimi Code \u63A7\u5236\u53F0"));
    else if (link === "subscription") parts.push(t("\u67E5\u770B / \u5145\u503C\u989D\u5EA6"));
    else if (link === "deepseek") parts.push(t("\u6253\u5F00 DeepSeek \u4F59\u989D\u9875"));
    const at = panel.lastWalletFetchedAt;
    if (def.refreshable && at) parts.push(`${t("\u6570\u636E\u65F6\u95F4")} ${formatClockTime(at)}\uFF08${t("\u5FEB\u7167")}\uFF09`);
    return parts.join(" \xB7 ");
  }
  function paintStatValue(textEl, def, refreshBtn) {
    if (textEl) textEl.textContent = def.value();
    if (refreshBtn) refreshBtn.hidden = !def.refreshable;
  }
  function renderPetStats() {
    if (!panel.els?.petTotal) return;
    if (panel.cacheHint?.painted) return;
    const def = (hasOwnKey(STAT_DEFS, panel.widgetConfig.modules.pet?.stat) ? STAT_DEFS[panel.widgetConfig.modules.pet?.stat] : null) || STAT_DEFS.daily;
    if (panel.els.petLabel) panel.els.petLabel.textContent = t(def.display || def.label);
    paintStatValue(panel.els.petTotalText || panel.els.petTotal, def, panel.els.petRefresh);
  }
  function renderHeaderStat() {
    if (!panel.els?.headerStatValue) return;
    const key = panel.widgetConfig.modules.header?.stat || "balance";
    const def = (hasOwnKey(STAT_DEFS, key) ? STAT_DEFS[key] : null) || STAT_DEFS.balance;
    if (panel.els.headerStatLabel) panel.els.headerStatLabel.textContent = t(def.display || def.label);
    const linkable = resolveHeaderDataLink(key, panel.widgetConfig.modules.header?.dataLink) !== "none";
    if (panel.els.headerStat) {
      panel.els.headerStat.dataset.link = linkable ? "1" : "";
      panel.els.headerStat.title = balanceTooltip(def);
    }
    if (key === "balance") {
      paintBalanceSlot();
      if (panel.els.headerRefresh) panel.els.headerRefresh.hidden = false;
    } else {
      paintStatValue(panel.els.headerStatText || panel.els.headerStatValue, def, panel.els.headerRefresh);
    }
  }
  function fmtCountdown(diffMs) {
    const totalMin = Math.floor(diffMs / 6e4);
    if (totalMin < 1) return t("\u5373\u5C06\u91CD\u7F6E");
    const hours = Math.floor(totalMin / 60);
    const minutes = totalMin % 60;
    if (hours < 1) return `${totalMin}m`;
    const days = Math.floor(hours / 24);
    const restHours = hours % 24;
    if (days >= 1) return `${days}d${restHours ? `${restHours}h` : ""}`;
    return `${hours}h${minutes ? `${minutes}m` : ""}`;
  }
  function fmtCountdownShort(diffMs) {
    const totalMin = Math.floor(diffMs / 6e4);
    if (totalMin < 1) return t("\u5373\u5C06\u91CD\u7F6E");
    const hours = Math.floor(totalMin / 60);
    if (hours < 1) return `${totalMin}m`;
    const days = Math.floor(hours / 24);
    if (days >= 1) return `${days}d`;
    return `${hours}h`;
  }
  function fmtCountdownLong(diffMs, resetMs) {
    const totalMin = Math.floor(diffMs / 6e4);
    const date = new Date(resetMs);
    const abs = `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    if (totalMin < 1) return `${t("\u5373\u5C06\u91CD\u7F6E")}\uFF08${abs}\uFF09`;
    const hours = Math.floor(totalMin / 60);
    const minutes = totalMin % 60;
    const days = Math.floor(hours / 24);
    const text = days >= 1 ? t("{days}\u5929{hours}\u5C0F\u65F6\u540E\u91CD\u7F6E", { days, hours: hours % 24 }) : hours >= 1 ? t("{hours}\u5C0F\u65F6{minutes}\u5206\u949F\u540E\u91CD\u7F6E", { hours, minutes }) : t("{totalMin}\u5206\u949F\u540E\u91CD\u7F6E", { totalMin });
    return `${text}\uFF08${abs}\uFF09`;
  }
  function fmtResetAbsolute(resetMs, { short = false } = {}) {
    const date = new Date(resetMs);
    const now = /* @__PURE__ */ new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
    if (sameDay) return time;
    const weekday = t(RESET_WEEKDAYS[date.getDay()]);
    return short ? weekday : `${weekday}${time}`;
  }
  function renderQuotaAccounts(prefix, rows) {
    panel.quotaAccountRows[prefix] = (Array.isArray(rows) ? rows : []).map((row) => row && typeof row === "object" ? { ...row, pct: row.pct === "" || row.pct == null ? null : row.pct, resetMs: row.resetMs === "" || row.resetMs == null ? null : row.resetMs } : row);
    const nowMs = Date.now();
    const dueResetMs = panel.quotaAccountRows[prefix].map((row) => row?.resetMs == null || row.resetMs === "" ? NaN : Number(row.resetMs)).filter((ms) => Number.isFinite(ms) && ms <= nowMs);
    if (dueResetMs.length) armQuotaResetRefetch(Math.max(...dueResetMs));
    const container = panel.els?.quota[prefix]?.rows;
    if (!container) return;
    const single = container.parentElement?.querySelector(".ksb-quota-single");
    const multihead = panel.standaloneMode ? container.parentElement?.querySelector(".ksb-quota-multihead") : null;
    const multi = panel.quotaAccountRows[prefix].length >= 2;
    container.hidden = !multi;
    if (single) single.hidden = multi;
    if (multihead) multihead.hidden = !multi;
    container.replaceChildren();
    if (multi) {
      for (const [index, row] of panel.quotaAccountRows[prefix].entries()) {
        container.append(buildQuotaAccountRow(row, index, prefix));
      }
    }
    syncQuotaAccountsVisibility(container.parentElement);
  }
  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS(QUOTA_SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  }
  function buildQuotaRing(pct, color, prefix, resetMs) {
    const wrap = document.createElement("span");
    wrap.className = "ksb-quota-ring";
    const svg = svgEl("svg", { class: "ksb-quota-ring-svg", viewBox: "0 0 32 32", "aria-hidden": "true", focusable: "false" });
    svg.append(
      svgEl("circle", { class: "ksb-quota-ring-track", cx: 16, cy: 16, r: 13 })
    );
    const arc = svgEl("circle", {
      class: `ksb-quota-ring-arc ${color}`,
      cx: 16,
      cy: 16,
      r: 13,
      pathLength: 100,
      "stroke-dasharray": `${pct ?? 0} 100`,
      transform: "rotate(-90 16 16)"
    });
    arc.style.opacity = pct !== null && pct > 0 ? "1" : "0";
    svg.append(arc);
    const pacePct = rowPacePct(prefix, resetMs);
    if (pacePct !== null) {
      svg.append(svgEl("circle", {
        class: "ksb-quota-pace-dot",
        cx: 16,
        cy: 3,
        r: 2.1,
        transform: `rotate(${Math.round(pacePct * 3.6 * 100) / 100} 16 16)`
      }));
    }
    const pctEl = document.createElement("span");
    pctEl.className = `ksb-quota-ring-pct ksb-quota-pct ${color}`;
    pctEl.textContent = pct == null ? "--" : `${formatPercentage(pct, 0)}%`;
    wrap.append(svg, pctEl);
    return wrap;
  }
  function buildQuotaResetEl(diff) {
    const reset = document.createElement("span");
    reset.className = "ksb-reset";
    const full = document.createElement("span");
    full.className = "ksb-reset-full";
    full.textContent = Number.isFinite(diff) ? diff > 0 ? fmtCountdown(diff) : t("\u5373\u5C06\u91CD\u7F6E") : "";
    const short = document.createElement("span");
    short.className = "ksb-reset-short";
    short.textContent = Number.isFinite(diff) ? diff > 0 ? fmtCountdownShort(diff) : t("\u5373\u5C06\u91CD\u7F6E") : "";
    reset.append(full, short);
    return reset;
  }
  function buildQuotaClockIcon() {
    const svg = svgEl("svg", {
      class: "ksb-quota-clock-icon",
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.5,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true"
    });
    svg.append(svgEl("circle", { cx: 8, cy: 8, r: 6 }), svgEl("path", { d: "M8 4.8V8l2.1 1.4" }));
    return svg;
  }
  function buildQuotaAccountRow(row, index, prefix = "5h") {
    const el = document.createElement("div");
    const isActiveRow = row.active === true || Boolean(panel.activeQuotaChannelId) && String(row.id || "") === String(panel.activeQuotaChannelId);
    el.className = isActiveRow ? "ksb-quota-row ksb-quota-row-active" : "ksb-quota-row";
    if (row.id !== void 0 && row.id !== null) el.dataset.qrowId = String(row.id);
    const labelText = row.label || t("\u8D26\u6237 {n}", { n: index + 1 });
    const displayLabel = row.stale === true ? `~${labelText}` : labelText;
    const rawPct = row.pct == null || row.pct === "" ? NaN : Number(row.pct);
    const pct = Number.isFinite(rawPct) ? Math.max(0, Math.min(100, rawPct)) : null;
    const color = pct == null ? "ksb-low" : progressClass(pct);
    const resetMs = row.resetMs == null ? NaN : Number(row.resetMs);
    const diff = Number.isFinite(resetMs) ? resetMs - Date.now() : NaN;
    if (panel.standaloneMode) {
      el.classList.add("ksb-quota-ring-row");
      const meta = document.createElement("div");
      meta.className = "ksb-quota-row-meta";
      const label = document.createElement("span");
      label.className = "ksb-quota-row-label";
      label.textContent = displayLabel;
      const sub = document.createElement("span");
      sub.className = "ksb-quota-row-sub";
      sub.append(buildQuotaClockIcon(), buildQuotaResetEl(diff));
      meta.append(label, sub);
      el.append(buildQuotaRing(pct, color, prefix, resetMs), meta);
    } else {
      const label = document.createElement("span");
      label.className = "ksb-quota-row-label";
      label.textContent = displayLabel;
      el.append(label);
      const progress = document.createElement("span");
      progress.className = "ksb-progress";
      const fill = document.createElement("div");
      fill.className = `ksb-progress-fill ${color}`;
      fill.style.width = `${pct ?? 0}%`;
      progress.append(fill);
      const pacePct = rowPacePct(prefix, resetMs);
      if (pacePct !== null) {
        const tick = document.createElement("span");
        tick.className = "ksb-pace";
        tick.style.left = `${pacePct}%`;
        tick.hidden = false;
        progress.append(tick);
      }
      el.append(progress);
      const pctEl = document.createElement("span");
      pctEl.className = `ksb-quota-pct ${color}`;
      pctEl.textContent = pct == null ? "--" : `${formatPercentage(pct, 0)}%`;
      el.append(pctEl, buildQuotaResetEl(diff));
    }
    if (row.needsReauth === true) {
      const hint = document.createElement("span");
      hint.className = "ksb-quota-row-reauth";
      hint.textContent = t("\u9700\u91CD\u65B0\u6388\u6743");
      el.append(hint);
    }
    el.title = row.needsReauth === true ? `${labelText} \xB7 ${t("\u9700\u91CD\u65B0\u6388\u6743")}` : Number.isFinite(resetMs) ? `${labelText} \xB7 ${fmtCountdownLong(Math.max(diff, 0), resetMs)}${quotaRowAgeSuffix(row)}` : labelText;
    return el;
  }
  function rowPacePct(prefix, resetMs) {
    const windowMs = paceWindowMs(prefix, resetMs);
    const diff = Number.isFinite(resetMs) ? resetMs - Date.now() : NaN;
    if (!Number.isFinite(diff) || !Number.isFinite(windowMs) || diff > windowMs) return null;
    return Math.max(0, Math.min(1, 1 - diff / windowMs)) * 100;
  }
  function quotaRowAgeSuffix(row) {
    const age = row.fetchedAt ? externalAgeText(row.fetchedAt) : "";
    return age ? ` \xB7 ${t("\uFF08{age}\u66F4\u65B0\uFF09", { age }).trim()}` : "";
  }
  function armQuotaResetRefetch(resetMs) {
    if (resetRefetchTimer) return;
    const diff = Number(resetMs) - Date.now();
    if (!Number.isFinite(diff) || diff > 0) return;
    resetRefetchTimer = setTimeout(() => {
      resetRefetchTimer = null;
      hooks.onQuotaReset?.();
    }, QUOTA_RESET_REFETCH_DELAY_MS);
  }
  function updateResetText(prefix, resetMs) {
    panel.quotaResetAt[prefix] = resetMs;
    updatePaceTick(prefix);
    const element2 = panel.els?.quota[prefix]?.reset;
    if (!element2) return;
    const full = element2.querySelector(".ksb-reset-full");
    const short = element2.querySelector(".ksb-reset-short");
    const useAbsolute = panel.widgetConfig.modules[PACE_MODULE_IDS[prefix]]?.resetFormat === "absolute";
    element2.classList.toggle("ksb-abs", useAbsolute);
    if (!Number.isFinite(resetMs)) {
      if (full) full.textContent = "";
      if (short) short.textContent = "";
      setResetTooltip(prefix, "");
      return;
    }
    const diff = resetMs - Date.now();
    if (full) {
      full.textContent = diff > 0 ? useAbsolute ? fmtResetAbsolute(resetMs) : fmtCountdown(diff) : t("\u5373\u5C06\u91CD\u7F6E");
    }
    if (short) {
      short.textContent = diff > 0 ? useAbsolute ? fmtResetAbsolute(resetMs, { short: true }) : fmtCountdownShort(diff) : t("\u5373\u5C06\u91CD\u7F6E");
    }
    setResetTooltip(prefix, fmtCountdownLong(Math.max(diff, 0), resetMs));
    armQuotaResetRefetch(resetMs);
  }
  function updatePaceTick(prefix) {
    const tick = panel.els?.quota[prefix]?.pace;
    if (!tick) return;
    if (panel.widgetConfig.modules[PACE_MODULE_IDS[prefix]]?.pace === false) {
      tick.hidden = true;
      return;
    }
    const resetMs = panel.quotaResetAt[prefix];
    const windowMs = paceWindowMs(prefix, resetMs);
    const diff = Number.isFinite(resetMs) ? resetMs - Date.now() : NaN;
    if (!Number.isFinite(diff) || !Number.isFinite(windowMs) || diff > windowMs) {
      tick.hidden = true;
      return;
    }
    const elapsed = Math.max(0, Math.min(1, 1 - diff / windowMs));
    tick.style.left = `${elapsed * 100}%`;
    tick.hidden = false;
  }
  function setResetTooltip(prefix, text) {
    const group = panel.els?.quota[prefix]?.pct?.closest(".ksb-quota-group");
    if (group) group.title = text;
  }
  function disposeRender() {
    if (pendingStatusTimer) clearTimeout(pendingStatusTimer);
    pendingStatusTimer = null;
    pendingDisplayStatus = null;
    sparkResizeObserver.disconnect();
    if (sparkResizeRaf) cancelAnimationFrame(sparkResizeRaf);
    sparkResizeRaf = 0;
    if (resetRefetchTimer) clearTimeout(resetRefetchTimer);
    resetRefetchTimer = null;
  }
  var STATUS_MIN_DISPLAY_MS, CHART_RANGE_DAYS, CHART_RANGE_LABELS, QUOTA_WINDOW_MS, PACE_MODULE_IDS, metrics, sessionSamples, turnDurations, activeSubagents, hooks, displayedAgentStatus, statusMinUntil, pendingDisplayStatus, pendingStatusTimer, SPARK_DEFS, sparkResizeRaf, sparkResizeObserver, STAT_DEFS, RESET_WEEKDAYS, QUOTA_SVG_NS, QUOTA_RESET_REFETCH_DELAY_MS, resetRefetchTimer;
  var init_render = __esm({
    "src/content/render.js"() {
      init_metrics();
      init_panel_state();
      init_quota_accounts_visibility();
      init_status_copy();
      init_utils();
      init_i18n();
      STATUS_MIN_DISPLAY_MS = 1500;
      CHART_RANGE_DAYS = { day: 1, week: 7, month: 30 };
      CHART_RANGE_LABELS = { today: "\u4ECA\u65E5\u6D88\u8017", day: "24h\u6D88\u8017", week: "7d\u6D88\u8017", month: "30d\u6D88\u8017", cycle: "\u672C\u8D26\u671F" };
      QUOTA_WINDOW_MS = { "5h": 300 * 6e4, week: 7 * 24 * 36e5 };
      PACE_MODULE_IDS = { "5h": "quota5h", week: "quotaWeek", month: "quotaMonth" };
      ({
        metrics,
        sessionSamples,
        turnDurations,
        activeSubagents
      } = panel);
      hooks = {
        isDisposed: () => false,
        petUpdateStatus: null,
        roamPetSetStatus: null,
        onQuotaReset: null
      };
      displayedAgentStatus = "";
      statusMinUntil = 0;
      pendingDisplayStatus = null;
      pendingStatusTimer = null;
      registerSessionSwitchHooks({ resetAgentStatusThrottle });
      SPARK_DEFS = {
        input: { values: () => sessionSamples.map((s) => s.input), fmt: (v) => formatTokenCount(v), marks: () => sessionSamples.map((s) => s.turnEnd === true) },
        output: { values: () => sessionSamples.map((s) => s.output), fmt: (v) => formatTokenCount(v), marks: () => sessionSamples.map((s) => s.turnEnd === true) },
        cache: { values: () => sessionSamples.map((s) => s.cachePct), fmt: (v) => `${formatPercentage(v)}%`, marks: () => sessionSamples.map((s) => s.turnEnd === true) },
        speed: { values: () => sessionSamples.map((s) => s.speed), fmt: (v) => `${v}tok/s`, marks: () => sessionSamples.map((s) => s.turnEnd === true) },
        duration: { values: () => turnDurations, fmt: (v) => fmtDuration(v) }
      };
      sparkResizeRaf = 0;
      sparkResizeObserver = new ResizeObserver(() => {
        if (sparkResizeRaf) return;
        sparkResizeRaf = requestAnimationFrame(() => {
          sparkResizeRaf = 0;
          renderSparks();
        });
      });
      STAT_DEFS = {
        daily: {
          label: "\u4ECA\u65E5\u6D88\u8017",
          value: () => {
            if (!panel.cliUsageConnected) {
              return panel.standaloneMode ? t(STATUS_SHORT[panel.statusLevel] || STATUS_SHORT.loading) : t("\u9700\u8FDE\u63A5 CLI");
            }
            const bucket = getOwnKey(panel.usageDailyCache, usageDayKey(/* @__PURE__ */ new Date()));
            const total = bucket ? toNonNegativeInteger(bucket.input) + toNonNegativeInteger(bucket.output) : 0;
            return total > 0 ? formatTokenCount(total) : "--";
          }
        },
        dsDaily: {
          label: "DeepSeek \u4ECA\u65E5",
          display: "DS \u4ECA\u65E5",
          value: () => {
            const o = panel.todayOverview;
            if (!o || o.loading === true) return "--";
            const yuan = (Number(o.dsCostNano) || 0) / 1e9;
            return `${getLocale() === "en" ? "~" : "\u7EA6"}\xA5${yuan.toFixed(2)}`;
          }
        },
        dsBalance: {
          label: "DeepSeek \u4F59\u989D",
          display: "DS \u4F59\u989D",
          value: () => {
            const ds = findDeepSeekExternalProvider();
            return ds ? formatExternalValue(ds).main : "--";
          }
        },
        input: { label: "\u8F93\u5165", value: () => formatTokenCount(totalInputTokens(metrics)) },
        output: { label: "\u8F93\u51FA", value: () => formatTokenCount(metrics.outputTokens) },
        cache: {
          label: "\u7F13\u5B58\u547D\u4E2D",
          value: () => {
            const pct = cacheReadPercentage(metrics);
            return pct != null ? `${formatPercentage(pct)}%` : "--";
          }
        },
        speed: {
          label: "\u901F\u5EA6",
          value: () => {
            const speed = currentSpeed();
            return speed > 0 ? `${speed}tok/s` : "--";
          }
        },
        balance: {
          label: "\u52A0\u6CB9\u5305\u4F59\u989D",
          display: "\u4F59\u989D",
          refreshable: true,
          value: () => {
            const yuan = boosterBalanceYuan(panel.lastWallet);
            return yuan != null ? `\xA5${yuan.toFixed(2)}` : t("\u4F59\u989D --");
          }
        }
      };
      panel.todayOverviewListener = renderTodayOverview;
      RESET_WEEKDAYS = ["\u5468\u65E5", "\u5468\u4E00", "\u5468\u4E8C", "\u5468\u4E09", "\u5468\u56DB", "\u5468\u4E94", "\u5468\u516D"];
      QUOTA_SVG_NS = "http://www.w3.org/2000/svg";
      QUOTA_RESET_REFETCH_DELAY_MS = 15e3;
      resetRefetchTimer = null;
    }
  });

  // src/pet/panel-avatar-sprite.js
  function stateColumns(def) {
    if (def.steps) {
      const cols = /* @__PURE__ */ new Set();
      for (const s of def.steps) cols.add(s.col);
      for (const s of def.loopSteps || []) cols.add(s.col);
      return [...cols];
    }
    const start2 = def.start || 0;
    const count = Math.min(COLS - start2, def.durations.length);
    return Array.from({ length: count }, (_, i) => start2 + i);
  }
  function stateStep(def, index) {
    if (def.steps) {
      if (index < def.steps.length) return def.steps[index];
      const loop = def.loopSteps || [];
      return loop[(index - def.steps.length) % loop.length];
    }
    return { col: (def.start || 0) + index, ms: def.durations[index] };
  }
  function medianNumber(values) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const m = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    return Number(m.toFixed(4));
  }
  function computeFrameSizeCompensation(box, refSize, cellW = CELL_W, cellH = CELL_H, limits = null) {
    const fallback = { scale: 1, txPct: 0, tyPct: 0, transform: "none" };
    if (!box || !refSize) return fallback;
    const nums = [box.minX, box.maxX, box.minY, box.maxY, refSize.width, refSize.height, cellW, cellH].map(Number);
    if (!nums.every((n) => Number.isFinite(n))) return fallback;
    const [minX, maxX, minY, maxY, refW, refH, cw, ch] = nums;
    if (minX < 0 || maxX < minX || maxX >= cw || minY < 0 || maxY < minY || maxY >= ch) return fallback;
    if (!(refW > 0) || !(refH > 0) || !(cw > 0) || !(ch > 0)) return fallback;
    const maxScale = Number.isFinite(limits?.maxScale) && limits.maxScale > 0 ? limits.maxScale : NORM_SCALE_MAX;
    const maxWidthGrowth = Number.isFinite(limits?.maxWidthGrowth) && limits.maxWidthGrowth > 0 ? limits.maxWidthGrowth : NORM_MAX_W_GROWTH;
    const bh = maxY - minY + 1;
    const bw = maxX - minX + 1;
    const sByDiag = Math.hypot(refW, refH) / Math.hypot(bw, bh);
    const sByWCap = refW * maxWidthGrowth / bw;
    const s = Math.min(maxScale, sByWCap, Math.max(NORM_SCALE_MIN, sByDiag));
    let scale = Math.floor(s * 1e4) / 1e4;
    if (!(scale > 0)) return fallback;
    if (bw * scale > refW * maxWidthGrowth) scale = Number((scale - 1e-4).toFixed(4));
    if (!(scale > 0) || bw * scale > refW * maxWidthGrowth + 1e-9) return fallback;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const txPct = Number((-scale * (cx - cw / 2) / cw * 100).toFixed(4));
    const tyPct = Number((-scale * (cy - ch / 2) / ch * 100).toFixed(4));
    if (!Number.isFinite(txPct) || !Number.isFinite(tyPct)) return fallback;
    return { scale, txPct, tyPct, transform: `translate(${txPct}%, ${tyPct}%) scale(${scale})` };
  }
  function framePairMeanDiff(data, cw, row, colA, colB) {
    let sum = 0;
    let count = 0;
    const rowBase = row * CELL_H;
    for (let y = 0; y < CELL_H; y++) {
      const lineBase = (rowBase + y) * cw;
      for (let x = 0; x < CELL_W; x++) {
        const ia = (lineBase + colA * CELL_W + x) * 4;
        const ib = (lineBase + colB * CELL_W + x) * 4;
        const opaqueA = data[ia + 3] >= 128;
        const opaqueB = data[ib + 3] >= 128;
        if (!opaqueA && !opaqueB) continue;
        if (opaqueA && opaqueB) {
          sum += Math.abs(data[ia] - data[ib]) + Math.abs(data[ia + 1] - data[ib + 1]) + Math.abs(data[ia + 2] - data[ib + 2]);
        } else {
          sum += 3 * 255;
        }
        count += 1;
      }
    }
    return count > 0 ? sum / count / 3 : 0;
  }
  function hasRepeatedRunHalf(data, cw, row) {
    for (let col = 0; col < COLS / 2; col++) {
      if (framePairMeanDiff(data, cw, row, col, col + COLS / 2) >= RUN_REPEAT_MAE_LIMIT) return false;
    }
    return true;
  }
  function digest128Hex(str) {
    let a = 2166136261, b = 2654435761, c = 2246822519, d = 3266489917;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      a = Math.imul(a ^ code, 16777619);
      b = Math.imul(b ^ code + (i & 255), 16777619);
      c = Math.imul(c ^ code + (i >> 8 & 255), 2246822507);
      d = Math.imul(d ^ code + (i >> 16 & 255), 3266489909);
    }
    a = Math.imul(a ^ a >>> 16, 2246822507);
    b = Math.imul(b ^ b >>> 16, 3266489909);
    c = Math.imul(c ^ c >>> 15, 668265263);
    d = Math.imul(d ^ d >>> 15, 374761393);
    return [a, b, c, d].map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("");
  }
  function spriteCacheKey(src) {
    const url = src || "";
    if (!url.startsWith("data:") && url.length <= 512) return url;
    return `${url.length}:${digest128Hex(url)}`;
  }
  function measureSpriteFrameMetrics(img) {
    if (typeof window === "undefined" || typeof window.HTMLElement !== "function" || !(img instanceof window.HTMLElement)) {
      return null;
    }
    const cacheKey = spriteCacheKey(img.src || "");
    if (spriteMetricsCache.has(cacheKey)) {
      const hit = spriteMetricsCache.get(cacheKey);
      spriteMetricsCache.delete(cacheKey);
      spriteMetricsCache.set(cacheKey, hit);
      return hit;
    }
    let result = null;
    try {
      const doc = img.ownerDocument || window.document;
      const cw = img.width || CELL_W * COLS;
      const ch = img.height || CELL_H * 9;
      if (cw === CELL_W * COLS && ch % CELL_H === 0) {
        const canvas = doc.createElement("canvas");
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(img, 0, 0, cw, ch);
          const data = ctx.getImageData(0, 0, cw, ch).data;
          const boxes = {};
          for (const [name, def] of Object.entries(STATES)) {
            const list2 = new Array(COLS).fill(null);
            const cols = name === "running-right" ? Array.from({ length: COLS }, (_, i) => i) : stateColumns(def);
            for (const col of cols) {
              let minX = CELL_W, minY = CELL_H, maxX = -1, maxY = -1;
              const baseX = col * CELL_W;
              const baseY = def.row * CELL_H;
              for (let y = baseY; y < baseY + CELL_H; y++) {
                for (let x = baseX; x < baseX + CELL_W; x++) {
                  if (data[(y * cw + x) * 4 + 3] >= 128) {
                    const lx = x - baseX;
                    const ly = y - baseY;
                    if (lx < minX) minX = lx;
                    if (lx > maxX) maxX = lx;
                    if (ly < minY) minY = ly;
                    if (ly > maxY) maxY = ly;
                  }
                }
              }
              list2[col] = maxX >= 0 ? { minX, minY, maxX, maxY } : null;
            }
            boxes[name] = list2;
          }
          const idleBoxes = (boxes.idle || []).filter(Boolean);
          if (idleBoxes.length) {
            const refSize = {
              width: medianNumber(idleBoxes.map((b) => b.maxX - b.minX + 1)),
              height: medianNumber(idleBoxes.map((b) => b.maxY - b.minY + 1))
            };
            const runBoxes = (boxes["running-right"] || []).filter(Boolean);
            const runHeight = medianNumber(runBoxes.map((b) => b.maxY - b.minY + 1));
            const tallRunRow = runBoxes.length >= 6 && runHeight >= refSize.height * 0.8;
            const shortDistinctRow = runBoxes.length === COLS && !hasRepeatedRunHalf(data, cw, STATES["running-right"].row);
            const fullRunRow = tallRunRow || shortDistinctRow;
            result = { refSize, boxes, fullRunRow };
          }
        }
      }
    } catch {
      result = null;
    }
    if (spriteMetricsCache.size >= NORM_CACHE_LIMIT && !spriteMetricsCache.has(cacheKey)) {
      spriteMetricsCache.delete(spriteMetricsCache.keys().next().value);
    }
    spriteMetricsCache.set(cacheKey, result);
    return result;
  }
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("spritesheet load failed: " + src));
      im.src = src;
    });
  }
  async function createPanelPet(opts) {
    const imageUrl = opts && opts.imageUrl;
    if (!imageUrl) throw new Error("PanelPet: imageUrl is required");
    const scale = Number.isFinite(opts?.scale) && opts.scale > 0 ? opts.scale : 1;
    const viewW = CELL_W * scale;
    const viewH = CELL_H * scale;
    const img = await loadImage(imageUrl);
    const rows = Math.floor(img.height / CELL_H);
    if (img.width !== CELL_W * COLS || img.height % CELL_H !== 0 || rows < 9) {
      throw new Error(`PanelPet: unexpected atlas size ${img.width}x${img.height}`);
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const normMetrics = measureSpriteFrameMetrics(img);
    const playStates = { ...STATES };
    if (normMetrics?.fullRunRow) {
      playStates["running-right"] = {
        ...STATES["running-right"],
        start: 0,
        durations: RUN_FULL_ROW_DURATIONS
      };
    }
    const el = document.createElement("div");
    el.className = "ksb-panel-pet";
    el.style.cssText = `position:relative;width:${viewW}px;height:${viewH}px;margin:0;padding:0;background-image:url("${imageUrl.replace(/"/g, "%22")}");background-repeat:no-repeat;background-size:${CELL_W * COLS * scale}px auto;transform-origin:50% 50%;image-rendering:pixelated;image-rendering:crisp-edges;user-select:none;-webkit-user-select:none;`;
    let timer = null;
    let timerActive = false;
    let frame = 0;
    let current = "idle";
    let loopCurrent = true;
    let base = "idle";
    let pending = [];
    let frozen = false;
    let destroyed = false;
    function showFrame() {
      const def = playStates[current];
      const step = stateStep(def, frame);
      el.style.backgroundPosition = `${-step.col * CELL_W * scale}px ${-def.row * CELL_H * scale}px`;
      if (normMetrics) {
        const rowBoxes = normMetrics.boxes[current] || [];
        el.style.transform = computeFrameSizeCompensation(
          rowBoxes[step.col] || null,
          normMetrics.refSize,
          CELL_W,
          CELL_H,
          def.fit
        ).transform;
      }
    }
    function scheduleNext() {
      if (timer) clearTimeout(timer);
      timer = null;
      timerActive = false;
      if (destroyed || reduced) return;
      if (frozen && current === base) return;
      timerActive = true;
      timer = setTimeout(tick, stateStep(playStates[current], frame).ms);
    }
    function enter(name, { loop = false } = {}) {
      const def = playStates[name];
      if (!def) return;
      if (reduced && name !== "idle") return;
      current = name;
      loopCurrent = loop;
      frame = 0;
      showFrame();
      scheduleNext();
    }
    function tick() {
      timerActive = false;
      const def = playStates[current];
      if (def.steps) {
        const total = def.steps.length + (def.loopSteps || []).length;
        frame = frame + 1 < total ? frame + 1 : def.steps.length;
        showFrame();
        scheduleNext();
        return;
      }
      frame += 1;
      if (frame >= def.durations.length) {
        if (loopCurrent) {
          frame = 0;
        } else if (pending.length > 0) {
          enter(pending.shift(), { loop: false });
          return;
        } else {
          enter(base, { loop: true });
          return;
        }
      }
      showFrame();
      scheduleNext();
    }
    function playChain(names) {
      if (destroyed || !Array.isArray(names) || !names.length) return;
      pending = names.slice(1);
      enter(names[0], { loop: false });
    }
    let agentStatus = "idle";
    function setStatus2(status) {
      if (destroyed) return;
      const next = typeof status === "string" && AGENT_STATE_MAP[status] ? status : "idle";
      if (next === agentStatus) return;
      agentStatus = next;
      const dead = DEAD_STATUSES.includes(next);
      el.classList.toggle("ksb-panel-pet-dim", dead);
      frozen = dead;
      const prevBase = base;
      base = dead ? "idle" : AGENT_STATE_MAP[next];
      if (reduced) return;
      if (dead) {
        playChain(["failed"]);
        return;
      }
      if (!loopCurrent) return;
      if (base === prevBase && current === base && timerActive) return;
      pending = [];
      enter(base, { loop: true });
    }
    function resetForSessionSwitch2() {
      if (destroyed) return;
      pending = [];
      frozen = false;
      el.classList.remove("ksb-panel-pet-dim");
      agentStatus = "";
      if (!reduced) enter(base, { loop: true });
    }
    if (reduced) {
      current = "idle";
      frame = 0;
      showFrame();
    } else {
      enter(base, { loop: true });
    }
    function destroy() {
      if (destroyed) return;
      destroyed = true;
      if (timer) clearTimeout(timer);
      timer = null;
      timerActive = false;
      pending = [];
      el.remove();
    }
    return { el, setStatus: setStatus2, playChain, resetForSessionSwitch: resetForSessionSwitch2, destroy };
  }
  var CELL_W, CELL_H, COLS, RUN_FULL_ROW_DURATIONS, RUN_REPEAT_MAE_LIMIT, STATES, AGENT_STATE_MAP, DEAD_STATUSES, NORM_SCALE_MIN, NORM_SCALE_MAX, NORM_MAX_W_GROWTH, NORM_CACHE_LIMIT, spriteMetricsCache;
  var init_panel_avatar_sprite = __esm({
    "src/pet/panel-avatar-sprite.js"() {
      "use strict";
      CELL_W = 192;
      CELL_H = 208;
      COLS = 8;
      RUN_FULL_ROW_DURATIONS = [110, 110, 110, 110, 110, 110, 110, 110];
      RUN_REPEAT_MAE_LIMIT = 20;
      STATES = {
        idle: { row: 0, durations: [1680, 660, 660, 840, 840, 1920] },
        "running-right": {
          row: 1,
          start: 1,
          durations: [140, 140, 140],
          fit: { maxScale: 1.4, maxWidthGrowth: 1.2 }
        },
        "running-left": {
          row: 2,
          durations: [120, 120, 120, 120, 120, 120, 120, 220],
          fit: { maxScale: 1.2, maxWidthGrowth: 1.16 }
        },
        waving: { row: 3, durations: [140, 140, 140, 280] },
        jumping: {
          row: 4,
          durations: [140, 140, 140, 140, 280],
          fit: { maxScale: 1.2, maxWidthGrowth: 1.18 }
        },
        failed: { row: 5, durations: [140, 140, 140, 140, 140, 140, 140, 240] },
        waiting: { row: 6, durations: [150, 150, 150, 150, 150, 260] },
        running: { row: 7, durations: [120, 120, 120, 120, 120, 220] },
        review: { row: 8, durations: [150, 150, 150, 150, 150, 280] }
      };
      AGENT_STATE_MAP = {
        idle: "idle",
        thinking: "running",
        executing: "running-right",
        replying: "review",
        subagent: "waving",
        ratelimit: "failed",
        offline: "failed",
        unauthorized: "failed"
      };
      DEAD_STATUSES = ["offline", "unauthorized"];
      NORM_SCALE_MIN = 0.86;
      NORM_SCALE_MAX = 1.14;
      NORM_MAX_W_GROWTH = 1.12;
      NORM_CACHE_LIMIT = 8;
      spriteMetricsCache = /* @__PURE__ */ new Map();
    }
  });

  // src/pet/sprites.js
  function loadImage2(src) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("spritesheet load failed: " + src));
      im.src = src;
    });
  }
  async function create(opts) {
    const imageUrl = opts && opts.imageUrl;
    if (!imageUrl) throw new Error("CodexRoamPet: imageUrl is required");
    const onPositionChange = typeof opts?.onPositionChange === "function" ? opts.onPositionChange : null;
    const zIndex = Number.isFinite(opts?.zIndex) ? opts.zIndex : 9998;
    const scale = DISPLAY_BASE_SCALE * (Number.isFinite(opts?.scale) && opts.scale > 0 ? opts.scale : 1);
    const viewW = Math.round(CELL_W2 * scale);
    const viewH = Math.round(CELL_H2 * scale);
    const img = await loadImage2(imageUrl);
    const rows = Math.floor(img.height / CELL_H2);
    if (img.width !== CELL_W2 * COLS2 || img.height % CELL_H2 !== 0 || rows < 9) {
      throw new Error(`CodexRoamPet: unexpected atlas size ${img.width}x${img.height}`);
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const el = document.createElement("div");
    el.className = "codex-roam-pet";
    el.style.cssText = `position:fixed;z-index:${zIndex};width:${viewW}px;height:${viewH}px;margin:0;padding:0;background-image:url("${imageUrl.replace(/"/g, "%22")}");background-repeat:no-repeat;background-size:${CELL_W2 * COLS2 * scale}px auto;image-rendering:pixelated;image-rendering:crisp-edges;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;`;
    document.body.appendChild(el);
    let posX = null;
    let posY = null;
    function applyPosition() {
      if (posX === null) {
        el.style.right = `${DEFAULT_POS.right}px`;
        el.style.bottom = `${DEFAULT_POS.bottom}px`;
        el.style.left = "auto";
        el.style.top = "auto";
        return;
      }
      el.style.left = `${Math.round(posX)}px`;
      el.style.top = `${Math.round(posY)}px`;
      el.style.right = "auto";
      el.style.bottom = "auto";
    }
    function clampPos(x, y) {
      return [
        Math.min(Math.max(x, 0), Math.max(0, window.innerWidth - viewW)),
        Math.min(Math.max(y, 0), Math.max(0, window.innerHeight - viewH))
      ];
    }
    if (opts?.position && Number.isFinite(opts.position.x) && Number.isFinite(opts.position.y)) {
      [posX, posY] = clampPos(opts.position.x, opts.position.y);
    }
    applyPosition();
    let timer = null;
    let timerActive = false;
    let destroyed = false;
    let frame = 0;
    let current = "idle";
    let loopCurrent = true;
    let base = "idle";
    let pending = [];
    let frozen = false;
    function showFrame() {
      const def = STATES2[current];
      el.style.backgroundPosition = `${-frame * CELL_W2 * scale}px ${-def.row * CELL_H2 * scale}px`;
    }
    function scheduleNext() {
      if (timer) clearTimeout(timer);
      timerActive = false;
      if (reduced) return;
      if (frozen && current === base) return;
      timerActive = true;
      timer = setTimeout(tick, STATES2[current].durations[frame]);
    }
    function enter(name, { loop = false } = {}) {
      const def = STATES2[name];
      if (!def) return;
      if (reduced && name !== "idle") return;
      current = name;
      loopCurrent = loop;
      frame = 0;
      showFrame();
      scheduleNext();
    }
    function tick() {
      timerActive = false;
      if (dragging && performance.now() - dragLastMoveTs > DRAG_FREEZE_MS) {
        timerActive = true;
        timer = setTimeout(tick, DRAG_FREEZE_POLL_MS);
        return;
      }
      const def = STATES2[current];
      frame += 1;
      if (frame >= def.durations.length) {
        if (loopCurrent) {
          frame = 0;
        } else if (pending.length > 0) {
          enter(pending.shift(), { loop: false });
          return;
        } else if (dragging) {
          frame = def.durations.length - 1;
          showFrame();
          return;
        } else {
          enter(base, { loop: true });
          return;
        }
      }
      showFrame();
      scheduleNext();
    }
    function playChain(names) {
      if (destroyed) return;
      pending = names.slice(1);
      enter(names[0], { loop: false });
    }
    let agentStatus = "idle";
    function setStatus2(status) {
      if (destroyed) return;
      const next = typeof status === "string" && AGENT_STATE_MAP2[status] ? status : "idle";
      if (next === agentStatus) return;
      const prevBusy = BUSY_STATUSES.includes(agentStatus);
      agentStatus = next;
      const dead = DEAD_STATUSES2.includes(next);
      el.classList.toggle("codex-roam-pet-dim", dead);
      frozen = dead;
      const prevBase = base;
      base = dead ? "idle" : AGENT_STATE_MAP2[next];
      if (reduced || dragging) return;
      if (dead) {
        playChain(["failed"]);
        return;
      }
      if (prevBusy && next === "idle") {
        playChain(["review"]);
        return;
      }
      if (base === prevBase && current === base && timerActive) return;
      pending = [];
      enter(base, { loop: true });
    }
    let dragging = false;
    let hoverCooldownUntil = 0;
    let hoverDwellTimer = null;
    let dragOffsetX = 0;
    let dragOffsetY = 0;
    let dragLastX = 0;
    let dragLastY = 0;
    let dragLastMoveTs = 0;
    let dragDir = "";
    let dragAccumX = 0;
    let dragAccumY = 0;
    function onPointerEnter() {
      if (reduced || dragging || frozen) return;
      if (Date.now() < hoverCooldownUntil) return;
      if (hoverDwellTimer) clearTimeout(hoverDwellTimer);
      hoverDwellTimer = setTimeout(() => {
        hoverDwellTimer = null;
        if (dragging) return;
        hoverCooldownUntil = Date.now() + HOVER_COOLDOWN_MS;
        playChain(["jumping"]);
      }, HOVER_DWELL_MS);
    }
    function onPointerLeave() {
      if (hoverDwellTimer) {
        clearTimeout(hoverDwellTimer);
        hoverDwellTimer = null;
      }
    }
    function onPointerDown(event2) {
      if (dragging) return;
      dragging = true;
      try {
        el.setPointerCapture(event2.pointerId);
      } catch (e) {
      }
      const rect = el.getBoundingClientRect();
      dragOffsetX = event2.clientX - rect.left;
      dragOffsetY = event2.clientY - rect.top;
      dragLastX = event2.clientX;
      dragLastY = event2.clientY;
      dragLastMoveTs = performance.now();
      dragDir = "";
      dragAccumX = 0;
      dragAccumY = 0;
      el.classList.add("codex-roam-pet-held");
      event2.preventDefault();
    }
    function dragDirAnim(dir) {
      if (dir === dragDir || reduced) return;
      dragDir = dir;
      if (dir === "left") enter("running-left", { loop: true });
      else if (dir === "right") enter("running-right", { loop: true });
      else if (dir === "up") enter("waving", { loop: false });
      else if (dir === "down") enter("jumping", { loop: false });
    }
    function onPointerMove(event2) {
      if (!dragging) return;
      dragAccumX += event2.clientX - dragLastX;
      dragAccumY += event2.clientY - dragLastY;
      dragLastX = event2.clientX;
      dragLastY = event2.clientY;
      dragLastMoveTs = performance.now();
      if (Math.abs(dragAccumX) >= DRAG_COMMIT_PX || Math.abs(dragAccumY) >= DRAG_COMMIT_PX) {
        const dir = Math.abs(dragAccumX) >= Math.abs(dragAccumY) ? dragAccumX < 0 ? "left" : "right" : dragAccumY < 0 ? "up" : "down";
        dragAccumX = 0;
        dragAccumY = 0;
        dragDirAnim(dir);
      }
      [posX, posY] = clampPos(event2.clientX - dragOffsetX, event2.clientY - dragOffsetY);
      applyPosition();
    }
    function onPointerUp(event2) {
      if (!dragging) return;
      dragging = false;
      try {
        el.releasePointerCapture(event2.pointerId);
      } catch (e) {
      }
      el.classList.remove("codex-roam-pet-held");
      [posX, posY] = clampPos(posX ?? event2.clientX - dragOffsetX, posY ?? event2.clientY - dragOffsetY);
      applyPosition();
      if (onPositionChange) onPositionChange({ x: Math.round(posX), y: Math.round(posY) });
      if (reduced) return;
      playChain(["jumping"]);
    }
    let viewportW = window.innerWidth;
    let viewportH = window.innerHeight;
    function onResize() {
      const nextW = window.innerWidth;
      const nextH = window.innerHeight;
      if (posX !== null) {
        const anchorLeft = posX + viewW / 2 <= viewportW / 2;
        const anchorTop = posY + viewH / 2 <= viewportH / 2;
        if (!anchorLeft) posX = nextW - viewW - (viewportW - posX - viewW);
        if (!anchorTop) posY = nextH - viewH - (viewportH - posY - viewH);
        [posX, posY] = clampPos(posX, posY);
        applyPosition();
      }
      viewportW = nextW;
      viewportH = nextH;
    }
    const lookEnabled = opts?.look?.enabled === true && rows >= 11 && !reduced;
    const lookRadius = Number.isFinite(opts?.look?.radius) && opts.look.radius > 0 ? opts.look.radius : 500;
    let lookActive = false;
    let lookThrottleTs = 0;
    let lookTrailTimer = null;
    let lookLastEvent = null;
    function lookFrame(dx, dy) {
      const bearing = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
      const d = Math.round(bearing / 22.5) % 16;
      return d < 8 ? { row: 9, col: d } : { row: 10, col: d - 8 };
    }
    function lookOff() {
      if (!lookActive) return;
      lookActive = false;
      if (current === base && !timerActive) enter(base, { loop: true });
    }
    function onMouseMove(event2) {
      lookLastEvent = event2;
      const wait = 80 - (performance.now() - lookThrottleTs);
      if (wait > 0) {
        if (!lookTrailTimer) {
          lookTrailTimer = setTimeout(() => {
            lookTrailTimer = null;
            lookThrottleTs = performance.now();
            if (lookLastEvent) handleLook(lookLastEvent);
          }, wait);
        }
        return;
      }
      lookThrottleTs = performance.now();
      handleLook(event2);
    }
    function handleLook(event2) {
      const rect = el.getBoundingClientRect();
      const dx = event2.clientX - (rect.left + rect.width / 2);
      const dy = event2.clientY - (rect.top + rect.height / 2);
      const dist = Math.hypot(dx, dy);
      const eligible = base === "idle" && current === base && loopCurrent && !dragging && !frozen;
      if (eligible && (lookActive ? dist <= lookRadius + 50 : dist <= lookRadius)) {
        if (!lookActive) {
          lookActive = true;
          if (timer) clearTimeout(timer);
          timerActive = false;
        }
        const f = lookFrame(dx, dy);
        el.style.backgroundPosition = `${-f.col * CELL_W2 * scale}px ${-f.row * CELL_H2 * scale}px`;
      } else {
        lookOff();
      }
    }
    function onDocMouseLeave() {
      lookOff();
    }
    el.addEventListener("pointerenter", onPointerEnter);
    el.addEventListener("pointerleave", onPointerLeave);
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerup", onPointerUp);
    el.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("resize", onResize);
    if (lookEnabled) {
      window.addEventListener("mousemove", onMouseMove);
      document.documentElement.addEventListener("mouseleave", onDocMouseLeave);
    }
    if (reduced) {
      current = "idle";
      frame = 0;
      showFrame();
    } else {
      enter(base, { loop: true });
    }
    function destroy() {
      if (destroyed) return;
      destroyed = true;
      if (timer) clearTimeout(timer);
      timer = null;
      if (lookTrailTimer) clearTimeout(lookTrailTimer);
      if (hoverDwellTimer) clearTimeout(hoverDwellTimer);
      timerActive = false;
      el.removeEventListener("pointerenter", onPointerEnter);
      el.removeEventListener("pointerleave", onPointerLeave);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("resize", onResize);
      if (lookEnabled) {
        window.removeEventListener("mousemove", onMouseMove);
        document.documentElement.removeEventListener("mouseleave", onDocMouseLeave);
      }
      el.remove();
    }
    return { el, setStatus: setStatus2, destroy };
  }
  var CELL_W2, CELL_H2, COLS2, DISPLAY_BASE_SCALE, STATES2, AGENT_STATE_MAP2, BUSY_STATUSES, DEAD_STATUSES2, HOVER_COOLDOWN_MS, HOVER_DWELL_MS, DRAG_COMMIT_PX, DRAG_FREEZE_MS, DRAG_FREEZE_POLL_MS, DEFAULT_POS;
  var init_sprites = __esm({
    "src/pet/sprites.js"() {
      "use strict";
      CELL_W2 = 192;
      CELL_H2 = 208;
      COLS2 = 8;
      DISPLAY_BASE_SCALE = 0.72;
      STATES2 = {
        idle: { row: 0, durations: [1680, 660, 660, 840, 840, 1920] },
        "running-right": { row: 1, durations: [120, 120, 120, 120, 120, 120, 120, 220] },
        "running-left": { row: 2, durations: [120, 120, 120, 120, 120, 120, 120, 220] },
        waving: { row: 3, durations: [140, 140, 140, 280] },
        jumping: { row: 4, durations: [140, 140, 140, 140, 280] },
        failed: { row: 5, durations: [140, 140, 140, 140, 140, 140, 140, 240] },
        waiting: { row: 6, durations: [150, 150, 150, 150, 150, 260] },
        running: { row: 7, durations: [120, 120, 120, 120, 120, 220] },
        review: { row: 8, durations: [150, 150, 150, 150, 150, 280] }
      };
      AGENT_STATE_MAP2 = {
        idle: "idle",
        thinking: "running",
        executing: "running",
        replying: "running",
        subagent: "running",
        ratelimit: "failed",
        offline: "failed",
        unauthorized: "failed"
      };
      BUSY_STATUSES = ["thinking", "executing", "replying", "subagent"];
      DEAD_STATUSES2 = ["offline", "unauthorized"];
      HOVER_COOLDOWN_MS = 4e3;
      HOVER_DWELL_MS = 300;
      DRAG_COMMIT_PX = 12;
      DRAG_FREEZE_MS = 250;
      DRAG_FREEZE_POLL_MS = 120;
      DEFAULT_POS = { right: 24, bottom: 24 };
    }
  });

  // src/content/pet-panel.js
  function initPet(nextDeps) {
    deps = { ...deps, ...nextDeps };
  }
  function petClockStart() {
    if (petClockTimer) return;
    petClockTimer = setInterval(petClockTick, 1e3);
    petClockTick();
  }
  function petClockTick() {
    if (!panel.els?.petClock || !panel.els.petClockNum) return;
    if (panel.cacheHint?.painted) return;
    const pad = (n) => String(n).padStart(2, "0");
    if (!PET_CLOCK_STATUSES.includes(petStatus)) {
      const now = /* @__PURE__ */ new Date();
      const hours = now.getHours();
      const h12 = hours % 12 === 0 ? 12 : hours % 12;
      panel.els.petClock.hidden = false;
      panel.els.petClockNum.textContent = `${h12}:${pad(now.getMinutes())}`;
      if (panel.els.petAmpm) panel.els.petAmpm.textContent = hours < 12 ? "AM" : "PM";
      return;
    }
    const seconds = Math.floor((Date.now() - petStatusSince) / 1e3);
    const s = seconds % 60;
    const m = Math.floor(seconds / 60) % 60;
    const h = Math.floor(seconds / 3600);
    panel.els.petClock.hidden = false;
    panel.els.petClockNum.textContent = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
    if (panel.els.petAmpm) panel.els.petAmpm.textContent = "";
  }
  function getPetStatusSince() {
    return petStatusSince;
  }
  function setPetStatusSince(timestamp) {
    petStatusSince = timestamp;
  }
  function petAppearanceForStatus(status) {
    const appearance = statusAppearance(status);
    if (appearance === "off") return "gray";
    if (appearance === "warn") return "red";
    return "blue";
  }
  function petApplyAppearance() {
    if (!panel.els?.petCanvas) return;
    panel.els.petCanvas.dataset.appearance = petAppearanceForStatus(petStatus);
  }
  function petClearIdleAmbient() {
    if (petIdleAmbientTimer) clearTimeout(petIdleAmbientTimer);
    petIdleAmbientTimer = null;
  }
  function petScheduleIdleAmbient() {
    petClearIdleAmbient();
    if (petStatus !== "idle" || !petRive) return;
    const delay = PET_IDLE_AMBIENT_MIN_MS + Math.random() * PET_IDLE_AMBIENT_JITTER_MS;
    petIdleAmbientTimer = setTimeout(() => {
      petIdleAmbientTimer = null;
      if (deps.isDisposed()) return;
      if (petStatus !== "idle" || petMotion !== PET_IDLE_ANIM || !petRive) {
        petScheduleIdleAmbient();
        return;
      }
      const name = PET_IDLE_AMBIENT_ANIMS[Math.floor(Math.random() * PET_IDLE_AMBIENT_ANIMS.length)];
      petPlayMotion(name, { returnToBase: true });
    }, delay);
  }
  function petPlayMotion(name, { returnToBase = false } = {}) {
    if (!petRive) return;
    petClearIdleAmbient();
    try {
      petSwitchingMotion = true;
      petReturnToBase = returnToBase;
      petRive.stop();
      petRive.play(name);
      petMotion = name;
      if (name === PET_IDLE_ANIM) petScheduleIdleAmbient();
    } catch (error) {
      console.warn("[Kimi Status] \u5409\u7965\u7269\u52A8\u753B\u5207\u6362\u5931\u8D25", error);
    } finally {
      petSwitchingMotion = false;
    }
  }
  function petBaseMotion() {
    return PET_ANSWER_STATUSES.includes(petStatus) ? PET_LOADING_ANIM : PET_IDLE_ANIM;
  }
  function petPlayBase() {
    if (petStarsVisible && petMotion !== PET_DONE_OUTRO_ANIM) {
      petPlayMotion(PET_DONE_OUTRO_ANIM, { returnToBase: true });
      return;
    }
    const desired = petBaseMotion();
    if (petMotion === desired && petRive?.playingAnimationNames?.includes(desired)) return;
    petPlayMotion(desired);
  }
  function petSyncState() {
    petApplyAppearance();
    petPlayBase();
  }
  function petBeginTurn() {
    petTurnSessionId = deps.getSessionId();
    panel.petTurnActive = Boolean(deps.getSessionId());
    petTurnSince = Date.now();
  }
  function petCancelTurn() {
    petTurnSessionId = "";
    panel.petTurnActive = false;
    petTurnSince = 0;
  }
  function resetPetOnSessionSwitch() {
    petCancelTurn();
    panelPet?.resetForSessionSwitch?.();
  }
  function petCompleteTurn() {
    const shouldCelebrate = panel.petTurnActive && petTurnSessionId === deps.getSessionId() && Date.now() - petTurnSince > 1e3;
    petCancelTurn();
    if (shouldCelebrate) petPlayDoneEffect();
  }
  function petHandleClick() {
    const name = PET_CLICK_ANIMS[Math.floor(Math.random() * PET_CLICK_ANIMS.length)];
    petPlayMotion(name, { returnToBase: true });
  }
  function petHandleToggle() {
    const name = PET_TOGGLE_ANIMS[Math.floor(Math.random() * PET_TOGGLE_ANIMS.length)];
    petPlayMotion(name, { returnToBase: true });
  }
  function petPlayDoneEffect() {
    if (panelPet) {
      try {
        panelPet.playChain(["jumping"]);
      } catch (error) {
      }
      return;
    }
    if (!petRive || petMotion === PET_DONE_ANIM) return;
    petStarsVisible = true;
    petPlayMotion(PET_DONE_ANIM, { returnToBase: true });
  }
  function petSyncRendering() {
    if (!petRive) return;
    const petInMini = panel.widgetConfig.orderMini.includes("pet");
    const collapsed = Boolean(panel.els?.widget?.classList.contains("ksb-mini")) && !petInMini;
    try {
      if (collapsed) petRive.stopRendering();
      else petRive.startRendering();
    } catch (error) {
    }
  }
  function petStart() {
    const useSprite = panelPetEnabledFlag && Boolean(panelPetAssetUrl);
    if (useSprite) {
      rivePetStop();
      panelPetSpriteStart();
      return;
    }
    panelPetSpriteStop();
    rivePetStart();
  }
  function rivePetStop() {
    if (!petRive) return;
    try {
      petRive.cleanup();
    } catch (error) {
    }
    petRive = null;
    petCanvasEl = null;
    petMotion = "";
    petStarsVisible = false;
    petSwitchingMotion = false;
    petReturnToBase = false;
    petClearIdleAmbient();
  }
  function rivePetStart() {
    const api = globalThis.rive;
    if (!api?.Rive || !api?.RuntimeLoader) return;
    if (panel.els?.petCanvas) panel.els.petCanvas.hidden = false;
    if (petRive && panel.els?.petCanvas && panel.els.petCanvas === petCanvasEl) return;
    rivePetStop();
    if (!panel.els?.petCanvas) return;
    api.RuntimeLoader.setWasmUrl(PET_WASM_URL);
    api.RuntimeLoader.setWasmFallbackUrl(null);
    const instance = new api.Rive({
      src: PET_RIV_URL,
      canvas: panel.els.petCanvas,
      autoplay: false,
      fit: api.Fit?.Contain,
      alignment: api.Alignment?.Center,
      onLoad: () => {
        if (petRive !== instance) return;
        petSyncState();
      },
      onStop: (event2) => {
        if (petRive !== instance || petSwitchingMotion) return;
        const stopped = Array.isArray(event2?.data) ? event2.data : [];
        if (!stopped.includes(petMotion)) return;
        queueMicrotask(() => {
          if (petRive !== instance || petSwitchingMotion) return;
          if (petMotion === PET_LOADING_ANIM && PET_ANSWER_STATUSES.includes(petStatus)) {
            petPlayMotion(PET_LOADING_ANIM);
            return;
          }
          if (petMotion === PET_DONE_OUTRO_ANIM) petStarsVisible = false;
          if (petReturnToBase) {
            petReturnToBase = false;
            petPlayBase();
          }
        });
      },
      onLoadError: (error) => console.warn("[Kimi Status] \u5409\u7965\u7269\u52A8\u753B\u52A0\u8F7D\u5931\u8D25", error)
    });
    petRive = instance;
    petCanvasEl = panel.els.petCanvas;
    petApplyAppearance();
    petSyncRendering();
    petClockStart();
    bindPetClick();
  }
  function panelPetDisplayParams() {
    const mode = panel.widgetConfig.modules.pet?.span === 2 ? "full" : "half";
    return { mode, scale: PANEL_PET_DISPLAY_PX[mode] * panelPetScale / CELL_W };
  }
  async function panelPetSpriteStart() {
    if (panelPetStarting || deps.isDisposed() || !panel.els?.petClip) return;
    const { mode, scale } = panelPetDisplayParams();
    if (panelPet && panelPet.el.isConnected && panel.els.petClip === panelPetClipEl && panelPetAppliedAsset === panelPetAssetUrl && panelPetAppliedScale === scale) {
      return;
    }
    panelPetStarting = true;
    const assetUrl = panelPetAssetUrl;
    let restartNeeded = false;
    try {
      const instance = await createPanelPet({ imageUrl: assetUrl, scale });
      const clip = panel.els?.petClip;
      const drifted = assetUrl !== panelPetAssetUrl || panelPetDisplayParams().scale !== scale;
      if (deps.isDisposed() || !panelPetEnabledFlag || drifted || !clip?.isConnected) {
        instance.destroy();
        restartNeeded = drifted && !deps.isDisposed() && panelPetEnabledFlag;
        return;
      }
      panelPetSpriteStop();
      const clipBox = PANEL_PET_CLIP_BOX[mode];
      const displayW = CELL_W * scale;
      const displayH = CELL_H * scale;
      instance.el.style.margin = `${(clipBox - displayH) / 2}px 0 0 ${(clipBox - displayW) / 2}px`;
      clip.appendChild(instance.el);
      panelPet = instance;
      panelPetClipEl = clip;
      panelPetAppliedAsset = assetUrl;
      panelPetAppliedScale = scale;
      if (panel.els.petCanvas) panel.els.petCanvas.hidden = true;
      try {
        panelPet.setStatus(petStatus);
      } catch (error) {
      }
      petClockStart();
      bindPetClick();
    } catch (error) {
      console.warn("[Kimi Status] \u9762\u677F\u5BA0\u7269\u52A0\u8F7D\u5931\u8D25", error);
      const drifted = assetUrl !== panelPetAssetUrl || panelPetDisplayParams().scale !== scale;
      if (!deps.isDisposed() && panelPetEnabledFlag && !drifted && panel.els?.petClip?.isConnected) {
        panelPetSpriteStop();
        rivePetStart();
      } else if (drifted && !deps.isDisposed() && panelPetEnabledFlag && panelPetAssetUrl) {
        restartNeeded = true;
      }
    } finally {
      panelPetStarting = false;
      if (restartNeeded) petStart();
    }
  }
  function panelPetSpriteStop() {
    if (!panelPet) return;
    try {
      panelPet.destroy();
    } catch (error) {
    }
    panelPet = null;
    panelPetClipEl = null;
    panelPetAppliedAsset = "";
    panelPetAppliedScale = 0;
  }
  function bindPetClick() {
    const clip = panel.els?.petClip;
    if (!clip || petClickBoundClip === clip) return;
    clip.addEventListener("click", (event2) => {
      event2.stopPropagation();
      if (!isUserGesture(event2)) return;
      if (!panelPet) petHandleClick();
      openDataLink(panel.widgetConfig.modules.pet?.ballLink);
    });
    petClickBoundClip = clip;
  }
  function petUpdateStatus(display) {
    if (panel.els?.petStatusText) {
      if (!panel.cacheHint?.painted) panel.els.petStatusText.textContent = statusText(display);
      if (panel.els.petStatus) panel.els.petStatus.dataset.status = display;
    }
    try {
      panelPet?.setStatus(display);
    } catch (error) {
    }
    if (display === petStatus) {
      petApplyAppearance();
      return;
    }
    const previous = petStatus;
    petStatus = display;
    if (PET_ANSWER_STATUSES.includes(display) && !PET_ANSWER_STATUSES.includes(previous)) {
      petStatusSince = Date.now();
    } else if (!PET_ANSWER_STATUSES.includes(display)) {
      petStatusSince = Date.now();
    }
    petClockTick();
    petSyncState();
  }
  function disposePet() {
    if (petClockTimer) clearInterval(petClockTimer);
    petClockTimer = null;
    rivePetStop();
    panelPetSpriteStop();
    petCancelTurn();
    wiPetDispose();
    roamPetStop();
  }
  async function wiPetMount(host) {
    if (wiPet || wiPetStarting || deps.isDisposed()) return;
    if (!panelPetEnabledFlag || !panelPetAssetUrl) return;
    wiPetStarting = true;
    const assetUrl = panelPetAssetUrl;
    try {
      const instance = await createPanelPet({
        imageUrl: assetUrl,
        scale: WI_PET_WIDTH_PX / CELL_W
      });
      if (deps.isDisposed() || !panelPetEnabledFlag || assetUrl !== panelPetAssetUrl || !host.isConnected || wiPet) {
        instance.destroy();
        return;
      }
      wiPetOriginal = [...host.childNodes];
      host.replaceChildren();
      instance.el.classList.add("ksb-wi-pet");
      host.appendChild(instance.el);
      wiPet = instance;
      wiPetHost = host;
      try {
        instance.setStatus("executing");
      } catch (error) {
      }
    } catch (error) {
    } finally {
      wiPetStarting = false;
    }
  }
  function wiPetUnmount() {
    if (!wiPet) return;
    try {
      wiPet.destroy();
    } catch (error) {
    }
    if (wiPetHost?.isConnected && wiPetOriginal) {
      try {
        wiPetHost.replaceChildren(...wiPetOriginal);
      } catch (error) {
      }
    }
    wiPet = null;
    wiPetHost = null;
    wiPetOriginal = null;
  }
  function wiPetSync() {
    if (wiPet) {
      if (!wiPetHost || !wiPetHost.isConnected) wiPetUnmount();
      return;
    }
    if (wiPetStarting) return;
    const host = document.querySelector(WI_MASCOT_SELECTOR);
    if (host) wiPetMount(host);
  }
  function wiPetObserve() {
    if (wiObserver) return;
    wiObserver = new MutationObserver(() => {
      if (wiSyncTimer) return;
      wiSyncTimer = setTimeout(() => {
        wiSyncTimer = null;
        if (!deps.isDisposed()) wiPetSync();
      }, WI_SYNC_DEBOUNCE_MS);
    });
    if (document.body) wiObserver.observe(document.body, { childList: true, subtree: true });
    wiPetSync();
  }
  function wiPetDispose() {
    if (wiObserver) {
      wiObserver.disconnect();
      wiObserver = null;
    }
    if (wiSyncTimer) clearTimeout(wiSyncTimer);
    wiSyncTimer = null;
    wiPetUnmount();
  }
  function panelPetClampScale(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(150, Math.max(50, Math.round(n))) / 100 : 1;
  }
  async function panelPetLoadConfig() {
    if (deps.isDisposed()) return;
    const seq = ++panelPetConfigSeq;
    try {
      const stored = await chrome.storage.local.get([
        PANEL_PET_STORAGE_KEY,
        PET_SCALE_STORAGE_KEY
      ]);
      if (seq === panelPetConfigSeq) {
        panelPetEnabledFlag = stored[PANEL_PET_STORAGE_KEY] !== false;
        panelPetScale = panelPetClampScale(stored[PET_SCALE_STORAGE_KEY]);
      }
      const assetUrl = await panelPetFetchAsset();
      if (seq === panelPetConfigSeq) panelPetAssetUrl = assetUrl;
    } catch (error) {
      if (seq === panelPetConfigSeq && !deps.isDisposed()) {
        console.warn("[Kimi Status] \u8BFB\u53D6\u9762\u677F\u5BA0\u7269\u914D\u7F6E\u5931\u8D25", error);
        panelPetEnabledFlag = false;
      }
    }
    if (deps.isDisposed() || seq !== panelPetConfigSeq) return;
    petStart();
    wiPetObserve();
  }
  async function panelPetFetchAsset() {
    if (deps.isDisposed()) return "";
    try {
      if (deps.fetchActivePetAsset) {
        const dataUrl = await deps.fetchActivePetAsset();
        return typeof dataUrl === "string" ? dataUrl : "";
      }
      const resp = await chrome.runtime.sendMessage({ type: "pet.asset.active" });
      return resp?.ok && typeof resp.dataUrl === "string" ? resp.dataUrl : "";
    } catch (error) {
      return "";
    }
  }
  function roamPetSetStatus(display) {
    try {
      roamPet?.setStatus(display);
    } catch (error) {
    }
  }
  async function roamPetStart() {
    if (roamPet || roamPetStarting || deps.isDisposed()) return;
    if (!roamPetEnabledFlag || !roamPetAssetUrl || !document.body) return;
    roamPetStarting = true;
    const assetUrl = roamPetAssetUrl;
    const startPos = roamPetPos;
    try {
      const instance = await create({
        imageUrl: assetUrl,
        position: startPos,
        zIndex: 9998,
        scale: roamPetScale,
        look: { enabled: true, radius: PET_LOOK_RADIUS },
        onPositionChange: (pos) => {
          roamPetPos = pos;
          chrome.storage.local.set({ [PET_POS_STORAGE_KEY]: pos }).catch(() => {
          });
        }
      });
      if (deps.isDisposed() || !roamPetEnabledFlag || assetUrl !== roamPetAssetUrl) {
        instance.destroy();
        return;
      }
      roamPet = instance;
      roamPetSetStatus(getDisplayedAgentStatus() || "idle");
    } catch (error) {
      console.warn("[Kimi Status] \u684C\u9762\u5BA0\u7269\u52A0\u8F7D\u5931\u8D25", error);
    } finally {
      roamPetStarting = false;
    }
  }
  function roamPetStop() {
    if (!roamPet) return;
    try {
      roamPet.destroy();
    } catch (error) {
    }
    roamPet = null;
  }
  function roamPetClampScale(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(150, Math.max(50, Math.round(n))) / 100 : 1;
  }
  function roamPetApplyDesktopConfig(config) {
    if (deps.isDisposed()) return;
    const enabled = config?.enabled === true;
    const activeId = typeof config?.activeId === "string" ? config.activeId : "";
    const scale = roamPetClampScale(config?.scale);
    const revision2 = typeof config?.revision === "number" ? config.revision : 0;
    const assetExt = config?.assetExt === "png" ? "png" : "webp";
    const assetUrl = enabled && activeId ? `/kcm/pet/active.${assetExt}?v=${encodeURIComponent(revision2)}` : "";
    const rebuild = assetUrl !== roamPetAssetUrl || scale !== roamPetScale;
    roamPetEnabledFlag = enabled;
    roamPetAssetUrl = assetUrl;
    roamPetScale = scale;
    if (rebuild) roamPetStop();
    if (enabled && assetUrl) roamPetStart();
    else if (!enabled) roamPetStop();
  }
  function handlePetStorageChanged(changes) {
    const touchesPanelPet = Boolean(changes[PANEL_PET_STORAGE_KEY] || changes[PET_ACTIVE_ID_STORAGE_KEY] || changes[PET_SCALE_STORAGE_KEY]);
    if (touchesPanelPet) panelPetConfigSeq += 1;
    if (changes[PANEL_PET_STORAGE_KEY]) {
      panelPetEnabledFlag = changes[PANEL_PET_STORAGE_KEY].newValue !== false;
      if (deps.isDisposed()) return;
      if (!panelPetEnabledFlag) wiPetUnmount();
      petStart();
      wiPetSync();
    }
    if (changes[PET_ACTIVE_ID_STORAGE_KEY]) {
      const seq = panelPetConfigSeq;
      panelPetFetchAsset().then((assetUrl) => {
        if (seq !== panelPetConfigSeq || deps.isDisposed()) return;
        panelPetAssetUrl = assetUrl;
        wiPetUnmount();
        petStart();
        wiPetSync();
      });
    }
    if (changes[PET_SCALE_STORAGE_KEY]) {
      panelPetScale = panelPetClampScale(changes[PET_SCALE_STORAGE_KEY].newValue);
      if (!deps.isDisposed()) petStart();
    }
  }
  var PET_RIV_URL, PET_WASM_URL, PET_IDLE_ANIM, PET_LOADING_ANIM, PET_DONE_ANIM, PET_DONE_OUTRO_ANIM, PET_CLICK_ANIMS, PET_TOGGLE_ANIMS, PET_IDLE_AMBIENT_ANIMS, PET_IDLE_AMBIENT_MIN_MS, PET_IDLE_AMBIENT_JITTER_MS, petRive, petCanvasEl, petStatus, petMotion, petStarsVisible, petSwitchingMotion, petReturnToBase, petIdleAmbientTimer, petTurnSessionId, petTurnSince, petStatusSince, petClockTimer, PET_CLOCK_STATUSES, PANEL_PET_STORAGE_KEY, PET_ACTIVE_ID_STORAGE_KEY, PET_SCALE_STORAGE_KEY, PANEL_PET_CLIP_BOX, PANEL_PET_DISPLAY_PX, panelPet, panelPetClipEl, panelPetAppliedAsset, panelPetAppliedScale, panelPetStarting, panelPetEnabledFlag, panelPetAssetUrl, panelPetScale, panelPetConfigSeq, deps, petClickBoundClip, WI_MASCOT_SELECTOR, WI_SYNC_DEBOUNCE_MS, WI_PET_WIDTH_PX, wiObserver, wiSyncTimer, wiPet, wiPetHost, wiPetOriginal, wiPetStarting, PET_POS_STORAGE_KEY, PET_LOOK_RADIUS, roamPet, roamPetStarting, roamPetEnabledFlag, roamPetAssetUrl, roamPetPos, roamPetScale;
  var init_pet_panel = __esm({
    "src/content/pet-panel.js"() {
      init_panel_state();
      init_metrics();
      init_render();
      init_utils();
      init_i18n();
      init_panel_avatar_sprite();
      init_sprites();
      PET_RIV_URL = chrome.runtime.getURL("rive/kimi_avatar_web-PnsTWI-X.riv");
      PET_WASM_URL = chrome.runtime.getURL("rive/rive.wasm");
      PET_IDLE_ANIM = "paopao";
      PET_LOADING_ANIM = "loading";
      PET_DONE_ANIM = "stars";
      PET_DONE_OUTRO_ANIM = "nostars";
      PET_CLICK_ANIMS = [
        "yaoyiyao",
        "wink",
        "hover",
        "hover100",
        "wink_stop",
        "paopao_stop"
      ];
      PET_TOGGLE_ANIMS = [
        "yaoyiyao",
        "wink",
        "hover",
        "hover100"
      ];
      PET_IDLE_AMBIENT_ANIMS = ["wink", "look_right_stop"];
      PET_IDLE_AMBIENT_MIN_MS = 8e3;
      PET_IDLE_AMBIENT_JITTER_MS = 1e4;
      petRive = null;
      petCanvasEl = null;
      petStatus = "idle";
      petMotion = "";
      petStarsVisible = false;
      petSwitchingMotion = false;
      petReturnToBase = false;
      petIdleAmbientTimer = null;
      petTurnSessionId = "";
      petTurnSince = 0;
      petStatusSince = Date.now();
      petClockTimer = null;
      PET_CLOCK_STATUSES = ["thinking", "executing", "replying", "subagent", "ratelimit"];
      PANEL_PET_STORAGE_KEY = "kimi-statusbar.roamPet";
      PET_ACTIVE_ID_STORAGE_KEY = "kimi-statusbar.petActiveId";
      PET_SCALE_STORAGE_KEY = "kimi-statusbar.petScale";
      PANEL_PET_CLIP_BOX = { full: 51, half: 37 };
      PANEL_PET_DISPLAY_PX = { full: 79, half: 57 };
      panelPet = null;
      panelPetClipEl = null;
      panelPetAppliedAsset = "";
      panelPetAppliedScale = 0;
      panelPetStarting = false;
      panelPetEnabledFlag = true;
      panelPetAssetUrl = "";
      panelPetScale = 1;
      panelPetConfigSeq = 0;
      deps = {
        isDisposed: () => false,
        getSessionId: () => "",
        // 桌面面板（panel-app）的素材直读通道：页面与素材库同源（app:// 的 IndexedDB），
        // 注入后不再经 background 中转；扩展端保持 null，走「pet.asset.active」消息
        fetchActivePetAsset: null
      };
      registerSessionSwitchHooks({ petCancelTurn: resetPetOnSessionSwitch });
      petClickBoundClip = null;
      WI_MASCOT_SELECTOR = ".working-indicator .wi-mascot";
      WI_SYNC_DEBOUNCE_MS = 200;
      WI_PET_WIDTH_PX = 40;
      wiObserver = null;
      wiSyncTimer = null;
      wiPet = null;
      wiPetHost = null;
      wiPetOriginal = null;
      wiPetStarting = false;
      PET_POS_STORAGE_KEY = "kimi-statusbar.petPos";
      PET_LOOK_RADIUS = 200;
      roamPet = null;
      roamPetStarting = false;
      roamPetEnabledFlag = false;
      roamPetAssetUrl = "";
      roamPetPos = null;
      roamPetScale = 1;
    }
  });

  // src/content/walkthrough.js
  var init_walkthrough = __esm({
    "src/content/walkthrough.js"() {
      "use strict";
      init_i18n();
    }
  });

  // src/content/widget-structure.js
  function initWidgetStructure(nextDeps) {
    deps2 = { ...deps2, ...nextDeps };
  }
  function quotaModuleHTML(prefix, label) {
    return `
    <div class="ksb-quota-group">
      <div class="ksb-quota-single">
        <div class="ksb-quota-head">
          <span class="ksb-quota-label" id="ksb-${prefix}-label">${label}</span>
          <span class="ksb-reset" id="ksb-${prefix}-reset"><span class="ksb-reset-full"></span><span class="ksb-reset-short"></span></span>
          <span class="ksb-quota-pct" id="ksb-${prefix}-pct">--</span>
        </div>
        <div class="ksb-progress" id="ksb-${prefix}-progress"><div class="ksb-progress-fill ksb-low" id="ksb-${prefix}-fill" style="width:0%"></div><span class="ksb-pace" id="ksb-${prefix}-pace" hidden></span></div>
      </div>
      ${panel.standaloneMode ? `<button type="button" class="ksb-quota-multihead" aria-expanded="${isQuotaAccountsExpanded() ? "true" : "false"}" aria-controls="ksb-${prefix}-rows" title="${isQuotaAccountsExpanded() ? t("\u6536\u8D77\u8D26\u53F7\u5217\u8868") : t("\u5C55\u5F00\u5168\u90E8\u8D26\u53F7")}" hidden><span class="ksb-quota-label">${label}</span><svg class="ksb-quota-multihead-arrow" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4.5 2.5L8 6l-3.5 3.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : ""}<div class="ksb-quota-rows" id="ksb-${prefix}-rows" hidden></div>
    </div>`;
  }
  function headerModuleHTML() {
    return `
    <div class="ksb-header">
      <span class="ksb-status-dot ksb-dot-idle" id="ksb-status-dot"></span>
      <span class="ksb-title" title="${t("\u70B9\u51FB\u91CD\u7F6E\u5E76\u91CD\u65B0\u62C9\u53D6\u6570\u636E")}"><span class="ksb-title-long">Kimi Code</span><span class="ksb-title-brief">Kimi</span></span>
      <span class="ksb-agent-status" id="ksb-agent-status">${t("\u7A7A\u95F2")}</span>
      <span class="ksb-header-stat" id="ksb-header-stat">
        <span class="ksb-header-stat-label" id="ksb-header-stat-label">${t("\u4F59\u989D")}</span>
        <span class="ksb-header-stat-value" id="ksb-header-stat-value">
          <button type="button" class="ksb-stat-refresh" id="ksb-header-stat-refresh" title="${t("\u5237\u65B0\u4F59\u989D")}" hidden>${REFRESH_ICON}</button>
          <span id="ksb-header-stat-text"><span class="ksb-balance" id="ksb-balance">--</span></span>
        </span>
      </span>
    </div>`;
  }
  function buildModule(id) {
    const module = document.createElement("div");
    module.className = "ksb-module" + (panel.widgetConfig.modules[id]?.span === 2 ? " ksb-span-2" : "");
    module.dataset.module = id;
    module.innerHTML = `${id === "header" ? headerModuleHTML() : MODULE_HTML[id]()}<span class="ksb-module-badge" title="${t("\u6A21\u5757\u8BBE\u7F6E")}">\u2261</span>`;
    module.querySelector(".ksb-module-badge").addEventListener("click", (event2) => {
      event2.stopPropagation();
      if (isUserGesture(event2) && editing) openModuleMenu(id);
    });
    module.addEventListener("pointerdown", (event2) => beginModuleDrag(event2, module));
    for (const button2 of module.querySelectorAll(".ksb-stat-refresh")) {
      button2.addEventListener("click", (event2) => {
        event2.stopPropagation();
        if (editing || button2.classList.contains("spinning")) return;
        button2.classList.add("spinning");
        deps2.refreshBalance?.();
        setTimeout(() => button2.classList.remove("spinning"), 1200);
      });
    }
    if (id === "header") {
      module.querySelector(".ksb-title").addEventListener("click", (event2) => {
        event2.stopPropagation();
        if (isUserGesture(event2) && !editing) deps2.manualRefresh();
      });
      module.querySelector(".ksb-header-stat")?.addEventListener("click", (event2) => {
        event2.stopPropagation();
        if (!isUserGesture(event2) || editing) return;
        openDataLink(resolveHeaderDataLink(panel.widgetConfig.modules.header?.stat, panel.widgetConfig.modules.header?.dataLink));
      });
    }
    if (id === "usageChart") {
      module.querySelector(".ksb-cli-lock")?.addEventListener("click", (event2) => {
        event2.stopPropagation();
        if (!isUserGesture(event2) || editing || deps2.cliLockAccumulate) return;
        chrome.runtime.sendMessage({ type: "cli.usage.open_settings" }).catch(() => {
        });
      });
    }
    return module;
  }
  function zoneLabel(text) {
    const label = document.createElement("span");
    label.className = "ksb-zone-label";
    label.textContent = text;
    return label;
  }
  function renderRegions(widget) {
    const full = widget.querySelector(".ksb-region-full");
    const mini = widget.querySelector(".ksb-region-mini");
    full.replaceChildren();
    mini.replaceChildren();
    widget.querySelector(".ksb-region-hidden")?.remove();
    if (editing) {
      const tray = document.createElement("div");
      tray.className = "ksb-region ksb-region-hidden";
      tray.append(zoneLabel(t("\u9690\u85CF\u533A \xB7 \u62D6\u5230\u4E0B\u65B9\u542F\u7528")));
      for (const id of panel.widgetConfig.orderHidden) tray.append(buildModule(id));
      widget.insertBefore(tray, full);
      full.append(zoneLabel(t("\u5C55\u5F00\u533A \xB7 \u5C55\u5F00\u65F6\u663E\u793A")));
      mini.append(zoneLabel(t("\u56FA\u5B9A\u533A \xB7 \u59CB\u7EC8\u663E\u793A")));
    }
    for (const id of panel.widgetConfig.orderFull) full.append(buildModule(id));
    for (const id of panel.widgetConfig.orderMini) mini.append(buildModule(id));
  }
  function applyQuotaWeekVisibility() {
    const weekModule = panel.els?.widget?.querySelector('.ksb-module[data-module="quotaWeek"]');
    if (!weekModule) return;
    weekModule.style.display = panel.hasWeeklyQuota === false ? "none" : "";
  }
  function setWeeklyQuotaAvailable(available) {
    const next = Boolean(available);
    const changed = panel.hasWeeklyQuota !== next;
    panel.hasWeeklyQuota = next;
    try {
      localStorage.setItem(WEEK_QUOTA_STORAGE_KEY, next ? "1" : "0");
    } catch (error) {
    }
    if (changed) applyQuotaWeekVisibility();
  }
  function readStoredHasWeeklyQuota() {
    try {
      const raw = localStorage.getItem(WEEK_QUOTA_STORAGE_KEY);
      if (raw === "1") return true;
      if (raw === "0") return false;
    } catch (error) {
    }
    return null;
  }
  function renderWidgetStructure() {
    const widget = document.getElementById("ksb-widget");
    if (!widget) return;
    renderRegions(widget);
    cacheElements();
    applyModeClasses();
    applyQuotaWeekVisibility();
    applySidebarTidy();
    renderAll();
    updateBalance(panel.lastWallet);
    if (panel.lastWalletAccounts.length >= 2) updateBalanceAccounts(panel.lastWalletAccounts);
    for (const prefix of ["5h", "week", "month"]) {
      if (panel.lastQuotaPct[prefix] != null) updateProgress(prefix, panel.lastQuotaPct[prefix]);
      updateResetText(prefix, panel.quotaResetAt[prefix]);
      renderQuotaAccounts(prefix, panel.quotaAccountRows[prefix]);
    }
    syncQuotaAccountsVisibility(widget);
    renderMonthlyQuota();
    renderChart();
    renderPetStats();
    renderTodayOverview();
    petStart();
  }
  function applyWidgetConfig(next, { persist = false } = {}) {
    panel.widgetConfig = normalizeWidgetConfig(next);
    renderWidgetStructure();
    if (quotaPollingWanted()) deps2.fetchQuota();
    if (panel.widgetConfig.modules.external?.show !== "hidden") deps2.fetchExternalProviders();
    if (persist) {
      try {
        chrome.storage.local.set({ [CONFIG_STORAGE_KEY]: panel.widgetConfig }).catch(() => {
        });
      } catch (error) {
      }
    }
  }
  async function loadWidgetConfig() {
    if (deps2.isDisposed()) return;
    try {
      const stored = await chrome.storage.local.get(CONFIG_STORAGE_KEY);
      const rawCfg = stored?.[CONFIG_STORAGE_KEY];
      if (panel.standaloneMode && rawCfg && typeof rawCfg === "object" && Number(rawCfg.version || 0) < LAYOUT_CONFIG_VERSION) {
        applyWidgetConfig(migrateDesktopLayoutRestoreConfig(rawCfg), { persist: true });
      } else {
        applyWidgetConfig(rawCfg);
      }
    } catch (error) {
      console.warn("[Kimi Status] \u8BFB\u53D6\u9762\u677F\u914D\u7F6E\u5931\u8D25", error);
    }
  }
  function createWidget() {
    const widget = document.createElement("div");
    widget.id = "ksb-widget";
    widget.setAttribute("role", "status");
    widget.addEventListener("click", handleWidgetClick);
    widget.addEventListener("keydown", (event2) => {
      if (!isUserGesture(event2)) return;
      if (panel.quotaAuthRequired && (event2.key === "Enter" || event2.key === " ")) {
        event2.preventDefault();
        deps2.beginOAuth();
      }
    });
    widget.innerHTML = `
    <div class="ksb-auth-banner" id="ksb-auth-banner" hidden><span class="ksb-auth-banner-text" id="ksb-auth-banner-text">${t("\u70B9\u51FB\u5B8C\u6210 Kimi \u6388\u6743")}</span><small>${t("\u6388\u6743\u540E\u663E\u793A\u989D\u5EA6\u4E0E\u9884\u8B66")}</small></div>
    <div class="ksb-region ksb-region-full"></div>
    <div class="ksb-region ksb-region-mini"></div>
    <div class="ksb-edit-menu" id="ksb-edit-menu" hidden></div>
  `;
    widget.querySelector(".ksb-region-mini").addEventListener("click", (event2) => {
      if (event2.target.closest?.(".ksb-quota-multihead")) return;
      event2.stopPropagation();
      if (!isUserGesture(event2) || editing || panel.quotaAuthRequired) return;
      toggleMini();
      if (panel.widgetConfig.orderMini.includes("pet")) petHandleToggle();
    });
    widget.querySelector("#ksb-edit-menu").addEventListener("click", (event2) => {
      event2.stopPropagation();
      if (!isUserGesture(event2)) return;
      const opt = event2.target.closest(".ksb-menu-opt");
      if (opt && menuModuleId) applyMenuOption(menuModuleId, opt.dataset.kind, opt.dataset.value);
    });
    widget.addEventListener("pointerdown", handleLongPressStart);
    widget.addEventListener("pointerup", cancelLongPress);
    widget.addEventListener("pointercancel", cancelLongPress);
    widget.addEventListener("pointermove", (event2) => {
      if (longPressStart && Math.hypot(event2.clientX - longPressStart.x, event2.clientY - longPressStart.y) > 8) cancelLongPress();
    });
    return widget;
  }
  function handleWidgetClick(event2) {
    if (!isUserGesture(event2)) return;
    if (suppressExitClick) {
      suppressExitClick = false;
      return;
    }
    if (panel.quotaAuthRequired) {
      deps2.beginOAuth();
      return;
    }
    if (panel.quotaReauthAccounts.length && event2.target.closest(".ksb-auth-banner")) {
      deps2.beginOAuth();
      return;
    }
    if (event2.target.closest?.(".ksb-quota-multihead")) {
      if (!editing) toggleQuotaAccountsExpanded();
      return;
    }
    if (editing && !event2.target.closest(".ksb-module") && !event2.target.closest(".ksb-edit-menu")) {
      exitEditMode();
    }
  }
  function cacheElements() {
    const byId = (id) => document.getElementById(id);
    const widget = byId("ksb-widget");
    panel.els = {
      widget,
      statusDot: byId("ksb-status-dot"),
      headerStat: byId("ksb-header-stat"),
      headerStatLabel: byId("ksb-header-stat-label"),
      headerStatValue: byId("ksb-header-stat-value"),
      headerStatText: byId("ksb-header-stat-text"),
      headerRefresh: byId("ksb-header-stat-refresh"),
      // 余额位：标题行数据位的余额口径数值槽（多账号时逐账号分行渲染进这里）
      balance: byId("ksb-balance"),
      authBanner: byId("ksb-auth-banner"),
      authBannerText: byId("ksb-auth-banner-text"),
      regionFull: widget?.querySelector(".ksb-region-full"),
      regionMini: widget?.querySelector(".ksb-region-mini"),
      editMenu: byId("ksb-edit-menu"),
      inputTokens: byId("ksb-input-tokens"),
      outputTokens: byId("ksb-output-tokens"),
      cachePct: byId("ksb-cache-pct"),
      speedVal: byId("ksb-speed-val"),
      durationSub: byId("ksb-duration-sub"),
      durationVal: byId("ksb-duration-val"),
      durationValue: byId("ksb-duration-value"),
      agentStatus: byId("ksb-agent-status"),
      chartLabel: byId("ksb-chart-label"),
      chartRange: byId("ksb-chart-range"),
      chartTotal: byId("ksb-chart-total"),
      chartHit: byId("ksb-chart-hit"),
      chartHitFull: byId("ksb-chart-hit-full"),
      chartHitShort: byId("ksb-chart-hit-short"),
      chartBars: byId("ksb-chart-bars"),
      agentsList: byId("ksb-agents-list"),
      externalList: byId("ksb-external-list"),
      externalTitle: byId("ksb-external-title"),
      externalValue: byId("ksb-external-value"),
      externalSub: byId("ksb-external-sub"),
      cliLock: byId("ksb-cli-lock"),
      petCanvas: byId("ksb-pet-canvas"),
      petClip: byId("ksb-pet-clip"),
      petStatus: byId("ksb-pet-status"),
      petStatusText: byId("ksb-pet-status-text"),
      petClock: byId("ksb-pet-clock"),
      petClockNum: byId("ksb-pet-clock-num"),
      petAmpm: byId("ksb-pet-ampm"),
      petLabel: byId("ksb-pet-label"),
      petTotal: byId("ksb-pet-total"),
      petTotalText: byId("ksb-pet-total-text"),
      petRefresh: byId("ksb-pet-stat-refresh"),
      sparks: {
        input: byId("ksb-input-spark"),
        output: byId("ksb-output-spark"),
        cache: byId("ksb-cache-spark"),
        speed: byId("ksb-speed-spark"),
        duration: byId("ksb-duration-spark")
      },
      quota: {
        "5h": { fill: byId("ksb-5h-fill"), pace: byId("ksb-5h-pace"), pct: byId("ksb-5h-pct"), reset: byId("ksb-5h-reset"), rows: byId("ksb-5h-rows") },
        week: { label: byId("ksb-week-label"), fill: byId("ksb-week-fill"), pace: byId("ksb-week-pace"), pct: byId("ksb-week-pct"), reset: byId("ksb-week-reset"), rows: byId("ksb-week-rows") },
        month: { fill: byId("ksb-month-fill"), pace: byId("ksb-month-pace"), pct: byId("ksb-month-pct"), reset: byId("ksb-month-reset"), rows: byId("ksb-month-rows") }
      }
    };
  }
  function mountWidget(hostEl) {
    if (!hostEl) return false;
    let widget = document.getElementById("ksb-widget");
    if (!widget) {
      widget = createWidget();
      hostEl.appendChild(widget);
    } else if (widget.parentElement !== hostEl) {
      hostEl.appendChild(widget);
    }
    if (panel.hasWeeklyQuota == null) panel.hasWeeklyQuota = readStoredHasWeeklyQuota();
    renderWidgetStructure();
    sparkResizeObserver.observe(widget);
    return true;
  }
  function setConnectionHint(text) {
    if (panel.els?.widget) panel.els.widget.title = text || "";
  }
  function readMiniMode() {
    try {
      return localStorage.getItem(MINI_STORAGE_KEY) === "1";
    } catch (error) {
      return false;
    }
  }
  function applyModeClasses() {
    const widget = panel.els?.widget;
    if (!widget) return;
    const miniAvailable = panel.widgetConfig.orderMini.length > 0;
    widget.classList.toggle("ksb-mini", miniAvailable && readMiniMode());
    widget.classList.toggle("ksb-standalone", panel.standaloneMode === true);
    petSyncRendering();
  }
  function applySidebarTidy() {
    const pet = panel.widgetConfig.modules.pet;
    const tidy = !panel.standaloneMode && pet?.sidebarTidy !== false && pet?.show !== "hidden" && sidebarHeaderTidySafe();
    document.documentElement.classList.toggle("ksb-sidebar-tidy", tidy);
  }
  function sidebarHeaderTidySafe() {
    const header = document.querySelector("aside.side .ch");
    if (!header) return true;
    const allowed = /* @__PURE__ */ new Set();
    for (const selector of [".ch-brand", ".ch-collapse"]) {
      const el = header.querySelector(selector);
      if (!el) continue;
      for (let node = el; node && node !== header; node = node.parentElement) allowed.add(node);
      el.querySelectorAll("*").forEach((node) => allowed.add(node));
    }
    return ![...header.querySelectorAll("*")].some(
      (el) => !allowed.has(el) && el.getClientRects().length > 0
    );
  }
  function toggleMini() {
    const widget = panel.els?.widget;
    if (!widget || panel.widgetConfig.orderMini.length === 0) return;
    const mini = !widget.classList.contains("ksb-mini");
    try {
      localStorage.setItem(MINI_STORAGE_KEY, mini ? "1" : "0");
    } catch (error) {
    }
    applyModeClasses();
    setConnectionHint(mini ? t("Mini \u6A21\u5F0F\uFF1A\u70B9\u51FB\u4E0B\u65B9\u533A\u57DF\u5C55\u5F00") : t("Kimi Status \u5DF2\u8FDE\u63A5"));
  }
  function handleLongPressStart(event2) {
    if (!isUserGesture(event2)) return;
    if (editing || panel.quotaAuthRequired || event2.button !== 0) return;
    if (event2.target.closest(".ksb-edit-menu")) return;
    cancelLongPress();
    longPressStart = { x: event2.clientX, y: event2.clientY };
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      longPressStart = null;
      suppressExitClick = true;
      enterEditMode();
    }, 500);
  }
  function cancelLongPress() {
    if (longPressTimer) clearTimeout(longPressTimer);
    longPressTimer = null;
    longPressStart = null;
  }
  function enterEditMode() {
    if (!panel.els?.widget) return;
    editing = true;
    const widget = panel.els.widget;
    widget.classList.add("ksb-editing");
    renderWidgetStructure();
    setTimeout(() => {
      try {
        widget.scrollIntoView({ block: "nearest" });
      } catch {
      }
    }, 0);
    setConnectionHint(t("\u7F16\u8F91\u6A21\u5F0F\uFF1A\u62D6\u62FD\u6A21\u5757\u6392\u5E8F\uFF0C\u70B9 \u2261 \u914D\u7F6E\uFF0CEsc \u6216\u70B9\u7A7A\u767D\u5904\u5B8C\u6210"));
    document.addEventListener("pointerdown", handleOutsidePointerDown, true);
    document.addEventListener("keydown", handleEditKeydown);
  }
  function exitEditMode() {
    editing = false;
    suppressExitClick = false;
    clearDrag();
    menuModuleId = null;
    hideModuleMenu();
    panel.els?.widget?.classList.remove("ksb-editing");
    if (!deps2.isDisposed()) renderWidgetStructure();
    setConnectionHint("");
    document.removeEventListener("pointerdown", handleOutsidePointerDown, true);
    document.removeEventListener("keydown", handleEditKeydown);
  }
  function isEditing() {
    return editing;
  }
  function handleOutsidePointerDown(event2) {
    if (!panel.els?.widget?.contains(event2.target)) exitEditMode();
  }
  function handleEditKeydown(event2) {
    if (event2.key === "Escape") exitEditMode();
  }
  function menuOpts(kind, options, current) {
    const opts = options.map(([value, label]) => `<span class="ksb-menu-opt ${String(current) === String(value) ? "ksb-on" : ""}" data-kind="${escapeHtml(kind)}" data-value="${escapeHtml(value)}">${escapeHtml(label)}</span>`).join("");
    return `<div class="ksb-menu-opts">${opts}</div>`;
  }
  function moduleMenuHTML(id) {
    if (id === "header") {
      const header = panel.widgetConfig.modules.header;
      return `
      <div class="ksb-menu-label">${t("\u6807\u9898\u884C")} \xB7 ${t("\u53F3\u4FA7\u6570\u636E")}</div>
      ${menuOpts("stat", statMenuOptions(), header.stat)}
      <div class="ksb-menu-label">${t("\u70B9\u51FB\u6570\u636E\u8DF3\u8F6C")}</div>
      ${menuOpts("dataLink", dataLinkOptions(), header.dataLink)}
    `;
    }
    const mod = panel.widgetConfig.modules[id];
    const moduleLabel = MODULE_LABELS[id];
    const widthRow = id === "agents" ? "" : `<div class="ksb-menu-label">${t(moduleLabel)} \xB7 ${t("\u5BBD\u5EA6")}</div>
    ${menuOpts("span", [[1, t("\u534A\u5BBD")], [2, t("\u6574\u5BBD")]], mod.span)}`;
    const agentsRow = id === "agents" ? `<div class="ksb-menu-label">${t("\u663E\u793A\u4EE3\u7406")}</div>${agentVisibilityOpts()}` : "";
    const externalRow = id === "external" ? `<div class="ksb-menu-label">${t("\u663E\u793A\u8D26\u6237")}</div>${externalVisibilityOpts()}` : "";
    const chartRangeOpts = panel.standaloneMode ? [["today", t("\u4ECA\u65E5")], ["day", "24h"], ["week", "7d"], ["month", "30d"], ["cycle", t("\u8D26\u671F")]] : [["day", "24h"], ["week", "7d"], ["month", "30d"], ["cycle", t("\u8D26\u671F")]];
    const rangeRow = id === "usageChart" ? `<div class="ksb-menu-label">${t("\u7EDF\u8BA1\u8303\u56F4")}</div>${menuOpts("chartRange", chartRangeOpts, mod.chartRange)}` : "";
    const paceRow = id.startsWith("quota") ? `<div class="ksb-menu-label">${t("\u5300\u901F\u53C2\u7167\u7EBF")}</div>${menuOpts("pace", [[true, t("\u663E\u793A")], [false, t("\u9690\u85CF")]], mod.pace)}
      <div class="ksb-menu-label">${t("\u91CD\u7F6E\u65F6\u95F4\u663E\u793A")}</div>${menuOpts("resetFormat", [["countdown", t("\u5012\u8BA1\u65F6")], ["absolute", t("\u5177\u4F53\u65F6\u95F4")]], mod.resetFormat || "countdown")}` : "";
    const kimiAccountsRow = id.startsWith("quota") && panel.standaloneMode && deps2.openAccountsManager ? `<div class="ksb-menu-label">${t("Kimi \u8D26\u53F7")}</div>
      <div class="ksb-menu-opts"><span class="ksb-menu-opt" data-kind="kimiAccounts" data-value="open">${t("\u8D26\u53F7\u7BA1\u7406\u2026")}</span></div>` : "";
    const statRow = id === "pet" ? `<div class="ksb-menu-label">${t("\u53F3\u4FA7\u6570\u636E")}</div>${menuOpts("stat", statMenuOptions(), mod.stat)}
      <div class="ksb-menu-label">${t("\u70B9\u51FB\u5C0F\u7403\u8DF3\u8F6C")}</div>${menuOpts("ballLink", dataLinkOptions(), mod.ballLink || "none")}` : "";
    const tidyRow = id === "pet" && !panel.standaloneMode ? `<div class="ksb-menu-label">${t("\u4FA7\u680F\u6539\u9020\uFF08\u53BB logo \u4E0A\u79FB\uFF09")}</div>${menuOpts("sidebarTidy", [[true, t("\u5F00\u542F")], [false, t("\u5173\u95ED")]], mod.sidebarTidy !== false)}` : "";
    const panelPetsRow = id === "pet" && panel.standaloneMode && deps2.openPetsManager ? `<div class="ksb-menu-label">${t("\u5BA0\u7269\u5F62\u8C61")}</div>
      <div class="ksb-menu-opts"><span class="ksb-menu-opt" data-kind="panelPets" data-value="open">${t("\u9762\u677F\u5BA0\u7269\u2026")}</span></div>` : "";
    return `
    ${widthRow}
    ${agentsRow}
    ${externalRow}
    ${statRow}
    ${tidyRow}
    ${panelPetsRow}
    ${paceRow}
    ${kimiAccountsRow}
    ${rangeRow}
  `;
  }
  function externalVisibilityOpts() {
    const hidden = panel.widgetConfig.modules.external?.hiddenAccounts || [];
    const unsupported = (panel.externalUnsupported || []).map((item) => `<span class="ksb-menu-opt ksb-off" title="${escapeHtml(item.reason || "")}">${escapeHtml(item.id)} \xB7 ${t("\u4E0D\u652F\u6301\u4F59\u989D\u67E5\u8BE2")}</span>`).join("");
    if (!panel.externalProviders.length && !unsupported) {
      return `<div class="ksb-menu-opts"><span class="ksb-menu-opt">${t("\u6682\u65E0\u5DF2\u914D\u7F6E\u8D26\u6237")}</span></div>`;
    }
    const opts = panel.externalProviders.map((account) => {
      const visible = !hidden.includes(account.id);
      const label = account.keyTail ? `${escapeHtml(account.name)} \xB7 ${escapeHtml(account.keyTail)}` : escapeHtml(account.name);
      return `<span class="ksb-menu-opt ${visible ? "ksb-on" : ""}" data-kind="accountToggle" data-value="${escapeHtml(account.id)}">${label}</span>`;
    }).join("");
    return `<div class="ksb-menu-opts">${opts}</div>`;
  }
  function agentVisibilityOpts() {
    const hidden = panel.widgetConfig.modules.agents?.hiddenAgents || [];
    const opts = panel.sessionAgentOrder.map((agentId) => {
      const visible = !hidden.includes(agentId);
      const model = agentModelLabel(agentId);
      const label = `${agentDisplayName(agentId)}${model ? ` \xB7 ${escapeHtml(model)}` : ""}`;
      return `<span class="ksb-menu-opt ${visible ? "ksb-on" : ""}" data-kind="agentToggle" data-value="${escapeHtml(agentId)}">${label}</span>`;
    }).join("");
    return `<div class="ksb-menu-opts">${opts}</div>`;
  }
  function openModuleMenu(id) {
    menuModuleId = id;
    const menu = panel.els?.editMenu;
    if (!menu) return;
    menu.style.left = "0px";
    menu.style.top = "0px";
    menu.innerHTML = moduleMenuHTML(id);
    menu.hidden = false;
    const anchor = panel.els.widget.querySelector(`.ksb-module[data-module="${id}"] .ksb-module-badge`);
    if (anchor) {
      const widgetRect = panel.els.widget.getBoundingClientRect();
      const rect = anchor.getBoundingClientRect();
      const belowTop = rect.bottom - widgetRect.top + 4;
      if (belowTop + menu.offsetHeight > widgetRect.height) {
        const upTop = rect.top - widgetRect.top - menu.offsetHeight - 4;
        menu.style.top = `${Math.max(4, upTop)}px`;
      } else {
        menu.style.top = `${Math.min(belowTop, Math.max(4, widgetRect.height - menu.offsetHeight - 4))}px`;
      }
      menu.style.left = `${Math.max(0, Math.min(rect.left - widgetRect.left, widgetRect.width - menu.offsetWidth - 4))}px`;
    }
  }
  function hideModuleMenu() {
    if (panel.els?.editMenu) panel.els.editMenu.hidden = true;
  }
  function applyMenuOption(id, kind, value) {
    if (kind === "kimiAccounts" || kind === "panelPets") {
      const open = kind === "kimiAccounts" ? deps2.openAccountsManager : deps2.openPetsManager;
      menuModuleId = null;
      hideModuleMenu();
      if (editing) exitEditMode();
      open?.();
      return;
    }
    const next = JSON.parse(JSON.stringify(panel.widgetConfig));
    if (kind === "dataLink") {
      next.modules.header.dataLink = value;
    } else if (kind === "span") {
      next.modules[id].span = Number(value) === 2 ? 2 : 1;
    } else if (kind === "pace") {
      next.modules[id].pace = value === "true";
    } else if (kind === "resetFormat") {
      next.modules[id].resetFormat = value === "absolute" ? "absolute" : "countdown";
    } else if (kind === "stat") {
      next.modules[id].stat = value;
    } else if (kind === "ballLink") {
      next.modules[id].ballLink = value;
    } else if (kind === "sidebarTidy") {
      next.modules[id].sidebarTidy = value === "true";
    } else if (kind === "chartRange") {
      next.modules[id].chartRange = value;
    } else if (kind === "agentToggle") {
      const hidden = Array.isArray(next.modules.agents.hiddenAgents) ? [...next.modules.agents.hiddenAgents] : [];
      const index = hidden.indexOf(value);
      if (index >= 0) hidden.splice(index, 1);
      else hidden.push(value);
      next.modules.agents.hiddenAgents = hidden;
    } else if (kind === "accountToggle") {
      const hidden = Array.isArray(next.modules.external.hiddenAccounts) ? [...next.modules.external.hiddenAccounts] : [];
      const index = hidden.indexOf(value);
      if (index >= 0) hidden.splice(index, 1);
      else hidden.push(value);
      next.modules.external.hiddenAccounts = hidden;
    }
    applyWidgetConfig(next, { persist: true });
    if (kind === "agentToggle" || kind === "accountToggle") {
      openModuleMenu(id);
      return;
    }
    menuModuleId = null;
    hideModuleMenu();
  }
  function beginModuleDrag(event2, moduleEl) {
    if (!isUserGesture(event2)) return;
    if (!editing || event2.button !== 0) return;
    if (event2.target.closest(".ksb-module-badge")) return;
    event2.preventDefault();
    suppressExitClick = false;
    const rect = moduleEl.getBoundingClientRect();
    dragState = {
      el: moduleEl,
      // 固定基准：拖动全程相对原始位置位移、不碰 DOM，松手才落位，避免反馈振荡闪烁
      origLeft: rect.left,
      origTop: rect.top,
      grabX: event2.clientX - rect.left,
      grabY: event2.clientY - rect.top,
      startX: event2.clientX,
      startY: event2.clientY,
      active: false
    };
    document.addEventListener("pointermove", handleDragMove);
    document.addEventListener("pointerup", handleDragEnd, { once: true });
    document.addEventListener("pointercancel", handleDragEnd, { once: true });
  }
  function regionAtPoint(y) {
    const zones = [
      { key: "hidden", el: panel.els.widget.querySelector(".ksb-region-hidden") },
      { key: "full", el: panel.els.regionFull },
      { key: "mini", el: panel.els.regionMini }
    ].filter((zone) => zone.el);
    return zones.reduce((nearest, zone) => {
      const rect = zone.el.getBoundingClientRect();
      const distance = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
      return !nearest || distance < nearest.distance ? { ...zone, distance } : nearest;
    }, null);
  }
  function handleDragMove(event2) {
    if (!dragState) return;
    if (!dragState.active) {
      const moved = Math.hypot(event2.clientX - dragState.startX, event2.clientY - dragState.startY);
      if (moved < 5) return;
      dragState.active = true;
      dragState.el.classList.add("ksb-dragging");
      hideModuleMenu();
    }
    dragState.el.style.transform = `translate(${event2.clientX - dragState.grabX - dragState.origLeft}px, ${event2.clientY - dragState.grabY - dragState.origTop}px)`;
    const zone = regionAtPoint(event2.clientY)?.key;
    if (zone && zone !== dragState.zone) {
      dragState.zone = zone;
      dragState.el.classList.remove("ksb-drag-to-hidden", "ksb-drag-to-full", "ksb-drag-to-mini");
      dragState.el.classList.add(`ksb-drag-to-${zone}`);
    }
  }
  function placeDraggedModule(x, y) {
    const { el } = dragState;
    const region = regionAtPoint(y)?.el;
    if (!region) return;
    const modules = [...region.children].filter(
      (child) => child !== el && child.classList.contains("ksb-module")
    );
    for (let i = 0; i < modules.length; i++) {
      const child = modules[i];
      const rect = child.getBoundingClientRect();
      if (y < rect.top - 6) {
        region.insertBefore(el, child);
        return;
      }
      if (y > rect.bottom + 6) continue;
      if (x < rect.left + rect.width / 2) {
        region.insertBefore(el, child);
        return;
      }
      const next = modules[i + 1];
      const nextTop = next ? next.getBoundingClientRect().top : Infinity;
      if (nextTop > rect.top + rect.height / 2) {
        const reference = child.nextSibling;
        if (reference !== el) region.insertBefore(el, reference);
        return;
      }
    }
    region.appendChild(el);
  }
  function clearDrag() {
    document.removeEventListener("pointermove", handleDragMove);
    document.removeEventListener("pointerup", handleDragEnd);
    document.removeEventListener("pointercancel", handleDragEnd);
    if (!dragState) return;
    dragState.el.style.transform = "";
    dragState.el.classList.remove("ksb-dragging", "ksb-drag-to-hidden", "ksb-drag-to-full", "ksb-drag-to-mini");
    dragState = null;
  }
  function handleDragEnd(event2) {
    if (!dragState) {
      clearDrag();
      return;
    }
    const { active } = dragState;
    if (active && event2) placeDraggedModule(event2.clientX, event2.clientY);
    clearDrag();
    if (active) commitDragOrder();
  }
  function commitDragOrder() {
    const next = JSON.parse(JSON.stringify(panel.widgetConfig));
    const readZone = (selector) => [...panel.els.widget.querySelectorAll(`${selector} .ksb-module`)].map((m) => m.dataset.module);
    next.orderFull = readZone(".ksb-region-full");
    next.orderMini = readZone(".ksb-region-mini");
    next.orderHidden = readZone(".ksb-region-hidden");
    for (const id of next.orderFull) next.modules[id].show = "full";
    for (const id of next.orderMini) next.modules[id].show = "mini";
    for (const id of next.orderHidden) next.modules[id].show = "hidden";
    applyWidgetConfig(next, { persist: true });
  }
  var MINI_STORAGE_KEY, WEEK_QUOTA_STORAGE_KEY, CONFIG_STORAGE_KEY, MODULE_LABELS, editing, menuModuleId, longPressStart, longPressTimer, dragState, suppressExitClick, deps2, MODULE_HTML, REFRESH_ICON;
  var init_widget_structure = __esm({
    "src/content/widget-structure.js"() {
      init_metrics();
      init_panel_state();
      init_utils();
      init_render();
      init_pet_panel();
      init_quota_accounts_visibility();
      init_walkthrough();
      init_i18n();
      MINI_STORAGE_KEY = "kimi-statusbar.mini";
      WEEK_QUOTA_STORAGE_KEY = "kimi-statusbar.has-week-quota";
      CONFIG_STORAGE_KEY = "kimi-statusbar.config";
      MODULE_LABELS = {
        header: "\u6807\u9898\u884C",
        input: "\u8F93\u5165",
        cache: "\u7F13\u5B58\u547D\u4E2D",
        output: "\u8F93\u51FA",
        speed: "\u901F\u5EA6",
        duration: "\u4E0A\u8F6E\u8017\u65F6",
        quota5h: "5h \u989D\u5EA6",
        quotaWeek: "\u672C\u5468\u989D\u5EA6",
        quotaMonth: "\u672C\u6708\u989D\u5EA6",
        usageChart: "\u6D88\u8017\u91CF",
        pet: "\u5BA0\u7269",
        agents: "\u5B50\u4EE3\u7406",
        external: "\u5916\u90E8\u8D26\u6237"
      };
      editing = false;
      menuModuleId = null;
      longPressStart = null;
      longPressTimer = null;
      dragState = null;
      suppressExitClick = false;
      deps2 = {
        isDisposed: () => false,
        manualRefresh: () => {
        },
        beginOAuth: () => {
        },
        fetchQuota: () => {
        },
        fetchExternalProviders: () => {
        },
        // 独立面板（panel-app）的 Kimi 账号管理视图入口（额度模块 ≡ 菜单「账号管理…」）；
        // 扩展侧为 null——扩展的账号管理在 popup，菜单里不出现这个入口
        openAccountsManager: null,
        // 独立面板（panel-app）的面板宠物配置视图入口（宠物模块 ≡ 菜单「面板宠物…」）；
        // 扩展侧为 null——扩展的宠物配置在 popup 的 roam-pet 板块
        openPetsManager: null,
        // 独立面板（panel-app）没有「连接本地 CLI」的目录授权动作：
        // 锁位改为状态句（bridge 的 ticker 按 status-copy 等级更新）并禁用点击
        cliLockAccumulate: false,
        openUsageCenter: null
      };
      MODULE_HTML = {
        input: () => `
    <div class="ksb-stat">
      <span class="ksb-stat-label">${t("\u8F93\u5165")}</span>
      <span class="ksb-stat-value" id="ksb-input-tokens">0</span>
    </div>
    <svg class="ksb-spark ksb-spark-input" id="ksb-input-spark" viewBox="0 0 100 28" preserveAspectRatio="none"></svg>`,
        cache: () => `
    <div class="ksb-stat">
      <span class="ksb-stat-label">${t("\u7F13\u5B58\u547D\u4E2D")}</span>
      <span class="ksb-stat-value" id="ksb-cache-pct">--</span>
    </div>
    <svg class="ksb-spark ksb-spark-cache" id="ksb-cache-spark" viewBox="0 0 100 28" preserveAspectRatio="none"></svg>`,
        output: () => `
    <div class="ksb-stat">
      <span class="ksb-stat-label">${t("\u8F93\u51FA")}</span>
      <span class="ksb-stat-value" id="ksb-output-tokens">0</span>
    </div>
    <svg class="ksb-spark ksb-spark-output" id="ksb-output-spark" viewBox="0 0 100 28" preserveAspectRatio="none"></svg>`,
        speed: () => `
    <div class="ksb-stat">
      <span class="ksb-stat-label">${t("\u901F\u5EA6")}<span class="ksb-stat-sub" id="ksb-duration-sub" hidden><span class="ksb-duration-word">${t("\u4E0A\u8F6E")}</span><span id="ksb-duration-val"></span></span></span>
      <span class="ksb-stat-value" id="ksb-speed-val">--</span>
    </div>
    <svg class="ksb-spark ksb-spark-speed" id="ksb-speed-spark" viewBox="0 0 100 28" preserveAspectRatio="none"></svg>`,
        duration: () => `
    <div class="ksb-stat">
      <span class="ksb-stat-label">${t("\u4E0A\u8F6E\u8017\u65F6")}</span>
      <span class="ksb-stat-value" id="ksb-duration-value">--</span>
    </div>
    <svg class="ksb-spark ksb-spark-duration" id="ksb-duration-spark" viewBox="0 0 100 28" preserveAspectRatio="none"></svg>`,
        quota5h: () => quotaModuleHTML("5h", "5h"),
        quotaWeek: () => quotaModuleHTML("week", t("\u672C\u5468")),
        quotaMonth: () => quotaModuleHTML("month", t("\u672C\u6708")),
        pet: () => `
    <div class="ksb-pet">
      <div class="ksb-pet-clip" id="ksb-pet-clip"><canvas class="ksb-pet-canvas" id="ksb-pet-canvas" width="112" height="112"></canvas></div>
      <div class="ksb-pet-stats">
        <div class="ksb-pet-total-row">
          <span class="ksb-pet-label-row">
            <span class="ksb-quota-label" id="ksb-pet-label">${t("\u4ECA\u65E5\u6D88\u8017")}</span>
            <button type="button" class="ksb-stat-refresh" id="ksb-pet-stat-refresh" title="${t("\u5237\u65B0\u4F59\u989D")}" hidden>${REFRESH_ICON}</button>
          </span>
          <span class="ksb-pet-total" id="ksb-pet-total">
            <span id="ksb-pet-total-text">--</span>
          </span>
        </div>
        <span class="ksb-pet-status" id="ksb-pet-status" data-status="idle"><span id="ksb-pet-status-text">${t("\u7A7A\u95F2")}</span><span class="ksb-pet-clock" id="ksb-pet-clock" hidden><span id="ksb-pet-clock-num"></span><span id="ksb-pet-ampm"></span></span></span>
      </div>
    </div>`,
        usageChart: () => `
    <div class="ksb-chart">
      <div class="ksb-chart-head">
        <span class="ksb-quota-label" id="ksb-chart-label">${t("\u672C\u5468\u6D88\u8017")}</span>
        <span class="ksb-chart-range" id="ksb-chart-range"></span>
        <span class="ksb-chart-hit" id="ksb-chart-hit"><span class="ksb-chart-hit-full" id="ksb-chart-hit-full"></span><span class="ksb-chart-hit-short" id="ksb-chart-hit-short"></span></span>
      </div>
      <span class="ksb-chart-total" id="ksb-chart-total">--</span>
      <div class="ksb-chart-bars" id="ksb-chart-bars"></div>
    </div>
    ${deps2.cliLockAccumulate ? `<button type="button" class="ksb-cli-lock" id="ksb-cli-lock" disabled>
      <span id="ksb-status-sentence">${t("\u6B63\u5728\u52A0\u8F7D\u6570\u636E\u7EDF\u8BA1\u2026")}</span><small id="kcm-data-status"></small>
    </button>` : `<button type="button" class="ksb-cli-lock" id="ksb-cli-lock">
      <span>${t("\u8FDE\u63A5\u672C\u5730 CLI")}</span><small>${t("\u5F00\u542F24h\u30017d\u300130d\u7EDF\u8BA1")}</small>
    </button>`}`,
        agents: () => `
    <div class="ksb-agents">
      <div class="ksb-agents-head">
        <span class="ksb-quota-label">${t("\u4EE3\u7406")}</span>
        <span class="ksb-agent-metric m-in">${t("\u8F93\u5165")}</span>
        <span class="ksb-agent-metric m-out">${t("\u8F93\u51FA")}</span>
        <span class="ksb-agent-metric m-hit">${t("\u547D\u4E2D")}</span>
      </div>
      <div class="ksb-agents-list" id="ksb-agents-list"></div>
    </div>`,
        external: () => `
    <div class="ksb-stat ksb-external-stat">
      <span class="ksb-stat-label"><span id="ksb-external-title">${t("\u5916\u90E8\u8D26\u6237")}</span><span class="ksb-stat-sub" id="ksb-external-sub" hidden></span></span>
      <span class="ksb-stat-value" id="ksb-external-value">--</span>
    </div>
    <div class="ksb-agents ksb-external-full">
      <div class="ksb-agents-head">
        <span class="ksb-quota-label">${t("\u5916\u90E8\u8D26\u6237")}</span>
      </div>
      <div class="ksb-external-list" id="ksb-external-list"></div>
    </div>`
      };
      REFRESH_ICON = '<svg class="ksb-stat-refresh-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M13.4 8a5.4 5.4 0 1 1-1.6-3.85" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M13.3 1.7v3.1h-3.1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    }
  });

  // src/panel-app/accumulate.js
  function todayKey(now = /* @__PURE__ */ new Date()) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }
  function storage() {
    try {
      return globalThis.localStorage || null;
    } catch (error) {
      return null;
    }
  }
  function migrateV1(legacy) {
    const next = {};
    for (const [day, record] of Object.entries(legacy || {})) {
      if (!record || typeof record !== "object") continue;
      const cacheRead = Number(record.cacheRead) || 0;
      next[day] = {
        input: (Number(record.input) || 0) + cacheRead,
        output: Number(record.output) || 0,
        cacheRead
      };
    }
    return next;
  }
  function load() {
    if (mem) return mem;
    mem = {};
    const s = storage();
    if (!s) return mem;
    try {
      const parsed = JSON.parse(s.getItem(STORAGE_KEY) || "null");
      if (parsed && typeof parsed === "object") {
        mem = parsed;
        return mem;
      }
    } catch (error) {
    }
    try {
      const legacy = JSON.parse(s.getItem(LEGACY_STORAGE_KEY) || "null");
      if (legacy && typeof legacy === "object") {
        mem = migrateV1(legacy);
        scheduleWrite();
      }
    } catch (error) {
      mem = {};
    }
    return mem;
  }
  function scheduleWrite() {
    if (writeTimer || !storage()) return;
    writeTimer = setTimeout(flush, WRITE_DEBOUNCE_MS);
  }
  function flush() {
    writeTimer = null;
    const s = storage();
    if (!s || !mem) return;
    try {
      const stored = JSON.parse(s.getItem(STORAGE_KEY) || "null");
      if (stored && typeof stored === "object") mem = mergeDaily(stored);
      s.setItem(STORAGE_KEY, JSON.stringify(mem));
      s.removeItem?.(LEGACY_STORAGE_KEY);
    } catch (error) {
    }
  }
  function flushAccumulated() {
    if (writeTimer) clearTimeout(writeTimer);
    flush();
  }
  function syncAccumulatedFromStorage(newValue) {
    if (!mem) return;
    try {
      const raw = typeof newValue === "string" ? newValue : storage()?.getItem(STORAGE_KEY);
      const stored = JSON.parse(raw || "null");
      if (stored && typeof stored === "object") {
        mem = mergeDaily(stored);
        revision += 1;
      }
    } catch (error) {
    }
  }
  function accumulatedRevision() {
    return revision;
  }
  function noteStepUsage(usage, isSubagent = false) {
    const normalized = normalizeUsage(usage);
    if (!totalInputTokens(normalized) && !normalized.outputTokens) return;
    const map = load();
    const key = todayKey();
    const bucket = map[key] || (map[key] = emptyUsageBucket());
    addUsageToBucket(bucket, normalized);
    if (isSubagent) addUsageToBucket(bucket.sub || (bucket.sub = emptyUsageBucket()), normalized);
    const keys = Object.keys(map).sort();
    while (keys.length > MAX_DAYS) delete map[keys.shift()];
    revision += 1;
    scheduleWrite();
  }
  function mergeDaily(fileDaily) {
    const out = {};
    for (const [day, rec] of Object.entries(fileDaily || {})) {
      if (rec && typeof rec === "object") setOwnKey(out, day, { ...rec });
    }
    for (const [day, rec] of Object.entries(load())) {
      if (!rec || typeof rec !== "object") continue;
      const cur = getOwnKey(out, day) || emptyUsageBucket();
      const merged = {
        ...emptyUsageBucket(),
        ...cur,
        ...rec,
        input: Math.max(Number(cur.input) || 0, Number(rec.input) || 0),
        output: Math.max(Number(cur.output) || 0, Number(rec.output) || 0),
        cacheRead: Math.max(Number(cur.cacheRead) || 0, Number(rec.cacheRead) || 0)
      };
      if (cur.sub || rec.sub) {
        merged.sub = {
          ...emptyUsageBucket(),
          ...cur.sub || {},
          ...rec.sub || {},
          input: Math.max(Number(cur.sub?.input) || 0, Number(rec.sub?.input) || 0),
          output: Math.max(Number(cur.sub?.output) || 0, Number(rec.sub?.output) || 0),
          cacheRead: Math.max(Number(cur.sub?.cacheRead) || 0, Number(rec.sub?.cacheRead) || 0)
        };
      }
      setOwnKey(out, day, merged);
    }
    return out;
  }
  function hasAccumulated() {
    return Object.keys(load()).length > 0;
  }
  var BUCKET_VERSION, STORAGE_KEY, LEGACY_STORAGE_KEY, MAX_DAYS, WRITE_DEBOUNCE_MS, mem, writeTimer, revision;
  var init_accumulate = __esm({
    "src/panel-app/accumulate.js"() {
      init_metrics();
      BUCKET_VERSION = 2;
      STORAGE_KEY = `kcm.daily.v${BUCKET_VERSION}`;
      LEGACY_STORAGE_KEY = `kcm.daily.v${BUCKET_VERSION - 1}`;
      MAX_DAYS = 90;
      WRITE_DEBOUNCE_MS = 2e3;
      mem = null;
      writeTimer = null;
      revision = 0;
      try {
        globalThis.addEventListener?.("storage", (event2) => {
          if (event2.key && event2.key !== STORAGE_KEY) return;
          syncAccumulatedFromStorage(event2.newValue);
        });
        globalThis.addEventListener?.("pagehide", () => flushAccumulated());
        globalThis.document?.addEventListener?.("visibilitychange", () => {
          if (globalThis.document?.visibilityState === "hidden") flushAccumulated();
        });
      } catch (error) {
      }
    }
  });

  // src/content/cache-hint.js
  function removeClasses() {
    panel.els?.petCanvas?.classList.remove("ksb-cache-hot");
    panel.els?.petTotal?.classList.remove("ksb-cache-state", "ksb-cache-warn");
    panel.els?.petStatus?.classList.remove("ksb-cache-warn");
  }
  function restore() {
    if (!panel.cacheHint.painted) return;
    panel.cacheHint.painted = false;
    panel.els?.petRefresh?.classList.remove("ksb-cache-hide-refresh");
    removeClasses();
    if (panel.els?.petAmpm) panel.els.petAmpm.hidden = false;
    renderPetStats();
    petUpdateStatus(panel.metrics?.agentStatus || "idle");
    petClockTick();
  }
  function cacheHintTouch(at) {
    panel.cacheHint.lastTouchAt = Number.isFinite(at) && at > 0 ? at : Date.now();
    panel.cacheHint.stage = "idle";
    restore();
  }
  function cacheHintSeed(at) {
    panel.cacheHint.lastTouchAt = Number.isFinite(at) && at > 0 ? at : 0;
    panel.cacheHint.stage = "idle";
    restore();
  }
  function cacheHintReset() {
    cacheHintTouch(Date.now());
  }
  function initCacheHint() {
    restore();
    panel.cacheHint.lastTouchAt = 0;
    panel.cacheHint.stage = "idle";
    panel.cacheHint.painted = false;
    panel.cacheHint.turnOpen = false;
    panel.els?.petRefresh?.classList.remove("ksb-cache-hide-refresh");
    removeClasses();
    globalThis.__kcmCacheHint = {
      touch: cacheHintTouch,
      seed: cacheHintSeed,
      reset: cacheHintReset
    };
  }
  function disposeCacheHint() {
    restore();
    for (const el of document.querySelectorAll(".ksb-cache-idle-warn")) {
      el.classList.remove("ksb-cache-idle-warn");
    }
    try {
      delete globalThis.__kcmCacheHint;
    } catch (error) {
      globalThis.__kcmCacheHint = void 0;
    }
  }
  var init_cache_hint = __esm({
    "src/content/cache-hint.js"() {
      init_panel_state();
      init_render();
      init_pet_panel();
    }
  });

  // src/panel-app/quota-labels.js
  function defaultStorage() {
    try {
      return globalThis.localStorage || null;
    } catch {
      return null;
    }
  }
  function isValidRowId(id) {
    return typeof id === "string" && id.length > 0 && id.length <= MAX_ROW_ID_LEN && !BLOCKED_KEYS.has(id);
  }
  function cleanAliasText(value) {
    if (typeof value !== "string") return "";
    return value.trim().slice(0, QUOTA_LABEL_MAX_LEN).trim();
  }
  function readQuotaLabelAliases(storage2 = defaultStorage()) {
    if (!storage2 || typeof storage2.getItem !== "function") return {};
    let raw = null;
    try {
      const text = storage2.getItem(QUOTA_LABEL_ALIASES_KEY);
      if (!text) return {};
      raw = JSON.parse(text);
    } catch {
      return {};
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!isValidRowId(k)) continue;
      const cleaned = cleanAliasText(v);
      if (cleaned) out[k] = cleaned;
    }
    return out;
  }
  function writeQuotaLabelAlias(storage2 = defaultStorage(), rowId, rawLabel) {
    const current = readQuotaLabelAliases(storage2);
    if (!isValidRowId(rowId)) return current;
    const next = { ...current };
    const cleaned = cleanAliasText(rawLabel);
    if (cleaned) next[rowId] = cleaned;
    else delete next[rowId];
    try {
      storage2?.setItem?.(QUOTA_LABEL_ALIASES_KEY, JSON.stringify(next));
    } catch {
    }
    return next;
  }
  function quotaRowLabelWithAlias(rowId, defaultLabel, aliases) {
    if (!isValidRowId(rowId) || !aliases || typeof aliases !== "object") return defaultLabel;
    if (!Object.prototype.hasOwnProperty.call(aliases, rowId)) return defaultLabel;
    const alias = cleanAliasText(aliases[rowId]);
    return alias || defaultLabel;
  }
  var QUOTA_LABEL_ALIASES_KEY, QUOTA_LABEL_MAX_LEN, BLOCKED_KEYS, MAX_ROW_ID_LEN;
  var init_quota_labels = __esm({
    "src/panel-app/quota-labels.js"() {
      QUOTA_LABEL_ALIASES_KEY = "kcm.quotaLabelAliases";
      QUOTA_LABEL_MAX_LEN = 24;
      BLOCKED_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
      MAX_ROW_ID_LEN = 80;
    }
  });

  // src/panel-app/quota-channels.js
  function isStaleFetchedAt(fetchedAt, now) {
    return fetchedAt === null || fetchedAt > now + MAX_FETCH_FUTURE_SKEW_MS || now - fetchedAt > QUOTA_STALE_MS;
  }
  function ownAlias(aliases, id) {
    if (!aliases || typeof aliases !== "object" || !Object.prototype.hasOwnProperty.call(aliases, id)) return "";
    return typeof aliases[id] === "string" ? aliases[id] : "";
  }
  function createChannelQuota({ panel: panel2, t: t2, renderQuotaAccounts: renderQuotaAccounts2, updateBalanceAccounts: updateBalanceAccounts2, updateBalance: updateBalance2, getLabelAliases }) {
    const readAliases = typeof getLabelAliases === "function" ? getLabelAliases : () => readQuotaLabelAliases();
    let secondaryAccounts = [];
    let oauthAccounts = [];
    function getSecondaryAccounts2() {
      return secondaryAccounts;
    }
    function getOAuthAccounts2() {
      return oauthAccounts;
    }
    function finiteOrNull2(value) {
      if (value === null || value === void 0 || value === "") return null;
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    }
    function accountMainRow(prefix, aliases, now) {
      const fetchedAt = finiteOrNull2(panel2.quotaWindowFetchedAt?.[prefix]) ?? finiteOrNull2(panel2.quotaFetchedAt);
      return {
        id: "kimi-current",
        label: quotaRowLabelWithAlias("kimi-current", t2("\u4E3B"), aliases),
        pct: panel2.lastQuotaPct[prefix],
        resetMs: panel2.quotaResetAt[prefix],
        fetchedAt,
        stale: isStaleFetchedAt(fetchedAt, now)
      };
    }
    function secondaryRow(a, pctKey, resetKey, now, aliases) {
      const fetchedAt = finiteOrNull2(a.fetchedAt);
      return {
        id: a.id,
        label: quotaRowLabelWithAlias(a.id, a.label, aliases),
        pct: a[pctKey] ?? null,
        resetMs: a[resetKey] ?? null,
        needsReauth: a.needsReauth === true,
        fetchedAt,
        stale: a.needsReauth === true || isStaleFetchedAt(fetchedAt, now)
      };
    }
    function renderCombined() {
      if (!secondaryAccounts.length) {
        renderQuotaAccounts2("5h", []);
        renderQuotaAccounts2("week", []);
        renderQuotaAccounts2("month", []);
        updateBalanceAccounts2([]);
        updateBalance2();
        return;
      }
      const now = Date.now();
      const aliases = readAliases() || {};
      renderQuotaAccounts2("5h", [
        accountMainRow("5h", aliases, now),
        ...secondaryAccounts.map((a) => secondaryRow(a, "pct5h", "reset5hMs", now, aliases))
      ]);
      renderQuotaAccounts2("week", [
        accountMainRow("week", aliases, now),
        ...secondaryAccounts.map((a) => secondaryRow(a, "pctWeek", "resetWeekMs", now, aliases))
      ]);
      renderQuotaAccounts2("month", [
        accountMainRow("month", aliases, now),
        ...secondaryAccounts.map((a) => secondaryRow(a, "pctMonth", "resetMonthMs", now, aliases))
      ]);
      updateBalanceAccounts2([
        { id: "kimi-current", label: quotaRowLabelWithAlias("kimi-current", t2("\u4E3B"), aliases), wallet: panel2.lastWallet },
        ...secondaryAccounts.map((a) => ({ id: a.id, label: quotaRowLabelWithAlias(a.id, a.label, aliases), wallet: a.wallet }))
      ]);
    }
    function getLabelTargets() {
      const aliases = readAliases() || {};
      return [
        { id: "kimi-current", defaultLabel: t2("\u4E3B"), alias: ownAlias(aliases, "kimi-current") },
        ...secondaryAccounts.map((a) => ({ id: a.id, defaultLabel: a.label, alias: ownAlias(aliases, a.id) }))
      ];
    }
    function push(msg) {
      const list2 = Array.isArray(msg?.accounts) ? msg.accounts : [];
      secondaryAccounts = list2.filter((a) => a && typeof a.id === "string" && typeof a.label === "string");
      if (Array.isArray(msg?.oauthAccounts)) {
        oauthAccounts = msg.oauthAccounts.filter((a) => a && typeof a.id === "string" && typeof a.label === "string");
      }
      renderCombined();
    }
    function onMainQuotaUpdated() {
      if (secondaryAccounts.length) renderCombined();
    }
    return { getSecondaryAccounts: getSecondaryAccounts2, getOAuthAccounts: getOAuthAccounts2, getLabelTargets, push, renderCombined, onMainQuotaUpdated, accountMainRow };
  }
  var MAX_FETCH_FUTURE_SKEW_MS;
  var init_quota_channels = __esm({
    "src/panel-app/quota-channels.js"() {
      init_metrics();
      init_quota_labels();
      MAX_FETCH_FUTURE_SKEW_MS = 3e4;
    }
  });

  // src/panel-app/bridge.js
  function getSessionId() {
    return currentSessionId;
  }
  function subscribeBridgeFeed(listener) {
    if (typeof listener !== "function") return () => {
    };
    bridgeFeedListeners.add(listener);
    return () => bridgeFeedListeners.delete(listener);
  }
  function notifyBridgeFeed(msg) {
    for (const listener of [...bridgeFeedListeners]) {
      try {
        listener(msg);
      } catch {
      }
    }
  }
  function setAgentWorkStatus(status) {
    deferredWorkStatus = status;
    if (activeToolCalls > 0 || Date.now() < toolStatusUntil) {
      setAgentStatus("executing");
      return;
    }
    setAgentStatus(status);
  }
  function clearToolStatus() {
    activeToolCalls = 0;
    toolStatusUntil = 0;
    deferredWorkStatus = "thinking";
    if (toolStatusTimer) clearTimeout(toolStatusTimer);
    toolStatusTimer = null;
  }
  function beginToolStatus() {
    activeToolCalls += 1;
    toolStatusUntil = Math.max(toolStatusUntil, Date.now() + TOOL_STATUS_MIN_MS);
    if (toolStatusTimer) clearTimeout(toolStatusTimer);
    toolStatusTimer = null;
    setAgentStatus("executing");
  }
  function finishToolStatus() {
    activeToolCalls = Math.max(0, activeToolCalls - 1);
    if (activeToolCalls > 0) {
      setAgentStatus("executing");
      return;
    }
    const remaining = toolStatusUntil - Date.now();
    if (remaining <= 0) {
      toolStatusUntil = 0;
      setAgentStatus(deferredWorkStatus);
      return;
    }
    if (toolStatusTimer) clearTimeout(toolStatusTimer);
    toolStatusTimer = setTimeout(() => {
      toolStatusTimer = null;
      toolStatusUntil = 0;
      if (activeToolCalls === 0) setAgentStatus(deferredWorkStatus);
    }, remaining);
  }
  function isSubagentEvent(message, payload) {
    const id = message.agent_id ?? payload.agent_id ?? payload.agentId ?? payload.subagentId;
    return Boolean(id) && id !== "main";
  }
  function eventAgentId(message, payload) {
    return message.agent_id ?? payload.agent_id ?? payload.agentId ?? payload.subagentId ?? "main";
  }
  function rememberStep(key) {
    if (!key) return;
    completedStepIds.delete(key);
    completedStepIds.add(key);
    if (completedStepIds.size > COMPLETED_STEP_ID_LIMIT) {
      completedStepIds.delete(completedStepIds.values().next().value);
    }
  }
  function rememberCompletedTurn(key) {
    if (!key) return;
    completedTurnIds.delete(key);
    completedTurnIds.add(key);
    if (completedTurnIds.size > COMPLETED_TURN_ID_LIMIT) {
      completedTurnIds.delete(completedTurnIds.values().next().value);
    }
  }
  function handleStepCompleted(payload, agentId) {
    const key = stepEventKey(payload, agentId);
    if (key && completedStepIds.has(key)) return;
    const usage = normalizeUsage(payload.usage || payload.token_usage);
    panel.metrics.inputTokens += usage.inputTokens;
    panel.metrics.outputTokens += usage.outputTokens;
    panel.metrics.cacheReadTokens += usage.cacheReadTokens;
    panel.metrics.cacheCreationTokens += usage.cacheCreationTokens;
    noteStepUsage(usage, agentId !== "main");
    noteAgentUsage(agentId, payload.model || payload.modelAlias, usage);
    pushStepSample(payload, agentId);
    rememberStep(key);
    renderAll();
  }
  function noteReplayedStep(payload, agentId) {
    registerSessionAgent(agentId);
    const model = payload.model || payload.modelAlias;
    if (typeof model === "string" && model.trim()) setOwnKey(panel.agentModelHint, agentId, model.trim());
  }
  function handleAgentStatusEvent(payload) {
    const status = payload.status || payload.agent_status;
    if (status === "idle" || status === "waiting") {
      setAgentWorkStatus("idle");
      return;
    }
    if (!panel.petTurnActive) return;
    if (status === "thinking" || status === "processing" || status === "running" || status === "working") {
      setAgentWorkStatus("thinking");
    }
  }
  function handleEvent(message) {
    if (!message || typeof message !== "object") return;
    if (message.session_id && message.session_id !== currentSessionId) return;
    const payload = message.payload && typeof message.payload === "object" ? message.payload : message;
    const seq = Number(message.seq);
    const hasSeq = Number.isFinite(seq);
    if (message.kcmReplay === true) {
      if (message.type === "turn.step.completed") {
        const replayAgent = eventAgentId(message, payload);
        if (message.kcmReplayHistory === true) {
          noteReplayedStep(payload, replayAgent);
          const key = stepEventKey(payload, replayAgent);
          if (key && !completedStepIds.has(key)) {
            pushStepSample(payload, replayAgent);
            rememberStep(key);
          } else if (!key && sessionSamples2.length === 0) {
            pushStepSample(payload, replayAgent);
          }
        } else if ((!hasSeq || seq > lastUsageSeq) && !completedStepIds.has(stepEventKey(payload, replayAgent))) {
          handleStepCompleted(payload, replayAgent);
        }
        if (hasSeq) lastUsageSeq = Math.max(lastUsageSeq, seq);
      } else if (message.type === "turn.ended" || message.type === "turn.completed") {
        const replayDuration = Number(payload.durationMs ?? payload.duration_ms ?? payload.duration);
        const turnId = payload.turnId || payload.turn_id;
        const turnKey = turnId ? `${eventAgentId(message, payload)}\0${turnId}` : "";
        if (Number.isFinite(replayDuration) && replayDuration > 0 && !completedTurnIds.has(turnKey)) {
          recordTurnDuration(replayDuration);
          rememberCompletedTurn(turnKey);
        }
      }
      renderAll();
      return;
    }
    switch (message.type) {
      case "turn.started":
        cacheHintTouch(cacheTouchAt(message));
        clearToolStatus();
        petBeginTurn();
        setAgentStatus("thinking");
        break;
      case "turn.step.started":
        if (!isSubagentEvent(message, payload)) cacheHintTouch(cacheTouchAt(message));
        setAgentWorkStatus(isSubagentEvent(message, payload) ? "subagent" : "thinking");
        break;
      case "turn.step.completed": {
        const stepAgent = eventAgentId(message, payload);
        if (!hasSeq || message.volatile === true || seq > lastUsageSeq) {
          handleStepCompleted(payload, stepAgent);
          if (hasSeq && message.volatile !== true) lastUsageSeq = seq;
        }
        setAgentWorkStatus(isSubagentEvent(message, payload) ? "subagent" : "thinking");
        break;
      }
      case "thinking.delta":
        if (!isSubagentEvent(message, payload) && deferredWorkStatus !== "thinking") {
          setAgentWorkStatus("thinking");
        }
        break;
      case "assistant.delta":
        if (!isSubagentEvent(message, payload) && deferredWorkStatus !== "replying") {
          setAgentWorkStatus("replying");
        }
        break;
      case "subagent.spawned":
      case "subagent.started":
      case "subagent.suspended": {
        const subId = payload.subagentId ?? payload.agentId;
        if (subId) {
          registerSessionAgent(String(subId));
          panel.activeSubagents.add(String(subId));
        }
        setAgentWorkStatus("subagent");
        break;
      }
      case "subagent.completed":
      case "subagent.failed": {
        const subId = payload.subagentId ?? payload.agentId;
        if (subId) panel.activeSubagents.delete(String(subId));
        setAgentWorkStatus("thinking");
        break;
      }
      case "tool.call.started":
        beginToolStatus();
        break;
      case "tool.result":
        finishToolStatus();
        break;
      case "turn.ended":
      case "turn.completed": {
        const duration = Number(payload.durationMs ?? payload.duration_ms ?? payload.duration);
        if (Number.isFinite(duration) && duration > 0) {
          recordTurnDuration(duration);
          const turnId = payload.turnId || payload.turn_id;
          const turnKey = turnId ? `${eventAgentId(message, payload)}\0${turnId}` : "";
          rememberCompletedTurn(turnKey);
        }
        clearToolStatus();
        setAgentStatus("idle");
        markLastSampleTurnEnd();
        petCompleteTurn();
        renderAll();
        break;
      }
      case "event.session.work_changed": {
        const busy = Boolean(payload.busy || payload.main_turn_active);
        if (busy && !panel.petTurnActive) break;
        setAgentWorkStatus(busy ? "thinking" : "idle");
        break;
      }
      case "agent.status.updated":
        handleAgentStatusEvent(payload);
        break;
      case "error":
        if (payload?.code === "provider.rate_limit") setAgentStatus("ratelimit");
        break;
      default:
        break;
    }
  }
  function handleQuota(msg) {
    const quota = msg.quota || {};
    const fiveHour = quota.limit5h || quota["5h"];
    const week = weeklyQuota(quota);
    const month = monthlyTotalQuota(quota);
    const hasQuotaWindows = Boolean(
      fiveHour || week || month || quota.limit7d || quota.limit_7d || quota.limitWeek || quota.week || quota.usage || quota.monthTotal || quota.limit_month_total || quota.monthCode || quota.limit_month_code
    );
    const walletOnly = !hasQuotaWindows && Object.hasOwn(quota, "wallet");
    if (!walletOnly) {
      panel.quotaFetchedAt = Date.now();
      const windowTimes = panel.quotaWindowFetchedAt || (panel.quotaWindowFetchedAt = {});
      if (fiveHour) {
        const rawRatio = fiveHour.usedRatio;
        if (rawRatio !== null && rawRatio !== void 0 && rawRatio !== "" && Number.isFinite(Number(rawRatio))) {
          updateProgress("5h", Number(rawRatio) * 100);
          windowTimes["5h"] = Date.now();
        }
        updateResetText("5h", parseResetTime(fiveHour.resetAt));
      }
      setWeeklyQuotaAvailable(Boolean(week));
      if (week) {
        updateProgress("week", week.usedRatio * 100);
        updateResetText("week", parseResetTime(week.resetAt));
        windowTimes.week = Date.now();
      }
      panel.lastMonthQuota = month;
      renderMonthlyQuota();
      if (month) windowTimes.month = Date.now();
    }
    const extra = msg.extraUsage;
    const hasCents = Boolean(extra && typeof extra === "object" && extra.balanceCents !== null && extra.balanceCents !== void 0 && extra.balanceCents !== "" && Number.isFinite(Number(extra.balanceCents)));
    const extraStatus = String(extra?.status || "").toUpperCase();
    const hasWebBalance = Boolean(extra && typeof extra === "object" && (extraStatus === "STATUS_DISABLED" || (extraStatus === "STATUS_ACTIVE" || extraStatus === "STATUS_ENABLED") && extra.balance && extra.balance.amountLeft !== null && extra.balance.amountLeft !== void 0 && extra.balance.amountLeft !== "" && Number.isFinite(Number(extra.balance.amountLeft))));
    if (hasCents || hasWebBalance) {
      liveBalanceAt = Date.now();
      updateBalance(msg.extraUsage);
    } else if ("wallet" in quota) {
      const snapshotAt = Date.parse(msg.walletFetchedAt || "") || 0;
      if (!liveBalanceAt || snapshotAt > liveBalanceAt) {
        updateBalance(quota.wallet, msg.walletFetchedAt);
      }
    }
    channelQuota.onMainQuotaUpdated();
  }
  function handleQuotaAccounts(msg) {
    channelQuota.push(msg);
  }
  function setPetInstallHandler(fn) {
    petInstallHandler = fn;
  }
  function handleUsageDaily(msg) {
    lastFileDaily = msg.daily && typeof msg.daily === "object" ? msg.daily : {};
    panel.usageHourlyCache = msg.hourly && typeof msg.hourly === "object" ? msg.hourly : {};
    panel.cliSessionSummary = msg.sessions && typeof msg.sessions === "object" ? msg.sessions : {};
    panel.cliUsageConnected = msg.connected !== false;
    panel.secondaryModelName = panel.cliUsageConnected && typeof msg.secondaryModel === "string" ? msg.secondaryModel : "";
    try {
      globalThis.__kcmDebug = { ...globalThis.__kcmDebug, usageDailyOk: true };
    } catch (error) {
    }
    refreshDailyChart();
    if (metrics2.inputTokens + metrics2.outputTokens + metrics2.cacheReadTokens + metrics2.cacheCreationTokens === 0 && applySessionSeed(currentSessionId)) {
      renderAll();
    }
  }
  function applySessionSeed(sid, { agentsOnly = false } = {}) {
    const seed = getOwnKey(panel.cliSessionSummary, sid);
    if (!seed || typeof seed !== "object") return false;
    if (!agentsOnly) {
      metrics2.inputTokens = Math.max(
        0,
        toNonNegativeInteger(seed.input) - toNonNegativeInteger(seed.cacheRead)
      );
      metrics2.outputTokens = toNonNegativeInteger(seed.output);
      metrics2.cacheReadTokens = toNonNegativeInteger(seed.cacheRead);
      metrics2.cacheCreationTokens = 0;
    }
    const agents = seed.agents && typeof seed.agents === "object" ? seed.agents : {};
    const names = Object.keys(agents).sort((a, b) => {
      if (a === "main") return -1;
      if (b === "main") return 1;
      return (getOwnKey(agents, a)?.firstAt || 0) - (getOwnKey(agents, b)?.firstAt || 0);
    });
    for (const name of names.length ? names : ["main"]) {
      seedSessionAgent(name, getOwnKey(agents, name)?.models);
    }
    return true;
  }
  function refreshDailyChart() {
    const revision2 = accumulatedRevision();
    const hour = usageHourKey(/* @__PURE__ */ new Date());
    if (lastChartFileDaily === lastFileDaily && lastChartAccumulatedRevision === revision2 && lastChartHour === hour) return;
    const merged = mergeDaily(lastFileDaily);
    panel.usageDailyCache = merged;
    if (Object.keys(merged).length > 0) panel.cliUsageConnected = true;
    renderChart();
    renderAgents();
    renderStatSlots();
    lastChartFileDaily = lastFileDaily;
    lastChartAccumulatedRevision = revision2;
    lastChartHour = hour;
  }
  function handleStatus(msg) {
    if (typeof msg.sessionId === "string" && msg.sessionId) currentSessionId = msg.sessionId;
    setAgentStatus(getOwnKey(STATUS_MAP, msg.status) || "idle");
  }
  function usableSnapshotUsage(snapshot) {
    const raw = snapshot?.usage;
    if (!raw || typeof raw !== "object") return null;
    const usage = normalizeUsage(raw);
    return totalInputTokens(usage) + usage.outputTokens > 0 ? usage : null;
  }
  function cachePanelState(sid) {
    if (!sid || sid === DEFAULT_SESSION_ID) return;
    panelSessionCache.delete(sid);
    panelSessionCache.set(sid, {
      inputTokens: metrics2.inputTokens,
      outputTokens: metrics2.outputTokens,
      cacheReadTokens: metrics2.cacheReadTokens,
      cacheCreationTokens: metrics2.cacheCreationTokens,
      lastDuration: metrics2.lastDuration,
      agentStatus: metrics2.agentStatus,
      petStatusSince: getPetStatusSince(),
      sessionSamples: sessionSamples2.slice(),
      turnDurations: turnDurations2.slice(),
      completedTurnIds: [...completedTurnIds],
      agentTotals: JSON.parse(JSON.stringify(agentTotals)),
      // 按「代理 × 模型」的拆分与当前模型标记一起存：切回来时子代理各行的数字、
      // 各行的模型名都能原样回来（只有合计没法还原出哪一行是哪个模型）
      agentModels: JSON.parse(JSON.stringify(panel.agentModels)),
      agentModelHint: { ...panel.agentModelHint },
      sessionAgentOrder: sessionAgentOrder.slice()
    });
    while (panelSessionCache.size > PANEL_SESSION_CACHE_LIMIT) {
      panelSessionCache.delete(panelSessionCache.keys().next().value);
    }
  }
  function copyOwnKeys(target, source) {
    for (const key of Object.keys(source || {})) {
      setOwnKey(target, key, source[key]);
    }
  }
  function restorePanelState(sid) {
    const cached = panelSessionCache.get(sid);
    if (!cached) return false;
    panelSessionCache.delete(sid);
    panelSessionCache.set(sid, cached);
    metrics2.inputTokens = cached.inputTokens;
    metrics2.outputTokens = cached.outputTokens;
    metrics2.cacheReadTokens = cached.cacheReadTokens;
    metrics2.cacheCreationTokens = cached.cacheCreationTokens;
    metrics2.lastDuration = cached.lastDuration;
    metrics2.agentStatus = cached.agentStatus;
    sessionSamples2.length = 0;
    sessionSamples2.push(...cached.sessionSamples);
    for (const sample of sessionSamples2) {
      if (sample.stepId) rememberStep(`${sample.agentId || "main"}:${sample.stepId}`);
    }
    turnDurations2.length = 0;
    turnDurations2.push(...cached.turnDurations);
    for (const key of cached.completedTurnIds || []) rememberCompletedTurn(key);
    Object.keys(agentTotals).forEach((key) => delete agentTotals[key]);
    copyOwnKeys(agentTotals, cached.agentTotals);
    Object.keys(panel.agentModels).forEach((key) => delete panel.agentModels[key]);
    copyOwnKeys(panel.agentModels, cached.agentModels);
    Object.keys(panel.agentModelHint).forEach((key) => delete panel.agentModelHint[key]);
    copyOwnKeys(panel.agentModelHint, cached.agentModelHint);
    sessionAgentOrder.length = 0;
    sessionAgentOrder.push(...cached.sessionAgentOrder);
    restoredPetStatusSince = cached.petStatusSince;
    return true;
  }
  function cacheTouchAt(message) {
    const timestamp = Date.parse(message?.timestamp || "");
    if (Number.isFinite(timestamp) && timestamp > 0) return timestamp;
    const time = Number(message?.time);
    return Number.isFinite(time) && time > 0 ? time : Date.now();
  }
  function applySnapshotUsage(sid, usage) {
    panel.metrics.inputTokens = usage.inputTokens;
    panel.metrics.outputTokens = usage.outputTokens;
    panel.metrics.cacheReadTokens = usage.cacheReadTokens;
    panel.metrics.cacheCreationTokens = usage.cacheCreationTokens;
    if (!applySessionSeed(sid, { agentsOnly: true })) {
      registerSessionAgent("main");
      const mainTotals = panel.agentTotals.main;
      mainTotals.inputTokens = usage.inputTokens;
      mainTotals.outputTokens = usage.outputTokens;
      mainTotals.cacheReadTokens = usage.cacheReadTokens;
      mainTotals.cacheCreationTokens = usage.cacheCreationTokens;
    }
  }
  function handleSessionSwitch(msg) {
    const sid = typeof msg.sid === "string" ? msg.sid : "";
    if (!sid) return;
    if (sid === currentSessionId) {
      const usage2 = usableSnapshotUsage(msg.snapshot);
      const empty = totalInputTokens(metrics2) + metrics2.outputTokens + metrics2.cacheCreationTokens === 0;
      if (usage2 && empty) {
        applySnapshotUsage(sid, usage2);
        renderAll();
      }
      const updatedAt = Date.parse(msg.snapshot?.updatedAt || "") || 0;
      if (updatedAt) cacheHintSeed(updatedAt);
      if (msg.snapshot?.busy === false) setAgentStatus("idle");
      else if (msg.snapshot?.busy === true && !panel.petTurnActive) setAgentStatus("thinking");
      return;
    }
    cachePanelState(currentSessionId);
    currentSessionId = sid;
    lastUsageSeq = 0;
    resetForSessionSwitch();
    if (panel.cacheHint) panel.cacheHint.turnOpen = true;
    completedStepIds.clear();
    completedTurnIds.clear();
    cacheHintSeed(Date.parse(msg.snapshot?.updatedAt || "") || 0);
    clearToolStatus();
    resetMetrics();
    const restored = restorePanelState(sid);
    const usage = usableSnapshotUsage(msg.snapshot);
    if (usage) {
      applySnapshotUsage(sid, usage);
    } else if (!restored) {
      applySessionSeed(sid);
    }
    const status = typeof msg.snapshot?.busy === "boolean" ? msg.snapshot.busy ? "thinking" : "idle" : restored ? panel.metrics.agentStatus : "idle";
    setAgentStatus(status);
    if (restored && PET_ANSWER_STATUSES.includes(status)) {
      setPetStatusSince(restoredPetStatusSince);
      petClockTick();
    }
    renderAll();
    renderStatSlots();
  }
  function handleExternal(msg) {
    panel.externalProviders = Array.isArray(msg.providers) ? msg.providers : [];
    panel.externalUnsupported = Array.isArray(msg.unsupported) ? msg.unsupported : [];
    renderExternal();
  }
  function dispatch(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.v != null && msg.v !== 1) {
      console.warn("[Kimi Status] \u5FFD\u7565\u672A\u77E5\u7248\u672C\u7684\u63A8\u9001\u6D88\u606F", msg);
      return;
    }
    if (typeof msg.sessionId === "string" && msg.sessionId) currentSessionId = msg.sessionId;
    switch (msg.type) {
      case "quota":
        handleQuota(msg);
        break;
      case "quotaAccounts":
        handleQuotaAccounts(msg);
        break;
      case "petInstall":
        petInstallHandler?.(msg.pet);
        break;
      case "event":
        handleEvent(msg.event);
        break;
      case "usageDaily":
        handleUsageDaily(msg);
        break;
      case "status":
        handleStatus(msg);
        break;
      case "external":
        handleExternal(msg);
        break;
      case "petConfig":
        roamPetApplyDesktopConfig(msg.config);
        break;
      case "session":
        handleSessionSwitch(msg);
        break;
      default:
        break;
    }
  }
  function safeDispatch(msg) {
    try {
      dispatch(msg);
    } catch (error) {
      console.error("[Kimi Status] \u63A8\u9001\u6D88\u606F\u5904\u7406\u5931\u8D25", msg?.type, error);
      try {
        globalThis.__kcmDebug = {
          ...globalThis.__kcmDebug,
          dispatchError: `${msg?.type}: ${error?.message || error}`
        };
      } catch (e) {
      }
    } finally {
      notifyBridgeFeed(msg);
    }
  }
  function installBridge() {
    globalThis.__kcm = {
      push: (msg) => {
        if (!bridgeReady) {
          pendingMessages.push(msg);
          return;
        }
        safeDispatch(msg);
      }
    };
  }
  function markBridgeReady() {
    if (bridgeReady) return;
    bridgeReady = true;
    while (pendingMessages.length) safeDispatch(pendingMessages.shift());
  }
  function tickStatusSentence() {
    const d = globalThis.__kcmDebug || {};
    const wsState = String(d.wsState || "");
    const disconnected = d.kapKnown === false || wsState.startsWith("closed") || wsState === "\u7B49kap\u6E90";
    if (disconnected && !disconnectedSince) disconnectedSince = Date.now();
    if (!disconnected) disconnectedSince = 0;
    const level = summarizeStatus({
      dispatchError: d.dispatchError,
      connected: panel.cliUsageConnected,
      usageDailyOk: d.usageDailyOk,
      hasAccum: hasAccumulated(),
      fileState: d.fileState,
      kapKnown: d.kapKnown,
      wsState: d.wsState,
      connectingMs: disconnectedSince ? Date.now() - disconnectedSince : 0
    });
    panel.statusLevel = level;
    const sentence = document.getElementById("ksb-status-sentence");
    if (sentence && level !== "ok") {
      const text = t(STATUS_LONG[level]);
      if (sentence !== lastStatusElement || text !== lastStatusText) {
        sentence.textContent = text;
        lastStatusElement = sentence;
        lastStatusText = text;
      }
    }
  }
  function installStatusTicker() {
    if (statusTickerTimer !== null) {
      clearInterval(statusTickerTimer);
      statusTickerTimer = null;
    }
    tickStatusSentence();
    statusTickerTimer = setInterval(tickStatusSentence, 1e3);
  }
  function disposeBridge() {
    if (statusTickerTimer !== null) {
      clearInterval(statusTickerTimer);
      statusTickerTimer = null;
    }
    if (toolStatusTimer) {
      clearTimeout(toolStatusTimer);
      toolStatusTimer = null;
    }
    bridgeReady = false;
    pendingMessages.length = 0;
  }
  var TOOL_STATUS_MIN_MS, DEFAULT_SESSION_ID, STATUS_MAP, currentSessionId, lastUsageSeq, completedStepIds, completedTurnIds, COMPLETED_STEP_ID_LIMIT, COMPLETED_TURN_ID_LIMIT, metrics2, sessionSamples2, turnDurations2, agentTotals, sessionAgentOrder, PANEL_SESSION_CACHE_LIMIT, panelSessionCache, restoredPetStatusSince, activeToolCalls, toolStatusUntil, toolStatusTimer, deferredWorkStatus, bridgeFeedListeners, liveBalanceAt, channelQuota, getSecondaryAccounts, getOAuthAccounts, getQuotaLabelTargets, refreshQuotaChannels, petInstallHandler, lastFileDaily, lastChartFileDaily, lastChartAccumulatedRevision, lastChartHour, bridgeReady, pendingMessages, disconnectedSince, lastStatusElement, lastStatusText, statusTickerTimer;
  var init_bridge = __esm({
    "src/panel-app/bridge.js"() {
      init_metrics();
      init_transcript();
      init_quota_plans();
      init_widget_structure();
      init_accumulate();
      init_status_copy();
      init_i18n();
      init_cache_hint();
      init_panel_state();
      init_render();
      init_quota_channels();
      init_pet_panel();
      init_utils();
      TOOL_STATUS_MIN_MS = 1500;
      DEFAULT_SESSION_ID = "panel";
      STATUS_MAP = {
        idle: "idle",
        working: "thinking",
        waiting: "idle",
        offline: "offline"
      };
      currentSessionId = DEFAULT_SESSION_ID;
      lastUsageSeq = 0;
      completedStepIds = /* @__PURE__ */ new Set();
      completedTurnIds = /* @__PURE__ */ new Set();
      COMPLETED_STEP_ID_LIMIT = 500;
      COMPLETED_TURN_ID_LIMIT = 500;
      ({ metrics: metrics2, sessionSamples: sessionSamples2, turnDurations: turnDurations2, agentTotals, sessionAgentOrder } = panel);
      PANEL_SESSION_CACHE_LIMIT = 30;
      panelSessionCache = /* @__PURE__ */ new Map();
      restoredPetStatusSince = 0;
      activeToolCalls = 0;
      toolStatusUntil = 0;
      toolStatusTimer = null;
      deferredWorkStatus = "thinking";
      bridgeFeedListeners = /* @__PURE__ */ new Set();
      liveBalanceAt = 0;
      channelQuota = createChannelQuota({
        panel,
        t,
        renderQuotaAccounts,
        updateBalanceAccounts,
        updateBalance
      });
      getSecondaryAccounts = () => channelQuota.getSecondaryAccounts();
      getOAuthAccounts = () => channelQuota.getOAuthAccounts();
      getQuotaLabelTargets = () => channelQuota.getLabelTargets();
      refreshQuotaChannels = () => channelQuota.renderCombined();
      petInstallHandler = null;
      lastFileDaily = {};
      lastChartFileDaily = null;
      lastChartAccumulatedRevision = -1;
      lastChartHour = "";
      bridgeReady = false;
      pendingMessages = [];
      disconnectedSince = 0;
      lastStatusElement = null;
      lastStatusText = "";
      statusTickerTimer = null;
    }
  });

  // src/panel-app/http.js
  function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      try {
        controller.abort();
      } catch {
      }
    }, timeoutMs);
    return fetch(url, { redirect: "error", ...options, signal: controller.signal }).then((response) => {
      if (!response || typeof response !== "object") {
        clearTimeout(timer);
        return response;
      }
      const done = () => clearTimeout(timer);
      for (const method of ["json", "text", "arrayBuffer", "blob", "formData"]) {
        if (typeof response[method] !== "function") continue;
        const original = response[method].bind(response);
        try {
          response[method] = (...args) => original(...args).finally(done);
        } catch {
        }
      }
      return response;
    }, (error) => {
      clearTimeout(timer);
      throw error;
    });
  }
  var DEFAULT_TIMEOUT_MS;
  var init_http = __esm({
    "src/panel-app/http.js"() {
      DEFAULT_TIMEOUT_MS = 2e4;
    }
  });

  // src/panel-app/kap.js
  function normalizeKapOrigin(value) {
    try {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol)) return "";
      if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return "";
      if (!url.port || url.username || url.password) return "";
      return url.origin;
    } catch {
      return "";
    }
  }
  function spaOrigin() {
    try {
      return normalizeKapOrigin(sessionStorage.getItem("kimi-desktop-server-origin"));
    } catch {
      return "";
    }
  }
  function learnKapOrigin() {
    try {
      for (const entry of performance.getEntriesByType("resource")) {
        const match = /^(https?:\/\/127\.0\.0\.1:\d+)\/api\//.exec(entry.name);
        if (match) return match[1];
      }
    } catch {
    }
    return "";
  }
  function createKapContext() {
    const kapOrigin = () => normalizeKapOrigin(globalThis.__kcmKapOrigin) || spaOrigin() || learnKapOrigin() || "";
    const apiUrl = (path) => `${kapOrigin()}${path}`;
    const fetchJson = async (path) => {
      const response = await fetchWithTimeout(apiUrl(path));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    };
    return { kapOrigin, apiUrl, fetchJson };
  }
  var init_kap = __esm({
    "src/panel-app/kap.js"() {
      init_http();
    }
  });

  // src/providers.js
  async function getJson(url, key, extraHeaders = {}) {
    const safeKey = String(key || "").replace(/[^\x21-\x7E]/g, "");
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${safeKey}`, Accept: "application/json", ...extraHeaders },
      signal: AbortSignal.timeout(1e4),
      redirect: "error"
    });
    if (!response.ok) {
      if (response.status === 401) throw new Error("Key \u65E0\u6548\u6216\u5DF2\u8FC7\u671F\uFF08401\uFF09");
      if (response.status === 403) throw new Error("\u6CA1\u6709\u8BBF\u95EE\u6743\u9650\uFF08403\uFF09");
      throw new Error(`HTTP ${response.status}`);
    }
    return response.json();
  }
  async function postJson(url, body, headers = {}) {
    const response = await fetch(url, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(15e3),
      redirect: "error"
    });
    if (response.status === 401 || response.status === 403) {
      throw new Error("\u63A7\u5236\u53F0 Token \u65E0\u6548\u6216\u5DF2\u8FC7\u671F\uFF08401/403\uFF09");
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }
  function toMoney(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }
  function clampPct(value) {
    return Math.min(100, Math.max(0, value));
  }
  function optionalNumber(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value !== "string") return null;
    const text = value.trim();
    if (!text) return null;
    const number = Number(text);
    return Number.isFinite(number) ? number : null;
  }
  function noInfoError(message, body) {
    let snippet = "";
    try {
      snippet = JSON.stringify(body) || "";
    } catch (error) {
      snippet = "";
    }
    return new Error(snippet ? `${message}\uFF08\u54CD\u5E94\uFF1A${snippet.slice(0, 150)}\u2026\uFF09` : message);
  }
  function windowLabel(limit) {
    if (limit?.type === "TIME_LIMIT") return "MCP";
    const number = Number(limit?.number ?? limit?.windowSize ?? limit?.window);
    const unit = limit?.unit ?? limit?.windowUnit;
    if (Number.isFinite(number) && number > 0) {
      const unitMinutes = NUMERIC_UNIT_MINUTES[Number(unit)];
      const unitText = String(unit ?? "").toLowerCase();
      const minutes = number * (unitMinutes ?? (unitText.startsWith("hour") || unitText === "h" ? 60 : unitText.startsWith("day") || unitText === "d" ? 1440 : 1));
      if (minutes <= 360) return "5h";
      if (minutes <= 11e3) return "7d";
      return "1M";
    }
    return "\u989D\u5EA6";
  }
  function parseDeepSeek(body) {
    const infos = Array.isArray(body?.balance_infos) ? body.balance_infos : [];
    const cny = infos.find((info) => info?.currency === "CNY");
    if (!cny) throw noInfoError("\u54CD\u5E94\u4E2D\u6CA1\u6709\u4EBA\u6C11\u5E01\u4F59\u989D", body);
    return {
      kind: "balance",
      total: toMoney(cny.total_balance),
      granted: toMoney(cny.granted_balance),
      paid: toMoney(cny.topped_up_balance),
      currency: "\xA5"
    };
  }
  function parseKimiApi(body) {
    const data = body?.data;
    if (!data || data.available_balance == null) throw noInfoError("\u54CD\u5E94\u4E2D\u6CA1\u6709\u4F59\u989D\u5B57\u6BB5", body);
    return {
      kind: "balance",
      total: toMoney(data.available_balance),
      granted: toMoney(data.voucher_balance),
      paid: toMoney(data.cash_balance),
      currency: "\xA5"
    };
  }
  function parseZhipu(body) {
    const data = body?.data;
    const limits = Array.isArray(data?.limits) ? data.limits : [];
    const windows = [];
    for (const limit of limits) {
      const used = Number(limit?.usage ?? limit?.used ?? limit?.currentValue ?? limit?.usedValue);
      const total = Number(limit?.total ?? limit?.limit ?? limit?.totalValue ?? limit?.limitValue);
      let pct = Number(limit?.percentage ?? limit?.usagePercent ?? limit?.rate);
      if (!Number.isFinite(pct) && Number.isFinite(used) && Number.isFinite(total) && total > 0) {
        pct = used / total * 100;
      }
      if (!Number.isFinite(pct)) continue;
      windows.push({
        label: windowLabel(limit),
        pct: clampPct(pct),
        resetAt: Number(limit?.nextResetTime) || null
      });
    }
    if (!windows.length && !data?.planName) throw noInfoError("\u54CD\u5E94\u4E2D\u6CA1\u6709\u989D\u5EA6\u7A97\u53E3", body);
    return {
      kind: "plan",
      plan: data?.planName || data?.plan || data?.plan_type || data?.packageName || "",
      windows
    };
  }
  function parseMiniMax(body) {
    const statusCode = Number(body?.base_resp?.status_code);
    if (Number.isFinite(statusCode) && statusCode !== 0) {
      throw new Error(`\u63A5\u53E3\u8FD4\u56DE\u9519\u8BEF\uFF1A${body?.base_resp?.status_msg || `code ${statusCode}`}`);
    }
    const remainsList = Array.isArray(body?.model_remains) ? body.model_remains : [];
    if (remainsList.length) {
      const entry = remainsList.find((item) => item?.model_name === "general") || remainsList[0];
      const windows2 = [];
      const intervalPct = optionalNumber(entry?.current_interval_remaining_percent);
      if (intervalPct !== null) {
        windows2.push({
          label: "5h",
          pct: clampPct(100 - intervalPct),
          resetAt: Number(entry?.end_time) || null
        });
      }
      const weeklyPct = optionalNumber(entry?.current_weekly_remaining_percent);
      if (weeklyPct !== null) {
        windows2.push({
          label: "7d",
          pct: clampPct(100 - weeklyPct),
          resetAt: Number(entry?.weekly_end_time) || null
        });
      }
      if (windows2.length) return { kind: "plan", plan: "MiniMax Coding Plan", windows: windows2 };
    }
    const data = body?.data ?? body;
    const windows = [];
    const used = optionalNumber(data?.used ?? data?.used_quota ?? data?.usedQuota);
    const total = optionalNumber(data?.total ?? data?.total_quota ?? data?.totalQuota ?? data?.limit);
    const remains = optionalNumber(data?.remains ?? data?.remain ?? data?.remaining ?? data?.left);
    let pct = optionalNumber(data?.percentage ?? data?.usage_percent ?? data?.usedPercent);
    if (pct === null && used !== null && total !== null && total > 0) {
      pct = used / total * 100;
    }
    if (pct === null && remains !== null && total !== null && total > 0) {
      pct = (total - remains) / total * 100;
    }
    if (pct !== null) {
      windows.push({
        label: windowLabel(data),
        pct,
        resetAt: Number(data?.next_reset_time ?? data?.nextResetTime ?? data?.resetTime) || null
      });
    }
    const plan = data?.plan ?? data?.plan_name ?? data?.planName ?? data?.tier ?? "";
    if (!windows.length && !plan) throw noInfoError("\u54CD\u5E94\u4E2D\u6CA1\u6709\u989D\u5EA6\u4FE1\u606F", body);
    return { kind: "plan", plan, windows };
  }
  function parseStepFun(body) {
    if (body?.balance == null) throw noInfoError("\u54CD\u5E94\u4E2D\u6CA1\u6709\u4F59\u989D\u5B57\u6BB5", body);
    return {
      kind: "balance",
      total: toMoney(body.balance),
      granted: toMoney(body.total_voucher_balance),
      paid: toMoney(body.total_cash_balance),
      currency: "\xA5"
    };
  }
  function consoleSeconds(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return null;
    return number > 2e10 ? number : number * 1e3;
  }
  function stepFunLeftPercent(value) {
    const number = optionalNumber(value);
    if (number === null || number < 0) return null;
    return clampPct(number <= 1 ? number * 100 : number);
  }
  function parseStepFunPlan(body) {
    const rate = body?.plan_credit_rate_limit ?? body?.planCreditRateLimit ?? body;
    const windows = [];
    const buckets = rate?.credit_buckets ?? rate?.creditBuckets;
    for (const bucket of Array.isArray(buckets) ? buckets : []) {
      const total = optionalNumber(bucket?.credit_total ?? bucket?.creditTotal);
      const residual = optionalNumber(bucket?.credit_residual ?? bucket?.creditResidual);
      if (total === null || total <= 0 || residual === null) continue;
      const type = String(bucket?.type ?? "");
      const label = type.includes("TOPUP") || type === "2" ? "\u52A0\u6CB9\u5305" : "\u8BA2\u9605";
      const resetAt = consoleSeconds(
        bucket?.next_reset_at ?? bucket?.nextResetAt ?? bucket?.expire_at ?? bucket?.expireAt
      );
      windows.push({ label, pct: clampPct((1 - residual / total) * 100), resetAt });
    }
    if (!windows.length) {
      const subscriptionLeft = stepFunLeftPercent(
        rate?.subscription_credit_left_rate ?? rate?.subscriptionCreditLeftRate
      );
      if (subscriptionLeft != null) {
        windows.push({
          label: "\u8BA2\u9605",
          pct: clampPct(100 - subscriptionLeft),
          resetAt: consoleSeconds(
            rate?.subscription_credit_reset_time ?? rate?.subscriptionCreditResetTime
          )
        });
      }
      const topupLeft = stepFunLeftPercent(
        rate?.topup_credit_left_rate ?? rate?.topupCreditLeftRate
      );
      if (topupLeft != null) {
        windows.push({
          label: "\u52A0\u6CB9\u5305",
          pct: clampPct(100 - topupLeft),
          resetAt: consoleSeconds(rate?.topup_credit_reset_time ?? rate?.topupCreditResetTime)
        });
      }
    }
    if (!windows.length) throw noInfoError("\u54CD\u5E94\u4E2D\u6CA1\u6709 Step Plan \u989D\u5EA6\u7A97\u53E3", body);
    return { kind: "plan", plan: "Step Plan", windows };
  }
  function normalizeStepFunConsoleToken(raw) {
    let text = String(raw || "").trim();
    const lower = text.toLowerCase();
    const cookieIndex = lower.indexOf("cookie:");
    if (cookieIndex >= 0) text = text.slice(cookieIndex + "cookie:".length);
    const tokenIndex = lower.indexOf("oasis-token:");
    if (tokenIndex >= 0) text = text.slice(tokenIndex + "oasis-token:".length);
    text = text.split(/\r?\n/)[0].trim().replace(/^['"`\\]+|['"`\\]+$/g, "");
    for (const pair of text.split(";")) {
      const [name, ...rest] = pair.trim().split("=");
      if (name && name.trim().toLowerCase() === "oasis-token") {
        const value = rest.join("=").trim().replace(/^['"]|['"]$/g, "");
        if (value) return value;
      }
    }
    return text.includes("=") ? "" : text;
  }
  function hostOf(baseUrl) {
    try {
      return new URL(String(baseUrl || "")).hostname.toLowerCase();
    } catch (error) {
      return "";
    }
  }
  function adapterForBaseUrl(baseUrl) {
    const host = hostOf(baseUrl);
    if (!host) return null;
    let pathname = "";
    try {
      pathname = new URL(String(baseUrl)).pathname.toLowerCase();
    } catch (error) {
      pathname = "";
    }
    for (const [id, provider] of Object.entries(PROVIDERS)) {
      const hosts = Array.isArray(provider.hosts) ? provider.hosts : [];
      if (!hosts.some((h) => host === h || host.endsWith(`.${h}`))) continue;
      const paths = Array.isArray(provider.paths) ? provider.paths : null;
      if (paths && !paths.some((p) => pathname.startsWith(p))) continue;
      return { adapterId: id, adapter: provider, host };
    }
    return null;
  }
  function classifyClientProvider(entry) {
    const baseUrl = typeof entry?.base_url === "string" ? entry.base_url : "";
    const host = hostOf(baseUrl);
    const type = typeof entry?.type === "string" ? entry.type : "";
    if (type === "kimi" || host === "api.kimi.com") {
      return { kind: "managed", host, reason: "\u5BA2\u6237\u7AEF\u6258\u7BA1\u8D26\u53F7\uFF08\u989D\u5EA6\u89C1\u9762\u677F\u9876\u90E8\uFF09" };
    }
    for (const entryInfo of UNSUPPORTED_CLIENT_HOSTS) {
      if (entryInfo.test(host)) {
        return { kind: "unsupported", host, reason: entryInfo.reason };
      }
    }
    const match = adapterForBaseUrl(baseUrl);
    if (match) {
      if (match.adapter.credential && match.adapter.credential !== "api-key") {
        return {
          kind: "unsupported",
          host,
          reason: match.adapter.credentialHint || "\u8BE5\u4F9B\u5E94\u5546\u9700\u8981\u989D\u5916\u7684\u63A7\u5236\u53F0\u51ED\u636E\uFF0C\u4E0D\u80FD\u7528 API Key \u67E5\u8BE2"
        };
      }
      return {
        kind: "supported",
        host,
        adapterId: match.adapterId,
        adapter: match.adapter,
        typeLabel: match.adapter.typeLabel
      };
    }
    return { kind: "unsupported", host, reason: "\u6682\u65E0\u8BE5\u4F9B\u5E94\u5546\u7684\u4F59\u989D\u67E5\u8BE2\u9002\u914D" };
  }
  var NUMERIC_UNIT_MINUTES, PROVIDERS, UNSUPPORTED_CLIENT_HOSTS;
  var init_providers = __esm({
    "src/providers.js"() {
      "use strict";
      NUMERIC_UNIT_MINUTES = { 3: 60, 5: 43200, 6: 10080 };
      PROVIDERS = {
        deepseek: {
          name: "DeepSeek",
          typeLabel: "API\u4F59\u989D",
          origin: "https://api.deepseek.com",
          hosts: ["api.deepseek.com"],
          hint: "platform.deepseek.com \u2192 API keys",
          async fetch(key) {
            return parseDeepSeek(await getJson("https://api.deepseek.com/user/balance", key));
          }
        },
        kimiapi: {
          name: "Kimi API",
          typeLabel: "API\u4F59\u989D",
          origin: "https://api.moonshot.cn",
          hosts: ["api.moonshot.cn"],
          hint: "platform.moonshot.cn \u2192 API Key \u7BA1\u7406",
          async fetch(key) {
            return parseKimiApi(await getJson("https://api.moonshot.cn/v1/users/me/balance", key));
          }
        },
        zhipu: {
          name: "\u667A\u8C31",
          typeLabel: "Token Plan",
          origin: "https://open.bigmodel.cn",
          hosts: ["open.bigmodel.cn"],
          hint: "bigmodel.cn \u2192 API keys",
          async fetch(key) {
            return parseZhipu(await getJson("https://open.bigmodel.cn/api/monitor/usage/quota/limit", key));
          }
        },
        minimax: {
          name: "MiniMax",
          typeLabel: "Token Plan",
          origin: "https://www.minimaxi.com",
          hosts: ["minimaxi.com", "minimax.io"],
          hint: "platform.minimaxi.com \u2192 \u8BA2\u9605\u4ED8\u8D39 \u2192 API Key",
          async fetch(key) {
            return parseMiniMax(
              await getJson("https://www.minimaxi.com/v1/token_plan/remains", key)
            );
          }
        },
        stepfunplan: {
          name: "\u9636\u8DC3\u661F\u8FB0 Step Plan",
          typeLabel: "\u8BA2\u9605\u989D\u5EA6\uFF08\u672A\u5B9E\u6D4B\uFF09",
          origin: "https://platform.stepfun.com",
          hosts: ["api.stepfun.com"],
          paths: ["/step_plan"],
          credential: "console-token",
          credentialHint: "\u9700\u8981 platform.stepfun.com \u7684 Oasis-Token\uFF08\u4E0D\u662F API Key\uFF1B\u672A\u5B9E\u6D4B\uFF09",
          hint: "platform.stepfun.com \u767B\u5F55\u540E\u4ECE Cookie \u590D\u5236 Oasis-Token\uFF08\u672A\u5B9E\u6D4B\uFF09",
          async fetch(token) {
            const consoleToken = normalizeStepFunConsoleToken(token);
            if (!consoleToken) throw new Error("\u9700\u8981 platform.stepfun.com \u7684 Oasis-Token\uFF08\u4E0D\u662F API Key\uFF09");
            return parseStepFunPlan(await postJson(
              "https://platform.stepfun.com/api/step.openapi.devcenter.Dashboard/QueryStepPlanRateLimit",
              {},
              {
                "Oasis-Token": consoleToken,
                "Oasis-AppID": "10300",
                "Oasis-Platform": "web"
              }
            ));
          }
        },
        stepfun: {
          name: "\u9636\u8DC3\u661F\u8FB0 StepFun",
          typeLabel: "API\u4F59\u989D",
          origin: "https://api.stepfun.com",
          hosts: ["api.stepfun.com"],
          hint: "platform.stepfun.com \u2192 API Keys",
          async fetch(key) {
            return parseStepFun(await getJson("https://api.stepfun.com/v1/accounts", key));
          }
        }
      };
      UNSUPPORTED_CLIENT_HOSTS = [
        {
          test: (host) => host.endsWith(".volces.com") || host.endsWith(".volcengineapi.com"),
          reason: "\u706B\u5C71\u65B9\u821F Coding/Agent Plan \u989D\u5EA6\u9700\u8981 AK/SK \u7B7E\u540D\uFF0C\u63A8\u7406 API Key \u67E5\u4E0D\u4E86\uFF08\u6682\u672A\u9002\u914D\uFF09"
        },
        {
          test: (host) => host === "dashscope.aliyuncs.com" || host.endsWith(".dashscope.aliyuncs.com") || host === "bailian.aliyuncs.com" || host.endsWith(".bailian.aliyuncs.com"),
          reason: "\u767E\u70BC Coding/Token Plan \u7528\u91CF\u76EE\u524D\u4EC5\u63A7\u5236\u53F0\u53EF\u89C1\uFF0C\u6682\u65E0\u516C\u5F00\u989D\u5EA6\u63A5\u53E3\uFF08\u6682\u672A\u9002\u914D\uFF09"
        }
      ];
    }
  });

  // src/panel-app/direct.js
  var direct_exports = {};
  __export(direct_exports, {
    normalizeKapOrigin: () => normalizeKapOrigin,
    parseRouteSessionId: () => parseRouteSessionId,
    pollQuotaNow: () => pollQuotaNow,
    refreshExternalNow: () => refreshExternalNow,
    startDirectMode: () => startDirectMode,
    stopDirectMode: () => stopDirectMode
  });
  function pollQuotaNow() {
    quotaPollNow?.();
  }
  function stopDirectMode() {
    stopDirectModeImpl?.();
  }
  function refreshExternalNow() {
    return externalPollNow ? externalPollNow() : Promise.resolve(false);
  }
  function parseRouteSessionId(pathname) {
    const raw = String(pathname || "").match(/\/sessions\/([^/?#]+)/)?.[1] || "";
    if (!raw) return "";
    let sid;
    try {
      sid = decodeURIComponent(raw);
    } catch {
      return "";
    }
    return ROUTE_SESSION_ID_RE.test(sid) ? sid : "";
  }
  function startDirectMode() {
    if (stopDirectModeImpl) stopDirectModeImpl();
    let stopped = false;
    const trackedIntervals = /* @__PURE__ */ new Set();
    const trackedTimeouts = /* @__PURE__ */ new Set();
    const trackedListeners = [];
    const setInterval2 = (fn, ms) => {
      const id = globalThis.setInterval(() => {
        if (!stopped) fn();
      }, ms);
      trackedIntervals.add(id);
      return id;
    };
    const setTimeout2 = (fn, ms) => {
      const id = globalThis.setTimeout(() => {
        trackedTimeouts.delete(id);
        if (!stopped) fn();
      }, ms);
      trackedTimeouts.add(id);
      return id;
    };
    const clearTimeout2 = (id) => {
      trackedTimeouts.delete(id);
      globalThis.clearTimeout(id);
    };
    const on = (target, type, fn) => {
      target.addEventListener(type, fn);
      trackedListeners.push([target, type, fn]);
    };
    stopDirectModeImpl = () => {
      if (stopped) return;
      stopped = true;
      for (const id of trackedIntervals) globalThis.clearInterval(id);
      for (const id of trackedTimeouts) globalThis.clearTimeout(id);
      trackedIntervals.clear();
      trackedTimeouts.clear();
      for (const [target, type, fn] of trackedListeners) {
        try {
          target.removeEventListener(type, fn);
        } catch (error) {
        }
      }
      trackedListeners.length = 0;
      clearProtocolTimers();
      if (ws) {
        try {
          ws.onclose = null;
          ws.onerror = null;
          ws.onopen = null;
          ws.onmessage = null;
          ws.close();
        } catch (error) {
        }
        ws = null;
      }
      quotaPollNow = null;
      externalPollNow = null;
      debug({ wsState: "stopped-by-official-toggle" });
    };
    const { kapOrigin, fetchJson } = createKapContext();
    const push = (msg) => {
      if (stopped) return;
      try {
        globalThis.__kcm?.push(msg);
      } catch (error) {
      }
    };
    function debug(state) {
      try {
        globalThis.__kcmDebug = { ...globalThis.__kcmDebug, ...state };
      } catch (error) {
      }
    }
    debug({ kapOrigin: kapOrigin() || "\u672A\u77E5", focusedSid: "", wsState: "init" });
    let quotaPending = false;
    async function pollQuota() {
      if (quotaPending) return;
      quotaPending = true;
      try {
        const body = await fetchJson("/api/v1/oauth/usage");
        const quota = body?.data?.quota;
        const usages = quota?.usages;
        if (usages) {
          const msg = { v: 1, type: "quota", quota: usages };
          if (quota.extraUsage !== void 0) msg.extraUsage = quota.extraUsage;
          push(msg);
        }
      } catch (error) {
      } finally {
        quotaPending = false;
      }
    }
    pollQuota();
    setInterval2(pollQuota, QUOTA_INTERVAL_MS);
    quotaPollNow = () => pollQuota();
    on(document, "visibilitychange", () => {
      if (!document.hidden) pollQuota();
    });
    on(window, "focus", () => pollQuota());
    const EXTERNAL_INTERVAL_MS = 6e4;
    const EXTERNAL_BACKOFF_MAX_MS = 5 * 6e4;
    async function fetchClientProviders() {
      const body = await fetchJson("/api/v1/providers");
      const items = body?.data?.items;
      return Array.isArray(items) ? items : [];
    }
    async function fetchProviderKey(id) {
      const body = await fetchJson(`/api/v1/providers/${encodeURIComponent(id)}`);
      const key = body?.data?.api_key;
      return typeof key === "string" ? key : "";
    }
    let externalDelay = EXTERNAL_INTERVAL_MS;
    const lastGood = /* @__PURE__ */ new Map();
    let externalTimer = null;
    let externalInFlight = null;
    function scheduleExternal(ms) {
      if (stopped) return;
      if (externalTimer !== null) clearTimeout2(externalTimer);
      externalTimer = setTimeout2(() => {
        externalTimer = null;
        void pollExternal(false);
      }, ms);
    }
    function pollExternal(force = false) {
      if (externalInFlight) return externalInFlight;
      externalInFlight = (async () => {
        if (!force && panel.widgetConfig.modules.external?.show === "hidden") return;
        const providers = [];
        const unsupported = [];
        try {
          for (const item of await fetchClientProviders()) {
            const id = typeof item?.id === "string" ? item.id : "";
            const info = classifyClientProvider(item);
            if (info.kind === "managed") continue;
            if (info.kind === "unsupported") {
              unsupported.push({ id, host: info.host, reason: info.reason });
              continue;
            }
            if (item.has_api_key === false) {
              unsupported.push({ id, host: info.host, reason: "\u672A\u914D\u7F6E API key" });
              continue;
            }
            const key = await fetchProviderKey(id);
            if (!key) {
              unsupported.push({ id, host: info.host, reason: "\u8BFB\u4E0D\u5230 API key" });
              continue;
            }
            const keyTail = key.slice(-4);
            const base = { id: `ext-${info.adapterId}-${keyTail}`, provider: info.adapterId, name: id, keyTail };
            try {
              const entry = { ...base, ...await info.adapter.fetch(key), error: "", fetchedAt: Date.now() };
              lastGood.set(base.id, entry);
              providers.push(entry);
            } catch (error) {
              const message = error?.message || String(error);
              const prev = lastGood.get(base.id);
              providers.push(prev ? { ...prev, error: message } : { ...base, error: message });
            }
          }
          push({
            v: 1,
            type: "external",
            providers,
            unsupported,
            fetchedAt: (/* @__PURE__ */ new Date()).toISOString()
          });
          externalDelay = EXTERNAL_INTERVAL_MS;
        } catch (error) {
          debug({ externalState: `\u8BFB\u53D6\u5931\u8D25(${error?.message || error})` });
          externalDelay = Math.min(EXTERNAL_BACKOFF_MAX_MS, externalDelay * 2);
        }
      })().finally(() => {
        externalInFlight = null;
        scheduleExternal(externalDelay);
      });
      return externalInFlight;
    }
    externalPollNow = () => pollExternal(true);
    scheduleExternal(5e3);
    let focusedSid = "";
    let lastActiveAt = 0;
    let lastStatus = "";
    let focusedSeq = 0;
    let awaitingAck = false;
    let ackSessionId = "";
    let subscriptionFrameId = "";
    let initialHistoryReplay = false;
    const cursorBySid = /* @__PURE__ */ new Map();
    let ws = null;
    let retry = 0;
    let protocolVersion = 0;
    let subscriptionId = "";
    let protocol3Transcript = createProtocol3Transcript();
    const protocol3Pending = /* @__PURE__ */ new Map();
    let protocol3RequestSeq = 0;
    let protocolProbeTimer = null;
    let protocolWatchdog = null;
    function currentSidFromLocation() {
      return parseRouteSessionId(location.pathname);
    }
    let focusGeneration = 0;
    async function applyFocus(sid) {
      const generation = ++focusGeneration;
      focusedSid = sid;
      protocol3Transcript = createProtocol3Transcript();
      debug({ focusedSid: sid, kapOrigin: kapOrigin() || "\u672A\u77E5" });
      push({ v: 1, type: "session", sid });
      let snapshot;
      try {
        const body = await fetchJson(`/api/v1/sessions/${encodeURIComponent(sid)}`);
        const data = body?.data;
        if (data && typeof data === "object") {
          snapshot = {
            usage: data.usage,
            busy: Boolean(data.busy || data.main_turn_active),
            updatedAt: data.updated_at
          };
        }
      } catch (error) {
      }
      if (generation !== focusGeneration || focusedSid !== sid) return;
      push({ v: 1, type: "session", sid, snapshot });
    }
    function pollFocus() {
      const sid = currentSidFromLocation();
      if (!sid) {
        focusGeneration += 1;
        if (focusedSid) {
          cursorBySid.set(focusedSid, focusedSeq);
          focusedSid = "";
          focusedSeq = 0;
          debug({ focusedSid: "" });
        }
        return;
      }
      if (sid === focusedSid) return;
      if (focusedSid) cursorBySid.set(focusedSid, focusedSeq);
      focusedSeq = cursorBySid.get(sid) || 0;
      applyFocus(sid);
      wsSubscribe([sid]);
    }
    pollFocus();
    setInterval2(pollFocus, FOCUS_POLL_MS);
    const refreshVisibleDailyChart = () => {
      if (!document.hidden) refreshDailyChart();
    };
    setTimeout2(refreshVisibleDailyChart, 3e3);
    setInterval2(refreshVisibleDailyChart, DAILY_TICK_MS);
    on(document, "visibilitychange", () => {
      if (!document.hidden) refreshDailyChart();
    });
    function noteActivity() {
      lastActiveAt = Date.now();
      setStatus2("working");
    }
    function setStatus2(status) {
      if (status === lastStatus) return;
      lastStatus = status;
      push({ v: 1, type: "status", status });
    }
    setInterval2(() => {
      if (lastStatus === "working" && Date.now() - lastActiveAt > ACTIVITY_TTL_MS) {
        setStatus2("idle");
      }
    }, STATUS_TICK_MS);
    function clearProtocolTimers() {
      if (protocolProbeTimer) clearTimeout2(protocolProbeTimer);
      if (protocolWatchdog) clearTimeout2(protocolWatchdog);
      protocolProbeTimer = null;
      protocolWatchdog = null;
    }
    function armProtocolWatchdog() {
      if (protocolWatchdog) clearTimeout2(protocolWatchdog);
      protocolWatchdog = setTimeout2(() => {
        protocolWatchdog = null;
        debug({ wsState: "handshake-timeout" });
        try {
          ws?.close();
        } catch (error) {
        }
      }, PROTOCOL_WATCHDOG_MS);
    }
    function subscribeProtocol3() {
      if (protocolVersion !== 0 && protocolVersion !== 3 || !focusedSid || ws?.readyState !== 1) return;
      const requestId = `kcm-v3-${Date.now()}-${++protocol3RequestSeq}`;
      protocol3Pending.set(requestId, focusedSid);
      armProtocolWatchdog();
      awaitingAck = true;
      ws.send(JSON.stringify({
        type: "subscribe",
        request_id: requestId,
        session_id: focusedSid,
        agent_ids: protocol3Transcript.subscribedAgentIds()
      }));
    }
    function scheduleProtocol3Probe() {
      if (protocolVersion !== 0 || protocolProbeTimer || !focusedSid || ws?.readyState !== 1) return;
      protocolProbeTimer = setTimeout2(() => {
        protocolProbeTimer = null;
        subscribeProtocol3();
      }, PROTOCOL_PROBE_MS);
    }
    function wsSubscribe(ids) {
      if (protocolVersion === 3) {
        subscribeProtocol3();
        return;
      }
      if (!protocolVersion) {
        scheduleProtocol3Probe();
        return;
      }
      if (!ids.length || !ws || ws.readyState !== 1) return;
      awaitingAck = true;
      ackSessionId = ids[0];
      const id = `s${Date.now()}`;
      subscriptionFrameId = id;
      initialHistoryReplay = focusedSeq === 0;
      if (protocolVersion >= 2) {
        subscriptionId = id;
        ws.send(JSON.stringify({
          type: "subscribe_v2",
          id,
          payload: { session_id: ids[0], transcript: { "*": "block" } }
        }));
        return;
      }
      subscriptionId = "";
      initialHistoryReplay = focusedSeq === 0;
      ws.send(JSON.stringify({ type: "subscribe", id, payload: { session_ids: ids } }));
    }
    function connect() {
      if (stopped) return;
      const base = kapOrigin();
      if (!base) {
        debug({ wsState: "\u7B49kap\u6E90", kapOrigin: "\u672A\u77E5" });
        setTimeout2(connect, 5e3);
        return;
      }
      const url = `${base.replace(/^http/, "ws")}/api/v1/ws?client_id=kcm-injected`;
      clearProtocolTimers();
      protocol3Pending.clear();
      protocolVersion = 0;
      subscriptionId = "";
      awaitingAck = false;
      initialHistoryReplay = false;
      let socket;
      try {
        socket = new WebSocket(url);
      } catch (error) {
        scheduleReconnect();
        return;
      }
      ws = socket;
      debug({ wsState: "connecting", wsUrl: base });
      socket.onopen = () => {
        if (ws !== socket) return;
        debug({ wsState: "open" });
        armProtocolWatchdog();
        scheduleProtocol3Probe();
      };
      socket.onmessage = (ev) => {
        if (ws !== socket) return;
        let m;
        try {
          m = JSON.parse(ev.data);
        } catch (error) {
          return;
        }
        handleServer(m);
      };
      socket.onclose = () => {
        if (ws !== socket) return;
        clearProtocolTimers();
        protocol3Pending.clear();
        protocolVersion = 0;
        subscriptionId = "";
        awaitingAck = false;
        ws = null;
        debug({ wsState: `closed(r${retry})` });
        scheduleReconnect();
      };
      socket.onerror = () => {
        try {
          socket.close();
        } catch (error) {
        }
      };
    }
    function scheduleReconnect() {
      if (stopped) return;
      const delay = Math.min(3e4, 1e3 * 2 ** retry);
      retry += 1;
      setTimeout2(connect, delay);
    }
    function forwardEvent(m, replayingHistory = false) {
      if ((protocolVersion === 3 || !awaitingAck) && !replayingHistory && (EVIDENCE_TYPES.has(m.type) || m.type === "agent.status.updated" && m.payload?.phase)) {
        noteActivity();
      }
      const replayHistory = replayingHistory || protocolVersion !== 3 && initialHistoryReplay;
      const seq = Number(m.seq);
      if (!m.kcmTranscript && Number.isFinite(seq) && m.volatile !== true) {
        focusedSeq = Math.max(focusedSeq, seq);
      }
      const replay = replayingHistory || protocolVersion !== 3 && awaitingAck;
      push({
        v: 1,
        type: "event",
        event: replay ? { ...m, kcmReplay: true, kcmReplayHistory: replayHistory } : m
      });
    }
    function handleServer(m) {
      const eventSid = m.session_id || m.payload?.session_id;
      if (eventSid && eventSid !== focusedSid) return;
      if (m.type === "server_hello") {
        clearProtocolTimers();
        protocol3Pending.clear();
        retry = 0;
        protocolVersion = serverProtocolVersion(m);
        debug({ wsProtocol: protocolVersion });
        if (protocolVersion >= 2) {
          awaitingAck = false;
          ws?.send(JSON.stringify({
            type: "client_hello",
            id: "h1",
            payload: { client_id: "kcm-injected" }
          }));
          if (focusedSid) wsSubscribe([focusedSid]);
          return;
        }
        awaitingAck = true;
        ackSessionId = focusedSid;
        subscriptionFrameId = "h1";
        initialHistoryReplay = focusedSeq === 0;
        ws?.send(JSON.stringify({
          type: "client_hello",
          id: "h1",
          payload: {
            client_id: "kcm-injected",
            subscriptions: focusedSid ? [focusedSid] : [],
            cursors: focusedSid ? { [focusedSid]: { seq: focusedSeq } } : {}
          }
        }));
        return;
      }
      if (m.type === "response" && protocol3Pending.has(m.request_id)) {
        const subscribedSid = protocol3Pending.get(m.request_id);
        clearProtocolTimers();
        protocol3Pending.delete(m.request_id);
        if (m.code !== 0) {
          awaitingAck = false;
          initialHistoryReplay = false;
          debug({ wsSubscription: `error(${m.code})` });
          try {
            ws?.close();
          } catch (error) {
          }
          return;
        }
        protocolVersion = 3;
        retry = 0;
        awaitingAck = false;
        debug({ wsProtocol: 3, wsSubscription: "ok" });
        if (subscribedSid !== focusedSid) subscribeProtocol3();
        else if (protocol3Pending.size) armProtocolWatchdog();
        return;
      }
      if (m.type === "ping") {
        ws?.send(JSON.stringify(protocolVersion === 3 ? { type: "pong" } : { type: "pong", payload: { nonce: m.payload?.nonce } }));
        return;
      }
      if (protocolVersion >= 2 && m.type === "ack" && m.id === "h1") return;
      if (protocolVersion >= 2 && m.type === "ack" && subscriptionId && m.id !== subscriptionId) return;
      if (m.type === "ack" || m.type === "resync_required") {
        const frameId = typeof m.id === "string" ? m.id : "";
        if (frameId && frameId !== subscriptionFrameId) return;
        if (protocolVersion >= 2 && !frameId) return;
        awaitingAck = false;
        initialHistoryReplay = false;
        if (protocolVersion >= 2) {
          debug({ wsSubscription: m.code === 0 ? "ok" : `error(${m.code})` });
          if (m.code !== 0) {
            try {
              ws?.close();
            } catch (error) {
            }
          }
          return;
        }
        if (ackSessionId && ackSessionId === focusedSid) {
          cursorBySid.set(ackSessionId, focusedSeq);
        }
        const resync = m.payload?.resync_required || m.payload?.session_ids || [];
        if (resync.length) wsSubscribe(resync);
        return;
      }
      if (protocolVersion === 3) {
        const previousAgentCount = protocol3Transcript.subscribedAgentIds().length;
        const events = protocol3Transcript.events(m);
        if (protocol3Transcript.subscribedAgentIds().length !== previousAgentCount) {
          subscribeProtocol3();
        }
        if (events.length) debug({ lastEventType: m.type, lastEventCount: events.length });
        for (const event2 of events) forwardEvent(event2, m.type === "turns");
        return;
      }
      if (protocolVersion >= 2) {
        const events = transcriptEvents(m);
        if (events.length) debug({ lastEventType: m.type, lastEventCount: events.length });
        for (const event2 of events) forwardEvent(event2, m.type === "transcript.reset");
        return;
      }
      forwardEvent(m);
    }
    connect();
  }
  var ACTIVITY_TTL_MS, STATUS_TICK_MS, QUOTA_INTERVAL_MS, FOCUS_POLL_MS, DAILY_TICK_MS, PROTOCOL_PROBE_MS, PROTOCOL_WATCHDOG_MS, EVIDENCE_TYPES, quotaPollNow, stopDirectModeImpl, externalPollNow, ROUTE_SESSION_ID_RE;
  var init_direct = __esm({
    "src/panel-app/direct.js"() {
      init_kap();
      init_bridge();
      init_transcript();
      init_kap();
      init_panel_state();
      init_providers();
      ACTIVITY_TTL_MS = 2e4;
      STATUS_TICK_MS = 2e3;
      QUOTA_INTERVAL_MS = 6e4;
      FOCUS_POLL_MS = 1e3;
      DAILY_TICK_MS = 2e4;
      PROTOCOL_PROBE_MS = 500;
      PROTOCOL_WATCHDOG_MS = 1e4;
      EVIDENCE_TYPES = /* @__PURE__ */ new Set([
        "turn.started",
        "turn.step.started",
        "turn.step.completed",
        "thinking.delta",
        "assistant.delta",
        "tool.progress",
        "tool.call.started",
        "tool.result"
      ]);
      quotaPollNow = null;
      stopDirectModeImpl = null;
      externalPollNow = null;
      ROUTE_SESSION_ID_RE = /^(?!\.+$)[A-Za-z0-9._-]+$/;
    }
  });

  // src/usage-center/contracts.js
  function normalizeUcSettings(raw) {
    const out = { ...DEFAULT_UC_SETTINGS };
    if (!raw || typeof raw !== "object") return out;
    for (const key of Object.keys(out)) {
      if (key === "policyMode") {
        if (UC_POLICY_MODES.includes(raw[key])) out.policyMode = raw[key];
        continue;
      }
      if (typeof raw[key] === "boolean") out[key] = raw[key];
    }
    return out;
  }
  var UC_SCHEMA_VERSION, UC_DB_NAME, UC_SETTINGS_KEY, UC_LAST_HANDOFF_KEY, UC_CACHE_PROFILES_KEY, UC_CACHE_PROBE_JOBS_KEY, UC_POLICY_MODES, UC_OVERLAY_ROOT_ID, UC_ENTRY_BUTTON_ID, BUCKET_KEYS, B, SCOPES, DEFAULT_UC_SETTINGS, MAX_TURN_WINDOW, PRICE_BOOK_VERSION, SELECTORS;
  var init_contracts = __esm({
    "src/usage-center/contracts.js"() {
      UC_SCHEMA_VERSION = 4;
      UC_DB_NAME = "kcm-usage-center";
      UC_SETTINGS_KEY = "kcm.uc.settings";
      UC_LAST_HANDOFF_KEY = "kcm.uc.lastHandoff";
      UC_CACHE_PROFILES_KEY = "kcm:uc:cache-profiles";
      UC_CACHE_PROBE_JOBS_KEY = "kcm:uc:cache-probe-jobs";
      UC_POLICY_MODES = Object.freeze(["steady", "balanced", "saving"]);
      UC_OVERLAY_ROOT_ID = "kcm-uc-overlay";
      UC_ENTRY_BUTTON_ID = "kcm-uc-entry";
      BUCKET_KEYS = Object.freeze(["inputOther", "inputCacheRead", "inputCacheCreation", "output"]);
      B = Object.freeze({
        INPUT_OTHER: 0,
        CACHE_READ: 1,
        CACHE_WRITE: 2,
        OUTPUT: 3
      });
      SCOPES = Object.freeze({
        TURN_MAIN: "turnMain",
        TURN_SUB: "turnSub",
        SESSION: "session",
        PREDICTION: "prediction",
        UNASSIGNED: "unassigned"
      });
      DEFAULT_UC_SETTINGS = Object.freeze({
        footerCostEnabled: true,
        footerSubTokensEnabled: true,
        footerSubLatestOnly: true,
        footerIncludeHistoryCost: false,
        composerDockEnabled: true,
        reminderEnabled: true,
        policyMode: "balanced"
      });
      MAX_TURN_WINDOW = 100;
      PRICE_BOOK_VERSION = "deepseek-public-cny-2026-12-24";
      SELECTORS = Object.freeze({
        sidebarRoot: "aside.side",
        sidebarActions: ".sidebar-actions",
        turnAnchor: ".a-msg.turn-anchor[data-turn-id]",
        turnFooter: ".a-msg-ft",
        composerCard: ".composer-card",
        composerToolbarRight: ".toolbar-right",
        contextTrigger: "button.ctx-trigger",
        modelPillLabel: "button.model-pill .mp-name",
        modelDropdownList: 'div.mqs-list[role="radiogroup"]',
        modelDropdownOption: ".mqs-row[data-row-key]",
        modelDropdownChecked: '.mqs-row[role="radio"][aria-checked="true"][data-row-key]',
        composerEditor: 'textarea, .ProseMirror[contenteditable], [contenteditable="true"], [contenteditable=""]'
      });
    }
  });

  // src/usage-center/messages.js
  function getMessages(locale) {
    return String(locale || "zh").toLowerCase().startsWith("zh") ? messagesZh : messagesEn;
  }
  var messagesZh, messagesEn;
  var init_messages = __esm({
    "src/usage-center/messages.js"() {
      messagesZh = {
        "entry.label": "\u6A21\u578B\u4E0E\u7528\u91CF",
        "entry.title": "\u6253\u5F00\u6A21\u578B\u4E0E\u7528\u91CF\u4E2D\u5FC3",
        "page.title": "\u7528\u91CF\u4E0E\u989D\u5EA6",
        "page.back": "\u2190 \u8FD4\u56DE\u4F1A\u8BDD",
        "page.refresh": "\u5237\u65B0",
        "page.settings": "\u663E\u793A\u8BBE\u7F6E",
        "page.customizeLayout": "\u81EA\u5B9A\u4E49\u5E03\u5C40",
        "page.doneLayout": "\u5B8C\u6210",
        "layout.hint": "\u62D6\u52A8\u5361\u7247\u8C03\u6574\u4F4D\u7F6E \xB7 \u70B9\u53F3\u4E0A\u89D2 \u2261 \u53EF\u8BBE\u7F6E\u5BBD\u5EA6\u6216\u9690\u85CF",
        "layout.reset": "\u6062\u590D\u9ED8\u8BA4\u5E03\u5C40",
        "layout.hiddenTitle": "\u5DF2\u9690\u85CF\u6A21\u5757",
        "layout.noHidden": "\u6682\u65E0\u5DF2\u9690\u85CF\u6A21\u5757",
        "layout.show": "\u663E\u793A",
        "layout.hide": "\u9690\u85CF\u6A21\u5757",
        "layout.width": "\u5BBD\u5EA6",
        "layout.widthDefault": "\u9ED8\u8BA4\u5BBD\u5EA6",
        "layout.widthHalf": "\u534A\u5BBD",
        "layout.widthFull": "\u6574\u5BBD",
        "layout.moduleSettings": "\u6A21\u5757\u8BBE\u7F6E",
        "layout.module.buckets": "Token \u6784\u6210",
        "layout.module.scope": "\u8C03\u7528\u7C7B\u578B\u6784\u6210",
        "page.rebuildIndex": "\u91CD\u5EFA\u672C\u5730\u7D22\u5F15",
        "head.subtitle": "\u8BA2\u9605\u4E0E\u6309\u91CF\u5206\u5F00\u8BB0\u8D26 \xB7 \u91D1\u989D\u6309\u516C\u5F00\u520A\u4F8B\u4EF7\u4F30\u7B97",
        "anchor.quota": "\u989D\u5EA6",
        "anchor.today": "\u4ECA\u65E5",
        "anchor.range": "\u533A\u95F4",
        "anchor.trend": "\u8D8B\u52BF",
        "anchor.models": "\u6A21\u578B",
        "anchor.sessions": "\u4F1A\u8BDD",
        "sec.quotaTitle": "\u8BA2\u9605\u989D\u5EA6\u4E0E\u914D\u901F",
        "sec.todayTitle": "\u4ECA\u65E5\u901F\u89C8",
        "sec.todayFixedHint": "\u4ECA\u5929 \xB7 \u4E0D\u968F\u4E0A\u65B9\u533A\u95F4\u53D8\u5316",
        "sec.rangeTitle7d": "\u8FD1 7 \u5929\u6982\u89C8",
        "sec.rangeTitle30d": "\u8FD1 30 \u5929\u6982\u89C8",
        "sec.rangeTitleAll": "\u5168\u90E8\u65E5\u671F\u6982\u89C8",
        "sec.rangeTitleCustom": "\u81EA\u5B9A\u4E49\u533A\u95F4\u6982\u89C8",
        "sec.trendTitle": "\u7528\u91CF\u8D8B\u52BF",
        "sec.modelsTitle": "\u6A21\u578B\u5206\u6790",
        "sec.topTitle": "\u4F1A\u8BDD\u6D88\u8017",
        "quota.paceFoot": "\u7AD6\u7EBF\u4E3A\u65F6\u95F4\u5DF2\u8FC7\u4F4D\u7F6E\uFF1B\u914D\u901F\u4E3A\u8FD1\u671F\u6837\u672C\u4F30\u7B97\uFF0C\u5B9E\u9645\u989D\u5EA6\u4EE5\u5B98\u65B9\u8BFB\u6570\u4E3A\u51C6\u3002",
        "quota.currentChannel": "\u5F53\u524D\u6E20\u9053",
        "quota.sampleCollecting": "\u914D\u901F\u6837\u672C\u79EF\u7D2F\u4E2D",
        "quota.spark6h": "\u8FD1 6h 5h \u7528\u91CF\u8F68\u8FF9",
        "quota.used": "\u5DF2\u7528",
        "quota.timeElapsed": "\u65F6\u95F4\u5DF2\u8FC7",
        "quota.afterReset": "\u540E\u91CD\u7F6E",
        "quota.resetAt": "\u91CD\u7F6E\u65F6\u95F4",
        "quota.tagOk": "\u8282\u594F\u5BBD\u88D5",
        "quota.tagFast": "\u7528\u901F\u504F\u5FEB",
        "quota.tagRisk": "\u53EF\u80FD\u63D0\u524D\u89E6\u9650",
        "quota.projectedExhaust": "\u6309\u5F53\u524D\u901F\u5EA6\u9884\u8BA1\u7EA6 {dur} \u540E\u89E6\u9650",
        "quota.slightlyFaster": "\u5F53\u524D\u7528\u901F\u7565\u5FEB\u4E8E\u65F6\u95F4\u8FDB\u5EA6\uFF0C\u53EF\u9002\u5F53\u7559\u610F",
        "quota.noMonthRead": "\u6708\u603B\u989D\u8BFB\u6570\u672A\u83B7\u53D6",
        "today.tokenLabel": "\u4ECA\u65E5 Token",
        "today.hitLabel": "\u4ECA\u65E5\u7F13\u5B58\u547D\u4E2D\u7387",
        "today.dsCostLabel": "DeepSeek \u4ECA\u65E5\u82B1\u8D39",
        "today.dsBalanceLabel": "DeepSeek \u53EF\u7528\u4F59\u989D",
        "today.newSub": "\u65B0\u5904\u7406 {v}",
        "today.cacheReadSub": "\u7F13\u5B58\u91CD\u8BFB {v}",
        "today.noInput": "\u6682\u65E0\u8F93\u5165",
        "today.cacheSavedSub": "\u7F13\u5B58\u5DF2\u7701 \u7EA6 \xA5{v}",
        "today.dsZeroHint": "\u4ECA\u65E5\u6682\u65E0\u6309\u91CF\u8C03\u7528",
        "today.offPeakSub": "\u4F4E\u8C37\u5360 {p}%",
        "today.balanceMissing": "\u672A\u83B7\u53D6",
        "today.balanceBreakdown": "\u8D60\u9001 \xA5{g} \xB7 \u5145\u503C \xA5{p}",
        "today.refreshBalance": "\u5237\u65B0\u4F59\u989D",
        "today.loading": "\u6C47\u603B\u4E2D",
        "stat.totalToken": "\u603B Token",
        "stat.uncachedInput": "\u672A\u7F13\u5B58\u8F93\u5165",
        "stat.cacheHit": "\u7F13\u5B58\u547D\u4E2D\u7387",
        "stat.rangeCost": "\u533A\u95F4\u6309\u91CF\u4F30\u7B97",
        "stat.cacheReadLabel": "\u7F13\u5B58\u8BFB",
        "stat.cacheWriteLabel": "\u7F13\u5B58\u5199",
        "stat.inclCache": "\u542B\u91CD\u8BFB",
        "stat.newToken": "\u65B0\u5904\u7406",
        "stat.cacheShareSub": "\u7F13\u5B58\u91CD\u8BFB\u5360 {p}",
        "stat.inclCacheTotalSub": "\u542B\u91CD\u8BFB\u5408\u8BA1 {v} \xB7 \u91CD\u8BFB\u5360 {p}",
        "stat.grossTotalSub": "\u65B0\u5904\u7406 {v} \xB7 \u91CD\u8BFB\u5360 {p}",
        "stat.bucketsSub": "\u7F13\u5B58\u8BFB {r} \xB7 \u7F13\u5B58\u5199 {w}",
        "stat.costSub": "\u6309\u91CF\u7F13\u5B58\u5DF2\u7701 \u7EA6 \xA5{s} \xB7 \u8BF7\u6C42 {n} \u6B21",
        "stat.unpricedExtra": "\u53E6\u6709 {n} \u6B21\u672A\u8BA1\u5165",
        "stat.deltaVsPrev": "\u8F83\u4E0A\u671F {sign}{v}%",
        "stat.deltaPctPoint": "\u8F83\u4E0A\u671F {sign}{v}pct",
        "scope.barTitle": "\u8C03\u7528\u7C7B\u578B\u6784\u6210\uFF08\u6309\u6B21\u6570\uFF09",
        "scope.mainTurns": "\u4E3B\u5BF9\u8BDD\u8F6E",
        "scope.subagents": "\u5B50\u4EE3\u7406",
        "scope.compactBg": "\u538B\u7F29\u4E0E\u540E\u53F0",
        "trend.tokenDay": "Token \u65E5\u8D8B\u52BF",
        "trend.costDay": "\u6309\u91CF\u6210\u672C",
        "trend.hourlyDist": "24 \u5C0F\u65F6\u5206\u5E03",
        "trend.byModel": "\u6309\u6A21\u578B",
        "trend.byBucket": "\u6309\u56DB\u6876",
        "trend.otherModels": "\u5176\u4ED6\u6A21\u578B",
        "trend.peak": "\u5CF0\u503C {day} \xB7 {val}",
        "trend.todayNote": "\u6D45\u8272\u67F1\u4E3A\u4ECA\u65E5\uFF08\u5C1A\u672A\u7ED3\u675F\uFF09\xB7 \u60AC\u505C\u67E5\u770B\u7CBE\u786E\u6570\u503C",
        "trend.footTokens": "\u60AC\u505C\u6216\u952E\u76D8\u65B9\u5411\u952E\u67E5\u770B\u5F53\u65E5\u6570\u503C \xB7 \u67F1\u9876\u4EC5\u6807\u5CF0\u503C",
        "trend.footCost": "\u6309\u516C\u5F00\u520A\u4F8B\u4EF7\u4F30\u7B97 \xB7 \u60AC\u505C\u67E5\u770B\u5F53\u65E5\u7CBE\u786E\u91D1\u989D",
        "trend.footHourlyRange": "\u5F53\u524D\u9876\u680F\u533A\u95F4\u6309\u5C0F\u65F6\u7D2F\u8BA1 \xB7 \u6A2A\u8F74 0\u201323 \u65F6",
        "trend.peakHour": "\u9AD8\u5CF0\u65F6\u6BB5 {h}:00\u2013{next}:00",
        "trend.rangeTotal": "\u7A97\u53E3 Token \u5408\u8BA1",
        "heat.title": "\u6D3B\u8DC3\u70ED\u529B\u56FE \xB7 \u8FD1 140 \u5929",
        "heat.independentNote": "\u56FA\u5B9A\u8FD1 140 \u5929\u7A97\u53E3\uFF08\u4E0D\u968F\u4E0A\u65B9\u533A\u95F4\u53D8\u5316\uFF09\xB7 \u5468\u4E00\u2192\u5468\u65E5\u6309\u5217\u6392\u5217",
        "heat.monthNames": "1\u6708,2\u6708,3\u6708,4\u6708,5\u6708,6\u6708,7\u6708,8\u6708,9\u6708,10\u6708,11\u6708,12\u6708",
        "heat.less": "\u5C11",
        "heat.more": "\u591A",
        "heat.noRecord": "\u65E0\u8BB0\u5F55",
        "heat.summaryTitle": "\u8303\u56F4\u6C47\u603B \xB7 \u8FD1 140 \u5929",
        "heat.activeDays": "\u6D3B\u8DC3\u5929\u6570",
        "heat.activeDaysVal": "{a} / {t} \u5929",
        "heat.dailyAvg": "\u6D3B\u8DC3\u65E5\u5747",
        "heat.perDay": "{v} / \u5929",
        "heat.mainAgent": "\u4E3B\u4F1A\u8BDD",
        "heat.subAgent": "\u5B50\u4EE3\u7406",
        "heat.peakDay": "\u5CF0\u503C\u65E5",
        "heat.noPeak": "\u6682\u65E0\u8BB0\u5F55",
        "models.newCol": "\u65B0\u5904\u7406 Token",
        "models.composeCol": "\u7528\u91CF\u6784\u6210",
        "models.shareOnlyCol": "\u533A\u95F4\u5360\u6BD4",
        "models.costCol": "\u6309\u91CF\u4F30\u7B97",
        "models.sortHint": "\u70B9\u8868\u5934\u5207\u6362\u6392\u5E8F",
        "models.expandAll": "\u5C55\u5F00\u5168\u90E8 {n} \u4E2A\u6A21\u578B",
        "models.collapse": "\u6536\u8D77",
        "models.subQuotaText": "\u8BA2\u9605\u989D\u5EA6",
        "models.freshShareTitle": "\u65B0\u5904\u7406\u91CF\u5360\u8BE5\u6A21\u578B\u603B\u5904\u7406 Token \u7684\u6BD4\u4F8B\uFF08\u4E0D\u542B\u7F13\u5B58\u91CD\u8BFB\uFF09",
        "models.kindLabel": "\u7C7B\u578B",
        "top.openSession": "\u6253\u5F00\u4F1A\u8BDD \u2192",
        "top.expandDetail": "\u5C55\u5F00\u6216\u6536\u8D77\u8BE5\u4F1A\u8BDD\u660E\u7EC6",
        "top.freshDetail": "\u65B0\u5904\u7406",
        "top.cacheReadDetail": "\u7F13\u5B58\u91CD\u8BFB",
        "top.subNote": "\u8BA2\u9605\u6309 token \u7EDF\u8BA1\uFF08\u542B\u591A\u6B65\u7F13\u5B58\u91CD\u8BFB\uFF0C\u975E\u989D\u5EA6\u767E\u5206\u6BD4\u3001\u4E0D\u6309\u73B0\u91D1\u8BA1\u8D39\uFF09\u3002",
        "top.mainTurnCost": "\u4E3B\u5BF9\u8BDD\u8F6E",
        "top.subagentCost": "\u5B50\u4EE3\u7406",
        "top.bgCost": "\u538B\u7F29\u4E0E\u540E\u53F0",
        "top.pricedTokensLine": "\u5DF2\u8BA1\u4EF7 Token",
        "top.partialDetailNote": "\u542B\u672A\u8BA1\u4EF7\u6216\u90E8\u5206\u4E0D\u53EF\u8BFB\u8C03\u7528\uFF0C\u91D1\u989D\u4E3A\u5DF2\u786E\u8BA4\u90E8\u5206\u4F30\u7B97\u3002",
        "status.readInfo": "\u5DF2\u8BFB {read}/{total} \u4E2A\u4F1A\u8BDD",
        "status.lastRefresh": "\u4E0A\u6B21\u5237\u65B0 {time}",
        "settings.group.footer": "\u56DE\u590D\u5C3E\u680F",
        "settings.group.composer": "\u8F93\u5165\u6846\u4E0E\u7EED\u547D\u63D0\u9192",
        "settings.group.cacheProbe": "\u6A21\u578B\u7F13\u5B58\u6807\u5B9A",
        "settings.group.ledger": "\u672C\u5730\u8D26\u672C",
        "settings.short.footerCost": "\u6309\u91CF\u56DE\u590D\u5C3E\u680F\u8D39\u7528",
        "settings.short.footerSub": "\u8BA2\u9605\u56DE\u590D\u5C3E\u680F\u7EDF\u8BA1",
        "settings.short.footerSubLatest": "\u8BA2\u9605\u5C3E\u680F\u53EA\u663E\u793A\u6700\u65B0\u4E00\u8F6E",
        "settings.short.footerHistory": "\u663E\u793A\u5386\u53F2\u8F6E\u6309\u91CF\u8D39\u7528",
        "settings.short.composerDock": "\u8F93\u5165\u6846\u4E0B\u65B9\u5E38\u9A7B\u7F13\u5B58\u4E0E\u538B\u7F29\u4FE1\u606F\u884C",
        "settings.short.reminder": "\u989D\u5EA6\u4E0E\u4E0A\u4E0B\u6587\u98CE\u9669\u63D0\u9192",
        "settings.rebuildDesc": "\u6E38\u6807\u7F13\u5B58\u5F02\u5E38\u6216\u6F0F\u8BA1\u4F1A\u8BDD\u65F6\u624B\u52A8\u91CD\u5EFA\u7D22\u5F15\uFF0C\u91CD\u5EFA\u671F\u95F4\u81EA\u52A8\u663E\u793A\u626B\u63CF\u8FDB\u5EA6\uFF0C\u4E0D\u5F71\u54CD\u6B63\u5728\u8FDB\u884C\u7684\u804A\u5929\u3002",
        "settings.ledgerGroupDesc": "\u672C\u5730\u8D26\u672C\u4EC5\u7EDF\u8BA1\u4F1A\u8BDD token \u4E0E\u520A\u4F8B\u4F30\u7B97\uFF0C\u5B98\u65B9\u989D\u5EA6\u767E\u5206\u6BD4\u59CB\u7EC8\u6765\u81EA\u670D\u52A1\u5546\u63A5\u53E3\u3002",
        "detail.allTimeCacheSaved": "\u5168\u5386\u53F2\u6309\u91CF\u7F13\u5B58\u8282\u7701\uFF08\u520A\u4F8B\u4F30\u7B97\uFF09",
        "detail.methodology": "\u53E3\u5F84\u8BF4\u660E\uFF1A\u533A\u95F4\u6307\u6807\u968F\u9876\u680F\u65E5\u671F\u8303\u56F4\u53D8\u5316\uFF1B\u4ECA\u65E5\u901F\u89C8\u4E0E\u8FD1 140 \u5929\u6D3B\u8DC3\u70ED\u529B\u56FE\u7A97\u53E3\u56FA\u5B9A\u5E76\u5355\u72EC\u6807\u6CE8\uFF1B\u8BA2\u9605\u699C\u6309\u8BA2\u9605\u6A21\u578B\u7D2F\u8BA1\u5904\u7406 token \u6392\u5E8F\uFF08\u542B\u591A\u6B65\u7F13\u5B58\u91CD\u8BFB\uFF0C\u975E\u989D\u5EA6\u767E\u5206\u6BD4\uFF09\uFF1B\u65B0\u5904\u7406 = \u672A\u7F13\u5B58\u8F93\u5165 + \u7F13\u5B58\u5199 + \u8F93\u51FA\uFF0C\u4E0D\u542B\u7F13\u5B58\u91CD\u8BFB\u3002",
        "source.official": "\u5B98\u65B9\u8BFB\u6570",
        "source.ledger": "\u672C\u5730\u8D26\u672C",
        "source.estimate": "\u6309\u520A\u4F8B\u4F30\u7B97",
        "basis.group": "Token \u7EDF\u8BA1\u53E3\u5F84",
        "basis.fresh": "\u65B0\u5904\u7406",
        "basis.gross": "\u542B\u91CD\u8BFB",
        "models.effCol": "\u6709\u6548\u8F93\u5165+\u8F93\u51FA",
        "models.hitCol": "\u7F13\u5B58\u7387",
        "models.typeCol": "\u7C7B\u578B",
        "models.shareCol": "\u7528\u91CF\u5360\u6BD4 / \u91D1\u989D",
        "models.kindSub": "\u8BA2\u9605",
        "models.kindPriced": "\u6309\u91CF",
        "models.kindMixed": "\u6DF7\u5408",
        "models.kindOther": "\u5176\u4ED6",
        "models.noInput": "\u65E0\u8F93\u5165",
        "models.unpriced": "\u672A\u8BA1\u4EF7",
        "range.7d": "\u8FD1 7 \u5929",
        "range.30d": "\u8FD1 30 \u5929",
        "range.all": "\u5168\u90E8\u65E5\u671F",
        "range.from": "\u5F00\u59CB\u65E5\u671F",
        "range.to": "\u7ED3\u675F\u65E5\u671F",
        "status.loading": "\u6B63\u5728\u8BFB\u53D6\u672C\u5730\u4F1A\u8BDD\u8D26\u672C",
        "status.progress": "\u5DF2\u5904\u7406 {done} / {total} \u4E2A\u6587\u4EF6",
        "status.partial": "\u90E8\u5206\u4F1A\u8BDD\u65E5\u5FD7\u8BFB\u53D6\u5931\u8D25\u6216\u8303\u56F4\u4E0D\u5B8C\u6574\uFF0C\u5DF2\u5C55\u793A\u5DF2\u786E\u8BA4\u8303\u56F4\uFF1B\u5931\u8D25\u6587\u4EF6\u4E0B\u6B21\u5237\u65B0\u91CD\u8BD5\u3002",
        "status.stale": "\u5C55\u793A\u7684\u662F\u7F13\u5B58\u6570\u636E\uFF0C\u6B63\u5728\u540E\u53F0\u66F4\u65B0\u6216\u7B49\u5F85\u8FDE\u63A5\u6062\u590D\u3002",
        "wallet.balance": "\u53EF\u7528\u4F59\u989D",
        "wallet.granted": "\u8D60\u9001",
        "wallet.paid": "\u5145\u503C",
        "ds.noCallsToday": "\u4ECA\u65E5\u6682\u65E0 DeepSeek \u6309\u91CF\u8C03\u7528\u3002",
        "kpi.requests": "\u8BF7\u6C42\u6B21\u6570",
        "bucket.inputOther": "\u672A\u7F13\u5B58\u8F93\u5165",
        "bucket.cacheRead": "\u7F13\u5B58\u8BFB",
        "bucket.cacheWrite": "\u7F13\u5B58\u5199",
        "bucket.output": "\u8F93\u51FA",
        "quota.refresh": "\u5237\u65B0\u989D\u5EA6",
        "quota.stale": "\u6570\u636E\u8F83\u65E7\uFF08\u4E0A\u6B21\u6210\u529F\u8BFB\u6570\uFF09",
        "quota.empty": "\u6682\u65E0\u53EF\u7528\u989D\u5EA6\u7A97\u53E3\u8BFB\u6570",
        "top.partialFlag": "\u542B\u672A\u8BA1\u4EF7",
        "detail.summary": "\u6570\u636E\u660E\u7EC6\u4E0E\u53E3\u5F84",
        "detail.byModel": "\u6309\u6A21\u578B\u56DB\u6876\uFF08\u6240\u9009\u8303\u56F4\uFF09",
        "detail.byDay": "\u9010\u65E5\u660E\u7EC6\uFF08\u6240\u9009\u8303\u56F4\uFF09",
        "detail.scopeSplit": "\u8C03\u7528\u7C7B\u578B\u62C6\u5206\uFF08\u6761\u6570\uFF09",
        "detail.colModel": "\u6A21\u578B",
        "detail.colDay": "\u65E5\u671F",
        "detail.colFourBuckets": "\u672A\u7F13\u5B58\u8F93\u5165 / \u7F13\u5B58\u8BFB / \u7F13\u5B58\u5199 / \u8F93\u51FA",
        "detail.scope.turnMain": "\u4E3B\u4EE3\u7406\u5BF9\u8BDD\u8F6E\u6B21\u8C03\u7528",
        "detail.scope.turnSub": "\u5B50\u4EE3\u7406\u8C03\u7528",
        "detail.scope.session": "\u4E0A\u4E0B\u6587\u538B\u7F29\u8C03\u7528",
        "detail.scope.prediction": "\u540E\u53F0\u9884\u6D4B\u8C03\u7528",
        "detail.scope.unassigned": "\u672A\u5F52\u5C5E\u8F6E\u6B21\u8C03\u7528",
        "detail.priceNote": "\u516C\u5F00\u4EF7\u6765\u6E90 DeepSeek \u5B98\u65B9\u520A\u4F8B\u4EF7\uFF1AFlash \u672A\u7F13\u5B58\u8F93\u5165 1\u21922\u3001\u7F13\u5B58\u8BFB 0.02\u21920.04\u3001\u8F93\u51FA 4\u21928 \u5143/\u767E\u4E07 Token\uFF1BPro 4.5\u21929\u30010.15\u21920.3\u300113.5\u219227 \u5143/\u767E\u4E07 Token\uFF08\u7BAD\u5934\u4E3A\u7A7A\u95F2\u2192\u9AD8\u5CF0\uFF09\u3002\u5317\u4EAC\u65F6\u95F4\u5468\u4E00\u81F3\u5468\u4E94 9\u201312\u300114\u201318 \u9AD8\u5CF0\uFF1B\u6CD5\u5B9A\u8282\u5047\u65E5\u672A\u5355\u72EC\u8C03\u4F11\uFF0C\u4EE5\u5B9E\u9645\u8D26\u5355\u4E3A\u51C6\u3002",
        "settings.title": "\u663E\u793A\u8BBE\u7F6E",
        "settings.footerCost": "\u6309\u91CF\u6A21\u578B\u56DE\u590D\u5C3E\u680F\u663E\u793A\u4F30\u7B97\u8D39\u7528",
        "settings.footerSub": "\u8BA2\u9605\u6A21\u578B\u56DE\u590D\u5C3E\u680F\u663E\u793A\u6B65\u6570\u4E0E\u7F13\u5B58",
        "settings.footerSubLatest": "\u8BA2\u9605\u5C3E\u680F\u53EA\u663E\u793A\u6700\u65B0\u4E00\u8F6E\uFF08\u5173\u95ED\u5219\u6BCF\u8F6E\u90FD\u663E\u793A\uFF09",
        "settings.footerHistory": "\u663E\u793A\u5386\u53F2\u8F6E\u6309\u91CF\u8D39\u7528\uFF08\u542B\u542F\u7528\u524D\u5DF2\u7ED3\u675F\u8F6E\uFF09",
        "settings.composerDock": "\u5728\u8F93\u5165\u6846\u4E0B\u65B9\u5E38\u9A7B\u663E\u793A\u7F13\u5B58\u51B7\u70ED\u4E0E\u538B\u7F29\u6B21\u6570\u4FE1\u606F\u884C\uFF08\u89E6\u53D1\u98CE\u9669\u65F6\u624D\u51FA\u73B0\u52A8\u4F5C\u6309\u94AE\uFF1B\u5173\u95ED\u5219\u6574\u884C\u9690\u85CF\uFF09",
        "settings.reminder": "\u542F\u7528\u989D\u5EA6\u4E0E\u4E0A\u4E0B\u6587\u98CE\u9669\u63D0\u9192\uFF08\u5F00\u542F\u540E\u98CE\u9669\u65F6\u53D8\u8272\u5E76\u7ED9\u51FA\u538B\u7F29/\u751F\u6210\u4EA4\u63A5\u7A3F\u6309\u94AE\uFF1B\u5173\u95ED\u4ECD\u663E\u793A\u4E2D\u6027\u5E38\u9A7B\u4FE1\u606F\uFF09",
        "settings.policyMode": "\u4E0A\u4E0B\u6587\u4E0E\u538B\u7F29\u7B56\u7565\u6863\u4F4D",
        "settings.policyMode.steady": "\u7A33\u5065\uFF08\u7B2C 3 \u6B21\u8FD1\u7EBF\u624D\u63A8\u65B0\u5F00\uFF09",
        "settings.policyMode.balanced": "\u5747\u8861\uFF08\u7B2C 2 \u6B21\u8FD1\u7EBF\u63A8\u65B0\u5F00\uFF0C\u63A8\u8350\uFF09",
        "settings.policyMode.saving": "\u7701 Token\uFF08\u7B2C 1 \u6B21\u8FD1\u7EBF\u540E\u4F18\u5148\u65B0\u5F00\uFF09",
        "settings.cacheProbe.title": "\u6A21\u578B\u7F13\u5B58\u53C2\u6570\u6807\u5B9A",
        "settings.cacheProbe.desc": "\u624B\u52A8\u6D4B\u8BD5\u4F1A\u5411\u6240\u9009\u6A21\u578B\u53D1\u9001\u968F\u673A\u77ED\u524D\u7F00\u8BF7\u6C42\u5E76\u5B9A\u65F6\u590D\u6D4B\uFF0C\u76F4\u5230\u8FDE\u7EED\u4E24\u4E2A\u51B7\u70B9\u786E\u8BA4\u7F13\u5B58\u51B7\u900F\u624D\u81EA\u52A8\u7ED3\u675F\uFF08\u5178\u578B\u7EA6 1 \u5C0F\u65F6\u4E0A\u4E0B\uFF0C\u6700\u957F 24h \u5C01\u9876\uFF0C\u53EF\u968F\u65F6\u53D6\u6D88\uFF09\u3002\u6BCF\u4E2A\u63A2\u9488\u8BF7\u6C42\u8F93\u5165\u7EA6 8 \u5343\u591A Token\uFF08\u5B9E\u6D4B\uFF09\uFF0C\u6309 DeepSeek-flash \u9AD8\u5CF0\u5355\u4EF7\u4F30\u7B97\uFF1A\u5178\u578B\u6D4B\u5230\u51B7\u900F\u7EA6\u4E24\u4E09\u6BDB\u4EBA\u6C11\u5E01\u3001\u6781\u7AEF 24 \u5C0F\u65F6\u5168\u91CF\u6700\u574F\u7EA6\u4E94\u516D\u6BDB\uFF08\u5176\u5B83\u6A21\u578B\u6309\u5404\u81EA\u5355\u4EF7\u6298\u7B97\uFF09\u3002",
        "settings.cacheProbe.status.unprofiled": "\u672A\u6807\u5B9A\u7F13\u5B58\u53C2\u6570\uFF0C\u5EFA\u8BAE\u6D4B\u8BD5",
        "settings.cacheProbe.status.default": "\u5185\u7F6E\u5386\u53F2\u521D\u503C\uFF08\u70ED < 30m\uFF0C\u51B7 \u2265 60m\uFF09\uFF0C\u53EF\u5B9E\u6D4B\u8986\u76D6",
        "settings.cacheProbe.status.calibrated": "\u5DF2\u5B9E\u6D4B\u6807\u5B9A\uFF1A\u70ED < {edge}m\uFF0C\u51B7 \u2265 {cliff}m",
        "settings.cacheProbe.status.warming": "\u6B63\u5728\u9884\u7F6E\u7F13\u5B58\u57FA\u7EBF\u2026",
        "settings.cacheProbe.status.running": "\u6B63\u5728\u6D4B\u91CF\u7F13\u5B58\u7559\u5B58\uFF08\u5DF2\u5B8C\u6210 {done} \u4E2A\u6D4B\u91CF\u70B9\uFF09",
        "settings.cacheProbe.status.doneNoProfile": "\u4E0A\u6B21\u6D4B\u8BD5\u6709\u6548\u70B9\u4E0D\u8DB3\uFF0C\u672A\u751F\u6210\u6807\u5B9A",
        "settings.cacheProbe.status.cancelled": "\u4E0A\u6B21\u6D4B\u8BD5\u5DF2\u53D6\u6D88",
        "settings.cacheProbe.start": "\u6D4B\u8BD5\u7F13\u5B58",
        "settings.cacheProbe.test": "\u5B9E\u6D4B\u6807\u5B9A",
        "settings.cacheProbe.retest": "\u91CD\u65B0\u6D4B\u8BD5",
        "settings.cacheProbe.cancel": "\u53D6\u6D88\u6D4B\u8BD5",
        "settings.cacheProbe.empty": "\u672A\u68C0\u6D4B\u5230\u975E\u8BA2\u9605\u6A21\u578B",
        "settings.cacheProbe.failed": "\u542F\u52A8\u6D4B\u8BD5\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5",
        "settings.close": "\u5B8C\u6210",
        "footer.turn": "\u672C\u8F6E",
        "footer.session": "\u672C\u4F1A\u8BDD",
        "footer.approx": "\u7EA6",
        "footer.unpriced": "\u672A\u5B9A\u4EF7",
        "footer.unreadable": "\u8D39\u7528\u6682\u4E0D\u53EF\u8BFB",
        "footer.withUnpriced": "\u542B\u672A\u8BA1\u4EF7",
        "footer.withOther": "\u542B\u5176\u4ED6\u53E3\u5F84",
        "footer.tipEstimate": "\u6309\u516C\u5F00\u5CF0\u8C37\u4EF7\u4F30\u7B97\uFF0C\u5B9E\u9645\u4EE5\u8D26\u5355\u4E3A\u51C6",
        "footer.tipPreActivation": "\u5176\u4E2D\u542F\u7528\u524D\u5DF2\u7ED3\u675F\u8F6E\u5408\u8BA1 {amount}",
        "footer.tipTurnBuckets": "\u672A\u7F13\u5B58\u8F93\u5165 {input} \xB7 \u7F13\u5B58\u8BFB {cache} \xB7 \u7F13\u5B58\u5199 {write} \xB7 \u8F93\u51FA {output}",
        "dock.openDashboard": "\u6253\u5F00\u7528\u91CF\u4E0E\u989D\u5EA6\u9875 \u2192",
        "duration.minute": "{n} \u5206\u949F",
        "range.date": "\u65E5\u671F",
        "range.apply": "\u5E94\u7528",
        "trend.daysShort": "{n} \u5929",
        "quota.window5h": "5h \u7A97\u53E3",
        "quota.windowMonth": "\u6708\u603B\u989D",
        "trend.subTokensDaily": "\u6BCF\u65E5\u7D2F\u8BA1 \xB7 {n} \u5929",
        "trend.subCostDaily": "\u6BCF\u65E5\u4F30\u7B97 \xB7 {n} \u5929",
        "trend.subHourly": "\u533A\u95F4\u6309\u5C0F\u65F6\u7D2F\u8BA1",
        "trend.hourAria": "{h} \u65F6",
        "trend.todayInProgress": "\uFF08\u4ECA\u5929\uFF0C\u8FDB\u884C\u4E2D\uFF09",
        "trend.hourTick": "{h}\u65F6",
        "heat.weekdayNames": "\u4E00,,\u4E09,,\u4E94,,\u65E5",
        "top.partialSuffix": "\uFF08\u4E0D\u5B8C\u6574\uFF09",
        "top.tabSub": "\u8BA2\u9605\u7528\u91CF",
        "top.tabCost": "\u6309\u91CF\u8D39\u7528",
        "top.readSummary": "\u6210\u529F {read} / {total} \u4E2A\u4F1A\u8BDD",
        "top.excludedSummary": "\uFF0C{n} \u4E2A\u672A\u8BA1\u5165",
        "top.loading": "\u7EDF\u8BA1\u4E2D\u2026",
        "top.emptySub": "\u6240\u9009\u8303\u56F4\u6682\u65E0\u8BA2\u9605\u7528\u91CF\u8BB0\u5F55\uFF0C\u53EF\u70B9\u4E0A\u65B9\u300C\u6309\u91CF\u8D39\u7528\u300D\u67E5\u770B\u3002",
        "top.emptyCost": "\u6240\u9009\u8303\u56F4\u6682\u65E0\u6309\u91CF\u8D39\u7528\u8BB0\u5F55\u3002",
        "top.colSession": "\u4F1A\u8BDD / \u9879\u76EE",
        "top.colSubTokens": "\u8BA2\u9605\u5904\u7406\u91CF",
        "top.colActions": "\u64CD\u4F5C",
        "top.colEstCost": "\u4F30\u7B97\u91D1\u989D",
        "top.colPricedTokens": "\u5DF2\u8BA1\u4EF7 Token",
        "top.rowExpandHint": "\u70B9\u51FB\u5C55\u5F00\u56DB\u6876\u660E\u7EC6",
        "top.expandFirst": "\u5C55\u5F00\u524D {n} \u9879"
      };
      messagesEn = {
        "entry.label": "Models & Usage",
        "entry.title": "Open Models and Usage Center",
        "page.title": "Usage and Quotas",
        "page.back": "\u2190 Back to chat",
        "page.refresh": "Refresh",
        "page.settings": "Display settings",
        "page.customizeLayout": "Customize layout",
        "page.doneLayout": "Done",
        "layout.hint": "Drag cards to reorder \xB7 use \u2261 to set width or hide",
        "layout.reset": "Reset layout",
        "layout.hiddenTitle": "Hidden modules",
        "layout.noHidden": "No hidden modules",
        "layout.show": "Show",
        "layout.hide": "Hide module",
        "layout.width": "Width",
        "layout.widthDefault": "Default width",
        "layout.widthHalf": "Half width",
        "layout.widthFull": "Full width",
        "layout.moduleSettings": "Module settings",
        "layout.module.buckets": "Token mix",
        "layout.module.scope": "Call types",
        "page.rebuildIndex": "Rebuild local index",
        "head.subtitle": "Subscription and API billing kept separate \xB7 estimated at public list prices",
        "anchor.quota": "Quotas",
        "anchor.today": "Today",
        "anchor.range": "Range",
        "anchor.trend": "Trends",
        "anchor.models": "Models",
        "anchor.sessions": "Sessions",
        "sec.quotaTitle": "Subscription Quota & Pace",
        "sec.todayTitle": "Today at a Glance",
        "sec.todayFixedHint": "Today \xB7 independent of the range above",
        "sec.rangeTitle7d": "Last 7 Days Overview",
        "sec.rangeTitle30d": "Last 30 Days Overview",
        "sec.rangeTitleAll": "All-time Overview",
        "sec.rangeTitleCustom": "Custom Range Overview",
        "sec.trendTitle": "Usage Trends",
        "sec.modelsTitle": "Model Breakdown",
        "sec.topTitle": "Session Usage",
        "quota.paceFoot": "Marker shows elapsed window time; pace is estimated from recent samples, official readings prevail.",
        "quota.currentChannel": "Current channel",
        "quota.sampleCollecting": "Collecting pace samples",
        "quota.spark6h": "Last 6h 5h usage trace",
        "quota.used": "Used",
        "quota.timeElapsed": "Time elapsed",
        "quota.afterReset": "to reset",
        "quota.resetAt": "Reset at",
        "quota.tagOk": "On track",
        "quota.tagFast": "Faster pace",
        "quota.tagRisk": "May exhaust early",
        "quota.projectedExhaust": "At current pace may exhaust in ~{dur}",
        "quota.slightlyFaster": "Usage slightly faster than window time",
        "quota.noMonthRead": "Monthly total reading unavailable",
        "today.tokenLabel": "Today Tokens",
        "today.hitLabel": "Today Cache Hit",
        "today.dsCostLabel": "DeepSeek Today Spend",
        "today.dsBalanceLabel": "DeepSeek Balance",
        "today.newSub": "New {v}",
        "today.cacheReadSub": "Cache read {v}",
        "today.noInput": "No input",
        "today.cacheSavedSub": "Saved by cache ~\xA5{v}",
        "today.dsZeroHint": "No API-billed calls today",
        "today.offPeakSub": "Off-peak {p}%",
        "today.balanceMissing": "Unavailable",
        "today.balanceBreakdown": "Granted \xA5{g} \xB7 Paid \xA5{p}",
        "today.refreshBalance": "Refresh balance",
        "today.loading": "Loading",
        "stat.totalToken": "Total Tokens",
        "stat.uncachedInput": "Uncached Input",
        "stat.cacheHit": "Cache Hit Rate",
        "stat.rangeCost": "Range API Spend",
        "stat.cacheReadLabel": "Cache read",
        "stat.cacheWriteLabel": "Cache write",
        "stat.inclCache": "Incl. cache",
        "stat.newToken": "New",
        "stat.cacheShareSub": "Cache rereads {p}",
        "stat.inclCacheTotalSub": "Incl. cache {v} \xB7 rereads {p}",
        "stat.grossTotalSub": "New {v} \xB7 rereads {p}",
        "stat.bucketsSub": "Cache read {r} \xB7 write {w}",
        "stat.costSub": "Cache saved ~\xA5{s} \xB7 {n} requests",
        "stat.unpricedExtra": "{n} calls excluded",
        "stat.deltaVsPrev": "vs prev {sign}{v}%",
        "stat.deltaPctPoint": "vs prev {sign}{v}pct",
        "scope.barTitle": "Calls by Type (count)",
        "scope.mainTurns": "Main turns",
        "scope.subagents": "Subagents",
        "scope.compactBg": "Compact & background",
        "trend.tokenDay": "Daily Token Trend",
        "trend.costDay": "Daily API Cost",
        "trend.hourlyDist": "24h Distribution",
        "trend.byModel": "By model",
        "trend.byBucket": "By bucket",
        "trend.otherModels": "Other models",
        "trend.peak": "Peak {day} \xB7 {val}",
        "trend.todayNote": "Lighter bar = today (in progress) \xB7 hover for values",
        "trend.footTokens": "Hover or use arrow keys for values \xB7 only peak labeled",
        "trend.footCost": "Estimated at public list prices \xB7 hover for exact amount",
        "trend.footHourlyRange": "Range calls aggregated by hour \xB7 0\u201323h on axis",
        "trend.peakHour": "Peak hours {h}:00\u2013{next}:00",
        "trend.rangeTotal": "Window Token total",
        "heat.title": "Activity Heatmap \xB7 Last 140 Days",
        "heat.independentNote": "Fixed 140-day window (independent of range above) \xB7 columns Mon\u2192Sun",
        "heat.monthNames": "Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec",
        "heat.less": "Less",
        "heat.more": "More",
        "heat.noRecord": "No records",
        "heat.summaryTitle": "Range Summary \xB7 Last 140 Days",
        "heat.activeDays": "Active days",
        "heat.activeDaysVal": "{a} / {t} days",
        "heat.dailyAvg": "Avg per active day",
        "heat.perDay": "{v} / day",
        "heat.mainAgent": "Main session",
        "heat.subAgent": "Subagents",
        "heat.peakDay": "Peak day",
        "heat.noPeak": "No activity yet",
        "models.newCol": "New Tokens",
        "models.composeCol": "Token Mix",
        "models.shareOnlyCol": "Range Share",
        "models.costCol": "API Est.",
        "models.sortHint": "Click headers to sort",
        "models.expandAll": "Show all {n} models",
        "models.collapse": "Show less",
        "models.subQuotaText": "Subscription",
        "models.freshShareTitle": "Share of this model tokens that are newly processed (excl. cache rereads)",
        "models.kindLabel": "Type",
        "top.openSession": "Open session \u2192",
        "top.expandDetail": "Toggle session breakdown",
        "top.freshDetail": "New tokens",
        "top.cacheReadDetail": "Cache rereads",
        "top.subNote": "Subscription counted in tokens (incl. multi-step cache rereads, not quota % or cash).",
        "top.mainTurnCost": "Main turns",
        "top.subagentCost": "Subagents",
        "top.bgCost": "Compact & background",
        "top.pricedTokensLine": "Priced tokens",
        "top.partialDetailNote": "Includes unpriced or partially unreadable calls; amount covers confirmed portion only.",
        "status.readInfo": "Read {read}/{total} sessions",
        "status.lastRefresh": "Last refresh {time}",
        "settings.group.footer": "Reply Footer",
        "settings.group.composer": "Composer & Continuation Hints",
        "settings.group.cacheProbe": "Model Cache Calibration",
        "settings.group.ledger": "Local Ledger",
        "settings.short.footerCost": "API reply footer cost",
        "settings.short.footerSub": "Subscription reply footer stats",
        "settings.short.footerSubLatest": "Subscription footer on latest turn only",
        "settings.short.footerHistory": "Show historical API turn costs",
        "settings.short.composerDock": "Persistent cache & compaction bar below composer",
        "settings.short.reminder": "Quota & context risk alerts",
        "settings.rebuildDesc": "Manually rebuild index cursors if cached offsets look stale. Progress is shown during the scan and ongoing chats are unaffected.",
        "settings.ledgerGroupDesc": "Local ledger computes token structure and list-price estimates; official quota percentages always come from provider APIs.",
        "detail.allTimeCacheSaved": "All-time API cache savings (list-price est.)",
        "detail.methodology": "Methodology: range metrics follow the date selector; Today and the 140-day heatmap use their labeled fixed windows. Subscription ranking uses processed tokens (incl. cache rereads, not quota %). New tokens = uncached input + cache write + output.",
        "source.official": "Official",
        "source.ledger": "Local ledger",
        "source.estimate": "List-price estimate",
        "basis.group": "Token basis",
        "basis.fresh": "New tokens",
        "basis.gross": "Incl. cache",
        "models.effCol": "Uncached in + out",
        "models.hitCol": "Cache hit",
        "models.typeCol": "Type",
        "models.shareCol": "Share / cost",
        "models.kindSub": "Subscription",
        "models.kindPriced": "Pay-as-you-go",
        "models.kindMixed": "Mixed",
        "models.kindOther": "Other",
        "models.noInput": "No input",
        "models.unpriced": "Unpriced",
        "range.7d": "Last 7 days",
        "range.30d": "Last 30 days",
        "range.all": "All dates",
        "range.from": "From",
        "range.to": "To",
        "status.loading": "Reading local session ledger",
        "status.progress": "Processed {done} / {total} files",
        "status.partial": "Some session logs could not be read or are partial. Showing verified ranges; failed files will retry on next refresh.",
        "status.stale": "Showing cached data while updating in the background or reconnecting.",
        "wallet.balance": "Balance",
        "wallet.granted": "Granted",
        "wallet.paid": "Topped up",
        "ds.noCallsToday": "No DeepSeek API-billed calls today.",
        "kpi.requests": "Requests",
        "bucket.inputOther": "Uncached input",
        "bucket.cacheRead": "Cache read",
        "bucket.cacheWrite": "Cache write",
        "bucket.output": "Output",
        "quota.refresh": "Refresh quotas",
        "quota.stale": "Older data (last known good reading)",
        "quota.empty": "No quota window readings available",
        "top.partialFlag": "incl. unpriced",
        "detail.summary": "Detailed Data and Methodology",
        "detail.byModel": "By model (selected range)",
        "detail.byDay": "By day (selected range)",
        "detail.scopeSplit": "Calls by type (count)",
        "detail.colModel": "Model",
        "detail.colDay": "Day",
        "detail.colFourBuckets": "Uncached / Cache read / Cache write / Output",
        "detail.scope.turnMain": "Main agent turn calls",
        "detail.scope.turnSub": "Subagent calls",
        "detail.scope.session": "Context compaction calls",
        "detail.scope.prediction": "Background prediction calls",
        "detail.scope.unassigned": "Unassigned turn calls",
        "detail.priceNote": "Public DeepSeek list prices: Flash uncached input 1\u21922, cache read 0.02\u21920.04, output 4\u21928 CNY/M tokens; Pro 4.5\u21929, 0.15\u21920.3, 13.5\u219227 CNY/M (off-peak\u2192peak). Peak: Mon\u2013Fri 9\u201312 and 14\u201318 Beijing time; public holidays are not adjusted separately. Actual bill prevails.",
        "settings.title": "Display settings",
        "settings.footerCost": "API model reply footer cost estimate",
        "settings.footerSub": "Subscription reply footer steps and cache",
        "settings.footerSubLatest": "Subscription footer on latest turn only (off = every turn)",
        "settings.footerHistory": "Show historical API turn costs (incl. pre-activation)",
        "settings.composerDock": "Always show cache warmth and compaction count row below composer (action buttons appear on risk only; off hides row)",
        "settings.reminder": "Enable quota & context risk alerts (colors and action buttons on risk; off still shows neutral persistent info)",
        "settings.policyMode": "Context & compaction policy mode",
        "settings.policyMode.steady": "Steady (handoff on 3rd compaction near line)",
        "settings.policyMode.balanced": "Balanced (handoff on 2nd compaction near line, recommended)",
        "settings.policyMode.saving": "Token-saving (handoff after 1st compaction near line)",
        "settings.cacheProbe.title": "Model cache calibration",
        "settings.cacheProbe.desc": "Sends random short-prefix requests on demand and rechecks them on a schedule until two consecutive cold checkpoints confirm cache expiry (typically ~1 hour, 24h cap, cancellable anytime). Each probe prompt is ~8.4k input tokens (measured): typically ~0.2\u20130.3 CNY for DeepSeek-flash until cold (worst-case 24h full run ~0.5\u20130.6 CNY; priced per model otherwise).",
        "settings.cacheProbe.status.unprofiled": "Cache profile uncalibrated; test recommended",
        "settings.cacheProbe.status.default": "Built-in empirical default (warm <30m, cold \u226560m); override with probe",
        "settings.cacheProbe.status.calibrated": "Calibrated: warm <{edge}m, cold \u2265{cliff}m",
        "settings.cacheProbe.status.warming": "Warming cache baselines\u2026",
        "settings.cacheProbe.status.running": "Measuring cache retention ({done} checkpoints done)",
        "settings.cacheProbe.status.doneNoProfile": "Too few valid points in last run; profile unchanged",
        "settings.cacheProbe.status.cancelled": "Last run cancelled",
        "settings.cacheProbe.start": "Test cache",
        "settings.cacheProbe.test": "Run probe test",
        "settings.cacheProbe.retest": "Retest",
        "settings.cacheProbe.cancel": "Cancel test",
        "settings.cacheProbe.empty": "No non-subscription models detected",
        "settings.cacheProbe.failed": "Failed to start probe, please retry",
        "settings.close": "Done",
        "footer.turn": "This turn",
        "footer.session": "This session",
        "footer.approx": "Approx.",
        "footer.unpriced": "Not priced",
        "footer.unreadable": "Cost unavailable",
        "footer.withUnpriced": "incl. unpriced",
        "footer.withOther": "mixed scope",
        "footer.tipEstimate": "Estimated from public list prices; actual bill prevails",
        "footer.tipPreActivation": "Includes {amount} from pre-activation settled turns",
        "footer.tipTurnBuckets": "Uncached {input} \xB7 cache read {cache} \xB7 cache write {write} \xB7 output {output}",
        "dock.openDashboard": "Open Usage & Quotas \u2192",
        "duration.minute": "{n}m",
        "range.date": "Dates",
        "range.apply": "Apply",
        "trend.daysShort": "{n}d",
        "quota.window5h": "5h window",
        "quota.windowMonth": "Monthly total",
        "trend.subTokensDaily": "Daily \xB7 {n}d",
        "trend.subCostDaily": "Daily est. \xB7 {n}d",
        "trend.subHourly": "By hour in range",
        "trend.hourAria": "{h}:00",
        "trend.todayInProgress": " (today, in progress)",
        "trend.hourTick": "{h}h",
        "heat.weekdayNames": "M,,W,,F,,S",
        "top.partialSuffix": " (partial)",
        "top.tabSub": "Subscription",
        "top.tabCost": "API cost",
        "top.readSummary": "Read {read}/{total} sessions",
        "top.excludedSummary": ", {n} excluded",
        "top.loading": "Loading\u2026",
        "top.emptySub": "No subscription usage in this range; switch to API cost.",
        "top.emptyCost": "No API-billed cost in this range.",
        "top.colSession": "Session / project",
        "top.colSubTokens": "Processed tok",
        "top.colActions": "Actions",
        "top.colEstCost": "Est. cost",
        "top.colPricedTokens": "Priced tok",
        "top.rowExpandHint": "Click to expand four-bucket breakdown",
        "top.expandFirst": "Show top {n}"
      };
    }
  });

  // src/usage-center/format.js
  function formatYuanFromNano(nano, options = {}) {
    const minDigits = clampInt(options?.minDigits, 2, 0, 10);
    const maxDigits = clampInt(options?.maxDigits, 6, minDigits, 10);
    let n = null;
    try {
      if (typeof nano === "bigint") n = nano;
      else if (typeof nano === "number" && Number.isFinite(nano)) n = BigInt(Math.round(nano));
    } catch {
      n = null;
    }
    if (n === null || n <= 0n) return trimZeros("0", minDigits);
    const abs = n;
    const whole = abs / NANO_PER_YUAN;
    const rem = abs % NANO_PER_YUAN;
    const dropDigits = 9 - maxDigits;
    const divisor = 10n ** BigInt(dropDigits);
    let scaled = rem / divisor;
    const remainder = rem % divisor;
    if (remainder * 2n >= divisor) scaled += 1n;
    const scale = 10n ** BigInt(maxDigits);
    let wholeOut = whole;
    if (scaled >= scale) {
      wholeOut += scaled / scale;
      scaled %= scale;
    }
    if (wholeOut === 0n && scaled === 0n && abs > 0n) {
      const exact = rem.toString().padStart(9, "0").replace(/0+$/, "");
      return `0.${exact}`;
    }
    const fixed = scaled.toString().padStart(maxDigits, "0");
    return trimZeros(`${wholeOut.toString()}.${fixed}`, minDigits);
  }
  function trimZeros(fixed, minDigits) {
    if (!fixed.includes(".")) {
      return minDigits > 0 ? `${fixed}.${"0".repeat(minDigits)}` : fixed;
    }
    const [whole, frac] = fixed.split(".");
    let trimmed = frac.replace(/0+$/, "");
    if (trimmed.length < minDigits) trimmed = trimmed.padEnd(minDigits, "0");
    return trimmed.length > 0 ? `${whole}.${trimmed}` : whole;
  }
  function clampInt(value, fallback, lo, hi) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(lo, Math.min(hi, Math.floor(n)));
  }
  function formatCompactTokens(value) {
    const n = Math.max(0, Number(value) || 0);
    if (n < 1e3) return String(Math.round(n));
    if (n < 1e6) {
      const s = (n / 1e3).toFixed(1);
      return `${s.endsWith(".0") ? s.slice(0, -2) : s}k`;
    }
    const m = (n / 1e6).toFixed(n < 1e7 ? 2 : 1);
    const trimmed = m.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
    return `${addCommas(trimmed)}M`;
  }
  function addCommas(numStr) {
    const [whole, frac] = String(numStr).split(".");
    const w = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return frac ? `${w}.${frac}` : w;
  }
  function formatInt(value) {
    const n = Math.max(0, Math.floor(Number(value) || 0));
    return n.toLocaleString("en-US");
  }
  function formatBudgetTokens(value) {
    const n = Math.max(0, Number(value) || 0);
    if (n >= 1e6) {
      const m = Math.round(n / 1e6 * 10) / 10;
      return `${m}M`;
    }
    if (n >= 1e5) return `${Math.round(n / 1e3)}k`;
    if (n >= 1e3) {
      const s = (n / 1e3).toFixed(1);
      return `${s.endsWith(".0") ? s.slice(0, -2) : s}k`;
    }
    return String(Math.round(n));
  }
  function parseScaledToken(numStr, unit) {
    const n = Number(String(numStr || "").replace(/,/g, ""));
    if (!Number.isFinite(n) || n < 0) return null;
    const u = String(unit || "").toLowerCase();
    const mult = u === "k" ? 1e3 : u === "m" ? 1e6 : 1;
    return Math.round(n * mult);
  }
  function parseNativeRingUsage(labelText) {
    const s = String(labelText || "");
    let m = s.match(/已用\s*~?([0-9.,]+)\s*([kKmM]?)\s*·\s*剩余\s*~?([0-9.,]+)\s*([kKmM]?)\s*\/\s*~?([0-9.,]+)\s*([kKmM]?)\s*\(/);
    if (!m) {
      m = s.match(/Used\s*~?([0-9.,]+)\s*([kKmM]?)\s*·\s*~?([0-9.,]+)\s*([kKmM]?)\s*left of\s*~?([0-9.,]+)\s*([kKmM]?)\s*\(/i);
    }
    if (!m) return null;
    const used = parseScaledToken(m[1], m[2]);
    const remaining = parseScaledToken(m[3], m[4]);
    const max = parseScaledToken(m[5], m[6]);
    if (used === null || remaining === null || max === null || max <= 0) return null;
    return { used, remaining, max };
  }
  var NANO_PER_YUAN;
  var init_format = __esm({
    "src/usage-center/format.js"() {
      NANO_PER_YUAN = 1000000000n;
    }
  });

  // src/usage-center/quota-pace.js
  function finite(value) {
    if (value === null || value === void 0 || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  function clamp01(value) {
    return Math.min(1, Math.max(0, value));
  }
  function readBillingAnchorDay(storage2) {
    try {
      const src = storage2 !== void 0 ? storage2 : globalThis.localStorage;
      const raw = src?.getItem?.("kimiBillingAnchorDay");
      if (raw === null || raw === void 0 || raw === "") return null;
      const n = Number(raw);
      return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null;
    } catch {
      return null;
    }
  }
  function monthWindowMs(resetMs, now = Date.now(), anchorDay = null) {
    void now;
    const reset = finite(resetMs);
    if (reset === null || reset <= 0) return MONTH_FALLBACK_MS;
    const prev = new Date(reset);
    if (!Number.isFinite(prev.getTime())) return MONTH_FALLBACK_MS;
    const anchorDayOfReset = prev.getDate();
    prev.setDate(1);
    prev.setMonth(prev.getMonth() - 1);
    const lastDay = new Date(prev.getFullYear(), prev.getMonth() + 1, 0).getDate();
    const explicit = Number(anchorDay);
    const targetDay = Number.isInteger(explicit) && explicit >= 1 && explicit <= 31 ? Math.min(explicit, lastDay) : Math.min(anchorDayOfReset, lastDay);
    prev.setDate(targetDay);
    const span = reset - prev.getTime();
    return Number.isFinite(span) && span > 0 ? span : MONTH_FALLBACK_MS;
  }
  function recentBurnRatePerMs(samples, nowMs) {
    const clean = (Array.isArray(samples) ? samples : []).map((s) => ({ t: finite(s?.t), pct: finite(s?.pct) })).filter((s) => s.t !== null && s.pct !== null && s.t >= nowMs - RECENT_SAMPLE_WINDOW_MS && s.t <= nowMs + 6e4 && s.pct >= 0 && s.pct <= 100).sort((a, b) => a.t - b.t);
    if (clean.length < 2) return 0;
    let startIdx = clean.length - 1;
    while (startIdx > 0 && clean[startIdx - 1].pct <= clean[startIdx].pct + 1e-9) {
      startIdx -= 1;
    }
    const first = clean[startIdx];
    const last = clean[clean.length - 1];
    const spanMs = last.t - first.t;
    const deltaPct = last.pct - first.pct;
    if (spanMs < MIN_SAMPLE_SPAN_MS || deltaPct <= 0) return 0;
    return deltaPct / spanMs;
  }
  function computeWindowPace(input = {}) {
    const nowMs = finite(input.now) ?? Date.now();
    const resetMs = finite(input.resetMs);
    const windowMs = finite(input.windowMs);
    const usedRaw = finite(input.usedPct);
    const minRiskUsedPct = finite(input.minRiskUsedPct) ?? 50;
    if (usedRaw === null || resetMs === null || windowMs === null || windowMs <= 0) {
      const clamped = usedRaw === null ? null : Math.min(100, Math.max(0, usedRaw));
      return {
        usedPct: clamped,
        elapsedRatio: null,
        resetInMs: resetMs !== null ? Math.max(0, resetMs - nowMs) : null,
        paceRatio: null,
        paceKnown: false,
        risk: false,
        projectedExhaustMs: null,
        projectedAtResetPct: null,
        remainingPct: clamped !== null ? Math.max(0, 100 - clamped) : null
      };
    }
    const usedPct = Math.min(100, Math.max(0, usedRaw));
    const elapsedRatio = clamp01((nowMs - (resetMs - windowMs)) / windowMs);
    const resetInMs = Math.max(0, resetMs - nowMs);
    const remainingPct = Math.max(0, 100 - usedPct);
    let pctPerMs = recentBurnRatePerMs(input.samples, nowMs);
    if (pctPerMs <= 0 && elapsedRatio >= 0.02 && usedPct > 0) {
      pctPerMs = usedPct / (elapsedRatio * windowMs);
    }
    const paceKnown = pctPerMs > 0;
    const projectedExhaustMs = paceKnown ? remainingPct <= 0 ? nowMs : nowMs + remainingPct / pctPerMs : null;
    const projectedAtResetPct = paceKnown ? Math.min(999, usedPct + pctPerMs * resetInMs) : null;
    const risk = paceKnown && usedPct >= minRiskUsedPct && projectedExhaustMs !== null && projectedExhaustMs < resetMs - 5 * 60 * 1e3;
    return {
      usedPct,
      elapsedRatio,
      resetInMs,
      paceRatio: elapsedRatio > 0 ? usedPct / (elapsedRatio * 100) : null,
      paceKnown,
      risk,
      projectedExhaustMs,
      projectedAtResetPct,
      remainingPct
    };
  }
  var MIN_FIVE_HOUR_MS, MONTH_FALLBACK_MS, RECENT_SAMPLE_WINDOW_MS, MIN_SAMPLE_SPAN_MS;
  var init_quota_pace = __esm({
    "src/usage-center/quota-pace.js"() {
      MIN_FIVE_HOUR_MS = 5 * 60 * 60 * 1e3;
      MONTH_FALLBACK_MS = 30 * 24 * 60 * 60 * 1e3;
      RECENT_SAMPLE_WINDOW_MS = 2 * 60 * 60 * 1e3;
      MIN_SAMPLE_SPAN_MS = 10 * 60 * 1e3;
    }
  });

  // src/usage-center/reminder.js
  function positiveNum(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  function toFiniteNumber(value) {
    if (value === null || value === void 0 || typeof value === "boolean") return null;
    if (typeof value === "string" && value.trim() === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  function finiteNonNegative(value) {
    const n = toFiniteNumber(value);
    return n !== null && n >= 0 ? n : null;
  }
  function computeCompactionBudget({ tokensUsed, maxTokens, loopControl } = {}) {
    const max = positiveNum(maxTokens);
    const usedRaw = toFiniteNumber(tokensUsed);
    if (max === null || usedRaw === null) return null;
    const lc = loopControl && typeof loopControl === "object" ? loopControl : {};
    const rawRatio = toFiniteNumber(lc.compaction_trigger_ratio ?? lc.compactionTriggerRatio);
    const ratio = rawRatio !== null && rawRatio >= 0.5 && rawRatio <= 0.99 ? rawRatio : NATIVE_COMPACT_DEFAULTS.triggerRatio;
    const rawReserved = toFiniteNumber(lc.reserved_context_size ?? lc.reservedContextSize);
    const reserved = rawReserved !== null && rawReserved >= 0 ? Math.floor(rawReserved) : NATIVE_COMPACT_DEFAULTS.reservedTokens;
    const byRatio = Math.ceil(max * ratio);
    const byReserve = reserved > 0 && reserved < max ? max - reserved : max;
    const triggerTokens = Math.min(byRatio, byReserve);
    const used = Math.max(0, usedRaw);
    return {
      used,
      max,
      triggerTokens,
      freeSpace: Math.max(0, triggerTokens - used),
      autoCompactBuffer: Math.max(0, max - triggerTokens)
    };
  }
  function cacheWarmthThresholds(profile) {
    const edgeMs = positiveNum(profile?.edgeStartMs);
    const cliffRaw = Number(profile?.cliffStartMs);
    const hasProfile = edgeMs !== null && Number.isFinite(cliffRaw) && cliffRaw >= edgeMs;
    return {
      hasProfile,
      edgeThreshold: hasProfile ? edgeMs : KIMI_CACHE_WARMTH.edgeStartMs,
      cliffThreshold: hasProfile ? Math.max(edgeMs, cliffRaw) : KIMI_CACHE_WARMTH.cliffStartMs
    };
  }
  function computeCacheWarmth({ modelKind, lastRequestAt, lastCacheHitRatio, now, profile = null } = {}) {
    const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    const { hasProfile, edgeThreshold, cliffThreshold } = cacheWarmthThresholds(profile);
    if (modelKind !== "subscription" && !hasProfile) return { state: "na", idleMs: null, lastCacheHitRatio: null };
    const last = positiveNum(lastRequestAt);
    if (last === null) return { state: "na", idleMs: null, lastCacheHitRatio: null };
    const idleMs = Math.max(0, nowMs - last);
    const state = idleMs < edgeThreshold ? "warm" : idleMs < cliffThreshold ? "edge" : "cool";
    const hit = toFiniteNumber(lastCacheHitRatio);
    return {
      state,
      idleMs,
      lastCacheHitRatio: hit !== null && hit >= 0 && hit <= 1 ? hit : null
    };
  }
  function resolveContextTokens(contextSummary) {
    if (!contextSummary || typeof contextSummary !== "object") return null;
    const candidates = [
      ["measured", contextSummary.measuredTokens, contextSummary.measuredAt, 0],
      ["turn_recorded", contextSummary.turnRecordedTokens, contextSummary.turnRecordedAt, 1],
      ["compaction", contextSummary.compactionTokensAfter, contextSummary.compactionAt, 2],
      ["last_input", contextSummary.lastInputTokens, contextSummary.lastInputAt, 3]
    ].filter(([, tokens2, time2]) => Number.isSafeInteger(tokens2) && tokens2 >= 0 && Number.isFinite(time2) && time2 > 0);
    const positive = candidates.filter(([, tokens2]) => tokens2 > 0);
    if (!positive.length) return null;
    positive.sort((a, b) => b[2] - a[2] || a[3] - b[3]);
    const [source, tokens, time] = positive[0];
    return { tokens, source, time };
  }
  function decideCompactDraftAction(currentDraftText, compactPrompt) {
    const existing = typeof currentDraftText === "string" ? currentDraftText : String(currentDraftText ?? "");
    if (existing.trim().length > 0) return { mode: "clipboard", text: compactPrompt };
    return { mode: "insert", text: compactPrompt };
  }
  function buildCompactPromptZhBase() {
    return "/compact \u4FDD\u7559\u5F53\u524D\u4EFB\u52A1\u76EE\u6807\u3001\u5DF2\u4FEE\u6539\u6587\u4EF6\u4E0E\u9A8C\u8BC1\u7ED3\u8BBA\u3001\u672A\u5B8C\u6210\u7684\u4E0B\u4E00\u6B65";
  }
  function buildCompactPromptEnBase() {
    return "/compact Preserve current goal, modified files, verified results and remaining next steps";
  }
  function buildCompactDraft(input = {}, localeInput) {
    const isObj = input && typeof input === "object";
    const locale = typeof input === "string" ? input : localeInput || input?.locale || "zh";
    const isEn = String(locale || "zh").toLowerCase().startsWith("en");
    const goal = isObj ? String(input.goal || "").slice(0, 80).trim() : "";
    const files = isObj ? (Array.isArray(input.editedFiles) ? input.editedFiles : []).map((f) => String(f || "").slice(0, 160)).filter(Boolean).slice(0, 6) : [];
    const cons = isObj ? (Array.isArray(input.constraints) ? input.constraints : []).map((c) => String(c || "").slice(0, 60)).filter(Boolean).slice(0, 2) : [];
    if (isEn) {
      const parts2 = [
        buildCompactPromptEnBase() + " (concise checkpoint: single-line bullets, 1,500\u20132,500 words max):",
        "Keep only unresolved or unanswered user requests and active next steps; drop requests already answered or superseded by newer facts, and drop already-resolved intermediate errors.",
        "State git workflow state (uncommitted / committed / pushed) and exact verification outcomes; keep exact file paths, commands, error strings and identifiers verbatim; do not restate AGENTS.md or system-reminder content (they reload separately). List only files essential to the next step, not every file read."
      ];
      if (goal) parts2.push(`Current task focus: ${goal}`);
      if (files.length) parts2.push("Key modified files to check: " + files.join(", "));
      if (cons.length) parts2.push("User constraints to keep: " + cons.join(" | "));
      parts2.push("Prioritize: ");
      return parts2.join(" ");
    }
    const parts = [
      buildCompactPromptZhBase() + "\uFF08\u7CBE\u7B80 checkpoint \u683C\u5F0F\uFF1A\u5355\u884C\u77ED bullet\uFF0C\u603B\u957F\u63A7\u5236\u5728 1500\u20132500 \u5B57\u4EE5\u5185\uFF09\uFF1A",
      "1) \u53EA\u4FDD\u7559\u5F53\u524D\u76EE\u6807\u4E2D\u4ECD\u672A\u89E3\u51B3\u6216\u672A\u5B8C\u6210\u7684\u4E0B\u4E00\u6B65\u3001\u672A\u56DE\u7B54\u7684\u7528\u6237\u8BF7\u6C42\u4E0E\u5DF2\u6838\u5B9E\u7684\u9A8C\u8BC1\u7ED3\u8BBA\uFF1B\u5DF2\u56DE\u7B54/\u5DF2\u89E3\u51B3\u7684\u7528\u6237\u8981\u6C42\u3001\u5DF2\u88AB\u65B0\u7ED3\u8BBA\u63A8\u7FFB\u7684\u65E7\u7ED3\u8BBA\u4E0E\u5DF2\u89E3\u51B3\u7684\u4E2D\u95F4\u62A5\u9519\u8BF7\u76F4\u63A5\u7701\u7565\uFF0C\u4E0D\u8981\u91CD\u590D\u5E26\u5165\u3002",
      "2) \u5199\u660E\u4EE3\u7801\u6539\u52A8\u5F53\u524D\u7684 git \u72B6\u6001\uFF08\u672A\u63D0\u4EA4/\u5DF2\u63D0\u4EA4/\u5DF2\u63A8\u9001\uFF09\u4E0E\u771F\u5B9E\u9A8C\u8BC1\u7ED3\u679C\uFF08\u672A\u9A8C\u8BC1\u7684\u660E\u786E\u6807\u672A\u9A8C\u8BC1\uFF09\uFF1B\u6587\u4EF6\u8DEF\u5F84\u3001\u547D\u4EE4\u3001\u62A5\u9519\u5B57\u7B26\u4E32\u4E0E\u6807\u8BC6\u7B26\u4FDD\u6301\u7CBE\u786E\u539F\u6587\u3002",
      "3) \u4E0D\u8981\u590D\u8FF0 AGENTS.md \u6216\u7CFB\u7EDF\u63D0\u9192\u5185\u5BB9\uFF08\u4E0B\u4E00\u8F6E\u4F1A\u81EA\u52A8\u52A0\u8F7D\u6700\u65B0\u7248\u672C\uFF09\uFF1B\u53EA\u4FDD\u7559\u4E0E\u4E0B\u4E00\u6B65\u76F4\u63A5\u76F8\u5173\u7684\u5C11\u91CF\u5173\u952E\u6587\u4EF6\uFF0C\u4E0D\u8981\u7F57\u5217\u6240\u6709\u8BFB\u8FC7\u7684\u6587\u4EF6\u3002"
    ];
    if (goal) parts.push("\u5F53\u524D\u56F4\u7ED5\u4EFB\u52A1\uFF1A" + goal + "\u3002");
    if (files.length) parts.push("\u8FD1\u671F\u4FEE\u6539\u7684\u5173\u952E\u6587\u4EF6\u4F9B\u6838\u5BF9\uFF1A" + files.join("\u3001") + "\u3002");
    if (cons.length) parts.push("\u9700\u7EE7\u7EED\u9075\u5B88\u7684\u7528\u6237\u7EA6\u675F\uFF1A" + cons.join("\uFF1B") + "\u3002");
    parts.push("\u91CD\u70B9\u4FDD\u7559\uFF1A");
    return parts.join(" ");
  }
  function finiteNumber(value) {
    return toFiniteNumber(value);
  }
  function positiveNumber(value) {
    const n = finiteNumber(value);
    return n !== null && n > 0 ? n : null;
  }
  function normalizePolicyMode(value) {
    return value === "steady" || value === "saving" ? value : "balanced";
  }
  function computeCacheWarmthState({
    modelKind,
    lastRequestAt,
    lastCacheHitRatio,
    now,
    profile = null,
    lastTurnPromptAt = 0,
    lastTurnPromptGapMs = null,
    active = false
  } = {}) {
    const base = computeCacheWarmth({ modelKind, lastRequestAt, lastCacheHitRatio, now, profile });
    const hit = base.lastCacheHitRatio;
    if (base.state !== "na" && active === true) {
      const { cliffThreshold } = cacheWarmthThresholds(profile);
      const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
      const promptAt = Number(lastTurnPromptAt);
      const gapMs = Number(lastTurnPromptGapMs);
      const lastReq = Number(lastRequestAt);
      if (promptAt > 0 && lastTurnPromptGapMs !== null && Number.isFinite(gapMs) && gapMs >= cliffThreshold && nowMs - promptAt < cliffThreshold) {
        if (!Number.isFinite(lastReq) || lastReq <= 0 || lastReq < promptAt) return "warming";
        if (hit !== null && hit < WARM_HIT_MIN_RATIO && nowMs - lastReq < cliffThreshold) return "warming";
      }
    }
    if (base.state === "warm" && hit !== null && hit < WARM_HIT_MIN_RATIO) return "broken";
    return base.state;
  }
  function hexRgb(hex) {
    return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  }
  function mixHex(a, b, t2) {
    const pa = hexRgb(a);
    const pb = hexRgb(b);
    const ratio = Math.max(0, Math.min(1, Number.isFinite(t2) ? t2 : 0));
    return "#" + pa.map((v, i) => Math.round(v + (pb[i] - v) * ratio).toString(16).padStart(2, "0")).join("");
  }
  function mixAnchor(a, b, t2) {
    return { light: mixHex(a.light, b.light, t2), dark: mixHex(a.dark, b.dark, t2) };
  }
  function cacheWarmthColorPair({ cacheWarmthState, idleMs, edgeStartMs = 25 * 6e4, cliffStartMs = 30 * 6e4 } = {}) {
    const idle = Number.isFinite(Number(idleMs)) ? Math.max(0, Number(idleMs)) : 0;
    const edgeMs = Number(edgeStartMs) > 0 ? Number(edgeStartMs) : 25 * 6e4;
    const cliffMs = Number(cliffStartMs);
    if (cacheWarmthState === "warming") {
      return { light: WARMTH_ANCHORS.warmStart.light, dark: WARMTH_ANCHORS.warmStart.dark };
    }
    if (cacheWarmthState === "warm") {
      return mixAnchor(WARMTH_ANCHORS.warmStart, WARMTH_ANCHORS.edge, idle / edgeMs);
    }
    if (cacheWarmthState === "edge") {
      const span = cliffMs - edgeMs;
      return mixAnchor(WARMTH_ANCHORS.edge, WARMTH_ANCHORS.cool, span > 0 ? (idle - edgeMs) / span : 1);
    }
    if (cacheWarmthState === "cool") {
      return { light: WARMTH_ANCHORS.cool.light, dark: WARMTH_ANCHORS.cool.dark };
    }
    if (cacheWarmthState === "broken") {
      return { light: WARMTH_ANCHORS.broken.light, dark: WARMTH_ANCHORS.broken.dark };
    }
    return { light: WARMTH_ANCHORS.na.light, dark: WARMTH_ANCHORS.na.dark };
  }
  function compactionStatusColorPair({ compactionCount, actionable = true } = {}) {
    if (!Number.isFinite(compactionCount)) return { light: "#16a34a", dark: "#4ade80" };
    if (compactionCount >= 2) {
      return actionable === false ? { light: "#6b7280", dark: "#9ca3af" } : { light: "#dc2626", dark: "#f87171" };
    }
    if (compactionCount >= 1) return { light: "#ca8a04", dark: "#eab308" };
    return { light: "#16a34a", dark: "#4ade80" };
  }
  function computeP90(values) {
    const list2 = (Array.isArray(values) ? values : []).filter((n) => Number.isSafeInteger(n) && n > 0).sort((a, b) => a - b);
    if (list2.length < 5) return null;
    const idx = Math.min(list2.length - 1, Math.ceil(0.9 * list2.length) - 1);
    return list2[idx];
  }
  function computeLeadTokens({ stepDeltas, max, policy = CONTINUATION_POLICIES.balanced } = {}) {
    const capMax = positiveNumber(max) || 0;
    const clean = Array.isArray(stepDeltas) ? stepDeltas.filter((n) => Number.isSafeInteger(n) && n > 0) : [];
    if (clean.length >= 5 && capMax > 0) {
      const p90 = computeP90(clean);
      const raw = Math.min(Math.max(Math.round(p90 * 2), 16e3), 4e4);
      return Math.min(raw, Math.round(capMax * 0.05));
    }
    const def = Number(policy?.defaultLeadTokens) || 24e3;
    return capMax > 0 ? Math.min(def, Math.round(capMax * 0.06)) : def;
  }
  function computeQuotaHigh5h({ fiveHourPct, pace, now } = {}) {
    const nowMs = finiteNumber(now) ?? Date.now();
    const pct = finiteNumber(fiveHourPct);
    const paceKnown = pace?.paceKnown === true;
    const paceRisk = pace?.risk === true;
    const rawExhaust = pace ? pace.projectedExhaustMs : null;
    const projectedExhaustInMs = typeof rawExhaust === "number" && Number.isFinite(rawExhaust) ? rawExhaust - nowMs : null;
    return pct !== null && pct >= 80 || paceKnown && paceRisk && projectedExhaustInMs !== null && projectedExhaustInMs >= 0 && projectedExhaustInMs <= 27e5 && pct !== null && pct >= 50;
  }
  function monthSpanMsLocal(resetMs) {
    if (!Number.isFinite(resetMs)) return 30 * 864e5;
    return monthWindowMs(resetMs, Date.now(), readBillingAnchorDay());
  }
  function computeMonthQuotaRisk({ monthPct, monthResetMs, now, minElapsedDays = 1, pctCeiling = 105 } = {}) {
    const pct = finiteNumber(monthPct);
    const resetMs = finiteNumber(monthResetMs);
    const nowMs = finiteNumber(now) ?? Date.now();
    if (pct === null || resetMs === null || resetMs <= nowMs) {
      return { monthHigh: false, reason: null, daysLeft: null, avgDailyPct: null, projectedAtResetPct: null };
    }
    const spanMs = monthSpanMsLocal(resetMs);
    const daysLeft = (resetMs - nowMs) / 864e5;
    const elapsedDays = Math.max(0, (nowMs - (resetMs - spanMs)) / 864e5);
    if (elapsedDays < minElapsedDays || pct <= 0) {
      return { monthHigh: false, reason: null, daysLeft, avgDailyPct: pct <= 0 ? 0 : null, projectedAtResetPct: null };
    }
    const avgDailyPct = pct / elapsedDays;
    const projectedAtResetPct = pct + avgDailyPct * daysLeft;
    const monthHigh = projectedAtResetPct > pctCeiling;
    return {
      monthHigh,
      reason: monthHigh ? "projected_over_quota" : null,
      daysLeft,
      avgDailyPct,
      projectedAtResetPct
    };
  }
  function computeInCooldown({ lastCompactionAt, used, triggerTokens, now } = {}) {
    const compAt = positiveNumber(lastCompactionAt);
    const nowMs = finiteNumber(now) ?? Date.now();
    const u = finiteNumber(used);
    const trig = positiveNumber(triggerTokens);
    if (compAt === null || u === null || u < 0 || trig === null) return false;
    const elapsed = nowMs - compAt;
    return elapsed >= 0 && elapsed < 18e5 && u < 0.45 * trig;
  }
  function matchQuotaRowExact(rows, modelAlias) {
    const list2 = Array.isArray(rows) ? rows.filter((r) => r && typeof r === "object") : [];
    const provider = String(modelAlias || "").split("/")[0].trim().toLowerCase();
    if (!list2.length || !provider) return null;
    const norm = (row) => {
      const idLow = String(row.id || "").trim().toLowerCase();
      return {
        idLow,
        strippedId: idLow.replace(/^provider:/, ""),
        provId: String(row.providerId || "").trim().toLowerCase(),
        labelLow: String(row.label || "").trim().toLowerCase()
      };
    };
    if (provider === "kimi-code" || provider === "managed:kimi-code") {
      const main = list2.find((r) => norm(r).idLow === "kimi-current");
      if (main) return main;
    }
    for (const row of list2) {
      const n = norm(row);
      if (n.provId && n.provId === provider) return row;
      if (n.strippedId && n.strippedId === provider) {
        if (n.strippedId === "kimi-current" && provider !== "kimi-code" && provider !== "managed:kimi-code") continue;
        return row;
      }
    }
    for (const row of list2) {
      const lbl = norm(row).labelLow;
      if (!lbl) continue;
      if (lbl === provider) return row;
      if (lbl.length >= 3 && provider.startsWith(lbl)) {
        const nextCh = provider[lbl.length];
        if (nextCh !== void 0 && !/[a-z0-9]/.test(nextCh)) return row;
      }
    }
    return null;
  }
  function computeTaskBoundaryScore({ agentBusy, lastEndedAt, lastRequestAt, now, verificationSignal } = {}) {
    if (agentBusy === true) return 0;
    const nowMs = finiteNumber(now) ?? Date.now();
    const ended = finiteNumber(lastEndedAt) || 0;
    const lastReq = finiteNumber(lastRequestAt) || 0;
    let score = 0;
    if (ended > 0) score += 1;
    if (verificationSignal === true) score += 2;
    const lastActive = Math.max(ended, lastReq);
    if (lastActive > 0 && nowMs - lastActive >= 25 * MIN_MS) score += 1;
    return score;
  }
  function computeCacheProfileForModel({ modelKind, modelAlias, cacheProfiles } = {}) {
    if (modelKind === "subscription") {
      return {
        edgeStartMs: KIMI_CACHE_WARMTH.edgeStartMs,
        cliffStartMs: KIMI_CACHE_WARMTH.cliffStartMs,
        source: "subscription"
      };
    }
    const alias = String(modelAlias || "");
    const saved = cacheProfiles && typeof cacheProfiles === "object" && alias ? cacheProfiles[alias] : null;
    const edgeMs = saved ? positiveNum(saved.edgeStartMs) : null;
    const cliffRaw = Number(saved?.cliffStartMs);
    if (edgeMs !== null && Number.isFinite(cliffRaw) && cliffRaw >= edgeMs) {
      return {
        edgeStartMs: edgeMs,
        cliffStartMs: cliffRaw,
        source: "measured",
        measuredAt: Number.isFinite(Number(saved.measuredAt)) ? Number(saved.measuredAt) : null
      };
    }
    const lower = alias.toLowerCase();
    if (lower.startsWith("deepseek/") || modelKind === "priced" && lower.includes("/deepseek")) {
      return { edgeStartMs: 30 * MIN_MS, cliffStartMs: 60 * MIN_MS, source: "deepseek-default" };
    }
    return null;
  }
  function makeResult(primary, secondary, reasonCodes, metrics3) {
    const p = ACTION_SET.has(primary) ? primary : "none";
    const s = secondary === null || ACTION_SET.has(secondary) ? secondary : null;
    return { action: p, primary: p, secondary: s, reasonCodes: Array.isArray(reasonCodes) ? reasonCodes : [], metrics: metrics3 };
  }
  function decideContinuation(rawInput = {}, now = Date.now(), policy = CONTINUATION_POLICIES.balanced) {
    const nowMs = finiteNumber(now) ?? Date.now();
    const pol = policy && typeof policy === "object" ? policy : CONTINUATION_POLICIES.balanced;
    const ctx = rawInput.contextSummary && typeof rawInput.contextSummary === "object" ? rawInput.contextSummary : {};
    const compAtRaw = finiteNumber(ctx.compactionAt);
    const lastCompactionAt = compAtRaw !== null && compAtRaw > 0 ? compAtRaw : null;
    const candidates = [];
    const nc = rawInput.nativeContext;
    const nativeUsed = finiteNonNegative(nc?.tokens?.used);
    if (nativeUsed !== null) {
      candidates.push({ used: nativeUsed, time: finiteNumber(rawInput.nativeSampleAt) });
    }
    const lr = rawInput.liveRingUsage;
    const ringUsed = finiteNonNegative(lr?.used);
    if (ringUsed !== null) {
      candidates.push({ used: ringUsed, time: finiteNumber(rawInput.ringSampleAt) });
    }
    const inputTokensUsed = finiteNonNegative(rawInput.tokensUsed);
    if (inputTokensUsed !== null) {
      candidates.push({ used: inputTokensUsed, time: finiteNumber(rawInput.tokensSampleAt) });
    }
    const resolved = resolveContextTokens(ctx);
    if (resolved) candidates.push({ used: resolved.tokens, time: finiteNumber(resolved.time) });
    let used = null;
    let tokenSampleAt = null;
    for (const c of candidates) {
      if (lastCompactionAt === null) {
        used = c.used;
        tokenSampleAt = c.time;
        break;
      }
      if (c.time !== null && c.time >= lastCompactionAt) {
        used = c.used;
        tokenSampleAt = c.time;
        break;
      }
    }
    if (used === null && lastCompactionAt !== null) {
      const after = Number(ctx.compactionTokensAfter);
      if (Number.isSafeInteger(after) && after >= 0 && after > 0) {
        used = after;
        tokenSampleAt = lastCompactionAt;
      }
    }
    const maxCandidates = [
      positiveNumber(nc?.tokens?.max),
      positiveNumber(rawInput.maxTokens),
      positiveNumber(rawInput.maxContextSize),
      lr ? positiveNumber(lr.max) : null
    ];
    const max = maxCandidates.find((v) => typeof v === "number" && Number.isFinite(v) && v > 0) || null;
    const budget = max !== null && used !== null ? computeCompactionBudget({ tokensUsed: used, maxTokens: max, loopControl: rawInput.loopControl || null }) : null;
    const freeSpace = budget ? budget.freeSpace : null;
    const leadTokens = budget ? computeLeadTokens({ stepDeltas: ctx.turnInputDeltasAll, max, policy: pol }) : null;
    const nearTrigger = Boolean(budget && freeSpace <= leadTokens);
    const triggerTokens = budget?.triggerTokens ?? null;
    const inCooldown = computeInCooldown({ lastCompactionAt, used, triggerTokens, now: nowMs });
    const modelKind = rawInput.modelKind || "subscription";
    const lastEndedAt = rawInput.lastEndedAt ?? rawInput.sessionMain?.lastEndedAt ?? null;
    const lastTurnPromptAt = finiteNumber(ctx.lastTurnPromptAt) || 0;
    const busyStates = ["thinking", "executing", "subagent"];
    const agentBusy = rawInput.agentBusy === true || busyStates.includes(rawInput.agentBusy) || busyStates.includes(rawInput.agentStatus) || lastTurnPromptAt > 0 && lastTurnPromptAt > (finiteNumber(lastEndedAt) || 0);
    const cacheWarmthState = computeCacheWarmthState({
      modelKind,
      lastRequestAt: rawInput.lastRequestAt ?? ctx.lastRequestAt ?? null,
      lastCacheHitRatio: rawInput.lastCacheHitRatio ?? ctx.lastCacheHitRatio ?? null,
      now: nowMs,
      profile: modelKind !== "subscription" ? rawInput.cacheProfile || null : null,
      lastTurnPromptAt,
      lastTurnPromptGapMs: ctx.lastTurnPromptGapMs ?? null,
      active: agentBusy
    });
    const fiveHourPct = finiteNumber(rawInput.fiveHourPct);
    const quotaHigh5h = computeQuotaHigh5h({ fiveHourPct, pace: rawInput.pace || null, now: nowMs });
    const monthPct = finiteNumber(rawInput.monthPct);
    const lastRequestAtRaw = rawInput.lastRequestAt ?? ctx.lastRequestAt ?? null;
    const lastRequestAt = positiveNumber(lastRequestAtRaw);
    const monthRisk = modelKind === "subscription" ? computeMonthQuotaRisk({ monthPct, monthResetMs: rawInput.monthResetMs, now: nowMs }) : { monthHigh: false, projectedAtResetPct: null };
    const compactionBusy = rawInput.compactionPhase === "compacting" || rawInput.compactionPhase === "queued" || rawInput.pendingCompactInstructionQueued === true;
    const taskBoundaryScore = computeTaskBoundaryScore({
      agentBusy,
      lastEndedAt,
      lastRequestAt: ctx.lastRequestAt ?? rawInput.lastRequestAt ?? null,
      now: nowMs,
      verificationSignal: rawInput.verificationSignal === true
    });
    const rawCompactionCount = finiteNumber(ctx.compactionCount);
    const compactionCount = rawCompactionCount !== null && Number.isSafeInteger(rawCompactionCount) && rawCompactionCount >= 0 ? rawCompactionCount : 0;
    const contextPercent = max && used !== null ? Math.min(100, Math.round(Math.max(0, used) / max * 1e3) / 10) : null;
    const lastActiveMs = Math.max(finiteNumber(lastEndedAt) || 0, finiteNumber(ctx.lastRequestAt ?? rawInput.lastRequestAt) || 0);
    const metrics3 = {
      contextTokens: used,
      tokenSampleAt,
      contextWindow: max,
      contextPercent,
      triggerTokens,
      freeSpace,
      autoCompactBuffer: budget?.autoCompactBuffer ?? null,
      leadTokens,
      nearTrigger,
      compactionCount,
      inCooldown,
      quotaHigh5h,
      cacheWarmthState,
      compactionBusy,
      fiveHourPct,
      monthPct,
      monthHigh: monthRisk.monthHigh,
      projectedMonthPct: monthRisk.projectedAtResetPct,
      lastRequestAt,
      taskBoundaryScore,
      verificationSignal: rawInput.verificationSignal === true,
      idleMs: lastActiveMs > 0 ? Math.max(0, nowMs - lastActiveMs) : null,
      unprofiledModel: modelKind !== "subscription" && !rawInput.cacheProfile
    };
    const bMinRatio = finiteNumber(pol.boundaryMinRatio) ?? 0.35;
    const bScoreThresh = Number.isFinite(pol.boundaryScoreThreshold) ? pol.boundaryScoreThreshold : 2;
    const cCountThresh = Number.isFinite(pol.compactionCountThreshold) ? pol.compactionCountThreshold : 2;
    if (compactionBusy || used === null || !budget || max === null) {
      return makeResult("none", null, ["suppressed"], metrics3);
    }
    if (modelKind === "subscription" && (quotaHigh5h || monthRisk.monthHigh) && !nearTrigger) {
      const sec = taskBoundaryScore >= bScoreThresh && used >= bMinRatio * max ? "handoff_new" : "quota_only";
      const reason = !quotaHigh5h && monthRisk.monthHigh ? "month_high_prep_handoff" : "quota_high_prep_handoff";
      return makeResult("prepare_handoff", sec, [reason], metrics3);
    }
    if (modelKind === "subscription" && (quotaHigh5h || monthRisk.monthHigh) && nearTrigger) {
      const reason = !quotaHigh5h && monthRisk.monthHigh ? "month_high_near_trigger_prep_handoff" : "quota_high_near_trigger_prep_handoff";
      return makeResult("prepare_handoff", "handoff_new", [reason], metrics3);
    }
    if (inCooldown) {
      return makeResult("none", null, ["suppressed"], metrics3);
    }
    if (compactionCount >= cCountThresh && nearTrigger) {
      return makeResult("handoff_new", "compact_focused", ["multi_compaction_handoff"], metrics3);
    }
    const edgeLongIdle = cacheWarmthState === "edge" && lastRequestAt !== null && nowMs - lastRequestAt >= 30 * MIN_MS;
    if (!agentBusy && used >= COLD_HANDOFF_MIN_TOKENS && (cacheWarmthState === "cool" || cacheWarmthState === "broken" || edgeLongIdle)) {
      return makeResult("handoff_new", "compact_focused", ["cold_cache_context_handoff"], metrics3);
    }
    if (!agentBusy && compactionCount >= cCountThresh && used >= bMinRatio * max) {
      return makeResult("handoff_new", "compact_focused", ["multi_compaction_carry_handoff"], metrics3);
    }
    if (cacheWarmthState !== "warm" && cacheWarmthState !== "na" && cacheWarmthState !== "warming" && taskBoundaryScore >= bScoreThresh && used >= bMinRatio * max) {
      return makeResult("handoff_new", "none", ["task_boundary_handoff"], metrics3);
    }
    if (nearTrigger && cacheWarmthState === "warm") {
      return makeResult("compact_focused", "handoff_new", ["warm_cache_compact"], metrics3);
    }
    if (nearTrigger && cacheWarmthState !== "warm" && cacheWarmthState !== "warming" && compactionCount === 0) {
      return makeResult("compact_focused", "handoff_new", ["first_cold_compact_cost_note"], metrics3);
    }
    if (nearTrigger && cacheWarmthState !== "warm" && cacheWarmthState !== "warming" && compactionCount >= 1) {
      const preferCompact = pol.p5cPreferCompactWhenCool === true;
      return makeResult(
        preferCompact ? "compact_focused" : "handoff_new",
        preferCompact ? "handoff_new" : "compact_focused",
        ["second_cold_branch"],
        metrics3
      );
    }
    return makeResult("none", null, ["not_near_trigger"], metrics3);
  }
  var NATIVE_COMPACT_DEFAULTS, KIMI_CACHE_WARMTH, COLD_HANDOFF_MIN_TOKENS, CONTINUATION_POLICIES, ACTION_SET, MIN_MS, WARM_HIT_MIN_RATIO, WARMTH_ANCHORS;
  var init_reminder = __esm({
    "src/usage-center/reminder.js"() {
      init_quota_pace();
      NATIVE_COMPACT_DEFAULTS = Object.freeze({
        triggerRatio: 0.85,
        reservedTokens: 5e4
      });
      KIMI_CACHE_WARMTH = Object.freeze({
        edgeStartMs: 25 * 60 * 1e3,
        cliffStartMs: 30 * 60 * 1e3
      });
      COLD_HANDOFF_MIN_TOKENS = 13e4;
      CONTINUATION_POLICIES = Object.freeze({
        steady: Object.freeze({
          compactionCountThreshold: 3,
          boundaryMinRatio: 0.6,
          boundaryScoreThreshold: 3,
          defaultLeadTokens: 18e3,
          p5cPreferCompactWhenCool: true
        }),
        balanced: Object.freeze({
          compactionCountThreshold: 2,
          boundaryMinRatio: 0.45,
          boundaryScoreThreshold: 3,
          defaultLeadTokens: 24e3,
          p5cPreferCompactWhenCool: false
        }),
        saving: Object.freeze({
          compactionCountThreshold: 1,
          boundaryMinRatio: 0.35,
          boundaryScoreThreshold: 3,
          defaultLeadTokens: 32e3,
          p5cPreferCompactWhenCool: false
        })
      });
      ACTION_SET = /* @__PURE__ */ new Set(["none", "quota_only", "prepare_handoff", "compact_focused", "handoff_new"]);
      MIN_MS = 6e4;
      WARM_HIT_MIN_RATIO = 0.5;
      WARMTH_ANCHORS = Object.freeze({
        warmStart: Object.freeze({ light: "#ea580c", dark: "#f97316" }),
        edge: Object.freeze({ light: "#ca8a04", dark: "#eab308" }),
        cool: Object.freeze({ light: "#0284c7", dark: "#38bdf8" }),
        broken: Object.freeze({ light: "#dc2626", dark: "#f87171" }),
        na: Object.freeze({ light: "#6b7280", dark: "#9ca3af" })
      });
    }
  });

  // src/usage-center/pricing.js
  function minuteOf(value) {
    const match = /^(\d{2}):(\d{2})$/.exec(String(value || ""));
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    return hour >= 0 && hour < 24 && minute >= 0 && minute < 60 ? hour * 60 + minute : null;
  }
  function createFormatter(timeZone) {
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    });
  }
  function compilePeakLookup(bands, timeZone = "Asia/Shanghai") {
    const table = new Uint8Array(7 * MINUTES_PER_DAY);
    for (const band of Array.isArray(bands) ? bands : []) {
      const start2 = minuteOf(band?.start);
      const end = minuteOf(band?.end);
      if (start2 === null || end === null || start2 === end) continue;
      const days = Array.isArray(band?.days) ? band.days : [0, 1, 2, 3, 4, 5, 6];
      for (const rawDay of days) {
        const day = Number(rawDay);
        if (!Number.isInteger(day) || day < 0 || day > 6) continue;
        const length = end > start2 ? end - start2 : MINUTES_PER_DAY - start2 + end;
        for (let offset = 0; offset < length; offset += 1) {
          const absolute = (day * MINUTES_PER_DAY + start2 + offset) % table.length;
          table[absolute] = 1;
        }
      }
    }
    const formatter = createFormatter(timeZone);
    const cache = /* @__PURE__ */ new Map();
    return {
      table,
      isPeak(tsMs) {
        if (typeof tsMs !== "number" || !Number.isFinite(tsMs)) return false;
        const minuteKey = Math.floor(tsMs / 6e4);
        const cached = cache.get(minuteKey);
        if (cached !== void 0) return cached;
        const parts = formatter.formatToParts(new Date(tsMs));
        let weekday = "";
        let hour = 0;
        let minute = 0;
        for (const part of parts) {
          if (part.type === "weekday") weekday = part.value;
          else if (part.type === "hour") hour = Number(part.value);
          else if (part.type === "minute") minute = Number(part.value);
        }
        const day = getOwnKey(DAY_INDEX, weekday);
        const result = day === void 0 ? false : table[day * MINUTES_PER_DAY + hour * 60 + minute] === 1;
        if (cache.size >= PEAK_CACHE_LIMIT) cache.clear();
        cache.set(minuteKey, result);
        return result;
      }
    };
  }
  function isPeakShanghai(tsMs) {
    return shanghaiPeak.isPeak(tsMs);
  }
  function positiveInteger(value) {
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
  }
  function normalizeModelMaps(input = {}) {
    const source = input && typeof input === "object" ? input : {};
    const modelMap = {};
    const providerMap = {};
    const addProvider = (key, entry) => {
      if (typeof key !== "string" || !key || !entry || typeof entry !== "object" || getOwnKey(providerMap, key)) return;
      setOwnKey(providerMap, key, {
        type: typeof entry.type === "string" ? entry.type : "",
        base_url: typeof entry.base_url === "string" ? entry.base_url : ""
      });
    };
    const addModel2 = (key, entry) => {
      if (typeof key !== "string" || !key || !entry || typeof entry !== "object" || getOwnKey(modelMap, key)) return;
      const normalized = {
        provider: typeof entry.provider === "string" ? entry.provider : "",
        model: typeof entry.model === "string" ? entry.model : ""
      };
      const maxContextSize = positiveInteger(entry.maxContextSize ?? entry.max_context_size);
      if (maxContextSize !== null) normalized.maxContextSize = maxContextSize;
      const rawLabel = entry.displayName || entry.display_name || entry.name;
      const label = typeof rawLabel === "string" ? rawLabel.trim() : "";
      if (label) normalized.label = label;
      setOwnKey(modelMap, key, normalized);
    };
    for (const [key, entry] of Object.entries(source.providers || {})) addProvider(key, entry);
    for (const entry of Array.isArray(source.providersList) ? source.providersList : []) addProvider(entry?.id, entry);
    for (const [key, entry] of Object.entries(source.models || {})) addModel2(key, entry);
    for (const entry of Array.isArray(source.modelsList) ? source.modelsList : []) {
      addModel2(typeof entry?.alias === "string" && entry.alias ? entry.alias : entry?.model, entry);
    }
    return { modelMap, providerMap };
  }
  function compileRates(priceBook) {
    const byModel = /* @__PURE__ */ new Map();
    for (const rule of Array.isArray(priceBook?.rules) ? priceBook.rules : []) {
      const compiled = {
        rule,
        offPeak: compileRate(rule?.rates?.offPeak),
        peak: compileRate(rule?.rates?.peak)
      };
      for (const model of Array.isArray(rule?.models) ? rule.models : []) {
        if (typeof model === "string" && !byModel.has(model)) byModel.set(model, compiled);
      }
    }
    return byModel;
  }
  function compileRate(rate) {
    return Object.freeze([
      Math.round(Number(rate?.uncachedInput || 0) * 1e3),
      Math.round(Number(rate?.cacheRead || 0) * 1e3),
      Math.round(Number(rate?.output || 0) * 1e3)
    ]);
  }
  function validBuckets(buckets) {
    return Array.isArray(buckets) && buckets.length === 4 && buckets.every((value) => Number.isSafeInteger(value) && value >= 0);
  }
  function multiply(tokens, rate) {
    if (tokens !== 0 && rate > Math.floor(Number.MAX_SAFE_INTEGER / tokens)) {
      return Number(BigInt(tokens) * BigInt(rate));
    }
    return tokens * rate;
  }
  function groupModelsForDisplay(rows, options = {}) {
    const labelOf = typeof options.labelOf === "function" ? options.labelOf : (m) => String(m);
    const modelIdOf = typeof options.modelIdOf === "function" ? options.modelIdOf : (m) => String(m);
    const kindOf = typeof options.kindOf === "function" ? options.kindOf : (_m, row) => row?.kind || "unpriced";
    const groups = /* @__PURE__ */ new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row || typeof row.model !== "string") continue;
      const baseId = modelIdOf(row.model) || row.model;
      let g = groups.get(baseId);
      if (!g) {
        g = { key: baseId, label: labelOf(row.model), kinds: /* @__PURE__ */ new Set(), b: [0, 0, 0, 0], costNano: 0, aliases: [] };
        groups.set(baseId, g);
      }
      const kind = kindOf(row.model, row);
      g.kinds.add(kind);
      for (let i = 0; i < 4; i += 1) g.b[i] += Number(row.b?.[i]) || 0;
      g.costNano += Number(row.costNano) || 0;
      if (!g.aliases.includes(row.model)) g.aliases.push(row.model);
    }
    const list2 = [...groups.values()].map((g) => {
      const b = g.b;
      const totalTokens = b[0] + b[1] + b[2] + b[3];
      const input = b[0] + b[1] + b[2];
      const kind = g.kinds.size === 1 ? [...g.kinds][0] : "mixed";
      return {
        key: g.key,
        label: g.label || g.key,
        model: g.aliases[0] || g.key,
        kind,
        b,
        totalTokens,
        effectiveTokens: b[0] + b[2] + b[3],
        costNano: g.costNano,
        hitPercent: input > 0 ? b[1] / input * 100 : null,
        sharePercent: 0,
        aliases: g.aliases
      };
    }).sort((a, b) => b.totalTokens - a.totalTokens || a.label.localeCompare(b.label));
    const grandTotal = list2.reduce((sum, g) => sum + g.totalTokens, 0);
    for (const g of list2) g.sharePercent = grandTotal > 0 ? g.totalTokens / grandTotal * 100 : 0;
    return list2;
  }
  function createPriceClassifier({ modelMap = {}, providerMap = {}, priceBook = API_PRICE_BOOK } = {}) {
    const rulesByModel = compileRates(priceBook);
    const isPeak = priceBook === API_PRICE_BOOK ? isPeakShanghai : compilePeakLookup(priceBook?.bands || [], priceBook?.timeZone || "Asia/Shanghai").isPeak;
    function classifyModel(modelAlias) {
      const alias = typeof modelAlias === "string" ? modelAlias : String(modelAlias || "");
      const entry = getOwnKey(modelMap, alias);
      let providerKey = "";
      let modelName = alias;
      if (entry) {
        providerKey = entry.provider;
        modelName = entry.model;
      } else {
        const slash = alias.indexOf("/");
        if (slash >= 0) {
          providerKey = alias.slice(0, slash);
          modelName = alias.slice(slash + 1);
        }
      }
      const provider = getOwnKey(providerMap, providerKey);
      const type = typeof provider?.type === "string" ? provider.type : "";
      const host = hostOf(provider?.base_url);
      const base = { modelName, providerKey, host };
      if (type === "kimi" || host === "api.kimi.com" || host === "api.kimi.ai" || providerKey === "managed:kimi-code") {
        return { kind: "subscription", ...base };
      }
      const deepseekHost = host === "api.deepseek.com" || !provider && !host && providerKey.toLowerCase() === "deepseek";
      const compiled = deepseekHost ? rulesByModel.get(modelName) : null;
      if (compiled) return { kind: "priced-model", rule: compiled.rule, ...base };
      return { kind: "unpriced", ...base };
    }
    function classifyUsage(modelAlias, buckets, timeMs) {
      const model = classifyModel(modelAlias);
      if (model.kind === "subscription") return { kind: "subscription", costNano: 0, pricedTokens: 0 };
      if (!validBuckets(buckets)) return { kind: "unreadable", costNano: 0, pricedTokens: 0 };
      if (model.kind !== "priced-model" || buckets[2] > 0) {
        return { kind: "unpriced", costNano: 0, pricedTokens: 0 };
      }
      const compiled = rulesByModel.get(model.modelName);
      const peak = isPeak(timeMs);
      const rates = peak ? compiled.peak : compiled.offPeak;
      const inputOther = multiply(buckets[0], rates[0]);
      const cacheRead = multiply(buckets[1], rates[1]);
      const output = multiply(buckets[3], rates[2]);
      let costNano;
      if (inputOther > Number.MAX_SAFE_INTEGER - cacheRead || inputOther + cacheRead > Number.MAX_SAFE_INTEGER - output) {
        costNano = Number(BigInt(buckets[0]) * BigInt(rates[0]) + BigInt(buckets[1]) * BigInt(rates[1]) + BigInt(buckets[3]) * BigInt(rates[2]));
      } else {
        costNano = inputOther + cacheRead + output;
      }
      return {
        kind: "priced",
        costNano,
        pricedTokens: buckets[0] + buckets[1] + buckets[2] + buckets[3],
        bucketCostNano: { inputOther, cacheRead, cacheWrite: 0, output },
        isPeak: peak,
        cacheSavedNano: multiply(buckets[1], Math.max(0, rates[0] - rates[1])),
        modelKey: modelAlias
      };
    }
    return {
      classifyUsage,
      classifyModel,
      modelKindOf(modelAlias) {
        const kind = classifyModel(modelAlias).kind;
        return kind === "subscription" ? "subscription" : kind === "priced-model" ? "priced" : "unpriced";
      },
      displayLabelOf(modelAlias) {
        const alias = String(modelAlias || "");
        const entry = getOwnKey(modelMap, alias);
        if (entry?.label) return entry.label;
        const rawModel = entry?.model || alias.split("/").pop() || alias;
        return rawModel.split("-").filter(Boolean).map((seg) => {
          if (seg.toLowerCase() === "deepseek") return "DeepSeek";
          if (/^\d+[a-z]*$/.test(seg)) return seg;
          return seg.charAt(0).toUpperCase() + seg.slice(1);
        }).join(" ");
      },
      baseModelIdOf(modelAlias) {
        const alias = String(modelAlias || "");
        return getOwnKey(modelMap, alias)?.model || alias;
      },
      findAliasByModelLabel(label) {
        const text = typeof label === "string" ? label.trim() : "";
        if (!text) return "";
        for (const [alias, entry] of Object.entries(modelMap)) {
          if (alias === text || entry.model === text || entry.label === text) return alias;
        }
        const lower = text.toLowerCase();
        for (const [alias, entry] of Object.entries(modelMap)) {
          if (entry.label && entry.label.toLowerCase() === lower || entry.model && entry.model.toLowerCase() === lower) return alias;
        }
        return "";
      },
      maxContextSizeOf(modelAlias) {
        return positiveInteger(getOwnKey(modelMap, modelAlias)?.maxContextSize);
      }
    };
  }
  var API_PRICE_BOOK, DAY_INDEX, MINUTES_PER_DAY, PEAK_CACHE_LIMIT, shanghaiPeak;
  var init_pricing = __esm({
    "src/usage-center/pricing.js"() {
      init_contracts();
      init_metrics();
      init_providers();
      API_PRICE_BOOK = Object.freeze({
        version: PRICE_BOOK_VERSION,
        effectiveDate: "2026-12-24",
        sourceUrls: ["https://api-docs.deepseek.com/zh-cn/quick_start/pricing/"],
        bands: [
          { days: [1, 2, 3, 4, 5], start: "09:00", end: "12:00" },
          { days: [1, 2, 3, 4, 5], start: "14:00", end: "18:00" }
        ],
        timeZone: "Asia/Shanghai",
        rules: [
          {
            id: "deepseek-flash",
            models: ["deepseek-flash", "deepseek-v4-flash", "deepseek-v4-flash-vision-exp"],
            rates: {
              offPeak: { uncachedInput: 1, cacheRead: 0.02, output: 4 },
              peak: { uncachedInput: 2, cacheRead: 0.04, output: 8 }
            }
          },
          {
            id: "deepseek-v4-pro",
            models: ["deepseek-v4-pro"],
            rates: {
              offPeak: { uncachedInput: 4.5, cacheRead: 0.15, output: 13.5 },
              peak: { uncachedInput: 9, cacheRead: 0.3, output: 27 }
            }
          }
        ]
      });
      DAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      MINUTES_PER_DAY = 1440;
      PEAK_CACHE_LIMIT = 1024;
      shanghaiPeak = compilePeakLookup(API_PRICE_BOOK.bands, API_PRICE_BOOK.timeZone);
    }
  });

  // src/usage-center/page-styles.js
  var page_styles_exports = {};
  __export(page_styles_exports, {
    PAGE_STYLES: () => PAGE_STYLES,
    ensurePageStyles: () => ensurePageStyles
  });
  function ensurePageStyles(doc = globalThis.document) {
    if (!doc?.createElement) return null;
    const existing = doc.querySelector('style[data-kcm-uc-page="1"]');
    if (existing) return existing;
    const style = doc.createElement("style");
    style.setAttribute("data-kcm-uc-page", "1");
    style.textContent = PAGE_STYLES;
    (doc.head || doc.documentElement || doc.body).appendChild(style);
    return style;
  }
  var PAGE_STYLES;
  var init_page_styles = __esm({
    "src/usage-center/page-styles.js"() {
      PAGE_STYLES = `
.kcm-uc-root,
.kcm-uc-modal-backdrop {
  --uc-bg: var(--color-bg, #141415);
  --uc-surface: var(--color-surface, #1f1f1f);
  --uc-elevated: var(--color-surface-raised, #292929);
  --uc-text: var(--color-text, rgba(255, 255, 255, 0.92));
  --uc-muted: var(--color-text-muted, rgba(255, 255, 255, 0.6));
  --uc-line: light-dark(rgba(0,0,0,0.1), rgba(255,255,255,0.11));
  --uc-accent: var(--color-accent, #1a88ff);
  --uc-accent-soft: var(--color-accent-soft, rgba(26, 136, 255, 0.12));
  --uc-link: var(--color-link, #47a0ff);
  --uc-warn: var(--color-warning, #d29922);
  --uc-warn-soft: var(--color-warning-soft, rgba(210, 153, 34, 0.15));
  --uc-danger: var(--color-danger, #dc2626);
  --uc-danger-soft: var(--color-danger-soft, rgba(220, 38, 38, 0.14));
  --uc-ok: var(--color-success, #3fb68b);
}
.kcm-uc-root {
  height: 100%;
  overflow-y: auto;
  background: var(--uc-bg);
  color: var(--uc-text);
  font-family: var(--font-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif);
  font-size: var(--text-sm, 13px);
  line-height: var(--leading-normal, 1.5);
  box-sizing: border-box;
  color-scheme: light dark;
}
.kcm-uc-root * { box-sizing: border-box; }
.kcm-uc-inner {
  max-width: 1360px;
  margin: 0 auto;
  padding: 20px 28px 56px;
}
.kcm-uc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 18px;
  padding-bottom: 14px;
  border-bottom: 0.5px solid var(--uc-line);
}
.kcm-uc-header-left { display: flex; align-items: center; min-width: 0; flex: 1 1 auto; }
.kcm-uc-title { margin: 0; font-size: var(--text-lg, 18px); font-weight: 600; letter-spacing: -0.01em; line-height: var(--leading-tight, 1.25); color: var(--uc-text); }
.kcm-uc-subtitle { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-top: 4px; }
.kcm-uc-header-right { display: flex; align-items: center; gap: 8px; flex: 0 1 auto; min-width: 0; max-width: 100%; flex-wrap: wrap; }
.kcm-uc-header, .kcm-uc-header-right, .kcm-uc-header-right * { -webkit-app-region: no-drag; }
.kcm-uc-btn .kcm-uc-icon-refresh { display: block; margin: 0; }
.kcm-uc-btn-plain .kcm-uc-icon-refresh { display: block; margin: 0; }

.kcm-uc-control-bar {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
  padding: 10px 0;
  margin: 0 0 6px;
  background: var(--uc-bg);
  border-bottom: 0.5px solid var(--uc-line);
  -webkit-app-region: no-drag;
}
.kcm-uc-control-bar * { -webkit-app-region: no-drag; }
.kcm-uc-control-bar .kcm-uc-range-title { font-size: var(--text-base, 14px); margin-right: 4px; }
.kcm-uc-control-bar .kcm-uc-trend-total { font-size: var(--text-xs, 12px); font-weight: 500; color: var(--uc-muted); }
.kcm-uc-control-right { margin-left: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.kcm-uc-layout-editbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin: 8px 0 12px;
  padding: 8px 12px;
  border: 0.5px dashed var(--uc-accent);
  border-radius: var(--radius-md, 8px);
  background: var(--uc-accent-soft);
  color: var(--uc-text);
  font-size: var(--text-xs, 12px);
}
.kcm-uc-layout-editbar[hidden] { display: none; }
.kcm-uc-hidden-tray {
  margin: 0 0 14px;
  padding: 10px 12px;
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-md, 8px);
  background: var(--uc-surface);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.kcm-uc-hidden-tray[hidden] { display: none; }
.kcm-uc-hidden-title { font-size: var(--text-xs, 12px); font-weight: 600; color: var(--uc-text); }
.kcm-uc-hidden-empty { font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-hidden-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 6px 2px 10px;
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-full, 999px);
  font-size: var(--text-xs, 12px);
}

.kcm-uc-modules {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 16px;
  align-items: stretch;
}
.kcm-uc-module {
  position: relative;
  grid-column: span var(--kcm-span, 12);
  min-width: 0;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-lg, 12px);
  scroll-margin-top: 60px;
}
.kcm-uc-module[hidden], .kcm-uc-module-parking[hidden] { display: none; }
.kcm-uc-module-parking { display: none; }
.kcm-uc-module-content {
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;
}
.kcm-uc-module-badge {
  position: absolute;
  top: -10px;
  right: -10px;
  z-index: 6;
  display: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-sm, 6px);
  background: var(--uc-elevated);
  color: var(--uc-text);
  font: inherit;
  font-size: var(--text-base, 14px);
  line-height: 1;
  cursor: grab;
}
.kcm-uc-root.is-layout-editing .kcm-uc-module-badge { display: inline-flex; }
.kcm-uc-root.is-layout-editing .kcm-uc-module {
  outline: 1px dashed var(--uc-accent);
  outline-offset: 3px;
  user-select: none;
  -webkit-user-select: none;
}
.kcm-uc-module.is-dragging {
  z-index: 20;
  opacity: 0.85;
  cursor: grabbing;
}
.kcm-uc-module-menu {
  position: absolute;
  top: 40px;
  right: 8px;
  z-index: 50;
  min-width: 180px;
  padding: 6px;
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-md, 8px);
  background: var(--uc-elevated);
  color: var(--uc-text);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.24);
}
.kcm-uc-module-menu[hidden] { display: none; }
.kcm-uc-module-menu-title { padding: 4px 8px; font-size: var(--text-xs, 12px); font-weight: 600; }
.kcm-uc-module-menu-label { padding: 4px 8px 2px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-module-menu-item {
  appearance: none;
  display: flex;
  width: 100%;
  border: none;
  background: transparent;
  color: var(--uc-text);
  font: inherit;
  font-size: var(--text-xs, 12px);
  text-align: left;
  padding: 6px 8px;
  border-radius: var(--radius-xs, 4px);
  cursor: pointer;
}
.kcm-uc-module-menu-item:hover { background: var(--uc-accent-soft); }
.kcm-uc-module-menu-item[aria-pressed="true"] { background: var(--uc-accent-soft); color: var(--uc-accent); font-weight: 600; }
.kcm-uc-module-menu-sep { height: 0.5px; margin: 4px 0; background: var(--uc-line); }

.kcm-uc-status { font-size: var(--text-xs, 12px); color: var(--uc-muted); min-height: 22px; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.kcm-uc-status[data-state="partial"] { color: var(--uc-warn); border-left: 3px solid var(--uc-warn); padding-left: 8px; margin: 4px 0; }
.kcm-uc-status:empty { display: none; }

.kcm-uc-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: transparent;
  color: var(--uc-text);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-sm, 6px);
  padding: 4px 11px;
  min-height: 28px;
  font: inherit;
  font-size: var(--text-sm, 13px);
  cursor: pointer;
  line-height: var(--leading-caption, 1.4);
  white-space: nowrap;
}
.kcm-uc-btn:hover { background: var(--uc-elevated); }
.kcm-uc-btn.is-active, .kcm-uc-btn.is-open { color: var(--uc-accent); border-color: var(--uc-accent); }
.kcm-uc-btn:focus-visible, .kcm-uc-btn-plain:focus-visible, .kcm-uc-seg-btn:focus-visible { outline: 2px solid var(--uc-accent); outline-offset: 2px; }
.kcm-uc-btn-plain {
  appearance: none;
  background: transparent;
  border: none;
  color: var(--uc-muted);
  padding: 3px 6px;
  min-height: 24px;
  font: inherit;
  font-size: var(--text-xs, 12px);
  cursor: pointer;
  border-radius: var(--radius-xs, 4px);
  white-space: nowrap;
}
.kcm-uc-btn-plain:hover { color: var(--uc-text); background: var(--uc-accent-soft); }
.kcm-uc-btn-plain.is-active { color: var(--uc-accent); }
.kcm-uc-seg { display: inline-flex; align-items: center; border: 0.5px solid var(--uc-line); border-radius: var(--radius-sm, 6px); padding: 2px; gap: 2px; }
.kcm-uc-seg .kcm-uc-seg-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--uc-muted);
  padding: 3px 10px;
  min-height: 24px;
  border-radius: var(--radius-xs, 4px);
  font: inherit;
  font-size: var(--text-xs, 12px);
  cursor: pointer;
  line-height: var(--leading-caption, 1.4);
}
.kcm-uc-seg .kcm-uc-seg-btn[aria-pressed="true"] { background: var(--uc-accent-soft); color: var(--uc-accent); font-weight: 500; }

.kcm-uc-date-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 0;
  color: var(--uc-muted);
  font-size: var(--text-xs, 12px);
}
.kcm-uc-date-bar[hidden] { display: none; }
.kcm-uc-date-bar input[type="date"] {
  background: var(--uc-surface);
  color: var(--uc-text);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-xs, 4px);
  padding: 4px 8px;
  font: inherit;
  font-size: var(--text-xs, 12px);
}

.kcm-uc-sec { margin-top: 24px; }
.kcm-uc-sec-head, .kcm-uc-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.kcm-uc-sec-head-left, .kcm-uc-panel-head-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.kcm-uc-h2 { margin: 0; font-size: var(--text-base, 14px); font-weight: 600; line-height: var(--leading-caption, 1.4); color: var(--uc-text); }
.kcm-uc-hint { font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-panel-card {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 16px 20px;
}
.kcm-uc-source-tag {
  display: inline-flex;
  align-items: center;
  font-size: var(--text-xs, 12px);
  color: var(--uc-muted);
  background: var(--uc-elevated);
  border-radius: var(--radius-full, 999px);
  padding: 1px 8px;
  line-height: var(--leading-caption, 1.4);
}
.kcm-uc-muted { color: var(--uc-muted); font-size: var(--text-sm, 13px); margin: 6px 0; }

/* \u7B2C\u4E00\u533A\uFF1A\u8BA2\u9605\u989D\u5EA6\u591A\u8D26\u53F7\u5E76\u6392 */
.kcm-uc-quota {
  background: transparent;
}
.kcm-uc-quota-head-card {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 14px 18px 8px;
}
.kcm-uc-channel-card {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 16px 18px;
  min-width: 0;
  height: 100%;
}
.kcm-uc-channel-card.is-active { border-color: var(--uc-accent); }
.kcm-uc-channel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.kcm-uc-channel-title { font-size: var(--text-base, 14px); font-weight: 600; color: var(--uc-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kcm-uc-channel-badge-row { display: flex; align-items: center; gap: 6px; flex: none; }
.kcm-uc-current-pill {
  font-size: var(--text-xs, 12px);
  color: var(--uc-accent);
  background: var(--uc-accent-soft);
  padding: 1px 8px;
  border-radius: var(--radius-full, 999px);
}
.kcm-uc-stale-note { font-size: var(--text-xs, 12px); color: var(--uc-warn); }
.kcm-uc-pace-window { margin-top: 12px; }
.kcm-uc-pace-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.kcm-uc-pace-label-group { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
.kcm-uc-pace-label { font-size: var(--text-xs, 12px); color: var(--uc-muted); font-weight: 500; }
.kcm-uc-pace-right { display: flex; align-items: baseline; gap: 4px; flex: none; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-pace-value { font-size: var(--text-lg, 18px); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--uc-text); }
.kcm-uc-pace-tag { font-size: var(--text-xs, 12px); padding: 1px 8px; border-radius: var(--radius-full, 999px); }
.kcm-uc-pace-tag[data-tone="ok"] { color: var(--uc-ok); background: var(--uc-accent-soft); }
.kcm-uc-pace-tag[data-tone="warn"] { color: var(--uc-warn); background: var(--uc-warn-soft); }
.kcm-uc-pace-tag[data-tone="danger"] { color: var(--uc-danger); background: var(--uc-danger-soft); }
.kcm-uc-pace-bar {
  position: relative;
  height: 7px;
  border-radius: var(--radius-full, 999px);
  background: var(--uc-elevated);
  margin-top: 8px;
  overflow: visible;
}
.kcm-uc-pace-fill {
  position: absolute;
  left: 0; top: 0; bottom: 0;
  display: block;
  border-radius: var(--radius-full, 999px);
  background: var(--uc-accent);
}
.kcm-uc-pace-fill[data-tone="ok"] { background: var(--uc-accent); }
.kcm-uc-pace-fill[data-tone="warn"] { background: var(--uc-warn); }
.kcm-uc-pace-fill[data-tone="danger"] { background: var(--uc-danger); }
.kcm-uc-pace-marker {
  position: absolute;
  top: -3px; bottom: -3px;
  width: 2px;
  margin-left: -1px;
  background: var(--uc-text);
  opacity: 0.75;
  border-radius: 1px;
}
.kcm-uc-pace-meta {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
  font-size: var(--text-xs, 12px);
  color: var(--uc-muted);
  font-variant-numeric: tabular-nums;
}
.kcm-uc-pace-desc { margin-top: 6px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-channel-spark { margin-top: 10px; padding-top: 8px; border-top: 0.5px solid var(--uc-line); display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-channel-spark svg { width: 120px; height: 26px; flex: none; }
.kcm-uc-pace-foot { margin-top: 8px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }

.kcm-uc-today-card {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  height: 100%;
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 14px 18px;
  min-width: 0;
}
.kcm-uc-module-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.kcm-uc-today-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  flex: 1 1 auto;
  background: transparent;
  border: none;
  border-radius: 0;
  padding: 4px 0 0;
}
.kcm-uc-today-cell {
  padding: 2px 18px;
  border-left: 0.5px solid var(--uc-line);
  min-width: 0;
}
.kcm-uc-today-cell:first-child { border-left: none; }
.kcm-uc-today-label { font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-today-val { font-size: var(--text-lg, 18px); font-weight: 600; margin-top: 4px; font-variant-numeric: tabular-nums; color: var(--uc-text); }
.kcm-uc-today-sub { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-top: 3px; font-variant-numeric: tabular-nums; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

/* \u7B2C\u4E09\u533A\uFF1A\u533A\u95F4\u56DB\u5F20\u5206\u4EAB\u5361\u7247\u5F0F\u7EDF\u8BA1\u5361\uFF08\u6807\u7B7E+\u5927\u6570\u5B57 / \u540C\u7EA7\u53CC\u6570\u5B57 + \u8FF7\u4F60\u6298\u7EBF + \u8D77\u6B62\u65E5\u671F\uFF09 */
.kcm-uc-stat-card {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 14px 16px 12px;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
}
.kcm-uc-stat-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 20px; }
.kcm-uc-stat-label { font-size: var(--text-xs, 12px); color: var(--uc-muted); font-weight: 500; }
.kcm-uc-stat-delta { font-size: var(--text-xs, 12px); color: var(--uc-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.kcm-uc-stat-val { font-size: var(--text-lg, 18px); font-weight: 600; color: var(--uc-text); font-variant-numeric: tabular-nums; line-height: var(--leading-tight, 1.3); }
.kcm-uc-dual-vals { display: flex; align-items: baseline; gap: 14px; flex-wrap: wrap; margin-top: 6px; }
.kcm-uc-dual-item { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.kcm-uc-dual-item.is-primary .kcm-uc-dual-tag { color: var(--uc-accent); font-weight: 600; }
.kcm-uc-dual-tag { font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-dual-num { font-size: var(--text-lg, 18px); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--uc-text); }
.kcm-uc-stat-single { margin-top: 8px; }
.kcm-uc-stat-sub { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-top: 5px; font-variant-numeric: tabular-nums; line-height: var(--leading-caption, 1.4); }
.kcm-uc-stat-spark { margin-top: auto; padding-top: 10px; }
.kcm-uc-sparkline { width: 100%; height: 56px; margin-top: 0; display: block; }
.kcm-uc-spark-dates { display: flex; justify-content: space-between; font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-top: 2px; font-variant-numeric: tabular-nums; }

.kcm-uc-buckets {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 14px 16px;
  margin-top: 0;
  height: 100%;
}
.kcm-uc-four-bar { display: flex; height: 10px; border-radius: var(--radius-full, 999px); overflow: hidden; background: var(--uc-elevated); gap: 2px; }
.kcm-uc-four-bar > span { display: block; height: 100%; }
.kcm-uc-bucket-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 20px; margin-top: 10px; font-size: var(--text-xs, 12px); color: var(--uc-text); font-variant-numeric: tabular-nums; }
.kcm-uc-bucket-legend-item { display: inline-flex; align-items: center; gap: 6px; }
.kcm-uc-bucket-key { display: inline-block; width: 9px; height: 9px; border-radius: 2px; flex: none; }
.kcm-uc-bucket-side { margin-left: auto; color: var(--uc-muted); }

.kcm-uc-scope-breakdown {
  margin-top: 0;
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 12px 16px;
  height: 100%;
}
.kcm-uc-scope-breakdown[hidden] { display: none; }
.kcm-uc-scope-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.kcm-uc-scope-title { font-size: var(--text-xs, 12px); color: var(--uc-text); font-weight: 500; }
.kcm-uc-scope-bar { display: flex; height: 6px; border-radius: var(--radius-full, 999px); overflow: hidden; background: var(--uc-elevated); margin-top: 8px; }
.kcm-uc-scope-bar > span { display: block; height: 100%; }
.kcm-uc-scope-legend { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-top: 6px; font-size: var(--text-xs, 12px); color: var(--uc-muted); font-variant-numeric: tabular-nums; }

/* \u7B2C\u56DB\u533A\uFF1A\u8D8B\u52BF\u4E09\u56FE + \u65B9\u5757\u70ED\u529B\u56FE\u4E0E\u8303\u56F4\u6C47\u603B */
.kcm-uc-trend-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.kcm-uc-trend-controls { display: flex; align-items: center; gap: 14px; }
.kcm-uc-trend-total { font-size: var(--text-lg, 18px); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--uc-text); }
.kcm-uc-trend-card {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 14px 16px;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
}
.kcm-uc-trend-card-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.kcm-uc-trend-card-title { font-size: var(--text-sm, 13px); font-weight: 600; color: var(--uc-text); }
.kcm-uc-trend-card-sub { font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-trend-card svg { width: 100%; height: auto; display: block; overflow: visible; }
.kcm-uc-grid-line { stroke: var(--uc-line); stroke-width: 1; }
.kcm-uc-axis-text { fill: var(--uc-muted); font-size: var(--text-xs, 12px); font-variant-numeric: tabular-nums; }
.kcm-uc-peak-label { fill: var(--uc-text); font-size: var(--text-xs, 12px); font-weight: 500; font-variant-numeric: tabular-nums; }
.kcm-uc-bar { cursor: pointer; outline: none; }
.kcm-uc-bar.is-today { opacity: 0.78; }
.kcm-uc-bar:focus-visible rect { stroke: var(--uc-accent); stroke-width: 1.5; }
.kcm-uc-trend-card-foot { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-top: 8px; }
.kcm-uc-chart-legend { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 8px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-chart-legend span { display: inline-flex; align-items: center; gap: 4px; }
.kcm-uc-stack-mode .kcm-uc-seg-btn { padding: 2px 7px; }

.kcm-uc-heatmap-card, .kcm-uc-range-summary-card {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 16px 18px;
  min-width: 0;
  height: 100%;
}
.kcm-uc-range-summary-card { display: flex; flex-direction: column; }
.kcm-uc-heat-body { display: grid; grid-template-columns: max-content minmax(0, calc(var(--heat-cols, 20) * 22px + (var(--heat-cols, 20) - 1) * 3px)); justify-content: center; column-gap: 8px; row-gap: 4px; align-items: stretch; margin-top: 10px; }
.kcm-uc-heat-months { grid-column: 2; grid-row: 1; display: grid; grid-template-columns: repeat(var(--heat-cols, 20), minmax(0, 1fr)); column-gap: 3px; height: 16px; font-size: var(--text-xs, 12px); line-height: 16px; color: var(--uc-muted); white-space: nowrap; }
.kcm-uc-heat-months span { grid-row: 1; }
.kcm-uc-heat-weekdays { display: grid; grid-template-rows: repeat(7, 1fr); gap: 3px; font-size: var(--text-xs, 12px); color: var(--uc-muted); grid-column: 1; grid-row: 2; align-self: stretch; height: 100%; padding-top: 0; }
.kcm-uc-heat-weekdays span { display: flex; align-items: center; height: 100%; min-height: 11px; }
.kcm-uc-heat-grid {
  display: grid;
  grid-column: 2;
  grid-row: 2;
  grid-auto-flow: column;
  grid-template-rows: repeat(7, 1fr);
  grid-auto-columns: minmax(0, 1fr);
  gap: 3px;
  min-width: 0;
  outline: none;
}
.kcm-uc-heat-grid:focus-visible { outline: 2px solid var(--uc-accent); outline-offset: 3px; border-radius: 4px; }
.kcm-uc-heat-cell {
  display: block;
  width: 100%;
  aspect-ratio: 1 / 1;
  min-height: 8px;
  border-radius: 3px;
  background: var(--uc-elevated);
}
.kcm-uc-heat-cell[data-level="0"] { background: var(--uc-elevated); }
.kcm-uc-heat-cell[data-level="1"] { background: var(--uc-accent); opacity: 0.25; }
.kcm-uc-heat-cell[data-level="2"] { background: var(--uc-accent); opacity: 0.45; }
.kcm-uc-heat-cell[data-level="3"] { background: var(--uc-accent); opacity: 0.65; }
.kcm-uc-heat-cell[data-level="4"] { background: var(--uc-accent); opacity: 1; }
.kcm-uc-heat-cell.is-focus { outline: 2px solid var(--uc-text); outline-offset: 1px; }
.kcm-uc-heat-blank { background: transparent !important; opacity: 1 !important; }
.kcm-uc-heat-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-top: 10px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-heat-scale { display: inline-flex; align-items: center; gap: 4px; }
.kcm-uc-heat-scale i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; }
.kcm-uc-heat-scale i[data-level="0"] { background: var(--uc-elevated); }
.kcm-uc-heat-scale i[data-level="1"] { background: var(--uc-accent); opacity: 0.25; }
.kcm-uc-heat-scale i[data-level="2"] { background: var(--uc-accent); opacity: 0.45; }
.kcm-uc-heat-scale i[data-level="3"] { background: var(--uc-accent); opacity: 0.65; }
.kcm-uc-heat-scale i[data-level="4"] { background: var(--uc-accent); }

.kcm-uc-summary-list { margin-top: 6px; flex: 1 1 auto; display: flex; flex-direction: column; }
.kcm-uc-summary-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex: 1 1 0;
  padding: 9px 0;
  border-top: 0.5px solid var(--uc-line);
}
.kcm-uc-summary-row:first-child { border-top: none; }
.kcm-uc-summary-label { font-size: var(--text-sm, 13px); color: var(--uc-muted); }
.kcm-uc-summary-val { font-size: var(--text-base, 14px); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--uc-text); }

/* \u7B2C\u4E94/\u516D\u533A\uFF1A\u901A\u680F\u5BBD\u8868 */
.kcm-uc-models-eff, .kcm-uc-top-sessions { margin-top: 0; height: 100%; }
.kcm-uc-sec { scroll-margin-top: 48px; }
.kcm-uc-sort-hint { font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-th-sort {
  appearance: none;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 600;
  padding: 0;
  cursor: pointer;
  font-size: var(--text-xs, 12px);
}
.kcm-uc-th-sort[aria-pressed="true"] { color: var(--uc-accent); }
.kcm-uc-table-wrap { overflow-x: auto; }
.kcm-uc-table { width: 100%; border-collapse: collapse; font-size: var(--text-sm, 13px); }
.kcm-uc-table-fixed { table-layout: fixed; }
.kcm-uc-table th, .kcm-uc-table td {
  text-align: left;
  padding: 10px 8px;
  border-bottom: 0.5px solid var(--uc-line);
  color: var(--uc-text);
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: middle;
}
.kcm-uc-table th { color: var(--uc-muted); font-weight: 500; font-size: var(--text-xs, 12px); white-space: nowrap; }
.kcm-uc-table tbody tr:last-child td { border-bottom: none; }
.kcm-uc-num-cell { text-align: right; font-variant-numeric: tabular-nums; }
.kcm-uc-table th.kcm-uc-num-cell, .kcm-uc-table td.kcm-uc-num-cell { text-align: right; }
.kcm-uc-kind-pill { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-left: 6px; white-space: nowrap; }
.kcm-uc-kind-pill[data-kind="priced"] { color: var(--uc-link); }
.kcm-uc-model-name { font-weight: 500; }
.kcm-uc-meter-row { display: flex; align-items: center; gap: 8px; }
.kcm-uc-meter-track { flex: 1 1 auto; min-width: 20px; height: 5px; border-radius: var(--radius-full, 999px); background: var(--uc-elevated); overflow: hidden; }
.kcm-uc-meter-fill { display: block; height: 100%; border-radius: var(--radius-full, 999px); background: var(--uc-accent); }
.kcm-uc-meter-text { flex: none; font-size: var(--text-xs, 12px); color: var(--uc-muted); font-variant-numeric: tabular-nums; }
.kcm-uc-top-info { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-bottom: 8px; }
.kcm-uc-session-row { cursor: pointer; }
.kcm-uc-session-row:hover td { background: var(--uc-accent-soft); }
.kcm-uc-session-title { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kcm-uc-session-sub { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kcm-uc-rank-cell { display: inline-flex; align-items: center; gap: 4px; }
.kcm-uc-row-toggle { appearance: none; border: none; background: transparent; color: var(--uc-muted); cursor: pointer; padding: 0 2px; font-size: var(--text-xs, 12px); }
.kcm-uc-session-ops { display: flex; flex-direction: column; gap: 6px; align-items: flex-end; }
.kcm-uc-open-session-btn { color: var(--uc-link); }
.kcm-uc-session-detail-row td { background: var(--uc-bg); padding: 12px 14px; white-space: normal; }
.kcm-uc-detail-buckets { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; font-variant-numeric: tabular-nums; }
.kcm-uc-detail-bucket { background: var(--uc-surface); border-radius: var(--radius-sm, 6px); padding: 8px 10px; }
.kcm-uc-detail-bucket-label { display: block; font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-bottom: 2px; }
.kcm-uc-detail-note-line { margin-top: 8px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-cost-split { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.kcm-uc-cost-split-item { background: var(--uc-surface); border-radius: var(--radius-sm, 6px); padding: 8px 10px; }
.kcm-uc-cost-split-bar { height: 4px; border-radius: 2px; background: var(--uc-accent); margin-top: 6px; }
.kcm-uc-top-foot { margin-top: 12px; display: flex; justify-content: center; }

.kcm-uc-details {
  margin-top: 0;
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 12px 18px;
  height: 100%;
}
.kcm-uc-details summary { cursor: pointer; font-size: var(--text-sm, 13px); font-weight: 500; color: var(--uc-text); }
.kcm-uc-detail-block { margin-top: 14px; }
.kcm-uc-detail-block h3 { margin: 0 0 8px; font-size: var(--text-sm, 13px); font-weight: 600; }
.kcm-uc-detail-note { color: var(--uc-muted); font-size: var(--text-xs, 12px); line-height: var(--leading-normal, 1.5); margin: 10px 0 0; }

.kcm-uc-chart-tip {
  position: fixed;
  z-index: 2000;
  pointer-events: none;
  max-width: 320px;
  background: var(--uc-elevated);
  color: var(--uc-text);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-sm, 6px);
  padding: 8px 11px;
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-caption, 1.45);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.22);
  font-variant-numeric: tabular-nums;
}
.kcm-uc-chart-tip[hidden] { display: none; }
.kcm-uc-chart-tip-title { font-weight: 600; margin-bottom: 4px; }

/* \u8BBE\u7F6E\u5F39\u7A97\u56DB\u7EC4 */
.kcm-uc-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 3000;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.kcm-uc-modal {
  width: min(640px, 100%);
  max-height: 88vh;
  overflow-y: auto;
  background: var(--color-surface-raised, #292929);
  color: var(--color-text, rgba(255,255,255,0.92));
  border: 0.5px solid var(--uc-line, rgba(128,128,128,0.2));
  border-radius: var(--radius-lg, 12px);
  padding: 20px 24px;
  font-size: var(--text-sm, 13px);
}
.kcm-uc-modal h2 { margin: 0 0 12px; font-size: var(--text-lg, 16px); font-weight: 600; }
.kcm-uc-setting-group {
  border: 0.5px solid var(--uc-line, rgba(128,128,128,0.18));
  border-radius: var(--radius-md, 8px);
  padding: 12px 14px;
  margin: 0 0 12px;
}
.kcm-uc-setting-group h3 { margin: 0 0 8px; font-size: var(--text-sm, 13px); font-weight: 600; }
.kcm-uc-setting { display: flex; flex-direction: column; gap: 3px; padding: 7px 0; border-top: 0.5px solid var(--uc-line, rgba(128,128,128,0.12)); cursor: pointer; }
.kcm-uc-setting:first-of-type { border-top: none; }
.kcm-uc-setting-top { display: flex; align-items: center; gap: 8px; font-size: var(--text-sm, 13px); font-weight: 500; }
.kcm-uc-setting-desc { font-size: var(--text-xs, 12px); color: var(--color-text-muted, rgba(160,160,168,0.9)); line-height: var(--leading-caption, 1.45); }
.kcm-uc-policy-setting { flex-direction: row; align-items: center; justify-content: space-between; gap: 10px; margin-top: 4px; }
.kcm-uc-policy-setting select {
  background: var(--uc-surface, #1f1f1f);
  color: inherit;
  border: 0.5px solid var(--uc-line, rgba(128,128,128,0.25));
  border-radius: var(--radius-xs, 4px);
  padding: 4px 8px;
  font: inherit;
  font-size: var(--text-xs, 12px);
}
.kcm-uc-modal-actions { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-top: 14px; }
.kcm-uc-cache-probe-box { display: flex; flex-direction: column; gap: 8px; font-size: var(--text-xs, 12px); }
.kcm-uc-cache-probe-title { font-size: var(--text-sm, 13px); font-weight: 600; }
.kcm-uc-cache-probe-desc { color: var(--color-text-muted, rgba(160,160,168,0.9)); line-height: var(--leading-caption, 1.45); }
.kcm-uc-cache-probe-error { color: var(--color-danger, #e5484d); line-height: var(--leading-caption, 1.4); }
.kcm-uc-cache-probe-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px; padding-top: 6px; border-top: 0.5px solid var(--uc-line, rgba(128,128,128,0.14)); }
.kcm-uc-cache-probe-model { font-weight: 500; }
.kcm-uc-cache-probe-status { flex: 1 1 180px; color: var(--color-text-muted, rgba(160,160,168,0.9)); line-height: var(--leading-caption, 1.4); }
.kcm-uc-cache-probe-actions { display: flex; gap: 8px; flex: none; }

@media (max-width: 1100px) {
  .kcm-uc-modules { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .kcm-uc-module { grid-column: span 2; }
  .kcm-uc-module[data-span="half"] { grid-column: span 1; }
}
@media (max-width: 820px) {
  .kcm-uc-today-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 12px; }
  .kcm-uc-today-cell:nth-child(3) { border-left: none; }
}
@media (max-width: 620px) {
  .kcm-uc-module, .kcm-uc-module[data-span="half"] { grid-column: span 2; }
  .kcm-uc-today-strip { grid-template-columns: 1fr; }
  .kcm-uc-today-cell { border-left: none; border-top: 0.5px solid var(--uc-line); padding-top: 10px; }
  .kcm-uc-today-cell:first-child { border-top: none; padding-top: 2px; }
}
`;
    }
  });

  // src/usage-center/bridge-feed.js
  var bridge_feed_exports = {};
  __export(bridge_feed_exports, {
    createBridgeFeed: () => createBridgeFeed
  });
  function finiteOrNull(value) {
    const n = Number(value);
    return value !== null && value !== "" && Number.isFinite(n) ? n : null;
  }
  function parseResetMs(value) {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
    if (typeof value === "string" && value) {
      const t2 = Date.parse(value);
      return Number.isFinite(t2) ? t2 : null;
    }
    return null;
  }
  function defaultStorage2() {
    try {
      return globalThis.localStorage || null;
    } catch {
      return null;
    }
  }
  function sanitizeSampleList(list2) {
    if (!Array.isArray(list2)) return [];
    return list2.map((s) => ({ t: finiteOrNull(s?.t), pct: finiteOrNull(s?.pct) })).filter((s) => s.t !== null && s.pct !== null && s.pct >= 0 && s.pct <= 100).slice(-QUOTA_SAMPLE_LIMIT);
  }
  function loadQuotaSamplesByChannel(storage2) {
    const empty = /* @__PURE__ */ Object.create(null);
    try {
      const raw = storage2?.getItem(QUOTA_SAMPLES_KEY);
      if (!raw) return empty;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const mainList = sanitizeSampleList(parsed);
        if (mainList.length) empty["kimi-current"] = mainList;
        return empty;
      }
      if (parsed && typeof parsed === "object") {
        for (const [key, list2] of Object.entries(parsed)) {
          if (!key || typeof key !== "string") continue;
          const clean = sanitizeSampleList(list2);
          if (clean.length) Object.defineProperty(empty, key, { value: clean, enumerable: true, writable: true, configurable: true });
        }
      }
      return empty;
    } catch {
      return empty;
    }
  }
  function createBridgeFeed(options = {}) {
    const panelState = options.panelState || panel;
    const getSessionIdFn = options.getSessionIdFn || getSessionId;
    const getSecondaryAccountsFn = options.getSecondaryAccountsFn || getSecondaryAccounts;
    const subscribeFn = options.subscribeFn || subscribeBridgeFeed;
    const getPathname = options.getPathname || (() => globalThis.location?.pathname || "");
    const getHash = options.getHash || (() => globalThis.location?.hash || "");
    const nowFn = options.now || (() => Date.now());
    const storage2 = options.storage !== void 0 ? options.storage : defaultStorage2();
    const listeners = /* @__PURE__ */ new Set();
    let unsubscribeBridge = null;
    let disposed = false;
    let samplesByChannel = loadQuotaSamplesByChannel(storage2);
    function recordQuotaSample() {
      const nowMs = nowFn();
      const mainWindowT = finiteOrNull(panelState.quotaWindowFetchedAt?.["5h"]);
      const hasWindowClock = mainWindowT !== null;
      const candidates = [{ id: "kimi-current", pct: finiteOrNull(panelState.lastQuotaPct?.["5h"]), t: hasWindowClock ? mainWindowT : nowMs, skipUnchanged: hasWindowClock }];
      for (const a of getSecondaryAccountsFn() || []) {
        if (!a || typeof a !== "object") continue;
        const id = String(a.id || a.label || "");
        if (id) {
          const at = finiteOrNull(a.fetchedAt);
          candidates.push({ id, pct: finiteOrNull(a.pct5h), t: at ?? nowMs, skipUnchanged: at !== null });
        }
      }
      let changed = false;
      for (const item of candidates) {
        if (!item.id || item.pct === null) continue;
        const sampleT = Number(item.t);
        if (!Number.isFinite(sampleT) || sampleT <= 0) continue;
        const oldList = Object.hasOwn(samplesByChannel, item.id) ? samplesByChannel[item.id] : [];
        const last = oldList[oldList.length - 1];
        if (last && (sampleT - last.t < QUOTA_SAMPLE_MIN_GAP_MS || item.skipUnchanged && sampleT <= last.t)) continue;
        let next = oldList.filter((s) => nowMs - s.t <= QUOTA_SAMPLE_KEEP_MS);
        next.push({ t: sampleT, pct: item.pct });
        if (next.length > QUOTA_SAMPLE_LIMIT) next = next.slice(-QUOTA_SAMPLE_LIMIT);
        Object.defineProperty(samplesByChannel, item.id, { value: next, enumerable: true, writable: true, configurable: true });
        changed = true;
      }
      if (!changed) return;
      try {
        const plain = Object.fromEntries(Object.entries(samplesByChannel).map(([k, v]) => [k, [...v]]));
        storage2?.setItem(QUOTA_SAMPLES_KEY, JSON.stringify(plain));
      } catch {
      }
    }
    function ensureSubscribed() {
      if (unsubscribeBridge || disposed) return;
      unsubscribeBridge = subscribeFn((msg) => handleRawMessage(msg));
    }
    function forwardToListeners(event2) {
      for (const listener of [...listeners]) {
        try {
          listener(event2);
        } catch {
        }
      }
    }
    function handleRawMessage(msg) {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "quota" || msg.type === "quotaAccounts" || msg.type === "external") {
        if (msg.type !== "external") recordQuotaSample();
        forwardToListeners({ kind: "quota" });
        return;
      }
      if (msg.type === "session") {
        forwardToListeners({ kind: "session", sessionId: typeof msg.sid === "string" ? msg.sid : "" });
        return;
      }
      if (msg.type === "event") {
        const ev = msg.event;
        if (!ev || typeof ev !== "object") return;
        if (ev.kcmReplay === true || ev.kcmReplayHistory === true || ev.replay === true) return;
        const type = ev.type;
        if (!FORWARDED_EVENT_TYPES.has(type)) return;
        const payload = ev.payload && typeof ev.payload === "object" ? ev.payload : {};
        const agentId = String(ev.agent_id ?? ev.agentId ?? payload.agent_id ?? payload.agentId ?? "main");
        const pendingValue = Object.hasOwn(payload, "pending_compaction") ? payload.pending_compaction : Object.hasOwn(payload, "pendingCompaction") ? payload.pendingCompaction : Object.hasOwn(ev, "pending_compaction") ? ev.pending_compaction : Object.hasOwn(ev, "pendingCompaction") ? ev.pendingCompaction : void 0;
        const compactingRaw = Object.hasOwn(payload, "compacting") ? payload.compacting : ev.compacting;
        forwardToListeners({
          kind: "activity",
          eventType: type,
          sessionId: typeof ev.session_id === "string" ? ev.session_id : typeof payload.session_id === "string" ? payload.session_id : "",
          agentId,
          busyPhase: type === "agent.status.updated" ? typeof payload.phase === "string" ? payload.phase : "" : void 0,
          compacting: typeof compactingRaw === "boolean" ? compactingRaw : void 0,
          hasPendingCompaction: pendingValue !== void 0 ? Boolean(pendingValue) : void 0,
          modelAlias: type === "config.update" ? typeof payload.modelAlias === "string" ? payload.modelAlias : "" : typeof payload.model === "string" ? payload.model : ""
        });
      }
    }
    function getFocusedSessionId() {
      const pathname = getPathname();
      if (typeof pathname === "string" && pathname.includes("/sessions/")) {
        return parseRouteSessionId(pathname);
      }
      const hash = typeof getHash === "function" ? getHash() : "";
      if (typeof hash === "string" && hash.includes("/sessions/")) {
        return parseRouteSessionId(hash);
      }
      if (pathname === "/" || pathname === "" || pathname.endsWith("/index.html")) return "";
      const sid = getSessionIdFn();
      return typeof sid === "string" && sid && sid !== "panel" ? sid : "";
    }
    function getSharedQuotaSnapshot() {
      const now = nowFn();
      const kimiRows = [];
      const fiveHourPct = finiteOrNull(panelState.lastQuotaPct?.["5h"]);
      const lastMonth = panelState.lastMonthQuota;
      let monthPct = null;
      if (lastMonth && lastMonth.usedRatio !== void 0 && lastMonth.usedRatio !== null) {
        const ratio = Number(lastMonth.usedRatio);
        if (Number.isFinite(ratio)) monthPct = ratio * 100;
      }
      if (monthPct === null) monthPct = finiteOrNull(panelState.lastQuotaPct?.month);
      const monthResetMs = parseResetMs(lastMonth?.resetAt);
      const quotaFetchedAt = finiteOrNull(panelState.quotaFetchedAt);
      const fiveHourWindowT = finiteOrNull(panelState.quotaWindowFetchedAt?.["5h"]);
      const rowFetchedAt = fiveHourPct !== null ? fiveHourWindowT ?? quotaFetchedAt : quotaFetchedAt;
      if (fiveHourPct !== null || monthPct !== null || quotaFetchedAt !== null) {
        kimiRows.push({
          id: "kimi-current",
          label: "\u4E3B",
          fiveHourPct,
          fiveHourResetMs: finiteOrNull(panelState.quotaResetAt?.["5h"]),
          monthPct,
          monthResetMs,
          fetchedAt: rowFetchedAt,
          stale: rowFetchedAt === null || rowFetchedAt > now + MAX_FETCH_FUTURE_SKEW_MS2 || now - rowFetchedAt > QUOTA_STALE_MS
        });
      }
      for (const a of getSecondaryAccountsFn() || []) {
        if (!a || typeof a !== "object") continue;
        const fetchedAt = finiteOrNull(a.fetchedAt);
        kimiRows.push({
          id: String(a.id || a.label || ""),
          label: String(a.label || a.id || ""),
          providerId: typeof a.providerId === "string" ? a.providerId : "",
          fiveHourPct: finiteOrNull(a.pct5h),
          fiveHourResetMs: finiteOrNull(a.reset5hMs),
          monthPct: finiteOrNull(a.pctMonth),
          monthResetMs: finiteOrNull(a.resetMonthMs),
          fetchedAt,
          stale: a.needsReauth === true || fetchedAt === null || fetchedAt > now + MAX_FETCH_FUTURE_SKEW_MS2 || now - fetchedAt > QUOTA_STALE_MS
        });
      }
      let deepseek = null;
      const providers = Array.isArray(panelState.externalProviders) ? panelState.externalProviders : [];
      const ds = providers.find((p) => p && p.provider === "deepseek");
      if (ds) {
        const fetchedAt = finiteOrNull(ds.fetchedAt);
        const error = typeof ds.error === "string" ? ds.error : "";
        deepseek = {
          total: finiteOrNull(ds.total),
          granted: finiteOrNull(ds.granted),
          paid: finiteOrNull(ds.paid),
          currency: ds.currency || "\xA5",
          fetchedAt,
          stale: Boolean(error) || fetchedAt === null || fetchedAt > now + MAX_FETCH_FUTURE_SKEW_MS2 || now - fetchedAt > STALE_EXTERNAL_MS,
          error
        };
      }
      return { kimiRows, deepseek };
    }
    return {
      getSharedQuotaSnapshot,
      getQuotaSamples: (channelId = "kimi-current") => {
        const list2 = Object.hasOwn(samplesByChannel, channelId) ? samplesByChannel[channelId] : [];
        return list2.map((s) => ({ ...s }));
      },
      getQuotaSamplesByChannel: () => Object.fromEntries(
        Object.entries(samplesByChannel).map(([k, list2]) => [k, list2.map((s) => ({ ...s }))])
      ),
      getFocusedSessionId,
      // 注意：panelState.agentModelHint.main 在 KCM 内定义为「累计用量最大模型」，仅作 wire/DOM 模型源
      // 均未就绪时的最后一级瞬时回退；调用方优先使用 wire context.lastModelAlias 与 DOM 模型标签映射。
      getMainModelAlias: () => {
        const m = panelState.agentModelHint?.main;
        return typeof m === "string" && m ? m : "";
      },
      subscribe(listener) {
        if (typeof listener !== "function") return () => {
        };
        listeners.add(listener);
        ensureSubscribed();
        return () => listeners.delete(listener);
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        if (unsubscribeBridge) {
          try {
            unsubscribeBridge();
          } catch {
          }
          unsubscribeBridge = null;
        }
        listeners.clear();
      }
    };
  }
  var STALE_EXTERNAL_MS, MAX_FETCH_FUTURE_SKEW_MS2, QUOTA_SAMPLES_KEY, QUOTA_SAMPLE_MIN_GAP_MS, QUOTA_SAMPLE_KEEP_MS, QUOTA_SAMPLE_LIMIT, FORWARDED_EVENT_TYPES;
  var init_bridge_feed = __esm({
    "src/usage-center/bridge-feed.js"() {
      init_panel_state();
      init_bridge();
      init_direct();
      init_metrics();
      STALE_EXTERNAL_MS = 5 * 6e4;
      MAX_FETCH_FUTURE_SKEW_MS2 = 3e4;
      QUOTA_SAMPLES_KEY = "kcm.uc.quotaSamples";
      QUOTA_SAMPLE_MIN_GAP_MS = 3e4;
      QUOTA_SAMPLE_KEEP_MS = 6 * 60 * 60 * 1e3;
      QUOTA_SAMPLE_LIMIT = 120;
      FORWARDED_EVENT_TYPES = /* @__PURE__ */ new Set([
        "turn.started",
        "turn.step.started",
        "turn.step.completed",
        "turn.ended",
        "turn.completed",
        "tool.result",
        "agent.status.updated",
        "config.update",
        "full_compaction.begin",
        "full_compaction.complete",
        "context.apply_compaction"
      ]);
    }
  });

  // src/usage-center/ledger-store.js
  var ledger_store_exports = {};
  __export(ledger_store_exports, {
    UC_STORES: () => UC_STORES,
    createLedgerStore: () => createLedgerStore
  });
  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
    });
  }
  function createLedgerStore({ indexedDB: indexedDB2 = globalThis.indexedDB, schemaVersion = UC_SCHEMA_VERSION } = {}) {
    const memoryFiles = /* @__PURE__ */ new Map();
    const memoryMeta = /* @__PURE__ */ new Map();
    let db = null;
    let persistent = false;
    let openPromise = null;
    let openGeneration = 0;
    function openDatabase() {
      return new Promise((resolve, reject) => {
        if (!indexedDB2 || typeof indexedDB2.open !== "function") {
          resolve(null);
          return;
        }
        let request;
        try {
          request = indexedDB2.open(UC_DB_NAME, 1);
        } catch (error) {
          reject(error);
          return;
        }
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains(UC_STORES.FILES)) {
            database.createObjectStore(UC_STORES.FILES, { keyPath: "fileKey" });
          }
          if (!database.objectStoreNames.contains(UC_STORES.META)) {
            database.createObjectStore(UC_STORES.META, { keyPath: "key" });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Unable to open usage-center IndexedDB"));
      });
    }
    function open() {
      if (!openPromise) {
        const gen = openGeneration;
        openPromise = openDatabase().then((database) => {
          if (gen !== openGeneration) {
            try {
              database?.close();
            } catch {
            }
            return null;
          }
          db = database;
          persistent = Boolean(database);
          return database;
        }).catch(() => {
          if (gen !== openGeneration) return null;
          db = null;
          persistent = false;
          return null;
        });
      }
      return openPromise;
    }
    async function getMeta(key) {
      const database = await open();
      if (!database) return memoryMeta.has(key) ? memoryMeta.get(key) : null;
      const record = await requestResult(database.transaction(UC_STORES.META, "readonly").objectStore(UC_STORES.META).get(key));
      return record ? record.value : null;
    }
    async function setMeta(key, value) {
      const database = await open();
      if (!database) {
        memoryMeta.set(key, value);
        return;
      }
      await requestResult(database.transaction(UC_STORES.META, "readwrite").objectStore(UC_STORES.META).put({ key, value }));
    }
    async function getOrCreateActivationAt(now = Date.now()) {
      const existing = await getMeta("activationAt");
      if (existing !== null && Number.isFinite(Number(existing))) return Number(existing);
      await setMeta("activationAt", now);
      return now;
    }
    async function loadAllFiles() {
      const database = await open();
      const records = database ? await requestResult(database.transaction(UC_STORES.FILES, "readonly").objectStore(UC_STORES.FILES).getAll()) : [...memoryFiles.values()];
      return (records || []).filter((record) => record?.schemaVersion === schemaVersion);
    }
    async function putFiles(records) {
      if (!Array.isArray(records) || records.length === 0) return;
      const database = await open();
      if (!database) {
        for (const record of records) memoryFiles.set(record.fileKey, { ...record, schemaVersion });
        return;
      }
      const store = database.transaction(UC_STORES.FILES, "readwrite").objectStore(UC_STORES.FILES);
      for (const record of records) await requestResult(store.put({ ...record, schemaVersion }));
    }
    async function deleteFiles(fileKeys) {
      if (!Array.isArray(fileKeys) || fileKeys.length === 0) return;
      const database = await open();
      if (!database) {
        for (const key of fileKeys) memoryFiles.delete(key);
        return;
      }
      const store = database.transaction(UC_STORES.FILES, "readwrite").objectStore(UC_STORES.FILES);
      for (const key of fileKeys) await requestResult(store.delete(key));
    }
    async function clearAll() {
      const database = await open();
      if (!database) {
        memoryFiles.clear();
        for (const key of memoryMeta.keys()) {
          if (key !== "activationAt") memoryMeta.delete(key);
        }
        return;
      }
      await requestResult(database.transaction(UC_STORES.FILES, "readwrite").objectStore(UC_STORES.FILES).clear());
      const store = database.transaction(UC_STORES.META, "readwrite").objectStore(UC_STORES.META);
      const records = await requestResult(store.getAll());
      for (const record of records || []) {
        if (record.key !== "activationAt") await requestResult(store.delete(record.key));
      }
    }
    function close() {
      openGeneration += 1;
      db?.close();
      db = null;
      persistent = false;
      openPromise = null;
    }
    return {
      open,
      getMeta,
      setMeta,
      getOrCreateActivationAt,
      loadAllFiles,
      putFiles,
      deleteFiles,
      clearAll,
      close,
      isPersistent: () => persistent
    };
  }
  var UC_STORES;
  var init_ledger_store = __esm({
    "src/usage-center/ledger-store.js"() {
      init_contracts();
      UC_STORES = Object.freeze({ FILES: "files", META: "meta" });
    }
  });

  // src/session-files.js
  function isSessionDirName(name) {
    const value = String(name);
    return value.startsWith(SESSION_PREFIX) && !value.includes("/") && !value.includes("\\") && !value.includes("\0");
  }
  function wirePathOf(workspace, session, agent) {
    return `${workspace}/${session}/agents/${agent}/wire.jsonl`;
  }
  var SESSION_PREFIX;
  var init_session_files = __esm({
    "src/session-files.js"() {
      SESSION_PREFIX = "session_";
    }
  });

  // src/usage-center/kap-source.js
  var kap_source_exports = {};
  __export(kap_source_exports, {
    createKapUsageSource: () => createKapUsageSource,
    cwdNameOf: () => cwdNameOf
  });
  function joinPath(dir, name) {
    return `${String(dir || "").replace(/[/\\]+$/, "")}/${String(name || "").replace(/^[/\\]+/, "")}`;
  }
  function normalizeBaseUrl(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    let url;
    try {
      url = new URL(raw);
    } catch {
      throw new Error("\u672C\u5730\u670D\u52A1\u5730\u5740\u683C\u5F0F\u65E0\u6548");
    }
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname) || url.username || url.password || url.search || url.hash || url.pathname && url.pathname !== "/") {
      throw new Error("\u672C\u5730\u670D\u52A1\u5730\u5740\u5FC5\u987B\u662F\u65E0\u8DEF\u5F84\u7684\u56DE\u73AF http \u5730\u5740");
    }
    return url.origin;
  }
  function unwrapData(body) {
    return body && typeof body === "object" && "data" in body ? body.data : body;
  }
  function absoluteEntryPath(dirPath, entry) {
    return typeof entry.path === "string" && /^(?:\/|[A-Za-z]:)/.test(entry.path) ? entry.path : joinPath(dirPath, entry.name);
  }
  function cwdNameOf(workspaceName) {
    const raw = String(workspaceName || "");
    if (/^wm_/i.test(raw)) return "";
    const stripped = raw.replace(/^wd_/, "").replace(/_[0-9a-f]{8,}$/i, "");
    return stripped && !/^wm_/i.test(stripped) ? stripped : "";
  }
  function isAbort(error, signal) {
    return signal?.aborted === true || error?.name === "AbortError" || error?.name === "TimeoutError";
  }
  async function mapPool(items, limit, worker) {
    let cursor = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor;
        cursor += 1;
        await worker(items[index], index);
      }
    });
    await Promise.all(runners);
  }
  function createKapUsageSource(options = {}) {
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    if (typeof fetchImpl !== "function") throw new Error("\u5F53\u524D\u73AF\u5883\u4E0D\u652F\u6301 fetch");
    const baseUrl = normalizeBaseUrl(options.baseUrl);
    const defaultTimeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 15e3;
    const sessionDirCache = /* @__PURE__ */ new Map();
    const sessionSearches = /* @__PURE__ */ new Map();
    let homeDir = typeof options.homeDir === "string" && options.homeDir.trim() ? options.homeDir.trim() : "";
    let homeDirPromise = null;
    let workspaceListingPromise = null;
    let rangeUnsupported = false;
    async function withRequest(pathOrUrl, requestOptions = {}, handler) {
      const controller = new AbortController();
      const externalSignal = requestOptions.signal;
      const timeoutMs = requestOptions.timeoutMs || defaultTimeoutMs;
      let timeout = null;
      const forwardAbort = () => controller.abort(externalSignal?.reason);
      if (externalSignal?.aborted) forwardAbort();
      else externalSignal?.addEventListener("abort", forwardAbort, { once: true });
      timeout = setTimeout(() => {
        const error = new Error("\u8BF7\u6C42\u8D85\u65F6");
        error.name = "TimeoutError";
        controller.abort(error);
      }, timeoutMs);
      const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${baseUrl}${pathOrUrl}`;
      try {
        const response = await fetchImpl(url, {
          method: requestOptions.method || "GET",
          headers: { Accept: "application/json", ...requestOptions.headers || {} },
          signal: controller.signal
        });
        return await handler(response);
      } finally {
        clearTimeout(timeout);
        externalSignal?.removeEventListener("abort", forwardAbort);
      }
    }
    async function fetchJson(path, signal) {
      return withRequest(path, { signal }, async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = await response.json();
        if (body && body.code !== void 0 && body.code !== 0) throw new Error(`kap code ${body.code}`);
        return unwrapData(body);
      });
    }
    function resolveHomeDir() {
      if (homeDir) return Promise.resolve(homeDir);
      if (homeDirPromise) return homeDirPromise;
      homeDirPromise = (async () => {
        try {
          const data2 = await fetchJson("/api/v1/meta");
          if (typeof data2?.home_dir === "string" && data2.home_dir.trim()) {
            homeDir = data2.home_dir.trim();
            return homeDir;
          }
        } catch {
        }
        const data = await fetchJson("/api/v1/fs:home");
        if (typeof data?.home !== "string" || !data.home.trim()) throw new Error("\u672C\u5730\u670D\u52A1\u672A\u8FD4\u56DE\u7528\u6237\u4E3B\u76EE\u5F55");
        homeDir = joinPath(data.home.trim(), ".kimi-code");
        return homeDir;
      })().catch((error) => {
        homeDirPromise = null;
        throw error;
      });
      return homeDirPromise;
    }
    function pickLoopControl(config) {
      const raw = config?.loop_control ?? config?.loopControl;
      if (!raw || typeof raw !== "object") return null;
      const out = {};
      for (const key of ["compaction_trigger_ratio", "reserved_context_size"]) {
        const n = Number(raw[key]);
        if (Number.isFinite(n)) out[key] = n;
      }
      return Object.keys(out).length ? out : null;
    }
    async function fetchRouteMaps() {
      let lastError;
      try {
        const data = await fetchJson("/api/v1/config");
        const rawDefault = data?.default_model ?? data?.defaultModel;
        const defaultModel = typeof rawDefault === "string" ? rawDefault.trim() : "";
        return { ...normalizeModelMaps(data || {}), loopControl: pickLoopControl(data), defaultModel };
      } catch (error) {
        lastError = error;
      }
      try {
        const [providersData, modelsData] = await Promise.all([
          fetchJson("/api/v1/providers"),
          fetchJson("/api/v1/models")
        ]);
        return {
          ...normalizeModelMaps({
            providersList: Array.isArray(providersData) ? providersData : providersData?.items || [],
            modelsList: modelsData?.items || []
          }),
          defaultModel: ""
        };
      } catch (error) {
        lastError = error;
      }
      throw lastError;
    }
    async function listDirectories(dirPath, signal) {
      const data = await fetchJson(`/api/v1/fs:browse?path=${encodeURIComponent(dirPath)}`, signal);
      return (Array.isArray(data?.entries) ? data.entries : []).filter((entry) => entry && entry.is_dir === true && typeof entry.name === "string").map((entry) => ({ name: entry.name, path: absoluteEntryPath(dirPath, entry) }));
    }
    async function listWorkspaces(signal) {
      if (!workspaceListingPromise) {
        workspaceListingPromise = (async () => listDirectories(joinPath(await resolveHomeDir(), "sessions"), signal))().finally(() => {
          workspaceListingPromise = null;
        });
      }
      return workspaceListingPromise;
    }
    function cacheSession(workspace, session) {
      sessionDirCache.set(session.name, {
        sessionDirPath: session.path,
        cwdName: cwdNameOf(workspace.name),
        workspaceName: workspace.name
      });
    }
    function describeWire(sessionId, agentName) {
      const cached = sessionDirCache.get(sessionId);
      if (!cached) return null;
      const agentPath = joinPath(joinPath(cached.sessionDirPath, "agents"), agentName);
      return {
        path: joinPath(agentPath, "wire.jsonl"),
        fileKey: wirePathOf(cached.workspaceName, sessionId, agentName),
        sessionId,
        agentName,
        isMain: agentName === "main",
        cwdName: cached.cwdName
      };
    }
    async function listAllWirePaths(signal) {
      const files = [];
      let failedDirs = 0;
      let workspaces;
      try {
        workspaces = await listWorkspaces(signal);
      } catch (error) {
        if (isAbort(error, signal)) throw error;
        return { files, failedDirs: 1 };
      }
      const sessions = [];
      await mapPool(workspaces, 8, async (workspace) => {
        let entries;
        try {
          entries = await listDirectories(workspace.path, signal);
        } catch (error) {
          if (isAbort(error, signal)) throw error;
          failedDirs += 1;
          return;
        }
        for (const session of entries) {
          if (!isSessionDirName(session.name)) continue;
          cacheSession(workspace, session);
          sessions.push({ workspace, session });
        }
      });
      await mapPool(sessions, 8, async ({ session }) => {
        let agents;
        try {
          agents = await listDirectories(joinPath(session.path, "agents"), signal);
        } catch (error) {
          if (isAbort(error, signal)) throw error;
          failedDirs += 1;
          return;
        }
        for (const agent of agents) {
          files.push({
            path: joinPath(agent.path, "wire.jsonl"),
            fileKey: wirePathOf(sessionDirCache.get(session.name).workspaceName, session.name, agent.name),
            sessionId: session.name,
            agentName: agent.name,
            isMain: agent.name === "main",
            cwdName: sessionDirCache.get(session.name).cwdName
          });
        }
      });
      return { files, failedDirs };
    }
    function resolveSessionWirePath(sessionId, agentName = "main", signal) {
      if (typeof sessionId !== "string" || !sessionId || /[/\\]|\.\./.test(sessionId) || typeof agentName !== "string" || !agentName || /[/\\]|\.\./.test(agentName)) return Promise.resolve(null);
      const cached = describeWire(sessionId, agentName);
      if (cached) return Promise.resolve(cached);
      if (sessionSearches.has(sessionId)) {
        return sessionSearches.get(sessionId).then(() => describeWire(sessionId, agentName));
      }
      const search = (async () => {
        let workspaces;
        try {
          workspaces = await listWorkspaces(signal);
        } catch (error) {
          if (isAbort(error, signal)) throw error;
          return null;
        }
        let found = false;
        await mapPool(workspaces, 8, async (workspace) => {
          if (found) return;
          let sessions;
          try {
            sessions = await listDirectories(workspace.path, signal);
          } catch (error) {
            if (isAbort(error, signal)) throw error;
            return;
          }
          for (const session of sessions) {
            if (!isSessionDirName(session.name)) continue;
            cacheSession(workspace, session);
            if (session.name === sessionId) found = true;
          }
        });
        return describeWire(sessionId, agentName);
      })().finally(() => {
        sessionSearches.delete(sessionId);
      });
      sessionSearches.set(sessionId, search);
      return search;
    }
    async function statWire(absPath, signal) {
      return withRequest(`/api/v1/fs:content?path=${encodeURIComponent(absPath)}`, { method: "HEAD", signal }, async (response) => {
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const rawSize = response.headers.get("content-length");
        const size = Number(rawSize);
        if (rawSize === null || !Number.isFinite(size) || size < 0) throw new Error("\u7F3A\u5C11\u6587\u4EF6\u5927\u5C0F content-length");
        const parsed = Date.parse(response.headers.get("last-modified") || "");
        return { size, mtimeMs: Number.isFinite(parsed) ? parsed : 0 };
      });
    }
    function validateContentRange(value, start2, endExclusive) {
      if (value === null || value === void 0 || value === "") return;
      const match = /^\s*bytes\s+(\d+)-(\d+)\/(\d+|\*)\s*$/i.exec(String(value));
      if (!match) throw new Error("Range Content-Range \u975E\u6CD5");
      const from = Number(match[1]);
      const to = Number(match[2]);
      const total = match[3] === "*" ? null : Number(match[3]);
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || total !== null && !Number.isSafeInteger(total)) {
        throw new Error("Range Content-Range \u975E\u6CD5");
      }
      if (from !== start2 || to !== endExclusive - 1) throw new Error("Range Content-Range \u533A\u95F4\u4E0D\u4E00\u81F4");
      if (total !== null && total < endExclusive) throw new Error("Range Content-Range \u603B\u957F\u4E0D\u8DB3");
    }
    async function readRange(absPath, start2, endExclusive, signal) {
      if (!Number.isInteger(start2) || !Number.isInteger(endExclusive) || start2 < 0 || endExclusive < start2) {
        throw new Error("Range \u53C2\u6570\u5FC5\u987B\u662F\u6709\u6548\u975E\u8D1F\u6574\u6570\u533A\u95F4");
      }
      if (endExclusive === start2) return new Uint8Array(0);
      const expected = endExclusive - start2;
      return withRequest(`/api/v1/fs:content?path=${encodeURIComponent(absPath)}`, {
        headers: { Range: `bytes=${start2}-${endExclusive - 1}`, Accept: "*/*" },
        signal
      }, async (response) => {
        if (response.status !== 200 && response.status !== 206) throw new Error(`HTTP ${response.status}`);
        if (response.status === 206) {
          validateContentRange(response.headers?.get?.("content-range") ?? null, start2, endExclusive);
          const buffer2 = await response.arrayBuffer();
          if (buffer2.byteLength !== expected) throw new Error("Range \u54CD\u5E94\u957F\u5EA6\u4E0D\u4E00\u81F4");
          return new Uint8Array(buffer2);
        }
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength < endExclusive) throw new Error("Range \u54CD\u5E94\u4E0D\u5B8C\u6574");
        rangeUnsupported = true;
        return new Uint8Array(buffer.slice(start2, endExclusive));
      });
    }
    async function readSessionCwd(sessionId, signal) {
      try {
        const wire = await resolveSessionWirePath(sessionId, "main", signal);
        if (!wire) return null;
        const sessionDir = sessionDirCache.get(sessionId)?.sessionDirPath;
        if (!sessionDir) return null;
        let notFound = false;
        const data = await withRequest(`/api/v1/fs:content?path=${encodeURIComponent(joinPath(sessionDir, "state.json"))}`, { signal }, async (response) => {
          if (!response.ok) {
            notFound = true;
            return null;
          }
          return unwrapData(await response.json());
        });
        if (notFound) return null;
        const cwd = typeof data?.cwd === "string" ? data.cwd : "";
        const segments = cwd.split(/[/\\]+/).filter(Boolean);
        const createdAt = Number(data?.createdAt);
        return {
          cwdName: segments.length ? segments[segments.length - 1] : "",
          title: typeof data?.title === "string" ? data.title.trim().slice(0, 200) : "",
          createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : null
        };
      } catch (error) {
        if (isAbort(error, signal)) return null;
        return null;
      }
    }
    async function readContextSummary(sessionId, signal) {
      if (typeof sessionId !== "string" || !sessionId || /[/\\]|\.\./.test(sessionId)) return null;
      try {
        const data = await fetchJson(`/api/v1/sessions/${encodeURIComponent(sessionId)}/context/summary?agent_id=main`, signal);
        const usedRaw = data?.tokens?.used;
        const maxRaw = data?.tokens?.max;
        const used = usedRaw === null || usedRaw === void 0 || usedRaw === "" ? NaN : Number(usedRaw);
        const max = maxRaw === null || maxRaw === void 0 || maxRaw === "" ? NaN : Number(maxRaw);
        if (!Number.isFinite(used) || !Number.isFinite(max) || max <= 0) return null;
        const groups = [];
        for (const item of Array.isArray(data?.groups) ? data.groups : []) {
          const tokens = Number(item?.tokens);
          const count = Number(item?.count);
          if (typeof item?.role === "string" && /^[a-z_]{1,32}$/.test(item.role) && Number.isFinite(tokens) && tokens >= 0) {
            groups.push({ role: item.role, tokens, count: Number.isFinite(count) && count >= 0 ? count : 0 });
          }
        }
        return { tokens: { used, max }, groups };
      } catch (error) {
        if (isAbort(error, signal)) throw error;
        return null;
      }
    }
    return {
      resolveHomeDir,
      getHomeDirSync: () => homeDir,
      fetchRouteMaps,
      readContextSummary,
      listAllWirePaths,
      resolveSessionWirePath,
      statWire,
      readRange,
      readSessionCwd,
      isRangeUnsupported: () => rangeUnsupported
    };
  }
  var init_kap_source = __esm({
    "src/usage-center/kap-source.js"() {
      init_session_files();
      init_pricing();
    }
  });

  // src/usage-center/wire-ledger.js
  function emptyDay() {
    return {
      b: [0, 0, 0, 0],
      subB: [0, 0, 0, 0],
      hours: {},
      models: {},
      modelCostNano: {},
      requests: 0,
      scopes: { turnMain: 0, turnSub: 0, session: 0, prediction: 0, unassigned: 0 },
      pricedTokens: 0,
      unpricedCount: 0,
      unreadableCount: 0,
      subTokens: 0,
      costNano: 0,
      api: {
        costNano: 0,
        pricedTokens: 0,
        bucketAmountsNano: { inputOther: 0, cacheRead: 0, output: 0 },
        models: [],
        calls: 0,
        unpricedCount: 0,
        unreadableCount: 0,
        cacheSavedNano: 0,
        peakCostNano: 0,
        offPeakCostNano: 0
      }
    };
  }
  function emptyCostByDay() {
    return {
      pricedNano: 0,
      groupNano: { mainTurn: 0, subagent: 0, background: 0 },
      pricedTokens: 0,
      hasUnpricedOrUnreadable: false
    };
  }
  function emptyTurn(turnId, startedAt = 0) {
    return {
      turnId,
      steps: 0,
      b: [0, 0, 0, 0],
      costNano: 0,
      unpricedCount: 0,
      unreadableCount: 0,
      pricedTokens: 0,
      hasSubscription: false,
      models: [],
      lastUsageTime: 0,
      startedAt
    };
  }
  function createFileState({ isMain = true, agentName = "main", sessionId = "" } = {}) {
    return {
      isMain: isMain === true,
      agentName,
      sessionId,
      offset: 0,
      openStep: null,
      lastConfigModelAlias: "",
      lastStepModelAlias: "",
      openTurns: {},
      settledTurnIds: {},
      idKeyOrder: [],
      lastStepKey: "",
      lastMainReqInput: null,
      lastMainReqTurnId: "",
      lastCompBegin: null,
      lastTurnMainTotalInput: null,
      summary: {
        daily: {},
        modelsTotal: {},
        sessionMain: {
          totalB: [0, 0, 0, 0],
          costNano: 0,
          preActivationCostNano: 0,
          unpricedCount: 0,
          unreadableCount: 0,
          settledTurnCount: 0,
          startedAt: null,
          lastEndedAt: null
        },
        turns: {},
        turnOrder: [],
        costByDay: {},
        idToTurn: {},
        context: {
          measuredTokens: null,
          measuredAt: 0,
          turnRecordedTokens: null,
          turnRecordedAt: 0,
          lastInputTokens: null,
          lastInputAt: 0,
          compactionTokensAfter: null,
          compactionAt: 0,
          compactionTokensBefore: null,
          lastRequestAt: 0,
          lastTurnPromptGapMs: null,
          lastCacheHitRatio: null,
          recentStepDeltas: [],
          lastModelAlias: "",
          lastModelAliasAt: 0,
          compactionCount: 0,
          totalCompactions: 0,
          lastCompactionSource: "",
          lastCompactionHadInstruction: false,
          lastCompactionDurationMs: null,
          lastKeptUserMessageCount: null,
          lastSummaryOutTokens: null,
          recentCompactions: [],
          turnInputDeltasAll: [],
          lastTurnPromptAt: 0
        },
        lastActivityAt: 0,
        unassignedCount: 0,
        corruptLineCount: 0
      }
    };
  }
  function wordAt(bytes, pos, end, word) {
    const n = word.length;
    if (pos + n > end) return false;
    for (let i = 1; i < n; i += 1) {
      if (bytes[pos + i] !== word[i]) return false;
    }
    return true;
  }
  function lastNewline(bytes) {
    return bytes.lastIndexOf(10);
  }
  function findToolCallId(bytes, start2, end) {
    const keyLen = WORD_TOOL_CALL_KEY.length;
    let pos = start2;
    while (pos < end) {
      const q = bytes.indexOf(34, pos);
      if (q < 0 || q + keyLen > end) break;
      if (wordAt(bytes, q, end, WORD_TOOL_CALL_KEY)) {
        const vStart = q + keyLen;
        const vEnd = bytes.indexOf(34, vStart);
        if (vEnd > vStart && vEnd - vStart <= 128) return decoder.decode(bytes.subarray(vStart, vEnd));
        return "";
      }
      pos = q + 1;
    }
    return "";
  }
  function recordIdTurn(state, key, turnId) {
    if (!state.isMain || !key || !turnId) return;
    if (!Array.isArray(state.idKeyOrder)) state.idKeyOrder = [];
    const map = state.summary.idToTurn && typeof state.summary.idToTurn === "object" ? state.summary.idToTurn : state.summary.idToTurn = {};
    if (!Object.hasOwn(map, key)) {
      state.idKeyOrder.push(key);
      while (state.idKeyOrder.length > MAX_ID_TURN_KEYS) {
        const oldest = state.idKeyOrder.shift();
        delete map[oldest];
      }
    }
    setOwnKey(map, key, String(turnId));
  }
  function isTargetLine(bytes, start2, end) {
    let pos = start2;
    let hasConfig = false;
    let hasModelAlias = false;
    while (pos < end) {
      const q = bytes.indexOf(34, pos);
      if (q < 0 || q >= end) break;
      if (q + 2 > end) break;
      const c = bytes[q + 1];
      if (c === 117) {
        if (wordAt(bytes, q, end, WORD_USAGE)) return true;
      } else if (c === 115) {
        if (wordAt(bytes, q, end, WORD_STEP_BEGIN) || wordAt(bytes, q, end, WORD_STEP_END)) return true;
      } else if (c === 116) {
        if (wordAt(bytes, q, end, WORD_TURN_ENDED) || wordAt(bytes, q, end, WORD_TURN_PROMPT) || wordAt(bytes, q, end, WORD_MEASURED) || wordAt(bytes, q, end, WORD_TURN_RECORDED)) return true;
      } else if (c === 99) {
        if (wordAt(bytes, q, end, WORD_COMPACTION) || wordAt(bytes, q, end, WORD_CONTEXT_CLEAR)) return true;
        if (wordAt(bytes, q, end, WORD_CONFIG)) hasConfig = true;
      } else if (c === 102) {
        if (wordAt(bytes, q, end, WORD_COMPACTION_BEGIN) || wordAt(bytes, q, end, WORD_COMPACTION_CANCEL)) return true;
      } else if (c === 109) {
        if (wordAt(bytes, q, end, WORD_MODEL_ALIAS)) hasModelAlias = true;
      } else if (c === 112) {
        if (wordAt(bytes, q, end, WORD_PROFILE_BIND)) return true;
      }
      if (hasConfig && hasModelAlias) return true;
      pos = q + 1;
    }
    return false;
  }
  function finiteTime2(value) {
    const time = Number(value);
    return Number.isFinite(time) && time > 0 ? time : null;
  }
  function isMainAgentEvent(obj) {
    return !(obj.agentId != null && obj.agentId !== "main");
  }
  function nonNegativeInteger(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  function addFour(target, source) {
    for (let index = 0; index < 4; index += 1) target[index] += source[index];
  }
  function totalFour(buckets) {
    return buckets[0] + buckets[1] + buckets[2] + buckets[3];
  }
  function addModel(models, modelKey, buckets) {
    let target = getOwnKey(models, modelKey);
    if (!target) target = setOwnKey(models, modelKey, [0, 0, 0, 0]);
    addFour(target, buckets);
  }
  function dayOf(summary, day) {
    let target = getOwnKey(summary.daily, day);
    if (!target) target = setOwnKey(summary.daily, day, emptyDay());
    return target;
  }
  function costDayOf(summary, day) {
    let target = getOwnKey(summary.costByDay, day);
    if (!target) target = setOwnKey(summary.costByDay, day, emptyCostByDay());
    return target;
  }
  function validEndedAt(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
  }
  function addTurnUsage(turn, buckets, cost, modelKey, time) {
    if (!(Number(turn.steps) > 0)) turn.steps = 1;
    turn.lastModel = modelKey;
    addFour(turn.b, buckets);
    turn.costNano += cost.kind === "priced" ? cost.costNano : 0;
    turn.pricedTokens += cost.kind === "priced" ? cost.pricedTokens : 0;
    if (cost.kind === "unpriced") turn.unpricedCount += 1;
    if (cost.kind === "unreadable") turn.unreadableCount += 1;
    if (cost.kind === "subscription") turn.hasSubscription = true;
    if (!turn.models.includes(modelKey)) turn.models.push(modelKey);
    if (time > (Number(turn.lastUsageTime) || 0)) turn.lastUsageTime = time;
  }
  function addLateTurnUsage(state, turnId, buckets, cost, modelKey, time, activationAt) {
    const main = state.summary.sessionMain;
    addFour(main.totalB, buckets);
    if (cost.kind === "priced") {
      main.costNano += cost.costNano;
      if (time < activationAt) main.preActivationCostNano += cost.costNano;
    }
    if (cost.kind === "unpriced") main.unpricedCount += 1;
    if (cost.kind === "unreadable") main.unreadableCount += 1;
    const turn = getOwnKey(state.summary.turns, turnId);
    if (turn) {
      addFour(turn.b, buckets);
      if (cost.kind === "priced") {
        turn.costNano += cost.costNano;
        turn.pricedTokens += cost.pricedTokens;
      }
      if (cost.kind === "unpriced") turn.unpricedCount += 1;
      if (cost.kind === "unreadable") turn.unreadableCount += 1;
      if (cost.kind === "subscription") turn.hasSubscription = true;
      if (!turn.models.includes(modelKey)) turn.models.push(modelKey);
    }
  }
  function settleTurn(state, turnId, endedAtValue, reason = "", implicitClosed = false, ctx = {}) {
    if (getOwnKey(state.settledTurnIds, turnId) === 1) return;
    setOwnKey(state.settledTurnIds, turnId, 1);
    const open = getOwnKey(state.openTurns, turnId) || emptyTurn(turnId);
    const endedAt = validEndedAt(endedAtValue);
    const turn = {
      turnId,
      settled: true,
      implicitClosed: implicitClosed === true,
      reason: typeof reason === "string" ? reason : "",
      endedAt,
      steps: Number(open.steps) || 0,
      b: [...open.b],
      costNano: open.costNano,
      unpricedCount: open.unpricedCount,
      unreadableCount: open.unreadableCount,
      pricedTokens: open.pricedTokens,
      hasSubscription: open.hasSubscription,
      models: [...open.models]
    };
    if (state.isMain) {
      setOwnKey(state.summary.turns, turnId, turn);
      state.summary.turnOrder.push(turnId);
      const main = state.summary.sessionMain;
      main.settledTurnCount += 1;
      addFour(main.totalB, turn.b);
      main.costNano += turn.costNano;
      const activationAt = Number.isFinite(ctx.activationAt) ? ctx.activationAt : 0;
      if (endedAt !== null && endedAt < activationAt) main.preActivationCostNano += turn.costNano;
      main.unpricedCount += turn.unpricedCount;
      main.unreadableCount += turn.unreadableCount;
      if (endedAt !== null && (main.lastEndedAt === null || endedAt > main.lastEndedAt)) main.lastEndedAt = endedAt;
      while (state.summary.turnOrder.length > MAX_TURN_WINDOW) {
        const oldest = state.summary.turnOrder.shift();
        delete state.summary.turns[oldest];
      }
    }
    delete state.openTurns[turnId];
  }
  function implicitlyCloseOlderTurns(state, nextTurnId, time, ctx) {
    const nextNumber = Number(nextTurnId);
    if (!Number.isFinite(nextNumber)) return;
    for (const turnId of Object.keys(state.openTurns)) {
      const number = Number(turnId);
      if (!Number.isFinite(number) || number >= nextNumber) continue;
      const open = getOwnKey(state.openTurns, turnId);
      settleTurn(state, turnId, open?.lastUsageTime || time, "", true, ctx);
    }
  }
  function handleStep(state, obj, ctx) {
    const event2 = obj?.event;
    if (!event2 || typeof event2 !== "object") return;
    const type = event2.type;
    if (type !== "step.begin" && type !== "step.end") return;
    if (event2.turnId === null || event2.turnId === void 0) return;
    if (state.isMain && !isMainAgentEvent(obj)) return;
    const turnId = String(event2.turnId);
    const time = finiteTime2(event2.time) || finiteTime2(obj.time) || 0;
    if (typeof event2.model === "string" && event2.model) state.lastStepModelAlias = event2.model;
    if (type === "step.begin") {
      implicitlyCloseOlderTurns(state, turnId, time, ctx);
      const stepNumber = Number(event2.step) || 0;
      const stepKey = `${turnId}:${stepNumber}`;
      state.openStep = { turnId, step: stepNumber, startedAt: time };
      recordIdTurn(state, typeof event2.uuid === "string" ? event2.uuid : "", turnId);
      if (state.lastStepKey !== stepKey) {
        state.lastStepKey = stepKey;
        if (!getOwnKey(state.settledTurnIds, turnId)) {
          let open = getOwnKey(state.openTurns, turnId);
          if (!open) open = setOwnKey(state.openTurns, turnId, emptyTurn(turnId, time));
          open.steps = (Number(open.steps) || 0) + 1;
        }
      }
      if (state.isMain) {
        const main = state.summary.sessionMain;
        if (time > 0 && (main.startedAt === null || time < main.startedAt)) main.startedAt = time;
      }
    } else if (state.openStep && state.openStep.turnId === turnId) {
      state.openStep = null;
    }
  }
  function rawBucketsAreInvalid(usage) {
    if (!usage || typeof usage !== "object" || Array.isArray(usage)) return false;
    return USAGE_VALUE_KEYS.some((key) => {
      if (!Object.hasOwn(usage, key)) return false;
      const value = usage[key];
      return typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value);
    });
  }
  function handleUsage(state, obj, ctx) {
    const time = finiteTime2(obj.time);
    if (time === null) {
      state.summary.corruptLineCount += 1;
      return;
    }
    const rawInvalid = rawBucketsAreInvalid(obj.usage);
    const normalized = normalizeUsage(obj.usage);
    const buckets = rawInvalid ? [NaN, NaN, NaN, NaN] : [normalized.inputTokens, normalized.cacheReadTokens, normalized.cacheCreationTokens, normalized.outputTokens];
    const rawModel = typeof obj.model === "string" ? obj.model : "";
    const modelKey = modelKeyOf(rawModel, state.lastConfigModelAlias || state.lastStepModelAlias) || "unknown";
    const classify = typeof ctx.classifyUsage === "function" ? ctx.classifyUsage : () => ({ kind: "unreadable", costNano: 0, pricedTokens: 0 });
    const cost = rawInvalid ? { kind: "unreadable", costNano: 0, pricedTokens: 0 } : classify(modelKey, buckets, time) || { kind: "unreadable", costNano: 0, pricedTokens: 0 };
    const isMainAgent = obj.agentId ? obj.agentId === "main" : state.isMain;
    const requestedScope = obj.usageScope;
    let scopeKey;
    let turnId = "";
    if (requestedScope === "session") scopeKey = "session";
    else if (requestedScope === "prediction") scopeKey = "prediction";
    else if (state.openStep) {
      turnId = String(state.openStep.turnId);
      scopeKey = isMainAgent ? "turnMain" : "turnSub";
    } else {
      scopeKey = "unassigned";
      state.summary.unassignedCount += 1;
    }
    const dayKey = usageDayKey(new Date(time));
    const day = dayOf(state.summary, dayKey);
    const validBuckets2 = buckets.every((value) => Number.isSafeInteger(value) && value >= 0);
    const countedBuckets = validBuckets2 ? buckets : [0, 0, 0, 0];
    addFour(day.b, countedBuckets);
    day.requests += 1;
    day.scopes[scopeKey] += 1;
    addModel(day.models, modelKey, countedBuckets);
    addModel(state.summary.modelsTotal, modelKey, countedBuckets);
    if (!Array.isArray(day.subB)) day.subB = [0, 0, 0, 0];
    if (!day.hours || typeof day.hours !== "object") day.hours = {};
    if (!day.modelCostNano || typeof day.modelCostNano !== "object") day.modelCostNano = {};
    const hourKey = String(new Date(time).getHours());
    if (!getOwnKey(day.hours, hourKey)) setOwnKey(day.hours, hourKey, { b: [0, 0, 0, 0], costNano: 0 });
    addFour(day.hours[hourKey].b, countedBuckets);
    if (!isMainAgent) day.subTokens += totalFour(countedBuckets);
    const costDay = costDayOf(state.summary, dayKey);
    if (cost.kind === "priced") {
      day.costNano += cost.costNano;
      day.pricedTokens += cost.pricedTokens;
      day.api.costNano += cost.costNano;
      day.api.pricedTokens += cost.pricedTokens;
      day.api.calls += 1;
      day.api.cacheSavedNano = (Number(day.api.cacheSavedNano) || 0) + (Number(cost.cacheSavedNano) || 0);
      if (cost.isPeak) day.api.peakCostNano = (Number(day.api.peakCostNano) || 0) + cost.costNano;
      else day.api.offPeakCostNano = (Number(day.api.offPeakCostNano) || 0) + cost.costNano;
      day.hours[hourKey].costNano += cost.costNano;
      setOwnKey(day.modelCostNano, modelKey, (Number(getOwnKey(day.modelCostNano, modelKey)) || 0) + cost.costNano);
      day.api.bucketAmountsNano.inputOther += cost.bucketCostNano?.inputOther || 0;
      day.api.bucketAmountsNano.cacheRead += cost.bucketCostNano?.cacheRead || 0;
      day.api.bucketAmountsNano.output += cost.bucketCostNano?.output || 0;
      if (!day.api.models.includes(modelKey)) day.api.models.push(modelKey);
      costDay.pricedNano += cost.costNano;
      costDay.pricedTokens += cost.pricedTokens;
      const group = scopeKey === "turnMain" ? "mainTurn" : scopeKey === "turnSub" ? "subagent" : "background";
      costDay.groupNano[group] += cost.costNano;
    } else if (cost.kind === "unpriced") {
      day.unpricedCount += 1;
      day.api.unpricedCount += 1;
      costDay.hasUnpricedOrUnreadable = true;
    } else if (cost.kind === "unreadable") {
      day.unreadableCount += 1;
      day.api.unreadableCount += 1;
      costDay.hasUnpricedOrUnreadable = true;
    } else if (cost.kind === "subscription") {
      addFour(day.subB, countedBuckets);
    }
    state.summary.lastActivityAt = Math.max(state.summary.lastActivityAt, time);
    if (scopeKey === "turnMain") {
      const ctxSummary = state.summary.context;
      const reqIn = countedBuckets[0] + countedBuckets[1] + countedBuckets[2];
      const isNewerRequest = time >= (Number(ctxSummary.lastRequestAt) || 0);
      if (validBuckets2 && reqIn > 0 && isNewerRequest) {
        const hadPrevMainRequest = Number(ctxSummary.lastRequestAt) > 0;
        ctxSummary.lastRequestAt = time;
        ctxSummary.lastCacheHitRatio = hadPrevMainRequest ? countedBuckets[1] / reqIn : null;
        const prevReqIn = Number(state.lastMainReqInput);
        if (state.lastMainReqTurnId === turnId && Number.isFinite(prevReqIn) && prevReqIn > 0 && reqIn > prevReqIn) {
          const deltas = Array.isArray(ctxSummary.recentStepDeltas) ? ctxSummary.recentStepDeltas : [];
          deltas.push(reqIn - prevReqIn);
          while (deltas.length > 30) deltas.shift();
          ctxSummary.recentStepDeltas = deltas;
        }
        state.lastMainReqInput = reqIn;
        state.lastMainReqTurnId = turnId;
        if (state.lastTurnMainTotalInput !== null && reqIn > state.lastTurnMainTotalInput) {
          const allDeltas = Array.isArray(ctxSummary.turnInputDeltasAll) ? ctxSummary.turnInputDeltasAll : [];
          allDeltas.push(reqIn - state.lastTurnMainTotalInput);
          while (allDeltas.length > 30) allDeltas.shift();
          ctxSummary.turnInputDeltasAll = allDeltas;
        }
        state.lastTurnMainTotalInput = reqIn;
        if (modelKey && modelKey !== "__secondary__" && time >= (Number(ctxSummary.lastModelAliasAt) || 0)) {
          ctxSummary.lastModelAlias = modelKey;
          ctxSummary.lastModelAliasAt = time;
        }
      }
    }
    if (requestedScope !== "session" && requestedScope !== "prediction" && isMainAgent) {
      const ctxSummary = state.summary.context;
      if (validBuckets2 && time >= (Number(ctxSummary.lastInputAt) || 0)) {
        ctxSummary.lastInputTokens = buckets[0] + buckets[1] + buckets[2];
        ctxSummary.lastInputAt = time;
      }
      const main = state.summary.sessionMain;
      if (main.startedAt === null || time < main.startedAt) main.startedAt = time;
    }
    if (turnId && isMainAgent) {
      if (getOwnKey(state.settledTurnIds, turnId) === 1) {
        const activationAt = Number.isFinite(ctx.activationAt) ? ctx.activationAt : 0;
        addLateTurnUsage(state, turnId, countedBuckets, cost, modelKey, time, activationAt);
      } else {
        let turn = getOwnKey(state.openTurns, turnId);
        if (!turn) turn = setOwnKey(state.openTurns, turnId, emptyTurn(turnId, time));
        addTurnUsage(turn, countedBuckets, cost, modelKey, time);
      }
    }
  }
  function handleContext(state, obj) {
    const time = finiteTime2(obj.time) || 0;
    const context = state.summary.context;
    const isMainEvent = state.isMain && isMainAgentEvent(obj);
    if (obj.type === "token_counting.measured") {
      if (isMainEvent) {
        const tokens = nonNegativeInteger(obj.tokens ?? obj.measuredTokens);
        if (tokens !== null) {
          context.measuredTokens = tokens;
          context.measuredAt = time;
        }
      }
    } else if (obj.type === "token_counting.turn_recorded") {
      if (isMainEvent) {
        const tokens = nonNegativeInteger(obj.tokens ?? obj.turnRecordedTokens);
        if (tokens !== null) {
          context.turnRecordedTokens = tokens;
          context.turnRecordedAt = time;
        }
      }
    } else if (obj.type === "full_compaction.begin") {
      if (isMainEvent) {
        state.lastCompBegin = {
          at: time,
          source: typeof obj.source === "string" ? obj.source : "",
          hasInstr: Boolean(typeof obj.instruction === "string" && obj.instruction.trim())
        };
      }
    } else if (obj.type === "full_compaction.cancel") {
      if (isMainEvent) state.lastCompBegin = null;
    } else if (obj.type === "context.clear") {
      if (isMainEvent) {
        context.compactionCount = 0;
        context.compactionAt = 0;
        context.measuredTokens = null;
        context.measuredAt = 0;
        context.turnRecordedTokens = null;
        context.turnRecordedAt = 0;
        context.lastInputTokens = null;
        context.lastInputAt = 0;
        context.compactionTokensAfter = null;
        context.compactionTokensBefore = null;
        context.recentStepDeltas = [];
        context.turnInputDeltasAll = [];
        context.lastRequestAt = 0;
        context.lastTurnPromptGapMs = null;
        context.lastCacheHitRatio = null;
        context.lastTurnPromptAt = 0;
        context.lastCompactionSource = "";
        context.lastCompactionHadInstruction = false;
        context.lastCompactionDurationMs = null;
        context.lastKeptUserMessageCount = null;
        context.lastSummaryOutTokens = null;
        state.lastTurnMainTotalInput = null;
        state.lastCompBegin = null;
      }
    } else if (obj.type === "context.apply_compaction") {
      if (isMainEvent) {
        const tokens = nonNegativeInteger(obj.tokensAfter);
        if (tokens !== null) {
          context.compactionTokensAfter = tokens;
          context.compactionAt = time;
        }
        const before = nonNegativeInteger(obj.tokensBefore);
        if (before !== null) context.compactionTokensBefore = before;
        context.compactionCount = (Number(context.compactionCount) || 0) + 1;
        context.totalCompactions = (Number(context.totalCompactions) || 0) + 1;
        context.lastKeptUserMessageCount = nonNegativeInteger(obj.keptUserMessageCount);
        context.lastSummaryOutTokens = nonNegativeInteger(obj.summaryOutputTokens);
        const begin = state.lastCompBegin;
        let durationMs = null;
        if (begin && begin.at > 0 && time >= begin.at && time - begin.at <= 12e5) {
          durationMs = Math.round(time - begin.at);
          context.lastCompactionSource = begin.source || "unknown";
          context.lastCompactionHadInstruction = begin.hasInstr === true;
        } else {
          context.lastCompactionSource = "unknown";
          context.lastCompactionHadInstruction = false;
        }
        context.lastCompactionDurationMs = durationMs;
        const recent = Array.isArray(context.recentCompactions) ? context.recentCompactions : [];
        recent.push({
          time,
          tokensBefore: before ?? null,
          tokensAfter: tokens ?? null,
          keptUsers: context.lastKeptUserMessageCount,
          source: context.lastCompactionSource,
          durationMs
        });
        while (recent.length > 12) recent.shift();
        context.recentCompactions = recent;
        state.lastCompBegin = null;
      }
    }
  }
  function processObject(state, obj, ctx) {
    if (!obj || typeof obj !== "object") return;
    if (obj.type === "context.append_loop_event") {
      handleStep(state, obj, ctx);
    } else if (obj.type === "usage.record" && obj.usage && typeof obj.usage === "object") {
      handleUsage(state, obj, ctx);
    } else if (obj.type === "turn.ended" && obj.turnId !== null && obj.turnId !== void 0) {
      if (!state.isMain || isMainAgentEvent(obj)) {
        settleTurn(state, String(obj.turnId), obj.time, obj.reason || "", false, ctx);
      }
    } else if (obj.type === "turn.prompt" && obj.turnId !== null && obj.turnId !== void 0) {
      if (!state.isMain || isMainAgentEvent(obj)) {
        implicitlyCloseOlderTurns(state, String(obj.turnId), finiteTime2(obj.time) || 0, ctx);
        if (state.isMain) {
          const t2 = finiteTime2(obj.time) || 0;
          const ctxSummary = state.summary.context;
          const prevPromptAt = Number(ctxSummary.lastTurnPromptAt) || 0;
          if (t2 > 0 && t2 > prevPromptAt) {
            const prevReqAt = Number(ctxSummary.lastRequestAt) || 0;
            ctxSummary.lastTurnPromptGapMs = prevReqAt > 0 ? Math.max(0, t2 - prevReqAt) : null;
            ctxSummary.lastTurnPromptAt = Math.max(prevPromptAt, t2);
          }
        }
      }
    } else if (obj.type === "config.update") {
      if ((!state.isMain || isMainAgentEvent(obj)) && typeof obj.modelAlias === "string" && obj.modelAlias) {
        state.lastConfigModelAlias = obj.modelAlias;
        if (state.isMain) {
          state.summary.context.lastModelAlias = obj.modelAlias;
          state.summary.context.lastModelAliasAt = Math.max(
            Number(state.summary.context.lastModelAliasAt) || 0,
            finiteTime2(obj.time) || 0
          );
        }
      }
    } else if (obj.type === "profile.bind") {
      if (state.isMain && isMainAgentEvent(obj) && typeof obj.modelAlias === "string" && obj.modelAlias) {
        state.lastConfigModelAlias = obj.modelAlias;
        const t2 = finiteTime2(obj.time) || 0;
        const prevAt = Number(state.summary.context.lastModelAliasAt) || 0;
        if (!state.summary.context.lastModelAlias || t2 > 0 && t2 >= prevAt) {
          state.summary.context.lastModelAlias = obj.modelAlias;
          state.summary.context.lastModelAliasAt = t2 > 0 ? t2 : prevAt;
        }
      }
    } else {
      handleContext(state, obj);
    }
  }
  function ingestChunk(state, chunk, ctx = {}) {
    const bytes = typeof chunk === "string" ? encoder.encode(chunk) : chunk;
    if (!(bytes instanceof Uint8Array)) return { state, bytesConsumed: 0 };
    const newline = lastNewline(bytes);
    if (newline < 0) return { state, bytesConsumed: 0 };
    const completeEnd = newline + 1;
    let start2 = 0;
    for (let index = bytes.indexOf(10, start2); index >= 0 && index < completeEnd; index = bytes.indexOf(10, index + 1)) {
      if (isTargetLine(bytes, start2, index)) {
        try {
          const text = decoder.decode(bytes.subarray(start2, index));
          processObject(state, JSON.parse(text), ctx);
        } catch {
          state.summary.corruptLineCount += 1;
        }
      } else if (state.isMain && state.openStep) {
        const tcid = findToolCallId(bytes, start2, index);
        if (tcid) recordIdTurn(state, tcid, state.openStep.turnId);
      }
      start2 = index + 1;
    }
    state.offset += completeEnd;
    return { state, bytesConsumed: completeEnd };
  }
  function emptyKpis() {
    return { b: [0, 0, 0, 0], totalTokens: 0, effectiveTokens: 0, costNano: 0, cacheSavedNano: 0, requests: 0, cacheHitPercent: null, avgTokensPerRequest: null, subagentTokens: 0, mainSessionTokens: 0, unpricedCount: 0, unreadableCount: 0 };
  }
  function finalizeKpis(kpis) {
    kpis.totalTokens = totalFour(kpis.b);
    kpis.effectiveTokens = kpis.b[0] + kpis.b[2] + kpis.b[3];
    const input = kpis.b[0] + kpis.b[1] + kpis.b[2];
    kpis.cacheHitPercent = input > 0 ? kpis.b[1] / input * 100 : null;
    kpis.avgTokensPerRequest = kpis.requests > 0 ? kpis.totalTokens / kpis.requests : null;
    kpis.mainSessionTokens = Math.max(0, kpis.totalTokens - (Number(kpis.subagentTokens) || 0));
    return kpis;
  }
  function addDayToKpis(kpis, day) {
    addFour(kpis.b, day?.b || [0, 0, 0, 0]);
    kpis.subagentTokens = (Number(kpis.subagentTokens) || 0) + (Number(day?.subTokens) || 0);
    kpis.requests += Number(day?.requests) || 0;
    kpis.costNano += Number(day?.costNano) || 0;
    kpis.cacheSavedNano = (Number(kpis.cacheSavedNano) || 0) + (Number(day?.api?.cacheSavedNano) || 0);
    kpis.unpricedCount = (Number(kpis.unpricedCount) || 0) + (Number(day?.unpricedCount) || 0);
    kpis.unreadableCount = (Number(kpis.unreadableCount) || 0) + (Number(day?.unreadableCount) || 0);
  }
  function inRange(day, fromDay, toDay) {
    return (!fromDay || day >= fromDay) && (!toDay || day <= toDay);
  }
  function emptyHero() {
    return {
      costNano: 0,
      pricedTokens: 0,
      bucketAmountsNano: { inputOther: 0, cacheRead: 0, output: 0 },
      models: [],
      calls: 0,
      unpricedCount: 0,
      unreadableCount: 0,
      cacheSavedNano: 0,
      peakCostNano: 0,
      offPeakCostNano: 0
    };
  }
  function recentDayKeysEndingAt(endDay, limit, floorDay) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(endDay || ""));
    if (!match) return [];
    const endUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const keys = [];
    for (let i = 0; i < limit; i += 1) {
      const date = new Date(endUtc - i * 864e5);
      const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
      if (floorDay && key < floorDay) break;
      keys.push(key);
    }
    return keys.reverse();
  }
  function emptySessionCost() {
    return {
      costNano: 0,
      pricedTokens: 0,
      partial: false,
      subB: [0, 0, 0, 0],
      groupNano: { mainTurn: 0, subagent: 0, background: 0 },
      active: false,
      cwdName: ""
    };
  }
  function mergeSummaries(inputRecords, options = {}) {
    const records = Array.isArray(inputRecords) ? inputRecords : [];
    const summaries = records.map((record) => ({
      record,
      summary: record?.summary || record?.state?.summary || null
    })).filter((entry) => entry.summary && typeof entry.summary === "object");
    const allDays = [...new Set(summaries.flatMap(({ summary }) => Object.keys(summary.daily || {})))].sort();
    const todayKey2 = typeof options.todayKey === "string" && options.todayKey ? options.todayKey : usageDayKey(/* @__PURE__ */ new Date());
    const fromDay = options.fromDay || allDays[0] || todayKey2;
    const toDay = options.toDay || allDays[allDays.length - 1] || todayKey2;
    const range = fromDay <= toDay ? { fromDay, toDay } : { fromDay: toDay, toDay: fromDay };
    const rangeKpis = emptyKpis();
    const prevRangeKpis = emptyKpis();
    const allTimeKpis = emptyKpis();
    const hasPrevious = options.prevFromDay != null && options.prevToDay != null;
    const todayDeepseek = emptyHero();
    const models = /* @__PURE__ */ new Map();
    const modelCosts = /* @__PURE__ */ new Map();
    const hourBuckets = Array.from({ length: 24 }, () => ({ b: [0, 0, 0, 0], costNano: 0 }));
    const scopeTable = { turnMain: 0, turnSub: 0, session: 0, prediction: 0, unassigned: 0 };
    const sessions = /* @__PURE__ */ new Map();
    const allSessionIds = /* @__PURE__ */ new Set();
    const readSessionIds = /* @__PURE__ */ new Set();
    for (const { record } of summaries) {
      const sessionId = String(record?.sessionId || "");
      if (sessionId) readSessionIds.add(sessionId);
    }
    for (const record of records) {
      const sid = String(record?.sessionId || record?.state?.sessionId || "");
      if (sid) allSessionIds.add(sid);
    }
    if (Array.isArray(options.discoveredSessionIds)) {
      for (const sid of options.discoveredSessionIds) {
        const text = String(sid || "");
        if (text) allSessionIds.add(text);
      }
    }
    for (const { record, summary } of summaries) {
      const sessionId = String(record?.sessionId || "");
      let session = sessions.get(sessionId);
      if (!session) {
        session = emptySessionCost();
        session.cwdName = typeof record?.cwdName === "string" ? record.cwdName : "";
        sessions.set(sessionId, session);
      }
      for (const [dayKey, day] of Object.entries(summary.daily || {})) {
        addDayToKpis(allTimeKpis, day);
        const selected = inRange(dayKey, range.fromDay, range.toDay);
        if (selected) {
          addDayToKpis(rangeKpis, day);
          for (const scope of SCOPES2) scopeTable[scope] += Number(day?.scopes?.[scope]) || 0;
          for (const [model, buckets] of Object.entries(day.models || {})) {
            if (!models.has(model)) models.set(model, [0, 0, 0, 0]);
            addFour(models.get(model), buckets);
          }
          for (const [model, nano] of Object.entries(day.modelCostNano || {})) {
            modelCosts.set(model, (modelCosts.get(model) || 0) + (Number(nano) || 0));
          }
          for (const [hourStr, cell] of Object.entries(day.hours || {})) {
            const hour = Number(hourStr);
            if (!Number.isInteger(hour) || hour < 0 || hour >= 24 || !cell) continue;
            addFour(hourBuckets[hour].b, cell.b || [0, 0, 0, 0]);
            hourBuckets[hour].costNano += Number(cell.costNano) || 0;
          }
          if (Array.isArray(day.subB)) addFour(session.subB, day.subB);
          if ((Number(day?.requests) || 0) > 0) session.active = true;
        }
        if (hasPrevious && inRange(dayKey, options.prevFromDay, options.prevToDay)) addDayToKpis(prevRangeKpis, day);
      }
      for (const [dayKey, cost] of Object.entries(summary.costByDay || {})) {
        if (!inRange(dayKey, range.fromDay, range.toDay)) continue;
        session.active = true;
        session.groupNano.mainTurn += Number(cost?.groupNano?.mainTurn) || 0;
        session.groupNano.subagent += Number(cost?.groupNano?.subagent) || 0;
        session.groupNano.background += Number(cost?.groupNano?.background) || 0;
        session.pricedTokens += Number(cost?.pricedTokens) || 0;
        session.partial ||= cost?.hasUnpricedOrUnreadable === true;
      }
      const api = getOwnKey(summary.daily || {}, todayKey2)?.api;
      if (api) {
        todayDeepseek.costNano += Number(api.costNano) || 0;
        todayDeepseek.pricedTokens += Number(api.pricedTokens) || 0;
        todayDeepseek.calls += Number(api.calls) || 0;
        todayDeepseek.unpricedCount += Number(api.unpricedCount) || 0;
        todayDeepseek.unreadableCount += Number(api.unreadableCount) || 0;
        todayDeepseek.cacheSavedNano += Number(api.cacheSavedNano) || 0;
        todayDeepseek.peakCostNano += Number(api.peakCostNano) || 0;
        todayDeepseek.offPeakCostNano += Number(api.offPeakCostNano) || 0;
        for (const key of ["inputOther", "cacheRead", "output"]) {
          todayDeepseek.bucketAmountsNano[key] += Number(api.bucketAmountsNano?.[key]) || 0;
        }
        for (const model of Array.isArray(api.models) ? api.models : []) {
          if (!todayDeepseek.models.includes(model)) todayDeepseek.models.push(model);
        }
      }
    }
    todayDeepseek.models.sort();
    finalizeKpis(rangeKpis);
    finalizeKpis(prevRangeKpis);
    finalizeKpis(allTimeKpis);
    const selectedDays = allDays.filter((day) => inRange(day, range.fromDay, range.toDay));
    let dayKeys = listDayKeysBetween(range.fromDay, range.toDay);
    if (dayKeys.length === 0) {
      dayKeys = recentDayKeysEndingAt(range.toDay, 366, range.fromDay);
    } else if (!options.fromDay && !options.toDay && allDays.length > dayKeys.length) {
      dayKeys = selectedDays.length > 366 ? selectedDays.slice(-366) : dayKeys;
    }
    const dailySeries = dayKeys.map((dayKey) => {
      const kpis = emptyKpis();
      const dayModels = /* @__PURE__ */ new Map();
      for (const { summary } of summaries) {
        const day = getOwnKey(summary.daily || {}, dayKey);
        if (!day) continue;
        addDayToKpis(kpis, day);
        for (const [model, buckets] of Object.entries(day.models || {})) {
          if (!dayModels.has(model)) dayModels.set(model, [0, 0, 0, 0]);
          addFour(dayModels.get(model), buckets);
        }
      }
      finalizeKpis(kpis);
      return {
        day: dayKey,
        b: kpis.b,
        totalTokens: kpis.totalTokens,
        effectiveTokens: kpis.effectiveTokens,
        costNano: kpis.costNano,
        requests: kpis.requests,
        cacheHitPercent: kpis.cacheHitPercent,
        avgTokens: kpis.avgTokensPerRequest,
        hasData: kpis.requests > 0,
        models: [...dayModels].map(([model, b]) => ({ model, totalTokens: totalFour(b), b })).sort((a, b) => b.totalTokens - a.totalTokens || a.model.localeCompare(b.model))
      };
    });
    const modelsTable = [...models].map(([model, b]) => ({ model, b, totalTokens: totalFour(b), costNano: modelCosts.get(model) || 0 })).sort((a, b) => b.totalTokens - a.totalTokens || a.model.localeCompare(b.model));
    const topLimit = Number.isInteger(options.topLimit) && options.topLimit > 0 ? options.topLimit : 5;
    const candidates = [];
    let excludedCount = 0;
    for (const [sessionId, session] of sessions) {
      session.costNano = session.groupNano.mainTurn + session.groupNano.subagent + session.groupNano.background;
      if (session.costNano > 0) {
        candidates.push({ sessionId, ...session });
      } else if (session.active && session.partial) {
        excludedCount += 1;
      }
    }
    candidates.sort((a, b) => b.costNano - a.costNano || (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0));
    const items = candidates.slice(0, topLimit).map((session) => ({
      sessionId: session.sessionId,
      shortId: (session.sessionId.startsWith("session_") ? session.sessionId.slice(8) : session.sessionId).slice(0, 8),
      cwdName: session.cwdName,
      costNano: session.costNano,
      pricedTokens: session.pricedTokens,
      partial: session.partial,
      groupNano: { ...session.groupNano }
    }));
    const subItems = [...sessions.entries()].map(([sessionId, s]) => ({ sessionId, session: s, subTokens: totalFour(s.subB) })).filter((entry) => entry.subTokens > 0).sort((a, b) => b.subTokens - a.subTokens || a.sessionId.localeCompare(b.sessionId)).slice(0, topLimit).map(({ sessionId, session, subTokens }) => ({
      sessionId,
      shortId: (sessionId.startsWith("session_") ? sessionId.slice(8) : sessionId).slice(0, 8),
      cwdName: session.cwdName,
      subTokens,
      subEffectiveTokens: session.subB[0] + session.subB[2] + session.subB[3],
      subB: [...session.subB]
    }));
    const hourlySeries = hourBuckets.map((cell, hour) => ({
      hour,
      b: cell.b,
      totalTokens: totalFour(cell.b),
      effectiveTokens: cell.b[0] + cell.b[2] + cell.b[3],
      costNano: cell.costNano,
      hasData: totalFour(cell.b) > 0
    }));
    return {
      todayKey: todayKey2,
      range,
      hasData: rangeKpis.requests > 0,
      rangeKpis,
      prevRangeKpis,
      allTimeKpis,
      bucketTotals: [...rangeKpis.b],
      dailySeries,
      hourlySeries,
      todayDeepseek,
      modelsTable,
      scopeTable,
      topSubscriptionSessions: { items: subItems },
      topSessions: {
        items,
        totalSessions: allSessionIds.size,
        readSessions: readSessionIds.size,
        // 失败未读取会话与已读取但因未计价未入榜会话互不相交，未计入总数为两者之和
        excludedCount: excludedCount + Math.max(0, allSessionIds.size - readSessionIds.size),
        failedSessions: Math.max(0, allSessionIds.size - readSessionIds.size)
      }
    };
  }
  var encoder, decoder, toCodes, WORD_USAGE, WORD_STEP_BEGIN, WORD_STEP_END, WORD_TURN_ENDED, WORD_TURN_PROMPT, WORD_MEASURED, WORD_TURN_RECORDED, WORD_COMPACTION, WORD_COMPACTION_BEGIN, WORD_COMPACTION_CANCEL, WORD_CONTEXT_CLEAR, WORD_CONFIG, WORD_PROFILE_BIND, WORD_MODEL_ALIAS, WORD_TOOL_CALL_KEY, MAX_ID_TURN_KEYS, SCOPES2, USAGE_VALUE_KEYS;
  var init_wire_ledger = __esm({
    "src/usage-center/wire-ledger.js"() {
      init_metrics();
      init_contracts();
      encoder = new TextEncoder();
      decoder = new TextDecoder("utf-8");
      toCodes = (s) => Array.from(s, (ch) => ch.charCodeAt(0));
      WORD_USAGE = toCodes('"usage.record"');
      WORD_STEP_BEGIN = toCodes('"step.begin"');
      WORD_STEP_END = toCodes('"step.end"');
      WORD_TURN_ENDED = toCodes('"turn.ended"');
      WORD_TURN_PROMPT = toCodes('"turn.prompt"');
      WORD_MEASURED = toCodes('"token_counting.measured"');
      WORD_TURN_RECORDED = toCodes('"token_counting.turn_recorded"');
      WORD_COMPACTION = toCodes('"context.apply_compaction"');
      WORD_COMPACTION_BEGIN = toCodes('"full_compaction.begin"');
      WORD_COMPACTION_CANCEL = toCodes('"full_compaction.cancel"');
      WORD_CONTEXT_CLEAR = toCodes('"context.clear"');
      WORD_CONFIG = toCodes('"config.update"');
      WORD_PROFILE_BIND = toCodes('"profile.bind"');
      WORD_MODEL_ALIAS = toCodes('"modelAlias"');
      WORD_TOOL_CALL_KEY = toCodes('"toolCallId":"');
      MAX_ID_TURN_KEYS = 3e3;
      SCOPES2 = ["turnMain", "turnSub", "session", "prediction", "unassigned"];
      USAGE_VALUE_KEYS = [
        "inputOther",
        "input_other",
        "input_tokens",
        "prompt_tokens",
        "inputTokens",
        "output",
        "output_tokens",
        "completion_tokens",
        "outputTokens",
        "inputCacheRead",
        "input_cache_read",
        "cache_read_input_tokens",
        "cache_read_tokens",
        "cacheReadTokens",
        "inputCacheCreation",
        "input_cache_creation",
        "cache_creation_input_tokens",
        "cache_creation_tokens",
        "cacheCreationTokens"
      ];
    }
  });

  // src/usage-center/controller.js
  var controller_exports = {};
  __export(controller_exports, {
    createUsageCenterController: () => createUsageCenterController
  });
  function cloneState(state) {
    return JSON.parse(JSON.stringify(state));
  }
  function isAbort2(error, signal) {
    return signal?.aborted === true || error?.name === "AbortError" || error?.name === "TimeoutError";
  }
  function sameSessionIdText(a, b) {
    const left = String(a || "");
    const right = String(b || "");
    if (!left || !right) return false;
    if (left === right) return true;
    return left.replace(/^session_/, "") === right.replace(/^session_/, "");
  }
  function sameSession(record, sessionId) {
    return sameSessionIdText(record?.sessionId, sessionId);
  }
  async function mapPool2(items, limit, worker) {
    let cursor = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor;
        cursor += 1;
        await worker(items[index], index);
      }
    });
    await Promise.all(runners);
  }
  function createUsageCenterController(options = {}) {
    const source = options.source || createKapUsageSource(options.sourceOptions || {});
    const store = options.store || createLedgerStore();
    const classifyUsageFactory = options.classifyUsageFactory || createPriceClassifier;
    const onChange = typeof options.onChange === "function" ? options.onChange : () => {
    };
    const concurrency = Math.max(1, Math.floor(options.concurrency || 8));
    const chunkBytes = Math.max(1, Math.floor(options.chunkBytes || 4 * 1024 * 1024));
    const timeSliceMs = Math.max(1, Number(options.timeSliceMs) || 16);
    const dashboardRefreshMs = Math.max(1, Number(options.dashboardRefreshMs) || 3e4);
    const tailFallbackMs = Math.max(1, Number(options.tailFallbackMs) || 5e3);
    const tailDebounceMs = Math.max(0, Number(options.tailDebounceMs) || 700);
    const idleTailStopMs = Math.max(1, Number(options.idleTailStopMs) || 3e5);
    const timers = {
      setTimeout: options.timers?.setTimeout || globalThis.setTimeout.bind(globalThis),
      clearTimeout: options.timers?.clearTimeout || globalThis.clearTimeout.bind(globalThis),
      setInterval: options.timers?.setInterval || globalThis.setInterval.bind(globalThis),
      clearInterval: options.timers?.clearInterval || globalThis.clearInterval.bind(globalThis)
    };
    const now = options.now || (() => Date.now());
    const nowMono = options.nowMono || (() => globalThis.performance?.now?.() ?? Date.now());
    const yieldTurn = options.yieldTurn || (() => new Promise((resolve) => {
      if (globalThis.scheduler?.yield) globalThis.scheduler.yield().then(resolve);
      else timers.setTimeout(resolve, 0);
    }));
    const isVisible = options.isVisible || (() => true);
    const recordsMap = /* @__PURE__ */ new Map();
    const knownFiles = /* @__PURE__ */ new Map();
    const pendingDirty = /* @__PURE__ */ new Map();
    const pendingDeletes = /* @__PURE__ */ new Set();
    const knownSessionIds = /* @__PURE__ */ new Set();
    const fileQueues = /* @__PURE__ */ new Map();
    const intervals = /* @__PURE__ */ new Set();
    const timeouts = /* @__PURE__ */ new Set();
    const controllers = /* @__PURE__ */ new Set();
    let classifier = createPriceClassifier({ modelMap: {}, providerMap: {} });
    let modelMapSnapshot = {};
    let defaultModelSnapshot = "";
    let loopControl = null;
    let activationAt = 0;
    let routeMapsReady = false;
    let routeFingerprint = "";
    let routeMapsRequestId = 0;
    let loaded = false;
    let initPromise = null;
    let generation = 0;
    let destroyed = false;
    let dashboardController = null;
    let dashboardInterval = null;
    let tailInterval = null;
    let dashboardLoopRunning = false;
    let tailLoopRunning = false;
    let tailDebounceTimer = null;
    let tailDebounceSession = "";
    let activeSessionId = "";
    let lastActivityAtMs = 0;
    let status = "idle";
    let error = "";
    let progress = { doneFiles: 0, totalFiles: 0 };
    let failedCount = 0;
    let lastRefreshAt = 0;
    let updatedAt = 0;
    let isLoading = false;
    let lastProgressEmitAt = 0;
    let lastProgressEmitDone = 0;
    function validRun(runGen, signal) {
      return !destroyed && !signal?.aborted && (runGen === null || runGen === generation);
    }
    function getSnapshot() {
      return {
        status,
        progress: { ...progress },
        failedCount,
        fileCount: recordsMap.size,
        lastRefreshAt,
        updatedAt,
        routeMapsReady,
        isLoading,
        error
      };
    }
    function emit(force = false) {
      if (destroyed) return;
      const current = now();
      if (!force && current - lastProgressEmitAt < 100 && progress.doneFiles - lastProgressEmitDone < 8) return;
      lastProgressEmitAt = current;
      lastProgressEmitDone = progress.doneFiles;
      onChange(getSnapshot());
    }
    function makeController() {
      const controller = new AbortController();
      controllers.add(controller);
      return controller;
    }
    function releaseController(controller) {
      controllers.delete(controller);
    }
    function routeMapsFingerprintOf(maps) {
      const normalize = (value) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return [];
        return Object.keys(value).sort().map((key) => [key, value[key]]);
      };
      try {
        return JSON.stringify({ modelMap: normalize(maps?.modelMap), providerMap: normalize(maps?.providerMap) });
      } catch {
        return "";
      }
    }
    async function refreshRouteMaps() {
      const requestId = ++routeMapsRequestId;
      try {
        const maps = await source.fetchRouteMaps();
        if (destroyed || requestId !== routeMapsRequestId) return;
        classifier = classifyUsageFactory(maps || { modelMap: {}, providerMap: {} });
        if (maps?.modelMap && typeof maps.modelMap === "object" && !Array.isArray(maps.modelMap)) modelMapSnapshot = maps.modelMap;
        if (typeof maps?.defaultModel === "string" && maps.defaultModel) defaultModelSnapshot = maps.defaultModel;
        loopControl = maps?.loopControl || null;
        routeMapsReady = true;
        routeFingerprint = routeMapsFingerprintOf(maps);
      } catch {
        if (destroyed || requestId !== routeMapsRequestId) return;
        if (!classifier) classifier = classifyUsageFactory({ modelMap: {}, providerMap: {} });
      }
    }
    function init() {
      if (destroyed) return Promise.resolve();
      if (loaded) return Promise.resolve();
      if (initPromise) return initPromise;
      initPromise = (async () => {
        activationAt = await store.getOrCreateActivationAt();
        if (destroyed) return;
        await refreshRouteMaps();
        if (destroyed) return;
        const stored = await store.loadAllFiles();
        if (destroyed) return;
        recordsMap.clear();
        knownFiles.clear();
        for (const record of Array.isArray(stored) ? stored : []) {
          if (record?.fileKey && record?.state?.summary) {
            recordsMap.set(record.fileKey, record);
            knownFiles.set(record.fileKey, recordMeta(record));
          }
        }
        loaded = true;
      })().catch((errorValue) => {
        initPromise = null;
        throw errorValue;
      });
      return initPromise;
    }
    async function withFileLock(fileKey, fn) {
      const previous = fileQueues.get(fileKey) || Promise.resolve();
      const task = previous.catch(() => {
      }).then(fn);
      fileQueues.set(fileKey, task);
      try {
        return await task;
      } finally {
        if (fileQueues.get(fileKey) === task) fileQueues.delete(fileKey);
      }
    }
    async function flushDirty(context, runGen, signal) {
      if (!validRun(runGen, signal)) return;
      const batchMap = /* @__PURE__ */ new Map();
      for (const [fileKey, record] of pendingDirty) {
        if (recordsMap.get(fileKey) === record) batchMap.set(fileKey, record);
        else pendingDirty.delete(fileKey);
      }
      for (const record of context.dirty.splice(0)) {
        if (recordsMap.get(record.fileKey) === record) batchMap.set(record.fileKey, record);
      }
      const batch = [...batchMap.values()];
      if (!batch.length) return;
      try {
        await store.putFiles(batch);
        for (const record of batch) {
          if (pendingDirty.get(record.fileKey) === record) pendingDirty.delete(record.fileKey);
        }
      } catch {
        context.failed += 1;
        for (const record of batch) {
          if (recordsMap.get(record.fileKey) === record) pendingDirty.set(record.fileKey, record);
        }
      }
    }
    async function flushDeletes(context, runGen, signal) {
      if (!validRun(runGen, signal)) return;
      for (const fileKey of context.deleted.splice(0)) pendingDeletes.add(fileKey);
      for (const fileKey of [...pendingDeletes]) {
        if (recordsMap.has(fileKey)) pendingDeletes.delete(fileKey);
      }
      const batch = [...pendingDeletes];
      if (!batch.length) return;
      try {
        await store.deleteFiles(batch);
        for (const fileKey of batch) {
          if (!recordsMap.has(fileKey)) pendingDeletes.delete(fileKey);
        }
      } catch {
        context.failed += 1;
      }
    }
    async function processOneFile(meta, signal, runGen, context) {
      if (!meta?.fileKey || !meta?.path || !validRun(runGen, signal)) return { committed: false };
      return withFileLock(meta.fileKey, async () => {
        if (!validRun(runGen, signal)) return { committed: false };
        const oldRecord = recordsMap.get(meta.fileKey) || null;
        try {
          const stat = await source.statWire(meta.path, signal);
          if (!validRun(runGen, signal)) return { committed: false };
          if (stat === null) {
            knownFiles.delete(meta.fileKey);
            if (oldRecord) {
              recordsMap.delete(meta.fileKey);
              context.deleted.push(meta.fileKey);
            }
            const sid = String(meta.sessionId || oldRecord?.sessionId || "");
            if (sid) {
              const stillHasRecord = [...recordsMap.values()].some((r) => r.sessionId === sid);
              if (!stillHasRecord) knownSessionIds.delete(sid);
            }
            return { committed: false, deleted: Boolean(oldRecord) };
          }
          const prevSize = Number.isFinite(oldRecord?.size) ? oldRecord.size : oldRecord?.state?.offset ?? 0;
          const mtimeChanged = Boolean(oldRecord && Number(oldRecord.mtimeMs || 0) !== Number(stat.mtimeMs || 0));
          const baseTruncated = Boolean(oldRecord && (stat.size < prevSize || stat.size === prevSize && mtimeChanged));
          let scanResult = null;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const scanClassifier = classifier;
            const scanFingerprint2 = routeFingerprint;
            const routeStale = Boolean(oldRecord && oldRecord.routeFingerprint !== scanFingerprint2);
            if (attempt === 0 && oldRecord && stat.size === prevSize && oldRecord.state.offset === prevSize && !mtimeChanged && !routeStale) return { committed: false, skipped: true };
            const truncated2 = baseTruncated || routeStale;
            const workState2 = oldRecord && !truncated2 ? cloneState(oldRecord.state) : createFileState({ isMain: meta.isMain, agentName: meta.agentName, sessionId: meta.sessionId });
            let totalConsumed2 = 0;
            let readWindow = chunkBytes;
            while (workState2.offset < stat.size) {
              if (!validRun(runGen, signal)) return { committed: false };
              const start2 = workState2.offset;
              const end = Math.min(start2 + readWindow, stat.size);
              const bytes = await source.readRange(meta.path, start2, end, signal);
              if (!validRun(runGen, signal)) return { committed: false };
              const result = ingestChunk(workState2, bytes, { classifyUsage: scanClassifier.classifyUsage, activationAt });
              totalConsumed2 += result.bytesConsumed;
              if (result.bytesConsumed === 0) {
                if (end >= stat.size) break;
                readWindow = Math.min(stat.size - start2, readWindow * 2);
                continue;
              }
              readWindow = chunkBytes;
            }
            if (!validRun(runGen, signal)) return { committed: false };
            if (scanFingerprint2 !== routeFingerprint) {
              scanResult = { retry: true };
              continue;
            }
            scanResult = { retry: false, workState: workState2, totalConsumed: totalConsumed2, truncated: truncated2, scanFingerprint: scanFingerprint2 };
            break;
          }
          if (!scanResult || scanResult.retry) return { committed: false };
          const { workState, totalConsumed, truncated, scanFingerprint } = scanResult;
          if (totalConsumed === 0 && !truncated && oldRecord && !mtimeChanged && stat.size === prevSize) return { committed: false, skipped: true };
          const committed = {
            ...oldRecord || {},
            path: meta.path,
            fileKey: meta.fileKey,
            sessionId: meta.sessionId,
            agentName: meta.agentName,
            isMain: meta.isMain === true,
            cwdName: typeof meta.cwdName === "string" ? meta.cwdName : oldRecord?.cwdName || "",
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            routeFingerprint: scanFingerprint,
            state: workState,
            updatedAt: now()
          };
          recordsMap.set(meta.fileKey, committed);
          if (committed.sessionId) knownSessionIds.add(String(committed.sessionId));
          context.dirty.push(committed);
          if (context.dirty.length >= 16) await flushDirty(context, runGen, signal);
          return { committed: true };
        } catch (errorValue) {
          if (isAbort2(errorValue, signal) || !validRun(runGen, signal)) return { committed: false };
          context.failed += 1;
          failedCount += 1;
          return { committed: false, failed: true };
        }
      });
    }
    function recordMeta(record) {
      return {
        path: record.path,
        fileKey: record.fileKey,
        sessionId: record.sessionId,
        agentName: record.agentName,
        isMain: record.isMain,
        cwdName: record.cwdName
      };
    }
    async function refreshDashboard(refreshOptions = {}) {
      if (destroyed) return getSnapshot();
      generation += 1;
      const runGen = generation;
      dashboardController?.abort();
      const controller = makeController();
      dashboardController = controller;
      const signal = controller.signal;
      const context = { dirty: [], deleted: [], failed: 0 };
      let discoveredFailure = false;
      isLoading = true;
      status = "loading";
      error = "";
      failedCount = 0;
      progress = { doneFiles: 0, totalFiles: 0 };
      lastProgressEmitAt = 0;
      lastProgressEmitDone = 0;
      emit(true);
      try {
        await init();
        if (!validRun(runGen, signal)) return getSnapshot();
        if (!routeMapsReady || refreshOptions.force) {
          await refreshRouteMaps();
          if (!validRun(runGen, signal)) return getSnapshot();
        }
        const candidates = /* @__PURE__ */ new Map();
        for (const meta of knownFiles.values()) candidates.set(meta.fileKey, { ...meta });
        for (const record of recordsMap.values()) candidates.set(record.fileKey, recordMeta(record));
        if (refreshOptions.discoverNew === true || recordsMap.size === 0) {
          try {
            const discovered = await source.listAllWirePaths(signal);
            if (!validRun(runGen, signal)) return getSnapshot();
            for (const file of discovered?.files || []) {
              if (file?.fileKey && file?.path) candidates.set(file.fileKey, file);
            }
            if (discovered?.failedDirs > 0) {
              context.failed += discovered.failedDirs;
              failedCount += discovered.failedDirs;
              discoveredFailure = true;
            }
          } catch (errorValue) {
            if (isAbort2(errorValue, signal) || !validRun(runGen, signal)) return getSnapshot();
            discoveredFailure = true;
            context.failed += 1;
            failedCount += 1;
            error = String(errorValue?.message || "\u8BFB\u53D6\u4F1A\u8BDD\u76EE\u5F55\u5931\u8D25").slice(0, 160);
          }
        }
        for (const file of Array.isArray(refreshOptions.extraFiles) ? refreshOptions.extraFiles : []) {
          if (file?.fileKey && file?.path) candidates.set(file.fileKey, file);
        }
        for (const [key, meta] of candidates) knownFiles.set(key, meta);
        const items = [...candidates.values()];
        if (discoveredFailure && items.length === 0 && recordsMap.size === 0) {
          status = "error";
          isLoading = false;
          updatedAt = now();
          emit(true);
          return getSnapshot();
        }
        for (const item of items) {
          if (item?.sessionId) knownSessionIds.add(String(item.sessionId));
        }
        progress.totalFiles = items.length;
        emit(true);
        let sliceStart = nowMono();
        await mapPool2(items, concurrency, async (item) => {
          await processOneFile(item, signal, runGen, context);
          if (!validRun(runGen, signal)) return;
          progress.doneFiles += 1;
          emit(false);
          if (nowMono() - sliceStart >= timeSliceMs) {
            await yieldTurn();
            sliceStart = nowMono();
          }
        });
        if (!validRun(runGen, signal)) return getSnapshot();
        await flushDirty(context, runGen, signal);
        await flushDeletes(context, runGen, signal);
        if (!validRun(runGen, signal)) return getSnapshot();
        isLoading = false;
        lastRefreshAt = now();
        updatedAt = lastRefreshAt;
        status = context.failed > 0 || discoveredFailure ? "partial" : "ready";
        failedCount = context.failed;
        emit(true);
        return getSnapshot();
      } catch (errorValue) {
        if (!validRun(runGen, signal)) return getSnapshot();
        isLoading = false;
        status = recordsMap.size ? "partial" : "error";
        error = String(errorValue?.message || "\u5237\u65B0\u5931\u8D25").slice(0, 160);
        updatedAt = now();
        emit(true);
        return getSnapshot();
      } finally {
        if (dashboardController === controller) dashboardController = null;
        releaseController(controller);
      }
    }
    async function refreshActiveSession(sessionId) {
      if (!sessionId || destroyed) return;
      const controller = makeController();
      const signal = controller.signal;
      try {
        await init();
        if (destroyed || signal.aborted) return;
        const existing = [...recordsMap.values()].find((record) => record.isMain && sameSession(record, sessionId));
        const meta = existing || await source.resolveSessionWirePath(sessionId, "main", signal);
        if (!meta || destroyed || signal.aborted) return;
        if (meta.sessionId) knownSessionIds.add(String(meta.sessionId));
        const context = { dirty: [], deleted: [], failed: 0 };
        const result = await processOneFile(meta, signal, null, context);
        if (destroyed || signal.aborted) return;
        await flushDirty(context, null, signal);
        await flushDeletes(context, null, signal);
        if (destroyed || signal.aborted) return;
        if (result.committed || result.deleted) updatedAt = now();
        emit(true);
      } catch (errorValue) {
        if (!isAbort2(errorValue, signal) && !destroyed) emit(true);
      } finally {
        releaseController(controller);
      }
    }
    function trackInterval(callback, delay) {
      const handle = timers.setInterval(callback, delay);
      intervals.add(handle);
      return handle;
    }
    function clearTrackedInterval(handle) {
      if (handle === null) return;
      timers.clearInterval(handle);
      intervals.delete(handle);
    }
    function startDashboardLoop() {
      if (destroyed || dashboardLoopRunning) return;
      dashboardLoopRunning = true;
      dashboardInterval = trackInterval(() => {
        if (!isVisible() || isLoading || destroyed) return;
        void refreshDashboard({ discoverNew: false });
      }, dashboardRefreshMs);
    }
    function stopDashboardLoop() {
      dashboardLoopRunning = false;
      clearTrackedInterval(dashboardInterval);
      dashboardInterval = null;
      generation += 1;
      dashboardController?.abort();
      isLoading = false;
      if (status === "loading") status = recordsMap.size ? "partial" : "idle";
    }
    function clearTailDebounce() {
      if (tailDebounceTimer !== null) {
        timers.clearTimeout(tailDebounceTimer);
        timeouts.delete(tailDebounceTimer);
        tailDebounceTimer = null;
      }
    }
    function setActiveSession(sessionId) {
      activeSessionId = typeof sessionId === "string" ? sessionId : "";
      lastActivityAtMs = now();
    }
    function notifyActivity(sessionId) {
      if (destroyed || typeof sessionId !== "string" || !sessionId) return;
      if (activeSessionId && !sameSessionIdText(activeSessionId, sessionId)) return;
      lastActivityAtMs = now();
      if (!tailLoopRunning) return;
      tailDebounceSession = activeSessionId || sessionId;
      if (tailDebounceTimer !== null) return;
      const handle = timers.setTimeout(() => {
        timeouts.delete(handle);
        tailDebounceTimer = null;
        const target = tailDebounceSession;
        tailDebounceSession = "";
        if (!destroyed && tailLoopRunning && isVisible() && target) void refreshActiveSession(target);
      }, tailDebounceMs);
      tailDebounceTimer = handle;
      timeouts.add(handle);
    }
    function startTailLoop() {
      if (destroyed || tailLoopRunning) return;
      tailLoopRunning = true;
      tailInterval = trackInterval(() => {
        if (!isVisible() || destroyed || !activeSessionId) return;
        if (now() - lastActivityAtMs >= idleTailStopMs) return;
        void refreshActiveSession(activeSessionId);
      }, tailFallbackMs);
    }
    function stopTailLoop() {
      tailLoopRunning = false;
      clearTrackedInterval(tailInterval);
      tailInterval = null;
      clearTailDebounce();
      tailDebounceSession = "";
    }
    async function rebuildIndex() {
      if (destroyed) return;
      stopDashboardLoop();
      await store.clearAll();
      if (destroyed) return;
      recordsMap.clear();
      knownFiles.clear();
      knownSessionIds.clear();
      pendingDirty.clear();
      pendingDeletes.clear();
      loaded = false;
      initPromise = null;
      routeMapsReady = false;
      await init();
      if (destroyed) return;
      await refreshDashboard({ discoverNew: true, force: true });
    }
    function getStats() {
      return {
        activeIntervals: intervals.size,
        activeTimers: timeouts.size,
        isDashboardLoopRunning: dashboardLoopRunning,
        isTailLoopRunning: tailLoopRunning,
        destroyed,
        status
      };
    }
    function destroy() {
      if (destroyed) return;
      destroyed = true;
      generation += 1;
      stopDashboardLoop();
      stopTailLoop();
      for (const controller of controllers) controller.abort();
      controllers.clear();
      for (const handle of intervals) timers.clearInterval(handle);
      intervals.clear();
      for (const handle of timeouts) timers.clearTimeout(handle);
      timeouts.clear();
      fileQueues.clear();
      pendingDirty.clear();
      pendingDeletes.clear();
      store.close?.();
    }
    return {
      init,
      getSnapshot,
      getRecords: () => [...recordsMap.values()],
      getMainSummaryForSession(sessionId) {
        return [...recordsMap.values()].find((record) => record.isMain && sameSession(record, sessionId))?.state?.summary || null;
      },
      getMainLiveTurn(sessionId) {
        const record = [...recordsMap.values()].find((r) => r.isMain && sameSession(r, sessionId));
        const openTurns = record?.state?.openTurns;
        if (!openTurns || typeof openTurns !== "object") return null;
        const keys = Object.keys(openTurns);
        if (!keys.length) return null;
        keys.sort((a, b) => Number(b) - Number(a));
        const open = openTurns[keys[0]];
        if (!open) return null;
        return {
          turnId: String(keys[0]),
          b: [...open.b || [0, 0, 0, 0]],
          costNano: Number(open.costNano) || 0,
          steps: Number(open.steps) || 0,
          models: Array.isArray(open.models) ? [...open.models] : [],
          hasSubscription: Boolean(open.hasSubscription),
          kind: open.lastModel ? classifier?.modelKindOf?.(open.lastModel) || "unpriced" : "subscription",
          lastUsageTime: Number(open.lastUsageTime) || 0
        };
      },
      getLoopControl: () => loopControl,
      getModelKind(modelAlias) {
        if (!modelAlias) return "unpriced";
        return classifier?.modelKindOf?.(modelAlias) || "unpriced";
      },
      listModelAliases() {
        return Object.keys(modelMapSnapshot || {});
      },
      getDefaultModel: () => defaultModelSnapshot,
      reloadRouteMaps: async () => {
        await refreshRouteMaps();
        return defaultModelSnapshot;
      },
      getModelLabel(modelAlias) {
        return classifier?.displayLabelOf?.(modelAlias) || modelAlias || "";
      },
      getModelBaseId(modelAlias) {
        return classifier?.baseModelIdOf?.(modelAlias) || modelAlias || "";
      },
      findAliasByModelLabel(label) {
        return classifier?.findAliasByModelLabel?.(label) || "";
      },
      getMaxContextSize(modelAlias) {
        if (!modelAlias) return null;
        return classifier?.maxContextSizeOf?.(modelAlias) ?? null;
      },
      getActivationAt: () => activationAt,
      getMerged: (mergeOptions = {}) => mergeSummaries([...recordsMap.values()], {
        ...mergeOptions,
        discoveredSessionIds: [...knownSessionIds, ...Array.isArray(mergeOptions.discoveredSessionIds) ? mergeOptions.discoveredSessionIds : []]
      }),
      refreshDashboard,
      refreshActiveSession,
      startDashboardLoop,
      stopDashboardLoop,
      startTailLoop,
      stopTailLoop,
      setActiveSession,
      notifyActivity,
      rebuildIndex,
      destroy,
      getStats
    };
  }
  var init_controller = __esm({
    "src/usage-center/controller.js"() {
      init_kap_source();
      init_ledger_store();
      init_pricing();
      init_wire_ledger();
    }
  });

  // src/usage-center/layout-config.js
  function isValidModuleId(id) {
    return typeof id === "string" && (FIXED_ID_SET.has(id) || /^quota:.+$/.test(id));
  }
  function uniqueStrings(values, predicate = () => true) {
    const out = [];
    if (!Array.isArray(values)) return out;
    for (const value of values) {
      if (predicate(value) && !out.includes(value)) out.push(value);
    }
    return out;
  }
  function defaultSpanOf(id) {
    if (id === "quota:empty") return 12;
    if (typeof id === "string" && id.startsWith("quota:")) return 6;
    return typeof id === "string" && Object.prototype.hasOwnProperty.call(DEFAULT_MODULE_SPANS, id) ? DEFAULT_MODULE_SPANS[id] : 12;
  }
  function defaultModuleOrder(quotaIds = []) {
    const ids = uniqueStrings(
      Array.isArray(quotaIds) ? quotaIds.map((id) => String(id ?? "")) : [],
      (id) => id.length > 0
    );
    const quotaOrder = ids.length ? ids.map((id) => `quota:${id}`) : ["quota:empty"];
    return [...quotaOrder, ...FIXED_MODULE_IDS];
  }
  function resetLayoutConfig({ quotaIds = [] } = {}) {
    return {
      version: 1,
      order: defaultModuleOrder(quotaIds),
      hidden: [],
      spans: {}
    };
  }
  function normalizeLayoutConfig(raw, { quotaIds = [] } = {}) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return resetLayoutConfig({ quotaIds });
    }
    const quotaIdList = uniqueStrings(
      Array.isArray(quotaIds) ? quotaIds.map((id) => String(id ?? "")) : [],
      (id) => id.length > 0
    );
    const hasQuotaRows = quotaIdList.length > 0;
    const keepId = (id) => isValidModuleId(id) && !(hasQuotaRows && id === "quota:empty");
    const order = uniqueStrings(raw.order, keepId);
    const hidden = uniqueStrings(raw.hidden, keepId);
    for (const id of hidden) {
      if (!order.includes(id)) order.push(id);
    }
    const spans = {};
    if (raw.spans && typeof raw.spans === "object" && !Array.isArray(raw.spans)) {
      for (const [id, value] of Object.entries(raw.spans)) {
        if (keepId(id) && (value === "half" || value === "full")) spans[id] = value;
      }
    }
    const defaults = defaultModuleOrder(quotaIdList);
    for (let i = 0; i < defaults.length; i += 1) {
      const id = defaults[i];
      if (order.includes(id)) continue;
      let insertAt = 0;
      for (let j = i - 1; j >= 0; j -= 1) {
        const prevIndex = order.indexOf(defaults[j]);
        if (prevIndex !== -1) {
          insertAt = prevIndex + 1;
          break;
        }
      }
      order.splice(insertAt, 0, id);
    }
    return { version: 1, order, hidden, spans };
  }
  function reorderVisibleOrder(order, hidden, visibleOrder) {
    const baseOrder = uniqueStrings(order, (id) => typeof id === "string");
    const hiddenSet = new Set(Array.isArray(hidden) ? hidden : []);
    const present = new Set(baseOrder);
    const queue = uniqueStrings(visibleOrder, (id) => present.has(id) && !hiddenSet.has(id));
    const visibleSet = new Set(queue);
    const reserved = new Set(baseOrder.filter((id) => hiddenSet.has(id) || !visibleSet.has(id)));
    const used = /* @__PURE__ */ new Set();
    const result = [];
    let queueIdx = 0;
    for (const id of baseOrder) {
      if (reserved.has(id)) {
        result.push(id);
        continue;
      }
      while (queueIdx < queue.length && used.has(queue[queueIdx])) queueIdx += 1;
      if (queueIdx < queue.length) {
        const next = queue[queueIdx++];
        used.add(next);
        result.push(next);
      } else {
        result.push(id);
      }
    }
    const inResult = new Set(result);
    for (const id of queue) {
      if (!inResult.has(id)) {
        inResult.add(id);
        result.push(id);
      }
    }
    return result;
  }
  function safeObject(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  }
  function hideModule(config, id) {
    if (!config || !Array.isArray(config.order) || !config.order.includes(id)) return config;
    const prevHidden = Array.isArray(config.hidden) ? config.hidden : [];
    return {
      ...config,
      order: [...config.order],
      hidden: uniqueStrings([...prevHidden, id], (item) => typeof item === "string"),
      spans: { ...safeObject(config.spans) }
    };
  }
  function showModule(config, id) {
    if (!config) return config;
    const prevHidden = Array.isArray(config.hidden) ? config.hidden : [];
    return {
      ...config,
      order: Array.isArray(config.order) ? [...config.order] : [],
      hidden: prevHidden.filter((item) => item !== id),
      spans: { ...safeObject(config.spans) }
    };
  }
  function setModuleSpan(config, id, span) {
    if (!config || typeof id !== "string" || !id || !["half", "full", "default"].includes(span)) return config;
    const prevSpans = { ...safeObject(config.spans) };
    const nextHidden = Array.isArray(config.hidden) ? [...config.hidden] : [];
    const nextOrder = Array.isArray(config.order) ? [...config.order] : [];
    if (span === "default") {
      delete prevSpans[id];
      return { ...config, order: nextOrder, hidden: nextHidden, spans: prevSpans };
    }
    return {
      ...config,
      order: nextOrder,
      hidden: nextHidden,
      spans: { ...prevSpans, [id]: span }
    };
  }
  function resolveSpan(id, storedSpan) {
    if (storedSpan === "half") return 6;
    if (storedSpan === "full") return 12;
    return defaultSpanOf(id);
  }
  function readLayoutConfig(storage2, { quotaIds = [] } = {}) {
    try {
      if (!storage2 || typeof storage2.getItem !== "function") return resetLayoutConfig({ quotaIds });
      const raw = storage2.getItem(UC_LAYOUT_KEY);
      if (raw === null || raw === void 0 || raw === "") return resetLayoutConfig({ quotaIds });
      return normalizeLayoutConfig(JSON.parse(raw), { quotaIds });
    } catch {
      return resetLayoutConfig({ quotaIds });
    }
  }
  function writeLayoutConfig(storage2, config) {
    try {
      if (!storage2 || typeof storage2.setItem !== "function") return;
      storage2.setItem(UC_LAYOUT_KEY, JSON.stringify(config));
    } catch {
    }
  }
  var UC_LAYOUT_KEY, FIXED_MODULE_IDS, DEFAULT_MODULE_SPANS, FIXED_ID_SET;
  var init_layout_config = __esm({
    "src/usage-center/layout-config.js"() {
      UC_LAYOUT_KEY = "kcm.uc.layout";
      FIXED_MODULE_IDS = [
        "today",
        "statTotal",
        "statInput",
        "statCacheHit",
        "statCost",
        "buckets",
        "scope",
        "trendTokens",
        "trendCost",
        "trendHourly",
        "heatmap",
        "rangeSummary",
        "models",
        "sessions",
        "details"
      ];
      DEFAULT_MODULE_SPANS = {
        today: 12,
        statTotal: 3,
        statInput: 3,
        statCacheHit: 3,
        statCost: 3,
        buckets: 12,
        scope: 12,
        trendTokens: 4,
        trendCost: 4,
        trendHourly: 4,
        heatmap: 7,
        rangeSummary: 5,
        models: 12,
        sessions: 12,
        details: 12
      };
      FIXED_ID_SET = new Set(FIXED_MODULE_IDS);
    }
  });

  // src/usage-center/page-view.js
  var page_view_exports = {};
  __export(page_view_exports, {
    buildModelStackData: () => buildModelStackData,
    createUsageDashboardView: () => createUsageDashboardView,
    sparklineSvgPaths: () => sparklineSvgPaths
  });
  function sparklineSvgPaths(values, { width = 300, height = 64, pad = 4, zeroBase = true } = {}) {
    const arr = (Array.isArray(values) ? values : []).map((v) => Number.isFinite(Number(v)) ? Number(v) : 0);
    if (!arr.length) return { linePoints: "", areaPath: "", endX: null, endY: null };
    const series = arr.length === 1 ? [arr[0], arr[0]] : arr;
    const hi = Math.max(...series);
    const lo = zeroBase ? Math.min(0, ...series) : Math.min(...series);
    const span = hi - lo;
    const innerW = Math.max(1, width - pad * 2);
    const innerH = Math.max(1, height - pad * 2);
    const baseline = height - pad;
    const coords = series.map((v, i) => {
      const x = pad + (series.length > 1 ? i / (series.length - 1) * innerW : innerW / 2);
      const ratio = span > 0 ? (v - lo) / span : 0.5;
      const y = baseline - ratio * innerH;
      return [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
    });
    const linePoints = coords.map(([x, y]) => `${x},${y}`).join(" ");
    const areaPath = `M ${coords[0][0]} ${baseline} ` + coords.map(([x, y]) => `L ${x} ${y}`).join(" ") + ` L ${coords[coords.length - 1][0]} ${baseline} Z`;
    const [endX, endY] = coords[coords.length - 1];
    return { linePoints, areaPath, endX, endY };
  }
  function buildModelStackData(items, topN = 5, otherLabel = "Other") {
    const list2 = Array.isArray(items) ? items : [];
    const totals = /* @__PURE__ */ new Map();
    for (const item of list2) {
      for (const m of Array.isArray(item?.models) ? item.models : []) {
        const key = String(m?.model || "");
        if (!key) continue;
        const tokens = Number(m.totalTokens) || sum4(m.b);
        totals.set(key, (totals.get(key) || 0) + tokens);
      }
    }
    const topModels = [...totals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, Math.max(1, topN)).map(([model], idx) => ({ model, color: MODEL_STACK_COLORS[idx % MODEL_STACK_COLORS.length] }));
    const topSet = new Set(topModels.map((t2) => t2.model));
    const hasOther = [...totals.keys()].some((k) => !topSet.has(k));
    const labelMap = /* @__PURE__ */ new Map();
    for (const item of list2) {
      for (const m of Array.isArray(item?.models) ? item.models : []) {
        if (m?.model && !labelMap.has(m.model)) labelMap.set(m.model, m.label || m.model);
      }
    }
    const legend = topModels.map((t2) => ({ key: t2.model, label: String(labelMap.get(t2.model) || t2.model), color: t2.color }));
    if (hasOther) legend.push({ key: "__other__", label: otherLabel, color: OTHER_MODEL_COLOR });
    const rows = list2.map((item) => {
      const models = Array.isArray(item?.models) ? item.models : [];
      const byKey = /* @__PURE__ */ new Map();
      for (const m of models) {
        const key = String(m?.model || "");
        byKey.set(key, (byKey.get(key) || 0) + (Number(m.totalTokens) || sum4(m.b)));
      }
      const segments = [];
      let used = 0;
      for (const t2 of topModels) {
        const v = byKey.get(t2.model) || 0;
        segments.push({ key: t2.model, color: t2.color, value: v });
        used += v;
      }
      if (hasOther) segments.push({ key: "__other__", color: OTHER_MODEL_COLOR, value: Math.max(0, sum4(item?.b) - used) });
      return { item, segments };
    });
    return { legend, rows };
  }
  function element(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== void 0) node.textContent = text;
    return node;
  }
  function button(doc, className, text) {
    const node = element(doc, "button", className, text);
    node.type = "button";
    return node;
  }
  function svgElement(doc, tag, attributes = {}) {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
    return node;
  }
  function makeRefreshBtn(doc, className, label, onClick) {
    const btn = button(doc, className, "");
    btn.title = label;
    btn.setAttribute("aria-label", label);
    const svg = svgElement(doc, "svg", {
      width: 14,
      height: 14,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.5,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      class: "kcm-uc-icon-refresh"
    });
    svg.appendChild(svgElement(doc, "path", { d: "M13.2 8a5.2 5.2 0 1 1-1.5-3.65" }));
    svg.appendChild(svgElement(doc, "path", { d: "M11.4 1.9v2.7h2.7" }));
    btn.appendChild(svg);
    btn.addEventListener("click", onClick);
    return btn;
  }
  function costTickLabel(nano) {
    const yuan = (Number(nano) || 0) / 1e9;
    if (yuan === 0) return "\xA50";
    if (yuan < 1) return `\xA5${yuan.toFixed(2)}`;
    if (yuan < 10) return `\xA5${yuan.toFixed(1)}`;
    return `\xA5${Math.round(yuan)}`;
  }
  function setText2(node, value) {
    const text = String(value ?? "");
    if (node && node.textContent !== text) node.textContent = text;
  }
  function validNumber2(value) {
    return value !== null && value !== void 0 && value !== "" && Number.isFinite(Number(value));
  }
  function sum4(b) {
    return Array.isArray(b) ? b.reduce((acc, v) => acc + (Number(v) || 0), 0) : 0;
  }
  function moneyShort(nano, digits = 2) {
    return formatYuanFromNano(Number(nano) || 0, { minDigits: digits, maxDigits: digits });
  }
  function shortDay(dayKey) {
    const s = String(dayKey || "");
    return s.length >= 10 ? s.slice(5, 10) : s;
  }
  function dotDay(dayKey) {
    return shortDay(dayKey).replace("-", ".");
  }
  function createUsageDashboardView(options = {}) {
    const doc = options.doc || globalThis.document;
    const getLocale2 = options.getLocale || (() => "zh");
    const callbacks = Object.fromEntries([
      "onClose",
      "onRefresh",
      "onDiscoverNew",
      "onRebuildIndex",
      "onRangeChange",
      "onTrendDaysChange",
      "onSettingsChange",
      "onRefreshQuota",
      "onRefreshBalance",
      "onOpenSession",
      "getCacheProbeState",
      "onStartCacheProbe",
      "onCancelCacheProbe"
    ].map((name) => [name, typeof options.callbacks?.[name] === "function" ? options.callbacks[name] : () => {
    }]));
    const timers = options.timers || {
      setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
      clearInterval: (id) => globalThis.clearInterval(id)
    };
    let root = null;
    let inner = null;
    let tooltip = null;
    let backdrop = null;
    let modalKeydownHandler = null;
    let probeBoxEl = null;
    let probeBoxTimer = null;
    let probeBoxError = "";
    let probeBoxSig = "";
    const hasProbeCallbacks = typeof options.callbacks?.getCacheProbeState === "function";
    let mounted = false;
    let destroyed = false;
    let lastModel = null;
    let lastSettings = normalizeUcSettings();
    let rangePreset = "7d";
    let customFromDay = "";
    let customToDay = "";
    let trendDays = 7;
    let lastPropTrendDays = null;
    let topTab = "sub";
    let topExpanded = false;
    let tokenBasis = readStoredTokenBasis();
    let stackMode = "model";
    let modelSortKey = "total";
    let modelSortDir = "desc";
    let modelsExpanded = false;
    const expandedSessionIds = /* @__PURE__ */ new Set();
    const refs = {};
    const moduleWrappers = /* @__PURE__ */ new Map();
    const moduleContents = /* @__PURE__ */ new Map();
    const moduleMenus = /* @__PURE__ */ new Map();
    const quotaWrappers = /* @__PURE__ */ new Map();
    let layoutConfig = resetLayoutConfig();
    let currentQuotaIds = [];
    let layoutEditing = false;
    let openMenuId = null;
    let scopeUnavailable = false;
    let dragState2 = null;
    let clickSuppressCleanup = null;
    let probeBoxGen = 0;
    let probeStartInFlight = 0;
    const isZh = () => String(getLocale2() || "zh").toLowerCase().startsWith("zh");
    const m = () => getMessages(getLocale2());
    function formatDurationMs(ms) {
      const totalMin = Math.max(0, Math.round(Number(ms) / 6e4));
      if (totalMin < 60) return m()["duration.minute"].replace("{n}", String(Math.max(1, totalMin)));
      const hours = Math.floor(totalMin / 60);
      const mins = totalMin % 60;
      if (hours < 24) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
      const days = Math.floor(hours / 24);
      const remH = hours % 24;
      return remH > 0 ? `${days}d ${remH}h` : `${days}d`;
    }
    function makeSegButton(label, pressed, onClick, extraClass = "") {
      const btn = button(doc, `kcm-uc-seg-btn ${extraClass}`.trim(), label);
      btn.setAttribute("aria-pressed", String(Boolean(pressed)));
      btn.addEventListener("click", onClick);
      return btn;
    }
    function readStoredTokenBasis() {
      try {
        const raw = doc.defaultView?.localStorage?.getItem("kcm.ucenter.tokenBasis");
        return raw === "fresh" ? "fresh" : "gross";
      } catch {
        return "gross";
      }
    }
    function writeStoredTokenBasis(value) {
      try {
        doc.defaultView?.localStorage?.setItem("kcm.ucenter.tokenBasis", value);
      } catch {
      }
    }
    function syncBasisButtons() {
      if (!refs.basisFreshBtn || !refs.basisGrossBtn) return;
      refs.basisFreshBtn.setAttribute("aria-pressed", String(tokenBasis === "fresh"));
      refs.basisGrossBtn.setAttribute("aria-pressed", String(tokenBasis === "gross"));
    }
    function setTokenBasis(next) {
      tokenBasis = next === "fresh" ? "fresh" : "gross";
      writeStoredTokenBasis(tokenBasis);
      syncBasisButtons();
      if (lastModel) renderRangeOverview(lastModel);
    }
    function makeSourceTag(key, extraClass = "") {
      return element(doc, "span", `kcm-uc-source-tag ${extraClass}`.trim(), m()[key]);
    }
    function rangeTitleText(model) {
      const msg = m();
      const preset = model?.rangePreset || rangePreset;
      if (preset === "30d") return msg["sec.rangeTitle30d"];
      if (preset === "all") return msg["sec.rangeTitleAll"];
      if (preset === "custom") {
        const from = model?.range?.fromDay || model?.rangeFromDay || "";
        const to = model?.range?.toDay || model?.rangeToDay || "";
        const suffix = from && to ? `\uFF08${shortDay(from)} ~ ${shortDay(to)}\uFF09` : "";
        return `${msg["sec.rangeTitleCustom"]}${suffix}`;
      }
      return msg["sec.rangeTitle7d"];
    }
    function moduleKindOf(id) {
      if (id.startsWith("quota:")) return "quota";
      return FIXED_MODULE_KINDS[id] || "module";
    }
    function moduleLabel(id) {
      const msg = m();
      if (MODULE_LABEL_KEYS[id]) return msg[MODULE_LABEL_KEYS[id]] || id;
      if (id === "quota:empty") return msg["sec.quotaTitle"];
      if (id.startsWith("quota:")) {
        const channelId = id.slice("quota:".length);
        const rows = Array.isArray(lastModel?.sharedQuota?.kimiRows) ? lastModel.sharedQuota.kimiRows : [];
        const row = rows.find((item) => item && String(item.id ?? item.label ?? "") === channelId);
        return String(row?.label || row?.id || channelId);
      }
      return id;
    }
    function layoutStorage() {
      try {
        return doc.defaultView?.localStorage || null;
      } catch {
        return null;
      }
    }
    function persistLayout() {
      writeLayoutConfig(layoutStorage(), layoutConfig);
    }
    function ensureModuleWrapper(id) {
      let wrapper = moduleWrappers.get(id);
      if (wrapper) return wrapper;
      wrapper = element(doc, "div", "kcm-uc-module");
      wrapper.dataset.moduleId = id;
      wrapper.dataset.kind = moduleKindOf(id);
      const content = element(doc, "div", "kcm-uc-module-content");
      const badge = button(doc, "kcm-uc-module-badge", "\u2261");
      badge.title = m()["layout.moduleSettings"];
      badge.setAttribute("aria-label", m()["layout.moduleSettings"]);
      badge.setAttribute("aria-expanded", "false");
      badge.tabIndex = layoutEditing ? 0 : -1;
      badge.addEventListener("click", (event2) => {
        event2.stopPropagation();
        if (!layoutEditing) return;
        toggleModuleMenu(id);
      });
      wrapper.append(content, badge);
      moduleWrappers.set(id, wrapper);
      moduleContents.set(id, content);
      if (id.startsWith("quota:")) quotaWrappers.set(id, wrapper);
      return wrapper;
    }
    function removeModuleWrapper(id) {
      const wrapper = moduleWrappers.get(id);
      if (!wrapper) return;
      if (dragState2?.wrapper === wrapper) cleanupDrag();
      if (openMenuId === id) closeAllMenus();
      wrapper.remove();
      moduleWrappers.delete(id);
      moduleContents.delete(id);
      quotaWrappers.delete(id);
      const menu = moduleMenus.get(id);
      if (menu) {
        menu.remove();
        moduleMenus.delete(id);
      }
    }
    function applyLayoutState() {
      const grid = refs.modulesGrid;
      const parking = refs.parking;
      if (!grid || !parking) return;
      const hiddenSet = new Set(layoutConfig.hidden);
      const desired = [];
      for (const id of layoutConfig.order) {
        const wrapper = moduleWrappers.get(id);
        if (!wrapper) continue;
        const isHidden = hiddenSet.has(id) || id === "scope" && scopeUnavailable;
        const span = resolveSpan(id, layoutConfig.spans[id]);
        wrapper.style.setProperty("--kcm-span", String(span));
        wrapper.dataset.span = span <= 6 ? "half" : "full";
        wrapper.hidden = isHidden;
        const badge = wrapper.querySelector(".kcm-uc-module-badge");
        if (badge) badge.title = m()["layout.moduleSettings"];
        if (isHidden) {
          if (wrapper.parentNode !== parking) parking.appendChild(wrapper);
        } else {
          desired.push(wrapper);
        }
      }
      let cursor = grid.firstElementChild;
      for (const wrapper of desired) {
        if (wrapper === cursor) {
          cursor = cursor.nextElementSibling;
          continue;
        }
        grid.insertBefore(wrapper, cursor);
      }
      for (const child of [...grid.children]) {
        if (child.classList?.contains("kcm-uc-module") && !desired.includes(child)) parking.appendChild(child);
      }
      if (layoutEditing) renderHiddenTray();
    }
    function buildSkeleton() {
      const msg = m();
      layoutConfig = readLayoutConfig(layoutStorage(), { quotaIds: [] });
      root = element(doc, "div", "kcm-uc-root");
      root.setAttribute("role", "region");
      root.setAttribute("aria-label", msg["entry.label"]);
      inner = element(doc, "div", "kcm-uc-inner");
      root.appendChild(inner);
      const header = element(doc, "div", "kcm-uc-header");
      const left = element(doc, "div", "kcm-uc-header-left");
      const titleWrap = element(doc, "div");
      refs.title = element(doc, "h1", "kcm-uc-title", msg["entry.label"]);
      refs.subtitle = element(doc, "div", "kcm-uc-subtitle", msg["head.subtitle"]);
      titleWrap.append(refs.title, refs.subtitle);
      left.appendChild(titleWrap);
      const right = element(doc, "div", "kcm-uc-header-right");
      const rangeSeg = element(doc, "div", "kcm-uc-seg kcm-uc-range-seg");
      for (const key of ["7d", "30d", "all"]) {
        const label = key === "7d" ? msg["range.7d"] : key === "30d" ? msg["range.30d"] : msg["range.all"];
        const btn = makeSegButton(label, key === rangePreset, () => {
          rangePreset = key;
          syncRangeButtons();
          callbacks.onRangeChange({ type: key });
        });
        btn.dataset.range = key;
        rangeSeg.appendChild(btn);
      }
      refs.rangeSeg = rangeSeg;
      refs.dateToggle = button(doc, "kcm-uc-btn kcm-uc-date-toggle", msg["range.date"]);
      refs.dateToggle.setAttribute("aria-expanded", "false");
      refs.dateToggle.addEventListener("click", () => {
        const willOpen = refs.dateBar.hidden;
        if (willOpen) {
          const bounds = lastModel?.range || lastModel?.merged?.range || {};
          if (refs.dateFrom && !refs.dateFrom.value && bounds.fromDay) refs.dateFrom.value = bounds.fromDay;
          if (refs.dateTo && !refs.dateTo.value && bounds.toDay) refs.dateTo.value = bounds.toDay;
        }
        refs.dateBar.hidden = !willOpen;
        refs.dateToggle.classList.toggle("is-open", willOpen);
        refs.dateToggle.setAttribute("aria-expanded", String(willOpen));
      });
      const refresh = makeRefreshBtn(doc, "kcm-uc-btn kcm-uc-refresh", msg["page.refresh"], () => {
        callbacks.onDiscoverNew();
      });
      refresh.classList.add("kcm-uc-refresh-labeled");
      refresh.appendChild(element(doc, "span", "", msg["page.refresh"]));
      refs.refreshBtn = refresh;
      refs.settingsBtn = button(doc, "kcm-uc-btn kcm-uc-open-settings", msg["page.settings"]);
      refs.settingsBtn.addEventListener("click", openSettings);
      refs.layoutToggle = button(doc, "kcm-uc-btn kcm-uc-layout-toggle", msg["page.customizeLayout"]);
      refs.layoutToggle.addEventListener("click", () => setLayoutEditing(!layoutEditing));
      right.append(rangeSeg, refs.dateToggle, refresh, refs.settingsBtn, refs.layoutToggle);
      header.append(left, right);
      inner.appendChild(header);
      const controlBar = element(doc, "div", "kcm-uc-control-bar");
      refs.rangeTitle = element(doc, "h2", "kcm-uc-h2 kcm-uc-range-title", rangeTitleText({ rangePreset: "7d" }));
      const basisSeg = element(doc, "div", "kcm-uc-seg kcm-uc-basis-seg");
      basisSeg.setAttribute("role", "group");
      basisSeg.setAttribute("aria-label", msg["basis.group"]);
      refs.basisFreshBtn = makeSegButton(msg["basis.fresh"], tokenBasis === "fresh", () => setTokenBasis("fresh"), "kcm-uc-basis-btn");
      refs.basisFreshBtn.dataset.basis = "fresh";
      refs.basisGrossBtn = makeSegButton(msg["basis.gross"], tokenBasis === "gross", () => setTokenBasis("gross"), "kcm-uc-basis-btn");
      refs.basisGrossBtn.dataset.basis = "gross";
      basisSeg.append(refs.basisFreshBtn, refs.basisGrossBtn);
      refs.daysSeg = element(doc, "div", "kcm-uc-seg kcm-uc-trend-days");
      refs.trendDayBtns = [];
      for (const days of [7, 15]) {
        const btn = makeSegButton(msg["trend.daysShort"].replace("{n}", String(days)), days === trendDays, () => {
          trendDays = days;
          syncDaysButtons();
          if (lastModel) renderTrend(lastModel);
          callbacks.onTrendDaysChange(days);
        }, "kcm-uc-trend-btn");
        btn.dataset.days = String(days);
        refs.daysSeg.appendChild(btn);
        refs.trendDayBtns.push([days, btn]);
      }
      refs.trendTotal = element(doc, "span", "kcm-uc-trend-total", msg["trend.rangeTotal"]);
      refs.controlBar = controlBar;
      const controlRight = element(doc, "div", "kcm-uc-control-right");
      const qRefresh = button(doc, "kcm-uc-btn-plain kcm-uc-quota-refresh", msg["quota.refresh"]);
      qRefresh.addEventListener("click", () => callbacks.onRefreshQuota?.());
      controlRight.append(makeSourceTag("source.official"), qRefresh);
      controlBar.append(refs.rangeTitle, basisSeg, refs.daysSeg, refs.trendTotal, controlRight);
      inner.appendChild(controlBar);
      refs.status = element(doc, "div", "kcm-uc-status");
      inner.appendChild(refs.status);
      refs.dateBar = element(doc, "div", "kcm-uc-date-bar");
      refs.dateBar.hidden = true;
      const from = element(doc, "input");
      from.type = "date";
      from.className = "kcm-uc-date-from";
      from.setAttribute("aria-label", msg["range.from"]);
      const to = element(doc, "input");
      to.type = "date";
      to.className = "kcm-uc-date-to";
      to.setAttribute("aria-label", msg["range.to"]);
      const applyDate = button(doc, "kcm-uc-btn kcm-uc-date-apply", msg["range.apply"]);
      refs.dateApply = applyDate;
      applyDate.addEventListener("click", () => {
        if (!from.value || !to.value) return;
        rangePreset = "custom";
        customFromDay = from.value;
        customToDay = to.value;
        syncRangeButtons();
        callbacks.onRangeChange({ type: "custom", fromDay: from.value, toDay: to.value });
      });
      refs.dateFrom = from;
      refs.dateTo = to;
      refs.dateBar.append(from, to, applyDate);
      inner.appendChild(refs.dateBar);
      refs.layoutEditBar = element(doc, "div", "kcm-uc-layout-editbar");
      refs.layoutEditBar.hidden = true;
      refs.layoutEditHint = element(doc, "span", "kcm-uc-layout-hint", msg["layout.hint"]);
      refs.layoutReset = button(doc, "kcm-uc-btn kcm-uc-layout-reset", msg["layout.reset"]);
      refs.layoutReset.addEventListener("click", () => {
        closeAllMenus();
        layoutConfig = resetLayoutConfig({ quotaIds: currentQuotaIds });
        persistLayout();
        applyLayoutState();
      });
      refs.layoutEditBar.append(refs.layoutEditHint, refs.layoutReset);
      inner.appendChild(refs.layoutEditBar);
      refs.hiddenTray = element(doc, "div", "kcm-uc-hidden-tray");
      refs.hiddenTray.hidden = true;
      inner.appendChild(refs.hiddenTray);
      refs.modulesGrid = element(doc, "div", "kcm-uc-modules");
      refs.parking = element(doc, "div", "kcm-uc-module-parking");
      refs.parking.hidden = true;
      for (const id of FIXED_MODULE_IDS) {
        refs.modulesGrid.appendChild(ensureModuleWrapper(id));
      }
      const todayCard = element(doc, "div", "kcm-uc-today-card");
      const todayHead = element(doc, "div", "kcm-uc-module-head");
      const todayLeft = element(doc, "div", "kcm-uc-panel-head-left");
      refs.todayTitle = element(doc, "h3", "kcm-uc-h2", msg["sec.todayTitle"]);
      refs.todayHint = element(doc, "span", "kcm-uc-hint", msg["sec.todayFixedHint"]);
      todayLeft.append(refs.todayTitle, refs.todayHint);
      todayHead.append(todayLeft, makeSourceTag("source.ledger"));
      refs.todayStrip = element(doc, "div", "kcm-uc-today-strip");
      todayCard.append(todayHead, refs.todayStrip);
      moduleContents.get("today").appendChild(todayCard);
      refs.buckets = element(doc, "div", "kcm-uc-buckets");
      const fourBar = element(doc, "div", "kcm-uc-four-bar");
      for (const key of BUCKET_KEYS2) {
        const seg = element(doc, "span");
        seg.dataset.bucket = key;
        fourBar.appendChild(seg);
      }
      refs.fourBar = fourBar;
      refs.bucketLegend = element(doc, "div", "kcm-uc-bucket-legend");
      refs.buckets.append(fourBar, refs.bucketLegend);
      moduleContents.get("buckets").appendChild(refs.buckets);
      refs.scopeBox = element(doc, "div", "kcm-uc-scope-breakdown");
      moduleContents.get("scope").appendChild(refs.scopeBox);
      refs.modelsEff = element(doc, "section", "kcm-uc-models-eff kcm-uc-panel-card");
      refs.modelsEff.id = "kcm-uc-anchor-models";
      moduleContents.get("models").appendChild(refs.modelsEff);
      refs.top = element(doc, "section", "kcm-uc-top-sessions kcm-uc-panel-card");
      refs.top.id = "kcm-uc-anchor-sessions";
      moduleContents.get("sessions").appendChild(refs.top);
      refs.details = element(doc, "details", "kcm-uc-details");
      refs.detailsSummary = element(doc, "summary", "", msg["detail.summary"]);
      refs.detailsBody = element(doc, "div");
      refs.details.append(refs.detailsSummary, refs.detailsBody);
      moduleContents.get("details").appendChild(refs.details);
      refs.paceFoot = element(doc, "div", "kcm-uc-pace-foot", msg["quota.paceFoot"]);
      inner.append(refs.modulesGrid, refs.parking, refs.paceFoot);
      tooltip = element(doc, "div", "kcm-uc-chart-tip");
      tooltip.hidden = true;
      root.appendChild(tooltip);
      applyLayoutState();
      syncRangeButtons();
      syncDaysButtons();
      syncBasisButtons();
    }
    function ensureModuleMenu(id) {
      let menu = moduleMenus.get(id);
      if (menu) return menu;
      const wrapper = moduleWrappers.get(id);
      if (!wrapper) return null;
      const msg = m();
      menu = element(doc, "div", "kcm-uc-module-menu");
      menu.hidden = true;
      menu.setAttribute("role", "menu");
      menu.addEventListener("click", (event2) => event2.stopPropagation());
      menu.appendChild(element(doc, "div", "kcm-uc-module-menu-title", msg["layout.moduleSettings"]));
      menu.appendChild(element(doc, "div", "kcm-uc-module-menu-label", msg["layout.width"]));
      for (const [value, labelKey] of [["default", "layout.widthDefault"], ["half", "layout.widthHalf"], ["full", "layout.widthFull"]]) {
        const option = button(doc, "kcm-uc-module-menu-item", msg[labelKey]);
        option.dataset.layoutAction = "span";
        option.dataset.value = value;
        option.addEventListener("click", (event2) => {
          event2.stopPropagation();
          if (!layoutEditing) return;
          layoutConfig = setModuleSpan(layoutConfig, id, value);
          persistLayout();
          closeAllMenus();
          applyLayoutState();
        });
        menu.appendChild(option);
      }
      menu.appendChild(element(doc, "div", "kcm-uc-module-menu-sep"));
      const hideBtn = button(doc, "kcm-uc-module-menu-item", msg["layout.hide"]);
      hideBtn.dataset.layoutAction = "hide";
      hideBtn.addEventListener("click", (event2) => {
        event2.stopPropagation();
        if (!layoutEditing) return;
        layoutConfig = hideModule(layoutConfig, id);
        persistLayout();
        closeAllMenus();
        applyLayoutState();
      });
      menu.appendChild(hideBtn);
      wrapper.appendChild(menu);
      moduleMenus.set(id, menu);
      return menu;
    }
    function syncMenuPressed(id, menu) {
      const current = layoutConfig.spans[id] || "default";
      for (const option of menu.querySelectorAll('[data-layout-action="span"]')) {
        option.setAttribute("aria-pressed", String(option.dataset.value === current));
      }
    }
    function toggleModuleMenu(id) {
      const wrapper = moduleWrappers.get(id);
      if (!wrapper) return;
      const menu = ensureModuleMenu(id);
      if (!menu) return;
      if (openMenuId === id && !menu.hidden) {
        closeAllMenus();
        return;
      }
      closeAllMenus();
      syncMenuPressed(id, menu);
      menu.hidden = false;
      openMenuId = id;
      wrapper.querySelector(".kcm-uc-module-badge")?.setAttribute("aria-expanded", "true");
    }
    function closeAllMenus() {
      for (const menu of moduleMenus.values()) menu.hidden = true;
      for (const wrapper of moduleWrappers.values()) {
        wrapper.querySelector(".kcm-uc-module-badge")?.setAttribute("aria-expanded", "false");
      }
      openMenuId = null;
    }
    function renderHiddenTray() {
      const tray = refs.hiddenTray;
      if (!tray) return;
      tray.replaceChildren();
      tray.hidden = !layoutEditing;
      if (!layoutEditing) return;
      const msg = m();
      tray.appendChild(element(doc, "div", "kcm-uc-hidden-title", msg["layout.hiddenTitle"]));
      if (!layoutConfig.hidden.length) {
        tray.appendChild(element(doc, "div", "kcm-uc-hidden-empty", msg["layout.noHidden"]));
        return;
      }
      for (const id of layoutConfig.hidden) {
        const item = element(doc, "div", "kcm-uc-hidden-item");
        item.dataset.hiddenModuleId = id;
        item.appendChild(element(doc, "span", "kcm-uc-hidden-label", moduleLabel(id)));
        const showBtn = button(doc, "kcm-uc-btn-plain kcm-uc-hidden-show", msg["layout.show"]);
        showBtn.dataset.layoutAction = "show";
        showBtn.addEventListener("click", (event2) => {
          event2.stopPropagation();
          layoutConfig = showModule(layoutConfig, id);
          persistLayout();
          applyLayoutState();
        });
        item.appendChild(showBtn);
        tray.appendChild(item);
      }
    }
    function setLayoutEditing(next) {
      layoutEditing = Boolean(next);
      root?.classList.toggle("is-layout-editing", layoutEditing);
      if (refs.layoutToggle) {
        setText2(refs.layoutToggle, layoutEditing ? m()["page.doneLayout"] : m()["page.customizeLayout"]);
        refs.layoutToggle.classList.toggle("is-active", layoutEditing);
      }
      if (refs.layoutEditBar) refs.layoutEditBar.hidden = !layoutEditing;
      for (const wrapper of moduleWrappers.values()) {
        const badge = wrapper.querySelector(".kcm-uc-module-badge");
        if (badge) badge.tabIndex = layoutEditing ? 0 : -1;
      }
      if (!layoutEditing) {
        closeAllMenus();
        cleanupDrag();
      }
      renderHiddenTray();
    }
    function beginModuleDrag2(event2) {
      if (!layoutEditing || event2.button !== 0 || event2.isPrimary === false) return;
      if (dragState2) return;
      const target = event2.target;
      if (target?.closest?.("button,input,select,textarea,a,summary,label,.kcm-uc-module-menu")) return;
      const wrapper = target?.closest?.(".kcm-uc-module");
      if (!wrapper || !moduleWrappers.has(wrapper.dataset?.moduleId)) return;
      event2.preventDefault?.();
      const fromMouse = event2.type === "mousedown";
      const pointerId = !fromMouse && Number.isFinite(Number(event2.pointerId)) ? Number(event2.pointerId) : null;
      if (pointerId !== null) {
        try {
          wrapper.setPointerCapture?.(pointerId);
        } catch {
        }
      }
      dragState2 = {
        wrapper,
        pointerId,
        fromMouse,
        startX: Number(event2.clientX) || 0,
        startY: Number(event2.clientY) || 0,
        lastX: Number(event2.clientX) || 0,
        lastY: Number(event2.clientY) || 0,
        active: false
      };
    }
    function placeDraggedModule2(grid, wrapper, x, y) {
      const candidates = [...grid.children].filter(
        (el) => el !== wrapper && el.classList?.contains("kcm-uc-module") && !el.hidden && !layoutConfig.hidden.includes(el.dataset.moduleId)
      );
      if (!candidates.length) {
        grid.appendChild(wrapper);
        return;
      }
      const measure = (el) => {
        const r = el.getBoundingClientRect();
        const left = Number(r.left) || 0;
        const top = Number(r.top) || 0;
        const width = Number(r.width) || Number(r.right) - left || 0;
        const height = Number(r.height) || Number(r.bottom) - top || 0;
        const right = Number.isFinite(Number(r.right)) ? Number(r.right) : left + width;
        const bottom = Number.isFinite(Number(r.bottom)) ? Number(r.bottom) : top + height;
        return { left, top, width, height, right, bottom };
      };
      let target = null;
      let rect = null;
      for (const candidate of candidates) {
        const r = measure(candidate);
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
          target = candidate;
          rect = r;
          break;
        }
      }
      if (!target) {
        let best = Infinity;
        for (const candidate of candidates) {
          const r = measure(candidate);
          const distance = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
          if (distance < best) {
            best = distance;
            target = candidate;
            rect = r;
          }
        }
      }
      const insideY = y >= rect.top && y <= rect.bottom;
      const before = insideY ? x <= rect.left + rect.width / 2 : y <= rect.top + rect.height / 2;
      const reference = before ? target : target.nextSibling;
      if (reference !== wrapper) grid.insertBefore(wrapper, reference || null);
    }
    function layoutPointerMatches(event2) {
      if (!dragState2) return false;
      const isPointer = typeof event2.type === "string" && event2.type.startsWith("pointer");
      if (dragState2.fromMouse) return !isPointer;
      if (!isPointer) return true;
      if (dragState2.pointerId === null) return true;
      return Number(event2.pointerId) === dragState2.pointerId;
    }
    function handleLayoutPointerMove(event2) {
      if (!layoutPointerMatches(event2)) return;
      const x = Number(event2.clientX) || 0;
      const y = Number(event2.clientY) || 0;
      dragState2.lastX = x;
      dragState2.lastY = y;
      if (!dragState2.active) {
        if (Math.hypot(x - dragState2.startX, y - dragState2.startY) < 5) return;
        dragState2.active = true;
        closeAllMenus();
        dragState2.wrapper.classList.add("is-dragging");
      }
      dragState2.wrapper.style.transform = `translate(${x - dragState2.startX}px, ${y - dragState2.startY}px)`;
    }
    function handleLayoutPointerEnd(event2) {
      if (!layoutPointerMatches(event2)) return;
      const state = dragState2;
      const wasActive = state.active;
      cleanupDrag();
      if (wasActive) armClickSuppression();
      if (!wasActive || !layoutEditing || !refs.modulesGrid) return;
      const x = Number.isFinite(Number(event2?.clientX)) ? Number(event2.clientX) : state.lastX;
      const y = Number.isFinite(Number(event2?.clientY)) ? Number(event2.clientY) : state.lastY;
      const grid = refs.modulesGrid;
      placeDraggedModule2(grid, state.wrapper, x, y);
      const visibleIds = [...grid.children].filter((el) => el.classList?.contains("kcm-uc-module") && !el.hidden).map((el) => el.dataset.moduleId);
      layoutConfig = {
        ...layoutConfig,
        order: reorderVisibleOrder(layoutConfig.order, layoutConfig.hidden, visibleIds)
      };
      persistLayout();
      applyLayoutState();
    }
    function disarmClickSuppression() {
      if (!clickSuppressCleanup) return;
      const cleanup = clickSuppressCleanup;
      clickSuppressCleanup = null;
      cleanup();
    }
    function armClickSuppression() {
      disarmClickSuppression();
      if (!doc?.addEventListener) return;
      const onClick = (ev) => {
        ev.preventDefault?.();
        ev.stopPropagation?.();
        disarmClickSuppression();
      };
      const onNextDown = () => disarmClickSuppression();
      doc.addEventListener("click", onClick, true);
      doc.addEventListener("pointerdown", onNextDown, true);
      doc.addEventListener("mousedown", onNextDown, true);
      clickSuppressCleanup = () => {
        doc.removeEventListener("click", onClick, true);
        doc.removeEventListener("pointerdown", onNextDown, true);
        doc.removeEventListener("mousedown", onNextDown, true);
      };
    }
    function cleanupDrag() {
      const state = dragState2;
      if (!state) return;
      dragState2 = null;
      if (state.pointerId !== null) {
        try {
          state.wrapper.releasePointerCapture?.(state.pointerId);
        } catch {
        }
      }
      state.wrapper.classList.remove("is-dragging");
      state.wrapper.style.transform = "";
    }
    function handleLayoutPointerCancel(event2) {
      if (!layoutPointerMatches(event2)) return;
      cleanupDrag();
    }
    function handleLayoutLostPointerCapture(event2) {
      if (!dragState2 || dragState2.fromMouse || dragState2.pointerId === null) return;
      if (event2.target && event2.target !== dragState2.wrapper) return;
      if (event2.pointerId !== void 0 && Number(event2.pointerId) !== dragState2.pointerId) return;
      cleanupDrag();
    }
    function handleWindowBlur() {
      if (dragState2) cleanupDrag();
    }
    function handleLayoutDocClick() {
      if (openMenuId !== null) closeAllMenus();
    }
    function handleLayoutKeydown(event2) {
      if (event2.key !== "Escape" || backdrop) return;
      if (openMenuId !== null) {
        closeAllMenus();
        event2.stopPropagation();
        return;
      }
      if (layoutEditing) setLayoutEditing(false);
    }
    function syncRangeButtons() {
      if (!refs.rangeSeg) return;
      for (const btn of refs.rangeSeg.querySelectorAll("[data-range]")) {
        btn.setAttribute("aria-pressed", String(btn.dataset.range === rangePreset));
      }
      if (refs.dateToggle) {
        const showCustom = rangePreset === "custom" && Boolean(customFromDay && customToDay);
        refs.dateToggle.classList.toggle("is-active", rangePreset === "custom");
        setText2(refs.dateToggle, showCustom ? `${shortDay(customFromDay)}~${shortDay(customToDay)}` : m()["range.date"]);
      }
    }
    function syncDaysButtons() {
      if (!refs.trendDayBtns) return;
      for (const [days, btn] of refs.trendDayBtns) btn.setAttribute("aria-pressed", String(Number(days) === Number(trendDays)));
    }
    function paceTag(pace, isMonth) {
      const msg = m();
      if (!pace.paceKnown) return null;
      if (pace.risk) return { text: msg["quota.tagRisk"], tone: "danger" };
      if (!isMonth && pace.paceRatio !== null && pace.paceRatio > 1.2) return { text: msg["quota.tagFast"], tone: "warn" };
      return { text: msg["quota.tagOk"], tone: "ok" };
    }
    function renderPaceWindow(parent, title, kind, usedPct, resetMs, pace, isMonth) {
      const msg = m();
      const block = element(doc, "div", `kcm-uc-pace-window kcm-uc-win-${kind}`);
      const top = element(doc, "div", "kcm-uc-pace-top");
      const labelGroup = element(doc, "div", "kcm-uc-pace-label-group");
      labelGroup.appendChild(element(doc, "span", "kcm-uc-pace-label", title));
      const tag = paceTag(pace, isMonth);
      if (tag) {
        const tagNode = element(doc, "span", "kcm-uc-pace-tag", tag.text);
        tagNode.dataset.tone = tag.tone;
        labelGroup.appendChild(tagNode);
      }
      top.appendChild(labelGroup);
      const right = element(doc, "div", "kcm-uc-pace-right");
      if (validNumber2(usedPct)) right.appendChild(element(doc, "span", "kcm-uc-pace-used-tag", msg["quota.used"]));
      right.appendChild(element(doc, "strong", "kcm-uc-pace-value", validNumber2(usedPct) ? `${Math.round(Number(usedPct))}%` : msg["today.noInput"]));
      top.appendChild(right);
      block.appendChild(top);
      if (pace.elapsedRatio !== null) {
        const barWrap = element(doc, "div", "kcm-uc-pace-bar");
        const fill = element(doc, "span", "kcm-uc-pace-fill");
        fill.dataset.tone = tag?.tone || "ok";
        fill.style.width = `${Math.max(0, Math.min(100, Number(usedPct) || 0))}%`;
        const marker = element(doc, "span", "kcm-uc-pace-marker");
        marker.style.left = `${(pace.elapsedRatio * 100).toFixed(2)}%`;
        barWrap.append(fill, marker);
        block.appendChild(barWrap);
        const meta = element(doc, "div", "kcm-uc-pace-meta");
        meta.appendChild(element(doc, "span", "", `${msg["quota.timeElapsed"]} ${Math.round(pace.elapsedRatio * 100)}%`));
        meta.appendChild(element(doc, "span", "", validNumber2(resetMs) && Number(resetMs) > 0 ? `${formatDurationMs(pace.resetInMs)} ${msg["quota.afterReset"]}` : ""));
        block.appendChild(meta);
        if (pace.paceKnown && tag && tag.tone !== "ok") {
          let desc = msg["quota.slightlyFaster"];
          if (pace.projectedExhaustMs !== null && validNumber2(resetMs) && pace.projectedExhaustMs < Number(resetMs) - 5 * 6e4) {
            desc = msg["quota.projectedExhaust"].replace("{dur}", formatDurationMs(Math.max(0, pace.projectedExhaustMs - Date.now())));
          }
          block.appendChild(element(doc, "div", "kcm-uc-pace-desc", desc));
        }
      } else if (validNumber2(resetMs) && Number(resetMs) > 0) {
        block.appendChild(element(doc, "div", "kcm-uc-pace-meta", `${msg["quota.resetAt"]} ${new Date(Number(resetMs)).toLocaleString()}`));
      }
      parent.appendChild(block);
    }
    function renderSparklineInto(container, values, color, { zeroBase = true, height = 56, viewWidth = 300, viewHeight = 64, withFill = true } = {}) {
      const { linePoints, areaPath, endX, endY } = sparklineSvgPaths(values, { width: viewWidth, height: viewHeight, pad: 4, zeroBase });
      const svg = svgElement(doc, "svg", {
        viewBox: `0 0 ${viewWidth} ${viewHeight}`,
        class: withFill ? "kcm-uc-sparkline" : "kcm-uc-trace-sparkline",
        preserveAspectRatio: "none",
        "aria-hidden": "true"
      });
      if (withFill && areaPath) {
        sparkGradientSeq += 1;
        const gid = `kcm-uc-spark-g-${sparkGradientSeq}`;
        const defs = svgElement(doc, "defs");
        const grad = svgElement(doc, "linearGradient", { id: gid, x1: "0", y1: "0", x2: "0", y2: "1" });
        grad.appendChild(svgElement(doc, "stop", { offset: "0%", "stop-color": color, "stop-opacity": "0.22" }));
        grad.appendChild(svgElement(doc, "stop", { offset: "100%", "stop-color": color, "stop-opacity": "0.02" }));
        defs.appendChild(grad);
        svg.appendChild(defs);
        svg.appendChild(svgElement(doc, "path", { d: areaPath, fill: `url(#${gid})`, stroke: "none" }));
      }
      if (linePoints) {
        svg.appendChild(svgElement(doc, "polyline", {
          points: linePoints,
          fill: "none",
          stroke: color,
          "stroke-width": withFill ? 1.8 : 1.6,
          "stroke-linejoin": "round",
          "stroke-linecap": "round",
          "vector-effect": "non-scaling-stroke"
        }));
        if (endX !== null) {
          svg.appendChild(svgElement(doc, "circle", { cx: endX, cy: endY, r: withFill ? 2.8 : 2.4, fill: color }));
        }
      }
      container.appendChild(svg);
      void height;
    }
    function renderQuotaPace(model) {
      const msg = m();
      const rows = Array.isArray(model.sharedQuota?.kimiRows) ? model.sharedQuota.kimiRows.filter(Boolean) : [];
      const rowMap = /* @__PURE__ */ new Map();
      for (const row of rows) {
        const id = String(row.id ?? row.label ?? "");
        if (id && !rowMap.has(id)) rowMap.set(id, row);
      }
      currentQuotaIds = [...rowMap.keys()];
      if (!currentQuotaIds.length) {
        for (const id of [...quotaWrappers.keys()]) {
          if (id !== "quota:empty") removeModuleWrapper(id);
        }
        const wrapper = ensureModuleWrapper("quota:empty");
        const content = moduleContents.get("quota:empty");
        content.replaceChildren();
        const emptyCard = element(doc, "div", "kcm-uc-quota-head-card");
        emptyCard.appendChild(element(doc, "p", "kcm-uc-muted", msg["quota.empty"]));
        content.appendChild(emptyCard);
        wrapper.dataset.kind = "quota";
      } else {
        for (const id of [...quotaWrappers.keys()]) {
          if (!id.startsWith("quota:") || id === "quota:empty") removeModuleWrapper(id);
          else if (!rowMap.has(id.slice("quota:".length))) removeModuleWrapper(id);
        }
        const now = Date.now();
        const byCh = model.quotaSamplesByChannel;
        for (const [id, row] of rowMap) {
          const isActive = model.activeChannelId ? id === String(model.activeChannelId) : row.active === true;
          const card = element(doc, "div", `kcm-uc-channel-card${isActive ? " is-active" : ""}`);
          card.dataset.channelId = id;
          const cHead = element(doc, "div", "kcm-uc-channel-head");
          const titleText = row.stale ? `~${row.label || row.id || "Kimi"}` : String(row.label || row.id || "Kimi");
          cHead.appendChild(element(doc, "span", "kcm-uc-channel-title", titleText));
          const badgeRow = element(doc, "div", "kcm-uc-channel-badge-row");
          if (row.stale) badgeRow.appendChild(element(doc, "span", "kcm-uc-stale-note", msg["quota.stale"]));
          if (isActive) badgeRow.appendChild(element(doc, "span", "kcm-uc-current-pill", msg["quota.currentChannel"]));
          cHead.appendChild(badgeRow);
          card.appendChild(cHead);
          const samples = byCh && Array.isArray(byCh[id]) ? byCh[id] : row.id === "kimi-current" && Array.isArray(model.quotaSamples) ? model.quotaSamples : [];
          const cleanSamples = samples.filter((s) => s && Number.isFinite(Number(s.t)) && Number.isFinite(Number(s.pct)));
          const p5 = computeWindowPace({
            usedPct: row.fiveHourPct,
            resetMs: row.fiveHourResetMs,
            windowMs: MIN_FIVE_HOUR_MS,
            now,
            samples: cleanSamples
          });
          renderPaceWindow(card, msg["quota.window5h"], "5h", row.fiveHourPct, row.fiveHourResetMs, p5, false);
          if (validNumber2(row.monthPct)) {
            const pm = computeWindowPace({
              usedPct: row.monthPct,
              resetMs: row.monthResetMs,
              windowMs: monthWindowMs(Number(row.monthResetMs), now, readBillingAnchorDay()),
              now,
              minRiskUsedPct: 80,
              samples: []
            });
            renderPaceWindow(card, msg["quota.windowMonth"], "month", row.monthPct, row.monthResetMs, pm, true);
          }
          const sparkRow = element(doc, "div", "kcm-uc-channel-spark");
          sparkRow.appendChild(element(doc, "span", "", cleanSamples.length >= 2 ? msg["quota.spark6h"] : msg["quota.sampleCollecting"]));
          if (cleanSamples.length >= 2) {
            renderSparklineInto(sparkRow, cleanSamples.map((s) => Number(s.pct)), "var(--uc-accent)", { withFill: false, viewWidth: 120, viewHeight: 26 });
          }
          card.appendChild(sparkRow);
          ensureModuleWrapper(`quota:${id}`);
          moduleContents.get(`quota:${id}`)?.replaceChildren(card);
        }
      }
      layoutConfig = normalizeLayoutConfig(layoutConfig, { quotaIds: currentQuotaIds });
      applyLayoutState();
    }
    function resolveTodayViewData(model) {
      if (model.todayOverview && typeof model.todayOverview === "object") {
        const t2 = model.todayOverview;
        const input2 = (Number(t2.uncachedInput) || 0) + (Number(t2.cacheRead) || 0) + (Number(t2.cacheWrite) || 0);
        return {
          loading: Boolean(t2.loading),
          totalTokens: Number(t2.totalTokens) || 0,
          newTokens: Number(t2.newTokens) || 0,
          cacheRead: Number(t2.cacheRead) || 0,
          cacheHitPercent: t2.cacheHitPercent !== void 0 && t2.cacheHitPercent !== null && Number.isFinite(Number(t2.cacheHitPercent)) ? Number(t2.cacheHitPercent) : input2 > 0 ? (Number(t2.cacheRead) || 0) / input2 * 100 : null
        };
      }
      const merged = model.merged || {};
      const todayKey2 = merged.todayKey || "";
      const item = (Array.isArray(merged.dailySeries) ? merged.dailySeries : []).find((d) => d.day === todayKey2);
      const b = item?.b || [0, 0, 0, 0];
      const input = (Number(b[0]) || 0) + (Number(b[1]) || 0) + (Number(b[2]) || 0);
      return {
        loading: false,
        totalTokens: sum4(b),
        newTokens: (Number(b[0]) || 0) + (Number(b[2]) || 0) + (Number(b[3]) || 0),
        cacheRead: Number(b[1]) || 0,
        cacheHitPercent: input > 0 ? (Number(b[1]) || 0) / input * 100 : null
      };
    }
    function renderTodayStrip(model) {
      const strip = refs.todayStrip;
      strip.replaceChildren();
      const msg = m();
      const t2 = resolveTodayViewData(model);
      const ds = model.merged?.todayDeepseek || {};
      const wallet = model.sharedQuota?.deepseek;
      const loadingToday = t2.loading === true;
      const makeCell = (labelText, extraClass = "") => {
        const cell = element(doc, "div", `kcm-uc-today-cell ${extraClass}`.trim());
        cell.appendChild(element(doc, "div", "kcm-uc-today-label", labelText));
        return cell;
      };
      const c1 = makeCell(msg["today.tokenLabel"]);
      c1.appendChild(element(doc, "div", "kcm-uc-today-val", loadingToday ? msg["today.loading"] : formatCompactTokens(t2.totalTokens)));
      c1.appendChild(element(doc, "div", "kcm-uc-today-sub", loadingToday ? msg["status.loading"] : msg["today.newSub"].replace("{v}", formatCompactTokens(t2.newTokens))));
      const c2 = makeCell(msg["today.hitLabel"]);
      c2.appendChild(element(doc, "div", "kcm-uc-today-val", loadingToday ? msg["today.loading"] : t2.cacheHitPercent !== null ? `${t2.cacheHitPercent.toFixed(1)}%` : msg["today.noInput"]));
      c2.appendChild(element(doc, "div", "kcm-uc-today-sub", loadingToday ? "" : msg["today.cacheReadSub"].replace("{v}", formatCompactTokens(t2.cacheRead))));
      const c3 = makeCell(msg["today.dsCostLabel"], "kcm-uc-today-ds");
      c3.appendChild(element(doc, "div", "kcm-uc-today-val kcm-uc-ds-cost", loadingToday ? msg["today.loading"] : `${msg["footer.approx"]} \xA5${moneyShort(ds.costNano, 2)}`));
      const sub3 = element(doc, "div", "kcm-uc-today-sub");
      const dsCalls = Number(ds.calls) || 0;
      const dsCost = Number(ds.costNano) || 0;
      if (loadingToday) {
        sub3.textContent = msg["status.loading"];
      } else if (dsCalls === 0 && dsCost === 0 && model.status !== "loading") {
        sub3.textContent = msg["today.dsZeroHint"];
      } else {
        sub3.textContent = msg["today.cacheSavedSub"].replace("{v}", moneyShort(ds.cacheSavedNano, 2));
        const pk = (Number(ds.peakCostNano) || 0) + (Number(ds.offPeakCostNano) || 0);
        if (pk > 0) {
          sub3.textContent += ` \xB7 ${msg["today.offPeakSub"].replace("{p}", String(Math.round((Number(ds.offPeakCostNano) || 0) / pk * 100)))}`;
        }
      }
      c3.appendChild(sub3);
      const c4 = makeCell(msg["today.dsBalanceLabel"], "kcm-uc-today-balance");
      c4.appendChild(element(doc, "div", "kcm-uc-today-val kcm-uc-ds-balance", wallet && validNumber2(wallet.total) ? `\xA5${Number(wallet.total).toFixed(2)}` : msg["today.balanceMissing"]));
      const sub4 = element(doc, "div", "kcm-uc-today-sub");
      if (wallet && validNumber2(wallet.granted) && validNumber2(wallet.paid)) {
        sub4.textContent = msg["today.balanceBreakdown"].replace("{g}", Number(wallet.granted).toFixed(2)).replace("{p}", Number(wallet.paid).toFixed(2));
      }
      const balRefresh = makeRefreshBtn(doc, "kcm-uc-btn-plain kcm-uc-balance-refresh", msg["today.refreshBalance"], () => callbacks.onRefreshBalance());
      sub4.appendChild(balRefresh);
      c4.appendChild(sub4);
      strip.append(c1, c2, c3, c4);
    }
    function renderRangeOverview(model) {
      const msg = m();
      const merged = model.merged || {};
      setText2(refs.rangeTitle, rangeTitleText(model));
      renderRangeCards(model, merged, msg);
      renderBuckets(model, merged);
      renderScopeBreakdown(merged, msg);
      applyLayoutState();
    }
    function deltaText(cur, prev, isPercentPoint = false) {
      if (!validNumber2(cur) || !validNumber2(prev) || Number(prev) <= 0) return "";
      if (isPercentPoint) {
        const diff = Number(cur) - Number(prev);
        if (!Number.isFinite(diff)) return "";
        const sign2 = diff > 0 ? "\u2191" : diff < 0 ? "\u2193" : "";
        return m()["stat.deltaPctPoint"].replace("{sign}", sign2 ? `${sign2} ` : "").replace("{v}", Math.abs(diff).toFixed(1));
      }
      const ratio = (Number(cur) - Number(prev)) / Number(prev) * 100;
      if (!Number.isFinite(ratio)) return "";
      const sign = ratio > 0.05 ? "\u2191" : ratio < -0.05 ? "\u2193" : "";
      return m()["stat.deltaVsPrev"].replace("{sign}", sign ? `${sign} ` : "").replace("{v}", Math.abs(ratio).toFixed(1));
    }
    function renderRangeCards(model, merged, msg) {
      const targets = [
        moduleContents.get("statTotal"),
        moduleContents.get("statInput"),
        moduleContents.get("statCacheHit"),
        moduleContents.get("statCost")
      ];
      targets.forEach((target) => target?.replaceChildren());
      const k = merged.rangeKpis || { b: merged.bucketTotals || [0, 0, 0, 0], totalTokens: sum4(merged.bucketTotals), effectiveTokens: 0, requests: 0, costNano: 0, cacheSavedNano: 0 };
      const prev = merged.prevRangeKpis || {};
      const hasPrev = model.rangePreset !== "all" && Number(prev.requests) > 0;
      const b = Array.isArray(k.b) ? k.b : [0, 0, 0, 0];
      const total = sum4(b);
      const eff = validNumber2(k.effectiveTokens) ? Number(k.effectiveTokens) : b[0] + b[2] + b[3];
      const cacheShare = total > 0 ? `${((Number(b[1]) || 0) / total * 100).toFixed(1)}%` : "0.0%";
      const daily = Array.isArray(merged.rangeDailySeries) ? merged.rangeDailySeries : Array.isArray(merged.dailySeries) ? merged.dailySeries : [];
      const bounds = model.range || merged.range || {};
      const inRangeDaily = daily.filter((it) => (!bounds.fromDay || it.day >= bounds.fromDay) && (!bounds.toDay || it.day <= bounds.toDay));
      const daysLimit = model.rangePreset === "7d" ? 7 : model.rangePreset === "30d" ? 30 : inRangeDaily.length || 1;
      const slice = model.rangePreset === "custom" ? inRangeDaily : inRangeDaily.length ? inRangeDaily.slice(-daysLimit) : [];
      const startDate = slice.length ? dotDay(slice[0].day) : "";
      const endDate = slice.length ? dotDay(slice[slice.length - 1].day) : "";
      const makeCard = (labelText, sourceKey, target) => {
        const card = element(doc, "div", "kcm-uc-stat-card");
        const top = element(doc, "div", "kcm-uc-stat-top");
        top.appendChild(element(doc, "span", "kcm-uc-stat-label", labelText));
        if (sourceKey) top.appendChild(makeSourceTag(sourceKey));
        card.appendChild(top);
        const sparkWrap = element(doc, "div", "kcm-uc-stat-spark");
        const dates = element(doc, "div", "kcm-uc-spark-dates");
        dates.append(element(doc, "span", "", startDate), element(doc, "span", "", endDate));
        card.append(sparkWrap, dates);
        target?.appendChild(card);
        return { card, top, sparkWrap };
      };
      const c1 = makeCard(msg["stat.totalToken"], "", targets[0]);
      c1.card.dataset.stat = "total";
      const pair = element(doc, "div", "kcm-uc-dual-vals");
      const primaryIsFresh = tokenBasis === "fresh";
      const mkNum = (tagText, valText, isPrimary) => {
        const item = element(doc, "div", `kcm-uc-dual-item${isPrimary ? " is-primary" : ""}`);
        item.appendChild(element(doc, "span", "kcm-uc-dual-tag", tagText));
        item.appendChild(element(doc, "span", `kcm-uc-dual-num${isPrimary ? " kcm-uc-stat-val" : ""}`, valText));
        return item;
      };
      const grossNode = mkNum(msg["stat.inclCache"], formatCompactTokens(total), !primaryIsFresh);
      const freshNode = mkNum(msg["stat.newToken"], formatCompactTokens(eff), primaryIsFresh);
      pair.append(...primaryIsFresh ? [freshNode, grossNode] : [grossNode, freshNode]);
      c1.card.insertBefore(pair, c1.sparkWrap);
      c1.card.insertBefore(element(
        doc,
        "div",
        "kcm-uc-stat-sub",
        msg["stat.cacheShareSub"].replace("{p}", cacheShare)
      ), c1.sparkWrap);
      if (hasPrev) {
        const dt = deltaText(primaryIsFresh ? eff : total, primaryIsFresh ? Number(prev.effectiveTokens) || 0 : Number(prev.totalTokens) || sum4(prev.b));
        if (dt) c1.top.appendChild(element(doc, "span", "kcm-uc-stat-delta", dt));
      }
      renderSparklineInto(c1.sparkWrap, slice.map((it) => primaryIsFresh ? Number(it.effectiveTokens) || Number(it.b?.[0]) + Number(it.b?.[2]) + Number(it.b?.[3]) : sum4(it.b)), "var(--uc-accent)");
      const c2 = makeCard(msg["stat.uncachedInput"], "", targets[1]);
      c2.card.dataset.stat = "inputOther";
      const v2 = element(doc, "div", "kcm-uc-stat-val kcm-uc-stat-single", formatCompactTokens(b[0]));
      c2.card.insertBefore(v2, c2.sparkWrap);
      c2.card.insertBefore(element(
        doc,
        "div",
        "kcm-uc-stat-sub",
        `${msg["stat.cacheReadLabel"]} ${formatCompactTokens(b[1])} \xB7 ${msg["stat.cacheWriteLabel"]} ${formatCompactTokens(b[2])}`
      ), c2.sparkWrap);
      if (hasPrev) {
        const dt = deltaText(b[0], prev.b?.[0]);
        if (dt) c2.top.appendChild(element(doc, "span", "kcm-uc-stat-delta", dt));
      }
      renderSparklineInto(c2.sparkWrap, slice.map((it) => Number(it.b?.[0]) || 0), "#5b9bd5");
      const c3 = makeCard(msg["stat.cacheHit"], "", targets[2]);
      c3.card.dataset.stat = "cacheHit";
      c3.card.insertBefore(element(
        doc,
        "div",
        "kcm-uc-stat-val kcm-uc-stat-single",
        validNumber2(k.cacheHitPercent) ? `${Number(k.cacheHitPercent).toFixed(1)}%` : msg["today.noInput"]
      ), c3.sparkWrap);
      c3.card.insertBefore(element(doc, "div", "kcm-uc-stat-sub", msg["today.cacheReadSub"].replace("{v}", formatCompactTokens(b[1]))), c3.sparkWrap);
      if (hasPrev && validNumber2(prev.cacheHitPercent)) {
        const dt = deltaText(k.cacheHitPercent, prev.cacheHitPercent, true);
        if (dt) c3.top.appendChild(element(doc, "span", "kcm-uc-stat-delta", dt));
      }
      renderSparklineInto(c3.sparkWrap, slice.map((it) => {
        const bb = it.b || [0, 0, 0, 0];
        const input = (Number(bb[0]) || 0) + (Number(bb[1]) || 0) + (Number(bb[2]) || 0);
        return input > 0 ? Number(bb[1]) / input * 100 : 0;
      }), "#d29922", { zeroBase: false });
      const c4 = makeCard(msg["stat.rangeCost"], "source.estimate", targets[3]);
      c4.card.dataset.stat = "cost";
      c4.card.insertBefore(element(doc, "div", "kcm-uc-stat-val kcm-uc-stat-single", `${msg["footer.approx"]} \xA5${moneyShort(k.costNano, 2)}`), c4.sparkWrap);
      let sub4 = msg["stat.costSub"].replace("{s}", moneyShort(Number(k.cacheSavedNano) || 0, 2)).replace("{n}", formatInt(Number(k.requests) || 0));
      const unpricedTotal = (Number(k.unpricedCount) || 0) + (Number(k.unreadableCount) || 0);
      if (unpricedTotal > 0) sub4 += ` \xB7 ${msg["stat.unpricedExtra"].replace("{n}", String(unpricedTotal))}`;
      c4.card.insertBefore(element(doc, "div", "kcm-uc-stat-sub", sub4), c4.sparkWrap);
      if (hasPrev) {
        const dt = deltaText(k.costNano, prev.costNano);
        if (dt) c4.top.appendChild(element(doc, "span", "kcm-uc-stat-delta", dt));
      }
      renderSparklineInto(c4.sparkWrap, slice.map((it) => Number(it.costNano) || 0), "#3fb68b");
    }
    function renderBuckets(model, merged) {
      const buckets = Array.isArray(merged?.rangeKpis?.b) ? merged.rangeKpis.b : merged?.rangeKpis ? merged.rangeKpis.b : model.merged?.bucketTotals || [0, 0, 0, 0];
      const list2 = Array.isArray(buckets) ? buckets : [0, 0, 0, 0];
      const sum = sum4(list2);
      refs.bucketLegend.replaceChildren();
      for (let i = 0; i < 4; i += 1) {
        const value = Number(list2[i]) || 0;
        const sharePct = sum > 0 ? value / sum * 100 : 0;
        const seg = refs.fourBar.querySelector(`[data-bucket="${BUCKET_KEYS2[i]}"]`);
        if (seg) {
          seg.style.width = `${sharePct}%`;
          seg.style.background = BUCKET_COLORS[i];
        }
        const item = element(doc, "span", "kcm-uc-bucket-legend-item");
        const swatch = element(doc, "span", "kcm-uc-bucket-key");
        swatch.style.background = BUCKET_COLORS[i];
        item.append(swatch, doc.createTextNode(`${m()["bucket." + BUCKET_KEYS2[i]]} ${formatCompactTokens(value)} \xB7 ${sharePct.toFixed(1)}%`));
        refs.bucketLegend.appendChild(item);
      }
    }
    function renderScopeBreakdown(merged, msg) {
      const node = refs.scopeBox;
      node.replaceChildren();
      const scopes = merged?.scopeTable || {};
      const mainN = Number(scopes.turnMain) || 0;
      const subAgentN = Number(scopes.turnSub) || 0;
      const otherN = (Number(scopes.session) || 0) + (Number(scopes.prediction) || 0) + (Number(scopes.unassigned) || 0);
      const totalCalls = mainN + subAgentN + otherN;
      scopeUnavailable = totalCalls <= 0;
      if (scopeUnavailable) {
        node.hidden = true;
        return;
      }
      node.hidden = false;
      const head = element(doc, "div", "kcm-uc-scope-head");
      head.append(element(doc, "span", "kcm-uc-scope-title", msg["scope.barTitle"]), makeSourceTag("source.ledger"));
      const bar = element(doc, "div", "kcm-uc-scope-bar");
      const legend = element(doc, "div", "kcm-uc-scope-legend");
      const parts = [
        { name: msg["scope.mainTurns"], n: mainN, color: BUCKET_COLORS[0] },
        { name: msg["scope.subagents"], n: subAgentN, color: BUCKET_COLORS[1] },
        { name: msg["scope.compactBg"], n: otherN, color: BUCKET_COLORS[2] }
      ];
      for (const part of parts) {
        const pct = part.n / totalCalls * 100;
        if (part.n > 0) {
          const seg = element(doc, "span");
          seg.style.width = `${pct}%`;
          seg.style.background = part.color;
          bar.appendChild(seg);
        }
        legend.appendChild(element(doc, "span", "", `${part.name} ${pct.toFixed(1)}%`));
      }
      node.append(head, bar, legend);
    }
    function hideTooltip() {
      if (tooltip) tooltip.hidden = true;
    }
    function positionTooltip(anchorEl) {
      if (!tooltip) return;
      let rect;
      try {
        rect = anchorEl.getBoundingClientRect();
      } catch {
        rect = { left: 0, right: 0, top: 0 };
      }
      const viewWidth = doc.defaultView?.innerWidth || 1024;
      const width = tooltip.offsetWidth || 260;
      let left = (rect?.right || 0) + 12;
      if (left + width > viewWidth - 8) left = Math.max(8, (rect?.left || 0) - width - 12);
      tooltip.style.left = `${Math.max(8, left)}px`;
      tooltip.style.top = `${Math.max(8, rect?.top || 8)}px`;
    }
    function showTooltip(bar, item, mode) {
      const msg = m();
      const isHourly = mode === "hourly";
      const isCost = mode === "cost";
      if (!tooltip || destroyed) return;
      tooltip.replaceChildren();
      tooltip.appendChild(element(doc, "div", "kcm-uc-chart-tip-title", isHourly ? `${item.hour}:00\u2013${item.hour}:59` : item.day));
      for (let i = 0; i < 4; i += 1) {
        tooltip.appendChild(element(doc, "div", "kcm-uc-chart-tip-line", `${msg["bucket." + BUCKET_KEYS2[i]]} ${formatInt(item.b?.[i])}`));
      }
      if (isHourly || isCost) {
        tooltip.appendChild(element(doc, "div", "kcm-uc-chart-tip-line", `${msg["footer.approx"]} \xA5${moneyShort(item.costNano, 4)}`));
        if (isHourly && Number.isFinite(item.requests)) tooltip.appendChild(element(doc, "div", "kcm-uc-chart-tip-line", `${msg["kpi.requests"]} ${formatInt(item.requests)}`));
      } else {
        tooltip.appendChild(element(doc, "div", "kcm-uc-chart-tip-line", `${msg["kpi.requests"]} ${formatInt(item.requests)} \xB7 ${msg["footer.approx"]} \xA5${moneyShort(item.costNano, 4)}`));
      }
      const models = Array.isArray(item.models) ? item.models.slice(0, 4) : [];
      for (const model of models) {
        const tokens = Number(model.totalTokens) || sum4(model.b);
        const pct = item.totalTokens > 0 ? ` ${(tokens / item.totalTokens * 100).toFixed(1)}%` : "";
        tooltip.appendChild(element(doc, "div", "kcm-uc-chart-tip-line", `${model.label || model.model} ${formatCompactTokens(tokens)}${pct}`));
      }
      tooltip.hidden = false;
      positionTooltip(bar);
    }
    function showHeatTooltip(anchorEl, cell) {
      if (!tooltip || destroyed) return;
      tooltip.replaceChildren();
      tooltip.appendChild(element(doc, "div", "kcm-uc-chart-tip-title", cell.key));
      tooltip.appendChild(element(
        doc,
        "div",
        "kcm-uc-chart-tip-line",
        cell.total > 0 ? `${formatInt(cell.total)} Token` : m()["heat.noRecord"]
      ));
      tooltip.hidden = false;
      positionTooltip(anchorEl);
    }
    function moveBarFocus(bar, direction) {
      const svg = bar.closest("svg");
      const bars = [...svg?.querySelectorAll(".kcm-uc-bar") || []];
      const idx = bars.indexOf(bar);
      const next = bars[idx + direction];
      if (!next) return;
      for (const item of bars) item.setAttribute("tabindex", item === next ? "0" : "-1");
      try {
        next.focus();
      } catch {
      }
    }
    function renderTrend(model) {
      hideTooltip();
      syncDaysButtons();
      const targets = {
        tokens: moduleContents.get("trendTokens"),
        cost: moduleContents.get("trendCost"),
        hourly: moduleContents.get("trendHourly")
      };
      if (!targets.tokens || !targets.cost || !targets.hourly) return;
      Object.values(targets).forEach((target) => target.replaceChildren());
      const msg = m();
      const merged = model.merged || {};
      const series = Array.isArray(merged.dailySeries) ? merged.dailySeries : [];
      const dailyItems = series.slice(-Math.max(1, trendDays));
      const hourlySrc = Array.isArray(merged.hourlySeries) ? merged.hourlySeries : [];
      const hourlyItems = Array.from({ length: 24 }, (_, h) => hourlySrc[h] || { hour: h, b: [0, 0, 0, 0], costNano: 0, totalTokens: 0, requests: 0 });
      const todayKey2 = merged.todayKey || "";
      const windowTotal = dailyItems.reduce((acc, it) => acc + sum4(it.b), 0);
      setText2(refs.trendTotal, `${msg["trend.rangeTotal"]} \xB7 ${formatCompactTokens(windowTotal)}`);
      let peakHour = -1;
      let peakHourTokens = 0;
      for (const hItem of hourlyItems) {
        const t2 = sum4(hItem.b);
        if (t2 > peakHourTokens) {
          peakHourTokens = t2;
          peakHour = Number(hItem.hour);
        }
      }
      const hourlyFoot = peakHourTokens > 0 ? `${msg["trend.peakHour"].replace("{h}", String(peakHour)).replace("{next}", String((peakHour + 1) % 24))} \xB7 ${msg["trend.footHourlyRange"]}` : msg["trend.footHourlyRange"];
      const specs = [
        { mode: "tokens", title: msg["trend.tokenDay"], sub: msg["trend.subTokensDaily"].replace("{n}", String(trendDays)), items: dailyItems, foot: msg["trend.footTokens"] },
        { mode: "cost", title: msg["trend.costDay"], sub: msg["trend.subCostDaily"].replace("{n}", String(trendDays)), items: dailyItems, foot: msg["trend.footCost"] },
        { mode: "hourly", title: msg["trend.hourlyDist"], sub: msg["trend.subHourly"], items: hourlyItems, foot: hourlyFoot }
      ];
      for (const spec of specs) {
        const card = element(doc, "div", "kcm-uc-trend-card");
        const head = element(doc, "div", "kcm-uc-trend-card-head");
        head.appendChild(element(doc, "div", "kcm-uc-trend-card-title", spec.title));
        let modelStacks = null;
        if (spec.mode === "tokens") {
          const rightHead = element(doc, "div", "kcm-uc-trend-controls");
          rightHead.appendChild(element(doc, "span", "kcm-uc-trend-card-sub", spec.sub));
          const stackSeg = element(doc, "div", "kcm-uc-seg kcm-uc-stack-mode");
          for (const [modeKey, labelKey] of [["model", "trend.byModel"], ["bucket", "trend.byBucket"]]) {
            const btn = makeSegButton(msg[labelKey], stackMode === modeKey, () => {
              stackMode = modeKey;
              renderTrend(lastModel);
              try {
                targets.tokens.querySelector(`[data-stack="${stackMode}"]`)?.focus?.({ preventScroll: true });
              } catch {
              }
            }, "kcm-uc-stack-btn");
            btn.dataset.stack = modeKey;
            stackSeg.appendChild(btn);
          }
          rightHead.appendChild(stackSeg);
          head.appendChild(rightHead);
          const hasModelData = spec.items.some((it) => Array.isArray(it.models) && it.models.length > 0);
          if (stackMode === "model" && hasModelData) modelStacks = buildModelStackData(spec.items, 5, msg["trend.otherModels"]);
        } else {
          head.appendChild(element(doc, "span", "kcm-uc-trend-card-sub", spec.sub));
        }
        card.appendChild(head);
        const isHourly = spec.mode === "hourly";
        const isCost = spec.mode === "cost";
        const items = spec.items;
        const svg = svgElement(doc, "svg", { viewBox: "0 0 460 212", role: "group", "aria-label": spec.title, "data-chart": spec.mode });
        const plotLeft = 52;
        const plotWidth = 394;
        const baseline = 168;
        const height = 108;
        const slot = items.length ? plotWidth / items.length : plotWidth;
        const barWidth = Math.max(3, slot * (isHourly ? 0.64 : 0.62));
        const valueOf = (it, idx) => {
          if (isCost) return Number(it.costNano) || 0;
          if (modelStacks) return modelStacks.rows[idx].segments.reduce((acc, seg) => acc + seg.value, 0);
          return sum4(it.b);
        };
        const maxValue = Math.max(0, ...items.map((it, idx) => valueOf(it, idx)));
        const scaleMax = Math.max(1, maxValue);
        const tickText = (v) => isCost ? costTickLabel(v) : formatCompactTokens(v);
        for (const ratio of [0, 1 / 3, 2 / 3, 1]) {
          const y = Math.round((baseline - ratio * height) * 10) / 10;
          svg.appendChild(svgElement(doc, "line", { x1: plotLeft, x2: plotLeft + plotWidth, y1: y, y2: y, class: "kcm-uc-grid-line" }));
          const label = svgElement(doc, "text", { x: plotLeft - 6, y: y + 3, class: "kcm-uc-axis-text kcm-uc-y-tick", "text-anchor": "end" });
          label.textContent = tickText(Math.round(scaleMax * ratio));
          svg.appendChild(label);
        }
        items.forEach((item, index) => {
          const v = valueOf(item, index);
          const isToday = !isHourly && Boolean(item.day) && (todayKey2 ? item.day === todayKey2 : index === items.length - 1);
          const x = plotLeft + slot * index + (slot - barWidth) / 2;
          const group = svgElement(doc, "g", {
            class: isToday ? "kcm-uc-bar is-today" : "kcm-uc-bar",
            "data-day": isHourly ? `hour-${item.hour}` : item.day,
            tabindex: index === 0 ? "0" : "-1",
            role: "button",
            "aria-label": isHourly ? msg["trend.hourAria"].replace("{h}", String(item.hour)) : `${item.day}${isToday ? msg["trend.todayInProgress"] : ""}`
          });
          if (isCost) {
            const bh = height * ((Number(item.costNano) || 0) / scaleMax);
            if (v > 0) {
              group.appendChild(svgElement(doc, "rect", { x, y: baseline - bh, width: barWidth, height: Math.max(1, bh), fill: "var(--uc-accent)" }));
            } else {
              group.appendChild(svgElement(doc, "rect", { x, y: baseline - 1.5, width: barWidth, height: 1.5, fill: "rgba(128,128,128,0.28)" }));
            }
          } else if (modelStacks) {
            let yCursor = baseline;
            for (const seg of modelStacks.rows[index].segments) {
              const partH = height * (seg.value / scaleMax);
              yCursor -= partH;
              if (partH > 0.3) group.appendChild(svgElement(doc, "rect", { x, y: yCursor, width: barWidth, height: partH, fill: seg.color }));
            }
            if (v <= 0) group.appendChild(svgElement(doc, "rect", { x, y: baseline - 1.5, width: barWidth, height: 1.5, fill: "rgba(128,128,128,0.28)" }));
          } else {
            let yCursor = baseline;
            for (let bIdx = 0; bIdx < 4; bIdx += 1) {
              const partH = height * ((Number(item.b?.[bIdx]) || 0) / scaleMax);
              yCursor -= partH;
              if (partH > 0.3) group.appendChild(svgElement(doc, "rect", { x, y: yCursor, width: barWidth, height: partH, fill: BUCKET_COLORS[bIdx] }));
            }
            if (sum4(item.b) === 0) group.appendChild(svgElement(doc, "rect", { x, y: baseline - 1.5, width: barWidth, height: 1.5, fill: "rgba(128,128,128,0.28)" }));
          }
          group.addEventListener("mouseenter", () => showTooltip(group, item, spec.mode));
          group.addEventListener("focus", () => showTooltip(group, item, spec.mode));
          group.addEventListener("mouseleave", hideTooltip);
          group.addEventListener("blur", hideTooltip);
          group.addEventListener("keydown", (event2) => {
            if (event2.key === "ArrowRight" || event2.key === "ArrowLeft") {
              event2.preventDefault();
              moveBarFocus(group, event2.key === "ArrowRight" ? 1 : -1);
            } else if (event2.key === "Escape") {
              event2.preventDefault();
              event2.stopPropagation();
              hideTooltip();
            }
          });
          svg.appendChild(group);
        });
        if (maxValue > 0 && !isHourly) {
          let peakIdx = 0;
          for (let i = 1; i < items.length; i += 1) {
            if (valueOf(items[i], i) > valueOf(items[peakIdx], peakIdx)) peakIdx = i;
          }
          const peakItem = items[peakIdx];
          const peakX = Math.max(plotLeft + 45, Math.min(plotLeft + plotWidth - 45, plotLeft + slot * peakIdx + slot / 2));
          const peakText = svgElement(doc, "text", { x: peakX, y: 40, class: "kcm-uc-peak-label", "text-anchor": "middle" });
          peakText.textContent = msg["trend.peak"].replace("{day}", shortDay(peakItem.day)).replace("{val}", isCost ? `\xA5${moneyShort(peakItem.costNano, 2)}` : formatCompactTokens(maxValue));
          svg.appendChild(peakText);
        }
        items.forEach((item, index) => {
          const show = isHourly ? item.hour % 6 === 0 : items.length <= 8 || index % 2 === 0 || index === items.length - 1;
          if (!show) return;
          const cx = plotLeft + slot * index + slot / 2;
          const t2 = svgElement(doc, "text", { x: cx, y: 190, class: "kcm-uc-axis-text", "text-anchor": "middle" });
          t2.textContent = isHourly ? msg["trend.hourTick"].replace("{h}", String(item.hour)) : shortDay(item.day);
          svg.appendChild(t2);
        });
        card.appendChild(svg);
        if (spec.mode === "tokens") {
          const legend = element(doc, "div", "kcm-uc-chart-legend");
          const entries = modelStacks ? modelStacks.legend : BUCKET_KEYS2.map((key, i) => ({ key, label: msg[`bucket.${key}`], color: BUCKET_COLORS[i] }));
          for (const entry of entries) {
            const item = element(doc, "span");
            const dot = element(doc, "span", "kcm-uc-bucket-key");
            dot.style.background = entry.color;
            item.append(dot, doc.createTextNode(entry.label));
            legend.appendChild(item);
          }
          card.appendChild(legend);
        }
        card.appendChild(element(doc, "div", "kcm-uc-trend-card-foot", spec.foot));
        targets[spec.mode].appendChild(card);
      }
    }
    function resolveHeatmapViewData(model) {
      if (model.heatmapOverview && typeof model.heatmapOverview === "object" && model.heatmapOverview.dailyInput) {
        return model.heatmapOverview;
      }
      const merged = model.merged || {};
      const endKey = merged.todayKey || (Array.isArray(merged.dailySeries) && merged.dailySeries.length ? merged.dailySeries[merged.dailySeries.length - 1].day : "") || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
      const dailyInput = {};
      for (const item of Array.isArray(merged.dailySeries) ? merged.dailySeries : []) {
        if (!item?.day || item.day > endKey) continue;
        const b = item.b || [0, 0, 0, 0];
        dailyInput[item.day] = { input: (Number(b[0]) || 0) + (Number(b[1]) || 0) + (Number(b[2]) || 0), output: Number(b[3]) || 0 };
      }
      const data = buildHeatmapData(dailyInput, endKey, HEATMAP_DAYS);
      let activeDays = 0;
      let totalTokens = 0;
      let peakDay = null;
      let peakTokens = 0;
      for (const week of data.weeks) {
        for (const cell of week) {
          totalTokens += cell.total;
          if (cell.total > 0) activeDays += 1;
          if (cell.total > peakTokens) {
            peakTokens = cell.total;
            peakDay = cell.key;
          }
        }
      }
      const subTokens = Number(merged.rangeKpis?.subagentTokens) || 0;
      return {
        dayCount: HEATMAP_DAYS,
        endKey,
        dailyInput,
        activeDays,
        totalTokens,
        activeDailyAvgTokens: activeDays > 0 ? Math.round(totalTokens / activeDays) : 0,
        mainSessionTokens: Math.max(0, totalTokens - subTokens),
        subagentTokens: subTokens,
        peakDay,
        peakTokens
      };
    }
    function renderActivity(model) {
      const heatTarget = moduleContents.get("heatmap");
      const summaryTarget = moduleContents.get("rangeSummary");
      if (!heatTarget || !summaryTarget) return;
      heatTarget.replaceChildren();
      summaryTarget.replaceChildren();
      const msg = m();
      const hm = resolveHeatmapViewData(model);
      const { weeks } = buildHeatmapData(hm.dailyInput, hm.endKey, hm.dayCount || HEATMAP_DAYS);
      const left = element(doc, "div", "kcm-uc-heatmap-card");
      const lHead = element(doc, "div", "kcm-uc-panel-head");
      const lLeft = element(doc, "div", "kcm-uc-panel-head-left");
      lLeft.append(element(doc, "h3", "kcm-uc-h2", msg["heat.title"]), makeSourceTag("source.ledger"));
      lHead.append(lLeft, element(doc, "span", "kcm-uc-trend-total", formatCompactTokens(hm.totalTokens || 0)));
      left.appendChild(lHead);
      const body = element(doc, "div", "kcm-uc-heat-body");
      body.style.setProperty("--heat-cols", String(weeks.length));
      const monthsRow = element(doc, "div", "kcm-uc-heat-months");
      const monthNames = String(msg["heat.monthNames"] || "").split(",");
      let lastMonth = 0;
      weeks.forEach((week, wi) => {
        const key = week?.[0]?.key || "";
        const month = key.length >= 7 ? Number(key.slice(5, 7)) : 0;
        if (month >= 1 && month <= 12 && month !== lastMonth) {
          const span = element(doc, "span", "", monthNames[month - 1] || "");
          span.style.gridColumn = String(wi + 1);
          monthsRow.appendChild(span);
          lastMonth = month;
        }
      });
      const weekdays = element(doc, "div", "kcm-uc-weekday-col kcm-uc-heat-weekdays");
      const weekdayLabels = String(msg["heat.weekdayNames"] || "").split(",");
      for (const label of weekdayLabels) weekdays.appendChild(element(doc, "span", "", label));
      const grid = element(doc, "div", "kcm-uc-heat-grid");
      grid.setAttribute("role", "group");
      grid.tabIndex = 0;
      grid.setAttribute("aria-label", `${msg["heat.title"]} ${formatInt(hm.totalTokens || 0)} Token`);
      const flatCells = [];
      weeks.forEach((week, wi) => {
        const padTop = wi === 0 ? 7 - week.length : 0;
        const padBottom = wi === weeks.length - 1 ? 7 - week.length : 0;
        for (let i = 0; i < padTop; i += 1) {
          const blank = element(doc, "span", "kcm-uc-heat-cell kcm-uc-heat-blank");
          blank.setAttribute("aria-hidden", "true");
          grid.appendChild(blank);
        }
        for (const cell of week) {
          const el = element(doc, "span", "kcm-uc-heat-cell");
          el.dataset.level = String(cell.level);
          el.dataset.cellDate = cell.key;
          el.setAttribute("role", "img");
          el.setAttribute("aria-label", cell.total > 0 ? `${cell.key} ${formatInt(cell.total)} Token` : `${cell.key} ${msg["heat.noRecord"]}`);
          const entry = { key: cell.key, total: cell.total, level: cell.level, el };
          el.addEventListener("mouseenter", () => showHeatTooltip(el, entry));
          el.addEventListener("mouseleave", hideTooltip);
          flatCells.push(entry);
          grid.appendChild(el);
        }
        for (let i = 0; i < padBottom; i += 1) {
          const blank = element(doc, "span", "kcm-uc-heat-cell kcm-uc-heat-blank");
          blank.setAttribute("aria-hidden", "true");
          grid.appendChild(blank);
        }
      });
      let focusIdx = Math.max(0, flatCells.length - 1);
      const paintFocus = (nextIdx, showTip) => {
        if (!flatCells.length) return;
        focusIdx = Math.max(0, Math.min(flatCells.length - 1, nextIdx));
        flatCells.forEach((entry, idx) => entry.el.classList.toggle("is-focus", idx === focusIdx));
        if (showTip) showHeatTooltip(flatCells[focusIdx].el, flatCells[focusIdx]);
      };
      grid.addEventListener("focus", () => {
        if (flatCells.length) paintFocus(focusIdx, true);
      });
      grid.addEventListener("blur", () => {
        flatCells.forEach((entry) => entry.el.classList.remove("is-focus"));
        hideTooltip();
      });
      grid.addEventListener("keydown", (event2) => {
        if (event2.key === "ArrowRight") {
          event2.preventDefault();
          event2.stopPropagation();
          paintFocus(focusIdx + 7, true);
        } else if (event2.key === "ArrowLeft") {
          event2.preventDefault();
          event2.stopPropagation();
          paintFocus(focusIdx - 7, true);
        } else if (event2.key === "ArrowDown") {
          event2.preventDefault();
          event2.stopPropagation();
          paintFocus(focusIdx + 1, true);
        } else if (event2.key === "ArrowUp") {
          event2.preventDefault();
          event2.stopPropagation();
          paintFocus(focusIdx - 1, true);
        } else if (event2.key === "Escape") {
          event2.preventDefault();
          event2.stopPropagation();
          hideTooltip();
        }
      });
      body.append(monthsRow, weekdays, grid);
      left.appendChild(body);
      const foot = element(doc, "div", "kcm-uc-heat-foot");
      const firstDay = weeks[0]?.[0]?.key;
      const lastWeek = weeks[weeks.length - 1];
      const lastDay = lastWeek?.[lastWeek.length - 1]?.key;
      const rangeSuffix = firstDay && lastDay ? ` \xB7 ${shortDay(firstDay)} \u2192 ${shortDay(lastDay)}` : "";
      foot.appendChild(element(doc, "span", "", `${msg["heat.independentNote"]}${rangeSuffix}`));
      const scale = element(doc, "span", "kcm-uc-heat-scale");
      scale.appendChild(element(doc, "span", "", msg["heat.less"]));
      for (let lv = 0; lv <= 4; lv += 1) {
        const sw = element(doc, "i");
        sw.dataset.level = String(lv);
        scale.appendChild(sw);
      }
      scale.appendChild(element(doc, "span", "", msg["heat.more"]));
      foot.appendChild(scale);
      left.appendChild(foot);
      const right = element(doc, "div", "kcm-uc-range-summary-card");
      const rHead = element(doc, "div", "kcm-uc-panel-head");
      rHead.append(element(doc, "h3", "kcm-uc-h2", msg["heat.summaryTitle"]), makeSourceTag("source.ledger"));
      right.appendChild(rHead);
      const list2 = element(doc, "div", "kcm-uc-summary-list");
      const rows = [
        [msg["heat.activeDays"], msg["heat.activeDaysVal"].replace("{a}", String(Number(hm.activeDays) || 0)).replace("{t}", String(hm.dayCount || HEATMAP_DAYS))],
        [msg["heat.dailyAvg"], msg["heat.perDay"].replace("{v}", formatCompactTokens(Number(hm.activeDailyAvgTokens) || 0))],
        [msg["heat.mainAgent"], formatCompactTokens(Number(hm.mainSessionTokens) || 0)],
        [msg["heat.subAgent"], formatCompactTokens(Number(hm.subagentTokens) || 0)],
        [msg["heat.peakDay"], hm.peakDay && Number(hm.peakTokens) > 0 ? `${shortDay(hm.peakDay)} \xB7 ${formatCompactTokens(hm.peakTokens)}` : msg["heat.noPeak"]]
      ];
      for (const [labelText, valText] of rows) {
        const row = element(doc, "div", "kcm-uc-summary-row");
        row.append(element(doc, "span", "kcm-uc-summary-label", labelText), element(doc, "span", "kcm-uc-summary-val", valText));
        list2.appendChild(row);
      }
      right.appendChild(list2);
      heatTarget.appendChild(left);
      summaryTarget.appendChild(right);
    }
    function makeTable(headers, widths = null, numericCols = [], sortKeys = null) {
      const wrap = element(doc, "div", "kcm-uc-table-wrap");
      const table = element(doc, "table", widths ? "kcm-uc-table kcm-uc-table-fixed" : "kcm-uc-table");
      const thead = element(doc, "thead");
      const headRow = element(doc, "tr");
      headers.forEach((h, i) => {
        const th = element(doc, "th", numericCols.includes(i) ? "kcm-uc-num-cell" : "");
        if (widths?.[i]) th.style.width = widths[i];
        if (sortKeys?.[i]) {
          const sortBtn = button(doc, "kcm-uc-th-sort", `${h}${modelSortKey === sortKeys[i] ? modelSortDir === "asc" ? " \u2191" : " \u2193" : ""}`);
          sortBtn.dataset.sortKey = sortKeys[i];
          sortBtn.setAttribute("aria-pressed", String(modelSortKey === sortKeys[i]));
          sortBtn.title = m()["models.sortHint"];
          sortBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            if (modelSortKey === sortKeys[i]) modelSortDir = modelSortDir === "asc" ? "desc" : "asc";
            else {
              modelSortKey = sortKeys[i];
              modelSortDir = sortKeys[i] === "name" ? "asc" : "desc";
            }
            if (lastModel) renderModelsEff(lastModel);
          });
          th.appendChild(sortBtn);
        } else {
          th.textContent = h;
        }
        headRow.appendChild(th);
      });
      thead.appendChild(headRow);
      const body = element(doc, "tbody");
      table.append(thead, body);
      wrap.appendChild(table);
      return { wrap, body };
    }
    function renderModelsEff(model) {
      const msg = m();
      const node = refs.modelsEff;
      node.replaceChildren();
      const head = element(doc, "div", "kcm-uc-panel-head");
      const left = element(doc, "div", "kcm-uc-panel-head-left");
      left.append(element(doc, "h2", "kcm-uc-h2", msg["sec.modelsTitle"]), element(doc, "span", "kcm-uc-hint", rangeTitleText(model)));
      head.append(left, makeSourceTag("source.ledger"));
      node.appendChild(head);
      const groups = Array.isArray(model.merged?.modelGroups) && model.merged.modelGroups.length ? model.merged.modelGroups.slice() : groupModelsForDisplay(model.merged?.modelsTable || [], {
        kindOf: (_m, row) => row?.kind || "unpriced"
      });
      const effOf = (item) => {
        const b = Array.isArray(item.b) ? item.b : [0, 0, 0, 0];
        return (Number(b[0]) || 0) + (Number(b[2]) || 0) + (Number(b[3]) || 0);
      };
      const hitOf = (item) => {
        const b = Array.isArray(item.b) ? item.b : [0, 0, 0, 0];
        const input = (Number(b[0]) || 0) + (Number(b[1]) || 0) + (Number(b[2]) || 0);
        return input > 0 ? (Number(b[1]) || 0) / input * 100 : -1;
      };
      const valOf = (item) => {
        if (modelSortKey === "name") return String(item.label || item.model || "");
        if (modelSortKey === "eff") return effOf(item);
        if (modelSortKey === "hit") return hitOf(item);
        if (modelSortKey === "cost") return Number(item.costNano) || 0;
        return sum4(item.b);
      };
      const sorted = groups.sort((a, b) => {
        const va = valOf(a);
        const vb = valOf(b);
        const cmp = typeof va === "string" ? va.localeCompare(String(vb)) : va - vb;
        return modelSortDir === "asc" ? cmp : -cmp;
      });
      const allTotal = groups.reduce((acc, item) => acc + sum4(item.b), 0);
      const { wrap, body } = makeTable(
        [msg["detail.colModel"], msg["models.newCol"], msg["models.composeCol"], msg["models.hitCol"], msg["models.shareOnlyCol"], msg["models.costCol"]],
        ["25%", "15%", "22%", "14%", "11%", "13%"],
        [1, 3, 4, 5],
        ["name", "eff", null, "hit", null, "cost"]
      );
      for (const item of sorted.slice(0, modelsExpanded ? sorted.length : 8)) {
        const b = Array.isArray(item.b) ? item.b : [0, 0, 0, 0];
        const kind = item.kind || "unpriced";
        const kindText = kind === "subscription" ? msg["models.kindSub"] : kind === "priced" ? msg["models.kindPriced"] : kind === "mixed" ? msg["models.kindMixed"] : msg["models.kindOther"];
        const eff = effOf(item);
        const total = sum4(b);
        const freshRatio = total > 0 ? eff / total * 100 : 0;
        const input = (Number(b[0]) || 0) + (Number(b[1]) || 0) + (Number(b[2]) || 0);
        const hitPct = input > 0 ? Number(b[1]) / input * 100 : null;
        const sharePct = allTotal > 0 ? total / allTotal * 100 : 0;
        const lastText = kind === "priced" || kind === "mixed" ? Number(item.costNano) > 0 ? `${msg["footer.approx"]} \xA5${moneyShort(item.costNano, 2)}` : msg["models.unpriced"] : kind === "unpriced" ? msg["models.unpriced"] : msg["models.subQuotaText"];
        const tr = element(doc, "tr");
        const modelCell = element(doc, "td");
        modelCell.appendChild(element(doc, "span", "kcm-uc-model-name", item.label || item.model));
        const kindPill = element(doc, "span", "kcm-uc-kind-pill", kindText);
        kindPill.dataset.kind = kind;
        modelCell.appendChild(kindPill);
        modelCell.title = Array.isArray(item.aliases) && item.aliases.length > 1 ? item.aliases.join("\u3001") : String(item.model || "");
        const effCell = element(doc, "td", "kcm-uc-num-cell", formatCompactTokens(eff));
        effCell.title = `${msg["models.newCol"]} ${formatInt(eff)}`;
        const compCell = element(doc, "td");
        compCell.title = msg["models.freshShareTitle"];
        const meterRow = element(doc, "div", "kcm-uc-meter-row");
        const track = element(doc, "div", "kcm-uc-meter-track");
        const fill = element(doc, "span", "kcm-uc-meter-fill");
        fill.style.width = `${Math.max(0, Math.min(100, freshRatio)).toFixed(1)}%`;
        track.appendChild(fill);
        meterRow.append(track, element(doc, "span", "kcm-uc-meter-text", `${freshRatio.toFixed(0)}%`));
        compCell.appendChild(meterRow);
        const hitCell = element(doc, "td", "kcm-uc-num-cell", hitPct !== null ? `${hitPct.toFixed(1)}%` : msg["models.noInput"]);
        tr.append(
          modelCell,
          effCell,
          compCell,
          hitCell,
          element(doc, "td", "kcm-uc-num-cell", `${sharePct.toFixed(1)}%`),
          element(doc, "td", "kcm-uc-num-cell", lastText)
        );
        body.appendChild(tr);
      }
      node.appendChild(wrap);
      if (sorted.length > 8) {
        const foot = element(doc, "div", "kcm-uc-top-foot");
        const btn = button(doc, "kcm-uc-btn-plain kcm-uc-models-expand", modelsExpanded ? msg["models.collapse"] : msg["models.expandAll"].replace("{n}", String(sorted.length)));
        btn.addEventListener("click", () => {
          modelsExpanded = !modelsExpanded;
          renderModelsEff(lastModel);
        });
        foot.appendChild(btn);
        node.appendChild(foot);
      }
    }
    function safeCwdLabel(value) {
      const s = typeof value === "string" ? value.trim() : "";
      return /^\s*wm_[0-9a-f-]{10,}$/i.test(s) ? "" : s;
    }
    function toggleSessionExpanded(key) {
      if (expandedSessionIds.has(key)) expandedSessionIds.delete(key);
      else expandedSessionIds.add(key);
      if (lastModel) renderTop(lastModel);
    }
    function renderTop(model) {
      const section = refs.top;
      const msg = m();
      const merged = model.merged || {};
      const activeMergedList = topTab === "sub" ? merged.topSubscriptionSessions?.items || [] : merged.topSessions?.items || [];
      const info = merged.topSessions || { totalSessions: 0, readSessions: 0, excludedCount: 0, failedSessions: 0 };
      const failed = Number(info.failedSessions) || 0;
      const excluded = Number(info.excludedCount) || 0;
      const total = Number(info.totalSessions) || 0;
      const read = Number(info.readSessions) || 0;
      const incomplete = model.status === "partial" || excluded > 0 || failed > 0 || total > 0 && read < total;
      const subCount = Array.isArray(merged.topSubscriptionSessions?.items) ? merged.topSubscriptionSessions.items.length : 0;
      const costCount = Array.isArray(merged.topSessions?.items) ? merged.topSessions.items.length : 0;
      const showEmptyHidden = model.status !== "loading" && subCount === 0 && costCount === 0 && !incomplete;
      section.hidden = showEmptyHidden;
      section.replaceChildren();
      const headRow = element(doc, "div", "kcm-uc-panel-head");
      const left = element(doc, "div", "kcm-uc-panel-head-left");
      left.append(
        element(doc, "h2", "kcm-uc-h2", `${msg["sec.topTitle"]}${incomplete ? msg["top.partialSuffix"] : ""}`),
        element(doc, "span", "kcm-uc-hint", rangeTitleText(model))
      );
      const rightHead = element(doc, "div", "kcm-uc-trend-controls");
      rightHead.appendChild(makeSourceTag("source.ledger"));
      const tabs = element(doc, "div", "kcm-uc-seg");
      for (const [key, label] of [["sub", msg["top.tabSub"]], ["cost", msg["top.tabCost"]]]) {
        const btn = makeSegButton(label, topTab === key, () => {
          topTab = key;
          renderTop(lastModel);
        });
        btn.dataset.topTab = key;
        tabs.appendChild(btn);
      }
      rightHead.appendChild(tabs);
      headRow.append(left, rightHead);
      section.appendChild(headRow);
      if (total > 0 || incomplete) {
        const excludedText = excluded > 0 ? msg["top.excludedSummary"].replace("{n}", String(excluded)) : "";
        section.appendChild(element(
          doc,
          "div",
          "kcm-uc-top-info",
          msg["top.readSummary"].replace("{read}", String(read)).replace("{total}", String(total)) + excludedText
        ));
      }
      if (model.status === "loading") {
        section.appendChild(element(doc, "p", "kcm-uc-muted", msg["top.loading"]));
        return;
      }
      if (!activeMergedList.length) {
        section.appendChild(element(doc, "p", "kcm-uc-muted", topTab === "sub" ? msg["top.emptySub"] : msg["top.emptyCost"]));
        return;
      }
      const isSub = topTab === "sub";
      const { wrap, body } = makeTable(
        isSub ? ["#", msg["top.colSession"], msg["top.colSubTokens"], msg["top.freshDetail"], msg["top.colActions"]] : ["#", msg["top.colSession"], msg["top.colEstCost"], msg["top.colPricedTokens"], msg["top.colActions"]],
        isSub ? ["6%", "50%", "16%", "14%", "14%"] : ["6%", "48%", "18%", "14%", "14%"],
        [2, 3, 4]
      );
      const limit = topExpanded ? 20 : 5;
      const shown = activeMergedList.slice(0, limit);
      const leadMetric = Math.max(1, ...shown.map((it) => isSub ? Number(it.subTokens) || 0 : Number(it.costNano) || 0));
      for (const [idx, item] of shown.entries()) {
        const sid = String(item.sessionId || "");
        const expandKey = `${topTab}:${sid}`;
        const expanded = expandedSessionIds.has(expandKey);
        const tr = element(doc, "tr", "kcm-uc-session-row");
        tr.dataset.sessionId = String(item.sessionId || "");
        const numCell = element(doc, "td");
        const rankWrap = element(doc, "div", "kcm-uc-rank-cell");
        const toggleBtn = button(doc, "kcm-uc-row-toggle", expanded ? "\u25BE" : "\u25B8");
        toggleBtn.setAttribute("aria-expanded", String(expanded));
        toggleBtn.setAttribute("aria-label", msg["top.expandDetail"]);
        toggleBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          toggleSessionExpanded(expandKey);
        });
        rankWrap.append(toggleBtn, doc.createTextNode(String(idx + 1)));
        numCell.appendChild(rankWrap);
        const rawCwd = safeCwdLabel(item.cwdName);
        const titleText = typeof item.sessionTitle === "string" && item.sessionTitle.trim() ? item.sessionTitle.trim() : "";
        const mainText = titleText || rawCwd || String(item.shortId || item.sessionId || "").slice(0, 8);
        const sessionCell = element(doc, "td", "kcm-uc-session-cell");
        sessionCell.appendChild(element(doc, "div", "kcm-uc-session-title", mainText));
        if (rawCwd && rawCwd !== mainText) sessionCell.appendChild(element(doc, "div", "kcm-uc-session-sub", rawCwd));
        sessionCell.title = [titleText, rawCwd].filter(Boolean).join("\n");
        const opsCell = element(doc, "td");
        const opsWrap = element(doc, "div", "kcm-uc-session-ops");
        const track = element(doc, "div", "kcm-uc-meter-track");
        track.style.width = "56px";
        const fill = element(doc, "span", "kcm-uc-meter-fill");
        const metric = isSub ? Number(item.subTokens) || 0 : Number(item.costNano) || 0;
        fill.style.width = `${Math.max(0, Math.min(100, metric / leadMetric * 100)).toFixed(1)}%`;
        track.appendChild(fill);
        const openBtn = button(doc, "kcm-uc-btn-plain kcm-uc-open-session-btn", msg["top.openSession"]);
        openBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          callbacks.onOpenSession(item.sessionId);
        });
        opsWrap.append(track, openBtn);
        opsCell.appendChild(opsWrap);
        tr.addEventListener("click", () => toggleSessionExpanded(expandKey));
        tr.setAttribute("aria-expanded", String(expanded));
        if (isSub) {
          tr.title = msg["top.rowExpandHint"];
          tr.append(
            numCell,
            sessionCell,
            element(doc, "td", "kcm-uc-num-cell", formatCompactTokens(item.subTokens)),
            element(doc, "td", "kcm-uc-num-cell", formatCompactTokens(item.subEffectiveTokens)),
            opsCell
          );
        } else {
          const g = item.groupNano || { mainTurn: 0, subagent: 0, background: 0 };
          tr.title = `${msg["top.mainTurnCost"]} \xA5${moneyShort(g.mainTurn, 4)} \xB7 ${msg["top.subagentCost"]} \xA5${moneyShort(g.subagent, 4)} \xB7 ${msg["top.bgCost"]} \xA5${moneyShort(g.background, 4)}`;
          const costCell = `${msg["footer.approx"]} \xA5${moneyShort(item.costNano, 2)}${item.partial ? ` \xB7 ${msg["top.partialFlag"]}` : ""}`;
          tr.append(
            numCell,
            sessionCell,
            element(doc, "td", "kcm-uc-num-cell", costCell),
            element(doc, "td", "kcm-uc-num-cell", formatCompactTokens(item.pricedTokens)),
            opsCell
          );
        }
        body.appendChild(tr);
        if (expanded) {
          const detailTr = element(doc, "tr", "kcm-uc-session-detail-row");
          const td = element(doc, "td");
          td.colSpan = 5;
          if (isSub) {
            const sb = Array.isArray(item.subB) ? item.subB : [0, 0, 0, 0];
            const effSub = (Number(sb[0]) || 0) + (Number(sb[2]) || 0) + (Number(sb[3]) || 0);
            const totalSub = sum4(sb);
            const gridB = element(doc, "div", "kcm-uc-detail-buckets");
            BUCKET_KEYS2.forEach((key, bi) => {
              const box = element(doc, "div", "kcm-uc-detail-bucket");
              box.append(
                element(doc, "span", "kcm-uc-detail-bucket-label", msg[`bucket.${key}`]),
                element(doc, "strong", "", formatInt(sb[bi]))
              );
              gridB.appendChild(box);
            });
            td.appendChild(gridB);
            const ratio = totalSub > 0 ? (effSub / totalSub * 100).toFixed(1) : "0.0";
            td.appendChild(element(doc, "div", "kcm-uc-detail-note-line", `${msg["top.freshDetail"]} ${formatCompactTokens(effSub)}\uFF08${ratio}%\uFF09\xB7 ${msg["top.subNote"]}`));
          } else {
            const g = item.groupNano || { mainTurn: 0, subagent: 0, background: 0 };
            const sumG = (Number(g.mainTurn) || 0) + (Number(g.subagent) || 0) + (Number(g.background) || 0);
            const split = element(doc, "div", "kcm-uc-cost-split");
            for (const [labelKey, nano, color] of [["top.mainTurnCost", g.mainTurn, BUCKET_COLORS[0]], ["top.subagentCost", g.subagent, BUCKET_COLORS[1]], ["top.bgCost", g.background, BUCKET_COLORS[2]]]) {
              const itemBox = element(doc, "div", "kcm-uc-cost-split-item");
              itemBox.appendChild(element(doc, "span", "kcm-uc-detail-bucket-label", msg[labelKey]));
              itemBox.appendChild(element(doc, "strong", "", `${msg["footer.approx"]} \xA5${moneyShort(nano, 4)}`));
              const pct = sumG > 0 ? (Number(nano) || 0) / sumG * 100 : 0;
              const bar = element(doc, "div", "kcm-uc-cost-split-bar");
              bar.style.width = `${pct.toFixed(1)}%`;
              bar.style.background = color;
              itemBox.appendChild(bar);
              split.appendChild(itemBox);
            }
            td.appendChild(split);
            td.appendChild(element(
              doc,
              "div",
              "kcm-uc-detail-note-line",
              `${msg["top.pricedTokensLine"]} ${formatInt(item.pricedTokens)}${item.partial ? ` \xB7 ${msg["top.partialDetailNote"]}` : ""}`
            ));
          }
          detailTr.appendChild(td);
          body.appendChild(detailTr);
        }
      }
      section.appendChild(wrap);
      if (activeMergedList.length > 5) {
        const foot = element(doc, "div", "kcm-uc-top-foot");
        const expandBtn = button(doc, "kcm-uc-btn-plain kcm-uc-top-expand", topExpanded ? msg["models.collapse"] : msg["top.expandFirst"].replace("{n}", String(Math.min(20, activeMergedList.length))));
        expandBtn.addEventListener("click", () => {
          topExpanded = !topExpanded;
          renderTop(lastModel);
        });
        foot.appendChild(expandBtn);
        section.appendChild(foot);
      }
    }
    function renderDetails(model) {
      const merged = model.merged || {};
      const msg = m();
      const body = refs.detailsBody;
      body.replaceChildren();
      const modelBlock = element(doc, "div", "kcm-uc-detail-block");
      modelBlock.appendChild(element(doc, "h3", "", msg["detail.byModel"]));
      const mt = makeTable([msg["detail.colModel"], msg["bucket.inputOther"], msg["bucket.cacheRead"], msg["bucket.cacheWrite"], msg["bucket.output"]], null, [1, 2, 3, 4]);
      for (const item of merged.modelsTable || []) {
        const tr = element(doc, "tr");
        tr.append(element(doc, "td", "", item.label || item.model), ...[0, 1, 2, 3].map((i) => element(doc, "td", "kcm-uc-num-cell", formatInt(item.b?.[i]))));
        mt.body.appendChild(tr);
      }
      modelBlock.appendChild(mt.wrap);
      body.appendChild(modelBlock);
      const dayBlock = element(doc, "div", "kcm-uc-detail-block");
      dayBlock.appendChild(element(doc, "h3", "", msg["detail.byDay"]));
      const dt = makeTable([msg["detail.colDay"], msg["detail.colFourBuckets"], msg["kpi.requests"]], null, [2]);
      const detailDaily = Array.isArray(merged.rangeDailySeries) ? merged.rangeDailySeries : Array.isArray(merged.dailySeries) ? merged.dailySeries : [];
      const detailBounds = model.range || merged.range || {};
      for (const d of detailDaily.slice().reverse()) {
        if (!d || detailBounds.fromDay && d.day < detailBounds.fromDay || detailBounds.toDay && d.day > detailBounds.toDay) continue;
        if (!d.hasData && !(Number(d.requests) > 0)) continue;
        const tr = element(doc, "tr");
        tr.append(
          element(doc, "td", "", d.day),
          element(doc, "td", "", (d.b || []).map(formatInt).join(" / ")),
          element(doc, "td", "kcm-uc-num-cell", formatInt(d.requests))
        );
        dt.body.appendChild(tr);
      }
      dayBlock.appendChild(dt.wrap);
      body.appendChild(dayBlock);
      const scopeBlock = element(doc, "div", "kcm-uc-detail-block");
      scopeBlock.appendChild(element(doc, "h3", "", msg["detail.scopeSplit"]));
      const st = makeTable([msg["detail.scopeSplit"], msg["kpi.requests"]], null, [1]);
      for (const key of SCOPE_KEYS) {
        const tr = element(doc, "tr");
        tr.append(element(doc, "td", "", msg["detail.scope." + key]), element(doc, "td", "kcm-uc-num-cell", formatInt(merged.scopeTable?.[key])));
        st.body.appendChild(tr);
      }
      scopeBlock.appendChild(st.wrap);
      body.appendChild(scopeBlock);
      const savedAll = element(doc, "p", "kcm-uc-detail-note");
      savedAll.textContent = `${msg["detail.allTimeCacheSaved"]}\uFF1A${msg["footer.approx"]} \xA5${moneyShort(merged.allTimeKpis?.cacheSavedNano, 2)}`;
      body.appendChild(savedAll);
      body.appendChild(element(doc, "p", "kcm-uc-detail-note", msg["detail.priceNote"]));
      body.appendChild(element(doc, "p", "kcm-uc-detail-note", msg["detail.methodology"]));
    }
    function renderStatus(model) {
      refs.status.dataset.state = model.status || "ready";
      if (model.status === "loading") {
        const done = model.progress?.doneFiles ?? 0;
        const total = model.progress?.totalFiles ?? 0;
        setText2(refs.status, `${m()["status.loading"]} \xB7 ${m()["status.progress"].replace("{done}", done).replace("{total}", total)}`);
      } else if (model.status === "partial") {
        setText2(refs.status, m()["status.partial"]);
      } else {
        const info = model.merged?.topSessions || {};
        const parts = [];
        if (Number(info.totalSessions) > 0) {
          parts.push(m()["status.readInfo"].replace("{read}", String(info.readSessions || 0)).replace("{total}", String(info.totalSessions)));
        }
        if (model.lastRefreshAt) {
          const d = new Date(Number(model.lastRefreshAt));
          if (Number.isFinite(d.getTime())) parts.push(m()["status.lastRefresh"].replace("{time}", d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })));
        }
        setText2(refs.status, parts.join(" \xB7 "));
      }
    }
    function syncStaticTexts() {
      const msg = m();
      setText2(refs.title, msg["entry.label"]);
      setText2(refs.subtitle, msg["head.subtitle"]);
      setText2(refs.settingsBtn, msg["page.settings"]);
      setText2(refs.layoutToggle, layoutEditing ? msg["page.doneLayout"] : msg["page.customizeLayout"]);
      setText2(refs.layoutEditHint, msg["layout.hint"]);
      setText2(refs.layoutReset, msg["layout.reset"]);
      setText2(refs.paceFoot, msg["quota.paceFoot"]);
      setText2(refs.basisFreshBtn, msg["basis.fresh"]);
      setText2(refs.basisGrossBtn, msg["basis.gross"]);
      setText2(refs.todayTitle, msg["sec.todayTitle"]);
      setText2(refs.todayHint, msg["sec.todayFixedHint"]);
      if (refs.rangeSeg) {
        const map = { "7d": msg["range.7d"], "30d": msg["range.30d"], all: msg["range.all"] };
        for (const btn of refs.rangeSeg.querySelectorAll("[data-range]")) setText2(btn, map[btn.dataset.range] || "");
      }
      if (refs.trendDayBtns) {
        for (const [days, btn] of refs.trendDayBtns) setText2(btn, msg["trend.daysShort"].replace("{n}", String(days)));
      }
      setText2(refs.dateApply, msg["range.apply"]);
      if (refs.refreshBtn) {
        const labelSpan = refs.refreshBtn.querySelector("span");
        if (labelSpan) setText2(labelSpan, msg["page.refresh"]);
        refs.refreshBtn.title = msg["page.refresh"];
        refs.refreshBtn.setAttribute("aria-label", msg["page.refresh"]);
      }
      setText2(refs.detailsSummary, msg["detail.summary"]);
      syncRangeButtons();
    }
    function updateSettingsInputs() {
      if (!backdrop) return;
      for (const input of backdrop.querySelectorAll("input[data-setting]")) {
        input.checked = Boolean(lastSettings[input.dataset.setting]);
      }
      const select = backdrop.querySelector('select[data-setting="policyMode"]');
      if (select) select.value = normalizeUcSettings(lastSettings).policyMode;
    }
    function cssAttrValue(value) {
      return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    }
    function captureFocusSnapshot() {
      try {
        const active = doc?.activeElement;
        if (!active || active === doc.body || typeof active.closest !== "function" || !root?.contains?.(active)) return null;
        if (active.dataset?.sortKey) return `.kcm-uc-th-sort[data-sort-key="${cssAttrValue(active.dataset.sortKey)}"]`;
        if (active.classList?.contains("kcm-uc-module-badge")) {
          const mid = active.closest(".kcm-uc-module")?.dataset?.moduleId || "";
          if (mid) return `.kcm-uc-module[data-module-id="${cssAttrValue(mid)}"] > .kcm-uc-module-badge`;
        }
        if (active.classList?.contains("kcm-uc-open-session-btn") || active.classList?.contains("kcm-uc-row-toggle")) {
          const sid = active.closest(".kcm-uc-session-row")?.dataset?.sessionId || "";
          if (sid) {
            const cls = active.classList.contains("kcm-uc-open-session-btn") ? ".kcm-uc-open-session-btn" : ".kcm-uc-row-toggle";
            return `.kcm-uc-session-row[data-session-id="${cssAttrValue(sid)}"] ${cls}`;
          }
        }
        if (active.dataset?.basis) return `.kcm-uc-seg-btn[data-basis="${cssAttrValue(active.dataset.basis)}"]`;
        if (active.dataset?.topTab) return `.kcm-uc-seg-btn[data-top-tab="${cssAttrValue(active.dataset.topTab)}"]`;
      } catch {
      }
      return null;
    }
    function restoreFocusSnapshot(selector) {
      if (!selector) return;
      try {
        const active = doc?.activeElement;
        if (active && active !== doc.body && active.isConnected) return;
        const target = root?.querySelector?.(selector);
        if (target && typeof target.focus === "function") target.focus({ preventScroll: true });
      } catch {
      }
    }
    function update(model) {
      if (destroyed || !mounted || !model) return;
      const focusSnapshot = captureFocusSnapshot();
      lastModel = model;
      if (model.settings) lastSettings = normalizeUcSettings({ ...lastSettings, ...model.settings });
      if (model.rangePreset) {
        rangePreset = model.rangePreset;
        const bounds = model.range || model.merged?.range || {};
        if (rangePreset === "custom") {
          customFromDay = bounds.fromDay || refs.dateFrom?.value || customFromDay;
          customToDay = bounds.toDay || refs.dateTo?.value || customToDay;
        }
        syncRangeButtons();
      }
      if (model.trendDays && Number(model.trendDays) !== lastPropTrendDays) {
        lastPropTrendDays = Number(model.trendDays);
        trendDays = lastPropTrendDays;
        syncDaysButtons();
      }
      syncStaticTexts();
      syncBasisButtons();
      renderStatus(model);
      renderQuotaPace(model);
      renderTodayStrip(model);
      renderRangeOverview(model);
      renderTrend(model);
      renderActivity(model);
      renderModelsEff(model);
      renderTop(model);
      renderDetails(model);
      applyLayoutState();
      updateSettingsInputs();
      restoreFocusSnapshot(focusSnapshot);
    }
    function mount(container) {
      if (destroyed || mounted || !container) return;
      ensurePageStyles(doc);
      buildSkeleton();
      root.addEventListener("scroll", hideTooltip, { passive: true });
      container.appendChild(root);
      doc.addEventListener("keydown", handleLayoutKeydown);
      doc.addEventListener("click", handleLayoutDocClick);
      doc.addEventListener("pointerdown", beginModuleDrag2, true);
      doc.addEventListener("mousedown", beginModuleDrag2, true);
      doc.addEventListener("pointermove", handleLayoutPointerMove, true);
      doc.addEventListener("mousemove", handleLayoutPointerMove, true);
      doc.addEventListener("pointerup", handleLayoutPointerEnd, true);
      doc.addEventListener("mouseup", handleLayoutPointerEnd, true);
      doc.addEventListener("pointercancel", handleLayoutPointerCancel, true);
      doc.addEventListener("lostpointercapture", handleLayoutLostPointerCapture, true);
      doc.defaultView?.addEventListener?.("blur", handleWindowBlur);
      mounted = true;
    }
    function clearProbeBoxTimer() {
      if (probeBoxTimer !== null) {
        timers.clearInterval(probeBoxTimer);
        probeBoxTimer = null;
      }
    }
    function renderProbeBox(force = false) {
      if (!probeBoxEl) return;
      const msg = m();
      const zh = isZh();
      const state = callbacks.getCacheProbeState?.() || {};
      const models = Array.isArray(state.models) ? state.models : [];
      const jobs = state.jobs && typeof state.jobs === "object" ? state.jobs : {};
      const profiles = state.profiles && typeof state.profiles === "object" ? state.profiles : {};
      const runningModel = String(state.runningModel || "");
      const sig = JSON.stringify({ models, jobs, profiles, runningModel, probeBoxError, probeStartInFlight, zh });
      if (!force && sig === probeBoxSig) return;
      probeBoxSig = sig;
      const title = element(doc, "div", "kcm-uc-cache-probe-title", msg["settings.cacheProbe.title"]);
      const desc = element(doc, "div", "kcm-uc-cache-probe-desc", msg["settings.cacheProbe.desc"]);
      probeBoxEl.replaceChildren(title, desc);
      if (probeBoxError) probeBoxEl.appendChild(element(doc, "div", "kcm-uc-cache-probe-error", probeBoxError));
      if (!models.length) {
        probeBoxEl.appendChild(element(doc, "div", "kcm-uc-cache-probe-desc", msg["settings.cacheProbe.empty"]));
        return;
      }
      for (const row of models) {
        const modelAlias = String(row?.model || "");
        if (!modelAlias) continue;
        const job = jobs[modelAlias] || null;
        const prof = computeCacheProfileForModel({ modelKind: "priced", modelAlias, cacheProfiles: profiles });
        let statusText2 = "";
        let actionKind = "start";
        if (job?.status === "warming") {
          statusText2 = msg["settings.cacheProbe.status.warming"];
          actionKind = "cancel";
        } else if (job?.status === "running") {
          const doneCount = (job.prefixes || []).filter((p) => p?.status === "done").length;
          statusText2 = msg["settings.cacheProbe.status.running"].replace("{done}", String(doneCount));
          actionKind = "cancel";
        } else if (prof?.source === "measured") {
          statusText2 = msg["settings.cacheProbe.status.calibrated"].replace("{edge}", String(Math.round(prof.edgeStartMs / 6e4))).replace("{cliff}", String(Math.round(prof.cliffStartMs / 6e4)));
          actionKind = "retest";
        } else if (prof?.source === "deepseek-default") {
          statusText2 = msg["settings.cacheProbe.status.default"];
          actionKind = "test";
        } else {
          statusText2 = msg["settings.cacheProbe.status.unprofiled"];
          actionKind = "start";
        }
        if (job && actionKind !== "cancel") {
          if (job.status === "error" && job.error) statusText2 += ` \xB7 ${String(job.error).slice(0, 80)}`;
          else if (job.status === "done" && !job.profile) statusText2 += ` \xB7 ${msg["settings.cacheProbe.status.doneNoProfile"]}`;
          else if (job.status === "cancelled") statusText2 += ` \xB7 ${msg["settings.cacheProbe.status.cancelled"]}`;
        }
        const line = element(doc, "div", "kcm-uc-cache-probe-row");
        line.dataset.probeModel = modelAlias;
        const nameEl = element(doc, "span", "kcm-uc-cache-probe-model", String(row?.label || modelAlias));
        const statusEl2 = element(doc, "span", "kcm-uc-cache-probe-status", statusText2);
        const actionsEl = element(doc, "div", "kcm-uc-cache-probe-actions");
        if (actionKind === "cancel") {
          const cancelBtn = button(doc, "kcm-uc-btn kcm-uc-probe-cancel-btn", msg["settings.cacheProbe.cancel"]);
          cancelBtn.addEventListener("click", (ev) => {
            ev?.stopPropagation?.();
            callbacks.onCancelCacheProbe(modelAlias);
            probeBoxError = "";
            renderProbeBox(true);
          });
          actionsEl.appendChild(cancelBtn);
        } else {
          const labelKey = actionKind === "retest" ? "settings.cacheProbe.retest" : actionKind === "test" ? "settings.cacheProbe.test" : "settings.cacheProbe.start";
          const startBtn = button(doc, "kcm-uc-btn kcm-uc-probe-start-btn", msg[labelKey]);
          startBtn.disabled = Boolean(runningModel) || probeStartInFlight > 0;
          startBtn.addEventListener("click", (ev) => {
            ev?.stopPropagation?.();
            if (probeStartInFlight > 0) return;
            probeBoxError = "";
            probeStartInFlight += 1;
            let res;
            try {
              res = callbacks.onStartCacheProbe(modelAlias);
            } catch (err) {
              probeStartInFlight = Math.max(0, probeStartInFlight - 1);
              res = { ok: false, error: String(err?.message || "") };
            }
            const genAtStart = probeBoxGen;
            Promise.resolve(res).then((out) => {
              probeStartInFlight = Math.max(0, probeStartInFlight - 1);
              if (!probeBoxEl?.isConnected) return;
              if (genAtStart === probeBoxGen && out && out.ok === false) probeBoxError = String(out.error || msg["settings.cacheProbe.failed"]);
              renderProbeBox(true);
            }).catch(() => {
              probeStartInFlight = Math.max(0, probeStartInFlight - 1);
              if (!probeBoxEl?.isConnected) return;
              if (genAtStart === probeBoxGen) probeBoxError = msg["settings.cacheProbe.failed"];
              renderProbeBox(true);
            });
            renderProbeBox(true);
          });
          actionsEl.appendChild(startBtn);
        }
        line.append(nameEl, statusEl2, actionsEl);
        probeBoxEl.appendChild(line);
      }
    }
    function closeSettings() {
      probeBoxGen += 1;
      clearProbeBoxTimer();
      probeBoxEl = null;
      probeBoxSig = "";
      if (!backdrop) return;
      if (modalKeydownHandler) {
        doc.removeEventListener("keydown", modalKeydownHandler);
        modalKeydownHandler = null;
      }
      backdrop.remove();
      backdrop = null;
      if (refs.settingsBtn?.isConnected) {
        try {
          refs.settingsBtn.focus({ preventScroll: true });
        } catch {
          refs.settingsBtn.focus?.();
        }
      }
    }
    function appendCheckboxSetting(groupNode, [key, shortKey, descKey]) {
      const label = element(doc, "label", "kcm-uc-setting");
      const top = element(doc, "div", "kcm-uc-setting-top");
      const checkbox = element(doc, "input");
      checkbox.type = "checkbox";
      checkbox.dataset.setting = key;
      checkbox.checked = Boolean(lastSettings[key]);
      checkbox.addEventListener("change", () => {
        lastSettings = normalizeUcSettings({ ...lastSettings, [key]: checkbox.checked });
        callbacks.onSettingsChange({ ...lastSettings });
      });
      top.append(checkbox, element(doc, "span", "", m()[shortKey]));
      label.append(top, element(doc, "div", "kcm-uc-setting-desc", m()[descKey]));
      groupNode.appendChild(label);
    }
    function openSettings() {
      if (destroyed || backdrop) return;
      probeBoxGen += 1;
      const msg = m();
      backdrop = element(doc, "div", "kcm-uc-modal-backdrop");
      try {
        backdrop.style.colorScheme = root?.style?.colorScheme || "";
      } catch {
      }
      const modal = element(doc, "div", "kcm-uc-modal");
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      modal.setAttribute("aria-label", msg["settings.title"]);
      modal.appendChild(element(doc, "h2", "", msg["settings.title"]));
      for (const groupDef of SETTING_GROUPS) {
        const groupNode = element(doc, "section", "kcm-uc-setting-group");
        groupNode.appendChild(element(doc, "h3", "", msg[groupDef.titleKey]));
        for (const def of groupDef.items) appendCheckboxSetting(groupNode, def);
        if (groupDef.withPolicy) {
          const policyLabel = element(doc, "label", "kcm-uc-setting kcm-uc-policy-setting");
          const policySelect = element(doc, "select");
          policySelect.dataset.setting = "policyMode";
          for (const mode of ["steady", "balanced", "saving"]) {
            const opt = element(doc, "option", "", msg[`settings.policyMode.${mode}`] || mode);
            opt.value = mode;
            policySelect.appendChild(opt);
          }
          policySelect.value = normalizeUcSettings(lastSettings).policyMode;
          policySelect.addEventListener("change", () => {
            lastSettings = normalizeUcSettings({ ...lastSettings, policyMode: policySelect.value });
            policySelect.value = lastSettings.policyMode;
            callbacks.onSettingsChange({ ...lastSettings });
          });
          policyLabel.append(element(doc, "span", "", msg["settings.policyMode"]), policySelect);
          groupNode.appendChild(policyLabel);
        }
        modal.appendChild(groupNode);
      }
      const probeGroup = element(doc, "section", "kcm-uc-setting-group kcm-uc-probe-group");
      if (!hasProbeCallbacks) probeGroup.appendChild(element(doc, "h3", "", msg["settings.group.cacheProbe"]));
      if (hasProbeCallbacks) {
        probeBoxEl = element(doc, "div", "kcm-uc-cache-probe-box");
        probeGroup.appendChild(probeBoxEl);
      }
      modal.appendChild(probeGroup);
      const ledgerGroup = element(doc, "section", "kcm-uc-setting-group");
      ledgerGroup.append(element(doc, "h3", "", msg["settings.group.ledger"]), element(doc, "div", "kcm-uc-setting-desc", msg["settings.rebuildDesc"]));
      modal.appendChild(ledgerGroup);
      if (hasProbeCallbacks && probeBoxEl) {
        probeBoxError = "";
        probeBoxSig = "";
        renderProbeBox(true);
        clearProbeBoxTimer();
        probeBoxTimer = timers.setInterval(() => {
          if (!probeBoxEl || !probeBoxEl.isConnected) {
            clearProbeBoxTimer();
            return;
          }
          renderProbeBox(false);
        }, 5e3);
      }
      const actions = element(doc, "div", "kcm-uc-modal-actions");
      const rebuild = button(doc, "kcm-uc-btn kcm-uc-rebuild-index", msg["page.rebuildIndex"]);
      rebuild.addEventListener("click", () => callbacks.onRebuildIndex());
      const close = button(doc, "kcm-uc-btn kcm-uc-close-settings", msg["settings.close"]);
      close.addEventListener("click", closeSettings);
      actions.append(rebuild, close);
      modal.appendChild(actions);
      backdrop.appendChild(modal);
      backdrop.addEventListener("click", (event2) => {
        if (event2.target === backdrop) closeSettings();
      });
      modalKeydownHandler = (event2) => {
        if (!backdrop) return;
        if (event2.key === "Escape") {
          event2.preventDefault();
          event2.stopPropagation();
          closeSettings();
          return;
        }
        if (event2.key !== "Tab") return;
        const focusables = [...modal.querySelectorAll("button, input, select, textarea, [tabindex]")].filter((el) => !el.disabled && el.getAttribute("aria-hidden") !== "true" && el.getAttribute("tabindex") !== "-1");
        if (!focusables.length) {
          event2.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = doc.activeElement;
        if (!modal.contains(active)) {
          event2.preventDefault();
          try {
            (event2.shiftKey ? last : first).focus();
          } catch {
          }
          return;
        }
        if (event2.shiftKey && active === first) {
          event2.preventDefault();
          try {
            last.focus();
          } catch {
          }
        } else if (!event2.shiftKey && active === last) {
          event2.preventDefault();
          try {
            first.focus();
          } catch {
          }
        }
      };
      doc.addEventListener("keydown", modalKeydownHandler);
      (doc.body || root).appendChild(backdrop);
      try {
        modal.querySelector('input[type="checkbox"]')?.focus();
      } catch {
      }
    }
    function focusQuota() {
      const target = [...refs.modulesGrid?.children || []].find(
        (el) => el.dataset?.moduleId?.startsWith("quota:") && !el.hidden
      );
      try {
        (target || refs.modulesGrid)?.scrollIntoView?.({ block: "start" });
      } catch {
      }
    }
    function getStats() {
      return {
        mounted,
        activeTimers: probeBoxTimer !== null ? 1 : 0,
        settingsOpen: Boolean(backdrop),
        tooltipVisible: Boolean(tooltip && !tooltip.hidden)
      };
    }
    function destroy() {
      if (destroyed) return;
      cleanupDrag();
      disarmClickSuppression();
      closeAllMenus();
      closeSettings();
      hideTooltip();
      doc.removeEventListener("keydown", handleLayoutKeydown);
      doc.removeEventListener("click", handleLayoutDocClick);
      doc.removeEventListener("pointerdown", beginModuleDrag2, true);
      doc.removeEventListener("mousedown", beginModuleDrag2, true);
      doc.removeEventListener("pointermove", handleLayoutPointerMove, true);
      doc.removeEventListener("mousemove", handleLayoutPointerMove, true);
      doc.removeEventListener("pointerup", handleLayoutPointerEnd, true);
      doc.removeEventListener("mouseup", handleLayoutPointerEnd, true);
      doc.removeEventListener("pointercancel", handleLayoutPointerCancel, true);
      doc.removeEventListener("lostpointercapture", handleLayoutLostPointerCapture, true);
      doc.defaultView?.removeEventListener?.("blur", handleWindowBlur);
      if (root) root.removeEventListener("scroll", hideTooltip);
      root?.remove();
      root = null;
      tooltip = null;
      moduleWrappers.clear();
      moduleContents.clear();
      moduleMenus.clear();
      quotaWrappers.clear();
      mounted = false;
      destroyed = true;
      lastModel = null;
    }
    return {
      mount,
      update,
      openSettings,
      closeSettings,
      isSettingsOpen: () => Boolean(backdrop),
      isLayoutEditing: () => layoutEditing,
      focusQuota,
      destroy,
      getStats
    };
  }
  var SVG_NS, BUCKET_COLORS, BUCKET_KEYS2, SCOPE_KEYS, MODEL_STACK_COLORS, OTHER_MODEL_COLOR, HEATMAP_DAYS, FIXED_MODULE_KINDS, MODULE_LABEL_KEYS, SETTING_GROUPS, sparkGradientSeq;
  var init_page_view = __esm({
    "src/usage-center/page-view.js"() {
      init_contracts();
      init_format();
      init_messages();
      init_quota_pace();
      init_reminder();
      init_pricing();
      init_metrics();
      init_page_styles();
      init_layout_config();
      SVG_NS = "http://www.w3.org/2000/svg";
      BUCKET_COLORS = ["rgba(96, 148, 232, 0.88)", "rgba(92, 168, 172, 0.62)", "rgba(150, 124, 208, 0.78)", "rgba(214, 158, 92, 0.88)"];
      BUCKET_KEYS2 = ["inputOther", "cacheRead", "cacheWrite", "output"];
      SCOPE_KEYS = ["turnMain", "turnSub", "session", "prediction", "unassigned"];
      MODEL_STACK_COLORS = ["#4c8dff", "#3fb68b", "#d29922", "#a678de", "#e06c75"];
      OTHER_MODEL_COLOR = "#7a8494";
      HEATMAP_DAYS = 140;
      FIXED_MODULE_KINDS = {
        today: "today",
        statTotal: "stat",
        statInput: "stat",
        statCacheHit: "stat",
        statCost: "stat",
        buckets: "buckets",
        scope: "scope",
        trendTokens: "trend",
        trendCost: "trend",
        trendHourly: "trend",
        heatmap: "heatmap",
        rangeSummary: "summary",
        models: "models",
        sessions: "sessions",
        details: "details"
      };
      MODULE_LABEL_KEYS = {
        today: "sec.todayTitle",
        statTotal: "stat.totalToken",
        statInput: "stat.uncachedInput",
        statCacheHit: "stat.cacheHit",
        statCost: "stat.rangeCost",
        buckets: "layout.module.buckets",
        scope: "layout.module.scope",
        trendTokens: "trend.tokenDay",
        trendCost: "trend.costDay",
        trendHourly: "trend.hourlyDist",
        heatmap: "heat.title",
        rangeSummary: "heat.summaryTitle",
        models: "sec.modelsTitle",
        sessions: "sec.topTitle",
        details: "detail.summary"
      };
      SETTING_GROUPS = [
        {
          titleKey: "settings.group.footer",
          items: [
            ["footerCostEnabled", "settings.short.footerCost", "settings.footerCost"],
            ["footerSubTokensEnabled", "settings.short.footerSub", "settings.footerSub"],
            ["footerSubLatestOnly", "settings.short.footerSubLatest", "settings.footerSubLatest"],
            ["footerIncludeHistoryCost", "settings.short.footerHistory", "settings.footerHistory"]
          ]
        },
        {
          titleKey: "settings.group.composer",
          items: [
            ["composerDockEnabled", "settings.short.composerDock", "settings.composerDock"],
            ["reminderEnabled", "settings.short.reminder", "settings.reminder"]
          ],
          withPolicy: true
        }
      ];
      sparkGradientSeq = 0;
    }
  });

  // src/panel-app/shims.js
  var RUNTIME_ID = "kcm-panel";
  var memoryStore = /* @__PURE__ */ new Map();
  var localStorageWorks = true;
  try {
    const probe = "__ksb_probe__";
    localStorage.setItem(probe, "1");
    localStorage.removeItem(probe);
  } catch (error) {
    localStorageWorks = false;
  }
  function storageRead(key) {
    try {
      if (localStorageWorks) {
        const raw = localStorage.getItem(key);
        return raw === null ? void 0 : JSON.parse(raw);
      }
    } catch (error) {
    }
    return memoryStore.has(key) ? memoryStore.get(key) : void 0;
  }
  function storageWrite(key, value) {
    try {
      if (localStorageWorks) {
        localStorage.setItem(key, JSON.stringify(value));
        return;
      }
    } catch (error) {
    }
    memoryStore.set(key, value);
  }
  function storageDelete(key) {
    if (localStorageWorks) {
      try {
        localStorage.removeItem(key);
      } catch (error) {
      }
    }
    memoryStore.delete(key);
  }
  var PANEL_STORAGE_PREFIXES = ["kimi-statusbar.", "kimiCli"];
  function isPanelStorageKey(key) {
    return typeof key === "string" && PANEL_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix));
  }
  function storageLocalGet(keys) {
    return new Promise((resolve) => {
      const result = {};
      if (keys == null) {
        if (localStorageWorks) {
          try {
            for (let i = 0; i < localStorage.length; i += 1) {
              const key = localStorage.key(i);
              if (!isPanelStorageKey(key)) continue;
              const value = storageRead(key);
              if (value !== void 0) result[key] = value;
            }
          } catch (error) {
          }
        }
        for (const [key, value] of memoryStore) {
          if (isPanelStorageKey(key)) result[key] = value;
        }
        resolve(result);
        return;
      }
      const defaults = typeof keys === "object" && !Array.isArray(keys) ? keys : null;
      const want = defaults ? Object.keys(defaults) : Array.isArray(keys) ? keys : [keys];
      for (const key of want) {
        const value = storageRead(key);
        if (value !== void 0) {
          result[key] = value;
        } else if (defaults && defaults[key] !== void 0) {
          result[key] = defaults[key];
        }
      }
      resolve(result);
    });
  }
  function storageLocalSet(items) {
    return new Promise((resolve) => {
      for (const [key, value] of Object.entries(items || {})) storageWrite(key, value);
      resolve();
    });
  }
  function storageLocalRemove(keys) {
    return new Promise((resolve) => {
      const list2 = Array.isArray(keys) ? keys : keys == null ? [] : [keys];
      for (const key of list2) storageDelete(key);
      resolve();
    });
  }
  var noopListenerHub = {
    addListener() {
    },
    removeListener() {
    },
    hasListener: () => false
  };
  function resolveResourcePath(path) {
    const rel = String(path || "").replace(/^chrome-extension:\/\/[^/]+\//, "");
    const assets = globalThis.__kcmAssets;
    if (assets && typeof assets === "object" && typeof assets[rel] === "string") {
      return assets[rel];
    }
    return rel;
  }
  function sendMessage() {
    return Promise.resolve(void 0);
  }
  globalThis.chrome = {
    runtime: {
      id: RUNTIME_ID,
      getURL: resolveResourcePath,
      sendMessage,
      onMessage: noopListenerHub,
      onConnect: noopListenerHub,
      // 面板页不打开扩展自有页面，留 no-op 桩
      openOptionsPage: () => Promise.resolve()
    },
    storage: {
      local: {
        get: storageLocalGet,
        set: storageLocalSet,
        remove: storageLocalRemove,
        // clear() 是有意的 noop：注入页与宿主 SPA 共享 localStorage，
        // 全清会误删宿主数据；面板自身也没有 clear() 调用方
        clear: () => Promise.resolve()
      },
      onChanged: noopListenerHub
    }
  };

  // src/panel-app.js
  init_bridge();
  init_direct();

  // src/panel-app/accounts.js
  init_metrics();
  init_panel_state();
  init_render();
  init_i18n();
  init_bridge();
  init_quota_labels();
  var LEGACY_ACCOUNTS_KEY = "kcm.kimiAccounts";
  var ADD_COMMAND = "bash ~/.kimi-code/kcm/accounts.sh add";
  var viewEl = null;
  var listEl = null;
  function readJSON(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  }
  function ensureView() {
    if (viewEl) return viewEl;
    const widget = document.getElementById("ksb-widget");
    if (!widget) return null;
    viewEl = document.createElement("div");
    viewEl.id = "ksb-accounts";
    viewEl.hidden = true;
    viewEl.addEventListener("pointerdown", (event2) => event2.stopPropagation());
    viewEl.addEventListener("click", (event2) => {
      event2.stopPropagation();
      handleViewClick(event2);
    });
    widget.appendChild(viewEl);
    return viewEl;
  }
  function accountRow(account) {
    const row = document.createElement("div");
    row.className = "ksb-account-row";
    const name = document.createElement("span");
    name.className = "ksb-account-label";
    name.textContent = account.label || t("\u8D26\u53F7");
    row.append(name);
    if (account.needsReauth) {
      const state = document.createElement("span");
      state.className = "ksb-account-state";
      state.textContent = t("\u9700\u91CD\u65B0\u6388\u6743");
      row.append(state);
    }
    return row;
  }
  function renderAccountsView() {
    if (!viewEl || viewEl.hidden) return;
    const accounts = getOAuthAccounts();
    const parts = [];
    parts.push(`<div class="ksb-accounts-head"><span class="ksb-accounts-title">${t("Kimi \u8D26\u53F7")}</span><span class="ksb-accounts-close" role="button" title="${t("\u6536\u8D77")}">\xD7</span></div>`);
    parts.push(`<div class="ksb-accounts-guide">${t("\u989D\u5EA6\u533A\u7684\u591A\u884C\u8DDF\u968F\u5BA2\u6237\u7AEF\u91CC\u7684 Kimi \u6A21\u578B\u6E20\u9053\u81EA\u52A8\u589E\u51CF\uFF08\u540C\u4E00\u8D26\u53F7\u81EA\u52A8\u5408\u5E76\uFF09\u3002\u4E0B\u65B9\u5217\u8868\u4EC5\u4E3A\u547D\u4EE4\u884C\u6388\u6743\u7684\u72EC\u7ACB OAuth \u8D26\u53F7\u8BB0\u5F55\uFF0C\u4E0D\u5355\u72EC\u5360\u7528\u989D\u5EA6\u533A\u884C\u3002")}</div>`);
    parts.push('<div class="ksb-accounts-list"></div>');
    parts.push(`<div class="ksb-accounts-guide">${t("OAuth \u8D26\u53F7\u8BB0\u5F55\u7531\u672C\u673A\u547D\u4EE4\u884C\u5DE5\u5177\u7EF4\u62A4\uFF08\u63A5\u53E3\u8DE8\u57DF\u9650\u5236\u9875\u9762\u4E0D\u80FD\u76F4\u8FDE\uFF09\uFF1A")}</div>`);
    parts.push(`<div class="ksb-accounts-cmd-row"><code class="ksb-accounts-cmd">${ADD_COMMAND}</code><span class="ksb-menu-opt" data-act="copy-add">${t("\u590D\u5236")}</span></div>`);
    parts.push(`<div class="ksb-accounts-guide">${t("\u6309\u63D0\u793A\u5728\u6D4F\u89C8\u5668\u5B8C\u6210\u6388\u6743\u5373\u53EF\uFF0C\u91CD\u590D\u6267\u884C add \u53EF\u518D\u6DFB\u52A0\u4E00\u4E2A\u526F\u8D26\u53F7\uFF1B\u79FB\u9664\u6216\u6539\u540D\u7528 remove / rename \u5B50\u547D\u4EE4\uFF08list \u67E5\u770B\u5E8F\u53F7\uFF09\u3002")}</div>`);
    const legacy = readJSON(LEGACY_ACCOUNTS_KEY, []);
    if (Array.isArray(legacy) && legacy.length) {
      parts.push(`<div class="ksb-accounts-guide ksb-accounts-legacy">${t("\u68C0\u6D4B\u5230\u65E7\u7248\u9762\u677F\u5185\u6388\u6743\u7684\u8D26\u53F7\uFF1A\u56E0\u63A5\u53E3\u8DE8\u57DF\u9650\u5236\u5DF2\u505C\u7528\uFF0C\u8BF7\u7528\u4E0A\u65B9\u547D\u4EE4\u91CD\u65B0\u6DFB\u52A0\u3002")}</div>`);
    }
    parts.push(`<div class="ksb-accounts-billing"><span class="ksb-accounts-billing-label">${t("\u8D26\u5355\u65E5")}</span><input type="number" class="ksb-accounts-billing-input" min="1" max="31" step="1" placeholder="1\u201331" aria-label="${t("\u8D26\u5355\u65E5")}"></div>`);
    viewEl.innerHTML = parts.join("");
    renderChannelAliasSection();
    listEl = viewEl.querySelector(".ksb-accounts-list");
    if (!accounts.length) {
      const empty = document.createElement("div");
      empty.className = "ksb-accounts-empty";
      empty.textContent = t("\u5C1A\u672A\u6DFB\u52A0\u526F\u8D26\u53F7");
      listEl.append(empty);
    } else {
      for (const account of accounts) listEl.append(accountRow(account));
    }
    const input = viewEl.querySelector(".ksb-accounts-billing-input");
    input.value = panel.billingAnchorDay ?? "";
    input.addEventListener("change", () => saveBillingAnchor(input));
  }
  function renderChannelAliasSection() {
    if (!viewEl) return;
    const head = viewEl.querySelector(".ksb-accounts-head");
    const section = document.createElement("div");
    section.className = "ksb-channel-alias-section";
    const title = document.createElement("div");
    title.className = "ksb-channel-alias-title";
    title.textContent = t("\u989D\u5EA6\u884C\u663E\u793A\u540D");
    const guide = document.createElement("div");
    guide.className = "ksb-accounts-guide";
    guide.textContent = t("\u6539 5h / \u672C\u6708 \u989D\u5EA6\u884C\u663E\u793A\u7684\u77ED\u540D\uFF08\u4EC5\u672C\u673A\u9762\u677F\u663E\u793A\uFF0C\u4E0D\u6539\u5BA2\u6237\u7AEF\u6E20\u9053\u914D\u7F6E\uFF09\uFF1B\u7559\u7A7A\u6062\u590D\u9ED8\u8BA4\u540D\u3002");
    const list2 = document.createElement("div");
    list2.className = "ksb-channel-alias-list";
    for (const target of getQuotaLabelTargets()) {
      const row = document.createElement("div");
      row.className = "ksb-channel-alias-row";
      row.dataset.rowId = target.id;
      const origin = document.createElement("span");
      origin.className = "ksb-channel-alias-origin";
      origin.textContent = target.defaultLabel;
      origin.title = `${t("\u9ED8\u8BA4\u540D")}\uFF1A${target.defaultLabel}`;
      const input = document.createElement("input");
      input.type = "text";
      input.className = "ksb-channel-alias-input";
      input.maxLength = 24;
      input.dataset.rowId = target.id;
      input.placeholder = target.defaultLabel;
      input.value = target.alias || "";
      input.setAttribute("aria-label", `${t("\u989D\u5EA6\u884C\u663E\u793A\u540D")} \xB7 ${target.defaultLabel}`);
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "ksb-channel-alias-reset";
      resetBtn.textContent = t("\u6062\u590D");
      resetBtn.dataset.act = "reset-alias";
      resetBtn.dataset.rowId = target.id;
      resetBtn.hidden = !target.alias;
      input.addEventListener("change", () => {
        const next = writeQuotaLabelAlias(window.localStorage, row.dataset.rowId, input.value);
        const saved = Object.prototype.hasOwnProperty.call(next, row.dataset.rowId) ? next[row.dataset.rowId] : "";
        input.value = saved;
        resetBtn.hidden = !saved;
        refreshQuotaChannels();
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          input.blur();
        }
        e.stopPropagation();
      });
      row.append(origin, input, resetBtn);
      list2.append(row);
    }
    section.append(title, guide, list2);
    if (head?.nextSibling) viewEl.insertBefore(section, head.nextSibling);
    else viewEl.prepend(section);
  }
  function handleViewClick(event2) {
    if (event2.target.closest(".ksb-accounts-close")) {
      viewEl.hidden = true;
      return;
    }
    const actEl = event2.target.closest("[data-act]");
    if (!actEl) return;
    if (actEl.dataset.act === "reset-alias") {
      writeQuotaLabelAlias(window.localStorage, actEl.dataset.rowId || "", "");
      refreshQuotaChannels();
      renderAccountsView();
      return;
    }
    if (actEl.dataset.act === "copy-add") {
      navigator.clipboard?.writeText(ADD_COMMAND).catch(() => {
      });
      actEl.textContent = t("\u5DF2\u590D\u5236");
      setTimeout(() => {
        if (actEl.isConnected) actEl.textContent = t("\u590D\u5236");
      }, 1500);
    }
  }
  function openAccountsManager() {
    if (!ensureView()) return;
    viewEl.hidden = false;
    renderAccountsView();
  }
  function installQuotaRowReauthHook() {
    const widget = document.getElementById("ksb-widget");
    if (!widget) return;
    widget.addEventListener("click", (event2) => {
      if (!event2.target.closest?.(".ksb-quota-row-reauth")) return;
      event2.stopPropagation();
      openAccountsManager();
    }, true);
  }
  function readAnchorDay(value) {
    const day = Math.floor(Number(value));
    return Number.isFinite(day) && day >= 1 && day <= 31 ? day : null;
  }
  async function loadBillingAnchor() {
    try {
      const stored = await chrome.storage.local.get(BILLING_ANCHOR_STORAGE_KEY);
      if (accountsDisposed) return;
      panel.billingAnchorDay = readAnchorDay(stored[BILLING_ANCHOR_STORAGE_KEY]);
    } catch {
      if (accountsDisposed) return;
      panel.billingAnchorDay = null;
    }
    renderChart();
  }
  function saveBillingAnchor(input) {
    const day = readAnchorDay(input.value);
    panel.billingAnchorDay = day;
    const write = day == null ? chrome.storage.local.remove(BILLING_ANCHOR_STORAGE_KEY) : chrome.storage.local.set({ [BILLING_ANCHOR_STORAGE_KEY]: day });
    Promise.resolve(write).catch(() => {
    });
    renderChart();
  }
  function handleStorageSync(event2) {
    if (event2.key === QUOTA_LABEL_ALIASES_KEY) {
      refreshQuotaChannels();
      return;
    }
    if (event2.key !== BILLING_ANCHOR_STORAGE_KEY) return;
    const day = readAnchorDay(readJSON(BILLING_ANCHOR_STORAGE_KEY, null));
    panel.billingAnchorDay = day;
    const input = viewEl?.querySelector(".ksb-accounts-billing-input");
    if (input && document.activeElement !== input) input.value = day ?? "";
    renderChart();
  }
  var accountsDisposed = false;
  function disposeAccountsDomain() {
    accountsDisposed = true;
    window.removeEventListener("storage", handleStorageSync);
    try {
      viewEl?.remove?.();
    } catch {
    }
    viewEl = null;
  }
  async function initAccountsDomain() {
    if (accountsDisposed) return;
    ensureView();
    await loadBillingAnchor();
    if (accountsDisposed) return;
    window.addEventListener("storage", handleStorageSync);
    installQuotaRowReauthHook();
  }

  // src/pet/install.js
  var DEFAULT_RAW_BASE = "https://raw.githubusercontent.com/legeling/awesome-codex-pet/main";
  var SLUG_RE = /[a-z0-9][a-z0-9-]*--[a-z0-9][a-z0-9-]*/;
  var ZIP_URL_RE = /https:\/\/codex-pets\.net\/api\/pets\/[\w-]+\/download[^\s"'\\]*/;
  var RAW_BASE_RE = /--raw-base\s+(https:\/\/[^\s"'\\]+)/;
  var PETDEX_INSTALL_RE = /https:\/\/petdex\.dev\/install\/([a-z0-9][a-z0-9-]*)/;
  var PETDEX_ASSET_RE = /https:\/\/assets\.petdex\.dev\/[^\s"'\\]+/g;
  var PAGE_LIMIT = 2 * 1024 * 1024;
  var HTTP_URL_RE = /https?:\/\/[^\s"'<>\\]+/g;
  var ANCHORED_SLUG_RE = /^[a-z0-9][a-z0-9-]*--[a-z0-9][a-z0-9-]*$/;
  var DEFAULT_ALLOWED_HOSTS = Object.freeze([
    "codexpet.top",
    "www.codexpet.top",
    "codex-pets.net",
    "www.codex-pets.net",
    "petdex.dev",
    "www.petdex.dev",
    "assets.petdex.dev",
    "raw.githubusercontent.com",
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "codeload.github.com"
  ]);
  var MAX_REDIRECTS = 3;
  var REDIRECT_STATUSES = /* @__PURE__ */ new Set([301, 302, 303, 307, 308]);
  var ZIP_MAX_TOTAL_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;
  var ZIP_MAX_ENTRY_UNCOMPRESSED_BYTES = 16 * 1024 * 1024;
  var CELL_W3 = 192;
  var CELL_H3 = 208;
  var COLS3 = 8;
  var MIN_ROWS = 9;
  function parseInput(text) {
    const input = (text || "").trim();
    if (!input) throw new Error("\u8BF7\u7C98\u8D34\u5B89\u88C5\u547D\u4EE4\u6216\u5BA0\u7269 slug");
    const zipMatch = input.match(ZIP_URL_RE);
    if (zipMatch) return { kind: "zip", url: zipMatch[0] };
    const petdexMatch = input.match(PETDEX_INSTALL_RE);
    if (petdexMatch) return { kind: "petdex", url: petdexMatch[0] };
    const slugMatch = input.match(SLUG_RE);
    if (slugMatch) {
      const baseMatch = input.match(RAW_BASE_RE);
      return { kind: "slug", slug: slugMatch[0], rawBase: baseMatch ? baseMatch[1] : DEFAULT_RAW_BASE };
    }
    try {
      const url = new URL(input);
      if (["http:", "https:"].includes(url.protocol)) {
        return { kind: url.pathname.toLowerCase().endsWith(".zip") ? "zip" : "page", url: url.href };
      }
    } catch {
    }
    throw new Error("\u683C\u5F0F\u9519\u8BEF");
  }
  function parsePetdexScript(scriptText) {
    const text = String(scriptText || "");
    const urls = text.match(PETDEX_ASSET_RE) || [];
    const nameOf = (u) => u.split("/").pop().split("?")[0];
    const petJsonUrl = urls.find((u) => /^petjson.*\.json$/.test(nameOf(u)));
    const spriteUrl = urls.find((u) => /^sprite.*\.webp$/.test(nameOf(u)));
    if (!petJsonUrl || !spriteUrl) throw new Error("petdex \u5B89\u88C5\u811A\u672C\u91CC\u6CA1\u627E\u5230\u7D20\u6750\u5730\u5740");
    return { petJsonUrl, spriteUrl };
  }
  function toRawGithubUrl(url) {
    try {
      const u = new URL(url);
      if (u.hostname === "github.com" || u.hostname === "www.github.com") {
        const m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/);
        if (m) return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}/${m[4]}`;
      }
    } catch {
    }
    return url;
  }
  function parsePage(html, pageUrl) {
    const text = String(html || "");
    const petdexInstall = text.match(PETDEX_INSTALL_RE);
    if (petdexInstall) return { kind: "petdex", url: petdexInstall[0] };
    const rawBase = text.match(RAW_BASE_RE);
    const slug = text.match(SLUG_RE);
    if (rawBase && slug) return { kind: "slug", slug: slug[0], rawBase: rawBase[1] };
    const knownZip = text.match(ZIP_URL_RE);
    if (knownZip) return { kind: "zip", url: knownZip[0] };
    try {
      const pair = parsePetdexScript(text);
      if (pair) return { kind: "pair", ...pair };
    } catch {
    }
    const urls = [];
    for (const match of text.matchAll(HTTP_URL_RE)) urls.push(match[0]);
    for (const match of text.matchAll(/(?:href|src)=["']([^"']+)["']/gi)) urls.push(match[1]);
    const absolute = [...new Set(urls.map((value) => {
      try {
        return new URL(value.replace(/&amp;/g, "&"), pageUrl).href;
      } catch {
        return "";
      }
    }).filter(Boolean))];
    const petJsonUrl = absolute.find((url) => /\/(?:petjson\.json|pet\.json)(?:[?#]|$)/i.test(url));
    const spriteUrl = absolute.find((url) => /\/(?:sprite|spritesheet)\.(?:webp|png)(?:[?#]|$)/i.test(url));
    if (petJsonUrl && spriteUrl) {
      return { kind: "pair", petJsonUrl: toRawGithubUrl(petJsonUrl), spriteUrl: toRawGithubUrl(spriteUrl) };
    }
    const zip = absolute.find((url) => new URL(url).pathname.toLowerCase().endsWith(".zip"));
    if (zip) return { kind: "zip", url: zip };
    throw new Error("\u7F51\u9875\u91CC\u672A\u627E\u5230\u5BA0\u7269\u7D20\u6750\u6216\u5B89\u88C5\u5165\u53E3");
  }
  async function readStreamWithLimit(stream, maxBytes) {
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel(new Error("\u6587\u4EF6\u8FC7\u5927\uFF0C\u5DF2\u4E2D\u6B62")).catch(() => {
          });
          throw new Error("\u6587\u4EF6\u8FC7\u5927\uFF0C\u5DF2\u4E2D\u6B62");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const output = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return output;
  }
  function parseIpv4(hostname) {
    if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return null;
    const parts = hostname.split(".").map(Number);
    if (parts.some((part) => part > 255)) return null;
    return (parts[0] << 24 | parts[1] << 16 | parts[2] << 8 | parts[3]) >>> 0;
  }
  function isPrivateIpv4(ip) {
    const a = ip >>> 24;
    const b = ip >>> 16 & 255;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && (b === 0 || b === 168)) return true;
    if (a === 198 && (b === 18 || b === 19 || b === 51)) return true;
    if (a === 203 && b === 0) return true;
    return a >= 224;
  }
  function parseIpv6(hostname) {
    if (!hostname.includes(":") || hostname.split("::").length > 2) return null;
    const [head, tail] = hostname.split("::");
    const expand = (part) => {
      if (!part) return [];
      const tokens = part.split(":");
      const groups = [];
      for (let i = 0; i < tokens.length; i += 1) {
        const token = tokens[i];
        if (token.includes(".")) {
          const v4 = parseIpv4(token);
          if (v4 === null || i !== tokens.length - 1) return null;
          groups.push(v4 >>> 16 & 65535, v4 & 65535);
        } else {
          if (!/^[0-9a-f]{1,4}$/i.test(token)) return null;
          groups.push(parseInt(token, 16));
        }
      }
      return groups;
    };
    const h = expand(head);
    const t2 = expand(tail);
    if (!h || !t2) return null;
    const missing = 8 - h.length - t2.length;
    if (hostname.includes("::") ? missing < 1 : missing !== 0) return null;
    return [...h, ...new Array(missing).fill(0), ...t2];
  }
  function isPrivateIpv6(groups) {
    if (groups.every((g) => g === 0)) return true;
    if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return true;
    if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 65535) {
      return isPrivateIpv4((groups[6] << 16 | groups[7]) >>> 0);
    }
    if (groups.slice(0, 6).every((g) => g === 0)) {
      return isPrivateIpv4((groups[6] << 16 | groups[7]) >>> 0);
    }
    if ((groups[0] & 65024) === 64512) return true;
    if ((groups[0] & 65472) === 65152) return true;
    if ((groups[0] & 65280) === 65280) return true;
    return groups[0] === 8193 && groups[1] === 3512;
  }
  function isPrivateOrLocalHostname(rawHostname) {
    const hostname = String(rawHostname || "").toLowerCase().replace(/\.$/, "");
    if (!hostname) return true;
    if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal") || hostname.endsWith(".lan") || hostname.endsWith(".home.arpa")) {
      return true;
    }
    if (hostname.startsWith("[") && hostname.endsWith("]")) {
      const groups = parseIpv6(hostname.slice(1, -1));
      return groups ? isPrivateIpv6(groups) : true;
    }
    const ipv4 = parseIpv4(hostname);
    if (ipv4 !== null) return isPrivateIpv4(ipv4);
    if (hostname.includes(":")) {
      const groups = parseIpv6(hostname);
      return groups ? isPrivateIpv6(groups) : true;
    }
    return !hostname.includes(".");
  }
  function assertSafeFetchUrl(rawUrl, { allowedHosts = null, requireHttps = false } = {}) {
    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new Error(`\u4E0B\u8F7D\u5730\u5740\u65E0\u6548\uFF1A${rawUrl}`);
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error(`\u4EC5\u5141\u8BB8 HTTPS \u4E0B\u8F7D\u5730\u5740\uFF1A${rawUrl}`);
    }
    if (url.username || url.password) {
      throw new Error("\u4E0B\u8F7D\u5730\u5740\u4E0D\u5141\u8BB8\u643A\u5E26\u51ED\u636E");
    }
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    if (isPrivateOrLocalHostname(hostname)) {
      throw new Error(`\u5DF2\u62E6\u622A\u5185\u7F51/\u56DE\u73AF\u4E0B\u8F7D\u5730\u5740\uFF1A${hostname}`);
    }
    if (requireHttps && url.protocol !== "https:") {
      throw new Error(`\u4EC5\u5141\u8BB8 HTTPS \u4E0B\u8F7D\u5730\u5740\uFF1A${rawUrl}`);
    }
    if (allowedHosts) {
      const allowed = allowedHosts instanceof Set ? allowedHosts : new Set([...allowedHosts].map((host) => String(host).toLowerCase().replace(/\.$/, "")));
      if (!allowed.has(hostname)) {
        throw new Error(`\u4E0D\u5141\u8BB8\u7684\u5BA0\u7269\u4E0B\u8F7D\u4E3B\u673A\uFF1A${hostname}`);
      }
    }
    return url.href;
  }
  async function fetchBytes(url, maxBytes = 16 * 1024 * 1024, options = {}) {
    const fetchFn = options.fetchFn || globalThis.fetch;
    const maxRedirects = Number.isInteger(options.maxRedirects) ? options.maxRedirects : MAX_REDIRECTS;
    const policy = { allowedHosts: options.allowedHosts || null, requireHttps: options.requireHttps === true };
    let currentUrl = assertSafeFetchUrl(url, policy);
    for (let redirects = 0; ; redirects += 1) {
      const resp = await fetchFn(currentUrl, {
        redirect: "manual",
        ...options.signal ? { signal: options.signal } : {}
      });
      if (resp.type === "opaqueredirect") {
        await resp.body?.cancel?.().catch(() => {
        });
        throw new Error(`\u5F53\u524D\u6D4F\u89C8\u5668\u73AF\u5883\u65E0\u6CD5\u6821\u9A8C\u91CD\u5B9A\u5411\u76EE\u6807\uFF0C\u5DF2\u4E2D\u6B62\u4E0B\u8F7D\uFF1A${currentUrl}`);
      }
      if (REDIRECT_STATUSES.has(resp.status)) {
        await resp.body?.cancel?.().catch(() => {
        });
        if (redirects >= maxRedirects) throw new Error("\u91CD\u5B9A\u5411\u6B21\u6570\u8FC7\u591A\uFF0C\u5DF2\u4E2D\u6B62");
        const location2 = resp.headers?.get("location");
        if (!location2) throw new Error(`\u4E0B\u8F7D\u91CD\u5B9A\u5411\u7F3A\u5C11 Location\uFF08${resp.status}\uFF09`);
        let nextUrl;
        try {
          nextUrl = new URL(location2, currentUrl).href;
        } catch {
          throw new Error("\u4E0B\u8F7D\u91CD\u5B9A\u5411\u5730\u5740\u65E0\u6548");
        }
        currentUrl = assertSafeFetchUrl(nextUrl, policy);
        continue;
      }
      if (!resp.ok) throw new Error(`\u4E0B\u8F7D\u5931\u8D25\uFF08${resp.status}\uFF09\uFF1A${currentUrl}`);
      const declared = Number(resp.headers?.get("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes) {
        await resp.body?.cancel().catch(() => {
        });
        throw new Error("\u6587\u4EF6\u8FC7\u5927\uFF0C\u5DF2\u4E2D\u6B62");
      }
      if (!resp.body) {
        if (typeof resp.arrayBuffer !== "function") {
          const textBytes = new TextEncoder().encode(await resp.text());
          if (textBytes.byteLength > maxBytes) throw new Error("\u6587\u4EF6\u8FC7\u5927\uFF0C\u5DF2\u4E2D\u6B62");
          return textBytes.buffer;
        }
        const buf = await resp.arrayBuffer();
        if (buf.byteLength > maxBytes) throw new Error("\u6587\u4EF6\u8FC7\u5927\uFF0C\u5DF2\u4E2D\u6B62");
        return buf;
      }
      const bytes = resp.body && typeof resp.body.getReader === "function" ? await readStreamWithLimit(resp.body, maxBytes) : typeof resp.arrayBuffer === "function" ? new Uint8Array(await resp.arrayBuffer()) : new TextEncoder().encode(await resp.text());
      if (bytes.byteLength > maxBytes) throw new Error("\u6587\u4EF6\u8FC7\u5927\uFF0C\u5DF2\u4E2D\u6B62");
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    }
  }
  async function inflateRaw(bytes, maxBytes) {
    const ds = new DecompressionStream("deflate-raw");
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return readStreamWithLimit(stream, maxBytes);
  }
  var CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let value = i;
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 3988292384 ^ value >>> 1 : value >>> 1;
      table[i] = value >>> 0;
    }
    return table;
  })();
  function crc32(bytes) {
    let crc = 4294967295;
    for (let i = 0; i < bytes.length; i += 1) crc = CRC32_TABLE[(crc ^ bytes[i]) & 255] ^ crc >>> 8;
    return (crc ^ 4294967295) >>> 0;
  }
  function basename(name) {
    const idx = String(name || "").lastIndexOf("/");
    return idx >= 0 ? name.slice(idx + 1) : name;
  }
  function isDangerousPath(name) {
    if (!name || typeof name !== "string") return true;
    if (name.includes("\0")) return true;
    if (name.startsWith("/") || name.startsWith("\\")) return true;
    for (const part of name.split("/")) {
      if (part === "..") return true;
    }
    return false;
  }
  function findCentralDirectory(bytes, view) {
    const maxCommentLen = 65535;
    const start2 = Math.max(0, bytes.length - 22 - maxCommentLen);
    for (let pos = bytes.length - 22; pos >= start2; pos -= 1) {
      if (view.getUint32(pos, true) === 101010256) {
        const totalRecords = view.getUint16(pos + 10, true);
        const cdSize = view.getUint32(pos + 12, true);
        const cdOffset = view.getUint32(pos + 16, true);
        return { totalRecords, cdSize, cdOffset };
      }
    }
    return null;
  }
  function validateCentralDirectory(bytes, view, localEntries) {
    const cd = findCentralDirectory(bytes, view);
    if (!cd) throw new Error("zip \u7F3A\u5C11 central directory");
    if (cd.cdOffset + cd.cdSize > bytes.length) throw new Error("zip central directory \u8D85\u51FA\u6587\u4EF6\u8303\u56F4");
    let pos = cd.cdOffset;
    const decoder2 = new TextDecoder();
    const cdEntries = /* @__PURE__ */ new Map();
    let parsed = 0;
    for (let i = 0; i < cd.totalRecords; i += 1) {
      if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 33639248) {
        throw new Error("zip central directory \u8BB0\u5F55\u635F\u574F");
      }
      const flags = view.getUint16(pos + 8, true);
      const method = view.getUint16(pos + 10, true);
      const compressedSize = view.getUint32(pos + 20, true);
      const uncompressedSize = view.getUint32(pos + 24, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      if (flags & 1) throw new Error("\u4E0D\u652F\u6301\u52A0\u5BC6\u7684 zip \u6761\u76EE");
      if (flags & 8) throw new Error("\u4E0D\u652F\u6301\u5E26 data descriptor \u7684\u6D41\u5F0F zip \u6761\u76EE");
      const nameEnd = pos + 46 + nameLen;
      if (nameEnd > bytes.length) throw new Error("zip central directory \u8BB0\u5F55\u8D8A\u754C");
      const name = decoder2.decode(bytes.subarray(pos + 46, nameEnd));
      cdEntries.set(name, { method, compressedSize, uncompressedSize });
      parsed += 1;
      pos = nameEnd + extraLen + commentLen;
    }
    if (parsed !== cd.totalRecords) throw new Error("zip central directory \u8BB0\u5F55\u6570\u4E0D\u4E00\u81F4");
    for (const [name, local] of localEntries) {
      const cdEntry = cdEntries.get(name);
      if (!cdEntry) throw new Error(`zip central directory \u7F3A\u5C11\u6761\u76EE\uFF1A${name}`);
      if (cdEntry.method !== local.method || cdEntry.compressedSize !== local.compressedSize || cdEntry.uncompressedSize !== local.uncompressedSize) {
        throw new Error(`zip central directory \u4E0E local header \u4E0D\u4E00\u81F4\uFF1A${name}`);
      }
    }
  }
  async function unzip(buf, {
    maxTotalBytes = ZIP_MAX_TOTAL_UNCOMPRESSED_BYTES,
    maxEntryBytes = ZIP_MAX_ENTRY_UNCOMPRESSED_BYTES
  } = {}) {
    const bytes = new Uint8Array(buf);
    const view = new DataView(buf);
    const files = /* @__PURE__ */ new Map();
    const localEntries = /* @__PURE__ */ new Map();
    let pos = 0;
    let totalUncompressed = 0;
    const decoder2 = new TextDecoder();
    while (pos + 30 <= bytes.length) {
      if (view.getUint32(pos, true) !== 67324752) break;
      const flags = view.getUint16(pos + 6, true);
      const method = view.getUint16(pos + 8, true);
      const crcExpected = view.getUint32(pos + 14, true);
      const compressedSize = view.getUint32(pos + 18, true);
      const uncompressedSize = view.getUint32(pos + 22, true);
      const nameLen = view.getUint16(pos + 26, true);
      const extraLen = view.getUint16(pos + 28, true);
      const name = decoder2.decode(bytes.subarray(pos + 30, pos + 30 + nameLen));
      const dataStart = pos + 30 + nameLen + extraLen;
      if (flags & 1) throw new Error("\u4E0D\u652F\u6301\u52A0\u5BC6\u7684 zip \u6761\u76EE");
      if (flags & 8) throw new Error("\u4E0D\u652F\u6301\u5E26 data descriptor \u7684\u6D41\u5F0F zip \u6761\u76EE");
      if (dataStart + compressedSize > bytes.length) {
        throw new Error("zip local header \u58F0\u660E\u5C3A\u5BF8\u8D85\u51FA\u6587\u4EF6\u8303\u56F4");
      }
      if (isDangerousPath(name)) {
        throw new Error(`zip \u6761\u76EE\u8DEF\u5F84\u4E0D\u5408\u6CD5\uFF1A${name}`);
      }
      if (method !== 0 && method !== 8) {
        throw new Error(`\u4E0D\u652F\u6301\u7684 zip \u538B\u7F29\u65B9\u5F0F\uFF08method ${method}\uFF09`);
      }
      if (method === 0 && compressedSize !== uncompressedSize) {
        throw new Error(`zip store \u65B9\u5F0F\u5927\u5C0F\u4E0D\u4E00\u81F4\uFF1A${name}`);
      }
      const remainingTotal = maxTotalBytes - totalUncompressed;
      const maxOutput = Math.min(maxEntryBytes, remainingTotal);
      if (uncompressedSize > maxEntryBytes) {
        throw new Error("zip \u5355\u6587\u4EF6\u89E3\u538B\u540E\u5927\u5C0F\u8D85\u51FA\u5B89\u5168\u9650\u5236");
      }
      if (uncompressedSize > remainingTotal) {
        throw new Error("zip \u603B\u89E3\u538B\u5927\u5C0F\u8D85\u51FA\u5B89\u5168\u9650\u5236");
      }
      const data = bytes.subarray(dataStart, dataStart + compressedSize);
      let output;
      if (method === 0) {
        output = data.slice();
      } else {
        output = await inflateRaw(data, maxOutput);
        if (output.length !== uncompressedSize) {
          throw new Error(`zip \u89E3\u538B\u957F\u5EA6\u4E0E header \u58F0\u660E\u4E0D\u4E00\u81F4\uFF1A${name}`);
        }
      }
      if (crc32(output) !== crcExpected >>> 0) {
        throw new Error(`zip \u6761\u76EE CRC32 \u6821\u9A8C\u5931\u8D25\uFF1A${name}`);
      }
      totalUncompressed += output.length;
      if (name && !name.endsWith("/")) {
        files.set(name, output);
        localEntries.set(name, { method, compressedSize, uncompressedSize });
      }
      pos = dataStart + compressedSize;
    }
    validateCentralDirectory(bytes, view, localEntries);
    if (files.size === 0) throw new Error("zip \u91CC\u6CA1\u6709\u53EF\u8BFB\u6587\u4EF6");
    return files;
  }
  function toDataUrl(bytes, mime) {
    let binary = "";
    const CHUNK = 32768;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return `data:${mime};base64,${btoa(binary)}`;
  }
  function imageMime(bytes) {
    const data = Uint8Array.from(bytes);
    const text = (offset, length) => String.fromCharCode(...data.subarray(offset, offset + length));
    if (data.length >= 12 && text(0, 4) === "RIFF" && text(8, 4) === "WEBP") return "image/webp";
    if (data.length >= 8 && data[0] === 137 && text(1, 3) === "PNG" && data[4] === 13 && data[5] === 10 && data[6] === 26 && data[7] === 10) {
      return "image/png";
    }
    throw new Error("\u5BA0\u7269\u56FE\u96C6\u5FC5\u987B\u662F WebP \u6216 PNG");
  }
  function petFetchOptions(options) {
    return {
      ...options,
      allowedHosts: options.allowedHosts || DEFAULT_ALLOWED_HOSTS,
      requireHttps: options.requireHttps !== false
    };
  }
  async function fetchPetData(plan, sourceUrl = "", options = {}, depth = 0) {
    if (depth > 2) throw new Error("\u5BA0\u7269\u9875\u9762\u89E3\u6790\u5C42\u7EA7\u8FC7\u6DF1");
    const fetchOptions = petFetchOptions(options);
    let petJsonText = null;
    let imageBytes = null;
    let source = "";
    let author = "";
    if (plan.kind === "page") {
      const pageUrl = assertSafeFetchUrl(plan.url, fetchOptions);
      const html = new TextDecoder().decode(await fetchBytes(pageUrl, PAGE_LIMIT, fetchOptions));
      return fetchPetData(parsePage(html, pageUrl), pageUrl, options, depth + 1);
    }
    if (plan.kind === "slug") {
      if (!ANCHORED_SLUG_RE.test(plan.slug)) throw new Error("\u5BA0\u7269 slug \u4E0D\u5408\u6CD5");
      const rawBase = assertSafeFetchUrl(plan.rawBase, fetchOptions).replace(/\/+$/, "");
      source = "awesome-codex-pet";
      author = plan.slug.split("--", 2)[1] || "";
      const base = `${rawBase}/pets/${plan.slug}`;
      petJsonText = new TextDecoder().decode(await fetchBytes(`${base}/pet.json`, 64 * 1024, fetchOptions));
      imageBytes = new Uint8Array(await fetchBytes(`${base}/spritesheet.webp`, 16 * 1024 * 1024, fetchOptions));
    } else if (plan.kind === "petdex") {
      const scriptUrl = assertSafeFetchUrl(plan.url, fetchOptions);
      source = "petdex.dev";
      let scriptText;
      try {
        scriptText = new TextDecoder().decode(await fetchBytes(scriptUrl, PAGE_LIMIT, fetchOptions));
      } catch (error) {
        if (error instanceof TypeError && typeof window !== "undefined" && typeof window.document !== "undefined") {
          const corsError = new Error("\u8BE5\u753B\u5ECA\u4E0D\u5141\u8BB8\u9875\u9762\u76F4\u8FDE\uFF0C\u9700\u7528\u7EC8\u7AEF\u5DE5\u5177\u5B89\u88C5");
          corsError.code = "CORS_BLOCKED";
          throw corsError;
        }
        throw error;
      }
      const { petJsonUrl, spriteUrl } = parsePetdexScript(scriptText);
      petJsonText = new TextDecoder().decode(await fetchBytes(petJsonUrl, 64 * 1024, fetchOptions));
      imageBytes = new Uint8Array(await fetchBytes(spriteUrl, 16 * 1024 * 1024, fetchOptions));
    } else if (plan.kind === "pair") {
      const petJsonUrl = assertSafeFetchUrl(plan.petJsonUrl, fetchOptions);
      const spriteUrl = assertSafeFetchUrl(plan.spriteUrl, fetchOptions);
      source = new URL(petJsonUrl).hostname;
      petJsonText = new TextDecoder().decode(await fetchBytes(petJsonUrl, 64 * 1024, fetchOptions));
      imageBytes = new Uint8Array(await fetchBytes(spriteUrl, 16 * 1024 * 1024, fetchOptions));
    } else if (plan.kind === "zip") {
      const zipUrl = assertSafeFetchUrl(plan.url, fetchOptions);
      source = new URL(zipUrl).hostname;
      const files = await unzip(await fetchBytes(zipUrl, 16 * 1024 * 1024, fetchOptions));
      const jsonName = [...files.keys()].find((n) => basename(n) === "pet.json");
      const imageName = [...files.keys()].find((n) => basename(n) === "spritesheet.webp") || [...files.keys()].find((n) => basename(n) === "spritesheet.png");
      if (!jsonName || !imageName) throw new Error("zip \u91CC\u7F3A\u5C11 pet.json \u6216 spritesheet.webp/png");
      petJsonText = new TextDecoder().decode(files.get(jsonName));
      imageBytes = files.get(imageName);
    } else {
      throw new Error("\u672A\u77E5\u7684\u5BA0\u7269\u4E0B\u8F7D\u8BA1\u5212");
    }
    let petJson = {};
    try {
      petJson = JSON.parse(petJsonText);
    } catch {
      throw new Error("pet.json \u89E3\u6790\u5931\u8D25");
    }
    return {
      imageBytes,
      mime: imageMime(imageBytes),
      info: {
        id: petJson.id || petJson.pet_id || "",
        name: petJson.displayName || petJson.display_name || petJson.id || petJson.pet_id || "\u672A\u547D\u540D",
        author,
        source,
        sourceUrl: sourceUrl || plan.url || source
      }
    };
  }
  async function fetchPet(plan, options = {}) {
    const { imageBytes, mime, info } = await fetchPetData(plan, "", options);
    if (typeof Image !== "undefined" && typeof URL.createObjectURL === "function") {
      const blobUrl = URL.createObjectURL(new Blob([imageBytes], { type: mime }));
      try {
        const im = await new Promise((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = () => reject(new Error("\u5BA0\u7269\u56FE\u96C6\u4E0D\u662F\u6709\u6548\u56FE\u7247"));
          i.src = blobUrl;
        });
        if (im.width !== CELL_W3 * COLS3 || im.height % CELL_H3 !== 0 || im.height < CELL_H3 * MIN_ROWS) {
          throw new Error(`\u56FE\u96C6\u5C3A\u5BF8 ${im.width}x${im.height} \u4E0D\u7B26\u5408 Codex \u5951\u7EA6\uFF08${CELL_W3 * COLS3}x${CELL_H3 * MIN_ROWS} \u8D77\uFF09`);
        }
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
    }
    return { dataUrl: toDataUrl(imageBytes, mime), info };
  }

  // src/pet/store.js
  var DB_NAME = "kimi-code-monitor-pets";
  var STORE = "pets";
  var LEGACY_DB_NAME = "kimi-code-monitor";
  var LEGACY_DATA_KEY = "kimi-statusbar.petData";
  var LEGACY_INFO_KEY = "kimi-statusbar.petInfo";
  var ACTIVE_ID_KEY = "kimi-statusbar.petActiveId";
  var READY_KEY = "kimi-statusbar.petStoreReady";
  var dbPromise = null;
  function attachMainDbLifecycle(db, promise, isSettled) {
    db.onversionchange = () => {
      db.close();
    };
    const origClose = db.close.bind(db);
    db.close = () => {
      if (isSettled() && dbPromise === promise) dbPromise = null;
      origClose();
    };
  }
  function openDb() {
    if (dbPromise) return dbPromise;
    let settled = false;
    const promise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (db.objectStoreNames.contains(STORE)) {
          attachMainDbLifecycle(db, promise, () => settled);
          settled = true;
          resolve(db);
          return;
        }
        db.close();
        const req2 = indexedDB.open(DB_NAME, db.version + 1);
        let done2 = false;
        const timer2 = setTimeout(() => {
          settle2(() => reject(new Error("IndexedDB \u8865\u5EFA pets store \u8D85\u65F6\u6216\u88AB\u963B\u585E")));
        }, 2e3);
        const settle2 = (fn) => {
          if (done2) return false;
          done2 = true;
          clearTimeout(timer2);
          fn();
          return true;
        };
        req2.onupgradeneeded = () => {
          if (!req2.result.objectStoreNames.contains(STORE)) {
            req2.result.createObjectStore(STORE, { keyPath: "id" });
          }
        };
        req2.onsuccess = () => {
          const nextDb = req2.result;
          if (done2) {
            nextDb.close();
            return;
          }
          attachMainDbLifecycle(nextDb, promise, () => settled);
          settled = true;
          settle2(() => resolve(nextDb));
        };
        req2.onerror = () => {
          settle2(() => reject(req2.error || new Error("IndexedDB \u5347\u7EA7\u5931\u8D25")));
        };
        req2.onblocked = () => {
          settle2(() => reject(new Error("IndexedDB \u8865\u5EFA pets store \u88AB\u963B\u585E")));
        };
      };
      req.onerror = () => {
        settled = true;
        reject(req.error || new Error("IndexedDB \u6253\u5F00\u5931\u8D25"));
      };
    });
    dbPromise = promise;
    promise.catch(() => {
      if (dbPromise === promise) dbPromise = null;
    });
    return promise;
  }
  function asRequest(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDB \u8BF7\u6C42\u5931\u8D25"));
    });
  }
  function projectMeta({ id, name, author, source, addedAt } = {}) {
    return { id, name, author, source, addedAt };
  }
  async function list() {
    const db = await openDb();
    const objectStore = db.transaction(STORE, "readonly").objectStore(STORE);
    const records = [];
    if (typeof objectStore.openCursor === "function") {
      await new Promise((resolve, reject) => {
        const req = objectStore.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve();
            return;
          }
          records.push(projectMeta(cursor.value));
          cursor.continue();
        };
        req.onerror = () => reject(req.error || new Error("IndexedDB \u8BF7\u6C42\u5931\u8D25"));
      });
    } else {
      const all = await asRequest(objectStore.getAll());
      for (const record of all || []) records.push(projectMeta(record));
    }
    return records.sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  }
  async function listAll() {
    const db = await openDb();
    return asRequest(db.transaction(STORE, "readonly").objectStore(STORE).getAll());
  }
  async function get(id) {
    const db = await openDb();
    return asRequest(db.transaction(STORE, "readonly").objectStore(STORE).get(id));
  }
  async function add({ name, author, source, dataUrl }) {
    if (!dataUrl || typeof dataUrl !== "string") throw new Error("\u7D20\u6750\u4E3A\u7A7A");
    const record = {
      id: `pet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      name: name || "\u672A\u547D\u540D",
      author: author || "",
      source: source || "",
      dataUrl,
      addedAt: Date.now()
    };
    const db = await openDb();
    await asRequest(db.transaction(STORE, "readwrite").objectStore(STORE).put(record));
    return record.id;
  }
  async function remove(id) {
    const db = await openDb();
    await asRequest(db.transaction(STORE, "readwrite").objectStore(STORE).delete(id));
  }
  async function ensureMigrated() {
    let stored;
    try {
      stored = await chrome.storage.local.get([READY_KEY, LEGACY_DATA_KEY, LEGACY_INFO_KEY, ACTIVE_ID_KEY]);
    } catch (error) {
      return;
    }
    if (stored[READY_KEY]) return;
    const legacyData = stored[LEGACY_DATA_KEY];
    const legacyInfo = stored[LEGACY_INFO_KEY];
    if (typeof legacyData === "string" && legacyData) {
      try {
        const existing = await listAll();
        const duplicate = existing.find((record) => record?.dataUrl === legacyData);
        if (duplicate) {
          if (!stored[ACTIVE_ID_KEY]) {
            await chrome.storage.local.set({ [ACTIVE_ID_KEY]: duplicate.id }).catch(() => {
            });
          }
        } else {
          const id = await add({
            name: legacyInfo?.name,
            author: legacyInfo?.author,
            source: legacyInfo?.source,
            dataUrl: legacyData
          });
          if (!stored[ACTIVE_ID_KEY]) {
            await chrome.storage.local.set({ [ACTIVE_ID_KEY]: id }).catch(() => {
            });
          }
        }
      } catch (error) {
        console.warn("[Kimi Pet] \u65E7 storage \u5BA0\u7269\u8FC1\u79FB\u5931\u8D25", error);
        return;
      }
    }
    await rescueAndCleanSharedDb();
    await chrome.storage.local.remove([
      LEGACY_DATA_KEY,
      LEGACY_INFO_KEY,
      "kimi-statusbar.petLibraryMigrated",
      "kimi-statusbar.petLibraryMigratedV2"
    ]).catch(() => {
    });
    await chrome.storage.local.set({ [READY_KEY]: true }).catch(() => {
    });
  }
  async function rescueAndCleanSharedDb() {
    let dbs = [];
    try {
      dbs = await indexedDB.databases();
    } catch (error) {
      return;
    }
    const legacyInfo = dbs.find((d) => d.name === LEGACY_DB_NAME);
    if (!legacyInfo) return;
    const legacyDb = await new Promise((resolve, reject) => {
      const req = indexedDB.open(LEGACY_DB_NAME);
      req.onsuccess = () => {
        req.result.onversionchange = () => {
          req.result.close();
        };
        resolve(req.result);
      };
      req.onerror = () => reject(req.error);
    }).catch(() => null);
    if (!legacyDb) return;
    try {
      if (!legacyDb.objectStoreNames.contains(STORE)) {
        legacyDb.close();
        return;
      }
      const records = await asRequest(
        legacyDb.transaction(STORE, "readonly").objectStore(STORE).getAll()
      );
      const mine = await listAll();
      const mineIds = new Set(mine.map((p) => p.id));
      const mineDataUrls = new Set(mine.map((p) => p.dataUrl).filter(Boolean));
      if (Array.isArray(records) && records.length) {
        const db = await openDb();
        for (const record of records) {
          if (record?.id && record?.dataUrl && !mineIds.has(record.id) && !mineDataUrls.has(record.dataUrl)) {
            await asRequest(db.transaction(STORE, "readwrite").objectStore(STORE).put(record));
            mineIds.add(record.id);
            mineDataUrls.add(record.dataUrl);
          }
        }
      }
      const nextVersion = legacyDb.version + 1;
      legacyDb.close();
      await new Promise((resolve) => {
        let done = false;
        const timer = setTimeout(() => settle(), 2e3);
        const settle = () => {
          if (done) return false;
          done = true;
          clearTimeout(timer);
          resolve();
          return true;
        };
        const req = indexedDB.open(LEGACY_DB_NAME, nextVersion);
        req.onupgradeneeded = () => {
          if (req.result.objectStoreNames.contains(STORE)) {
            req.result.deleteObjectStore(STORE);
          }
        };
        req.onsuccess = () => {
          if (done) {
            req.result.close();
            return;
          }
          req.result.close();
          settle();
        };
        req.onerror = () => {
          settle();
        };
        req.onblocked = () => {
          settle();
        };
      });
    } catch (error) {
      legacyDb.close();
      console.warn("[Kimi Pet] \u65E7\u5171\u4EAB\u5E93\u6E05\u7406\u5931\u8D25", error);
    }
  }

  // src/panel-app/pets.js
  init_pet_panel();
  init_bridge();
  init_i18n();
  var PANEL_PET_STORAGE_KEY2 = "kimi-statusbar.roamPet";
  var PET_SCALE_STORAGE_KEY2 = "kimi-statusbar.petScale";
  var ACTIVE_ID_KEY2 = ACTIVE_ID_KEY;
  var PET_CONSUMED_KEY = "kcm.petInstallConsumedAt";
  var PET_SCALE_DEFAULT = 100;
  var PET_SCALE_STEP = 10;
  function clampPetScale(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(150, Math.max(50, Math.round(n))) : PET_SCALE_DEFAULT;
  }
  async function fetchActivePetAsset() {
    try {
      await ensureMigrated();
      const stored = await chrome.storage.local.get(ACTIVE_ID_KEY2);
      const id = stored[ACTIVE_ID_KEY2] || "";
      if (!id) return "";
      const record = await get(id);
      return typeof record?.dataUrl === "string" ? record.dataUrl : "";
    } catch (error) {
      return "";
    }
  }
  async function writeConfig(key, value) {
    await Promise.resolve(chrome.storage.local.set({ [key]: value })).catch(() => {
    });
    handlePetStorageChanged({ [key]: { newValue: value } });
  }
  function handleNativeStorage(event2) {
    const key = event2?.key;
    if (key !== PANEL_PET_STORAGE_KEY2 && key !== ACTIVE_ID_KEY2 && key !== PET_SCALE_STORAGE_KEY2) return;
    let newValue;
    try {
      newValue = event2.newValue == null ? void 0 : JSON.parse(event2.newValue);
    } catch (error) {
      return;
    }
    handlePetStorageChanged({ [key]: { newValue } });
    renderPetsView();
  }
  var viewEl2 = null;
  var listEl2 = null;
  var toggleEl = null;
  var statusEl = null;
  var scaleValueEl = null;
  var addRowEl = null;
  var addInputEl = null;
  var addBtnEl = null;
  var installing = false;
  var currentScale = PET_SCALE_DEFAULT;
  function ensureView2() {
    if (viewEl2 && viewEl2.isConnected) return viewEl2;
    const widget = document.getElementById("ksb-widget");
    if (!widget) return null;
    viewEl2 = document.createElement("div");
    viewEl2.className = "ksb-accounts ksb-pets";
    viewEl2.id = "ksb-pets";
    viewEl2.hidden = true;
    viewEl2.innerHTML = `
    <div class="ksb-accounts-head">
      <span class="ksb-accounts-title">${t("\u9762\u677F\u5BA0\u7269")}</span>
      <span class="ksb-accounts-close" role="button" title="${t("\u6536\u8D77")}">\xD7</span>
    </div>
    <label class="ksb-pets-toggle-row">
      <span>${t("\u4F7F\u7528\u5BA0\u7269\u5F62\u8C61")}</span>
      <input type="checkbox" class="ksb-pets-toggle">
    </label>
    <div class="ksb-accounts-list ksb-pets-list"></div>
    <div class="ksb-pets-add-row" hidden>
      <input type="text" class="ksb-account-label-input ksb-pets-input" placeholder="${t("\u7C98\u8D34\u5B89\u88C5\u547D\u4EE4\u6216\u5BA0\u7269 slug")}">
      <span class="ksb-menu-opt ksb-on" data-act="install">${t("\u5B89\u88C5")}</span>
    </div>
    <div class="ksb-accounts-flow-status ksb-pets-status" hidden></div>
    <span class="ksb-menu-opt ksb-accounts-add" data-act="add">\uFF0B ${t("\u6DFB\u52A0\u5BA0\u7269")}</span>
    <div class="ksb-pets-links">${t("\u63A8\u8350\u753B\u5ECA\uFF1A")}<span class="ksb-menu-opt" data-act="gallery-codexpet">codexpet.top</span> \xB7 <span class="ksb-menu-opt" data-act="gallery-petdex">petdex.dev</span></div>
    <div class="ksb-pets-scale-row">
      <span>${t("\u5927\u5C0F")}</span>
      <span class="ksb-menu-opt" data-act="scale-reset">${t("\u91CD\u7F6E")}</span>
      <span class="ksb-menu-opt" data-act="scale-down">\u2212</span>
      <span class="ksb-menu-opt" data-act="scale-up">\uFF0B</span>
      <span class="ksb-pets-scale-value"></span>
    </div>`;
    listEl2 = viewEl2.querySelector(".ksb-pets-list");
    toggleEl = viewEl2.querySelector(".ksb-pets-toggle");
    statusEl = viewEl2.querySelector(".ksb-pets-status");
    scaleValueEl = viewEl2.querySelector(".ksb-pets-scale-value");
    addRowEl = viewEl2.querySelector(".ksb-pets-add-row");
    addInputEl = viewEl2.querySelector(".ksb-pets-input");
    addBtnEl = viewEl2.querySelector(".ksb-accounts-add");
    viewEl2.addEventListener("pointerdown", (event2) => event2.stopPropagation());
    viewEl2.addEventListener("click", (event2) => {
      event2.stopPropagation();
      handleViewClick2(event2);
    });
    toggleEl.addEventListener("change", () => {
      writeConfig(PANEL_PET_STORAGE_KEY2, toggleEl.checked);
    });
    widget.appendChild(viewEl2);
    return viewEl2;
  }
  function openPetsManager() {
    if (!ensureView2()) return;
    viewEl2.hidden = false;
    renderPetsView();
  }
  function setStatus(text, isError = false) {
    if (!statusEl) return;
    statusEl.textContent = text || "";
    statusEl.classList.toggle("ksb-pets-err", isError);
    statusEl.hidden = !text;
  }
  function handleViewClick2(event2) {
    if (event2.target.closest(".ksb-accounts-close")) {
      viewEl2.hidden = true;
      return;
    }
    const actEl = event2.target.closest("[data-act]");
    if (!actEl) return;
    const act = actEl.dataset.act;
    const id = actEl.dataset.id || "";
    if (act === "add") {
      addRowEl.hidden = false;
      addBtnEl.hidden = true;
      addInputEl.focus();
    }
    if (act === "install") installFromInput();
    if (act === "switch") {
      writeConfig(ACTIVE_ID_KEY2, id).then(renderPetsView);
    }
    if (act === "remove") removePet(id);
    if (act === "scale-reset") setScale(PET_SCALE_DEFAULT);
    if (act === "scale-up") setScale(currentScale + PET_SCALE_STEP);
    if (act === "scale-down") setScale(currentScale - PET_SCALE_STEP);
    if (act === "gallery-codexpet") window.open("https://codexpet.top/zh", "_blank");
    if (act === "gallery-petdex") window.open("https://petdex.dev", "_blank");
  }
  function setScale(value) {
    currentScale = clampPetScale(value);
    scaleValueEl.textContent = `${currentScale}%`;
    writeConfig(PET_SCALE_STORAGE_KEY2, currentScale);
  }
  async function installFromInput() {
    if (installing) return;
    installing = true;
    setStatus(t("\u4E0B\u8F7D\u4E2D\u2026"));
    try {
      const plan = parseInput(addInputEl.value);
      const { dataUrl, info } = await fetchPet(plan);
      const id = await add({
        name: info.name,
        author: info.author,
        source: info.source,
        dataUrl
      });
      await writeConfig(ACTIVE_ID_KEY2, id);
      setStatus(t("\u5B89\u88C5\u6210\u529F\uFF0C\u5DF2\u5207\u6362\u4E3A\u65B0\u5BA0\u7269"));
      addInputEl.value = "";
      addRowEl.hidden = true;
      addBtnEl.hidden = false;
    } catch (error) {
      if (error?.code === "CORS_BLOCKED") {
        setStatus("", false);
        showCliFallback(addInputEl.value.trim());
        return;
      }
      setStatus(t("\u5B89\u88C5\u5931\u8D25\uFF1A{msg}", { msg: error?.message || error }), true);
    } finally {
      installing = false;
    }
    renderPetsView();
  }
  function showCliFallback(command) {
    let box = viewEl2.querySelector(".ksb-pets-cli");
    if (!box) {
      box = document.createElement("div");
      box.className = "ksb-pets-cli";
      viewEl2.insertBefore(box, viewEl2.querySelector(".ksb-pets-links"));
    }
    const cmd = `bash ~/.kimi-code/kcm/pet-install.sh '${command.replace(/'/g, `'\\''`)}'`;
    box.innerHTML = "";
    const tip = document.createElement("div");
    tip.className = "ksb-accounts-guide";
    tip.textContent = t("\u8BE5\u753B\u5ECA\u4E0D\u5141\u8BB8\u9875\u9762\u76F4\u8FDE\uFF0C\u8BF7\u5728\u7EC8\u7AEF\u8FD0\u884C\uFF1A");
    const row = document.createElement("div");
    row.className = "ksb-accounts-cmd-row";
    const code = document.createElement("code");
    code.className = "ksb-accounts-cmd";
    code.textContent = cmd;
    code.title = cmd;
    const copyBtn = document.createElement("span");
    copyBtn.className = "ksb-menu-opt";
    copyBtn.textContent = t("\u590D\u5236");
    copyBtn.addEventListener("click", () => {
      navigator.clipboard?.writeText(cmd).catch(() => {
      });
      copyBtn.textContent = t("\u5DF2\u590D\u5236");
      setTimeout(() => {
        if (copyBtn.isConnected) copyBtn.textContent = t("\u590D\u5236");
      }, 1500);
    });
    const refresh = document.createElement("span");
    refresh.className = "ksb-menu-opt ksb-on";
    refresh.textContent = t("\u6211\u5DF2\u5B89\u88C5\uFF0C\u5237\u65B0");
    refresh.addEventListener("click", () => globalThis.__kcmRefreshSnapshots?.());
    row.append(code, copyBtn, refresh);
    box.append(tip, row);
  }
  var pendingImportChain = Promise.resolve();
  var memoryConsumedInstalledAt = 0;
  var memoryImportedLegacyDataUrl = "";
  function importPendingPet(pet) {
    const task = pendingImportChain.then(() => importPendingPetNow(pet));
    pendingImportChain = task.catch(() => {
    });
    return task;
  }
  function readConsumedCursor() {
    try {
      return Number(window.localStorage.getItem(PET_CONSUMED_KEY)) || 0;
    } catch {
      return 0;
    }
  }
  function writeConsumedCursor(value) {
    try {
      window.localStorage.setItem(PET_CONSUMED_KEY, String(value));
    } catch {
    }
  }
  async function importPendingPetNow(pet) {
    try {
      if (!pet || typeof pet.dataUrl !== "string" || !pet.dataUrl) return;
      const installedAt = Number(pet.installedAt) || 0;
      if (installedAt && installedAt <= Math.max(readConsumedCursor(), memoryConsumedInstalledAt)) return;
      if (!installedAt && pet.dataUrl === memoryImportedLegacyDataUrl) return;
      const id = await add({
        name: pet.name || "\u672A\u547D\u540D",
        author: pet.author || "",
        source: pet.source || "",
        dataUrl: pet.dataUrl
      });
      if (installedAt) {
        memoryConsumedInstalledAt = Math.max(memoryConsumedInstalledAt, installedAt);
        writeConsumedCursor(installedAt);
      } else {
        memoryImportedLegacyDataUrl = pet.dataUrl;
        const now = Date.now();
        memoryConsumedInstalledAt = Math.max(memoryConsumedInstalledAt, now);
        writeConsumedCursor(now);
      }
      await writeConfig(ACTIVE_ID_KEY2, id);
      if (viewEl2 && !viewEl2.hidden) {
        setStatus(t("\u5B89\u88C5\u6210\u529F\uFF0C\u5DF2\u5207\u6362\u4E3A\u65B0\u5BA0\u7269"));
        renderPetsView();
      }
    } catch (error) {
      console.warn("[Kimi Status] \u7EC8\u7AEF\u5B89\u88C5\u4EA7\u7269\u5165\u5E93\u5931\u8D25", error);
    }
  }
  async function removePet(id) {
    try {
      await remove(id);
      const stored = await chrome.storage.local.get(ACTIVE_ID_KEY2).catch(() => ({}));
      if ((stored[ACTIVE_ID_KEY2] || "") === id) {
        const rest = await list().catch(() => []);
        await writeConfig(ACTIVE_ID_KEY2, rest[0]?.id || "");
      }
    } catch (error) {
      setStatus(t("\u79FB\u9664\u5931\u8D25\uFF1A{msg}", { msg: error?.message || error }), true);
    }
    renderPetsView();
  }
  async function renderLibrary() {
    if (!listEl2) return;
    const [pets, stored] = await Promise.all([
      list().catch(() => []),
      chrome.storage.local.get(ACTIVE_ID_KEY2).catch(() => ({}))
    ]);
    const activeId = stored[ACTIVE_ID_KEY2] || "";
    listEl2.replaceChildren();
    if (!pets.length) {
      const empty = document.createElement("div");
      empty.className = "ksb-pets-empty";
      empty.textContent = t("\u5C1A\u672A\u5B89\u88C5\u5BA0\u7269");
      listEl2.append(empty);
      return;
    }
    for (const pet of pets) {
      const row = document.createElement("div");
      row.className = "ksb-account-row";
      row.dataset.id = pet.id;
      const name = document.createElement("span");
      name.className = "ksb-account-label";
      name.textContent = pet.author ? `${pet.name} by ${pet.author}` : pet.name;
      name.title = name.textContent;
      row.append(name);
      if (pet.id === activeId) {
        const badge = document.createElement("span");
        badge.className = "ksb-account-state ksb-pets-current";
        badge.textContent = t("\u5F53\u524D");
        row.append(badge);
      } else {
        const switchBtn = document.createElement("span");
        switchBtn.className = "ksb-menu-opt";
        switchBtn.dataset.act = "switch";
        switchBtn.dataset.id = pet.id;
        switchBtn.textContent = t("\u5207\u6362");
        row.append(switchBtn);
      }
      const removeBtn = document.createElement("span");
      removeBtn.className = "ksb-menu-opt";
      removeBtn.dataset.act = "remove";
      removeBtn.dataset.id = pet.id;
      removeBtn.textContent = t("\u79FB\u9664");
      row.append(removeBtn);
      listEl2.append(row);
    }
  }
  async function renderPetsView() {
    if (!viewEl2 || viewEl2.hidden) return;
    try {
      const stored = await chrome.storage.local.get([PANEL_PET_STORAGE_KEY2, PET_SCALE_STORAGE_KEY2]);
      if (!viewEl2 || viewEl2.hidden) return;
      toggleEl.checked = stored[PANEL_PET_STORAGE_KEY2] !== false;
      currentScale = clampPetScale(stored[PET_SCALE_STORAGE_KEY2]);
      scaleValueEl.textContent = `${currentScale}%`;
    } catch (error) {
    }
    renderLibrary();
  }
  var petsDisposed = false;
  function disposePetsDomain() {
    petsDisposed = true;
    window.removeEventListener("storage", handleNativeStorage);
    try {
      setPetInstallHandler(null);
    } catch {
    }
    try {
      viewEl2?.remove?.();
    } catch {
    }
    viewEl2 = null;
  }
  function initPetsDomain() {
    if (petsDisposed) return;
    ensureView2();
    window.addEventListener("storage", handleNativeStorage);
    setPetInstallHandler((pet) => {
      importPendingPet(pet);
    });
  }

  // src/panel-app.js
  init_widget_structure();
  init_render();
  init_metrics();
  init_pet_panel();
  init_panel_state();
  init_cache_hint();
  init_i18n();

  // src/usage-center/entry.js
  init_contracts();
  init_messages();

  // src/usage-center/session-widgets.js
  init_contracts();
  init_format();

  // src/usage-center/handoff-draft.js
  var MAX_HANDOFF_CHARS = 6e3;
  var MAX_EXTRACT_BYTES = 15e5;
  var DEEP_HANDOFF_MAX_BYTES = 6e6;
  var FAIL_EXIT_RE = /(?:Command failed with exit code:\s*|Process exited with code\s+)([1-9]\d*)/;
  var CONSTRAINT_RE = /(不要|禁止|必须|只改|保留|别动|不能)/;
  var REMINDER_RE = /^\s*<system-reminder/;
  var ACK_RE = /^(?:确认|好的?|好嘞|行|可以|继续|按计划做|理解正确|没问题|可以了|收到|ok|okay|yes|y|嗯|对)[\s。!！~,，.]*$/i;
  var CORRECTION_RE = /(不对|错了|有问题|不要|没必要|没意义|不是这|不满意|不该)/;
  var SELF_CHECK_RE = /有没有问题|是否有问题|自查.{0,6}问题|排查一下问题/;
  var UNRESOLVED_REF_RE = /这个|那个|这条|那条|这项|该项|它|该方案|该做法|该参数/;
  var REF_DOC_RE = /(?:\/plans\/[^/]+\.md|\/docs\/[^/]+|\/AGENTS\.md|\/HANDOFF[^/]*\.md)$/i;
  var EXTRACT_HINT_RE = /"turn\.prompt"|"turn\.ended"|"context\.append_message"|"context\.apply_compaction"|"file_history\.tracked"|"content\.part"|"tool\.call"|"tool\.result"/;
  var HARD_RULE_RE = /公式|阈值|上限|默认|一律|按钮|%|0\s*模型|不自动|禁止|不要|必须|只改|保留|别动|不能|口径/;
  var HARD_RULE_SCORE_RE = /公式|阈值|上限|默认|一律|按钮|%|0\s*模型|不自动|禁止|不要|必须|只改|保留|别动|不能|口径/g;
  var PROCESS_LINE_RE = /precheck|flow_record\.py|decompose|grill-with-docs|ExitPlanMode|理解确认弹窗/;
  var PROCESS_GUARD_RE = /%|公式|阈值|按钮/;
  var EXEMPT_FAIL_PROGRAMS = /^(?:grep|rg|ls|cat|head|tail|find|sleep|echo|pbpaste|lsof|ps|test|curl)\b/;
  var PREVIEW_BROADCAST_RE = /接下来|下一步我|我先|我去|我来|准备|开始写|现在去/;
  var PREVIEW_DONE_RE = /通过|已完成|APPROVE|0 fail|失败 0/;
  var ERROR_TEXT_MATCH_RE = /(?:AssertionError|TypeError|ReferenceError|Error|Exception)[:\s]/;
  var ERROR_MESSAGE_LINE_RE = /(?:AssertionError|TypeError|ReferenceError|Error)(?::\s*[^\n]{3,})/;
  var TMP_PATH_RE = /^(?:\/tmp\/|\/private\/tmp\/)/;
  function redactSecrets(text) {
    return String(text ?? "").replace(/sk-[A-Za-z0-9_-]{10,}/g, "<REDACTED>").replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, "<REDACTED>").replace(/(?<![A-Za-z])(access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|api[_-]?key|token|secret|password)(["']?\s*[:=]\s*["']?)[^\s"',}]{8,}/gi, "$1$2<REDACTED>");
  }
  function finiteTime(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  function singleLine(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim();
  }
  function textOf(content) {
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      let out = "";
      for (const part of content) {
        if (part && typeof part === "object" && (part.type === "text" || part.type === void 0) && typeof part.text === "string") {
          out += (out ? "\n" : "") + part.text;
        }
      }
      return out;
    }
    return "";
  }
  function parseArgs(raw) {
    if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
    if (typeof raw === "string" && raw.length > 0 && raw.length < 2e5) {
      try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return {};
      }
    }
    return {};
  }
  function stripInjectionBlocks(raw) {
    const stripped = String(raw || "").replace(/<hook_result\b[\s\S]*?<\/hook_result>/gi, " ").replace(/<system-reminder\b[\s\S]*?<\/system-reminder>/gi, " ").replace(/<turn-context\b[\s\S]*?<\/turn-context>/gi, " ").replace(/<system\b[\s\S]*?<\/system>/gi, " ");
    return stripped.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith(">") && !line.startsWith("<turn-context") && !line.startsWith("</turn-context")).join(" ").replace(/\s+/g, " ").trim();
  }
  function quoteContextOf(content) {
    const stripped = textOf(content).replace(/<hook_result\b[\s\S]*?<\/hook_result>/gi, " ").replace(/<system-reminder\b[\s\S]*?<\/system-reminder>/gi, " ").replace(/<turn-context\b[\s\S]*?<\/turn-context>/gi, " ").replace(/<system\b[\s\S]*?<\/system>/gi, " ");
    const quoted = stripped.split("\n").map((line) => line.trim()).filter((line) => line.startsWith(">")).map((line) => line.replace(/^>\s?/, "").trim()).filter(Boolean).join(" ");
    return redactSecrets(singleLine(quoted)).slice(0, 120);
  }
  function userTextOf(content) {
    if (typeof content === "string") return stripInjectionBlocks(content);
    if (Array.isArray(content)) {
      const parts = [];
      for (const part of content) {
        if (part && typeof part === "object" && (part.type === "text" || part.type === void 0) && typeof part.text === "string") {
          const clean = stripInjectionBlocks(part.text);
          if (clean) parts.push(clean);
        }
      }
      return parts.join(" ").replace(/\s+/g, " ").trim();
    }
    return "";
  }
  function isPureAck(text) {
    return ACK_RE.test(String(text || "").trim());
  }
  function isSubstantive(text) {
    const s = String(text || "").trim();
    return s.length >= 2 && !isPureAck(s);
  }
  function lastMatchNumber(text, re) {
    let m;
    let last = null;
    while ((m = re.exec(text)) !== null) last = Number(m[1]);
    return last;
  }
  function passFailCounts(outText) {
    let passCount = lastMatchNumber(outText, /\bpass\s+(\d+)/gi);
    let failCount = lastMatchNumber(outText, /\bfail\s+(\d+)/gi);
    if (passCount === null) passCount = lastMatchNumber(outText, /(\d+)\s+passed\b/gi);
    if (failCount === null) failCount = lastMatchNumber(outText, /(\d+)\s+failed\b/gi);
    return { passCount, failCount };
  }
  function errorSnippetOf(outText) {
    const lines = String(outText || "").split("\n").map((l) => l.trim().replace(/[\u0000-\u001f\u007f]/g, "")).filter(Boolean);
    let picked = "";
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (ERROR_MESSAGE_LINE_RE.test(lines[i])) {
        picked = lines[i];
        break;
      }
    }
    if (!picked) {
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i];
        if (/^(?:Command failed with exit code|Process exited with code|code:|exit code)/i.test(line)) continue;
        if (!line.includes(" ") && (line.includes("/") || /\.(?:js|mjs|cjs|ts|tsx|py|sh|json|md)$/i.test(line))) continue;
        picked = line;
        break;
      }
    }
    return redactSecrets(singleLine(picked)).slice(0, 160);
  }
  function firstProgramOf(rawCmd) {
    const s = singleLine(rawCmd).replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)+/, "").replace(/^(?:export\s+\S+\s+)+/, "");
    const m = /^([^\s;&|]+)/.exec(s);
    return m ? m[1] : "";
  }
  function familyKeysOf(rawCmd, isVerify) {
    const s = singleLine(rawCmd);
    if (isVerify) {
      const keys2 = /* @__PURE__ */ new Set();
      for (const segRaw of s.split(/&&|\|\||[;|]/)) {
        const seg = segRaw.trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)+/, "");
        if (!seg) continue;
        const noNpx = seg.replace(/^(?:\S*\/)?npx\s+/, "");
        if (/^(?:\S*\/)?npm\s+(?:run\s+)?test(?:\s|:|$)/.test(seg) || /^(?:\S*\/)?node\s+--test\b/.test(seg) || /^(?:vitest|jest|pytest|mocha)(?:\s|$)/.test(noNpx) || /^(?:python3?)\s+-m\s+(?:pytest|unittest)\b/.test(seg) || /^(?:go|cargo|mvn)\s+test\b/.test(seg)) keys2.add("test-suite");
        if (/^(?:\S*\/)?npm\s+run\s+(?:lint|typecheck|type-check)(?:\s|:|$)/.test(seg) || /^(?:\S*\/)?(?:eslint|tsc)(?:\s|$)/.test(noNpx)) keys2.add("lint-check");
        if (/npm\s+run\s+build(?:\s|:|$)/.test(seg)) keys2.add("npm-build");
      }
      if (keys2.size) return [...keys2];
      return [s.split(/\s+/).slice(0, 3).join(" ")];
    }
    const keys = /* @__PURE__ */ new Set();
    let m;
    const interpRe = /(?:^|(?:&&|\|\||[;&|])\s*|\s)(?:node|python3?|bash|sh)\s+([^\s;&|]+)/g;
    while ((m = interpRe.exec(s)) !== null) {
      const p = m[1];
      if (p && !p.startsWith("-")) keys.add(`script:${p}`);
    }
    const redirectRe = /(?:^|\s)>{1,2}\s*([^\s"'<>]+\.(?:js|mjs|cjs|ts|tsx|py|sh))/g;
    while ((m = redirectRe.exec(s)) !== null) keys.add(`script:${m[1]}`);
    if (keys.size === 0) keys.add(s.slice(0, 32));
    return [...keys];
  }
  function commandStatusText(entry) {
    if (!entry || !entry.completed) return "\u7ED3\u679C\u4E0D\u5728\u5F53\u524D\u8BFB\u53D6\u7A97\u53E3\u5185";
    const exitCode = Number.isInteger(entry.exitCode) ? entry.exitCode : null;
    const passCount = Number.isFinite(Number(entry.passCount)) && entry.passCount !== null && entry.passCount !== void 0 ? Number(entry.passCount) : null;
    const failCount = Number.isFinite(Number(entry.failCount)) && entry.failCount !== null && entry.failCount !== void 0 ? Number(entry.failCount) : null;
    if (entry.failed && exitCode !== null) return `\u5931\u8D25\uFF08exit ${exitCode}\uFF09`;
    if (entry.failed) {
      if (failCount !== null) return `\u5931\u8D25\uFF08fail ${failCount}${passCount !== null ? `\uFF0Cpass ${passCount}` : ""}\uFF09`;
      return "\u5931\u8D25\uFF08\u5DE5\u5177\u8FD4\u56DE\u9519\u8BEF\u6807\u8BB0\uFF09";
    }
    if (entry.isVerify && passCount !== null) return `\u901A\u8FC7\uFF08pass ${passCount} / fail ${failCount ?? 0}\uFF09`;
    if (entry.isVerify) return entry.exitCode === 0 ? "\u901A\u8FC7\uFF08\u9000\u51FA\u7801 0\uFF0C\u672A\u89C1\u5931\u8D25\u6807\u8BB0\uFF09" : "\u901A\u8FC7\uFF08\u5DE5\u5177\u8FD4\u56DE\u672A\u89C1\u5931\u8D25\u6807\u8BB0\uFF09";
    return "\u5B8C\u6210\uFF08\u672A\u89C1\u5931\u8D25\u6807\u8BB0\uFF09";
  }
  function hasFenceToggle(line) {
    return line.startsWith("```") || line.startsWith("~~~");
  }
  function appendSectionText(prev, next) {
    const a = String(prev || "").trim();
    const b = String(next || "").trim();
    if (!a) return b;
    if (!b) return a;
    return `${a}
${b}`;
  }
  function parseCompactionSections(summary) {
    const lines = String(summary ?? "").split("\n");
    const headings = [];
    let inFence = false;
    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (hasFenceToggle(trimmed)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = /^(#{2,4})\s+(.+)$/.exec(raw);
      if (m) headings.push({ index: i, level: m[1].length, title: m[2].trim() });
    }
    const out = { goal: "", done: "", next: "", todo: [] };
    for (let h = 0; h < headings.length; h += 1) {
      const cur = headings[h];
      let end = lines.length;
      for (let j = h + 1; j < headings.length; j += 1) {
        if (headings[j].level <= cur.level) {
          end = headings[j].index;
          break;
        }
      }
      const contentLines = lines.slice(cur.index + 1, end);
      const content = contentLines.join("\n").trim();
      const title = cur.title;
      if (/^TODO\b/i.test(title)) {
        let fence = false;
        for (const raw of contentLines) {
          const trimmed = raw.trim();
          if (hasFenceToggle(trimmed)) {
            fence = !fence;
            continue;
          }
          if (fence) continue;
          const m = /^\s*[-*]\s*\[ \]\s+(.+)$/.exec(raw);
          if (!m) continue;
          const item = singleLine(m[1]).slice(0, 120);
          if (item && out.todo.length < 10) out.todo.push(item);
        }
        continue;
      }
      if (!/未完成/.test(title) && /已完成与已验证|已完成|已验证|Completed|Verified/i.test(title)) {
        out.done = appendSectionText(out.done, content);
        continue;
      }
      if (/当前主任务|最高约束|主任务与|Current Task/i.test(title)) {
        out.goal = appendSectionText(out.goal, content);
        continue;
      }
      if (/后续精确步骤|后续步骤|后续|下一步|Next Steps/i.test(title)) {
        out.next = appendSectionText(out.next, content);
        continue;
      }
    }
    return out;
  }
  function clipAtSentence(text, maxLen) {
    const s = singleLine(text);
    if (s.length <= maxLen) return s;
    const cut = s.slice(0, maxLen);
    const idx = Math.max(cut.lastIndexOf("\u3002"), cut.lastIndexOf("\uFF1B"), cut.lastIndexOf(";"));
    return idx > 20 ? cut.slice(0, idx + 1) : cut.trimEnd();
  }
  function clipCleanText(text, maxLen) {
    const s = singleLine(text);
    if (!s || s.length <= maxLen) return s;
    const cut = s.slice(0, Math.max(20, maxLen - 1));
    const minPos = Math.floor(maxLen * 0.5);
    let cutAt = -1;
    const lastSentence = Math.max(cut.lastIndexOf("\u3002"), cut.lastIndexOf("\uFF1B"), cut.lastIndexOf(";"));
    if (lastSentence >= minPos) {
      cutAt = lastSentence + 1;
    } else {
      for (const ch of ["\uFF0C", ",", "\u3001"]) {
        const i = cut.lastIndexOf(ch);
        if (i > cutAt) cutAt = i;
      }
      if (cutAt < minPos) {
        const sp = cut.lastIndexOf(" ");
        cutAt = sp >= minPos ? sp : maxLen - 1;
      }
    }
    return cut.slice(0, cutAt).replace(/[：:、，,\s]+$/g, "") + "\u2026";
  }
  function isProcessAccounting(text) {
    return PROCESS_LINE_RE.test(text) && !PROCESS_GUARD_RE.test(text);
  }
  function hardRuleScore(text) {
    const matches = String(text || "").match(HARD_RULE_SCORE_RE) || [];
    return new Set(matches.map((x) => x.replace(/\s+/g, ""))).size;
  }
  function isDocPath(p) {
    return /\.md$/i.test(String(p || "")) || REF_DOC_RE.test(String(p || ""));
  }
  var RESULT_SIGNAL_FOR_NOTE_RE = /pass\s+\d+|fail\s+\d+|通过|已完成|APPROVE|一致|完成并|安装成功|失败（/;
  var PROGRESS_CHATTER_RE = /拿到.*(?:结构|根因)|正在|下一步|现在(?:按|用|去|把|开始)|先(?:跑|写|改|查|花|补)|开始(?:改|写|实现)|随后|重跑/;
  var LEDGER_BACKGROUND_RE = /^(?:刚查明|已查明|背景[:：]|上次.*?(?:实测|测试)|实测又照出|真实样例[:：])|根因就是任务/;
  var STRONG_RULE_RE = /不要|禁止|必须|不能|不得|严禁|只改|务必|保留|一律|口径/;
  function isPreviewBroadcast(text) {
    const s = String(text || "");
    if (PREVIEW_BROADCAST_RE.test(s) && !PREVIEW_DONE_RE.test(s)) return true;
    if (RESULT_SIGNAL_FOR_NOTE_RE.test(s)) return false;
    return PROGRESS_CHATTER_RE.test(s);
  }
  function extractTailHandoffFacts(text, scanRangeText = "") {
    const lines = String(text ?? "").split("\n");
    let skippedBadLines = 0;
    const editMap = /* @__PURE__ */ new Map();
    let editOrder = 0;
    const allCommands = [];
    const pendingCmds = /* @__PURE__ */ new Map();
    const userEntries = [];
    const seenUserIds = /* @__PURE__ */ new Set();
    const aqCalls = /* @__PURE__ */ new Map();
    const decisionEntries = [];
    let lastTodosRaw = null;
    let compactionSummary = "";
    let compactionSummaryRaw = "";
    let compactionAt = 0;
    let compactionEventAt = 0;
    let lastTurnEndAt = 0;
    let lastCodeEditAt = 0;
    let lastTodoAt = 0;
    let sawRealEndSinceLastUserPrompt = false;
    const partItems = [];
    const seenPartKeys = /* @__PURE__ */ new Set();
    const skillSeq = [];
    const evUsers = [];
    const evBashMap = /* @__PURE__ */ new Map();
    const evEdits = [];
    let lastEvPlanEnter = null;
    let evRealEndCount = 0;
    const pushUser = (rawContent, id, t2, rawLine = "") => {
      const clean = redactSecrets(userTextOf(rawContent)).trim();
      if (!clean || REMINDER_RE.test(clean) || clean.startsWith("<")) return false;
      if (id && seenUserIds.has(id)) return false;
      if (id) seenUserIds.add(id);
      userEntries.push({
        text: clean.slice(0, 400),
        fullText: clean.slice(0, 2e3),
        t: finiteTime(t2),
        quote: quoteContextOf(rawContent)
      });
      const timeVal = finiteTime(t2);
      const selfOk = id ? Boolean(rawLine && rawLine.includes(String(id))) : Boolean(rawLine && rawLine.includes(`"time":${timeVal}`));
      evUsers.push({ text: clean, promptId: id ? String(id) : "", time: timeVal, endCountAtPush: evRealEndCount, selfOk });
      if (evUsers.length > 30) evUsers.shift();
      return true;
    };
    const addEditPath = (rawPath, time, fromToolCall) => {
      if (typeof rawPath !== "string" || !rawPath.trim() || rawPath.length > 260) return;
      const p = redactSecrets(rawPath.trim()).replace(/^\.\//, "");
      if (p.startsWith("/")) {
        for (const k of [...editMap.keys()]) {
          if (!k.startsWith("/") && p.endsWith("/" + k)) {
            const old = editMap.get(k);
            const target = editMap.get(p) || { path: p, count: 0, lastTime: 0, order: old.order };
            target.count += old.count;
            target.lastTime = Math.max(target.lastTime, old.lastTime);
            editMap.delete(k);
            editMap.set(p, target);
          }
        }
      }
      let key = p;
      if (!p.startsWith("/")) {
        for (const k of editMap.keys()) {
          if (k.startsWith("/") && k.endsWith("/" + p)) {
            key = k;
            break;
          }
        }
      }
      let rec = editMap.get(key);
      if (!rec) {
        rec = { path: key, count: 0, lastTime: 0, order: editOrder };
        editOrder += 1;
      }
      rec.count += 1;
      rec.lastTime = Math.max(rec.lastTime, time);
      editMap.set(key, rec);
      if (fromToolCall && time && !isDocPath(key)) lastCodeEditAt = Math.max(lastCodeEditAt, time);
    };
    for (const rawLine of lines) {
      if (!rawLine || !EXTRACT_HINT_RE.test(rawLine) && !rawLine.includes('"plan_mode.enter"')) continue;
      let obj;
      try {
        obj = JSON.parse(rawLine);
      } catch {
        skippedBadLines += 1;
        continue;
      }
      if (!obj || typeof obj !== "object") continue;
      const t2 = obj.type;
      if (t2 === "plan_mode.enter") {
        if (obj.id) {
          const pidStr = String(obj.id);
          lastEvPlanEnter = { id: pidStr, time: finiteTime(obj.time), selfOk: rawLine.includes(pidStr) };
        }
        continue;
      }
      if (t2 === "turn.ended") {
        if (obj.stopReason !== "prompt_only") {
          lastTurnEndAt = Math.max(lastTurnEndAt, finiteTime(obj.time));
          sawRealEndSinceLastUserPrompt = true;
          evRealEndCount += 1;
        }
        continue;
      }
      if (t2 === "context.apply_compaction") {
        const et = finiteTime(obj.time);
        if (et) compactionEventAt = et;
        if (typeof obj.summary === "string" && obj.summary.trim()) {
          const clean = redactSecrets(obj.summary.trim());
          compactionSummaryRaw = clean.slice(0, 2e4);
          compactionSummary = clean.length <= 1600 ? clean : `${clean.slice(0, 1250)}
\u2026\uFF08\u4E2D\u6BB5\u7701\u7565\uFF0C\u539F\u65E5\u5FD7\u53EF\u56DE\u67E5\uFF09\u2026
${clean.slice(-300)}`;
          if (et) compactionAt = et;
        }
        continue;
      }
      if (t2 === "file_history.tracked") {
        if (typeof obj.path === "string" && obj.path.length <= 260) {
          addEditPath(obj.path, finiteTime(obj.time), false);
        }
        continue;
      }
      if (t2 === "context.append_loop_event") {
        const ev = obj.event && typeof obj.event === "object" ? obj.event : {};
        if (ev.type === "content.part") {
          if (ev.part && ev.part.type === "text" && typeof ev.part.text === "string") {
            const partKey = typeof ev.uuid === "string" && ev.uuid ? ev.uuid : `${String(ev.turnId)}:${String(ev.step)}:${String(ev.block)}`;
            if (!seenPartKeys.has(partKey)) {
              seenPartKeys.add(partKey);
              const clean = redactSecrets(ev.part.text).trim();
              if (clean.length >= 30) partItems.push({ turnId: String(ev.turnId ?? ""), t: finiteTime(obj.time), text: clean });
            }
          }
          continue;
        }
        if (ev.type === "tool.call") {
          const name = String(ev.name || ev.toolName || "");
          const args = parseArgs(ev.args ?? ev.arguments);
          const callId = ev.toolCallId !== void 0 && ev.toolCallId !== null ? String(ev.toolCallId) : "";
          const time = finiteTime(obj.time);
          if (name === "Edit" || name === "Write") {
            const fp = typeof args.file_path === "string" ? args.file_path : typeof args.path === "string" ? args.path : "";
            addEditPath(fp, time, true);
            if (callId && fp) {
              evEdits.push({ path: redactSecrets(fp.trim()).replace(/^\.\//, ""), toolCallId: callId, time, selfOk: rawLine.includes(callId) });
              if (evEdits.length > 80) evEdits.shift();
            }
          } else if (name === "TodoList" && Array.isArray(args.todos)) {
            lastTodosRaw = args.todos;
            if (time) lastTodoAt = time;
          } else if (name === "Skill" && typeof args.skill === "string" && args.skill.trim()) {
            skillSeq.push(redactSecrets(args.skill.trim()).slice(0, 60));
          } else if (name === "AskUserQuestion" && callId) {
            aqCalls.set(callId, args);
          } else if (name === "Bash" && callId) {
            const rawCmd = typeof args.command === "string" ? args.command : "";
            if (rawCmd) {
              const isVerify = isVerificationCommand(rawCmd);
              const keys = familyKeysOf(rawCmd, isVerify);
              const entry = {
                command: redactSecrets(singleLine(rawCmd)).replace(/`/g, "'").slice(0, 140),
                exitCode: null,
                resultTime: 0,
                failed: false,
                completed: false,
                isVerify,
                passCount: null,
                failCount: null,
                familyKey: keys[0],
                familyKeys: keys,
                errorSnippet: "",
                seq: allCommands.length,
                time,
                explicitErr: false,
                errTextMatch: false,
                firstProgram: firstProgramOf(rawCmd)
              };
              allCommands.push(entry);
              pendingCmds.set(callId, entry);
              evBashMap.set(callId, { id: callId, rawCmd, time, seq: entry.seq, cmdEntry: entry, callOk: rawLine.includes(callId), resultTime: 0, resultOk: false });
              if (evBashMap.size > 600) evBashMap.delete(evBashMap.keys().next().value);
            }
          }
          continue;
        }
        if (ev.type === "tool.result") {
          const callId = ev.toolCallId !== void 0 && ev.toolCallId !== null ? String(ev.toolCallId) : "";
          if (aqCalls.has(callId)) {
            const callArgs = aqCalls.get(callId);
            aqCalls.delete(callId);
            const r = ev.result;
            const rawOut = typeof r === "string" ? r : r && typeof r.output === "string" ? r.output : "";
            if (rawOut) {
              try {
                const parsed = JSON.parse(rawOut);
                if (parsed && parsed.answers && typeof parsed.answers === "object" && !Array.isArray(parsed.answers)) {
                  const qs = Array.isArray(callArgs?.questions) ? callArgs.questions : [];
                  for (const [questionText, answerRaw] of Object.entries(parsed.answers)) {
                    if (typeof answerRaw !== "string" || !answerRaw.trim()) continue;
                    const matched = qs.find((q) => q && q.question === questionText) || {};
                    const header = typeof matched.header === "string" && matched.header.trim() ? matched.header.trim().slice(0, 24) : "";
                    if (header === "\u7406\u89E3\u786E\u8BA4") continue;
                    const answerClean = answerRaw.trim().replace(/\s*\(Recommended\)$/i, "").trim();
                    if (!answerClean || isPureAck(answerClean)) continue;
                    const options = Array.isArray(matched.options) ? matched.options : [];
                    const labels = options.map((o) => o && typeof o.label === "string" ? o.label.replace(/\s*\(Recommended\)$/i, "").trim() : "");
                    const isPreset = labels.includes(answerClean);
                    let conclusion = answerClean;
                    if (!isPreset) {
                      if (/[？?]$/.test(conclusion) || /[吗呢][\s。~!！]*$/.test(conclusion)) continue;
                      if (/[？?]/.test(conclusion)) {
                        const idx = Math.max(conclusion.lastIndexOf("\uFF1F"), conclusion.lastIndexOf("?"));
                        conclusion = conclusion.slice(idx + 1).trim();
                        if (!conclusion || /[吗呢][\s。~!！]*$/.test(conclusion)) continue;
                      }
                    }
                    if (/^(?:选项|方案)?[A-D0-9]{1,2}$/i.test(conclusion)) continue;
                    if (conclusion.length < 4 && !isPreset) continue;
                    const cleanConclusion = singleLine(conclusion).slice(0, 110);
                    if (!cleanConclusion) continue;
                    const key = header || singleLine(String(questionText)).slice(0, 20);
                    decisionEntries.push({
                      key,
                      text: `${header || "\u51B3\u7B56"}\uFF1A${cleanConclusion}`,
                      time: finiteTime(obj.time)
                    });
                  }
                }
              } catch {
              }
            }
          }
          const cmdEntry = pendingCmds.get(callId);
          if (cmdEntry) {
            const r = ev.result;
            const outText = typeof r === "string" ? r : r && typeof r.output === "string" ? r.output : "";
            const explicitErr = Boolean(r && typeof r === "object" && (r.isError === true || r.is_error === true));
            const mExit = FAIL_EXIT_RE.exec(outText);
            const counts = passFailCounts(outText);
            cmdEntry.completed = true;
            cmdEntry.resultTime = finiteTime(obj.time);
            cmdEntry.passCount = counts.passCount;
            cmdEntry.failCount = counts.failCount;
            cmdEntry.explicitErr = explicitErr;
            cmdEntry.errTextMatch = ERROR_TEXT_MATCH_RE.test(outText);
            cmdEntry.failed = explicitErr || Boolean(mExit) || counts.failCount !== null && counts.failCount > 0;
            cmdEntry.exitCode = mExit ? Number(mExit[1]) : null;
            if (cmdEntry.failed) cmdEntry.errorSnippet = errorSnippetOf(outText);
            const evB = evBashMap.get(callId);
            if (evB) {
              evB.resultTime = finiteTime(obj.time);
              evB.resultOk = rawLine.includes(callId);
            }
            pendingCmds.delete(callId);
          }
          continue;
        }
        continue;
      }
      if (t2 === "turn.prompt") {
        const origKind = obj.origin && typeof obj.origin === "object" ? obj.origin.kind : void 0;
        if (origKind !== void 0 && origKind !== null && origKind !== "user") continue;
        if (pushUser(obj.input, obj.promptId ? String(obj.promptId) : "", obj.time, rawLine)) sawRealEndSinceLastUserPrompt = false;
        continue;
      }
      if (t2 === "context.append_message") {
        const message = obj.message && typeof obj.message === "object" ? obj.message : {};
        if (message.role !== "user") continue;
        const originKind = message.origin && typeof message.origin === "object" ? message.origin.kind : void 0;
        const bodyRaw = textOf(message.content);
        if (originKind === "user") {
          if (pushUser(message.content, message.id ? String(message.id) : "", obj.time, rawLine)) sawRealEndSinceLastUserPrompt = false;
        } else if (originKind === void 0 || originKind === null) {
          const trimmed = bodyRaw.trim();
          if (trimmed && !trimmed.startsWith("<")) {
            if (pushUser(message.content, message.id ? String(message.id) : "", obj.time, rawLine)) sawRealEndSinceLastUserPrompt = false;
          }
        }
      }
    }
    const cleanedPaths = [...editMap.values()].filter((r) => r.path && !TMP_PATH_RE.test(r.path));
    const docs = cleanedPaths.filter((r) => isDocPath(r.path));
    const codes = cleanedPaths.filter((r) => !isDocPath(r.path));
    const comparePaths = (a, b) => {
      const ba = /(?:^|\/)(?:src|tests)\//.test(a.path) ? 0 : 1;
      const bb = /(?:^|\/)(?:src|tests)\//.test(b.path) ? 0 : 1;
      if (ba !== bb) return ba - bb;
      if (b.count !== a.count) return b.count - a.count;
      if (b.lastTime !== a.lastTime) return b.lastTime - a.lastTime;
      return 0;
    };
    docs.sort(comparePaths);
    codes.sort(comparePaths);
    const referenceDocs = docs.slice(0, 6).map((r) => r.path);
    const codeFiles = codes.slice(0, 12).map((r) => r.path);
    const editedFiles = [...codes.map((r) => r.path), ...docs.map((r) => r.path)].slice(0, 60);
    const substantiveUsers = userEntries.filter((e) => isSubstantive(e.text));
    const summaryBoundary = compactionSummaryRaw.trim() && compactionAt > 0 ? compactionAt : 0;
    const incrementalUsers = summaryBoundary > 0 ? substantiveUsers.filter((e) => finiteTime(e.t) >= summaryBoundary) : substantiveUsers;
    const initialGoal = substantiveUsers.length ? clipCleanText(substantiveUsers[0].text, 200) : "";
    const goal = incrementalUsers.length ? clipCleanText(incrementalUsers[incrementalUsers.length - 1].text, 200) : "";
    const lastUser = userEntries[userEntries.length - 1];
    const unansweredLatestUser = lastUser && !sawRealEndSinceLastUserPrompt && isSubstantive(lastUser.text) ? clipCleanText(lastUser.text, 200) : "";
    const lastSubstantiveUserAt = substantiveUsers.length ? finiteTime(substantiveUsers[substantiveUsers.length - 1].t) : 0;
    const constraints = [];
    const seenConstraint = /* @__PURE__ */ new Set();
    for (let i = userEntries.length - 1; i >= 0 && constraints.length < 6; i -= 1) {
      const entry = userEntries[i];
      if (summaryBoundary > 0 && finiteTime(entry.t) < summaryBoundary) continue;
      const full = singleLine(entry.fullText || entry.text);
      if (!full || isPureAck(full)) continue;
      if (full.includes("```") && full.length > 200) continue;
      for (const rawClause of full.split(/[。；;]+/)) {
        if (constraints.length >= 6) break;
        const u = singleLine(rawClause).trim();
        if (!u || !CONSTRAINT_RE.test(u) || isPureAck(u) || LEDGER_BACKGROUND_RE.test(u) || /[？?]\s*$/.test(u)) continue;
        const cleanC = clipCleanText(u, 100);
        if (!cleanC) continue;
        const key = cleanC.slice(0, 80);
        if (seenConstraint.has(key)) continue;
        seenConstraint.add(key);
        constraints.push(cleanC);
      }
    }
    const decisionPool = compactionSummaryRaw.trim() && compactionAt > 0 ? decisionEntries.filter((d) => d.time >= compactionAt) : decisionEntries;
    const decisions = [];
    const seenDecisionKey = /* @__PURE__ */ new Set();
    for (let i = decisionPool.length - 1; i >= 0 && decisions.length < 8; i -= 1) {
      const d = decisionPool[i];
      if (seenDecisionKey.has(d.key)) continue;
      seenDecisionKey.add(d.key);
      decisions.unshift(d.text.slice(0, 140));
    }
    const doNotRepeat = [];
    let correctionCount = 0;
    for (let i = userEntries.length - 1; i >= 0 && correctionCount < 3; i -= 1) {
      const u = userEntries[i];
      if (summaryBoundary > 0 && finiteTime(u.t) < summaryBoundary) continue;
      const text2 = singleLine(u.text);
      if (!isSubstantive(text2) || SELF_CHECK_RE.test(text2)) continue;
      if (!CORRECTION_RE.test(text2)) continue;
      let lineText;
      if (UNRESOLVED_REF_RE.test(text2)) {
        if (u.quote) {
          lineText = `\u8001\u677F\u539F\u8BDD\u7EA0\u504F\uFF1A${text2.slice(0, 100)}\uFF08\u6307\u4EE3\u6765\u6E90\xB7\u7528\u6237\u5F15\u8FF0\uFF1A${String(u.quote).slice(0, 80)}\uFF09`;
        } else {
          lineText = `[\u5F85\u6838\u5BF9] \u7EA0\u504F\u539F\u8BDD\u542B\u672A\u89E3\u6790\u6307\u4EE3\uFF1A${text2.slice(0, 100)}\uFF08\u7528 Grep \u5728 \xA79 \u539F\u65E5\u5FD7\u6309\u300C${text2.slice(0, 24)}\u300D\u5B9A\u4F4D\u539F\u8BDD\u9644\u8FD1\u884C\u6838\u5BF9\u6240\u6307\uFF09`;
        }
      } else {
        lineText = `\u8001\u677F\u539F\u8BDD\u7EA0\u504F\uFF1A${text2.slice(0, 120)}`;
      }
      doNotRepeat.push(singleLine(lineText));
      correctionCount += 1;
    }
    let failCountAdded = 0;
    for (const c of allCommands) {
      if (failCountAdded >= 3) break;
      if (!c.failed) continue;
      const admitted = c.isVerify && c.failed || c.explicitErr === true && c.errTextMatch && !EXEMPT_FAIL_PROGRAMS.test(c.firstProgram);
      if (!admitted) continue;
      const recoveredLater = allCommands.some((later) => later.seq > c.seq && later.completed && !later.failed && (c.isVerify ? c.familyKeys.every((k) => later.familyKeys.includes(k)) : later.familyKeys.some((k) => c.familyKeys.includes(k))));
      if (recoveredLater) continue;
      const status = commandStatusText(c);
      doNotRepeat.push(singleLine(`${c.command.slice(0, 80)} \u2192 ${status}${c.errorSnippet ? ` \xB7 \u539F\u6587\uFF1A${c.errorSnippet}` : ""}`).slice(0, 200));
      failCountAdded += 1;
    }
    if (compactionSummaryRaw) {
      let lessonCount = 0;
      for (const raw of compactionSummaryRaw.split("\n")) {
        if (lessonCount >= 2) break;
        const cleaned = singleLine(raw.trim().replace(/^[-*•]\s+/, ""));
        if (!cleaned || /^#/.test(raw.trim())) continue;
        if (!/教训|坑|排除/.test(cleaned)) continue;
        doNotRepeat.push(`\u538B\u7F29\u524D\u6559\u8BAD\uFF1A${clipAtSentence(cleaned, 160)}`);
        lessonCount += 1;
      }
    }
    const completedParts = (lastTurnEndAt > 0 ? partItems.filter((p) => p.t <= lastTurnEndAt) : partItems).filter((p) => summaryBoundary <= 0 || p.t >= summaryBoundary);
    const pickedTurnIds = /* @__PURE__ */ new Set();
    const turnSummaries = [];
    for (let i = completedParts.length - 1; i >= 0 && turnSummaries.length < 2; i -= 1) {
      const p = completedParts[i];
      if (pickedTurnIds.has(p.turnId)) continue;
      pickedTurnIds.add(p.turnId);
      if (isPreviewBroadcast(p.text)) continue;
      const text2 = clipCleanText(p.text, 260);
      if (text2) turnSummaries.unshift(text2);
    }
    const hasTodoSnapshot = lastTodosRaw !== null;
    const todoTotalCount = hasTodoSnapshot ? lastTodosRaw.length : 0;
    const openTodos = [];
    if (hasTodoSnapshot) {
      for (const item of lastTodosRaw) {
        if (!item || typeof item !== "object") continue;
        if (item.status !== "in_progress" && item.status !== "pending") continue;
        openTodos.push({ title: redactSecrets(String(item.title || "")).slice(0, 120), status: item.status });
        if (openTodos.length >= 8) break;
      }
    }
    const skillsUsed = [...new Set(skillSeq)].slice(-5);
    const orientCommands = ["git status --short --branch"];
    for (let i = allCommands.length - 1; i >= 0; i -= 1) {
      const c = allCommands[i];
      if (c.completed && !c.failed && isTestLintVerificationCommand(c.command)) {
        if (!orientCommands.includes(c.command.slice(0, 120))) orientCommands.push(c.command.slice(0, 120));
        break;
      }
    }
    let lastVerifyFact = null;
    for (let i = allCommands.length - 1; i >= 0; i -= 1) {
      const c = allCommands[i];
      if (!isTestLintVerificationCommand(c.command)) continue;
      lastVerifyFact = {
        command: c.command,
        completed: c.completed === true,
        failed: c.failed === true,
        isVerify: true,
        passCount: c.passCount,
        failCount: c.failCount,
        exitCode: c.exitCode,
        time: c.time,
        resultTime: finiteTime(c.resultTime)
      };
      break;
    }
    const ledgerCandidates = [];
    const seenRuleKeys = /* @__PURE__ */ new Set();
    for (let i = userEntries.length - 1; i >= 0; i -= 1) {
      const u = userEntries[i];
      const full = singleLine(u.fullText || u.text);
      if (!isSubstantive(full)) continue;
      for (const rawClause of String(u.fullText || u.text).split(/[\n。；;]+/)) {
        const clause = singleLine(rawClause).replace(/^(?:[-*•]\s+|\d+(?:[.)]\s+|[、]\s*))/, "").trim();
        if (!clause || /^#{1,6}(?:\s|$)/.test(clause) || isProcessAccounting(clause) || LEDGER_BACKGROUND_RE.test(clause)) continue;
        if (/[？?]\s*$/.test(clause)) continue;
        if (!HARD_RULE_RE.test(clause)) continue;
        const clean = clipCleanText(clause.replace(/`/g, "'"), 260);
        if (!clean) continue;
        const key = clean.slice(0, 60);
        if (seenRuleKeys.has(key)) continue;
        seenRuleKeys.add(key);
        ledgerCandidates.push({ text: clean, score: hardRuleScore(clean) + (STRONG_RULE_RE.test(clean) ? 2 : 0), t: finiteTime(u.t) });
      }
    }
    ledgerCandidates.sort((a, b) => b.score - a.score || b.t - a.t);
    const ledgerRuleLines = ledgerCandidates.slice(0, 24).map((x) => x.text);
    const userRequirementLines = [];
    const seenReqKeys = /* @__PURE__ */ new Set();
    const startKey = singleLine(initialGoal).slice(0, 60);
    const goalKey = singleLine(goal).slice(0, 60);
    const unansweredKey = singleLine(unansweredLatestUser).slice(0, 60);
    for (let i = userEntries.length - 1; i >= 0 && userRequirementLines.length < 8; i -= 1) {
      const u = userEntries[i];
      const clean = singleLine(u.fullText || u.text);
      if (!isSubstantive(clean) || /[？?]\s*$/.test(clean) || isProcessAccounting(clean) || LEDGER_BACKGROUND_RE.test(clean)) continue;
      if (/^(?:做|选|按)?\s*[A-D][。.!！]?$/i.test(clean)) continue;
      const key = clean.slice(0, 60);
      if (key === startKey || key === goalKey || key === unansweredKey) continue;
      if (seenReqKeys.has(key)) continue;
      seenReqKeys.add(key);
      const text2 = clipCleanText(singleLine(clean).replace(/`/g, "'"), 140);
      if (text2) userRequirementLines.push(text2);
    }
    const commands = allCommands.slice(-8).map((c) => {
      let resultTime = 0;
      for (const b of evBashMap.values()) {
        if (b.cmdEntry === c) {
          resultTime = finiteTime(b.resultTime) || 0;
          break;
        }
      }
      return {
        command: c.command,
        completed: c.completed,
        failed: c.failed,
        exitCode: c.exitCode,
        isVerify: c.isVerify,
        passCount: c.passCount,
        failCount: c.failCount,
        errorSnippet: c.errorSnippet,
        time: finiteTime(c.time) || 0,
        resultTime,
        familyKeys: Array.isArray(c.familyKeys) ? c.familyKeys.slice() : []
      };
    });
    return {
      goal,
      initialGoal,
      unansweredLatestUser,
      constraints,
      decisions,
      doNotRepeat,
      editedFiles,
      referenceDocs,
      codeFiles,
      commands,
      openTodos,
      todoTotalCount,
      hasTodoSnapshot,
      compactionSummary,
      compactionSummaryRaw,
      compactionAt,
      compactionEventAt,
      summarySections: parseCompactionSections(compactionSummaryRaw),
      lastVerifyFact,
      lastCodeEditAt,
      lastTodoAt,
      lastSubstantiveUserAt,
      windowReachedHead: false,
      ledgerRuleLines,
      userRequirementLines,
      turnSummaries,
      skillsUsed,
      orientCommands,
      scanRangeText: String(scanRangeText || ""),
      assistantNotes: turnSummaries.slice(0, 3),
      skippedBadLines,
      handoffEvidence: assembleHandoffEvidence({ evUsers, evBashMap, evEdits, lastEvPlanEnter, evRealEndCount })
    };
  }
  var VERIFY_CMD_RES = [
    /^(?:\S*\/)?npm\s+(?:run\s+)?test(?:\s|:|$)/,
    /^(?:\S*\/)?node\s+--test\b/,
    /^(?:npx\s+)?(?:vitest|jest|pytest|mocha)(?:\s|$)/,
    /^(?:python3?)\s+-m\s+(?:pytest|unittest)\b/,
    /^(?:go|cargo|mvn)\s+test\b/,
    /^(?:\S*\/)?npm\s+run\s+(?:lint|typecheck|type-check|build)(?:\s|:|$)/,
    /^(?:\S*\/)?(?:eslint|tsc)(?:\s|$)/,
    /^(?:\S*\/)?git\s+commit\b/
  ];
  function isVerificationCommand(command) {
    const raw = String(command || "").trim();
    if (!raw) return false;
    const segments = raw.split(/&&|\|\||[;|]/);
    for (const seg of segments) {
      const clean = seg.trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)+/, "").replace(/^npx\s+/, "npx ");
      if (!clean) continue;
      if (clean.startsWith("npx ")) {
        const sub = clean.slice(4).trim();
        if (/^(?:vitest|jest|pytest|mocha)(?:\s|$)/.test(sub)) return true;
      }
      if (VERIFY_CMD_RES.some((re) => re.test(clean))) return true;
      if (/^(?:\S*\/)?(?:npx\s+)?(?:eslint|tsc)(?:\s|$)/.test(clean)) return true;
    }
    return false;
  }
  var TEST_LINT_SEG_RES = [
    /^(?:\S*\/)?npm\s+(?:run\s+)?test(?:\s|:|$)/,
    /^(?:\S*\/)?node\s+--test\b/,
    /^(?:vitest|jest|pytest|mocha)(?:\s|$)/,
    /^(?:python3?)\s+-m\s+(?:pytest|unittest)\b/,
    /^(?:go|cargo|mvn)\s+test\b/,
    /^(?:\S*\/)?npm\s+run\s+(?:lint|typecheck|type-check)(?:\s|:|$)/,
    /^(?:\S*\/)?(?:eslint|tsc)(?:\s|$)/
  ];
  function isTestLintVerificationCommand(command) {
    const raw = String(command || "").trim();
    if (!raw || !isVerificationCommand(raw)) return false;
    for (const seg of raw.split(/&&|\|\||[;|]/)) {
      const clean = seg.trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)+/, "");
      if (!clean) continue;
      const body = clean.startsWith("npx ") ? clean.slice(4).trim() : clean;
      if (TEST_LINT_SEG_RES.some((re) => re.test(clean) || re.test(body))) return true;
    }
    return false;
  }
  function computeTurnVerificationSignal(text) {
    const lines = String(text || "").split("\n");
    const pendingVerify = /* @__PURE__ */ new Map();
    let lastVerifyOk = false;
    for (const line of lines) {
      if (!line || !EXTRACT_HINT_RE.test(line)) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      if (!obj || typeof obj !== "object") continue;
      if (obj.type === "turn.prompt") {
        const orig = obj.origin && typeof obj.origin === "object" ? obj.origin.kind : void 0;
        if (orig == null || orig === "user") {
          lastVerifyOk = false;
          pendingVerify.clear();
        }
        continue;
      }
      if (obj.type === "context.append_message") {
        const message = obj.message && typeof obj.message === "object" ? obj.message : {};
        if (message.role !== "user") continue;
        const originKind = message.origin && typeof message.origin === "object" ? message.origin.kind : void 0;
        if (originKind === "user") {
          lastVerifyOk = false;
          pendingVerify.clear();
        } else if (originKind === void 0 || originKind === null) {
          const raw = textOf(message.content).trim();
          if (raw && !raw.startsWith("<") && !REMINDER_RE.test(raw)) {
            lastVerifyOk = false;
            pendingVerify.clear();
          }
        }
        continue;
      }
      if (obj.type !== "context.append_loop_event") continue;
      const ev = obj.event && typeof obj.event === "object" ? obj.event : {};
      if (ev.type === "tool.call") {
        const name = String(ev.name || ev.toolName || "");
        const callId = ev.toolCallId !== void 0 && ev.toolCallId !== null ? String(ev.toolCallId) : "";
        if (name !== "Bash" || !callId) continue;
        const args = parseArgs(ev.args ?? ev.arguments);
        if (isVerificationCommand(typeof args.command === "string" ? args.command : "")) {
          pendingVerify.set(callId, true);
        }
      } else if (ev.type === "tool.result") {
        const callId = ev.toolCallId !== void 0 && ev.toolCallId !== null ? String(ev.toolCallId) : "";
        if (!callId || !pendingVerify.has(callId)) continue;
        pendingVerify.delete(callId);
        const r = ev.result;
        const outText = typeof r === "string" ? r : r && typeof r?.output === "string" ? r.output : "";
        const explicitErr = Boolean(r && typeof r === "object" && (r.isError === true || r.is_error === true));
        const failed = explicitErr || Boolean(FAIL_EXIT_RE.exec(outText)) || passFailCounts(outText).failCount > 0;
        lastVerifyOk = !failed;
      }
    }
    return lastVerifyOk;
  }
  function assembleHandoffEvidence({ evUsers, evBashMap, evEdits, lastEvPlanEnter, evRealEndCount }) {
    let latestIdx = -1;
    for (let i = evUsers.length - 1; i >= 0; i -= 1) {
      if (evUsers[i].selfOk && isSubstantive(singleLine(evUsers[i].text))) {
        latestIdx = i;
        break;
      }
    }
    const lastU = latestIdx >= 0 ? evUsers[latestIdx] : null;
    const latestUser = lastU ? { text: clipCleanText(lastU.text, 1200), promptId: lastU.promptId, time: lastU.time, unanswered: Boolean(lastU.time > 0 && lastU.endCountAtPush === evRealEndCount) } : null;
    const userQuotes = [];
    for (let i = latestIdx - 1; i >= 0 && userQuotes.length < 2; i -= 1) {
      const u = evUsers[i];
      const s = singleLine(u.text);
      if (!u.selfOk || !s || !isSubstantive(s) || /^</.test(s) || /[？?]\s*$/.test(s)) continue;
      if (/^(?:做|选|按)?\s*[A-D][。.!！]?$/i.test(s)) continue;
      userQuotes.push({ text: clipCleanText(s, 240), promptId: u.promptId, time: u.time });
    }
    const bashItems = [];
    for (const b of evBashMap.values()) {
      if (!b.cmdEntry || !b.cmdEntry.completed || !b.callOk || !b.resultOk) continue;
      bashItems.push(b);
    }
    bashItems.sort((a, b) => a.cmdEntry.seq - b.cmdEntry.seq);
    const toOut = (b) => ({
      toolCallId: b.id,
      time: b.time,
      resultTime: b.resultTime,
      command: clipCleanText(singleLine(b.rawCmd).replace(/`/g, "'"), 260),
      isVerify: Boolean(b.cmdEntry.isVerify),
      completed: b.cmdEntry.completed === true,
      failed: b.cmdEntry.failed === true,
      exitCode: Number.isInteger(b.cmdEntry.exitCode) ? b.cmdEntry.exitCode : null,
      passCount: b.cmdEntry.passCount ?? null,
      failCount: b.cmdEntry.failCount ?? null,
      errorSnippet: String(b.cmdEntry.errorSnippet || ""),
      familyKeys: Array.isArray(b.cmdEntry.familyKeys) ? b.cmdEntry.familyKeys.slice() : [],
      grep: b.id
    });
    let lastStrict = null;
    for (let i = bashItems.length - 1; i >= 0; i -= 1) {
      if (isTestLintVerificationCommand(bashItems[i].rawCmd)) {
        lastStrict = bashItems[i];
        break;
      }
    }
    const unrecVerify = bashItems.filter((b) => b.cmdEntry.failed && b.cmdEntry.isVerify && !bashItems.some((later) => later.cmdEntry.seq > b.cmdEntry.seq && later.cmdEntry.completed && !later.cmdEntry.failed && b.cmdEntry.familyKeys.every((k) => later.cmdEntry.familyKeys.includes(k)))).reverse();
    const orderedCmds = [];
    const seenCid = /* @__PURE__ */ new Set();
    for (const item of [lastStrict, ...unrecVerify]) {
      if (!item || seenCid.has(item.id)) continue;
      seenCid.add(item.id);
      orderedCmds.push(toOut(item));
      if (orderedCmds.length >= 5) break;
    }
    let activePlan = null;
    if (lastEvPlanEnter && lastEvPlanEnter.selfOk) {
      activePlan = { path: "", planId: lastEvPlanEnter.id, toolCallId: "", time: lastEvPlanEnter.time, existsChecked: false };
    } else {
      for (let i = evEdits.length - 1; i >= 0; i -= 1) {
        const e = evEdits[i];
        if (e.path.includes("/plans/") && e.path.endsWith(".md")) {
          activePlan = { path: e.path, planId: "", toolCallId: e.toolCallId, time: e.time, existsChecked: false };
          break;
        }
      }
    }
    const keyFiles = [];
    const seenKf = /* @__PURE__ */ new Set();
    for (let i = evEdits.length - 1; i >= 0 && keyFiles.length < 3; i -= 1) {
      const e = evEdits[i];
      if (!e.selfOk || !e.path || seenKf.has(e.path)) continue;
      if (!e.path.startsWith("/") || e.path.startsWith("/tmp/") || e.path.startsWith("/private/tmp/")) continue;
      if (/\.md$/i.test(e.path) || e.path.includes("/plans/")) continue;
      seenKf.add(e.path);
      keyFiles.push({ path: e.path, toolCallId: e.toolCallId, time: e.time, existsChecked: false });
    }
    return {
      latestUser,
      userQuotes,
      commands: orderedCmds,
      activePlan,
      keyFiles,
      git: { cwd: "", root: "", branch: "", head: "", headVerified: false, gitStatus: "not-read" }
    };
  }

  // src/usage-center/handoff-card.js
  function finiteNum(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  function clipCardText(text, maxLen) {
    const s = String(text ?? "").replace(/\s+/g, " ").trim();
    if (!s || s.length <= maxLen) return s;
    const cut = s.slice(0, Math.max(20, maxLen - 1));
    const minPos = Math.floor(maxLen * 0.5);
    let cutAt = -1;
    const sentence = Math.max(cut.lastIndexOf("\u3002"), cut.lastIndexOf("\uFF1B"), cut.lastIndexOf(";"));
    if (sentence >= minPos) {
      cutAt = sentence + 1;
    } else {
      for (const ch of ["\uFF0C", ",", "\u3001", " "]) {
        const i = cut.lastIndexOf(ch);
        if (i > cutAt && i >= minPos) cutAt = ch === " " ? i : i + 1;
      }
      if (cutAt < minPos) cutAt = maxLen - 1;
    }
    return cut.slice(0, cutAt).replace(/[：:、，,；;\s]+$/g, "") + "\u2026";
  }
  function normalizeHandoffEvidence(raw) {
    const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    let latestUser = null;
    if (src.latestUser && typeof src.latestUser === "object" && typeof src.latestUser.text === "string" && src.latestUser.text.trim()) {
      latestUser = {
        text: clipCardText(src.latestUser.text, 1200),
        promptId: String(src.latestUser.promptId || "").slice(0, 120),
        time: finiteNum(src.latestUser.time, 0),
        unanswered: src.latestUser.unanswered === true
      };
    }
    const userQuotes = (Array.isArray(src.userQuotes) ? src.userQuotes : []).filter((it) => it && typeof it === "object" && typeof it.text === "string" && it.text.trim()).slice(0, 2).map((it) => ({ text: clipCardText(it.text, 240), promptId: String(it.promptId || "").slice(0, 120), time: finiteNum(it.time, 0) }));
    const commands = (Array.isArray(src.commands) ? src.commands : []).filter((it) => it && typeof it === "object" && typeof it.toolCallId === "string" && it.toolCallId.trim() && typeof it.command === "string" && it.command.trim()).slice(0, 5).map((it) => ({
      toolCallId: it.toolCallId.trim().slice(0, 120),
      time: finiteNum(it.time, 0),
      resultTime: finiteNum(it.resultTime, 0),
      command: clipCardText(it.command.replace(/`/g, "'"), 240),
      isVerify: it.isVerify === true,
      completed: it.completed === true,
      failed: it.failed === true,
      exitCode: Number.isInteger(it.exitCode) ? it.exitCode : null,
      passCount: it.passCount !== null && it.passCount !== void 0 && Number.isFinite(Number(it.passCount)) ? Number(it.passCount) : null,
      failCount: it.failCount !== null && it.failCount !== void 0 && Number.isFinite(Number(it.failCount)) ? Number(it.failCount) : null,
      errorSnippet: clipCardText(it.errorSnippet, 160),
      familyKeys: Array.isArray(it.familyKeys) ? it.familyKeys.filter((k) => typeof k === "string" && k.trim()).slice(0, 8).map((k) => k.trim().slice(0, 60)) : [],
      grep: String(it.grep || it.toolCallId).trim().slice(0, 120)
    }));
    let activePlan = null;
    if (src.activePlan && typeof src.activePlan === "object") {
      const p = typeof src.activePlan.path === "string" ? src.activePlan.path.trim() : "";
      const pid = String(src.activePlan.planId || "").trim();
      if (p || pid) {
        activePlan = {
          path: p.slice(0, 500),
          planId: pid.slice(0, 120),
          toolCallId: String(src.activePlan.toolCallId || "").slice(0, 120),
          time: finiteNum(src.activePlan.time, 0),
          existsChecked: src.activePlan.existsChecked === true
        };
      }
    }
    const keyFiles = (Array.isArray(src.keyFiles) ? src.keyFiles : []).filter((it) => it && typeof it === "object" && typeof it.path === "string" && it.path.trim()).slice(0, 3).map((it) => ({ path: it.path.trim().slice(0, 500), toolCallId: String(it.toolCallId || "").slice(0, 120), time: finiteNum(it.time, 0), existsChecked: it.existsChecked === true }));
    const g = src.git && typeof src.git === "object" ? src.git : {};
    const head = String(g.head || "").trim().slice(0, 80);
    return {
      latestUser,
      userQuotes,
      commands,
      activePlan,
      keyFiles,
      git: {
        cwd: String(g.cwd || "").trim().slice(0, 400),
        root: String(g.root || "").trim().slice(0, 400),
        branch: String(g.branch || "").trim().slice(0, 200),
        head,
        headVerified: g.headVerified === true && Boolean(head),
        gitStatus: "not-read"
      }
    };
  }
  function resolvePosixPath(fromDir, rel) {
    const from = String(fromDir || "").replace(/\\/g, "/");
    const target = String(rel || "").trim().replace(/\\/g, "/");
    const isAbs = target.startsWith("/") || /^[A-Za-z]:\//.test(target) || /^[A-Za-z]:$/.test(target);
    const base = isAbs ? target : `${from.replace(/\/+$/, "")}/${target}`;
    const prefix = base.startsWith("/") ? "/" : "";
    const stack = [];
    for (const part of base.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (stack.length && stack[stack.length - 1] !== "..") stack.pop();
        else if (!prefix) stack.push("..");
        continue;
      }
      stack.push(part);
    }
    return prefix + stack.join("/");
  }
  function parseHeadText(text) {
    const s = String(text ?? "").trim();
    if (/^[0-9a-f]{40,64}$/i.test(s)) return { hash: s.toLowerCase(), ref: "" };
    if (s.startsWith("ref:")) {
      const ref = s.slice(4).trim();
      if (/^refs\/[A-Za-z0-9._/-]+$/.test(ref) && !ref.split("/").includes("..")) return { hash: "", ref };
    }
    return null;
  }
  function parseGitDirFile(text) {
    const first = String(text ?? "").split("\n")[0] || "";
    const m = /^\s*gitdir:\s*(.+?)\s*$/.exec(first);
    return m && m[1] ? m[1] : null;
  }
  function findHashInPackedRefs(text, ref) {
    if (!ref) return "";
    for (const raw of String(text ?? "").split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("#") || line.startsWith("^")) continue;
      const parts = line.split(/\s+/);
      if (parts.length >= 2 && parts[1] === ref && /^[0-9a-f]{40,64}$/i.test(parts[0])) return parts[0].toLowerCase();
    }
    return "";
  }
  function verifyKeysOf(cmd) {
    const s = String(cmd || "");
    const keys = /* @__PURE__ */ new Set();
    for (const segRaw of s.split(/&&|\|\||[;|]/)) {
      const seg = segRaw.trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)+/, "");
      if (!seg) continue;
      const noNpx = seg.replace(/^(?:\S*\/)?npx\s+/, "");
      if (/^(?:\S*\/)?npm\s+(?:run\s+)?test(?:\s|:|$)/.test(seg) || /^(?:\S*\/)?node\s+--test\b/.test(seg) || /^(?:vitest|jest|pytest|mocha)(?:\s|$)/.test(noNpx) || /^(?:python3?)\s+-m\s+(?:pytest|unittest)\b/.test(seg) || /^(?:go|cargo|mvn)\s+test\b/.test(seg)) keys.add("test-suite");
      if (/^(?:\S*\/)?npm\s+run\s+(?:lint|typecheck|type-check)(?:\s|:|$)/.test(seg) || /^(?:\S*\/)?(?:eslint|tsc)(?:\s|$)/.test(noNpx)) keys.add("lint-check");
      if (/npm\s+run\s+build(?:\s|:|$)/.test(seg)) keys.add("npm-build");
    }
    if (!keys.size) keys.add(s.split(/\s+/).slice(0, 3).join(" "));
    return [...keys];
  }
  function isRecoveredInFacts(item, factsCommands) {
    if (!Array.isArray(factsCommands)) return false;
    const cKeys = Array.isArray(item.familyKeys) && item.familyKeys.length ? item.familyKeys : verifyKeysOf(item.command);
    const cTime = finiteNum(item.resultTime || item.time, 0);
    return factsCommands.some((later) => {
      if (!later || typeof later !== "object") return false;
      if (later.completed !== true || later.failed !== false) return false;
      const lTime = finiteNum(later.resultTime || later.time, 0);
      if (!cTime || !lTime || lTime <= cTime) return false;
      const lKeys = Array.isArray(later.familyKeys) && later.familyKeys.length ? later.familyKeys : verifyKeysOf(later.command);
      return cKeys.every((k) => lKeys.includes(k));
    });
  }
  function formatLocal(ts) {
    const d = new Date(Number.isFinite(Number(ts)) && Number(ts) > 0 ? Number(ts) : Date.now());
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function relToRoot(absPath, root) {
    const p = String(absPath || "");
    const r = String(root || "").replace(/\/+$/, "");
    if (r && p.startsWith(r + "/")) return p.slice(r.length + 1);
    return p;
  }
  function pickSummaryGoalLine(facts) {
    const src = String(facts.summarySections && facts.summarySections.goal || facts.compactionSummaryRaw || facts.compactionSummary || "");
    for (const raw of src.split("\n")) {
      const line = raw.trim().replace(/^[-*•]\s+/, "").trim();
      if (!line || line.startsWith("#") || /^```/.test(line)) continue;
      if (line.length < 4) continue;
      return clipCardText(line.replace(/`/g, "'"), 360);
    }
    return clipCardText(src.replace(/`/g, "'"), 360);
  }
  function buildLocalHandoffCard(options = {}) {
    const facts = options.facts && typeof options.facts === "object" ? options.facts : {};
    const ev = normalizeHandoffEvidence(facts.handoffEvidence);
    const wirePathRaw = String(options.wirePath || "").trim() || String(facts.wirePath || "").trim();
    const wirePathDisplay = clipCardText(wirePathRaw, 320);
    const sessionTitle = clipCardText(redactSecrets(String(options.sessionTitle || facts.sessionTitle || "\u672A\u8BB0\u5F55")), 120);
    const sessionId = clipCardText(redactSecrets(String(options.sessionId || facts.sessionId || "\u672A\u8BB0\u5F55")), 120);
    const generatedAt = Number.isFinite(Number(options.generatedAt)) ? Number(options.generatedAt) : Date.now();
    const root = ev.git.root || ev.git.cwd;
    const lu = ev.latestUser;
    const mainInstruction = lu ? lu.text : typeof facts.goal === "string" ? facts.goal.trim() : "";
    const luStatus = lu ? lu.unanswered ? "\u56DE\u5408\u8FDB\u884C\u4E2D\u5C1A\u672A\u7ED3\u675F" : "\u56DE\u5408\u5DF2\u7ED3\u675F" : "\u6700\u65B0\u76EE\u6807\u8BB0\u5F55";
    const evVerify = ev.commands.find((c) => c.isVerify) || null;
    const fv = facts.lastVerifyFact && typeof facts.lastVerifyFact === "object" ? facts.lastVerifyFact : evVerify;
    const verifyCmdObj = evVerify || fv;
    const unrecoveredFails = ev.commands.filter((c) => c.isVerify && c.failed && !isRecoveredInFacts(c, facts.commands));
    const summarySource = String(facts.compactionSummaryRaw || facts.compactionSummary || "").trim() || String(facts.summarySections && facts.summarySections.goal || "").trim();
    const hasSummary = Boolean(summarySource);
    const summaryLine = hasSummary ? pickSummaryGoalLine(facts) : "";
    const headerLines = [
      "# \u5DE5\u4F5C\u4EA4\u63A5\u5361\uFF08\u73B0\u573A\u6838\u9A8C\u7248\uFF09",
      "",
      `\u751F\u6210\u65F6\u95F4\uFF1A${formatLocal(generatedAt)} \xB7 \u7EAF\u672C\u5730\u6574\u7406\uFF0C0 \u6A21\u578B\u8C03\u7528\u3001\u672A\u6D88\u8017\u6A21\u578B\u989D\u5EA6\u3002\u4EE5\u4E0B\u9A8C\u8BC1\u4E0E git \u4FE1\u606F\u4E3A\u751F\u6210\u65F6\u523B\u5FEB\u7167\uFF0C\u63A5\u624B\u8BF7\u5148\u6267\u884C\u7B2C 5 \u5757\u73B0\u573A\u786E\u8BA4\u3002`,
      `- \u4F1A\u8BDD\u6807\u9898\uFF1A${sessionTitle || "\u672A\u8BB0\u5F55"} \xB7 \u4F1A\u8BDD ID\uFF1A${sessionId || "\u672A\u8BB0\u5F55"}`,
      `- \u626B\u63CF\u8303\u56F4\uFF1A${clipCardText(String(facts.scanRangeText || (facts.windowReachedHead === true ? "\u5168\u91CF\u65E5\u5FD7\uFF08\u81F3\u6587\u4EF6\u5934\uFF09" : "\u672C\u6B21\u8BFB\u53D6\u7A97\u53E3")), 80)}`
    ];
    const build = (level) => {
      const sec1 = ["## 1. \u6700\u65B0\u6307\u4EE4\u4E0E\u7528\u6237\u539F\u8BDD", ""];
      if (mainInstruction) {
        sec1.push(`- \u6700\u65B0\u7528\u6237\u6307\u4EE4\uFF08${lu && lu.time ? formatLocal(lu.time) : "\u65F6\u95F4\u672A\u8BB0\u5F55"}\uFF0C\u72B6\u6001\uFF1A${luStatus}\uFF09\uFF1A${redactSecrets(mainInstruction)}`);
      } else {
        sec1.push("- \u672A\u63D0\u53D6\u5230\u53EF\u786E\u8BA4\u7684\u6700\u65B0\u6307\u4EE4\u539F\u8BDD\uFF08\u8BF7\u6309\u7B2C 5 \u5757\u65E5\u5FD7\u56DE\u67E5\u6307\u9488\u6838\u5BF9\uFF09");
      }
      if (level < 1) {
        for (const q of ev.userQuotes) sec1.push(`- \u7528\u6237\u539F\u8BDD\u5907\u67E5\uFF1A${redactSecrets(q.text)}`);
      }
      const sec2 = ["## 2. \u9A8C\u8BC1\u4E0E\u5931\u8D25\u8BC1\u636E\uFF08\u672C\u5730\u7CBE\u786E\u63D0\u53D6\uFF09", ""];
      if (verifyCmdObj) {
        const cmdText = redactSecrets(String(verifyCmdObj.command || "").replace(/`/g, "'")).slice(0, 240);
        const status = commandStatusText({ ...verifyCmdObj, isVerify: true });
        const factTime = Number(verifyCmdObj.resultTime) || Number(verifyCmdObj.time) || Number(fv && fv.resultTime) || Number(fv && fv.time) || 0;
        const lastEdit = Number(facts.lastCodeEditAt) || 0;
        let note = "";
        if (lastEdit > factTime && factTime > 0) note = "\uFF08\u9A8C\u8BC1\u540E\u53C8\u6709\u4EE3\u7801\u6587\u4EF6\u6539\u52A8\uFF0C\u9700\u91CD\u8DD1\u786E\u8BA4\uFF09";
        else if (verifyCmdObj.completed && !verifyCmdObj.failed) note = "\uFF08\u5176\u540E\u65E0\u65B0\u7684\u4EE3\u7801\u6587\u4EF6\u6539\u52A8\u8BB0\u5F55\uFF09";
        sec2.push(`- \u6700\u8FD1\u9A8C\u8BC1\uFF1A\`${cmdText}\` \u2192 ${status}${note}`);
      } else {
        sec2.push("- \u7A97\u53E3\u5185\u672A\u63D0\u53D6\u5230\u9A8C\u8BC1\u547D\u4EE4\u8BB0\u5F55\uFF08\u8BF7\u6309\u7B2C 5 \u6B65\u73B0\u573A\u6838\u9A8C\uFF09");
      }
      if (unrecoveredFails.length) {
        for (const f of unrecoveredFails.slice(0, 2)) {
          sec2.push(`- \u672A\u6062\u590D\u9A8C\u8BC1\u5931\u8D25\uFF1A\`${redactSecrets(f.command)}\` \u2192 ${commandStatusText({ ...f, isVerify: true })}${f.errorSnippet ? ` \xB7 \u62A5\u9519\uFF1A${redactSecrets(f.errorSnippet)}` : ""}\uFF08toolCallId\uFF1A\`${f.toolCallId}\`\uFF09`);
        }
      } else {
        sec2.push("- \u5F53\u524D\u7A97\u53E3\u672A\u63D0\u53D6\u5230\u672A\u6062\u590D\u7684\u9A8C\u8BC1\u5931\u8D25\uFF08\u4EE5\u73B0\u573A\u91CD\u8DD1\u4E3A\u51C6\uFF09");
      }
      const sec3 = ["## 3. \u5F53\u524D\u8BA1\u5212\u3001\u6539\u52A8\u6587\u4EF6\u4E0E\u5DE5\u4F5C\u533A\u951A\u70B9", ""];
      if (ev.activePlan && ev.activePlan.existsChecked === true && ev.activePlan.path) {
        sec3.push(`- \u5F53\u524D\u8BA1\u5212\uFF08\u552F\u4E00\u6307\u5B9A\uFF09\uFF1A\`${ev.activePlan.path}\``);
      } else {
        sec3.push("- \u5F53\u524D\u8BA1\u5212\uFF1A\u672A\u6838\u9A8C\u5230\u73B0\u5B58\u8BA1\u5212\u6587\u4EF6\uFF08\u8BF7\u7ED3\u5408\u73B0\u573A git diff \u4E0E\u4EE3\u7801\u6539\u52A8\u6838\u5BF9\u4EFB\u52A1\u6750\u6599\uFF09");
      }
      if (level < 2) {
        const files = ev.keyFiles.filter((k) => k.existsChecked === true && k.path && !k.path.includes("/plans/") && !/\.md$/i.test(k.path)).slice(0, 3);
        for (const k of files) sec3.push(`- \u6700\u8FD1\u6539\u52A8\u6587\u4EF6\uFF1A\`${relToRoot(k.path, root)}\``);
      }
      if (ev.git.cwd) sec3.push(`- \u5DE5\u4F5C\u76EE\u5F55\uFF08cwd\uFF09\uFF1A\`${ev.git.cwd}\``);
      if (ev.git.root || ev.git.branch || ev.git.headVerified || ev.git.cwd) {
        const headText = ev.git.headVerified && ev.git.head ? ev.git.head : "\u672A\u53EF\u9760\u8BFB\u53D6\uFF0C\u8BF7\u65B0\u4F1A\u8BDD\u81EA\u6838";
        sec3.push(`- \u5DE5\u4F5C\u533A\u4E0E\u57FA\u7EBF\uFF1Aroot=\`${ev.git.root || ev.git.cwd || "\u672A\u786E\u8BA4"}\` \xB7 \u5206\u652F=\`${ev.git.branch || "\u672A\u786E\u8BA4"}\` \xB7 HEAD=\`${headText}\``);
      } else {
        sec3.push("- \u5DE5\u4F5C\u76EE\u5F55\u4E0E\u57FA\u7EBF HEAD\uFF1A\u672A\u8BFB\u53D6\uFF08\u8BF7\u65B0\u4F1A\u8BDD\u81EA\u6838\uFF09");
      }
      sec3.push("- git \u672A\u63D0\u4EA4\u72B6\u6001\uFF1A\u751F\u6210\u7AEF\u672A\u6267\u884C git shell \u8BFB\u53D6\uFF1B\u672A\u63D0\u4EA4\u6539\u52A8\u4ECD\u53EF\u80FD\u5728\u5DE5\u4F5C\u6811\u4E2D\uFF0C\u63A5\u624B\u7981\u6B62\u7528 `git checkout` / `git reset` / `git restore` \u4E22\u5F03\u3002");
      const parts = [headerLines.join("\n"), sec1.join("\n"), sec2.join("\n"), sec3.join("\n")];
      if (level < 3 && hasSummary && summaryLine) {
        parts.push(`## 4. \u5B98\u65B9\u6458\u8981\u4E3B\u7EBF\uFF08\u53D9\u4E8B\u53C2\u8003\uFF0C\u975E\u6700\u65B0\u6307\u4EE4\uFF09

- \u5B98\u65B9\u538B\u7F29\u6458\u8981\u4E3B\u7EBF\uFF08\u538B\u7F29\u4E8E ${formatLocal(facts.compactionAt)}\uFF0C\u4EC5\u4F9B\u7406\u89E3\u524D\u56E0\u53D9\u4E8B\u3001\u975E\u6700\u65B0\u6307\u4EE4\uFF1B\u5176\u540E\u65B0\u8FDB\u5C55\u4EE5\u7B2C 1\u30012 \u5757\u4E0E\u73B0\u573A diff \u4E3A\u51C6\uFF09\uFF1A${redactSecrets(summaryLine)}`);
      }
      const todoNote = facts.hasTodoSnapshot === true ? Number(facts.lastTodoAt) > 0 ? `\u7A97\u53E3\u53E6\u6709 Todo \u5FEB\u7167\uFF08\u66F4\u65B0\u4E8E ${formatLocal(facts.lastTodoAt)}\uFF0C\u53EF\u80FD\u65E9\u4E8E\u5F53\u524D\u8FDB\u5C55\uFF0C\u4EC5\u4F5C\u7EBF\u7D22\uFF09` : "\u7A97\u53E3\u6709 Todo \u5FEB\u7167\uFF0C\u4EC5\u4F5C\u7EBF\u7D22" : "\u7A97\u53E3\u5185\u672A\u63D0\u53D6\u5230\u53EF\u9760\u5F85\u529E\u5FEB\u7167\uFF0C\u4E0D\u8981\u51ED\u8BB0\u5FC6\u5047\u8BBE\u54EA\u4E9B\u4E8B\u9879\u5DF2\u5B8C\u6210";
      const sec5 = [
        "## 5. \u65B0\u4F1A\u8BDD 3 \u6B65\u73B0\u573A\u786E\u8BA4\u4E0E\u56DE\u67E5\uFF08\u5FC5\u505A\uFF09",
        "",
        `1. \u6838\u5BF9\u73B0\u573A\u57FA\u7EBF\uFF1A\u5148\u786E\u8BA4\u5F53\u524D\u76EE\u5F55\u5728\u76EE\u6807\u5DE5\u4F5C\u533A\uFF08\u5FC5\u8981\u65F6 cd \u5230\u4E0A\u8FF0 cwd \u6216\u5DE5\u4F5C\u533A\u6839\uFF09\uFF0C\u4F9D\u6B21\u8FD0\u884C \`git rev-parse --show-toplevel\`\u3001\`git rev-parse HEAD\`\u3001\`git status --short --branch\` \u4E0E \`git diff --stat\`\uFF1B${ev.git.headVerified && ev.git.head ? `\u518D\u5C06 \`git rev-parse HEAD\` \u7ED3\u679C\u4E0E\u5361\u4E0A\u57FA\u7EBF HEAD \`${ev.git.head}\` \u6BD4\u5BF9\uFF0C` : ""}\u82E5\u4E0E\u5361\u4E0A\u5FEB\u7167\u4E0D\u4E00\u81F4\uFF0C\u4EE5\u73B0\u573A\u4ED3\u5E93\u72B6\u6001\u4E3A\u51C6\u3002\u5DE5\u4F5C\u6811\u6539\u52A8\u672A\u63D0\u4EA4\uFF0C\u7981\u6B62 \`git checkout\` / \`git reset\` / \`git restore\` \u4E22\u5F03\u73B0\u6709\u6539\u52A8\u3002`,
        `2. \u8BFB\u5F53\u524D\u4EFB\u52A1\u6750\u6599\uFF1A\u82E5\u7B2C 3 \u5757\u7ED9\u51FA\u552F\u4E00\u300C\u5F53\u524D\u8BA1\u5212\u300D\u5148\u7528 Read \u8BFB\u53D6\u5B83\uFF1B\u518D\u6309\u9700\u8BFB\u53D6\u7B2C 3 \u5757\u5217\u51FA\u7684\u6700\u8FD1\u6539\u52A8\u6587\u4EF6\uFF08\u76F8\u5BF9\u5DE5\u4F5C\u533A\u6839\uFF09\u7684\u76F8\u5173\u6BB5\u843D\uFF0C\u4E0D\u901A\u8BFB\u65E0\u5173\u5386\u53F2\u6587\u6863\u3002\uFF08${todoNote}\uFF09`,
        "3. \u91CD\u8DD1\u57FA\u7EBF\u518D\u6539\u4EE3\u7801\uFF1A\u4FEE\u6539\u4EE3\u7801\u524D\u5148\u8FD0\u884C\u7B2C 2 \u5757\u6700\u8FD1\u4E00\u6B21\u9A8C\u8BC1\u547D\u4EE4\u786E\u8BA4\u5F53\u524D\u57FA\u7EBF pass/fail\uFF1B\u4EE5\u73B0\u573A\u8DD1\u51FA\u7684\u771F\u5B9E\u7ED3\u679C\u4E3A\u51C6\uFF0C\u4E0D\u76F2\u4FE1\u672C\u5361\u5386\u53F2\u6570\u5B57\u3002",
        "",
        `- \u539F\u4F1A\u8BDD\u65E5\u5FD7\u8DEF\u5F84\uFF1A\`${wirePathDisplay || "\u672A\u8BB0\u5F55"}\``
      ];
      const anchors = [];
      if (lu) anchors.push(`\u6700\u65B0\u6307\u4EE4\u539F\u6587\uFF1A\u641C \`${lu.promptId || `"time":${lu.time}`}\``);
      for (const c of ev.commands.slice(0, 3)) anchors.push(`\u9A8C\u8BC1/\u547D\u4EE4\u5B8C\u6574\u8F93\u51FA\uFF1A\u641C \`${c.grep || c.toolCallId}\`\uFF08\u540C\u4E00\u5B57\u7B26\u4E32\u540C\u65F6\u547D\u4E2D tool.call \u4E0E tool.result\uFF09`);
      const anchorLimit = level < 4 ? 4 : 1;
      for (const a of anchors.slice(0, anchorLimit)) sec5.push(`- \u7CBE\u786E\u56DE\u67E5\u951A\u70B9\uFF08${a.split("\uFF1A")[0]}\uFF09\uFF1A${a.slice(a.indexOf("\uFF1A") + 1).trim()}`);
      if (!anchors.length) sec5.push("- \u56DE\u67E5\u65B9\u5F0F\uFF1A\u5728\u4E0A\u8FF0\u65E5\u5FD7\u4E2D\u6309 `turn.prompt` \u68C0\u7D22\u6700\u65B0\u7528\u6237\u56DE\u5408\uFF08\u52FF\u5168\u6587\u8BFB\u5165\uFF09");
      parts.push(sec5.join("\n"));
      return redactSecrets(parts.join("\n\n"));
    };
    for (let level = 0; level <= 4; level += 1) {
      const out2 = build(level);
      if (out2.length <= MAX_HANDOFF_CHARS) return out2;
    }
    const last = build(4).split("\n");
    const out = [];
    let len = 0;
    for (const line of last) {
      if (len + line.length + 1 > MAX_HANDOFF_CHARS) break;
      out.push(line);
      len += line.length + 1;
    }
    return out.join("\n");
  }

  // src/usage-center/session-widgets.js
  init_reminder();

  // src/usage-center/cache-probe.js
  init_contracts();
  var PROBE_GAP_MINUTES = Object.freeze([5, 15, 25, 35, 50, 70, 100, 140, 190, 260, 360, 480, 600, 720, 960, 1200, 1440]);
  var CACHE_PROBE_TIMING = Object.freeze({ warmHitMin: 0.7, coldHitMax: 0.3, maxGapMin: 1440 });
  var MIN_MS2 = 6e4;
  var MAX_SAVED_PROFILES = 50;
  var PREFIX_WORDS = 2200;
  var WORD_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
  function positiveFinite(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  function getDefaultStorage() {
    try {
      return globalThis.localStorage || null;
    } catch {
      return null;
    }
  }
  function setOwnProp(obj, key, value) {
    Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
  }
  function isUnsafeKey(key) {
    return key === "__proto__" || key === "constructor" || key === "prototype";
  }
  function loadCacheProfiles(storage2 = getDefaultStorage()) {
    try {
      const raw = storage2?.getItem(UC_CACHE_PROFILES_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const out = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (isUnsafeKey(k)) continue;
        const edge = positiveFinite(v?.edgeStartMs);
        const cliff = Number(v?.cliffStartMs);
        if (edge !== null && Number.isFinite(cliff) && cliff >= edge) setOwnProp(out, k, v);
      }
      return out;
    } catch {
      return {};
    }
  }
  function saveCacheProfile(modelAlias, profile, storage2 = getDefaultStorage()) {
    if (!modelAlias || !profile || isUnsafeKey(String(modelAlias))) return;
    const edge = positiveFinite(profile.edgeStartMs);
    const cliff = Number(profile.cliffStartMs);
    if (edge === null || !Number.isFinite(cliff) || cliff < edge) return;
    try {
      const all = loadCacheProfiles(storage2);
      setOwnProp(all, modelAlias, {
        edgeStartMs: edge,
        cliffStartMs: cliff,
        measuredAt: Number.isFinite(Number(profile.measuredAt)) ? Number(profile.measuredAt) : Date.now(),
        source: "probe"
      });
      const keys = Object.keys(all);
      if (keys.length > MAX_SAVED_PROFILES) {
        for (const k of keys.slice(0, keys.length - MAX_SAVED_PROFILES)) delete all[k];
      }
      storage2?.setItem(UC_CACHE_PROFILES_KEY, JSON.stringify(all));
    } catch {
    }
  }
  function hashSeed(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function mulberry32(a) {
    let t2 = a >>> 0;
    return () => {
      t2 = t2 + 1831565813 >>> 0;
      let r = Math.imul(t2 ^ t2 >>> 15, 1 | t2);
      r = r + Math.imul(r ^ r >>> 7, 61 | r) ^ r;
      return ((r ^ r >>> 14) >>> 0) / 4294967296;
    };
  }
  function buildPrefixText(seed) {
    const rand = mulberry32(hashSeed(String(seed)));
    const words = new Array(PREFIX_WORDS);
    for (let i = 0; i < PREFIX_WORDS; i += 1) {
      const len = 4 + Math.floor(rand() * 3);
      let w = "";
      for (let j = 0; j < len; j += 1) w += WORD_CHARS[Math.floor(rand() * WORD_CHARS.length)];
      words[i] = w;
    }
    return words.join(" ");
  }
  function buildProbePrefixes(nowMs, randFn = Math.random) {
    const base = Number(nowMs) || 0;
    return PROBE_GAP_MINUTES.map((gapMin, index) => {
      const r1 = Math.floor(Number(randFn()) * 4294967295).toString(36);
      const r2 = Math.floor(Number(randFn()) * 4294967295).toString(36);
      return {
        index,
        gapMin,
        seed: `${index}-${r1}-${r2}`,
        dueAt: base + gapMin * MIN_MS2,
        baselineDone: false,
        status: "pending",
        actualGapMs: null,
        hitRatio: null,
        hitTokens: null,
        missTokens: null,
        measuredAt: null,
        error: ""
      };
    });
  }
  function deriveProfileFromProbe(job) {
    const pts = (Array.isArray(job?.prefixes) ? job.prefixes : []).filter((p) => p && p.status === "done" && positiveFinite(p.actualGapMs) !== null && Number.isFinite(p.hitRatio) && p.hitRatio >= 0 && p.hitRatio <= 1).slice().sort((a, b) => a.actualGapMs - b.actualGapMs);
    if (pts.length < 2) return null;
    let edgeStartMs = Math.floor(pts[0].actualGapMs);
    for (let i = 0; i < pts.length && pts[i].hitRatio >= CACHE_PROBE_TIMING.warmHitMin; i += 1) {
      edgeStartMs = Math.floor(pts[i].actualGapMs);
    }
    let cliffStartMs;
    if (job.reachedCold === true) {
      let startIdx = pts.length - 1;
      while (startIdx - 1 >= 0 && pts[startIdx - 1].hitRatio < CACHE_PROBE_TIMING.coldHitMax) startIdx -= 1;
      cliffStartMs = Math.floor(pts[startIdx].actualGapMs);
    } else {
      cliffStartMs = Math.max(CACHE_PROBE_TIMING.maxGapMin * MIN_MS2, Math.floor(pts[pts.length - 1].actualGapMs));
    }
    cliffStartMs = Math.max(edgeStartMs, cliffStartMs);
    return {
      edgeStartMs,
      cliffStartMs,
      reachedCold: job.reachedCold === true,
      maxTestedGapMin: Math.round(pts[pts.length - 1].actualGapMs / MIN_MS2)
    };
  }
  function shortError(error) {
    return String(error?.message || error || "\u8BF7\u6C42\u5931\u8D25").replace(/sk-[A-Za-z0-9_-]{6,}/g, "<REDACTED>").slice(0, 120);
  }
  function readJobsMap(storage2) {
    try {
      const raw = storage2?.getItem(UC_CACHE_PROBE_JOBS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const out = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (isUnsafeKey(k)) continue;
        setOwnProp(out, k, v);
      }
      return out;
    } catch {
      return {};
    }
  }
  function createCacheProbeController(options = {}) {
    const transport = options.transport;
    if (!transport || typeof transport.resolveProviderInfo !== "function" || typeof transport.sendProbeChat !== "function") {
      throw new Error("createCacheProbeController \u9700\u8981\u6709\u6548\u7684 transport");
    }
    const storage2 = options.storage !== void 0 ? options.storage : getDefaultStorage();
    const nowFn = typeof options.nowFn === "function" ? options.nowFn : () => Date.now();
    const randFn = typeof options.randFn === "function" ? options.randFn : Math.random;
    const onChange = typeof options.onChange === "function" ? options.onChange : () => {
    };
    const jobsByModel = readJobsMap(storage2);
    let disposed = false;
    let measuringInFlight = false;
    const backgroundTasks = /* @__PURE__ */ new Set();
    const jobAborts = /* @__PURE__ */ new WeakMap();
    function signalFor(job) {
      if (!job || typeof job !== "object" || typeof AbortController !== "function") return void 0;
      let ctrl = jobAborts.get(job);
      if (!ctrl) {
        ctrl = new AbortController();
        jobAborts.set(job, ctrl);
      }
      return ctrl.signal;
    }
    function persistJobs() {
      try {
        storage2?.setItem(UC_CACHE_PROBE_JOBS_KEY, JSON.stringify(jobsByModel));
      } catch {
      }
    }
    function notifyChange() {
      try {
        onChange(getSnapshot());
      } catch {
      }
    }
    function trackTask(promise) {
      backgroundTasks.add(promise);
      const done = () => {
        backgroundTasks.delete(promise);
      };
      promise.then(done, done);
      return promise;
    }
    let initChanged = false;
    for (const job of Object.values(jobsByModel)) {
      if (!job || typeof job !== "object") continue;
      if (job.status === "warming" || job.status === "measuring") {
        job.status = "error";
        job.error = "\u57FA\u7EBF\u9884\u70ED\u88AB\u4E2D\u65AD\uFF0C\u8BF7\u91CD\u65B0\u6D4B\u8BD5";
        for (const p of Array.isArray(job.prefixes) ? job.prefixes : []) {
          if (!p || typeof p !== "object") continue;
          if (p.status === "pending" || p.status === "measuring") p.status = "skipped";
        }
        initChanged = true;
      } else if (job.status === "running" && !Array.isArray(job.prefixes)) {
        job.status = "error";
        job.error = "\u4EFB\u52A1\u72B6\u6001\u5F02\u5E38\uFF0C\u8BF7\u91CD\u65B0\u6D4B\u8BD5";
        initChanged = true;
      } else if (Array.isArray(job.prefixes)) {
        for (const p of job.prefixes) {
          if (!p || typeof p !== "object") continue;
          if (p.status === "measuring") {
            p.status = "error";
            p.error = "\u6D4B\u91CF\u8BF7\u6C42\u5728\u9014\u65F6\u4E2D\u65AD\uFF0C\u672A\u91CD\u53D1";
            initChanged = true;
          }
        }
      }
    }
    if (initChanged) persistJobs();
    async function warmOne(job, p) {
      try {
        const res = await transport.sendProbeChat({
          providerId: job.providerId,
          modelId: job.modelId,
          promptText: `${buildPrefixText(p.seed)}

\u8BF7\u53EA\u56DE\u590D OK`,
          maxTokens: 16,
          signal: signalFor(job)
        });
        if (disposed || jobsByModel[job.modelAlias] !== job || job.status !== "warming") return;
        if (res && Number.isFinite(res.hitRatio)) {
          p.baselineDone = true;
        } else {
          p.status = "error";
          p.error = "\u57FA\u7EBF\u54CD\u5E94\u7F3A\u5C11\u547D\u4E2D\u7387";
        }
      } catch (err) {
        if (disposed || jobsByModel[job.modelAlias] !== job || job.status !== "warming") return;
        p.status = "error";
        p.error = shortError(err);
      }
    }
    async function warmBaselines(job) {
      const list2 = job.prefixes;
      let cursor = 0;
      const workers = Array.from({ length: Math.min(3, list2.length) }, async () => {
        while (cursor < list2.length) {
          if (disposed || jobsByModel[job.modelAlias] !== job || job.status !== "warming") return;
          const idx = cursor;
          cursor += 1;
          await warmOne(job, list2[idx]);
        }
      });
      await Promise.all(workers);
      if (disposed || jobsByModel[job.modelAlias] !== job || job.status !== "warming") return;
      const warmed = job.prefixes.filter((p) => p.baselineDone === true).length;
      if (warmed === 0) {
        job.status = "error";
        job.error = "\u57FA\u7EBF\u9884\u70ED\u5168\u90E8\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u6216 Key";
      } else {
        job.status = "running";
      }
      persistJobs();
      notifyChange();
    }
    function runningJob() {
      return Object.values(jobsByModel).find((j) => j && (j.status === "warming" || j.status === "running")) || null;
    }
    async function startProbe(modelAlias, opts = {}) {
      const alias = String(modelAlias || "");
      if (disposed) return { ok: false, error: "\u63A7\u5236\u5668\u5DF2\u9500\u6BC1" };
      if (!alias.includes("/")) return { ok: false, error: "\u6A21\u578B alias \u7F3A\u5C11 provider \u524D\u7F00\uFF0C\u65E0\u6CD5\u5B9A\u4F4D API \u51ED\u8BC1" };
      if (runningJob()) return { ok: false, error: "\u5DF2\u6709\u6A21\u578B\u6B63\u5728\u6D4B\u8BD5\uFF0C\u8BF7\u7B49\u5F85\u5B8C\u6210\u6216\u5148\u53D6\u6D88" };
      const providerPrefix = alias.slice(0, alias.indexOf("/"));
      const modelId = String(opts.modelId || alias.slice(alias.indexOf("/") + 1));
      let info = null;
      try {
        info = await transport.resolveProviderInfo(providerPrefix);
      } catch {
        info = null;
      }
      if (disposed) return { ok: false, error: "\u63A7\u5236\u5668\u5DF2\u9500\u6BC1" };
      if (runningJob()) return { ok: false, error: "\u5DF2\u6709\u6A21\u578B\u6B63\u5728\u6D4B\u8BD5\uFF0C\u8BF7\u7B49\u5F85\u5B8C\u6210\u6216\u5148\u53D6\u6D88" };
      if (!info || !info.hasApiKey) return { ok: false, error: "\u672A\u627E\u5230\u8BE5 provider \u6216\u8BFB\u53D6 API Key \u5931\u8D25" };
      if (info.type === "anthropic") return { ok: false, error: "anthropic \u534F\u8BAE\u6682\u4E0D\u652F\u6301\u81EA\u52A8\u7F13\u5B58\u63A2\u9488\u6D4B\u8BD5" };
      const t0 = nowFn();
      const job = {
        id: `${t0}-${alias}`,
        modelAlias: alias,
        providerId: String(info.id || providerPrefix),
        modelId,
        providerType: String(info.type || ""),
        status: "warming",
        startedAt: t0,
        reachedCold: false,
        error: "",
        prefixes: buildProbePrefixes(t0, randFn)
      };
      jobsByModel[alias] = job;
      if (typeof AbortController === "function") jobAborts.set(job, new AbortController());
      persistJobs();
      notifyChange();
      trackTask(warmBaselines(job));
      return { ok: true };
    }
    function isColdStop(job) {
      const done = (Array.isArray(job?.prefixes) ? job.prefixes : []).map((p, idx) => ({ p, idx })).filter(({ p }) => p && p.status === "done" && Number.isFinite(p.hitRatio) && Number.isFinite(p.actualGapMs)).sort((a, b) => (Number(a.p.measuredAt) || 0) - (Number(b.p.measuredAt) || 0) || a.idx - b.idx).map(({ p }) => p);
      if (done.length < 2) return false;
      return done[done.length - 1].hitRatio < CACHE_PROBE_TIMING.coldHitMax && done[done.length - 2].hitRatio < CACHE_PROBE_TIMING.coldHitMax;
    }
    function finalizeJob(job) {
      job.status = "done";
      const profile = deriveProfileFromProbe(job);
      if (profile) {
        job.profile = profile;
        saveCacheProfile(job.modelAlias, profile, storage2);
      } else {
        job.error = "\u6709\u6548\u6D4B\u91CF\u70B9\u4E0D\u8DB3 2 \u4E2A\uFF0C\u672A\u751F\u6210\u6807\u5B9A\u53C2\u6570";
      }
    }
    async function tick() {
      if (disposed || measuringInFlight) return;
      const job = Object.values(jobsByModel).find((j) => j && j.status === "running");
      if (!job) return;
      measuringInFlight = true;
      try {
        if (!Array.isArray(job.prefixes)) {
          job.status = "error";
          job.error = "\u4EFB\u52A1\u72B6\u6001\u5F02\u5E38\uFF0C\u8BF7\u91CD\u65B0\u6D4B\u8BD5";
          return;
        }
        while (!disposed && job.status === "running" && jobsByModel[job.modelAlias] === job) {
          const now = nowFn();
          const due = job.prefixes.filter((p) => p.status === "pending" && p.dueAt <= now).sort((a, b) => a.dueAt - b.dueAt)[0];
          if (!due) break;
          const dispatchedAt = nowFn();
          due.status = "measuring";
          due.dispatchedAt = dispatchedAt;
          due.actualGapMs = Math.max(1, dispatchedAt - job.startedAt);
          persistJobs();
          try {
            const res = await transport.sendProbeChat({
              providerId: job.providerId,
              modelId: job.modelId,
              promptText: `${buildPrefixText(due.seed)}

\u8BF7\u53EA\u56DE\u590D OK`,
              maxTokens: 16,
              signal: signalFor(job)
            });
            if (disposed || job.status !== "running" || jobsByModel[job.modelAlias] !== job) break;
            if (res && Number.isFinite(res.hitRatio)) {
              due.status = "done";
              due.measuredAt = dispatchedAt;
              due.actualGapMs = Math.max(1, dispatchedAt - job.startedAt);
              due.hitRatio = Math.min(1, Math.max(0, res.hitRatio));
              due.hitTokens = Number.isFinite(res.hitTokens) ? res.hitTokens : null;
              due.missTokens = Number.isFinite(res.missTokens) ? res.missTokens : null;
            } else {
              due.status = "error";
              due.error = "\u54CD\u5E94\u7F3A\u5C11\u547D\u4E2D\u7387";
            }
          } catch (err) {
            if (disposed || job.status !== "running" || jobsByModel[job.modelAlias] !== job) break;
            due.status = "error";
            due.error = shortError(err);
          }
          persistJobs();
          if (isColdStop(job)) {
            job.reachedCold = true;
            for (const p of job.prefixes) {
              if (p.status === "pending" || p.status === "measuring") p.status = "skipped";
            }
            finalizeJob(job);
            break;
          }
        }
        if (!disposed && job.status === "running" && jobsByModel[job.modelAlias] === job && !job.prefixes.some((p) => p.status === "pending")) {
          job.reachedCold = false;
          finalizeJob(job);
        }
      } finally {
        measuringInFlight = false;
        if (!disposed && jobsByModel[job.modelAlias] === job) {
          persistJobs();
          notifyChange();
        }
      }
    }
    function cancelProbe(modelAlias) {
      const job = jobsByModel[modelAlias];
      if (!job || job.status !== "warming" && job.status !== "running") return false;
      for (const p of job.prefixes || []) {
        if (p.status === "pending" || p.status === "measuring") p.status = "skipped";
      }
      job.status = "cancelled";
      try {
        jobAborts.get(job)?.abort();
      } catch {
      }
      persistJobs();
      notifyChange();
      return true;
    }
    function dispose() {
      disposed = true;
      for (const job of Object.values(jobsByModel)) {
        if (job && (job.status === "warming" || job.status === "running")) {
          try {
            jobAborts.get(job)?.abort();
          } catch {
          }
        }
      }
    }
    function getSnapshot() {
      return {
        runningModel: runningJob()?.modelAlias || null,
        jobs: jobsByModel,
        profiles: loadCacheProfiles(storage2)
      };
    }
    async function whenIdle() {
      while (backgroundTasks.size > 0) {
        await Promise.all(Array.from(backgroundTasks));
      }
    }
    return { startProbe, tick, cancelProbe, dispose, getSnapshot, whenIdle };
  }

  // src/usage-center/session-widgets.js
  init_quota_pace();

  // src/usage-center/turn-footer.js
  init_contracts();
  init_format();
  init_messages();
  var COST_FORMAT = Object.freeze({ minDigits: 4, maxDigits: 8 });
  function bucketValues(b) {
    return Array.isArray(b) ? [0, 1, 2, 3].map((index) => Math.max(0, Number(b[index]) || 0)) : [0, 0, 0, 0];
  }
  function cachePercent(values) {
    const inputTotal = values[0] + values[1] + values[2];
    return inputTotal > 0 ? Math.round(values[1] / inputTotal * 100) : null;
  }
  function costText(nano, messages) {
    return `${messages["footer.approx"]} \xA5${formatYuanFromNano(nano, COST_FORMAT)}`;
  }
  function buildTurnFooterIndex(mainSummary, sessionId) {
    const turnOrder = Array.isArray(mainSummary?.turnOrder) ? mainSummary.turnOrder : [];
    return {
      sessionId: sessionId || "",
      turns: mainSummary?.turns || {},
      idToTurn: mainSummary?.idToTurn && typeof mainSummary.idToTurn === "object" ? mainSummary.idToTurn : {},
      turnOrder,
      latestSettledTurnId: turnOrder.length ? turnOrder[turnOrder.length - 1] : null,
      sessionMain: mainSummary?.sessionMain || null,
      liveTurn: mainSummary?.liveTurn && typeof mainSummary.liveTurn === "object" ? mainSummary.liveTurn : null
    };
  }
  function formatSubscriptionFooter(b, locale = "zh", steps = null) {
    const zh = !String(locale || "zh").toLowerCase().startsWith("en");
    const values = bucketValues(b);
    const pct = cachePercent(values);
    const nSteps = Number(steps);
    const prefix = Number.isFinite(nSteps) && nSteps > 0 ? zh ? `\u672C\u8F6E ${Math.round(nSteps)} \u6B65 \xB7 ` : `${Math.round(nSteps)} steps \xB7 ` : zh ? "\u672C\u8F6E " : "This turn \xB7 ";
    const segs = [];
    if (pct !== null) segs.push(zh ? `\u7F13\u5B58 ${pct}%` : `${pct}% cached`);
    segs.push(zh ? `\u8F93\u51FA ${formatCompactTokens(values[3])}` : `${formatCompactTokens(values[3])} out`);
    return `${prefix}${segs.join(" \xB7 ")}`;
  }
  function resolveTurnIdForDomAnchor(index, domTurnId) {
    const key = String(domTurnId ?? "");
    if (!index || !key) return "";
    const turns = index.turns || {};
    if (Object.prototype.hasOwnProperty.call(turns, key)) return key;
    const map = index.idToTurn || {};
    if (Object.prototype.hasOwnProperty.call(map, key)) return String(map[key]);
    const colon = key.indexOf(":");
    if (colon > 0) {
      const prefix = key.slice(0, colon);
      if (Object.prototype.hasOwnProperty.call(map, prefix)) return String(map[prefix]);
    }
    return "";
  }
  function resolveTurnFooterText(index, sessionId, turnId, options = {}) {
    if (!index || String(index.sessionId || "") !== String(sessionId || "")) return null;
    const resolvedTurnId = resolveTurnIdForDomAnchor(index, turnId);
    const normalized = normalizeUcSettings(options.settings || {});
    const locale = options.locale || "zh";
    const messages = getMessages(locale);
    const turn = resolvedTurnId ? index.turns?.[resolvedTurnId] : null;
    if (!turn || !turn.settled) {
      const live = index.liveTurn;
      if (!normalized.footerSubTokensEnabled || !live || !resolvedTurnId) return null;
      if (String(live.turnId) !== String(resolvedTurnId)) return null;
      if (live.kind === "priced" || live.kind === "unpriced") return null;
      const values2 = bucketValues(live.b);
      const pct = cachePercent(values2);
      if (!values2.some((v) => v > 0) && !(Number(live.steps) > 0)) return null;
      const zh = !String(locale).toLowerCase().startsWith("en");
      const segs = [];
      if (Number(live.steps) > 0) segs.push(zh ? `${Math.round(Number(live.steps))} \u6B65` : `${Math.round(Number(live.steps))} steps`);
      if (pct !== null) segs.push(zh ? `\u7F13\u5B58 ${pct}%` : `${pct}% cached`);
      const prefix = zh ? "\u8FDB\u884C\u4E2D" : "Running";
      const titleLines2 = [
        zh ? `\u672A\u7F13\u5B58\u8F93\u5165 ${formatInt(values2[0])} \xB7 \u7F13\u5B58\u8BFB ${formatInt(values2[1])} \xB7 \u7F13\u5B58\u5199 ${formatInt(values2[2])} \xB7 \u8F93\u51FA ${formatInt(values2[3])} tok\uFF08\u8FDB\u884C\u4E2D\u6682\u8BA1\uFF0C\u8F6E\u7ED3\u675F\u540E\u7ED3\u7B97\uFF09` : `Uncached ${formatInt(values2[0])} \xB7 Cache read ${formatInt(values2[1])} \xB7 Cache write ${formatInt(values2[2])} \xB7 Output ${formatInt(values2[3])} tok (running, settled at turn end)`
      ];
      return {
        text: segs.length ? `${prefix} \xB7 ${segs.join(" \xB7 ")}` : prefix,
        title: titleLines2.join("\n"),
        kind: "subscription-live"
      };
    }
    const { activationAt = 0, includeHistoryCost = false } = options;
    const values = bucketValues(turn.b);
    const isLatest = index.latestSettledTurnId !== null && String(resolvedTurnId) === String(index.latestSettledTurnId);
    const hasPriced = Number(turn.pricedTokens) > 0 || Number(turn.costNano) > 0;
    const hasUnpriced = Number(turn.unpricedCount) > 0;
    const hasUnreadable = Number(turn.unreadableCount) > 0;
    const endedAt = turn.endedAt;
    const activation = Number.isFinite(Number(activationAt)) ? Number(activationAt) : 0;
    const withinActivation = includeHistoryCost || endedAt !== null && Number.isFinite(Number(endedAt)) && !(Number(endedAt) < activation);
    const costVisible = normalized.footerCostEnabled && withinActivation;
    let sessionText = "";
    const sessionMain = index.sessionMain;
    if (normalized.footerCostEnabled && sessionMain && Number(sessionMain.costNano) > 0) {
      sessionText = `${messages["footer.session"]} ${costText(sessionMain.costNano, messages)}`;
      if (Number(sessionMain.unpricedCount) > 0 || Number(sessionMain.unreadableCount) > 0) {
        sessionText += ` \xB7 ${messages["footer.withUnpriced"]}`;
      }
    }
    const titleLines = [
      `${messages["footer.tipTurnBuckets"].replace("{input}", formatInt(values[0])).replace("{cache}", formatInt(values[1])).replace("{write}", formatInt(values[2])).replace("{output}", formatInt(values[3]))} tok`
    ];
    if (!hasPriced && values[0] + values[1] + values[2] > 0) {
      titleLines.push(!String(locale).toLowerCase().startsWith("en") ? "\u6CE8\uFF1A\u7D2F\u8BA1\u8F93\u5165\u542B\u672C\u8F6E\u591A\u6B65\u5DE5\u5177\u5FAA\u73AF\u7684\u7F13\u5B58\u91CD\u8BFB\uFF0C\u4E0D\u7B49\u4E8E\u4E0A\u4E0B\u6587\u7A97\u53E3\u5927\u5C0F\uFF1B\u8BA2\u9605\u6309\u989D\u5EA6\u7A97\u53E3\u8BA1\u91CF\u3002" : "Note: cumulative input includes repeated context across tool steps (not context window size).");
    }
    if (hasPriced || hasUnpriced || hasUnreadable) titleLines.push(messages["footer.tipEstimate"]);
    if (!includeHistoryCost && Number(sessionMain?.preActivationCostNano) > 0) {
      titleLines.push(messages["footer.tipPreActivation"].replace(
        "{amount}",
        costText(sessionMain.preActivationCostNano, messages)
      ));
    }
    if (Array.isArray(turn.models) && turn.models.length) titleLines.push(turn.models.join(", "));
    if (turn.implicitClosed) {
      titleLines.push(!String(locale).toLowerCase().startsWith("en") ? "\u8BE5\u8F6E\u672A\u6B63\u5E38\u6536\u5230\u7ED3\u675F\u4E8B\u4EF6\uFF0C\u6309\u5DF2\u8BB0\u5F55\u8C03\u7528\u7ED3\u7B97" : "This turn had no normal end event; recorded calls were settled instead");
    }
    const title = titleLines.join("\n");
    if (hasPriced) {
      const mixed = Boolean(turn.hasSubscription) && Number(turn.pricedTokens) > 0;
      const kind = hasUnpriced || hasUnreadable || mixed ? "partial" : "estimated";
      if (!costVisible) {
        if (isLatest && sessionText) return { text: sessionText, title, kind };
        if (turn.hasSubscription && values.some((value) => value > 0) && normalized.footerSubTokensEnabled && (!normalized.footerSubLatestOnly || isLatest)) {
          return { text: formatSubscriptionFooter(values, locale, turn.steps), title, kind: "subscription" };
        }
        return null;
      }
      let text = costText(turn.costNano, messages);
      if (hasUnpriced || hasUnreadable) text += ` \xB7 ${messages["footer.withUnpriced"]}`;
      else if (mixed) text += ` \xB7 ${messages["footer.withOther"]}`;
      if (isLatest) {
        text = `${messages["footer.turn"]} ${text}`;
        if (sessionText) text += ` \xB7 ${sessionText}`;
      }
      return { text, title, kind };
    }
    if (hasUnpriced || hasUnreadable) {
      if (!costVisible && !(isLatest && sessionText)) return null;
      const kind = hasUnreadable ? "unreadable" : "unpriced";
      let text = messages[hasUnreadable ? "footer.unreadable" : "footer.unpriced"];
      if (isLatest && sessionText) text += ` \xB7 ${sessionText}`;
      return { text, title, kind };
    }
    if (!normalized.footerSubTokensEnabled || !turn.hasSubscription && !values.some((value) => value > 0)) {
      return null;
    }
    if (normalized.footerSubLatestOnly && !isLatest) return null;
    return { text: formatSubscriptionFooter(values, locale, turn.steps), title, kind: "subscription" };
  }

  // src/usage-center/composer-draft.js
  init_contracts();
  init_reminder();
  function findEditor(doc) {
    const card = doc?.querySelector?.(SELECTORS.composerCard);
    if (!card?.querySelector) return null;
    const pm = card.querySelector(".ProseMirror[contenteditable]");
    if (pm) return pm;
    const ta = card.querySelector("textarea");
    if (ta) return ta;
    const textWrap = card.querySelector(".composer-text");
    const richHost = textWrap?.closest?.("[contenteditable]");
    if (richHost && card.contains(richHost) && richHost.getAttribute("contenteditable") !== "false") return richHost;
    return card.querySelector('[contenteditable="true"], [contenteditable=""]');
  }
  function isEditorWritable(editor) {
    if (!editor) return false;
    const tag = editor.tagName;
    if (editor.disabled === true || editor.readOnly === true || editor.getAttribute?.("aria-disabled") === "true" || editor.getAttribute?.("aria-readonly") === "true") return false;
    if (tag === "TEXTAREA" || tag === "INPUT") return true;
    return editor.getAttribute?.("contenteditable") !== "false";
  }
  function readEditorText(editor) {
    if (!editor) return "";
    if (editor.tagName === "TEXTAREA" || editor.tagName === "INPUT") return String(editor.value || "");
    return String(editor.textContent || "");
  }
  function insertIntoEditor(doc, win, editor, text) {
    if (!isEditorWritable(editor) || !String(text || "").trim()) return false;
    try {
      if (editor.tagName === "TEXTAREA" || editor.tagName === "INPUT") {
        const proto = editor.tagName === "TEXTAREA" ? win?.HTMLTextAreaElement?.prototype : win?.HTMLInputElement?.prototype;
        const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : null;
        if (setter) setter.call(editor, text);
        else editor.value = text;
        try {
          editor.focus?.();
          editor.setSelectionRange?.(text.length, text.length);
        } catch {
        }
        editor.dispatchEvent(new (win?.Event || globalThis.Event)("input", { bubbles: true }));
        return readEditorText(editor) === text;
      }
      editor.focus?.();
      let insertedByCommand = false;
      if (typeof doc.execCommand === "function") {
        try {
          editor.focus?.();
          const selection = win?.getSelection?.();
          if (selection && doc.createRange) {
            const range = doc.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
            selection.removeAllRanges();
            selection.addRange(range);
          }
          insertedByCommand = doc.execCommand("insertText", false, text) === true && readEditorText(editor).includes(text);
        } catch {
          insertedByCommand = false;
        }
      }
      if (!insertedByCommand) {
        editor.replaceChildren();
        const isProseMirror = editor.classList?.contains?.("ProseMirror") || editor.tagName === "DIV";
        if (isProseMirror) {
          const p = doc.createElement("p");
          p.textContent = text;
          editor.appendChild(p);
        } else {
          editor.textContent = text;
        }
      }
      const InputEventCtor = win?.InputEvent || globalThis.InputEvent;
      const event2 = InputEventCtor ? new InputEventCtor("input", { bubbles: true, inputType: "insertText", data: text }) : new (win?.Event || globalThis.Event)("input", { bubbles: true });
      editor.dispatchEvent(event2);
      return readEditorText(editor).includes(text);
    } catch {
      return false;
    }
  }
  async function writeClipboard(doc, win, text, clipboardWrite) {
    if (typeof clipboardWrite === "function") {
      const result = await clipboardWrite(text);
      return result !== false;
    }
    const nativeWrite = win?.navigator?.clipboard?.writeText;
    if (typeof nativeWrite === "function") {
      try {
        await nativeWrite.call(win.navigator.clipboard, text);
        return true;
      } catch {
      }
    }
    const body = doc?.body;
    if (!body || typeof doc.execCommand !== "function") return false;
    const ta = doc.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    body.appendChild(ta);
    try {
      ta.select?.();
      return doc.execCommand("copy") === true;
    } finally {
      ta.remove?.();
    }
  }
  async function insertCompactDraft({ doc, text, clipboardWrite } = {}) {
    const targetDoc = doc || globalThis.document;
    const win = targetDoc?.defaultView || globalThis.window || globalThis;
    const editor = findEditor(targetDoc);
    const decision = decideCompactDraftAction(readEditorText(editor), text);
    if (decision.mode === "insert" && editor) {
      if (insertIntoEditor(targetDoc, win, editor, decision.text)) return { mode: "insert" };
    }
    let copied = false;
    try {
      copied = await writeClipboard(targetDoc, win, decision.text, clipboardWrite);
    } catch {
      copied = false;
    }
    return { mode: "clipboard", copied };
  }

  // src/usage-center/widget-styles.js
  var WIDGET_STYLES = `
.kcm-uc-turn {
  display: inline;
  font-family: inherit;
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-caption, 1.4);
  font-weight: 400;
  color: var(--color-text-muted, rgba(150, 150, 160, 0.88));
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  vertical-align: baseline;
  margin-left: 8px;
  background: transparent;
  border: none;
  padding: 0;
  cursor: default;
}

.kcm-uc-inline-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  column-gap: 10px;
  row-gap: 4px;
  width: 100%;
  min-height: 22px;
  margin-top: 4px;
  padding: 2px 2px 0;
  box-sizing: border-box;
  background: transparent;
  border: none;
  font-family: var(--font-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif);
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-caption, 1.4);
  color: var(--color-text-muted, rgba(150, 150, 160, 0.88));
  font-variant-numeric: tabular-nums;
  pointer-events: auto;
  container-type: inline-size;
}
.kcm-uc-inline-bar[data-level="1"] { color: var(--color-text, #ececee); }
.kcm-uc-inline-bar[data-level="2"] { color: var(--color-text, #ececee); }
.kcm-uc-inline-status { flex: 0 0 auto; white-space: nowrap; font-weight: 600; }
.kcm-uc-inline-bar .kcm-uc-warmth-tag { color: light-dark(var(--kcm-warmth-light, #6b7280), var(--kcm-warmth-dark, #9ca3af)); }
.kcm-uc-inline-bar .kcm-uc-comp-tail { color: light-dark(var(--kcm-comp-light, #16a34a), var(--kcm-comp-dark, #4ade80)); }
.kcm-uc-inline-right { display: inline-flex; align-items: center; flex-wrap: nowrap; flex: 0 0 auto; max-width: 100%; gap: 8px; }
.kcm-uc-inline-headline { font-weight: 500; }
.kcm-uc-inline-space { flex: none; font-size: var(--text-xs, 12px); color: var(--color-text-muted, rgba(150, 150, 160, 0.88)); }
.kcm-uc-inline-space:empty { display: none; }
.kcm-uc-inline-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-warning, #d97706);
}
.kcm-uc-inline-dot[data-tone="warn"] { background: var(--color-warning, #d97706); }
.kcm-uc-inline-dot[data-tone="danger"] { background: var(--color-danger, #dc2626); }
@container (max-width: 540px) {
  .kcm-uc-inline-bar .kcm-uc-warmth-suffix { display: none; }
}
@container (max-width: 360px) {
  .kcm-uc-inline-bar .kcm-uc-inline-right { flex-wrap: wrap; row-gap: 2px; }
}
.kcm-uc-inline-btn {
  flex: none;
  appearance: none;
  background: transparent;
  border: none;
  padding: 1px 3px;
  margin: 0;
  font: inherit;
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-caption, 1.4);
  color: var(--color-link, #47a0ff);
  cursor: pointer;
  border-radius: var(--radius-xs, 4px);
}
.kcm-uc-inline-btn:hover { text-decoration: underline; text-underline-offset: 3px; }
.kcm-uc-inline-btn:focus-visible {
  outline: 2px solid var(--color-accent, #1a88ff);
  outline-offset: 2px;
}
.kcm-uc-inline-btn[disabled] { opacity: 0.55; cursor: default; text-decoration: none; }
.kcm-uc-compact-draft-btn { color: var(--color-link, #47a0ff); font-weight: 500; }
.kcm-uc-prepare-handoff-btn { color: var(--color-link, #47a0ff); font-weight: 500; }
.kcm-uc-quota-detail-btn { color: var(--color-link, #47a0ff); }
.kcm-uc-inline-feedback { flex: 1 1 100%; font-size: var(--text-xs, 12px); color: var(--color-link, #47a0ff); }
.kcm-uc-inline-feedback:empty { display: none; }

.kcm-uc-handoff-card {
  position: fixed;
  right: 16px;
  bottom: 96px;
  z-index: var(--kpi-overlay-z, 1300);
  width: min(540px, calc(100vw - 32px));
  max-height: min(640px, calc(100vh - 120px));
  overflow-y: auto;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: var(--radius-lg, 12px);
  background: var(--color-surface-raised, #292929);
  color: var(--color-text, #ececee);
  border: 0.5px solid light-dark(rgba(0,0,0,0.12), rgba(255,255,255,0.12));
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.24);
  font-family: var(--font-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif);
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-normal, 1.5);
}
.kcm-uc-handoff-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.kcm-uc-handoff-title { font-size: var(--text-sm, 13px); font-weight: 600; color: var(--color-text, #ececee); }
.kcm-uc-handoff-guide { font-size: var(--text-xs, 12px); color: var(--color-text-muted, rgba(150, 150, 160, 0.88)); }
.kcm-uc-handoff-text {
  width: 100%;
  box-sizing: border-box;
  min-height: 220px;
  max-height: 46vh;
  resize: vertical;
  padding: 8px 10px;
  border-radius: var(--radius-sm, 8px);
  border: 0.5px solid light-dark(rgba(0,0,0,0.16), rgba(255,255,255,0.16));
  background: var(--color-surface, #1f1f1f);
  color: var(--color-text, #ececee);
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-normal, 1.5);
}
.kcm-uc-handoff-text:focus { outline: 2px solid var(--color-accent, #1a88ff); outline-offset: 1px; }
.kcm-uc-handoff-actions {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.kcm-uc-handoff-btn {
  appearance: none;
  border: 0.5px solid light-dark(rgba(0,0,0,0.16), rgba(255,255,255,0.16));
  background: transparent;
  color: var(--color-text, #ececee);
  border-radius: var(--radius-sm, 6px);
  padding: 4px 10px;
  font-family: var(--font-ui, inherit);
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-caption, 1.4);
  cursor: pointer;
}
.kcm-uc-handoff-btn:hover { background: var(--color-accent-soft, rgba(26, 136, 255, 0.12)); border-color: var(--color-accent, #1a88ff); }
.kcm-uc-handoff-btn[disabled] { opacity: 0.55; cursor: default; }
.kcm-uc-handoff-close {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--color-text-muted, rgba(150, 150, 160, 0.88));
  font-size: var(--text-base, 14px);
  line-height: 1;
  padding: 4px 6px;
  border-radius: var(--radius-xs, 4px);
  cursor: pointer;
}
.kcm-uc-handoff-close:hover { color: var(--color-text, #ececee); }
`;
  function ensureWidgetStyles(doc = globalThis.document) {
    if (!doc?.createElement) return null;
    const existing = doc.querySelector('style[data-kcm-uc-widget="1"]');
    if (existing) return existing;
    const style = doc.createElement("style");
    style.setAttribute("data-kcm-uc-widget", "1");
    style.textContent = WIDGET_STYLES;
    (doc.head || doc.documentElement || doc.body).appendChild(style);
    return style;
  }

  // src/usage-center/session-widgets.js
  var FEEDBACK_CLEAR_MS = 2500;
  var JUST_COMPACTED_HIDE_MS = 9e4;
  var FACTS_TIMEOUT_MS = 2500;
  var FACTS_TIMEOUT_MS_DEEP = 3600;
  function resolveBarActions(primary, secondary) {
    const mapOne = (tag) => {
      if (tag === "compact_focused") return "compact";
      if (tag === "prepare_handoff" || tag === "handoff_new") return "handoff";
      return null;
    };
    const out = [];
    for (const tag of [primary, secondary]) {
      const mapped = mapOne(tag);
      if (mapped && !out.includes(mapped)) out.push(mapped);
      if (out.length >= 2) break;
    }
    return out;
  }
  var HANDOFF_DOWNLOAD_BASENAME = "kcm-handoff";
  var nextOwnerId = 1;
  function loadUcSettings(storage2 = globalThis.localStorage) {
    try {
      const raw = storage2?.getItem(UC_SETTINGS_KEY);
      return normalizeUcSettings(raw ? JSON.parse(raw) : null);
    } catch {
      return { ...DEFAULT_UC_SETTINGS };
    }
  }
  function saveUcSettings(settings, storage2 = globalThis.localStorage) {
    const normalized = normalizeUcSettings(settings);
    try {
      storage2?.setItem(UC_SETTINGS_KEY, JSON.stringify(normalized));
    } catch {
      return normalized;
    }
    return normalized;
  }
  function setText(node, value) {
    const text = String(value);
    if (node && node.textContent !== text) node.textContent = text;
  }
  function makeElement(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== void 0) node.textContent = text;
    return node;
  }
  function makeButton(doc, className, text) {
    const node = makeElement(doc, "button", className, text);
    node.type = "button";
    return node;
  }
  function validNumber(value) {
    return value !== null && value !== void 0 && value !== "" && Number.isFinite(Number(value));
  }
  function emptyFacts() {
    return {
      goal: "",
      initialGoal: "",
      unansweredLatestUser: "",
      constraints: [],
      decisions: [],
      doNotRepeat: [],
      editedFiles: [],
      referenceDocs: [],
      codeFiles: [],
      commands: [],
      openTodos: [],
      todoTotalCount: 0,
      hasTodoSnapshot: false,
      compactionSummary: "",
      compactionSummaryRaw: "",
      compactionAt: 0,
      compactionEventAt: 0,
      summarySections: { goal: "", done: "", next: "", todo: [] },
      lastVerifyFact: null,
      lastCodeEditAt: 0,
      lastTodoAt: 0,
      lastSubstantiveUserAt: 0,
      windowReachedHead: false,
      ledgerRuleLines: [],
      userRequirementLines: [],
      turnSummaries: [],
      skillsUsed: [],
      orientCommands: [],
      scanRangeText: "",
      assistantNotes: [],
      skippedBadLines: 0,
      handoffEvidence: normalizeHandoffEvidence(null)
    };
  }
  function createSessionWidgets(options = {}) {
    const doc = options.doc || globalThis.document;
    const getLocale2 = options.getLocale || (() => "zh");
    const clipboardWrite = options.clipboardWrite;
    const nowFn = options.nowFn || (() => Date.now());
    const storage2 = options.storage || globalThis.localStorage;
    const ownerId = String(nextOwnerId++);
    const ownedSelector = `[data-kcm-uc-owner="${ownerId}"]`;
    let settings = normalizeUcSettings(options.initialSettings || loadUcSettings(storage2));
    let lastInput = null;
    let disposed = false;
    let observer = null;
    let barEl = null;
    let barModeKey = "";
    let barRefs = null;
    let baseBarNodes = null;
    let feedbackText = "";
    const timers = { debounce: null, feedback: null };
    let boundaryVerifyCache = { key: "", signal: false, fetchedAt: 0, failed: false, inFlight: false };
    let boundaryFetchGen = 0;
    const pendingFlowTimers = /* @__PURE__ */ new Set();
    let flowGen = 0;
    let handoffInFlight = false;
    let compactInFlight = false;
    let handoffCardEl = null;
    let handoffListenersOn = false;
    let handoffCardRefreshGen = 0;
    function isZh() {
      return !String(getLocale2() || "zh").toLowerCase().startsWith("en");
    }
    function anyEnabled() {
      return Boolean(settings.footerCostEnabled || settings.footerSubTokensEnabled || settings.composerDockEnabled || settings.reminderEnabled);
    }
    function clearTimer(name) {
      if (timers[name] !== null) {
        clearTimeout(timers[name]);
        timers[name] = null;
      }
    }
    function scheduleTimer(name, delay, callback) {
      clearTimer(name);
      timers[name] = setTimeout(() => {
        timers[name] = null;
        if (!disposed) callback();
      }, delay);
    }
    function clearAllTimers() {
      clearTimer("debounce");
      clearTimer("feedback");
      clearTimer("copyReset");
      for (const timer of pendingFlowTimers) clearTimeout(timer);
      pendingFlowTimers.clear();
    }
    function isOwnDomTarget(target) {
      if (!target || target.nodeType !== 1 || typeof target.closest !== "function") return false;
      return Boolean(
        target.closest("[data-kcm-uc-owner]") || target.closest("style[data-kcm-uc-widget]")
      );
    }
    function removeBar() {
      barEl?.remove();
      barEl = null;
      barModeKey = "";
      barRefs = null;
      baseBarNodes = null;
    }
    function createBaseBarNodes() {
      const status = makeElement(doc, "span", "kcm-uc-inline-status");
      const warmth = makeElement(doc, "span", "kcm-uc-warmth-tag");
      const warmthBaseText = doc.createTextNode("");
      const warmthSuffix = makeElement(doc, "span", "kcm-uc-warmth-suffix");
      warmth.replaceChildren(warmthBaseText, warmthSuffix);
      const tail = makeElement(doc, "span", "kcm-uc-comp-tail");
      status.replaceChildren(warmth, tail);
      const feedback = makeElement(doc, "span", "kcm-uc-inline-feedback");
      baseBarNodes = { status, warmth, warmthBaseText, warmthSuffix, tail, feedback };
    }
    function ensureBar() {
      if (barEl && barEl.isConnected) {
        if (!baseBarNodes) createBaseBarNodes();
        return barEl;
      }
      barEl = makeElement(doc, "div", "kcm-uc-inline-bar");
      barEl.dataset.kcmUcOwner = ownerId;
      barEl.setAttribute("role", "group");
      barModeKey = "";
      barRefs = null;
      createBaseBarNodes();
      return barEl;
    }
    function buildBarStructure(key) {
      if (barRefs && barModeKey === key && baseBarNodes) return;
      const zh = isZh();
      const bar = ensureBar();
      const { status, feedback } = baseBarNodes;
      if (key === "idle") {
        bar.replaceChildren(status, feedback);
        barRefs = { ...baseBarNodes, right: null, dot: null, headline: null, space: null, buttons: [] };
      } else {
        const right = makeElement(doc, "span", "kcm-uc-inline-right");
        const dot = makeElement(doc, "span", "kcm-uc-inline-dot");
        dot.setAttribute("aria-hidden", "true");
        const headline = makeElement(doc, "span", "kcm-uc-inline-headline");
        const space = makeElement(doc, "span", "kcm-uc-inline-space");
        const buttons = [];
        for (const act of key.split("|").filter(Boolean)) {
          if (act === "compact") {
            const el = makeButton(doc, "kcm-uc-inline-btn kcm-uc-compact-draft-btn", zh ? "\u5B9A\u5411\u538B\u7F29" : "Focused /compact");
            buttons.push({ act, el });
          } else if (act === "handoff") {
            const el = makeButton(doc, "kcm-uc-inline-btn kcm-uc-prepare-handoff-btn", zh ? "\u751F\u6210\u4EA4\u63A5\u7A3F" : "Prepare handoff");
            buttons.push({ act, el });
          }
        }
        right.replaceChildren(dot, headline, space, ...buttons.map((b) => b.el));
        bar.replaceChildren(status, right, feedback);
        barRefs = { ...baseBarNodes, right, dot, headline, space, buttons };
      }
      barModeKey = key;
    }
    function computeAssessment(input, now) {
      const summary = input.mainSummary || {};
      const ctx = summary.context || {};
      const modelKind = input.channelModelKind || input.currentModelKind || "subscription";
      const boundModelAlias = input.channelModelAlias ?? input.currentModelAlias ?? "";
      const rows = Array.isArray(input.sharedQuota?.kimiRows) ? input.sharedQuota.kimiRows : [];
      const boundRow = modelKind === "subscription" ? matchQuotaRowExact(rows, boundModelAlias) : null;
      let fiveHourPct = null;
      let pace = null;
      let monthPct = null;
      let monthResetMs = null;
      if (boundRow) {
        fiveHourPct = validNumber(boundRow.fiveHourPct) ? Number(boundRow.fiveHourPct) : null;
        monthPct = validNumber(boundRow.monthPct) ? Number(boundRow.monthPct) : null;
        monthResetMs = validNumber(boundRow.monthResetMs) ? Number(boundRow.monthResetMs) : null;
        const byCh = input.quotaSamplesByChannel;
        const rowId = String(boundRow.id || "kimi-current");
        const channelSamples = byCh && Array.isArray(byCh[rowId]) ? byCh[rowId] : !byCh && rowId === "kimi-current" && Array.isArray(input.quotaSamples) ? input.quotaSamples : [];
        pace = computeWindowPace({
          usedPct: fiveHourPct,
          resetMs: Number(boundRow.fiveHourResetMs),
          windowMs: MIN_FIVE_HOUR_MS,
          now,
          samples: channelSamples
        });
      }
      const policy = CONTINUATION_POLICIES[normalizePolicyMode(settings.policyMode)];
      const cacheProfiles = input.cacheProfiles || loadCacheProfiles(storage2) || {};
      const cacheProfile = computeCacheProfileForModel({
        modelKind,
        modelAlias: boundModelAlias,
        cacheProfiles
      });
      const assessment = decideContinuation({
        nativeContext: input.nativeContext || null,
        nativeSampleAt: input.nativeSampleAt,
        liveRingUsage: input.liveRingUsage || null,
        ringSampleAt: input.ringSampleAt,
        tokensUsed: input.tokensUsed,
        tokensSampleAt: input.tokensSampleAt,
        contextSummary: ctx,
        maxTokens: input.modelMaxContextSize || null,
        maxContextSize: input.modelMaxContextSize || null,
        modelKind,
        loopControl: input.loopControl || null,
        compactionPhase: input.compactionPhase || "idle",
        pendingCompactInstructionQueued: input.pendingCompactInstructionQueued === true,
        lastRequestAt: ctx.lastRequestAt || null,
        lastCacheHitRatio: ctx.lastCacheHitRatio ?? null,
        fiveHourPct,
        monthPct,
        monthResetMs,
        pace,
        agentBusy: input.agentBusy === true || isWorkingSession(input),
        sessionMain: summary.sessionMain || null,
        lastEndedAt: summary.sessionMain?.lastEndedAt ?? null,
        verificationSignal: currentBoundarySignal(input),
        cacheProfile
      }, now, policy);
      return {
        assessment,
        quotaPaceModelKind: modelKind,
        quotaRisk: assessment.metrics?.quotaHigh5h === true || assessment.metrics?.monthHigh === true,
        channelLabel: boundRow ? String(boundRow.label || "") : "",
        edgeStartMs: cacheProfile?.edgeStartMs,
        cliffStartMs: cacheProfile?.cliffStartMs
      };
    }
    function boundaryKeyOf(input) {
      const summary = input?.mainSummary || {};
      const ctx = summary.context || {};
      return `${input?.sessionId || ""}|${Number(ctx.lastTurnPromptAt) || 0}|${Number(summary.sessionMain?.lastEndedAt) || 0}`;
    }
    function currentBoundarySignal(input) {
      return boundaryVerifyCache.key === boundaryKeyOf(input) && !boundaryVerifyCache.inFlight ? boundaryVerifyCache.signal : false;
    }
    function ensureBoundaryVerificationFetched(input, metrics3) {
      const fetcher = input?.getHandoffFacts || options.getHandoffFacts;
      if (typeof fetcher !== "function" || !metrics3 || input.agentBusy === true || isWorkingSession(input)) return;
      const lastEndedAt = Number(input.mainSummary?.sessionMain?.lastEndedAt) || 0;
      if (lastEndedAt <= 0 || metrics3.inCooldown || metrics3.cacheWarmthState === "warm" || metrics3.cacheWarmthState === "na" || metrics3.cacheWarmthState === "warming") return;
      const policy = CONTINUATION_POLICIES[normalizePolicyMode(settings.policyMode)];
      if (metrics3.contextTokens == null || !(Number(metrics3.contextWindow) > 0)) return;
      if (Number(metrics3.contextTokens) < policy.boundaryMinRatio * Number(metrics3.contextWindow)) return;
      const key = boundaryKeyOf(input);
      const nowMs = nowFn();
      if (boundaryVerifyCache.key === key) {
        if (boundaryVerifyCache.inFlight) return;
        if (!boundaryVerifyCache.failed) return;
        if (nowMs - boundaryVerifyCache.fetchedAt < 6e4) return;
      }
      const gen = ++boundaryFetchGen;
      const sid = String(input.sessionId || "");
      boundaryVerifyCache = { key, signal: false, fetchedAt: nowMs, failed: false, inFlight: true };
      let timer = null;
      const timeoutPromise = new Promise((resolve) => {
        timer = setTimeout(() => {
          pendingFlowTimers.delete(timer);
          resolve(null);
        }, FACTS_TIMEOUT_MS);
        pendingFlowTimers.add(timer);
      });
      Promise.race([
        Promise.resolve().then(() => fetcher(sid)).catch(() => null),
        timeoutPromise
      ]).then((raw) => {
        if (timer !== null) {
          clearTimeout(timer);
          pendingFlowTimers.delete(timer);
        }
        if (disposed || gen !== boundaryFetchGen) return;
        const ok = Boolean(raw && typeof raw === "object" && raw.readFailed !== true);
        boundaryVerifyCache = {
          key,
          signal: ok && raw.verificationSignal === true,
          fetchedAt: nowFn(),
          failed: !ok,
          inFlight: false
        };
        if (lastInput && String(lastInput.sessionId || "") === sid) renderDom(lastInput);
      });
    }
    function barHeadline(primary, metrics3, reasonCodes, zh, channelLabel = "") {
      const rInt = (v) => Number.isFinite(Number(v)) ? Math.round(Number(v)) : "--";
      const prefix = channelLabel ? `${channelLabel} ` : "";
      if (primary === "prepare_handoff") {
        if (metrics3.quotaHigh5h && metrics3.monthHigh) {
          return zh ? `${prefix}5h ${rInt(metrics3.fiveHourPct)}% / \u6708 ${rInt(metrics3.monthPct)}%\uFF08\u9884\u8BA1 ${rInt(metrics3.projectedMonthPct)}%\uFF09\u504F\u7D27` : `${prefix}5h ${rInt(metrics3.fiveHourPct)}% / mo ${rInt(metrics3.monthPct)}% (proj ${rInt(metrics3.projectedMonthPct)}%) tight`;
        }
        if (metrics3.quotaHigh5h) {
          return zh ? `${prefix}5h ${rInt(metrics3.fiveHourPct)}% \u504F\u7D27` : `${prefix}5h ${rInt(metrics3.fiveHourPct)}% quota tight`;
        }
        if (metrics3.monthHigh) {
          return zh ? `\u672C\u6708\u989D\u5EA6\u9884\u8BA1\u8D85\u652F\uFF08\u6708 ${rInt(metrics3.monthPct)}% \u2192 \u9884\u8BA1 ${rInt(metrics3.projectedMonthPct)}%\uFF09` : `Monthly quota projected over (${rInt(metrics3.monthPct)}% \u2192 est. ${rInt(metrics3.projectedMonthPct)}%)`;
        }
        return zh ? `${prefix}\u989D\u5EA6\u504F\u7D27` : `${prefix}quota tight`;
      }
      if (primary === "compact_focused") {
        return zh ? "\u4E34\u8FD1\u81EA\u52A8\u538B\u7F29" : "Near auto-compaction";
      }
      const n = Number(metrics3.compactionCount) || 0;
      if (n > 0) {
        return zh ? `\u5DF2\u538B ${n} \u6B21\uFF0C\u5EFA\u8BAE\u65B0\u5F00` : `${n} compactions: start fresh`;
      }
      if (reasonCodes.includes("cold_cache_context_handoff")) {
        const state = metrics3.cacheWarmthState;
        if (zh) return state === "broken" ? "\u7F13\u5B58\u5DF2\u5931\u6548\uFF0C\u5EFA\u8BAE\u65B0\u5F00" : state === "edge" ? "\u7F13\u5B58\u5C06\u51B7\uFF0C\u5EFA\u8BAE\u65B0\u5F00" : "\u7F13\u5B58\u5DF2\u51B7\uFF0C\u5EFA\u8BAE\u65B0\u5F00";
        return state === "broken" ? "Cache broken: start fresh" : state === "edge" ? "Cache cooling: start fresh" : "Cache cold: start fresh";
      }
      if (reasonCodes.includes("task_boundary_handoff")) {
        return zh ? "\u9636\u6BB5\u5DF2\u6536\u53E3\uFF0C\u5EFA\u8BAE\u65B0\u5F00" : "Milestone done: start fresh";
      }
      return zh ? "\u4E34\u8FD1\u538B\u7F29\uFF0C\u5EFA\u8BAE\u65B0\u5F00" : "Near limit: start fresh";
    }
    function compactBarHeadline(primary, metrics3, reasonCodes, zh, channelLabel = "") {
      const rInt = (v) => Number.isFinite(Number(v)) ? Math.round(Number(v)) : "--";
      const chPrefix = channelLabel ? `${channelLabel} ` : "";
      if (primary === "prepare_handoff") {
        if (metrics3.quotaHigh5h && metrics3.monthHigh) {
          if (validNumber(metrics3.projectedMonthPct)) {
            return zh ? `${chPrefix}5h ${rInt(metrics3.fiveHourPct)}% \xB7 \u6708\u2192\u9884\u8BA1${rInt(metrics3.projectedMonthPct)}%` : `${chPrefix}5h ${rInt(metrics3.fiveHourPct)}% \xB7 mo\u2192${rInt(metrics3.projectedMonthPct)}%`;
          }
          return zh ? `${chPrefix}5h ${rInt(metrics3.fiveHourPct)}% / \u6708 ${rInt(metrics3.monthPct)}%` : `${chPrefix}5h ${rInt(metrics3.fiveHourPct)}% / mo ${rInt(metrics3.monthPct)}%`;
        }
        if (metrics3.quotaHigh5h) {
          return zh ? `${chPrefix}5h ${rInt(metrics3.fiveHourPct)}% \u504F\u7D27` : `${chPrefix}5h ${rInt(metrics3.fiveHourPct)}% tight`;
        }
        if (metrics3.monthHigh) {
          if (validNumber(metrics3.projectedMonthPct)) {
            return zh ? `\u6708 ${rInt(metrics3.monthPct)}%\u2192\u9884\u8BA1${rInt(metrics3.projectedMonthPct)}%` : `mo ${rInt(metrics3.monthPct)}%\u2192proj ${rInt(metrics3.projectedMonthPct)}%`;
          }
          return zh ? `\u6708 ${rInt(metrics3.monthPct)}% \u504F\u9AD8` : `mo ${rInt(metrics3.monthPct)}% high`;
        }
        return zh ? "\u989D\u5EA6\u504F\u7D27" : "Quota tight";
      }
      if (primary === "compact_focused") {
        return zh ? "\u4E34\u8FD1\u81EA\u52A8\u538B\u7F29" : "Near auto-compact";
      }
      const compCount = Number(metrics3.compactionCount) || 0;
      if (compCount > 0) return zh ? "\u5EFA\u8BAE\u65B0\u5F00" : "Start fresh";
      if (reasonCodes.includes("cold_cache_context_handoff")) return zh ? "\u5EFA\u8BAE\u65B0\u5F00" : "Start fresh";
      if (reasonCodes.includes("task_boundary_handoff")) return zh ? "\u9636\u6BB5\u5DF2\u6536\u53E3" : "Milestone done";
      return zh ? "\u4E34\u8FD1\u538B\u7F29" : "Near limit";
    }
    function warmthParts(metrics3, ctx, now, zh, working = false) {
      const lastReq = Number(ctx?.lastRequestAt) || Number(metrics3?.lastRequestAt) || 0;
      if (!(lastReq > 0)) return { base: zh ? "\u7F13\u5B58 \u2014" : "Cache \u2014", suffix: "" };
      const idleMs = Math.max(0, now - lastReq);
      const idleMin = Math.max(1, Math.round(idleMs / 6e4));
      const state = metrics3.cacheWarmthState;
      if (state === "warming") return { base: zh ? "\u7F13\u5B58\u5347\u6E29\u4E2D" : "cache warming", suffix: "" };
      if (working) {
        const activeSuffix = zh ? "\uFF08\u8FDB\u884C\u4E2D\uFF09" : " (active)";
        if (state === "warm") return { base: zh ? "\u7F13\u5B58\u70ED" : "cache warm", suffix: activeSuffix };
        if (state === "edge") return { base: zh ? "\u7F13\u5B58\u5C06\u51B7" : "cache edge", suffix: activeSuffix };
        if (state === "cool") return { base: zh ? "\u7F13\u5B58\u51B7" : "cache cold", suffix: activeSuffix };
        if (state === "broken") return { base: zh ? "\u7F13\u5B58\u5DF2\u5931\u6548" : "cache broken", suffix: "" };
        return { base: zh ? "\u7F13\u5B58\u672A\u6807\u5B9A" : "cache uncalibrated", suffix: "" };
      }
      if (state === "warm") {
        const suffix = idleMs >= 6e4 ? zh ? `\uFF08\u95F2 ${idleMin}\u5206\uFF09` : ` (idle ${idleMin}m)` : "";
        return { base: zh ? "\u7F13\u5B58\u70ED" : "cache warm", suffix };
      }
      if (state === "edge") return { base: zh ? "\u7F13\u5B58\u5C06\u51B7" : "cache edge", suffix: zh ? `\uFF08\u95F2 ${idleMin}\u5206\uFF09` : ` (idle ${idleMin}m)` };
      if (state === "cool") return { base: zh ? "\u7F13\u5B58\u5DF2\u51B7" : "cache cold", suffix: zh ? `\uFF08\u95F2 ${idleMin}\u5206\uFF09` : ` (idle ${idleMin}m)` };
      if (state === "broken") return { base: zh ? "\u7F13\u5B58\u5DF2\u5931\u6548" : "cache broken", suffix: "" };
      return { base: zh ? "\u7F13\u5B58\u672A\u6807\u5B9A" : "cache uncalibrated", suffix: "" };
    }
    function isWorkingSession(input) {
      if (input?.agentBusy === true) return true;
      if (input?.compactionPhase === "compacting" || input?.compactionPhase === "queued") return true;
      const ctx = input?.mainSummary?.context || {};
      const lastPromptAt = Number(ctx.lastTurnPromptAt) || 0;
      const lastEndedAt = Number(input?.mainSummary?.sessionMain?.lastEndedAt) || 0;
      return lastPromptAt > 0 && lastPromptAt > lastEndedAt;
    }
    function renderInlineBar(input, now) {
      if (!settings.composerDockEnabled) {
        removeBar();
        return;
      }
      const { assessment, channelLabel, edgeStartMs, cliffStartMs } = computeAssessment(input, now);
      const metrics3 = assessment.metrics || {};
      if (!(Number(metrics3.lastRequestAt) > 0)) {
        removeBar();
        return;
      }
      const compactionAt = Number(input.mainSummary?.context?.compactionAt) || 0;
      const ctx = input.mainSummary?.context || {};
      const suppressByCompaction = input.compactionPhase === "queued" || input.compactionPhase === "compacting" || compactionAt > 0 && now - compactionAt >= 0 && now - compactionAt < JUST_COMPACTED_HIDE_MS || compactionAt > 0 && validNumber(metrics3.tokenSampleAt) && Number(metrics3.tokenSampleAt) < compactionAt;
      const primary = assessment.primary || "none";
      if (primary === "none") ensureBoundaryVerificationFetched(input, metrics3);
      const showAlert = settings.reminderEnabled === true && !suppressByCompaction && primary !== "none" && primary !== "quota_only";
      const zh = isZh();
      const card = doc.querySelector(SELECTORS.composerCard);
      if (!card?.parentNode) {
        removeBar();
        return;
      }
      const bar = ensureBar();
      if (bar.parentNode !== card.parentNode || card.nextSibling !== bar) {
        card.parentNode.insertBefore(bar, card.nextSibling);
      }
      const compCount = Number(metrics3.compactionCount) || 0;
      const reasonCodes = assessment.reasonCodes || [];
      const idleMsForTip = Number(ctx.lastRequestAt) > 0 ? Math.max(0, now - Number(ctx.lastRequestAt)) : Number(metrics3.idleMs) || 0;
      const idleMinTip = Math.round(idleMsForTip / 6e4);
      const warmthZh = { warm: "\u7F13\u5B58\u70ED", edge: "\u7F13\u5B58\u5C06\u51B7", cool: "\u7F13\u5B58\u51B7", warming: "\u7F13\u5B58\u5347\u6E29\u4E2D", broken: "\u7F13\u5B58\u5DF2\u5931\u6548", na: "\u7F13\u5B58\u672A\u6807\u5B9A" };
      const warmthEn = { warm: "cache warm", edge: "cache edge", cool: "cache cool", warming: "cache warming", broken: "cache broken", na: "cache uncalibrated" };
      const reasonZh = reasonCodes.includes("task_boundary_handoff") ? "\u672C\u8F6E\u9A8C\u8BC1\u901A\u8FC7" : reasonCodes.includes("multi_compaction_handoff") ? `\u5DF2\u591A\u6B21\u538B\u7F29\uFF08${compCount} \u6B21\uFF09` : reasonCodes.includes("multi_compaction_carry_handoff") ? "\u5DF2\u591A\u6B21\u538B\u7F29\u4E14\u4E0A\u4E0B\u6587\u5DF2\u91CD\u65B0\u7D2F\u79EF" : reasonCodes.includes("cold_cache_context_handoff") ? "\u7F13\u5B58\u975E\u70ED\u4E14\u4E0A\u4E0B\u6587\u8F83\u5927" : metrics3.monthHigh && !metrics3.quotaHigh5h ? "\u672C\u6708\u989D\u5EA6\u9884\u8BA1\u8D85\u652F" : metrics3.quotaHigh5h ? "5h \u989D\u5EA6\u504F\u7D27" : reasonCodes.includes("quota_high_prep_handoff") ? "\u989D\u5EA6\u504F\u7D27" : "\u4E34\u8FD1\u538B\u7F29\u89E6\u53D1\u7EBF";
      const reasonEn = reasonCodes.includes("task_boundary_handoff") ? "Verified this turn" : reasonCodes.includes("multi_compaction_handoff") ? `Compacted multiple times (${compCount})` : reasonCodes.includes("multi_compaction_carry_handoff") ? "Compacted multiple times with rebuilt context" : reasonCodes.includes("cold_cache_context_handoff") ? "Cache not warm with large context" : metrics3.monthHigh || metrics3.quotaHigh5h ? "quota tight" : "Near compaction trigger";
      const freeTxt = validNumber(metrics3.freeSpace) ? formatBudgetTokens(Number(metrics3.freeSpace)) : "--";
      const p5Txt = validNumber(metrics3.fiveHourPct) ? `${Math.round(Number(metrics3.fiveHourPct))}%` : "--";
      const pmTxt = validNumber(metrics3.monthPct) ? `${Math.round(Number(metrics3.monthPct))}%` : "--";
      const projTxt = metrics3.monthHigh && validNumber(metrics3.projectedMonthPct) ? `\uFF08\u9884\u8BA1\u6708\u5E95 ${Math.round(Number(metrics3.projectedMonthPct))}%\uFF09` : "";
      const projEn = metrics3.monthHigh && validNumber(metrics3.projectedMonthPct) ? ` (proj ${Math.round(Number(metrics3.projectedMonthPct))}%)` : "";
      const quotaPrefix = channelLabel ? `${channelLabel} ` : "";
      const unprofiledZh = metrics3.unprofiledModel || metrics3.cacheWarmthState === "na" ? " \xB7 \u7F13\u5B58\u53C2\u6570\u672A\u6807\u5B9A\uFF0C\u53EF\u5728\u8BBE\u7F6E\u4E2D\u6D4B\u8BD5" : "";
      const unprofiledEn = metrics3.unprofiledModel || metrics3.cacheWarmthState === "na" ? " \xB7 cache profile uncalibrated" : "";
      const working = isWorkingSession(input);
      const parts = warmthParts(metrics3, ctx, now, zh, working);
      const compText = compCount > 0 ? zh ? `\u5DF2\u538B ${compCount} \u6B21` : `${compCount}x compacted` : zh ? "\u672A\u538B\u7F29" : "Not compacted";
      const actions = showAlert ? resolveBarActions(primary, assessment.secondary || "none") : [];
      buildBarStructure(showAlert ? actions.join("|") || "handoff" : "idle");
      const r = barRefs;
      r.warmthBaseText.nodeValue = parts.base;
      setText(r.warmthSuffix, parts.suffix);
      setText(r.tail, ` \xB7 ${compText}`);
      bar.dataset.warmth = metrics3.cacheWarmthState || "na";
      const colors = cacheWarmthColorPair({
        cacheWarmthState: metrics3.cacheWarmthState,
        idleMs: idleMsForTip,
        edgeStartMs,
        cliffStartMs
      });
      bar.style.setProperty("--kcm-warmth-light", colors.light);
      bar.style.setProperty("--kcm-warmth-dark", colors.dark);
      const compColors = compactionStatusColorPair({ compactionCount: compCount, actionable: showAlert });
      bar.style.setProperty("--kcm-comp-light", compColors.light);
      bar.style.setProperty("--kcm-comp-dark", compColors.dark);
      setText(r.feedback, feedbackText);
      r.feedback.style.display = feedbackText ? "" : "none";
      if (!showAlert) {
        bar.dataset.mode = "idle";
        bar.dataset.kind = "idle";
        bar.dataset.level = "0";
        bar.title = zh ? `${warmthZh[metrics3.cacheWarmthState] || "\u7F13\u5B58 \u2014"}\uFF08${working ? "\u8FDB\u884C\u4E2D" : `\u7A7A\u95F2 ${idleMinTip} \u5206\u949F`}\uFF09\xB7 \u5DF2\u538B ${compCount} \u6B21 \xB7 \u4E0A\u4E0B\u6587\u5DF2\u7528 ${metrics3.contextPercent ?? "--"}%\uFF08\u8DDD\u81EA\u52A8\u538B\u7F29\u89E6\u53D1\u7EBF\u4F59 ${freeTxt}\uFF0C\u975E\u7A97\u53E3\u7269\u7406\u5269\u4F59\uFF09 \xB7 ${quotaPrefix}5h ${p5Txt} / \u6708 ${pmTxt}${unprofiledZh}` : `${warmthEn[metrics3.cacheWarmthState] || "cache \u2014"} (${working ? "active" : `idle ${idleMinTip}m`}) \xB7 ${compCount} compactions \xB7 context ${metrics3.contextPercent ?? "--"}% (free to auto-compact ${freeTxt}) \xB7 ${quotaPrefix}5h ${p5Txt} / mo ${pmTxt}${unprofiledEn}`;
        return;
      }
      const level = metrics3.nearTrigger || metrics3.quotaHigh5h || metrics3.monthHigh ? "2" : "1";
      bar.dataset.mode = "alert";
      bar.dataset.level = level;
      bar.dataset.kind = primary;
      r.dot.dataset.tone = level === "2" ? "danger" : "warn";
      setText(r.headline, compactBarHeadline(primary, metrics3, reasonCodes, zh, channelLabel));
      setText(r.space, "");
      const longHeadline = barHeadline(primary, metrics3, reasonCodes, zh, channelLabel);
      bar.title = zh ? `${longHeadline} \xB7 ${reasonZh} \xB7 \u4E0A\u4E0B\u6587\u5DF2\u7528 ${metrics3.contextPercent ?? "--"}%\uFF08\u8DDD\u81EA\u52A8\u538B\u7F29\u89E6\u53D1\u7EBF\u4F59 ${freeTxt}\uFF0C\u975E\u7A97\u53E3\u7269\u7406\u5269\u4F59\uFF09 \xB7 \u5DF2\u538B ${compCount} \u6B21 \xB7 ${warmthZh[metrics3.cacheWarmthState] || "\u7F13\u5B58 \u2014"}${working ? "\uFF08\u8FDB\u884C\u4E2D\uFF09" : idleMinTip > 0 ? `\uFF08\u7A7A\u95F2 ${idleMinTip} \u5206\u949F\uFF09` : ""} \xB7 ${quotaPrefix}5h ${p5Txt} / \u6708 ${pmTxt}${projTxt}${unprofiledZh}` : `${longHeadline} \xB7 ${reasonEn} \xB7 context ${metrics3.contextPercent ?? "--"}% (free to auto-compact ${freeTxt}) \xB7 ${compCount} compactions \xB7 ${warmthEn[metrics3.cacheWarmthState] || "cache"}${working ? " (active)" : idleMinTip > 0 ? ` (idle ${idleMinTip}m)` : ""} \xB7 ${quotaPrefix}5h ${p5Txt} / mo ${pmTxt}${projEn}${unprofiledEn}`;
      for (const b of r.buttons) {
        b.el.onclick = null;
        b.el.disabled = false;
        if (b.act === "compact") {
          b.el.disabled = compactInFlight;
          setText(b.el, compactInFlight ? zh ? "\u6B63\u5728\u751F\u6210\u2026" : "Preparing\u2026" : zh ? "\u5B9A\u5411\u538B\u7F29" : "Focused /compact");
          b.el.onclick = (ev) => {
            ev?.stopPropagation?.();
            void compactFocusFlow(b.el).catch(() => {
            });
          };
        } else {
          b.el.disabled = handoffInFlight;
          setText(b.el, handoffInFlight ? zh ? "\u6B63\u5728\u751F\u6210\u4EA4\u63A5\u2026" : "Generating\u2026" : zh ? "\u751F\u6210\u4EA4\u63A5\u7A3F" : "Prepare handoff");
          b.el.onclick = (ev) => {
            ev?.stopPropagation?.();
            void prepareHandoffFlow("prepare", b.el).catch(() => {
            });
          };
        }
      }
      setText(r.feedback, feedbackText);
      r.feedback.style.display = feedbackText ? "" : "none";
    }
    function renderFooters() {
      const owned = `.kcm-uc-turn${ownedSelector}`;
      if (!settings.footerCostEnabled && !settings.footerSubTokensEnabled) {
        for (const node of doc.querySelectorAll(owned)) node.remove();
        return;
      }
      const sessionId = String(lastInput?.sessionId || "");
      if (!sessionId) {
        for (const node of doc.querySelectorAll(owned)) node.remove();
        return;
      }
      const source = lastInput.mainSummary ? { ...lastInput.mainSummary, liveTurn: lastInput.liveTurn || lastInput.mainSummary.liveTurn || null } : lastInput.liveTurn ? { liveTurn: lastInput.liveTurn } : null;
      const index = buildTurnFooterIndex(source, sessionId);
      const locale = getLocale2();
      for (const anchor of doc.querySelectorAll(SELECTORS.turnAnchor)) {
        const footer = anchor.querySelector(SELECTORS.turnFooter);
        if (!footer) continue;
        const turnId = String(anchor.getAttribute("data-turn-id") || anchor.dataset.turnId || "");
        let span = footer.querySelector(`:scope > ${owned}`);
        if (!turnId) {
          span?.remove();
          continue;
        }
        const result = resolveTurnFooterText(index, sessionId, turnId, {
          activationAt: validNumber(lastInput.activationAt) ? Number(lastInput.activationAt) : 0,
          includeHistoryCost: settings.footerIncludeHistoryCost,
          settings,
          locale
        });
        if (!result) {
          span?.remove();
          continue;
        }
        if (!span) {
          span = makeElement(doc, "span", "kcm-uc-turn");
          span.dataset.kcmUcOwner = ownerId;
          span.setAttribute("role", "note");
          footer.appendChild(span);
        }
        const signature = JSON.stringify([result.text, result.title, result.kind]);
        if (span.dataset.kcmUcSig === signature) continue;
        setText(span, result.text);
        span.setAttribute("title", result.title);
        span.setAttribute("data-kind", result.kind);
        span.dataset.kcmUcSig = signature;
      }
    }
    async function getFactsWithFallback(deep = false, sessionIdOverride) {
      const startSessionId = String(sessionIdOverride !== void 0 ? sessionIdOverride : lastInput?.sessionId || "");
      const fetcher = lastInput?.getHandoffFacts || options.getHandoffFacts;
      if (typeof fetcher !== "function") {
        return { facts: emptyFacts(), wirePath: "", sessionTitle: "", usedFallback: true, readFailed: true, startSessionId };
      }
      let timeoutId = null;
      const timeoutMs = deep ? FACTS_TIMEOUT_MS_DEEP : FACTS_TIMEOUT_MS;
      const timeoutPromise = new Promise((resolve) => {
        timeoutId = setTimeout(() => resolve(null), timeoutMs);
      });
      try {
        const raw = await Promise.race([
          Promise.resolve().then(() => deep ? fetcher(startSessionId, { deep: true }) : fetcher(startSessionId)).catch(() => null),
          timeoutPromise
        ]);
        if (!raw || typeof raw !== "object") {
          return { facts: emptyFacts(), wirePath: "", sessionTitle: "", usedFallback: true, readFailed: true, startSessionId };
        }
        const factsObj = raw.facts && typeof raw.facts === "object" ? raw.facts : raw;
        const str = (v) => typeof v === "string" ? v : "";
        const arrStr = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
        const numOrNull = (v) => v !== null && v !== void 0 && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
        const lvf = factsObj.lastVerifyFact && typeof factsObj.lastVerifyFact === "object" && !Array.isArray(factsObj.lastVerifyFact) ? factsObj.lastVerifyFact : null;
        const summarySec = factsObj.summarySections && typeof factsObj.summarySections === "object" && !Array.isArray(factsObj.summarySections) ? factsObj.summarySections : {};
        const facts = {
          goal: str(factsObj.goal),
          initialGoal: str(factsObj.initialGoal),
          unansweredLatestUser: str(factsObj.unansweredLatestUser),
          constraints: arrStr(factsObj.constraints),
          decisions: arrStr(factsObj.decisions),
          doNotRepeat: arrStr(factsObj.doNotRepeat),
          editedFiles: Array.isArray(factsObj.editedFiles) ? factsObj.editedFiles : [],
          referenceDocs: Array.isArray(factsObj.referenceDocs) ? factsObj.referenceDocs : [],
          codeFiles: Array.isArray(factsObj.codeFiles) ? factsObj.codeFiles : [],
          commands: Array.isArray(factsObj.commands) ? factsObj.commands.map((c) => ({ ...c && typeof c === "object" ? c : {} })) : [],
          openTodos: Array.isArray(factsObj.openTodos) ? factsObj.openTodos.map((t2) => ({ title: str(t2?.title), status: t2?.status === "in_progress" ? "in_progress" : "pending" })) : [],
          todoTotalCount: Number(factsObj.todoTotalCount) || 0,
          hasTodoSnapshot: factsObj.hasTodoSnapshot === true,
          compactionSummary: str(factsObj.compactionSummary),
          compactionSummaryRaw: str(factsObj.compactionSummaryRaw),
          compactionAt: Number(factsObj.compactionAt) || 0,
          compactionEventAt: Number(factsObj.compactionEventAt) || 0,
          summarySections: {
            goal: str(summarySec.goal),
            done: str(summarySec.done),
            next: str(summarySec.next),
            todo: arrStr(summarySec.todo)
          },
          lastVerifyFact: lvf ? {
            command: str(lvf.command),
            completed: lvf.completed === true,
            failed: lvf.failed === true,
            isVerify: lvf.isVerify === true,
            passCount: numOrNull(lvf.passCount),
            failCount: numOrNull(lvf.failCount),
            exitCode: Number.isInteger(lvf.exitCode) ? lvf.exitCode : null,
            time: Number(lvf.time) || 0,
            resultTime: Number(lvf.resultTime) || 0
          } : null,
          lastCodeEditAt: Number(factsObj.lastCodeEditAt) || 0,
          lastTodoAt: Number(factsObj.lastTodoAt) || 0,
          lastSubstantiveUserAt: Number(factsObj.lastSubstantiveUserAt) || 0,
          windowReachedHead: factsObj.windowReachedHead === true,
          ledgerRuleLines: arrStr(factsObj.ledgerRuleLines),
          userRequirementLines: arrStr(factsObj.userRequirementLines),
          turnSummaries: arrStr(factsObj.turnSummaries),
          skillsUsed: arrStr(factsObj.skillsUsed),
          orientCommands: arrStr(factsObj.orientCommands),
          scanRangeText: str(factsObj.scanRangeText || raw.scanRangeText),
          assistantNotes: Array.isArray(factsObj.assistantNotes) ? factsObj.assistantNotes : [],
          skippedBadLines: Number(factsObj.skippedBadLines) || 0,
          handoffEvidence: normalizeHandoffEvidence(factsObj.handoffEvidence)
        };
        const usedFallback = !facts.goal && !facts.editedFiles.length && !facts.commands.length;
        const readFailed = raw.readFailed === true || factsObj.readFailed === true;
        return {
          facts,
          wirePath: typeof raw.wirePath === "string" ? raw.wirePath : "",
          sessionTitle: typeof raw.sessionTitle === "string" ? raw.sessionTitle : "",
          usedFallback,
          readFailed,
          startSessionId
        };
      } finally {
        if (timeoutId !== null) clearTimeout(timeoutId);
      }
    }
    async function copyText(text) {
      try {
        return Boolean(await writeClipboard(doc, doc?.defaultView || globalThis, text, clipboardWrite));
      } catch {
        return false;
      }
    }
    function saveLastHandoff(sessionId, text, mode) {
      try {
        storage2?.setItem(UC_LAST_HANDOFF_KEY, JSON.stringify({
          sessionId: String(sessionId || ""),
          text: String(text || ""),
          mode: String(mode || ""),
          savedAt: nowFn()
        }));
      } catch {
      }
    }
    function defaultDownloadText(text, filename) {
      const win = doc?.defaultView || globalThis;
      const BlobCtor = win.Blob || globalThis.Blob;
      const urlApi = win.URL || globalThis.URL;
      if (!BlobCtor || !urlApi?.createObjectURL) return;
      const blob = new BlobCtor([text], { type: "text/markdown;charset=utf-8" });
      const url = urlApi.createObjectURL(blob);
      try {
        const a = doc.createElement("a");
        a.href = url;
        a.download = filename;
        a.style.display = "none";
        (doc.body || doc.documentElement).appendChild(a);
        a.click?.();
        a.remove?.();
      } finally {
        try {
          urlApi.revokeObjectURL?.(url);
        } catch {
        }
      }
    }
    function onHandoffDocKeydown(event2) {
      if (event2.key === "Escape") {
        event2.stopPropagation?.();
        closeHandoffCard();
      }
    }
    function onHandoffDocPointerdown(event2) {
      if (!handoffCardEl) return;
      if (handoffCardEl.contains(event2.target)) return;
      closeHandoffCard();
    }
    function closeHandoffCard() {
      handoffCardRefreshGen += 1;
      if (doc && handoffListenersOn) {
        doc.removeEventListener("keydown", onHandoffDocKeydown, true);
        doc.removeEventListener("pointerdown", onHandoffDocPointerdown, true);
        handoffListenersOn = false;
      }
      handoffCardEl?.remove();
      handoffCardEl = null;
    }
    function openHandoffCard({ text, mode, copied, usedFallback, meta }) {
      if (handoffCardEl) closeHandoffCard();
      if (!doc?.body) return;
      const cardGen = ++handoffCardRefreshGen;
      const zh = isZh();
      const card = makeElement(doc, "div", "kcm-uc-handoff-card");
      card.dataset.kcmUcOwner = ownerId;
      card.setAttribute("role", "dialog");
      card.setAttribute("aria-modal", "false");
      card.setAttribute("aria-label", zh ? "\u4EA4\u63A5\u6587\u6863\u9884\u89C8" : "Handoff document preview");
      const head = makeElement(doc, "div", "kcm-uc-handoff-head");
      const title = makeElement(doc, "div", "kcm-uc-handoff-title", zh ? "\u4EA4\u63A5\u6587\u6863" : "Handoff document");
      const closeBtn = makeButton(doc, "kcm-uc-handoff-close", "\xD7");
      closeBtn.setAttribute("aria-label", zh ? "\u5173\u95ED\u9884\u89C8" : "Close preview");
      closeBtn.onclick = () => closeHandoffCard();
      head.append(title, closeBtn);
      const guide = makeElement(doc, "div", "kcm-uc-handoff-guide");
      const updateGuide = (copiedNow, fallbackNow, state = "initial") => {
        const parts = [];
        parts.push(zh ? "\u672C\u5730\u751F\u6210\uFF0C\u672A\u6539\u8F93\u5165\u6846\u3002\u53EF\u53BB\u65B0\u4F1A\u8BDD\u624B\u52A8\u7C98\u8D34\u53D1\u9001\uFF0C\u6216\u7B49\u989D\u5EA6\u6062\u590D\u540E\u518D\u7EE7\u7EED\u3002" : "Generated locally; composer untouched. Paste into a new session manually, or resume after quota resets.");
        if (state === "refreshFailed") {
          parts.push(zh ? "\u8BFB\u53D6\u65E5\u5FD7\u5931\u8D25\uFF0C\u6B63\u6587\u4E0E\u5B58\u6863\u4FDD\u6301\u4E0D\u53D8\u3002" : "Log read failed \u2014 text and saved copy unchanged.");
        } else if (state === "refreshed") {
          parts.push(zh ? "\u5DF2\u5237\u65B0\u6B63\u6587\uFF08\u672A\u590D\u5236\u6216\u4E0B\u8F7D\uFF09\u3002" : "Refreshed (not copied/downloaded).");
        } else if (state === "copyOk" || state === "initial" && copiedNow) {
          parts.push(zh ? "\u5DF2\u590D\u5236\u5230\u526A\u8D34\u677F\u3002" : "Copied to clipboard.");
        } else if (state === "copyFail" || state === "initial" && !copiedNow) {
          parts.push(zh ? "\u590D\u5236\u672A\u6210\u529F\uFF1A\u8BF7\u70B9\u300C\u590D\u5236\u5168\u6587\u300D\u6216\u300C\u4E0B\u8F7D .md\u300D\u3002" : "Auto-copy failed: use Copy All or Download .md.");
        }
        if (fallbackNow) parts.push(zh ? "\u63D0\u793A\uFF1A\u672A\u8BFB\u5230\u5C3E\u90E8\u7EC6\u8282\u951A\u70B9\uFF0C\u5F53\u524D\u4E3A\u7B80\u7248\u3002" : "Note: detail anchors unavailable, simplified draft.");
        setText(guide, parts.join(" "));
      };
      updateGuide(copied, usedFallback, "initial");
      const ta = makeElement(doc, "textarea", "kcm-uc-handoff-text");
      ta.value = text;
      ta.spellcheck = false;
      const actions = makeElement(doc, "div", "kcm-uc-handoff-actions");
      const copyBtn = makeButton(doc, "kcm-uc-handoff-btn kcm-uc-handoff-copy", zh ? "\u590D\u5236\u5168\u6587" : "Copy all");
      const downloadBtn = makeButton(doc, "kcm-uc-handoff-btn kcm-uc-handoff-download", zh ? "\u4E0B\u8F7D .md" : "Download .md");
      const refreshBtn = makeButton(doc, "kcm-uc-handoff-btn kcm-uc-handoff-refresh", zh ? "\u5237\u65B0\u6570\u636E" : "Refresh data");
      copyBtn.onclick = async () => {
        const ok = await copyText(ta.value);
        setText(copyBtn, ok ? zh ? "\u5DF2\u590D\u5236 \u2713" : "Copied \u2713" : zh ? "\u590D\u5236\u672A\u6210\u529F" : "Copy failed");
        updateGuide(ok, usedFallback, ok ? "copyOk" : "copyFail");
        scheduleTimer("copyReset", FEEDBACK_CLEAR_MS, () => {
          if (copyBtn.isConnected) setText(copyBtn, zh ? "\u590D\u5236\u5168\u6587" : "Copy all");
        });
      };
      downloadBtn.onclick = () => {
        const fn = typeof options.downloadText === "function" ? options.downloadText : defaultDownloadText;
        const sidPart = String(meta?.sessionId || "session").replace(/^session_/, "").slice(0, 12) || "session";
        try {
          fn(ta.value, `${HANDOFF_DOWNLOAD_BASENAME}-${sidPart}.md`);
        } catch {
        }
      };
      refreshBtn.onclick = async () => {
        if (refreshBtn.disabled || handoffCardEl !== card) return;
        const genAtClick = flowGen;
        const cardGenAtClick = cardGen;
        const sidAtClick = String(meta?.sessionId || "");
        if (!sidAtClick || String(lastInput?.sessionId || "") !== sidAtClick) return;
        refreshBtn.disabled = true;
        try {
          const got = await getFactsWithFallback(true, sidAtClick);
          if (disposed || genAtClick !== flowGen || cardGenAtClick !== handoffCardRefreshGen || handoffCardEl !== card || !card.isConnected || String(lastInput?.sessionId || "") !== sidAtClick) return;
          if (got.readFailed === true) {
            updateGuide(false, false, "refreshFailed");
            return;
          }
          const newText = buildLocalHandoffCard({
            facts: got.facts,
            sessionTitle: got.sessionTitle || meta?.sessionTitle || "",
            sessionId: sidAtClick,
            wirePath: got.wirePath || meta?.wirePath || ""
          });
          ta.value = newText;
          saveLastHandoff(sidAtClick, newText, mode);
          updateGuide(false, got.usedFallback, "refreshed");
        } catch {
          if (!disposed && handoffCardEl === card && card.isConnected) updateGuide(false, false, "refreshFailed");
        } finally {
          if (refreshBtn.isConnected && handoffCardEl === card) refreshBtn.disabled = false;
        }
      };
      actions.append(refreshBtn, downloadBtn, copyBtn);
      card.append(head, guide, ta, actions);
      doc.body.appendChild(card);
      handoffCardEl = card;
      if (!handoffListenersOn && doc) {
        doc.addEventListener("keydown", onHandoffDocKeydown, true);
        doc.addEventListener("pointerdown", onHandoffDocPointerdown, true);
        handoffListenersOn = true;
      }
    }
    async function prepareHandoffFlow(mode = "prepare", _triggerBtn = null) {
      if (disposed || handoffInFlight) return;
      const gen = flowGen;
      const startSessionId = String(lastInput?.sessionId || "");
      handoffInFlight = true;
      try {
        if (lastInput) renderDom(lastInput);
        const got = await getFactsWithFallback(true);
        if (disposed || gen !== flowGen) return;
        if (String(lastInput?.sessionId || "") !== startSessionId || got.startSessionId !== startSessionId) return;
        if (got.readFailed === true) {
          const zhFail = isZh();
          feedbackText = zhFail ? "\u8BFB\u53D6\u65E5\u5FD7\u5931\u8D25\uFF0C\u672A\u6539\u52A8\u526A\u8D34\u677F\u4E0E\u4EA4\u63A5\u7A3F" : "Log read failed \u2014 clipboard and handoff untouched";
          scheduleTimer("feedback", FEEDBACK_CLEAR_MS, () => {
            feedbackText = "";
            if (lastInput) renderDom(lastInput);
          });
          return;
        }
        const sessionTitle = got.sessionTitle || lastInput?.sessionTitle || "";
        const text = buildLocalHandoffCard({
          facts: got.facts,
          sessionTitle,
          sessionId: startSessionId,
          wirePath: got.wirePath || ""
        });
        const copied = await copyText(text);
        if (disposed || gen !== flowGen || String(lastInput?.sessionId || "") !== startSessionId) return;
        saveLastHandoff(startSessionId, text, mode);
        const zh = isZh();
        if (copied) {
          feedbackText = zh ? got.usedFallback ? "\u5DF2\u751F\u6210\u7B80\u7248\u4EA4\u63A5\u5E76\u590D\u5236\uFF08\u672A\u8BFB\u5230\u5C3E\u90E8\u7EC6\u8282\u951A\u70B9\uFF09" : "\u5DF2\u751F\u6210\u5E76\u590D\u5236\u4EA4\u63A5\u6587\u6863\uFF08\u672A\u6539\u8F93\u5165\u6846\u3001\u672A\u81EA\u52A8\u65B0\u5F00\uFF09" : got.usedFallback ? "Simplified handoff copied (detail anchors unavailable)" : "Handoff doc generated & copied (composer untouched)";
        } else {
          feedbackText = zh ? "\u590D\u5236\u672A\u6210\u529F\uFF0C\u8BF7\u70B9\u9884\u89C8\u5361\u5185\u300C\u590D\u5236\u5168\u6587\u300D\u6216\u300C\u4E0B\u8F7D .md\u300D" : "Copy failed \u2014 use Copy all or Download .md in preview";
        }
        openHandoffCard({
          text,
          mode,
          copied,
          usedFallback: got.usedFallback,
          meta: { sessionId: startSessionId, sessionTitle, wirePath: got.wirePath || "" }
        });
        scheduleTimer("feedback", FEEDBACK_CLEAR_MS, () => {
          feedbackText = "";
          if (lastInput) renderDom(lastInput);
        });
      } finally {
        if (gen === flowGen) {
          handoffInFlight = false;
          if (!disposed && lastInput) renderDom(lastInput);
        }
      }
    }
    async function compactFocusFlow(_triggerBtn = null) {
      if (disposed || compactInFlight) return;
      const gen = flowGen;
      const startSessionId = String(lastInput?.sessionId || "");
      const composerAtStart = doc?.querySelector?.(SELECTORS.composerCard) || null;
      compactInFlight = true;
      try {
        if (lastInput) renderDom(lastInput);
        const got = await getFactsWithFallback(true);
        if (disposed || gen !== flowGen || String(lastInput?.sessionId || "") !== startSessionId) return;
        if (got.readFailed === true) {
          const zhFail = isZh();
          feedbackText = zhFail ? "\u8BFB\u53D6\u65E5\u5FD7\u5931\u8D25\uFF0C\u672A\u586B\u5165\u538B\u7F29\u8349\u7A3F" : "Log read failed \u2014 no /compact draft inserted";
          scheduleTimer("feedback", FEEDBACK_CLEAR_MS, () => {
            feedbackText = "";
            if (lastInput) renderDom(lastInput);
          });
          return;
        }
        const prompt = buildCompactDraft({
          goal: got.facts.goal,
          editedFiles: got.facts.editedFiles,
          constraints: got.facts.constraints,
          locale: getLocale2()
        });
        const composerChanged = composerAtStart && (!composerAtStart.isConnected || doc.querySelector(SELECTORS.composerCard) !== composerAtStart);
        let res;
        if (composerChanged) {
          let copied = false;
          try {
            copied = await writeClipboard(doc, doc?.defaultView || globalThis, prompt, clipboardWrite);
          } catch {
            copied = false;
          }
          res = { mode: "clipboard", copied };
        } else {
          res = await insertCompactDraft({ doc, text: prompt, clipboardWrite });
        }
        if (disposed || gen !== flowGen || String(lastInput?.sessionId || "") !== startSessionId) return;
        const zh = isZh();
        if (res?.mode === "insert") {
          feedbackText = zh ? got.usedFallback ? "\u5DF2\u586B\u5165\u57FA\u7840\u538B\u7F29\u8349\u7A3F\uFF08\u672A\u8BFB\u5230\u7EC6\u8282\u951A\u70B9\uFF09\uFF0C\u786E\u8BA4\u540E\u53D1\u9001" : "\u5DF2\u586B\u5165\u5B9A\u5411\u538B\u7F29\u8349\u7A3F\uFF0C\u786E\u8BA4\u540E\u53D1\u9001\uFF08\u4E0D\u81EA\u52A8\u53D1\u9001\uFF09" : got.usedFallback ? "Draft filled (anchors unavailable), review before sending" : "Focused /compact draft filled \u2014 review and send";
        } else if (res?.mode === "clipboard" && res?.copied !== false) {
          feedbackText = zh ? "\u539F\u8349\u7A3F\u5DF2\u4FDD\u7559\uFF0C\u5B9A\u5411\u538B\u7F29\u6307\u4EE4\u5DF2\u590D\u5236" : "Composer untouched \u2014 prompt copied";
        } else {
          feedbackText = zh ? "\u590D\u5236\u672A\u6210\u529F\uFF0C\u8BF7\u624B\u52A8\u8F93\u5165 /compact" : "Copy failed \u2014 type /compact manually";
        }
        scheduleTimer("feedback", FEEDBACK_CLEAR_MS, () => {
          feedbackText = "";
          if (lastInput) renderDom(lastInput);
        });
      } finally {
        if (gen === flowGen) {
          compactInFlight = false;
          if (!disposed && lastInput) renderDom(lastInput);
        }
      }
    }
    function renderDom(input) {
      if (disposed || !doc || !input || !anyEnabled()) return;
      ensureWidgetStyles(doc);
      renderFooters();
      const now = Number.isFinite(input.now) ? input.now : nowFn();
      renderInlineBar(input, now);
    }
    function invalidateAsyncFlows() {
      flowGen += 1;
      boundaryFetchGen += 1;
      for (const timer of pendingFlowTimers) clearTimeout(timer);
      pendingFlowTimers.clear();
      clearTimer("feedback");
      boundaryVerifyCache = { key: "", signal: false, fetchedAt: 0, failed: false, inFlight: false };
      handoffInFlight = false;
      compactInFlight = false;
      closeHandoffCard();
    }
    function syncObserver() {
      if (disposed || !doc) return;
      if (!anyEnabled()) {
        observer?.disconnect();
        observer = null;
        clearAllTimers();
        for (const node of doc.querySelectorAll(`.kcm-uc-turn${ownedSelector}`)) node.remove();
        removeBar();
        invalidateAsyncFlows();
        return;
      }
      if (observer) return;
      const MutationObserverClass = doc.defaultView?.MutationObserver || globalThis.MutationObserver;
      if (!MutationObserverClass) return;
      observer = new MutationObserverClass((records) => {
        if (disposed || !anyEnabled()) return;
        if (Array.isArray(records) && records.length > 0 && !records.some((rec) => !isOwnDomTarget(rec?.target))) return;
        if (timers.debounce !== null) return;
        timers.debounce = setTimeout(() => {
          timers.debounce = null;
          if (!disposed && anyEnabled() && lastInput) renderDom(lastInput);
        }, 150);
      });
      const root = doc.body || doc.documentElement;
      if (root) observer.observe(root, { childList: true, subtree: true });
    }
    function update(input) {
      if (disposed || !input || typeof input !== "object") return;
      if (lastInput && input.sessionId !== void 0 && String(input.sessionId || "") !== String(lastInput.sessionId || "")) {
        invalidateAsyncFlows();
        feedbackText = "";
      }
      lastInput = { ...lastInput, ...input };
      if (input.settings) settings = normalizeUcSettings({ ...settings, ...input.settings });
      syncObserver();
      if (anyEnabled()) renderDom(lastInput);
    }
    function setSettings(next) {
      if (disposed) return { ...settings };
      settings = normalizeUcSettings({ ...settings, ...next && typeof next === "object" ? next : {} });
      saveUcSettings(settings, storage2);
      if (!anyEnabled()) clearAllTimers();
      syncObserver();
      if (anyEnabled() && lastInput) renderDom(lastInput);
      else if (!anyEnabled()) {
        removeBar();
        invalidateAsyncFlows();
      }
      return { ...settings };
    }
    function getSettings() {
      return { ...settings };
    }
    function getStats() {
      return {
        activeTimers: Object.values(timers).filter((timer) => timer !== null).length,
        hasObserver: Boolean(observer),
        footerNodes: doc?.querySelectorAll(`.kcm-uc-turn${ownedSelector}`).length || 0,
        inlineBarMounted: Boolean(barEl?.isConnected),
        handoffCardOpen: Boolean(handoffCardEl?.isConnected),
        handoffInFlight: Boolean(handoffInFlight || compactInFlight)
      };
    }
    function dispose() {
      if (disposed) return;
      invalidateAsyncFlows();
      disposed = true;
      observer?.disconnect();
      observer = null;
      clearAllTimers();
      for (const node of doc?.querySelectorAll(`.kcm-uc-turn${ownedSelector}`) || []) node.remove();
      removeBar();
      lastInput = null;
    }
    syncObserver();
    return { update, setSettings, getSettings, dispose, getStats };
  }

  // src/usage-center/entry.js
  init_metrics();
  init_i18n();
  init_format();
  init_pricing();
  init_panel_state();
  init_quota_accounts_visibility();

  // src/usage-center/today-summary.js
  init_metrics();
  function buildTodayOverviewFromMerged(merged, dayKey, { now = Date.now() } = {}) {
    const b = Array.isArray(merged?.rangeKpis?.b) ? merged.rangeKpis.b : [0, 0, 0, 0];
    const b0 = Number(b[0]) || 0;
    const b1 = Number(b[1]) || 0;
    const b2 = Number(b[2]) || 0;
    const b3 = Number(b[3]) || 0;
    const ds = merged?.todayDeepseek || {};
    return {
      dayKey,
      totalTokens: b0 + b1 + b2 + b3,
      newTokens: b0 + b2 + b3,
      uncachedInput: b0,
      cacheRead: b1,
      cacheWrite: b2,
      output: b3,
      dsCostNano: Number(ds.costNano) || 0,
      dsCalls: Number(ds.calls) || 0,
      loading: false,
      updatedAt: now
    };
  }
  function computeTodayOverview(controller, now = Date.now(), loading = false) {
    const dayKey = usageDayKey(new Date(now));
    if (loading || !controller || typeof controller.getMerged !== "function") {
      return {
        dayKey,
        totalTokens: 0,
        newTokens: 0,
        uncachedInput: 0,
        cacheRead: 0,
        cacheWrite: 0,
        output: 0,
        dsCostNano: 0,
        dsCalls: 0,
        loading: true,
        updatedAt: now
      };
    }
    const merged = controller.getMerged({ fromDay: dayKey, toDay: dayKey, todayKey: dayKey });
    return buildTodayOverviewFromMerged(merged, dayKey, { now });
  }
  function resolveTodayOverviewSnapshot(nextOverview, prevOverview) {
    if (nextOverview?.loading === true && prevOverview && prevOverview.loading !== true && prevOverview.dayKey === nextOverview.dayKey) {
      return prevOverview;
    }
    return nextOverview;
  }

  // src/usage-center/entry.js
  init_reminder();

  // src/usage-center/model-channel-source.js
  init_contracts();
  var MODEL_ROW_PREFIXES = Object.freeze(["provider:", "recent:", "search:"]);
  var OPEN_CHECK_PRIORITY = Object.freeze(["provider:", "recent:"]);
  function aliasFromDropdownRowKey(rowKey) {
    if (typeof rowKey !== "string" || !rowKey) return "";
    for (const prefix of MODEL_ROW_PREFIXES) {
      if (rowKey.startsWith(prefix)) {
        const rest = rowKey.slice(prefix.length);
        return rest.length ? rest : "";
      }
    }
    return "";
  }
  function isValidChannelAlias(alias, knownAliases) {
    if (typeof alias !== "string" || !alias || /[\u0000-\u001f\u007f]/.test(alias)) return false;
    const slash = alias.indexOf("/");
    if (slash <= 0 || slash === alias.length - 1) return false;
    if (Array.isArray(knownAliases) && knownAliases.length > 0) return knownAliases.includes(alias);
    return true;
  }
  function readOpenDropdownAlias(doc, { isKnown } = {}) {
    if (!doc || typeof doc.querySelectorAll !== "function") return "";
    const rows = Array.from(doc.querySelectorAll(SELECTORS.modelDropdownChecked) || []);
    const check = typeof isKnown === "function" ? isKnown : () => true;
    for (const prefix of OPEN_CHECK_PRIORITY) {
      for (const row of rows) {
        const key = row?.getAttribute?.("data-row-key");
        if (typeof key !== "string" || !key.startsWith(prefix)) continue;
        const alias = aliasFromDropdownRowKey(key);
        if (alias && check(alias)) return alias;
      }
    }
    return "";
  }

  // src/panel-app/cache-probe-http.js
  function normalizeKapOrigin2(value) {
    const raw = String(value || "").trim();
    if (!raw) throw new Error("\u672C\u5730\u670D\u52A1\u5730\u5740\u4E3A\u7A7A\uFF0C\u65E0\u6CD5\u8BFB\u53D6\u6A21\u578B\u51ED\u8BC1");
    let url;
    try {
      url = new URL(raw);
    } catch {
      throw new Error("\u672C\u5730\u670D\u52A1\u5730\u5740\u683C\u5F0F\u65E0\u6548");
    }
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname) || url.username || url.password || url.search || url.hash || url.pathname && url.pathname !== "/") {
      throw new Error("\u672C\u5730\u670D\u52A1\u5730\u5740\u5FC5\u987B\u662F\u65E0\u8DEF\u5F84\u7684\u56DE\u73AF http \u5730\u5740");
    }
    return url.origin;
  }
  function timeoutController(ms, externalSignal) {
    const ctrl = new AbortController();
    let timer = null;
    let rejectPromise = null;
    const promise = new Promise((_, reject) => {
      rejectPromise = reject;
      timer = setTimeout(() => {
        const timeoutError = new Error("\u8BF7\u6C42\u8D85\u65F6");
        timeoutError.name = "TimeoutError";
        try {
          ctrl.abort(timeoutError);
        } catch {
        }
        reject(timeoutError);
      }, ms);
    });
    const onExternalAbort = () => {
      const abortError = new Error("\u8BF7\u6C42\u5DF2\u53D6\u6D88");
      abortError.name = "AbortError";
      try {
        ctrl.abort(externalSignal?.reason || abortError);
      } catch {
      }
      rejectPromise?.(abortError);
    };
    if (externalSignal) {
      if (externalSignal.aborted) onExternalAbort();
      else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
    return {
      signal: ctrl.signal,
      promise,
      clear: () => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
      }
    };
  }
  async function runWithTimeout(ms, externalSignal, task) {
    const t2 = timeoutController(ms, externalSignal);
    try {
      return await Promise.race([task(t2.signal), t2.promise]);
    } finally {
      t2.clear();
    }
  }
  function createCacheProbeTransport(options = {}) {
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    const defaultTimeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 6e4;
    const rawBase = options.baseUrl !== void 0 ? options.baseUrl : globalThis.__kcmKapOrigin || "";
    function kapOrigin() {
      return normalizeKapOrigin2(rawBase);
    }
    async function kapJson(path) {
      const origin = kapOrigin();
      try {
        return await runWithTimeout(15e3, null, async (signal) => {
          const res = await fetchImpl(`${origin}${path}`, {
            method: "GET",
            headers: { Accept: "application/json" },
            signal
          });
          if (!res || res.ok !== true) throw new Error("HTTP " + (res?.status ?? 0));
          const body = await res.json();
          return body && typeof body === "object" && "data" in body ? body.data : body;
        });
      } catch (err) {
        const msg = String(err?.message || "");
        if (/^HTTP \d+$/.test(msg) || msg.startsWith("\u672C\u5730\u670D\u52A1\u5730\u5740")) throw err;
        throw new Error("\u672C\u5730\u670D\u52A1\u8BF7\u6C42\u5931\u8D25");
      }
    }
    async function readDetailById(id) {
      return kapJson("/api/v1/providers/" + encodeURIComponent(String(id)));
    }
    async function resolveProviderInfo(aliasPrefix) {
      const prefix = String(aliasPrefix || "").trim();
      if (!prefix) return null;
      kapOrigin();
      let realId = "";
      try {
        const listData = await kapJson("/api/v1/providers");
        const items = Array.isArray(listData) ? listData : Array.isArray(listData?.items) ? listData.items : [];
        const exact = items.find((it) => String(it?.id || "") === prefix);
        const ci = exact || items.find((it) => String(it?.id || "").toLowerCase() === prefix.toLowerCase());
        if (ci) realId = String(ci.id);
      } catch {
      }
      let detail = null;
      if (realId) {
        try {
          detail = await readDetailById(realId);
        } catch {
          detail = null;
        }
      }
      if (!detail) {
        try {
          detail = await readDetailById(prefix);
        } catch {
          detail = null;
        }
      }
      if (!detail || typeof detail !== "object") return null;
      const apiKey = typeof detail.api_key === "string" ? detail.api_key : "";
      return {
        id: String(detail.id || realId || prefix),
        type: String(detail.type || ""),
        baseUrl: String(detail.base_url || ""),
        hasApiKey: detail.has_api_key !== false && apiKey.length > 0,
        apiKey
      };
    }
    async function sendProbeChat({ providerId, modelId, promptText, maxTokens = 16, signal: externalSignal } = {}) {
      if (!providerId || !modelId || !promptText) throw new Error("\u63A2\u9488\u8BF7\u6C42\u53C2\u6570\u4E0D\u5B8C\u6574");
      if (externalSignal?.aborted) throw new Error("\u63A2\u9488\u8BF7\u6C42\u5DF2\u53D6\u6D88");
      const detail = await readDetailById(providerId);
      if (externalSignal?.aborted) throw new Error("\u63A2\u9488\u8BF7\u6C42\u5DF2\u53D6\u6D88");
      const rawKey = typeof detail?.api_key === "string" ? detail.api_key : "";
      if (!rawKey) throw new Error("\u672A\u8BFB\u53D6\u5230\u8BE5 provider \u7684 API Key");
      if (String(detail?.type || "") === "anthropic") throw new Error("anthropic \u534F\u8BAE\u6682\u4E0D\u652F\u6301\u81EA\u52A8\u7F13\u5B58\u63A2\u9488");
      const baseUrl = String(detail?.base_url || "").trim();
      if (!/^https?:\/\//i.test(baseUrl)) throw new Error("provider base_url \u65E0\u6548");
      const url = baseUrl.replace(/\/+$/, "") + "/chat/completions";
      const safeKey = rawKey.replace(/[^\x21-\x7E]/g, "");
      try {
        return await runWithTimeout(defaultTimeoutMs, externalSignal, async (signal) => {
          const res = await fetchImpl(url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${safeKey}`,
              "Content-Type": "application/json",
              Accept: "application/json"
            },
            body: JSON.stringify({
              model: modelId,
              messages: [{ role: "user", content: String(promptText) }],
              max_tokens: maxTokens,
              temperature: 0,
              stream: false
            }),
            signal
          });
          if (!res || res.ok !== true) throw new Error("HTTP " + (res?.status ?? 0));
          let body;
          try {
            body = await res.json();
          } catch (err) {
            if (signal.aborted || err?.name === "AbortError" || err?.name === "TimeoutError") throw err;
            throw new Error("\u54CD\u5E94\u89E3\u6790\u5931\u8D25");
          }
          const u = body?.usage;
          const hitRaw = u?.prompt_cache_hit_tokens ?? u?.prompt_tokens_details?.cached_tokens ?? 0;
          const hit = Number(hitRaw);
          const total = Number(u?.prompt_tokens ?? 0);
          const miss = u?.prompt_cache_miss_tokens != null ? Number(u.prompt_cache_miss_tokens) : Math.max(0, (Number.isFinite(total) ? total : 0) - hit);
          const denom = hit + miss > 0 ? hit + miss : total;
          if (!Number.isFinite(hit) || !(denom > 0)) throw new Error("\u54CD\u5E94\u7F3A\u5C11\u6709\u6548\u7F13\u5B58\u547D\u4E2D\u7EDF\u8BA1");
          const hitRatio = Math.min(1, Math.max(0, hit / denom));
          return { hitRatio, hitTokens: hit, missTokens: Number.isFinite(miss) ? miss : 0 };
        });
      } catch (err) {
        if (externalSignal?.aborted && err?.name === "AbortError") throw new Error("\u63A2\u9488\u8BF7\u6C42\u5DF2\u53D6\u6D88");
        const isTimeout = err?.name === "AbortError" || err?.name === "TimeoutError";
        if (isTimeout) throw new Error("\u63A2\u9488\u8BF7\u6C42\u8D85\u65F6");
        const msg = String(err?.message || "");
        if (/^HTTP \d+$/.test(msg) || msg === "\u54CD\u5E94\u89E3\u6790\u5931\u8D25" || msg === "\u54CD\u5E94\u7F3A\u5C11\u6709\u6548\u7F13\u5B58\u547D\u4E2D\u7EDF\u8BA1") throw err;
        throw new Error("\u7F51\u7EDC\u8BF7\u6C42\u5931\u8D25");
      }
    }
    return { resolveProviderInfo, sendProbeChat };
  }

  // src/usage-center/entry.js
  var activeOpenOverlay = null;
  function openUsageCenterOverlay(section = null) {
    if (typeof activeOpenOverlay !== "function") return false;
    activeOpenOverlay(section);
    return true;
  }
  function sessionNavPath(sid) {
    const s = String(sid || "");
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(s)) return null;
    return `/sessions/${encodeURIComponent(s)}`;
  }
  var HOUSEKEEPING_DEFAULT_MS = 2e3;
  function sameSid(a, b) {
    const left = String(a || "").replace(/^session_/, "");
    const right = String(b || "").replace(/^session_/, "");
    return Boolean(left && right && left === right);
  }
  function isEditableTarget(target) {
    if (!target || !target.tagName) return false;
    const tag = String(target.tagName).toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable === true;
  }
  function shiftDayKey(dayKey, deltaDays) {
    const d = /* @__PURE__ */ new Date(`${dayKey}T12:00:00`);
    d.setDate(d.getDate() + deltaDays);
    return usageDayKey(d);
  }
  function computeRangeMergeOptions(rangeState) {
    const todayKey2 = usageDayKey(/* @__PURE__ */ new Date());
    if (rangeState.type === "all") {
      return { fromDay: null, toDay: null, prevFromDay: null, prevToDay: null, todayKey: todayKey2 };
    }
    if (rangeState.type === "custom") {
      return {
        fromDay: rangeState.fromDay,
        toDay: rangeState.toDay,
        prevFromDay: rangeState.prevFromDay,
        prevToDay: rangeState.prevToDay,
        todayKey: todayKey2
      };
    }
    const days = rangeState.type === "30d" ? 30 : 7;
    const fromDay = shiftDayKey(todayKey2, -(days - 1));
    return {
      fromDay,
      toDay: todayKey2,
      prevFromDay: shiftDayKey(fromDay, -days),
      prevToDay: shiftDayKey(fromDay, -1),
      todayKey: todayKey2
    };
  }
  function normalizeRangeState(next) {
    if (!next || typeof next !== "object") return { type: "7d" };
    if (next.type === "7d" || next.type === "30d" || next.type === "all") return { type: next.type };
    if (next.type === "custom") {
      const re = /^\d{4}-\d{2}-\d{2}$/;
      let fromDay = typeof next.fromDay === "string" && re.test(next.fromDay) ? next.fromDay : "";
      let toDay = typeof next.toDay === "string" && re.test(next.toDay) ? next.toDay : "";
      if (!fromDay || !toDay) return { type: "7d" };
      if (fromDay > toDay) [fromDay, toDay] = [toDay, fromDay];
      const span = Math.max(1, Math.round((Date.parse(`${toDay}T00:00:00`) - Date.parse(`${fromDay}T00:00:00`)) / 864e5) + 1);
      return {
        type: "custom",
        fromDay,
        toDay,
        prevFromDay: shiftDayKey(fromDay, -span),
        prevToDay: shiftDayKey(fromDay, -1)
      };
    }
    return { type: "7d" };
  }
  var ENTRY_CSS = `
.kcm-uc-side-entry {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: var(--sb-gap, var(--space-2, 8px));
  width: 100%;
  min-width: 0;
  background: transparent;
  color: var(--color-text, rgba(0,0,0,0.9));
  font-family: var(--font-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: var(--text-sm, 13px);
  font-weight: var(--weight-medium, 500);
  line-height: var(--leading-tight, 1.25);
  cursor: pointer;
  text-align: left;
  padding: 8px calc(var(--sb-pad-x, 16px) - var(--sb-inset, 8px));
  border: none;
  border-radius: var(--radius-sm, 6px);
}
.kcm-uc-side-entry:hover { background: var(--sb-hover, var(--color-hover, rgba(0,0,0,0.04))); }
.kcm-uc-side-entry:focus-visible { outline: none; box-shadow: var(--p-focus-ring, 0 0 0 3px rgba(26,136,255,0.25)); }
.kcm-uc-side-entry.is-open { background: var(--sb-selected, var(--color-selected, rgba(0,0,0,0.06))); color: var(--color-text, rgba(0,0,0,0.9)); }
.kcm-uc-side-entry svg { flex: none; }
.kcm-uc-side-entry-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#kcm-uc-overlay {
  position: fixed; top: 0; right: 0; bottom: 0;
  z-index: var(--kpi-overlay-z, 1200);
  background: var(--color-bg, #ffffff);
  color: var(--color-text, rgba(0,0,0,0.88));
  display: flex; flex-direction: column;
  min-height: 0; overflow: hidden; box-sizing: border-box;
  border-left: var(--p-hairline, 0.5px) solid var(--color-line, rgba(0,0,0,0.12));
  -webkit-app-region: no-drag;
}
#kcm-uc-overlay .kcm-uc-overlay-loading { padding: 32px; font-size: var(--text-sm, 13px); color: var(--color-text-muted, rgba(0,0,0,0.6)); }
`;
  function mountUsageCenterEntry(options = {}) {
    const doc = options.doc || globalThis.document;
    const win = options.windowObj || doc?.defaultView || globalThis.window || globalThis;
    if (!doc) return createNoopInstance();
    const existing = win.__kcmUsageCenterEntry;
    if (existing && typeof existing.getStats === "function" && !existing.getStats().destroyed) {
      return existing;
    }
    const timers = options.timers || {
      setTimeout: win.setTimeout ? win.setTimeout.bind(win) : setTimeout,
      clearTimeout: win.clearTimeout ? win.clearTimeout.bind(win) : clearTimeout,
      setInterval: win.setInterval ? win.setInterval.bind(win) : setInterval,
      clearInterval: win.clearInterval ? win.clearInterval.bind(win) : clearInterval
    };
    const getLocaleFn = options.getLocale || (() => getLocale() || "zh");
    const locale = () => String(getLocaleFn() || "zh");
    const m = () => getMessages(locale());
    const intervalMs = Number.isFinite(options.housekeepingMs) ? options.housekeepingMs : HOUSEKEEPING_DEFAULT_MS;
    const liveTailDebounceMs = Number.isFinite(options.liveTailDebounceMs) ? Math.max(0, options.liveTailDebounceMs) : 400;
    const contextFetchDebounceMs = Number.isFinite(options.contextFetchDebounceMs) ? Math.max(0, options.contextFetchDebounceMs) : 800;
    const liveMinRefreshMs = Number.isFinite(options.liveMinRefreshMs) ? Math.max(0, options.liveMinRefreshMs) : 700;
    const factories = options.factories || {};
    let destroyed = false;
    let overlayOpen = false;
    let overlayEl = null;
    let openedPathname = "";
    let overlaySessionAtOpen = "";
    let view = null;
    let viewGen = 0;
    const storageRef = options.storage || safeStorage(win);
    let currentSettings = loadUcSettings(storageRef);
    let cacheProbe = null;
    let cacheProfilesCache = loadCacheProfiles(storageRef);
    let lastProbeTickAt = 0;
    let rangeState = { type: "7d" };
    let trendDays = 7;
    let entryButton = null;
    let entryStyleEl = null;
    let firstDashboardOpen = true;
    let entryTailLoopRunning = false;
    let dashboardLoopRunning = false;
    let syncTimer = null;
    let overlayReadyPromise = Promise.resolve();
    const oneShotTimers = /* @__PURE__ */ new Set();
    const intervalTimers = /* @__PURE__ */ new Set();
    const cwdCache = /* @__PURE__ */ Object.create(null);
    const cwdInflight = /* @__PURE__ */ new Map();
    let lastAutoBalanceFetchAt = 0;
    let nativeContext = null;
    let nativeContextSid = "";
    let nativeContextAt = 0;
    let ringSampleAt = 0;
    let lastRingLabelForSample = "";
    let contextSeq = 0;
    const contextFetches = /* @__PURE__ */ new Map();
    const contextFetchAtByKey = /* @__PURE__ */ new Map();
    let tailLiveTimer = null;
    let contextFetchTimer = null;
    let domModelOverride = null;
    let lastDomModelLabel = "";
    let composerModelPick = null;
    let lastDropdownOpen = false;
    let lastOpenCheckedAlias = "";
    let defaultModelRefreshInFlight = false;
    let lastDefaultModelRefreshAt = 0;
    let compactionPhase = "idle";
    let lastFocusedSid = "";
    let bridgeFeed = options.bridgeFeed || null;
    let controller = options.controller || null;
    let widgets = options.widgets || null;
    let store = factories.store || options.store || null;
    let source = factories.source || options.source || null;
    let depsPromise = null;
    let bridgeUnsubscribe = null;
    function trackTimeout(fn, ms) {
      const id = timers.setTimeout(() => {
        oneShotTimers.delete(id);
        if (!destroyed) fn();
      }, ms);
      oneShotTimers.add(id);
      return id;
    }
    function clearTrackedTimeout(id) {
      if (id === null || id === void 0) return;
      timers.clearTimeout(id);
      oneShotTimers.delete(id);
    }
    function trackInterval(fn, ms) {
      const id = timers.setInterval(fn, ms);
      intervalTimers.add(id);
      return id;
    }
    function ensureEntryStyles() {
      if (entryStyleEl?.isConnected) return;
      entryStyleEl = doc.createElement("style");
      entryStyleEl.setAttribute("data-kcm-uc-entry", "1");
      entryStyleEl.textContent = ENTRY_CSS;
      (doc.head || doc.documentElement).appendChild(entryStyleEl);
    }
    function ensurePageStylesLoaded() {
      if (factories.ensurePageStyles) {
        factories.ensurePageStyles(doc);
        return Promise.resolve();
      }
      return Promise.resolve().then(() => (init_page_styles(), page_styles_exports)).then((mod) => mod.ensurePageStyles(doc)).catch(() => {
      });
    }
    function mountSidebarButton() {
      if (destroyed) return null;
      const current = doc.getElementById(UC_ENTRY_BUTTON_ID);
      if (current && current.isConnected) {
        entryButton = current;
        return entryButton;
      }
      ensureEntryStyles();
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.id = UC_ENTRY_BUTTON_ID;
      btn.className = "side-entry kcm-uc-side-entry";
      btn.setAttribute("aria-pressed", String(overlayOpen));
      btn.title = m()["entry.title"];
      btn.setAttribute("aria-label", m()["entry.label"]);
      const NS = "http://www.w3.org/2000/svg";
      const svg = doc.createElementNS(NS, "svg");
      svg.setAttribute("width", "16");
      svg.setAttribute("height", "16");
      svg.setAttribute("viewBox", "0 0 16 16");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "1.5");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      svg.setAttribute("aria-hidden", "true");
      for (const d of ["M2.5 13.5h11", "M4.5 13.5V8.5", "M8 13.5V4", "M11.5 13.5V6.5"]) {
        const path = doc.createElementNS(NS, "path");
        path.setAttribute("d", d);
        svg.appendChild(path);
      }
      const label = doc.createElement("span");
      label.className = "kcm-uc-side-entry-label";
      label.textContent = m()["entry.label"];
      btn.append(svg, label);
      btn.addEventListener("click", (event2) => {
        event2.preventDefault?.();
        event2.stopPropagation?.();
        toggleOverlay();
      });
      const searchBtn = doc.querySelector(`${SELECTORS.sidebarRoot} button.search, ${SELECTORS.sidebarActions} button.search`);
      if (searchBtn?.parentNode) {
        searchBtn.parentNode.insertBefore(btn, searchBtn.nextSibling);
      } else {
        const actions = doc.querySelector(SELECTORS.sidebarActions);
        const footer = doc.querySelector(`${SELECTORS.sidebarRoot} .side-footer`);
        if (actions) actions.appendChild(btn);
        else if (footer?.parentNode) footer.parentNode.insertBefore(btn, footer);
        else return null;
      }
      entryButton = btn;
      syncEntryButtonState();
      return entryButton;
    }
    function syncEntryButtonState() {
      const btn = doc.getElementById(UC_ENTRY_BUTTON_ID);
      if (!btn) return;
      btn.classList.toggle("is-open", overlayOpen);
      btn.setAttribute("aria-pressed", String(overlayOpen));
      const text = m()["entry.label"];
      const label = btn.querySelector(".kcm-uc-side-entry-label");
      if (label && label.textContent !== text) label.textContent = text;
      if (btn.title !== m()["entry.title"]) btn.title = m()["entry.title"];
      if (btn.getAttribute("aria-label") !== text) btn.setAttribute("aria-label", text);
    }
    function dispatchStateEvent() {
      try {
        const CE = win.CustomEvent || globalThis.CustomEvent;
        if (typeof CE === "function" && typeof win.dispatchEvent === "function") {
          win.dispatchEvent(new CE("kcm-uc:state", { detail: { open: overlayOpen } }));
        }
      } catch {
      }
    }
    function computeSidebarRight() {
      const side = doc.querySelector(SELECTORS.sidebarRoot);
      if (side && typeof side.getBoundingClientRect === "function") {
        const r = side.getBoundingClientRect();
        if (r && Number.isFinite(r.right) && r.right > 0) return Math.round(r.right);
      }
      return 248;
    }
    function updateOverlayGeometry() {
      if (!overlayEl || !overlayOpen) return;
      overlayEl.style.left = `${computeSidebarRight()}px`;
    }
    function onDocClickWhileOpen(event2) {
      if (!overlayOpen || destroyed) return;
      const target = event2.target;
      if (!target || typeof target.closest !== "function") return;
      if (target.closest(`#${UC_ENTRY_BUTTON_ID}`)) return;
      if (target.closest("#ksb-panel-host")) return;
      if (target.closest(SELECTORS.sidebarRoot)) closeOverlay("sidebar-nav");
    }
    function onResize() {
      updateOverlayGeometry();
    }
    function focusablesInOverlay() {
      if (!overlayEl?.querySelectorAll) return [];
      return [...overlayEl.querySelectorAll("button, input, select, textarea, summary, [tabindex]")].filter((el) => {
        if (el.disabled || el.getAttribute("aria-hidden") === "true" || el.getAttribute("tabindex") === "-1") return false;
        if (el.hidden || el.closest?.("[hidden]")) return false;
        try {
          const style = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
          if (style && (style.display === "none" || style.visibility === "hidden")) return false;
        } catch {
        }
        return true;
      });
    }
    function onKeydown(event2) {
      if (!overlayOpen || destroyed) return;
      if (event2.key === "Tab" && !view?.isSettingsOpen?.()) {
        const list2 = focusablesInOverlay();
        if (!list2.length) {
          event2.preventDefault?.();
          overlayEl.focus?.({ preventScroll: true });
          return;
        }
        const active = doc.activeElement;
        const first = list2[0];
        const last = list2[list2.length - 1];
        if (!overlayEl.contains(active)) {
          event2.preventDefault?.();
          try {
            (event2.shiftKey ? last : first).focus();
          } catch {
          }
          return;
        }
        if (event2.shiftKey && active === first) {
          event2.preventDefault?.();
          try {
            last.focus();
          } catch {
          }
        } else if (!event2.shiftKey && active === last) {
          event2.preventDefault?.();
          try {
            first.focus();
          } catch {
          }
        }
        return;
      }
      if (event2.key !== "Escape") return;
      if (view?.isSettingsOpen?.()) return;
      if (view?.isLayoutEditing?.()) return;
      if (isEditableTarget(event2.target)) return;
      event2.preventDefault?.();
      closeOverlay("esc");
    }
    function onCacheProbeWake() {
      if (destroyed || doc.hidden === true) return;
      try {
        void Promise.resolve(ensureCacheProbe().tick()).catch(() => {
        });
      } catch {
      }
    }
    function onStorage(event2) {
      if (destroyed || !event2 || event2.key !== UC_SETTINGS_KEY) return;
      currentSettings = loadUcSettings(options.storage || safeStorage(win));
      syncWidgets();
    }
    function ensureRuntimeDeps() {
      if (depsPromise) return depsPromise;
      const cleanupPartial = () => {
        try {
          widgets?.dispose?.();
        } catch {
        }
        try {
          controller?.destroy?.();
        } catch {
        }
      };
      const run = (async () => {
        if (destroyed) return false;
        if (!bridgeFeed) {
          const bfMod = await Promise.resolve().then(() => (init_bridge_feed(), bridge_feed_exports));
          if (destroyed) return false;
          bridgeFeed = bfMod.createBridgeFeed();
        }
        if (destroyed) {
          try {
            bridgeFeed?.dispose?.();
          } catch {
          }
          return false;
        }
        attachBridgeFeed();
        if (!store) {
          if (factories.createStore) store = factories.createStore();
          else {
            const lsMod = await Promise.resolve().then(() => (init_ledger_store(), ledger_store_exports));
            if (destroyed) return false;
            store = lsMod.createLedgerStore();
          }
        }
        if (destroyed) return false;
        if (!source) {
          if (factories.createSource) source = factories.createSource();
          else {
            const ksMod = await Promise.resolve().then(() => (init_kap_source(), kap_source_exports));
            if (destroyed) return false;
            const baseUrl = globalThis.__kcmKapOrigin || "";
            source = ksMod.createKapUsageSource({ baseUrl });
          }
        }
        if (destroyed) return false;
        if (!controller) {
          if (factories.createController) controller = factories.createController({ source, store, onChange });
          else {
            const cMod = await Promise.resolve().then(() => (init_controller(), controller_exports));
            if (destroyed) return false;
            controller = cMod.createUsageCenterController({
              source,
              store,
              isVisible: () => !doc.hidden,
              onChange
            });
          }
        }
        if (destroyed) {
          try {
            controller?.destroy?.();
          } catch {
          }
          return false;
        }
        if (!widgets) {
          const getCwd = () => currentCwdForSession(bridgeFeed?.getFocusedSessionId?.() || "");
          if (factories.createWidgets) {
            widgets = factories.createWidgets({ doc, initialSettings: currentSettings, getCwd });
          } else {
            widgets = createSessionWidgets({
              doc,
              getLocale: () => locale(),
              initialSettings: currentSettings,
              onOpenDashboard: (section) => openOverlay(section),
              onRefreshQuota: () => refreshQuotaManual(),
              onRefreshBalance: () => refreshBalanceManual(),
              getCwd
            });
          }
        }
        if (destroyed) {
          cleanupPartial();
          return false;
        }
        await ensurePageStylesLoaded();
        if (destroyed) {
          cleanupPartial();
          return false;
        }
        if (controller?.init) await controller.init();
        if (destroyed) {
          cleanupPartial();
          return false;
        }
        return true;
      })();
      const tracked = run.catch((err) => {
        if (depsPromise === tracked) depsPromise = null;
        throw err;
      });
      depsPromise = tracked;
      return tracked;
    }
    function attachBridgeFeed() {
      if (destroyed || bridgeUnsubscribe || !bridgeFeed || typeof bridgeFeed.subscribe !== "function") return;
      bridgeUnsubscribe = bridgeFeed.subscribe(onFeedEvent);
    }
    function handleFocusChange(nextSid) {
      const sid = nextSid || "";
      const changed = sid !== lastFocusedSid && !(sameSid(sid, lastFocusedSid) && Boolean(sid) === Boolean(lastFocusedSid));
      lastFocusedSid = sid;
      if (!changed) return false;
      nativeContext = null;
      nativeContextSid = "";
      nativeContextAt = 0;
      ringSampleAt = 0;
      lastRingLabelForSample = "";
      domModelOverride = null;
      lastDomModelLabel = "";
      composerModelPick = null;
      lastOpenCheckedAlias = "";
      lastDropdownOpen = false;
      compactionPhase = "idle";
      contextSeq += 1;
      for (const [key, entry] of contextFetches) {
        if (key !== String(sid).replace(/^session_/, "")) {
          try {
            entry.ctrl?.abort();
          } catch {
          }
        }
      }
      controller?.setActiveSession?.(sid);
      return true;
    }
    function fetchNativeContextNow(sid, force = false) {
      if (destroyed || !sid || typeof source?.readContextSummary !== "function") return Promise.resolve(null);
      const key = String(sid).replace(/^session_/, "");
      const existing2 = contextFetches.get(key);
      if (existing2 && !existing2.ctrl.signal?.aborted) return existing2.promise;
      const nowMs = Date.now();
      const lastAt = contextFetchAtByKey.get(key) || 0;
      if (!force && nowMs - lastAt < liveMinRefreshMs) return Promise.resolve(null);
      contextFetchAtByKey.set(key, nowMs);
      const mySeq = ++contextSeq;
      const ControllerCtor = win.AbortController || globalThis.AbortController;
      const ctrl = ControllerCtor ? new ControllerCtor() : { signal: {}, abort() {
      } };
      const record = { ctrl, promise: null };
      record.promise = (async () => {
        try {
          const data = await source.readContextSummary(sid, ctrl.signal);
          if (destroyed || ctrl.signal?.aborted || mySeq !== contextSeq) return null;
          if (sameSid(bridgeFeed?.getFocusedSessionId?.() || "", sid) && data?.tokens) {
            nativeContext = data;
            nativeContextSid = sid;
            nativeContextAt = Date.now();
          }
          return data || null;
        } catch {
          return null;
        } finally {
          if (contextFetches.get(key) === record) contextFetches.delete(key);
        }
      })();
      contextFetches.set(key, record);
      return record.promise;
    }
    function scheduleLiveRefresh(sid, debounceOverride = null) {
      if (destroyed || !controller) return;
      const targetSid = sid || bridgeFeed?.getFocusedSessionId?.() || "";
      if (!targetSid) return;
      if (tailLiveTimer !== null) clearTrackedTimeout(tailLiveTimer);
      tailLiveTimer = trackTimeout(() => {
        tailLiveTimer = null;
        if (destroyed) return;
        if (sameSid(targetSid, bridgeFeed?.getFocusedSessionId?.() || "")) {
          Promise.resolve(controller.refreshActiveSession?.(targetSid)).then(() => {
            if (!destroyed) syncWidgets();
          }).catch(() => {
          });
        }
      }, debounceOverride !== null ? debounceOverride : liveTailDebounceMs);
      if (typeof source?.readContextSummary !== "function") return;
      if (contextFetchTimer !== null) clearTrackedTimeout(contextFetchTimer);
      const runContextFetch = () => {
        contextFetchTimer = null;
        if (destroyed) return;
        const focusNow = bridgeFeed?.getFocusedSessionId?.() || targetSid;
        const focusKey = String(focusNow).replace(/^session_/, "");
        const wait = Math.max(0, liveMinRefreshMs - (Date.now() - (contextFetchAtByKey.get(focusKey) || 0)));
        if (wait > 20) {
          contextFetchTimer = trackTimeout(runContextFetch, wait);
          return;
        }
        fetchNativeContextNow(focusNow, false).then(() => {
          if (!destroyed) syncWidgets();
        }).catch(() => {
        });
      };
      contextFetchTimer = trackTimeout(runContextFetch, contextFetchDebounceMs);
    }
    function onFeedEvent(ev) {
      if (destroyed || !ev) return;
      if (ev.kind === "quota") {
        syncWidgets();
        scheduleViewRefresh();
        return;
      }
      if (ev.kind === "session") {
        const sid = bridgeFeed.getFocusedSessionId();
        handleFocusChange(sid);
        controller?.setActiveSession?.(sid);
        if (overlayOpen && sid !== overlaySessionAtOpen) closeOverlay("session-switch");
        syncWidgets();
        scheduleLiveRefresh(sid, 60);
        return;
      }
      const isActivity = ev.kind === "activity" || ev.kind === "turn.ended" || ev.kind === "turn.step.completed" || ev.kind === "turn.started" || ev.kind === "turn.completed";
      if (isActivity) {
        const focusedSid = bridgeFeed.getFocusedSessionId() || "";
        const targetSid = ev.sessionId || focusedSid;
        const belongsToFocused = !ev.sessionId || !focusedSid || sameSid(targetSid, focusedSid);
        if (controller?.notifyActivity && targetSid) controller.notifyActivity(targetSid, ev.eventType || ev.kind);
        if (belongsToFocused && (!ev.agentId || ev.agentId === "main")) {
          if (ev.eventType === "full_compaction.begin" || ev.compacting === true) compactionPhase = "compacting";
          else if (ev.eventType === "full_compaction.complete" || ev.eventType === "context.apply_compaction") {
            compactionPhase = ev.hasPendingCompaction === true ? "queued" : "idle";
          } else if (ev.compacting === false || ev.hasPendingCompaction !== void 0) {
            if (ev.hasPendingCompaction === true) compactionPhase = "queued";
            else if (ev.compacting === false || compactionPhase === "queued") compactionPhase = "idle";
          }
          if (ev.eventType === "config.update" && ev.modelAlias) {
            domModelOverride = { alias: ev.modelAlias, since: Date.now(), source: "config" };
          }
        }
        syncWidgets();
        if (sameSid(targetSid, focusedSid) || !ev.sessionId) scheduleLiveRefresh(focusedSid);
      }
    }
    const todayMountAt = Date.now();
    let todayDayKey = usageDayKey(new Date(todayMountAt));
    let todayDataReady = false;
    let todayRefreshInFlight = false;
    let todayInitialAttemptAt = 0;
    let lastTodayRefreshAt = todayMountAt;
    let todayMidnightPending = false;
    let todayLastSig = "";
    function syncTodayOverview() {
      if (destroyed || !controller) return;
      const o = resolveTodayOverviewSnapshot(computeTodayOverview(controller, Date.now(), !todayDataReady), panel.todayOverview);
      const sig = JSON.stringify([
        o.dayKey,
        o.loading,
        o.totalTokens,
        o.newTokens,
        o.uncachedInput,
        o.cacheRead,
        o.cacheWrite,
        o.output,
        o.dsCostNano,
        o.dsCalls
      ]);
      if (sig === todayLastSig) return;
      todayLastSig = sig;
      panel.todayOverview = o;
      panel.todayOverviewListener?.();
    }
    function isCompletedTodaySnapshot(snap) {
      if (!snap || snap.status !== "ready" && snap.status !== "partial") return false;
      const at = Number(snap.lastRefreshAt);
      return Number.isFinite(at) && at > 0 && usageDayKey(new Date(at)) === todayDayKey;
    }
    function launchTodayRefresh(isInitial) {
      const now = Date.now();
      lastTodayRefreshAt = now;
      if (isInitial || !todayDataReady) todayInitialAttemptAt = now;
      todayRefreshInFlight = true;
      void Promise.resolve(controller.refreshDashboard({ discoverNew: true, force: false })).then((snap) => {
        todayRefreshInFlight = false;
        if (destroyed) return;
        if (isCompletedTodaySnapshot(snap)) todayDataReady = true;
        syncTodayOverview();
      }).catch(() => {
        todayRefreshInFlight = false;
        if (destroyed) return;
        syncTodayOverview();
      });
    }
    function syncTodayFreshness() {
      if (destroyed || !controller) return;
      const now = Date.now();
      const dayKeyNow = usageDayKey(new Date(now));
      if (dayKeyNow !== todayDayKey) {
        todayDayKey = dayKeyNow;
        todayDataReady = false;
        todayMidnightPending = true;
        syncTodayOverview();
      }
      const canRun = doc.visibilityState !== "hidden" && controller.getSnapshot().status !== "loading" && !todayRefreshInFlight;
      if (todayMidnightPending && canRun) {
        todayMidnightPending = false;
        launchTodayRefresh(false);
        return;
      }
      if (!canRun) return;
      if (!todayDataReady) {
        if (now - todayMountAt >= 4e3 && now - todayInitialAttemptAt >= 1e4) launchTodayRefresh(true);
      } else if (now - lastTodayRefreshAt >= 6e4) {
        launchTodayRefresh(false);
      }
    }
    function onChange(snapshot) {
      if (destroyed) return;
      scheduleViewRefresh();
      if (snapshot && snapshot.status !== "loading") {
        if (isCompletedTodaySnapshot(snapshot)) todayDataReady = true;
        syncWidgets();
        syncTodayOverview();
      }
    }
    function scheduleViewRefresh() {
      if (destroyed || syncTimer !== null) return;
      syncTimer = trackTimeout(() => {
        syncTimer = null;
        refreshViewModelNow();
      }, 120);
    }
    function resolveCurrentModelAlias(forChannel = false) {
      const sid = bridgeFeed?.getFocusedSessionId?.() || "";
      const mainSummary = sid && controller ? controller.getMainSummaryForSession(sid) : null;
      const ctx = mainSummary?.context || {};
      const wireAlias = ctx.lastModelAlias || "";
      const wireAliasAt = Number(ctx.lastModelAliasAt) || 0;
      const domLabel = doc.querySelector(SELECTORS.modelPillLabel)?.textContent?.trim() || "";
      const domMappedAlias = domLabel && typeof controller?.findAliasByModelLabel === "function" ? controller.findAliasByModelLabel(domLabel) : "";
      const fallbackAlias = bridgeFeed?.getMainModelAlias?.() || "";
      if (forChannel) {
        const configOverride = domModelOverride?.source === "config" && domModelOverride.since > wireAliasAt ? domModelOverride.alias : "";
        return configOverride || wireAlias || domMappedAlias || fallbackAlias || "";
      }
      return domModelOverride?.alias && domModelOverride.since > wireAliasAt ? domModelOverride.alias : wireAlias || domMappedAlias || fallbackAlias || "";
    }
    function channelRouteInfo() {
      const pathname = String(win.location?.pathname || "");
      const hash = String(win.location?.hash || "");
      return { routeKey: `${pathname}${hash}`, isSessionRoute: pathname.includes("/sessions/") || hash.includes("/sessions/") };
    }
    function isKnownChannelAlias(alias) {
      const known = controller?.listModelAliases?.();
      return isValidChannelAlias(alias, Array.isArray(known) ? known : null);
    }
    function defaultChannelModel() {
      const dm = controller?.getDefaultModel?.() || "";
      return isKnownChannelAlias(dm) ? dm : "";
    }
    function resolveChannelModelAlias(mainSummary = null) {
      const { routeKey, isSessionRoute } = channelRouteInfo();
      const currentDropdownEl = doc.querySelector(SELECTORS.modelDropdownList);
      const openAlias = readOpenDropdownAlias(doc, { isKnown: isKnownChannelAlias });
      if (composerModelPick) {
        if (composerModelPick.routeKey !== routeKey || composerModelPick.dropdownEl && currentDropdownEl && currentDropdownEl !== composerModelPick.dropdownEl || !isKnownChannelAlias(composerModelPick.alias)) {
          composerModelPick = null;
        } else if (openAlias === composerModelPick.alias) {
          composerModelPick.domConfirmed = true;
        } else if (openAlias && (composerModelPick.domConfirmed || openAlias !== composerModelPick.priorOpenAlias)) {
          composerModelPick = null;
        }
      }
      const openFresh = Boolean(openAlias && (!composerModelPick || composerModelPick.domConfirmed));
      if (!isSessionRoute) {
        if (openFresh) return openAlias;
        if (composerModelPick) return composerModelPick.alias;
        return defaultChannelModel();
      }
      const summary = mainSummary || (controller && bridgeFeed?.getFocusedSessionId?.() ? controller.getMainSummaryForSession(bridgeFeed.getFocusedSessionId()) : null);
      const ctx = summary?.context || {};
      const wireAlias = ctx.lastModelAlias || "";
      const wireAliasAt = Number(ctx.lastModelAliasAt) || 0;
      const pickFresh = composerModelPick && composerModelPick.since > wireAliasAt;
      const configOverride = domModelOverride?.source === "config" && domModelOverride.since > wireAliasAt ? domModelOverride.alias : "";
      return (openFresh ? openAlias : "") || (pickFresh ? composerModelPick.alias : "") || configOverride || wireAlias || defaultChannelModel() || "";
    }
    function refreshDefaultModelSoon(force = false, minGapMs = 3e3) {
      if (destroyed || typeof controller?.reloadRouteMaps !== "function") return;
      const nowMs = Date.now();
      if (!force && nowMs - lastDefaultModelRefreshAt < minGapMs) return;
      if (defaultModelRefreshInFlight) return;
      lastDefaultModelRefreshAt = nowMs;
      defaultModelRefreshInFlight = true;
      Promise.resolve(controller.reloadRouteMaps()).catch(() => {
      }).then(() => {
        defaultModelRefreshInFlight = false;
        if (!destroyed) syncWidgets();
      });
    }
    function onModelDropdownClick(ev) {
      if (destroyed) return;
      const row = ev?.target?.closest?.(SELECTORS.modelDropdownOption);
      if (!row) return;
      const alias = aliasFromDropdownRowKey(row.getAttribute("data-row-key"));
      if (!isKnownChannelAlias(alias)) return;
      const priorOpenAlias = readOpenDropdownAlias(doc, { isKnown: isKnownChannelAlias });
      const dropdownEl = row.closest?.(SELECTORS.modelDropdownList) || doc.querySelector(SELECTORS.modelDropdownList) || null;
      composerModelPick = {
        alias,
        since: Date.now(),
        routeKey: channelRouteInfo().routeKey,
        domConfirmed: false,
        priorOpenAlias,
        dropdownEl
      };
      syncWidgets();
      trackTimeout(() => {
        refreshDefaultModelSoon(true);
      }, 600);
    }
    function syncWidgets() {
      if (destroyed || !widgets || !bridgeFeed) return;
      const sid = bridgeFeed.getFocusedSessionId() || "";
      if (sid !== lastFocusedSid) handleFocusChange(sid);
      lastFocusedSid = sid;
      if (sid && source?.readSessionCwd) loadSessionCwdOnce(sid);
      const mainSummary = sid && controller ? controller.getMainSummaryForSession(sid) : null;
      if (panel.cacheHint) {
        const lastPromptAt = Number(mainSummary?.context?.lastTurnPromptAt) || 0;
        const lastEndedAt = Number(mainSummary?.sessionMain?.lastEndedAt) || 0;
        panel.cacheHint.turnOpen = Boolean(panel.petTurnActive || lastPromptAt > 0 && lastPromptAt > lastEndedAt);
      }
      const alias = resolveCurrentModelAlias();
      const modelKind = alias ? typeof controller?.getModelKind === "function" ? controller.getModelKind(alias) : /deepseek/i.test(alias) ? "priced" : "subscription" : "subscription";
      const channelAlias = resolveChannelModelAlias(mainSummary);
      const channelKind = channelAlias ? typeof controller?.getModelKind === "function" ? controller.getModelKind(channelAlias) : /deepseek/i.test(channelAlias) ? "priced" : "subscription" : "subscription";
      const modelMaxContextSize = controller && alias ? controller.getMaxContextSize(alias) : null;
      const boundChannel = channelKind === "subscription" ? matchQuotaRowExact(bridgeFeed.getSharedQuotaSnapshot?.()?.kimiRows, channelAlias) : null;
      const nextChannelId = boundChannel ? String(boundChannel.id || "") : "";
      const prevChannelId = panel.activeQuotaChannelId;
      panel.activeQuotaChannelId = nextChannelId;
      const qroot = panel.els?.widget;
      if (qroot?.querySelectorAll) {
        for (const rowEl of qroot.querySelectorAll(".ksb-quota-row")) {
          const shouldActive = Boolean(nextChannelId) && rowEl.dataset?.qrowId === nextChannelId;
          if (rowEl.classList.contains("ksb-quota-row-active") !== shouldActive) {
            rowEl.classList.toggle("ksb-quota-row-active", shouldActive);
          }
        }
        if (prevChannelId !== nextChannelId) syncQuotaAccountsVisibility(qroot);
      }
      const ringEl = doc.querySelector(SELECTORS.contextTrigger);
      const ringLabel = ringEl && (ringEl.getAttribute("aria-label") || ringEl.getAttribute("title")) || "";
      const liveRingUsage = ringLabel ? parseNativeRingUsage(ringLabel) : null;
      if (ringLabel !== lastRingLabelForSample) {
        lastRingLabelForSample = ringLabel;
        ringSampleAt = ringLabel ? Date.now() : 0;
      }
      const hasNative = Boolean(sid && nativeContext && sameSid(nativeContextSid, sid));
      widgets.update({
        sessionId: sid,
        settings: currentSettings,
        mainSummary,
        liveTurn: controller?.getMainLiveTurn?.(sid) || null,
        nativeContext: hasNative ? nativeContext : null,
        nativeSampleAt: hasNative ? nativeContextAt : 0,
        liveRingUsage,
        ringSampleAt: liveRingUsage ? ringSampleAt : 0,
        agentBusy: ["thinking", "executing", "subagent"].includes(panel.metrics?.agentStatus),
        getHandoffFacts: loadHandoffFactsForSession,
        loopControl: controller?.getLoopControl?.() || null,
        compactionPhase,
        sharedQuota: bridgeFeed.getSharedQuotaSnapshot(),
        quotaSamples: bridgeFeed.getQuotaSamples?.() || [],
        quotaSamplesByChannel: bridgeFeed.getQuotaSamplesByChannel?.() || null,
        currentModelAlias: alias,
        currentModelKind: modelKind,
        channelModelAlias: channelAlias,
        channelModelKind: channelKind,
        modelMaxContextSize,
        activationAt: controller?.getActivationAt?.() || 0,
        cacheProfiles: cacheProfilesCache,
        now: Date.now()
      });
    }
    function ensureCacheProbe() {
      if (cacheProbe) return cacheProbe;
      if (typeof factories.createCacheProbe === "function") {
        cacheProbe = factories.createCacheProbe();
        return cacheProbe;
      }
      const transport = typeof factories.createCacheProbeTransport === "function" ? factories.createCacheProbeTransport() : createCacheProbeTransport({ baseUrl: globalThis.__kcmKapOrigin || "" });
      cacheProbe = createCacheProbeController({
        transport,
        storage: storageRef,
        onChange: () => {
          cacheProfilesCache = loadCacheProfiles(storageRef);
          if (!destroyed) syncWidgets();
        }
      });
      return cacheProbe;
    }
    function resolveProbeModelId(alias) {
      const s = String(alias || "");
      const rawBase = String(controller?.getModelBaseId?.(s) || "");
      if (rawBase && !rawBase.includes("/")) return rawBase;
      return s.includes("/") ? s.slice(s.indexOf("/") + 1) : s;
    }
    function listNonSubscriptionModelsForProbe() {
      if (!controller) return [];
      const seen = /* @__PURE__ */ new Set();
      const out = [];
      const candidates = [...controller.listModelAliases?.() || []];
      const current = resolveCurrentModelAlias();
      if (current) candidates.push(current);
      for (const alias of candidates) {
        const key = String(alias || "");
        if (!key || seen.has(key)) continue;
        if (controller.getModelKind?.(key) === "subscription") continue;
        seen.add(key);
        out.push({ model: key, label: controller.getModelLabel?.(key) || key });
      }
      return out;
    }
    async function filterExistingHandoffFiles(facts, deep) {
      try {
        if (!facts || typeof source?.statWire !== "function") return facts;
        const candidates = [];
        const seen = /* @__PURE__ */ new Set();
        const rawPaths = [
          ...Array.isArray(facts.codeFiles) ? facts.codeFiles : [],
          ...Array.isArray(facts.editedFiles) ? facts.editedFiles : []
        ];
        for (const p of rawPaths) {
          if (typeof p !== "string" || seen.has(p)) continue;
          if (!p.startsWith("/") || p.startsWith("/tmp/") || p.startsWith("/private/tmp/")) continue;
          seen.add(p);
          candidates.push(p);
        }
        if (!candidates.length) return facts;
        const probeList = candidates.slice(0, deep ? 16 : 8);
        const headCtrl = typeof AbortController === "function" ? new AbortController() : null;
        const headPromise = Promise.all(probeList.map((p) => Promise.resolve().then(() => source.statWire(p, headCtrl?.signal)).then((r) => r === null ? false : true).catch(() => true)));
        let timer = null;
        const timeoutPromise = new Promise((resolve) => {
          timer = setTimeout(() => resolve(null), 250);
        });
        let results = null;
        try {
          results = await Promise.race([headPromise, timeoutPromise]);
        } finally {
          if (timer !== null) clearTimeout(timer);
        }
        if (!results) {
          try {
            headCtrl?.abort();
          } catch {
          }
          return facts;
        }
        const missing = /* @__PURE__ */ new Set();
        probeList.forEach((p, i) => {
          if (results[i] === false) missing.add(p);
        });
        if (!missing.size) return facts;
        const keep = (arr) => Array.isArray(arr) ? arr.filter((p) => !missing.has(p)) : arr;
        return {
          ...facts,
          editedFiles: keep(facts.editedFiles),
          codeFiles: keep(facts.codeFiles),
          referenceDocs: keep(facts.referenceDocs)
        };
      } catch {
        return facts;
      }
    }
    async function enhanceLocalHandoffEvidence(facts, ctx = {}) {
      const baseEv = normalizeHandoffEvidence(facts && facts.handoffEvidence);
      const skippedEv = { ...baseEv, activePlan: null };
      const startedAtMs = Number(ctx.startedAtMs) || Date.now();
      const remainMs = Math.min(240, Math.floor(3300 - (Date.now() - startedAtMs)));
      const absPath = String(ctx.absPath || "");
      if (remainMs < 80 || ctx.outerSignal?.aborted || !absPath || typeof source?.readRange !== "function") {
        return { ...facts, handoffEvidence: skippedEv };
      }
      const workEv = normalizeHandoffEvidence(baseEv);
      workEv.activePlan = baseEv.activePlan ? { ...baseEv.activePlan, existsChecked: false } : null;
      workEv.keyFiles = baseEv.keyFiles.map((k) => ({ ...k, existsChecked: false }));
      const enhCtrl = typeof AbortController === "function" ? new AbortController() : null;
      const enhSignal = enhCtrl?.signal || void 0;
      const onOuterAbort = () => {
        try {
          enhCtrl?.abort();
        } catch {
        }
      };
      if (ctx.outerSignal && enhCtrl) {
        if (ctx.outerSignal.aborted) enhCtrl.abort();
        else ctx.outerSignal.addEventListener("abort", onOuterAbort, { once: true });
      }
      const tryRead = async (p, maxBytes) => {
        try {
          const st = await source.statWire(p, enhSignal);
          if (!st || !Number.isFinite(Number(st.size))) return null;
          const len = Math.min(Math.max(0, Math.floor(Number(st.size))), maxBytes);
          if (len === 0) return "";
          const bytes = await source.readRange(p, 0, len, enhSignal);
          if (!bytes) return null;
          if (bytes instanceof Uint8Array) return new TextDecoder().decode(bytes);
          if (bytes.buffer) return new TextDecoder().decode(new Uint8Array(bytes.buffer, bytes.byteOffset || 0, bytes.byteLength));
          return null;
        } catch {
          return null;
        }
      };
      const job = async () => {
        const statePath = absPath.replace(/\/agents\/[^/]+\/wire\.jsonl$/, "/state.json");
        const plansDir = absPath.replace(/\/wire\.jsonl$/, "/plans");
        if (statePath && statePath !== absPath) {
          const stTxt = await tryRead(statePath, 65536);
          if (stTxt) {
            try {
              const parsed = JSON.parse(stTxt);
              const cwdVal = String(parsed?.cwd || parsed?.data?.cwd || "").trim();
              if (/^(\/|[A-Za-z]:[\\/])/.test(cwdVal)) workEv.git.cwd = cwdVal;
            } catch {
            }
          }
        }
        const planCands = [];
        if (workEv.activePlan?.planId) planCands.push(`${plansDir}/${workEv.activePlan.planId}.md`);
        if (workEv.activePlan?.path && workEv.activePlan.path.startsWith("/")) planCands.push(workEv.activePlan.path);
        for (const p of Array.isArray(facts.referenceDocs) ? facts.referenceDocs : []) {
          if (typeof p === "string" && p.startsWith("/") && p.includes("/plans/") && p.endsWith(".md") && !p.startsWith("/tmp/")) planCands.push(p);
        }
        const uniqPlans = [...new Set(planCands)].slice(0, 5);
        if (uniqPlans.length) {
          const planHits = await Promise.all(uniqPlans.map(async (p) => {
            try {
              return await source.statWire(p, enhSignal) ? p : null;
            } catch {
              return null;
            }
          }));
          const foundPlan = planHits.find(Boolean) || null;
          workEv.activePlan = foundPlan ? { ...workEv.activePlan || {}, path: foundPlan, planId: workEv.activePlan?.planId || "", toolCallId: workEv.activePlan?.toolCallId || "", time: workEv.activePlan?.time || 0, existsChecked: true } : null;
        } else {
          workEv.activePlan = null;
        }
        const kfHits = await Promise.all(workEv.keyFiles.map(async (kf) => {
          try {
            return await source.statWire(kf.path, enhSignal) ? { ...kf, existsChecked: true } : null;
          } catch {
            return null;
          }
        }));
        workEv.keyFiles = kfHits.filter(Boolean).slice(0, 3);
        const cwd = workEv.git.cwd;
        if (cwd) {
          workEv.git.root = cwd;
          let gitDir = "";
          let headTxt = await tryRead(`${cwd}/.git/HEAD`, 4096);
          if (headTxt !== null) {
            gitDir = `${cwd}/.git`;
          } else {
            const gf = await tryRead(`${cwd}/.git`, 4096);
            const gd = gf ? parseGitDirFile(gf) : null;
            if (gd) gitDir = resolvePosixPath(cwd, gd);
            if (gitDir) headTxt = await tryRead(`${gitDir}/HEAD`, 4096);
          }
          if (gitDir && headTxt !== null) {
            const parsed = parseHeadText(headTxt);
            if (parsed?.hash) {
              workEv.git.head = parsed.hash;
              workEv.git.headVerified = true;
            } else if (parsed?.ref) {
              workEv.git.branch = parsed.ref.startsWith("refs/heads/") ? parsed.ref.slice("refs/heads/".length) : parsed.ref;
              const readRef = async (dir) => {
                const t2 = await tryRead(`${dir}/${parsed.ref}`, 4096);
                const v = t2 ? t2.trim() : "";
                return /^[0-9a-f]{40,64}$/i.test(v) ? v.toLowerCase() : "";
              };
              const cdTxt = await tryRead(`${gitDir}/commondir`, 4096);
              const commonDir = cdTxt ? resolvePosixPath(gitDir, cdTxt.trim()) : "";
              let hash = await readRef(gitDir);
              if (!hash && commonDir) hash = await readRef(commonDir);
              if (!hash) {
                const pk = await tryRead(`${gitDir}/packed-refs`, 262144);
                if (pk) hash = findHashInPackedRefs(pk, parsed.ref);
              }
              if (!hash && commonDir) {
                const pk2 = await tryRead(`${commonDir}/packed-refs`, 262144);
                if (pk2) hash = findHashInPackedRefs(pk2, parsed.ref);
              }
              if (hash) {
                workEv.git.head = hash;
                workEv.git.headVerified = true;
              }
            }
          }
        }
        return normalizeHandoffEvidence(workEv);
      };
      let budgetTimer = null;
      try {
        const timeoutP = new Promise((resolve) => {
          budgetTimer = setTimeout(() => resolve(null), remainMs);
        });
        const done = await Promise.race([job().then((ev) => ({ ok: true, ev })).catch(() => ({ ok: false })), timeoutP.then(() => ({ ok: false }))]);
        return { ...facts, handoffEvidence: done && done.ok ? done.ev : skippedEv };
      } catch {
        return { ...facts, handoffEvidence: skippedEv };
      } finally {
        if (budgetTimer !== null) clearTimeout(budgetTimer);
        if (ctx.outerSignal && enhCtrl) {
          try {
            ctx.outerSignal.removeEventListener("abort", onOuterAbort);
          } catch {
          }
        }
      }
    }
    async function loadHandoffFactsForSession(sessionId = "", options2 = {}) {
      const deep = Boolean(options2 && options2.deep === true);
      const sid = String(sessionId || bridgeFeed?.getFocusedSessionId?.() || "");
      const emptyResult = (readFailed = true) => ({
        goal: "",
        initialGoal: "",
        unansweredLatestUser: "",
        constraints: [],
        decisions: [],
        doNotRepeat: [],
        editedFiles: [],
        referenceDocs: [],
        codeFiles: [],
        commands: [],
        assistantNotes: [],
        skippedBadLines: 0,
        openTodos: [],
        todoTotalCount: 0,
        hasTodoSnapshot: false,
        compactionSummary: "",
        compactionSummaryRaw: "",
        compactionAt: 0,
        compactionEventAt: 0,
        summarySections: { goal: "", done: "", next: "", todo: [] },
        lastVerifyFact: null,
        lastCodeEditAt: 0,
        lastTodoAt: 0,
        lastSubstantiveUserAt: 0,
        windowReachedHead: false,
        ledgerRuleLines: [],
        userRequirementLines: [],
        turnSummaries: [],
        skillsUsed: [],
        orientCommands: [],
        scanRangeText: "",
        wirePath: "",
        sessionTitle: "",
        verificationSignal: false,
        readFailed,
        handoffEvidence: normalizeHandoffEvidence(null)
      });
      if (!sid || !source || typeof source.resolveSessionWirePath !== "function" || typeof source.statWire !== "function" || typeof source.readRange !== "function") return emptyResult(true);
      const startedAtMs = Date.now();
      const ctrl = typeof AbortController === "function" ? new AbortController() : null;
      const signal = ctrl?.signal;
      let timer = null;
      const timeoutMs = deep ? 3e3 : 2200;
      const timeoutPromise = new Promise((resolve) => {
        timer = setTimeout(() => {
          try {
            ctrl?.abort();
          } catch {
          }
          resolve(null);
        }, timeoutMs);
      });
      const decodeRange = (bytes, startOffset) => {
        let from = 0;
        if (startOffset > 0) {
          const nl = bytes.indexOf(10);
          from = nl >= 0 ? nl + 1 : bytes.length;
        }
        return new TextDecoder().decode(bytes.subarray(from));
      };
      const work = (async () => {
        const desc = await source.resolveSessionWirePath(sid, "main", signal);
        const absPath = desc && typeof desc === "object" && typeof desc.path === "string" ? desc.path : typeof desc === "string" ? desc : "";
        if (!absPath || !/^(?:\/|[A-Za-z]:)/.test(absPath)) return null;
        const st = await source.statWire(absPath, signal);
        if (!st || !Number.isFinite(Number(st.size)) || Number(st.size) < 0) return null;
        const size = Number(st.size);
        let facts = extractTailHandoffFacts("");
        let verificationSignal = false;
        let scanStart = size;
        if (size > 0) {
          if (!deep) {
            const start2 = Math.max(0, size - MAX_EXTRACT_BYTES);
            const bytes = await source.readRange(absPath, start2, size, signal);
            if (!(bytes instanceof Uint8Array)) return null;
            const tailText = decodeRange(bytes, start2);
            facts = extractTailHandoffFacts(tailText);
            verificationSignal = computeTurnVerificationSignal(tailText);
            scanStart = start2;
          } else {
            const decoder2 = new TextDecoder();
            const concatBytes = (a, b) => {
              if (!a.length) return b;
              if (!b.length) return a;
              const out = new Uint8Array(a.length + b.length);
              out.set(a, 0);
              out.set(b, a.length);
              return out;
            };
            const hasCompactionAfterUserPrompt = (fullText) => {
              if (!fullText.includes("context.apply_compaction")) return false;
              let sawUserPrompt = false;
              for (const ln of fullText.split("\n")) {
                if (!ln || !ln.includes("context.apply_compaction") && !ln.includes("turn.prompt")) continue;
                let obj;
                try {
                  obj = JSON.parse(ln);
                } catch {
                  continue;
                }
                if (!obj || typeof obj !== "object") continue;
                if (obj.type === "turn.prompt") {
                  const kind = obj.origin && typeof obj.origin === "object" ? obj.origin.kind : void 0;
                  if (kind === void 0 || kind === null || kind === "user") sawUserPrompt = true;
                } else if (obj.type === "context.apply_compaction" && sawUserPrompt) {
                  return true;
                }
              }
              return false;
            };
            let curStart = size;
            let carry = new Uint8Array(0);
            let text = "";
            for (let guard = 0; guard < 16; guard += 1) {
              const nextStart = Math.max(0, curStart - MAX_EXTRACT_BYTES);
              const bytes = await source.readRange(absPath, nextStart, curStart, signal);
              if (!(bytes instanceof Uint8Array)) return null;
              const merged = concatBytes(bytes, carry);
              const firstNl = merged.indexOf(10);
              carry = firstNl >= 0 ? merged.subarray(0, firstNl + 1) : merged;
              const from = nextStart > 0 ? firstNl >= 0 ? firstNl + 1 : merged.length : 0;
              const piece = from < merged.length ? decoder2.decode(merged.subarray(from)) : "";
              text = piece + text;
              curStart = nextStart;
              if (hasCompactionAfterUserPrompt(text) || curStart <= 0 || size - curStart >= DEEP_HANDOFF_MAX_BYTES) break;
            }
            scanStart = curStart;
            facts = extractTailHandoffFacts(text);
            verificationSignal = computeTurnVerificationSignal(text);
          }
        }
        const mb = ((size - scanStart) / (1024 * 1024)).toFixed(1);
        const scanRangeText = scanStart > 0 ? `\u7EA6\u672B\u5C3E ${mb} MB \u81F3\u6587\u4EF6\u5C3E` : "\u5168\u91CF\u65E5\u5FD7\uFF08\u81F3\u6587\u4EF6\u5934\uFF09";
        facts.scanRangeText = scanRangeText;
        let sessionTitle = cwdCache[sid] && typeof cwdCache[sid].title === "string" ? cwdCache[sid].title : "";
        if (!sessionTitle && typeof source.readSessionCwd === "function") {
          try {
            const info = await source.readSessionCwd(sid, signal);
            if (info && typeof info.title === "string") sessionTitle = info.title;
          } catch {
          }
        }
        return { facts, wirePath: absPath, sessionTitle, verificationSignal, windowReachedHead: scanStart === 0 };
      })().catch(() => null);
      try {
        const res = await Promise.race([work, timeoutPromise]);
        if (!res || signal?.aborted) return emptyResult(true);
        const prepared = { ...res.facts, windowReachedHead: res.windowReachedHead === true };
        const [filtered, enhFacts] = await Promise.all([
          filterExistingHandoffFiles(prepared, deep),
          enhanceLocalHandoffEvidence(prepared, { absPath: res.wirePath || "", startedAtMs, outerSignal: signal })
        ]);
        if (signal?.aborted) return emptyResult(true);
        const enhanced = { ...filtered, handoffEvidence: enhFacts.handoffEvidence };
        return { ...enhanced, wirePath: res.wirePath, sessionTitle: res.sessionTitle, verificationSignal: Boolean(res.verificationSignal), readFailed: false };
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    }
    function widgetsNeedTail(settings = currentSettings) {
      return Boolean(settings.footerCostEnabled || settings.footerSubTokensEnabled || settings.reminderEnabled || settings.composerDockEnabled);
    }
    function syncTailLoopState() {
      if (!controller || destroyed) return;
      const needed = widgetsNeedTail();
      if (needed && !entryTailLoopRunning) {
        controller.startTailLoop?.();
        entryTailLoopRunning = true;
        const sid = bridgeFeed?.getFocusedSessionId?.() || "";
        controller.setActiveSession?.(sid);
      } else if (!needed && entryTailLoopRunning) {
        controller.stopTailLoop?.();
        entryTailLoopRunning = false;
      }
    }
    function applySettings(nextSettings) {
      currentSettings = normalizeUcSettings(nextSettings);
      widgets?.setSettings?.(currentSettings);
      syncTailLoopState();
      if (entryTailLoopRunning) {
        const sid = bridgeFeed?.getFocusedSessionId?.() || "";
        if (sid && controller?.refreshActiveSession) void controller.refreshActiveSession(sid).then(() => syncWidgets());
      }
      syncWidgets();
      refreshViewModelNow();
    }
    function safeCwdName(value) {
      const s = typeof value === "string" ? value.trim() : "";
      return /^\s*wm_[0-9a-f-]{10,}$/i.test(s) ? "" : s;
    }
    function applyCwdToItems(items) {
      if (!Array.isArray(items)) return items;
      return items.map((item) => {
        const sid = String(item?.sessionId || "");
        const cached = cwdCache[sid];
        const cwdName = cached && cached.name || safeCwdName(item?.cwdName) || "";
        const sessionTitle = cached && typeof cached.title === "string" ? cached.title : "";
        return { ...item, cwdName, sessionTitle };
      });
    }
    function buildViewModel() {
      const baseOpts = computeRangeMergeOptions(rangeState);
      const rawMerged = controller.getMerged({ ...baseOpts, topLimit: 20 });
      let trendDailySeries = Array.isArray(rawMerged?.dailySeries) ? rawMerged.dailySeries : [];
      if (rawMerged && baseOpts.fromDay && baseOpts.toDay) {
        const minTrendDays = Math.max(15, Number(trendDays) || 7);
        const trendFromDay = shiftDayKey(baseOpts.toDay, -(minTrendDays - 1));
        if (baseOpts.fromDay > trendFromDay) {
          const wide = controller.getMerged({ ...baseOpts, fromDay: trendFromDay, prevFromDay: null, prevToDay: null });
          if (wide && Array.isArray(wide.dailySeries)) trendDailySeries = wide.dailySeries;
        }
      }
      const rawModels = Array.isArray(rawMerged?.modelsTable) ? rawMerged.modelsTable : [];
      const modelLabelOf = (m2) => typeof controller.getModelLabel === "function" ? controller.getModelLabel(m2) : m2;
      const modelsTable = rawModels.map((item) => ({
        ...item,
        label: modelLabelOf(item.model),
        kind: typeof controller.getModelKind === "function" ? controller.getModelKind(item.model) : item.model?.startsWith?.("DeepSeek") ? "priced" : "subscription"
      }));
      const modelIdOf = (m2) => typeof controller.getModelBaseId === "function" ? controller.getModelBaseId(m2) : m2;
      const modelGroups = groupModelsForDisplay(modelsTable, {
        labelOf: (m2) => modelLabelOf(m2),
        modelIdOf,
        kindOf: (m2) => typeof controller.getModelKind === "function" ? controller.getModelKind(m2) : "unpriced"
      });
      const groupLabelByKey = new Map(modelGroups.map((g) => [g.key, g.label]));
      const enrichDailyModels = (models) => {
        const byBase = /* @__PURE__ */ new Map();
        for (const m2 of Array.isArray(models) ? models : []) {
          if (!m2?.model) continue;
          const base = modelIdOf(m2.model) || m2.model;
          if (!byBase.has(base)) byBase.set(base, [0, 0, 0, 0]);
          const b = byBase.get(base);
          for (let i = 0; i < 4; i += 1) b[i] += Number(m2.b?.[i]) || 0;
        }
        return [...byBase.entries()].map(([base, b]) => ({
          model: base,
          label: groupLabelByKey.get(base) || modelLabelOf(base),
          b,
          totalTokens: b[0] + b[1] + b[2] + b[3]
        })).sort((a, b) => b.totalTokens - a.totalTokens || a.label.localeCompare(b.label));
      };
      const enrichedDailySeries = trendDailySeries.map((d) => ({
        ...d,
        models: enrichDailyModels(d?.models)
      }));
      const enrichedRangeDailySeries = (Array.isArray(rawMerged?.dailySeries) ? rawMerged.dailySeries : []).map((d) => ({
        ...d,
        models: enrichDailyModels(d?.models)
      }));
      const merged = rawMerged ? {
        ...rawMerged,
        dailySeries: enrichedDailySeries,
        rangeDailySeries: enrichedRangeDailySeries,
        modelsTable,
        modelGroups,
        topSessions: rawMerged.topSessions ? { ...rawMerged.topSessions, items: applyCwdToItems(rawMerged.topSessions.items) } : { items: [] },
        topSubscriptionSessions: rawMerged.topSubscriptionSessions ? { ...rawMerged.topSubscriptionSessions, items: applyCwdToItems(rawMerged.topSubscriptionSessions.items) } : { items: [] }
      } : rawMerged;
      const snap = controller.getSnapshot();
      if (merged) {
        const combined = [...merged.topSessions.items, ...merged.topSubscriptionSessions.items];
        const seen = /* @__PURE__ */ new Set();
        const uniqueTop = combined.filter((item) => {
          const id = item?.sessionId || "";
          if (!id || seen.has(id)) return false;
          seen.add(id);
          return true;
        });
        enrichTopCwdAsync(uniqueTop);
      }
      const now = Date.now();
      const todayKey2 = usageDayKey(new Date(now));
      const prevToday = panel.todayOverview && panel.todayOverview.dayKey === todayKey2 ? panel.todayOverview : null;
      const todayBase = resolveTodayOverviewSnapshot(computeTodayOverview(controller, now, !todayDataReady), prevToday);
      const todayInput = Number(todayBase.uncachedInput) + Number(todayBase.cacheRead) + Number(todayBase.cacheWrite);
      const todayOverview = {
        ...todayBase,
        loading: Boolean(todayBase.loading),
        cacheHitPercent: todayInput > 0 ? Number(todayBase.cacheRead) / todayInput * 100 : null
      };
      const heatFromKey = shiftDayKey(todayKey2, -139);
      const heatMerged = controller.getMerged({ fromDay: heatFromKey, toDay: todayKey2, prevFromDay: null, prevToDay: null });
      const dailyInput = {};
      let activeDays = 0;
      let peakDay = null;
      let peakTokens = 0;
      let dailySumTotal = 0;
      for (const item of Array.isArray(heatMerged?.dailySeries) ? heatMerged.dailySeries : []) {
        const day = String(item?.day || "");
        if (!day || day < heatFromKey || day > todayKey2) continue;
        const b = Array.isArray(item.b) ? item.b : [0, 0, 0, 0];
        const input = (Number(b[0]) || 0) + (Number(b[1]) || 0) + (Number(b[2]) || 0);
        const output = Number(b[3]) || 0;
        dailyInput[day] = { input, output };
        const total = input + output;
        dailySumTotal += total;
        if (total > 0) activeDays += 1;
        if (total > peakTokens) {
          peakTokens = total;
          peakDay = day;
        }
      }
      const heatTotal = Number(heatMerged?.rangeKpis?.totalTokens) > 0 ? Number(heatMerged.rangeKpis.totalTokens) : dailySumTotal;
      const heatSubTokens = Number(heatMerged?.rangeKpis?.subagentTokens) || 0;
      const heatMainTokens = Math.max(0, heatTotal - heatSubTokens);
      const heatmapOverview = {
        dayCount: 140,
        startKey: heatFromKey,
        endKey: todayKey2,
        dailyInput,
        activeDays,
        totalTokens: heatTotal,
        activeDailyAvgTokens: activeDays > 0 ? Math.round(heatTotal / activeDays) : 0,
        mainSessionTokens: heatMainTokens,
        subagentTokens: heatSubTokens,
        peakDay,
        peakTokens,
        maxTotal: peakTokens
      };
      const curAlias = resolveChannelModelAlias();
      const curKind = curAlias ? typeof controller.getModelKind === "function" ? controller.getModelKind(curAlias) : /deepseek/i.test(curAlias) ? "priced" : "subscription" : "";
      const boundRow = curKind === "subscription" ? matchQuotaRowExact(bridgeFeed.getSharedQuotaSnapshot?.()?.kimiRows, curAlias) : null;
      const activeChannelId = boundRow ? String(boundRow.id || "") : "";
      return {
        status: snap.status,
        progress: snap.progress,
        failedCount: snap.failedCount || 0,
        lastRefreshAt: snap.lastRefreshAt || 0,
        routeMapsReady: snap.routeMapsReady !== false,
        rangePreset: rangeState.type,
        range: merged.range,
        settings: currentSettings,
        trendDays,
        todayOverview,
        heatmapOverview,
        activeChannelId,
        merged,
        sharedQuota: bridgeFeed.getSharedQuotaSnapshot(),
        quotaSamples: bridgeFeed.getQuotaSamples?.() || [],
        quotaSamplesByChannel: bridgeFeed.getQuotaSamplesByChannel?.() || null,
        activationAt: controller.getActivationAt?.() || 0
      };
    }
    function hasFreshCwdCache(sid) {
      return Boolean(cwdCache[sid] && cwdCache[sid].v === 2);
    }
    function loadCwdShared(sid) {
      if (hasFreshCwdCache(sid)) return Promise.resolve(cwdCache[sid]);
      if (cwdInflight.has(sid)) return cwdInflight.get(sid);
      const promise = Promise.resolve().then(() => source.readSessionCwd(sid)).then((info) => {
        const rec = {
          v: 2,
          name: typeof info?.cwdName === "string" ? info.cwdName : "",
          title: typeof info?.title === "string" ? info.title : "",
          createdAt: info?.createdAt || null
        };
        cwdCache[sid] = rec;
        return rec;
      }).catch(() => {
        cwdCache[sid] = { v: 2, name: "", title: "", createdAt: null };
        return cwdCache[sid];
      }).finally(() => {
        cwdInflight.delete(sid);
      });
      cwdInflight.set(sid, promise);
      return promise;
    }
    function loadSessionCwdOnce(sid) {
      if (!sid || hasFreshCwdCache(sid) || typeof source?.readSessionCwd !== "function") return;
      loadCwdShared(sid).then(() => {
        if (destroyed) return;
        if (store?.setMeta) void Promise.resolve(store.setMeta("cwdCache", { ...cwdCache })).catch(() => {
        });
        if (bridgeFeed?.getFocusedSessionId?.() === sid) syncWidgets();
        if (overlayOpen) scheduleViewRefresh();
      });
    }
    function currentCwdForSession(sid) {
      if (!sid) return "";
      const rec = controller?.getRecords?.().find((r) => r?.sessionId === sid && r.cwdName);
      const fallbackName = rec?.cwdName || "";
      if (!hasFreshCwdCache(sid) && source?.readSessionCwd) loadSessionCwdOnce(sid);
      const cached = cwdCache[sid];
      return cached && cached.name || fallbackName || "";
    }
    function enrichTopCwdAsync(items) {
      if (!source?.readSessionCwd || !Array.isArray(items)) return;
      const sids = [...new Set(items.slice(0, 20).map((it) => it?.sessionId).filter(Boolean))].filter((sid) => !hasFreshCwdCache(sid));
      if (!sids.length) return;
      const genAtStart = viewGen;
      Promise.all(sids.map((sid) => loadCwdShared(sid))).then(() => {
        if (destroyed) return;
        if (store?.setMeta) void Promise.resolve(store.setMeta("cwdCache", { ...cwdCache })).catch(() => {
        });
        if (!overlayOpen || genAtStart !== viewGen) return;
        scheduleViewRefresh();
      }).catch(() => {
      });
    }
    function refreshViewModelNow() {
      if (destroyed || !overlayOpen || !view || !controller) return;
      view.update(buildViewModel());
    }
    function viewCallbacks() {
      return {
        onClose: () => closeOverlay("back"),
        onRefresh: () => {
          if (controller?.refreshDashboard) void controller.refreshDashboard({ discoverNew: false, force: true });
        },
        onDiscoverNew: () => {
          if (controller?.refreshDashboard) void controller.refreshDashboard({ discoverNew: true, force: true });
        },
        onRebuildIndex: () => {
          if (!controller?.rebuildIndex) return Promise.resolve();
          const myGen = viewGen;
          const resumeLoopIfOpen = () => {
            if (destroyed || !overlayOpen || myGen !== viewGen) return;
            controller?.startDashboardLoop?.();
            dashboardLoopRunning = controller?.getStats ? Boolean(controller.getStats().isDashboardLoopRunning) : true;
            refreshViewModelNow();
          };
          return Promise.resolve().then(() => controller.rebuildIndex()).then(resumeLoopIfOpen, resumeLoopIfOpen);
        },
        onRangeChange: (next) => {
          rangeState = normalizeRangeState(next);
          refreshViewModelNow();
        },
        onTrendDaysChange: (days) => {
          trendDays = Number(days) === 15 ? 15 : 7;
          refreshViewModelNow();
        },
        onSettingsChange: (nextSettings) => applySettings(nextSettings),
        onRefreshQuota: () => refreshQuotaManual(),
        onRefreshBalance: () => refreshBalanceManual(),
        onOpenSession: (sid) => {
          const path = sessionNavPath(sid);
          if (!path) return;
          closeOverlay("open-session");
          win.location?.assign?.(path);
        },
        getCacheProbeState: () => ({
          ...ensureCacheProbe().getSnapshot(),
          models: listNonSubscriptionModelsForProbe()
        }),
        onStartCacheProbe: (modelAlias) => ensureCacheProbe().startProbe(modelAlias, { modelId: resolveProbeModelId(modelAlias) }),
        onCancelCacheProbe: (modelAlias) => ensureCacheProbe().cancelProbe(modelAlias)
      };
    }
    function refreshQuotaManual() {
      if (typeof options.onRefreshQuota === "function") {
        options.onRefreshQuota();
      } else {
        void Promise.resolve().then(() => (init_direct(), direct_exports)).then((mod) => mod.pollQuotaNow()).catch(() => {
        });
      }
      refreshViewModelNow();
      trackTimeout(() => {
        syncWidgets();
        refreshViewModelNow();
      }, 1e3);
    }
    function triggerBalanceFetch() {
      if (typeof options.onRefreshBalance === "function") {
        options.onRefreshBalance();
        return Promise.resolve();
      }
      return Promise.resolve().then(() => (init_direct(), direct_exports)).then((mod) => mod.refreshExternalNow()).catch(() => {
      });
    }
    function refreshBalanceManual() {
      void triggerBalanceFetch().finally(() => {
        if (destroyed) return;
        syncWidgets();
        refreshViewModelNow();
      });
    }
    function ensureDeepSeekBalanceFill() {
      if (destroyed) return;
      const ds = bridgeFeed?.getSharedQuotaSnapshot?.()?.deepseek;
      if (ds && Number.isFinite(Number(ds.total))) return;
      const nowMs = Date.now();
      if (nowMs - lastAutoBalanceFetchAt < 6e4) return;
      lastAutoBalanceFetchAt = nowMs;
      void triggerBalanceFetch().finally(() => {
        if (destroyed) return;
        syncWidgets();
        refreshViewModelNow();
      });
    }
    function openOverlay(sectionTarget = null) {
      if (destroyed || overlayOpen) {
        if (overlayOpen && sectionTarget === "quota") view?.focusQuota?.();
        return;
      }
      mountSidebarButton();
      overlayOpen = true;
      overlaySessionAtOpen = bridgeFeed?.getFocusedSessionId?.() || "";
      openedPathname = win.location?.pathname || "";
      overlayEl = doc.createElement("div");
      overlayEl.id = UC_OVERLAY_ROOT_ID;
      overlayEl.setAttribute("role", "region");
      overlayEl.setAttribute("aria-label", m()["page.title"]);
      overlayEl.tabIndex = -1;
      const loading = doc.createElement("div");
      loading.className = "kcm-uc-overlay-loading";
      loading.textContent = m()["status.loading"];
      overlayEl.appendChild(loading);
      updateOverlayGeometryOnCreate(overlayEl);
      doc.body.appendChild(overlayEl);
      syncHostColorScheme();
      win.addEventListener?.("resize", onResize);
      doc.addEventListener?.("click", onDocClickWhileOpen, true);
      syncEntryButtonState();
      dispatchStateEvent();
      viewGen += 1;
      const myGen = viewGen;
      overlayReadyPromise = (async () => {
        await ensureRuntimeDeps();
        if (destroyed || !overlayOpen || myGen !== viewGen) return;
        attachBridgeFeed();
        if (store?.getMeta) {
          try {
            const cachedCwd = await store.getMeta("cwdCache");
            if (cachedCwd && typeof cachedCwd === "object") Object.assign(cwdCache, cachedCwd);
          } catch {
          }
        }
        if (destroyed || !overlayOpen || myGen !== viewGen) return;
        syncTailLoopState();
        if (!view) {
          if (factories.createView) {
            view = factories.createView({ doc, getLocale: () => locale(), callbacks: viewCallbacks() });
          } else {
            const vMod = await Promise.resolve().then(() => (init_page_view(), page_view_exports));
            view = vMod.createUsageDashboardView({ doc, getLocale: () => locale(), callbacks: viewCallbacks() });
          }
          if (destroyed || !overlayOpen || myGen !== viewGen) {
            view?.destroy?.();
            view = null;
            return;
          }
          overlayEl.textContent = "";
          view.mount(overlayEl);
          syncHostColorScheme();
          refreshViewModelNow();
          const initialFocus = overlayEl.querySelector(".kcm-uc-refresh") || overlayEl;
          try {
            initialFocus.focus({ preventScroll: true });
          } catch {
            initialFocus.focus?.();
          }
          if (sectionTarget === "quota") view.focusQuota?.();
        }
        controller.startDashboardLoop?.();
        dashboardLoopRunning = true;
        await controller.refreshDashboard({ discoverNew: firstDashboardOpen, force: false });
        firstDashboardOpen = false;
        if (!destroyed && overlayOpen && myGen === viewGen) refreshViewModelNow();
      })().catch((error) => {
        if (!destroyed && overlayEl && overlayOpen) {
          const note = doc.createElement("div");
          note.className = "kcm-uc-overlay-loading";
          note.textContent = `${m()["status.stale"]} (${String(error?.message || error).slice(0, 120)})`;
          overlayEl.replaceChildren(note);
        }
      });
    }
    function updateOverlayGeometryOnCreate(el) {
      el.style.left = `${computeSidebarRight()}px`;
    }
    function detectHostColorScheme() {
      try {
        const candidates = [
          win.getComputedStyle?.(doc.body)?.backgroundColor || "",
          win.getComputedStyle?.(doc.documentElement)?.backgroundColor || ""
        ];
        for (const bg of candidates) {
          const m2 = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/.exec(bg);
          if (!m2) continue;
          if (m2[4] !== void 0 && Number(m2[4]) === 0) continue;
          const lum = 0.299 * Number(m2[1]) + 0.587 * Number(m2[2]) + 0.114 * Number(m2[3]);
          return lum < 128 ? "dark" : "light";
        }
      } catch {
      }
      try {
        return win.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
      } catch {
      }
      return "";
    }
    function syncHostColorScheme() {
      if (!overlayOpen || !overlayEl) return;
      const scheme = detectHostColorScheme();
      if (!scheme) return;
      overlayEl.style.colorScheme = scheme;
      const rootEl = overlayEl.querySelector?.(".kcm-uc-root");
      if (rootEl) rootEl.style.colorScheme = scheme;
    }
    function closeOverlay(reason = "") {
      if (!overlayOpen && !view && !overlayEl) return;
      overlayOpen = false;
      viewGen += 1;
      dashboardLoopRunning = false;
      if (controller?.stopDashboardLoop) controller.stopDashboardLoop();
      clearTrackedTimeout(syncTimer);
      syncTimer = null;
      if (view) {
        view.destroy?.();
        view = null;
      }
      if (overlayEl) {
        overlayEl.remove();
        overlayEl = null;
      }
      win.removeEventListener?.("resize", onResize);
      doc.removeEventListener?.("click", onDocClickWhileOpen, true);
      syncEntryButtonState();
      if (reason !== "teardown") dispatchStateEvent();
      syncTailLoopState();
    }
    function toggleOverlay() {
      if (overlayOpen) closeOverlay("toggle");
      else openOverlay();
    }
    function housekeepingTick() {
      if (destroyed) return;
      const btn = doc.getElementById(UC_ENTRY_BUTTON_ID);
      if (!btn || !btn.isConnected) mountSidebarButton();
      syncEntryButtonState();
      if (overlayOpen) {
        updateOverlayGeometry();
        syncHostColorScheme();
        const currentPath = win.location?.pathname || "";
        if (currentPath !== openedPathname) closeOverlay("pathname-change");
      }
      const sidNow = bridgeFeed?.getFocusedSessionId?.() || "";
      let changed = handleFocusChange(sidNow);
      const label = doc.querySelector(SELECTORS.modelPillLabel)?.textContent?.trim() || "";
      if (label !== lastDomModelLabel) {
        lastDomModelLabel = label;
        if (label && typeof controller?.findAliasByModelLabel === "function") {
          const mapped = controller.findAliasByModelLabel(label);
          if (mapped) {
            domModelOverride = { alias: mapped, since: Date.now(), source: "dom" };
            changed = true;
          }
        }
      }
      const ddOpen = Boolean(doc.querySelector(SELECTORS.modelDropdownList));
      const checkedNow = ddOpen ? readOpenDropdownAlias(doc, { isKnown: isKnownChannelAlias }) : "";
      if (checkedNow !== lastOpenCheckedAlias) {
        lastOpenCheckedAlias = checkedNow;
        changed = true;
      }
      if (lastDropdownOpen && !ddOpen) refreshDefaultModelSoon(true);
      lastDropdownOpen = ddOpen;
      if (changed) {
        syncWidgets();
        if (sidNow) scheduleLiveRefresh(sidNow, 40);
      }
      const nowMs = Date.now();
      if (nowMs - lastProbeTickAt >= 3e4) {
        lastProbeTickAt = nowMs;
        try {
          void Promise.resolve(ensureCacheProbe().tick()).catch(() => {
          });
        } catch {
        }
      }
      syncTodayFreshness();
    }
    function teardown() {
      if (destroyed) return;
      closeOverlay("teardown");
      destroyed = true;
      contextSeq += 1;
      for (const entry of contextFetches.values()) {
        try {
          entry.ctrl?.abort();
        } catch {
        }
      }
      contextFetches.clear();
      contextFetchAtByKey.clear();
      tailLiveTimer = null;
      contextFetchTimer = null;
      cwdInflight.clear();
      for (const id of [...oneShotTimers]) timers.clearTimeout(id);
      oneShotTimers.clear();
      for (const id of [...intervalTimers]) timers.clearInterval(id);
      intervalTimers.clear();
      if (bridgeUnsubscribe) {
        try {
          bridgeUnsubscribe();
        } catch {
        }
        bridgeUnsubscribe = null;
      }
      if (panel.cacheHint) panel.cacheHint.turnOpen = false;
      try {
        widgets?.dispose?.();
      } catch {
      }
      try {
        cacheProbe?.dispose?.();
      } catch {
      }
      try {
        controller?.destroy?.();
      } catch {
      }
      try {
        bridgeFeed?.dispose?.();
      } catch {
      }
      doc.removeEventListener?.("keydown", onKeydown);
      doc.removeEventListener?.("click", onDocClickWhileOpen, true);
      doc.removeEventListener?.("click", onModelDropdownClick, true);
      win.removeEventListener?.("storage", onStorage);
      win.removeEventListener?.("focus", onCacheProbeWake);
      doc.removeEventListener?.("visibilitychange", onCacheProbeWake);
      win.removeEventListener?.("resize", onResize);
      const btn = doc.getElementById(UC_ENTRY_BUTTON_ID);
      if (btn) btn.remove();
      if (entryStyleEl) entryStyleEl.remove();
      if (win.__kcmUsageCenterEntry === instance) win.__kcmUsageCenterEntry = null;
      if (activeOpenOverlay === openOverlay) activeOpenOverlay = null;
    }
    mountSidebarButton();
    ensureWidgetStyles(doc);
    doc.addEventListener?.("click", onModelDropdownClick, true);
    doc.addEventListener?.("keydown", onKeydown);
    win.addEventListener?.("storage", onStorage);
    win.addEventListener?.("focus", onCacheProbeWake);
    doc.addEventListener?.("visibilitychange", onCacheProbeWake);
    if (bridgeFeed) attachBridgeFeed();
    try {
      ensureCacheProbe();
    } catch {
    }
    trackInterval(housekeepingTick, intervalMs);
    const instance = {
      open: openOverlay,
      close: () => closeOverlay("api"),
      toggle: toggleOverlay,
      isOpen: () => overlayOpen,
      teardown,
      housekeepingTick,
      refreshActiveSessionNow: async () => {
        if (destroyed || !controller || !bridgeFeed) return;
        const sid = bridgeFeed.getFocusedSessionId() || "";
        if (!sid) return;
        await Promise.all([
          Promise.resolve(controller.refreshActiveSession?.(sid)).catch(() => {
          }),
          fetchNativeContextNow(sid, true)
        ]);
        if (!destroyed) syncWidgets();
      },
      whenSettled: () => overlayReadyPromise,
      getStats: () => ({
        destroyed,
        overlayOpen,
        entryButtonMounted: Boolean(doc.getElementById(UC_ENTRY_BUTTON_ID)?.isConnected),
        viewMounted: Boolean(view),
        dashboardLoopRunning: controller?.getStats ? Boolean(controller.getStats().isDashboardLoopRunning) : dashboardLoopRunning,
        tailLoopRunning: entryTailLoopRunning,
        entryActiveTimers: oneShotTimers.size + intervalTimers.size,
        widgetStats: widgets?.getStats?.() || null,
        controllerStats: controller?.getStats?.() || null
      })
    };
    win.__kcmUsageCenterEntry = instance;
    activeOpenOverlay = openOverlay;
    syncTodayOverview();
    instance.ready = ensureRuntimeDeps().then(async () => {
      if (destroyed) return;
      attachBridgeFeed();
      currentSettings = widgets.getSettings ? normalizeUcSettings({ ...currentSettings, ...widgets.getSettings() }) : currentSettings;
      if (store?.getMeta) {
        store.getMeta("cwdCache").then((c) => {
          if (c && typeof c === "object") Object.assign(cwdCache, c);
        }).catch(() => {
        });
      }
      syncTailLoopState();
      syncWidgets();
      ensureDeepSeekBalanceFill();
      const sid = bridgeFeed?.getFocusedSessionId?.() || "";
      lastFocusedSid = sid;
      if (sid && controller) controller.setActiveSession?.(sid);
      if (sid && controller?.refreshActiveSession) {
        await Promise.all([
          controller.refreshActiveSession(sid).catch(() => {
          }),
          fetchNativeContextNow(sid, true)
        ]);
        if (!destroyed) syncWidgets();
      }
    }).catch((error) => {
      try {
        globalThis.__kcmDebug = { ...globalThis.__kcmDebug, usageCenterError: String(error?.message || error).slice(0, 160) };
      } catch {
      }
    });
    return instance;
  }
  function createNoopInstance() {
    return {
      open() {
      },
      close() {
      },
      toggle() {
      },
      isOpen: () => false,
      teardown() {
      },
      housekeepingTick() {
      },
      whenSettled: () => Promise.resolve(),
      getStats: () => ({ destroyed: true, entryActiveTimers: 0 })
    };
  }
  function safeStorage(win) {
    try {
      return win.localStorage || null;
    } catch {
      return null;
    }
  }

  // src/cli-usage.js
  init_metrics();
  init_session_files();
  var READ_CHUNK_BYTES = 1024 * 1024;

  // src/content/usage-daily.js
  init_metrics();
  init_panel_state();
  init_render();

  // src/host-patterns.js
  var DEFAULT_WEB_PORT = 58627;
  var STATIC_URL_PATTERNS = [
    `http://127.0.0.1:${DEFAULT_WEB_PORT}/*`,
    `http://localhost:${DEFAULT_WEB_PORT}/*`,
    "https://code-rc.kimi.com/*"
  ];

  // src/content/usage-daily.js
  var cliRefreshTimer = null;
  var cliAutoPollTimer = null;
  function disposeUsageDaily() {
    if (cliRefreshTimer) clearTimeout(cliRefreshTimer);
    cliRefreshTimer = null;
    if (cliAutoPollTimer) clearInterval(cliAutoPollTimer);
    cliAutoPollTimer = null;
  }

  // src/panel-app.js
  init_contracts();
  panel.standaloneMode = true;
  var panelDisposed = Boolean(globalThis.__kcmOfficialDisabled);
  var ucEntryInstance = null;
  var PANEL_WIDGET_CONFIG = defaultDesktopPanelWidgetConfig();
  if (!panelDisposed) {
    initWidgetStructure({
      isDisposed: () => panelDisposed,
      // 标题行点击：本地数值与折线样本清空重计（额度/统计由 direct.js 轮询与
      // loader 快照在下一周期自动补齐，无需额外请求）
      manualRefresh: () => {
        resetMetrics();
        panel.sessionSamples.length = 0;
        panel.turnDurations.length = 0;
        renderAll();
      },
      // 余额口径的刷新小图标：让 loader 立刻重读一次 wallet.js 快照；
      // direct.js 提供的活余额未到位或快照更新时由它兜底
      refreshBalance: () => globalThis.__kcmRefreshWallet?.(),
      // 授权 / 额度 / 外部账户的数据都由 direct.js 直连提供，这里只留空桩
      // （widget-structure 与扩展共用，注入模式无对应动作）
      beginOAuth: () => {
      },
      fetchQuota: () => {
      },
      fetchExternalProviders: () => {
      },
      // 额度模块 ≡ 菜单的「账号管理…」入口：打开 accounts.js 的账号管理小视图
      openAccountsManager: () => openAccountsManager(),
      openUsageCenter: () => openUsageCenterOverlay(),
      // 宠物模块 ≡ 菜单的「面板宠物…」入口：打开 pets.js 的宠物配置小视图
      openPetsManager: () => openPetsManager(),
      // 无「连接本地 CLI」目录授权动作：锁位由 widget-structure 改述为统计积累中
      cliLockAccumulate: true
    });
    initPet({
      isDisposed: () => panelDisposed,
      getSessionId,
      // 素材直读通道：页面与 IndexedDB 素材库同源（app://），不走 background 中转
      fetchActivePetAsset
    });
    initRender({
      isDisposed: () => panelDisposed,
      petUpdateStatus,
      // 额度行到点补拉：某行 resetMs 过时触发 kap 主额度补拉
      onQuotaReset: () => pollQuotaNow(),
      roamPetSetStatus
    });
    installBridge();
    const host = document.createElement("div");
    host.id = "ksb-panel-host";
    if (typeof globalThis.__kcmMountInto === "function") {
      globalThis.__kcmMountInto(host);
    } else {
      document.body.appendChild(host);
    }
    mountWidget(host);
    initCacheHint();
    window.addEventListener("pagehide", disposeCacheHint, { once: true });
  }
  window.__kcmSyncLocale = () => {
    if (panelDisposed) return;
    try {
      if (localStorage.getItem("kimi-locale") && syncLocaleFromPage()) renderWidgetStructure();
    } catch (error) {
    }
  };
  if (!panelDisposed) window.__kcmSyncLocale();
  function removeKcmDomAndStyles() {
    const ids = ["ksb-panel-host", UC_ENTRY_BUTTON_ID, UC_OVERLAY_ROOT_ID, "kcm-data-status", "kcm-panel-css"];
    for (const id of ids) {
      try {
        document.getElementById(id)?.remove();
      } catch (error) {
      }
    }
    const selectors = ["[data-kcm-uc-owner]", ".kcm-uc-modal-backdrop", ".kcm-uc-inline-bar", "style[data-kcm-uc-widget]", "style[data-kcm-uc-page]"];
    for (const sel of selectors) {
      try {
        document.querySelectorAll(sel).forEach((el) => el.remove());
      } catch (error) {
      }
    }
    document.documentElement.classList.remove("ksb-sidebar-tidy");
    document.body?.classList.remove("ksb-sidebar-tidy");
    panel.els = null;
  }
  window.__kcmTeardownAll = () => {
    const first = !panelDisposed;
    panelDisposed = true;
    if (first) {
      try {
        cancelLongPress();
        clearDrag();
        if (isEditing()) exitEditMode();
      } catch (error) {
      }
      try {
        ucEntryInstance?.teardown?.();
      } catch (error) {
      }
      ucEntryInstance = null;
      try {
        disposeBridge();
      } catch (error) {
      }
      try {
        disposeAccountsDomain();
      } catch (error) {
      }
      try {
        disposePetsDomain();
      } catch (error) {
      }
      try {
        disposeCacheHint();
      } catch (error) {
      }
      try {
        disposePet();
      } catch (error) {
      }
      try {
        disposeRender();
      } catch (error) {
      }
      try {
        disposeUsageDaily();
      } catch (error) {
      }
      try {
        stopDirectMode();
      } catch (error) {
      }
    }
    removeKcmDomAndStyles();
    return true;
  };
  async function bootstrap() {
    if (panelDisposed || globalThis.__kcmOfficialDisabled) {
      panelDisposed = true;
      return;
    }
    try {
      const stored = await chrome.storage.local.get(CONFIG_STORAGE_KEY);
      if (stored[CONFIG_STORAGE_KEY] == null) {
        await chrome.storage.local.set({ [CONFIG_STORAGE_KEY]: PANEL_WIDGET_CONFIG }).catch(() => {
        });
      }
      await loadWidgetConfig();
    } catch (error) {
      console.warn("[Kimi Status] \u9762\u677F\u914D\u7F6E\u52A0\u8F7D\u5931\u8D25", error);
      applyWidgetConfig(PANEL_WIDGET_CONFIG);
    }
    if (panelDisposed) return;
    markBridgeReady();
    installStatusTicker();
    try {
      await initAccountsDomain();
    } catch (error) {
      console.warn("[Kimi Status] \u8D26\u53F7\u57DF\u521D\u59CB\u5316\u5931\u8D25", error);
    }
    if (panelDisposed) return;
    try {
      await panelPetLoadConfig();
      if (panelDisposed) return;
      initPetsDomain();
    } catch (error) {
      console.warn("[Kimi Status] \u9762\u677F\u5BA0\u7269\u521D\u59CB\u5316\u5931\u8D25", error);
    }
    if (panelDisposed) return;
    try {
      startDirectMode();
    } catch (error) {
      console.error("[Kimi Status] \u76F4\u8FDE\u6A21\u5F0F\u542F\u52A8\u5931\u8D25", error);
    }
    if (panelDisposed) return;
    window.dispatchEvent(new Event("kcm:panel-ready"));
    try {
      ucEntryInstance = mountUsageCenterEntry();
    } catch (error) {
      console.warn("[Kimi Status] \u7528\u91CF\u4E0E\u989D\u5EA6\u4E2D\u5FC3\u6302\u8F7D\u5931\u8D25", error);
    }
  }
  bootstrap();
})();
