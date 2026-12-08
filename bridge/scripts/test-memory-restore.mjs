// restore/unpin 单测：因衰减隐藏的记忆能捞回来；pin 能取消
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLongMemory } from '../src/long-memory.js';

let pass = 0, fail = 0;
const test = (name, fn) => {
  try { fn(); console.log('PASS', name); pass++; }
  catch (e) { console.log('FAIL', name, '—', e.message); fail++; }
};
const ok = (c, m) => { if (!c) throw new Error(m); };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memrestore-'));
const m = createLongMemory({ root, log: () => {} });

test('衰减隐藏后能 restore', () => {
  const r = m.note({ kind: 'event', text: '一条会被淡忘的小事', tags: ['x'] });
  const rec = m._index.get(r.record.id);
  rec.superseded = true;
  rec.supersededReason = 'decay';
  rec.supersededAt = new Date().toISOString();
  const res = m.restore(rec.id);
  ok(res.ok, JSON.stringify(res));
  ok(!m._index.get(rec.id).superseded, 'still superseded');
  ok(m._index.get(rec.id).priority >= 30, 'priority not raised');
});
test('被替换的不能 restore（要走 unmerge）', () => {
  const a = m.note({ kind: 'fact', text: '老板不吃香菜', tags: ['饮食'] });
  const b = m.note({ kind: 'fact', text: '老板不吃香菜了', tags: ['饮食'] });
  const old = m._index.get(a.record.id);
  ok(old.superseded, 'conflict should supersede old');
  const res = m.restore(a.record.id);
  ok(!res.ok && /unmerge/.test(res.error), JSON.stringify(res));
  ok(m._index.get(b.record.id), 'new record alive');
});
test('pin / unpin', () => {
  const r = m.note({ kind: 'fact', text: '重要约定', tags: ['约定'] });
  m.pin(r.record.id);
  ok(m._index.get(r.record.id).pinned === true, 'not pinned');
  m.unpin(r.record.id);
  ok(m._index.get(r.record.id).pinned === false, 'not unpinned');
});
test('不存在的 id 不崩', () => {
  ok(m.restore('nope').ok === false, 'restore should fail');
  ok(m.unpin('nope').ok === false, 'unpin should fail');
});

console.log(`\n${pass} passed, ${fail} failed`);
fs.rmSync(root, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
