#!/usr/bin/env node
/**
 * 副 Kimi 账号额度工具（一主多副，安装器/技能/定时任务调用，Node ≥18）
 *
 * 为什么账号额度在 Node 侧而不是面板里拉：api.kimi.com 的额度接口不下发
 * CORS 头（预检 404），桌面客户端渲染进程的 fetch 会被同源策略拦截；
 * auth.kimi.com 的 OAuth 端点带 CORS 头才能直连。Node 没有同源策略，
 * 因此授权、刷新、额度拉取全部收敛到本工具，面板只读快照文件渲染。
 *
 * 账号数据：<kimiHome>/kcm/accounts.json（0600；与官方 CLI 的
 * credentials/kimi-code.json 明文落盘同一安全水位）。
 * 快照输出：desktop-dist/kcm/quota-accounts.js（loader 轮询推送面板）。
 *
 * 用法：
 *   node accounts.mjs add [--label 备注]     设备流授权并添加账号
 *   node accounts.mjs remove <序号|id>       移除账号
 *   node accounts.mjs rename <序号|id> <名>  改备注名
 *   node accounts.mjs list                   列出账号
 *   node accounts.mjs poll                   刷新 provider 渠道与 OAuth 账号额度，写快照并确保 watcher 在跑
 *   node accounts.mjs watch                  内部常驻轮询（每 15s 一轮，客户端退出自停）
 * 公共参数：--home <kimiHome> --out <快照路径>（缺省自动探测客户端）
 *
 * 快照 accounts = 客户端 Kimi 渠道 provider 额度行（驱动面板额度区多行）；
 * oauthAccounts = accounts.json 里命令行 OAuth 账号的刷新结果（仅管理视图查看）。
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import http from 'node:http';
import { spawn as nodeSpawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { kimiHome, writeFileAtomic } from './atomic-write.mjs';
import { acquireInstallLock } from './install-lock.mjs';
import { monthlyTotalQuota } from '../../quota-plans.js';
import { inspectKapListener } from '../../cli-hud/quota-worker.mjs';

/* ---------- 常量（桌面补丁独立维护） ---------- */

const CLIENT_ID = '17e5f671-d194-4dfb-9706-5516cb48c098';
const DEVICE_AUTHORIZATION_URL = 'https://auth.kimi.com/api/oauth/device_authorization';
const TOKEN_URL = 'https://auth.kimi.com/api/oauth/token';
const USAGES_API = 'https://api.kimi.com/coding/v1/usages';
// 发版守卫（tests/release-sync.test.js）强制与 manifest.json 一致
export const KCM_VERSION = '4.0.1.38';
const AUTH_HOSTS = new Set(['auth.kimi.com', 'www.kimi.com']);
const REFRESH_AHEAD_MS = 300_000;

// 测试注入点（生产恒为全局 fetch）
let fetchImpl = (...args) => fetch(...args);
export function setFetchImpl(fn) {
  fetchImpl = fn;
}

let inspectListenerImpl = (port, pid) => inspectKapListener(port, pid);
export function setInspectListenerForTest(fn) {
  inspectListenerImpl = fn || ((port, pid) => inspectKapListener(port, pid));
}

function identityHeaders(deviceId) {
  return {
    'X-Msh-Platform': 'kimi_code_cli',
    'X-Msh-Version': KCM_VERSION,
    'X-Msh-Device-Id': deviceId,
    'X-Msh-Device-Name': 'kimi-code-monitor-desktop-panel',
    'X-Msh-Device-Model': process.platform,
    'X-Msh-Os-Version': os.release()
  };
}

/* ---------- 状态文件（0600） ---------- */

function statePath(home) {
  return path.join(home, 'kcm', 'accounts.json');
}

function loadState(home) {
  try {
    const raw = JSON.parse(fs.readFileSync(statePath(home), 'utf8'));
    return {
      version: 1,
      deviceId: typeof raw.deviceId === 'string' && raw.deviceId ? raw.deviceId : crypto.randomUUID(),
      accounts: Array.isArray(raw.accounts) ? raw.accounts : []
    };
  } catch {
    return { version: 1, deviceId: crypto.randomUUID(), accounts: [] };
  }
}

function saveState(home, state) {
  const file = statePath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* Windows 无 chmod 语义 */ }
}

// 账号状态读改写串行化（watcher poll 与 remove/add/rename 并发时互不整份覆盖）
export function updateAccountsState(home, updater) {
  const lockDir = path.join(home, 'kcm', 'accounts-state.lock');
  const release = acquireInstallLock(lockDir, { waitMs: 5_000 });
  if (!release) throw new Error('accounts.json 状态锁获取超时');
  try {
    const state = loadState(home);
    const next = updater(state) || state;
    saveState(home, next);
    return next;
  } finally {
    release();
  }
}

/* ---------- OAuth 设备流 ---------- */

async function postForm(url, params, deviceId) {
  const resp = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...identityHeaders(deviceId) },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(15_000)
  });
  const body = await resp.json().catch(() => ({}));
  return { status: resp.status, body };
}

