import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

function setupPetDom(t) {
  const dom = new JSDOM(`
    <div id="pet">
      <div id="label">今日消耗</div><div id="totalText">100k</div><div id="statusText">空闲</div>
      <canvas id="canvas"></canvas><div id="total"></div><div id="status"></div>
      <div id="clock"></div><span id="clockNum"></span>
    </div><div data-session-id="s1"><span id="idle-time">28m</span></div>`);
  globalThis.document = dom.window.document;
  globalThis.window = dom.window;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.chrome = { runtime: { getURL: (value) => value } };
  t.after(() => dom.window.close());
  return dom;
}

test('左栏缓存提醒停用：即使 pet.cacheHint=true 空闲 29.5 分钟也不接管四槽、不启动轮询 interval', async (t) => {
  setupPetDom(t);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { panel } = await import('../src/content/panel-state.js');
  const { initCacheHint, disposeCacheHint } = await import('../src/content/cache-hint.js');
  panel.widgetConfig = { modules: { pet: { cacheHint: true, show: 'mini', span: 2, stat: 'daily' } } };
  panel.els = {
    petLabel: document.getElementById('label'),
    petTotalText: document.getElementById('totalText'),
    petStatusText: document.getElementById('statusText'),
    petCanvas: document.getElementById('canvas'),
    petTotal: document.getElementById('total'),
    petStatus: document.getElementById('status'),
    petClock: document.getElementById('clock'),
    petClockNum: document.getElementById('clockNum')
  };
  panel.metrics.agentStatus = 'idle';
  panel.petTurnActive = false;
  panel.activeSubagents = new Set();
  panel.cacheHint = { stage: 'idle', lastTouchAt: 0, painted: false, turnOpen: false };

  initCacheHint();
  try {
    globalThis.__kcmCacheHint.seed(Date.now() - 29.5 * 60_000);
    t.mock.timers.tick(3_000);
    assert.equal(panel.cacheHint.painted, false, '左栏缓存四槽不再绘制');
    assert.notEqual(panel.els.petTotalText.textContent, '即将过期');
    assert.ok(!panel.els.petCanvas.classList.contains('ksb-cache-hot'));
    assert.equal(document.querySelectorAll('.ksb-cache-idle-warn').length, 0, '侧栏时间也不标黄');

    globalThis.__kcmCacheHint.touch(Date.now());
    globalThis.__kcmCacheHint.reset();
    t.mock.timers.tick(2_000);
    assert.equal(panel.cacheHint.painted, false);
  } finally {
    t.mock.timers.reset();
    disposeCacheHint();
  }
});

test('cacheHintSeed 二次快照落种保留 turnOpen 字段，且函数体自身不写 turnOpen', async (t) => {
  setupPetDom(t);
  const { panel } = await import('../src/content/panel-state.js');
  const { initCacheHint, disposeCacheHint } = await import('../src/content/cache-hint.js');
  panel.widgetConfig = { modules: { pet: { cacheHint: true, show: 'mini', span: 2 } } };
  panel.els = {
    petLabel: document.getElementById('label'), petTotalText: document.getElementById('totalText'),
    petStatusText: document.getElementById('statusText'), petCanvas: document.getElementById('canvas'),
    petTotal: document.getElementById('total'), petStatus: document.getElementById('status'),
    petClock: document.getElementById('clock'), petClockNum: document.getElementById('clockNum')
  };
  panel.metrics.agentStatus = 'idle';
  panel.cacheHint = { stage: 'idle', lastTouchAt: 0, painted: false, turnOpen: true };
  initCacheHint();
  panel.cacheHint.turnOpen = true;
  try {
    globalThis.__kcmCacheHint.seed(Date.now() - 29.5 * 60_000);
    assert.equal(panel.cacheHint.turnOpen, true, 'seed 不清 turnOpen 字段');
    assert.equal(panel.cacheHint.painted, false);
  } finally {
    disposeCacheHint();
  }
});

test('bridge 切会话保守抑制逻辑保留，cacheHintSeed 函数体不改 turnOpen', async () => {
  const fs = await import('node:fs');
  const bridgeSrc = fs.readFileSync(new URL('../src/panel-app/bridge.js', import.meta.url), 'utf8');
  const cacheSrc = fs.readFileSync(new URL('../src/content/cache-hint.js', import.meta.url), 'utf8');
  assert.match(bridgeSrc, /resetForSessionSwitch\(\);[\s\S]{0,180}?panel\.cacheHint\.turnOpen = true;/);
  const seedFn = cacheSrc.match(/export function cacheHintSeed\(at\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(seedFn);
  const cleanSeedFn = seedFn.replace(/\/\/.*$/gm, '');
  assert.ok(!cleanSeedFn.includes('turnOpen'), 'cacheHintSeed 函数体内不写 turnOpen');
});
