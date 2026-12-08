// 多候选挑选单测
import { chooseCandidate, clampCandidates } from '../src/reply-choice.js';

let pass = 0, fail = 0;
const test = (name, fn) => {
  try { fn(); console.log('PASS', name); pass++; }
  catch (e) { console.log('FAIL', name, '—', e.message); fail++; }
};
const ok = (c, m) => { if (!c) throw new Error(m); };

test('避开最近常用的开头', () => {
  const r = chooseCandidate(['行，我去看看', '我瞅瞅', '那就这样'], ['行，晚安', '行，懂了'], () => 0);
  ok(r.ok && r.text !== '行，我去看看', 'picked repetitive opening: ' + r.text);
  ok(r.text === '我瞅瞅', r.text);
});
test('全部撞车时选重复最少的', () => {
  const recent = ['行，晚安', '行，好', '行，走了', '那我睡了'];
  const r = chooseCandidate(['行，我去看看', '那我睡了'], recent, () => 0.9);
  ok(r.ok, 'should still pick');
  ok(r.text === '行，我去看看', r.text);
  ok(r.reason === 'least-repetitive', r.reason);
});
test('候选去重', () => {
  const r = chooseCandidate(['我瞅瞅', '我瞅瞅 '], [], () => 0);
  ok(r.ok && r.text === '我瞅瞅', 'dedupe failed');
});
test('单候选直接返回', () => {
  const r = chooseCandidate(['草'], [], Math.random);
  ok(r.ok && r.text === '草' && r.reason === 'only-one', JSON.stringify(r));
});
test('空候选报错', () => {
  const r = chooseCandidate([], [], Math.random);
  ok(!r.ok, 'should fail');
});
test('多于 4 个候选被截断', () => {
  const list = clampCandidates(['a', 'b', 'c', 'd', 'e']);
  ok(list.length === 4, String(list.length));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
