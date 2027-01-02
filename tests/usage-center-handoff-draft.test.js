import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_HANDOFF_CHARS,
  PACK_ORDER,
  redactSecrets,
  parseCompactionSections,
  extractTailHandoffFacts,
  commandStatusText,
  buildHandoffDraft
} from '../src/usage-center/handoff-draft.js';

const line = (o) => `${JSON.stringify(o)}\n`;
const msgLine = (role, content, extra = {}, time = 0) => line({
  type: 'context.append_message',
  message: { role, content, ...extra },
  time
});
const callLine = (id, name, args, time = 0) => line({
  type: 'context.append_loop_event',
  event: { type: 'tool.call', toolCallId: id, name, args },
  time
});
const resultLine = (id, result, time = 0) => line({
  type: 'context.append_loop_event',
  event: { type: 'tool.result', toolCallId: id, result },
  time
});
const promptLine = (promptId, input, time, origin = { kind: 'user' }) => line({
  type: 'turn.prompt', promptId, origin, input, time
});
const endedLine = (turnId, time, extra = {}) => line({ type: 'turn.ended', turnId, reason: 'completed', time, ...extra });
const partLine = (uuid, turnId, text, time) => line({
  type: 'context.append_loop_event',
  event: { type: 'content.part', uuid, turnId, step: 1, part: { type: 'text', text } },
  time
});
const compactionLine = (time, summary) => line({ type: 'context.apply_compaction', time, summary });
const askPair = (id, qs, answers, time = 0) => [
  callLine(id, 'AskUserQuestion', { questions: qs }, time),
  resultLine(id, { output: JSON.stringify({ answers }) }, time + 1)
].join('');

test('redactSecrets 脱敏 sk-/Bearer/key=value 且保留普通文本', () => {
  assert.ok(!redactSecrets('token is sk-abcdefghijklmnop1234 ok').includes('sk-abcdefghijklmnop1234'));
  assert.ok(redactSecrets('sk-abcdefghijklmnop1234').includes('<REDACTED>'));
  assert.ok(!redactSecrets('Authorization: Bearer abcdefghijk12345').includes('abcdefghijk12345'));
  assert.equal(redactSecrets('普通路径 src/a.js'), '普通路径 src/a.js');
});

test('commandStatusText 新状态文案：验证统计优先、普通命令诚实措辞', () => {
  assert.equal(commandStatusText({ completed: false, failed: false, exitCode: null }), '结果不在当前读取窗口内');
  assert.equal(commandStatusText({ completed: true, failed: true, exitCode: 2 }), '失败（exit 2）');
  assert.equal(commandStatusText({ completed: true, failed: true, exitCode: null }), '失败（工具返回错误标记）');
  assert.equal(commandStatusText({ completed: true, failed: true, failCount: 3, passCount: 12, exitCode: null }), '失败（fail 3，pass 12）');
  assert.equal(commandStatusText({ completed: true, failed: false, isVerify: true, passCount: 914, failCount: 0 }), '通过（pass 914 / fail 0）');
  assert.equal(commandStatusText({ completed: true, failed: false, isVerify: true, passCount: null, exitCode: 0 }), '通过（退出码 0，未见失败标记）');
  assert.equal(commandStatusText({ completed: true, failed: false, isVerify: true, passCount: null, exitCode: null }), '通过（工具返回未见失败标记）');
  assert.equal(commandStatusText({ completed: true, failed: false, isVerify: false, exitCode: 0 }), '完成（未见失败标记）');
});

test('extractTailHandoffFacts：剥 hook/system 注入、双源去重、过滤纯回执；纠偏保留 > 引用作指代来源', () => {
  const text = [
    promptLine('p1', [
      { type: 'text', text: '<hook_result hook_event="UserPromptSubmit">\n大量注入回忆不要进来</hook_result>' },
      { type: 'text', text: '实现缓存统一功能' }
    ], 100),
    msgLine('user', [{ type: 'text', text: '实现缓存统一功能' }], { id: 'p1', origin: { kind: 'user' } }, 101),
    msgLine('user', '钩子正文不要进来', { id: 'inj1', origin: { kind: 'injection' } }, 102),
    promptLine('p2', [{ type: 'text', text: '<hook_result>钩</hook_result>确认一下第二个方案细节' }], 200),
    promptLine('p3', [{ type: 'text', text: '> 你的这个修正是 48 小时硬线\n\n这个是不对的，还要叠加平均消耗' }], 300),
    promptLine('p4', [{ type: 'text', text: '确认' }], 400)
  ].join('');
  const facts = extractTailHandoffFacts(text);
  assert.equal(facts.initialGoal, '实现缓存统一功能');
  assert.equal(facts.goal, '这个是不对的，还要叠加平均消耗', '剥引用行后取最新实质需求，纯「确认」被跳过');
  assert.equal(facts.openTodos.length, 0);
  assert.equal(facts.hasTodoSnapshot, false);
  assert.ok(!facts.initialGoal.includes('大量注入回忆') && !facts.initialGoal.includes('钩子正文不要进来'));
  assert.ok(!facts.goal.includes('48 小时硬线'), '引用行内容不得混入目标原话');
  const rep = facts.doNotRepeat.join('\n');
  assert.ok(rep.includes('老板原话纠偏：这个是不对的，还要叠加平均消耗'), `纠偏应保留原话：${rep}`);
  assert.ok(rep.includes('指代来源·用户引述：你的这个修正是 48 小时硬线'), `含指代词纠偏须附引用来源：${rep}`);
});

test('注入剥离：逐 text 片段剥离与多行 turn-context 块正文清除、同文新 promptId 不去重丢未答指令', () => {
  const text = [
    promptLine('p-a', [
      { type: 'text', text: '<hook_result hook_event="UserPromptSubmit">\n跨段钩子假目标\n</hook_result>' },
      { type: 'text', text: '<turn-context>\n多行注入指令正文\n第二行注入正文\n</turn-context>\n真正要改月公式与缓存' }
    ], 100),
    endedLine('t1', 150),
    promptLine('p-repeat-1', '继续排查这个缓存问题', 200),
    endedLine('t2', 250),
    promptLine('p-repeat-2', '继续排查这个缓存问题', 300)
  ].join('');
  const facts = extractTailHandoffFacts(text);
  assert.equal(facts.initialGoal, '真正要改月公式与缓存');
  assert.ok(!facts.goal.includes('多行注入指令正文') && !facts.goal.includes('第二行注入正文'), `turn-context 正文不得残留：${facts.goal}`);
  assert.ok(!JSON.stringify(facts).includes('跨段钩子假目标'));
  assert.equal(facts.unansweredLatestUser, '继续排查这个缓存问题', 'turn.ended 后以新 promptId 重发的同文指令不得被正文去重吞掉');
});

test('T1 未答指令行序状态机：严格还原 L3723–L3732，忽略 prompt_only 占位结束', () => {
  const promptTs = 1798299220973;
  const base = [
    endedLine('14', 1798299200000, { durationMs: 90222, stopReason: '无' }),
    promptLine('p15', [{ type: 'text', text: '请分析这个月公式' }], promptTs),
    endedLine('15', promptTs, { durationMs: 0, stopReason: 'prompt_only', continuation: 'turn' }),
    msgLine('user', [{ type: 'text', text: '请分析这个月公式' }], { id: 'p15', origin: { kind: 'user' } }, promptTs + 1)
  ].join('');
  const facts = extractTailHandoffFacts(base);
  assert.equal(facts.unansweredLatestUser, '请分析这个月公式', '同毫秒 prompt_only 占位结束不得把最新指令判成已回答');

  const afterRealEnd = base + endedLine('16', promptTs + 438547, { durationMs: 438547 });
  assert.equal(extractTailHandoffFacts(afterRealEnd).unansweredLatestUser, '', '真实 turn.ended 后不再算未答');

  const zeroDurationReal = base + endedLine('16', promptTs + 1000, { durationMs: 0, stopReason: 'completed' });
  assert.equal(extractTailHandoffFacts(zeroDurationReal).unansweredLatestUser, '', 'durationMs=0 但 stopReason 非 prompt_only 必须算真实结束');
});

test('T2 决策清洗：跳过理解确认/纯回执/反问/裸指代，预置选项保留，不拼题干且按 header 去重', () => {
  const qConfirm = { header: '理解确认', question: '是否按理解执行？', options: [{ label: '理解正确' }] };
  const qBusy = { header: '忙碌计时口径', question: '忙碌计时怎么定？', options: [{ label: '保持原样' }] };
  const qMonth = { header: '月预测门槛', question: '加不加 ≥70% 闸门？（固定月 ≥85% 直接判高危之外）', options: [{ label: '按日均公式' }] };
  const qBare = { header: '某题', question: '两个选项怎么选？', options: [{ label: '选项一' }] };
  const qButton = { header: '常驻行', question: '常驻行要不要按钮？', options: [{ label: '保留按钮' }] };
  const qModel = { header: '模型', question: '按哪个模型？', options: [{ label: '跟随当前选中模型' }] };
  const text = [
    askPair('a1', [qConfirm], { [qConfirm.question]: '理解正确 (Recommended)' }, 10),
    askPair('a2', [qBusy], { [qBusy.question]: '会过期？' }, 20),
    askPair('a3', [qBusy], { [qBusy.question]: '只改文字，对吗？' }, 30),
    askPair('a4', [qBusy], { [qBusy.question]: '对，按最小方案改' }, 40),
    askPair('a5', [qMonth], { [qMonth.question]: '马上重置就不算高危' }, 50),
    askPair('a6', [qBare], { [qBare.question]: '选项1' }, 60),
    askPair('a7', [qButton], { [qButton.question]: '常驻一定要有按钮吗？显示信息即可，触发后才出按钮' }, 70),
    askPair('a8', [qModel], { [qModel.question]: '跟随当前选中模型 (Recommended)' }, 80)
  ].join('');
  const facts = extractTailHandoffFacts(text);
  const joined = facts.decisions.join('\n');
  assert.ok(!joined.includes('理解正确'), '理解确认卡回执不进决策');
  assert.ok(!joined.includes('会过期') && !joined.includes('只改文字，对吗'), '问号结尾的反问不进决策');
  assert.equal(facts.decisions.filter((d) => d.startsWith('忙碌计时口径：')).length, 1, '同 header 仅保留最新一条');
  assert.ok(joined.includes('忙碌计时口径：对，按最小方案改'));
  assert.ok(joined.includes('月预测门槛：马上重置就不算高危') && !joined.includes('≥70%') && !joined.includes('≥85%'), `不得拼题干：${joined}`);
  assert.ok(!joined.includes('选项1'), '裸指代不进决策');
  assert.ok(joined.includes('常驻行：显示信息即可，触发后才出按钮'), `中间问号只取陈述段：${joined}`);
  assert.ok(joined.includes('模型：跟随当前选中模型'), '预置选项命中（含 Recommended 尾缀）正常保留');
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(!out.includes('≥70%') && !out.includes('≥85%'));
});

