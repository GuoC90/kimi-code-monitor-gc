import { MAX_HANDOFF_CHARS, redactSecrets, commandStatusText } from './handoff-draft.js';

export { MAX_HANDOFF_CHARS };

function finiteNum(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clipCardText(text, maxLen) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!s || s.length <= maxLen) return s;
  const cut = s.slice(0, Math.max(20, maxLen - 1));
  const minPos = Math.floor(maxLen * 0.5);
  let cutAt = -1;
  const sentence = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('；'), cut.lastIndexOf(';'));
  if (sentence >= minPos) {
    cutAt = sentence + 1;
  } else {
    for (const ch of ['，', ',', '、', ' ']) {
      const i = cut.lastIndexOf(ch);
      if (i > cutAt && i >= minPos) cutAt = ch === ' ' ? i : i + 1;
    }
    if (cutAt < minPos) cutAt = maxLen - 1;
  }
  return cut.slice(0, cutAt).replace(/[：:、，,；;\s]+$/g, '') + '…';
}

export function normalizeHandoffEvidence(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  let latestUser = null;
  if (src.latestUser && typeof src.latestUser === 'object' && typeof src.latestUser.text === 'string' && src.latestUser.text.trim()) {
    latestUser = {
      text: clipCardText(src.latestUser.text, 1200),
      promptId: String(src.latestUser.promptId || '').slice(0, 120),
      time: finiteNum(src.latestUser.time, 0),
      unanswered: src.latestUser.unanswered === true
    };
  }
  const userQuotes = (Array.isArray(src.userQuotes) ? src.userQuotes : [])
    .filter((it) => it && typeof it === 'object' && typeof it.text === 'string' && it.text.trim())
    .slice(0, 2)
    .map((it) => ({ text: clipCardText(it.text, 240), promptId: String(it.promptId || '').slice(0, 120), time: finiteNum(it.time, 0) }));
  const commands = (Array.isArray(src.commands) ? src.commands : [])
    .filter((it) => it && typeof it === 'object' && typeof it.toolCallId === 'string' && it.toolCallId.trim() && typeof it.command === 'string' && it.command.trim())
    .slice(0, 5)
    .map((it) => ({
      toolCallId: it.toolCallId.trim().slice(0, 120),
      time: finiteNum(it.time, 0),
      resultTime: finiteNum(it.resultTime, 0),
      command: clipCardText(it.command.replace(/`/g, "'"), 240),
      isVerify: it.isVerify === true,
      completed: it.completed === true,
      failed: it.failed === true,
      exitCode: Number.isInteger(it.exitCode) ? it.exitCode : null,
      passCount: it.passCount !== null && it.passCount !== undefined && Number.isFinite(Number(it.passCount)) ? Number(it.passCount) : null,
      failCount: it.failCount !== null && it.failCount !== undefined && Number.isFinite(Number(it.failCount)) ? Number(it.failCount) : null,
      errorSnippet: clipCardText(it.errorSnippet, 160),
      familyKeys: Array.isArray(it.familyKeys)
        ? it.familyKeys.filter((k) => typeof k === 'string' && k.trim()).slice(0, 8).map((k) => k.trim().slice(0, 60))
        : [],
      grep: String(it.grep || it.toolCallId).trim().slice(0, 120)
    }));
  let activePlan = null;
  if (src.activePlan && typeof src.activePlan === 'object') {
    const p = typeof src.activePlan.path === 'string' ? src.activePlan.path.trim() : '';
    const pid = String(src.activePlan.planId || '').trim();
    if (p || pid) {
      activePlan = {
        path: p.slice(0, 500),
        planId: pid.slice(0, 120),
        toolCallId: String(src.activePlan.toolCallId || '').slice(0, 120),
        time: finiteNum(src.activePlan.time, 0),
        existsChecked: src.activePlan.existsChecked === true
      };
    }
  }
  const keyFiles = (Array.isArray(src.keyFiles) ? src.keyFiles : [])
    .filter((it) => it && typeof it === 'object' && typeof it.path === 'string' && it.path.trim())
    .slice(0, 3)
    .map((it) => ({ path: it.path.trim().slice(0, 500), toolCallId: String(it.toolCallId || '').slice(0, 120), time: finiteNum(it.time, 0), existsChecked: it.existsChecked === true }));
  const g = src.git && typeof src.git === 'object' ? src.git : {};
  const head = String(g.head || '').trim().slice(0, 80);
  return {
    latestUser,
    userQuotes,
    commands,
    activePlan,
    keyFiles,
    git: {
      cwd: String(g.cwd || '').trim().slice(0, 400),
      root: String(g.root || '').trim().slice(0, 400),
      branch: String(g.branch || '').trim().slice(0, 200),
      head,
      headVerified: g.headVerified === true && Boolean(head),
      gitStatus: 'not-read'
    }
  };
}

export function resolvePosixPath(fromDir, rel) {
  const from = String(fromDir || '').replace(/\\/g, '/');
  const target = String(rel || '').trim().replace(/\\/g, '/');
  const isAbs = target.startsWith('/') || /^[A-Za-z]:\//.test(target) || /^[A-Za-z]:$/.test(target);
  const base = isAbs ? target : `${from.replace(/\/+$/, '')}/${target}`;
  const prefix = base.startsWith('/') ? '/' : '';
  const stack = [];
  for (const part of base.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length && stack[stack.length - 1] !== '..') stack.pop();
      else if (!prefix) stack.push('..');
      continue;
    }
    stack.push(part);
  }
  return prefix + stack.join('/');
}

export function parseHeadText(text) {
  const s = String(text ?? '').trim();
  if (/^[0-9a-f]{40,64}$/i.test(s)) return { hash: s.toLowerCase(), ref: '' };
  if (s.startsWith('ref:')) {
    const ref = s.slice(4).trim();
    if (/^refs\/[A-Za-z0-9._/-]+$/.test(ref) && !ref.split('/').includes('..')) return { hash: '', ref };
  }
  return null;
}

export function parseGitDirFile(text) {
  const first = String(text ?? '').split('\n')[0] || '';
  const m = /^\s*gitdir:\s*(.+?)\s*$/.exec(first);
  return m && m[1] ? m[1] : null;
}

export function findHashInPackedRefs(text, ref) {
  if (!ref) return '';
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('^')) continue;
    const parts = line.split(/\s+/);
    if (parts.length >= 2 && parts[1] === ref && /^[0-9a-f]{40,64}$/i.test(parts[0])) return parts[0].toLowerCase();
  }
  return '';
}

function verifyKeysOf(cmd) {
  const s = String(cmd || '');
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
  if (!keys.size) keys.add(s.split(/\s+/).slice(0, 3).join(' '));
  return [...keys];
}

function isRecoveredInFacts(item, factsCommands) {
  if (!Array.isArray(factsCommands)) return false;
  const cKeys = Array.isArray(item.familyKeys) && item.familyKeys.length ? item.familyKeys : verifyKeysOf(item.command);
  const cTime = finiteNum(item.resultTime || item.time, 0);
  return factsCommands.some((later) => {
    if (!later || typeof later !== 'object') return false;
    if (later.completed !== true || later.failed !== false) return false;
    const lTime = finiteNum(later.resultTime || later.time, 0);
    if (!cTime || !lTime || lTime <= cTime) return false;
    const lKeys = Array.isArray(later.familyKeys) && later.familyKeys.length ? later.familyKeys : verifyKeysOf(later.command);
    return cKeys.every((k) => lKeys.includes(k));
  });
}

function formatLocal(ts) {
  const d = new Date(Number.isFinite(Number(ts)) && Number(ts) > 0 ? Number(ts) : Date.now());
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function relToRoot(absPath, root) {
  const p = String(absPath || '');
  const r = String(root || '').replace(/\/+$/, '');
  if (r && p.startsWith(r + '/')) return p.slice(r.length + 1);
  return p;
}

function pickSummaryGoalLine(facts) {
  const src = String((facts.summarySections && facts.summarySections.goal) || facts.compactionSummaryRaw || facts.compactionSummary || '');
  for (const raw of src.split('\n')) {
    const line = raw.trim().replace(/^[-*•]\s+/, '').trim();
    if (!line || line.startsWith('#') || /^```/.test(line)) continue;
    if (line.length < 4) continue;
    return clipCardText(line.replace(/`/g, "'"), 360);
  }
  return clipCardText(src.replace(/`/g, "'"), 360);
}

export function buildLocalHandoffCard(options = {}) {
  const facts = options.facts && typeof options.facts === 'object' ? options.facts : {};
  const ev = normalizeHandoffEvidence(facts.handoffEvidence);
  const wirePathRaw = String(options.wirePath || '').trim() || String(facts.wirePath || '').trim();
  const wirePathDisplay = clipCardText(wirePathRaw, 320);
  const sessionTitle = clipCardText(redactSecrets(String(options.sessionTitle || facts.sessionTitle || '未记录')), 120);
  const sessionId = clipCardText(redactSecrets(String(options.sessionId || facts.sessionId || '未记录')), 120);
  const generatedAt = Number.isFinite(Number(options.generatedAt)) ? Number(options.generatedAt) : Date.now();
  const root = ev.git.root || ev.git.cwd;

  const lu = ev.latestUser;
  const mainInstruction = lu ? lu.text : (typeof facts.goal === 'string' ? facts.goal.trim() : '');
  const luStatus = lu ? (lu.unanswered ? '回合进行中尚未结束' : '回合已结束') : '最新目标记录';

  const evVerify = ev.commands.find((c) => c.isVerify) || null;
  const fv = facts.lastVerifyFact && typeof facts.lastVerifyFact === 'object' ? facts.lastVerifyFact : evVerify;
  const verifyCmdObj = evVerify || fv;
  const unrecoveredFails = ev.commands.filter((c) => c.isVerify && c.failed && !isRecoveredInFacts(c, facts.commands));

  const summarySource = String(facts.compactionSummaryRaw || facts.compactionSummary || '').trim()
    || String((facts.summarySections && facts.summarySections.goal) || '').trim();
  const hasSummary = Boolean(summarySource);
  const summaryLine = hasSummary ? pickSummaryGoalLine(facts) : '';

  const headerLines = [
    '# 工作交接卡（现场核验版）',
    '',
    `生成时间：${formatLocal(generatedAt)} · 纯本地整理，0 模型调用、未消耗模型额度。以下验证与 git 信息为生成时刻快照，接手请先执行第 5 块现场确认。`,
    `- 会话标题：${sessionTitle || '未记录'} · 会话 ID：${sessionId || '未记录'}`,
    `- 扫描范围：${clipCardText(String(facts.scanRangeText || (facts.windowReachedHead === true ? '全量日志（至文件头）' : '本次读取窗口')), 80)}`
  ];

  const build = (level) => {
    const sec1 = ['## 1. 最新指令与用户原话', ''];
    if (mainInstruction) {
      sec1.push(`- 最新用户指令（${lu && lu.time ? formatLocal(lu.time) : '时间未记录'}，状态：${luStatus}）：${redactSecrets(mainInstruction)}`);
    } else {
      sec1.push('- 未提取到可确认的最新指令原话（请按第 5 块日志回查指针核对）');
    }
    if (level < 1) {
      for (const q of ev.userQuotes) sec1.push(`- 用户原话备查：${redactSecrets(q.text)}`);
    }

    const sec2 = ['## 2. 验证与失败证据（本地精确提取）', ''];
    if (verifyCmdObj) {
      const cmdText = redactSecrets(String(verifyCmdObj.command || '').replace(/`/g, "'")).slice(0, 240);
      const status = commandStatusText({ ...verifyCmdObj, isVerify: true });
      const factTime = Number(verifyCmdObj.resultTime) || Number(verifyCmdObj.time) || Number(fv && fv.resultTime) || Number(fv && fv.time) || 0;
      const lastEdit = Number(facts.lastCodeEditAt) || 0;
      let note = '';
      if (lastEdit > factTime && factTime > 0) note = '（验证后又有代码文件改动，需重跑确认）';
      else if (verifyCmdObj.completed && !verifyCmdObj.failed) note = '（其后无新的代码文件改动记录）';
      sec2.push(`- 最近验证：\`${cmdText}\` → ${status}${note}`);
    } else {
      sec2.push('- 窗口内未提取到验证命令记录（请按第 5 步现场核验）');
    }
    if (unrecoveredFails.length) {
      for (const f of unrecoveredFails.slice(0, 2)) {
        sec2.push(`- 未恢复验证失败：\`${redactSecrets(f.command)}\` → ${commandStatusText({ ...f, isVerify: true })}${f.errorSnippet ? ` · 报错：${redactSecrets(f.errorSnippet)}` : ''}（toolCallId：\`${f.toolCallId}\`）`);
      }
    } else {
      sec2.push('- 当前窗口未提取到未恢复的验证失败（以现场重跑为准）');
    }

    const sec3 = ['## 3. 当前计划、改动文件与工作区锚点', ''];
    if (ev.activePlan && ev.activePlan.existsChecked === true && ev.activePlan.path) {
      sec3.push(`- 当前计划（唯一指定）：\`${ev.activePlan.path}\``);
    } else {
      sec3.push('- 当前计划：未核验到现存计划文件（请结合现场 git diff 与代码改动核对任务材料）');
    }
    if (level < 2) {
      const files = ev.keyFiles.filter((k) => k.existsChecked === true && k.path && !k.path.includes('/plans/') && !/\.md$/i.test(k.path)).slice(0, 3);
      for (const k of files) sec3.push(`- 最近改动文件：\`${relToRoot(k.path, root)}\``);
    }
    if (ev.git.cwd) sec3.push(`- 工作目录（cwd）：\`${ev.git.cwd}\``);
    if (ev.git.root || ev.git.branch || ev.git.headVerified || ev.git.cwd) {
      const headText = ev.git.headVerified && ev.git.head ? ev.git.head : '未可靠读取，请新会话自核';
      sec3.push(`- 工作区与基线：root=\`${ev.git.root || ev.git.cwd || '未确认'}\` · 分支=\`${ev.git.branch || '未确认'}\` · HEAD=\`${headText}\``);
    } else {
      sec3.push('- 工作目录与基线 HEAD：未读取（请新会话自核）');
    }
    sec3.push('- git 未提交状态：生成端未执行 git shell 读取；未提交改动仍可能在工作树中，接手禁止用 `git checkout` / `git reset` / `git restore` 丢弃。');

    const parts = [headerLines.join('\n'), sec1.join('\n'), sec2.join('\n'), sec3.join('\n')];
    if (level < 3 && hasSummary && summaryLine) {
      parts.push(`## 4. 官方摘要主线（叙事参考，非最新指令）\n\n- 官方压缩摘要主线（压缩于 ${formatLocal(facts.compactionAt)}，仅供理解前因叙事、非最新指令；其后新进展以第 1、2 块与现场 diff 为准）：${redactSecrets(summaryLine)}`);
    }

    const todoNote = facts.hasTodoSnapshot === true
      ? (Number(facts.lastTodoAt) > 0 ? `窗口另有 Todo 快照（更新于 ${formatLocal(facts.lastTodoAt)}，可能早于当前进展，仅作线索）` : '窗口有 Todo 快照，仅作线索')
      : '窗口内未提取到可靠待办快照，不要凭记忆假设哪些事项已完成';
    const sec5 = [
      '## 5. 新会话 3 步现场确认与回查（必做）',
      '',
      `1. 核对现场基线：先确认当前目录在目标工作区（必要时 cd 到上述 cwd 或工作区根），依次运行 \`git rev-parse --show-toplevel\`、\`git rev-parse HEAD\`、\`git status --short --branch\` 与 \`git diff --stat\`；${ev.git.headVerified && ev.git.head ? `再将 \`git rev-parse HEAD\` 结果与卡上基线 HEAD \`${ev.git.head}\` 比对，` : ''}若与卡上快照不一致，以现场仓库状态为准。工作树改动未提交，禁止 \`git checkout\` / \`git reset\` / \`git restore\` 丢弃现有改动。`,
      `2. 读当前任务材料：若第 3 块给出唯一「当前计划」先用 Read 读取它；再按需读取第 3 块列出的最近改动文件（相对工作区根）的相关段落，不通读无关历史文档。（${todoNote}）`,
      '3. 重跑基线再改代码：修改代码前先运行第 2 块最近一次验证命令确认当前基线 pass/fail；以现场跑出的真实结果为准，不盲信本卡历史数字。',
      '',
      `- 原会话日志路径：\`${wirePathDisplay || '未记录'}\``
    ];
    const anchors = [];
    if (lu) anchors.push(`最新指令原文：搜 \`${lu.promptId || `"time":${lu.time}`}\``);
    for (const c of ev.commands.slice(0, 3)) anchors.push(`验证/命令完整输出：搜 \`${c.grep || c.toolCallId}\`（同一字符串同时命中 tool.call 与 tool.result）`);
    const anchorLimit = level < 4 ? 4 : 1;
    for (const a of anchors.slice(0, anchorLimit)) sec5.push(`- 精确回查锚点（${a.split('：')[0]}）：${a.slice(a.indexOf('：') + 1).trim()}`);
    if (!anchors.length) sec5.push('- 回查方式：在上述日志中按 `turn.prompt` 检索最新用户回合（勿全文读入）');
    parts.push(sec5.join('\n'));

    return redactSecrets(parts.join('\n\n'));
  };

  for (let level = 0; level <= 4; level += 1) {
    const out = build(level);
    if (out.length <= MAX_HANDOFF_CHARS) return out;
  }
  const last = build(4).split('\n');
  const out = [];
  let len = 0;
  for (const line of last) {
    if (len + line.length + 1 > MAX_HANDOFF_CHARS) break;
    out.push(line);
    len += line.length + 1;
  }
  return out.join('\n');
}
