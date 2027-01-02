// 补丁安装器（install.mjs）与自检（doctor.mjs）测试：
// 平台差异纯函数双平台注入、载荷哈希与旧 bash 管线黄金值对齐、
// 装/卸/幂等全流程在临时假客户端目录上真跑子进程。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  appRootCandidates,
  distDirOf,
  payloadHash,
  stripLoaderTagLines,
  injectLoaderTag,
  syncPayload
} from '../src/panel-app/patch/install.mjs';
import { payloadHash as doctorPayloadHash } from '../skill/scripts/doctor.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const INSTALL_MJS = path.join(ROOT, 'src/panel-app/patch/install.mjs');
const SCAN_MJS = path.join(ROOT, 'src/panel-app/patch/scan.mjs');
const REFRESH_MJS = path.join(ROOT, 'src/panel-app/patch/refresh-stats.mjs');
const SCAN_CLI_GUARD = 'if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {';

/* ---------- 平台差异纯函数（双平台注入，不碰文件系统） ---------- */

test('appRootCandidates：macOS 默认候选 + KIMI_CODE_APP_DIR 优先', () => {
  const mac = appRootCandidates({}, '/Users/tester', 'darwin');
  assert.deepEqual(mac, ['/Applications/Kimi Code.app', '/Users/tester/Applications/Kimi Code.app']);
  const withEnv = appRootCandidates({ KIMI_CODE_APP_DIR: '/opt/kimi' }, '/Users/tester', 'darwin');
  assert.equal(withEnv[0], '/opt/kimi');
});