test('T3 parseCompactionSections：围栏代码块跳过、level<= 截断、多小节合并与 TODO 未勾选项', () => {
  const summary = [
    '## TODO List',
    '- [ ] 补回归测试',
    '- [x] 已完成项不进',
    '```',
    '### 假标题在代码块',
    '- [ ] 假待办不进',
    '```',
    '### 当前主任务',
    '修交接稿主任务',
    '#### 保留的子标题',
    '子内容保留',
    '### 最高约束',
    '月公式 >105%',
    '### 最高约束',
    'MAX_HANDOFF_CHARS = 6_000',
    '### 后续精确步骤',
    '1. 先补测试',
    '### 已完成与已验证',
    '- pass 949 / fail 0',
    '- 其余行',
    '## 其它',
    '不相关'
  ].join('\n');
  const parsed = parseCompactionSections(summary);
  assert.equal(parsed.todo.length, 1);
  assert.equal(parsed.todo[0], '补回归测试');
  assert.ok(parsed.goal.includes('修交接稿主任务') && parsed.goal.includes('子内容保留'), `goal 合并多小节：${parsed.goal}`);
  assert.ok(parsed.goal.includes('月公式 >105%') && parsed.goal.includes('MAX_HANDOFF_CHARS = 6_000'));
  assert.ok(!parsed.goal.includes('假标题') && !parsed.goal.includes('假待办') && !parsed.goal.includes('不相关'));
  assert.ok(parsed.next.includes('先补测试'));
  assert.ok(parsed.done.includes('pass 949 / fail 0') && parsed.done.includes('其余行'));
});

