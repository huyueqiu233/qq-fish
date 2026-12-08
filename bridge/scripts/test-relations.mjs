// 关系档案单测：统计、印象、线头、重逢
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRelations } from '../src/relations.js';

let pass = 0, fail = 0;
const test = (name, fn) => {
  try { fn(); console.log('PASS', name); pass++; }
  catch (e) { console.log('FAIL', name, '—', e.message); fail++; }
};
const ok = (c, m) => { if (!c) throw new Error(m); };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-'));
const r = createRelations({ root, log: () => {} });
const uid = '123456789';

test('第一条消息建立档案', () => {
  r.touch(uid, { name: '湖月秋', key: 'group:1' });
  const d = r.describe(uid);
  ok(d.includes('见过 1 次'), d);
});
test('别名去重、次数累加', () => {
  r.touch(uid, { name: '湖月秋（养鱼中）', key: 'group:1' });
  r.touch(uid, { name: '湖月秋', key: 'group:1' });
  const d = r.describe(uid);
  ok(d.includes('见过 3 次'), d);
  ok(d.includes('湖月秋'), d);
});
test('记录印象/禁忌/立场', () => {
  r.update(uid, { kind: 'tone', text: '爱开玩笑，别太正经' });
  r.update(uid, { kind: 'avoid', text: '别提前任' });
  r.update(uid, { kind: 'stance', text: '改我人设时有点别扭' });
  const d = r.describe(uid);
  ok(d.includes('爱开玩笑') && d.includes('别提前任') && d.includes('别扭'), d);
});
test('线头：记录和了结', () => {
  r.update(uid, { kind: 'loop', text: '面试结果' });
  ok(r.describe(uid).includes('未闭合') && r.describe(uid).includes('面试结果'), 'loop missing');
  r.update(uid, { kind: 'loop', text: '面试结果', close: true });
  ok(!r.describe(uid).includes('面试结果'), 'loop not closed');
});
test('重逢提示（5 天没来）', () => {
  const rec = r._cache.get(uid);
  rec.lastSeen = Date.now() - 5 * 86400000;
  const d = r.describe(uid);
  ok(d.includes('5 天没来') || d.includes('5 天没'), d);
});
test('持久化到文件', () => {
  r.flush();
  const f = path.join(root, 'relations', uid + '.json');
  ok(fs.existsSync(f), 'file missing');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  ok(j.count >= 3 && j.tone.length >= 1, JSON.stringify(j).slice(0, 120));
});
test('不存在的 uid 不崩', () => {
  ok(r.describe('') === '', 'empty uid should be empty');
  ok(r.describe('123') === '', 'unknown uid should be empty');
});

test('备注按会话隔离', () => {
  const u2 = '987654321';
  r.touch(u2, { name: '某人', key: 'group:1' });
  r.update(u2, { kind: 'tone', text: '群1印象', key: 'group:1' });
  r.update(u2, { kind: 'tone', text: '私聊印象', key: 'private:2' });
  ok(r.describe(u2, { key: 'group:1' }).includes('群1印象'), 'group note missing');
  ok(!r.describe(u2, { key: 'group:1' }).includes('私聊印象'), 'private note leaked to group');
  ok(!r.describe(u2, { key: 'group:2' }).includes('群1印象'), 'note leaked across groups');
  ok(r.describe(u2, { key: 'private:2' }).includes('私聊印象'), 'private note missing');
});

console.log(`\n${pass} passed, ${fail} failed`);
fs.rmSync(root, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
