/* Codex Pet 面板播放器：一个 div + CSS background-position 逐帧播放，无 canvas。
 *
 * 图集契约（与 Codex 官方完全一致，社区宠物零转换直接用）：
 * - spritesheet.webp，8 列，每格 192x208，每一行一个动作；
 * - v1 共 9 行（1536x1872），v2 共 11 行（前 9 行相同，多出的环视行不消费）。
 *
 * 播放语义照抄 Codex 官方（codex-rs pets/model.rs）：
 * - idle 帧时长是预览表的 6 倍（官方低干扰降速：[1680,660,660,840,840,1920]ms），
 *   其余行与官方一致；
 * - 应用状态：工具执行=running-right（第 1 行奔跑循环：整行 8 帧，或跳过起立帧的后 3 帧）、思考中=running（第 7 行站立发电光）、
 *   回复=review、子代理=waving、失败=failed；
 * - 一次性动作播完直接回基底循环（官方 fallback 语义，不做额外收尾）；
 * - prefers-reduced-motion：静态显示 idle 第一帧（官方约定）。
 *
 * 面板内嵌使用（pet-panel.js）：元素由调用方挂载，无定位/拖拽/环视/hover；
 * 忙→闲不自动播 review（庆祝由面板 turn 生命周期带 >1s 守卫驱动）。
 */
'use strict';

const CELL_W = 192;
const CELL_H = 208;
const COLS = 8;