test('T3b 摘要主干装填：流程流水剔除、核心口径保留、PACK_ORDER 顺序与 ≤6000 且不半句硬切', () => {
  assert.deepEqual(PACK_ORDER.map((p) => p.group), [
    'unanswered_and_goal', 'user_changes', 'last_verify', 'immediate_next', 'hard_rules', 'decisions', 'lessons', 'orient_skills', 'sec5_conclusions', 'todo_items', 'soft_context', 'files'
  ]);
  const summary = [
    '## 当前主任务与最高约束',
    'precheck --level full --yes',
    '月公式：月底预计 >105% 判高危',
    'MAX_HANDOFF_CHARS = 6_000',
    '## 后续精确步骤',
    '1. 补 T9–T14 测试',
    '## 已完成与已验证',
    '- npm test pass 949 / fail 0'
  ].join('\n');
  const wire = compactionLine(100, summary) + promptLine('p1', '继续实现', 120);
  const facts = extractTailHandoffFacts(wire);
  const stuffed = {
    ...facts,
    decisions: Array.from({ length: 20 }, (_, i) => `决策${i}：` + 'd'.repeat(500)),
    doNotRepeat: Array.from({ length: 20 }, (_, i) => `纠偏${i}：` + 'r'.repeat(500)),
    codeFiles: Array.from({ length: 20 }, (_, i) => `/repo/src/${i}/` + 'p'.repeat(300) + '.js'),
    referenceDocs: Array.from({ length: 10 }, (_, i) => `/repo/docs/${i}-` + 'd'.repeat(300) + '.md')
  };
  const out = buildHandoffDraft({ facts: stuffed, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.includes('>105%') && out.includes('6_000'), '核心硬口径必须进入交接稿');
  assert.ok(!out.includes('precheck --level full --yes'), '流程记账行应剔除');
  assert.ok(out.length <= MAX_HANDOFF_CHARS);
  assert.equal((out.match(/`/g) || []).length % 2, 0, '反引号必须成对');
  assert.ok(/[\u4e00-\u9fa5A-Za-z0-9_]\.?$/.test(out.trimEnd()), '结尾不得切在半句/半个参数');
});

test('T4 验证保底与改码时序：lastVerifyFact 不被 sleep/cat 挤出、验证后改码提示、旧 commands 兼容', () => {
  const lines = [];
  lines.push(callLine('v1', 'Bash', { command: 'npm run lint && npm test' }, 100));
  lines.push(resultLine('v1', { output: 'ℹ tests 949\nℹ pass 949\nℹ fail 0' }, 110));
  for (let i = 0; i < 12; i += 1) {
    lines.push(callLine(`s${i}`, 'Bash', { command: `sleep 0.5; cat /tmp/report-${i}.json` }, 120 + i));
    lines.push(resultLine(`s${i}`, { output: 'ok' }, 121 + i));
  }
  lines.push(callLine('e1', 'Edit', { file_path: 'src/a.js' }, 400));
  lines.push(line({ type: 'file_history.tracked', path: 'src/tracked.js', time: 500 }));
  const facts = extractTailHandoffFacts(lines.join(''));
  assert.ok(facts.lastVerifyFact && facts.lastVerifyFact.command === 'npm run lint && npm test');
  assert.equal(facts.lastVerifyFact.isVerify, true);
  assert.equal(facts.lastVerifyFact.passCount, 949);
  assert.equal(facts.lastCodeEditAt, 400, 'lastCodeEditAt 只统计 Edit/Write，不混入 file_history.tracked');
  assert.equal(facts.lastVerifyFact.time, 100);
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  const sec5 = out.slice(out.indexOf('## 5.'), out.indexOf('## 6.'));
  assert.ok(sec5.includes('[已核实] 最近一次验证：`npm run lint && npm test` → 通过（pass 949 / fail 0）'), sec5);
  assert.ok(sec5.includes('验证后又有代码文件改动，需重跑确认'));
  assert.ok(!sec5.includes('sleep 0.5') && !out.includes('sleep 0.5'));

  const legacy = buildHandoffDraft({
    facts: { goal: '旧调用方', commands: [{ command: 'npm test', completed: true, failed: false, exitCode: 0, isVerify: true, passCount: 914, failCount: 0 }] },
    wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000
  });
  assert.ok(legacy.includes('最近一次验证：`npm test` → 通过（pass 914 / fail 0）'));
  assert.ok(legacy.includes('其后无新的代码文件改动记录'));
  assert.ok(!legacy.includes('其后无新的 Edit/Write 改动记录'));
});

test('T5 防重蹈过滤：自查不误纠偏、grep/ls 与 sleep/cat 不算失败、heredoc 同族恢复、AssertionError 原文优先', () => {
  const wire = [
    promptLine('u1', '图片 1 专修一次，这个过程中你也自查一下有没有问题', 10),
    callLine('g1', 'Bash', { command: 'grep -n foo bar | head -5; ls tests/*bundle* tests/*e2e*' }, 20),
    resultLine('g1', { output: 'tests/usage-center-e2e.test.js\nCommand failed with exit code: 1' }, 21),
    callLine('g2', 'Bash', { command: 'sleep 0.5; cat /tmp/x/report.json' }, 30),
    resultLine('g2', { output: 'Expecting value: line 1 column 1 (char 0)\nCommand failed with exit code: 1', isError: true }, 31),
    callLine('h1', 'Bash', { command: "mkdir -p /tmp/x && cat > /tmp/x/run.mjs <<'EOF'\nconsole.log(1)\nEOF\nnode /tmp/x/run.mjs" }, 40),
    resultLine('h1', { output: 'AssertionError: click failed\nCommand failed with exit code: 1', isError: true }, 41),
    callLine('h2', 'Bash', { command: 'node /tmp/x/run.mjs' }, 50),
    resultLine('h2', { output: 'ALL INSTALLED BUNDLE E2E CHECKS PASSED' }, 51),
    callLine('f1', 'Bash', { command: 'node /tmp/y/check.mjs' }, 60),
    resultLine('f1', { output: "AssertionError: 月公式预期 118 实际 120\n    at ModuleJob._instantiate\n{\n  code: 'ERR_ASSERTION',\n  actual: 120\n}\nCommand failed with exit code: 1", isError: true }, 61)
  ].join('');
  const facts = extractTailHandoffFacts(wire);
  const rep = facts.doNotRepeat.join('\n');
  assert.ok(!rep.includes('自查一下有没有问题'), '「自查有没有问题」不是纠偏');
  assert.ok(!rep.includes('grep -n foo'), 'grep…; ls… exit 1 不进失败教训');
  assert.ok(!rep.includes('sleep 0.5'), 'sleep/cat 瞬时失败不进失败教训');
  assert.ok(!rep.includes('click failed'), 'heredoc 写出的脚本后续 node 跑通应认已恢复');
  assert.ok(rep.includes('node /tmp/y/check.mjs'), '未恢复的脚本失败应保留');
  assert.ok(rep.includes('原文：AssertionError: 月公式预期 118 实际 120'), `errorSnippet 优先 AssertionError 消息行：${rep}`);
  assert.ok(!rep.includes("code: 'ERR_ASSERTION'"));
  const h1 = facts.commands.find((c) => c.command.includes('cat > /tmp/x/run.mjs'));
  assert.ok(h1 && !h1.command.includes('\n'), '多行命令必须单行化');
});

test('T6 待办证据优先级：摘要 TODO 不被旧 Todo 全 done 顶替、新工具快照优先、未答指令最优先', () => {
  const todo1 = [{ title: '旧任务甲', status: 'done' }, { title: '旧任务乙', status: 'done' }];
  const wire1 = [
    callLine('td0', 'TodoList', { todos: todo1 }, 50),
    promptLine('p1', '修改缓存提示', 100),
    endedLine('turn1', 150),
    compactionLine(200, '## TODO List\n- [ ] 摘要待办一'),
    endedLine('turn2', 210)
  ].join('');
  const facts1 = extractTailHandoffFacts(wire1);
  const out1 = buildHandoffDraft({ facts: facts1, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  const sec6a = out1.slice(out1.indexOf('## 6.'), out1.indexOf('## 7.'));
  assert.ok(sec6a.includes('摘要待办一'), `摘要新 TODO 应优先于旧全 done 快照：${sec6a}`);
  assert.ok(!sec6a.includes('已全部完成'), '不得写旧 Todo 已全部完成');

  const wire2 = wire1.replace('endedLine-placeholder', '') + callLine('td3', 'TodoList', { todos: [{ title: '新工具待办', status: 'pending' }] }, 300);
  const facts2 = extractTailHandoffFacts(wire2);
  const out2 = buildHandoffDraft({ facts: facts2, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  const sec6b = out2.slice(out2.indexOf('## 6.'), out2.indexOf('## 7.'));
  assert.ok(sec6b.includes('新工具待办'), '晚于摘要的新工具 Todo 快照优先');

  const wire3 = wire2 + promptLine('p4', '新的未答指令', 400);
  const facts3 = extractTailHandoffFacts(wire3);
  const out3 = buildHandoffDraft({ facts: facts3, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  const sec6c = out3.slice(out3.indexOf('## 6.'), out3.indexOf('## 7.'));
  assert.ok(sec6c.includes('优先处理尚未回答的最新用户指令：新的未答指令'));
});

test('T9 账本模式识别与压缩状态三分支', () => {
  const body = [
    promptLine('p1', '实现缓存统一功能，月公式必须 >105%', 100),
    endedLine('t1', 110),
    askPair('a1', [{ header: '方案', question: '选哪个方案？', options: [{ label: '本地账本' }] }], { '选哪个方案？': '本地账本' }, 120),
    callLine('td1', 'TodoList', { todos: [{ title: '补测试', status: 'in_progress' }] }, 130),
    callLine('v1', 'Bash', { command: 'npm test' }, 140),
    resultLine('v1', { output: 'pass 949 fail 0' }, 150),
    callLine('e1', 'Edit', { file_path: 'src/a.js' }, 160)
  ].join('');

  // ① 全局未压缩：无 compaction 事件 + windowReachedHead=true
  let facts = extractTailHandoffFacts(body);
  facts = { ...facts, windowReachedHead: true };
  assert.equal(facts.compactionAt, 0);
  assert.equal(facts.compactionSummaryRaw, '');
  assert.equal(facts.compactionEventAt, 0);
  let out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.includes('会话尚未压缩，无官方压缩摘要；以下硬口径为本地从用户原话抽取（非语义归纳）。'));
  assert.ok(out.includes('会话状态：尚未压缩（无官方压缩摘要，本文为本地抽取）'));
  assert.ok(!out.includes('最近压缩时间'));
  assert.ok(out.includes('- 会话起点目标：实现缓存统一功能'), out.slice(0, 500));

  // ② 有压缩事件但 summary 为空 → 账本模式，保留最近压缩时间与 context.apply_compaction 回查，不写尚未压缩
  facts = extractTailHandoffFacts(compactionLine(90, '   ') + body);
  facts = { ...facts, windowReachedHead: true };
  assert.ok(facts.compactionEventAt === 90 && facts.compactionSummaryRaw === '');
  out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.includes('窗口内检测到压缩事件但无可用官方摘要；以下为本地抽取（非语义归纳）。'));
  assert.ok(out.includes('- 最近压缩时间：') && out.includes('context.apply_compaction'));
  assert.ok(!out.includes('尚未压缩'), '有压缩事件无摘要不得写尚未压缩');

  // ③ 窗口未达文件头且未见压缩 → 不能确认全会话未压缩
  facts = extractTailHandoffFacts(body);
  facts = { ...facts, windowReachedHead: false };
  out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.includes('当前扫描窗口内未读取到官方压缩摘要（深读未达文件头，不能确认全会话未压缩）；以下为本地抽取（非语义归纳）。'));
  assert.ok(out.includes('窗口内最早记录目标：实现缓存统一功能'));
  assert.ok(!out.includes('会话起点目标：'));

  // 有摘要夹具仍走摘要模式，不出现账本专用文案
  const sumWire = compactionLine(50, '## 当前主任务与最高约束\n完成交接重构') + body;
  const sfacts = { ...extractTailHandoffFacts(sumWire), windowReachedHead: true };
  const sout = buildHandoffDraft({ facts: sfacts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(sout.includes('完成交接重构'));
  assert.ok(!sout.includes('无官方压缩摘要') && !sout.includes('以下硬口径为本地从用户原话抽取'));
});

test('T10 §2 本地硬口径行与中途追加需求：流程/反问/回执剔除，超长拆子句，中途追加需求不丢', () => {
  const longRule = '月高危只用统一公式：月底预计用量% = 当前已用% + (当前已用% ÷ 已过天数) × 距重置天数，>105% 判高危；' + '附加说明'.repeat(80) + '；默认不设 85% 独立线';
  const wire = [
    promptLine('p1', '实现缓存提示统一', 10),
    promptLine('p2', '已压缩的次数也要显示颜色啊', 20),
    promptLine('p3', 'precheck --level full --yes', 30),
    promptLine('p4', '加不加 ≥70% 闸门？', 40),
    promptLine('p5', '好的', 50),
    promptLine('p6', longRule, 60),
    promptLine('p7', '最新要求：处理缓存颜色', 70)
  ].join('');
  const facts = extractTailHandoffFacts(wire);
  assert.ok(facts.ledgerRuleLines.some((l) => l.includes('>105%')), `应保留硬口径行：${facts.ledgerRuleLines.join(' | ')}`);
  assert.ok(facts.ledgerRuleLines.some((l) => l.includes('85%')), `独立线规则应保留：${facts.ledgerRuleLines.join(' | ')}`);
  assert.ok(facts.ledgerRuleLines.every((l) => l.length <= 260 && !l.includes('\n')), '硬口径行须 ≤260 单行');
  assert.ok(!facts.ledgerRuleLines.some((l) => l.includes('precheck')), '流程记账行剔除');
  assert.ok(!facts.ledgerRuleLines.some((l) => l.includes('≥70%')), '反问句不进硬口径行');
  assert.ok(facts.userRequirementLines.includes('已压缩的次数也要显示颜色啊'), `普通中途追加需求必须保留：${facts.userRequirementLines.join(' | ')}`);
  assert.ok(!facts.userRequirementLines.some((l) => l.includes('precheck')), '中途追加需求也不收流程记账行');
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.includes('- 中途追加要求（用户原话）：已压缩的次数也要显示颜色啊'));
  assert.ok(out.includes('>105%') && out.includes('85%'));
  assert.ok(!out.includes('precheck --level') && !out.includes('≥70%'));
  assert.ok(out.length <= MAX_HANDOFF_CHARS);
  const idx = PACK_ORDER.findIndex((p) => p.group === 'user_changes');
  const baseIdx = PACK_ORDER.findIndex((p) => p.group === 'unanswered_and_goal');
  assert.equal(idx, baseIdx + 1, 'user_changes 组紧随 unanswered_and_goal');
});

test('T11 §5/§6 账本分支：lastVerify 保底、助手自述标签、Todo 新鲜度与兜底句', () => {
  const wire = [
    promptLine('p1', '开始任务', 10),
    endedLine('t1', 20),
    callLine('v1', 'Bash', { command: 'npm test' }, 30),
    resultLine('v1', { output: 'pass 12 fail 0' }, 31),
    partLine('u1', 't1', '接下来我去补字段，然后再验证一下，确保所有场景覆盖完整。', 21),
    endedLine('t2', 22),
    partLine('u2', 't2', '已完成渠道高亮修复，全部测试通过了并安装载荷，字节核对一致无差异。', 23),
    endedLine('t3', 24),
    callLine('td1', 'TodoList', { todos: [{ title: '旧待办甲', status: 'pending' }] }, 40),
    promptLine('p2', '新指令：再加一个颜色要求', 50)
  ].join('');
  const facts = extractTailHandoffFacts(wire);
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  const sec5 = out.slice(out.indexOf('## 5.'), out.indexOf('## 6.'));
  assert.ok(sec5.includes('[已核实] 最近一次验证：`npm test` → 通过（pass 12 / fail 0）'));
  assert.ok(sec5.includes('[助手自述·供核对] 已完成渠道高亮修复'), sec5);
  assert.ok(!sec5.includes('接下来我去补字段'), '过程预告不进助手自述');
  assert.ok(sec5.includes('[已核实] Todo 快照') && sec5.includes('（早于最新用户指令，仅供参考）'), sec5);
  const sec6 = out.slice(out.indexOf('## 6.'), out.indexOf('## 7.'));
  assert.ok(sec6.includes('优先处理尚未回答的最新用户指令：新指令：再加一个颜色要求'));
  assert.ok(!sec6.includes('旧待办甲'), '旧 Todo 不得冒充当前待办');

  // 无未答、新 Todo 快照晚于最新用户指令 → 继续当前待办
  const wireFresh = wire + endedLine('t4', 60) + callLine('td2', 'TodoList', { todos: [{ title: '当前进行中', status: 'in_progress' }, { title: '后续待办', status: 'pending' }, { title: '已完成', status: 'done' }] }, 70);
  const fresh = extractTailHandoffFacts(wireFresh);
  const outFresh = buildHandoffDraft({ facts: fresh, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  const sec6f = outFresh.slice(outFresh.indexOf('## 6.'), outFresh.indexOf('## 7.'));
  assert.ok(sec6f.includes('继续当前待办：当前进行中') && sec6f.includes('后续待办') && !sec6f.includes('已完成'));

  // 旧 Todo 全 done 且早于最新用户指令 → 兜底句，绝不写已全部完成
  const allDone = [
    callLine('td0', 'TodoList', { todos: [{ title: '旧任务', status: 'done' }] }, 10),
    promptLine('p1', '全新指令', 20),
    endedLine('t1', 30),
    endedLine('t2', 40)
  ].join('');
  const adf = extractTailHandoffFacts(allDone);
  const adOut = buildHandoffDraft({ facts: adf, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  const adSec6 = adOut.slice(adOut.indexOf('## 6.'), adOut.indexOf('## 7.'));
  assert.ok(adSec6.includes('未提取到可靠待办快照；请核对第 1 节目标与原会话回查指针后再行动'), adSec6);
  assert.ok(!adSec6.includes('已全部完成'));
});

test('T12 跨层透传字段默认值与 getFactsWithFallback 白名单（纯函数契约部分）', () => {
  // handoff-draft 侧：extract 返回新字段默认值与变化值由 T9/T11 覆盖；此处确认 build 对空/未知字段不产生 undefined
  const out = buildHandoffDraft({ facts: {}, wirePath: '', generatedAt: 1700000000000 });
  assert.ok(!out.includes('undefined') && out.length <= MAX_HANDOFF_CHARS);
});

test('T13 纠偏指代回归（live-test 真实案例）：有引用附来源、无引用降级待核对、无指代保持原样', () => {
  const real = promptLine('p1', [{ type: 'text', text: '> 距月重置不足 48 小时硬豁免线：一律不高危\n\n这个是不对的，你还要叠加你说的平均消耗一起考虑啊，我是提醒你要加入重置时间的考虑因素' }], 100);
  const f1 = extractTailHandoffFacts(real);
  const out1 = buildHandoffDraft({ facts: f1, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out1.includes('指代来源·用户引述：距月重置不足 48 小时硬豁免线'), out1.slice(out1.indexOf('## 4.'), out1.indexOf('## 5.')));

  const noQuote = promptLine('p2', '这个是不对的，你还要叠加你说的平均消耗一起考虑啊', 200);
  const f2 = extractTailHandoffFacts(noQuote);
  const out2 = buildHandoffDraft({ facts: f2, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  const sec4 = out2.slice(out2.indexOf('## 4.'), out2.indexOf('## 5.'));
  assert.ok(sec4.includes('[待核对] 纠偏原话含未解析指代：'), sec4);
  assert.ok(sec4.includes('Grep') && !sec4.includes('- 老板原话纠偏：这个是不对的'), sec4);

  const plain = promptLine('p3', '不要用固定 85% 线了', 300);
  const f3 = extractTailHandoffFacts(plain);
  const rep3 = f3.doNotRepeat.join('\n');
  assert.ok(rep3.includes('老板原话纠偏：不要用固定 85% 线了'), rep3);
});

test('T14 文件候选裁剪顺序（live-test 回归）：关键源码在旧截断范围外仍进入 codeFiles', () => {
  const lines = [];
  lines.push(callLine('k1', 'Edit', { file_path: '/ws/repo/src/content/cache-hint.js' }, 10));
  lines.push(callLine('k2', 'Edit', { file_path: '/ws/repo/src/content/widget-structure.js' }, 11));
  lines.push(callLine('k3', 'Edit', { file_path: '/ws/repo/docs/DESIGN.md' }, 12));
  lines.push(callLine('t1', 'Edit', { file_path: '/tmp/mock/server.mjs' }, 13));
  for (let i = 0; i < 30; i += 1) {
    lines.push(callLine(`s${i}`, 'Edit', { file_path: `/ws/repo/scripts/helper-${i}.mjs` }, 100 + i));
  }
  lines.push(callLine('last', 'Edit', { file_path: '/ws/repo/src/content/cache-hint.js' }, 200));
  const facts = extractTailHandoffFacts(lines.join(''));
  assert.ok(facts.codeFiles.includes('/ws/repo/src/content/cache-hint.js'), `关键源码必须在 codeFiles：${facts.codeFiles.join(',')}`);
  assert.ok(facts.codeFiles.includes('/ws/repo/src/content/widget-structure.js'), `第二个关键源码必须在：${facts.codeFiles.join(',')}`);
  assert.ok(!facts.codeFiles.includes('/tmp/mock/server.mjs'));
  assert.ok(!facts.referenceDocs.includes('/tmp/mock/server.mjs'));
  assert.ok(facts.referenceDocs.includes('/ws/repo/docs/DESIGN.md'));
  assert.ok(facts.codeFiles.length <= 12);
  assert.ok(facts.editedFiles.length <= 60);
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.includes('[代码] `/ws/repo/src/content/cache-hint.js`'));
});

test('Todo 三态与验证状态：无快照不冒充全完成，wire 提取成功验证不虚构退出码 0', () => {
  const out = buildHandoffDraft({
    facts: { goal: '修缓存提醒', openTodos: [], todoTotalCount: 0, hasTodoSnapshot: false },
    wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000
  });
  const sec6 = out.slice(out.indexOf('## 6.'), out.indexOf('## 7.'));
  assert.ok(sec6.includes('未提取到可靠待办快照'), `无快照须写诚实提示：${sec6}`);
  assert.ok(!sec6.includes('已全部完成'), '无快照不得推断清单全部完成');

  const wire = [
    callLine('v1', 'Bash', { command: 'npm run lint' }, 100),
    resultLine('v1', { output: 'eslint finished without output' }, 200)
  ].join('');
  const facts = extractTailHandoffFacts(wire);
  const draft = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(draft.includes('npm run lint'), '交接稿须列出该验证命令');
  assert.ok(!draft.includes('退出码 0'), `wire 未记录退出码时不得虚构：${draft}`);
});

test('constraints：最新优先倒序取最多 6 条去重，不被最早 5 条占位', () => {
  const lines = [];
  for (let i = 1; i <= 8; i += 1) lines.push(promptLine(`c${i}`, `第 ${i} 条必须遵守约束甲${i}`, i * 10));
  lines.push(promptLine('c9', '第 8 条必须遵守约束甲8', 90)); // 不同 id 同文本去重
  const facts = extractTailHandoffFacts(lines.join(''));
  assert.equal(facts.constraints.length, 6);
  assert.ok(facts.constraints[0].includes('第 8 条'), `最新约束应在最前：${facts.constraints[0]}`);
  assert.ok(!facts.constraints.some((c) => c.includes('第 1 条必须')));
});

test('AskUserQuestion decisions：预置选项与手打答案解析，同题取最新且去 (Recommended) 尾缀', () => {
  const q1 = { header: '月高危', question: '月额度高危怎么算？', options: [{ label: '固定 85%' }, { label: '日均公式' }] };
  const q2 = { header: '新开会话', question: '交接按钮是否自动新开？', options: [{ label: '只生成并复制' }] };
  const text = [
    askPair('aq1', [q1], { [q1.question]: '固定 85% (Recommended)' }, 100),
    askPair('aq2', [q1, q2], { [q1.question]: '日均公式 (Recommended)', [q2.question]: '只生成并复制' }, 200)
  ].join('');
  const facts = extractTailHandoffFacts(text);
  const joined = facts.decisions.join('\n');
  assert.ok(joined.includes('日均公式') && !joined.includes('固定 85%'), `同题只留最新拍板：${joined}`);
  assert.ok(joined.includes('只生成并复制'));
  assert.ok(!joined.includes('(Recommended)'));
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.includes('日均公式'));
});

test('Todo 未完成与未回答用户指令：openTodos 不含 done，未答指令置顶且旧 Todo 不被附上', () => {
  const text = [
    callLine('td1', 'TodoList', { todos: [
      { title: '已完成任务甲', status: 'done' },
      { title: '已完成任务乙', status: 'done' },
      { title: '正在修月公式', status: 'in_progress' },
      { title: '补回归测试', status: 'pending' },
      { title: '做终审', status: 'pending' }
    ] }, 100),
    endedLine('t1', 200),
    promptLine('p-late', '还要叠加平均消耗一起考虑', 300)
  ].join('');
  const facts = extractTailHandoffFacts(text);
  assert.equal(facts.hasTodoSnapshot, true);
  assert.equal(facts.todoTotalCount, 5);
  assert.equal(facts.openTodos.length, 3);
  assert.ok(!JSON.stringify(facts.openTodos).includes('已完成任务'));
  assert.equal(facts.unansweredLatestUser, '还要叠加平均消耗一起考虑');

  const out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  const sec6 = out.slice(out.indexOf('## 6.'), out.indexOf('## 7.'));
  assert.ok(sec6.includes('立即下一步') && sec6.indexOf('还要叠加平均消耗一起考虑') < sec6.indexOf('正在修月公式') || !sec6.includes('正在修月公式'));
  assert.ok(!sec6.includes('正在修月公式'), '旧 Todo 快照早于最新用户指令，不得附旧 Todo');

  // 无晚到用户指令时立即下一步取首个 in_progress 并列出待办
  const facts2 = extractTailHandoffFacts(text.slice(0, text.lastIndexOf('{"type":"turn.prompt"')));
  const out2 = buildHandoffDraft({ facts: facts2, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  const sec6b = out2.slice(out2.indexOf('## 6.'), out2.indexOf('## 7.'));
  assert.ok(sec6b.includes('继续当前待办：正在修月公式') && sec6b.includes('补回归测试') && !sec6b.includes('已完成任务甲'));
});

test('助手结论从 content.part(text) 按 uuid 去重并只取已完成轮次最后文本块，标 [助手自述·供核对]', () => {
  const text = [
    msgLine('assistant', '旧事件源残片不应进 turnSummaries', { id: 'old-a' }, 120),
    partLine('u-a1', '0', '中途播报：我先看一下文件目录结构内容较多，这是一段普通的中途说明文字。', 140),
    partLine('u-a2', '0', '已修复渠道判断问题，测试 82 项全部通过，并核对了安装字节一致。', 180),
    partLine('u-a2', '0', '已修复渠道判断问题，测试 82 项全部通过，并核对了安装字节一致。', 181),
    endedLine('0', 200),
    partLine('u-b', '1', '第二轮还没结束的正式答复不应被当已完成轮次结论', 250)
  ].join('');
  const facts = extractTailHandoffFacts(text);
  const joined = facts.turnSummaries.join('\n');
  assert.ok(joined.includes('已修复渠道判断问题，测试 82 项全部通过'), `应从 content.part 提取正式结论：${joined}`);
  assert.ok(!joined.includes('中途播报'));
  assert.ok(!joined.includes('第二轮还没结束'));
  assert.equal(facts.turnSummaries.length, 1, '同 uuid 去重后只保留 1 条');
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.includes('[助手自述·供核对]'));
  assert.ok(!out.includes('[已交付结论·供核对]'));
});

test('防重蹈：未恢复失败保留原样错误行，已被同族后续成功测试消除的失败不列入；pass/fail 统计入命令', () => {
  const text = [
    callLine('b1', 'Bash', { command: 'npm test' }, 100),
    resultLine('b1', { output: 'ℹ pass 100\nℹ fail 1\nAssertionError: expected 42 to be 41\nCommand failed with exit code: 1' }, 110),
    callLine('b2', 'Bash', { command: 'npm test' }, 200),
    resultLine('b2', { output: 'ℹ tests 916\nℹ pass 914\nℹ fail 0' }, 210),
    callLine('b3', 'Bash', { command: 'python custom_script.py --run' }, 300),
    resultLine('b3', { output: 'Traceback (most recent call last):\nAssertionError: expected 99 to be 100\nCommand failed with exit code: 1', isError: true }, 310)
  ].join('');
  const facts = extractTailHandoffFacts(text);
  const passCmd = facts.commands.find((c) => c.passCount === 914);
  assert.ok(passCmd && commandStatusText(passCmd) === '通过（pass 914 / fail 0）');
  const failCmd = facts.commands.find((c) => c.command.includes('custom_script'));
  assert.ok(failCmd && failCmd.errorSnippet.includes('AssertionError: expected 99 to be 100'));
  const rep = facts.doNotRepeat.join('\n');
  assert.ok(rep.includes('AssertionError: expected 99 to be 100'), `未恢复失败带原样报错：${rep}`);
  assert.ok(!rep.includes('expected 42 to be 41'), '已被后续 npm test 成功覆盖的失败不列防重蹈');
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.includes('AssertionError: expected 99 to be 100'));
  assert.ok(out.includes('pass 914 / fail 0'));
});

test('文件引用与代码改动分离、skills 与起步核验命令、压缩摘要复用', () => {
  const text = [
    compactionLine(50, '## 当前任务\n完成交接重构\n## 失败教训\n旧斜率方案已排除'),
    callLine('e1', 'Edit', { file_path: '/Users/x/.kimi-code/sessions/wd/sess/agents/main/plans/plan-alpha.md' }, 100),
    callLine('e2', 'Write', { path: 'src/handoff-draft.js' }, 110),
    line({ type: 'file_history.tracked', path: 'src/tracked-only.js', turnId: 1 }, 120),
    callLine('s1', 'Skill', { skill: 'coding-flow:grilling' }, 130),
    callLine('v1', 'Bash', { command: 'npm test' }, 140),
    resultLine('v1', { output: 'pass 50 fail 0' }, 150)
  ].join('');
  const facts = extractTailHandoffFacts(text);
  assert.equal(facts.compactionAt, 50);
  assert.equal(facts.compactionEventAt, 50);
  assert.ok(facts.compactionSummary.includes('完成交接重构'));
  assert.ok(facts.compactionSummaryRaw.includes('旧斜率方案已排除'));
  assert.ok(facts.referenceDocs.some((p) => p.includes('plan-alpha.md')));
  assert.ok(facts.codeFiles.includes('src/handoff-draft.js') && facts.codeFiles.includes('src/tracked-only.js'));
  assert.ok(!facts.codeFiles.some((p) => p.includes('plan-alpha.md')));
  assert.ok(facts.skillsUsed.includes('coding-flow:grilling'));
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.includes('官方最近一次压缩总结') || out.includes('完成交接重构'));
  const sec7 = out.slice(out.indexOf('## 7.'), out.indexOf('## 8.'));
  assert.ok(sec7.includes('plan-alpha.md') && sec7.includes('src/handoff-draft.js'));
  const sec8 = out.slice(out.indexOf('## 8.'), out.indexOf('## 9.'));
  assert.ok(sec8.includes('coding-flow:grilling') && sec8.includes('git status') && sec8.includes('npm test'));
  assert.ok(out.includes('git') && /未.*核验|现场.*核对/.test(out));
  const sec5 = out.slice(out.indexOf('## 5.'), out.indexOf('## 6.'));
  assert.ok(sec5.includes('[压缩前已验证基线]') || sec5.includes('最近一次验证'));
});

test('9 节顺序、长度 ≤6000 恒成立（含极端超长字段确定性兜底）、整体脱敏与无路径回退', () => {
  const baseFacts = {
    compactionSummaryRaw: '',
    goal: '最新目标：修月公式',
    initialGoal: '初始目标：统一渠道',
    windowReachedHead: true,
    openTodos: [{ title: '实现计算', status: 'in_progress' }],
    hasTodoSnapshot: true, todoTotalCount: 2,
    lastTodoAt: 300, lastSubstantiveUserAt: 100,
    decisions: ['月高危：日均公式'], doNotRepeat: ['老板原话纠偏：不要 85 独立线'],
    commands: [{ command: 'npm test', completed: true, failed: false, exitCode: 0, isVerify: true, passCount: 914, failCount: 0 }],
    editedFiles: ['src/a.js'], codeFiles: ['src/a.js'], referenceDocs: [], turnSummaries: [], skillsUsed: [],
    constraints: ['不要自动发送'], wirePath: ''
  };
  const out = buildHandoffDraft({ facts: baseFacts, sessionTitle: '测试交接', sessionId: 'session_x', wirePath: '/tmp/a/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.startsWith('#') && out.length <= MAX_HANDOFF_CHARS);
  assert.equal(MAX_HANDOFF_CHARS, 6000);
  let prev = -1;
  for (let i = 1; i <= 9; i += 1) {
    const idx = out.indexOf(`## ${i}.`);
    assert.ok(idx > prev, `第 ${i} 节顺序错误或缺失`);
    prev = idx;
  }
  assert.ok(out.includes('/tmp/a/wire.jsonl') && !out.includes('undefined'));

  const maxFacts = {
    initialGoal: '起' + '点'.repeat(5000),
    goal: '核' + '心目标'.repeat(3000),
    unansweredLatestUser: '立即做' + '新'.repeat(4000),
    constraints: Array.from({ length: 20 }, () => '约'.repeat(500)),
    editedFiles: Array.from({ length: 12 }, (_, i) => `/repo/${i}/` + 'p'.repeat(2000)),
    codeFiles: Array.from({ length: 12 }, (_, i) => `/repo/${i}/` + 'p'.repeat(2000)),
    referenceDocs: Array.from({ length: 10 }, (_, i) => `/docs/${i}-` + 'd'.repeat(2000) + '.md'),
    commands: Array.from({ length: 8 }, (_, i) => ({ command: `npm test ${i} ` + 'c'.repeat(1500), completed: true, failed: false, isVerify: true, passCount: 10, failCount: 0 })),
    openTodos: Array.from({ length: 30 }, (_, i) => ({ title: `任务${i}` + 't'.repeat(1500), status: 'pending' })),
    hasTodoSnapshot: true, todoTotalCount: 30,
    lastTodoAt: 300, lastSubstantiveUserAt: 100,
    decisions: Array.from({ length: 20 }, (_, i) => `决策${i}` + 'd'.repeat(1000)),
    doNotRepeat: Array.from({ length: 20 }, (_, i) => `纠偏${i}` + 'r'.repeat(1000)),
    turnSummaries: Array.from({ length: 10 }, () => '结'.repeat(1000)),
    compactionSummary: '摘' + 's'.repeat(20000),
    skillsUsed: Array.from({ length: 10 }, () => 'sk'.repeat(100))
  };
  const args = { facts: maxFacts, sessionTitle: '标'.repeat(5000), sessionId: 's'.repeat(2000), wirePath: 'W'.repeat(5000), generatedAt: 1700000000000 };
  const maxOut = buildHandoffDraft(args);
  assert.ok(maxOut.length <= MAX_HANDOFF_CHARS, `极限输出超长：${maxOut.length}`);
  assert.ok(maxOut.includes('核') && maxOut.includes('立即做') && maxOut.includes('任务0'), '核心目标/下一步应优先保留');
  assert.equal(buildHandoffDraft(args), maxOut, '同样输入确定性一致');
  assert.ok(!maxOut.includes('undefined'));

  const secOut = buildHandoffDraft({
    sessionTitle: '排查 sk-abcdefghijklmnop1234',
    sessionId: 's1',
    wirePath: '/tmp/Bearer abcdefgh123456/wire.jsonl',
    facts: { ...baseFacts, goal: '处理 token=abcdef1234567890 失效', constraints: ['密码 password="1234567890abcdef" 别泄露'] }
  });
  assert.ok(!secOut.includes('sk-abcdefghijklmnop1234') && !secOut.includes('abcdefgh123456') && !secOut.includes('abcdef1234567890'));
  assert.ok(secOut.includes('<REDACTED>') && secOut.length <= 6000);

  const noPath = buildHandoffDraft({ facts: baseFacts, sessionTitle: 't', sessionId: 's1', wirePath: '' });
  assert.ok(noPath.includes('未定位到原会话 wire 文件') && !noPath.includes('undefined'));
});


test('T15 摘要模式增量边界：压缩前旧口径不冒充最新要求/硬约束/纠偏，无新增量不伪造最新要求', () => {
  const wire = [
    promptLine('p1', '必须保留旧按钮，不要删除旧按钮', 100),
    endedLine('t1', 110),
    compactionLine(200, '## 当前主任务与最高约束\n最终拍板：删除旧按钮，统一用新按钮'),
    endedLine('t2', 210)
  ].join('');
  const facts = extractTailHandoffFacts(wire);
  assert.equal(facts.compactionAt, 200);
  assert.equal(facts.goal, '', '压缩后无新用户发言不得生成增量最新要求');
  assert.ok(!facts.constraints.some((c) => c.includes('旧按钮')), '压缩前约束不得混入摘要模式增量');
  assert.ok(!facts.doNotRepeat.some((x) => x.includes('保留旧按钮')), '压缩前纠偏不得混入摘要模式增量');
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.includes('最终拍板：删除旧按钮'), '摘要主线口径进入正文');
  assert.ok(!out.includes('最新要求：必须保留旧按钮'), '旧口径不得成为最新要求');
  assert.ok(!out.includes('必须保留旧按钮'), `压缩前旧约束不得进入摘要模式正文：${out}`);
});

test('T16 旧版 compactionSummary 兼容：raw 为空且 summarySections 空时仍按摘要模式解析', () => {
  const facts = {
    compactionSummary: '## 当前主任务与最高约束\n摘要主线：旧摘要仍在\n## 已完成与已验证\n- pass 949',
    compactionSummaryRaw: '',
    summarySections: { goal: '', done: '', next: '', todo: [] },
    compactionAt: 50,
    windowReachedHead: true,
    goal: '',
    initialGoal: '起点'
  };
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/wire.jsonl', generatedAt: 1700000000000 });
  assert.ok(out.includes('任务主线（据最近压缩总结）：摘要主线：旧摘要仍在'), out.slice(0, 600));
  assert.ok(out.includes('[压缩前已验证基线]') && out.includes('pass 949'));
  assert.ok(!out.includes('无官方压缩摘要'), '旧摘要不得被归一为空后误走账本模式');
});
test('T17 账本模式 constraints 并入 §2 硬约束且与 ledgerRuleLines 去重', () => {
  const out = buildHandoffDraft({
    facts: {
      initialGoal: '起点目标：修复交接信息丢失',
      windowReachedHead: true,
      constraints: ['不要自动推送或改远端配置', '不要自动推送或改远端配置'],
      ledgerRuleLines: ['必须保留单行分区按钮'],
      decisions: [], doNotRepeat: [], turnSummaries: []
    },
    wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000
  });
  const sec2 = out.slice(out.indexOf('## 2.'), out.indexOf('## 3.'));
  assert.ok(sec2.includes('必须保留单行分区按钮'), sec2);
  assert.ok(sec2.includes('不要自动推送或改远端配置'), `账本 constraints 必须进入 §2：${sec2}`);

  const dedupOut = buildHandoffDraft({
    facts: {
      initialGoal: '起点目标',
      windowReachedHead: true,
      constraints: ['不要自动推送或改远端配置'],
      ledgerRuleLines: ['必须保留单行分区按钮', '不要自动推送或改远端配置']
    },
    wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000
  });
  const sec2d = dedupOut.slice(dedupOut.indexOf('## 2.'), dedupOut.indexOf('## 3.'));
  assert.equal(sec2d.split('\n').filter((l) => l.includes('不要自动推送或改远端配置')).length, 1, sec2d);

  const p60 = ('必须遵守的交接稿工程约束共用前缀：' + '详'.repeat(60)).slice(0, 60);
  assert.equal(p60.length, 60);
  const c1 = `${p60}，其中甲项必须保留单行布局`;
  const c2 = `${p60}，其中乙项必须保留双色标识`;
  const samePrefixOut = buildHandoffDraft({
    facts: { initialGoal: '起点目标', windowReachedHead: true, constraints: [c1, c2], ledgerRuleLines: [] },
    wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000
  });
  const sec2p = samePrefixOut.slice(samePrefixOut.indexOf('## 2.'), samePrefixOut.indexOf('## 3.'));
  assert.ok(sec2p.includes(c1) && sec2p.includes(c2), `前 60 字相同但后缀不同的约束不得互吞：${sec2p}`);
});

test('T18 sec5_conclusions 组 cap 不小于单行最大长度：两条满长自述都进入 §5 且不超全局预算', () => {
  const s1 = '已完成缓存温度与压缩状态展示修复'.padEnd(250, '甲');
  const s2 = '已补齐多宽度回归测试并安装验证通过'.padEnd(250, '乙');
  assert.ok(s1.length >= 240 && s2.length >= 240);
  const out = buildHandoffDraft({
    facts: { initialGoal: '修复状态条', windowReachedHead: true, turnSummaries: [s1, s2] },
    wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000
  });
  const sec5 = out.slice(out.indexOf('## 5.'), out.indexOf('## 6.'));
  assert.ok(sec5.includes(s1) && sec5.includes(s2), `两条满长助手自述都应完整保留：${sec5}`);
  assert.ok(out.length <= MAX_HANDOFF_CHARS);
});

test('T19 中途追加要求过滤无上下文裸选项代号（做B/选A）且不误伤正常含字母指令', () => {
  const wire = [
    promptLine('p0', '起点目标：把底部缓存压缩信息整理清楚', 10),
    endedLine('t0', 11),
    promptLine('p1', '做B', 20),
    endedLine('t1', 21),
    promptLine('p2', '选A', 30),
    endedLine('t2', 31),
    promptLine('p3', '中途正常要求：把K3.2 Flash与Pro对比表对齐到最新口径', 40),
    endedLine('t3', 41),
    promptLine('p4', '最新收尾指令：核对无误后重新实装桌面', 50),
    endedLine('t4', 51)
  ].join('');
  const facts = extractTailHandoffFacts(wire);
  assert.ok(!facts.userRequirementLines.some((l) => /^(?:做|选)?[A-D]$/i.test(l)), `裸选项代号不得进入 userRequirementLines：${JSON.stringify(facts.userRequirementLines)}`);
  assert.ok(facts.userRequirementLines.some((l) => l.includes('把K3.2 Flash与Pro对比表对齐')), JSON.stringify(facts.userRequirementLines));
  assert.equal(facts.goal, '最新收尾指令：核对无误后重新实装桌面', '正常最新要求不受影响');
});

test('T20 user_changes 组 cap 不再把 6 条正常追加需求静默砍剩一半', () => {
  const reqs = Array.from({ length: 6 }, (_, i) => `第${i + 1}条追加需求：把底部状态栏里缓存温度、压缩次数与交接提醒的配色、间距和悬停提示文案都按最新设计稿统一调整到位并实装核对`);
  const wire = [
    promptLine('p0', '起点目标：重做底部状态条', 10),
    endedLine('t0', 11),
    ...reqs.flatMap((r, i) => [promptLine(`pu${i}`, r, 20 + i * 2), endedLine(`tu${i}`, 21 + i * 2)]),
    promptLine('pLast', '最新收尾指令：确认后重新实装并做交接对比测试', 100),
    endedLine('tLast', 101)
  ].join('');
  const facts = extractTailHandoffFacts(wire);
  assert.equal(facts.userRequirementLines.length, 6, `6 条不同追加要求都应收集到：${JSON.stringify(facts.userRequirementLines)}`);
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000 });
  for (const r of reqs) {
    assert.ok(out.includes(r), `交接稿应包含追加要求「${r}」`);
  }
  assert.ok(out.length <= MAX_HANDOFF_CHARS);
});

