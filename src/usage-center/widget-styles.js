/**
 * 会话内挂件样式：按需下方提示行 + 回复尾栏 + 交接文档预览卡。
 * 输入框工具栏永久零 KCM 节点（v4.0.1.9 起移除双环/药丸/徽章与回退上下文弹层）。
 * 全部选择器带 .kcm-uc- 前缀，不覆盖宿主操作栏显隐规则，不用裸标签全局规则。
 */

export const WIDGET_STYLES = `
.kcm-uc-turn {
  display: inline;
  font-family: inherit;
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-caption, 1.4);
  font-weight: 400;
  color: var(--color-text-muted, rgba(150, 150, 160, 0.88));
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  vertical-align: baseline;
  margin-left: 8px;
  background: transparent;
  border: none;
  padding: 0;
  cursor: default;
}

.kcm-uc-inline-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  column-gap: 10px;
  row-gap: 4px;
  width: 100%;
  min-height: 22px;
  margin-top: 4px;
  padding: 2px 2px 0;
  box-sizing: border-box;
  background: transparent;
  border: none;
  font-family: var(--font-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif);
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-caption, 1.4);
  color: var(--color-text-muted, rgba(150, 150, 160, 0.88));
  font-variant-numeric: tabular-nums;
  pointer-events: auto;
  container-type: inline-size;
}
.kcm-uc-inline-bar[data-level="1"] { color: var(--color-text, #ececee); }
.kcm-uc-inline-bar[data-level="2"] { color: var(--color-text, #ececee); }
.kcm-uc-inline-status { flex: 0 0 auto; white-space: nowrap; font-weight: 600; }
.kcm-uc-inline-bar .kcm-uc-warmth-tag { color: light-dark(var(--kcm-warmth-light, #6b7280), var(--kcm-warmth-dark, #9ca3af)); }
.kcm-uc-inline-bar .kcm-uc-comp-tail { color: light-dark(var(--kcm-comp-light, #16a34a), var(--kcm-comp-dark, #4ade80)); }
.kcm-uc-inline-right { display: inline-flex; align-items: center; flex-wrap: nowrap; flex: 0 0 auto; max-width: 100%; gap: 8px; }
.kcm-uc-inline-headline { font-weight: 500; }
.kcm-uc-inline-space { flex: none; font-size: var(--text-xs, 12px); color: var(--color-text-muted, rgba(150, 150, 160, 0.88)); }
.kcm-uc-inline-space:empty { display: none; }
.kcm-uc-inline-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-warning, #d97706);
}
.kcm-uc-inline-dot[data-tone="warn"] { background: var(--color-warning, #d97706); }
.kcm-uc-inline-dot[data-tone="danger"] { background: var(--color-danger, #dc2626); }
@container (max-width: 540px) {
  .kcm-uc-inline-bar .kcm-uc-warmth-suffix { display: none; }
}
@container (max-width: 360px) {
  .kcm-uc-inline-bar .kcm-uc-inline-right { flex-wrap: wrap; row-gap: 2px; }
}
.kcm-uc-inline-btn {
  flex: none;
  appearance: none;
  background: transparent;
  border: none;
  padding: 1px 3px;
  margin: 0;
  font: inherit;
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-caption, 1.4);
  color: var(--color-link, #47a0ff);
  cursor: pointer;
  border-radius: var(--radius-xs, 4px);
}
.kcm-uc-inline-btn:hover { text-decoration: underline; text-underline-offset: 3px; }
.kcm-uc-inline-btn:focus-visible {
  outline: 2px solid var(--color-accent, #1a88ff);
  outline-offset: 2px;
}
.kcm-uc-inline-btn[disabled] { opacity: 0.55; cursor: default; text-decoration: none; }
.kcm-uc-compact-draft-btn { color: var(--color-link, #47a0ff); font-weight: 500; }
.kcm-uc-prepare-handoff-btn { color: var(--color-link, #47a0ff); font-weight: 500; }
.kcm-uc-quota-detail-btn { color: var(--color-link, #47a0ff); }
.kcm-uc-inline-feedback { flex: 1 1 100%; font-size: var(--text-xs, 12px); color: var(--color-link, #47a0ff); }
.kcm-uc-inline-feedback:empty { display: none; }

.kcm-uc-handoff-card {
  position: fixed;
  right: 16px;
  bottom: 96px;
  z-index: var(--kpi-overlay-z, 1300);
  width: min(540px, calc(100vw - 32px));
  max-height: min(640px, calc(100vh - 120px));
  overflow-y: auto;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: var(--radius-lg, 12px);
  background: var(--color-surface-raised, #292929);
  color: var(--color-text, #ececee);
  border: 0.5px solid light-dark(rgba(0,0,0,0.12), rgba(255,255,255,0.12));
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.24);
  font-family: var(--font-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif);
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-normal, 1.5);
}
.kcm-uc-handoff-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.kcm-uc-handoff-title { font-size: var(--text-sm, 13px); font-weight: 600; color: var(--color-text, #ececee); }
.kcm-uc-handoff-guide { font-size: var(--text-xs, 12px); color: var(--color-text-muted, rgba(150, 150, 160, 0.88)); }
.kcm-uc-handoff-text {
  width: 100%;
  box-sizing: border-box;
  min-height: 220px;
  max-height: 46vh;
  resize: vertical;
  padding: 8px 10px;
  border-radius: var(--radius-sm, 8px);
  border: 0.5px solid light-dark(rgba(0,0,0,0.16), rgba(255,255,255,0.16));
  background: var(--color-surface, #1f1f1f);
  color: var(--color-text, #ececee);
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-normal, 1.5);
}
.kcm-uc-handoff-text:focus { outline: 2px solid var(--color-accent, #1a88ff); outline-offset: 1px; }
.kcm-uc-handoff-actions {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.kcm-uc-handoff-btn {
  appearance: none;
  border: 0.5px solid light-dark(rgba(0,0,0,0.16), rgba(255,255,255,0.16));
  background: transparent;
  color: var(--color-text, #ececee);
  border-radius: var(--radius-sm, 6px);
  padding: 4px 10px;
  font-family: var(--font-ui, inherit);
  font-size: var(--text-xs, 12px);
  line-height: var(--leading-caption, 1.4);
  cursor: pointer;
}
.kcm-uc-handoff-btn:hover { background: var(--color-accent-soft, rgba(26, 136, 255, 0.12)); border-color: var(--color-accent, #1a88ff); }
.kcm-uc-handoff-btn[disabled] { opacity: 0.55; cursor: default; }
.kcm-uc-handoff-close {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--color-text-muted, rgba(150, 150, 160, 0.88));
  font-size: var(--text-base, 14px);
  line-height: 1;
  padding: 4px 6px;
  border-radius: var(--radius-xs, 4px);
  cursor: pointer;
}
.kcm-uc-handoff-close:hover { color: var(--color-text, #ececee); }
`;

export function ensureWidgetStyles(doc = globalThis.document) {
  if (!doc?.createElement) return null;
  const existing = doc.querySelector('style[data-kcm-uc-widget="1"]');
  if (existing) return existing;
  const style = doc.createElement('style');
  style.setAttribute('data-kcm-uc-widget', '1');
  style.textContent = WIDGET_STYLES;
  (doc.head || doc.documentElement || doc.body).appendChild(style);
  return style;
}
