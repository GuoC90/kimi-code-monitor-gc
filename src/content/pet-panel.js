/**
 * 宠物域
 *
 * 职责边界：
 * - 面板头像二选一：有宠物素材时用 Codex 图集形象（内嵌播放器，pet/sprites.js
 *   createPanelPet），无素材时回退 Rive 吉祥物（Kimi 蓝球）。
 * - 状态联动（两种形象同一入口）、状态时钟、点击小动作、turn 完成庆祝。
 * - 素材渠道复用原桌面宠物链路：popup 画廊安装 → IndexedDB → background 中转。
 * - 状态来源：渲染层经 initRender 钩子推状态（petUpdateStatus）；
 *   WS 域直接 import petBeginTurn/petCompleteTurn；面板状态读 panel-state.js。
 */

import { panel, registerSessionSwitchHooks } from './panel-state.js';
import { statusAppearance } from '../metrics.js';
import { getDisplayedAgentStatus } from './render.js';
import { PET_ANSWER_STATUSES, openDataLink, isUserGesture } from './utils.js';
import { statusText } from '../i18n.js';
import { createPanelPet, CELL_W, CELL_H } from '../pet/panel-avatar-sprite.js';
import { create as createRoamPet } from '../pet/sprites.js';

// 资产取自 kimi.com 前端公开 CDN（对话头像），运行时 @rive-app/canvas-lite 本地打包。
// 沿用 2.0.0 的命名动画方式：动作直接播放，颜色独立由 CSS 表达。
const PET_RIV_URL = chrome.runtime.getURL('rive/kimi_avatar_web-PnsTWI-X.riv');
const PET_WASM_URL = chrome.runtime.getURL('rive/rive.wasm');
const PET_IDLE_ANIM = 'paopao';
const PET_LOADING_ANIM = 'loading';
const PET_DONE_ANIM = 'stars';
// stars 只负责让星星出现，粒子退场由 nostars 负责（v2.0 的 stars→nostars 链）
const PET_DONE_OUTRO_ANIM = 'nostars';
// angryface / angryeye 从点击池移除；缓存提醒改用持续的黄色/琥珀外观
const PET_CLICK_ANIMS = [
  'yaoyiyao', 'wink',
  'hover', 'hover100', 'wink_stop', 'paopao_stop'
];
const PET_TOGGLE_ANIMS = [
  'yaoyiyao', 'wink', 'hover', 'hover100'
];
// 不重新引入颜色/状态混合的官网状态机，只恢复它的低频空闲变化。
const PET_IDLE_AMBIENT_ANIMS = ['wink', 'look_right_stop'];
const PET_IDLE_AMBIENT_MIN_MS = 8_000;
const PET_IDLE_AMBIENT_JITTER_MS = 10_000;

let petRive = null;
let petCanvasEl = null;
let petStatus = 'idle';
let petMotion = '';
let petStarsVisible = false;
let petSwitchingMotion = false;
let petReturnToBase = false;
let petIdleAmbientTimer = null;
let petTurnSessionId = '';
let petTurnSince = 0;
// 状态时钟：进入当前状态的时间点与 1s 计时器
let petStatusSince = Date.now();
let petClockTimer = null;

const PET_CLOCK_STATUSES = ['thinking', 'executing', 'replying', 'subagent', 'ratelimit'];

/* ---------- 面板宠物（Codex 图集形象） ----------
 * 内嵌播放器在 pet/sprites.js（createPanelPet：无定位/拖拽/环视，复用官方九行
 * 动画表与状态联动）。素材库在 IndexedDB（pet/store.js）：扩展端 content script
 * 读不到扩展 IDB，经 background「pet.asset.active」消息取当前宠物的 data URL；
 * 桌面面板（panel-app）与素材库同源，由 deps.fetchActivePetAsset 直读。
 * 切换/缩放实时生效。开关沿用原桌面宠物存储键（语义迁移为
 * 「侧栏头像使用宠物形象」），默认开；无素材时回退 Rive 蓝球。 */