test('T21 摘要模式 §2 剔除 ---、空壳冒号标题、折行括号残片，保留完整规则且硬约束不收空标题', () => {
  const summary = [
    '## 当前主任务与最高约束',
    '---',
    '7. **CUA 对同一 session 重测（必须先重载窗口加载新 bundle！）**：',
    '- **Git 远端/历史状态**（上一轮做完的，勿误改）：',
    '- 改前已核实的根因关键数值：',
    "- 'turn.prompt'、剪贴板恢复）。",
    '***',
    '___',
    '月公式：月底预计 >105% 判高危，不要另设固定 85% 线',
    '必须保留单行分区布局，不要自动压缩',
    '4.0.1.20 必须保持版本锁',
    '普通背景说明：本轮只调整交接稿本地抽取质量'
  ].join('\n');
  const facts = extractTailHandoffFacts(compactionLine(100, summary) + promptLine('p1', '继续', 120));
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000 });
  const sec2 = out.slice(out.indexOf('## 2.'), out.indexOf('## 3.'));
  for (const bad of ['- ---', '- ***', '- ___', 'CUA 对同一 session 重测', 'Git 远端/历史状态', '改前已核实的根因关键数值', '剪贴板恢复']) {
    assert.ok(!sec2.includes(bad), `§2 不应混入「${bad}」：\n${sec2}`);
  }
  assert.ok(sec2.includes('月公式：月底预计 >105% 判高危'), sec2);
  assert.ok(sec2.includes('必须保留单行分区布局'), sec2);
  assert.ok(sec2.includes('4.0.1.20 必须保持版本锁'), `行首语义版本号不得被当列表编号剥掉：${sec2}`);
  assert.ok(sec2.includes('普通背景说明：本轮只调整交接稿本地抽取质量'), sec2);

  const fallbackSummary = [
    '### 其他未识别小节',
    '---',
    '1. **步骤一：准备环境**：',
    '规则口径：版本号必须保持 4.0.1.20',
    '必须保留输入框草稿不被覆盖'
  ].join('\n');
  const fbOut = buildHandoffDraft({
    facts: extractTailHandoffFacts(compactionLine(100, fallbackSummary)),
    wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000
  });
  const fbSec2 = fbOut.slice(fbOut.indexOf('## 2.'), fbOut.indexOf('## 3.'));
  assert.ok(!fbSec2.includes('步骤一') && !fbSec2.includes('- ---'), fbSec2);
  assert.ok(fbSec2.includes('规则口径：版本号必须保持 4.0.1.20') && fbSec2.includes('必须保留输入框草稿不被覆盖'), fbSec2);
});

