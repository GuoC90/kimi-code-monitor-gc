import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const renderSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'render.js'), 'utf8');
const petSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'pet-panel.js'), 'utf8');
const widgetSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'widget-structure.js'), 'utf8');
const usageDailySource = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'usage-daily.js'), 'utf8');
const panelStateSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'panel-state.js'), 'utf8');
const metricsSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'metrics.js'), 'utf8');
const utilsSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'utils.js'), 'utf8');
const bridgeSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel-app', 'bridge.js'), 'utf8');
const walkthroughSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'walkthrough.js'), 'utf8');
const spriteSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'pet', 'panel-avatar-sprite.js'), 'utf8');
const cssSource = fs.readFileSync(path.join(__dirname, '..', 'content.css'), 'utf8');

test('content.css 花括号全文配平（剔除注释与字符串后无多余或缺失括号）', () => {
  const clean = cssSource
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, (m) => m.replace(/[^\n]/g, ' '));
  let depth = 0;
  for (const ch of clean) {
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    assert.ok(depth >= 0, '出现多余闭合括号 }');
  }
  assert.equal(depth, 0, '花括号未配平');
});

test('宠物显示余额时即使其他额度模块隐藏也继续刷新', () => {
  assert.match(panelStateSource, /modules\.pet\?\.show !== 'hidden' && modules\.pet\?\.stat === 'balance'/);
  assert.match(panelStateSource, /return quotaVisible \|\| balanceVisible \|\| petBalanceVisible;/);
});

test('宠物今日消耗未授权时明确提示（扩展提示连接 CLI，独立面板显示状态短词）', () => {
  assert.match(renderSource, /: t\('需连接 CLI'\);/);
  assert.match(renderSource, /STATUS_SHORT\[panel\.statusLevel\] \|\| STATUS_SHORT\.loading/);
});

