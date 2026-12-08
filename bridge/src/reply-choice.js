// 多候选挑选：她一次给出 2~4 个说法，桥接挑一个"最不像复读"的。
// 纯函数，便于单测；不调模型、不读网络。

const MAX_CANDIDATES = 4;
const RECENT_WINDOW = 40;

function normalize(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

/** 取开头两个字作为"口头禅"指纹（去标点、数字、表情） */
function opening(text) {
  const t = normalize(text).replace(/^[\[（(【@#\s]+/, '');
  const m = t.match(/[\u4e00-\u9fa5A-Za-z]{1,2}/);
  return m ? m[0] : t.slice(0, 2);
}

/**
 * @param {string[]} candidates 她的候选（2~4 条）
 * @param {string[]} recentTexts 她最近发的消息（新的在前或后都行）
 * @param {() => number} rng 0~1 随机源（测试可注入）
 * @returns {{ok:boolean, text?:string, index?:number, score?:number, reason?:string, error?:string}}
 */
export function chooseCandidate(candidates, recentTexts = [], rng = Math.random) {
  const list = [...new Set((Array.isArray(candidates) ? candidates : []).filter((c) => typeof c === 'string').map(normalize).filter(Boolean))];
  if (!list.length) return { ok: false, error: '没有可用的候选' };
  if (list.length === 1) return { ok: true, text: list[0], index: 0, score: 0, reason: 'only-one' };

  const recent = (Array.isArray(recentTexts) ? recentTexts : [])
    .map(normalize)
    .filter(Boolean)
    .slice(-RECENT_WINDOW);
  const openCount = new Map();
  const fullSet = new Set();
  for (const t of recent) {
    const o = opening(t);
    if (o) openCount.set(o, (openCount.get(o) || 0) + 1);
    fullSet.add(t);
  }

  const scored = list.map((text, index) => {
    let score = 0;
    if (fullSet.has(text)) score += 10;
    const o = opening(text);
    score += openCount.get(o) || 0;
    return { text, index, score };
  });

  const best = Math.min(...scored.map((s) => s.score));
  const pool = scored.filter((s) => s.score === best);
  const pick = pool[Math.floor(rng() * pool.length) % pool.length];
  return {
    ok: true,
    text: pick.text,
    index: pick.index,
    score: pick.score,
    reason: best === 0 ? 'fresh' : 'least-repetitive',
    total: list.length,
    maxCandidates: MAX_CANDIDATES,
  };
}

export function clampCandidates(value) {
  const list = (Array.isArray(value) ? value : [])
    .filter((v) => typeof v === 'string')
    .map((v) => v.trim().slice(0, 120))
    .filter(Boolean);
  return list.slice(0, MAX_CANDIDATES);
}
