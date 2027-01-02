// 桌面面板「面板宠物」配置（panel-app/pets.js + pet-panel.js 桌面分支）测试：
// jsdom 跑构建产物 dist/panel-app.js。覆盖：素材直读桌面分支（有素材→图集头像 /
// 无素材→Rive 回退）、安装流程（mock fetch）、切换/移除/大小调整、开关实时生效、
// 多窗口原生 storage 事件同步。扩展端回归由 content-regressions 的源码守卫覆盖。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const PAGE_HTML = '<!DOCTYPE html><html><head></head><body></body></html>';
const PETS_DB = 'kimi-code-monitor-pets';
const PETS_STORE = 'pets';
const ACTIVE_ID_KEY = 'kimi-statusbar.petActiveId';
const ROAM_PET_KEY = 'kimi-statusbar.roamPet';
const PET_SCALE_KEY = 'kimi-statusbar.petScale';

/* ---------- keyPath 感知的 IndexedDB mock（pet/store.js 用 keyPath:'id' 单参 put） ---------- */

function createPetIndexedDBMock() {
  const dbs = new Map();

  function makeStore() {
    const records = new Map();
    return {
      records,
      put(record) { records.set(record.id, record); return request(record.id); },
      get(key) { return request(records.get(key)); },
      getAll() { return request([...records.values()]); },
      delete(key) { records.delete(key); return request(undefined); }
    };
  }

  function makeDb(name, version = 1) {
    const stores = new Map();
    return {
      name,
      version,
      _stores: stores,
      objectStoreNames: { contains: (n) => stores.has(n) },
      createObjectStore(n) {
        const store = makeStore();
        stores.set(n, store);
        return store;
      },
      deleteObjectStore(n) { stores.delete(n); },
      transaction(n) {
        return { objectStore: () => stores.get(n) };
      },
      close() {}
    };
  }

  function request(result) {
    const r = { result, onsuccess: null, onerror: null };
    queueMicrotask(() => r.onsuccess?.({ target: r }));
    return r;
  }

  return {
    dbs,
    open(name, version) {
      let db = dbs.get(name);
      const isNew = !db;
      if (isNew) {
        db = makeDb(name, version || 1);
        dbs.set(name, db);
      }
      const needsUpgrade = isNew || (version && version > db.version);
      if (version && version > db.version) db.version = version;
      const r = { result: db, onsuccess: null, onerror: null, onupgradeneeded: null };
      queueMicrotask(() => {
        if (needsUpgrade && r.onupgradeneeded) r.onupgradeneeded({ target: r });
        r.onsuccess?.({ target: r });
      });
      return r;
    },
    // 测试播种：直接建库（含 pets store）并塞记录
    seedPets(records) {
      let db = dbs.get(PETS_DB);
      if (!db) {
        db = makeDb(PETS_DB);
        db.createObjectStore(PETS_STORE);
        dbs.set(PETS_DB, db);
      }
      const store = db._stores.get(PETS_STORE);
      for (const record of records) store.records.set(record.id, record);
    }
  };
}

function petRecord(id, marker, { name = id, author = 'tester' } = {}) {
  return {
    id,
    name,
    author,
    source: 'test',
    dataUrl: `data:image/webp;base64,${btoa(marker)}`,
    addedAt: Date.now()
  };
}

function createPage({ fetchImpl, idb, localSeed = {} } = {}) {
  const dom = new JSDOM(PAGE_HTML, {
    url: 'http://localhost:3000/panel/index.html',
    runScripts: 'dangerously',
    pretendToBeVisual: true
  });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  // createPanelPet / install.js 的图集尺寸校验：给一只恒为 1536x1872 的假图
  window.Image = class {
    constructor() {
      this.width = 1536;
      this.height = 1872;
    }

    set src(value) {
      this._src = value;
      queueMicrotask(() => this.onload?.());
    }

    get src() {
      return this._src;
    }
  };
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.URL.createObjectURL = () => 'blob:fake';
  window.URL.revokeObjectURL = () => {};
  // Rive 运行库桩：回退蓝球路径（rivePetStart）需要 api 存在才会取消隐藏 canvas
  window.rive = {
    Rive: class {
      constructor() {
        this.playingAnimationNames = [];
      }

      stop() {}
      play() {}
      cleanup() {}
      stopRendering() {}
      startRendering() {}
    },
    RuntimeLoader: { setWasmUrl() {}, setWasmFallbackUrl() {} },
    Fit: { Contain: 'contain' },
    Alignment: { Center: 'center' }
  };
  window.indexedDB = idb || createPetIndexedDBMock();
  window.fetch = fetchImpl || (async (url) => { throw new Error(`unexpected fetch: ${url}`); });
  for (const [key, value] of Object.entries(localSeed)) {
    window.localStorage.setItem(key, value);
  }
  return { dom, window, idb: window.indexedDB };
}

