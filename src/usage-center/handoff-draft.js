export const MAX_HANDOFF_CHARS = 6_000;
export const MAX_EXTRACT_BYTES = 1_500_000;
export const DEEP_HANDOFF_MAX_BYTES = 6_000_000;

export const PACK_ORDER = [
  { sec: 0, group: 'unanswered_and_goal', cap: 750 },
  { sec: 0, group: 'user_changes', cap: 800 },
  { sec: 4, group: 'last_verify', cap: 800 },
  { sec: 5, group: 'immediate_next', cap: 350 },
  { sec: 1, group: 'hard_rules', cap: 1500 },
  { sec: 2, group: 'decisions', cap: 800 },
  { sec: 3, group: 'lessons', cap: 600 },
  { sec: 7, group: 'orient_skills', cap: 600 },
  { sec: 4, group: 'sec5_conclusions', cap: 600 },
  { sec: 5, group: 'todo_items', cap: 450 },
  { sec: 1, group: 'soft_context', cap: 400 },
  { sec: 6, group: 'files', cap: 800 }
];

const FAIL_EXIT_RE = /(?:Command failed with exit code:\s*|Process exited with code\s+)([1-9]\d*)/;
const CONSTRAINT_RE = /(不要|禁止|必须|只改|保留|别动|不能)/;
const REMINDER_RE = /^\s*<system-reminder/;
const ACK_RE = /^(?:确认|好的?|好嘞|行|可以|继续|按计划做|理解正确|没问题|可以了|收到|ok|okay|yes|y|嗯|对)[\s。!！~,，.]*$/i;
const CORRECTION_RE = /(不对|错了|有问题|不要|没必要|没意义|不是这|不满意|不该)/;
const SELF_CHECK_RE = /有没有问题|是否有问题|自查.{0,6}问题|排查一下问题/;
const UNRESOLVED_REF_RE = /这个|那个|这条|那条|这项|该项|它|该方案|该做法|该参数/;
const REF_DOC_RE = /(?:\/plans\/[^/]+\.md|\/docs\/[^/]+|\/AGENTS\.md|\/HANDOFF[^/]*\.md)$/i;
const EXTRACT_HINT_RE = /"turn\.prompt"|"turn\.ended"|"context\.append_message"|"context\.apply_compaction"|"file_history\.tracked"|"content\.part"|"tool\.call"|"tool\.result"/;
const HARD_RULE_RE = /公式|阈值|上限|默认|一律|按钮|%|0\s*模型|不自动|禁止|不要|必须|只改|保留|别动|不能|口径/;
const HARD_RULE_SCORE_RE = /公式|阈值|上限|默认|一律|按钮|%|0\s*模型|不自动|禁止|不要|必须|只改|保留|别动|不能|口径/g;
const PROCESS_LINE_RE = /precheck|flow_record\.py|decompose|grill-with-docs|ExitPlanMode|理解确认弹窗/;
const PROCESS_GUARD_RE = /%|公式|阈值|按钮/;
const EXEMPT_FAIL_PROGRAMS = /^(?:grep|rg|ls|cat|head|tail|find|sleep|echo|pbpaste|lsof|ps|test|curl)\b/;
const PREVIEW_BROADCAST_RE = /接下来|下一步我|我先|我去|我来|准备|开始写|现在去/;
const PREVIEW_DONE_RE = /通过|已完成|APPROVE|0 fail|失败 0/;
const ERROR_TEXT_MATCH_RE = /(?:AssertionError|TypeError|ReferenceError|Error|Exception)[:\s]/;
const ERROR_MESSAGE_LINE_RE = /(?:AssertionError|TypeError|ReferenceError|Error)(?::\s*[^\n]{3,})/;
const TMP_PATH_RE = /^(?:\/tmp\/|\/private\/tmp\/)/;

export function redactSecrets(text) {
  return String(text ?? '')
    .replace(/sk-[A-Za-z0-9_-]{10,}/g, '<REDACTED>')
    .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, '<REDACTED>')
    .replace(/(?<![A-Za-z])(access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|api[_-]?key|token|secret|password)(["']?\s*[:=]\s*["']?)[^\s"',}]{8,}/gi, '$1$2<REDACTED>');
}

function finiteTime(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function singleLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    let out = '';
    for (const part of content) {
      if (part && typeof part === 'object' && (part.type === 'text' || part.type === undefined) && typeof part.text === 'string') {
        out += (out ? '\n' : '') + part.text;
      }
    }
    return out;
  }
  return '';
}

function parseArgs(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.length > 0 && raw.length < 200_000) {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function stripInjectionBlocks(raw) {
  const stripped = String(raw || '')
    .replace(/<hook_result\b[\s\S]*?<\/hook_result>/gi, ' ')
    .replace(/<system-reminder\b[\s\S]*?<\/system-reminder>/gi, ' ')
    .replace(/<turn-context\b[\s\S]*?<\/turn-context>/gi, ' ')
    .replace(/<system\b[\s\S]*?<\/system>/gi, ' ');
  return stripped.split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('>') && !line.startsWith('<turn-context') && !line.startsWith('</turn-context'))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function quoteContextOf(content) {
  const stripped = textOf(content)
    .replace(/<hook_result\b[\s\S]*?<\/hook_result>/gi, ' ')
    .replace(/<system-reminder\b[\s\S]*?<\/system-reminder>/gi, ' ')
    .replace(/<turn-context\b[\s\S]*?<\/turn-context>/gi, ' ')
    .replace(/<system\b[\s\S]*?<\/system>/gi, ' ');
  const quoted = stripped.split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('>'))
    .map((line) => line.replace(/^>\s?/, '').trim())
    .filter(Boolean)
    .join(' ');
  return redactSecrets(singleLine(quoted)).slice(0, 120);
}

function userTextOf(content) {
  if (typeof content === 'string') return stripInjectionBlocks(content);
  if (Array.isArray(content)) {
    const parts = [];
    for (const part of content) {
      if (part && typeof part === 'object' && (part.type === 'text' || part.type === undefined) && typeof part.text === 'string') {
        const clean = stripInjectionBlocks(part.text);
        if (clean) parts.push(clean);
      }
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

function isPureAck(text) {
  return ACK_RE.test(String(text || '').trim());
}

function isSubstantive(text) {
  const s = String(text || '').trim();
  return s.length >= 2 && !isPureAck(s);
}

function lastMatchNumber(text, re) {
  let m;
  let last = null;
  while ((m = re.exec(text)) !== null) last = Number(m[1]);
  return last;
}

function passFailCounts(outText) {
  let passCount = lastMatchNumber(outText, /\bpass\s+(\d+)/gi);
  let failCount = lastMatchNumber(outText, /\bfail\s+(\d+)/gi);
  if (passCount === null) passCount = lastMatchNumber(outText, /(\d+)\s+passed\b/gi);
  if (failCount === null) failCount = lastMatchNumber(outText, /(\d+)\s+failed\b/gi);
  return { passCount, failCount };
}

function errorSnippetOf(outText) {
  const lines = String(outText || '').split('\n')
    .map((l) => l.trim().replace(/[\u0000-\u001f\u007f]/g, ''))
    .filter(Boolean);
  let picked = '';
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (ERROR_MESSAGE_LINE_RE.test(lines[i])) {
      picked = lines[i];
      break;
    }
  }
  if (!picked) {
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i];
      if (/^(?:Command failed with exit code|Process exited with code|code:|exit code)/i.test(line)) continue;
      if (!line.includes(' ') && (line.includes('/') || /\.(?:js|mjs|cjs|ts|tsx|py|sh|json|md)$/i.test(line))) continue;
      picked = line;
      break;
    }
  }
  return redactSecrets(singleLine(picked)).slice(0, 160);
}

function firstProgramOf(rawCmd) {
  const s = singleLine(rawCmd)
    .replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)+/, '')
    .replace(/^(?:export\s+\S+\s+)+/, '');
  const m = /^([^\s;&|]+)/.exec(s);
  return m ? m[1] : '';
}

