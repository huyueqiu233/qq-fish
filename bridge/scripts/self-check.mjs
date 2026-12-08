// 自检：把最近几次改动引入的"不易发现的小 bug"扫一遍（只读 + 临时目录）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const results = [];
const ok = (name, detail = '') => results.push({ ok: true, name, detail });
const bad = (name, detail = '') => results.push({ ok: false, name, detail });

// 1) 语法检查
const files = [
  'src/bridge.js',
  'src/long-memory.js',
  'src/mcp-snowluma-safe.js',
  'src/forward.js',
  'scripts/collect-style-pairs.mjs',
  'scripts/style-review.mjs',
  'plugins/qq-agent-presets/qq-tool-restrict.mjs',
];
for (const f of files) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
    ok('语法 ' + f);
  } catch (e) {
    bad('语法 ' + f, String(e.stderr || e.message).slice(0, 300));
  }
}

// 2) 记忆持久化：fired / pinned / superseded 必须在重新加载后保留
{
  const { createLongMemory } = await import('../src/long-memory.js');
  const dir = path.join(os.tmpdir(), 'lm-selfcheck-' + Date.now());
  const a = createLongMemory({ root: dir, log: () => {} });
  a.note({ kind: 'event', text: '自检提醒', tags: ['提醒'], dueAt: Date.now() + 1000 });
  const due = a.due(Date.now() + 2000, { limit: 5 });
  if (!due.length) bad('记忆：提醒应到期');
  else {
    a.markFired(due[0].id);
    const b = createLongMemory({ root: dir, log: () => {} });
    if (b.due(Date.now() + 2000, { limit: 5 }).length === 0) ok('记忆：fired 重启后保留');
    else bad('记忆：fired 重启后丢失（会重复提醒）');
  }
  const p = a.note({ kind: 'fact', text: '自检钉住事实', tags: ['自检'] });
  a.pin(p.record.id);
  const c = createLongMemory({ root: dir, log: () => {} });
  const rec = c.get ? c.get(p.record.id) : null;
  if (rec && rec.pinned) ok('记忆：pinned 重启后保留');
  else bad('记忆：pinned 重启后丢失');
  const f1 = a.note({ kind: 'fact', text: '自检：老板不吃香菜', tags: ['饮食'] });
  const f2 = a.note({ kind: 'fact', text: '自检：老板不吃香菜了', tags: ['饮食'] });
  if (f2.record.superseded) bad('记忆：新事实把自己顶掉了（写入即隐身）');
  else ok('记忆：新事实写入后仍可见');
  const d = createLongMemory({ root: dir, log: () => {} });
  const old = d.get ? d.get(f1.record.id) : null;
  const fresh = d.get ? d.get(f2.record.id) : null;
  if (old && old.superseded && fresh && !fresh.superseded) ok('记忆：新旧冲突标记正确且重启后保留');
  else bad('记忆：冲突标记不正确', JSON.stringify({ oldSuperseded: old?.superseded, freshSuperseded: fresh?.superseded }));
  fs.rmSync(dir, { recursive: true, force: true });
}

