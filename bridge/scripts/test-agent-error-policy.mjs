// 上游错误策略单测：审核拦截 / 普通重试 / 连续失败重开会话
import { classifyAgentError, decideAgentError, AGENT_RESTART_WINDOW_MS, AGENT_RESTART_LIMIT } from '../src/agent-error-policy.js';

let pass = 0;
let fail = 0;
const test = (name, fn) => {
  try { fn(); console.log('PASS', name); pass += 1; }
  catch (e) { console.log('FAIL', name, '—', e.message); fail += 1; }
};
const eq = (a, b) => { if (a !== b) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };

test('识别审核类错误', () => {
  eq(classifyAgentError('unable to answer under its content safety review'), 'blocked');
  eq(classifyAgentError('请求被拒绝：内容安全审核未通过'), 'blocked');
  eq(classifyAgentError('违反社区规定'), 'blocked');
  eq(classifyAgentError('socket hang up'), 'other');
});
test('审核拦截：第一次跳过，不重试', () => {
  const d = decideAgentError({ blocked: true, blockCount: 0, blockAt: 0, retryCount: 2, retryAt: Date.now(), now: Date.now() });
  eq(d.action, 'skip'); eq(d.blockCount, 1);
});
test('审核拦截：连续 3 次 → 重开会话（计数清零）', () => {
  const now = Date.now();
  let st = { blockCount: 0, blockAt: now, retryCount: 0, retryAt: now };
  let d = decideAgentError({ blocked: true, ...st, now });
  st = { blockCount: d.blockCount, blockAt: now, retryCount: d.retryCount, retryAt: now };
  d = decideAgentError({ blocked: true, ...st, now: now + 1000 });
  st = { blockCount: d.blockCount, blockAt: now + 1000, retryCount: d.retryCount, retryAt: now + 1000 };
  d = decideAgentError({ blocked: true, ...st, now: now + 2000 });
  eq(d.action, 'restart'); eq(d.blockCount, 0);
});
test('审核拦截：超过时间窗重新计数', () => {
  const old = Date.now() - AGENT_RESTART_WINDOW_MS - 1000;
  const d = decideAgentError({ blocked: true, blockCount: 2, blockAt: old, retryCount: 0, retryAt: old, now: Date.now() });
  eq(d.action, 'skip'); eq(d.blockCount, 1);
});
test('普通错误：重试两次后再失败', () => {
  const now = Date.now();
  let d = decideAgentError({ blocked: false, blockCount: 0, blockAt: now, retryCount: 0, retryAt: now, now });
  eq(d.action, 'retry'); eq(d.retryCount, 1);
  d = decideAgentError({ blocked: false, blockCount: d.blockCount, blockAt: now, retryCount: d.retryCount, retryAt: now, now: now + 1000 });
  eq(d.action, 'retry'); eq(d.retryCount, 2);
  d = decideAgentError({ blocked: false, blockCount: d.blockCount, blockAt: now, retryCount: d.retryCount, retryAt: now, now: now + 2000 });
  eq(d.action, 'fallback');
});
test('普通错误连续到上限也重开会话', () => {
  const now = Date.now();
  let d = decideAgentError({ blocked: false, blockCount: AGENT_RESTART_LIMIT - 1, blockAt: now, retryCount: 2, retryAt: now, now });
  eq(d.action, 'restart');
});
test('重试窗口过期后重新给机会', () => {
  const old = Date.now() - 11 * 60 * 1000;
  const d = decideAgentError({ blocked: false, blockCount: 0, blockAt: old, retryCount: 2, retryAt: old, now: Date.now() });
  eq(d.action, 'retry'); eq(d.retryCount, 1);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