function injectScript(window, file) {
  const script = window.document.createElement('script');
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
  script.textContent = source.replace(/event\w*\?\.isTrusted === true/g, 'true').replace(/event\w*\?\.isTrusted !== true/g, 'false');
  window.document.body.appendChild(script);
}

function tick(window, ms = 0) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function boot(window) {
  const ready = new Promise((resolve) => window.addEventListener('kcm:panel-ready', resolve));
  injectScript(window, 'dist/panel-app.js');
  await ready;
  await tick(window, 50);
  await tick(window, 50);
}

const sprite = (window) => window.document.querySelector('#ksb-pet-clip .ksb-panel-pet');
const petCanvas = (window) => window.document.getElementById('ksb-pet-canvas');

// 真实用户路径打开宠物配置视图：长按进编辑模式 → 点宠物模块 ≡ → 点「面板宠物…」
async function openPetsManager(window) {
  const widget = window.document.getElementById('ksb-widget');
  widget.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
  await tick(window, 600);
  widget.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, button: 0 }));
  const badge = widget.querySelector('.ksb-module[data-module="pet"] .ksb-module-badge');
  assert.ok(badge, '宠物模块应有 ≡ 角标');
  badge.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const opt = window.document.querySelector('.ksb-edit-menu .ksb-menu-opt[data-kind="panelPets"]');
  assert.ok(opt, '宠物模块菜单应有「面板宠物…」入口');
  opt.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const view = window.document.getElementById('ksb-pets');
  assert.ok(view && !view.hidden, '面板宠物视图应打开');
  // 素材库列表异步渲染（IndexedDB + storage 读取）：等一拍再交给用例断言
  await tick(window, 30);
  return view;
}

function clickAct(view, act, window, id = null) {
  const selector = id ? `[data-act="${act}"][data-id="${id}"]` : `[data-act="${act}"]`;
  const el = view.querySelector(selector);
  assert.ok(el, `应有 ${act}${id ? `(${id})` : ''} 操作`);
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  return el;
}

function spriteWidth(window) {
  return Number.parseFloat(sprite(window)?.style.width || '0');
}

/* ---------- 素材读取桌面分支 ---------- */

test('panel-pets：有当前素材 → 图集头像挂载，canvas 让位', async () => {
  const idb = createPetIndexedDBMock();
  idb.seedPets([petRecord('pet-a', 'WEBP-AAAA')]);
  const { window } = createPage({
    idb,
    localSeed: { [ACTIVE_ID_KEY]: JSON.stringify('pet-a') }
  });
  try {
    await boot(window);
    const el = sprite(window);
    assert.ok(el, '图集头像应挂载在 .ksb-pet-clip 里');
    assert.ok(el.style.backgroundImage.includes(btoa('WEBP-AAAA')), '图集应为当前素材');
    assert.equal(petCanvas(window).hidden, true, 'Rive canvas 应让位隐藏');
    // 默认布局宠物整宽：显示宽 79px（100%）
    assert.ok(Math.abs(spriteWidth(window) - 79) < 0.01, `默认宽度应为 79px，实际 ${el.style.width}`);
  } finally {
    window.close();
  }
});

test('panel-pets：无素材 → 回退 Rive 蓝球路径（无图集、canvas 显示）', async () => {
  const { window } = createPage();
  try {
    await boot(window);
    assert.equal(sprite(window), null, '无素材不应挂载图集头像');
    assert.equal(petCanvas(window).hidden, false, 'Rive canvas 应显示');
  } finally {
    window.close();
  }
});

/* ---------- 安装流程（mock fetch） ---------- */