// 3) 白名单里的 qq_* 名字必须都是真实注册的工具（拼错会静默拒绝）
{
  const mcp = fs.readFileSync('src/mcp-snowluma-safe.js', 'utf8');
  const registered = new Set();
  for (const m of mcp.matchAll(/server\.tool\(\s*'([^']+)'/g)) registered.add(m[1]);
  const restrict = fs.readFileSync('plugins/qq-agent-presets/qq-tool-restrict.mjs', 'utf8');
  const safeStart = restrict.indexOf('const SAFE_EXACT');
  const safeEnd = restrict.indexOf('const SAFE_PREFIXES', safeStart);
  const safeBlock = restrict.slice(safeStart, safeEnd > safeStart ? safeEnd : undefined);
  const allowed = [...safeBlock.matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((n) => n.startsWith('qq_'));
  const missing = allowed.filter((n) => !registered.has(n));
  if (missing.length === 0) ok('白名单：qq_* 全部对应真实工具', allowed.length + ' 个');
  else bad('白名单：这些 qq_* 没注册（拼错会被静默拒绝）', missing.join(', '));
}

// 4) 已知鱼名单格式 & 目标 QQ 标签格式
{
  const bots = JSON.parse(fs.readFileSync('state/known-bots.json', 'utf8'));
  const uins = bots.uins || [];
  const dup = uins.filter((u, i) => uins.indexOf(u) !== i);
  if (dup.length) bad('known-bots：有重复', dup.join(','));
  else ok('known-bots：格式正常', uins.length + ' 条');
  let idx = { records: [] };
  try { idx = JSON.parse(fs.readFileSync('state/long-memory/index.json', 'utf8')); } catch { /* 索引丢了就跳过 */ }
  const reminders = (idx.records || []).filter((r) => Array.isArray(r.tags) && r.tags.includes('提醒'));
  const unfiredPast = reminders.filter((r) => !r.fired && r.dueAt && r.dueAt <= Date.now() - 5 * 60 * 1000);
  if (unfiredPast.length === 0) ok('提醒：没有过期未处理的', reminders.length + ' 条提醒');
  else bad('提醒：有过期未处理（会重复提醒）', unfiredPast.map((r) => r.id).join(','));
}

// 5) 运行期健康
{
  const log = fs.readFileSync('state/bridge.log', 'utf8').split('\n').slice(-4000).join('\n');
  // 只看最近 2 小时：旧错误已经被重试/重启消化，不该让自检永久变红。
  // 日志只有 HH:MM:SS，没有日期；用“环形时间差”判断，跨午夜也正确。
  const nowSec = (() => { const d = new Date(); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); })();
  const toSec = (hms) => { const [h, m, s] = hms.split(':').map(Number); return h * 3600 + m * 60 + s; };
  const recentLines = log.split('\n').filter((line) => {
    const m = /^([0-2]\d:[0-5]\d:[0-5]\d)/.exec(line.trim());
    if (!m) return false;
    const diff = (nowSec - toSec(m[1]) + 86400) % 86400;
    return diff <= 2 * 3600;
  }).join('\n');
  if (!recentLines.trim()) bad('运行期：日志最近两小时为空（可能刚轮转，需人工确认）');
  const err = (recentLines.match(/⚠️ agent 处理出错/g) || []).length;
  if (err === 0) ok('运行期：最近日志无 agent 报错');
  else bad('运行期：最近日志有 agent 报错', err + ' 次');
  const activity = fs.readFileSync('state/qq-activity.log', 'utf8').split('\n').slice(-400).join('\n');
  if (activity.includes('发送失败')) bad('运行期：最近有发送失败');
  else ok('运行期：最近无发送失败');
}

// 6) 包内脱敏（1.14 测试版）
{
  const pkg = 'D:/QQ鱼省钱经验/QQ一键包-1.14.1测试版';
  if (!fs.existsSync(pkg)) ok('打包：1.14.1 测试版不存在（跳过）');
  else {
    const hits = [];
    const walk = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        const p = path.join(dir, name);
        const st = fs.statSync(p);
        if (st.isDirectory()) { walk(p); continue; }
        if (st.size > 2e6) continue;
        if (!/\.(js|mjs|json|md|ps1|yml)$/.test(name)) continue;
        const t = fs.readFileSync(p, 'utf8');
        for (const id of ['123456789', '123456789', '123456789', '123456789']) {
          if (t.includes(id)) hits.push(path.relative(pkg, p) + ':' + id);
        }
      }
    };
    walk(pkg);
    if (hits.length === 0) ok('打包：1.14.1 测试版无个人 QQ/群号');
    else bad('打包：1.14.1 测试版残留个人号码', hits.slice(0, 5).join(', '));
  }
}

for (const r of results) console.log((r.ok ? '✅ ' : '❌ ') + r.name + (r.detail ? ' :: ' + r.detail : ''));
const failed = results.filter((r) => !r.ok);
console.log(`\n自检：${results.length - failed.length}/${results.length} 通过`);
process.exit(failed.length ? 1 : 0);