// 官方动画表：行号 + 每帧时长 ms。
// 尺寸统一规则：按主体包围盒对角线对齐站立基准（computeFrameSizeCompensation），
// 默认倍率 0.86–1.14、宽度增长 ≤1.12；个别原始画幅偏小的行用 fit 放宽上限。
// running-right 行两种素材画法，运行时按该行像素自动区分（measureSpriteFrameMetrics.fullRunRow）：
// - 整行 8 帧奔跑：整行 8 格互不重复（如 petscodex chibi Pikachu 高度接近站立 ≥80%；
//   或补齐奔跑帧后的红帽皮卡丘，短画幅但前后半行不成对重复），从列 0 起整行 8 帧循环（110ms/帧）；
// - 旧版红帽皮卡丘（capvolt 4 姿态 ×2）：前后半行成对重复（列 i 与列 i+4 近似），画幅只有站立约 65%，
//   跳过站立帧只循环列 1→2→3（140ms/帧、3 帧 420ms/圈）。
const RUN_FULL_ROW_DURATIONS = [110, 110, 110, 110, 110, 110, 110, 110];
// 前后半行重复判定：列 i 与列 i+4 的不透明像素平均 RGB 差（0–255）低于该阈值视为重复半行
const RUN_REPEAT_MAE_LIMIT = 20;
const STATES = {
  idle: { row: 0, durations: [1680, 660, 660, 840, 840, 1920] },
  'running-right': {
    row: 1,
    start: 1,
    durations: [140, 140, 140],
    fit: { maxScale: 1.4, maxWidthGrowth: 1.2 }
  },
  'running-left': {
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

function stateColumns(def) {
  if (def.steps) {
    const cols = new Set();
    for (const s of def.steps) cols.add(s.col);
    for (const s of def.loopSteps || []) cols.add(s.col);
    return [...cols];
  }
  const start = def.start || 0;
  const count = Math.min(COLS - start, def.durations.length);
  return Array.from({ length: count }, (_, i) => start + i);
}

function stateStep(def, index) {
  if (def.steps) {
    if (index < def.steps.length) return def.steps[index];
    const loop = def.loopSteps || [];
    return loop[(index - def.steps.length) % loop.length];
  }
  return { col: (def.start || 0) + index, ms: def.durations[index] };
}

// 宿主会话状态 → 图集动作（全部按会话状态自动触发，不再把活跃工作合并成一个 running）：
// 思考专注发电光 running（第 7 行站立发电光）、工具执行奔跑 running-right（第 1 行：整行 8 帧奔跑循环，或旧版素材跳过起立帧的后 3 帧循环）、回复审阅 review、子代理互动 waving；
// 限流播 failed 的彩色生气循环（不在 DEAD_STATUSES 故不灰显）；未连接/未授权 failed 播后灰显定格。
const AGENT_STATE_MAP = {
  idle: 'idle',
  thinking: 'running',
  executing: 'running-right',
  replying: 'review',
  subagent: 'waving',
  ratelimit: 'failed',
  offline: 'failed',
  unauthorized: 'failed'
};
const DEAD_STATUSES = ['offline', 'unauthorized'];

// 跨状态视觉尺寸统一（素材各行画幅高矮不同但中心均在格中心）：按主体包围盒对角线对齐站立基准，
// 限幅等比补偿 + 中心锁定，防止过宽膨胀；蹲伏/奔跑等矮姿态不会被过度放大
const NORM_SCALE_MIN = 0.86;
const NORM_SCALE_MAX = 1.14;
const NORM_MAX_W_GROWTH = 1.12;
const NORM_CACHE_LIMIT = 8;
const spriteMetricsCache = new Map();

function medianNumber(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const m = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Number(m.toFixed(4));
}

export function computeFrameSizeCompensation(box, refSize, cellW = CELL_W, cellH = CELL_H, limits = null) {
  const fallback = { scale: 1, txPct: 0, tyPct: 0, transform: 'none' };
  if (!box || !refSize) return fallback;
  const nums = [box.minX, box.maxX, box.minY, box.maxY, refSize.width, refSize.height, cellW, cellH].map(Number);
  if (!nums.every((n) => Number.isFinite(n))) return fallback;
  const [minX, maxX, minY, maxY, refW, refH, cw, ch] = nums;
  if (minX < 0 || maxX < minX || maxX >= cw || minY < 0 || maxY < minY || maxY >= ch) return fallback;
  if (!(refW > 0) || !(refH > 0) || !(cw > 0) || !(ch > 0)) return fallback;
  const maxScale = Number.isFinite(limits?.maxScale) && limits.maxScale > 0 ? limits.maxScale : NORM_SCALE_MAX;
  const maxWidthGrowth = Number.isFinite(limits?.maxWidthGrowth) && limits.maxWidthGrowth > 0
    ? limits.maxWidthGrowth
    : NORM_MAX_W_GROWTH;
  const bh = maxY - minY + 1;
  const bw = maxX - minX + 1;
  const sByDiag = Math.hypot(refW, refH) / Math.hypot(bw, bh);
  const sByWCap = (refW * maxWidthGrowth) / bw;
  const s = Math.min(maxScale, sByWCap, Math.max(NORM_SCALE_MIN, sByDiag));
  let scale = Math.floor(s * 10000) / 10000;
  if (!(scale > 0)) return fallback;
  if (bw * scale > refW * maxWidthGrowth) scale = Number((scale - 0.0001).toFixed(4));
  if (!(scale > 0) || bw * scale > refW * maxWidthGrowth + 1e-9) return fallback;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const txPct = Number(((-scale * (cx - cw / 2)) / cw * 100).toFixed(4));
  const tyPct = Number(((-scale * (cy - ch / 2)) / ch * 100).toFixed(4));
  if (!Number.isFinite(txPct) || !Number.isFinite(tyPct)) return fallback;
  return { scale, txPct, tyPct, transform: `translate(${txPct}%, ${tyPct}%) scale(${scale})` };
}

// 两格之间不透明像素的平均 RGB 差（0–255）：两侧都透明跳过，单侧透明按该项最大差 255/通道计差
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

// 旧版 4 姿态 ×2 奔跑行：列 0–3 与列 4–7 全部 4 对均近似（任一对 MAE >= 阈值即非旧版）
function hasRepeatedRunHalf(data, cw, row) {
  for (let col = 0; col < COLS / 2; col++) {
    if (framePairMeanDiff(data, cw, row, col, col + COLS / 2) >= RUN_REPEAT_MAE_LIMIT) return false;
  }
  return true;
}

function digest128Hex(str) {
  let a = 0x811c9dc5, b = 0x9e3779b1, c = 0x85ebca77, d = 0xc2b2ae3d;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ (code + (i & 0xff)), 0x01000193);
    c = Math.imul(c ^ (code + ((i >> 8) & 0xff)), 0x85ebca6b);
    d = Math.imul(d ^ (code + ((i >> 16) & 0xff)), 0xc2b2ae35);
  }
  a = Math.imul(a ^ (a >>> 16), 0x85ebca6b);
  b = Math.imul(b ^ (b >>> 16), 0xc2b2ae35);
  c = Math.imul(c ^ (c >>> 15), 0x27d4eb2f);
  d = Math.imul(d ^ (d >>> 15), 0x165667b1);
  return [a, b, c, d].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
}

