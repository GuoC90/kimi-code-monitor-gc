import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLocalHandoffCard,
  normalizeHandoffEvidence,
  parseHeadText,
  parseGitDirFile,
  resolvePosixPath,
  findHashInPackedRefs,
  MAX_HANDOFF_CHARS
} from '../src/usage-center/handoff-card.js';
import { extractTailHandoffFacts } from '../src/usage-center/handoff-draft.js';

const promptLine = (id, text, t) => JSON.stringify({ type: 'turn.prompt', promptId: id, origin: { kind: 'user' }, input: [{ type: 'text', text }], time: t }) + '\n';
const callLine = (id, name, args, t) => JSON.stringify({ type: 'context.append_loop_event', time: t, event: { type: 'tool.call', toolCallId: id, name, args } }) + '\n';
const resultLine = (id, output, t, isError = false) => JSON.stringify({ type: 'context.append_loop_event', time: t, event: { type: 'tool.result', toolCallId: id, result: { output, isError } } }) + '\n';
const endedLine = (id, t, stopReason = 'end_turn') => JSON.stringify({ type: 'turn.ended', turnId: id, stopReason, time: t }) + '\n';
const planEnterLine = (id, t) => JSON.stringify({ type: 'plan_mode.enter', agentId: 'main', id, time: t }) + '\n';

function makeFacts(overrides = {}) {
  return {
    ...extractTailHandoffFacts(''),
    windowReachedHead: true,
    ...overrides
  };
}

test('V2 normalizeHandoffEvidence：默认形状完整且对异常输入防御归一与限长', () => {
  const empty = normalizeHandoffEvidence(null);
  assert.equal(empty.latestUser, null);
  assert.deepEqual(empty.userQuotes, []);
  assert.deepEqual(empty.commands, []);
  assert.equal(empty.activePlan, null);
  assert.deepEqual(empty.keyFiles, []);
  assert.equal(empty.git.headVerified, false);
  assert.equal(empty.git.gitStatus, 'not-read');

  const messy = normalizeHandoffEvidence({
    latestUser: { text: 123, time: 'bad' },
    userQuotes: Array.from({ length: 20 }, () => ({ text: 'q', time: 1 })),
    commands: [{ toolCallId: 'tool_a', command: 'npm test', passCount: '10' }, 'bad-string'],
    git: { headVerified: 'yes' }
  });
  assert.equal(messy.latestUser, null, '非字符串 text 的 latestUser 判无效');
  assert.ok(messy.userQuotes.length <= 2);
  assert.equal(messy.commands.length, 1);
  assert.equal(messy.commands[0].passCount, 10);
  assert.equal(messy.git.headVerified, false);
});

test('V2 extract handoffEvidence：promptId/time 自验与 unanswered 状态布尔，未答只是状态不改字段', () => {
  const longText = '请把交接稿改成现场卡。' + '补充细节。'.repeat(400);
  const running = extractTailHandoffFacts(
    promptLine('msg_001', '先做起点任务', 10) + endedLine('t0', 20) + promptLine('msg_002', longText, 30) + '\n'
  );
  const ev = running.handoffEvidence;
  assert.ok(ev && typeof ev === 'object');
  assert.equal(ev.latestUser.promptId, 'msg_002');
  assert.equal(ev.latestUser.time, 30);
  assert.equal(ev.latestUser.unanswered, true, '末条 prompt 后无真实 turn.ended 时 unanswered=true');
  assert.ok(ev.latestUser.text.length <= 1200 && ev.latestUser.text.endsWith('…'), '长指令句边界截断带省略号');

  const ended = extractTailHandoffFacts(promptLine('msg_002', longText, 30) + endedLine('t1', 40) + endedLine('t2', 41, 'prompt_only') + '\n');
  assert.equal(ended.handoffEvidence.latestUser.unanswered, false, 'prompt_only 占位结束不算真实完成');
  const ended2 = extractTailHandoffFacts(promptLine('msg_002', '继续任务正文', 30) + endedLine('t1', 40) + '\n');
  assert.equal(ended2.handoffEvidence.latestUser.unanswered, false, '真实 turn.ended 后未答状态为 false');
});

