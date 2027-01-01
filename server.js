'use strict';
/*
 * 流光 · 本地服务
 * - 托管 public/ 里的网页应用
 * - /api/catalog        片库（内置 + 我的片源 + 订阅源条目）
 * - /api/sources        添加 / 删除我的片源（单条视频直链）
 * - /api/subscriptions  添加 / 删除订阅源（m3u 频道列表或影视订阅接口）
 * - /api/recommend      AI 找片（配了模型用模型，没配用本地规则）
 *
 * 可选环境变量（OpenAI 兼容接口）：
 *   LLM_BASE_URL  例如 https://api.example.com/v1
 *   LLM_API_KEY
 *   LLM_MODEL
 * 也可以写在 data/llm.json：{"base":"...","key":"...","model":"..."}（环境变量优先）
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const SOURCES_FILE = path.join(DATA_DIR, 'sources.json');
const SUBS_FILE = path.join(DATA_DIR, 'subs.json');
const SUBS_DIR = path.join(DATA_DIR, 'subs');
const MAX_SUB_ITEMS = 200;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}
function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2));
}
const catalog = readJson(path.join(DATA_DIR, 'catalog.json'), []);

function loadSources() {
  const a = readJson(SOURCES_FILE, []);
  return Array.isArray(a) ? a : [];
}
function saveSources(list) { writeJson(SOURCES_FILE, list); }

/* ---------------- 片库 ---------------- */
function customToItem(s) {
  let host = '';
  try { host = new URL(s.url).hostname.replace(/^www\./, ''); } catch (_) {}
  return {
    id: s.id,
    title: s.title,
    type: 'movie',
    year: s.year || new Date().getFullYear(),
    region: '我的片源',
    genres: ['自建'],
    tags: ['我的片源', '自建'],
    desc: s.desc || ('我添加的片源 · ' + host),
    dur: s.dur || 0,
    poster: '',
    stream: s.url,
    source: host || '我的片源',
    license: '',
    custom: true,
    heat: 0,
    rec: false
  };
}

/* ---------------- 订阅源 ---------------- */
function loadSubs() {
  const a = readJson(SUBS_FILE, []);
  return Array.isArray(a) ? a : [];
}
function saveSubs(list) { writeJson(SUBS_FILE, list); }
function subItemsPath(id) { return path.join(SUBS_DIR, id + '.json'); }
function loadSubItems(id) {
  const d = readJson(subItemsPath(id), { items: [] });
  return Array.isArray(d.items) ? d.items : [];
}
function saveSubItems(id, items) { writeJson(subItemsPath(id), { items }); }
function deleteSubItems(id) { try { fs.unlinkSync(subItemsPath(id)); } catch (_) {} }

function allItems() {
  let items = catalog.concat(loadSources().map(customToItem));
  for (const sub of loadSubs()) items = items.concat(loadSubItems(sub.id));
  return items;
}
function allGenres() {
  const set = new Set();
  for (const it of allItems()){
    if (it.type === 'live') continue;
    (it.genres || []).forEach(g => set.add(g));
  }
  return Array.from(set);
}

/* ---------------- AI ---------------- */
const llmFile = readJson(path.join(DATA_DIR, 'llm.json'), {});
const AI = {
  base: (process.env.LLM_BASE_URL || llmFile.base || '').replace(/\/+$/, ''),
  key: process.env.LLM_API_KEY || llmFile.key || '',
  model: process.env.LLM_MODEL || llmFile.model || ''
};
const aiEnabled = () => !!(AI.base && AI.key && AI.model);

const GENRE_SYN = {
  '科幻': ['科幻', '未来', '太空', '宇宙', '机器人', '机械', '赛博', '机甲', '火星', '飞船', '外星', '科技'],
  '奇幻': ['奇幻', '魔法', '龙', '精灵', '命运', '荒岛'],
  '动画': ['动画', '动漫', '卡通', '手绘'],
  '喜剧': ['喜剧', '搞笑', '幽默', '轻松', '下饭', '开心'],
  '动作': ['动作', '特工', '打斗', '战斗', '机甲'],
  '剧情': ['剧情', '人生', '回忆', '走心', '感人'],
  '悬疑': ['悬疑', '阴谋', '谜', '烧脑', '推理', '政治'],
  '自建': ['我的片源', '我加的', '自建', '自建片']
};

