import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import * as spriteMod from '../src/pet/panel-avatar-sprite.js';

function centerOfAfterTransform(box, res, cellW = 192, cellH = 208) {
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  // transform: translate(tx%, ty%) scale(s)（origin 50% 50%）：d -> s*d + (t%/100)*cell
  const outX = res.scale * (cx - cellW / 2) + (res.txPct / 100) * cellW;
  const outY = res.scale * (cy - cellH / 2) + (res.tyPct / 100) * cellH;
  return { dx: outX, dy: outY };
}

test('computeFrameSizeCompensation：按主体包围盒对角线统一尺寸，中心锁定在元素中心', () => {
  const fn = spriteMod.computeFrameSizeCompensation;
  assert.equal(typeof fn, 'function', '导出纯函数 computeFrameSizeCompensation');
  const ref = { width: 180, height: 180 };
  const refDiag = Math.hypot(180, 180);

  const same = fn({ minX: 6, maxX: 185, minY: 14, maxY: 193 }, ref);
  assert.ok(Math.abs(same.scale - 1) < 1e-3, `同尺寸 scale 应近 1，实际 ${same.scale}`);
  const cSame = centerOfAfterTransform({ minX: 6, maxX: 185, minY: 14, maxY: 193 }, same);
  assert.ok(Math.abs(cSame.dx) < 0.5 && Math.abs(cSame.dy) < 0.5, '中心偏移补偿后应落回元素中心');

  const shorter = { minX: 6, maxX: 185, minY: 14, maxY: 163 }; // 180x150 矮框
  const rShort = fn(shorter, ref);
  assert.ok(Math.abs(rShort.scale - refDiag / Math.hypot(180, 150)) < 0.001,
    `矮框应按对角线放大 ≈${(refDiag / Math.hypot(180, 150)).toFixed(3)}，实际 ${rShort.scale}`);
  assert.ok(Math.abs(Math.hypot(180 * rShort.scale, 150 * rShort.scale) - refDiag) < 0.5,
    '补偿后对角线应贴近基准对角线');
  const cShort = centerOfAfterTransform(shorter, rShort);
  assert.ok(Math.abs(cShort.dx) < 0.5 && Math.abs(cShort.dy) < 0.5, '偏心小框补偿后中心仍在元素中心');

  const taller = { minX: 6, maxX: 185, minY: 4, maxY: 203 }; // 180x200 高框
  const rTall = fn(taller, ref);
  assert.ok(rTall.scale < 1 && Math.abs(rTall.scale - refDiag / Math.hypot(180, 200)) < 0.001,
    `高框应按对角线略缩，实际 ${rTall.scale}`);
  assert.ok(Math.abs(Math.hypot(180 * rTall.scale, 200 * rTall.scale) - refDiag) < 0.5,
    '高框补偿后对角线贴近基准对角线');
});

test('computeFrameSizeCompensation：自定义 limits 让矮小奔跑帧按对角线与站立同尺寸，默认仍受 1.14 上限', () => {
  const fn = spriteMod.computeFrameSizeCompensation;
  const ref = { width: 182, height: 181 };
  const refDiag = Math.hypot(182, 181);
  const runBox = { minX: 13, maxX: 177, minY: 45, maxY: 162 }; // 165x118 奔跑跨步帧
  const def = fn(runBox, ref);
  assert.ok(def.scale <= 1.14 + 1e-6, `默认仍钳到 1.14，实际 ${def.scale}`);
  const run = fn(runBox, ref, 192, 208, { maxScale: 1.4, maxWidthGrowth: 1.2 });
  const scaledDiag = Math.hypot(165 * run.scale, 118 * run.scale);
  assert.ok(Math.abs(scaledDiag - refDiag) < 0.5,
    `奔跑帧补偿后对角线应≈站立 ${refDiag.toFixed(1)}，实际 ${scaledDiag.toFixed(1)}`);
  assert.ok(run.scale > 1.24 && run.scale < 1.3, `对角线匹配倍率应≈1.265，实际 ${run.scale}`);
  const c = centerOfAfterTransform(runBox, run);
  assert.ok(Math.abs(c.dx) < 0.5 && Math.abs(c.dy) < 0.5, '奔跑帧缩放后中心仍锁定元素中心');
  const wide = fn({ minX: 0, maxX: 191, minY: 40, maxY: 169 }, ref, 192, 208, { maxScale: 1.4, maxWidthGrowth: 1.2 });
  assert.ok(192 * wide.scale <= 182 * 1.2 + 1e-3, `自定义宽度上限仍钳制，实际宽 ${192 * wide.scale}`);
});