function familyKeysOf(rawCmd, isVerify) {
  const s = singleLine(rawCmd);
  if (isVerify) {
    const keys = new Set();
    for (const segRaw of s.split(/&&|\|\||[;|]/)) {
      const seg = segRaw.trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)+/, '');
      if (!seg) continue;
      const noNpx = seg.replace(/^(?:\S*\/)?npx\s+/, '');
      if (/^(?:\S*\/)?npm\s+(?:run\s+)?test(?:\s|:|$)/.test(seg) || /^(?:\S*\/)?node\s+--test\b/.test(seg)
        || /^(?:vitest|jest|pytest|mocha)(?:\s|$)/.test(noNpx)
        || /^(?:python3?)\s+-m\s+(?:pytest|unittest)\b/.test(seg) || /^(?:go|cargo|mvn)\s+test\b/.test(seg)) keys.add('test-suite');
      if (/^(?:\S*\/)?npm\s+run\s+(?:lint|typecheck|type-check)(?:\s|:|$)/.test(seg)
        || /^(?:\S*\/)?(?:eslint|tsc)(?:\s|$)/.test(noNpx)) keys.add('lint-check');
      if (/npm\s+run\s+build(?:\s|:|$)/.test(seg)) keys.add('npm-build');
    }
    if (keys.size) return [...keys];
    return [s.split(/\s+/).slice(0, 3).join(' ')];
  }
  const keys = new Set();
  let m;
  const interpRe = /(?:^|(?:&&|\|\||[;&|])\s*|\s)(?:node|python3?|bash|sh)\s+([^\s;&|]+)/g;
  while ((m = interpRe.exec(s)) !== null) {
    const p = m[1];
    if (p && !p.startsWith('-')) keys.add(`script:${p}`);
  }
  const redirectRe = /(?:^|\s)>{1,2}\s*([^\s"'<>]+\.(?:js|mjs|cjs|ts|tsx|py|sh))/g;
  while ((m = redirectRe.exec(s)) !== null) keys.add(`script:${m[1]}`);
  if (keys.size === 0) keys.add(s.slice(0, 32));
  return [...keys];
}

export function commandStatusText(entry) {
  if (!entry || !entry.completed) return '结果不在当前读取窗口内';
  const exitCode = Number.isInteger(entry.exitCode) ? entry.exitCode : null;
  const passCount = Number.isFinite(Number(entry.passCount)) && entry.passCount !== null && entry.passCount !== undefined ? Number(entry.passCount) : null;
  const failCount = Number.isFinite(Number(entry.failCount)) && entry.failCount !== null && entry.failCount !== undefined ? Number(entry.failCount) : null;
  if (entry.failed && exitCode !== null) return `失败（exit ${exitCode}）`;
  if (entry.failed) {
    if (failCount !== null) return `失败（fail ${failCount}${passCount !== null ? `，pass ${passCount}` : ''}）`;
    return '失败（工具返回错误标记）';
  }
  if (entry.isVerify && passCount !== null) return `通过（pass ${passCount} / fail ${failCount ?? 0}）`;
  if (entry.isVerify) return entry.exitCode === 0 ? '通过（退出码 0，未见失败标记）' : '通过（工具返回未见失败标记）';
  return '完成（未见失败标记）';
}

function hasFenceToggle(line) {
  return line.startsWith('```') || line.startsWith('~~~');
}

function contentLinesOutsideFences(text) {
  const lines = String(text ?? '').split('\n');
  const out = [];
  let inFence = false;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (hasFenceToggle(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    out.push(raw);
  }
  return out;
}

function appendSectionText(prev, next) {
  const a = String(prev || '').trim();
  const b = String(next || '').trim();
  if (!a) return b;
  if (!b) return a;
  return `${a}\n${b}`;
}

export function parseCompactionSections(summary) {
  const lines = String(summary ?? '').split('\n');
  const headings = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (hasFenceToggle(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(#{2,4})\s+(.+)$/.exec(raw);
    if (m) headings.push({ index: i, level: m[1].length, title: m[2].trim() });
  }
  const out = { goal: '', done: '', next: '', todo: [] };
  for (let h = 0; h < headings.length; h += 1) {
    const cur = headings[h];
    let end = lines.length;
    for (let j = h + 1; j < headings.length; j += 1) {
      if (headings[j].level <= cur.level) {
        end = headings[j].index;
        break;
      }
    }
    const contentLines = lines.slice(cur.index + 1, end);
    const content = contentLines.join('\n').trim();
    const title = cur.title;
    if (/^TODO\b/i.test(title)) {
      let fence = false;
      for (const raw of contentLines) {
        const trimmed = raw.trim();
        if (hasFenceToggle(trimmed)) {
          fence = !fence;
          continue;
        }
        if (fence) continue;
        const m = /^\s*[-*]\s*\[ \]\s+(.+)$/.exec(raw);
        if (!m) continue;
        const item = singleLine(m[1]).slice(0, 120);
        if (item && out.todo.length < 10) out.todo.push(item);
      }
      continue;
    }
    if (!/未完成/.test(title) && /已完成与已验证|已完成|已验证|Completed|Verified/i.test(title)) {
      out.done = appendSectionText(out.done, content);
      continue;
    }
    if (/当前主任务|最高约束|主任务与|Current Task/i.test(title)) {
      out.goal = appendSectionText(out.goal, content);
      continue;
    }
    if (/后续精确步骤|后续步骤|后续|下一步|Next Steps/i.test(title)) {
      out.next = appendSectionText(out.next, content);
      continue;
    }
  }
  return out;
}

function splitClauseLines(raw, maxLen = 260) {
  const text = singleLine(raw);
  if (!text) return [];
  if (text.length <= maxLen) return [text];
  const sentences = text.match(/[^。；;]+(?:[。；;]|$)/g) || [text];
  const chunks = [];
  let cur = '';
  for (const sentence of sentences) {
    const piece = sentence.trim();
    if (!piece) continue;
    if (cur && (cur + piece).length > maxLen) {
      chunks.push(cur);
      cur = piece;
    } else {
      cur += piece;
    }
  }
  if (cur) chunks.push(cur);
  const out = [];
  for (const chunk of chunks) {
    let rest = chunk;
    while (rest.length > maxLen) {
      let cut = rest.lastIndexOf(' ', maxLen);
      if (cut <= 0) cut = maxLen;
      const head = rest.slice(0, cut).trim();
      if (head) out.push(head);
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

function clipAtSentence(text, maxLen) {
  const s = singleLine(text);
  if (s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen);
  const idx = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('；'), cut.lastIndexOf(';'));
  return idx > 20 ? cut.slice(0, idx + 1) : cut.trimEnd();
}

export function clipCleanText(text, maxLen) {
  const s = singleLine(text);
  if (!s || s.length <= maxLen) return s;
  const cut = s.slice(0, Math.max(20, maxLen - 1));
  const minPos = Math.floor(maxLen * 0.5);
  let cutAt = -1;
  const lastSentence = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('；'), cut.lastIndexOf(';'));
  if (lastSentence >= minPos) {
    cutAt = lastSentence + 1;
  } else {
    for (const ch of ['，', ',', '、']) {
      const i = cut.lastIndexOf(ch);
      if (i > cutAt) cutAt = i;
    }
    if (cutAt < minPos) {
      const sp = cut.lastIndexOf(' ');
      cutAt = sp >= minPos ? sp : maxLen - 1;
    }
  }
  return cut.slice(0, cutAt).replace(/[：:、，,\s]+$/g, '') + '…';
}

function sameInstructionText(a, b) {
  const na = String(a || '').replace(/…+\s*$/, '').trim();
  const nb = String(b || '').replace(/…+\s*$/, '').trim();
  if (!na || !nb) return false;
  if (na === nb) return true;
  const minLen = Math.min(na.length, nb.length);
  return minLen >= 60 && (na.startsWith(nb) || nb.startsWith(na));
}

function isProcessAccounting(text) {
  return PROCESS_LINE_RE.test(text) && !PROCESS_GUARD_RE.test(text);
}

function hardRuleScore(text) {
  const matches = String(text || '').match(HARD_RULE_SCORE_RE) || [];
  return new Set(matches.map((x) => x.replace(/\s+/g, ''))).size;
}

function isDocPath(p) {
  return /\.md$/i.test(String(p || '')) || REF_DOC_RE.test(String(p || ''));
}

function dedupePathsPreferAbs(paths) {
  const out = [];
  for (const raw of paths) {
    const p = String(raw || '').replace(/^\.\//, '');
    if (!p || out.includes(p)) continue;
    const hitIdx = out.findIndex((q) => (p.startsWith('/') ? p.endsWith('/' + q) : q.startsWith('/') && q.endsWith('/' + p)));
    if (hitIdx >= 0) {
      if (p.startsWith('/') && !out[hitIdx].startsWith('/')) out[hitIdx] = p;
      continue;
    }
    out.push(p);
  }
  return out;
}

function cleanSummaryClausePiece(rawPiece) {
  let s = singleLine(rawPiece)
    .replace(/^(?:[-*•]\s+|\d+(?:[.)]\s+|[、]\s*))/, '')
    .replace(/\*\*/g, '')
    .replace(/`/g, "'")
    .trim();
  if (!s) return '';
  s = s.replace(/^(?:[-*•]\s+|\d+(?:[.)]\s+|[、]\s*))/, '').trim();
  if (/^(?:[-*_]\s*){3,}$/.test(s) || /^(?:—\s*){3,}$/.test(s)) return '';
  if (/[:：]\s*$/.test(s)) return '';
  const openParen = (s.match(/[（(]/g) || []).length;
  const closeParen = (s.match(/[）)]/g) || []).length;
  if (closeParen > openParen) return '';
  const substantive = s.replace(/[\s\p{P}\p{S}]/gu, '');
  if (substantive.length < 4) return '';
  return s;
}

const RESULT_SIGNAL_FOR_NOTE_RE = /pass\s+\d+|fail\s+\d+|通过|已完成|APPROVE|一致|完成并|安装成功|失败（/;
const PROGRESS_CHATTER_RE = /拿到.*(?:结构|根因)|正在|下一步|现在(?:按|用|去|把|开始)|先(?:跑|写|改|查|花|补)|开始(?:改|写|实现)|随后|重跑/;
const LEDGER_BACKGROUND_RE = /^(?:刚查明|已查明|背景[:：]|上次.*?(?:实测|测试)|实测又照出|真实样例[:：])|根因就是任务/;
const STRONG_RULE_RE = /不要|禁止|必须|不能|不得|严禁|只改|务必|保留|一律|口径/;

function isPreviewBroadcast(text) {
  const s = String(text || '');
  if (PREVIEW_BROADCAST_RE.test(s) && !PREVIEW_DONE_RE.test(s)) return true;
  if (RESULT_SIGNAL_FOR_NOTE_RE.test(s)) return false;
  return PROGRESS_CHATTER_RE.test(s);
}

function formatDateLocal(ts) {
  const d = new Date(Number.isFinite(Number(ts)) ? Number(ts) : Date.now());
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function extractTailHandoffFacts(text, scanRangeText = '') {
  const lines = String(text ?? '').split('\n');
  let skippedBadLines = 0;
  const editMap = new Map();
  let editOrder = 0;
  const allCommands = [];
  const pendingCmds = new Map();
  const userEntries = [];
  const seenUserIds = new Set();
  const aqCalls = new Map();
  const decisionEntries = [];
  let lastTodosRaw = null;
  let compactionSummary = '';
  let compactionSummaryRaw = '';
  let compactionAt = 0;
  let compactionEventAt = 0;
  let lastTurnEndAt = 0;
  let lastCodeEditAt = 0;
  let lastTodoAt = 0;
  let sawRealEndSinceLastUserPrompt = false;
  const partItems = [];
  const seenPartKeys = new Set();
  const skillSeq = [];

  const evUsers = [];
  const evBashMap = new Map();
  const evEdits = [];
  let lastEvPlanEnter = null;
  let evRealEndCount = 0;

  const pushUser = (rawContent, id, t, rawLine = '') => {
    const clean = redactSecrets(userTextOf(rawContent)).trim();
    if (!clean || REMINDER_RE.test(clean) || clean.startsWith('<')) return false;
    if (id && seenUserIds.has(id)) return false;
    if (id) seenUserIds.add(id);
    userEntries.push({
      text: clean.slice(0, 400),
      fullText: clean.slice(0, 2000),
      t: finiteTime(t),
      quote: quoteContextOf(rawContent)
    });
    const timeVal = finiteTime(t);
    const selfOk = id ? Boolean(rawLine && rawLine.includes(String(id))) : Boolean(rawLine && rawLine.includes(`"time":${timeVal}`));
    evUsers.push({ text: clean, promptId: id ? String(id) : '', time: timeVal, endCountAtPush: evRealEndCount, selfOk });
    if (evUsers.length > 30) evUsers.shift();
    return true;
  };

  const addEditPath = (rawPath, time, fromToolCall) => {
    if (typeof rawPath !== 'string' || !rawPath.trim() || rawPath.length > 260) return;
    const p = redactSecrets(rawPath.trim()).replace(/^\.\//, '');
    if (p.startsWith('/')) {
      for (const k of [...editMap.keys()]) {
        if (!k.startsWith('/') && p.endsWith('/' + k)) {
          const old = editMap.get(k);
          const target = editMap.get(p) || { path: p, count: 0, lastTime: 0, order: old.order };
          target.count += old.count;
          target.lastTime = Math.max(target.lastTime, old.lastTime);
          editMap.delete(k);
          editMap.set(p, target);
        }
      }
    }
    let key = p;
    if (!p.startsWith('/')) {
      for (const k of editMap.keys()) {
        if (k.startsWith('/') && k.endsWith('/' + p)) { key = k; break; }
      }
    }
    let rec = editMap.get(key);
    if (!rec) {
      rec = { path: key, count: 0, lastTime: 0, order: editOrder };
      editOrder += 1;
    }
    rec.count += 1;
    rec.lastTime = Math.max(rec.lastTime, time);
    editMap.set(key, rec);
    if (fromToolCall && time && !isDocPath(key)) lastCodeEditAt = Math.max(lastCodeEditAt, time);
  };

  for (const rawLine of lines) {
    if (!rawLine || (!EXTRACT_HINT_RE.test(rawLine) && !rawLine.includes('"plan_mode.enter"'))) continue;
    let obj;
    try {
      obj = JSON.parse(rawLine);
    } catch {
      skippedBadLines += 1;
      continue;
    }
    if (!obj || typeof obj !== 'object') continue;
    const t = obj.type;

    if (t === 'plan_mode.enter') {
      if (obj.id) {
        const pidStr = String(obj.id);
        lastEvPlanEnter = { id: pidStr, time: finiteTime(obj.time), selfOk: rawLine.includes(pidStr) };
      }
      continue;
    }

    if (t === 'turn.ended') {
      if (obj.stopReason !== 'prompt_only') {
        lastTurnEndAt = Math.max(lastTurnEndAt, finiteTime(obj.time));
        sawRealEndSinceLastUserPrompt = true;
        evRealEndCount += 1;
      }
      continue;
    }

    if (t === 'context.apply_compaction') {
      const et = finiteTime(obj.time);
      if (et) compactionEventAt = et;
      if (typeof obj.summary === 'string' && obj.summary.trim()) {
        const clean = redactSecrets(obj.summary.trim());
        compactionSummaryRaw = clean.slice(0, 20_000);
        compactionSummary = clean.length <= 1600
          ? clean
          : `${clean.slice(0, 1250)}\n…（中段省略，原日志可回查）…\n${clean.slice(-300)}`;
        if (et) compactionAt = et;
      }
      continue;
    }

    if (t === 'file_history.tracked') {
      if (typeof obj.path === 'string' && obj.path.length <= 260) {
        addEditPath(obj.path, finiteTime(obj.time), false);
      }
      continue;
    }

    if (t === 'context.append_loop_event') {
      const ev = obj.event && typeof obj.event === 'object' ? obj.event : {};
      if (ev.type === 'content.part') {
        if (ev.part && ev.part.type === 'text' && typeof ev.part.text === 'string') {
          const partKey = typeof ev.uuid === 'string' && ev.uuid ? ev.uuid : `${String(ev.turnId)}:${String(ev.step)}:${String(ev.block)}`;
          if (!seenPartKeys.has(partKey)) {
            seenPartKeys.add(partKey);
            const clean = redactSecrets(ev.part.text).trim();
            if (clean.length >= 30) partItems.push({ turnId: String(ev.turnId ?? ''), t: finiteTime(obj.time), text: clean });
          }
        }
        continue;
      }
      if (ev.type === 'tool.call') {
        const name = String(ev.name || ev.toolName || '');
        const args = parseArgs(ev.args ?? ev.arguments);
        const callId = ev.toolCallId !== undefined && ev.toolCallId !== null ? String(ev.toolCallId) : '';
        const time = finiteTime(obj.time);
        if (name === 'Edit' || name === 'Write') {
          const fp = typeof args.file_path === 'string' ? args.file_path : (typeof args.path === 'string' ? args.path : '');
          addEditPath(fp, time, true);
          if (callId && fp) {
            evEdits.push({ path: redactSecrets(fp.trim()).replace(/^\.\//, ''), toolCallId: callId, time, selfOk: rawLine.includes(callId) });
            if (evEdits.length > 80) evEdits.shift();
          }
        } else if (name === 'TodoList' && Array.isArray(args.todos)) {
          lastTodosRaw = args.todos;
          if (time) lastTodoAt = time;
        } else if (name === 'Skill' && typeof args.skill === 'string' && args.skill.trim()) {
          skillSeq.push(redactSecrets(args.skill.trim()).slice(0, 60));
        } else if (name === 'AskUserQuestion' && callId) {
          aqCalls.set(callId, args);
        } else if (name === 'Bash' && callId) {
          const rawCmd = typeof args.command === 'string' ? args.command : '';
          if (rawCmd) {
            const isVerify = isVerificationCommand(rawCmd);
            const keys = familyKeysOf(rawCmd, isVerify);
            const entry = {
              command: redactSecrets(singleLine(rawCmd)).replace(/`/g, "'").slice(0, 140),
              exitCode: null,
              resultTime: 0,
              failed: false,
              completed: false,
              isVerify,
              passCount: null,
              failCount: null,
              familyKey: keys[0],
              familyKeys: keys,
              errorSnippet: '',
              seq: allCommands.length,
              time,
              explicitErr: false,
              errTextMatch: false,
              firstProgram: firstProgramOf(rawCmd)
            };
            allCommands.push(entry);
            pendingCmds.set(callId, entry);
            evBashMap.set(callId, { id: callId, rawCmd, time, seq: entry.seq, cmdEntry: entry, callOk: rawLine.includes(callId), resultTime: 0, resultOk: false });
            if (evBashMap.size > 600) evBashMap.delete(evBashMap.keys().next().value);
          }
        }
        continue;
      }
      if (ev.type === 'tool.result') {
        const callId = ev.toolCallId !== undefined && ev.toolCallId !== null ? String(ev.toolCallId) : '';
        if (aqCalls.has(callId)) {
          const callArgs = aqCalls.get(callId);
          aqCalls.delete(callId);
          const r = ev.result;
          const rawOut = typeof r === 'string' ? r : (r && typeof r.output === 'string' ? r.output : '');
          if (rawOut) {
            try {
              const parsed = JSON.parse(rawOut);
              if (parsed && parsed.answers && typeof parsed.answers === 'object' && !Array.isArray(parsed.answers)) {
                const qs = Array.isArray(callArgs?.questions) ? callArgs.questions : [];
                for (const [questionText, answerRaw] of Object.entries(parsed.answers)) {
                  if (typeof answerRaw !== 'string' || !answerRaw.trim()) continue;
                  const matched = qs.find((q) => q && q.question === questionText) || {};
                  const header = typeof matched.header === 'string' && matched.header.trim() ? matched.header.trim().slice(0, 24) : '';
                  if (header === '理解确认') continue;
                  const answerClean = answerRaw.trim().replace(/\s*\(Recommended\)$/i, '').trim();
                  if (!answerClean || isPureAck(answerClean)) continue;
                  const options = Array.isArray(matched.options) ? matched.options : [];
                  const labels = options.map((o) => (o && typeof o.label === 'string' ? o.label.replace(/\s*\(Recommended\)$/i, '').trim() : ''));
                  const isPreset = labels.includes(answerClean);
                  let conclusion = answerClean;
                  if (!isPreset) {
                    if (/[？?]$/.test(conclusion) || /[吗呢][\s。~!！]*$/.test(conclusion)) continue;
                    if (/[？?]/.test(conclusion)) {
                      const idx = Math.max(conclusion.lastIndexOf('？'), conclusion.lastIndexOf('?'));
                      conclusion = conclusion.slice(idx + 1).trim();
                      if (!conclusion || /[吗呢][\s。~!！]*$/.test(conclusion)) continue;
                    }
                  }
                  if (/^(?:选项|方案)?[A-D0-9]{1,2}$/i.test(conclusion)) continue;
                  if (conclusion.length < 4 && !isPreset) continue;
                  const cleanConclusion = singleLine(conclusion).slice(0, 110);
                  if (!cleanConclusion) continue;
                  const key = header || singleLine(String(questionText)).slice(0, 20);
                  decisionEntries.push({
                    key,
                    text: `${header || '决策'}：${cleanConclusion}`,
                    time: finiteTime(obj.time)
                  });
                }
              }
            } catch { /* 非 JSON answers 忽略 */ }
          }
        }
        const cmdEntry = pendingCmds.get(callId);
        if (cmdEntry) {
          const r = ev.result;
          const outText = typeof r === 'string' ? r : (r && typeof r.output === 'string' ? r.output : '');
          const explicitErr = Boolean(r && typeof r === 'object' && (r.isError === true || r.is_error === true));
          const mExit = FAIL_EXIT_RE.exec(outText);
          const counts = passFailCounts(outText);
          cmdEntry.completed = true;
          cmdEntry.resultTime = finiteTime(obj.time);
          cmdEntry.passCount = counts.passCount;
          cmdEntry.failCount = counts.failCount;
          cmdEntry.explicitErr = explicitErr;
          cmdEntry.errTextMatch = ERROR_TEXT_MATCH_RE.test(outText);
          cmdEntry.failed = explicitErr || Boolean(mExit) || (counts.failCount !== null && counts.failCount > 0);
          cmdEntry.exitCode = mExit ? Number(mExit[1]) : null;
          if (cmdEntry.failed) cmdEntry.errorSnippet = errorSnippetOf(outText);
          const evB = evBashMap.get(callId);
          if (evB) { evB.resultTime = finiteTime(obj.time); evB.resultOk = rawLine.includes(callId); }
          pendingCmds.delete(callId);
        }
        continue;
      }
      continue;
    }

    if (t === 'turn.prompt') {
      const origKind = obj.origin && typeof obj.origin === 'object' ? obj.origin.kind : undefined;
      if (origKind !== undefined && origKind !== null && origKind !== 'user') continue;
      if (pushUser(obj.input, obj.promptId ? String(obj.promptId) : '', obj.time, rawLine)) sawRealEndSinceLastUserPrompt = false;
      continue;
    }

    if (t === 'context.append_message') {
      const message = obj.message && typeof obj.message === 'object' ? obj.message : {};
      if (message.role !== 'user') continue;
      const originKind = message.origin && typeof message.origin === 'object' ? message.origin.kind : undefined;
      const bodyRaw = textOf(message.content);
      if (originKind === 'user') {
        if (pushUser(message.content, message.id ? String(message.id) : '', obj.time, rawLine)) sawRealEndSinceLastUserPrompt = false;
      } else if (originKind === undefined || originKind === null) {
        const trimmed = bodyRaw.trim();
        if (trimmed && !trimmed.startsWith('<')) {
          if (pushUser(message.content, message.id ? String(message.id) : '', obj.time, rawLine)) sawRealEndSinceLastUserPrompt = false;
        }
      }
    }
  }

  const cleanedPaths = [...editMap.values()].filter((r) => r.path && !TMP_PATH_RE.test(r.path));
  const docs = cleanedPaths.filter((r) => isDocPath(r.path));
  const codes = cleanedPaths.filter((r) => !isDocPath(r.path));
  const comparePaths = (a, b) => {
    const ba = /(?:^|\/)(?:src|tests)\//.test(a.path) ? 0 : 1;
    const bb = /(?:^|\/)(?:src|tests)\//.test(b.path) ? 0 : 1;
    if (ba !== bb) return ba - bb;
    if (b.count !== a.count) return b.count - a.count;
    if (b.lastTime !== a.lastTime) return b.lastTime - a.lastTime;
    return 0;
  };
  docs.sort(comparePaths);
  codes.sort(comparePaths);
  const referenceDocs = docs.slice(0, 6).map((r) => r.path);
  const codeFiles = codes.slice(0, 12).map((r) => r.path);
  const editedFiles = [...codes.map((r) => r.path), ...docs.map((r) => r.path)].slice(0, 60);

  const substantiveUsers = userEntries.filter((e) => isSubstantive(e.text));
  const summaryBoundary = compactionSummaryRaw.trim() && compactionAt > 0 ? compactionAt : 0;
  const incrementalUsers = summaryBoundary > 0
    ? substantiveUsers.filter((e) => finiteTime(e.t) >= summaryBoundary)
    : substantiveUsers;
  const initialGoal = substantiveUsers.length ? clipCleanText(substantiveUsers[0].text, 200) : '';
  const goal = incrementalUsers.length ? clipCleanText(incrementalUsers[incrementalUsers.length - 1].text, 200) : '';
  const lastUser = userEntries[userEntries.length - 1];
  const unansweredLatestUser = lastUser && !sawRealEndSinceLastUserPrompt && isSubstantive(lastUser.text)
    ? clipCleanText(lastUser.text, 200)
    : '';
  const lastSubstantiveUserAt = substantiveUsers.length ? finiteTime(substantiveUsers[substantiveUsers.length - 1].t) : 0;

  const constraints = [];
  const seenConstraint = new Set();
  for (let i = userEntries.length - 1; i >= 0 && constraints.length < 6; i -= 1) {
    const entry = userEntries[i];
    if (summaryBoundary > 0 && finiteTime(entry.t) < summaryBoundary) continue;
    const full = singleLine(entry.fullText || entry.text);
    if (!full || isPureAck(full)) continue;
    if (full.includes('```') && full.length > 200) continue;
    for (const rawClause of full.split(/[。；;]+/)) {
      if (constraints.length >= 6) break;
      const u = singleLine(rawClause).trim();
      if (!u || !CONSTRAINT_RE.test(u) || isPureAck(u) || LEDGER_BACKGROUND_RE.test(u) || /[？?]\s*$/.test(u)) continue;
      const cleanC = clipCleanText(u, 100);
      if (!cleanC) continue;
      const key = cleanC.slice(0, 80);
      if (seenConstraint.has(key)) continue;
      seenConstraint.add(key);
      constraints.push(cleanC);
    }
  }

  const decisionPool = compactionSummaryRaw.trim() && compactionAt > 0
    ? decisionEntries.filter((d) => d.time >= compactionAt)
    : decisionEntries;
  const decisions = [];
  const seenDecisionKey = new Set();
  for (let i = decisionPool.length - 1; i >= 0 && decisions.length < 8; i -= 1) {
    const d = decisionPool[i];
    if (seenDecisionKey.has(d.key)) continue;
    seenDecisionKey.add(d.key);
    decisions.unshift(d.text.slice(0, 140));
  }

  const doNotRepeat = [];
  let correctionCount = 0;
  for (let i = userEntries.length - 1; i >= 0 && correctionCount < 3; i -= 1) {
    const u = userEntries[i];
    if (summaryBoundary > 0 && finiteTime(u.t) < summaryBoundary) continue;
    const text = singleLine(u.text);
    if (!isSubstantive(text) || SELF_CHECK_RE.test(text)) continue;
    if (!CORRECTION_RE.test(text)) continue;
    let lineText;
    if (UNRESOLVED_REF_RE.test(text)) {
      if (u.quote) {
        lineText = `老板原话纠偏：${text.slice(0, 100)}（指代来源·用户引述：${String(u.quote).slice(0, 80)}）`;
      } else {
        lineText = `[待核对] 纠偏原话含未解析指代：${text.slice(0, 100)}（用 Grep 在 §9 原日志按「${text.slice(0, 24)}」定位原话附近行核对所指）`;
      }
    } else {
      lineText = `老板原话纠偏：${text.slice(0, 120)}`;
    }
    doNotRepeat.push(singleLine(lineText));
    correctionCount += 1;
  }

  let failCountAdded = 0;
  for (const c of allCommands) {
    if (failCountAdded >= 3) break;
    if (!c.failed) continue;
    const admitted = (c.isVerify && c.failed)
      || (c.explicitErr === true && c.errTextMatch && !EXEMPT_FAIL_PROGRAMS.test(c.firstProgram));
    if (!admitted) continue;
    const recoveredLater = allCommands.some((later) => later.seq > c.seq
      && later.completed && !later.failed
      && (c.isVerify
        ? c.familyKeys.every((k) => later.familyKeys.includes(k))
        : later.familyKeys.some((k) => c.familyKeys.includes(k))));
    if (recoveredLater) continue;
    const status = commandStatusText(c);
    doNotRepeat.push(singleLine(`${c.command.slice(0, 80)} → ${status}${c.errorSnippet ? ` · 原文：${c.errorSnippet}` : ''}`).slice(0, 200));
    failCountAdded += 1;
  }

  if (compactionSummaryRaw) {
    let lessonCount = 0;
    for (const raw of compactionSummaryRaw.split('\n')) {
      if (lessonCount >= 2) break;
      const cleaned = singleLine(raw.trim().replace(/^[-*•]\s+/, ''));
      if (!cleaned || /^#/.test(raw.trim())) continue;
      if (!/教训|坑|排除/.test(cleaned)) continue;
      doNotRepeat.push(`压缩前教训：${clipAtSentence(cleaned, 160)}`);
      lessonCount += 1;
    }
  }

  const completedParts = (lastTurnEndAt > 0 ? partItems.filter((p) => p.t <= lastTurnEndAt) : partItems)
    .filter((p) => summaryBoundary <= 0 || p.t >= summaryBoundary);
  const pickedTurnIds = new Set();
  const turnSummaries = [];
  for (let i = completedParts.length - 1; i >= 0 && turnSummaries.length < 2; i -= 1) {
    const p = completedParts[i];
    if (pickedTurnIds.has(p.turnId)) continue;
    pickedTurnIds.add(p.turnId);
    if (isPreviewBroadcast(p.text)) continue;
    const text = clipCleanText(p.text, 260);
    if (text) turnSummaries.unshift(text);
  }

  const hasTodoSnapshot = lastTodosRaw !== null;
  const todoTotalCount = hasTodoSnapshot ? lastTodosRaw.length : 0;
  const openTodos = [];
  if (hasTodoSnapshot) {
    for (const item of lastTodosRaw) {
      if (!item || typeof item !== 'object') continue;
      if (item.status !== 'in_progress' && item.status !== 'pending') continue;
      openTodos.push({ title: redactSecrets(String(item.title || '')).slice(0, 120), status: item.status });
      if (openTodos.length >= 8) break;
    }
  }

  const skillsUsed = [...new Set(skillSeq)].slice(-5);
  const orientCommands = ['git status --short --branch'];
  for (let i = allCommands.length - 1; i >= 0; i -= 1) {
    const c = allCommands[i];
    if (c.completed && !c.failed && isTestLintVerificationCommand(c.command)) {
      if (!orientCommands.includes(c.command.slice(0, 120))) orientCommands.push(c.command.slice(0, 120));
      break;
    }
  }

  let lastVerifyFact = null;
  for (let i = allCommands.length - 1; i >= 0; i -= 1) {
    const c = allCommands[i];
    if (!isTestLintVerificationCommand(c.command)) continue;
    lastVerifyFact = {
      command: c.command,
      completed: c.completed === true,
      failed: c.failed === true,
      isVerify: true,
      passCount: c.passCount,
      failCount: c.failCount,
      exitCode: c.exitCode,
      time: c.time,
      resultTime: finiteTime(c.resultTime)
    };
    break;
  }

  const ledgerCandidates = [];
  const seenRuleKeys = new Set();
  for (let i = userEntries.length - 1; i >= 0; i -= 1) {
    const u = userEntries[i];
    const full = singleLine(u.fullText || u.text);
    if (!isSubstantive(full)) continue;
    for (const rawClause of String(u.fullText || u.text).split(/[\n。；;]+/)) {
      const clause = singleLine(rawClause).replace(/^(?:[-*•]\s+|\d+(?:[.)]\s+|[、]\s*))/, '').trim();
      if (!clause || /^#{1,6}(?:\s|$)/.test(clause) || isProcessAccounting(clause) || LEDGER_BACKGROUND_RE.test(clause)) continue;
      if (/[？?]\s*$/.test(clause)) continue;
      if (!HARD_RULE_RE.test(clause)) continue;
      const clean = clipCleanText(clause.replace(/`/g, "'"), 260);
      if (!clean) continue;
      const key = clean.slice(0, 60);
      if (seenRuleKeys.has(key)) continue;
      seenRuleKeys.add(key);
      ledgerCandidates.push({ text: clean, score: hardRuleScore(clean) + (STRONG_RULE_RE.test(clean) ? 2 : 0), t: finiteTime(u.t) });
    }
  }
  ledgerCandidates.sort((a, b) => b.score - a.score || b.t - a.t);
  const ledgerRuleLines = ledgerCandidates.slice(0, 24).map((x) => x.text);

  const userRequirementLines = [];
  const seenReqKeys = new Set();
  const startKey = singleLine(initialGoal).slice(0, 60);
  const goalKey = singleLine(goal).slice(0, 60);
  const unansweredKey = singleLine(unansweredLatestUser).slice(0, 60);
  for (let i = userEntries.length - 1; i >= 0 && userRequirementLines.length < 8; i -= 1) {
    const u = userEntries[i];
    const clean = singleLine(u.fullText || u.text);
    if (!isSubstantive(clean) || /[？?]\s*$/.test(clean) || isProcessAccounting(clean) || LEDGER_BACKGROUND_RE.test(clean)) continue;
    if (/^(?:做|选|按)?\s*[A-D][。.!！]?$/i.test(clean)) continue;
    const key = clean.slice(0, 60);
    if (key === startKey || key === goalKey || key === unansweredKey) continue;
    if (seenReqKeys.has(key)) continue;
    seenReqKeys.add(key);
    const text = clipCleanText(singleLine(clean).replace(/`/g, "'"), 140);
    if (text) userRequirementLines.push(text);
  }

  const commands = allCommands.slice(-8).map((c) => {
    let resultTime = 0;
    for (const b of evBashMap.values()) {
      if (b.cmdEntry === c) { resultTime = finiteTime(b.resultTime) || 0; break; }
    }
    return {
      command: c.command,
      completed: c.completed,
      failed: c.failed,
      exitCode: c.exitCode,
      isVerify: c.isVerify,
      passCount: c.passCount,
      failCount: c.failCount,
      errorSnippet: c.errorSnippet,
      time: finiteTime(c.time) || 0,
      resultTime,
      familyKeys: Array.isArray(c.familyKeys) ? c.familyKeys.slice() : []
    };
  });

  return {
    goal, initialGoal, unansweredLatestUser, constraints, decisions, doNotRepeat,
    editedFiles, referenceDocs, codeFiles, commands,
    openTodos, todoTotalCount, hasTodoSnapshot,
    compactionSummary, compactionSummaryRaw, compactionAt, compactionEventAt,
    summarySections: parseCompactionSections(compactionSummaryRaw),
    lastVerifyFact, lastCodeEditAt, lastTodoAt, lastSubstantiveUserAt,
    windowReachedHead: false, ledgerRuleLines, userRequirementLines,
    turnSummaries, skillsUsed, orientCommands,
    scanRangeText: String(scanRangeText || ''), assistantNotes: turnSummaries.slice(0, 3), skippedBadLines,
    handoffEvidence: assembleHandoffEvidence({ evUsers, evBashMap, evEdits, lastEvPlanEnter, evRealEndCount })
  };
}

const VERIFY_CMD_RES = [
  /^(?:\S*\/)?npm\s+(?:run\s+)?test(?:\s|:|$)/,
  /^(?:\S*\/)?node\s+--test\b/,
  /^(?:npx\s+)?(?:vitest|jest|pytest|mocha)(?:\s|$)/,
  /^(?:python3?)\s+-m\s+(?:pytest|unittest)\b/,
  /^(?:go|cargo|mvn)\s+test\b/,
  /^(?:\S*\/)?npm\s+run\s+(?:lint|typecheck|type-check|build)(?:\s|:|$)/,
  /^(?:\S*\/)?(?:eslint|tsc)(?:\s|$)/,
  /^(?:\S*\/)?git\s+commit\b/
];

export function isVerificationCommand(command) {
  const raw = String(command || '').trim();
  if (!raw) return false;
  const segments = raw.split(/&&|\|\||[;|]/);
  for (const seg of segments) {
    const clean = seg.trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)+/, '').replace(/^npx\s+/, 'npx ');
    if (!clean) continue;
    if (clean.startsWith('npx ')) {
      const sub = clean.slice(4).trim();
      if (/^(?:vitest|jest|pytest|mocha)(?:\s|$)/.test(sub)) return true;
    }
    if (VERIFY_CMD_RES.some((re) => re.test(clean))) return true;
    if (/^(?:\S*\/)?(?:npx\s+)?(?:eslint|tsc)(?:\s|$)/.test(clean)) return true;
  }
  return false;
}

