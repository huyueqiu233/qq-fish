// 受控的 POST 能力：只允许白名单站点、只允许 http(s)、禁止内网/本机。
// 独立成模块，方便单测（MCP server 本身不好直接测）。

import fs from 'node:fs';
import path from 'node:path';
import { validateFetchUrl } from './safe-fetch.js';

const MAX_BODY_BYTES = 64 * 1024;
const MAX_RESPONSE_CHARS = 20000;
const TIMEOUT_MS = 15000;
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_REDIRECTS = 3;

const ALLOWED_HEADERS = new Set([
  'content-type', 'accept', 'authorization', 'x-token', 'cookie', 'referer',
]);

const hits = new Map(); // key -> number[]

export function resetRateLimit() { hits.clear(); }

/** 读取白名单：每行一个 host[:port]，支持 # 注释。文件不存在 = 全禁。 */
export function loadAllowHosts(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    let list = [];
    try {
      const parsed = JSON.parse(raw);
      list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.hosts) ? parsed.hosts : [];
    } catch {
      list = raw.split('\n');
    }
    return list.map((s) => String(s).trim()).filter((s) => s && !s.startsWith('#')).map((s) => s.toLowerCase());
  } catch {
    return [];
  }
}

export function hostAllowed(urlString, allowHosts) {
  let u;
  try { u = new URL(urlString); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  const hostPort = u.host.toLowerCase();
  return allowHosts.some((entry) => entry === hostPort || entry === u.hostname.toLowerCase());
}

function privateHost(u) {
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (/^127\./.test(host) || host === '0.0.0.0' || /^10\./.test(host)) return true;
  if (/^192\.168\./.test(host) || /^169\.254\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (host === '::1' || host === '::' || host.startsWith('fe80:') || /^(fc|fd)[0-9a-f]{2}:/.test(host)) return true;
  return false;
}

function checkRate(key) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (arr.length >= RATE_LIMIT) return false;
  arr.push(now);
  hits.set(key, arr);
  return true;
}

/**
 * 发一个 POST。
 * @param {object} opts
 * @param {string} opts.url
 * @param {string} opts.body
 * @param {'json'|'form'} [opts.contentType]
 * @param {Record<string,string>} [opts.headers]
 * @param {string[]} opts.allowHosts
 * @param {string} [opts.key] 会话 key（限流/日志用）
 * @param {(line:string)=>void} [opts.log]
 */
export async function webPost({ url, body, contentType = 'json', headers = {}, allowHosts = [], key = '', log = () => {} }) {
  if (!hostAllowed(url, allowHosts)) {
    throw new Error(`目标不在 POST 白名单内：${url}`);
  }
  // 每一跳都要校验（含重定向）
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let u;
    try { u = new URL(current); } catch { throw new Error('URL 格式无效'); }
    if (!/^https?:$/.test(u.protocol)) throw new Error('只允许 http(s)');
    if (privateHost(u)) throw new Error('禁止访问内网/本机地址');
    if (!hostAllowed(current, allowHosts)) throw new Error('重定向目标不在白名单内');
    if (u.username || u.password) throw new Error('URL 不允许内嵌凭据');
    try { await validateFetchUrl(current); } catch (error) {
      throw new Error(`目标地址校验失败：${error?.message ?? error}`);
    }

    // 固定桶：限流 key 由模型传入，按它分桶等于让模型自己换桶绕过。
    if (!checkRate('web-post')) throw new Error(`POST 频率超限（每分钟 ${RATE_LIMIT} 次）`);

    const outHeaders = {};
    for (const [k, v] of Object.entries(headers || {})) {
      const name = String(k).toLowerCase().trim();
      if (ALLOWED_HEADERS.has(name) && typeof v === 'string') outHeaders[name] = v.slice(0, 2000);
    }
    outHeaders['content-type'] = contentType === 'form'
      ? 'application/x-www-form-urlencoded'
      : 'application/json';

    const bodyText = String(body ?? '');
    if (Buffer.byteLength(bodyText, 'utf8') > MAX_BODY_BYTES) throw new Error('请求体超过 64KB');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await fetch(current, {
        method: 'POST',
        headers: outHeaders,
        body: bodyText,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error(`HTTP ${res.status} 但没有 Location`);
      try { await res.arrayBuffer(); } catch { /* 释放连接 */ }
      current = new URL(loc, current).toString();
      continue;
    }

    const text = (await res.text()).slice(0, MAX_RESPONSE_CHARS);
    const head = {};
    for (const [k, v] of res.headers.entries()) {
      if (['content-type', 'content-length', 'location', 'set-cookie'].includes(k.toLowerCase())) head[k] = String(v).slice(0, 300);
    }
    log(`[web-post] ${key} POST ${u.pathname} -> ${res.status} (${text.length} chars)`);
    return { status: res.status, headers: head, body: text };
  }
  throw new Error('重定向次数过多');
}

/** 供 MCP server 用：从项目根读白名单 */
export function allowHostsFile(projectRoot) {
  return path.join(projectRoot, 'state', 'web-post-allow.json');
}