test('computeFrameSizeCompensation：倍率上限/下限与宽度增长上限钳制，空 box 回退原样', () => {
  const fn = spriteMod.computeFrameSizeCompensation;
  const ref = { width: 182, height: 182 };

  const tiny = { minX: 5, maxX: 186, minY: 42, maxY: 165 }; // h=124 极端蹲伏
  const rTiny = fn(tiny, ref);
  assert.ok(rTiny.scale <= 1.14 + 1e-6, `极端蹲伏放大倍率不得超过上限 1.14，实际 ${rTiny.scale}`);
  assert.ok(rTiny.scale > 1.1, '上限内应尽量补偿');

  const huge = { minX: 5, maxX: 186, minY: 5, maxY: 202 }; // h=198
  const rHuge = fn(huge, ref);
  assert.ok(rHuge.scale >= 0.86 - 1e-6, '缩放下限不低于 0.86');

  const wideShort = { minX: 0, maxX: 191, minY: 40, maxY: 169 }; // bw=192 已超宽、bh=130 很矮
  const rWide = fn(wideShort, ref);
  const wAfter = (wideShort.maxX - wideShort.minX + 1) * rWide.scale;
  assert.ok(wAfter <= ref.width * 1.12 + 1e-3, `宽度增长硬上限优先：补偿后宽 ${wAfter} 不得超基线宽 112%`);

  const empty = fn(null, ref);
  assert.equal(empty.scale, 1);
  assert.equal(empty.transform, 'none');

  // 非有限值 / 越界包围盒一律安全回退，绝不产出 Infinity/NaN transform
  const invalidBoxes = [
    { minX: 0, maxX: 100, minY: 0, maxY: Infinity },
    { minX: NaN, maxX: 100, minY: 0, maxY: 100 },
    { minX: -5, maxX: 100, minY: 0, maxY: 100 },
    { minX: 50, maxX: 40, minY: 0, maxY: 100 },
    { minX: 0, maxX: 192, minY: 0, maxY: 100 },
    { minX: 0, maxX: 100, minY: 0, maxY: 208 }
  ];
  for (const b of invalidBoxes) {
    assert.deepEqual(fn(b, ref), { scale: 1, txPct: 0, tyPct: 0, transform: 'none' });
  }
  assert.equal(fn(validBox(), { width: Infinity, height: 180 }).transform, 'none');
  function validBox() { return { minX: 5, maxX: 100, minY: 5, maxY: 100 }; }

  // 极端细高框导致 sByWCap 极小时，也不得被最小正数抬升而突破宽度硬上限
  const ultraThin = { minX: 0, maxX: 1, minY: 0, maxY: 207 };
  const tinyRef = { width: 0.0001, height: 180 };
  const rUltra = fn(ultraThin, tinyRef);
  assert.ok(rUltra.transform === 'none' || 2 * rUltra.scale <= tinyRef.width * 1.12 + 1e-12, '极小宽度上限不得被反向突破');
});

