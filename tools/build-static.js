'use strict';
/*
 * 生成静态版（GitHub Pages 与 APK 内置网页都用它）
 * 用法：node tools/build-static.js <输出目录>
 * 输出：index.html、catalog.json、hls.min.js、posters/、icon.png、manifest.webmanifest
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'dist', 'static'));
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return fb; } };
const copyFile = (from, to) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
};

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

/* ---- 片库：内置 + 订阅源（我的片源是本机数据，不进静态版） ---- */
let items = readJson(path.join(DATA, 'catalog.json'), []);
if (!Array.isArray(items)) items = Array.isArray(items.items) ? items.items : [];
items = items.slice();

const subs = readJson(path.join(DATA, 'subs.json'), []);
const subList = [];
for (const sub of (Array.isArray(subs) ? subs : [])){
  const d = readJson(path.join(DATA, 'subs', sub.id + '.json'), { items: [] });
  const list = Array.isArray(d.items) ? d.items : [];
  items = items.concat(list);
  subList.push({ id: sub.id, name: sub.name, kind: sub.kind, count: sub.count || list.length, url: sub.url });
}
/* 海报改成相对路径，Pages 子目录和 APK 都能用 */
items = items.map(it => {
  if (it.poster && String(it.poster).startsWith('/')) it = Object.assign({}, it, { poster: String(it.poster).slice(1) });
  return it;
});

const genres = [];
const seen = new Set();
for (const it of items){
  if (it.type === 'live') continue;
  for (const g of it.genres || []) if (!seen.has(g)){ seen.add(g); genres.push(g); }
}

const catalog = { items, genres, ai: false, model: null, subs: subList };
fs.writeFileSync(path.join(OUT, 'catalog.json'), JSON.stringify(catalog));

/* ---- 页面：把绝对路径改成相对路径，注入静态版逻辑 ---- */
let html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
html = html
  .replace('href="/manifest.webmanifest"', 'href="manifest.webmanifest"')
  .replace('href="/icon.png"', 'href="icon.png"')
  .replace('src="/vendor/hls.min.js"', 'src="hls.min.js"')
  .replace("fetch('/api/catalog'", "fetch('catalog.json'")
  .replace("if ('serviceWorker' in navigator){", "if (false && 'serviceWorker' in navigator){");
const marker = '  /* ---------------- 启动 ---------------- */';
if (!html.includes(marker)) throw new Error('index.html 里找不到启动标记');
const shim = fs.readFileSync(path.join(__dirname, 'static-shim.js'), 'utf8').trimEnd();
html = html.replace(marker, shim + '\n\n' + marker);
fs.writeFileSync(path.join(OUT, 'index.html'), html);

/* ---- 其余静态资源 ---- */
copyFile(path.join(PUBLIC, 'vendor', 'hls.min.js'), path.join(OUT, 'hls.min.js'));
copyFile(path.join(PUBLIC, 'icon.png'), path.join(OUT, 'icon.png'));
copyFile(path.join(PUBLIC, 'manifest.webmanifest'), path.join(OUT, 'manifest.webmanifest'));
for (const name of fs.readdirSync(path.join(PUBLIC, 'posters'))){
  copyFile(path.join(PUBLIC, 'posters', name), path.join(OUT, 'posters', name));
}

console.log(`静态版已生成：${OUT}\n  条目 ${items.length}，订阅源 ${subList.length}，分类 ${genres.length}`);
