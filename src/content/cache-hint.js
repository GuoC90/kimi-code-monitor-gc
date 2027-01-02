/**
 * 缓存提醒状态保留（左栏提醒已按产品拍板撤除）
 *
 * enabled 恒为 false，不再接管宠物四槽、不启动轮询、不标黄侧栏相对时间。
 * 保留 init/touch/seed/reset/dispose 外部入口与 panel.cacheHint 共享状态字段，
 * 以及一次性清理旧版残留的 restore/removeClasses，供 bridge 切会话与面板装配继续调用。
 */

import { panel } from './panel-state.js';
import { renderPetStats } from './render.js';
import { petClockTick, petUpdateStatus } from './pet-panel.js';

function removeClasses() {
  panel.els?.petCanvas?.classList.remove('ksb-cache-hot');
  panel.els?.petTotal?.classList.remove('ksb-cache-state', 'ksb-cache-warn');
  panel.els?.petStatus?.classList.remove('ksb-cache-warn');
}

function restore() {
  if (!panel.cacheHint.painted) return;
  panel.cacheHint.painted = false;
  panel.els?.petRefresh?.classList.remove('ksb-cache-hide-refresh');
  removeClasses();
  if (panel.els?.petAmpm) panel.els.petAmpm.hidden = false;
  renderPetStats();
  petUpdateStatus(panel.metrics?.agentStatus || 'idle');
  petClockTick();
}

// 新请求/新一轮：刷新计时起点并保持未绘制状态
export function cacheHintTouch(at) {
  panel.cacheHint.lastTouchAt = Number.isFinite(at) && at > 0 ? at : Date.now();
  panel.cacheHint.stage = 'idle';
  restore();
}

// 切会话：用快照 updated_at 落种；传 0 表示无可用时间
export function cacheHintSeed(at) {
  panel.cacheHint.lastTouchAt = Number.isFinite(at) && at > 0 ? at : 0;
  panel.cacheHint.stage = 'idle';
  restore();
}

export function cacheHintReset() {
  cacheHintTouch(Date.now());
}

export function initCacheHint() {
  restore();
  panel.cacheHint.lastTouchAt = 0;
  panel.cacheHint.stage = 'idle';
  panel.cacheHint.painted = false;
  panel.cacheHint.turnOpen = false;
  panel.els?.petRefresh?.classList.remove('ksb-cache-hide-refresh');
  removeClasses();
  globalThis.__kcmCacheHint = {
    touch: cacheHintTouch,
    seed: cacheHintSeed,
    reset: cacheHintReset
  };
}

export function disposeCacheHint() {
  restore();
  for (const el of document.querySelectorAll('.ksb-cache-idle-warn')) {
    el.classList.remove('ksb-cache-idle-warn');
  }
  try {
    delete globalThis.__kcmCacheHint;
  } catch (error) {
    globalThis.__kcmCacheHint = undefined;
  }
}
