// 语料采集：把「上下文 → 她的回复 → 群友反应」配成训练样本（只存本地）
//
// 用途：为将来在本地模型上做风格微调 / RAG 准备数据。脚本本身不训练，
// 只负责每天把新的复盘归档转成配对样本，压缩存放在 datasets/style-pairs/。
//
// 目录结构：
//   datasets/style-pairs/YYYY-MM-DD.jsonl.gz   每天一个文件
//   datasets/style-pairs/_state.json           已处理到哪一天
//   datasets/style-pairs/collect.log           运行日志
//
// 样本格式（每行一个 JSON）：
//   { v, at, key, ctx: [{s,t,ts}], reply: [{t,ts}], reactions: [{t,ts}], label }
//   s=true 表示这句是她自己说的；label = engaged | cold | quiet
//
// 标签口径与 scripts/style-analysis.mjs 一致：
//   · 她一轮说完后 2 分钟内有人接 → engaged
//   · 6 分钟内没人接 → cold
//   · 介于两者之间 → quiet（不用于正样本，但保留，将来可做难例）

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const REVIEW_DIR = 'state/review';
const KNOWN_BOTS_FILE = 'state/known-bots.json';

function loadKnownBots() {
  try {
    const parsed = JSON.parse(fs.readFileSync(KNOWN_BOTS_FILE, 'utf8'));
    return new Set((parsed.uins || []).map(String));
  } catch {
    return new Set();
  }
}
const KNOWN_BOTS = loadKnownBots();
const OUT_DIR = 'datasets/style-pairs';
const STATE_FILE = path.join(OUT_DIR, '_state.json');
const LOG_FILE = path.join(OUT_DIR, 'collect.log');

const CTX_WINDOW_MS = 10 * 60 * 1000; // 上下文只取前面 10 分钟
const CTX_MAX = 12;
const BURST_GAP_MS = 90 * 1000; // 90 秒内算同一轮连发
const ENGAGED_MS = 120 * 1000;
const COLD_MS = 360 * 1000;
const MAX_TEXT = 300;

fs.mkdirSync(OUT_DIR, { recursive: true });

const log = (...args) => {
  const line = `[${new Date().toISOString()}] ${args.join(' ')}`;
  fs.appendFileSync(LOG_FILE, line + '\n', 'utf8');
  console.log(line);
};

const clip = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);

function readJsonl(file) {
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try {
      out.push(JSON.parse(s));
    } catch {
      // 坏行跳过
    }
  }
  return out;
}

function buildPairs(rows) {
  // 按会话分组、按时间排序
  const byKey = new Map();
  for (const r of rows) {
    if (!r || !r.key || !r.text) continue;
    if (!byKey.has(r.key)) byKey.set(r.key, []);
    byKey.get(r.key).push(r);
  }

  const pairs = [];
  for (const [key, list] of byKey) {
    list.sort((a, b) => a.t - b.t);
    for (let i = 0; i < list.length; i += 1) {
      if (!list[i].self) continue;

      // 一轮连发：同一会话 90 秒内的连续自己消息
      const burst = [list[i]];
      let j = i + 1;
      while (j < list.length && list[j].self && list[j].t - burst[burst.length - 1].t < BURST_GAP_MS) {
        burst.push(list[j]);
        j += 1;
      }
      const last = burst[burst.length - 1];

      // 上下文：同一会话、前 10 分钟内、最多 12 条（含她自己的上一轮）
      const ctx = [];
      for (let k = i - 1; k >= 0 && ctx.length < CTX_MAX; k -= 1) {
        const m = list[k];
        if (last.t - m.t > CTX_WINDOW_MS) break;
        ctx.unshift({ s: !!m.self, t: clip(m.text), ts: m.t });
      }

      // 反应：这一轮之后 6 分钟内、同一会话、不是她自己的消息
      const reactions = [];
      for (let k = j; k < list.length; k += 1) {
        const m = list[k];
        if (m.t - last.t > COLD_MS) break;
        if (m.self) continue;
        if (KNOWN_BOTS.has(String(m.userId ?? ''))) continue;
        reactions.push({ t: clip(m.text), ts: m.t });
        if (reactions.length >= 3) break;
      }

      const firstReaction = reactions.find((r) => r.ts - last.t <= ENGAGED_MS);
      const anyWithinCold = reactions.find((r) => r.ts - last.t <= COLD_MS);
      const label = firstReaction ? 'engaged' : anyWithinCold ? 'quiet' : 'cold';

      pairs.push({
        v: 1,
        at: last.t,
        key,
        ctx,
        reply: burst.map((m) => ({ t: clip(m.text), ts: m.t })),
        reactions,
        label,
      });

      // 跳过本轮剩余消息
      i = j - 1;
    }
  }
  pairs.sort((a, b) => a.at - b.at);
  return pairs;
}

function main() {
  const state = fs.existsSync(STATE_FILE)
    ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
    : { done: [] };
  const done = new Set(state.done || []);

  if (!fs.existsSync(REVIEW_DIR)) {
    log('没有 state/review 目录，跳过');
    return;
  }

  const files = fs.readdirSync(REVIEW_DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f))
    .sort();

  let newFiles = 0;
  let newPairs = 0;
  for (const file of files) {
    if (done.has(file)) continue;
    const rows = readJsonl(path.join(REVIEW_DIR, file));
    const pairs = buildPairs(rows);
    const day = file.replace('.jsonl', '');
    const outFile = path.join(OUT_DIR, `${day}.jsonl.gz`);
    const body = pairs.map((p) => JSON.stringify(p)).join('\n');
    fs.writeFileSync(outFile, zlib.gzipSync(Buffer.from(body, 'utf8'), { level: 9 }));
    done.add(file);
    newFiles += 1;
    newPairs += pairs.length;
    log(`${file}: ${rows.length} 条消息 → ${pairs.length} 个样本 → ${outFile}`);
  }

  fs.writeFileSync(STATE_FILE, JSON.stringify({ done: [...done].sort(), updatedAt: new Date().toISOString() }, null, 1), 'utf8');
  if (newFiles === 0) log('没有新的复盘文件');
  else log(`完成：${newFiles} 个文件，${newPairs} 个样本`);
}

main();