test('createPanelPet 集成：真实 HTMLImageElement + 合成像素测量后随状态写补偿 transform，假 Image 安全回退', async (t) => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  // 保留原生 HTMLImageElement 原型（instanceof HTMLElement 为 true），仅拦截 src setter 立即回调 onload 避免真解码
  Object.defineProperty(dom.window.HTMLImageElement.prototype, 'src', {
    configurable: true,
    get() { return this._src; },
    set(v) {
      this._src = v;
      this.width = 1536;
      this.height = 1872;
      queueMicrotask(() => this.onload?.());
    }
  });
  globalThis.Image = dom.window.Image;
  dom.window.matchMedia = () => ({ matches: false });
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  t.after(() => dom.window.close());

  // 合成 1536x1872 RGBA 像素：idle(row0) 高 180、running-right(row1) 高 170、waving(row3) 高 150，其余按 180
  const W = 1536, H = 1872;
  const data = new Uint8ClampedArray(W * H * 4);
  const heights = [180, 170, 130, 150, 124, 160, 180, 170, 175];
  for (let r = 0; r < 9; r++) {
    const bh = heights[r];
    const y0 = 104 - Math.floor(bh / 2);
    for (let c = 0; c < 8; c++) {
      for (let yy = 0; yy < bh; yy++) {
        const py = r * 208 + y0 + yy;
        for (let x = 12 + c * 192; x < 180 + c * 192; x++) {
          data[(py * W + x) * 4 + 3] = 255;
        }
      }
    }
  }
  const origGetContext = dom.window.HTMLCanvasElement.prototype.getContext;
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    drawImage() {},
    getImageData: () => ({ data })
  });
  t.after(() => { dom.window.HTMLCanvasElement.prototype.getContext = origGetContext; });

  const { createPanelPet } = spriteMod;
  const inst = await createPanelPet({ imageUrl: 'data:image/webp;base64,FAKE-UNIQUE-NORM', scale: 1 });
  try {
    const parseScale = () => {
      const m = inst.el.style.transform.match(/scale\(([\d.]+)\)/);
      return m ? Number(m[1]) : 1;
    };
    assert.ok(inst.el.style.transformOrigin.includes('50%'), 'transformOrigin 固定 50% 50%');
    assert.ok(Math.abs(parseScale() - 1) < 0.02, `idle 初始缩放应接近 1，实际 ${inst.el.style.transform}`);

    inst.setStatus('executing'); // running-right row 1：168x170 按对角线对齐站立 168x180；170/180≥0.8 → 整行 8 帧循环从列 0 起播
    const execScale = Math.hypot(168, 180) / Math.hypot(168, 170);
    assert.ok(Math.abs(parseScale() - execScale) < 0.003, `running-right 补偿 scale 应≈${execScale.toFixed(3)}，实际 ${inst.el.style.transform}`);
    assert.ok(inst.el.style.backgroundPosition.startsWith('0px '), `整行奔跑素材应从列 0 起播，实际 ${inst.el.style.backgroundPosition}`);

    inst.playChain(['waving']); // waving row 3：168x150 按对角线对齐站立 168x180
    const waveScale = Math.hypot(168, 180) / Math.hypot(168, 150);
    assert.ok(Math.abs(parseScale() - waveScale) < 0.003, `waving 补偿 scale 应≈${waveScale.toFixed(3)}，实际 ${inst.el.style.transform}`);
  } finally {
    inst.destroy();
  }

  // 非 HTMLElement 的假 Image（单测桩）应跳过测量且不写 transform
  globalThis.Image = class {
    constructor() { this.width = 1536; this.height = 1872; }
    set src(v) { this._src = v; queueMicrotask(() => this.onload?.()); }
  };
  const plain = await createPanelPet({ imageUrl: 'data:image/webp;base64,FAKE-PLAIN-NO-CANVAS', scale: 1 });
  assert.ok(!plain.el.style.transform || plain.el.style.transform === 'none', `假 Image 无像素测量时不写补偿 transform，实际 ${plain.el.style.transform}`);
  plain.destroy();
});