test('panel-pets：粘贴安装命令装新宠物，装完自动切换为当前并实时换装', async () => {
  const PET_JSON = JSON.stringify({ id: 'test-pet', displayName: '测试猫' });
  const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x18, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, ...new TextEncoder().encode('WEBP-INSTALLED-ONE')]);
  const fetchImpl = async (url) => {
    const u = String(url);
    const respond = (bytes) => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    });
    if (u.endsWith('/pet.json')) return respond(new TextEncoder().encode(PET_JSON));
    if (u.endsWith('/spritesheet.webp')) return respond(WEBP);
    throw new Error(`unexpected fetch: ${u}`);
  };
  const { window } = createPage({ fetchImpl });
  try {
    await boot(window);
    assert.equal(sprite(window), null, '装前无素材');

    const view = await openPetsManager(window);
    assert.match(view.textContent, /尚未安装宠物/);

    clickAct(view, 'add', window);
    const input = view.querySelector('.ksb-pets-input');
    assert.ok(input && !input.closest('.ksb-pets-add-row').hidden, '安装输入行应展开');
    input.value = 'curl -fsSL https://example.com/install-pet.sh | bash -s -- test-pet--tester';
    clickAct(view, 'install', window);
    await tick(window, 50);
    await tick(window, 50);

    assert.match(view.textContent, /安装成功/, '应有安装成功反馈');
    assert.match(view.textContent, /测试猫 by tester/, '素材库应列出新宠物');
    assert.ok(view.querySelector('.ksb-pets-current'), '新宠物应标记为当前');
    // 落盘：ACTIVE_ID 指向新宠物，记录进 IndexedDB 素材库
    const activeId = JSON.parse(window.localStorage.getItem(ACTIVE_ID_KEY));
    assert.ok(activeId.startsWith('pet-'), 'ACTIVE_ID 应指向新装宠物');
    const stored = window.indexedDB.dbs.get('kimi-code-monitor-pets')?._stores.get('pets')?.records.get(activeId);
    assert.ok(stored?.dataUrl.includes(btoa('WEBP-INSTALLED-ONE')), '素材图集应入库');
    // 实时换装：图集头像挂载为新素材
    const el = sprite(window);
    assert.ok(el?.style.backgroundImage.includes(btoa('WEBP-INSTALLED-ONE')), '面板应实时换成新宠物');
    assert.equal(petCanvas(window).hidden, true);
  } finally {
    window.close();
  }
});

test('panel-pets：安装失败给出错误反馈且不改当前素材', async () => {
  const idb = createPetIndexedDBMock();
  idb.seedPets([petRecord('pet-a', 'WEBP-AAAA')]);
  const { window } = createPage({
    idb,
    localSeed: { [ACTIVE_ID_KEY]: JSON.stringify('pet-a') },
    fetchImpl: async () => ({ ok: false, status: 404, headers: { get: () => null } })
  });
  try {
    await boot(window);
    assert.ok(sprite(window), '装前已有当前素材');
    const view = await openPetsManager(window);
    clickAct(view, 'add', window);
    view.querySelector('.ksb-pets-input').value = 'test-pet--tester';
    clickAct(view, 'install', window);
    await tick(window, 50);
    assert.match(view.textContent, /安装失败/, '应有失败反馈');
    assert.equal(JSON.parse(window.localStorage.getItem(ACTIVE_ID_KEY)), 'pet-a', '当前素材不变');
    assert.ok(sprite(window)?.style.backgroundImage.includes(btoa('WEBP-AAAA')));
  } finally {
    window.close();
  }
});

/* ---------- 素材库操作：切换 / 移除 / 开关 / 大小 ---------- */

