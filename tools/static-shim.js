  /* 静态版（GitHub Pages 与 APK 内置页）：找片用本机规则；片源/订阅需要本地服务版 */
  const STATIC_MODE = true;
  function localRecommend(q){
    const items = ITEMS.filter(it => it.type !== 'live');
    const s = String(q || '').trim();
    const wantSeries = /剧|连续|电视|番/.test(s);
    const wantMovie = /电影|影片|短片|片/.test(s);
    let pool = items;
    if (wantSeries && !wantMovie) pool = items.filter(it => it.type === 'series');
    else if (wantMovie && !wantSeries) pool = items.filter(it => it.type === 'movie');
    if (!pool.length) pool = items;
    const syn = { '科幻': ['科幻','未来','太空','宇宙','机器人','机械','赛博','机甲','火星','飞船','外星','科技'], '奇幻': ['奇幻','魔法','龙','精灵','命运','荒岛'], '动画': ['动画','动漫','卡通','手绘'], '喜剧': ['喜剧','搞笑','幽默','轻松','下饭','开心'], '动作': ['动作','特工','打斗','战斗','机甲'], '剧情': ['剧情','人生','回忆','走心','感人'], '悬疑': ['悬疑','阴谋','谜','烧脑','推理','政治'] };
    const asked = [];
    for (const g of new Set(items.flatMap(it => it.genres || []))) { const words = syn[g] || [g]; if (words.some(w => s.includes(w))) asked.push(g); }
    const hot = /热|最火|排行|高分|口碑|经典|必看|推荐/.test(s);
    const shortNeed = /短|几分钟|一会儿|下饭/.test(s);
    const scored = pool.map(it => {
      let score = 0;
      const hay = [it.title, it.desc, ...(it.tags || []), ...(it.genres || [])].join(' ').toLowerCase();
      for (const g of asked) if ((it.genres || []).includes(g)) score += 5;
      for (const t of it.tags || []) if (t.length >= 2 && s.includes(t)) score += 3;
      for (const w of (s.toLowerCase().match(/[a-z]{3,}/g) || [])) if (hay.includes(w)) score += 4;
      if (shortNeed && it.type === 'movie' && it.dur > 0 && it.dur <= 720) score += 2;
      return { it, score };
    });
    const titleHit = items.find(it => s.includes(it.title) || (it.title.length > 1 && s.toLowerCase().includes(it.title.toLowerCase())));
    if (titleHit) return { text: `片库里找到了《${titleHit.title}》，现在就可以播：`, criteria: [titleHit.type === 'series' ? '剧集' : '电影', ...(titleHit.genres || []).slice(0, 1)], ids: [titleHit.id] };
    let hits = scored.filter(x => x.score > 0).sort((a, b) => (b.score - a.score) || ((b.it.heat || 0) - (a.it.heat || 0)));
    let fallback = false;
    if (!hits.length) { fallback = true; hits = pool.slice().sort((a, b) => ((b.it.heat || 0) - (a.it.heat || 0))); }
    else if (hot) hits = hits.sort((a, b) => (b.it.heat || 0) - (a.it.heat || 0) || b.score - a.score);
    const picks = hits.slice(0, /几部|一些|更多|多部/.test(s) ? 5 : 3).map(x => x.it);
    const criteria = [...asked];
    if (wantSeries && !wantMovie) criteria.unshift('剧集'); else if (wantMovie && !wantSeries) criteria.unshift('电影');
    const parts = criteria.length ? criteria.join(' · ') : '片库';
    return { text: fallback ? `片库里没有完全对上的，先按「${parts}」挑了几部给你：` : `按「${parts}」在片库里找到 ${hits.length} 部，最合适的 ${picks.length} 部在这${hot ? '（按热度排）' : ''}：`, criteria: criteria.slice(0, 4), ids: picks.map(it => it.id), fallback };
  }
  function staticJson(obj, code){ return Promise.resolve({ ok: code === 200, status: code, json: () => Promise.resolve(obj) }); }
  if (STATIC_MODE) {
    const realFetch = window.fetch.bind(window);
    window.fetch = function(input, init){
      const raw = typeof input === 'string' ? input : (input && input.url) || '';
      let path = ''; try { path = new URL(raw, location.href).pathname; } catch (_) {}
      if (/\/api\//.test(path)) {
        if (/\/api\/recommend$/.test(path)) { let q = ''; try { q = JSON.parse((init && init.body) || '{}').query || ''; } catch (_) {} const t = localRecommend(q); return staticJson({ turn: Object.assign({ id: 'c' + Date.now().toString(36), q, time: Date.now(), engine: 'local' }, t) }, 200); }
        if (/\/api\/sources$|\/api\/subscriptions$/.test(path)) return staticJson({ error: '安装版不支持添加片源或订阅，请使用本地服务版' }, 400);
        return staticJson({ error: '这个功能需要本地服务版' }, 400);
      }
      return realFetch(input, init);
    };
  }