async function aiRecommend(q, items) {
  const slim = items.map(it => ({
    id: it.id, title: it.title, type: it.type, year: it.year,
    genres: it.genres, tags: it.tags, desc: it.desc,
    duration: it.type === 'series' ? `剧集 ${it.eps.length} 集`
      : it.type === 'live' ? '直播' : `${Math.round((it.dur || 0) / 60)} 分钟`
  }));
  const sys = '你是「流光」视频应用的找片助手。只能从下面的片库中推荐，不能编造片库外的影片。' +
    '用简洁自然的中文回答，并只输出 JSON：{"text":"给用户的简短回复","ids":["推荐影片id"],"criteria":["条件标签"]}。' +
    'ids 里的 id 必须来自片库，按推荐顺序排列，最多 5 个。\n片库：' + JSON.stringify(slim);
  const res = await fetch(AI.base + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + AI.key },
    body: JSON.stringify({
      model: AI.model,
      temperature: 0.4,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: sys }, { role: 'user', content: q }]
    }),
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error('AI HTTP ' + res.status);
  const data = await res.json();
  const raw = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!raw) throw new Error('AI 没有返回内容');
  let parsed;
  try { parsed = JSON.parse(raw); } catch (_) {
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('AI 返回的不是 JSON');
    parsed = JSON.parse(m[0]);
  }
  const ids = (Array.isArray(parsed.ids) ? parsed.ids : [])
    .map(String).filter(id => items.some(it => it.id === id)).slice(0, 5);
  if (!ids.length) throw new Error('AI 没有给出片库里的影片');
  const criteria = (Array.isArray(parsed.criteria) ? parsed.criteria : [])
    .map(c => String(c).slice(0, 12)).slice(0, 4);
  return {
    q, time: Date.now(), engine: 'ai',
    text: String(parsed.text || '帮你挑了几部：').slice(0, 300),
    criteria, ids, fallback: false
  };
}

function localRecommend(q, items) {
  const s = String(q || '').trim();
  const asked = { type: null, genres: [], words: [] };
  if (/剧|连续|电视|番/.test(s)) asked.type = 'series';
  else if (/电影|影片|短片|片/.test(s)) asked.type = 'movie';

  for (const g of allGenres()) {
    const syns = GENRE_SYN[g] || [g];
    if (syns.some(w => s.includes(w))) asked.genres.push(g);
  }
  const hot = /热|最火|排行|高分|口碑|经典|必看|推荐/.test(s);
  const shortNeed = /短|几分钟|一会儿|下饭/.test(s);
  const longNeed = /长片|大制作|史诗|长篇/.test(s);
  const mine = /我的片源|我加的|自建/.test(s);

  let pool = items.filter(it => {
    if (asked.type && it.type !== asked.type) return false;
    if (mine && !it.custom) return false;
    return true;
  });
  if (!pool.length) pool = items.slice();

  const scored = pool.map(it => {
    let score = 0;
    const hay = [it.title, it.desc, ...(it.tags || []), ...(it.genres || [])].join(' ').toLowerCase();
    for (const g of asked.genres) {
      if ((it.genres || []).includes(g)) score += 5;
    }
    for (const t of it.tags || []) {
      if (t.length >= 2 && s.includes(t)) score += 3;
    }
    const words = (s.toLowerCase().match(/[a-z]{3,}/g) || []);
    for (const w of words) if (hay.includes(w)) score += 4;
    const synHits = [];
    for (const g of asked.genres) (GENRE_SYN[g] || []).forEach(w => synHits.push(w));
    for (const w of synHits) if (s.includes(w) && hay.includes(w)) score += 1;
    if (shortNeed && it.type === 'movie' && it.dur > 0 && it.dur <= 720) score += 2;
    if (longNeed && it.type === 'movie' && it.dur >= 780) score += 2;
    if (mine && it.custom) score += 8;
    return { it, score };
  });

  const titleHit = items.find(it => s.toLowerCase().includes(it.title.toLowerCase()) || (it.title.length > 1 && s.includes(it.title)));
  if (titleHit) {
    return {
      q, time: Date.now(), engine: 'local',
      text: `片库里找到了《${titleHit.title}》，现在就可以播：`,
      criteria: [titleHit.type === 'series' ? '剧集' : titleHit.type === 'live' ? '直播' : '电影', ...(titleHit.genres || []).slice(0, 1)],
      ids: [titleHit.id], fallback: false
    };
  }

  let hits = scored.filter(x => x.score > 0)
    .sort((a, b) => (b.score - a.score) || ((b.it.heat || 0) - (a.it.heat || 0)));
  let fallback = false;
  if (!hits.length) {
    fallback = true;
    hits = pool.slice().sort((a, b) => ((b.it.heat || 0) - (a.it.heat || 0)));
  } else if (hot) {
    hits = hits.sort((a, b) => (b.it.heat || 0) - (a.it.heat || 0) || b.score - a.score);
  }

  const picks = hits.slice(0, /几部|一些|更多|多部/.test(s) ? 5 : 3).map(x => x.it);
  const criteria = [];
  if (asked.type) criteria.push(asked.type === 'series' ? '剧集' : '电影');
  asked.genres.forEach(g => criteria.push(g));
  if (shortNeed) criteria.push('短片');
  if (hot) criteria.push('片库热门');
  if (mine) criteria.push('我的片源');
  const parts = criteria.length ? criteria.join(' · ') : '片库';
  const text = fallback
    ? `片库里没有完全对上的，先按「${parts}」挑了几部给你：`
    : `按「${parts}」在片库里找到 ${hits.length} 部，最合适的 ${picks.length} 部在这${hot ? '（按热度排）' : ''}：`;
  return {
    q, time: Date.now(), engine: 'local',
    text, criteria: criteria.slice(0, 4), ids: picks.map(it => it.id), fallback
  };
}

