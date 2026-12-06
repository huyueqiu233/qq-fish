// 1.13 复盘：改前 7 天 vs 改后 9 天（按日窗口，不写死日期）
import fs from 'node:fs';

const dir = 'state/review';
const rows = [];
for (const f of fs.readdirSync(dir)) {
  const m = /^(2026-\d\d-\d\d)\.jsonl$/.exec(f);
  if (!m) continue;
  for (const line of fs.readFileSync(`${dir}/${f}`, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (!String(r.key || '').startsWith('group:')) continue;
      if (!r.text) continue;
      rows.push({ ...r, day: m[1] });
    } catch {}
  }
}

const win = (a, b) => rows.filter((r) => r.day >= a && r.day <= b);
const clean = (t) => String(t).replace(/\[[^\]]{1,12}\]/g, '').replace(/\s+/g, ' ').trim();

function stats(list) {
  const self = list.filter((r) => r.self);
  const lens = self.map((r) => clean(r.text).length).filter((n) => n > 0).sort((a, b) => a - b);
  const n = lens.length;
  return {
    her: n,
    median: lens[Math.floor(n / 2)] || 0,
    qPct: +(100 * self.filter((r) => /[?？]/.test(clean(r.text))).length / Math.max(1, n)).toFixed(1),
    quotePct: +(100 * self.filter((r) => /^@|^\[引用/.test(clean(r.text))).length / Math.max(1, n)).toFixed(1),
  };
}

function engagement(list) {
  const all = [...list].sort((a, b) => a.t - b.t);
  const byKey = new Map();
  for (const r of all) {
    if (!byKey.has(r.key)) byKey.set(r.key, []);
    byKey.get(r.key).push(r);
  }
  let eng = 0, cold = 0, total = 0;
  for (const arr of byKey.values()) {
    for (let i = 0; i < arr.length; i++) {
      const r = arr[i];
      if (!r.self) continue;
      const nx = arr[i + 1];
      if (nx && nx.self && nx.t - r.t < 90_000) continue;
      total++;
      const fol = arr.find((x) => x.t > r.t && x.t - r.t <= 360_000 && !x.self);
      if (fol && fol.t - r.t <= 120_000) eng++;
      else if (!fol) cold++;
    }
  }
  return { eng: +(100 * eng / total).toFixed(1), cold: +(100 * cold / total).toFixed(1), turns: total };
}

const pre = win('2026-11-20', '2026-11-26');
const post = win('2026-11-27', '2026-12-05');
for (const [label, set] of [['改前 11-20~11-26', pre], ['改后 11-27~12-05', post]]) {
  console.log(`\n== ${label} ==`);
  console.log('她', JSON.stringify(stats(set)));
  console.log('接住/冷场', JSON.stringify(engagement(set)));
}

// 重复提问：同一句（去掉标点后前 30 字）出现 >=3 次的数量
function repeats(set) {
  const cnt = new Map();
  for (const r of set) {
    if (!r.self) continue;
    const t = clean(r.text);
    if (!/[?？]/.test(t)) continue;
    const k = t.replace(/[，。！？、,.!?~\s]/g, '').slice(0, 30);
    cnt.set(k, (cnt.get(k) || 0) + 1);
  }
  const list = [...cnt.entries()].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]);
  return { kinds: list.length, top: list.slice(0, 3) };
}
console.log('\n重复问题 改前', JSON.stringify(repeats(pre)));
console.log('重复问题 改后', JSON.stringify(repeats(post)));