function isSafeVerificationUri(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && AUTH_HOSTS.has(u.hostname) && !u.username && !u.password && u.port === '';
  } catch {
    return false;
  }
}

function normalizeToken(body) {
  return {
    access_token: String(body.access_token || ''),
    refresh_token: String(body.refresh_token || ''),
    expires_at: Math.floor(Date.now() / 1000) + (Number(body.expires_in) || 0)
  };
}

/** 设备流授权：onPrompt({userCode, verificationUri}) 拿到后给用户展示；
 *  轮询遵守 interval / slow_down +5s / expires_in。超时/取消抛错。
 *  sleep 为测试注入点（生产用真实等待）。 */
export async function runDeviceFlow({ deviceId, onPrompt, sleep } = {}) {
  const wait = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const auth = await postForm(DEVICE_AUTHORIZATION_URL, { client_id: CLIENT_ID }, deviceId);
  if (auth.status !== 200 || !auth.body?.device_code) {
    throw new Error(`设备授权请求失败（HTTP ${auth.status}）`);
  }
  const { device_code, user_code, verification_uri_complete, expires_in, interval } = auth.body;
  if (!isSafeVerificationUri(verification_uri_complete || '')) {
    throw new Error('授权页地址不受信任');
  }
  onPrompt?.({ userCode: user_code, verificationUri: verification_uri_complete });

  let intervalMs = Math.max(2, Number(interval) || 5) * 1000;
  const deadline = Date.now() + (Number(expires_in) || 600) * 1000;
  for (;;) {
    if (Date.now() > deadline) throw new Error('授权已超时，请重试');
    await wait(intervalMs);
    const poll = await postForm(TOKEN_URL, {
      client_id: CLIENT_ID,
      device_code,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
    }, deviceId);
    if (poll.status === 200 && poll.body?.access_token) return normalizeToken(poll.body);
    const code = poll.body?.error || '';
    if (code === 'authorization_pending') continue;
    if (code === 'slow_down') { intervalMs += 5000; continue; }
    if (code === 'expired_token') throw new Error('授权已超时，请重试');
    if (code === 'access_denied') throw new Error('授权已取消');
    throw new Error(`授权失败（${code || `HTTP ${poll.status}`}）`);
  }
}

/* ---------- 额度拉取 ---------- */

// 与扩展 quotaPercentage（metrics.js）同口径：used 缺省时用 limit - remaining
export function quotaPct(detail) {
  const limit = Number(detail?.limit);
  if (!Number.isFinite(limit) || limit <= 0) return null;
  const explicitUsed = Number(detail?.used);
  const used = Number.isFinite(explicitUsed) && explicitUsed >= 0
    ? explicitUsed
    : Math.max(0, limit - (Number(detail?.remaining) || 0));
  return (used / limit) * 100;
}

function parseResetMs(value) {
  const t = Date.parse(value || '');
  return Number.isFinite(t) ? t : null;
}

function monthFields(usagesObj) {
  const m = monthlyTotalQuota(usagesObj);
  return {
    pctMonth: m ? m.usedRatio * 100 : null,
    resetMonthMs: parseResetMs(m?.resetAt)
  };
}

async function refreshIfNeeded(state, account) {
  const expiresMs = Number(account.expires_at) * 1000;
  if (Number.isFinite(expiresMs) && expiresMs - Date.now() > REFRESH_AHEAD_MS) return true;
  const resp = await postForm(TOKEN_URL, {
    client_id: CLIENT_ID,
    refresh_token: account.refresh_token,
    grant_type: 'refresh_token'
  }, state.deviceId);
  if (resp.status === 200 && resp.body?.access_token) {
    const next = normalizeToken(resp.body);
    // refresh_token 滚动：服务端没发新的就保留旧的
    account.access_token = next.access_token;
    account.refresh_token = next.refresh_token || account.refresh_token;
    account.expires_at = next.expires_at;
    return true;
  }
  if (resp.status === 400 || resp.status === 401) {
    // 彻底失效：清 token 标记重新授权，账号条目保留
    account.access_token = '';
    account.refresh_token = '';
    account.needsReauth = true;
    return false;
  }
  throw new Error(`刷新失败（HTTP ${resp.status}）`);
}