const TEST_LINT_SEG_RES = [
  /^(?:\S*\/)?npm\s+(?:run\s+)?test(?:\s|:|$)/,
  /^(?:\S*\/)?node\s+--test\b/,
  /^(?:vitest|jest|pytest|mocha)(?:\s|$)/,
  /^(?:python3?)\s+-m\s+(?:pytest|unittest)\b/,
  /^(?:go|cargo|mvn)\s+test\b/,
  /^(?:\S*\/)?npm\s+run\s+(?:lint|typecheck|type-check)(?:\s|:|$)/,
  /^(?:\S*\/)?(?:eslint|tsc)(?:\s|$)/
];

function isTestLintVerificationCommand(command) {
  const raw = String(command || '').trim();
  if (!raw || !isVerificationCommand(raw)) return false;
  for (const seg of raw.split(/&&|\|\||[;|]/)) {
    const clean = seg.trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)+/, '');
    if (!clean) continue;
    const body = clean.startsWith('npx ') ? clean.slice(4).trim() : clean;
    if (TEST_LINT_SEG_RES.some((re) => re.test(clean) || re.test(body))) return true;
  }
  return false;
}

export function computeTurnVerificationSignal(text) {
  const lines = String(text || '').split('\n');
  const pendingVerify = new Map();
  let lastVerifyOk = false;

  for (const line of lines) {
    if (!line || !EXTRACT_HINT_RE.test(line)) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (!obj || typeof obj !== 'object') continue;

    if (obj.type === 'turn.prompt') {
      const orig = obj.origin && typeof obj.origin === 'object' ? obj.origin.kind : undefined;
      if (orig == null || orig === 'user') {
        lastVerifyOk = false;
        pendingVerify.clear();
      }
      continue;
    }

    if (obj.type === 'context.append_message') {
    const message = obj.message && typeof obj.message === 'object' ? obj.message : {};
    if (message.role !== 'user') continue;
    const originKind = message.origin && typeof message.origin === 'object' ? message.origin.kind : undefined;
    if (originKind === 'user') {
      lastVerifyOk = false;
      pendingVerify.clear();
    } else if (originKind === undefined || originKind === null) {
      const raw = textOf(message.content).trim();
      if (raw && !raw.startsWith('<') && !REMINDER_RE.test(raw)) {
        lastVerifyOk = false;
        pendingVerify.clear();
      }
    }
    continue;
  }
  if (obj.type !== 'context.append_loop_event') continue;
    const ev = obj.event && typeof obj.event === 'object' ? obj.event : {};
    if (ev.type === 'tool.call') {
      const name = String(ev.name || ev.toolName || '');
      const callId = ev.toolCallId !== undefined && ev.toolCallId !== null ? String(ev.toolCallId) : '';
      if (name !== 'Bash' || !callId) continue;
      const args = parseArgs(ev.args ?? ev.arguments);
      if (isVerificationCommand(typeof args.command === 'string' ? args.command : '')) {
        pendingVerify.set(callId, true);
      }
    } else if (ev.type === 'tool.result') {
      const callId = ev.toolCallId !== undefined && ev.toolCallId !== null ? String(ev.toolCallId) : '';
      if (!callId || !pendingVerify.has(callId)) continue;
      pendingVerify.delete(callId);
      const r = ev.result;
      const outText = typeof r === 'string' ? r : (r && typeof r?.output === 'string' ? r.output : '');
      const explicitErr = Boolean(r && typeof r === 'object' && (r.isError === true || r.is_error === true));
      const failed = explicitErr || Boolean(FAIL_EXIT_RE.exec(outText)) || (passFailCounts(outText).failCount > 0);
      lastVerifyOk = !failed;
    }
  }

  return lastVerifyOk;
}