test('panel-pets：素材库切换与移除（删当前只自动落到下一只，删完回退蓝球）', async () => {
  const idb = createPetIndexedDBMock();
  idb.seedPets([
    petRecord('pet-a', 'WEBP-AAAA', { name: '小猫' }),
    petRecord('pet-b', 'WEBP-BBBB', { name: '小狗' })
  ]);
  const { window } = createPage({
    idb,
    localSeed: { [ACTIVE_ID_KEY]: JSON.stringify('pet-a') }
  });
  try {
    await boot(window);
    assert.ok(sprite(window)?.style.backgroundImage.includes(btoa('WEBP-AAAA')));

    const view = await openPetsManager(window);
    // 切换到 pet-b：ACTIVE_ID 落盘 + 面板实时换装
    clickAct(view, 'switch', window, 'pet-b');
    await tick(window, 50);
    await tick(window, 50);
    assert.equal(JSON.parse(window.localStorage.getItem(ACTIVE_ID_KEY)), 'pet-b');
    assert.ok(sprite(window)?.style.backgroundImage.includes(btoa('WEBP-BBBB')), '应换成 pet-b 形象');

    // 移除当前只（pet-b）：自动落到剩下的 pet-a
    clickAct(view, 'remove', window, 'pet-b');
    await tick(window, 50);
    await tick(window, 50);
    assert.equal(JSON.parse(window.localStorage.getItem(ACTIVE_ID_KEY)), 'pet-a', '删当前只应落到下一只');
    assert.ok(sprite(window)?.style.backgroundImage.includes(btoa('WEBP-AAAA')));

    // 移除最后一只：ACTIVE 清空，回退 Rive 蓝球
    clickAct(view, 'remove', window, 'pet-a');
    await tick(window, 50);
    await tick(window, 50);
    assert.equal(JSON.parse(window.localStorage.getItem(ACTIVE_ID_KEY)), '', '删完 ACTIVE 应清空');
    assert.equal(sprite(window), null, '无素材应回退');
    assert.equal(petCanvas(window).hidden, false, 'Rive canvas 应恢复显示');
  } finally {
    window.close();
  }
});

test('panel-pets：形象开关实时生效（关→蓝球，开→图集），状态落盘', async () => {
  const idb = createPetIndexedDBMock();
  idb.seedPets([petRecord('pet-a', 'WEBP-AAAA')]);
  const { window } = createPage({
    idb,
    localSeed: { [ACTIVE_ID_KEY]: JSON.stringify('pet-a') }
  });
  try {
    await boot(window);
    assert.ok(sprite(window));

    const view = await openPetsManager(window);
    const toggle = view.querySelector('.ksb-pets-toggle');
    assert.equal(toggle.checked, true, '默认开');

    toggle.checked = false;
    toggle.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tick(window, 50);
    assert.equal(JSON.parse(window.localStorage.getItem(ROAM_PET_KEY)), false, '开关状态应落盘');
    assert.equal(sprite(window), null, '关掉应回退蓝球');
    assert.equal(petCanvas(window).hidden, false);

    toggle.checked = true;
    toggle.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tick(window, 50);
    assert.equal(JSON.parse(window.localStorage.getItem(ROAM_PET_KEY)), true);
    assert.ok(sprite(window), '打开应恢复图集头像');
  } finally {
    window.close();
  }
});

test('panel-pets：大小调整（＋/−/重置，步进 10，钳制 50–150）实时重建头像', async () => {
  const idb = createPetIndexedDBMock();
  idb.seedPets([petRecord('pet-a', 'WEBP-AAAA')]);
  const { window } = createPage({
    idb,
    localSeed: { [ACTIVE_ID_KEY]: JSON.stringify('pet-a') }
  });
  try {
    await boot(window);
    assert.ok(Math.abs(spriteWidth(window) - 79) < 0.01);

    const view = await openPetsManager(window);
    const scaleValue = () => view.querySelector('.ksb-pets-scale-value').textContent;
    assert.equal(scaleValue(), '100%');

    clickAct(view, 'scale-up', window);
    await tick(window, 50);
    assert.equal(JSON.parse(window.localStorage.getItem(PET_SCALE_KEY)), 110, '大小应落盘');
    assert.equal(scaleValue(), '110%');
    assert.ok(Math.abs(spriteWidth(window) - 86.9) < 0.05, `110% 应重建为 86.9px，实际 ${spriteWidth(window)}`);

    // 连点 − 直到下限：钳在 50（每次点击间隔一拍，等上一次重建落地）
    for (let i = 0; i < 8; i += 1) {
      clickAct(view, 'scale-down', window);
      await tick(window, 20);
    }
    assert.equal(JSON.parse(window.localStorage.getItem(PET_SCALE_KEY)), 50, '下限钳制 50');
    assert.ok(Math.abs(spriteWidth(window) - 39.5) < 0.05);

    clickAct(view, 'scale-reset', window);
    await tick(window, 50);
    assert.equal(JSON.parse(window.localStorage.getItem(PET_SCALE_KEY)), 100);
    assert.ok(Math.abs(spriteWidth(window) - 79) < 0.01, '重置回 79px');
  } finally {
    window.close();
  }
});

