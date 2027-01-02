/**
 * 补丁工具脚本的落盘助手（scan / refresh-stats / fetch-wallet 共用）
 *
 * 原子写与 install.mjs replaceIndex 同范式：先写同目录暂存文件再 rename 顶替。
 * 'w' 直写会先截断原文件，写一半失败（磁盘满/进程被杀）会留下截断的
 * usage-daily.js / wallet.js 被面板 loader 当真加载；同目录 rename 要么成功
 * 要么原文件一个字节不动。失败时清掉暂存文件后原样抛出。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function writeFileAtomic(file, content, options = {}) {
  const staged = path.join(path.dirname(file), `.kcm-${path.basename(file)}-${process.pid}.tmp`);
  let mode = options && typeof options.mode === 'number' && Number.isFinite(options.mode)
    ? (Math.floor(options.mode) & 0o777)
    : null;
  if (mode === null) {
    try { mode = fs.statSync(file).mode & 0o777; } catch { /* 新文件保持默认权限 */ }
  }
  fs.rmSync(staged, { force: true });
  try {
    if (mode !== null) {
      fs.writeFileSync(staged, content, { mode });
      try { fs.chmodSync(staged, mode); } catch { /* Windows 无 chmod 语义 */ }
    } else {
      fs.writeFileSync(staged, content);
    }
    fs.renameSync(staged, file);
  } catch (error) {
    fs.rmSync(staged, { force: true });
    throw error;
  }
}

/** ~/.kimi-code 根目录（KIMI_CODE_HOME 可改根，与 install.mjs kimiHome() 口径一致） */
export function kimiHome() {
  return process.env.KIMI_CODE_HOME || path.join(os.homedir(), '.kimi-code');
}
