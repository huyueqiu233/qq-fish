// 关系档案：每个人一份小 JSON，记录"我对这个人的判断"和未闭合的线头。
// 只做本地读写，不调模型；由桥接在消息进来时自动更新统计字段。
import fs from 'node:fs';
import path from 'node:path';

const MAX_NAMES = 8;
const MAX_NOTES = 6;
const MAX_LOOPS = 10;
const FLUSH_MS = 5000;

export function createRelations({ root, log = () => {} }) {
  const dir = path.join(root, 'relations');
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  const cache = new Map(); // uid -> record
  const dirty = new Set();
  let timer = null;

  const fileOf = (uid) => path.join(dir, `${String(uid).replace(/[^0-9]/g, '')}.json`);

  function load(uid) {
    const id = String(uid || '').replace(/[^0-9]/g, '');
    if (!id) return null;
    if (cache.has(id)) return cache.get(id);
    let rec = null;
    try { rec = JSON.parse(fs.readFileSync(fileOf(id), 'utf8')); } catch {}
    if (!rec || typeof rec !== 'object') {
      rec = { uid: id, names: [], firstSeen: 0, lastSeen: 0, count: 0, keys: {}, tone: [], avoid: [], stance: [], loops: [] };
    }
    for (const k of ['names', 'tone', 'avoid', 'stance', 'loops']) if (!Array.isArray(rec[k])) rec[k] = [];
    if (!rec.keys || typeof rec.keys !== 'object') rec.keys = {};
    cache.set(id, rec);
    return rec;
  }

  function save(rec) {
    try {
      const tmp = fileOf(rec.uid) + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(rec, null, 1), 'utf8');
      fs.renameSync(tmp, fileOf(rec.uid));
    } catch (error) {
      log(`[relations] 写文件失败：${error?.message ?? error}`);
    }
  }

  function flush() {
    for (const uid of dirty) {
      const rec = cache.get(uid);
      if (rec) save(rec);
    }
    dirty.clear();
  }

  function scheduleFlush() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; flush(); }, FLUSH_MS);
    timer.unref?.();
  }

  function touch(uid, { name = '', key = '' } = {}) {
    const rec = load(uid);
    if (!rec) return null;
    const now = Date.now();
    if (!rec.firstSeen) rec.firstSeen = now;
    rec.lastSeen = now;
    rec.count = (Number(rec.count) || 0) + 1;
    const nm = String(name || '').trim().slice(0, 30);
    if (nm && !rec.names.includes(nm)) {
      rec.names.push(nm);
      if (rec.names.length > MAX_NAMES) rec.names = rec.names.slice(-MAX_NAMES);
    }
    if (key) rec.keys[key] = (Number(rec.keys[key]) || 0) + 1;
    dirty.add(rec.uid);
    scheduleFlush();
    return rec;
  }

  function pushNote(list, text, key = '') {
    const t = String(text || '').trim().slice(0, 80);
    if (!t) return;
    if (list.some((x) => (typeof x === 'string' ? x : x?.text) === t && (typeof x === 'string' || String(x?.key || '') === String(key || '')))) return;
    list.push({ text: t, key: String(key || ''), at: Date.now() });
    if (list.length > MAX_NOTES) list.splice(0, list.length - MAX_NOTES);
  }

  /** 她主动记录：tone/avoid/stance 或 open loop */
  function update(uid, { kind = 'tone', text = '', close = false, key = '' } = {}) {
    const rec = load(uid);
    if (!rec) return { ok: false, error: 'uid 无效' };
    const t = String(text || '').trim().slice(0, 80);
    if (!t) return { ok: false, error: 'text 为空' };
    if (kind === 'tone') pushNote(rec.tone, t, key);
    else if (kind === 'avoid') pushNote(rec.avoid, t, key);
    else if (kind === 'stance') pushNote(rec.stance, t, key);
    else if (kind === 'loop') {
      if (close) rec.loops = rec.loops.filter((l) => !(String(l?.text || '') === t && String(l?.key || '') === String(key || '')));
      else if (!rec.loops.some((l) => l?.text === t && String(l?.key || '') === String(key || ''))) {
        rec.loops.push({ text: t, key: String(key || ''), at: Date.now() });
        if (rec.loops.length > MAX_LOOPS) rec.loops = rec.loops.slice(-MAX_LOOPS);
      }
    } else return { ok: false, error: 'kind 无效' };
    save(rec);
    dirty.delete(rec.uid);
    return { ok: true };
  }

  /** 生成给模型看的一小段（没有档案返回空） */
  function describe(uid, { key = '', daysLimit = 3 } = {}) {
    const rec = load(uid);
    if (!rec || !rec.count) return '';
    const gapDays = rec.lastSeen ? Math.floor((Date.now() - rec.lastSeen) / 86400000) : -1;
    const lines = [];
    const names = rec.names.length ? `（${rec.names.slice(-2).join(' / ')}）` : '';
    const gap = gapDays <= 0 ? '今天出现过' : gapDays === 1 ? '昨天出现过' : `上次出现 ${gapDays} 天前`;
    lines.push(`${gap}${names}，共见过 ${rec.count} 次`);
    // 备注按“记录时的会话”隔离：群 A 记的不会出现在群 B / 私聊；
    // 旧版没有 key 的字符串备注只当私聊内容，避免历史数据串群。
    const pick = (list) => (list || []).filter((x) => {
      if (typeof x === 'string') return String(key || '').startsWith('private:');
      return String(x?.key || '') === String(key || '');
    });
    const notes = (list) => pick(list).map((x) => (typeof x === 'string' ? x : x.text));
    const tone = notes(rec.tone).slice(-2);
    const avoid = notes(rec.avoid).slice(-2);
    const stance = notes(rec.stance).slice(-2);
    if (tone.length) lines.push(`印象：${tone.join('；')}`);
    if (avoid.length) lines.push(`注意：${avoid.join('；')}`);
    if (stance.length) lines.push(`你在这个人面前：${stance.join('；')}`);
    const loops = pick(rec.loops).slice(-3);
    if (loops.length) {
      lines.push(`未闭合：${loops.map((l) => `${l.text}（${Math.floor((Date.now() - Number(l.at || 0)) / 86400000)} 天前）`).join('；')}`);
    }
    const reunion = gapDays >= daysLimit ? `他已经 ${gapDays} 天没来了，可以自然接一句` : '';
    return lines.join('\n') + (reunion ? `\n${reunion}` : '');
  }

  return { touch, update, describe, flush, _cache: cache };
}