/* ---------- 多窗口同步（原生 storage 事件） ---------- */

test('panel-pets：原生 storage 事件跨窗口同步（大小/开关/换素材）', async () => {
  const idb = createPetIndexedDBMock();
  idb.seedPets([
    petRecord('pet-a', 'WEBP-AAAA', { name: '小猫' }),
    petRecord('pet-b', 'WEBP-BBBB', { name: '小狗' })
  ]);
  const { window } = createPage({
    idb,
    localSeed: { [ACTIVE_ID_KEY]: JSON.stringify('pet-a') }
  });
  try {
    await boot(window);
    assert.ok(sprite(window));
    // 模拟另一窗口的写入：同源 localStorage 已更新 + 本窗口收到 storage 事件
    // （真实场景里事件到达时对端写入已生效；jsdom 同窗口 setItem 不触发事件，手动补齐）
    const fire = (key, value) => {
      window.localStorage.setItem(key, JSON.stringify(value));
      window.dispatchEvent(new window.StorageEvent('storage', { key, newValue: JSON.stringify(value) }));
    };

    // 另一窗口改了大小
    fire(PET_SCALE_KEY, 120);
    await tick(window, 50);
    assert.ok(Math.abs(spriteWidth(window) - 94.8) < 0.05, `跨窗口大小 120 应生效，实际 ${spriteWidth(window)}`);

    // 另一窗口切换了当前宠物
    fire(ACTIVE_ID_KEY, 'pet-b');
    await tick(window, 50);
    await tick(window, 50);
    assert.ok(sprite(window)?.style.backgroundImage.includes(btoa('WEBP-BBBB')), '跨窗口换素材应生效');

    // 另一窗口关了形象开关：回退蓝球；再开恢复
    fire(ROAM_PET_KEY, false);
    await tick(window, 50);
    assert.equal(sprite(window), null, '跨窗口关开关应回退');
    fire(ROAM_PET_KEY, true);
    await tick(window, 50);
    assert.ok(sprite(window), '跨窗口开开关应恢复');

    // 无关键不触发任何变化
    const before = sprite(window)?.style.backgroundImage;
    fire('kimi-statusbar.config', { version: 3 });
    await tick(window, 20);
    assert.equal(sprite(window)?.style.backgroundImage, before, '无关键应被忽略');
  } finally {
    window.close();
  }
});