const PANEL_PET_STORAGE_KEY = 'kimi-statusbar.roamPet';
const PET_ACTIVE_ID_STORAGE_KEY = 'kimi-statusbar.petActiveId';
const PET_SCALE_STORAGE_KEY = 'kimi-statusbar.petScale'; // 头像大小（百分比 50–150）
// 面板显示尺寸（与 content.css 的 .ksb-pet-canvas/.ksb-pet-clip 对应）：
// 整宽显示 79px（容器 51px）、半宽 57px（容器 37px），动画允许越界
const PANEL_PET_CLIP_BOX = { full: 51, half: 37 };
const PANEL_PET_DISPLAY_PX = { full: 79, half: 57 };
let panelPet = null;
let panelPetClipEl = null;
let panelPetAppliedAsset = '';
let panelPetAppliedScale = 0;
let panelPetStarting = false;
let panelPetEnabledFlag = true;
let panelPetAssetUrl = '';
let panelPetScale = 1;
let panelPetConfigSeq = 0;

// 装配时注入的生命周期依赖（content.js）
let deps = {
  isDisposed: () => false,
  getSessionId: () => '',
  // 桌面面板（panel-app）的素材直读通道：页面与素材库同源（app:// 的 IndexedDB），
  // 注入后不再经 background 中转；扩展端保持 null，走「pet.asset.active」消息
  fetchActivePetAsset: null
};

export function initPet(nextDeps) {
  deps = { ...deps, ...nextDeps };
}

/* ---------- 状态时钟 ---------- */

function petClockStart() {
  if (petClockTimer) return;
  petClockTimer = setInterval(petClockTick, 1_000);
  petClockTick();
}

export function petClockTick() {
  if (!panel.els?.petClock || !panel.els.petClockNum) return;
  // 缓存提醒接管期间由 cache-hint 自己写倒计时/闲置时长，挂钟让位
  if (panel.cacheHint?.painted) return;
  const pad = (n) => String(n).padStart(2, '0');
  if (!PET_CLOCK_STATUSES.includes(petStatus)) {
    // 日常：挂钟（12 小时制 h:MM，AM/PM 独立标签便于窄宽降级）
    const now = new Date();
    const hours = now.getHours();
    const h12 = hours % 12 === 0 ? 12 : hours % 12;
    panel.els.petClock.hidden = false;
    panel.els.petClockNum.textContent = `${h12}:${pad(now.getMinutes())}`;
    if (panel.els.petAmpm) panel.els.petAmpm.textContent = hours < 12 ? 'AM' : 'PM';
    return;
  }
  // 活跃状态：本轮回答（或该状态）的已用时长
  const seconds = Math.floor((Date.now() - petStatusSince) / 1_000);
  const s = seconds % 60;
  const m = Math.floor(seconds / 60) % 60;
  const h = Math.floor(seconds / 3600);
  panel.els.petClock.hidden = false;
  panel.els.petClockNum.textContent = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  if (panel.els.petAmpm) panel.els.petAmpm.textContent = '';
}

// 计时起点的读/写：同页切会话时由会话缓存域保存与恢复（计时连续）
export function getPetStatusSince() {
  return petStatusSince;
}

export function setPetStatusSince(timestamp) {
  petStatusSince = timestamp;
}

/* ---------- Rive 吉祥物 ---------- */