test('V2 extract handoffEvidence：孤儿或伪造 toolCallId 剔除，真实配对自验且 grep 字符串同时命中 call 与 result', () => {
  const wire =
    promptLine('msg_u1', '跑验证', 10) +
    callLine('tool_ok1', 'Bash', { command: 'npm run lint && npm test' }, 20) +
    resultLine('tool_ok1', 'pass 120\nfail 0', 30) +
    callLine('tool_orphan', 'Bash', { command: 'npm test' }, 40) +
    callLine('tool_mismatch', 'Bash', { command: 'npm test' }, 50) +
    resultLine('tool_other_id', 'pass 5 fail 0', 60) +
    callLine('tool_read1', 'Read', { path: '/repo/a.js' }, 70) +
    resultLine('tool_read1', 'file content', 80);

  const ev = extractTailHandoffFacts(wire).handoffEvidence;
  const ids = ev.commands.map((c) => c.toolCallId);
  assert.ok(ids.includes('tool_ok1'), '真实配对的 Bash 命令必须入列');
  assert.ok(!ids.includes('tool_orphan'), '只有 call 没有 result 的孤儿不入列');
  assert.ok(!ids.includes('tool_mismatch'), 'result 的 ID 不匹配不入列');
  assert.ok(!ids.includes('tool_read1'), '非 Bash 调用不进 commands');

  const ok = ev.commands.find((c) => c.toolCallId === 'tool_ok1');
  assert.equal(ok.grep, 'tool_ok1');
  assert.equal(ok.passCount, 120);
  assert.equal(ok.failCount, 0);
  assert.equal(ok.isVerify, true);
  const hitLines = wire.split('\n').filter((l) => l && l.includes(ok.grep));
  assert.ok(hitLines.some((l) => JSON.parse(l).event?.type === 'tool.call'), '按 grep 串能搜到 tool.call');
  assert.ok(hitLines.some((l) => JSON.parse(l).event?.type === 'tool.result'), '按 grep 串能搜到 tool.result');
});

test('V2 extract handoffEvidence：plan_mode.enter 不经 EXTRACT_HINT_RE 也被采集，activePlan 唯一对象且 keyFiles 滤掉计划/文档/tmp', () => {
  const wire =
    planEnterLine('old-plan-id', 5) +
    callLine('w1', 'Write', { path: '/repo/docs/design.md' }, 10) +
    callLine('w2', 'Edit', { path: '/repo/src/a.js' }, 20) +
    callLine('w3', 'Edit', { path: '/tmp/scratch.js' }, 25) +
    planEnterLine('current-plan-id', 30) +
    callLine('w4', 'Edit', { path: '/repo/src/b.js' }, 40);
  const ev = extractTailHandoffFacts(wire).handoffEvidence;
  assert.ok(ev.activePlan && !Array.isArray(ev.activePlan), 'activePlan 是单个对象');
  assert.equal(ev.activePlan.planId, 'current-plan-id', '取最后 plan_mode.enter 的 id');
  assert.equal(ev.activePlan.existsChecked, false, 'extract 不自称已核验存在');
  assert.ok(ev.keyFiles.every((k) => !k.path.endsWith('.md') && !k.path.startsWith('/tmp/')), 'keyFiles 不含 md 或 /tmp');
  assert.ok(ev.keyFiles.some((k) => k.path === '/repo/src/b.js'));
});

test('.git 纯解析器：HEAD detached / ref / 非法 ref / gitdir 指针 / resolvePosixPath / packed-refs', () => {
  const sha = '0123456789abcdef0123456789abcdef01234567';
  assert.deepEqual(parseHeadText(`${sha}\n`), { hash: sha, ref: '' });
  assert.deepEqual(parseHeadText('ref: refs/heads/feature-x\n'), { hash: '', ref: 'refs/heads/feature-x' });
  assert.equal(parseHeadText('ref: refs/../etc/passwd\n'), null, '拒绝 .. 路径逃逸');
  assert.equal(parseHeadText('garbage'), null);

  assert.equal(parseGitDirFile('gitdir: /repo/.git/worktrees/wt1\n'), '/repo/.git/worktrees/wt1');
  assert.equal(parseGitDirFile('plain text'), null);
  assert.equal(resolvePosixPath('/repo/.git/worktrees/wt1', '../..'), '/repo/.git');
  assert.equal(resolvePosixPath('/a/b', './c/../d'), '/a/b/d');

  const packed = `# pack-refs with: peeled\n${sha} refs/heads/main\n${'f'.repeat(40)} refs/heads/main2\n^${'e'.repeat(40)}\n`;
  assert.equal(findHashInPackedRefs(packed, 'refs/heads/main'), sha, '精确匹配 ref，不误配 main2 或 peeled 行');
  assert.equal(findHashInPackedRefs(packed, 'refs/heads/missing'), '');
});