test('createPanelPet 集成：短画幅 running-right 行按前后半行是否重复区分整行 8 帧与旧版后 3 帧', async (t) => {
  const { createPanelPet } = spriteMod;
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(dom.window.HTMLImageElement.prototype, 'src', {
    configurable: true,
    get() { return this._src; },
    set(v) {
      this._src = v;
      this.width = 1536;
      this.height = 1872;
      queueMicrotask(() => this.onload?.());
    }
  });
  globalThis.Image = dom.window.Image;
  dom.window.matchMedia = () => ({ matches: false });
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  t.after(() => dom.window.close());

  const W = 1536, H = 1872;
  const data = new Uint8ClampedArray(W * H * 4);
  // 除 running-right 外其余行：高 180 的纯色块（idle 高 180 → 整行高度阈值 0.8×180=144）
  for (let r = 0; r < 9; r++) {
    if (r === 1) continue;
    const y0 = 104 - 90;
    for (let c = 0; c < 8; c++) {
      for (let yy = 0; yy < 180; yy++) {
        const py = r * 208 + y0 + yy;
        for (let x = 12 + c * 192; x < 180 + c * 192; x++) {
          const o = (py * W + x) * 4;
          data[o] = data[o + 1] = data[o + 2] = 40;
          data[o + 3] = 255;
        }
      }
    }
  }
  const clearRunRow = () => {
    const start = 208 * W * 4;
    data.fill(0, start, start + 208 * W * 4);
  };
  // running-right 短画幅行：高 118，repeatHalf=false 时列 0–7 宽度各异（互不重复）；true 时列 i 与列 i+4 完全同帧
  const drawShortRunRow = (repeatHalf) => {
    clearRunRow();
    for (let c = 0; c < 8; c++) {
      const k = repeatHalf ? c % 4 : c;
      const bw = 120 + k * 6;
      for (let yy = 0; yy < 118; yy++) {
        const py = 208 + (104 - 59) + yy;
        for (let x = 24 + c * 192; x < 24 + bw + c * 192; x++) {
          const o = (py * W + x) * 4;
          data[o] = data[o + 1] = data[o + 2] = 40;
          data[o + 3] = 255;
        }
      }
    }
  };
  const origGetContext = dom.window.HTMLCanvasElement.prototype.getContext;
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {}, getImageData: () => ({ data }) });
  t.after(() => { dom.window.HTMLCanvasElement.prototype.getContext = origGetContext; });

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const colOf = (el) => Math.round(Math.abs(Number.parseFloat(el.style.backgroundPosition.split(/\s+/)[0])) / 192);

  // 1) 8 列互不重复的短画幅奔跑行（补齐版红帽皮卡丘）：整行 8 帧循环，列 0 起播、110ms/帧
  drawShortRunRow(false);
  const full = await createPanelPet({ imageUrl: 'data:image/webp;base64,SHORT-RUN-FULL', scale: 1 });
  try {
    full.setStatus('executing');
    assert.equal(colOf(full.el), 0, '互不重复的短画幅奔跑行应从列 0 起播整行循环');
    for (let i = 1; i < 8; i++) {
      t.mock.timers.tick(110);
      assert.equal(colOf(full.el), i, `110ms 后应推进到列 ${i}`);
    }
    t.mock.timers.tick(110);
    assert.equal(colOf(full.el), 0, '8 帧播完回到列 0');
  } finally {
    full.destroy();
  }

  // 2) 前后半行成对重复的旧版短画幅奔跑行（capvolt 4 姿态 ×2）：跳过起立帧后 3 帧循环，列 1 起播、140ms/帧
  drawShortRunRow(true);
  const legacy = await createPanelPet({ imageUrl: 'data:image/webp;base64,SHORT-RUN-LEGACY', scale: 1 });
  try {
    legacy.setStatus('executing');
    assert.equal(colOf(legacy.el), 1, '重复半行旧素材仍从列 1（迈步）起播');
    t.mock.timers.tick(140);
    assert.equal(colOf(legacy.el), 2);
    t.mock.timers.tick(140);
    assert.equal(colOf(legacy.el), 3);
    t.mock.timers.tick(140);
    assert.equal(colOf(legacy.el), 1, '后 3 帧循环回到列 1');
  } finally {
    legacy.destroy();
  }
});

function setupAtlasHarness(t, { width = 1536, height = 1872, onGetImageData } = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(dom.window.HTMLImageElement.prototype, 'src', {
    configurable: true,
    get() { return this._src; },
    set(v) {
      this._src = v;
      this.width = width;
      this.height = height;
      queueMicrotask(() => this.onload?.());
    }
  });
  globalThis.Image = dom.window.Image;
  dom.window.matchMedia = () => ({ matches: false });
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  const data = new Uint8ClampedArray(width * height * 4);
  const origGetContext = dom.window.HTMLCanvasElement.prototype.getContext;
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    drawImage() {},
    getImageData() {
      if (onGetImageData) onGetImageData();
      return { data };
    }
  });
  t.after(() => {
    dom.window.HTMLCanvasElement.prototype.getContext = origGetContext;
    dom.window.close();
  });
  return { data, width };
}