test('panel-pets：皮卡丘动作随会话事件自动切换、点击不插播，切会话丢弃半路跳跃立即对齐目标状态', async () => {
  const idb = createPetIndexedDBMock();
  idb.seedPets([petRecord('pet-auto', 'WEBP-AUTO')]);
  const { window } = createPage({
    idb,
    localSeed: { [ACTIVE_ID_KEY]: JSON.stringify('pet-auto') }
  });
  window.open = () => null;
  const rowOfSprite = () => {
    const el = sprite(window);
    const bg = el.style.backgroundPosition;
    return Math.round(Math.abs(Number.parseFloat(bg.split(/\s+/)[1])) / Number.parseFloat(el.style.height));
  };
  const push = (msg) => window.__kcm.push({ v: 1, ...msg });
  const waitForRow = async (target, timeoutMs = 5000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (rowOfSprite() === target) return;
      await tick(window, 50);
    }
    assert.equal(rowOfSprite(), target, `应在 ${timeoutMs}ms 内自动切到动作行 row ${target}`);
  };

  try {
    await boot(window);
    assert.ok(sprite(window), '图集皮卡丘已挂载');

    push({ type: 'event', event: { type: 'turn.started' } });
    await waitForRow(7);
    assert.equal(rowOfSprite(), 7, '思考中自动切到 running（站立发电光）动作（row 7）');

    sprite(window).parentElement.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await tick(window, 80);
    assert.equal(rowOfSprite(), 7, '点击皮卡丘不再触发 waving/jumping 手动插播');

    push({ type: 'event', event: { type: 'tool.call.started' } });
    await waitForRow(1);
    assert.equal(rowOfSprite(), 1, '工具执行自动切到 running-right 奔跑动作（row 1）');

    push({ type: 'event', event: { type: 'tool.result' } });
    push({ type: 'event', event: { type: 'assistant.delta' } });
    await waitForRow(8);
    assert.equal(rowOfSprite(), 8, '回复生成自动切到 review 动作（row 8）');

    await tick(window, 1700);
    push({ type: 'event', event: { type: 'turn.ended', payload: { durationMs: 8000, turnId: 't-e2e-auto-1' } } });
    await waitForRow(4);
    assert.equal(rowOfSprite(), 4, '一轮结束后自动播一次 jumping 庆祝（row 4）');

    push({ type: 'session', sid: 'session_target_idle_e2e', snapshot: { busy: false } });
    await tick(window, 25);
    assert.equal(rowOfSprite(), 0, '跳跃未播完切会话：立即丢弃旧跳跃并落到目标空闲会话 idle 动作');
    await tick(window, 1600);
    assert.equal(rowOfSprite(), 0, '切会话后推进 1.6s 也不会补播旧会话的完成跳跃或挂起节流状态');

    push({ type: 'event', event: { type: 'turn.started', session_id: 'session_other_background_e2e' } });
    await tick(window, 40);
    assert.equal(rowOfSprite(), 0, '后台非焦点会话事件不触发当前皮卡丘动作');
  } finally {
    window.close();
  }
});

/* ---------- 图集加载失败回退 Rive 与居中 margin ---------- */

function setImageBehavior(window, handler) {
  window.Image = class {
    constructor() {
      this.width = 1536;
      this.height = 1872;
    }

    set src(value) {
      this._src = value;
      handler(value, this);
    }

    get src() {
      return this._src;
    }
  };
}

const succeedImg = (im) => queueMicrotask(() => im.onload?.());
const failImg = (im) => queueMicrotask(() => im.onerror?.(new Error('mock atlas load failed')));

function trackRiveStarts(window) {
  let count = 0;
  const Orig = window.rive.Rive;
  window.rive.Rive = class extends Orig {
    constructor(opts) {
      super(opts);
      count += 1;
    }
  };
  return () => count;
}

const fireStorage = (window, key, value) => {
  window.localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new window.StorageEvent('storage', { key, newValue: JSON.stringify(value) }));
};

test('panel-pets：初次图集加载失败回退 Rive 蓝球（无图集、canvas 显示、Rive 已启动）', async () => {
  const idb = createPetIndexedDBMock();
  idb.seedPets([petRecord('pet-a', 'WEBP-FAIL-INIT')]);
  const { window } = createPage({
    idb,
    localSeed: { [ACTIVE_ID_KEY]: JSON.stringify('pet-a') }
  });
  const riveStarts = trackRiveStarts(window);
  const pendingInitial = [];
  setImageBehavior(window, (_url, im) => pendingInitial.push(im));
  try {
    await boot(window);
    await tick(window, 50);
    assert.ok(pendingInitial.length >= 1, '初次图集加载已发起且处于等待');
    const beforeFail = riveStarts();
    failImg(pendingInitial.at(-1));
    await tick(window, 80);
    assert.equal(sprite(window), null, '图集加载失败不残留图集节点');
    assert.equal(petCanvas(window).hidden, false, '失败回退 Rive 显示 canvas');
    assert.ok(riveStarts() > beforeFail, '失败回退确实新启动了 Rive 实例');
  } finally {
    window.close();
  }
});

test('panel-pets：已有图集换到坏素材失败时清掉旧图集并显示 Rive', async () => {
  const idb = createPetIndexedDBMock();
  idb.seedPets([petRecord('pet-a', 'WEBP-GOOD-A'), petRecord('pet-b', 'WEBP-BAD-B')]);
  const { window } = createPage({
    idb,
    localSeed: { [ACTIVE_ID_KEY]: JSON.stringify('pet-a') }
  });
  const badMarker = btoa('WEBP-BAD-B');
  setImageBehavior(window, (url, im) => {
    if (url.includes(badMarker)) failImg(im);
    else succeedImg(im);
  });
  try {
    await boot(window);
    assert.ok(sprite(window)?.style.backgroundImage.includes(btoa('WEBP-GOOD-A')), '初始好素材已挂载');

    fireStorage(window, ACTIVE_ID_KEY, 'pet-b');
    await tick(window, 100);
    await tick(window, 50);
    assert.equal(sprite(window), null, '换素材失败时清掉旧图集节点');
    assert.equal(petCanvas(window).hidden, false, '换素材失败回退 Rive 蓝球');
  } finally {
    window.close();
  }
});