function baseEvidence(overrides = {}) {
  return normalizeHandoffEvidence({
    latestUser: { text: '最新指令：把底部条交接稿升级成现场卡', promptId: 'msg_latest_1', time: 1700000001000, unanswered: true },
    userQuotes: [{ text: '不要把旧约束带进来', promptId: 'msg_q1', time: 1700000000500 }],
    commands: [{
      toolCallId: 'tool_v1', time: 1700000002000, resultTime: 1700000003000,
      command: 'npm run lint && npm test', isVerify: true, completed: true, failed: false, exitCode: null, passCount: 120, failCount: 0, errorSnippet: '', grep: 'tool_v1'
    }],
    activePlan: { path: '/repo/plans/current.md', planId: 'current', toolCallId: 'w1', time: 1700000001500, existsChecked: true },
    keyFiles: [
      { path: '/repo/src/a.js', toolCallId: 'e1', time: 1700000004000, existsChecked: true },
      { path: '/repo/src/unverified.js', toolCallId: 'e2', time: 1700000004100, existsChecked: false }
    ],
    git: { cwd: '/repo', root: '/repo', branch: 'master', head: 'a'.repeat(40), headVerified: true, gitStatus: 'not-read' },
    ...overrides
  });
}

test('buildLocalHandoffCard：标题与纯本地声明、最新指令只出现一次且无三槽位重复、unanswered 仅作状态标签', () => {
  const out = buildLocalHandoffCard({
    facts: makeFacts({ handoffEvidence: baseEvidence() }),
    sessionTitle: '测试会话标题', sessionId: 'session_x1', wirePath: '/logs/wire.jsonl', generatedAt: 1700000009999
  });
  assert.ok(out.startsWith('# 工作交接卡（现场核验版）'));
  assert.ok(out.includes('0 模型') && out.includes('纯本地'));
  assert.equal(out.split('最新指令：把底部条交接稿升级成现场卡').length - 1, 1, '最新指令全文只出现一次');
  assert.ok(!out.includes('尚未回答的最新用户指令'));
  assert.ok(!out.includes('最新要求：'));
  assert.ok(out.includes('回合进行中尚未结束'), 'unanswered=true 映射为状态标签');
  assert.ok(out.includes('测试会话标题') && out.includes('session_x1'));

  const endedOut = buildLocalHandoffCard({
    facts: makeFacts({ handoffEvidence: baseEvidence({ latestUser: { text: '已完成回合的指令', promptId: 'p2', time: 1700000001000, unanswered: false } }) }),
    sessionId: 's', wirePath: '/logs/w.jsonl', generatedAt: 1700000009999
  });
  assert.ok(endedOut.includes('回合已结束'));
});

test('buildLocalHandoffCard：未核验存在性的计划与 keyFiles 绝不输出路径，已核验计划唯一输出', () => {
  const unverified = buildLocalHandoffCard({
    facts: makeFacts({ handoffEvidence: baseEvidence({ activePlan: { path: '/repo/plans/fake.md', planId: 'fake', toolCallId: 'w', time: 1, existsChecked: false } }) }),
    sessionId: 's', wirePath: '/logs/w.jsonl', generatedAt: 1
  });
  assert.ok(!unverified.includes('/repo/plans/fake.md'), '未核验 activePlan 路径不能输出');
  assert.ok(!unverified.includes('/repo/src/unverified.js'), '未核验 keyFiles 路径不能输出');
  assert.ok(unverified.includes('未核验到现存计划文件'));
  assert.ok(unverified.includes('src/a.js') || unverified.includes('/repo/src/a.js'));

  const ok = buildLocalHandoffCard({
    facts: makeFacts({ handoffEvidence: baseEvidence({ keyFiles: [
      { path: '/repo/plans/other-plan.md', existsChecked: true, toolCallId: '', time: 1 },
      { path: '/repo/src/b.js', existsChecked: true, toolCallId: 'e', time: 2 }
    ] }) }),
    sessionId: 's', wirePath: '/logs/w.jsonl', generatedAt: 1
  });
  assert.ok(ok.includes('/repo/plans/current.md'), '已核验唯一计划路径输出');
  assert.ok(!ok.includes('other-plan.md'), '其它计划文件不得平铺进卡');
});

