/* 面板补丁 loader：由桌面端 desktop-dist/index.html 末尾的
   <script src="/kcm/loader.js?v=N"> 引入（N 为载荷内容哈希，
   Electron 子资源缓存不发校验头，只能靠查询参数穿透）。
   职责：kap 源解析 / 资产映射 / 挂载点 / 落盘快照数据桥（usage-daily、wallet）。
   usage-daily.js 里既带按天/按小时统计，也带按会话（代理 × 模型）汇总——
   后者是切会话时本地恢复的底数。
   数据由 panel-app.js 的直连模式（direct.js）连 kap-server。 */
(() => {
  if (window.__kcmInjected) return;
  window.__kcmInjected = true;

  // 自身版本号：改版只改 index.html 里的 ?v=N，子资源全跟着它走
  let V = '0';
  try {
    V = new URL(document.currentScript.src).searchParams.get('v') || '0';
  } catch (e) { /* 保底 */ }

  // kap 源三级获取：
  // ① URL 的 kimi_origin 参数——桌面端主进程每次加载页面时拼入（最权威，
  //    重启换端口自动跟随）；
  // ② 桌面端 SPA 自己的 sessionStorage['kimi-desktop-server-origin']——
  //    Cmd+R 重载后 URL 不再带参数，但 SPA 的会话存储里就是它定位 kap 用的源；
  // ③ localStorage 缓存——跨客户端重启（重启后 ① 会带新值覆盖）。
  // direct.js 另有 performance 资源记录的第四级兜底。
  function loopbackOrigin(value) {
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) return '';
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return '';
      if (!url.port || url.username || url.password) return '';
      return url.origin;
    } catch { return ''; }
  }
  try {
    const urlOrigin = loopbackOrigin(new URLSearchParams(location.search).get('kimi_origin'));
    if (urlOrigin) {
      window.__kcmKapOrigin = urlOrigin;
      try { localStorage.setItem('kcm.kapOrigin', urlOrigin); } catch (e) { /* 忽略 */ }
    }
    window.__kcmKapOrigin = loopbackOrigin(window.__kcmKapOrigin);
    if (!window.__kcmKapOrigin) {
      const spa = loopbackOrigin(sessionStorage.getItem('kimi-desktop-server-origin'));
      if (spa) window.__kcmKapOrigin = spa;
    }
    if (!window.__kcmKapOrigin) {
      const cached = loopbackOrigin(localStorage.getItem('kcm.kapOrigin'));
      if (cached) window.__kcmKapOrigin = cached;
    }
  } catch (e) { /* 忽略，走兜底 */ }

  // 落盘快照：usage-daily.js（安装器 wire.jsonl 全量扫描）/ wallet.js 两个
  // 文件由安装器与技能写入，都用 script 标签加载——与 loader 自身同一通路，
  // 不受页面 CSP 对 fetch 的限制。统计先探测小版本文件，版本变化才加载完整数据。
  // 文件缺席（全新环境未预填）属正常：面板从安装时刻开始积累。
  //
  // 诊断状态写全局：面板的状态文案 ticker（status-copy.js）从这里取
  // fileState / kapKnown 归并等级；六段技术串仍由下方状态行展示
  let usageFileState = '载入中';
  let usageLoadedOnce = false;
  const publishDiag = () => {
    try {
      window.__kcmDebug = {
        ...window.__kcmDebug,
        fileState: usageFileState,
        kapKnown: Boolean(window.__kcmKapOrigin)
      };
    } catch (e) { /* 忽略 */ }
  };

  // 轮询：连续失败按指数退避（上限 5 分钟）。文件长期缺席时不必每 30s
  // 往控制台刷一条 404；一旦加载成功立即回到基础节奏。
  const POLL_BACKOFF_MAX_MS = 5 * 60_000;
  const startPolling = ({ src, versionSrc = '', read, readVersion = () => '', baseMs, onState = () => {}, onPayload, retryOnError = true }) => {
    let lastText = '';
    let lastVersion = '';
    let versioned = Boolean(versionSrc);
    let delay = baseMs;
    let timer = null;
    let loadSeq = 0;

    const arm = (ms) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => check(), ms);
    };
    function load(force = false, version = '') {
      if (window.__kcmOfficialDisabled) { arm(baseMs); return; }
      if (timer) { clearTimeout(timer); timer = null; }
      const mySeq = ++loadSeq;
      const s = document.createElement('script');
      s.src = src + '?t=' + Date.now();
      s.onload = () => {
        s.remove();
        if (mySeq !== loadSeq) return; // 乱序迟到响应不得回退 lastVersion/推送旧数据
        delay = baseMs;
        const j = read();
        if (!j || typeof j !== 'object') {
          onState('missing');
          arm(baseMs);
          return;
        }
        onState('loaded');
        // 桥未就绪时不消费内容：去重标记只在推送真正送达后才更新。
        if (!window.__kcm) { arm(baseMs); return; }
        if (versioned) {
          if (!force && version && version === lastVersion) { arm(baseMs); return; }
          if (version) lastVersion = version;
        } else {
          const text = JSON.stringify(j);
          if (!force && text === lastText) { arm(baseMs); return; }
          lastText = text;
        }
        if (!window.__kcmOfficialDisabled) onPayload(j);
        arm(baseMs);
      };
      s.onerror = () => {
        s.remove();
        if (mySeq !== loadSeq) return;
        onState('error');
        if (!retryOnError) return;
        arm(delay);
        delay = Math.min(POLL_BACKOFF_MAX_MS, delay * 2);
      };
      document.head.appendChild(s);
    }
    function check() {
      if (window.__kcmOfficialDisabled) { arm(baseMs); return; }
      if (!versioned) { load(); return; }
      const probeSeq = ++loadSeq;
      const probe = document.createElement('script');
      probe.src = versionSrc + '?t=' + Date.now();
      probe.onload = () => {
        probe.remove();
        if (probeSeq !== loadSeq) return;
        const version = String(readVersion() || '');
        if (!version) { versioned = false; load(); return; }
        onState('loaded');
        if (version === lastVersion) { arm(baseMs); return; }
        load(false, version);
      };
      probe.onerror = () => {
        probe.remove();
        if (probeSeq !== loadSeq) return;
        versioned = false;
        load();
      };
      document.head.appendChild(probe);
    }
    check();
    return { push: () => load(true, versioned ? String(readVersion() || '') : '') };
  };

  const usagePoller = startPolling({
    src: '/kcm/usage-daily.js',
    versionSrc: '/kcm/usage-daily-version.js',
    baseMs: 30_000,
    read: () => window.__kcmUsageDaily,
    readVersion: () => window.__kcmUsageDailyVersion,
    onState: (state) => {
      if (state === 'loaded') {
        usageLoadedOnce = true;
        usageFileState = '已载入';
        return;
      }
      if (state === 'missing') {
        usageFileState = '无历史';
        return;
      }
      // 首次加载失败按「无历史」处理：全新环境安装器不落 usage-daily.js 属正常，
      // 而 onerror 分辨不出「文件不存在」与「文件在但读不了」——只能按是否
      // 成功过判断。文件确实读过一次之后再失败，才是真的异常
      // （状态字典：无历史＝文件缺席；加载失败＝文件在但读不了 → 重装）
      usageFileState = usageLoadedOnce ? '加载失败' : '无历史';
    },
    onPayload: (j) => window.__kcm.push({
      v: 1, type: 'usageDaily',
      daily: j.daily, hourly: j.hourly, sessions: j.sessions,
      secondaryModel: j.secondaryModel, connected: true
    })
  });
  // 面板装配完成信号（panel-app bootstrap 派发）：补推一次，消掉首轮时序差
  window.addEventListener('kcm:panel-ready', () => usagePoller.push(), { once: true });

  // 外部账户不走文件：direct.js 每 60 秒直连客户端自己的 provider 配置与厂商
  // 余额接口，结果直接从 push 管道进来（这一层不需要任何落盘快照）。

  // 加油包余额快照（fetch-wallet.mjs 产出）：以 quota 消息的 wallet 字段
  // 送达（handleQuota 里 limit5h/limit7d 可缺席，只更新余额位）。
  // fetchedAt 一并带上：bridge 据此判断「用户刚跑过刷新余额」——kap 活数据
  // （direct.js 的 extraUsage，本机实测恒 null）未到位时它兜底，到位后只有
  // 更新的快照才生效。手动刷新小图标走 __kcmRefreshWallet：立刻重读一次文件
  // （文件没变就是同值，不算错；变了立刻生效——技能刷过快照就是这条路）。
  // 文件缺席（无加油包/无凭据）属正常：首次失败后停止自动重试，避免每 5 分钟
  // 一条 404 红错；手动刷新或下次页面加载/安装重写后再重试，成功后恢复周期轮询。
  const walletPoller = startPolling({
    src: '/kcm/wallet.js',
    baseMs: 60_000,
    read: () => window.__kcmWallet,
    retryOnError: false,
    onPayload: (j) => window.__kcm.push({ v: 1, type: 'quota', quota: { wallet: j.wallet }, walletFetchedAt: j.fetchedAt })
  });
  window.__kcmRefreshWallet = () => walletPoller.push();

  // 额度与 OAuth 账号快照（accounts.mjs 15s watcher 产出：api.kimi.com 无 CORS，
  // 额度拉取只能在 Node 侧跑）：10s 轮询 + 聚焦补拉，相位叠加最坏约 25s 到面板
  let lastAccountsPushAt = 0;
  const accountsPoller = startPolling({
    src: '/kcm/quota-accounts.js',
    baseMs: 10_000,
    read: () => window.__kcmQuotaAccounts,
    onPayload: (j) => window.__kcm.push({
      v: 1,
      type: 'quotaAccounts',
      accounts: j.accounts || [],
      oauthAccounts: j.oauthAccounts || []
    })
  });
  const pushAccountsThrottled = () => {
    const now = Date.now();
    if (now - lastAccountsPushAt < 5_000) return;
    lastAccountsPushAt = now;
    accountsPoller.push();
  };
  window.addEventListener('kcm:panel-ready', pushAccountsThrottled, { once: true });
  window.addEventListener('focus', pushAccountsThrottled);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pushAccountsThrottled();
  });

  // 宠物终端安装产物（pet-install.mjs 写入）：petdex 主站无 CORS，桌面端装宠物
  // 走终端工具，装完写 pending-pet.js，这里推给面板入库
  const pendingPetPoller = startPolling({
    src: '/kcm/pending-pet.js',
    baseMs: 20_000,
    read: () => window.__kcmPendingPet,
    onPayload: (j) => window.__kcm.push({ v: 1, type: 'petInstall', pet: j })
  });
  // 宠物视图的「我已安装，刷新」按钮：立即拉一轮快照（不走退避节奏）
  window.__kcmRefreshSnapshots = () => pendingPetPoller.push();
  // 桌面宠物由 Skill 管理：长期素材库在用户目录，这里只轮询 Skill 发布到
  // 载荷目录的当前配置；只有 enabled 后宠物播放器才会加载 active.webp。
  const petPoller = startPolling({
    src: '/kcm/pet/config.js',
    baseMs: 1_000,
    read: () => window.__kcmPetConfig,
    onPayload: (config) => window.__kcm.push({ v: 1, type: 'petConfig', config })
  });
  window.addEventListener('kcm:panel-ready', () => petPoller.push(), { once: true });

  // 面板资源同目录直链（shims.resolveResourcePath 优先命中这个映射）
  window.__kcmAssets = {
    'rive/rive.wasm': '/kcm/rive/rive.wasm?v=' + V,
    'rive/kimi_avatar_web-PnsTWI-X.riv': '/kcm/rive/kimi_avatar_web-PnsTWI-X.riv?v=' + V,
    'rive/kimi_avatar_default-srYjF2HV.riv': '/kcm/rive/kimi_avatar_default-srYjF2HV.riv?v=' + V
  };

  // 挂载点与 kimi-code-monitor 扩展一致：aside.side > .col 里 side-footer 之前
  let panelHost = null;
  window.__kcmMountInto = (host) => {
    const col = document.querySelector('aside.side > .col');
    if (!col) return false;
    panelHost = host;
    const footer = col.querySelector('.side-footer');
    footer ? col.insertBefore(host, footer) : col.appendChild(host);
    return true;
  };

  // 看门狗：SPA 重绘把面板卸载时挂回；顺带刷新锁位上的诊断状态行
  // （只在数据未到位、锁可见时展示；各环节状态来自 loader 与 direct.js 的 __kcmDebug）
  let watchdogStarted = false;
  const startWatchdog = () => {
    if (watchdogStarted) return;
    watchdogStarted = true;
    let lastStatusElement = null;
    let lastStatusText = '';
    setInterval(() => {
      if (window.__kcmOfficialDisabled) return;
      window.__kcmSyncLocale?.();
      const host = panelHost || document.getElementById('ksb-panel-host');
      if (host && !host.isConnected) window.__kcmMountInto(host);
      publishDiag();
      const status = document.getElementById('kcm-data-status');
      if (status) {
        const d = window.__kcmDebug || {};
        const path = location.pathname && location.pathname !== '/'
          ? (location.pathname.length > 22 ? location.pathname.slice(0, 22) + '…' : location.pathname)
          : '/';
        const text = [
          '路径 ' + path,
          'kap ' + (window.__kcmKapOrigin ? '已知' : '未知'),
          '数据 ' + usageFileState,
          'WS ' + (d.wsState || '?'),
          '焦点 ' + (d.focusedSid ? String(d.focusedSid).slice(0, 8) : '无'),
          '桥 ' + (d.dispatchError ? '异常' : (d.usageDailyOk ? 'OK' : '?'))
        ].join(' · ');
        if (status !== lastStatusElement || text !== lastStatusText) {
          status.textContent = text;
          lastStatusElement = status;
          lastStatusText = text;
        }
      }
    }, 1000);
  };

  const STATE_URL = 'http://127.0.0.1:17891/plugin-state';
  const STATE_CACHE_KEY = 'kcm.officialPluginEnabled';
  const STATE_TIMEOUT_MS = 1500;
  const STATE_POLL_MS = 4000;

  let bootInjected = false;
  let appLoading = false;
  let pendingLoadApp = null;
  let appScriptInjected = false;
  let tornDownForDisable = false;
  let reloadTriggered = false;
  let gateRetryTimer = null;

  const readCachedEnabled = () => {
    try {
      const v = window.localStorage.getItem(STATE_CACHE_KEY);
      if (v === 'true') return true;
      if (v === 'false') return false;
    } catch (e) { /* 忽略 */ }
    return null;
  };
  const writeCachedEnabled = (val) => {
    try { window.localStorage.setItem(STATE_CACHE_KEY, val ? 'true' : 'false'); } catch (e) { /* 忽略 */ }
  };

  const ensureGateStyle = () => {
    if (!document.head || document.getElementById('kcm-official-gate-css')) return;
    const st = document.createElement('style');
    st.id = 'kcm-official-gate-css';
    st.textContent = '.kcm-official-disabled #ksb-panel-host, .kcm-official-disabled #kcm-uc-entry, '
      + '.kcm-official-disabled #kcm-uc-overlay, .kcm-official-disabled [data-kcm-uc-owner], '
      + '.kcm-official-disabled .kcm-uc-inline-bar, .kcm-official-disabled .kcm-uc-modal-backdrop { display: none !important; }';
    document.head.appendChild(st);
  };

  function queryOfficialState() {
    if (typeof window.fetch !== 'function') return Promise.resolve({ known: false });
    return new Promise((resolve) => {
      let settled = false;
      const ctrl = typeof window.AbortController === 'function' ? new window.AbortController() : null;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => {
        try { ctrl?.abort(); } catch (e) { /* 忽略 */ }
        finish({ known: false });
      }, STATE_TIMEOUT_MS);
      try {
        window.fetch(STATE_URL, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
          .then((res) => (res && res.ok ? res.json() : null))
          .then((d) => {
            if (!d || d.plugin !== 'kcm-usage' || typeof d.registered !== 'boolean' || typeof d.enabled !== 'boolean') {
              finish({ known: false });
              return;
            }
            const effective = d.registered ? d.enabled : true;
            writeCachedEnabled(effective);
            finish({ known: true, enabled: effective, registered: d.registered });
          })
          .catch(() => finish({ known: false }));
      } catch (e) {
        finish({ known: false });
      }
    });
  }

  const effectiveGateState = (st) => (st.known ? st.enabled : (readCachedEnabled() !== false));

  const startBootWhenReady = () => {
    if (window.__kcmOfficialDisabled || bootInjected) return;
    if (boot()) return;
    if (gateRetryTimer) clearInterval(gateRetryTimer);
    let tries = 0;
    gateRetryTimer = setInterval(() => {
      tries += 1;
      if (window.__kcmOfficialDisabled || bootInjected || boot() || tries >= 20) {
        clearInterval(gateRetryTimer);
        gateRetryTimer = null;
      }
    }, 500);
  };

  const applyOfficialGate = (enabled) => {
    try { if (!document || !document.documentElement) return; } catch (e) { return; }
    if (!enabled) {
      window.__kcmOfficialDisabled = true;
      document.documentElement.classList.add('kcm-official-disabled');
      if (gateRetryTimer) { clearInterval(gateRetryTimer); gateRetryTimer = null; }
      if (!tornDownForDisable && typeof window.__kcmTeardownAll === 'function') {
        tornDownForDisable = true;
        try { window.__kcmTeardownAll(); } catch (e) { /* 忽略 */ }
      }
      return;
    }
    const wasDisabled = window.__kcmOfficialDisabled === true;
    window.__kcmOfficialDisabled = false;
    document.documentElement.classList.remove('kcm-official-disabled');
    tornDownForDisable = false;
    if (!wasDisabled) {
      startBootWhenReady();
      return;
    }
    if (appScriptInjected) {
      if (!reloadTriggered) {
        reloadTriggered = true;
        try {
          if (typeof window.__kcmReloadPage === 'function') window.__kcmReloadPage();
          else window.location.reload();
        } catch (e) { /* 忽略 */ }
      }
    } else if (bootInjected && pendingLoadApp) {
      pendingLoadApp();
    } else {
      startBootWhenReady();
    }
  };

  let gateInFlight = false;
  let gatePolledOnce = false;
  const pollOfficialGate = () => {
    if (gateInFlight) return;
    if (gatePolledOnce && document.hidden) return; // 隐藏页跳过受控轮询，首次进入必查
    gatePolledOnce = true;
    gateInFlight = true;
    queryOfficialState().then(
      (st) => { gateInFlight = false; applyOfficialGate(effectiveGateState(st)); },
      () => { gateInFlight = false; applyOfficialGate(readCachedEnabled() !== false); }
    );
  };

  const boot = () => {
    if (window.__kcmOfficialDisabled || bootInjected) return true;
    if (!document.head || !document.querySelector('aside.side > .col')) return false;
    bootInjected = true;
    if (!document.getElementById('kcm-panel-css')) {
      const link = document.createElement('link');
      link.id = 'kcm-panel-css';
      link.rel = 'stylesheet';
      link.href = '/kcm/content.css?v=' + V;
      document.head.appendChild(link);
    }
    // Rive 运行库先于面板装配；加载失败只影响动画，不阻断核心面板
    const rive = document.createElement('script');
    rive.src = '/kcm/rive/rive.js?v=' + V;
    const loadApp = () => {
      if (appLoading || window.__kcmOfficialDisabled) return;
      appLoading = true;
      appScriptInjected = true;
      const app = document.createElement('script');
      app.src = '/kcm/panel-app.js?v=' + V;
      document.head.appendChild(app);
    };
    pendingLoadApp = loadApp;
    rive.onload = loadApp;
    rive.onerror = loadApp;
    document.head.appendChild(rive);
    startWatchdog();
    return true;
  };

  ensureGateStyle();
  pollOfficialGate();
  setInterval(pollOfficialGate, STATE_POLL_MS);
  window.addEventListener('focus', pollOfficialGate);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pollOfficialGate(); });
})();
