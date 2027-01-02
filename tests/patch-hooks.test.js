// hook 配置注入/移除测试：账号额度、统计刷新与 macOS 自动重装共用标记块。
// 幂等注入、平台差异、用户既有配置保留与干净卸载由这里守住。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installHooks, removeHooks } from '../src/panel-app/patch/install.mjs';

function makeHome(withConfig = '') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-hooks-'));
  const configPath = path.join(home, 'config.toml');
  if (withConfig) fs.writeFileSync(configPath, withConfig);
  return { home, configPath };
}

test('注入：macOS 账号、统计与自动重装各有独立 SessionStart/Heartbeat hook', () => {
  const { home, configPath } = makeHome();
  const changed = installHooks(configPath, home, 'darwin');
  assert.equal(changed, true);
  const text = fs.readFileSync(configPath, 'utf8');
  assert.match(text, /# >>> kimi-code-monitor/);
  assert.equal((text.match(/\[\[hooks\]\]/g) || []).length, 6, '三类任务各自的 SessionHeartbeat + SessionStart');
  assert.equal((text.match(/event = "SessionHeartbeat"/g) || []).length, 3);
  assert.equal((text.match(/event = "SessionStart"/g) || []).length, 3);
  assert.ok(text.includes(path.join(home, 'kcm', 'accounts.sh')), '命令指向本机 accounts.sh');
  assert.ok(text.includes(path.join(home, 'kcm', 'refresh-stats.sh')), '命令指向本机 refresh-stats.sh');
  assert.ok(text.includes(path.join(home, 'kcm', 'redeploy.sh')), '命令指向本机 redeploy.sh');
  const statsBlocks = text.split('[[hooks]]').filter((block) => block.includes('refresh-stats.sh'));
  assert.equal(statsBlocks.length, 2);
  assert.ok(statsBlocks.every((block) => /event = "Session(Start|Heartbeat)"/.test(block)));
  assert.ok(statsBlocks.every((block) => /timeout = 180/.test(block)), '统计扫描使用独立超时');
  assert.match(text, /timeout = 20/);
});

test('注入：Windows 也有两个统计 hook，但不启用 macOS 自动重载', () => {
  const { home, configPath } = makeHome();
  installHooks(configPath, home, 'win32');
  const text = fs.readFileSync(configPath, 'utf8');
  assert.equal((text.match(/\[\[hooks\]\]/g) || []).length, 4);
  const statsBlocks = text.split('[[hooks]]').filter((block) => block.includes('refresh-stats.sh'));
  assert.equal(statsBlocks.length, 2);
  assert.ok(statsBlocks.every((block) => /timeout = 180/.test(block)));
  assert.doesNotMatch(text, /redeploy\.sh/);
});

test('幂等：重复注入不产生第二个块；内容不变返回 false', () => {
  const { home, configPath } = makeHome();
  installHooks(configPath, home);
  const changed = installHooks(configPath, home);
  assert.equal(changed, false);
  const text = fs.readFileSync(configPath, 'utf8');
  assert.equal((text.match(/# >>> kimi-code-monitor/g) || []).length, 1);
});

test('注入保留用户既有配置，且块追加在末尾', () => {
  const { home, configPath } = makeHome('# 用户自己的配置\n[model]\ndefault = "k3"\n');
  installHooks(configPath, home);
  const text = fs.readFileSync(configPath, 'utf8');
  assert.ok(text.startsWith('# 用户自己的配置\n[model]'), '用户配置原样保留');
  assert.ok(text.indexOf('[model]') < text.indexOf('kimi-code-monitor'), '块在末尾');
});

test('移除：只删标记块，用户其余配置原样保留', () => {
  const { home, configPath } = makeHome('[model]\ndefault = "k3"\n');
  installHooks(configPath, home);
  const changed = removeHooks(configPath);
  assert.equal(changed, true);
  const text = fs.readFileSync(configPath, 'utf8');
  assert.equal(text, '[model]\ndefault = "k3"\n', '回到注入前内容');
});

test('移除：整个文件只有标记块时连文件删除；无块/无文件返回 false', () => {
  const { home, configPath } = makeHome();
  installHooks(configPath, home);
  removeHooks(configPath);
  assert.equal(fs.existsSync(configPath), false, '纯标记块文件整体删除');
  assert.equal(removeHooks(configPath), false, '文件不存在幂等');
  const other = makeHome('[model]\ndefault = "k3"\n');
  assert.equal(removeHooks(other.configPath), false, '无块不动');
});

test('多行字符串与连续空行：注入和移除后块外内容逐字节不变', () => {
  const original = '# 用户配置\n[model]\ndefault = "k3"\ninstructions = """first\n\n\nthird"""\n\n\n[ui]\ncompact = true\n';
  const { home, configPath } = makeHome(original);
  installHooks(configPath, home, 'darwin');
  installHooks(configPath, home, 'darwin');
  removeHooks(configPath);
  assert.equal(fs.readFileSync(configPath, 'utf8'), original);
});

test("去重：标记块外因 TOML 重排脱离的 KCM hook 全部清掉，外部 hook 原文保留", () => {
  const { home, configPath } = makeHome();
  const kcmBlock = (ev, cmd, timeout = 20) => `[[hooks]]\nevent = ${JSON.stringify(ev)}\ncommand = ${JSON.stringify(cmd)}\ntimeout = ${timeout}\n`;
  const accountsCmd = "bash \"" + path.join(home, "kcm", "accounts.sh") + "\" poll";
  const statsCmd = "bash \"" + path.join(home, "kcm", "refresh-stats.sh") + "\"";
  const redeployCmd = "bash \"" + path.join(home, "kcm", "redeploy.sh") + "\"";
  const foreign1 = `[[hooks]]\nevent = "SessionHeartbeat"\ncommand = "python3 /Users/test/skills/coding-flow/hooks/inject.py"\ntimeout = 5\n`;
  const foreign2 = `[[hooks]]\nevent = "PreToolUse"\nmatcher = "^Bash$"\ncommand = "/Users/test/.config/deja/bin/deja-hook hook-tool-after"\n`;
  // 标记块内 1 组 KCM + 块外 3 组重复的 KCM（与外部 hook 交错）
  let seed = "# 用户注释\n[model]\ndefault_model = \"k3\"\n\n";
  for (let i = 0; i < 4; i += 1) {
    seed += kcmBlock("SessionHeartbeat", accountsCmd) + "\n" + foreign1 + "\n"
      + kcmBlock("SessionStart", accountsCmd) + "\n"
      + kcmBlock("SessionHeartbeat", statsCmd, 180) + "\n" + foreign2 + "\n"
      + kcmBlock("SessionStart", statsCmd, 180) + "\n"
      + kcmBlock("SessionHeartbeat", redeployCmd, 180) + "\n"
      + kcmBlock("SessionStart", redeployCmd, 180) + "\n";
  }
  seed += `# >>> kimi-code-monitor（第二账号额度自动刷新，卸载补丁时整段移除）\n`
    + kcmBlock("SessionHeartbeat", accountsCmd) + kcmBlock("SessionStart", accountsCmd)
    + `# <<< kimi-code-monitor\n`;
  fs.writeFileSync(configPath, seed);

  const changed = installHooks(configPath, home, "darwin");
  assert.equal(changed, true);
  const text = fs.readFileSync(configPath, "utf8");
  assert.equal((text.match(/accounts\.sh/g) || []).length, 2, "accounts.sh 只剩一对 hook");
  assert.equal((text.match(/refresh-stats\.sh/g) || []).length, 2, "refresh-stats.sh 只剩一对 hook");
  assert.equal((text.match(/redeploy\.sh/g) || []).length, 2, "redeploy.sh 只剩一对 hook");
  assert.equal((text.match(/coding-flow/g) || []).length, 4, "外部 coding-flow hook 一个不少");
  assert.equal((text.match(/deja-hook/g) || []).length, 4, "外部 deja hook 一个不少");
  assert.equal((text.match(/matcher = \"\^Bash\$\"/g) || []).length, 4, "外部 hook 的 matcher 保留");
  assert.equal((text.match(/# >>> kimi-code-monitor/g) || []).length, 1, "标记块只有 1 个");
  assert.ok(text.includes("# 用户注释"), "非 hook 配置保留");
  assert.equal(installHooks(configPath, home, "darwin"), false, "再次注入幂等");

  assert.equal(removeHooks(configPath), true);
  const removed = fs.readFileSync(configPath, "utf8");
  assert.equal((removed.match(/accounts\.sh/g) || []).length, 0, "卸载清除块外 KCM hook");
  assert.doesNotMatch(removed, /kimi-code-monitor/);
  assert.equal((removed.match(/deja-hook/g) || []).length, 4, "卸载不动外部 hook");
  assert.equal(removeHooks(configPath), false, "二次卸载幂等返回 false");
});

test('近似脚本路径不当作 KCM hook，不误删外部同名异目录/后缀脚本', () => {
  const { home, configPath } = makeHome();
  const otherHome = home + '-other';
  const near = [
    'bash "' + path.join(home, 'kcm', 'accounts.sh') + '.backup" poll',
    'bash "' + path.join(otherHome, 'kcm', 'accounts.sh') + '" poll',
    'bash "' + path.join(home, 'kcm', 'refresh-stats.sh.bak') + '"',
    'node ' + path.join(home, 'kcm', 'redeploy.sh') // .sh 也不是精确脚本调用形态？按命令精确边界
  ];
  // 真实 KCM hook 注入后再把近似命令塞进独立 [[hooks]] 表（标记块外）
  installHooks(configPath, home, 'darwin');
  let extra = '\n';
  for (const c of near.slice(0, 3)) extra += '[[hooks]]\nevent = "SessionHeartbeat"\ncommand = ' + JSON.stringify(c) + '\n\n';
  fs.appendFileSync(configPath, extra);
  installHooks(configPath, home, 'darwin');
  const text = fs.readFileSync(configPath, 'utf8');
  assert.ok(text.includes('accounts.sh.backup'), 'accounts.sh.backup 保留');
  assert.ok(text.includes(otherHome), '其它 home 的 accounts.sh 保留');
  assert.ok(text.includes('refresh-stats.sh.bak'), 'refresh-stats.sh.bak 保留');
  const ownBlocks = text.split('[[hooks]]').slice(1).filter((b) => b.includes(path.join(home, 'kcm', 'accounts.sh')) && !b.includes('.backup') && !b.includes('accounts.sh.bak'));
  assert.equal(ownBlocks.length, 2, "本 home 的 KCM accounts.sh 恰好 2 条（近似后缀不删）");
  removeHooks(configPath);
  const removed = fs.readFileSync(configPath, 'utf8');
  assert.ok(removed.includes('accounts.sh.backup'), '卸载也不删 .backup');
  const leftBlocks = removed.split('[[hooks]]').slice(1);
  assert.equal(leftBlocks.length, 3, "卸载后只剩 3 个近似外部 hook 块");
  assert.ok(removed.includes(otherHome) && removed.includes('accounts.sh.backup') && removed.includes('refresh-stats.sh.bak'));
});

test('多行字符串内含伪 hook 与标记注释：install→remove 后逐字节还原', () => {
  const { home, configPath } = makeHome();
  const foreignCmd = 'bash ' + path.join(home, 'kcm', 'accounts.sh') + ' poll';
  const pseudoBody = 'instructions = """\nline1\n[[hooks]]\nevent = "SessionHeartbeat"\ncommand = ' + JSON.stringify(foreignCmd) + '\n# >>> kimi-code-monitor\n\n\nlast\n"""';
  const seed = '# top\n[model]\ndefault_model = "k3"\n' + pseudoBody + '\n\n'
    + '[[hooks]]\nevent = "SessionHeartbeat"\ncommand = "python3 /x/deja-hook"\ntimeout = 30\n\n';
  fs.writeFileSync(configPath, seed);
  installHooks(configPath, home, 'darwin');
  const installed = fs.readFileSync(configPath, 'utf8');
  assert.ok(installed.includes(pseudoBody), '多行字符串内部原样保留');
  removeHooks(configPath);
  assert.equal(fs.readFileSync(configPath, 'utf8'), seed, '往返后逐字节完全一致');
});

test('无末尾换行/多余空行的配置 install→remove 逐字节还原且二次注入幂等', () => {
  const cases = [
    'x = 1',
    'x = 1\n',
    'x = 1\n\n',
    '[[hooks]]\nevent = "SessionHeartbeat"\ncommand = "python3 /x/deja"',
    '[[hooks]]\nevent = "SessionHeartbeat"\ncommand = "python3 /x/deja"\n\n'
  ];
  for (const seed of cases) {
    const { home, configPath } = makeHome(seed);
    assert.equal(installHooks(configPath, home, 'darwin'), true);
    assert.equal(installHooks(configPath, home, 'darwin'), false, '二次注入幂等: ' + JSON.stringify(seed));
    assert.equal(removeHooks(configPath), true);
    assert.equal(fs.readFileSync(configPath, 'utf8'), seed, '逐字节还原: ' + JSON.stringify(seed));
  }
});