async function fetchAccountEntry(state, account) {
  const base = {
    id: account.id,
    label: account.label,
    needsReauth: account.needsReauth === true,
    pct5h: null, reset5hMs: null, pctWeek: null, resetWeekMs: null,
    pctMonth: null, resetMonthMs: null,
    wallet: null, fetchedAt: null
  };
  if (base.needsReauth || !account.access_token) return { ...base, needsReauth: true };
  const ok = await refreshIfNeeded(state, account);
  if (!ok) return { ...base, needsReauth: true };
  const resp = await fetchImpl(USAGES_API, {
    headers: { Authorization: `Bearer ${account.access_token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000)
  });
  if (resp.status === 401 || resp.status === 403) {
    account.access_token = '';
    account.refresh_token = '';
    account.needsReauth = true;
    return { ...base, needsReauth: true };
  }
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const body = await resp.json();
  // 实测响应是裸顶层键（usage/limits/booster_wallet）；兼容 { data } 包装
  const data = body?.data && typeof body.data === 'object' ? body.data : (body || {});
  const fiveHour = (data.limits || []).find((item) => Number(item?.window?.duration) === 300);
  return {
    ...base,
    pct5h: quotaPct(fiveHour?.detail),
    reset5hMs: parseResetMs(fiveHour?.detail?.resetTime),
    pctWeek: quotaPct(data.usage),
    resetWeekMs: parseResetMs(data.usage?.resetTime),
    ...monthFields(data.usages),
    // API 字段名经历过 boosterWallet → booster_wallet 变更，双读兼容
    wallet: data.boosterWallet ?? data.booster_wallet ?? null,
    fetchedAt: Date.now()
  };
}

function tokenStateOf(account) {
  return {
    access_token: String(account?.access_token || ''),
    refresh_token: String(account?.refresh_token || ''),
    expires_at: Number(account?.expires_at) || 0,
    needsReauth: account?.needsReauth === true
  };
}

function sameTokenState(a, b) {
  return a.access_token === b.access_token
    && a.refresh_token === b.refresh_token
    && a.expires_at === b.expires_at
    && a.needsReauth === b.needsReauth;
}

function emptyOauthEntry(account) {
  return {
    id: account.id, label: account.label, needsReauth: account.needsReauth === true,
    pct5h: null, reset5hMs: null, pctWeek: null, resetWeekMs: null,
    pctMonth: null, resetMonthMs: null,
    wallet: null, fetchedAt: null
  };
}

/** 拉取客户端 Kimi provider 渠道额度行 + OAuth 存档账号并写快照；
 *  返回 { entries: providerRows, oauthEntries, errors }（单条失败不拖垮其他） */
export async function pollAccounts({ home, out, isPidAlive = defaultPidAlive }) {
  const state = loadState(home);
  const oauthEntries = [];
  const errors = [];
  const fetchedTokens = new Map();
  const entryIndexById = new Map();
  for (const account of state.accounts) {
    const base = tokenStateOf(account);
    const working = { ...account };
    let entry;
    try {
      entry = await fetchAccountEntry(state, working);
    } catch (error) {
      errors.push(`${account.label || account.id}: ${error?.message || error}`);
      entry = emptyOauthEntry(account);
    }
    const next = tokenStateOf(working);
    // 只写回真正变化的 token：未刷新轮次不写回，避免旧内存值覆盖并发轮换结果
    if (!sameTokenState(base, next)) fetchedTokens.set(account.id, { base, next });
    entryIndexById.set(account.id, oauthEntries.length);
    oauthEntries.push(entry);
  }
  if (fetchedTokens.size) {
    let afterState = null;
    const conflicted = new Set();
    try {
      afterState = updateAccountsState(home, (latest) => {
        for (const acc of latest.accounts) {
          const upd = fetchedTokens.get(acc.id);
          if (!upd) continue;
          // CAS：别的进程/请求已轮换或作废了 token 时不覆盖，保留盘上更新状态
          if (!sameTokenState(tokenStateOf(acc), upd.base)) {
            conflicted.add(acc.id);
            continue;
          }
          Object.assign(acc, upd.next);
        }
        return latest;
      });
    } catch {
      // 状态锁超时本轮不写回 token，下轮重试，不覆盖并发 remove/rename
    }
    // 冲突账号用最新盘上 token 重取一次，避免把旧 refresh_token 的失败结果写成 needsReauth 快照
    for (const id of conflicted) {
      const latestAcc = afterState?.accounts?.find((account) => account.id === id);
      if (!latestAcc) continue;
      const retryBase = tokenStateOf(latestAcc);
      const retryWorking = { ...latestAcc };
      let retryEntry;
      try {
        retryEntry = await fetchAccountEntry(afterState, retryWorking);
      } catch {
        retryEntry = emptyOauthEntry(latestAcc);
      }
      const index = entryIndexById.get(id);
      if (index !== undefined) oauthEntries[index] = retryEntry;
      const retryNext = tokenStateOf(retryWorking);
      if (!sameTokenState(retryBase, retryNext)) {
        try {
          updateAccountsState(home, (latest) => {
            const acc = latest.accounts.find((account) => account.id === id);
            if (acc && sameTokenState(tokenStateOf(acc), retryBase)) Object.assign(acc, retryNext);
            return latest;
          });
        } catch {
          // 状态锁超时下轮重试
        }
      }
    }
  }

  const providerResult = await fetchProviderQuotaRows(home, isPidAlive, errors);
  const entries = providerResult.providerListOk ? providerResult.rows : loadProviderCache(home);
  if (providerResult.providerListOk) saveProviderCache(home, entries);

  if (out) {
    try {
      writeFileAtomic(out, renderQuotaAccountsJs(entries, oauthEntries));
    } catch (error) {
      console.error(`[accounts] 快照写入失败（${error?.code || error?.message}）：${out}`);
      console.error('[accounts] 若是权限问题：系统设置 → 隐私与安全性 → App 管理，允许当前终端');
    }
  }
  return { entries, oauthEntries, errors };
}

/* ---------- 客户端 provider 渠道额度（额度区数据源） ---------- */

const WATCH_INTERVAL_MS = 15_000;
const WATCH_LOCK_STALE_MS = 60_000;
const WATCH_LOCK_HEARTBEAT_MS = 15_000;
const WATCH_RESERVATION_GRACE_MS = 30_000;
const WATCH_CLIENT_GONE_MS = 120_000;
const WATCH_MAX_AGE_MS = 24 * 3600_000;

function defaultPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
}

function hostOf(url) {
  try { return new URL(String(url || '')).hostname.toLowerCase(); } catch { return ''; }
}

function isKimiChannelProvider(item) {
  if (!item || typeof item.id !== 'string' || !item.id || item.id === 'managed:kimi-code') return false;
  return item.type === 'kimi' || hostOf(item.base_url) === 'api.kimi.com';
}

function providerCachePath(home) {
  return path.join(home, 'kcm', 'provider-quota-cache.json');
}

function loadProviderCache(home) {
  try {
    const raw = JSON.parse(fs.readFileSync(providerCachePath(home), 'utf8'));
    return Array.isArray(raw?.rows) ? raw.rows : [];
  } catch {
    return [];
  }
}

function saveProviderCache(home, rows) {
  try {
    fs.mkdirSync(path.dirname(providerCachePath(home)), { recursive: true });
    writeFileAtomic(providerCachePath(home), JSON.stringify({ updatedAt: Date.now(), rows }));
  } catch {
    // 缓存写失败不影响本轮快照输出
  }
}

const INSTANCE_HEARTBEAT_MAX_AGE_MS = 90_000;
const INSTANCE_CLOCK_SKEW_MS = 30_000;

function isFreshInstanceHeartbeat(heartbeatAt, now = Date.now()) {
  const ts = Number(heartbeatAt);
  return Number.isFinite(ts) && ts > 0 && now - ts <= INSTANCE_HEARTBEAT_MAX_AGE_MS && ts - now <= INSTANCE_CLOCK_SKEW_MS;
}

function listInstanceRecords(home) {
  try {
    const dir = path.join(home, 'server', 'instances');
    const out = [];
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
        const pid = Number(rec?.pid);
        const port = Number(rec?.port);
        if (Number.isInteger(pid) && pid > 0) {
          out.push({
            pid,
            port: Number.isInteger(port) && port > 0 ? port : 0,
            heartbeat_at: Number(rec?.heartbeat_at) || 0,
            server_id: typeof rec?.server_id === 'string' ? rec.server_id : ''
          });
        }
      } catch { /* 半写文件跳过 */ }
    }
    return out;
  } catch {
    return [];
  }
}

// 发现 kap-server 前先校验：实例心跳新鲜 + 属主进程存活 + 无令牌试 /api/v1/meta 的 server_id 匹配，
// 全部通过才带 server.token 发请求（避免端口复用/陈旧实例把令牌发给非目标本地服务）。
async function discoverKap(home, isPidAlive) {
  let token = '';
  try { token = fs.readFileSync(path.join(home, 'server.token'), 'utf8').trim(); } catch { return null; }
  if (!token) return null;
  const now = Date.now();
  const alive = listInstanceRecords(home)
    .filter((r) => r.port > 0 && r.server_id && isPidAlive(r.pid) && isFreshInstanceHeartbeat(r.heartbeat_at, now))
    .sort((a, b) => b.heartbeat_at - a.heartbeat_at);
  for (const rec of alive) {
    try {
      const origin = `http://127.0.0.1:${rec.port}`;
      const probe = await fetchImpl(`${origin}/api/v1/meta`, {
        signal: AbortSignal.timeout(2_000),
        redirect: 'error'
      });
      if (probe.ok) {
        const body = await probe.json().catch(() => null);
        if (body?.data?.server_id === rec.server_id) return { origin, token };
        continue;
      }
      if (probe.status !== 401) continue;
      const challenge = await probe.json().catch(() => null);
      if (challenge?.code !== 40101) continue;
      // 宿主开启鉴权后无 token meta 恒为 40101：发 token 前必须先核对端口属主为实例登记 PID，再核对 SPA 外壳，最后带 token 复核 server_id。
      const ownership = await inspectListenerImpl(rec.port, rec.pid);
      if (!ownership?.ok) continue;
      const shell = await fetchImpl(`${origin}/`, {
        signal: AbortSignal.timeout(2_000),
        redirect: 'error'
      });
      if (!shell?.ok || typeof shell.text !== 'function') continue;
      const html = await shell.text().catch(() => '');
      if (!/<title>\s*Kimi Code\s*<\/title>/i.test(html) || !/src=["']\/boot\.js(?:[?#][^"']*)?["']/i.test(html)) continue;
      const verified = await fetchImpl(`${origin}/api/v1/meta`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(2_000),
        redirect: 'error'
      });
      if (!verified?.ok) continue;
      const vbody = await verified.json().catch(() => null);
      if (vbody?.data?.server_id !== rec.server_id) continue;
      return { origin, token };
    } catch { /* 尝试下一候选实例 */ }
  }
  return null;
}

