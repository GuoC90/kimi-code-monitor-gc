import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { insertCompactDraft } from '../src/usage-center/composer-draft.js';

const PROMPT = '/compact 保留当前任务目标、已改文件与未完成待办：';

test('空 textarea 输入框插入 /compact 草稿并触发 input，绝不派发 Enter 或 submit', async () => {
  const dom = new JSDOM('<!doctype html><body><div class="composer-card"><textarea class="composer-text"></textarea></div><form id="f"></form></body>', { url: 'http://localhost/' });
  const { document } = dom.window;
  const ta = document.querySelector('textarea');
  let inputEvents = 0;
  let submitsOrEnters = 0;
  ta.addEventListener('input', () => { inputEvents += 1; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitsOrEnters += 1; });
  document.querySelector('#f').addEventListener('submit', (e) => { e.preventDefault(); submitsOrEnters += 1; });

  const res = await insertCompactDraft({ doc: document, text: PROMPT });
  assert.equal(res.mode, 'insert');
  assert.equal(ta.value, PROMPT);
  assert.ok(inputEvents >= 1, '触发原生 input 事件让前端状态同步');
  assert.equal(submitsOrEnters, 0);
  dom.window.close();
});

test('空 contenteditable（含 .composer-text 富文本包装）回退 DOM 插入并派发 input', async () => {
  const dom = new JSDOM('<!doctype html><body><div class="composer-card"><div contenteditable="true" class="editor"><p class="composer-text"></p></div></div></body>', { url: 'http://localhost/' });
  const { document } = dom.window;
  const ed = document.querySelector('[contenteditable]');
  let inputEvents = 0;
  ed.addEventListener('input', () => { inputEvents += 1; });
  // jsdom 不实现 document.execCommand，应走内部回退路径
  const res = await insertCompactDraft({ doc: document, text: PROMPT });
  assert.equal(res.mode, 'insert');
  assert.ok(ed.textContent.includes('/compact '), `contenteditable 应包含指令文本，实际 ${ed.textContent}`);
  assert.ok(inputEvents >= 1);
  dom.window.close();
});

test('输入框已有非空草稿时绝不覆盖，转为复制并返回 clipboard 模式', async () => {
  const dom = new JSDOM('<!doctype html><body><div class="composer-card"><textarea>用户正在写的草稿</textarea></div></body>', { url: 'http://localhost/' });
  const copied = [];
  const res = await insertCompactDraft({
    doc: dom.window.document,
    text: PROMPT,
    clipboardWrite: async (t) => { copied.push(t); }
  });
  assert.equal(res.mode, 'clipboard');
  assert.equal(copied.length, 1);
  assert.equal(copied[0], PROMPT);
  assert.equal(dom.window.document.querySelector('textarea').value, '用户正在写的草稿');
  dom.window.close();
});