test('buildLocalHandoffCard：验证事实与长命令不 140 硬切、已恢复或非验证死路失败不冒充未解决', () => {
  const longCmd = 'export PATH="$HOME/codeing/node/bin:$PATH" && node --test tests/usage-center-handoff-draft.test.js --test-name-pattern="' + '现场卡集成测试边界场景名称'.repeat(8) + '"';
  assert.ok(longCmd.length > 140 && longCmd.length < 240, `夹具长度应为 140–240：${longCmd.length}`);
  const out = buildLocalHandoffCard({
    facts: makeFacts({ handoffEvidence: baseEvidence({
      commands: [
        { toolCallId: 'tool_vlong', time: 10, resultTime: 20, command: longCmd, isVerify: true, completed: true, failed: false, exitCode: null, passCount: 999, failCount: 0, errorSnippet: '', grep: 'tool_vlong' },
        { toolCallId: 'tool_recovered_verify', time: 1, resultTime: 2, command: 'node --test tests/old.test.js', isVerify: true, completed: true, failed: true, exitCode: 1, passCount: 5, failCount: 1, errorSnippet: 'AssertionError: already fixed boom', grep: 'tool_recovered_verify' }
      ]
    }), lastVerifyFact: null, commands: [
      { command: 'node --test tests/old.test.js', isVerify: true, completed: true, failed: true, familyKeys: ['test-suite'], time: 1 },
      { command: 'npm test', isVerify: true, completed: true, failed: false, familyKeys: ['test-suite'], time: 3 }
    ] }),
    sessionId: 's', wirePath: '/logs/w.jsonl', generatedAt: 100
  });
  assert.ok(out.includes(longCmd), `≤260 字长验证命令必须完整出现不被 140 硬切：${out}`);
  assert.ok(out.includes('pass 999') && out.includes('fail 0'));

  const unrec = buildLocalHandoffCard({
    facts: makeFacts({ handoffEvidence: baseEvidence({ commands: [
      { toolCallId: 'tool_bad1', time: 50, resultTime: 51, command: 'npm test', isVerify: true, completed: true, failed: true, exitCode: 1, passCount: 10, failCount: 2, errorSnippet: 'AssertionError: real unrecovered boom', grep: 'tool_bad1' },
      { toolCallId: 'tool_jxa', time: 60, resultTime: 61, command: 'osascript -l JavaScript', isVerify: false, completed: true, failed: true, exitCode: 1, passCount: null, failCount: null, errorSnippet: 'NSPasteboardItem encodeWithCoder error', grep: 'tool_jxa' }
    ] }), lastVerifyFact: null }),
    sessionId: 's', wirePath: '/logs/w.jsonl', generatedAt: 100
  });
  assert.ok(unrec.includes('AssertionError: real unrecovered boom'));
  assert.ok(unrec.includes('tool_bad1'));
  assert.ok(!unrec.includes('NSPasteboardItem encodeWithCoder'), '非验证类已绕过的失败不作为未消验证失败呈现');
});

test('buildLocalHandoffCard：官方摘要主线有则标时间且明确非最新指令，绝不混入 summarySections.next 旧下一步', () => {
  const noSum = buildLocalHandoffCard({ facts: makeFacts({ compactionAt: 0, compactionSummaryRaw: '', handoffEvidence: baseEvidence() }), sessionId: 's', wirePath: '/w', generatedAt: 1 });
  assert.ok(!noSum.includes('官方摘要主线'));

  const sum = '## 当前主任务与最高约束\n主任务：完成交接卡重构主线叙事\n';
  const withSum = buildLocalHandoffCard({
    facts: makeFacts({ compactionAt: 1700000000000, compactionSummaryRaw: sum, summarySections: { goal: '主任务：完成交接卡重构主线叙事', done: '', next: '旧摘要下一步秘密标记XYZ不要当立即下一步', todo: [] }, handoffEvidence: baseEvidence() }),
    sessionId: 's', wirePath: '/w', generatedAt: 1700000009000
  });
  assert.ok(withSum.includes('官方摘要主线'));
  assert.ok(withSum.includes('压缩于'));
  assert.ok(withSum.includes('非最新指令'));
  assert.ok(!withSum.includes('旧摘要下一步秘密标记XYZ'), '不得取 summarySections.next 当新指令');
});