// 外观映射的唯一来源是 metrics 的 statusAppearance（标题行灯点共用同一份）：
// 球素材只有灰/蓝/红三套外观，把五档语义折进这三档——off→灰、warn→红、其余→蓝
function petAppearanceForStatus(status) {
  const appearance = statusAppearance(status);
  if (appearance === 'off') return 'gray';
  if (appearance === 'warn') return 'red';
  return 'blue';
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
  if (petStatus !== 'idle' || !petRive) return;
  const delay = PET_IDLE_AMBIENT_MIN_MS + Math.random() * PET_IDLE_AMBIENT_JITTER_MS;
  petIdleAmbientTimer = setTimeout(() => {
    petIdleAmbientTimer = null;
    if (deps.isDisposed()) return;
    if (petStatus !== 'idle' || petMotion !== PET_IDLE_ANIM || !petRive) {
      petScheduleIdleAmbient();
      return;
    }
    const name = PET_IDLE_AMBIENT_ANIMS[
      Math.floor(Math.random() * PET_IDLE_AMBIENT_ANIMS.length)
    ];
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
    console.warn('[Kimi Status] 吉祥物动画切换失败', error);
  } finally {
    petSwitchingMotion = false;
  }
}

function petBaseMotion() {
  return PET_ANSWER_STATUSES.includes(petStatus) ? PET_LOADING_ANIM : PET_IDLE_ANIM;
}

function petPlayBase() {
  // 星星粒子还挂着：先播 nostars 让它们退场，再回到基底。
  // 覆盖 stars 自然结束与 stars 被打断两条路径（被打断时粒子停留中途帧）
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

export function petBeginTurn() {
  petTurnSessionId = deps.getSessionId();
  panel.petTurnActive = Boolean(deps.getSessionId());
  petTurnSince = Date.now();
}

export function petCancelTurn() {
  petTurnSessionId = '';
  panel.petTurnActive = false;
  petTurnSince = 0;
}

// 切会话复位包（panel-state.js）的宠物属主回调：除取消旧 turn 庆祝资格外，
// 同步丢弃图集播放器里播到一半的一次性插播，随后由目标会话 setAgentStatus 立即对齐新状态
function resetPetOnSessionSwitch() {
  petCancelTurn();
  panelPet?.resetForSessionSwitch?.();
}
registerSessionSwitchHooks({ petCancelTurn: resetPetOnSessionSwitch });

export function petCompleteTurn() {
  // 重放的历史事件里 turn.started 与 turn.ended 间隔只有几毫秒；
  // 真实一轮回答至少持续一秒以上，据此抑制重放触发的 Stars
  const shouldCelebrate =
    panel.petTurnActive &&
    petTurnSessionId === deps.getSessionId() &&
    Date.now() - petTurnSince > 1_000;
  petCancelTurn();
  if (shouldCelebrate) petPlayDoneEffect();
}

function petHandleClick() {
  const name = PET_CLICK_ANIMS[Math.floor(Math.random() * PET_CLICK_ANIMS.length)];
  petPlayMotion(name, { returnToBase: true });
}

export function petHandleToggle() {
  const name = PET_TOGGLE_ANIMS[Math.floor(Math.random() * PET_TOGGLE_ANIMS.length)];
  petPlayMotion(name, { returnToBase: true });
}

// 庆祝只由真实 turn 生命周期触发（>1s 守卫在 petCompleteTurn）；
// 图集形象播一遍 jumping 跳跃庆祝回基底，Rive 走 stars→nostars 链
function petPlayDoneEffect() {
  if (panelPet) {
    try {
      panelPet.playChain(['jumping']);
    } catch (error) {
      // 忽略
    }
    return;
  }
  if (!petRive || petMotion === PET_DONE_ANIM) return;
  petStarsVisible = true;
  petPlayMotion(PET_DONE_ANIM, { returnToBase: true });
}

// Mini 折叠时宠物画布高度归 0，Rive 对 0 尺寸画布持续渲染可能卡死页面：
// 宠物不在迷你区且处于 Mini 时暂停渲染，展开恢复
export function petSyncRendering() {
  if (!petRive) return;
  const petInMini = panel.widgetConfig.orderMini.includes('pet');
  const collapsed = Boolean(panel.els?.widget?.classList.contains('ksb-mini')) && !petInMini;
  try {
    if (collapsed) petRive.stopRendering();
    else petRive.startRendering();
  } catch (error) {
    // 忽略
  }
}

// 结构重建后调用：图集/Rive 二选一。开关开且有素材 → 图集；否则 Rive 蓝球回退
export function petStart() {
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
    // 忽略
  }
  petRive = null;
  petCanvasEl = null;
  petMotion = '';
  petStarsVisible = false;
  petSwitchingMotion = false;
  petReturnToBase = false;
  petClearIdleAmbient();
}

// Rive 蓝球：canvas 未变且实例存活时复用（避免配置回声造成 Rive 双重实例化）
function rivePetStart() {
  const api = globalThis.rive;
  if (!api?.Rive || !api?.RuntimeLoader) return;
  if (panel.els?.petCanvas) panel.els.petCanvas.hidden = false;
  if (petRive && panel.els?.petCanvas && panel.els.petCanvas === petCanvasEl) return;
  rivePetStop();
  if (!panel.els?.petCanvas) return;
  // wasm 强制走本地，禁用 CDN 回退（扩展不允许远程代码）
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
    onStop: (event) => {
      // stop()+play() 的主动切换不处理；只有 one-shot 自然结束才续播。
      if (petRive !== instance || petSwitchingMotion) return;
      const stopped = Array.isArray(event?.data) ? event.data : [];
      if (!stopped.includes(petMotion)) return;
      queueMicrotask(() => {
        if (petRive !== instance || petSwitchingMotion) return;
        if (petMotion === PET_LOADING_ANIM && PET_ANSWER_STATUSES.includes(petStatus)) {
          petPlayMotion(PET_LOADING_ANIM);
          return;
        }
        // nostars 自然播完才认定粒子已退场（中途被打断则保留标记，下次回基底时补播）
        if (petMotion === PET_DONE_OUTRO_ANIM) petStarsVisible = false;
        if (petReturnToBase) {
          petReturnToBase = false;
          petPlayBase();
        }
      });
    },
    onLoadError: (error) => console.warn('[Kimi Status] 吉祥物动画加载失败', error)
  });
  petRive = instance;
  petCanvasEl = panel.els.petCanvas;
  petApplyAppearance();
  petSyncRendering();
  petClockStart();
  bindPetClick();
}

