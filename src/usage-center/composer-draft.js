/**
 * 桌面输入框与原生上下文弹窗薄 DOM 适配。
 * 只向输入框填入 /compact 草稿（不发送、不模拟回车），非空草稿绝不覆盖；
 * 或唤起官方 button.ctx-trigger 原生上下文弹窗。
 */

import { SELECTORS } from './contracts.js';
import { decideCompactDraftAction } from './reminder.js';

function findEditor(doc) {
  const card = doc?.querySelector?.(SELECTORS.composerCard);
  if (!card?.querySelector) return null;
  const pm = card.querySelector('.ProseMirror[contenteditable]');
  if (pm) return pm;
  const ta = card.querySelector('textarea');
  if (ta) return ta;
  const textWrap = card.querySelector('.composer-text');
  const richHost = textWrap?.closest?.('[contenteditable]');
  if (richHost && card.contains(richHost) && richHost.getAttribute('contenteditable') !== 'false') return richHost;
  return card.querySelector('[contenteditable="true"], [contenteditable=""]');
}

function isEditorWritable(editor) {
  if (!editor) return false;
  const tag = editor.tagName;
  if (editor.disabled === true || editor.readOnly === true
    || editor.getAttribute?.('aria-disabled') === 'true'
    || editor.getAttribute?.('aria-readonly') === 'true') return false;
  if (tag === 'TEXTAREA' || tag === 'INPUT') return true;
  return editor.getAttribute?.('contenteditable') !== 'false';
}

function readEditorText(editor) {
  if (!editor) return '';
  if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') return String(editor.value || '');
  return String(editor.textContent || '');
}

function insertIntoEditor(doc, win, editor, text) {
  if (!isEditorWritable(editor) || !String(text || '').trim()) return false;
  try {
    if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
      const proto = editor.tagName === 'TEXTAREA' ? win?.HTMLTextAreaElement?.prototype : win?.HTMLInputElement?.prototype;
      const setter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : null;
      if (setter) setter.call(editor, text);
      else editor.value = text;
      try {
        editor.focus?.();
        editor.setSelectionRange?.(text.length, text.length);
      } catch { /* 选区设置失败不影响草稿值 */ }
      editor.dispatchEvent(new (win?.Event || globalThis.Event)('input', { bubbles: true }));
      return readEditorText(editor) === text;
    }
    editor.focus?.();
    let insertedByCommand = false;
    if (typeof doc.execCommand === 'function') {
      try {
        editor.focus?.();
        const selection = win?.getSelection?.();
        if (selection && doc.createRange) {
          const range = doc.createRange();
          range.selectNodeContents(editor);
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
        }
        insertedByCommand = doc.execCommand('insertText', false, text) === true && readEditorText(editor).includes(text);
      } catch {
        insertedByCommand = false;
      }
    }
    if (!insertedByCommand) {
      editor.replaceChildren();
      const isProseMirror = editor.classList?.contains?.('ProseMirror') || editor.tagName === 'DIV';
      if (isProseMirror) {
        const p = doc.createElement('p');
        p.textContent = text;
        editor.appendChild(p);
      } else {
        editor.textContent = text;
      }
    }
    const InputEventCtor = win?.InputEvent || globalThis.InputEvent;
    const event = InputEventCtor
      ? new InputEventCtor('input', { bubbles: true, inputType: 'insertText', data: text })
      : new (win?.Event || globalThis.Event)('input', { bubbles: true });
    editor.dispatchEvent(event);
    return readEditorText(editor).includes(text);
  } catch {
    return false;
  }
}

export async function writeClipboard(doc, win, text, clipboardWrite) {
  if (typeof clipboardWrite === 'function') {
    const result = await clipboardWrite(text);
    return result !== false;
  }
  const nativeWrite = win?.navigator?.clipboard?.writeText;
  if (typeof nativeWrite === 'function') {
    try {
      await nativeWrite.call(win.navigator.clipboard, text);
      return true;
    } catch { /* 权限/焦点拒绝时继续降级到 execCommand */ }
  }
  const body = doc?.body;
  if (!body || typeof doc.execCommand !== 'function') return false;
  const ta = doc.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  body.appendChild(ta);
  try {
    ta.select?.();
    return doc.execCommand('copy') === true;
  } finally {
    ta.remove?.();
  }
}

export async function insertCompactDraft({ doc, text, clipboardWrite } = {}) {
  const targetDoc = doc || globalThis.document;
  const win = targetDoc?.defaultView || globalThis.window || globalThis;
  const editor = findEditor(targetDoc);
  const decision = decideCompactDraftAction(readEditorText(editor), text);

  if (decision.mode === 'insert' && editor) {
    if (insertIntoEditor(targetDoc, win, editor, decision.text)) return { mode: 'insert' };
  }
  let copied = false;
  try {
    copied = await writeClipboard(targetDoc, win, decision.text, clipboardWrite);
  } catch {
    copied = false;
  }
  return { mode: 'clipboard', copied };
}
