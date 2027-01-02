#!/usr/bin/env node
/**
 * 宠物素材终端安装器（桌面端用，Node ≥18）
 *
 * 为什么需要它：petdex.dev 主站无 CORS 头，桌面面板渲染进程（app://）拉不到
 * 安装脚本（素材地址里含不可猜的内容哈希，无法由 slug 拼出）。Node 无同源
 * 限制，在终端完成解析与下载，把素材写成快照文件 pending-pet.js，面板
 * loader 轮询到后自动入库（IndexedDB）并切换为当前宠物。
 *
 * 用法：
 *   node pet-install.mjs "<安装命令>" [--out <pending-pet.js路径>]
 *   缺省写到 ~/.kimi-code/kcm/pending-pet.js（暂存），launchd 定时任务每分钟
 *   搬进 desktop-dist/kcm/ 供面板读取——绕开「App 管理」对普通终端的写限制
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseInput, fetchPet } from '../../pet/install.js';
import { kimiHome, writeFileAtomic } from './atomic-write.mjs';

export function renderPendingPetJs(pet) {
  return `window.__kcmPendingPet = ${JSON.stringify(pet)};\n`;
}

// 快照先写 home（任何终端可写；/Applications 下的 desktop-dist 受 macOS
// 「App 管理」保护，普通终端写不进）——launchd 定时任务（accounts.mjs poll）
// 有写入权限，每分钟把它搬进 desktop-dist/kcm/ 供面板 loader 读取
export function pendingPetStaging() {
  return path.join(kimiHome(), 'kcm', 'pending-pet.js');
}

function defaultOut() {
  return pendingPetStaging();
}

/** 核心流程（导出供测试）：解析命令 → 下载素材 → 写快照文件 */
export async function installPet(input, out) {
  const plan = parseInput(input);
  const { dataUrl, info } = await fetchPet(plan);
  const pet = { name: info.name, author: info.author, source: info.source, dataUrl, installedAt: Date.now() };
  writeFileAtomic(out, renderPendingPetJs(pet));
  return pet;
}

async function main() {
  const args = process.argv.slice(2);
  let out = '';
  const command = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--out') out = args[(i += 1)] || '';
    else command.push(args[i]);
  }
  const input = command.join(' ').trim();
  if (!input) {
    console.error('用法: node pet-install.mjs "<安装命令>" [--out <pending-pet.js路径>]');
    process.exit(1);
  }
  if (!out) out = defaultOut();

  console.error('[pet] 解析并下载素材中…');
  const pet = await installPet(input, out);
  console.log(`[pet] 安装成功：${pet.name}${pet.author ? ` by ${pet.author}` : ''}`);
  console.log('[pet] 回到桌面客户端，约 1 分钟内自动换装（定时任务搬运快照后进面板）');
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[pet] 安装失败：${error?.message || error}`);
    process.exit(1);
  });
}