// 图集形象：异步加载图集后挂进 .ksb-pet-clip（canvas 隐藏）。
// 挂载点未变且素材/缩放未变时复用，避免结构重建反复重载图集
// 当前配置下应有的显示模式与缩放（span 与 panelPetScale 在 await 期间都可能被改掉）
function panelPetDisplayParams() {
  const mode = panel.widgetConfig.modules.pet?.span === 2 ? 'full' : 'half';
  return { mode, scale: (PANEL_PET_DISPLAY_PX[mode] * panelPetScale) / CELL_W };
}

async function panelPetSpriteStart() {
  if (panelPetStarting || deps.isDisposed() || !panel.els?.petClip) return;
  const { mode, scale } = panelPetDisplayParams();
  if (
    panelPet &&
    panelPet.el.isConnected &&
    panel.els.petClip === panelPetClipEl &&
    panelPetAppliedAsset === panelPetAssetUrl &&
    panelPetAppliedScale === scale
  ) {
    return;
  }
  panelPetStarting = true;
  const assetUrl = panelPetAssetUrl;
  // await 期间素材/缩放漂移（storage 回声被 panelPetStarting 挡住）时，落地后补一次重启
  let restartNeeded = false;
  try {
    const instance = await createPanelPet({ imageUrl: assetUrl, scale });
    // 等待素材期间页面已销毁、开关被关掉、素材已更换或缩放已漂移：立即回收，避免僵尸宠物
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
    // 与 Rive canvas 同口径居中：允许动画越出容器（clip overflow:visible）
    instance.el.style.margin =
      `${(clipBox - displayH) / 2}px 0 0 ${(clipBox - displayW) / 2}px`;
    clip.appendChild(instance.el);
    panelPet = instance;
    panelPetClipEl = clip;
    panelPetAppliedAsset = assetUrl;
    panelPetAppliedScale = scale;
    if (panel.els.petCanvas) panel.els.petCanvas.hidden = true;
    try {
      panelPet.setStatus(petStatus);
    } catch (error) {
      // 忽略
    }
    petClockStart();
    bindPetClick();
  } catch (error) {
    console.warn('[Kimi Status] 面板宠物加载失败', error);
    const drifted = assetUrl !== panelPetAssetUrl || panelPetDisplayParams().scale !== scale;
    if (!deps.isDisposed() && panelPetEnabledFlag && !drifted && panel.els?.petClip?.isConnected) {
      panelPetSpriteStop();
      rivePetStart();
    } else if (drifted && !deps.isDisposed() && panelPetEnabledFlag && panelPetAssetUrl) {
      restartNeeded = true;
    }
  } finally {
    panelPetStarting = false;
    // 重启必须等 panelPetStarting 复位（在 finally 里），否则新一轮会被入口守卫挡住
    if (restartNeeded) petStart();
  }
}

function panelPetSpriteStop() {  if (!panelPet) return;
  try {
    panelPet.destroy();
  } catch (error) {
    // 忽略
  }
  panelPet = null;
  panelPetClipEl = null;
  panelPetAppliedAsset = '';
  panelPetAppliedScale = 0;
}

