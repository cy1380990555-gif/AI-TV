/* 流光 service worker：缓存应用外壳，支持安装与离线打开界面 */
const CACHE = 'liuguang-v3';
const SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.png',
  '/vendor/hls.min.js',
  '/posters/bunny.jpg',
  '/posters/elephants.jpg',
  '/posters/tears.png',
  '/posters/cosmos.jpg',
  '/posters/charge.jpg',
  '/posters/coffee.png',
  '/posters/sintel.png',
  '/posters/spring.png',
  '/posters/agent.png',
  '/posters/pioneer.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // 视频流等跨域请求不拦截
  if (url.pathname.startsWith('/api/')) return;      // 接口永远走网络

  const isDoc = req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html';
  if (isDoc){
    // 页面走网络优先，离线时用缓存
    e.respondWith(
      fetch(req).then(res => {
        if (res && res.ok){
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put('/index.html', copy));
        }
        return res;
      }).catch(() => caches.match('/index.html').then(hit => hit || caches.match('/')))
    );
    return;
  }

  // 海报、图标等静态资源：缓存优先，后台更新
  e.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(res => {
        if (res && res.ok){
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
