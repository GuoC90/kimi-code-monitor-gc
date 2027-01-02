// 宠物终端安装器（patch/pet-install.mjs）行为测试：
// petdex 主站无 CORS，桌面端装宠物走 Node 侧 → pending-pet.js 快照 → 面板入库
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installPet, renderPendingPetJs } from '../src/panel-app/patch/pet-install.mjs';

const PETDEX_SCRIPT = `#!/bin/sh
set -e
curl -fsSL -o "$PET_DIR/pet.json" 'https://assets.petdex.dev/pets/doraemon-58b12a5012e0/petjson.json'
curl -fsSL -o "$PET_DIR/spritesheet.webp" 'https://assets.petdex.dev/pets/doraemon-58b12a5012e0/sprite.webp'
`;

function mockFetch() {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('petdex.dev/install/')) {
      return { ok: true, status: 200, text: async () => PETDEX_SCRIPT };
    }
    if (u.endsWith('petjson.json')) {
      const body = new TextEncoder().encode(JSON.stringify({ id: 'doraemon', displayName: 'Doraemon' }));
      return { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => body.buffer };
    }
    if (u.endsWith('sprite.webp')) {
      const body = new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]); // 内容随意（Node 侧跳过像素校验）
      return { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => body.buffer };
    }
    throw new Error(`unexpected fetch: ${u}`);
  };
  return () => { globalThis.fetch = realFetch; };
}

test('petdex 安装命令：解析→下载→快照文件可直接执行且含 dataUrl', async () => {
  const restore = mockFetch();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-pet-'));
  const out = path.join(dir, 'pending-pet.js');
  try {
    const pet = await installPet('curl -sSf https://petdex.dev/install/doraemon | sh', out);
    assert.equal(pet.name, 'Doraemon');
    assert.equal(pet.source, 'petdex.dev');
    assert.ok(pet.dataUrl.startsWith('data:image/webp;base64,'));
    // 快照可被 loader 的 script 标签通路执行
    const fakeWindow = {};
    new Function('window', fs.readFileSync(out, 'utf8'))(fakeWindow);
    assert.equal(fakeWindow.__kcmPendingPet.name, 'Doraemon');
    assert.ok(fakeWindow.__kcmPendingPet.installedAt > 0);
  } finally {
    restore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('renderPendingPetJs：全局赋值脚本形状', () => {
  const js = renderPendingPetJs({ name: 'x', installedAt: 1 });
  assert.ok(js.startsWith('window.__kcmPendingPet = '));
});