async function kapGetJson(kap, suffix) {
  const resp = await fetchImpl(`${kap.origin}${suffix}`, {
    headers: { Authorization: `Bearer ${kap.token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
    redirect: 'error'
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

function userIdOf(userInfoBody) {
  const info = userInfoBody?.data?.userInfo || userInfoBody?.userInfo || {};
  return String(info.userId || info.globalId || '');
}

const ratioToPct = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n * 100)) : null;
};

async function fetchOneProviderRow(item, apiKey, kap) {
  const base = {
    id: `provider:${item.id}`,
    providerId: item.id,
    label: item.display_name || item.id,
    userId: '',
    needsReauth: false,
    pct5h: null,
    reset5hMs: null,
    pctWeek: null,
    resetWeekMs: null,
    pctMonth: null,
    resetMonthMs: null,
    wallet: null,
    fetchedAt: null
  };
  if (apiKey) {
    const baseUrl = item.base_url ? String(item.base_url).replace(/\/+$/, '') : 'https://api.kimi.com/coding/v1';
    const usagesUrl = baseUrl.endsWith('/usages') ? baseUrl : `${baseUrl}/usages`;
    const resp = await fetchImpl(usagesUrl, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000)
    });
    if (resp.status === 401 || resp.status === 403) return { ...base, needsReauth: true, fetchedAt: Date.now() };
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const body = await resp.json();
    const data = body?.data && typeof body.data === 'object' ? body.data : (body || {});
    const fiveHour = (data.limits || []).find((limit) => Number(limit?.window?.duration) === 300);
    const wallet = data.boosterWallet ?? data.booster_wallet ?? null;
    return {
      ...base,
      pct5h: quotaPct(fiveHour?.detail),
      reset5hMs: parseResetMs(fiveHour?.detail?.resetTime),
      pctWeek: quotaPct(data.usage),
      resetWeekMs: parseResetMs(data.usage?.resetTime),
      ...monthFields(data.usages),
      wallet,
      userId: String(wallet?.userId || data.userId || ''),
      fetchedAt: Date.now()
    };
  }
  const usageBody = await kapGetJson(kap, `/api/v1/oauth/usage?provider=${encodeURIComponent(item.id)}`);
  const usages = usageBody?.data?.quota?.usages || usageBody?.quota?.usages || {};
  let userId = '';
  try { userId = userIdOf(await kapGetJson(kap, `/api/v1/oauth/userinfo?provider=${encodeURIComponent(item.id)}`)); } catch { /* userId 可缺 */ }
  return {
    ...base,
    pct5h: ratioToPct(usages?.limit5h?.usedRatio),
    reset5hMs: parseResetMs(usages?.limit5h?.resetAt),
    pctWeek: ratioToPct(usages?.limit7d?.usedRatio),
    resetWeekMs: parseResetMs(usages?.limit7d?.resetAt),
    ...monthFields(usages),
    userId
  };
}

async function fetchProviderQuotaRows(home, isPidAlive, errors) {
  const kap = await discoverKap(home, isPidAlive);
  if (!kap) return { providerListOk: false, rows: [] };
  let items = null;
  try {
    const body = await kapGetJson(kap, '/api/v1/providers');
    const raw = body?.data?.items || body?.items;
    if (!Array.isArray(raw)) return { providerListOk: false, rows: [] };
    items = raw.filter(isKimiChannelProvider);
  } catch {
    return { providerListOk: false, rows: [] };
  }

  let mainUserId = '';
  try { mainUserId = userIdOf(await kapGetJson(kap, '/api/v1/oauth/userinfo')); } catch { /* 主 userId 可缺 */ }

  const prevByProvider = new Map(loadProviderCache(home).map((r) => [r.providerId || '', r]));
  const built = [];
  for (const item of items) {
    try {
      let apiKey = '';
      if (item.has_api_key !== false) {
        const detail = await kapGetJson(kap, `/api/v1/providers/${encodeURIComponent(item.id)}`);
        apiKey = String(detail?.data?.api_key || detail?.api_key || '');
      }
      built.push(await fetchOneProviderRow(item, apiKey, kap));
    } catch (error) {
      const prev = prevByProvider.get(item.id);
      built.push(prev ? { ...prev } : {
        id: `provider:${item.id}`, providerId: item.id, label: item.display_name || item.id,
        userId: '', needsReauth: false, pct5h: null, reset5hMs: null, pctWeek: null,
        resetWeekMs: null, pctMonth: null, resetMonthMs: null, wallet: null, fetchedAt: null
      });
      errors.push(`${item.id}: ${error?.message || error}`);
    }
  }

  const seenUser = new Set();
  const rows = [];
  for (const row of built) {
    if (row.userId) {
      if (row.userId === mainUserId || seenUser.has(row.userId)) continue;
      seenUser.add(row.userId);
    }
    rows.push(row);
  }
  return { providerListOk: true, rows };
}

/* ---------- 后台 15s 轮询（原子预留锁、随客户端退出自停） ---------- */

function watchLockPath(home) {
  return path.join(home, 'kcm', 'quota-watch.lock');
}

function readWatchLock(home) {
  try { return JSON.parse(fs.readFileSync(watchLockPath(home), 'utf8')); } catch { return null; }
}

function writeWatchLock(home, pid, token, nowMs) {
  fs.mkdirSync(path.dirname(watchLockPath(home)), { recursive: true });
  writeFileAtomic(watchLockPath(home), JSON.stringify({ pid, token: token || '', version: KCM_VERSION, updatedAt: nowMs }));
}

export function isQuotaWatchLockFresh(lock, now = Date.now(), isPidAlive = defaultPidAlive) {
  if (!lock || !Number.isInteger(lock.pid) || lock.pid < 0) return false;
  if (!Number.isFinite(Number(lock.updatedAt))) return false;
  if (lock.pid === 0) return now - lock.updatedAt < WATCH_RESERVATION_GRACE_MS;
  if (!isPidAlive(lock.pid)) return false;
  return now - lock.updatedAt < WATCH_LOCK_STALE_MS;
}

function isAutomationPaused(home) {
  return fs.existsSync(path.join(home, 'kcm', 'automation-paused')) || fs.existsSync(path.join(home, 'kcm', 'redeploy-disabled'));
}

export function ensureQuotaWatcher({
  home,
  out = '',
  spawnImpl = nodeSpawn,
  now = Date.now(),
  isPidAlive = defaultPidAlive,
  scriptPath = fileURLToPath(import.meta.url)
} = {}) {
  if (process.env.KCM_DISABLE_WATCHER_SPAWN === '1' || isAutomationPaused(home)) return false;
  // 互斥锁串行化「查旧锁新鲜度 → 删陈旧锁 → wx 写新预留 → spawn」，
  // 避免两个启动者把对方刚写的新预留误判成旧锁删掉而双开 watcher
  const ensureLockDir = path.join(home, 'kcm', 'quota-watch-ensure.lock');
  const release = acquireInstallLock(ensureLockDir, { waitMs: 3_000 });
  if (!release) return false;
  try {
    const curLock = readWatchLock(home);
    if (isQuotaWatchLockFresh(curLock, now, isPidAlive) && curLock?.version === KCM_VERSION) return false;
    try { fs.unlinkSync(watchLockPath(home)); } catch (error) {
      if (error?.code !== 'ENOENT') return false;
    }
    try { fs.mkdirSync(path.dirname(watchLockPath(home)), { recursive: true }); } catch { return false; }
    const token = crypto.randomBytes(12).toString('hex');
    try {
      fs.writeFileSync(watchLockPath(home), JSON.stringify({ pid: 0, token, version: KCM_VERSION, updatedAt: now }), { flag: 'wx' });
    } catch {
      return false;
    }

    const args = [scriptPath, 'watch', '--home', home, '--watch-token', token];
    if (out) args.push('--out', out);
    try {
      const child = spawnImpl(process.execPath, args, {
        detached: true,
        stdio: 'ignore',
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
      });
      child.unref?.();
      return true;
    } catch {
      try {
        const cur = readWatchLock(home);
        if (cur?.token === token) fs.rmSync(watchLockPath(home), { force: true });
      } catch { /* 忽略 */ }
      return false;
    }
  } finally {
    release();
  }
}

const PLUGIN_STATE_PLUGIN_ID = 'kcm-usage';
const DEFAULT_PLUGIN_STATE_PORT = 17891;

export function readOfficialPluginState(installedJsonPath) {
  try {
    const data = JSON.parse(fs.readFileSync(installedJsonPath, 'utf8'));
    const entry = (Array.isArray(data?.plugins) ? data.plugins : []).find((p) => p && p.id === PLUGIN_STATE_PLUGIN_ID);
    return { registered: Boolean(entry), enabled: entry ? entry.enabled !== false : true };
  } catch {
    return { registered: false, enabled: true };
  }
}

function startPluginStateServer({ port, installedJsonPath, onListening }) {
  const server = http.createServer((req, res) => {
    const pathname = String(req.url || '').split('?')[0];
    const send = (status, payload) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store'
      });
      res.end(JSON.stringify(payload));
    };
    if (req.method !== 'GET' || pathname !== '/plugin-state') {
      send(404, { error: 'not found' });
      return;
    }
    const state = readOfficialPluginState(installedJsonPath);
    send(200, { plugin: PLUGIN_STATE_PLUGIN_ID, version: KCM_VERSION, registered: state.registered, enabled: state.enabled });
  });
  let closed = false;
  let retryTimer = null;
  let attempts = 0;
  const MAX_LISTEN_RETRIES = 120;
  const origClose = server.close.bind(server);
  server.close = (cb) => {
    closed = true;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    return origClose(cb);
  };
  server.on('error', (err) => {
    if (closed || err?.code !== 'EADDRINUSE' || attempts >= MAX_LISTEN_RETRIES) return;
    attempts += 1;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (closed) return;
      try { server.listen(port, '127.0.0.1'); } catch { /* 下轮重试 */ }
    }, 500);
    retryTimer.unref?.();
  });
  server.on('listening', () => {
    attempts = 0;
    try { onListening?.(server.address().port); } catch { /* 测试回调异常不影响服务 */ }
  });
  try {
    server.listen(port, '127.0.0.1');
  } catch {
    return null;
  }
  return server;
}

export async function runQuotaWatcher({
  home,
  out = '',
  intervalMs = WATCH_INTERVAL_MS,
  now = () => Date.now(),
  isPidAlive = defaultPidAlive,
  pollImpl = null,
  sleepImpl = null,
  watchToken = '',
  pluginStatePort = DEFAULT_PLUGIN_STATE_PORT,
  installedJsonPath = '',
  onPluginStatePort = null,
  heartbeatMs = WATCH_LOCK_HEARTBEAT_MS
} = {}) {
  const pollOnce = pollImpl || (() => pollAccounts({ home, out: out || defaultSnapshotOut() }));
  const sleep = sleepImpl || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const lockToken = watchToken || readWatchLock(home)?.token || '';
  const startedAt = now();
  let goneSince = 0;

  const ownsLock = () => {
    const cur = readWatchLock(home);
    if (!cur || cur.pid !== process.pid) return false;
    return watchToken ? cur.token === watchToken : true;
  };
  const isUninstalled = () => isAutomationPaused(home);

  if (watchToken && readWatchLock(home)?.token !== watchToken) return;
  try { writeWatchLock(home, process.pid, lockToken, now()); } catch { return; }

  let stateServer = null;
  let heartbeatTimer = null;
  try {
    if (pluginStatePort !== null && pluginStatePort !== false) {
      const statePath = installedJsonPath || path.join(process.env.KIMI_CODE_HOME || path.join(os.homedir(), '.kimi-code'), 'plugins', 'installed.json');
      stateServer = startPluginStateServer({ port: pluginStatePort, installedJsonPath: statePath, onListening: onPluginStatePort });
      stateServer?.unref?.();
    }
    // 长轮询（OAuth 刷新 + 多账号/多 provider 串行请求）可能超过锁新鲜度阈值：
    // 持锁期间持续续期，避免另一个 ensure 进程误判旧 watcher 死亡并双开
    const heartbeatInterval = Number.isFinite(heartbeatMs) && heartbeatMs > 0 ? heartbeatMs : WATCH_LOCK_HEARTBEAT_MS;
    heartbeatTimer = setInterval(() => {
      try {
        if (ownsLock()) writeWatchLock(home, process.pid, lockToken, now());
      } catch { /* 下轮重试 */ }
    }, heartbeatInterval);
    heartbeatTimer.unref?.();
    for (;;) {
      if (!ownsLock() || isUninstalled()) return;
      const records = listInstanceRecords(home);
      const anyClientAlive = records.some((r) => isPidAlive(r.pid));
      if (anyClientAlive) {
        goneSince = 0;
      } else {
        if (!goneSince) goneSince = now();
        if (now() - goneSince >= WATCH_CLIENT_GONE_MS) return;
      }
      try { writeWatchLock(home, process.pid, lockToken, now()); } catch { /* 下轮重试 */ }
      try {
        await pollOnce();
        if (!pollImpl) bridgePendingPet(home);
      } catch {
        // 单轮异常下轮重试
      }
      if (!ownsLock() || isUninstalled() || now() - startedAt >= WATCH_MAX_AGE_MS) return;
      await sleep(intervalMs);
    }
  } finally {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (stateServer) {
      try { stateServer.close(() => {}); } catch { /* 忽略未监听状态 */ }
      try { stateServer.closeAllConnections?.(); } catch { /* 忽略 */ }
    }
    if (ownsLock()) {
      try { fs.rmSync(watchLockPath(home), { force: true }); } catch { /* 忽略 */ }
    }
  }
}

export function renderQuotaAccountsJs(entries, oauthEntries = []) {
  return `window.__kcmQuotaAccounts = ${JSON.stringify({ accounts: entries, oauthAccounts: oauthEntries })};\n`;
}

/* ---------- CLI ---------- */

// 一主多副的默认备注名：副、副2、副3…（用户自定义名不影响序号；存量账号名不回改）
export function nextDefaultLabel(accounts) {
  const used = new Set(accounts.map((a) => a.label));
  if (!used.has('副')) return '副';
  let index = 2;
  while (used.has(`副${index}`)) index += 1;
  return `副${index}`;
}

function findAccount(state, idOrIndex) {
  const byIndex = state.accounts[Number(idOrIndex) - 1];
  if (byIndex) return byIndex;
  return state.accounts.find((a) => a.id === idOrIndex) || null;
}

function defaultSnapshotOut() {
  const candidates = [];
  if (process.env.KIMI_CODE_APP_DIR) candidates.push(process.env.KIMI_CODE_APP_DIR);
  candidates.push('/Applications/Kimi Code.app', path.join(os.homedir(), 'Applications', 'Kimi Code.app'));
  for (const app of candidates) {
    const dir = path.join(app, 'Contents', 'Resources', 'desktop-dist', 'kcm');
    if (fs.existsSync(dir)) return path.join(dir, 'quota-accounts.js');
  }
  return '';
}

// 宠物安装产物搬运：pet-install 只能写 home 暂存（普通终端无「App 管理」
// 权限写 desktop-dist），本函数在 launchd 上下文（有写入权限）把它搬进
// desktop-dist/kcm/ 供面板 loader 读取
export function bridgePendingPet(home) {
  try {
    const staging = path.join(home, 'kcm', 'pending-pet.js');
    if (!fs.existsSync(staging)) return;
    const snapshot = defaultSnapshotOut();
    if (!snapshot) return;
    const target = path.join(path.dirname(snapshot), 'pending-pet.js');
    const content = fs.readFileSync(staging);
    if (fs.existsSync(target) && fs.readFileSync(target).equals(content)) return;
    writeFileAtomic(target, content);
  } catch {
    // 搬运失败下轮重试
  }
}

async function main() {
  const args = process.argv.slice(2);
  const positional = [];
  let label = '';
  let out = '';
  let watchToken = '';
  let home = kimiHome();
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--label') label = args[(i += 1)] || '';
    else if (args[i] === '--out') out = args[(i += 1)] || '';
    else if (args[i] === '--home') home = args[(i += 1)] || '';
    else if (args[i] === '--watch-token') watchToken = args[(i += 1)] || '';
    else positional.push(args[i]);
  }
  const command = positional[0] || 'list';
  if (!out) out = defaultSnapshotOut();

  const state = loadState(home);

  if (command === 'list') {
    if (!state.accounts.length) {
      console.log('（还没有添加账号；用 add 命令添加）');
      return;
    }
    state.accounts.forEach((a, i) => {
      console.log(`${i + 1}. ${a.label || '(无名)'}${a.needsReauth ? '（需重新授权）' : ''}`);
    });
    return;
  }

  if (command === 'add') {
    console.log('正在向 Kimi 申请设备授权…');
    const token = await runDeviceFlow({
      deviceId: state.deviceId,
      onPrompt: ({ userCode, verificationUri }) => {
        console.log(`\n授权码：${userCode}\n请在浏览器打开并完成授权：\n${verificationUri}\n`);
      }
    });
    updateAccountsState(home, (s) => {
      s.accounts.push({
        id: `kimi-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
        label: label || nextDefaultLabel(s.accounts),
        ...token,
        needsReauth: false
      });
      return s;
    });
    console.log('授权成功，账号已添加。正在拉取首次额度…');
    const { errors } = await pollAccounts({ home, out });
    for (const e of errors) console.error(`[accounts] ${e}`);
    ensureQuotaWatcher({ home, out });
    console.log('完成。该账号已记入管理列表；面板额度区的行跟随客户端 Kimi 模型渠道自动增减（同一 Kimi 账号会自动合并），可在「Kimi 账号」管理视图查看此记录。');
    return;
  }

  if (command === 'remove') {
    let removedLabel = '';
    updateAccountsState(home, (s) => {
      const target = findAccount(s, positional[1] || '');
      if (!target) throw new Error('未找到该账号（用 list 查看序号）');
      removedLabel = target.label || target.id;
      s.accounts = s.accounts.filter((a) => a !== target);
      return s;
    });
    await pollAccounts({ home, out });
    console.log(`已移除「${removedLabel}」。`);
    return;
  }

  if (command === 'rename') {
    const next = positional.slice(2).join(' ').trim();
    updateAccountsState(home, (s) => {
      const target = findAccount(s, positional[1] || '');
      if (!target || !next) throw new Error('用法：rename <序号|id> <新备注名>');
      target.label = next;
      return s;
    });
    await pollAccounts({ home, out });
    console.log(`已改名为「${next}」。`);
    return;
  }

  if (command === 'poll') {
    const { entries, oauthEntries, errors } = await pollAccounts({ home, out });
    bridgePendingPet(home);
    for (const e of errors) console.error(`[accounts] ${e}`);
    console.error(`[accounts] 已刷新 ${entries.length} 个渠道额度行、${oauthEntries.length} 个 OAuth 账号记录`);
    ensureQuotaWatcher({ home, out });
    return;
  }

  if (command === 'watch') {
    await runQuotaWatcher({ home, out, watchToken });
    return;
  }

  console.error(`未知命令：${command}（可用：add / remove / rename / list / poll）`);
  process.exit(1);
}

// 直接执行时跑 CLI（被 import 时不跑；realpath 对齐符号链接，见 install.mjs 同款注释）
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[accounts] ${error?.message || error}`);
    process.exit(1);
  });
}