// 填充整行：非奔跑行统一 180 高色块（站立基准高 180，0.8 阈值 = 144）
// runHeight 控制奔跑行画幅高度；pairMaes 为 4 对列 (0,4)/(1,5)/(2,6)/(3,7) 的目标 MAE 参数：
// 数值 v 表示单侧 R 通道差 v（MAE = v/3）；'whiteOpaqueA' 表示前半行纯白不透明、后半行全透明
function fillAtlasRows(data, W, { runHeight = 118, pairDiffs = [0, 0, 0, 0], whitePair = -1 } = {}) {
  data.fill(0);
  for (let r = 0; r < 9; r++) {
    const bh = r === 1 ? runHeight : 180;
    const y0 = r * 208 + (104 - Math.floor(bh / 2));
    if (r === 1 && whitePair >= 0) {
      // 后半行在与白块不重叠的右侧留一小块暗像素，保证该列包围盒非空（runBoxes=8），
      // 白块像素全部构成「单侧透明」比较（白色 RGB=255，旧实现差值为 0 的 bug 正发生在这里）
      for (let yy = 0; yy < 8; yy++) {
        for (let x = 170 + 4 * 192; x < 178 + 4 * 192; x++) {
          const o = ((r * 208 + 60 + yy) * W + x) * 4;
          data[o] = data[o + 1] = data[o + 2] = 40;
          data[o + 3] = 255;
        }
      }
    }
    for (let c = 0; c < 8; c++) {
      for (let yy = 0; yy < bh; yy++) {
        const py = y0 + yy;
        for (let x = 24 + c * 192; x < 24 + 120 + c * 192; x++) {
          const o = (py * W + x) * 4;
          if (r === 1 && c >= 4 && whitePair === Math.floor(c - 4)) {
            continue; // 后半行全透明
          }
          if (r === 1 && c < 4 && whitePair === c) {
            data[o] = data[o + 1] = data[o + 2] = 255;
          } else {
            const d = r === 1 && c >= 4 ? pairDiffs[c - 4] : 0;
            // 仅 R 通道差 d：MAE = (count*d / count) / 3 = d/3
            data[o] = 50 + d;
            data[o + 1] = 50;
            data[o + 2] = 50;
          }
          data[o + 3] = 255;
        }
      }
    }
  }
}

const colOfSprite = (el) => Math.round(Math.abs(Number.parseFloat(el.style.backgroundPosition.split(/\s+/)[0])) / 192);

test('奔跑整行识别：白像素块对透明块判非重复（单侧透明 MAE=255），不误判旧版 3 帧', async (t) => {
  const { data } = setupAtlasHarness(t);
  fillAtlasRows(data, 1536, { runHeight: 118, whitePair: 0 });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const inst = await spriteMod.createPanelPet({ imageUrl: 'https://atlas.test/white-vs-transparent.webp', scale: 1 });
  try {
    inst.setStatus('executing');
    assert.equal(colOfSprite(inst.el), 0, '前半白块后半透明 MAE 达 255 不判 legacy，整行从列 0 起播');
    t.mock.timers.tick(110);
    assert.equal(colOfSprite(inst.el), 1, '整行循环 110ms/帧推进到列 1');
  } finally {
    inst.destroy();
  }
});

test('奔跑整行识别：仅三对重复、第四对 MAE>=20 判非 legacy', async (t) => {
  const { data } = setupAtlasHarness(t);
  // pairDiffs 为 RGB 三通道差：diff/3 即 MAE。第四对 diff=60 → MAE=20（>=20 判非重复）
  fillAtlasRows(data, 1536, { runHeight: 118, pairDiffs: [0, 0, 0, 60] });
  const inst = await spriteMod.createPanelPet({ imageUrl: 'https://atlas.test/three-pairs-only.webp', scale: 1 });
  try {
    inst.setStatus('executing');
    assert.equal(colOfSprite(inst.el), 0, '只有三对重复时不得判 legacy，走整行 8 帧');
  } finally {
    inst.destroy();
  }
});

test('奔跑整行识别：四对均 <20 判 legacy；恰好 20 判非 legacy；59/3≈19.666 判 legacy', async (t) => {
  const cases = [
    { url: 'https://atlas.test/all-four-under20.webp', diffs: [0, 15, 30, 45], expectCol: 1, label: '四对 MAE 0/5/10/15 全 <20' },
    { url: 'https://atlas.test/exact-20-boundary.webp', diffs: [60, 60, 60, 60], expectCol: 0, label: '四对恰好 MAE=20 判非 legacy' },
    { url: 'https://atlas.test/fractional-19-666.webp', diffs: [59, 59, 59, 59], expectCol: 1, label: '单通道差 59 → MAE=59/3≈19.666 <20 判 legacy' }
  ];
  for (const c of cases) {
    const { data } = setupAtlasHarness(t);
    fillAtlasRows(data, 1536, { runHeight: 118, pairDiffs: c.diffs });
    const inst = await spriteMod.createPanelPet({ imageUrl: c.url, scale: 1 });
    try {
      inst.setStatus('executing');
      assert.equal(colOfSprite(inst.el), c.expectCol, c.label);
    } finally {
      inst.destroy();
    }
  }
});