test('T22 严格验证口径：build/pack/install 不抢 lastVerifyFact 与 §8，Edit .md 不触发验证后改码误报', () => {
  const wire = [
    callLine('e0', 'Edit', { file_path: 'src/before.js' }, 50),
    callLine('v1', 'Bash', { command: 'npm run lint && npm test' }, 100),
    resultLine('v1', { output: 'ℹ tests 990\nℹ pass 988\nℹ fail 0\nℹ skipped 2' }, 110),
    callLine('i1', 'Bash', { command: 'npm run build && npm run pack:patch && bash dist-patch/install.sh' }, 200),
    resultLine('i1', { output: 'installed ok' }, 210),
    callLine('d1', 'Edit', { file_path: 'docs/DESIGN.md' }, 300)
  ].join('');
  const facts = extractTailHandoffFacts(wire);
  assert.equal(facts.lastVerifyFact?.command, 'npm run lint && npm test');
  assert.equal(facts.lastCodeEditAt, 50, 'Edit .md 不得更新 lastCodeEditAt');
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000 });
  const sec5 = out.slice(out.indexOf('## 5.'), out.indexOf('## 6.'));
  assert.ok(sec5.includes('最近一次验证：`npm run lint && npm test` → 通过（pass 988 / fail 0）'), sec5);
  assert.ok(!sec5.includes('验证后又有代码文件改动') && !sec5.includes('install.sh'), sec5);
  assert.ok(sec5.includes('其后无新的代码文件改动记录'), sec5);
  const sec8 = out.slice(out.indexOf('## 8.'), out.indexOf('## 9.'));
  assert.ok(!sec8.includes('install.sh') && !sec8.includes('pack:patch'), sec8);
  assert.ok(sec8.includes('npm run lint && npm test'), sec8);

  const afterCodeEdit = extractTailHandoffFacts(wire + callLine('e2', 'Edit', { file_path: 'src/after.js' }, 400));
  const out2 = buildHandoffDraft({ facts: afterCodeEdit, wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000 });
  assert.ok(out2.includes('验证后又有代码文件改动，需重跑确认'), out2);

  const fallbackOnlyInstall = buildHandoffDraft({
    facts: {
      commands: [{ command: 'bash dist-patch/install.sh', completed: true, failed: false, isVerify: true, exitCode: 0 }],
      orientCommands: ['git status --short --branch', 'npm run pack:patch']
    },
    wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000
  });
  assert.ok(!fallbackOnlyInstall.includes('最近一次验证'), fallbackOnlyInstall);
  assert.ok(!fallbackOnlyInstall.includes('建议先跑测试核对：`npm run pack:patch`'), fallbackOnlyInstall);

  const withExportAndCommit = extractTailHandoffFacts([
    callLine('v2', 'Bash', { command: 'export PATH="$HOME/codeing/node/bin:$PATH" && npm run lint && npm test' }, 100),
    resultLine('v2', { output: 'pass 995 fail 0' }, 110),
    callLine('gc', 'Bash', { command: 'git commit -m "local test"' }, 180),
    resultLine('gc', { output: '[master abc] local test' }, 190)
  ].join(''));
  assert.equal(withExportAndCommit.lastVerifyFact?.command, 'export PATH="$HOME/codeing/node/bin:$PATH" && npm run lint && npm test');
});

