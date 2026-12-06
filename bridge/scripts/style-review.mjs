// 语感实验复盘：改前/改后两段对比 + 防「刷分」指标（发言量、被怼后圆场率）
import fs from 'node:fs';

const dir = 'state/review';
const files = fs.readdirSync(dir).filter((f) => /^2026-11-\d\d\.jsonl$/.test(f)).sort();

const rows = [];
for (const f of files) {
  const day = f.slice(0, 10);
  for (const line of fs.readFileSync(`${dir}/${f}`, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (!String(r.key || '').startsWith('group:')) continue;
      if (!r.text) continue;
      rows.push({ ...r, day });
    } catch {}
  }
}

const clean = (t) => String(t).replace(/\[[^\]]{1,12}\]/g, '').replace(/\s+/g, ' ').trim();

function stats(list) {
  const lens = [];
  let tone = 0, quote = 0, q = 0;
  for (const r of list) {
    const t = clean(r.text);
    if (!t) continue;
    lens.push(t.length);
    if (/[啊吧呗嘛捏哈嘿诶欸哦喔呀吗呢咧咯啦]/.test(t)) tone++;
    if (/^@|^\[引用/.test(t)) quote++;
    if (/[?？]/.test(t)) q++;
  }
  const n = lens.length;
  const sorted = [...lens].sort((a, b) => a - b);
  return {
    n,
    median: sorted[Math.floor(n / 2)] || 0,
    tonePct: +(100 * tone / Math.max(1, n)).toFixed(0),
    quotePct: +(100 * quote / Math.max(1, n)).toFixed(0),
    qPct: +(100 * q / Math.max(1, n)).toFixed(0),
  };
}

function engagement(list) {
  const all = [...list].sort((a, b) => a.t - b.t);
  let eng = 0, cold = 0, total = 0;
  for (let i = 0; i < all.length; i++) {
    const r = all[i];
    if (!r.self) continue;
    const next = all[i + 1];
    if (next && next.self && next.key === r.key && next.t - r.t < 90_000) continue;
    total++;
    const follow = all.find((x) => x.t > r.t && x.t - r.t <= 360_000 && x.key === r.key && !x.self);
    if (follow && follow.t - r.t <= 120_000) eng++;
    else if (!follow) cold++;
  }
  return { eng: +(100 * eng / total).toFixed(1), cold: +(100 * cold / total).toFixed(1), total };
}

// 被怼/被纠正后是否圆回来：只看群友点名/引用她的消息
const PUSH = /(不是|错了|不对|笨|傻|离谱|别|又|笑死|绷|？|\?|他妈|服了|骗)/;
const NAMED = /(大肥鱼|肥鱼|鱼|@)/;

function recoveryRate(list) {
  const byKey = new Map();
  for (const r of list) {
    if (!byKey.has(r.key)) byKey.set(r.key, []);
    byKey.get(r.key).push(r);
  }
  let candidates = 0, recovered = 0;
  for (const arr of byKey.values()) {
    arr.sort((a, b) => a.t - b.t);
    for (let i = 0; i < arr.length; i++) {
      if (!arr[i].self) continue;
      const t0 = arr[i].t;
      let push = null;
      for (let j = i + 1; j < arr.length && arr[j].t - t0 <= 120_000; j++) {
        const m = arr[j];
        if (m.self) continue;
        if ((m.quoteSelf || NAMED.test(m.text)) && PUSH.test(m.text)) { push = m; break; }
      }
      if (!push) continue;
      candidates++;
      for (let j = i + 1; j < arr.length && arr[j].t - t0 <= 300_000; j++) {
        if (arr[j].self && arr[j].t > push.t) { recovered++; break; }
      }
    }
  }
  return { candidates, recovered, pct: +(100 * recovered / Math.max(1, candidates)).toFixed(1) };
}

const pre = rows.filter((r) => r.day >= '2026-11-08' && r.day <= '2026-11-14');
const post = rows.filter((r) => r.day >= '2026-11-15' && r.day <= '2026-11-21');

for (const [label, set] of [['改前 11-08~11-14', pre], ['改后 11-15~11-21', post]]) {
  const self = set.filter((r) => r.self);
  const others = set.filter((r) => !r.self);
  console.log(`\n== ${label} ==`);
  console.log('她  ', JSON.stringify(stats(self)));
  console.log('群友', JSON.stringify(stats(others)));
  console.log('接住/冷场', JSON.stringify(engagement(set)));
  console.log('被怼后圆场', JSON.stringify(recoveryRate(set)));
}
