import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createPanelPet, STATES } from '../src/pet/panel-avatar-sprite.js';

function setupDom(t) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true, writable: true });
  dom.window.matchMedia = () => ({ matches: false });
  globalThis.Image = class {
    constructor() { this.width = 1536; this.height = 1872; }
    set src(v) { this._src = v; queueMicrotask(() => this.onload?.()); }
    get src() { return this._src; }
  };
  t.after(() => dom.window.close());
}

async function makePet(t, { freshDom = false } = {}) {
  if (freshDom || !globalThis.document) setupDom(t);
  return createPanelPet({ imageUrl: 'data:image/webp;base64,AAAA', scale: 1 });
}

function rowOf(el) {
  const parts = el.style.backgroundPosition.split(/\s+/);
  return Math.round(Math.abs(Number.parseFloat(parts[1])) / 208);
}

function advance(t, ms, step = 100) {
  for (let elapsed = 0; elapsed < ms; elapsed += step) t.mock.timers.tick(step);
}

const EXPECTED = {
  idle: { row: 0, name: 'idle' },
  thinking: { row: 7, name: 'running' },
  executing: { row: 1, name: 'running-right' },
  replying: { row: 8, name: 'review' },
  subagent: { row: 3, name: 'waving' },
  ratelimit: { row: 5, name: 'failed' },
  offline: { row: 5, name: 'failed' },
  unauthorized: { row: 5, name: 'failed' }
};

test('皮卡丘状态自动映射：8 种业务状态落到对应 6 种基底动作行，ratelimit 不灰显、offline/unauthorized 灰显', async (t) => {
  setupDom(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [status, exp] of Object.entries(EXPECTED)) {
    const inst = await makePet(t, { freshDom: false });
    inst.setStatus(status);
    assert.equal(rowOf(inst.el), exp.row, `${status} 应对应 ${exp.name} 行（row ${exp.row}）`);
    const shouldDim = status === 'offline' || status === 'unauthorized';
    assert.equal(inst.el.classList.contains('ksb-panel-pet-dim'), shouldDim, `${status} 灰显类应为 ${shouldDim}`);
    inst.destroy();
  }
});