test('buildLocalHandoffCard：git HEAD 已核验/未核验文案与 3 步清单、禁止丢弃声明、精确 ID 回查锚', () => {
  const out = buildLocalHandoffCard({
    facts: makeFacts({ handoffEvidence: baseEvidence() }),
    sessionId: 's', wirePath: '/home/u/.kimi-code/sessions/w/s/agents/main/wire.jsonl', generatedAt: 1700000009999
  });
  assert.ok(out.includes('a'.repeat(40)), 'headVerified=true 时输出完整基线 HEAD');
  assert.ok(out.includes('git status --short --branch') && out.includes('git diff --stat'));
  assert.ok(out.includes('git rev-parse HEAD'));
  assert.ok(out.includes('git checkout') && out.includes('git reset'));
  assert.ok(out.includes('禁止'));
  assert.ok(out.includes('/home/u/.kimi-code/sessions/w/s/agents/main/wire.jsonl'));
  assert.ok(out.includes('tool_v1'), '回查锚包含真实 toolCallId 字符串');
  assert.ok(out.includes('msg_latest_1'), '回查锚包含真实 promptId 字符串');
  assert.match(out, /\n1\.\s|\n1、|\n-?\s*步骤 1|1\./);

  const noSnap = buildLocalHandoffCard({ facts: makeFacts({ hasTodoSnapshot: false, handoffEvidence: baseEvidence() }), sessionId: 's', wirePath: '/w', generatedAt: 1 });
  assert.ok(noSnap.includes('未提取到可靠待办快照'), '无 Todo 快照时诚实提示该句（兼容超时回退诚实契约）');

  const noHead = buildLocalHandoffCard({
    facts: makeFacts({ handoffEvidence: baseEvidence({ git: { cwd: '/repo', root: '/repo', branch: 'main', head: '', headVerified: false, gitStatus: 'not-read' } }) }),
    sessionId: 's', wirePath: '/w', generatedAt: 1
  });
  assert.ok(noHead.includes('未可靠读取'));
  assert.ok(!noHead.includes('a'.repeat(40)));
});

test('buildLocalHandoffCard：极限超长输入仍 ≤MAX_HANDOFF_CHARS、第 5 步现场确认完整保留且脱敏密钥', () => {
  const huge = '甲'.repeat(5000) + '。' + '乙'.repeat(5000);
  const facts = makeFacts({
    hasTodoSnapshot: false,
    compactionAt: 1700000000000, compactionSummaryRaw: huge, summarySections: { goal: huge, done: '', next: '', todo: [] },
    handoffEvidence: normalizeHandoffEvidence({
      latestUser: { text: huge, promptId: 'msg_huge', time: 1, unanswered: true },
      userQuotes: [{ text: huge, promptId: 'q1', time: 1 }, { text: huge, promptId: 'q2', time: 2 }],
      commands: Array.from({ length: 20 }, (_, i) => ({ toolCallId: `tool_${i}`, command: huge, isVerify: false, completed: true, failed: false, grep: `tool_${i}` })),
      activePlan: { path: '/repo/plans/current.md', existsChecked: true },
      keyFiles: Array.from({ length: 10 }, (_, i) => ({ path: `/repo/src/file${i}.js`, existsChecked: true, time: i }))
    })
  });
  facts.goal = 'sk-1234567890abcdef-secret-value 正常';
  const out = buildLocalHandoffCard({ facts, sessionId: 's', wirePath: '/w/' + 'x'.repeat(2000), generatedAt: 1 });
  assert.ok(out.length <= MAX_HANDOFF_CHARS, `输出必须 ≤${MAX_HANDOFF_CHARS}，实际 ${out.length}`);
  assert.ok(out.includes('git status --short --branch'), '超长兜底也不能裁掉 3 步确认清单');
  assert.ok(!out.includes('sk-1234567890abcdef'), '密钥不得明文泄露');
});

