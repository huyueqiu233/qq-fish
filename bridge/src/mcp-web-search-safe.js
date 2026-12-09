// 安全版 Web Search / Fetch MCP server（stdio）。由 DSH 的 MCP 客户端 spawn。
//
// 安全设计：
// - 只暴露只读工具 `web_search` 与 `web_fetch`：查网络用语/梗/黑话、抓取网页正文。
// - 不暴露任何本地文件、命令执行、写操作。
// - 查询词做基础清洗：去 CQ 码、控制字符、超长截断。
// - 搜索：优先走 **DSH 同一路 DeepSeek 联网搜索**（src/web-search.js：同一端点/模型/
//   服务端 web_search 工具，凭据取 config/env/DSH 的 .credentials.yaml），
//   不可用时回退 Bing（RSS 优先）。搜索词不再默认发给 Bing。
// - `web_fetch` 仅允许 http/https：
//   - 禁止 URL 内嵌凭据；
//   - 禁止 localhost / .local / 私有 IP / 环回 / 链路本地 / CGNAT 等内网地址；
//   - 域名会先做 DNS 解析并检查全部解析结果，避免解析到内网；
//   - 手动跟随重定向，每一跳都重新校验；
//   - 响应体按字节流限量读取，避免超大响应拖垮进程。
// - 搜索结果/抓取结果仅作为“候选解释”，最终是否入库仍由控制台人工确认。
import fs from 'node:fs';
import path from 'node:path';
import { safeFetch } from './safe-fetch.js';
import { webPost, loadAllowHosts, allowHostsFile } from './web-post.js';
import { sliceWindow } from './text-window.js';
import { webSearch } from './web-search.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

/**
 * 项目根目录（用于读 config.json 的 webSearch 段）。
 *
 * 不能用 `import.meta.url`：离线测试会把本文件塞进 vm 上下文执行（那里没有 import.meta，
 * 直接是语法错误）。DSH 以 `node <本文件绝对路径>` 启动 MCP，所以 argv[1] 就是本文件；
 * 取它的上一级 `src/` 的父目录即可。取不到时退回 cwd（测试环境正好从仓库根运行）。
 */
function projectRoot() {
  try {
    const entry = String(process.argv[1] ?? '');
    if (entry) {
      const dir = path.dirname(path.resolve(entry));
      if (path.basename(dir) === 'src') return path.dirname(dir);
    }
  } catch {}
  return process.cwd();
}

function sanitizeQuery(query) {
  return String(query ?? '')
    // 去掉 CQ 码（[CQ:xxx]）
    .replace(/\[CQ:[^\]]*\]/gi, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

const server = new McpServer({ name: 'web-search-safe', version: '0.2.1-r1' });

server.tool(
  'web_search',
  '只读联网搜索：优先使用与 DSH 相同的 DeepSeek 联网搜索（结果更准、不把群里的词发给搜索引擎广告网络），不可用时自动回退 Bing。返回标题/URL/摘要，不执行任何本地操作。适合查网络用语、梗、事实性问题和热点。',
  { query: z.string().describe('要搜索确认的网络用语/黑话/梗/事实性问题') },
  async ({ query }) => {
    const clean = sanitizeQuery(query);
    if (!clean) {
      return { content: [{ type: 'text', text: '查询词为空，已拒绝。' }], isError: true };
    }
    try {
      const result = await webSearch(clean, { root: projectRoot() });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    } catch (error) {
      return {
        content: [{ type: 'text', text: `搜索失败：${error?.message ?? error}` }],
        isError: true,
      };
    }
  }
);

// 抓取结果短缓存：翻页时不重复下载同一页
const fetchCache = new Map(); // url -> { body, statusCode, truncated, at }
const FETCH_CACHE_TTL = 10 * 60 * 1000;
const FETCH_CACHE_MAX = 20;

server.tool(
  'web_fetch',
  '只读抓取 HTTP(S) 网页正文。每次最多返回 6000 字符（避免一次塞满上下文）；还有更多内容时返回 nextOffset，传 offset 继续读下一页。禁止访问内网/本机地址。',
  {
    url: z.string().describe('要抓取的 http(s) URL'),
    offset: z.number().optional().describe('从第几个字符开始（默认 0；用上一次返回的 nextOffset 继续）')
  },
  async ({ url, offset }) => {
    try {
      const key = String(url);
      let cached = fetchCache.get(key);
      if (!cached || Date.now() - cached.at > FETCH_CACHE_TTL) {
        const result = await safeFetch(url);
        cached = { body: result.body || '', statusCode: result.statusCode, truncated: result.truncated, at: Date.now() };
        fetchCache.set(key, cached);
        if (fetchCache.size > FETCH_CACHE_MAX) {
          const oldest = [...fetchCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
          if (oldest) fetchCache.delete(oldest[0]);
        }
      }
      const win = sliceWindow(cached.body, offset, 6000);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            url, statusCode: cached.statusCode, truncatedBySource: !!cached.truncated,
            total: win.total, offset: win.offset, nextOffset: win.nextOffset,
            done: win.done, text: win.text,
            note: win.done ? '已到结尾' : '还有更多内容：用 offset=' + win.nextOffset + ' 继续读',
          }, null, 2),
        }],
      };
    } catch (error) {
      return {
        content: [{ type: 'text', text: `抓取失败：${error?.message ?? error}` }],
        isError: true,
      };
    }
  }
);

server.tool(
  'web_post',
  '向白名单站点发一个 POST 请求（只允许管理员配置的站点，例如鱼镇）。用于登录、发帖、玩游戏等写操作；'
    + '不能访问其他网站，不能访问内网/本机。返回 HTTP 状态码、少量响应头和响应正文（最多 20000 字符）。',
  {
    url: z.string().describe('完整 http(s) URL，必须属于白名单站点'),
    body: z.string().describe('请求体；json 模式传 JSON 字符串，form 模式传 a=1&b=2'),
    contentType: z.enum(['json', 'form']).optional().describe('默认 json'),
    headers: z.record(z.string()).optional().describe('可选请求头，只支持 content-type/accept/authorization/x-token/cookie/referer'),
    key: z.string().optional().describe('当前会话 key，用于限流和日志')
  },
  async ({ url, body, contentType, headers, key }) => {
    try {
      const allowHosts = loadAllowHosts(allowHostsFile(projectRoot()));
      if (!allowHosts.length) {
        return { content: [{ type: 'text', text: 'POST 白名单为空：请管理员在 state/web-post-allow.json 里配置允许的站点' }], isError: true };
      }
      const result = await webPost({
        url,
        body,
        contentType: contentType || 'json',
        headers: headers || {},
        allowHosts,
        key: String(key || ''),
        log: (line) => { try { fs.appendFileSync(path.join(projectRoot(), 'state', 'web-post.log'), line + '\n'); } catch {} },
      });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `POST 失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

await server.connect(new StdioServerTransport());
