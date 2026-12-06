// 上游错误的处理策略（纯函数，方便单测）：审核拦截 / 普通失败 / 连续失败重开会话。

export const AGENT_RESTART_LIMIT = 3;
export const AGENT_RESTART_WINDOW_MS = 10 * 60 * 1000;
export const AGENT_RETRY_WINDOW_MS = 10 * 60 * 1000;

export const AGENT_BLOCK_RE = /(content safety|content policy|安全审核|内容安全|unable to answer|risk control|审核未通过|违反.{0,6}(政策|规定))/i;

export function classifyAgentError(message) {
  return AGENT_BLOCK_RE.test(String(message || '')) ? 'blocked' : 'other';
}

/**
 * 决定这次上游失败怎么处理。
 *
 * 审核拦截：同一句重试没用 → 直接跳过；连续 3 次拦截 → 退役会话重开。
 * 普通错误：重试 2 次 → 发兜底话；每"兜底"一次算一轮失败，
 *          攒满 3 轮（含审核拦截）→ 退役会话重开。
 */
export function decideAgentError({ blocked, blockCount, retryCount, now, blockAt, retryAt }) {
  const inBlockWindow = now - Number(blockAt || 0) <= AGENT_RESTART_WINDOW_MS;
  const inRetryWindow = now - Number(retryAt || 0) <= AGENT_RETRY_WINDOW_MS;
  let bc = (inBlockWindow ? Number(blockCount) || 0 : 0);
  let rc = inRetryWindow ? Number(retryCount) || 0 : 0;

  if (blocked) {
    bc += 1;
    if (bc >= AGENT_RESTART_LIMIT) return { action: 'restart', blockCount: 0, retryCount: 0 };
    return { action: 'skip', blockCount: bc, retryCount: 0 };
  }

  if (rc < 2) return { action: 'retry', blockCount: bc, retryCount: rc + 1 };

  // 这一轮走兜底：算一轮失败
  bc += 1;
  if (bc >= AGENT_RESTART_LIMIT) return { action: 'restart', blockCount: 0, retryCount: 0 };
  return { action: 'fallback', blockCount: bc, retryCount: 0 };
}