test('奔跑整行识别：高画幅（>=80% 站立高）且四对重复仍走 tallRunRow 整行 8 帧', async (t) => {
  const { data } = setupAtlasHarness(t);
  fillAtlasRows(data, 1536, { runHeight: 170, pairDiffs: [0, 0, 0, 0] });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const inst = await spriteMod.createPanelPet({ imageUrl: 'https://atlas.test/tall-repeated-run.webp', scale: 1 });
  try {
    inst.setStatus('executing');
    assert.equal(colOfSprite(inst.el), 0, 'tallRunRow 优先从列 0 起播');
    for (let i = 1; i < 8; i++) {
      t.mock.timers.tick(110);
      assert.equal(colOfSprite(inst.el), i, `tallRunRow 110ms 推进到列 ${i}（整行 8 帧）`);
    }
    t.mock.timers.tick(110);
    assert.equal(colOfSprite(inst.el), 0, '8 帧循环回列 0');
  } finally {
    inst.destroy();
  }
});

test('测量 LRU 缓存：同 URL 命中、第九项淘汰最旧、命中刷新 recency、null 也缓存', async (t) => {
  let measureCount = 0;
  const { data } = setupAtlasHarness(t, { onGetImageData: () => { measureCount += 1; } });
  fillAtlasRows(data, 1536, { runHeight: 170, pairDiffs: [0, 0, 0, 0] });

  const load = (url) => spriteMod.createPanelPet({ imageUrl: url, scale: 1 });
  const urls = Array.from({ length: 9 }, (_, i) => `https://lru.test/pet-${i + 1}.webp`);

  for (let i = 0; i < 8; i++) {
    const inst = await load(urls[i]);
    inst.destroy();
  }
  assert.equal(measureCount, 8, '前 8 个不同 URL 各测量一次');

  let inst = await load(urls[0]);
  inst.destroy();
  assert.equal(measureCount, 8, '第 1 个 URL 命中缓存不再测量');

  inst = await load(urls[8]); // 第 9 项进入，应淘汰最久未用的 urls[1]（urls[0] 刚刷新 recency）
  inst.destroy();
  assert.equal(measureCount, 9, '第 9 个不同 URL 触发一次新测量并淘汰最旧');

  inst = await load(urls[0]);
  inst.destroy();
  assert.equal(measureCount, 9, '刚命中刷新过 recency 的 urls[0] 未被第九项挤掉');

  inst = await load(urls[1]);
  inst.destroy();
  assert.equal(measureCount, 10, '未刷新 recency 的最旧项 urls[1] 已被淘汰需重新测量');
});

test('测量 LRU 缓存：null 结果同样缓存命中，长 data URL 用摘要区分且同串命中', async (t) => {
  let measureCount = 0;
  let throwNext = false;
  const { data } = setupAtlasHarness(t, {
    onGetImageData: () => {
      measureCount += 1;
      if (throwNext) { throwNext = false; throw new Error('simulated taint'); }
    }
  });
  fillAtlasRows(data, 1536, { runHeight: 170, pairDiffs: [0, 0, 0, 0] });
  const load = (url) => spriteMod.createPanelPet({ imageUrl: url, scale: 1 });

  const badUrl = 'https://lru-null.test/throws-once.webp';
  throwNext = true;
  const firstBad = await load(badUrl);
  firstBad.destroy();
  assert.equal(measureCount, 1);
  const secondBad = await load(badUrl);
  secondBad.destroy();
  assert.equal(measureCount, 1, 'null 结果已入缓存，第二次同 URL 命中不再读取像素');

  const prefix = 'data:image/webp;base64,' + 'A'.repeat(12000);
  const dataUrlA = `${prefix}${'B'.repeat(500)}`;
  const dataUrlB = `${prefix}${'C'.repeat(500)}`;
  (await load(dataUrlA)).destroy();
  const base = measureCount;
  (await load(dataUrlA)).destroy();
  assert.equal(measureCount, base, '同一长 data URL 第二次测量命中缓存');
  (await load(dataUrlB)).destroy();
  assert.equal(measureCount, base + 1, '共享超长前缀但尾段不同的两条 data URL 不串缓存');
});