test('panel-pets：等待加载期间关闭开关或 dispose，迟到失败不复活图集也不重复回退', async () => {
  const idb = createPetIndexedDBMock();
  idb.seedPets([petRecord('pet-a', 'WEBP-INIT-A'), petRecord('pet-b', 'WEBP-SLOW-B')]);
  const { window } = createPage({
    idb,
    localSeed: { [ACTIVE_ID_KEY]: JSON.stringify('pet-a') }
  });
  const pendingSlow = [];
  const slowMarker = btoa('WEBP-SLOW-B');
  setImageBehavior(window, (url, im) => {
    if (url.includes(slowMarker)) pendingSlow.push(im);
    else succeedImg(im);
  });
  const riveStarts = trackRiveStarts(window);
  try {
    await boot(window);
    assert.ok(sprite(window), '初始图集已挂载');

    fireStorage(window, ACTIVE_ID_KEY, 'pet-b');
    await tick(window, 60);
    assert.equal(pendingSlow.length, 1, '慢素材 B 的图集加载已开始等待');

    fireStorage(window, ROAM_PET_KEY, false);
    await tick(window, 20);
    assert.equal(sprite(window), null, '关闭开关后旧图集立即移除');
    assert.equal(petCanvas(window).hidden, false, '关闭开关回退 Rive');

    const startsAfterClose = riveStarts();
    failImg(pendingSlow[0]);
    await tick(window, 60);
    assert.equal(sprite(window), null, '关闭期间迟到失败不得复活图集');
    assert.equal(riveStarts(), startsAfterClose, '关闭期间迟到失败不额外重启 Rive');
  } finally {
    window.close();
  }

  const { window: window2 } = createPage({
    idb: (() => { const m = createPetIndexedDBMock(); m.seedPets([petRecord('pet-a', 'WEBP-INIT-A'), petRecord('pet-b', 'WEBP-SLOW-B')]); return m; })(),
    localSeed: { [ACTIVE_ID_KEY]: JSON.stringify('pet-a') }
  });
  const pending2 = [];
  setImageBehavior(window2, (url, im) => {
    if (url.includes(slowMarker)) pending2.push(im);
    else succeedImg(im);
  });
  const riveStarts2 = trackRiveStarts(window2);
  try {
    await boot(window2);
    fireStorage(window2, ACTIVE_ID_KEY, 'pet-b');
    await tick(window2, 60);
    assert.equal(pending2.length, 1, '第二页慢素材加载已挂起');
    window2.__kcmTeardownAll();
    const startsAtDispose = riveStarts2();
    failImg(pending2[0]);
    await tick(window2, 60);
    assert.equal(window2.document.querySelector('.ksb-panel-pet'), null, 'dispose 后迟到失败不挂载图集');
    assert.equal(riveStarts2(), startsAtDispose, 'dispose 后迟到失败不重启 Rive');
  } finally {
    window2.close();
  }
});