test('宠物恢复 2.0.0 的命名动画架构，不再混用官网状态机', () => {
  assert.match(petSource, /const PET_IDLE_ANIM = 'paopao';/);
  assert.match(petSource, /const PET_LOADING_ANIM = 'loading';/);
  assert.match(petSource, /const PET_CLICK_ANIMS = \[/);
  assert.match(petSource, /autoplay: false/);
  assert.match(petSource, /petRive\.stop\(\);[\s\S]*?petRive\.play\(name\);/);
  assert.doesNotMatch(petSource, /PET_STATE_MACHINE|stateMachines:|stateMachineInputs\(/);
  assert.doesNotMatch(petSource, /petRive\.pause\(/);
});

test('Mini 缩放排除弹入动画，并扩充安全随机动作', () => {
  const togglePool = petSource.match(/const PET_TOGGLE_ANIMS = \[([\s\S]*?)\];/)?.[1] || '';
  const clickPool = petSource.match(/const PET_CLICK_ANIMS = \[([\s\S]*?)\];/)?.[1] || '';
  assert.doesNotMatch(togglePool, /'in'/);
  assert.doesNotMatch(clickPool, /'in'/);
  assert.match(widgetSource, /toggleMini\(\);[\s\S]{0,180}?petHandleToggle\(\);/);
  // angryface / angryeye 已划给缓存提醒，点击池保留 4 个安全动作
  assert.ok((togglePool.match(/'/g) || []).length >= 8);
  assert.doesNotMatch(togglePool, /angryface|angryeye/);
});

test('空闲时低频播放眨眼或侧看，完成后回到 paopao', () => {
  assert.match(petSource, /const PET_IDLE_AMBIENT_ANIMS = \['wink', 'look_right_stop'\];/);
  assert.match(petSource, /PET_IDLE_AMBIENT_MIN_MS = 8_000/);
  assert.match(petSource, /petMotion !== PET_IDLE_ANIM/);
  assert.match(petSource, /petPlayMotion\(name, \{ returnToBase: true \}\);/);
  assert.match(petSource, /if \(name === PET_IDLE_ANIM\) petScheduleIdleAmbient\(\);/);
});

test('工作状态只播放 loading，并在 one-shot 自然结束后续播', () => {
  assert.match(petSource, /return PET_ANSWER_STATUSES\.includes\(petStatus\) \? PET_LOADING_ANIM : PET_IDLE_ANIM;/);
  assert.match(petSource, /onStop: \(event\) => \{[\s\S]*?stopped\.includes\(petMotion\)[\s\S]*?petMotion === PET_LOADING_ANIM[\s\S]*?petPlayMotion\(PET_LOADING_ANIM\);/);
  assert.doesNotMatch(petSource, /dataset\.motion|ksb-pet-loading/);
  assert.doesNotMatch(cssSource, /ksb-pet-loading-ring|ksb-pet-loading/);
});

test('所有状态最短显示 1.5 秒，挂起期间取最新状态', () => {
  assert.match(renderSource, /const STATUS_MIN_DISPLAY_MS = 1_500;/);
  assert.match(renderSource, /pendingDisplayStatus = display;/);
  assert.match(renderSource, /if \(display === displayedAgentStatus\) \{/);
});

test('外部账户：未适配的供应商只进模块设置清单，不占常规列表', () => {
  // 三类分类来自共享层；渲染侧只认「已接入」的，未适配的留给 ≡ 设置里的清单
  assert.match(widgetSource, /panel\.externalUnsupported/);
  assert.match(renderSource, /panel\.externalUnsupported\.length/);
  // 数据时间：面板直连是 60 秒一轮，用户要能看出"这是刚抓的还是十分钟前的"
  assert.match(renderSource, /function externalAgeText\(at\)/);
  // 失败沿用上次成功数字：类型前缀位置换成数字年龄；从未成功过才显示「获取失败」
  assert.match(renderSource, /provider\.error && !age\) return t\('获取失败'\)/);
});

test('宠物灰红外观独立于 Rive 动作，恢复时默认回蓝色', () => {
  // 外观映射唯一：statusAppearance（metrics）是灯点与宠物球共用的那份
  assert.match(metricsSource, /function statusAppearance\(status\)[\s\S]*?'off'[\s\S]*?'warn'[\s\S]*?'sub'[\s\S]*?'idle'[\s\S]*?'work'/);
  // 宠物球把五档语义折进素材仅有的三套外观（灰/蓝/红）
  assert.match(petSource, /import \{ statusAppearance \} from '\.\.\/metrics\.js'/);
  assert.match(petSource, /const appearance = statusAppearance\(status\)/);
  assert.match(petSource, /appearance === 'off'\) return 'gray'/);
  assert.match(petSource, /appearance === 'warn'\) return 'red'/);
  assert.match(petSource, /panel\.els\.petCanvas\.dataset\.appearance = petAppearanceForStatus\(petStatus\)/);
  assert.match(cssSource, /\.ksb-pet-canvas\[data-appearance="gray"\]/);
  assert.match(cssSource, /\.ksb-pet-canvas\[data-appearance="red"\]/);
});

test('标题行 = 精简版宠物模块：数据口径与外观都共用同一份', () => {
  // 右侧口径：一份 STAT_DEFS，菜单选项从它派生（两个 ≡ 菜单永远一致）
  assert.match(renderSource, /export const STAT_DEFS = \{/);
  assert.match(renderSource, /export function statMenuOptions\(\)/);
  assert.match(widgetSource, /menuOpts\('stat', statMenuOptions\(\), header\.stat\)/);
  assert.match(widgetSource, /menuOpts\('stat', statMenuOptions\(\), mod\.stat\)/);
  // 渲染：标题行与宠物各调一次共享定义，没有第二套口径表
  assert.match(renderSource, /export function renderHeaderStat\(\)[\s\S]*?STAT_DEFS\[key\]/);
  assert.match(renderSource, /export function renderPetStats\(\)[\s\S]*?STAT_DEFS\[panel\.widgetConfig\.modules\.pet\?\.stat\]/);
  // 灯点类名来自共享映射（不是各自写死 ksb-<status>）
  assert.match(renderSource, /ksb-status-dot ksb-dot-\$\{statusAppearance\(display\)\}/);
  // 手动刷新小图标：内联 SVG、无边框、只在「加油包余额」口径出现；标题行贴数字
  // 左侧，宠物模块贴字段名右侧（与 10px 字段名同字号）
  assert.match(renderSource, /refreshable: true/);
  assert.match(renderSource, /label: '加油包余额',\n\s*display: '余额',/); // 菜单全名、面板简称
  assert.match(renderSource, /def\.refreshable \? `\$\{t\(def\.label\)\}（\$\{t\('手动刷新'\)\}）` : t\(def\.label\)/); // 菜单标「（手动刷新）」
  assert.match(widgetSource, /const REFRESH_ICON = '<svg class="ksb-stat-refresh-icon"/);
  assert.match(widgetSource, /class="ksb-stat-refresh" id="ksb-header-stat-refresh" title="\$\{t\('刷新余额'\)\}" hidden>\$\{REFRESH_ICON\}<\/button>\s*<span id="ksb-header-stat-text">/);
  assert.match(widgetSource, /<span class="ksb-quota-label" id="ksb-pet-label">\$\{t\('今日消耗'\)\}<\/span>\s*<button type="button" class="ksb-stat-refresh" id="ksb-pet-stat-refresh"/);
  // hidden 属性必须压过 display:inline-flex，否则图标在非余额口径也一直显形（踩过）
  assert.match(cssSource, /\.ksb-stat-refresh\[hidden\] \{\s*display: none;/);
  // 标题行药丸：右边距固定（auto 顶到行尾）、数额变长时向左生长、绝不越界
  assert.match(cssSource, /\.ksb-header-stat \{[\s\S]*?margin-left: auto;[\s\S]*?flex-shrink: 0;[\s\S]*?border-radius: var\(--radius-sm, 6px\);[\s\S]*?background: transparent;/);
  assert.match(cssSource, /\.ksb-header-stat\[data-link="1"\] \{\s*cursor: pointer;/);
  assert.match(cssSource, /\.ksb-header-stat\[data-link="1"\]:hover \{\s*background: var\(--sb-hover/);
  assert.doesNotMatch(cssSource, /\.ksb-header-stat\[data-link\]/);
  assert.doesNotMatch(cssSource, /\.side\.macos-desktop\.vibrancy #ksb-widget/);
  assert.match(cssSource, /#ksb-widget \{[\s\S]*?margin: 4px 12px;[\s\S]*?border: none;[\s\S]*?background: transparent;/);
  // 药丸里是「字段名 + 数额」：字段名是第一个让位的（面板 ≤220px 整体隐藏，行内再挤
  // 就它自己先被压没），数额一步不让；名称同时进悬停提示，隐藏后信息不丢
  assert.match(widgetSource, /id="ksb-header-stat-label"/);
  assert.match(renderSource, /headerStatLabel\.textContent = t\(def\.display \|\| def\.label\)/);
  assert.match(cssSource, /\.ksb-header-stat-label \{[\s\S]*?flex: 0 100 auto;[\s\S]*?overflow: hidden;/);
  assert.match(cssSource, /@container \(max-width: 220px\) \{\s*\.ksb-header-stat-label \{ display: none; \}/);
  assert.doesNotMatch(widgetSource, /showBalance/); // 老开关已被口径选择取代
  assert.doesNotMatch(cssSource, /\.ksb-balance/); // 老药丸类名并入 .ksb-header-stat
});

test('「点击数据跳转」：标题行与宠物小球共用一份选项与出口', () => {
  // 出口唯一：utils.openDataLink，两处都调它（不许各写一遍 if/else）
  assert.match(utilsSource, /export function openDataLink\(link\)[\s\S]*?console[\s\S]*?subscription[\s\S]*?deepseek/);
  assert.match(utilsSource, /https:\/\/platform\.deepseek\.com\/top_up/);
  assert.match(petSource, /openDataLink\(panel\.widgetConfig\.modules\.pet\?\.ballLink\)/);
  assert.match(widgetSource, /openDataLink\(resolveHeaderDataLink\(panel\.widgetConfig\.modules\.header\?\.stat, panel\.widgetConfig\.modules\.header\?\.dataLink\)\)/);
  // 选项表也共用一份（含「无跳转」，两边都能选）
  assert.match(renderSource, /export function dataLinkOptions\(\)[\s\S]*?'none'[\s\S]*?'console'[\s\S]*?'subscription'[\s\S]*?'deepseek'/);
  assert.match(widgetSource, /menuOpts\('dataLink', dataLinkOptions\(\), header\.dataLink\)/);
  assert.match(widgetSource, /menuOpts\('ballLink', dataLinkOptions\(\), mod\.ballLink/);
  // 菜单文案：不再是「余额点击跳转」
  assert.match(widgetSource, /t\('点击数据跳转'\)/);
  assert.doesNotMatch(widgetSource, /balanceLink/);
});

test('模块菜单宽度不累积：打开前先归零 left/top（shrink-to-fit 正反馈）', () => {
  assert.match(widgetSource, /menu\.style\.left = '0px';\s*menu\.style\.top = '0px';\s*menu\.innerHTML = moduleMenuHTML\(id\);/);
  assert.match(cssSource, /\.ksb-edit-menu \{[\s\S]*?max-width: 190px;/);
});

test('外部账户行的降级阶梯：前缀先没 → 名称尾省略 → 数字永不动', () => {
  // ① 面板过窄（≤160px）整体隐藏类型前缀
  assert.match(cssSource, /@container \(max-width: 160px\) \{\s*\.ksb-external-kind \{\s*display: none;/);
  // ① 行内挤压时数值区优先让位（shrink 100），区内前缀比数字先让（同样 100）
  assert.match(cssSource, /\.ksb-external-value \{[\s\S]*?flex: 0 100 auto;/);
  assert.match(cssSource, /\.ksb-external-kind \{[\s\S]*?flex: 0 100 auto;/);
  // ② 名称优先级最低：可收缩 + 尾部省略
  assert.match(cssSource, /\.ksb-external-name \{[\s\S]*?flex: 0 1 auto;[\s\S]*?text-overflow: ellipsis;/);
  // ③ 数字与单位不可动：shrink 0 + nowrap（没有省略号）
  assert.match(cssSource, /\.ksb-external-amount \{[\s\S]*?flex: 0 0 auto;[\s\S]*?white-space: nowrap;/);
  // 结构：前缀与数字各自成 span，否则 CSS 无法分层让位
  assert.match(renderSource, /<span class="ksb-external-kind">[\s\S]*?<span class="ksb-external-amount">/);
  assert.doesNotMatch(cssSource, /\.ksb-external-name \{[^}]*flex-shrink: 0;/); // 旧：名字永不收缩
  assert.doesNotMatch(cssSource, /\.ksb-external-value \{[^}]*text-overflow: ellipsis;/); // 数字不省略
});

test('两个数据位共用一个刷新入口：数据到达时标题行不许漏刷', () => {
  // 曾经只调 renderPetStats，标题行停在首帧的「统计中」直到进编辑模式才碰巧重建
  assert.match(renderSource, /export function renderStatSlots\(\) \{\s*renderHeaderStat\(\);\s*renderPetStats\(\);/);
  assert.match(bridgeSource, /renderStatSlots\(\);/); // 长期统计到达 → 两个数据位一起刷
  assert.match(usageDailySource, /renderStatSlots\(\);/); // 扩展侧同样
  // 数据到达路径上不许再有只刷宠物一个的调用点
  assert.doesNotMatch(bridgeSource, /(?<!Stat)renderPetStats\(\)/);
  assert.doesNotMatch(usageDailySource, /(?<!Stat)renderPetStats\(\)/);
});

test('侧栏改造开启时隐藏新建对话/搜索右端的快捷键提示（与收起按钮重叠）', () => {
  assert.match(cssSource, /html\.ksb-sidebar-tidy aside\.side \.sidebar-actions \.ui-kbd \{\s*display: none/);
});

test('面板宠物：图集/Rive 双形象分叉，上游漫游宠物默认关闭', () => {
  // 分叉入口：开关 + 素材决定形象，图集挂进 .ksb-pet-clip，canvas 隐藏
  assert.match(petSource, /panelPetEnabledFlag && Boolean\(panelPetAssetUrl\)/);
  assert.match(petSource, /createPanelPet\(\{ imageUrl: assetUrl, scale \}\)/);
  assert.match(petSource, /clip\.appendChild\(instance\.el\)/);
  assert.match(widgetSource, /id="ksb-pet-clip"/);
  // 浮动宠物（漫游/拖拽/位置持久化）代码与样式全部移除
  assert.match(petSource, /let roamPetEnabledFlag = false/, '上游漫游宠物默认关闭，不与头像宠物同开');
  assert.doesNotMatch(cssSource, /codex-roam-pet/);
  // 内嵌播放器：无 fixed 定位/拖拽/环视，动作纯按会话状态驱动
  assert.match(spriteSource, /async function createPanelPet/);
  assert.doesNotMatch(spriteSource, /position:fixed|onPointerDown|lookEnabled|autoReview/);
  // 会话状态自动映射：思考→running（站立发电光）、执行→running-right 原地奔跑、回复→review、子代理→waving、限流→failed 彩色循环；离线/未授权 failed 后灰显定格
  assert.match(spriteSource, /thinking: 'running'/);
  assert.match(spriteSource, /executing: 'running-right'/);
  assert.match(spriteSource, /replying: 'review'/);
  assert.match(spriteSource, /subagent: 'waving'/);
  assert.match(spriteSource, /ratelimit: 'failed'/);
  assert.match(spriteSource, /function resetForSessionSwitch/);
  assert.match(spriteSource, /ksb-panel-pet-dim/);
  // 一轮完成图集播一次 jumping；图集点击不再手动插播（仅 Rive 保留点击池）
  assert.match(petSource, /playChain\(\['jumping'\]\)/);
  assert.doesNotMatch(petSource, /playChain\(\['review'\]\)/);
  assert.match(petSource, /if \(!panelPet\) petHandleClick\(\);/);
  // 状态经 petUpdateStatus 唯一入口转发给播放器
  assert.match(petSource, /panelPet\?\.setStatus\(display\)/);
  assert.match(renderSource, /hooks\.roamPetSetStatus\?\.\(display\)/);
});

test('「工作中」指示器换装：kimi web 原生 .wi-mascot 换成图集宠物，可恢复原状', () => {
  // 选择器锁定 kimi web 的 WorkingIndicator 组件结构（data-v 作用域不依赖）
  assert.match(petSource, /WI_MASCOT_SELECTOR = '\.working-indicator \.wi-mascot'/);
  assert.match(petSource, /new MutationObserver/);
  // 挂载前暂存原生蓝球子节点，卸载时恢复
  assert.match(petSource, /wiPetOriginal = \[\.\.\.host\.childNodes\]/);
  assert.match(petSource, /wiPetHost\.replaceChildren\(\.\.\.wiPetOriginal\)/);
  // 开关关闭 / 素材切换时指示器里的宠物同步卸载重建
  assert.match(petSource, /wiPetUnmount\(\)/);
  assert.match(cssSource, /\.ksb-wi-pet/);
});

test('RC 设备选择器（.rc-dev）收缩到收起按钮同一行，右侧让出按钮位（issue #8）', () => {
  assert.match(cssSource, /html\.ksb-sidebar-tidy aside\.side \.rc-dev \{[\s\S]*?height: 26px;[\s\S]*?margin: 12px 46px 0 0;/);
  assert.match(cssSource, /html\.ksb-sidebar-tidy aside\.side \.rc-dev-trigger \{[\s\S]*?height: 26px;/);
});

test('独立面板（桌面客户端注入）的宠物 ≡ 菜单不显示「侧栏改造」死开关', () => {
  // standaloneMode 下 applySidebarTidy 强制不生效，菜单同步隐藏该项；网页端保留
  assert.match(widgetSource, /const tidyRow = id === 'pet' && !panel\.standaloneMode/);
  assert.match(widgetSource, /menuOpts\('sidebarTidy', \[\[true, t\('开启'\)\], \[false, t\('关闭'\)\]\]/);
  assert.match(widgetSource, /\$\{statRow\}\s*\$\{tidyRow\}/, 'Pet ≡ 菜单不再挂缓存提醒行，statRow 后直接 tidyRow');
  assert.doesNotMatch(widgetSource, /cacheHintRow|kind === 'cacheHint'/);
});

test('sparkRectCache 已删：缓存从不命中，renderSpark 每次直接量测', () => {
  assert.doesNotMatch(renderSource, /sparkRectCache/);
  assert.match(renderSource, /function renderSpark\(svg, values, fmt, marks\) \{[\s\S]*?const rect = svg\.getBoundingClientRect\(\);/);
});

test('重置倒计时星期几走 i18n：RESET_WEEKDAYS 存原始键，渲染时现查', () => {
  assert.match(renderSource, /const RESET_WEEKDAYS = \['周日', '周一', '周二', '周三', '周四', '周五', '周六'\];/);
  assert.match(renderSource, /t\(RESET_WEEKDAYS\[date\.getDay\(\)\]\)/);
});

test('模块拖拽开始时复位 suppressExitClick，退出编辑在 dispose 途中跳过重建', () => {
  assert.match(widgetSource, /function beginModuleDrag\(event, moduleEl\) \{[\s\S]*?suppressExitClick = false;[\s\S]*?dragState = \{/);
  assert.match(widgetSource, /if \(!deps\.isDisposed\(\)\) renderWidgetStructure\(\);/);
});

test('walkthrough 跳过/下一步/完成按钮文案走 i18n', () => {
  assert.match(walkthroughSource, /import \{ t \} from '\.\.\/i18n\.js';/);
  assert.match(walkthroughSource, /t\('跳过'\)/);
  assert.match(walkthroughSource, /t\('完成'\) : t\('下一步'\)/);
});

test('CLI 缓存读取失败的 catch 分支同样重绘子代理总览（与成功路径一致）', () => {
  assert.match(usageDailySource, /catch \(error\) \{\s*panel\.cliUsageConnected = false;\s*panel\.secondaryModelName = '';\s*renderChart\(\);\s*renderAgents\(\);\s*renderStatSlots\(\);/);
});

test('图集形象激活时 Rive canvas 的 hidden 不被 display:block 盖掉；CSS 死规则清理', () => {
  assert.match(cssSource, /\.ksb-pet-canvas\[hidden\] \{\s*display: none;\s*\}/);
  assert.doesNotMatch(cssSource, /ksb-auth-hint/);
  assert.equal(cssSource.match(/\.ksb-agent-badge\.sub\.on \{/g)?.length, 1);
});