// 点击形象：图集皮卡丘动作纯按会话状态驱动，点击只走已配置跳转；Rive 吉祥物保留点击小动作。
// 统一绑在 .ksb-pet-clip 容器上（canvas 点击会冒泡到容器），同一容器只绑一次
let petClickBoundClip = null;
function bindPetClick() {
  const clip = panel.els?.petClip;
  if (!clip || petClickBoundClip === clip) return;
  clip.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!isUserGesture(event)) return;
    if (!panelPet) petHandleClick();
    // 跳转目标与标题行数据位共用同一份逻辑（utils.openDataLink）
    openDataLink(panel.widgetConfig.modules.pet?.ballLink);
  });
  petClickBoundClip = clip;
}

// 与状态灯同源：命名动画只负责动作，CSS 只负责蓝/灰/红外观。
// Stars 由同一会话的 turn 生命周期触发，不再从显示状态变化推断。
export function petUpdateStatus(display) {
  if (panel.els?.petStatusText) {
    // 缓存提醒接管时保留提醒文案；data-status 照常更新，颜色由提醒 class 覆盖
    if (!panel.cacheHint?.painted) panel.els.petStatusText.textContent = statusText(display);
    if (panel.els.petStatus) panel.els.petStatus.dataset.status = display;
  }
  // 图集形象：状态直接转发给内嵌播放器（忙→闲的 review 由 turn 生命周期驱动）
  try {
    panelPet?.setStatus(display);
  } catch (error) {
    // 宠物动作切换失败不影响面板
  }
  if (display === petStatus) {
    // 重复状态只刷新颜色，不能打断正在播放的 Stars / 点击动作；
    // loading 自然结束后的续播由唯一的 onStop 分支负责。
    petApplyAppearance();
    return;
  }
  const previous = petStatus;
  petStatus = display;
  // 计时不被工具调用打断：仅在「非回答状态 → 回答状态」或进入非回答状态时重置起点；
  // 思考↔回复↔调用↔子代理↔限流之间切换属于同一轮回答，连续计时
  if (PET_ANSWER_STATUSES.includes(display) && !PET_ANSWER_STATUSES.includes(previous)) {
    petStatusSince = Date.now();
  } else if (!PET_ANSWER_STATUSES.includes(display)) {
    petStatusSince = Date.now();
  }
  petClockTick();
  petSyncState();
}

// 页面销毁时清理宠物域持有的定时器与实例（content.js dispose 调用）
export function disposePet() {
  if (petClockTimer) clearInterval(petClockTimer);
  petClockTimer = null;
  rivePetStop();
  panelPetSpriteStop();
  petCancelTurn();
  wiPetDispose();
  roamPetStop();
}

/* ---------- 会话「工作中」指示器换装（kimi web 原生元素） ----------
 * kimi web 的 WorkingIndicator 组件结构：div.working-indicator > span.wi-mascot
 * （蓝球）+ span.wi-label（文案）。有图集宠物时把 .wi-mascot 里的蓝球换成当前
 * 宠物的 running 动画；页面改版找不到元素时静默不动；卸载/关闭时恢复原内容。 */
const WI_MASCOT_SELECTOR = '.working-indicator .wi-mascot';
const WI_SYNC_DEBOUNCE_MS = 200;
const WI_PET_WIDTH_PX = 40; // 页面 .wi-mascot 容器宽 40px
let wiObserver = null;
let wiSyncTimer = null;
let wiPet = null;
let wiPetHost = null;
let wiPetOriginal = null; // 被替换的原生吉祥物子节点
let wiPetStarting = false;

async function wiPetMount(host) {
  if (wiPet || wiPetStarting || deps.isDisposed()) return;
  if (!panelPetEnabledFlag || !panelPetAssetUrl) return;
  wiPetStarting = true;
  // 进入时捕获素材：等待图集期间宠物可能已被切换
  const assetUrl = panelPetAssetUrl;
  try {
    const instance = await createPanelPet({
      imageUrl: assetUrl,
      scale: WI_PET_WIDTH_PX / CELL_W
    });
    // 落地前再比对一次素材：等待期间被换掉则回收本次实例，
    // 新素材的换装由切换链路的 wiPetUnmount + 下一轮 sync 完成
    if (deps.isDisposed() || !panelPetEnabledFlag || assetUrl !== panelPetAssetUrl || !host.isConnected || wiPet) {
      instance.destroy();
      return;
    }
    wiPetOriginal = [...host.childNodes];
    host.replaceChildren();
    instance.el.classList.add('ksb-wi-pet');
    host.appendChild(instance.el);
    wiPet = instance;
    wiPetHost = host;
    try {
      // 指示器只在工作时出现：恒为 executing（映射到 running-right 原地奔跑）
      instance.setStatus('executing');
    } catch (error) {
      // 忽略
    }
  } catch (error) {
    // 图集加载失败：保持原生蓝球
  } finally {
    wiPetStarting = false;
  }
}