test('panel-pets：等待期间改缩放导致失败请求漂移时不先回退 Rive，重试新缩放参数成功挂载', async () => {
  const idb = createPetIndexedDBMock();
  idb.seedPets([petRecord('pet-a', 'WEBP-BASE-A'), petRecord('pet-b', 'WEBP-RETRY-B')]);
  const { window } = createPage({
    idb,
    localSeed: { [ACTIVE_ID_KEY]: JSON.stringify('pet-a') }
  });
  const bMarker = btoa('WEBP-RETRY-B');
  const firstB = [];
  let bAttempts = 0;
  setImageBehavior(window, (url, im) => {
    if (url.includes(bMarker)) {
      bAttempts += 1;
      if (bAttempts === 1) firstB.push(im);
      else succeedImg(im);
      return;
    }
    succeedImg(im);
  });
  const riveStarts = trackRiveStarts(window);
  try {
    await boot(window);
    assert.ok(Math.abs(spriteWidth(window) - 79) < 0.01, '初始 100% 宽 79px');

    fireStorage(window, ACTIVE_ID_KEY, 'pet-b');
    await tick(window, 60);
    assert.equal(bAttempts, 1, 'B 首次加载已发起');

    fireStorage(window, PET_SCALE_KEY, 120);
    await tick(window, 20);
    const startsBeforeFail = riveStarts();
    failImg(firstB[0]);
    await tick(window, 80);

    assert.equal(bAttempts, 2, '缩放漂移失败后自动以新缩放参数重试图集加载');
    assert.equal(riveStarts(), startsBeforeFail, '漂移重试前不先回退 Rive');
    assert.ok(sprite(window)?.style.backgroundImage.includes(bMarker), '最终挂载新素材图集');
    assert.ok(Math.abs(spriteWidth(window) - 94.8) < 0.05, `重试新缩放 120% 宽应为 94.8px，实际 ${spriteWidth(window)}`);
  } finally {
    window.close();
  }
});

test('panel-pets：居中 margin 在 50%/100%/150% 与 half 档满足 margin + displaySize/2 === clipBox/2', async () => {
  const idb = createPetIndexedDBMock();
  idb.seedPets([petRecord('pet-a', 'WEBP-MARGIN')]);
  const { window } = createPage({
    idb,
    localSeed: { [ACTIVE_ID_KEY]: JSON.stringify('pet-a') }
  });
  const checkCentered = (win, clipBox, expectedDisplayW) => {
    const el = sprite(win);
    assert.ok(el, '图集头像已挂载');
    const displayW = Number.parseFloat(el.style.width);
    const displayH = Number.parseFloat(el.style.height);
    assert.ok(Math.abs(displayW - expectedDisplayW) < 0.01, `displayW=${displayW} 预期 ${expectedDisplayW}`);
    const marginTop = Number.parseFloat(el.style.marginTop);
    const marginLeft = Number.parseFloat(el.style.marginLeft);
    assert.ok(Math.abs(marginLeft + displayW / 2 - clipBox / 2) < 1e-6,
      `left ${marginLeft} + displayW/2 ${displayW / 2} 应等于 clipBox/2 ${clipBox / 2}`);
    assert.ok(Math.abs(marginTop + displayH / 2 - clipBox / 2) < 1e-6,
      `top ${marginTop} + displayH/2 ${displayH / 2} 应等于 clipBox/2 ${clipBox / 2}`);
    return marginLeft;
  };

  try {
    await boot(window);
    assert.ok(Math.abs(checkCentered(window, 51, 79) - (-14)) < 1e-6, 'full 100% left margin = -14');
    fireStorage(window, PET_SCALE_KEY, 50);
    await tick(window, 50);
    assert.ok(Math.abs(checkCentered(window, 51, 39.5) - 5.75) < 1e-6, 'full 50% left margin = +5.75');
    fireStorage(window, PET_SCALE_KEY, 150);
    await tick(window, 50);
    checkCentered(window, 51, 118.5);
  } finally {
    window.close();
  }

  const halfConfig = {
    version: 9,
    modules: { pet: { show: 'full', span: 1, stat: 'daily' } },
    orderFull: ['pet'],
    orderMini: [],
    orderHidden: []
  };
  const idbHalf = createPetIndexedDBMock();
  idbHalf.seedPets([petRecord('pet-a', 'WEBP-MARGIN')]);
  const { window: wHalf } = createPage({
    idb: idbHalf,
    localSeed: {
      [ACTIVE_ID_KEY]: JSON.stringify('pet-a'),
      'kimi-statusbar.config': JSON.stringify(halfConfig)
    }
  });
  try {
    await boot(wHalf);
    for (const [pct, displayW] of [[50, 28.5], [100, 57], [150, 85.5]]) {
      fireStorage(wHalf, PET_SCALE_KEY, pct);
      await tick(wHalf, 50);
      checkCentered(wHalf, 37, displayW);
    }
  } finally {
    wHalf.close();
  }
});
