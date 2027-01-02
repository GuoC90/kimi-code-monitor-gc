/**
 * 用量与模型看板样式：Kimi 原生字体与 --text-* 字号变量（随用户字号设置缩放）。
 * 吸收分享卡片排版语言（四统计卡+迷你折线、峰值标注+大总量、左方块热力+右范围汇总），
 * 卡片与文字全部映射宿主主题变量，无大面积渐变、无深蓝 Hero、无白底硬编码卡。
 */

export const PAGE_STYLES = `
.kcm-uc-root,
.kcm-uc-modal-backdrop {
  --uc-bg: var(--color-bg, #141415);
  --uc-surface: var(--color-surface, #1f1f1f);
  --uc-elevated: var(--color-surface-raised, #292929);
  --uc-text: var(--color-text, rgba(255, 255, 255, 0.92));
  --uc-muted: var(--color-text-muted, rgba(255, 255, 255, 0.6));
  --uc-line: light-dark(rgba(0,0,0,0.1), rgba(255,255,255,0.11));
  --uc-accent: var(--color-accent, #1a88ff);
  --uc-accent-soft: var(--color-accent-soft, rgba(26, 136, 255, 0.12));
  --uc-link: var(--color-link, #47a0ff);
  --uc-warn: var(--color-warning, #d29922);
  --uc-warn-soft: var(--color-warning-soft, rgba(210, 153, 34, 0.15));
  --uc-danger: var(--color-danger, #dc2626);
  --uc-danger-soft: var(--color-danger-soft, rgba(220, 38, 38, 0.14));
  --uc-ok: var(--color-success, #3fb68b);
}
.kcm-uc-root {
  height: 100%;
  overflow-y: auto;
  background: var(--uc-bg);
  color: var(--uc-text);
  font-family: var(--font-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif);
  font-size: var(--text-sm, 13px);
  line-height: var(--leading-normal, 1.5);
  box-sizing: border-box;
  color-scheme: light dark;
}
.kcm-uc-root * { box-sizing: border-box; }
.kcm-uc-inner {
  max-width: 1360px;
  margin: 0 auto;
  padding: 20px 28px 56px;
}
.kcm-uc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 18px;
  padding-bottom: 14px;
  border-bottom: 0.5px solid var(--uc-line);
}
.kcm-uc-header-left { display: flex; align-items: center; min-width: 0; flex: 1 1 auto; }
.kcm-uc-title { margin: 0; font-size: var(--text-lg, 18px); font-weight: 600; letter-spacing: -0.01em; line-height: var(--leading-tight, 1.25); color: var(--uc-text); }
.kcm-uc-subtitle { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-top: 4px; }
.kcm-uc-header-right { display: flex; align-items: center; gap: 8px; flex: 0 1 auto; min-width: 0; max-width: 100%; flex-wrap: wrap; }
.kcm-uc-header, .kcm-uc-header-right, .kcm-uc-header-right * { -webkit-app-region: no-drag; }
.kcm-uc-btn .kcm-uc-icon-refresh { display: block; margin: 0; }
.kcm-uc-btn-plain .kcm-uc-icon-refresh { display: block; margin: 0; }

.kcm-uc-control-bar {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
  padding: 10px 0;
  margin: 0 0 6px;
  background: var(--uc-bg);
  border-bottom: 0.5px solid var(--uc-line);
  -webkit-app-region: no-drag;
}
.kcm-uc-control-bar * { -webkit-app-region: no-drag; }
.kcm-uc-control-bar .kcm-uc-range-title { font-size: var(--text-base, 14px); margin-right: 4px; }
.kcm-uc-control-bar .kcm-uc-trend-total { font-size: var(--text-xs, 12px); font-weight: 500; color: var(--uc-muted); }
.kcm-uc-control-right { margin-left: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.kcm-uc-layout-editbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin: 8px 0 12px;
  padding: 8px 12px;
  border: 0.5px dashed var(--uc-accent);
  border-radius: var(--radius-md, 8px);
  background: var(--uc-accent-soft);
  color: var(--uc-text);
  font-size: var(--text-xs, 12px);
}
.kcm-uc-layout-editbar[hidden] { display: none; }
.kcm-uc-hidden-tray {
  margin: 0 0 14px;
  padding: 10px 12px;
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-md, 8px);
  background: var(--uc-surface);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.kcm-uc-hidden-tray[hidden] { display: none; }
.kcm-uc-hidden-title { font-size: var(--text-xs, 12px); font-weight: 600; color: var(--uc-text); }
.kcm-uc-hidden-empty { font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-hidden-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 6px 2px 10px;
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-full, 999px);
  font-size: var(--text-xs, 12px);
}

.kcm-uc-modules {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 16px;
  align-items: stretch;
}
.kcm-uc-module {
  position: relative;
  grid-column: span var(--kcm-span, 12);
  min-width: 0;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-lg, 12px);
  scroll-margin-top: 60px;
}
.kcm-uc-module[hidden], .kcm-uc-module-parking[hidden] { display: none; }
.kcm-uc-module-parking { display: none; }
.kcm-uc-module-content {
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;
}
.kcm-uc-module-badge {
  position: absolute;
  top: -10px;
  right: -10px;
  z-index: 6;
  display: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-sm, 6px);
  background: var(--uc-elevated);
  color: var(--uc-text);
  font: inherit;
  font-size: var(--text-base, 14px);
  line-height: 1;
  cursor: grab;
}
.kcm-uc-root.is-layout-editing .kcm-uc-module-badge { display: inline-flex; }
.kcm-uc-root.is-layout-editing .kcm-uc-module {
  outline: 1px dashed var(--uc-accent);
  outline-offset: 3px;
  user-select: none;
  -webkit-user-select: none;
}
.kcm-uc-module.is-dragging {
  z-index: 20;
  opacity: 0.85;
  cursor: grabbing;
}
.kcm-uc-module-menu {
  position: absolute;
  top: 40px;
  right: 8px;
  z-index: 50;
  min-width: 180px;
  padding: 6px;
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-md, 8px);
  background: var(--uc-elevated);
  color: var(--uc-text);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.24);
}
.kcm-uc-module-menu[hidden] { display: none; }
.kcm-uc-module-menu-title { padding: 4px 8px; font-size: var(--text-xs, 12px); font-weight: 600; }
.kcm-uc-module-menu-label { padding: 4px 8px 2px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-module-menu-item {
  appearance: none;
  display: flex;
  width: 100%;
  border: none;
  background: transparent;
  color: var(--uc-text);
  font: inherit;
  font-size: var(--text-xs, 12px);
  text-align: left;
  padding: 6px 8px;
  border-radius: var(--radius-xs, 4px);
  cursor: pointer;
}
.kcm-uc-module-menu-item:hover { background: var(--uc-accent-soft); }
.kcm-uc-module-menu-item[aria-pressed="true"] { background: var(--uc-accent-soft); color: var(--uc-accent); font-weight: 600; }
.kcm-uc-module-menu-sep { height: 0.5px; margin: 4px 0; background: var(--uc-line); }

.kcm-uc-status { font-size: var(--text-xs, 12px); color: var(--uc-muted); min-height: 22px; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.kcm-uc-status[data-state="partial"] { color: var(--uc-warn); border-left: 3px solid var(--uc-warn); padding-left: 8px; margin: 4px 0; }
.kcm-uc-status:empty { display: none; }

.kcm-uc-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: transparent;
  color: var(--uc-text);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-sm, 6px);
  padding: 4px 11px;
  min-height: 28px;
  font: inherit;
  font-size: var(--text-sm, 13px);
  cursor: pointer;
  line-height: var(--leading-caption, 1.4);
  white-space: nowrap;
}
.kcm-uc-btn:hover { background: var(--uc-elevated); }
.kcm-uc-btn.is-active, .kcm-uc-btn.is-open { color: var(--uc-accent); border-color: var(--uc-accent); }
.kcm-uc-btn:focus-visible, .kcm-uc-btn-plain:focus-visible, .kcm-uc-seg-btn:focus-visible { outline: 2px solid var(--uc-accent); outline-offset: 2px; }
.kcm-uc-btn-plain {
  appearance: none;
  background: transparent;
  border: none;
  color: var(--uc-muted);
  padding: 3px 6px;
  min-height: 24px;
  font: inherit;
  font-size: var(--text-xs, 12px);
  cursor: pointer;
  border-radius: var(--radius-xs, 4px);
  white-space: nowrap;
}
.kcm-uc-btn-plain:hover { color: var(--uc-text); background: var(--uc-accent-soft); }
.kcm-uc-btn-plain.is-active { color: var(--uc-accent); }
.kcm-uc-seg { display: inline-flex; align-items: center; border: 0.5px solid var(--uc-line); border-radius: var(--radius-sm, 6px); padding: 2px; gap: 2px; }
.kcm-uc-seg .kcm-uc-seg-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--uc-muted);
  padding: 3px 10px;
  min-height: 24px;
  border-radius: var(--radius-xs, 4px);
  font: inherit;
  font-size: var(--text-xs, 12px);
  cursor: pointer;
  line-height: var(--leading-caption, 1.4);
}
.kcm-uc-seg .kcm-uc-seg-btn[aria-pressed="true"] { background: var(--uc-accent-soft); color: var(--uc-accent); font-weight: 500; }

.kcm-uc-date-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 0;
  color: var(--uc-muted);
  font-size: var(--text-xs, 12px);
}
.kcm-uc-date-bar[hidden] { display: none; }
.kcm-uc-date-bar input[type="date"] {
  background: var(--uc-surface);
  color: var(--uc-text);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-xs, 4px);
  padding: 4px 8px;
  font: inherit;
  font-size: var(--text-xs, 12px);
}

.kcm-uc-sec { margin-top: 24px; }
.kcm-uc-sec-head, .kcm-uc-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.kcm-uc-sec-head-left, .kcm-uc-panel-head-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.kcm-uc-h2 { margin: 0; font-size: var(--text-base, 14px); font-weight: 600; line-height: var(--leading-caption, 1.4); color: var(--uc-text); }
.kcm-uc-hint { font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-panel-card {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 16px 20px;
}
.kcm-uc-source-tag {
  display: inline-flex;
  align-items: center;
  font-size: var(--text-xs, 12px);
  color: var(--uc-muted);
  background: var(--uc-elevated);
  border-radius: var(--radius-full, 999px);
  padding: 1px 8px;
  line-height: var(--leading-caption, 1.4);
}
.kcm-uc-muted { color: var(--uc-muted); font-size: var(--text-sm, 13px); margin: 6px 0; }

/* 第一区：订阅额度多账号并排 */
.kcm-uc-quota {
  background: transparent;
}
.kcm-uc-quota-head-card {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 14px 18px 8px;
}
.kcm-uc-channel-card {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 16px 18px;
  min-width: 0;
  height: 100%;
}
.kcm-uc-channel-card.is-active { border-color: var(--uc-accent); }
.kcm-uc-channel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.kcm-uc-channel-title { font-size: var(--text-base, 14px); font-weight: 600; color: var(--uc-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kcm-uc-channel-badge-row { display: flex; align-items: center; gap: 6px; flex: none; }
.kcm-uc-current-pill {
  font-size: var(--text-xs, 12px);
  color: var(--uc-accent);
  background: var(--uc-accent-soft);
  padding: 1px 8px;
  border-radius: var(--radius-full, 999px);
}
.kcm-uc-stale-note { font-size: var(--text-xs, 12px); color: var(--uc-warn); }
.kcm-uc-pace-window { margin-top: 12px; }
.kcm-uc-pace-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.kcm-uc-pace-label-group { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
.kcm-uc-pace-label { font-size: var(--text-xs, 12px); color: var(--uc-muted); font-weight: 500; }
.kcm-uc-pace-right { display: flex; align-items: baseline; gap: 4px; flex: none; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-pace-value { font-size: var(--text-lg, 18px); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--uc-text); }
.kcm-uc-pace-tag { font-size: var(--text-xs, 12px); padding: 1px 8px; border-radius: var(--radius-full, 999px); }
.kcm-uc-pace-tag[data-tone="ok"] { color: var(--uc-ok); background: var(--uc-accent-soft); }
.kcm-uc-pace-tag[data-tone="warn"] { color: var(--uc-warn); background: var(--uc-warn-soft); }
.kcm-uc-pace-tag[data-tone="danger"] { color: var(--uc-danger); background: var(--uc-danger-soft); }
.kcm-uc-pace-bar {
  position: relative;
  height: 7px;
  border-radius: var(--radius-full, 999px);
  background: var(--uc-elevated);
  margin-top: 8px;
  overflow: visible;
}
.kcm-uc-pace-fill {
  position: absolute;
  left: 0; top: 0; bottom: 0;
  display: block;
  border-radius: var(--radius-full, 999px);
  background: var(--uc-accent);
}
.kcm-uc-pace-fill[data-tone="ok"] { background: var(--uc-accent); }
.kcm-uc-pace-fill[data-tone="warn"] { background: var(--uc-warn); }
.kcm-uc-pace-fill[data-tone="danger"] { background: var(--uc-danger); }
.kcm-uc-pace-marker {
  position: absolute;
  top: -3px; bottom: -3px;
  width: 2px;
  margin-left: -1px;
  background: var(--uc-text);
  opacity: 0.75;
  border-radius: 1px;
}
.kcm-uc-pace-meta {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
  font-size: var(--text-xs, 12px);
  color: var(--uc-muted);
  font-variant-numeric: tabular-nums;
}
.kcm-uc-pace-desc { margin-top: 6px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-channel-spark { margin-top: 10px; padding-top: 8px; border-top: 0.5px solid var(--uc-line); display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-channel-spark svg { width: 120px; height: 26px; flex: none; }
.kcm-uc-pace-foot { margin-top: 8px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }

.kcm-uc-today-card {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  height: 100%;
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 14px 18px;
  min-width: 0;
}
.kcm-uc-module-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.kcm-uc-today-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  flex: 1 1 auto;
  background: transparent;
  border: none;
  border-radius: 0;
  padding: 4px 0 0;
}
.kcm-uc-today-cell {
  padding: 2px 18px;
  border-left: 0.5px solid var(--uc-line);
  min-width: 0;
}
.kcm-uc-today-cell:first-child { border-left: none; }
.kcm-uc-today-label { font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-today-val { font-size: var(--text-lg, 18px); font-weight: 600; margin-top: 4px; font-variant-numeric: tabular-nums; color: var(--uc-text); }
.kcm-uc-today-sub { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-top: 3px; font-variant-numeric: tabular-nums; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

/* 第三区：区间四张分享卡片式统计卡（标签+大数字 / 同级双数字 + 迷你折线 + 起止日期） */
.kcm-uc-stat-card {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 14px 16px 12px;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
}
.kcm-uc-stat-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 20px; }
.kcm-uc-stat-label { font-size: var(--text-xs, 12px); color: var(--uc-muted); font-weight: 500; }
.kcm-uc-stat-delta { font-size: var(--text-xs, 12px); color: var(--uc-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.kcm-uc-stat-val { font-size: var(--text-lg, 18px); font-weight: 600; color: var(--uc-text); font-variant-numeric: tabular-nums; line-height: var(--leading-tight, 1.3); }
.kcm-uc-dual-vals { display: flex; align-items: baseline; gap: 14px; flex-wrap: wrap; margin-top: 6px; }
.kcm-uc-dual-item { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.kcm-uc-dual-item.is-primary .kcm-uc-dual-tag { color: var(--uc-accent); font-weight: 600; }
.kcm-uc-dual-tag { font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-dual-num { font-size: var(--text-lg, 18px); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--uc-text); }
.kcm-uc-stat-single { margin-top: 8px; }
.kcm-uc-stat-sub { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-top: 5px; font-variant-numeric: tabular-nums; line-height: var(--leading-caption, 1.4); }
.kcm-uc-stat-spark { margin-top: auto; padding-top: 10px; }
.kcm-uc-sparkline { width: 100%; height: 56px; margin-top: 0; display: block; }
.kcm-uc-spark-dates { display: flex; justify-content: space-between; font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-top: 2px; font-variant-numeric: tabular-nums; }

.kcm-uc-buckets {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 14px 16px;
  margin-top: 0;
  height: 100%;
}
.kcm-uc-four-bar { display: flex; height: 10px; border-radius: var(--radius-full, 999px); overflow: hidden; background: var(--uc-elevated); gap: 2px; }
.kcm-uc-four-bar > span { display: block; height: 100%; }
.kcm-uc-bucket-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 20px; margin-top: 10px; font-size: var(--text-xs, 12px); color: var(--uc-text); font-variant-numeric: tabular-nums; }
.kcm-uc-bucket-legend-item { display: inline-flex; align-items: center; gap: 6px; }
.kcm-uc-bucket-key { display: inline-block; width: 9px; height: 9px; border-radius: 2px; flex: none; }
.kcm-uc-bucket-side { margin-left: auto; color: var(--uc-muted); }

.kcm-uc-scope-breakdown {
  margin-top: 0;
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 12px 16px;
  height: 100%;
}
.kcm-uc-scope-breakdown[hidden] { display: none; }
.kcm-uc-scope-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.kcm-uc-scope-title { font-size: var(--text-xs, 12px); color: var(--uc-text); font-weight: 500; }
.kcm-uc-scope-bar { display: flex; height: 6px; border-radius: var(--radius-full, 999px); overflow: hidden; background: var(--uc-elevated); margin-top: 8px; }
.kcm-uc-scope-bar > span { display: block; height: 100%; }
.kcm-uc-scope-legend { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-top: 6px; font-size: var(--text-xs, 12px); color: var(--uc-muted); font-variant-numeric: tabular-nums; }

/* 第四区：趋势三图 + 方块热力图与范围汇总 */
.kcm-uc-trend-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.kcm-uc-trend-controls { display: flex; align-items: center; gap: 14px; }
.kcm-uc-trend-total { font-size: var(--text-lg, 18px); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--uc-text); }
.kcm-uc-trend-card {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 14px 16px;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
}
.kcm-uc-trend-card-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.kcm-uc-trend-card-title { font-size: var(--text-sm, 13px); font-weight: 600; color: var(--uc-text); }
.kcm-uc-trend-card-sub { font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-trend-card svg { width: 100%; height: auto; display: block; overflow: visible; }
.kcm-uc-grid-line { stroke: var(--uc-line); stroke-width: 1; }
.kcm-uc-axis-text { fill: var(--uc-muted); font-size: var(--text-xs, 12px); font-variant-numeric: tabular-nums; }
.kcm-uc-peak-label { fill: var(--uc-text); font-size: var(--text-xs, 12px); font-weight: 500; font-variant-numeric: tabular-nums; }
.kcm-uc-bar { cursor: pointer; outline: none; }
.kcm-uc-bar.is-today { opacity: 0.78; }
.kcm-uc-bar:focus-visible rect { stroke: var(--uc-accent); stroke-width: 1.5; }
.kcm-uc-trend-card-foot { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-top: 8px; }
.kcm-uc-chart-legend { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 8px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-chart-legend span { display: inline-flex; align-items: center; gap: 4px; }
.kcm-uc-stack-mode .kcm-uc-seg-btn { padding: 2px 7px; }

.kcm-uc-heatmap-card, .kcm-uc-range-summary-card {
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 16px 18px;
  min-width: 0;
  height: 100%;
}
.kcm-uc-range-summary-card { display: flex; flex-direction: column; }
.kcm-uc-heat-body { display: grid; grid-template-columns: max-content minmax(0, calc(var(--heat-cols, 20) * 22px + (var(--heat-cols, 20) - 1) * 3px)); justify-content: center; column-gap: 8px; row-gap: 4px; align-items: stretch; margin-top: 10px; }
.kcm-uc-heat-months { grid-column: 2; grid-row: 1; display: grid; grid-template-columns: repeat(var(--heat-cols, 20), minmax(0, 1fr)); column-gap: 3px; height: 16px; font-size: var(--text-xs, 12px); line-height: 16px; color: var(--uc-muted); white-space: nowrap; }
.kcm-uc-heat-months span { grid-row: 1; }
.kcm-uc-heat-weekdays { display: grid; grid-template-rows: repeat(7, 1fr); gap: 3px; font-size: var(--text-xs, 12px); color: var(--uc-muted); grid-column: 1; grid-row: 2; align-self: stretch; height: 100%; padding-top: 0; }
.kcm-uc-heat-weekdays span { display: flex; align-items: center; height: 100%; min-height: 11px; }
.kcm-uc-heat-grid {
  display: grid;
  grid-column: 2;
  grid-row: 2;
  grid-auto-flow: column;
  grid-template-rows: repeat(7, 1fr);
  grid-auto-columns: minmax(0, 1fr);
  gap: 3px;
  min-width: 0;
  outline: none;
}
.kcm-uc-heat-grid:focus-visible { outline: 2px solid var(--uc-accent); outline-offset: 3px; border-radius: 4px; }
.kcm-uc-heat-cell {
  display: block;
  width: 100%;
  aspect-ratio: 1 / 1;
  min-height: 8px;
  border-radius: 3px;
  background: var(--uc-elevated);
}
.kcm-uc-heat-cell[data-level="0"] { background: var(--uc-elevated); }
.kcm-uc-heat-cell[data-level="1"] { background: var(--uc-accent); opacity: 0.25; }
.kcm-uc-heat-cell[data-level="2"] { background: var(--uc-accent); opacity: 0.45; }
.kcm-uc-heat-cell[data-level="3"] { background: var(--uc-accent); opacity: 0.65; }
.kcm-uc-heat-cell[data-level="4"] { background: var(--uc-accent); opacity: 1; }
.kcm-uc-heat-cell.is-focus { outline: 2px solid var(--uc-text); outline-offset: 1px; }
.kcm-uc-heat-blank { background: transparent !important; opacity: 1 !important; }
.kcm-uc-heat-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-top: 10px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-heat-scale { display: inline-flex; align-items: center; gap: 4px; }
.kcm-uc-heat-scale i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; }
.kcm-uc-heat-scale i[data-level="0"] { background: var(--uc-elevated); }
.kcm-uc-heat-scale i[data-level="1"] { background: var(--uc-accent); opacity: 0.25; }
.kcm-uc-heat-scale i[data-level="2"] { background: var(--uc-accent); opacity: 0.45; }
.kcm-uc-heat-scale i[data-level="3"] { background: var(--uc-accent); opacity: 0.65; }
.kcm-uc-heat-scale i[data-level="4"] { background: var(--uc-accent); }

.kcm-uc-summary-list { margin-top: 6px; flex: 1 1 auto; display: flex; flex-direction: column; }
.kcm-uc-summary-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex: 1 1 0;
  padding: 9px 0;
  border-top: 0.5px solid var(--uc-line);
}
.kcm-uc-summary-row:first-child { border-top: none; }
.kcm-uc-summary-label { font-size: var(--text-sm, 13px); color: var(--uc-muted); }
.kcm-uc-summary-val { font-size: var(--text-base, 14px); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--uc-text); }

/* 第五/六区：通栏宽表 */
.kcm-uc-models-eff, .kcm-uc-top-sessions { margin-top: 0; height: 100%; }
.kcm-uc-sec { scroll-margin-top: 48px; }
.kcm-uc-sort-hint { font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-th-sort {
  appearance: none;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 600;
  padding: 0;
  cursor: pointer;
  font-size: var(--text-xs, 12px);
}
.kcm-uc-th-sort[aria-pressed="true"] { color: var(--uc-accent); }
.kcm-uc-table-wrap { overflow-x: auto; }
.kcm-uc-table { width: 100%; border-collapse: collapse; font-size: var(--text-sm, 13px); }
.kcm-uc-table-fixed { table-layout: fixed; }
.kcm-uc-table th, .kcm-uc-table td {
  text-align: left;
  padding: 10px 8px;
  border-bottom: 0.5px solid var(--uc-line);
  color: var(--uc-text);
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: middle;
}
.kcm-uc-table th { color: var(--uc-muted); font-weight: 500; font-size: var(--text-xs, 12px); white-space: nowrap; }
.kcm-uc-table tbody tr:last-child td { border-bottom: none; }
.kcm-uc-num-cell { text-align: right; font-variant-numeric: tabular-nums; }
.kcm-uc-table th.kcm-uc-num-cell, .kcm-uc-table td.kcm-uc-num-cell { text-align: right; }
.kcm-uc-kind-pill { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-left: 6px; white-space: nowrap; }
.kcm-uc-kind-pill[data-kind="priced"] { color: var(--uc-link); }
.kcm-uc-model-name { font-weight: 500; }
.kcm-uc-meter-row { display: flex; align-items: center; gap: 8px; }
.kcm-uc-meter-track { flex: 1 1 auto; min-width: 20px; height: 5px; border-radius: var(--radius-full, 999px); background: var(--uc-elevated); overflow: hidden; }
.kcm-uc-meter-fill { display: block; height: 100%; border-radius: var(--radius-full, 999px); background: var(--uc-accent); }
.kcm-uc-meter-text { flex: none; font-size: var(--text-xs, 12px); color: var(--uc-muted); font-variant-numeric: tabular-nums; }
.kcm-uc-top-info { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-bottom: 8px; }
.kcm-uc-session-row { cursor: pointer; }
.kcm-uc-session-row:hover td { background: var(--uc-accent-soft); }
.kcm-uc-session-title { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kcm-uc-session-sub { font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kcm-uc-rank-cell { display: inline-flex; align-items: center; gap: 4px; }
.kcm-uc-row-toggle { appearance: none; border: none; background: transparent; color: var(--uc-muted); cursor: pointer; padding: 0 2px; font-size: var(--text-xs, 12px); }
.kcm-uc-session-ops { display: flex; flex-direction: column; gap: 6px; align-items: flex-end; }
.kcm-uc-open-session-btn { color: var(--uc-link); }
.kcm-uc-session-detail-row td { background: var(--uc-bg); padding: 12px 14px; white-space: normal; }
.kcm-uc-detail-buckets { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; font-variant-numeric: tabular-nums; }
.kcm-uc-detail-bucket { background: var(--uc-surface); border-radius: var(--radius-sm, 6px); padding: 8px 10px; }
.kcm-uc-detail-bucket-label { display: block; font-size: var(--text-xs, 12px); color: var(--uc-muted); margin-bottom: 2px; }
.kcm-uc-detail-note-line { margin-top: 8px; font-size: var(--text-xs, 12px); color: var(--uc-muted); }
.kcm-uc-cost-split { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.kcm-uc-cost-split-item { background: var(--uc-surface); border-radius: var(--radius-sm, 6px); padding: 8px 10px; }
.kcm-uc-cost-split-bar { height: 4px; border-radius: 2px; background: var(--uc-accent); margin-top: 6px; }
.kcm-uc-top-foot { margin-top: 12px; display: flex; justify-content: center; }

.kcm-uc-details {
  margin-top: 0;
  background: var(--uc-surface);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-lg, 12px);
  padding: 12px 18px;
  height: 100%;
}
.kcm-uc-details summary { cursor: pointer; font-size: var(--text-sm, 13px); font-weight: 500; color: var(--uc-text); }
.kcm-uc-detail-block { margin-top: 14px; }
.kcm-uc-detail-block h3 { margin: 0 0 8px; font-size: var(--text-sm, 13px); font-weight: 600; }
.kcm-uc-detail-note { color: var(--uc-muted); font-size: var(--text-xs, 12px); line-height: var(--leading-normal, 1.5); margin: 10px 0 0; }

.kcm-uc-chart-tip {
  position: fixed;
  z-index: 2000;
  pointer-events: none;
  max-width: 320px;
  background: var(--uc-elevated);
  color: var(--uc-text);
  border: 0.5px solid var(--uc-line);
  border-radius: var(--radius-sm, 6px);
  padding: 8px 11px;
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-caption, 1.45);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.22);
  font-variant-numeric: tabular-nums;
}
.kcm-uc-chart-tip[hidden] { display: none; }
.kcm-uc-chart-tip-title { font-weight: 600; margin-bottom: 4px; }

/* 设置弹窗四组 */
.kcm-uc-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 3000;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.kcm-uc-modal {
  width: min(640px, 100%);
  max-height: 88vh;
  overflow-y: auto;
  background: var(--color-surface-raised, #292929);
  color: var(--color-text, rgba(255,255,255,0.92));
  border: 0.5px solid var(--uc-line, rgba(128,128,128,0.2));
  border-radius: var(--radius-lg, 12px);
  padding: 20px 24px;
  font-size: var(--text-sm, 13px);
}
.kcm-uc-modal h2 { margin: 0 0 12px; font-size: var(--text-lg, 16px); font-weight: 600; }
.kcm-uc-setting-group {
  border: 0.5px solid var(--uc-line, rgba(128,128,128,0.18));
  border-radius: var(--radius-md, 8px);
  padding: 12px 14px;
  margin: 0 0 12px;
}
.kcm-uc-setting-group h3 { margin: 0 0 8px; font-size: var(--text-sm, 13px); font-weight: 600; }
.kcm-uc-setting { display: flex; flex-direction: column; gap: 3px; padding: 7px 0; border-top: 0.5px solid var(--uc-line, rgba(128,128,128,0.12)); cursor: pointer; }
.kcm-uc-setting:first-of-type { border-top: none; }
.kcm-uc-setting-top { display: flex; align-items: center; gap: 8px; font-size: var(--text-sm, 13px); font-weight: 500; }
.kcm-uc-setting-desc { font-size: var(--text-xs, 12px); color: var(--color-text-muted, rgba(160,160,168,0.9)); line-height: var(--leading-caption, 1.45); }
.kcm-uc-policy-setting { flex-direction: row; align-items: center; justify-content: space-between; gap: 10px; margin-top: 4px; }
.kcm-uc-policy-setting select {
  background: var(--uc-surface, #1f1f1f);
  color: inherit;
  border: 0.5px solid var(--uc-line, rgba(128,128,128,0.25));
  border-radius: var(--radius-xs, 4px);
  padding: 4px 8px;
  font: inherit;
  font-size: var(--text-xs, 12px);
}
.kcm-uc-modal-actions { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-top: 14px; }
.kcm-uc-cache-probe-box { display: flex; flex-direction: column; gap: 8px; font-size: var(--text-xs, 12px); }
.kcm-uc-cache-probe-title { font-size: var(--text-sm, 13px); font-weight: 600; }
.kcm-uc-cache-probe-desc { color: var(--color-text-muted, rgba(160,160,168,0.9)); line-height: var(--leading-caption, 1.45); }
.kcm-uc-cache-probe-error { color: var(--color-danger, #e5484d); line-height: var(--leading-caption, 1.4); }
.kcm-uc-cache-probe-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px; padding-top: 6px; border-top: 0.5px solid var(--uc-line, rgba(128,128,128,0.14)); }
.kcm-uc-cache-probe-model { font-weight: 500; }
.kcm-uc-cache-probe-status { flex: 1 1 180px; color: var(--color-text-muted, rgba(160,160,168,0.9)); line-height: var(--leading-caption, 1.4); }
.kcm-uc-cache-probe-actions { display: flex; gap: 8px; flex: none; }

@media (max-width: 1100px) {
  .kcm-uc-modules { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .kcm-uc-module { grid-column: span 2; }
  .kcm-uc-module[data-span="half"] { grid-column: span 1; }
}
@media (max-width: 820px) {
  .kcm-uc-today-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 12px; }
  .kcm-uc-today-cell:nth-child(3) { border-left: none; }
}
@media (max-width: 620px) {
  .kcm-uc-module, .kcm-uc-module[data-span="half"] { grid-column: span 2; }
  .kcm-uc-today-strip { grid-template-columns: 1fr; }
  .kcm-uc-today-cell { border-left: none; border-top: 0.5px solid var(--uc-line); padding-top: 10px; }
  .kcm-uc-today-cell:first-child { border-top: none; padding-top: 2px; }
}
`;

export function ensurePageStyles(doc = globalThis.document) {
  if (!doc?.createElement) return null;
  const existing = doc.querySelector('style[data-kcm-uc-page="1"]');
  if (existing) return existing;
  const style = doc.createElement('style');
  style.setAttribute('data-kcm-uc-page', '1');
  style.textContent = PAGE_STYLES;
  (doc.head || doc.documentElement || doc.body).appendChild(style);
  return style;
}