test('T23 压缩前已验证基线只收真实结果信号，排除行号引用、条件规则与 hook 闸解释句', () => {
  const summary = [
    '## 已完成与已验证',
    "- 1727 行：要求 'APPROVE' 且 'seq >= max(code_edit_seq, start_seq)'",
    '- 1745–1749 行：终审 APPROVE 后若主代理再 Edit/Write 需重审',
    '- 如果改了代码，hook Stop 闸要求重新 APPROVE 并检查载荷 v=999',
    '- 单纯解释 hook 闸逻辑：payload 校验与 lint 通过条件',
    '- 回归复跑：3 项测试未通过',
    '- lint 不通过，存在 2 个错误',
    '- lint 没有通过',
    '- lint 无法通过静态检查',
    '- 尚未实装，载荷 v=beef0001',
    '- npm run lint && npm test：pass 988 / fail 0',
    '- lint 通过，0 警告',
    '- 已安装桌面补丁，载荷 v=abc12345'
  ].join('\n');
  const facts = extractTailHandoffFacts(compactionLine(100, '## 当前主任务\n完成交接修复\n' + summary));
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000 });
  const sec5 = out.slice(out.indexOf('## 5.'), out.indexOf('## 6.'));
  assert.ok(sec5.includes('pass 988 / fail 0'), sec5);
  assert.ok(sec5.includes('lint 通过，0 警告'), sec5);
  assert.ok(sec5.includes('载荷 v=abc12345'), sec5);
  for (const neg of ['未通过', '不通过', '没有通过', '无法通过', '尚未实装']) {
    assert.ok(!sec5.includes(neg), `失败结果不得冒充已验证基线（${neg}）：\n${sec5}`);
  }
  assert.ok(!sec5.includes('1727 行') && !sec5.includes('1745') && !sec5.includes('如果改了代码') && !sec5.includes('hook 闸逻辑'), sec5);

  const extraCases = [
    ['- lint 未能通过', false, '未能通过'],
    ['- lint 没通过', false, '没通过'],
    ['- 实装失败，载荷 v=deadbeef', false, '实装失败'],
    ['- 未实装，载荷 v=deadbeef', false, '未实装'],
    ['- 安装未成功，载荷 v=deadbeef', false, '安装未成功'],
    ['- 安装没有成功，载荷 v=deadbeef', false, '安装没有成功'],
    ['- 安装没能成功，载荷 v=deadbeef', false, '安装没能成功'],
    ['- 实装没有完成，载荷 v=deadbeef', false, '实装没有完成'],
    ['- 安装成功，载荷 v=deadbeef', true, '安装成功，载荷 v=deadbeef'],
    ['- 复跑结果：0 通过', false, '0 通过'],
    ['- 单测汇总：pass 0 / fail 0', false, 'pass 0'],
    ['- 回归核对结果：988 通过', true, '回归核对结果：988 通过'],
    ['- lint 无异常通过', true, 'lint 无异常通过']
  ];
  for (const [lineText, expected, needle] of extraCases) {
    const o = buildHandoffDraft({
      facts: extractTailHandoffFacts(compactionLine(100, `## 当前主任务\n修复\n## 已完成与已验证\n${lineText}`)),
      wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000
    });
    assert.equal(o.includes(needle), expected, `基线「${lineText}」期望收录=${expected}：\n${o}`);
  }
});

