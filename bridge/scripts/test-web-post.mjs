// web_post 单测：白名单、内网拦截、真实 POST（打到鱼镇的一个无害路径）
import { hostAllowed, loadAllowHosts, webPost, resetRateLimit } from '../src/web-post.js';

let pass = 0, fail = 0;
const test = async (name, fn) => {
  try { await fn(); console.log('PASS', name); pass++; }
  catch (e) { console.log('FAIL', name, '—', e.message); fail++; }
};
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

const allow = loadAllowHosts('state/web-post-allow.json');
await test('白名单文件能读到鱼镇', () => ok(allow.includes('101.34.224.109:18000'), JSON.stringify(allow)));
await test('白名单外站点拒绝', () => ok(!hostAllowed('https://example.com/x', allow), 'example.com should be denied'));
await test('白名单内站点放行', () => ok(hostAllowed('http://101.34.224.109:18000/api/posts', allow), 'site should pass'));
await test('内网地址即使在白名单也拒绝', async () => {
  resetRateLimit();
  let err = '';
  try { await webPost({ url: 'http://127.0.0.1:18000/x', body: '{}', allowHosts: ['127.0.0.1:18000'], key: 't1' }); }
  catch (e) { err = e.message; }
  ok(/内网|白名单|校验/.test(err), 'expected private-host rejection, got: ' + err);
});
await test('真实 POST 到鱼镇（无害探测路径）', async () => {
  resetRateLimit();
  const r = await webPost({
    url: 'http://101.34.224.109:18000/__dsh_probe_nonexistent',
    body: JSON.stringify({ probe: true }),
    allowHosts: allow,
    key: 't2',
  });
  ok(Number.isFinite(r.status), 'no status');
  console.log('    status=' + r.status + ' body=' + JSON.stringify(r.body.slice(0, 80)));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