test('appRootCandidates：Windows 候选含 LOCALAPPDATA 与 Program Files', () => {
  const win = appRootCandidates({ LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local' }, 'C:\\Users\\tester', 'win32');
  assert.deepEqual(win, [
    'C:\\Users\\tester\\AppData\\Local\\Programs\\Kimi Code',
    'C:\\Program Files\\Kimi Code',
    'D:\\kimi_code\\Kimi Code'
  ]);
  const withEnv = appRootCandidates({ KIMI_CODE_APP_DIR: 'E:\\kimi', LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local' }, 'C:\\Users\\tester', 'win32');
  assert.equal(withEnv[0], 'E:\\kimi');
});

test('distDirOf：两平台推导 + desktop-dist 直通', () => {
  assert.equal(
    distDirOf('/Applications/Kimi Code.app', 'darwin'),
    '/Applications/Kimi Code.app/Contents/Resources/desktop-dist'
  );
  assert.equal(
    distDirOf('C:\\Users\\tester\\AppData\\Local\\Programs\\Kimi Code', 'win32'),
    'C:\\Users\\tester\\AppData\\Local\\Programs\\Kimi Code\\resources\\desktop-dist'
  );
  assert.equal(distDirOf('/any/where/desktop-dist', 'darwin'), '/any/where/desktop-dist');
  assert.equal(distDirOf('D:\\kimi\\desktop-dist', 'win32'), 'D:\\kimi\\desktop-dist');
});

/* ---------- 标签操作 ---------- */

test('stripLoaderTagLines：移除注入行且幂等', () => {
  const html = '<html>\n<head>      <script src="/kcm/loader.js?v=abc12345"></script>\n</head>\n<body></body>\n</html>';
  const stripped = stripLoaderTagLines(html);
  assert.ok(!stripped.includes('kcm/loader.js'));
  assert.equal(stripLoaderTagLines(stripped), stripped);
});

test('injectLoaderTag：插入首个 </head> 前；缺失返回 null', () => {
  const html = '<html><head><title>t</title></head><body></body></html>';
  const out = injectLoaderTag(html, 'deadbeef');
  assert.equal(out, '<html><head><title>t</title>\n      <script src="/kcm/loader.js?v=deadbeef"></script></head><body></body></html>');
  assert.equal(injectLoaderTag('<html><body></body></html>', 'x'), null);
});

test('单行 HTML：注入后精确移除标签，不删除 head 其他内容', () => {
  const original = '<html><head><title>t</title><meta charset="utf-8"></head><body></body></html>';
  const injected = injectLoaderTag(original, 'deadbeef');
  assert.equal(stripLoaderTagLines(injected), original);
});

/* ---------- 载荷哈希：与旧 bash 管线（find|shasum|sort|shasum）逐字节兼容 ---------- */

function makeHashFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-hash-'));
  fs.mkdirSync(path.join(root, 'kcm', 'rive'), { recursive: true });
  fs.writeFileSync(path.join(root, 'kcm', 'loader.js'), '// loader fixture\n');
  fs.writeFileSync(path.join(root, 'kcm', 'content.css'), '/* css fixture */\n');
  fs.writeFileSync(path.join(root, 'kcm', 'rive', 'rive.js'), '// rive fixture\n');
  return path.join(root, 'kcm');
}

test('payloadHash：黄金值对齐旧 bash 管线', () => {
  const vib = makeHashFixture();
  try {
    // 期望值由 macOS 上旧 install.sh 的同款管线产出（2026-09-21）：
    //   find . -type f ! -name usage-daily.js ! -name external.js -exec shasum -a 256 {} \; | sort | shasum -a 256 | cut -c1-8
    assert.equal(payloadHash(vib), 'f6b964f9');
  } finally {
    fs.rmSync(path.dirname(vib), { recursive: true, force: true });
  }
});

test('payloadHash：机器数据、工具与宠物运行文件不参与哈希', () => {
  const vib = makeHashFixture();
  try {
    const before = payloadHash(vib);
    for (const f of ['usage-daily.js', 'usage-daily-version.js', 'wallet.js', 'quota-accounts.js', 'fetch-wallet.mjs', 'pending-pet.js', '.DS_Store', '.kcm-test-123.tmp']) {
      fs.writeFileSync(path.join(vib, f), `// ${f} fixture`);
    }
    fs.mkdirSync(path.join(vib, 'pet'), { recursive: true });
    fs.writeFileSync(path.join(vib, 'pet', 'config.js'), '// runtime config');
    fs.writeFileSync(path.join(vib, 'pet', 'active.webp'), 'runtime asset');
    assert.equal(payloadHash(vib), before);
    assert.equal(doctorPayloadHash(vib), before);
  } finally {
    fs.rmSync(path.dirname(vib), { recursive: true, force: true });
  }
});

test('payloadHash：安装器与 doctor 两份自包含实现一致', () => {
  const vib = makeHashFixture();
  try {
    assert.equal(payloadHash(vib), doctorPayloadHash(vib));
  } finally {
    fs.rmSync(path.dirname(vib), { recursive: true, force: true });
  }
});

/* ---------- 全流程集成：临时假客户端目录上真跑 install.mjs ---------- */

async function bundleRefreshStats(outfile) {
  await build({
    entryPoints: [REFRESH_MJS],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node16',
    logLevel: 'error',
    outfile,
    plugins: [{
      name: 'disable-scan-cli',
      setup(api) {
        api.onLoad({ filter: /scan\.mjs$/ }, (args) => {
          const source = fs.readFileSync(args.path, 'utf8');
          assert.ok(source.includes(SCAN_CLI_GUARD), 'scan.mjs 的直接执行守卫必须存在');
          return { contents: source.replace(SCAN_CLI_GUARD, 'if (false) {'), loader: 'js' };
        });
      }
    }]
  });
}

// 假补丁目录：install.mjs 自包含可直接复制；scan.mjs / refresh-stats.mjs
// 复刻发布形态——esbuild 打包成零依赖单文件（与 scripts/build-patch.mjs 同配置），
// 源码版的 '../../cli-usage.js' 相对导入离开 src/ 树会失效。
async function makeFakePatchDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-patch-'));
  fs.copyFileSync(INSTALL_MJS, path.join(dir, 'install.mjs'));
  for (const name of ['redeploy.sh', 'redeploy.mjs', 'install-lock.mjs', 'html.js', 'payload.js']) {
    fs.copyFileSync(path.join(ROOT, 'src/panel-app/patch', name), path.join(dir, name));
  }
  fs.chmodSync(path.join(dir, 'redeploy.sh'), 0o755);
  fs.copyFileSync(path.join(ROOT, 'src', 'client-app.mjs'), path.join(dir, 'client-app.mjs'));
  await build({
    entryPoints: [SCAN_MJS],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node16',
    logLevel: 'error',
    outfile: path.join(dir, 'scan.mjs')
  });
  await bundleRefreshStats(path.join(dir, 'refresh-stats.mjs'));
  fs.mkdirSync(path.join(dir, 'kcm', 'rive'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'kcm', 'loader.js'), '// loader fixture\n');
  fs.writeFileSync(path.join(dir, 'kcm', 'content.css'), '/* css fixture */\n');
  fs.writeFileSync(path.join(dir, 'kcm', 'rive', 'rive.js'), '// rive fixture\n');
  return dir;
}

function makeFakeApp(root) {
  const dist = distDirOf(root);
  fs.mkdirSync(dist, { recursive: true });
  const original = '<!DOCTYPE html>\n<html>\n<head>\n  <title>Kimi Code</title>\n</head>\n<body>\n  <div id="app"></div>\n</body>\n</html>\n';
  fs.writeFileSync(path.join(dist, 'index.html'), original);
  if (process.platform === 'darwin') {
    fs.writeFileSync(path.join(root, 'Contents', 'Info.plist'), '<plist><key>CFBundleShortVersionString</key><string>1.1.4</string></plist>');
  }
  return { dist, original };
}

function makeFakeSessions(root) {
  const wire = path.join(root, 'sessions', 'ws_test', 'session_test', 'agents', 'main');
  fs.mkdirSync(wire, { recursive: true });
  fs.writeFileSync(
    path.join(wire, 'wire.jsonl'),
    `${JSON.stringify({
      type: 'usage.record',
      model: 'kimi-code/test',
      usage: { inputOther: 100, inputCacheRead: 20, inputCacheCreation: 5, output: 10 },
      usageScope: 'turn',
      time: 1785686400000
    })}\n`
  );
  return path.join(root, 'sessions');
}

function runInstaller(patchDir, extraArgs, env) {
  return execFileSync(process.execPath, [path.join(patchDir, 'install.mjs'), ...extraArgs], {
    env: { ...process.env, ...env },
    stdio: 'pipe',
    encoding: 'utf8'
  });
}

test('集成：安装 → 幂等重装 → 卸载全流程（本机平台）', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-flow-'));
  try {
    const patchDir = await makeFakePatchDir();
    const appRoot = path.join(work, 'app');
    const { dist, original } = makeFakeApp(appRoot);
    const sessions = makeFakeSessions(work);
    const env = { KIMI_CODE_HOME: work };
    fs.mkdirSync(path.join(work, 'kcm'), { recursive: true });
    fs.writeFileSync(path.join(work, 'kcm', 'redeploy-retry-after'), String(Date.now() + 60000));
    fs.writeFileSync(path.join(work, 'kcm', 'redeploy-disabled'), '');

    // 安装（--app 指向假客户端；distDirOf 对本机平台推导）
    runInstaller(patchDir, ['--app', appRoot], env);

    const index = path.join(dist, 'index.html');
    const installed = fs.readFileSync(index, 'utf8');
    assert.ok(fs.existsSync(path.join(dist, 'index.html.bak-kcm')), '应创建原始备份');
    assert.match(installed, /<script src="\/kcm\/loader\.js\?v=[a-f0-9]{8}"><\/script>/);
    assert.ok(installed.includes('<title>Kimi Code</title>'), '原有内容不被破坏');
    assert.ok(fs.existsSync(path.join(dist, 'kcm', 'loader.js')), '载荷应已同步');
    for (const name of ['install.mjs', 'redeploy.mjs', 'redeploy.sh', 'refresh-stats.mjs', 'kcm/loader.js']) {
      assert.ok(fs.existsSync(path.join(work, 'kcm', 'desktop-patch', name)), `自动重装缓存应包含 ${name}`);
    }
    assert.ok(fs.existsSync(path.join(work, 'kcm', 'redeploy.sh')), '自动巡检入口应落位');
    assert.ok(fs.existsSync(path.join(work, 'kcm', 'refresh-stats.mjs')), '持久刷新工具应落位');
    assert.ok(fs.existsSync(path.join(work, 'kcm', 'refresh-stats.sh')), '刷新运行时薄壳应落位');
    if (process.platform === 'darwin') {
      assert.equal(fs.readFileSync(path.join(work, 'kcm', 'redeploy-version'), 'utf8').trim(), '1.1.4');
      assert.equal(fs.readFileSync(path.join(work, 'kcm', 'redeploy-app'), 'utf8').trim(), appRoot);
      assert.equal(fs.existsSync(path.join(work, 'kcm', 'redeploy-retry-after')), false);
      assert.equal(fs.existsSync(path.join(work, 'kcm', 'redeploy-disabled')), false);
    }

    // 标签哈希 = 载荷实际哈希
    const tag = installed.match(/kcm\/loader\.js\?v=([a-f0-9]{8})/)[1];
    assert.equal(tag, payloadHash(path.join(dist, 'kcm')));

    // 历史预填：scan.mjs 应生成 usage-daily.js
    const daily = path.join(dist, 'kcm', 'usage-daily.js');
    assert.ok(fs.existsSync(daily), '应预填 usage-daily.js');
    assert.ok(fs.readFileSync(daily, 'utf8').includes('__kcmUsageDaily'));
    assert.ok(fs.existsSync(path.join(dist, 'kcm', 'usage-daily-version.js')), '应生成轻量统计版本文件');

    // 安装后的持久工具可独立运行；--force 立即补入追加记录。
    const wire = path.join(sessions, 'ws_test', 'session_test', 'agents', 'main', 'wire.jsonl');
    fs.appendFileSync(wire, `${JSON.stringify({
      type: 'usage.record',
      model: 'deepseek/deepseek-chat',
      usage: { inputOther: 200, inputCacheRead: 0, inputCacheCreation: 0, output: 22 },
      usageScope: 'turn',
      time: Date.now()
    })}\n`);
    const refreshEnv = {
      PATH: process.env.PATH || '',
      KIMI_CODE_HOME: work,
      KCM_RUNTIME_EXE: process.execPath
    };
    if (process.platform === 'win32') {
      execFileSync(process.execPath, [path.join(work, 'kcm', 'refresh-stats.mjs'), '--force'], {
        env: refreshEnv, stdio: 'pipe', encoding: 'utf8'
      });
    } else {
      execFileSync('bash', [path.join(work, 'kcm', 'refresh-stats.sh'), '--force'], {
        env: refreshEnv, stdio: 'pipe', encoding: 'utf8'
      });
    }
    const refreshedWindow = {};
    new Function('window', fs.readFileSync(daily, 'utf8'))(refreshedWindow);
    const models = refreshedWindow.__kcmUsageDaily.sessions.session_test.agents.main.models;
    assert.equal(models['deepseek/deepseek-chat'].output, 22, '手动强制刷新应补入 DeepSeek 追加记录');
    assert.ok(fs.existsSync(path.join(work, 'kcm', 'refresh-stats-state.json')), '刷新状态应持久化');

    // 幂等：重装后 index.html 逐字节不变，Skill 发布的宠物运行文件保留
    fs.mkdirSync(path.join(dist, 'kcm', 'pet'), { recursive: true });
    fs.writeFileSync(path.join(dist, 'kcm', 'pet', 'config.js'), '// enabled pet\n');
    fs.writeFileSync(path.join(dist, 'kcm', 'pet', 'active.webp'), 'pet asset');
    runInstaller(patchDir, ['--app', appRoot], env);
    assert.equal(fs.readFileSync(index, 'utf8'), installed, '重装不应改动 index.html');
    assert.equal(fs.readFileSync(path.join(dist, 'kcm', 'pet', 'config.js'), 'utf8'), '// enabled pet\n');
    assert.equal(fs.readFileSync(path.join(dist, 'kcm', 'pet', 'active.webp'), 'utf8'), 'pet asset');

    // 卸载：index.html 还原为原始内容，补丁目录与备份清除
    runInstaller(patchDir, ['--uninstall', '--app', appRoot], env);
    assert.equal(fs.readFileSync(index, 'utf8'), original, '卸载应还原原始 index.html');
    assert.ok(!fs.existsSync(path.join(dist, 'kcm')), '补丁目录应删除');
    assert.ok(!fs.existsSync(path.join(dist, 'index.html.bak-kcm')), '备份应清除');
    assert.ok(!fs.existsSync(path.join(work, 'kcm', 'desktop-patch')), '卸载应删除自动重装缓存');
    assert.ok(!fs.existsSync(path.join(work, 'kcm', 'redeploy.sh')), '卸载应删除自动巡检入口');
    assert.ok(!fs.existsSync(path.join(work, 'kcm', 'redeploy-app')), '卸载应删除持久化应用路径');
    for (const name of ['refresh-stats.mjs', 'refresh-stats.sh', 'refresh-stats-state.json']) {
      assert.ok(!fs.existsSync(path.join(work, 'kcm', name)), `卸载应删除 ${name}`);
    }
    assert.ok(fs.existsSync(path.join(work, 'kcm', 'redeploy-disabled')), '卸载必须留下 tombstone 防止自动装回');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('集成：无 sessions 目录时跳过预填但安装成功', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-noscan-'));
  try {
    const patchDir = await makeFakePatchDir();
    const appRoot = path.join(work, 'app');
    const { dist } = makeFakeApp(appRoot);
    const env = { KIMI_CODE_HOME: path.join(work, 'empty-home') };

    runInstaller(patchDir, ['--app', appRoot], env);
    assert.ok(fs.existsSync(path.join(dist, 'kcm', 'loader.js')));
    assert.ok(!fs.existsSync(path.join(dist, 'kcm', 'usage-daily.js')), '无 sessions 时不应生成 usage-daily.js');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('集成：--from-redeploy 跳过 wallet 与账号即时网络快照', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-auto-offline-'));
  try {
    const patchDir = await makeFakePatchDir();
    const appRoot = path.join(work, 'app');
    const { dist } = makeFakeApp(appRoot);
    fs.mkdirSync(path.join(dist, 'kcm'), { recursive: true });
    fs.writeFileSync(path.join(dist, 'kcm', 'wallet.js'), 'window.__kcmWallet = { wallet: 42 };\n');
    const marker = path.join(work, 'network-called');
    for (const name of ['fetch-wallet.mjs', 'accounts.mjs']) {
      fs.writeFileSync(
        path.join(patchDir, name),
        'import fs from "node:fs";\nfs.writeFileSync(process.env.KCM_NETWORK_MARKER, "called");\n'
      );
    }
    fs.mkdirSync(path.join(work, 'credentials'), { recursive: true });
    fs.writeFileSync(path.join(work, 'credentials', 'kimi-code.json'), '{}\n');
    fs.mkdirSync(path.join(work, 'kcm'), { recursive: true });
    fs.writeFileSync(path.join(work, 'kcm', 'accounts.json'), '[]\n');

    runInstaller(patchDir, ['--from-redeploy', '--app', appRoot], {
      KIMI_CODE_HOME: work,
      KCM_NETWORK_MARKER: marker
    });
    assert.equal(fs.existsSync(marker), false, '自动重装不得执行即时网络工具');
    assert.equal(
      fs.readFileSync(path.join(dist, 'kcm', 'wallet.js'), 'utf8'),
      'window.__kcmWallet = { wallet: 42 };\n',
      '跳过即时抓余额时也必须保留旧 wallet 快照'
    );
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('集成：重装扫描失败时保留旧统计与余额快照', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-preserve-snapshots-'));
  try {
    const patchDir = await makeFakePatchDir();
    const appRoot = path.join(work, 'app');
    const { dist } = makeFakeApp(appRoot);
    makeFakeSessions(work);
    const env = { KIMI_CODE_HOME: work };
    runInstaller(patchDir, ['--app', appRoot], env);

    const daily = path.join(dist, 'kcm', 'usage-daily.js');
    const wallet = path.join(dist, 'kcm', 'wallet.js');
    const dailyBefore = fs.readFileSync(daily, 'utf8');
    const walletBefore = 'window.__kcmWallet = {"wallet":{"balance":1},"fetchedAt":"before"};\n';
    fs.writeFileSync(wallet, walletBefore);

    const badWire = path.join(work, 'sessions', 'ws_test', 'session_test', 'agents', 'bad', 'wire.jsonl');
    fs.mkdirSync(badWire, { recursive: true });
    runInstaller(patchDir, ['--app', appRoot], env);
    assert.equal(fs.readFileSync(daily, 'utf8'), dailyBefore);
    assert.equal(fs.readFileSync(wallet, 'utf8'), walletBefore);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// 不用「候选全部落空」测发现失败：开发机装着真客户端，无 --app 的探测会
// 指向真实安装目录。用 --app 指向不存在目录测同一失败出口（exit 1）。
test('集成：--app 指向无效目录时非零退出', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-badapp-'));
  try {
    const patchDir = await makeFakePatchDir();
    assert.throws(
      () => runInstaller(patchDir, ['--app', path.join(work, 'nonexistent')], {}),
      (error) => error.status === 1
    );
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});


test('发布约束：install.cmd 必须纯 ASCII + CRLF（cmd 按 OEM 代码页逐字节解析）', () => {
  // 真实反馈：GBK(936) 代码页下 UTF-8 中文注释被按字节切分成垃圾命令；
  // LF-only 批处理也另有解析坑。源文件与发布产物都要守住这条。
  const files = [
    path.join(ROOT, 'src/panel-app/patch/install.cmd'),
    path.join(ROOT, 'dist-patch/install.cmd') // npm run pack:patch 产物；未构建则跳过
  ];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const buf = fs.readFileSync(file);
    for (const byte of buf) {
      assert.ok(byte < 0x80, file + ' 含非 ASCII 字节 0x' + byte.toString(16) + '——cmd 在 GBK 代码页下会误解析');
    }
    const raw = buf.toString('latin1');
    assert.ok(!/(?<!\r)\n/.test(raw), file + ' 存在裸 LF——批处理必须全 CRLF');
  }
});

test('集成：目录不可写时给人话指引而非裸 EPERM 堆栈（Windows 系统目录场景）', async () => {
  if (process.platform === 'win32') return; // chmod 只读语义不同，Windows 由真机/权限测试覆盖
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-readonly-'));
  const patchDir = await makeFakePatchDir();
  const appRoot = path.join(work, 'app');
  const dist = distDirOf(appRoot);
  try {
    fs.mkdirSync(dist, { recursive: true });
    fs.writeFileSync(path.join(dist, 'index.html'), '<html><head></head><body></body></html>\n');
    fs.chmodSync(dist, 0o555); // r-x：模拟 Program Files 未提权
    let stderr = '';
    try {
      runInstaller(patchDir, ['--app', appRoot], { KIMI_CODE_HOME: work });
      assert.fail('只读目录下安装应非零退出');
    } catch (error) {
      assert.equal(error.status, 1);
      stderr = String(error.stderr || '');
    }
    assert.match(stderr, /客户端目录不可写/, '应输出人话指引');
    assert.match(stderr, /管理员|App 管理/, '应包含平台对应的处置建议');
    assert.ok(!fs.existsSync(path.join(dist, 'index.html.bak-kcm')), '动手前就中止：不应产生备份');
    assert.ok(!fs.existsSync(path.join(dist, 'kcm')), '不应产生载荷');
  } finally {
    fs.chmodSync(dist, 0o755);
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('载荷切换失败时恢复旧目录', async () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-payload-rollback-'));
  const patchDir = await makeFakePatchDir();
  try {
    fs.mkdirSync(path.join(dist, 'kcm'), { recursive: true });
    fs.writeFileSync(path.join(dist, 'kcm', 'loader.js'), '// old payload\n');
    assert.throws(() => syncPayload(dist, (from, to) => {
      if (from.includes('.new-')) throw new Error('simulated rename failure');
      fs.renameSync(from, to);
    }, patchDir), /simulated rename failure/);
    assert.equal(fs.readFileSync(path.join(dist, 'kcm', 'loader.js'), 'utf8'), '// old payload\n');
    assert.ok(!fs.existsSync(path.join(dist, `kcm.old-${process.pid}`)));
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

test('载荷切换保留全部运行时快照', async () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-payload-snapshots-'));
  const patchDir = await makeFakePatchDir();
  try {
    fs.mkdirSync(path.join(dist, 'kcm'), { recursive: true });
    fs.writeFileSync(path.join(dist, 'kcm', 'loader.js'), '// old payload\n');
    const snapshots = {
      'usage-daily.js': 'window.__kcmUsageDaily = { daily: { old: 1 } };\n',
      'wallet.js': 'window.__kcmWallet = { wallet: 42 };\n',
      'quota-accounts.js': 'window.__kcmQuotaAccounts = { accounts: [1] };\n',
      'pending-pet.js': 'window.__kcmPendingPet = { installed: true };\n'
    };
    for (const [name, content] of Object.entries(snapshots)) {
      fs.writeFileSync(path.join(dist, 'kcm', name), content);
    }
    const payloadSync = syncPayload(dist, fs.renameSync, patchDir);
    for (const [name, content] of Object.entries(snapshots)) {
      assert.equal(fs.readFileSync(path.join(dist, 'kcm', name), 'utf8'), content, `${name} 应跨载荷切换保留`);
    }
    payloadSync.commit();
    assert.ok(!fs.existsSync(path.join(dist, `kcm.old-${process.pid}`)));
  } finally {
    fs.rmSync(dist, { recursive: true, force: true });
  }
});

test('单行页面连续安装、无备份卸载与权限保持', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-minified-flow-'));
  try {
    const patchDir = await makeFakePatchDir();
    const appRoot = path.join(work, 'app');
    const { dist } = makeFakeApp(appRoot);
    const index = path.join(dist, 'index.html');
    const original = '<html><head><title>keep</title><meta charset="utf-8"></head><body><div id="app"></div></body></html>';
    fs.writeFileSync(index, original);
    if (process.platform !== 'win32') fs.chmodSync(index, 0o600);
    const env = { KIMI_CODE_HOME: work };
    runInstaller(patchDir, ['--app', appRoot], env);
    runInstaller(patchDir, ['--app', appRoot], env);
    assert.ok(fs.readFileSync(index, 'utf8').includes('<title>keep</title><meta charset="utf-8">'));
    fs.rmSync(path.join(dist, 'index.html.bak-kcm'));
    runInstaller(patchDir, ['--uninstall', '--app', appRoot], env);
    assert.equal(fs.readFileSync(index, 'utf8'), original);
    if (process.platform !== 'win32') assert.equal(fs.statSync(index).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('客户端换成新原始页面后重建备份', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-backup-refresh-'));
  try {
    const patchDir = await makeFakePatchDir();
    const appRoot = path.join(work, 'app');
    const { dist } = makeFakeApp(appRoot);
    const index = path.join(dist, 'index.html');
    const env = { KIMI_CODE_HOME: work };
    runInstaller(patchDir, ['--app', appRoot], env);
    const updated = '<html><head><title>new client</title></head><body></body></html>\n';
    fs.writeFileSync(index, updated);
    runInstaller(patchDir, ['--app', appRoot], env);
    assert.equal(fs.readFileSync(path.join(dist, 'index.html.bak-kcm'), 'utf8'), updated);
    runInstaller(patchDir, ['--uninstall', '--app', appRoot], env);
    assert.equal(fs.readFileSync(index, 'utf8'), updated);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});


test('集成：扫描与钱包刷新失败时保留已有运行时快照', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-refresh-failure-'));
  let patchDir = '';
  try {
    patchDir = await makeFakePatchDir();
    const appRoot = path.join(work, 'app');
    const { dist } = makeFakeApp(appRoot);
    makeFakeSessions(work);
    fs.mkdirSync(path.join(work, 'credentials'), { recursive: true });
    fs.writeFileSync(path.join(work, 'credentials', 'kimi-code.json'), '{"access_token":"test-fixture"}');
    for (const name of ['scan.mjs', 'fetch-wallet.mjs']) {
      fs.writeFileSync(path.join(patchDir, name), 'process.exit(1);\n');
    }
    fs.mkdirSync(path.join(dist, 'kcm'), { recursive: true });
    const snapshots = {
      'usage-daily.js': 'window.__kcmUsageDaily = { daily: { old: 1 } };\n',
      'wallet.js': 'window.__kcmWallet = { wallet: 42 };\n'
    };
    for (const [name, content] of Object.entries(snapshots)) {
      fs.writeFileSync(path.join(dist, 'kcm', name), content);
    }

    runInstaller(patchDir, ['--app', appRoot], { KIMI_CODE_HOME: work });
    for (const [name, content] of Object.entries(snapshots)) {
      assert.equal(
        fs.readFileSync(path.join(dist, 'kcm', name), 'utf8'),
        content,
        `${name} 刷新失败不得删除已有快照`
      );
    }
  } finally {
    if (patchDir) fs.rmSync(patchDir, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  }
});


test('构建：持久刷新与渠道额度工具零依赖打包并进入桌面 zip 清单', async () => {
  const source = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'component-stages.mjs'), 'utf8');
  assert.ok(source.includes("'refresh-stats.mjs'"), 'stagePanelPayload 必须打包 refresh-stats.mjs');
  assert.ok(source.includes("'accounts.mjs'"), 'stagePanelPayload 必须打包 accounts.mjs');
  assert.match(source, /disable-scan-cli/, '打包刷新工具时必须关闭被内联扫描器的 CLI 入口');
  const { stagePanelPayload } = await import('../scripts/lib/component-stages.mjs');
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-build-guard-'));
  try {
    await stagePanelPayload({ root: ROOT, destination: stage });
    for (const name of ['refresh-stats.mjs', 'accounts.mjs', 'scan.mjs', 'fetch-wallet.mjs']) {
      assert.ok(fs.existsSync(path.join(stage, name)), `stage 产物含 ${name}`);
    }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
});