test('T24 AUQ 拍板滤掉非预设「吗/呢」疑问句且保留预设标签与正常结论', () => {
  const q1 = { header: '权限疑问', question: '切目标模式会停下吗？', options: [{ label: '切过去' }] };
  const q2 = { header: '改法疑问', question: '要不要调整？', options: [{ label: '调整' }] };
  const qPreset = { header: '预设尾字', question: '选哪个预设？', options: [{ label: '自动吗' }] };
  const qOk1 = { header: '删除白名单', question: '删除策略？', options: [{ label: 'yolo + 精确删除白名单' }] };
  const qOk2 = { header: '布局', question: '布局？', options: [{ label: '单行分区合并' }] };
  const text = [
    askPair('a1', [q1], { [q1.question]: '自主执行：如果是涉及到工作区内的删除等操作，yolo会停下，切到目标模式会自动吗' }, 10),
    askPair('a2', [q2], { [q2.question]: '这个方案要不要改呢？' }, 20),
    askPair('a3', [qPreset], { [qPreset.question]: '自动吗 (Recommended)' }, 30),
    askPair('a4', [qOk1], { [qOk1.question]: 'yolo + 精确删除白名单' }, 40),
    askPair('a5', [qOk2], { [qOk2.question]: '单行分区合并' }, 50)
  ].join('');
  const facts = extractTailHandoffFacts(text);
  const joined = facts.decisions.join('\n');
  assert.ok(!joined.includes('会自动吗') && !joined.includes('要不要改呢'), joined);
  assert.ok(joined.includes('预设尾字：自动吗'), joined);
  assert.ok(joined.includes('删除白名单：yolo + 精确删除白名单') && joined.includes('布局：单行分区合并'), joined);
});

test('T25 同文件相对/绝对路径合并优先保留绝对路径，codeFiles/referenceDocs 不互重', () => {
  const abs = '/Users/testdev/codeing/coding-flow/tests/test_decompose_and_verify.py';
  const rel = 'tests/test_decompose_and_verify.py';
  const absDoc = '/Users/testdev/codeing/coding-flow/docs/DESIGN.md';
  const relDoc = 'docs/DESIGN.md';
  const wire = [
    callLine('e1', 'Edit', { file_path: abs }, 10),
    callLine('e2', 'Write', { file_path: rel }, 20),
    callLine('e3', 'Edit', { file_path: relDoc }, 30),
    callLine('e4', 'Edit', { file_path: absDoc }, 40),
    callLine('e5', 'Edit', { file_path: 'src/first.js' }, 50),
    callLine('e6', 'Write', { file_path: '/ws/proj/src/first.js' }, 60)
  ].join('');
  const facts = extractTailHandoffFacts(wire);
  assert.deepEqual(facts.codeFiles.filter((p) => p.endsWith('test_decompose_and_verify.py')), [abs]);
  assert.deepEqual(facts.referenceDocs.filter((p) => p.endsWith('DESIGN.md')), [absDoc]);
  assert.deepEqual(facts.codeFiles.filter((p) => p.endsWith('src/first.js')), ['/ws/proj/src/first.js']);
  assert.equal(facts.editedFiles.filter((p) => p.endsWith('test_decompose_and_verify.py')).length, 1);
  assert.ok(!facts.codeFiles.some((p) => facts.referenceDocs.includes(p)));

  const out = buildHandoffDraft({
    facts: {
      ...facts,
      codeFiles: [rel, abs, 'docs/DESIGN.md'],
      referenceDocs: ['docs/DESIGN.md', absDoc]
    },
    wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000
  });
  assert.equal(out.split('test_decompose_and_verify.py').length - 1, 1, out.slice(out.indexOf('## 7.')));
  assert.equal(out.split('DESIGN.md').length - 1, 1, out.slice(out.indexOf('## 7.')));
});

test('T26 摘要模式 turnSummaries 只取压缩后已完成回合文本，不够 2 条不硬凑', () => {
  const summary = '## 当前主任务\n继续修复交接稿';
  const base = [
    partLine('pre-1', 't0', '压缩前旧状态结论：功能已经全部完成并验证通过，不需要再改任何文件。', 150),
    endedLine('t0', 180),
    compactionLine(200, summary),
    partLine('post-1', 't1', '压缩后最新进度：已完成提醒冷却逻辑修改并跑通全部定向回归测试，未出现失败用例。', 250),
    endedLine('t1', 260)
  ].join('');
  const facts1 = extractTailHandoffFacts(base);
  assert.equal(facts1.turnSummaries.length, 1);
  assert.ok(facts1.turnSummaries[0].includes('压缩后最新进度'));

  const noPost = extractTailHandoffFacts([
    partLine('pre-only', 't0', '压缩前旧状态结论：功能已经全部完成并验证通过，不需要再改任何文件。', 150),
    endedLine('t0', 180),
    compactionLine(200, summary),
    endedLine('t2', 260)
  ].join(''));
  assert.deepEqual(noPost.turnSummaries, []);

  const twoPost = extractTailHandoffFacts(base + [
    partLine('post-2', 't2', '压缩后第二条结论：桌面实装产物哈希五处一致且 doctor 自检全部通过无告警。', 270),
    endedLine('t2', 280)
  ].join(''));
  assert.equal(twoPost.turnSummaries.length, 2);
});

test('T27a 未答指令与起点目标相同时 §1/§6 不重复任务书，且保留当前 Todo 列表与编号项', () => {
  const longTask = '请在仓库完成交接质量优化任务，必须保留所有红线约束并核对真实验证结果：' + '补充细节说明。'.repeat(40);
  const wire = [
    promptLine('p1', longTask, 100),
    callLine('td1', 'TodoList', { todos: [{ title: '核对真实交接样本质量', status: 'in_progress' }, { title: '整理复审结论', status: 'pending' }] }, 130)
  ].join('');
  const facts = extractTailHandoffFacts(wire);
  assert.ok(facts.unansweredLatestUser.length >= 60, 'extract 的 unansweredLatestUser 字段仍返回');
  const out = buildHandoffDraft({ facts: { ...facts, windowReachedHead: true }, wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000 });
  const sec1 = out.slice(out.indexOf('## 1.'), out.indexOf('## 2.'));
  const sec6 = out.slice(out.indexOf('## 6.'), out.indexOf('## 7.'));
  assert.ok(sec1.includes('会话起点目标：'), sec1);
  assert.ok(!sec1.includes('尚未回答的最新用户指令'), sec1);
  assert.equal(sec1.split('请在仓库完成交接质量优化任务').length - 1, 1, `起点目标在 §1 只出现一次：${sec1}`);
  assert.ok(!sec6.includes('优先处理尚未回答的最新用户指令') && !sec6.includes('请在仓库完成交接质量优化任务'), sec6);
  assert.ok(sec6.includes('继续当前待办：核对真实交接样本质量'), sec6);
  assert.ok(sec6.includes('1. [进行中] 核对真实交接样本质量') && sec6.includes('2. [待办] 整理复审结论'), `Todo 编号列表不能被清空：${sec6}`);
});

test('T27b 与起点目标不同的新未答指令（含压缩后新指令）仍走未答优先，主线同文不误报未答', () => {
  const wireA = [
    promptLine('p0', '先做缓存基础改造', 10),
    endedLine('t0', 20),
    promptLine('p1', '另外再加一个必须保留双行的按钮', 50)
  ].join('');
  const outA = buildHandoffDraft({ facts: extractTailHandoffFacts(wireA), wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000 });
  const sec6a = outA.slice(outA.indexOf('## 6.'), outA.indexOf('## 7.'));
  assert.ok(outA.includes('尚未回答的最新用户指令'), outA.slice(0, 600));
  assert.ok(sec6a.includes('优先处理尚未回答的最新用户指令：另外再加一个必须保留双行的按钮'), sec6a);

  const sum = '## 当前主任务与最高约束\n完成缓存主线重构\n';
  const wireB = [
    promptLine('p0', '旧起点任务必须保留', 50),
    endedLine('t0', 60),
    compactionLine(100, sum),
    promptLine('p1', '完成缓存主线重构', 120)
  ].join('');
  const outB = buildHandoffDraft({ facts: extractTailHandoffFacts(wireB), wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000 });
  assert.ok(!outB.includes('尚未回答的最新用户指令'), `与摘要主线相同的未答句不重复列未答：${outB.slice(0, 700)}`);
});

test('T27c rawF 两侧均为截断带 … 的同一长指令时 build 侧也去重', () => {
  const prefix = '目标前缀：' + '甲'.repeat(220);
  const a = prefix.slice(0, 199) + '…';
  const b = prefix.slice(0, 197) + '…';
  const out = buildHandoffDraft({
    facts: { initialGoal: a, goal: a, unansweredLatestUser: b, windowReachedHead: true },
    wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000
  });
  const sec1 = out.slice(out.indexOf('## 1.'), out.indexOf('## 2.'));
  assert.ok(!sec1.includes('尚未回答的最新用户指令'), sec1);
  assert.equal(sec1.split('目标前缀：').length - 1, 1, sec1);
});

test('T28 超长目标与规则在 200/260 字边界截断加 …，不留半标识符硬切', () => {
  const longGoal = '必须保留交接稿真实验证口径' + '逐项核对字节一致性。'.repeat(25) + 'inCooldownTriggerThresholdValue = 42 不要改';
  const longRule = '硬约束：不要修改阈值上限，' + '必须逐项核对每个边界字段与返回值，'.repeat(35) + 'inCooldownThresholdValue=999 必须保留';
  const facts = extractTailHandoffFacts(promptLine('p1', longGoal + '。' + longRule, 10));
  assert.ok(facts.initialGoal.length <= 200 && facts.initialGoal.endsWith('…'), `initialGoal 应以 … 显式截断且 ≤200：len=${facts.initialGoal.length} tail=${facts.initialGoal.slice(-20)}`);
  assert.ok(facts.ledgerRuleLines.every((l) => l.length <= 260));
  assert.ok(facts.ledgerRuleLines.some((l) => l.includes('不要修改阈值上限') && l.endsWith('…') && l.length <= 260), `超长规则应句边界截断加 …：${JSON.stringify(facts.ledgerRuleLines)}`);
  assert.ok(!facts.ledgerRuleLines.some((l) => /[A-Za-z0-9]$/.test(l) && !l.endsWith('。') && !l.endsWith('…')), `不得切出半标识符：${JSON.stringify(facts.ledgerRuleLines)}`);
});