/* ---------------- 片源探测 ---------------- */
function isValidUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'http:' || x.protocol === 'https:';
  } catch (_) { return false; }
}
function looksLikeVideo(url) {
  return /\.(mp4|m4v|webm|mov|m3u8)(\?|$)/i.test(url || '');
}
async function probeStream(url, timeoutMs) {
  try {
    const r = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { Range: 'bytes=0-2047', 'User-Agent': 'Mozilla/5.0 Liuguang/1.0' },
      signal: AbortSignal.timeout(timeoutMs || 15000)
    });
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    try { if (r.body) await r.body.cancel(); } catch (_) {}
    const okStatus = r.ok || r.status === 206;
    if (!okStatus) return { ok: false, reason: '地址打不开（HTTP ' + r.status + '）' };
    const okType = ct.startsWith('video/') || ct.includes('mpegurl') || ct.includes('octet-stream') || looksLikeVideo(url);
    if (!okType) return { ok: false, reason: '这不是视频直链（类型 ' + (ct || '未知') + '）' };
    return { ok: true };
  } catch (e) {
    if (looksLikeVideo(url)) return { ok: true, warn: '没探测到响应，但地址像视频，已添加' };
    return { ok: false, reason: '连不上这个地址' };
  }
}
async function probeSample(items) {
  const sample = items.filter(it => it.stream).slice(0, 3);
  if (!sample.length) return { checked: 0, ok: 0 };
  const results = await Promise.all(sample.map(it => probeStream(it.stream, 8000).catch(() => ({ ok: false }))));
  return { checked: sample.length, ok: results.filter(r => r.ok).length };
}

/* ---------------- 订阅解析 ---------------- */
function stripHtml(s) {
  return String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}
function parseM3U(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      // 标题在引号外的第一个逗号后面
      let cut = -1, inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQ = !inQ;
        else if (ch === ',' && !inQ){ cut = i; break; }
      }
      const title = cut >= 0 ? line.slice(cut + 1).trim() : '';
      const logo = (line.match(/tvg-logo="([^"]*)"/) || [])[1] || '';
      const group = (line.match(/group-title="([^"]*)"/) || [])[1] || '';
      cur = { title: title || '未命名频道', logo, group };
    } else if (line.startsWith('#')) {
      continue;
    } else if (cur) {
      out.push(Object.assign(cur, { url: line }));
      cur = null;
    }
  }
  return out;
}
function parseCmsJson(obj, origin) {
  let list = null;
  if (Array.isArray(obj)) list = obj;
  else if (Array.isArray(obj.list)) list = obj.list;
  else if (Array.isArray(obj.data)) list = obj.data;
  else if (obj.data && Array.isArray(obj.data.list)) list = obj.data.list;
  if (!list) return null;
  const items = [];
  for (const v of list) {
    const title = String(v.vod_name || v.name || v.title || '').trim();
    if (!title) continue;
    const rawPlay = String(v.vod_play_url || v.play_url || '');
    const first = rawPlay.split('$$$')[0] || '';
    let entries = first.split('#').map(s => s.trim()).filter(Boolean).map(s => {
      const i = s.indexOf('$');
      return i >= 0 ? { name: s.slice(0, i) || '正片', url: s.slice(i + 1) } : { name: '正片', url: s };
    });
    entries.forEach(e => {
      if (e.url.startsWith('//')) e.url = 'https:' + e.url;
      else if (e.url.startsWith('/')) e.url = origin + e.url;
    });
    entries = entries.filter(e => /^https?:\/\//.test(e.url));
    if (!entries.length && /^https?:\/\//.test(String(v.vod_url || ''))) entries = [{ name: '播放', url: v.vod_url }];
    if (!entries.length) continue;
    const genres = String(v.vod_class || v.type_name || v.vod_type || '').split(/[,\/、]/).map(s => s.trim()).filter(Boolean).slice(0, 3);
    if (!genres.length) genres.push('影视');
    const desc = stripHtml(v.vod_blurb || v.vod_content || v.vod_remarks || '').slice(0, 160);
    const year = parseInt(v.vod_year || v.year, 10) || new Date().getFullYear();
    let poster = String(v.vod_pic || v.pic || '').trim();
    if (poster.startsWith('//')) poster = 'https:' + poster;
    else if (poster.startsWith('/')) poster = origin + poster;
    const isSeries = entries.length > 1;
    const item = {
      title, type: isSeries ? 'series' : 'movie',
      year, region: '订阅', genres, tags: ['订阅', ...genres],
      desc, dur: 0, poster, stream: entries[0].url,
      source: '', license: '', custom: false, heat: 0, rec: false
    };
    if (isSeries) item.eps = entries.map((e, i) => ({ n: i + 1, title: e.name, dur: 0, stream: e.url }));
    items.push(item);
  }
  return items;
}

async function fetchText(url) {
  const r = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'Mozilla/5.0 Liuguang/1.0', 'Accept': '*/*' },
    signal: AbortSignal.timeout(20000)
  });
  if (!r.ok) throw new Error('订阅地址打不开（HTTP ' + r.status + '）');
  const text = await r.text();
  if (text.length > 6 * 1024 * 1024) throw new Error('订阅内容太大');
  return text;
}

