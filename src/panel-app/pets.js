/**
 * 桌面面板的「面板宠物」配置域（panel-app 注入模式专用）
 *
 * 桌面端没有扩展的 popup 与 background 中转，本模块补齐面板宠物的两条断点：
 * - 取素材：fetchActivePetAsset 注入 pet-panel.js（deps.fetchActivePetAsset），
 *   从同源 IndexedDB 素材库（pet/store.js，app:// 独立存储空间）直读当前宠物
 *   的 dataUrl，替代扩展端的「pet.asset.active」消息。
 * - 配置 UI：宠物模块 ≡ 菜单的「面板宠物…」打开管理视图（与账号管理同款
 *   浮层）：形象开关、素材库（当前/切换/移除）、「＋ 添加宠物」粘贴安装命令
 *   （解析/下载复用 pet/install.js，不重写）、大小调整（重置/+/−，50–150 步进 10）。
 *
 * 实时生效分两条：
 * - 本窗口改动：写完 chrome.storage.local（shims 落 localStorage）后直接调
 *   pet-panel.js 的 handlePetStorageChanged（与扩展端 onChanged 同一入口）；
 * - 跨窗口（多客户端窗口同源 app://）：原生 window storage 事件监听三个配置键，
 *   翻译成 { newValue } 形状转给 handlePetStorageChanged。
 */

import * as CodexPetInstall from '../pet/install.js';
import * as CodexPetStore from '../pet/store.js';
import { handlePetStorageChanged } from '../content/pet-panel.js';
import { setPetInstallHandler } from './bridge.js';
import { t } from '../i18n.js';

// 三个配置键与 pet-panel.js 保持一致
const PANEL_PET_STORAGE_KEY = 'kimi-statusbar.roamPet';
const PET_SCALE_STORAGE_KEY = 'kimi-statusbar.petScale';
const ACTIVE_ID_KEY = CodexPetStore.ACTIVE_ID_KEY;
// 终端安装产物消费游标：pending-pet.js 快照是文件，loader 会反复推，
// 按 installedAt 去重，同一产物只入库一次
const PET_CONSUMED_KEY = 'kcm.petInstallConsumedAt';

const PET_SCALE_DEFAULT = 100;
const PET_SCALE_STEP = 10;

function clampPetScale(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(150, Math.max(50, Math.round(n))) : PET_SCALE_DEFAULT;
}

/* ---------- 素材直读（注入 pet-panel.js 的桌面通道） ---------- */

export async function fetchActivePetAsset() {
  try {
    await CodexPetStore.ensureMigrated();
    const stored = await chrome.storage.local.get(ACTIVE_ID_KEY);
    const id = stored[ACTIVE_ID_KEY] || '';
    if (!id) return '';
    const record = await CodexPetStore.get(id);
    return typeof record?.dataUrl === 'string' ? record.dataUrl : '';
  } catch (error) {
    return '';
  }
}

/* ---------- 配置写入与跨窗口同步 ---------- */

// 本窗口改动：落盘 + 手动同步（同窗口不触发 storage 事件，跨窗口由原生事件补齐）
async function writeConfig(key, value) {
  await Promise.resolve(chrome.storage.local.set({ [key]: value })).catch(() => {});
  handlePetStorageChanged({ [key]: { newValue: value } });
}

// 跨窗口同步：shims 把配置 JSON 序列化落在 localStorage，原生 storage 事件的
// newValue 是序列化后的字符串，还原后转给宠物域（键移除按 undefined 处理）
function handleNativeStorage(event) {
  const key = event?.key;
  if (key !== PANEL_PET_STORAGE_KEY && key !== ACTIVE_ID_KEY && key !== PET_SCALE_STORAGE_KEY) return;
  let newValue;
  try {
    newValue = event.newValue == null ? undefined : JSON.parse(event.newValue);
  } catch (error) {
    return;
  }
  handlePetStorageChanged({ [key]: { newValue } });
  // 素材库/当前宠物可能已被另一个窗口改动：视图开着就重画列表与开关
  renderPetsView();
}

/* ---------- 管理视图（与账号管理同款浮层） ---------- */

let viewEl = null;
let listEl = null;
let toggleEl = null;
let statusEl = null;
let scaleValueEl = null;
let addRowEl = null;
let addInputEl = null;
let addBtnEl = null;
let installing = false;
let currentScale = PET_SCALE_DEFAULT;