test('buildLocalHandoffCard：未提供 handoffEvidence 的旧调用方回退用 facts.goal 渲染最新指令兼容', () => {
  const out = buildLocalHandoffCard({ facts: { goal: '第1次目标：旧字段兼容' }, sessionTitle: '旧夹具', sessionId: 's1', wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.includes('第1次目标：旧字段兼容'));
  assert.ok(out.includes('未提取到可靠待办快照'));
});

test('终审 BLOCKING-1：尾随纯 ack 不把 latestUser 冲掉，latestUser 取最近实质指令且回查锚指向实质 promptId', () => {
  const wire = promptLine('msg_sub_1', '实质指令：继续修现场交接卡与指针保险', 10) + endedLine('t_end_1', 20) + promptLine('msg_ack_tail', '继续', 30);
  const facts = extractTailHandoffFacts(wire);
  const lu = facts.handoffEvidence.latestUser;
  assert.ok(lu && lu.promptId === 'msg_sub_1', `latestUser 必须是最近实质指令而非纯 ack，实际 ${JSON.stringify(lu)}`);
  assert.equal(lu.unanswered, false, '实质指令回合已有真实 turn.ended 时 unanswered=false');
  assert.equal(lu.text, '实质指令：继续修现场交接卡与指针保险');

  const out = buildLocalHandoffCard({ facts, sessionId: 's', wirePath: '/w.jsonl', generatedAt: 1700000000000 });
  assert.ok(!out.includes('：继续（') && !out.includes('状态：回合进行中尚未结束）：继续\n'), `纯 ack 不能当最新指令展示：${out.slice(0, 600)}`);
  assert.ok(out.includes('msg_sub_1'), '回查锚指向实质指令 promptId');
  assert.ok(!out.includes('msg_ack_tail'), '尾随纯 ack 的 promptId 不占最新指令回查锚');
});

test('终审 BLOCKING-2：生产形状 facts.commands（无 time 字段）下先绿后红不得把新失败误判已恢复', () => {
  const prodLikeCommands = [
    { command: 'npm test', completed: true, failed: false, exitCode: null, isVerify: true, passCount: 50, failCount: 0, errorSnippet: '' },
    { command: 'npm test', completed: true, failed: true, exitCode: 1, isVerify: true, passCount: 40, failCount: 1, errorSnippet: 'AssertionError: later red' }
  ];
  const out = buildLocalHandoffCard({
    facts: makeFacts({
      commands: prodLikeCommands,
      handoffEvidence: baseEvidence({ commands: [{
        toolCallId: 'tool_late_fail', time: 100, resultTime: 120, command: 'npm test', isVerify: true, completed: true, failed: true, exitCode: 1, passCount: 40, failCount: 1,
        errorSnippet: 'AssertionError: late unrecovered boom detail', grep: 'tool_late_fail'
      }] })
    }),
    sessionId: 's', wirePath: '/logs/w.jsonl', generatedAt: 1000
  });
  assert.ok(out.includes('AssertionError: late unrecovered boom detail'), `无 time 的生产 facts.commands 不得抹掉未恢复失败：${out}`);
  assert.ok(out.includes('tool_late_fail'), '失败 toolCallId 必须保留在卡中供回查');
  assert.ok(!out.includes('当前窗口未提取到未恢复的验证失败'), '存在未恢复失败时不能写无未恢复失败');
});

test('端到端：extractTailHandoffFacts.commands 带 time/familyKeys，已恢复的验证失败不冒充未解决', () => {
  const wire = promptLine('p1', '修复 A', 10)
    + callLine('b1', 'Bash', { command: 'npm test' }, 100)
    + resultLine('b1', 'Command failed with exit code: 1', 200, true)
    + callLine('b2', 'Bash', { command: 'npm test' }, 300)
    + resultLine('b2', 'ok 10 tests pass', 400, false);
  const facts = extractTailHandoffFacts(wire);
  assert.equal(facts.commands.length, 2);
  for (const c of facts.commands) {
    assert.ok(Number.isFinite(c.time) && c.time > 0, '真实抽取的 commands 必须带 time');
    assert.ok(Array.isArray(c.familyKeys) && c.familyKeys.includes('test-suite'), '真实抽取的 commands 必须带 familyKeys');
  }
  const evidence = normalizeHandoffEvidence({
    commands: facts.commands.map((c, i) => ({
      ...c,
      toolCallId: i === 0 ? 'b1' : 'b2',
      time: c.time,
      resultTime: c.resultTime || c.time + 50
    }))
  });
  assert.ok(evidence.commands.every((c) => Array.isArray(c.familyKeys) && c.familyKeys.includes('test-suite')));
  const out = buildLocalHandoffCard({
    facts: { ...facts, handoffEvidence: evidence },
    sessionId: 's',
    wirePath: '/logs/w.jsonl',
    generatedAt: 1
  });
  assert.ok(!out.includes('未恢复验证失败'), '后续 npm test 通过后旧失败必须判为已恢复');
});