async function importSubscription(url, name) {
  const text = (await fetchText(url)).replace(/^\uFEFF/, '');
  const trimmed = text.trim();
  const origin = new URL(url).origin;
  let kind = '', items = [];

  if (/^#EXTM3U/i.test(trimmed) || /^#EXTINF/i.test(trimmed)) {
    kind = 'm3u';
    const entries = parseM3U(trimmed);
    if (!entries.length) throw new Error('列表是空的，或格式不对');
    items = entries.slice(0, MAX_SUB_ITEMS).map((e, i) => ({
      title: e.title,
      type: 'live',
      year: new Date().getFullYear(),
      region: '订阅',
      genres: [e.group || '直播'],
      tags: ['直播', e.group || '直播'],
      desc: '来自订阅源的直播频道' + (e.group ? ' · ' + e.group : ''),
      dur: 0,
      poster: /^https?:\/\//.test(e.logo) ? e.logo : '',
      stream: e.url,
      source: '',
      license: '',
      custom: false,
      heat: 0,
      rec: false,
      _i: i
    }));
  } else {
    let obj;
    try { obj = JSON.parse(trimmed); } catch (_) { throw new Error('不认识的订阅格式：需要 m3u 列表或 JSON 订阅'); }
    kind = 'json';
    items = parseCmsJson(obj, origin) || [];
    if (!items.length) throw new Error('订阅接口里没有找到可播放的条目');
    items = items.slice(0, MAX_SUB_ITEMS);
  }
  return { kind, items };
}