function ensureView() {
  if (viewEl && viewEl.isConnected) return viewEl;
  const widget = document.getElementById('ksb-widget');
  if (!widget) return null;
  viewEl = document.createElement('div');
  viewEl.className = 'ksb-accounts ksb-pets';
  viewEl.id = 'ksb-pets';
  viewEl.hidden = true;
  viewEl.innerHTML = `
    <div class="ksb-accounts-head">
      <span class="ksb-accounts-title">${t('面板宠物')}</span>
      <span class="ksb-accounts-close" role="button" title="${t('收起')}">×</span>
    </div>
    <label class="ksb-pets-toggle-row">
      <span>${t('使用宠物形象')}</span>
      <input type="checkbox" class="ksb-pets-toggle">
    </label>
    <div class="ksb-accounts-list ksb-pets-list"></div>
    <div class="ksb-pets-add-row" hidden>
      <input type="text" class="ksb-account-label-input ksb-pets-input" placeholder="${t('粘贴安装命令或宠物 slug')}">
      <span class="ksb-menu-opt ksb-on" data-act="install">${t('安装')}</span>
    </div>
    <div class="ksb-accounts-flow-status ksb-pets-status" hidden></div>
    <span class="ksb-menu-opt ksb-accounts-add" data-act="add">＋ ${t('添加宠物')}</span>
    <div class="ksb-pets-links">${t('推荐画廊：')}<span class="ksb-menu-opt" data-act="gallery-codexpet">codexpet.top</span> · <span class="ksb-menu-opt" data-act="gallery-petdex">petdex.dev</span></div>
    <div class="ksb-pets-scale-row">
      <span>${t('大小')}</span>
      <span class="ksb-menu-opt" data-act="scale-reset">${t('重置')}</span>
      <span class="ksb-menu-opt" data-act="scale-down">−</span>
      <span class="ksb-menu-opt" data-act="scale-up">＋</span>
      <span class="ksb-pets-scale-value"></span>
    </div>`;
  listEl = viewEl.querySelector('.ksb-pets-list');
  toggleEl = viewEl.querySelector('.ksb-pets-toggle');
  statusEl = viewEl.querySelector('.ksb-pets-status');
  scaleValueEl = viewEl.querySelector('.ksb-pets-scale-value');
  addRowEl = viewEl.querySelector('.ksb-pets-add-row');
  addInputEl = viewEl.querySelector('.ksb-pets-input');
  addBtnEl = viewEl.querySelector('.ksb-accounts-add');
  // 视图内的点击/长按不外溢：不触发卡片的编辑模式长按与整卡点击
  viewEl.addEventListener('pointerdown', (event) => event.stopPropagation());
  viewEl.addEventListener('click', (event) => {
    event.stopPropagation();
    handleViewClick(event);
  });
  toggleEl.addEventListener('change', () => {
    writeConfig(PANEL_PET_STORAGE_KEY, toggleEl.checked);
  });
  widget.appendChild(viewEl);
  return viewEl;
}

function openPetsManager() {
  if (!ensureView()) return;
  viewEl.hidden = false;
  renderPetsView();
}

function setStatus(text, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = text || '';
  statusEl.classList.toggle('ksb-pets-err', isError);
  statusEl.hidden = !text;
}

function handleViewClick(event) {
  if (event.target.closest('.ksb-accounts-close')) {
    viewEl.hidden = true;
    return;
  }
  const actEl = event.target.closest('[data-act]');
  if (!actEl) return;
  const act = actEl.dataset.act;
  const id = actEl.dataset.id || '';
  if (act === 'add') {
    addRowEl.hidden = false;
    addBtnEl.hidden = true;
    addInputEl.focus();
  }
  if (act === 'install') installFromInput();
  if (act === 'switch') {
    writeConfig(ACTIVE_ID_KEY, id).then(renderPetsView);
  }
  if (act === 'remove') removePet(id);
  if (act === 'scale-reset') setScale(PET_SCALE_DEFAULT);
  if (act === 'scale-up') setScale(currentScale + PET_SCALE_STEP);
  if (act === 'scale-down') setScale(currentScale - PET_SCALE_STEP);
  // 画廊直达：点击在系统浏览器打开（与授权页同一通路，白名单域名写死）
  if (act === 'gallery-codexpet') window.open('https://codexpet.top/zh', '_blank');
  if (act === 'gallery-petdex') window.open('https://petdex.dev', '_blank');
}

