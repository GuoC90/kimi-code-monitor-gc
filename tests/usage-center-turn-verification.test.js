import test from 'node:test';
import assert from 'node:assert/strict';
import { isVerificationCommand, computeTurnVerificationSignal } from '../src/usage-center/handoff-draft.js';

const ts = 1_800_000_000_000;

function promptLine(text, originKind) {
  const obj = { type: 'turn.prompt', time: ts, input: text };
  if (originKind !== undefined) obj.origin = { kind: originKind };
  return JSON.stringify(obj);
}

function callLine(callId, command, name = 'Bash') {
  return JSON.stringify({
    type: 'context.append_loop_event',
    event: { type: 'tool.call', toolCallId: callId, name, args: JSON.stringify({ command }) }
  });
}

function resultLine(callId, output, isError = false) {
  return JSON.stringify({
    type: 'context.append_loop_event',
    event: { type: 'tool.result', toolCallId: callId, result: { output, isError } }
  });
}

test('isVerificationCommand：白名单命中与链式命令', () => {
  for (const cmd of [
    'npm test', 'npm run test:unit', 'node --test tests/a.test.js', 'npx vitest run', 'pytest -q',
    'python3 -m unittest', 'npm run lint', 'npm run lint && npm test', 'npx eslint src/', './node_modules/.bin/tsc --noEmit',
    'npm run build', 'git commit -m "fix"', 'cargo test'
  ]) {
    assert.equal(isVerificationCommand(cmd), true, `应命中: ${cmd}`);
  }
  for (const cmd of ['ls -la', 'git status', 'git diff', 'cat package.json', 'echo test', 'Write src/a.js']) {
    assert.equal(isVerificationCommand(cmd), false, `不应命中: ${cmd}`);
  }
});

test('computeTurnVerificationSignal：本轮最后一条验证结果决定、新用户提问重置', () => {
  const okTurn = [promptLine('修一下 bug'), callLine('c1', 'npm test'), resultLine('c1', 'pass 10')].join('\n');
  assert.equal(computeTurnVerificationSignal(okTurn), true);

  const failAfterOk = [
    okTurn,
    callLine('c2', 'npm test'),
    resultLine('c2', 'fail\nCommand failed with exit code: 1')
  ].join('\n');
  assert.equal(computeTurnVerificationSignal(failAfterOk), false);

  const isErrorFail = [
    okTurn,
    callLine('c3', 'npm run lint'),
    resultLine('c3', 'oops', true)
  ].join('\n');
  assert.equal(computeTurnVerificationSignal(isErrorFail), false);

  const nextPrompt = [
    okTurn,
    promptLine('再改一个地方', 'user'),
    callLine('c4', 'ls'),
    resultLine('c4', 'file.js')
  ].join('\n');
  assert.equal(computeTurnVerificationSignal(nextPrompt), false);

  const reVerified = [nextPrompt, callLine('c5', 'npx vitest run'), resultLine('c5', 'ok')].join('\n');
  assert.equal(computeTurnVerificationSignal(reVerified), true);

  const hookPrompt = [okTurn, promptLine('<hook>', 'hook')].join('\n');
  assert.equal(computeTurnVerificationSignal(hookPrompt), true, '非用户来源 prompt 不应清空本轮验证信号');

  const nonBash = [promptLine('改文件'), callLine('w1', 'npm test', 'Write'), resultLine('w1', 'ok')].join('\n');
  assert.equal(computeTurnVerificationSignal(nonBash), false);

  const unfinished = [promptLine('跑测试'), callLine('c9', 'npm test')].join('\n');
  assert.equal(computeTurnVerificationSignal(unfinished), false, '只有 tool.call 没有结果不算验证通过');

  const badJson = [promptLine('测'), '{broken json "tool.result"', callLine('b1', 'npm test'), resultLine('b1', 'ok')].join('\n');
  assert.equal(computeTurnVerificationSignal(badJson), true);

  assert.equal(computeTurnVerificationSignal(''), false);
});
