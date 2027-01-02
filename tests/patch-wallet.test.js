// fetch-wallet.mjs 与 atomic-write.mjs 测试：
// - 原子写（tmp+rename）：写入/覆盖完整、不留暂存文件；
// - fetch-wallet 的凭据路径走 KIMI_CODE_HOME（与 install.mjs 口径一致），
//   无凭据时退出码 2 且不产出 wallet.js（不触网）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeFileAtomic } from '../src/panel-app/patch/atomic-write.mjs';
import { walletSnapshot } from '../src/panel-app/patch/fetch-wallet.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const FETCH_WALLET_MJS = path.join(ROOT, 'src/panel-app/patch/fetch-wallet.mjs');

test('atomic-write：写入/覆盖完整，不留暂存文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-atomic-'));
  try {
    const file = path.join(dir, 'sub', 'wallet.js');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomic(file, 'window.__kcmWallet = {"a":1};\n');
    assert.equal(fs.readFileSync(file, 'utf8'), 'window.__kcmWallet = {"a":1};\n');
    writeFileAtomic(file, 'window.__kcmWallet = {"a":2};\n');
    assert.equal(fs.readFileSync(file, 'utf8'), 'window.__kcmWallet = {"a":2};\n', '覆盖应完整顶替');
    const leftovers = fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith('.tmp'));
    assert.deepEqual(leftovers, [], '不得残留暂存文件');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fetch-wallet：KIMI_CODE_HOME 下无凭据 → 退出码 2，不产出文件（不触网）', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-wallet-'));
  const out = path.join(home, 'out', 'wallet.js');
  try {
    let error;
    try {
      execFileSync(process.execPath, [FETCH_WALLET_MJS, '--out', out], {
        env: { ...process.env, KIMI_CODE_HOME: home },
        stdio: 'pipe',
        encoding: 'utf8'
      });
    } catch (e) {
      error = e;
    }
    assert.ok(error, '无凭据应非零退出');
    assert.equal(error.status, 2, '未找到凭据的退出码应为 2');
    assert.match(String(error.stderr), /未找到客户端凭据/);
    assert.ok(!fs.existsSync(out), '失败不得产出 wallet.js');
    assert.ok(!fs.existsSync(path.join(home, 'out')), '失败不得留下输出目录残骸');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('fetch-wallet：amount 是面值，不得被快照归一为剩余 amountLeft', () => {
  assert.equal(walletSnapshot({
    status: 'STATUS_ACTIVE',
    balance: { amount: 70_000_000_000 }
  }), null);
  assert.deepEqual(walletSnapshot({
    status: 'STATUS_ACTIVE',
    balance: { amountLeft: 315_250_700, amount: 70_000_000_000 }
  }), {
    status: 'STATUS_ACTIVE',
    balance: { amountLeft: 315_250_700 }
  });
});