function wiPetUnmount() {
  if (!wiPet) return;
  try {
    wiPet.destroy();
  } catch (error) {
    // 忽略
  }
  // 宿主还在文档里（指示器仍在显示）时恢复原蓝球；宿主随指示器被页面移除则无需恢复
  if (wiPetHost?.isConnected && wiPetOriginal) {
    try {
      wiPetHost.replaceChildren(...wiPetOriginal);
    } catch (error) {
      // 忽略
    }
  }
  wiPet = null;
  wiPetHost = null;
  wiPetOriginal = null;
}

// 扫描：未挂载时找 mascot 挂载；已挂载但宿主被页面移除时卸载
function wiPetSync() {
  if (wiPet) {
    if (!wiPetHost || !wiPetHost.isConnected) wiPetUnmount();
    return;
  }
  if (wiPetStarting) return;
  const host = document.querySelector(WI_MASCOT_SELECTOR);
  if (host) wiPetMount(host);
}

// 观察会话区 DOM：指示器随工作状态出现/消失（防抖，页面大改动不逐条响应）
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

/* ---------- 面板宠物配置加载与存储联动 ---------- */

// 存储值（百分比 50–150）→ 缩放倍率（0.5–1.5），非法值回 1
function panelPetClampScale(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(150, Math.max(50, Math.round(n))) / 100 : 1;
}

export async function panelPetLoadConfig() {
  if (deps.isDisposed()) return;
  const seq = ++panelPetConfigSeq;
  try {
    const stored = await chrome.storage.local.get([
      PANEL_PET_STORAGE_KEY, PET_SCALE_STORAGE_KEY
    ]);
    if (seq === panelPetConfigSeq) {
      // 默认开：有素材即用宠物形象；无素材回退 Rive 蓝球
      panelPetEnabledFlag = stored[PANEL_PET_STORAGE_KEY] !== false;
      panelPetScale = panelPetClampScale(stored[PET_SCALE_STORAGE_KEY]);
    }
    const assetUrl = await panelPetFetchAsset();
    if (seq === panelPetConfigSeq) panelPetAssetUrl = assetUrl;
  } catch (error) {
    if (seq === panelPetConfigSeq && !deps.isDisposed()) {
      console.warn('[Kimi Status] 读取面板宠物配置失败', error);
      panelPetEnabledFlag = false;
    }
  }
  if (deps.isDisposed() || seq !== panelPetConfigSeq) return;
  petStart();
  wiPetObserve(); // 「工作中」指示器换装：独立于面板，素材可用即生效
}

// 取当前宠物的 data URL（未安装/未选择时为空串）：
// 扩展端经 background「pet.asset.active」消息中转；桌面面板经 deps 注入的
// 直读通道从同源 IndexedDB 素材库读取（panel-app/pets.js）
async function panelPetFetchAsset() {
  if (deps.isDisposed()) return '';
  try {
    if (deps.fetchActivePetAsset) {
      const dataUrl = await deps.fetchActivePetAsset();
      return typeof dataUrl === 'string' ? dataUrl : '';
    }
    const resp = await chrome.runtime.sendMessage({ type: 'pet.asset.active' });
    return resp?.ok && typeof resp.dataUrl === 'string' ? resp.dataUrl : '';
  } catch (error) {
    return '';
  }
}

/* ---------- 上游漫游宠物支持（默认关闭；仅桌面 pet 配置显式开启时启用） ---------- */
const PET_POS_STORAGE_KEY = 'kimi-statusbar.petPos';
const PET_LOOK_RADIUS = 200;
let roamPet = null;
let roamPetStarting = false;
let roamPetEnabledFlag = false;
let roamPetAssetUrl = '';
let roamPetPos = null;
let roamPetScale = 1;

export function roamPetSetStatus(display) {
  try {
    roamPet?.setStatus(display);
  } catch (error) {
    // 宠物动作切换失败不影响面板
  }
}