// 普通短 URL 直接作键；data URL / 超长 URL 用长度 + 128-bit 摘要短字符串，避免把数 MB data URL 留在 Map 键上
function spriteCacheKey(src) {
  const url = src || '';
  if (!url.startsWith('data:') && url.length <= 512) return url;
  return `${url.length}:${digest128Hex(url)}`;
}

function measureSpriteFrameMetrics(img) {
  if (typeof window === 'undefined' || typeof window.HTMLElement !== 'function' || !(img instanceof window.HTMLElement)) {
    return null;
  }
  const cacheKey = spriteCacheKey(img.src || '');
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
      const canvas = doc.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(img, 0, 0, cw, ch);
        const data = ctx.getImageData(0, 0, cw, ch).data;
        const boxes = {};
        for (const [name, def] of Object.entries(STATES)) {
          const list = new Array(COLS).fill(null);
          const cols = name === 'running-right'
            ? Array.from({ length: COLS }, (_, i) => i)
            : stateColumns(def);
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
            list[col] = maxX >= 0 ? { minX, minY, maxX, maxY } : null;
          }
          boxes[name] = list;
        }
        const idleBoxes = (boxes.idle || []).filter(Boolean);
        if (idleBoxes.length) {
          const refSize = {
            width: medianNumber(idleBoxes.map((b) => b.maxX - b.minX + 1)),
            height: medianNumber(idleBoxes.map((b) => b.maxY - b.minY + 1))
          };
          const runBoxes = (boxes['running-right'] || []).filter(Boolean);
          const runHeight = medianNumber(runBoxes.map((b) => b.maxY - b.minY + 1));
          const tallRunRow = runBoxes.length >= 6 && runHeight >= refSize.height * 0.8;
          const shortDistinctRow = runBoxes.length === COLS && !hasRepeatedRunHalf(data, cw, STATES['running-right'].row);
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
    im.onerror = () => reject(new Error('spritesheet load failed: ' + src));
    im.src = src;
  });
}

/**
 * 创建一只面板宠物（内嵌播放器）。
 * @param {object} opts
 * @param {string} opts.imageUrl 图集 URL（chrome.runtime.getURL 或 data: URL）
 * @param {number} [opts.scale=1] 显示缩放（1 = 原始像素 192x208），背景图与取帧坐标同步缩放
 * @returns {Promise<{el: HTMLElement, setStatus: Function, playChain: Function, resetForSessionSwitch: Function, destroy: Function}>}
 */