function setScale(value) {
  currentScale = clampPetScale(value);
  scaleValueEl.textContent = `${currentScale}%`;
  writeConfig(PET_SCALE_STORAGE_KEY, currentScale);
}

async function installFromInput() {
  if (installing) return;
  installing = true;
  setStatus(t('下载中…'));
  try {
    const plan = CodexPetInstall.parseInput(addInputEl.value);
    const { dataUrl, info } = await CodexPetInstall.fetchPet(plan);
    const id = await CodexPetStore.add({
      name: info.name,
      author: info.author,
      source: info.source,
      dataUrl
    });
    // 新装的自动切换为当前宠物（面板实时换装）
    await writeConfig(ACTIVE_ID_KEY, id);
    setStatus(t('安装成功，已切换为新宠物'));
    addInputEl.value = '';
    addRowEl.hidden = true;
    addBtnEl.hidden = false;
  } catch (error) {
    if (error?.code === 'CORS_BLOCKED') {
      // petdex 主站无 CORS，页面拉不到安装脚本：降级为终端工具，
      // 装完经 pending-pet.js 快照自动入库（或点「我已安装，刷新」立刻拉）
      setStatus('', false);
      showCliFallback(addInputEl.value.trim());
      return;
    }
    setStatus(t('安装失败：{msg}', { msg: error?.message || error }), true);
  } finally {
    installing = false;
  }
  renderPetsView();
}

