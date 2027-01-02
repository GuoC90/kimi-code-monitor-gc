/**
 * 面板注入模式的共用 HTTP 工具
 *
 * 手写 AbortController 超时：AbortSignal.timeout 在部分注入环境/jsdom 缺席，
 * 且这里要给每次请求独立的超时预算（accounts.js 的 OAuth/额度请求与
 * direct.js 的 kap 轮询共用这一个实现）。
 */

const DEFAULT_TIMEOUT_MS = 20_000;

export function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  // 响应头到达后计时器继续生效，直到 body 读取完成才清除，避免 body 挂起绕过超时。
  const timer = setTimeout(() => {
    try { controller.abort(); } catch { /* 忽略 */ }
  }, timeoutMs);
  return fetch(url, { redirect: 'error', ...options, signal: controller.signal }).then((response) => {
    if (!response || typeof response !== 'object') {
      clearTimeout(timer);
      return response;
    }
    const done = () => clearTimeout(timer);
    for (const method of ['json', 'text', 'arrayBuffer', 'blob', 'formData']) {
      if (typeof response[method] !== 'function') continue;
      const original = response[method].bind(response);
      try { response[method] = (...args) => original(...args).finally(done); } catch { /* 只读属性跳过 */ }
    }
    return response;
  }, (error) => {
    clearTimeout(timer);
    throw error;
  });
}