function cleanList(arr, maxItems, maxItemChars) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const item of arr) {
    const s = redactSecrets(typeof item === 'string' ? item : String(item ?? '')).trim().slice(0, maxItemChars);
    if (s) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function cleanSummarySections(raw) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    goal: typeof obj.goal === 'string' ? obj.goal : '',
    done: typeof obj.done === 'string' ? obj.done : '',
    next: typeof obj.next === 'string' ? obj.next : '',
    todo: Array.isArray(obj.todo) ? obj.todo.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : []
  };
}

function expandSummaryLines(sectionText, maxLen = 260) {
  const out = [];
  for (const raw of contentLinesOutsideFences(sectionText)) {
    const trimmed = raw.trim();
    if (!trimmed || /^#{1,6}\s/.test(trimmed)) continue;
    const cleaned = singleLine(trimmed).replace(/`/g, "'");
    if (!cleaned) continue;
    for (const piece of splitClauseLines(cleaned, maxLen)) {
      const cleanPiece = cleanSummaryClausePiece(piece);
      if (cleanPiece && !isProcessAccounting(cleanPiece)) out.push(cleanPiece);
    }
  }
  return out;
}

function extractSummaryMainline(goalText) {
  const lines = expandSummaryLines(goalText, 180);
  if (!lines.length) return '';
  const preferred = lines.find((l) => /当前执行的任务|主任务/.test(l));
  return clipAtSentence(preferred || lines[0], 180);
}

function buildSummaryFallbackLines(summaryText) {
  const candidates = [];
  for (const raw of contentLinesOutsideFences(summaryText)) {
    const trimmed = raw.trim();
    if (!trimmed || /^#{1,6}\s/.test(trimmed)) continue;
    const cleaned = singleLine(trimmed).replace(/`/g, "'");
    if (!cleaned) continue;
    for (const piece of splitClauseLines(cleaned, 260)) {
      const cleanPiece = cleanSummaryClausePiece(piece);
      if (!cleanPiece || isProcessAccounting(cleanPiece)) continue;
      candidates.push({ text: cleanPiece, score: hardRuleScore(cleanPiece) });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates.map((x) => x.text);
}

const SUMMARY_BASELINE_SIGNAL_RE = /(?:\bpass\s+\d+\b|\b\d+\s+passed\b|\d+\s*(?:项|个|条)\s*(?:测试|用例)?\s*(?:全部|均|已)?\s*通过|\d+\s*通过(?:$|[\s，,。；;/])|lint[^\n。；]{0,20}(?:通过|0\s*(?:警告|错误|warnings?|errors?))|(?:已安装|已实装|实装|安装|已部署)[^\n。；]{0,40}(?:载荷|v=|\d+\.\d+\.\d+))/i;
const SUMMARY_BASELINE_EXCLUDE_RE = /^(?:\d+(?:\s*[-–—~]\s*\d+)?)\s*行|若|如果|要求|hook\s*闸|Stop\s*闸|闸逻辑|未通过|未全部通过|未完全通过|未能通过|未能全部通过|不通过|不完全通过|没通过|没有通过|没有完全通过|没有全部通过|没能通过|无法通过|无法全部通过|尚未通过|(?:未|尚未)(?:实装|安装|部署)|(?:实装|安装|部署)失败|没有成功|没有完全成功|没有完成|没有完全完成|没能成功|没能完成|没成功|没完成|未成功|未完成|尚未成功|尚未完成|\bpass\s+0\b|\b0\s+passed\b|\b0\s*通过|\bfail\s*[1-9]\d*\b|\b[1-9]\d*\s+failed\b/i;

function summaryDoneLines(doneText) {
  const out = [];
  for (const raw of contentLinesOutsideFences(doneText)) {
    const trimmed = raw.trim();
    if (!trimmed || /^#{1,6}\s/.test(trimmed)) continue;
    const cleaned = singleLine(trimmed.replace(/^[-*•]\s+/, '')).replace(/`/g, "'");
    if (!cleaned) continue;
    const body = cleaned.replace(/^\d+[.)、]\s*/, '');
    if (SUMMARY_BASELINE_EXCLUDE_RE.test(body) || !SUMMARY_BASELINE_SIGNAL_RE.test(body)) continue;
    out.push(clipAtSentence(cleaned, 200));
    if (out.length >= 3) break;
  }
  return out;
}

function firstSummaryStep(nextText) {
  for (const raw of contentLinesOutsideFences(nextText)) {
    const cleaned = singleLine(raw.trim().replace(/^\s*(?:#{1,6}\s+|[-*•]\s+|\d+[.)、]\s*)/, '')).replace(/`/g, "'");
    if (cleaned) return clipAtSentence(cleaned, 180);
  }
  return '';
}

function normalizeLastVerifyFact(rawF) {
  const build = (f) => {
    const cmd = singleLine(String(f.command ?? '')).replace(/`/g, "'").slice(0, 140);
    if (!cmd || !isTestLintVerificationCommand(cmd)) return null;
    return {
      command: cmd,
      completed: f.completed === true,
      failed: f.failed === true,
      isVerify: true,
      passCount: f.passCount ?? null,
      failCount: f.failCount ?? null,
      exitCode: Number.isInteger(f.exitCode) ? f.exitCode : null,
      time: Number.isFinite(Number(f.time)) ? Number(f.time) : 0,
      resultTime: Number.isFinite(Number(f.resultTime)) ? Number(f.resultTime) : 0
    };
  };
  if (rawF.lastVerifyFact && typeof rawF.lastVerifyFact === 'object') {
    const normalized = build(rawF.lastVerifyFact);
    if (normalized) return normalized;
  }
  if (Array.isArray(rawF.commands)) {
    for (let i = rawF.commands.length - 1; i >= 0; i -= 1) {
      const c = rawF.commands[i];
      if (!c || typeof c !== 'object' || c.isVerify !== true) continue;
      const normalized = build(c);
      if (normalized) return normalized;
    }
  }
  return null;
}

function safeCommandText(cmd) {
  return singleLine(String(cmd ?? '')).replace(/`/g, "'").slice(0, 140);
}

function safePathText(p) {
  return singleLine(String(p ?? '')).replace(/`/g, "'").slice(0, 260);
}

export function buildHandoffDraft(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const rawF = opts.facts && typeof opts.facts === 'object' ? opts.facts : {};
  const sessionTitle = redactSecrets(String(opts.sessionTitle ?? '')).slice(0, 200);
  const sessionId = redactSecrets(String(opts.sessionId ?? '')).slice(0, 120);
  const rawWp = redactSecrets(String(opts.wirePath ?? ''));
  const wireDisplay = !rawWp
    ? '未定位到原会话 wire 文件（可按会话 ID 在左栏会话列表找到原会话）'
    : (rawWp.length > 300 ? `${rawWp.slice(0, 140)}…${rawWp.slice(-159)}` : rawWp);
  const generatedAt = opts.generatedAt ?? rawF.generatedAt;

  const rawSummaryCandidates = [rawF.compactionSummaryRaw, rawF.compactionSummary].filter((v) => typeof v === 'string' && v.trim());
  const summaryText = rawSummaryCandidates.length ? redactSecrets(rawSummaryCandidates[0]).trim().slice(0, 20_000) : '';
  const providedSections = rawF.summarySections && typeof rawF.summarySections === 'object' && !Array.isArray(rawF.summarySections)
    ? cleanSummarySections(rawF.summarySections)
    : null;
  const providedHasContent = Boolean(providedSections && (providedSections.goal || providedSections.done || providedSections.next || providedSections.todo.length));
  const summarySections = providedHasContent ? providedSections : parseCompactionSections(summaryText);
  const hasSummary = Boolean(summaryText) || providedHasContent;
  const effectiveSummaryText = summaryText || String(rawF.compactionSummary ?? rawF.compactionSummaryRaw ?? '');

  const compactionAt = Number(rawF.compactionAt) || 0;
  const compactionEventAt = Number(rawF.compactionEventAt) || 0;
  const windowReachedHead = rawF.windowReachedHead === true;
  const lastCodeEditAt = Number(rawF.lastCodeEditAt) || 0;
  const lastTodoAt = Number(rawF.lastTodoAt) || 0;
  const lastSubstantiveUserAt = Number(rawF.lastSubstantiveUserAt) || 0;
  const lastVerifyFact = normalizeLastVerifyFact(rawF);

  const initialGoal = clipCleanText(redactSecrets(singleLine(String(rawF.initialGoal ?? ''))), 200);
  const goal = clipCleanText(redactSecrets(singleLine(String(rawF.goal ?? ''))), 200);
  const unanswered = clipCleanText(redactSecrets(singleLine(String(rawF.unansweredLatestUser ?? ''))), 200);
  const constraints = cleanList(rawF.constraints, 6, 100);
  const decisions = cleanList(rawF.decisions, 8, 180);
  const doNotRepeat = cleanList(rawF.doNotRepeat, 8, 200);
  const turnSummaries = cleanList(rawF.turnSummaries, 3, 260).filter((s) => !isPreviewBroadcast(s)).slice(-2);
  const skillsUsed = cleanList(rawF.skillsUsed, 5, 60);
  const referenceDocs = dedupePathsPreferAbs(cleanList(rawF.referenceDocs, 6, 260).map(safePathText).filter(Boolean)).slice(0, 6);
  const refSet = new Set(referenceDocs);
  const rawCode = Array.isArray(rawF.codeFiles) ? rawF.codeFiles : rawF.editedFiles;
  const codeFiles = dedupePathsPreferAbs(cleanList(rawCode, 24, 260).map(safePathText).filter(Boolean))
    .filter((p) => p && !refSet.has(p) && !referenceDocs.some((d) => d.endsWith('/' + p) || p.endsWith('/' + d)))
    .slice(0, 12);
  const ledgerRuleLines = cleanList(rawF.ledgerRuleLines, 24, 260);
  const userRequirementLines = cleanList(rawF.userRequirementLines, 8, 140);

  const openTodos = [];
  if (Array.isArray(rawF.openTodos)) {
    for (const item of rawF.openTodos) {
      if (!item || typeof item !== 'object') continue;
      const title = redactSecrets(String(item.title || '')).slice(0, 120).trim();
      if (!title) continue;
      openTodos.push({ title, status: item.status === 'in_progress' ? 'in_progress' : 'pending' });
      if (openTodos.length >= 8) break;
    }
  }
  const hasTodoSnapshot = rawF.hasTodoSnapshot === true;
  const todoTotalCount = Number.isFinite(Number(rawF.todoTotalCount)) ? Number(rawF.todoTotalCount) : openTodos.length;
  const summaryTodoItems = summarySections.todo || [];

  const ledgerBase2 = (windowReachedHead && compactionEventAt === 0)
    ? '会话尚未压缩，无官方压缩摘要；以下硬口径为本地从用户原话抽取（非语义归纳）。'
    : (compactionEventAt > 0
      ? '窗口内检测到压缩事件但无可用官方摘要；以下为本地抽取（非语义归纳）。'
      : '当前扫描窗口内未读取到官方压缩摘要（深读未达文件头，不能确认全会话未压缩）；以下为本地抽取（非语义归纳）。');
  const summaryBase2 = '仓库 AGENTS.md 与项目规范会自动加载，不在此重复。\n以下前情基线来自官方最近一次压缩总结（本地复用，非本次调模型生成）。';

  const secTitles = [
    '## 1. 任务目标与最新要求',
    '## 2. 前情摘要与硬约束',
    '## 3. 已定决策（不再重问）',
    '## 4. 防重蹈与失败教训',
    '## 5. 真实进度与验证结论（按实物标记）',
    '## 6. 未完成事项与下一步（只承接已确认指令）',
    '## 7. 关键文件与文档引用（按路径按需读取，不复制全文）',
    '## 8. 接续技能与开工先核验',
    '## 9. 原会话回查指针（按需 grep，勿全文读入）'
  ];

  const secBases = [
    '',
    hasSummary ? summaryBase2 : `${ledgerBase2}\n仓库 AGENTS.md 与项目规范会自动加载，不在此重复。`,
    decisions.length ? '' : (hasSummary ? '本阶段无压缩后新增弹窗拍板（压缩前已定口径见第 2 节）。' : '窗口内未记录有效拍板。'),
    doNotRepeat.length ? '' : '未提取到未消除的失败命令记录。',
    'git 实时未提交状态未在本地读取（交接稿生成不执行 shell、不调接口），请按第 8 节 git status 现场核验。',
    '',
    (referenceDocs.length || codeFiles.length) ? '' : '窗口内未记录 Edit/Write 文件改动。',
    '开工前先运行核对：`git status --short --branch`（先核对分支与工作区现场再改码）。',
    (() => {
      const lines9 = [
        `- 原会话标题：${sessionTitle || '（未命名）'}`,
        `- 会话 ID：${sessionId || '（未知）'}`,
        `- 主代理日志路径：${wireDisplay}`,
        `- 已扫描范围：${String(rawF.scanRangeText || '').slice(0, 120) || '本次读取窗口内'}`
      ];
      if (compactionAt > 0 || (!hasSummary && compactionEventAt > 0)) {
        lines9.push(`- 最近压缩时间：${formatDateLocal(hasSummary ? compactionAt : compactionEventAt)}`);
      }
      if (!hasSummary) {
        if (windowReachedHead && compactionEventAt === 0) lines9.push('- 会话状态：尚未压缩（无官方压缩摘要，本文为本地抽取）');
        else if (!windowReachedHead && compactionEventAt === 0) lines9.push('- 会话状态：当前扫描窗口内未读取到官方压缩摘要（深读未达文件头，不能确认全会话未压缩）');
      }
      const hasCompactionPointer = hasSummary ? compactionAt > 0 : compactionEventAt > 0;
      lines9.push(hasCompactionPointer
        ? '- 回查方法：用 Grep 在该文件按 context.apply_compaction 或关键词定位行号后按行只读（勿全文读入）；上方引用文档优先读最新版'
        : '- 回查方法：用 Grep 在该文件按 turn.prompt 或关键词定位行号后按行只读（勿全文读入）；上方引用文档优先读最新版');
      if (compactionAt > 0) {
        lines9.push(`- 硬口径速查：可 Grep \`context.apply_compaction\` 定位最近压缩时间（${formatDateLocal(compactionAt)}）所在行的 summary 字段全文`);
      }
      return lines9.filter(Boolean).join('\n');
    })()
  ];

  const topBlock = `# 工作交接文档\n\n生成时间：${formatDateLocal(generatedAt)}（写入时为本地实测快照，仓库状态可能已变）· 纯本地整理，未消耗模型额度。接续前请先执行第 8 节核验命令核对现场，不要重做已完成工作。`;

  const groups = {
    unanswered_and_goal: [],
    user_changes: [],
    last_verify: [],
    immediate_next: [],
    hard_rules: [],
    decisions: [],
    lessons: [],
    orient_skills: [],
    sec5_conclusions: [],
    todo_items: [],
    soft_context: [],
    files: []
  };

  const mainline = hasSummary ? extractSummaryMainline(summarySections.goal || '') : '';
  const hasDistinctUnanswered = Boolean(unanswered)
    && !sameInstructionText(unanswered, initialGoal)
    && !(mainline && sameInstructionText(unanswered, mainline));
  if (hasDistinctUnanswered) groups.unanswered_and_goal.push(`- **尚未回答的最新用户指令**：${unanswered}`);
  if (hasSummary) {
    if (mainline) groups.unanswered_and_goal.push(`- 任务主线（据最近压缩总结）：${mainline}`);
    else if (initialGoal) groups.unanswered_and_goal.push(`- 窗口内最早记录目标：${initialGoal}`);
    if (goal && !sameInstructionText(goal, mainline) && !(hasDistinctUnanswered && sameInstructionText(goal, unanswered))) groups.unanswered_and_goal.push(`- 最新要求：${goal}`);
    if (!groups.unanswered_and_goal.some((l) => l.includes('目标') || l.includes('主线') || l.includes('最新要求'))) {
      groups.unanswered_and_goal.push('- 任务目标：请结合回查指针与现场核对确认（窗口内未提取到完整实质目标句）。');
    }
  } else {
    if (initialGoal) {
      groups.unanswered_and_goal.push(windowReachedHead
        ? `- 会话起点目标：${initialGoal}`
        : `- 窗口内最早记录目标：${initialGoal}（深读未达文件头，更早目标见第 9 节回查）`);
    }
    if (goal && !sameInstructionText(goal, initialGoal) && !(hasDistinctUnanswered && sameInstructionText(goal, unanswered))) groups.unanswered_and_goal.push(`- 最新要求：${goal}`);
    if (!initialGoal && !goal && !unanswered) {
      groups.unanswered_and_goal.push('- 任务目标：请结合回查指针与现场核对确认（窗口内未提取到完整实质目标句）。');
    }
    for (const line of userRequirementLines) groups.user_changes.push(`- 中途追加要求（用户原话）：${line}`);
  }

  if (hasSummary) {
    const goalSummary = summarySections.goal || '';
    const sectionLines = goalSummary ? expandSummaryLines(goalSummary, 260) : buildSummaryFallbackLines(effectiveSummaryText);
    const hard = sectionLines.filter((l) => HARD_RULE_RE.test(l) && !/[:：]\s*$/.test(l));
    const soft = sectionLines.filter((l) => !HARD_RULE_RE.test(l));
    const seenStats = new Set();
    for (const line of hard) {
      if (seenStats.has(line.slice(0, 60))) continue;
      seenStats.add(line.slice(0, 60));
      groups.hard_rules.push(`- ${line}`);
    }
    for (const c of constraints) {
      const clipped = cleanSummaryClausePiece(clipAtSentence(c, 120));
      if (!clipped || seenStats.has(clipped.slice(0, 60))) continue;
      seenStats.add(clipped.slice(0, 60));
      groups.hard_rules.push(`- ${clipped}`);
    }
    for (const line of soft) {
      if (seenStats.has(line.slice(0, 60))) continue;
      seenStats.add(line.slice(0, 60));
      groups.soft_context.push(`- ${line}`);
    }
  } else {
    const keptRuleKeys = [];
    const pushLedgerRule = (rawLine) => {
      const clean = cleanSummaryClausePiece(rawLine);
      if (!clean || LEDGER_BACKGROUND_RE.test(clean) || /^#{1,6}(?:\s|$)/.test(clean)) return;
      const cmpKey = clean.replace(/…+\s*$/, '').trim();
      if (!cmpKey || keptRuleKeys.some((k) => k === cmpKey || (Math.min(k.length, cmpKey.length) >= 20 && (k.includes(cmpKey) || cmpKey.includes(k))))) return;
      keptRuleKeys.push(cmpKey);
      groups.hard_rules.push(`- ${clean}`);
    };
    for (const line of ledgerRuleLines) pushLedgerRule(line);
    for (const c of constraints) pushLedgerRule(clipAtSentence(c, 120));
  }

  for (const d of decisions) groups.decisions.push(`- ${d}`);
  for (const r of doNotRepeat) groups.lessons.push(`- ${r}`);

  if (lastVerifyFact) {
    const fact = lastVerifyFact;
    let note = '';
    const verifyAt = Number(fact.resultTime) || fact.time;
    if (lastCodeEditAt > verifyAt && verifyAt > 0) note = '（验证后又有代码文件改动，需重跑确认）';
    else if (fact.completed && !fact.failed) note = '（其后无新的代码文件改动记录）';
    groups.last_verify.push(`- [已核实] 最近一次验证：\`${safeCommandText(fact.command)}\` → ${commandStatusText(fact)}${note}`);
  }
  if (hasSummary) {
    for (const line of summaryDoneLines(summarySections.done)) {
      groups.last_verify.push(`- [压缩前已验证基线] ${line}`);
    }
  } else if (hasTodoSnapshot && lastTodoAt > 0) {
    const staleNote = lastTodoAt <= lastSubstantiveUserAt ? '（早于最新用户指令，仅供参考）' : '';
    groups.last_verify.push(`- [已核实] Todo 快照（${formatDateLocal(lastTodoAt)}）：共 ${todoTotalCount} 项，${openTodos.length} 项未完成${staleNote}`);
  }

  const todoIsCurrent = hasSummary
    ? (Math.max(lastTodoAt, summaryTodoItems.length ? compactionAt : 0) > lastSubstantiveUserAt)
    : (hasTodoSnapshot && lastTodoAt > lastSubstantiveUserAt);
  const pickFirstOpenTodo = (items) => items.find((t) => t.status === 'in_progress') || items[0] || null;
  let immediate = '';
  let immediateFromTodo = false;
  let todoDisplay = [];
  let todoDisplayFromSummary = false;
  const summaryToolTodoObjs = openTodos.map((t) => ({ title: t.title, status: t.status }));
  const summaryTodoObjs = summaryTodoItems.map((t) => ({ title: t, status: 'pending' }));
  const currentLedgerTodoObjs = (hasTodoSnapshot && lastTodoAt > lastSubstantiveUserAt) ? openTodos : [];

  if (hasDistinctUnanswered && !todoIsCurrent) {
    immediate = `优先处理尚未回答的最新用户指令：${unanswered}`;
  } else if (hasSummary) {
    if (todoIsCurrent) {
      const toolNewer = lastTodoAt >= compactionAt;
      let pick = null;
      if (toolNewer && summaryToolTodoObjs.length) {
        pick = pickFirstOpenTodo(summaryToolTodoObjs);
        todoDisplay = summaryToolTodoObjs;
        todoDisplayFromSummary = false;
      } else if (!toolNewer && summaryTodoObjs.length) {
        pick = pickFirstOpenTodo(summaryTodoObjs);
        todoDisplay = summaryTodoObjs;
        todoDisplayFromSummary = true;
      } else if (!summaryTodoItems.length && summaryToolTodoObjs.length) {
        pick = pickFirstOpenTodo(summaryToolTodoObjs);
        todoDisplay = summaryToolTodoObjs;
        todoDisplayFromSummary = false;
      }
      if (pick) {
        immediate = `继续当前待办：${pick.title}`;
        immediateFromTodo = true;
      }
    }
    if (!immediate) {
      const firstStep = firstSummaryStep(summarySections.next);
      if (firstStep) immediate = `参考最近摘要计划步骤：${firstStep}`;
      else if (todoIsCurrent && hasTodoSnapshot) immediate = '当前 Todo 清单已全部完成（快照晚于最新指令）；请核对第 1 节最新要求推进，不自行发明新需求';
      else immediate = '未提取到可靠待办快照；请核对第 1 节目标与原会话回查指针后再行动';
    }
  } else {
    if (todoIsCurrent && summaryToolTodoObjs.length) {
      const pick = pickFirstOpenTodo(summaryToolTodoObjs);
      if (pick) {
        immediate = `继续当前待办：${pick.title}`;
        immediateFromTodo = true;
        todoDisplay = summaryToolTodoObjs;
        todoDisplayFromSummary = false;
      }
    }
    if (!immediate) {
      if (todoIsCurrent && hasTodoSnapshot && todoTotalCount > 0) {
        immediate = '当前 Todo 清单已全部完成（快照晚于最新指令）；请核对第 1 节最新要求推进，不自行发明新需求';
      } else {
        immediate = '未提取到可靠待办快照；请核对第 1 节目标与原会话回查指针后再行动';
      }
    }
  }

  if (!hasDistinctUnanswered && !immediateFromTodo) {
    todoDisplay = [];
  }
  if (hasDistinctUnanswered && todoIsCurrent) {
    if (hasSummary) {
      const toolNewer = lastTodoAt >= compactionAt;
      if (toolNewer) {
        todoDisplay = summaryToolTodoObjs;
        todoDisplayFromSummary = false;
      } else if (summaryTodoObjs.length) {
        todoDisplay = summaryTodoObjs;
        todoDisplayFromSummary = true;
      } else {
        todoDisplay = summaryToolTodoObjs;
        todoDisplayFromSummary = false;
      }
    } else {
      todoDisplay = currentLedgerTodoObjs;
      todoDisplayFromSummary = false;
    }
  } else if (hasDistinctUnanswered) {
    todoDisplay = [];
  }
  if (!immediateFromTodo && !hasDistinctUnanswered) todoDisplay = [];

  groups.immediate_next.push(`**立即下一步**：${immediate}`.slice(0, 300));
  if (todoDisplay.length) {
    todoDisplay.slice(0, 6).forEach((item, idx) => {
      const tag = todoDisplayFromSummary || item.status !== 'in_progress' ? '待办' : '进行中';
      groups.todo_items.push(`${idx + 1}. [${tag}] ${item.title}`);
    });
  }

  for (const s of turnSummaries) groups.sec5_conclusions.push(`- [助手自述·供核对] ${s}`);

  if (skillsUsed.length) groups.orient_skills.push(`- 建议加载技能：${skillsUsed.join('、')}`);
  const orientExtra = cleanList(rawF.orientCommands, 6, 120).filter((c) => c !== 'git status --short --branch' && isTestLintVerificationCommand(c)).slice(0, 2).map(safeCommandText);
  for (const c of orientExtra) groups.orient_skills.push(`- 建议先跑测试核对：\`${c}\`（先核对现场，未重跑前不得声称通过）`);

  for (const p of codeFiles) groups.files.push(`- [代码] \`${p}\``);
  for (const p of referenceDocs) groups.files.push(`- [文档] \`${p}\``);

  const bodyMap = secBases.map(() => []);
  const computeTotal = () => {
    let total = topBlock.length + 2;
    for (let i = 0; i < secTitles.length; i += 1) {
      total += secTitles[i].length + 2 + secBases[i].length + 2;
      for (const line of bodyMap[i]) total += line.length + 1;
    }
    return total;
  };
  let usedChars = computeTotal();

  for (const step of PACK_ORDER) {
    const lines = groups[step.group] || [];
    let groupChars = 0;
    for (const raw of lines) {
      const line = singleLine(raw);
      if (!line) continue;
      if (groupChars + line.length > step.cap) continue;
      const extra = (bodyMap[step.sec].length > 0 ? 1 : 0) + line.length;
      if (usedChars + extra > MAX_HANDOFF_CHARS) continue;
      bodyMap[step.sec].push(line);
      usedChars += extra;
      groupChars += line.length;
    }
  }

  const out = [topBlock, ...secTitles.map((t, i) => {
    const baseText = secBases[i] || '';
    const bodyText = bodyMap[i].join('\n');
    const mid = [baseText, bodyText].filter(Boolean).join('\n');
    return mid ? `${t}\n\n${mid}` : t;
  })].join('\n\n');

  const cleanOut = redactSecrets(out);
  return cleanOut.length > MAX_HANDOFF_CHARS ? cleanOut.slice(0, MAX_HANDOFF_CHARS - 1) + '…' : cleanOut;
}

function assembleHandoffEvidence({ evUsers, evBashMap, evEdits, lastEvPlanEnter, evRealEndCount }) {
  let latestIdx = -1;
  for (let i = evUsers.length - 1; i >= 0; i -= 1) {
    if (evUsers[i].selfOk && isSubstantive(singleLine(evUsers[i].text))) { latestIdx = i; break; }
  }
  const lastU = latestIdx >= 0 ? evUsers[latestIdx] : null;
  const latestUser = lastU
    ? { text: clipCleanText(lastU.text, 1200), promptId: lastU.promptId, time: lastU.time, unanswered: Boolean(lastU.time > 0 && lastU.endCountAtPush === evRealEndCount) }
    : null;
  const userQuotes = [];
  for (let i = latestIdx - 1; i >= 0 && userQuotes.length < 2; i -= 1) {
    const u = evUsers[i];
    const s = singleLine(u.text);
    if (!u.selfOk || !s || !isSubstantive(s) || /^</.test(s) || /[？?]\s*$/.test(s)) continue;
    if (/^(?:做|选|按)?\s*[A-D][。.!！]?$/i.test(s)) continue;
    userQuotes.push({ text: clipCleanText(s, 240), promptId: u.promptId, time: u.time });
  }
  const bashItems = [];
  for (const b of evBashMap.values()) {
    if (!b.cmdEntry || !b.cmdEntry.completed || !b.callOk || !b.resultOk) continue;
    bashItems.push(b);
  }
  bashItems.sort((a, b) => a.cmdEntry.seq - b.cmdEntry.seq);
  const toOut = (b) => ({
    toolCallId: b.id,
    time: b.time,
    resultTime: b.resultTime,
    command: clipCleanText(singleLine(b.rawCmd).replace(/`/g, "'"), 260),
    isVerify: Boolean(b.cmdEntry.isVerify),
    completed: b.cmdEntry.completed === true,
    failed: b.cmdEntry.failed === true,
    exitCode: Number.isInteger(b.cmdEntry.exitCode) ? b.cmdEntry.exitCode : null,
    passCount: b.cmdEntry.passCount ?? null,
    failCount: b.cmdEntry.failCount ?? null,
    errorSnippet: String(b.cmdEntry.errorSnippet || ''),
    familyKeys: Array.isArray(b.cmdEntry.familyKeys) ? b.cmdEntry.familyKeys.slice() : [],
    grep: b.id
  });
  let lastStrict = null;
  for (let i = bashItems.length - 1; i >= 0; i -= 1) {
    if (isTestLintVerificationCommand(bashItems[i].rawCmd)) { lastStrict = bashItems[i]; break; }
  }
  const unrecVerify = bashItems.filter((b) => b.cmdEntry.failed && b.cmdEntry.isVerify
    && !bashItems.some((later) => later.cmdEntry.seq > b.cmdEntry.seq && later.cmdEntry.completed && !later.cmdEntry.failed
      && b.cmdEntry.familyKeys.every((k) => later.cmdEntry.familyKeys.includes(k)))).reverse();
  const orderedCmds = [];
  const seenCid = new Set();
  for (const item of [lastStrict, ...unrecVerify]) {
    if (!item || seenCid.has(item.id)) continue;
    seenCid.add(item.id);
    orderedCmds.push(toOut(item));
    if (orderedCmds.length >= 5) break;
  }
  let activePlan = null;
  if (lastEvPlanEnter && lastEvPlanEnter.selfOk) {
    activePlan = { path: '', planId: lastEvPlanEnter.id, toolCallId: '', time: lastEvPlanEnter.time, existsChecked: false };
  } else {
    for (let i = evEdits.length - 1; i >= 0; i -= 1) {
      const e = evEdits[i];
      if (e.path.includes('/plans/') && e.path.endsWith('.md')) {
        activePlan = { path: e.path, planId: '', toolCallId: e.toolCallId, time: e.time, existsChecked: false };
        break;
      }
    }
  }
  const keyFiles = [];
  const seenKf = new Set();
  for (let i = evEdits.length - 1; i >= 0 && keyFiles.length < 3; i -= 1) {
    const e = evEdits[i];
    if (!e.selfOk || !e.path || seenKf.has(e.path)) continue;
    if (!e.path.startsWith('/') || e.path.startsWith('/tmp/') || e.path.startsWith('/private/tmp/')) continue;
    if (/\.md$/i.test(e.path) || e.path.includes('/plans/')) continue;
    seenKf.add(e.path);
    keyFiles.push({ path: e.path, toolCallId: e.toolCallId, time: e.time, existsChecked: false });
  }
  return {
    latestUser, userQuotes, commands: orderedCmds, activePlan, keyFiles,
    git: { cwd: '', root: '', branch: '', head: '', headVerified: false, gitStatus: 'not-read' }
  };
}