test('ratelimit 彩色生气循环不灰显不定格；offline 播完 failed 一次后灰显定格在基底第 0 帧', async (t) => {
  setupDom(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const inst = await makePet(t);
  inst.setStatus('ratelimit');
  assert.equal(rowOf(inst.el), 5);
  const before = inst.el.style.backgroundPosition;
  advance(t, 2500);
  assert.equal(rowOf(inst.el), 5, 'ratelimit 推进 2500ms 后仍在 failed 循环而非回 idle 或定格');
  assert.notEqual(inst.el.style.backgroundPosition, before, 'ratelimit 循环帧持续在播放而非定格');
  assert.equal(inst.el.classList.contains('ksb-panel-pet-dim'), false, 'ratelimit 不加灰显滤镜');

  inst.setStatus('offline');
  assert.equal(rowOf(inst.el), 5);
  assert.equal(inst.el.classList.contains('ksb-panel-pet-dim'), true);
  advance(t, 2400);
  assert.equal(rowOf(inst.el), 0, 'offline 播完 failed 后回基底 idle 第 0 帧定格');
  assert.equal(inst.el.style.backgroundPosition, '0px 0px');
  advance(t, 5000);
  assert.equal(inst.el.style.backgroundPosition, '0px 0px', '冻结态推进 5s 不再动帧');

  inst.setStatus('thinking');
  assert.equal(inst.el.classList.contains('ksb-panel-pet-dim'), false, '离开 offline 后移除灰显类');
  assert.equal(rowOf(inst.el), 7);
});

test('一次性插播 playChain 播完自动回当前基底循环', async (t) => {
  setupDom(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const inst = await makePet(t);
  inst.setStatus('executing');
  assert.equal(rowOf(inst.el), 1);
  inst.playChain(['waving']);
  assert.equal(rowOf(inst.el), 3, 'playChain 立即进入 waving');
  advance(t, 1200);
  assert.equal(rowOf(inst.el), 1, 'waving 播完（700ms）后回到 executing 的 running-right 奔跑基底');
});

test('工具执行 running-right：后 3 帧连续循环（列 1 迈步→2 奔跑→3 跨步→1），每帧 140ms', async (t) => {
  setupDom(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const inst = await makePet(t);
  const colOf = (el) => Math.round(Math.abs(Number.parseFloat(el.style.backgroundPosition.split(/\s+/)[0])) / 192);
  inst.setStatus('executing');
  assert.equal(rowOf(inst.el), 1);
  assert.equal(colOf(inst.el), 1, '起手为列 1（迈步）');
  t.mock.timers.tick(140);
  assert.equal(colOf(inst.el), 2, '列 2（奔跑）');
  t.mock.timers.tick(140);
  assert.equal(colOf(inst.el), 3, '列 3（跨步）');
  t.mock.timers.tick(140);
  assert.equal(colOf(inst.el), 1, '回到列 1，后 3 帧连续循环');
  t.mock.timers.tick(140);
  assert.equal(colOf(inst.el), 2);
});

test('切会话 resetForSessionSwitch：丢弃播到一半的跳跃链并对齐目标状态；旧离线灰显也清掉', async (t) => {
  setupDom(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const inst = await makePet(t);
  inst.setStatus('thinking');
  inst.playChain(['jumping']);
  assert.equal(rowOf(inst.el), 4);
  t.mock.timers.tick(150);
  assert.notEqual(inst.el.style.backgroundPosition, '0px 0px', '旧会话跳跃正在播放中途');

  inst.resetForSessionSwitch();
  inst.setStatus('idle');
  assert.equal(inst.el.style.backgroundPosition, '0px 0px', '切到空闲会话立即落 idle 第 0 帧');
  advance(t, 3000);
  assert.equal(rowOf(inst.el), 0, '推进 3s 后仍在 idle 循环，不弹回旧 jumping');

  inst.setStatus('offline');
  t.mock.timers.tick(1500);
  assert.equal(inst.el.classList.contains('ksb-panel-pet-dim'), true);
  inst.resetForSessionSwitch();
  inst.setStatus('executing');
  assert.equal(inst.el.classList.contains('ksb-panel-pet-dim'), false, '切到忙碌目标会话去掉旧离线灰显');
  assert.equal(rowOf(inst.el), 1, '立即对齐目标 executing 的 running-right 奔跑动作');
});

test('一次性动作不被 setStatus 打断：executing→jumping→idle 停 row 4 播完回 idle；跳跃中改 executing 回 row 1', async (t) => {
  setupDom(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const jumpMs = STATES.jumping.durations;

  const inst1 = await makePet(t, { freshDom: true });
  inst1.setStatus('executing');
  inst1.playChain(['jumping']);
  assert.equal(rowOf(inst1.el), 4);
  inst1.setStatus('idle');
  assert.equal(rowOf(inst1.el), 4, '跳跃播放中 setStatus(idle) 不立即打断 row 4');
  for (const ms of jumpMs.slice(0, -1)) {
    t.mock.timers.tick(ms);
    assert.equal(rowOf(inst1.el), 4, '跳跃未播完仍在 row 4');
  }
  t.mock.timers.tick(jumpMs.at(-1));
  assert.equal(rowOf(inst1.el), 0, '跳跃播完回到最新基底 idle（row 0）');
  inst1.destroy();

  const inst2 = await makePet(t, { freshDom: true });
  inst2.playChain(['jumping']);
  inst2.setStatus('executing');
  assert.equal(rowOf(inst2.el), 4, '跳跃中改 executing 仍停在 row 4');
  for (const ms of jumpMs) t.mock.timers.tick(ms);
  assert.equal(rowOf(inst2.el), 1, '跳跃播完回 executing 的 row 1');
  inst2.destroy();
});

test('一次性 playChain 播放中 setStatus 保留 pending 链，播完按序接回最新基底', async (t) => {
  setupDom(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const inst = await makePet(t);
  inst.playChain(['jumping', 'waving']);
  inst.setStatus('thinking');
  assert.equal(rowOf(inst.el), 4, 'pending 链首段跳跃不被打断');
  for (const ms of STATES.jumping.durations) t.mock.timers.tick(ms);
  assert.equal(rowOf(inst.el), 3, '跳跃播完接 pending 里的 waving（row 3）而非直接跳基底');
  for (const ms of STATES.waving.durations) t.mock.timers.tick(ms);
  assert.equal(rowOf(inst.el), 7, '链全部播完回到最新基底 thinking（row 7）');
  inst.destroy();
});

test('offline/unauthorized 必抢占一次性动作：立即播 failed 并清旧 pending，播完灰显定格', async (t) => {
  setupDom(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const inst = await makePet(t);
  inst.playChain(['jumping', 'waving']);
  inst.setStatus('offline');
  assert.equal(rowOf(inst.el), 5, 'offline 立即抢占跳跃进入 failed 行');
  assert.equal(inst.el.classList.contains('ksb-panel-pet-dim'), true);
  for (const ms of STATES.failed.durations) t.mock.timers.tick(ms);
  assert.equal(inst.el.style.backgroundPosition, '0px 0px', 'failed 播完回基底定格且不播旧 pending waving');
  inst.destroy();
});