async function createPanelPet(opts) {
  const imageUrl = opts && opts.imageUrl;
  if (!imageUrl) throw new Error('PanelPet: imageUrl is required');
  const scale = Number.isFinite(opts?.scale) && opts.scale > 0 ? opts.scale : 1;
  const viewW = CELL_W * scale;
  const viewH = CELL_H * scale;

  // 校验图集合规（CSS 背景按自然尺寸渲染，无需读取宽高参与绘制）
  const img = await loadImage(imageUrl);
  const rows = Math.floor(img.height / CELL_H);
  if (img.width !== CELL_W * COLS || img.height % CELL_H !== 0 || rows < 9) {
    throw new Error(`PanelPet: unexpected atlas size ${img.width}x${img.height}`);
  }

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const normMetrics = measureSpriteFrameMetrics(img);
  // 整行 8 格互不重复的奔跑素材（petscodex chibi Pikachu、补齐版红帽皮卡丘）直接整行循环；
  // 旧版前后半行重复素材（capvolt 4 姿态 ×2）沿用跳过起立帧的后 3 帧规则
  const playStates = { ...STATES };
  if (normMetrics?.fullRunRow) {
    playStates['running-right'] = {
      ...STATES['running-right'],
      start: 0,
      durations: RUN_FULL_ROW_DURATIONS
    };
  }

  const el = document.createElement('div');
  el.className = 'ksb-panel-pet';
  el.style.cssText =
    `position:relative;width:${viewW}px;height:${viewH}px;margin:0;padding:0;` +
    `background-image:url("${imageUrl.replace(/"/g, '%22')}");background-repeat:no-repeat;` +
    `background-size:${CELL_W * COLS * scale}px auto;` +
    'transform-origin:50% 50%;' +
    'image-rendering:pixelated;image-rendering:crisp-edges;' +
    'user-select:none;-webkit-user-select:none;';

  /* ---------- 播放核心：定时器逐帧改 background-position ----------
   * current 正在播放的动作；base 是 agent 状态决定的基底循环；
   * pending 是一次性动作队列，播空后回到 base。 */

  let timer = null;
  let timerActive = false;
  let frame = 0;
  let current = 'idle';
  let loopCurrent = true;
  let base = 'idle';
  let pending = [];
  let frozen = false; // 离线/未授权：播完 failed 后定格灰显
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
    if (frozen && current === base) return; // 定格在基底第一帧
    timerActive = true;
    timer = setTimeout(tick, stateStep(playStates[current], frame).ms);
  }

  function enter(name, { loop = false } = {}) {
    const def = playStates[name];
    if (!def) return;
    if (reduced && name !== 'idle') return;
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
        enter(base, { loop: true }); // 一次性动作播完，回基底
        return;
      }
    }
    showFrame();
    scheduleNext();
  }

  // 播一条一次性动作链（自动接回基底）
  function playChain(names) {
    if (destroyed || !Array.isArray(names) || !names.length) return;
    pending = names.slice(1);
    enter(names[0], { loop: false });
  }

  /* ---------- agent 状态联动 ---------- */

  let agentStatus = 'idle';

  function setStatus(status) {
    if (destroyed) return;
    const next = typeof status === 'string' && AGENT_STATE_MAP[status] ? status : 'idle';
    if (next === agentStatus) return;
    agentStatus = next;
    const dead = DEAD_STATUSES.includes(next);
    el.classList.toggle('ksb-panel-pet-dim', dead);
    frozen = dead;
    const prevBase = base;
    base = dead ? 'idle' : AGENT_STATE_MAP[next];
    if (reduced) return;

    if (dead) {
      playChain(['failed']); // failed 播一遍 → 灰显定格（frozen 生效于回基底时）
      return;
    }
    // 基底没变且正在播基底：不打断当前循环帧；一次性动作播完自然回最新 base，不提前清 pending
    if (!loopCurrent) return;
    if (base === prevBase && current === base && timerActive) return;
    pending = [];
    enter(base, { loop: true });
  }

  // 切会话时由面板会话钩子调用：丢弃旧会话未播完的一次性插播链与旧灰显态，
  // 把内部 agentStatus 置哨兵 '' 保证随后落地的目标会话 setStatus 一定执行对齐，不播开场动作。
  function resetForSessionSwitch() {
    if (destroyed) return;
    pending = [];
    frozen = false;
    el.classList.remove('ksb-panel-pet-dim');
    agentStatus = '';
    if (!reduced) enter(base, { loop: true });
  }

  /* ---------- 启动与销毁 ---------- */

  if (reduced) {
    // 减弱动态：官方约定静态显示 idle 第一帧
    current = 'idle';
    frame = 0;
    showFrame();
  } else {
    enter(base, { loop: true }); // 官方无登场动作：直接进入 idle 基底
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

  return { el, setStatus, playChain, resetForSessionSwitch, destroy };
}


export { createPanelPet, STATES, CELL_W, CELL_H };
