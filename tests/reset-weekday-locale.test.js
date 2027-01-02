// 「重置时间显示 = 具体时间」的星期几随语言热切换（中危 2）：
// RESET_WEEKDAYS 只存原始中文键，渲染时现查 t()——模块加载期的语言不得冻结文案。
// 直接 import src/content/panel-state.js + src/content/render.js（纯状态 + DOM 渲染），
// jsdom 提供 document；i18n 语言由 globalThis.localStorage 的 kimi-locale 驱动。
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function setupGlobals(locale) {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url: 'http://localhost:3000/'
  });
  const { window } = dom;
  window.localStorage.setItem('kimi-locale', locale);
  Object.assign(globalThis, {
    document: window.document,
    localStorage: window.localStorage,
    // render.js 模块顶层构造 ResizeObserver（jsdom/Node 均无此 API）
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  });
  return { window };
}

test('重置倒计时的星期几：zh 显示「周X」，切 en 后重绘显示英文缩写', async () => {
  const { window } = setupGlobals('zh');
  try {
    const { syncLocaleFromPage } = await import('../src/i18n.js');
    const { panel } = await import('../src/content/panel-state.js');
    const { updateResetText, disposeRender } = await import('../src/content/render.js');
    syncLocaleFromPage();

    // 挂一个最小额度元素：reset 容器（含 full/short 双份）+ 外层分组（tooltip 用）
    const group = window.document.createElement('div');
    group.className = 'ksb-quota-group';
    const reset = window.document.createElement('span');
    reset.innerHTML = '<span class="ksb-reset-full"></span><span class="ksb-reset-short"></span>';
    group.append(reset);
    window.document.body.append(group);
    panel.els = { quota: { '5h': { reset } } };
    panel.widgetConfig.modules.quota5h.resetFormat = 'absolute';

    // 三天多之后重置：必然跨天，走「周X HH:mm」分支
    const resetMs = Date.now() + (3 * 24 + 5) * 3_600_000;
    const day = new Date(resetMs).getDay();

    updateResetText('5h', resetMs);
    const fullZh = reset.querySelector('.ksb-reset-full').textContent;
    assert.ok(fullZh.includes(WEEKDAYS_ZH[day]), `zh 下应显示「${WEEKDAYS_ZH[day]}」，实际：${fullZh}`);

    // 语言热切换到 en：同一模块内 t() 现查，文案立即跟上
    window.localStorage.setItem('kimi-locale', 'en');
    assert.equal(syncLocaleFromPage(), true, '语言变化应被感知');
    updateResetText('5h', resetMs);
    const fullEn = reset.querySelector('.ksb-reset-full').textContent;
    assert.ok(fullEn.includes(WEEKDAYS_EN[day]), `en 下应显示「${WEEKDAYS_EN[day]}」，实际：${fullEn}`);
    assert.ok(!fullEn.includes('周'), `en 下不得残留中文「周」，实际：${fullEn}`);

    disposeRender();
  } finally {
    for (const key of ['document', 'localStorage', 'ResizeObserver']) delete globalThis[key];
  }
});
