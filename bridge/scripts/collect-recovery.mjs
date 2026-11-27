// 找「她被点名/被引用回复，且语气是纠正/怼」的回合，看她的下一次发言
import fs from 'node:fs';

const dir = 'state/review';
const files = fs.readdirSync(dir).filter((f) => /^2026-11-\d\d\.jsonl$/.test(f)).sort();
const rows = [];
for (const f of files) {
  for (const line of fs.readFileSync(`${dir}/${f}`, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (!String(r.key || '').startsWith('group:')) continue;
      if (!r.text) continue;
      rows.push(r);
    } catch {}
  }
}

const byKey = new Map();
for (const r of rows) {
  if (!byKey.has(r.key)) byKey.set(r.key, []);
  byKey.get(r.key).push(r);
}

const PUSH = /(不是|错了|不对|笨|傻|你在说啥|离谱|别|又|笑死|绷|？|\?|他妈|服了|骗)/;
const NAMED = /(大肥鱼|肥鱼|鱼|@)/;

const out = [];
for (const [key, list] of byKey) {
  list.sort((a, b) => a.t - b.t);
  for (let i = 0; i < list.length; i++) {
    if (!list[i].self) continue;
    const t0 = list[i].t;
    // 这一轮之后 2 分钟内：被点名（引用她 / @她 / 提到鱼）且带纠正语气
    let push = null;
    for (let j = i + 1; j < list.length && list[j].t - t0 <= 120_000; j++) {
      const m = list[j];
      if (m.self) continue;
      if ((m.quoteSelf || NAMED.test(m.text)) && PUSH.test(m.text)) {
        push = m;
        break;
      }
    }
    if (!push) continue;
    // 她在这之后 5 分钟内的下一次发言
    let rec = null;
    for (let j = i + 1; j < list.length && list[j].t - t0 <= 300_000; j++) {
      if (list[j].self && list[j].t > push.t) { rec = list[j]; break; }
    }
    out.push({
      key,
      at: t0,
      hers: list[i].text,
      push: push.text,
      recovery: rec ? rec.text : null,
      gapSec: rec ? Math.round((rec.t - push.t) / 1000) : null,
    });
  }
}

out.sort((a, b) => b.at - a.at);
console.log('候选', out.length, '有后续', out.filter((c) => c.recovery).length);
fs.mkdirSync('datasets/recovery', { recursive: true });
fs.writeFileSync('datasets/recovery/candidates.jsonl', out.map((c) => JSON.stringify(c)).join('\n') + '\n', 'utf8');

for (const c of out.filter((x) => x.recovery).slice(0, 15)) {
  console.log('---');
  console.log('她  :', String(c.hers).slice(0, 60));
  console.log('被怼:', String(c.push).slice(0, 60));
  console.log('圆场:', String(c.recovery).slice(0, 60), `+${c.gapSec}s`);
}
