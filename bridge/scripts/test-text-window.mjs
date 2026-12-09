// 分页窗口单测
import { sliceWindow, DEFAULT_WINDOW } from '../src/text-window.js';

let pass = 0, fail = 0;
const test = (name, fn) => {
  try { fn(); console.log('PASS', name); pass++; }
  catch (e) { console.log('FAIL', name, '—', e.message); fail++; }
};
const ok = (c, m) => { if (!c) throw new Error(m); };

test('默认窗口 6000', () => {
  const w = sliceWindow('x'.repeat(10000));
  ok(w.text.length === DEFAULT_WINDOW, String(w.text.length));
  ok(w.nextOffset === 6000, String(w.nextOffset));
});
test('第二页到结尾', () => {
  const w1 = sliceWindow('x'.repeat(10000));
  const w2 = sliceWindow('x'.repeat(10000), w1.nextOffset);
  ok(w2.done && w2.text.length === 4000 && w2.nextOffset === null, JSON.stringify(w2).slice(0, 80));
});
test('offset 越界安全', () => {
  const w = sliceWindow('abc', 999);
  ok(w.offset === 3 && w.text === '' && w.done, JSON.stringify(w));
});
test('负数/空值安全', () => {
  ok(sliceWindow(null).total === 0, 'null');
  ok(sliceWindow('abc', -5).offset === 0, 'negative');
  ok(sliceWindow('abc', 0, 1).text.length >= 1, 'tiny limit clamped');
});
test('limit 上限 20000', () => {
  const w = sliceWindow('x'.repeat(30000), 0, 999999);
  ok(w.text.length === 20000, String(w.text.length));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