test('T29 测试族恢复按验证键全覆盖消除，不被仅 lint 或仅 test 部分绿误消，build 恢复不回归', () => {
  const cmdRes = (id, command, t, out, isErr = false) => [
    callLine(id, 'Bash', { command }, t),
    resultLine(id, { output: out, isError: isErr }, t + 1)
  ].join('');

  const c1 = cmdRes('n1', 'node --test tests/a.test.js', 10, 'pass 36\nfail 1\nAssertionError: boom\nCommand failed with exit code: 1') +
    cmdRes('full1', 'export PATH="$HOME/codeing/node/bin:$PATH" && npm run lint && npm test', 50, 'pass 995\nfail 0');
  assert.ok(!extractTailHandoffFacts(c1).doNotRepeat.some((l) => l.includes('node --test tests/a.test.js')), '后续全量 lint+test 绿应消除 node --test RED');

  const c2 = cmdRes('n1', 'node --test tests/a.test.js', 10, 'pass 36\nfail 1\nAssertionError: boom\nCommand failed with exit code: 1') +
    cmdRes('lintOnly', 'npm run lint', 50, 'eslint finished clean');
  assert.ok(extractTailHandoffFacts(c2).doNotRepeat.some((l) => l.includes('node --test tests/a.test.js')), '仅 lint 绿不得清掉测试失败');

  const c3 = cmdRes('lt1', 'npm run lint && npm test', 10, 'pass 36\nfail 1\nAssertionError: lint boom\nCommand failed with exit code: 1') +
    cmdRes('tOnly', 'npm test', 50, 'pass 995\nfail 0');
  assert.ok(extractTailHandoffFacts(c3).doNotRepeat.some((l) => l.includes('npm run lint && npm test')), '仅 npm test 绿不得清掉含 lint 的混合失败');

  const c4 = cmdRes('b1', 'npm run build', 10, 'Error: build failed\nCommand failed with exit code: 1', true) +
    cmdRes('b2', 'npm run build', 50, 'build done');
  assert.ok(!extractTailHandoffFacts(c4).doNotRepeat.some((l) => l.includes('npm run build →')), '后续 build 成功应消除旧 build 失败');
});

test('T30 账本 §2 滤背景复盘句并按句切分保留独立规则，不把背景与规则揉成一条', () => {
  const text = '刚查明并现场确认了一个新 bug：底部条按钮在冷却内消失，根因就是任务 A。上次 CUA 实测照出了 5 个既有瑕疵。修改契约：必须保留版本号 4.0.1.20，不要自动压缩。非额度提醒必须返回 none。';
  const facts = extractTailHandoffFacts(promptLine('p1', text, 10));
  const rules = facts.ledgerRuleLines;
  assert.ok(!rules.some((l) => l.includes('刚查明') || l.includes('根因就是任务') || l.includes('上次 CUA 实测照出')), `背景句不得进硬规则：${JSON.stringify(rules)}`);
  assert.ok(rules.some((l) => l.includes('必须保留版本号 4.0.1.20') && l.includes('不要自动压缩')), JSON.stringify(rules));
  assert.ok(rules.some((l) => l.includes('非额度提醒必须返回 none') && !l.includes('版本号')), `句号分隔的规则不应与前句揉在一起：${JSON.stringify(rules)}`);

  const out = buildHandoffDraft({ facts: { ...facts, windowReachedHead: true }, wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000 });
  const sec2 = out.slice(out.indexOf('## 2.'), out.indexOf('## 3.'));
  assert.ok(!sec2.includes('刚查明') && !sec2.includes('根因就是任务'), sec2);
});

test('T31 纯进度过程播报不进 turnSummaries，真实结果结论保留且旧预告正则不回退', () => {
  const wire = [
    partLine('c1', 't1', '拿到精确结构了：父组节点带动作，现在按路径前缀找父组点击切换并读取预览结果。', 150),
    endedLine('t1', 180),
    partLine('c2', 't2', '已完成交接稿去重与截断优化，全量测试 pass 995 / fail 0 通过。', 200),
    endedLine('t2', 210),
    partLine('c3', 't3', '接下来我去补字段然后再验证一下确保所有边界场景覆盖完整。', 220),
    endedLine('t3', 230)
  ].join('');
  const facts = extractTailHandoffFacts(wire);
  assert.equal(facts.turnSummaries.length, 1, JSON.stringify(facts.turnSummaries));
  assert.ok(facts.turnSummaries[0].includes('已完成交接稿去重与截断优化'), JSON.stringify(facts.turnSummaries));
});

test('T32a userRequirementLines 的 140 截断真实走句边界加省略号', () => {
  const longReq = '中途追加规则：必须保留交接稿逐节验收口径，' + '每个细节都要对照原日志核实，'.repeat(18) + 'inCooldownValue=123 不能改';
  const wireReq = promptLine('p0', '初始起点目标：先搭基础框架', 5) + promptLine('p1', longReq, 10) + promptLine('p2', '最新收尾指令：核对样本', 50);
  const factsReq = extractTailHandoffFacts(wireReq);
  assert.ok(factsReq.userRequirementLines.some((l) => l.includes('中途追加规则') && l.length <= 140 && l.endsWith('…')),
    `userRequirementLines 超长首句应以 … 截断且 ≤140：${JSON.stringify(factsReq.userRequirementLines)}`);
});

test('T32c ≤140 字短多句中途要求完整保留后续句子，不被首句拆分丢句', () => {
  const shortMulti = '先记一条背景说明。必须保留版本号 4.0.1.20 不要改远端';
  const wire = promptLine('p0', '初始起点目标', 5) + promptLine('p1', shortMulti, 10) + promptLine('p2', '最新收尾指令', 50);
  const facts = extractTailHandoffFacts(wire);
  assert.ok(facts.userRequirementLines.some((l) => l.includes('必须保留版本号 4.0.1.20') && l.includes('先记一条背景说明')),
    `短多句应整条保留：${JSON.stringify(facts.userRequirementLines)}`);
});

test('T32b constraints 最多 6 条不被单条多子句 prompt 突破且去重', () => {
  const manyClauses = Array.from({ length: 9 }, (_, i) => `第${i + 1}条必须遵守约束条件甲${i + 1}`).join('。');
  const factsC = extractTailHandoffFacts(promptLine('pc', manyClauses, 20));
  assert.equal(factsC.constraints.length, 6, `单 prompt 多约束子句也不得超过 6 条：${factsC.constraints.length} -> ${JSON.stringify(factsC.constraints)}`);
  assert.equal(new Set(factsC.constraints).size, factsC.constraints.length);
  assert.ok(factsC.constraints.every((c) => c.length <= 100));
});

test('T33a 多轮用户消息后最新未答指令等于 goal 时 §1 不双写、§6 有新鲜 Todo 优先走 Todo 不三遍复述', () => {
  const wire = [
    promptLine('p0', '第一条起点任务：先修冷却提醒优先级', 10),
    endedLine('t0', 20),
    promptLine('p1', '最新指令：继续优化交接文档质量并做错误与误导实测', 30),
    callLine('td1', 'TodoList', { todos: [{ title: '按指令跑真实交接审计', status: 'in_progress' }, { title: '写实测结论', status: 'pending' }] }, 40)
  ].join('');
  const out = buildHandoffDraft({ facts: { ...extractTailHandoffFacts(wire), windowReachedHead: true }, wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000 });
  const sec1 = out.slice(out.indexOf('## 1.'), out.indexOf('## 2.'));
  const sec6 = out.slice(out.indexOf('## 6.'), out.indexOf('## 7.'));
  assert.equal(sec1.split('最新指令：继续优化交接文档质量并做错误与误导实测').length - 1, 1, `§1 最新指令只出现一次：\n${sec1}`);
  assert.ok(!sec1.includes('最新要求：最新指令'), sec1);
  assert.ok(!sec6.includes('最新指令：继续优化交接文档质量并做错误与误导实测'), `§6 不应再复制任务句：\n${sec6}`);
  assert.ok(sec6.includes('继续当前待办：按指令跑真实交接审计') && sec6.includes('1. [进行中] 按指令跑真实交接审计'), sec6);

  const wireStaleTodo = [
    promptLine('p0', '第一条起点任务', 10),
    endedLine('t0', 20),
    callLine('td0', 'TodoList', { todos: [{ title: '旧待办', status: 'pending' }] }, 25),
    promptLine('p1', '最新指令：处理一个全新问题', 30)
  ].join('');
  const outStale = buildHandoffDraft({ facts: { ...extractTailHandoffFacts(wireStaleTodo), windowReachedHead: true }, wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000 });
  const sec6Stale = outStale.slice(outStale.indexOf('## 6.'), outStale.indexOf('## 7.'));
  assert.ok(sec6Stale.includes('优先处理尚未回答的最新用户指令：最新指令：处理一个全新问题') && !sec6Stale.includes('旧待办'), `无新鲜 Todo 时未答指令仍优先且不附旧 Todo：\n${sec6Stale}`);
});

test('T33b §2 省略号截断长短版本不误判为不同而重复，markdown 标题碎片不进账本规则', () => {
  const core = '非额度类提醒分支在 inCooldown 时必须返回 none 并保留 suppressed 原因码，' + '附加约束细节说明，'.repeat(20) + '末尾约束不得自动压缩';
  const facts = {
    windowReachedHead: true,
    initialGoal: '起点目标',
    ledgerRuleLines: [core.slice(0, 248) + '…'],
    constraints: [core.slice(0, 118) + '…', '## 一、背景（已查实的根因） 1. 刚完成某修复但含阈值%字样'],
    doNotRepeat: [], turnSummaries: []
  };
  const out = buildHandoffDraft({ facts, wirePath: '/tmp/w.jsonl', generatedAt: 1700000000000 });
  const sec2 = out.slice(out.indexOf('## 2.'), out.indexOf('## 3.'));
  const bullets = sec2.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(bullets.length, 1, `同一规则的长短省略号版本只保留一条：\n${sec2}`);
  assert.ok(bullets[0].includes('末尾约束不得自动压缩'), bullets[0]);
  assert.ok(!sec2.includes('## 一、背景'), sec2);

  const fromExtract = extractTailHandoffFacts(promptLine('p1', '## 一、背景 必须包含阈值%但其实是标题碎片。必须保留版本号 4.0.1.20 不要自动压缩', 10));
  assert.ok(fromExtract.ledgerRuleLines.every((l) => !l.includes('##') && !l.includes('标题碎片')), JSON.stringify(fromExtract.ledgerRuleLines));
  assert.ok(fromExtract.ledgerRuleLines.some((l) => l.includes('必须保留版本号 4.0.1.20')), `同 prompt 后续独立规则仍保留：${JSON.stringify(fromExtract.ledgerRuleLines)}`);
});