export async function roamPetStart() {
  if (roamPet || roamPetStarting || deps.isDisposed()) return;
  if (!roamPetEnabledFlag || !roamPetAssetUrl || !document.body) return;
  roamPetStarting = true;
  const assetUrl = roamPetAssetUrl;
  const startPos = roamPetPos;
  try {
    const instance = await createRoamPet({
      imageUrl: assetUrl,
      position: startPos,
      zIndex: 9998,
      scale: roamPetScale,
      look: { enabled: true, radius: PET_LOOK_RADIUS },
      onPositionChange: (pos) => {
        roamPetPos = pos;
        chrome.storage.local.set({ [PET_POS_STORAGE_KEY]: pos }).catch(() => {});
      }
    });
    // 等待素材期间页面已销毁、开关被关掉或素材已更换：立即回收，避免僵尸宠物
    if (deps.isDisposed() || !roamPetEnabledFlag || assetUrl !== roamPetAssetUrl) {
      instance.destroy();
      return;
    }
    roamPet = instance;
    roamPetSetStatus(getDisplayedAgentStatus() || 'idle');
  } catch (error) {
    console.warn('[Kimi Status] 桌面宠物加载失败', error);
  } finally {
    roamPetStarting = false;
  }
}

export function roamPetStop() {
  if (!roamPet) return;
  try {
    roamPet.destroy();
  } catch (error) {
    // 忽略
  }
  roamPet = null;
}

// 存储值（百分比 50–150）→ 缩放倍率（0.5–1.5），非法值回 1
function roamPetClampScale(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(150, Math.max(50, Math.round(n))) / 100 : 1;
}

export function roamPetApplyDesktopConfig(config) {
  if (deps.isDisposed()) return;
  const enabled = config?.enabled === true;
  const activeId = typeof config?.activeId === 'string' ? config.activeId : '';
  const scale = roamPetClampScale(config?.scale);
  const revision = typeof config?.revision === 'number' ? config.revision : 0;
  const assetExt = config?.assetExt === 'png' ? 'png' : 'webp';
  const assetUrl = enabled && activeId
    ? `/kcm/pet/active.${assetExt}?v=${encodeURIComponent(revision)}`
    : '';
  const rebuild = assetUrl !== roamPetAssetUrl || scale !== roamPetScale;
  roamPetEnabledFlag = enabled;
  roamPetAssetUrl = assetUrl;
  roamPetScale = scale;
  if (rebuild) roamPetStop();
  if (enabled && assetUrl) roamPetStart();
  else if (!enabled) roamPetStop();
}

// 面板宠物相关的 storage 变更（popup 写入实时生效）；由 content.js 的 storage 总线调用
export function handlePetStorageChanged(changes) {
  const touchesPanelPet = Boolean(changes[PANEL_PET_STORAGE_KEY] || changes[PET_ACTIVE_ID_STORAGE_KEY] || changes[PET_SCALE_STORAGE_KEY]);
  if (touchesPanelPet) panelPetConfigSeq += 1;
  // 头像开关（popup 写入）：缺省视为开，显式关闭回退蓝球
  if (changes[PANEL_PET_STORAGE_KEY]) {
    panelPetEnabledFlag = changes[PANEL_PET_STORAGE_KEY].newValue !== false;
    if (deps.isDisposed()) return;
    if (!panelPetEnabledFlag) wiPetUnmount();
    petStart();
    wiPetSync();
  }
  // 切换当前宠物（popup 素材库点「切换」/新装/删除后落到下一只）：重新取图重建
  if (changes[PET_ACTIVE_ID_STORAGE_KEY]) {
    const seq = panelPetConfigSeq;
    panelPetFetchAsset().then((assetUrl) => {
      if (seq !== panelPetConfigSeq || deps.isDisposed()) return;
      panelPetAssetUrl = assetUrl;
      wiPetUnmount(); // 指示器里的也换装，下一次 sync 用新素材重建
      petStart();
      wiPetSync();
    });
  }
  // 头像大小：重建生效
  if (changes[PET_SCALE_STORAGE_KEY]) {
    panelPetScale = panelPetClampScale(changes[PET_SCALE_STORAGE_KEY].newValue);
    if (!deps.isDisposed()) petStart();
  }
}