/* ---------------- HTTP ---------------- */
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('请求太大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch (_) { reject(new Error('数据格式不对')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.resolve(PUBLIC_DIR, '.' + rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== PUBLIC_DIR) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      if (!path.extname(rel)) return serveFile(req, res, path.join(PUBLIC_DIR, 'index.html'));
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return;
    }
    serveFile(req, res, file);
  });
}
function serveFile(req, res, file) {
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const headers = { 'Content-Type': type };
  if (ext === '.html' || ext === '.js' || ext === '.webmanifest') headers['Cache-Control'] = 'no-cache';
  else headers['Cache-Control'] = 'public, max-age=3600';
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  try {
    if (p === '/api/status') {
      return sendJson(res, 200, { ok: true, ai: aiEnabled(), model: aiEnabled() ? AI.model : null, items: allItems().length, subs: loadSubs().length });
    }

    if (p === '/api/catalog' && req.method === 'GET') {
      return sendJson(res, 200, {
        items: allItems(),
        genres: allGenres(),
        ai: aiEnabled(),
        model: aiEnabled() ? AI.model : null,
        subs: loadSubs().map(s => ({ id: s.id, name: s.name, kind: s.kind, count: s.count, url: s.url }))
      });
    }

    /* ---- 我的片源（单条直链） ---- */
    if (p === '/api/sources' && req.method === 'POST') {
      const body = await readBody(req, 16 * 1024);
      const link = String(body.url || '').trim();
      if (!isValidUrl(link)) return sendJson(res, 400, { error: '请填写 http 或 https 开头的视频地址' });
      let title = String(body.title || '').trim().slice(0, 60);
      if (!title) {
        try {
          const u = new URL(link);
          const last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
          title = last.replace(/\.[a-z0-9]+$/i, '') || u.hostname.replace(/^www\./, '');
        } catch (_) { title = '我的片源'; }
      }
      const list = loadSources();
      if (list.some(s => s.url === link)) return sendJson(res, 409, { error: '这个地址已经添加过了' });
      const probe = await probeStream(link);
      if (!probe.ok) return sendJson(res, 422, { error: probe.reason || '这个地址用不了' });
      const src = {
        id: 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        title, url: link, addedAt: Date.now()
      };
      list.push(src);
      saveSources(list);
      return sendJson(res, 200, { item: customToItem(src), warn: probe.warn || null });
    }
    if (p.startsWith('/api/sources/') && req.method === 'DELETE') {
      const id = decodeURIComponent(p.slice('/api/sources/'.length));
      const list = loadSources();
      const next = list.filter(s => s.id !== id);
      if (next.length === list.length) return sendJson(res, 404, { error: '没找到这个片源' });
      saveSources(next);
      return sendJson(res, 200, { ok: true });
    }

    /* ---- 订阅源 ---- */
    if (p === '/api/subscriptions' && req.method === 'GET') {
      return sendJson(res, 200, { subs: loadSubs().map(s => ({ id: s.id, name: s.name, kind: s.kind, count: s.count, url: s.url, addedAt: s.addedAt })) });
    }
    if (p === '/api/subscriptions' && req.method === 'POST') {
      const body = await readBody(req, 16 * 1024);
      const link = String(body.url || '').trim();
      if (!isValidUrl(link)) return sendJson(res, 400, { error: '请填写 http 或 https 开头的订阅地址' });
      const subs = loadSubs();
      if (subs.some(s => s.url === link)) return sendJson(res, 409, { error: '这个订阅地址已经添加过了' });
      let name = String(body.name || '').trim().slice(0, 40);
      if (!name) {
        try { name = new URL(link).hostname.replace(/^www\./, ''); } catch (_) { name = '订阅源'; }
      }
      let parsed;
      try {
        parsed = await importSubscription(link);
      } catch (e) {
        return sendJson(res, 422, { error: e.message || '订阅源读取失败' });
      }
      const id = 'sub' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4);
      const items = parsed.items.map((it, idx) => {
        const out = Object.assign({}, it, { id: id + '-' + (it._i != null ? it._i : idx), sub: id, source: name });
        delete out._i;
        return out;
      });
      saveSubItems(id, items);
      const sub = { id, name, url: link, kind: parsed.kind, count: items.length, addedAt: Date.now() };
      subs.push(sub);
      saveSubs(subs);
      const probe = await probeSample(items);
      return sendJson(res, 200, { sub, probe, limited: parsed.kind === 'm3u' && items.length >= MAX_SUB_ITEMS ? MAX_SUB_ITEMS : null });
    }
    if (p.startsWith('/api/subscriptions/') && req.method === 'DELETE') {
      const id = decodeURIComponent(p.slice('/api/subscriptions/'.length));
      const subs = loadSubs();
      const next = subs.filter(s => s.id !== id);
      if (next.length === subs.length) return sendJson(res, 404, { error: '没找到这个订阅源' });
      saveSubs(next);
      deleteSubItems(id);
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/api/recommend' && req.method === 'POST') {
      const body = await readBody(req, 8 * 1024);
      const q = String(body.query || '').trim().slice(0, 200);
      if (!q) return sendJson(res, 400, { error: '说点什么再试' });
      const items = allItems().filter(it => it.type !== 'live');
      let turn = null;
      if (aiEnabled()) {
        try { turn = await aiRecommend(q, items); }
        catch (e) { console.warn('[AI] 调用失败，改用本地规则：', e.message); }
      }
      if (!turn) turn = localRecommend(q, items);
      return sendJson(res, 200, { turn });
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      if (p.startsWith('/api/')) return sendJson(res, 404, { error: '接口不存在' });
      return serveStatic(req, res, p);
    }

    res.writeHead(405); res.end('Method not allowed');
  } catch (e) {
    console.error(e);
    sendJson(res, 500, { error: e.message || '服务器出错' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`流光 running at http://0.0.0.0:${PORT}  (AI: ${aiEnabled() ? AI.model : '未配置，使用本地规则'}, 片库 ${allItems().length} 部, 订阅源 ${loadSubs().length} 个)`);
});