/** 终端安装降级区：可复制的命令 + 刷新按钮 */
function showCliFallback(command) {
  let box = viewEl.querySelector('.ksb-pets-cli');
  if (!box) {
    box = document.createElement('div');
    box.className = 'ksb-pets-cli';
    viewEl.insertBefore(box, viewEl.querySelector('.ksb-pets-links'));
  }
  const cmd = `bash ~/.kimi-code/kcm/pet-install.sh '${command.replace(/'/g, `'\\''`)}'`;
  box.innerHTML = '';
  const tip = document.createElement('div');
  tip.className = 'ksb-accounts-guide';
  tip.textContent = t('该画廊不允许页面直连，请在终端运行：');
  const row = document.createElement('div');
  row.className = 'ksb-accounts-cmd-row';
  const code = document.createElement('code');
  code.className = 'ksb-accounts-cmd';
  code.textContent = cmd;
  code.title = cmd;
  const copyBtn = document.createElement('span');
  copyBtn.className = 'ksb-menu-opt';
  copyBtn.textContent = t('复制');
  copyBtn.addEventListener('click', () => {
    navigator.clipboard?.writeText(cmd).catch(() => {});
    copyBtn.textContent = t('已复制');
    setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = t('复制'); }, 1500);
  });
  const refresh = document.createElement('span');
  refresh.className = 'ksb-menu-opt ksb-on';
  refresh.textContent = t('我已安装，刷新');
  refresh.addEventListener('click', () => globalThis.__kcmRefreshSnapshots?.());
  row.append(code, copyBtn, refresh);
  box.append(tip, row);
}

/** 终端安装产物入库（bridge 的 petInstall 消息）：串行化 + 内存/localStorage 双游标去重 */
let pendingImportChain = Promise.resolve();
let memoryConsumedInstalledAt = 0;
let memoryImportedLegacyDataUrl = '';

function importPendingPet(pet) {
  const task = pendingImportChain.then(() => importPendingPetNow(pet));
  pendingImportChain = task.catch(() => {});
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
    // localStorage 不可写时由内存游标防重复，不阻断后续切宠
  }
}

async function importPendingPetNow(pet) {
  try {
    if (!pet || typeof pet.dataUrl !== 'string' || !pet.dataUrl) return;
    const installedAt = Number(pet.installedAt) || 0;
    if (installedAt && installedAt <= Math.max(readConsumedCursor(), memoryConsumedInstalledAt)) return;
    if (!installedAt && pet.dataUrl === memoryImportedLegacyDataUrl) return;
    const id = await CodexPetStore.add({
      name: pet.name || '未命名',
      author: pet.author || '',
      source: pet.source || '',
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
    await writeConfig(ACTIVE_ID_KEY, id);
    if (viewEl && !viewEl.hidden) {
      setStatus(t('安装成功，已切换为新宠物'));
      renderPetsView();
    }
  } catch (error) {
    console.warn('[Kimi Status] 终端安装产物入库失败', error);
  }
}

async function removePet(id) {
  try {
    await CodexPetStore.remove(id);
    const stored = await chrome.storage.local.get(ACTIVE_ID_KEY).catch(() => ({}));
    if ((stored[ACTIVE_ID_KEY] || '') === id) {
      // 删掉当前只：自动落到剩下的第一只（没有则清空，回退 Rive 蓝球）
      const rest = await CodexPetStore.list().catch(() => []);
      await writeConfig(ACTIVE_ID_KEY, rest[0]?.id || '');
    }
  } catch (error) {
    setStatus(t('移除失败：{msg}', { msg: error?.message || error }), true);
  }
  renderPetsView();
}

async function renderLibrary() {
  if (!listEl) return;
  const [pets, stored] = await Promise.all([
    CodexPetStore.list().catch(() => []),
    chrome.storage.local.get(ACTIVE_ID_KEY).catch(() => ({}))
  ]);
  const activeId = stored[ACTIVE_ID_KEY] || '';
  listEl.replaceChildren();
  if (!pets.length) {
    const empty = document.createElement('div');
    empty.className = 'ksb-pets-empty';
    empty.textContent = t('尚未安装宠物');
    listEl.append(empty);
    return;
  }
  for (const pet of pets) {
    const row = document.createElement('div');
    row.className = 'ksb-account-row';
    row.dataset.id = pet.id;
    const name = document.createElement('span');
    name.className = 'ksb-account-label';
    name.textContent = pet.author ? `${pet.name} by ${pet.author}` : pet.name;
    name.title = name.textContent;
    row.append(name);
    if (pet.id === activeId) {
      const badge = document.createElement('span');
      badge.className = 'ksb-account-state ksb-pets-current';
      badge.textContent = t('当前');
      row.append(badge);
    } else {
      const switchBtn = document.createElement('span');
      switchBtn.className = 'ksb-menu-opt';
      switchBtn.dataset.act = 'switch';
      switchBtn.dataset.id = pet.id;
      switchBtn.textContent = t('切换');
      row.append(switchBtn);
    }
    const removeBtn = document.createElement('span');
    removeBtn.className = 'ksb-menu-opt';
    removeBtn.dataset.act = 'remove';
    removeBtn.dataset.id = pet.id;
    removeBtn.textContent = t('移除');
    row.append(removeBtn);
    listEl.append(row);
  }
}

// 开关/大小/素材库重绘：只在视图打开时动 DOM（异步读取完成后视图已关掉就放弃）
async function renderPetsView() {
  if (!viewEl || viewEl.hidden) return;
  try {
    const stored = await chrome.storage.local.get([PANEL_PET_STORAGE_KEY, PET_SCALE_STORAGE_KEY]);
    if (!viewEl || viewEl.hidden) return;
    toggleEl.checked = stored[PANEL_PET_STORAGE_KEY] !== false;
    currentScale = clampPetScale(stored[PET_SCALE_STORAGE_KEY]);
    scaleValueEl.textContent = `${currentScale}%`;
  } catch (error) {
    // 存储不可用：保持现状
  }
  renderLibrary();
}

/* ---------- 装配入口（panel-app.js 调用） ---------- */

let petsDisposed = false;

export function disposePetsDomain() {
  petsDisposed = true;
  window.removeEventListener('storage', handleNativeStorage);
  try { setPetInstallHandler(null); } catch { /* 忽略 */ }
  try { viewEl?.remove?.(); } catch { /* 忽略 */ }
  viewEl = null;
}

export function initPetsDomain() {
  if (petsDisposed) return;
  ensureView();
  window.addEventListener('storage', handleNativeStorage);
  // 终端安装产物（pet-install.mjs → pending-pet.js 快照 → bridge petInstall）
  setPetInstallHandler((pet) => { importPendingPet(pet); });
}

export { openPetsManager, importPendingPet };
