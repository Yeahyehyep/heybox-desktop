/* 小黑盒桌面客户端 · 无边框窗口 + 面板式导航
   交互参考：heybox-lite（图片查看器）、HeyRead（设置/主题）、HeyNote（搜索）、heibox-history（历史）
*/
'use strict';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ── 本地配置 ─────────────────────────────────────── */
const DEF = { theme:'dark', fontSize:14.5, lineHeight:1.75, noImg:false, history:true, block:'' };
let cfg = { ...DEF, ...JSON.parse(localStorage.getItem('xhh.cfg') || '{}') };
const saveCfg = () => localStorage.setItem('xhh.cfg', JSON.stringify(cfg));
let history = JSON.parse(localStorage.getItem('xhh.hist') || '[]');
const saveHist = () => localStorage.setItem('xhh.hist', JSON.stringify(history.slice(0, 500)));
/* 打开帖子时记一条本地历史（云端上报在 renderPost 里另发） */
function recordHist(lid, L){
  try{
    const id = String(lid || '');
    if (!id) return;
    const rec = {
      id: id,
      title: L.title || '',
      description: L.description || '',
      user: L.user || {},
      thumb: (L.thumb || (L.thumbs||[])[0] || (L.imgs||[])[0] || L.video_thumb || ''),
      up: L.link_award_num || L.up || 0,
      comment_num: L.comment_num || 0,
      topics: L.topics || [],
      create_at: L.create_at || Math.floor(Date.now()/1000),
      ts: Date.now()
    };
    history = [rec, ...history.filter(h => String(h.id) !== id)].slice(0, 500);
    saveHist();
    window.__histCount = history.length;
    console.log('[hist] recorded', id, 'total', history.length);
  }catch(e){}
}
window.recordHist = recordHist;

/* ── 窗口控制（走 /api/win，不依赖 pywebview 的 js_api 注入）── */
let isMaxed = false;
async function winAction(action){
  try{
    const r = await fetch('/api/win?action=' + action);
    return await r.json();
  }catch(e){ toast('窗口操作失败'); return {ok:false}; }
}
function bindWindow(){
  const on = (sel, act) => { const b = document.querySelector(sel); if (b) b.onclick = () => winAction(act); };
  on('#winMin', 'min');
  on('#winClose', 'close');
  const maxBtn = document.querySelector('#winMax');
  if (maxBtn) maxBtn.onclick = async () => {
    const r = await winAction('max');
    isMaxed = /max|2/i.test(r.state || '');
    maxBtn.innerHTML = '<svg class="ic"><use href="#i-' + (isMaxed ? 'restore' : 'max') + '"/></svg>';
  };
  const tb = document.querySelector('#titlebar');
  if (tb) tb.addEventListener('dblclick', e => {
    if (!e.target.closest('.tb-right, .tb-search')) maxBtn.click();
  });
}

/* ── 尺寸自适应 ───────────────────────────────────── */
/* 窗口变宽时把按钮/图标等比放大（--ui 1 ~ 1.26）。
   不用纯 CSS：calc() 里没法把 100vw 变成无单位系数，
   媒体查询又要写好几档，交给 JS 算最省事。 */
let uiRaf = 0;
function syncScale(){
  const w = document.documentElement.clientWidth || window.innerWidth || 1360;
  const ui = Math.min(1.26, Math.max(1, w / 1360));
  document.documentElement.style.setProperty('--ui', ui.toFixed(3));
}
/* 搜索框宽度改由 flex 决定（见 CSS 注释），这里不再计算 */
function queueScale(){
  if (uiRaf) return;
  uiRaf = requestAnimationFrame(() => { uiRaf = 0; syncScale(); });
}
window.addEventListener('resize', queueScale);
syncScale();

/* ── 工具 ─────────────────────────────────────────── */
/* 前端诊断日志：写进 run.log，WebView2 里没控制台可看 */
const jsLog = m => { try { fetch('/api/jslog?msg=' + encodeURIComponent(String(m).slice(0, 400))); } catch (e) {} };
/* 接口字段有时是数组、有时是对象（甚至 null），一律归一成数组再用。
   曾经踩过 recommend_for_user_topics、top_comment 这种「本该是数组却是对象」
   的字段，直接 .slice/.forEach 会让整块渲染抛异常、整页空白。 */
const arr = v => Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.values(v) : []);
const esc = s => String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const imgU = (u, w) => u ? `/img?url=${encodeURIComponent(u)}${w ? '&w=' + w : ''}` : '';
/* V146 · 媒体代理地址：Tauri 下走 xhhmedia 自定义协议（Rust /media 代理，带 Range），预览/网页下走 /media */
const mediaU = raw => raw ? ((window.__MEDIA_ORIGIN__ || '') + '/media?url=' + encodeURIComponent(raw)) : '';
function ts(t){
  if(!t) return '';
  const n=Number(t), d=Date.now()/1000-n;
  if(d<60) return '刚刚';
  if(d<3600) return Math.floor(d/60)+'分钟前';
  if(d<86400) return Math.floor(d/3600)+'小时前';
  /* 超过一天就用具体日期，不再写「23 天前」这种含糊的相对量 */
  const x=new Date(n*1000);
  const md = `${x.getMonth()+1}月${x.getDate()}日`;
  const hm = `${String(x.getHours()).padStart(2,'0')}:${String(x.getMinutes()).padStart(2,'0')}`;
  if (d < 86400*2) return '昨天'+hm;
  if (x.getFullYear() === new Date().getFullYear()) return md;
  return `${x.getFullYear()}年${md}`;
}
function cleanHtml(s){
  return String(s).replace(/<script[\s\S]*?<\/script>/gi,'')
    .replace(/\son\w+\s*=\s*"[^"]*"/gi,'').replace(/\son\w+\s*=\s*'[^']*'/gi,'')
    .replace(/javascript:/gi,'');
}
const IMG = u => `<img src="${imgU(u)}" loading="lazy" decoding="async" data-src="${esc(u)}" onerror="imgFallback(this)">`;
/* 小黑盒表情 [cube_名字] → 官方表情图。
   官方 /bbs/app/api/emojis/list 一次给出全部表情（code → img），
   启动时拉一次存进 EMOJI_MAP；没命中再退回第三方包，最后才降级成胶囊。 */
let EMOJI_MAP = {};
let EMOJI_GROUPS = [];
const EMOJI_FALLBACK = 'https://unpkg.com/@ljxme/walineqaq@1.1.3/heybox_cube/heybox_cube-';
function emojiText(h){
  if(!h) return h;
  return h.replace(/\[(cube|heygirl|grandemoji|bigemoji)_([^\]\[]+)\]/g, function(m, kind, name){
    const n = name.trim();
    let src = EMOJI_MAP[n] || EMOJI_MAP[kind + '_' + n] || '';
    if (!src) src = EMOJI_FALLBACK + encodeURIComponent(n) + '.png';
    return '<img class="cb-emoji" src="' + imgU(src) + '" alt="' + n + '" loading="lazy"' +
           ' onerror="var s=document.createElement(\'span\');s.className=\'cbe\';s.textContent=this.alt;this.replaceWith(s)">';
  });
}
async function loadEmojiMap(){
  try{
    const d = await get('/api/emojis');
    if (d && d.map) EMOJI_MAP = d.map;
    if (d && Array.isArray(d.groups)) EMOJI_GROUPS = d.groups;
  }catch(e){ /* 拿不到就用第三方兜底 */ }
}
function richText(t, link){
  if(!t) return '';
  let arr=null;
  for(let i=0;i<2;i++){ try{ const p=JSON.parse(t); if(Array.isArray(p)){arr=p;break;} t=p; }catch(e){ break; } }
  const fix = h => cleanHtml(h)
    /* V278 · 正文 HTML 里的游戏卡片（<img class="mention-game" data-gameid="..." data-type="game_card">）→ 占位，交给 hydrateGameCards 补全 */
    .replace(/<img\b[^>]*>/gi, (m) => {
      if (/mention-game/i.test(m) || /data-type=["']game_card["']/i.test(m)){
        const id = (m.match(/data-gameid=["']([^"']+)["']/i) || [])[1] || '';
        return id ? '<div class="pc-gamecard" data-appid="' + esc(id) + '"></div>' : '';
      }
      return m;
    })
    .replace(/<img([^>]*?)>/gi,(m,a)=>{
      const u=(a.match(/data-original="([^"]+)"/i)||[])[1]||(a.match(/data-src="([^"]+)"/i)||[])[1]||(a.match(/src="([^"]+)"/i)||[])[1]||'';
      return u?IMG(u):'';
    });
  /* 帖主的段落靠 \n 分隔 —— 原文里这些换行被 HTML 直接吞掉，
     整篇会压成一坨。这里按行拆开包 <p>，恢复原本的排版；
     空行保留成一个空段落，避免段间距被吃掉。 */
  const paragraphs = txt => {
    const html = fix(txt);
    if (!/\n/.test(html)) return html;
    return html.split(/\n/).map(line => {
      const t2 = line.trim();
      return t2 ? '<p>' + t2 + '</p>' : '<p class="post-hr"></p>';
    }).join('');
  };
  if(!arr) return atColor(emojiText(paragraphs(t)));
  /* 数组里常见这种结构：
       [0] type=html  正文 HTML 里已经内嵌了图片
       [1..] type=img 同样的图又单独列了一遍
     两边 URL 形式还不一样（一个是 .../xxx/thumb.jpeg，
     另一个是 ...format/jpg/thumbnail/850x1450），
     但路径里那段 32 位 hash 是同一个。
     所以按 hash 判断「这张图是不是已经出现过了」，出现过就跳过。 */
  const imgKey = (u) => {
    const m = String(u || '').match(/[0-9a-f]{16,}/i);
    return m ? m[0].toLowerCase() : String(u || '');
  };
  const seen = new Set();
  const out = [];
  arr.forEach(x => {
    /* V277 · 帖子里的游戏卡片（type: game / game_card，带 appid 或 app_info） */
    if (x && (x.type === 'game_card' || x.type === 'game')){
      const gi = x.app_info || {};
      const aid = gi.steam_appid || gi.appid || x.appid || '';
      if (aid) out.push('<div class="pc-gamecard" data-appid="' + esc(String(aid)) + '"></div>');
      return;
    }
    if (x && x.type === 'img' && x.url){
      const k = imgKey(x.url);
      if (seen.has(k)) return;          /* 正文里已经有了，别再插一张 */
      seen.add(k);
      /* V277 · 实况照片：live_url 是 HEVC .mov（WebView2 播不了），交给服务端 /live 转 H.264 后再播 */
      if (x.live_url){
        out.push('<span class="live-wrap" data-live="' + esc(x.live_url) + '">' +
          '<img src="' + imgU(x.url) + '" loading="lazy" decoding="async" data-src="' + esc(x.url) + '" data-live-keep="1" onerror="imgFallback(this)">' +
          '<span class="live-badge" title="实况照片" aria-label="实况照片"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.1 2.5" stroke-linecap="round"/><circle cx="12" cy="12" r="5.1" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="12" cy="12" r="1.9" fill="currentColor" stroke="none"/></svg></span>' +
          '<span class="live-snd" title="关闭声音" aria-label="声音"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.2L12 6v12l-4.8-3.5H4z" fill="currentColor"/><path class="w1" d="M15 9.2a4 4 0 010 5.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path class="w2" d="M17.4 7a7.2 7.2 0 010 10" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path class="mute" d="M15.6 9.4l4.6 5.2m0-5.2l-4.6 5.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></span>' +
          '<video class="live-v" muted playsinline preload="none"></video></span>');
      } else {
        out.push(IMG(x.url));
      }
      return;
    }
    const seg = paragraphs((x && x.text) || '');
    /* 把这一段里出现的图也记进 seen */
    (seg.match(/data-src="([^"]+)"/gi) || []).forEach(m => {
      const u2 = (m.match(/data-src="([^"]+)"/i) || [])[1];
      if (u2) seen.add(imgKey(u2));
    });
    out.push(seg);
  });
  /* V277 · 兼容老数据：帖子没把游戏卡片写进 text，而是挂在 link.game_tag 上 */
  if (link && link.game_tag && !out.some(s => String(s).indexOf('pc-gamecard') >= 0)){
    out.push('<div class="pc-gamecard" data-appid="' + esc(String(link.game_tag)) + '"></div>');
  }
  return atColor(emojiText(out.join('')));
}
/* V277 · 实况照片 & 游戏卡片补全（MutationObserver 统一处理正文/楼层/列表的插入点） */
function hydrateLive(root){
  if (!window.__livePlayed) window.__livePlayed = new Set();
  (root || document).querySelectorAll('.live-wrap').forEach(w => {
    if (w.__liveBound) return; w.__liveBound = true;
    const v = w.querySelector('video');
    const url = w.dataset.live || '';
    const badge = w.querySelector('.live-badge');
    const snd = w.querySelector('.live-snd');
    if (!v || !url) return;
    /* V284 · 记录 图片→实况 映射，放大查看器里也能播 */
    try {
      window.__liveMap = window.__liveMap || {};
      const lim = w.querySelector('img');
      const lu = lim ? (lim.getAttribute('data-src') || lim.getAttribute('src') || '') : '';
      if (lu){ window.__liveMap[lu] = url; if (typeof vSrc === 'function') window.__liveMap[vSrc(lu)] = url; }
    } catch(e){}
    v.loop = false;
    const src = () => {
      if (!v.getAttribute('src')) v.setAttribute('src', (window.__MEDIA_ORIGIN__ || '') + '/live?url=' + encodeURIComponent(url));
    };
    const syncSnd = () => {
      if (!snd) return;
      snd.classList.toggle('off', !!v.muted);
      snd.setAttribute('title', v.muted ? '打开声音' : '关闭声音');
    };
    const stop = () => { try { v.pause(); } catch(e){} w.classList.remove('playing'); };
    /* 播放一遍：默认带声音；浏览器拦截自动带声播放时降级静音播放 */
    const start = (opts) => {
      opts = opts || {};
      src();
      try { v.currentTime = 0; } catch(e){}
      v.muted = (opts.sound === false);
      const tryPlay = () => {
        let p = null;
        try { p = v.play(); } catch(e){}
        if (p && p.catch) p.catch((err) => {
          /* V291 · 只有真正的自动播放拦截（NotAllowedError）才降级静音；
             AbortError 是换源/重试打断上一次 play()，不能因此把声音关掉 */
          if (err && err.name !== 'NotAllowedError') return;
          if (!v.muted){ v.muted = true; syncSnd(); try { const p2 = v.play(); if (p2 && p2.catch) p2.catch(()=>{}); } catch(e){} }
        });
      };
      tryPlay();
      w.classList.add('playing');
      syncSnd();
    };
    v.addEventListener('ended', stop);
    v.addEventListener('error', () => { w.classList.add('live-fail'); stop(); });

    /* 首次看到：自动播放一遍（同一 live_url 只自动播放一次） */
    const autoplayOnce = () => {
      if (w.__liveSeen || window.__livePlayed.has(url)) return;
      w.__liveSeen = true;
      window.__livePlayed.add(url);
      start({ sound: true });
    };
    if ('IntersectionObserver' in window){
      const io = new IntersectionObserver((ents) => {
        for (const en of ents){
          if (en.isIntersecting){ try { io.disconnect(); } catch(e){} autoplayOnce(); break; }
        }
      }, { threshold: 0.35 });
      io.observe(w);
    } else {
      setTimeout(autoplayOnce, 300);
    }

    /* 点实况图标 → 再播一遍 */
    if (badge) badge.addEventListener('click', (e) => {
      e.stopPropagation(); e.preventDefault();
      w.__liveSeen = true;
      window.__livePlayed.add(url);
      start({ sound: true });
    });
    /* 点声音图标 → 开/关声音（没在播就先播） */
    if (snd) snd.addEventListener('click', (e) => {
      e.stopPropagation(); e.preventDefault();
      if (!w.classList.contains('playing')){
        w.__liveSeen = true;
        window.__livePlayed.add(url);
        v.muted = false;
        start({ sound: true });
        v.muted = false; syncSnd();
        return;
      }
      v.muted = !v.muted;
      syncSnd();
      if (!v.muted){ try { const p = v.play(); if (p && p.catch) p.catch(()=>{}); } catch(e){} }
    });
  });
}
function hydrateGameCards(root){
  (root || document).querySelectorAll('.pc-gamecard[data-appid]').forEach(c => {
    if (c.__gcBound) return; c.__gcBound = true;
    const aid = c.dataset.appid || '';
    if (!aid) return;
    c.innerHTML = '<div class="pgc-load">游戏卡片加载中…</div>';
    get('/api/gameinfo?appid=' + encodeURIComponent(aid), 15000).then(d => {
      const g = (d && d.game) || d || {};
      if (!g || !(g.name || g.appid)){ c.innerHTML = ''; return; }
      const pic = g.image || g.icon || g.appicon || '';
      const sc = (g.score != null && String(g.score) !== '') ? String(g.score) : '';
      let price = '';
      const pr = g.price || {};
      if (pr.current != null && pr.current !== ''){
        const cur = Number(pr.current);
        if (cur === 0) price = '免费';
        else {
          price = '¥' + pr.current;
          if (Number(pr.initial || 0) > cur) price += ' <s>¥' + pr.initial + '</s>';
          if (Number(pr.discount || 0) > 0) price += ' <em>-' + pr.discount + '%</em>';
        }
      }
      /* V280 · GG-B：左 16:9 封面 + 右侧 名字/简介/评分价格 */
      const gs = arr(g.genres).map(x => typeof x === 'string' ? x : (x && (x.name || x.text))).filter(Boolean);
      let desc = gs.slice(0, 3).join(' · ');
      if (!desc){
        const tg = arr(g.common_tags).map(x => typeof x === 'string' ? x : (x && (x.name || x.text))).filter(Boolean);
        desc = tg.slice(0, 3).join(' · ');
      }
      if (!desc) desc = String(g.about_the_game || g.share_desc || '').replace(/<[^>]+>/g, '').trim().slice(0, 46);
      c.innerHTML = '<div class="pgc-card" data-appid="' + esc(String(g.steam_appid || g.appid || aid)) + '" data-name="' + esc(g.name || '') + '">' +
        (pic ? '<img class="pgc-pic" src="' + imgU(pic) + '" loading="lazy" alt="">' : '<span class="pgc-pic"></span>') +
        '<div class="pgc-body">' +
          '<div class="pgc-name">' + esc(g.name || '') + '</div>' +
          (desc ? '<div class="pgc-desc">' + esc(desc) + '</div>' : '') +
          '<div class="pgc-row">' +
            (sc ? '<span class="pgc-score">' + esc(sc) + '</span>' : '') +
            (price ? '<span class="pgc-price">' + price + '</span>' : '') +
          '</div>' +
        '</div>' +
      '</div>';
      const card = c.querySelector('.pgc-card');
      if (card) card.onclick = () => { try { openGame(card.dataset.appid, card.dataset.name || '', '', false); } catch(e){} };
    }).catch(() => { c.innerHTML = ''; });
  });
}
function hydratePostExtras(root){ hydrateLive(root); hydrateGameCards(root); }
(function(){
  const run = () => { try { hydratePostExtras(document); } catch(e){} };
  const mo = new MutationObserver(() => { clearTimeout(mo._t); mo._t = setTimeout(run, 80); });
  const go = () => { try { mo.observe(document.body, { childList: true, subtree: true }); } catch(e){} run(); };
  if (document.body) go(); else document.addEventListener('DOMContentLoaded', go);
})();
/* V284 · 帖子里/text 里的外链：拦截默认跳转，用系统浏览器打开（Tauri 下 WebView 直接跳转会整页被带走/打不开） */
document.addEventListener('click', function(e){
  try {
    const a = e.target && e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    if (!/^https?:\/\//i.test(href)) return;
    const inPost = a.closest('.post-text, .floor-text, .sub-row, .post-main, .post-shell, .post-side, .cm-editor, .post-description, .post-card');
    if (!inPost) return;
    e.preventDefault(); e.stopPropagation();
    if (window.__openExternal) window.__openExternal(href);
    else window.open(href, '_blank');
  } catch(err){}
}, true);

/* 统一 GET：带超时。
   原来直接 await fetch(u)，接口卡住时请求永远挂着，
   loading 状态解不开（系统测试发现）。
   默认 30s 上限，个别慢接口可传更长。中断后抛可识别的错误。 */
async function get(u, ms){
  const limit = ms || 30000;
  const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch(e){} }, limit) : 0;
  try{
    const r = await fetch(u, ctl ? { signal: ctl.signal } : undefined);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  }catch(e){
    if (e && (e.name === 'AbortError' || String(e).includes('abort'))) throw new Error('请求超时');
    throw e;
  }finally{
    if (timer) clearTimeout(timer);
  }
}
function toast(msg){
  const t=$('#toast'); t.textContent=msg; t.classList.add('show');
  clearTimeout(t._h); t._h=setTimeout(()=>t.classList.remove('show'), 1900);
}
function blocked(it){
  const w=cfg.block.split('\n').map(x=>x.trim().toLowerCase()).filter(Boolean);
  if(!w.length) return false;
  const hay=((it.title||'')+' '+((it.user||{}).username||'')+' '+(it.description||'')).toLowerCase();
  return w.some(x=>hay.includes(x));
}
function markRead(id, L){
  if(!cfg.history||!id) return;
  const link = (typeof L === 'string') ? { title: L } : (L || {});
  /* 详情接口的 link 对象里没有 thumb 字段，缩略图从正文里捞第一张 */
  let thumb = link.thumb || link.pic || link.share_pic || arr(link.imgs)[0] || '';
  if (!thumb) {
    const hit = String(link.text || '').match(/https?:\/\/[^"'\\\s?#]+\.(?:jpg|jpeg|png|webp|gif)/i);
    if (hit) thumb = hit[0];
  }
  history = history.filter(h => h.id !== id);
  history.unshift({
    id,
    title: link.title || '',
    ts: Date.now(),
    user: link.user || null,
    description: link.description || '',
    thumb,
    up: link.link_award_num || 0,
    comment_num: link.comment_num || 0,
    topics: link.topics || null,
    create_at: link.create_at || 0,
  });
  if (history.length > 80) history.length = 80;
  saveHist();
}

/* 分区名 → 图标，供帖子里的分区标签使用（topics 本身不带 pic） */
let TOPIC_ICONS = {};
async function loadTopicIcons(){
  try{
    /* 复用 loadAllTopics 的结果（它有内存缓存）。
       以前这里单独再请求一次 /api/subtopics，首屏会看到两次同样的请求。 */
    let list = null;
    if (typeof loadAllTopics === 'function') {
      try { list = await loadAllTopics(); } catch(e) { list = null; }
    }
    if (Array.isArray(list) && list.length){
      list.forEach(t => { const u = t && (t.pic || t.pic_url || t.small_pic_url); if (t && t.name && u) TOPIC_ICONS[t.name] = u; });
      return;
    }
    const d = await get('/api/subtopics');
    arr(d.topics).forEach(t => { const u = t && (t.pic || t.pic_url || t.small_pic_url); if (t && t.name && u) TOPIC_ICONS[t.name] = u; });
  }catch(e){ /* 拿不到就不显示图标 */ }
}

/* ── 状态 ─────────────────────────────────────────── */
let state={tab:'feeds',offset:0,loading:false,done:false,order:'',buf:[],meta:null,communityId:null,communityName:'',lastval:null,sort:'',followUserId:null,followUserName:'',followUserAvatar:''};
let topicCount=new Map();
const MAX_ITEMS = 400;
let me={logged:false,uid:'',name:''};

/* ── 主题 / 设置 ──────────────────────────────────── */
/* 深色 logo 换用重裁过的高清版：
   原来 app-icon-22.png 是「深色圆角底 + 小白旋涡」，
   底色融进深色顶栏后只剩中间那一小块图形，视觉上比浅色模式小一半。
   app-icon-mark.png 是从 40px 版里把旋涡本体裁出来（64x64），
   两种主题下的图形观感一致。 */
const LOGO_DARK = '/static/icon/app-icon-mark.png';
const LOGO_LIGHT = '/static/icon/logo-on-light.png';
let lastThemeSent = '';
function syncThemeToShell(dark){
  const mode = dark ? 'dark' : 'light';
  if (mode === lastThemeSent) return;
  lastThemeSent = mode;
  fetch('/api/theme?mode=' + mode).catch(() => {});
  const img = document.querySelector('.brand .mark img');
  if (img) img.src = dark ? LOGO_DARK : LOGO_LIGHT;
}
function applyCfg(){
  // 支持 ?theme=light 强制主题（调试/截图用）
  try{
    const q = new URLSearchParams(location.search).get('theme');
    if (q === 'light' || q === 'dark') cfg.theme = q;
  }catch(e){}
  /* V294 · 液态玻璃主题已移除：旧配置里的 glass 统一回落到深色 */
  if (cfg.theme === 'glass'){ cfg.theme = 'dark'; try{ saveCfg(); }catch(e){} }
  const mode = cfg.theme === 'light' ? 'light'
    : cfg.theme === 'auto'
      ? (!window.matchMedia('(prefers-color-scheme: light)').matches ? 'dark' : 'light')
      : 'dark';
  document.documentElement.dataset.theme = mode;
  document.documentElement.style.background =
    mode === 'light' ? '#fafbfc' : '#1e2026';
  document.documentElement.style.colorScheme = mode === 'light' ? 'light' : 'dark';
  if (document.body) document.body.style.background = document.documentElement.style.background;
  document.documentElement.style.setProperty('--fs', cfg.fontSize+'px');
  document.documentElement.style.setProperty('--lh', cfg.lineHeight);
  document.body.classList.toggle('noimg', cfg.noImg);
  syncThemeToShell(mode !== 'light');
  $$('#segTheme button').forEach(b=>b.classList.toggle('on', b.dataset.v===cfg.theme));
  syncThemeThumb();
}
/* 主题分段开关的滑块：按当前选中项的位置和宽度摆过去 */
function syncThemeThumb(){
  const seg = document.getElementById('segTheme');
  const thumb = document.getElementById('segThumb');
  if (!seg || !thumb) return;
  const btn = seg.querySelector('button.on');
  if (!btn || !btn.offsetWidth){ thumb.style.opacity = '0'; return; }
  thumb.style.opacity = '1';
  thumb.style.width = btn.offsetWidth + 'px';
  thumb.style.transform = 'translateX(' + btn.offsetLeft + 'px)';
}

/* ── 卡片 ─────────────────────────────────────────── */
/* 原图地址：小黑盒的图片挂在腾讯云数据万象后面，
   URL 上的 ?imageMogr2/.../format/jpg 会把动图转成静态 jpg、还会压缩。
   去掉整个 query 就是原始文件（gif 能动、webp 不转 jpg）。 */
function originImg(u){
  const s = String(u || '');
  const i = s.indexOf('?');
  return i > 0 ? s.slice(0, i) : s;
}

/* 视频源站回的是 application/octet-stream，浏览器不认这个类型播不了。
   走本地 /video 代理，由后端强制 Content-Type: video/mp4 并透传 Range。
   直链带 auth/sign 会过期，所以优先传 link_id，让后端每次现取。 */
/* ── 视频进度记忆 ───────────────────────────────────────
   列表页和帖子详情页用的是同一个 /video?link_id=… 地址，
   所以按 link_id 记进度就能跨页面同步：
     在详情页看到 0:20 退出来，列表页再点开从 0:20 接着播。 */
window.__vProg = window.__vProg || {};

function vKeyOf(url){
  const m = /[?&]link_id=(\d+)/.exec(url || '');
  return m ? m[1] : (url || '');
}
function vSaveProgress(v, url){
  try{
    if (!v || !v.duration || !isFinite(v.duration) || v.duration < 3) return;
    const k = vKeyOf(url || v.currentSrc || v.src);
    if (!k) return;
    /* 快看完了就别记了，下次从头看 */
    if (v.currentTime / v.duration > 0.97){ delete window.__vProg[k]; return; }
    if (v.currentTime < 1) return;
    window.__vProg[k] = v.currentTime;
  }catch(e){}
}
function vApplyProgress(v, url){
  try{
    const k = vKeyOf(url || v.currentSrc || v.src);
    const t = k && window.__vProg[k];
    if (!t) return;
    const seek = () => { try{ v.currentTime = t; }catch(e){} };
    if (v.readyState >= 1) seek();
    else v.addEventListener('loadedmetadata', seek, { once: true });
  }catch(e){}
}

/* V150 · 带 link_id 时也把列表里拿到的直链带过去：代理优先用直链（省一次 link/tree 解析）；
   直链过期再回退到按 link_id 现取 */
/* V286 · 列表里只要有实况缩略图，就排队后台预热 /live（转码一次后缓存），点开时基本秒播 */
function queueLiveWarm(cands){
  if (!cands || !cands.length) return;
  const key = cands[0];
  window.__liveWarmed = window.__liveWarmed || new Set();
  window.__liveWarmQ = window.__liveWarmQ || [];
  if (window.__liveWarmed.has(key)) return;
  if (window.__liveWarmQ.some(function(x){ return x[0] === key; })) return;
  if (window.__liveWarmed.size >= 12) return;
  window.__liveWarmQ.push(cands);
  if (window.__liveWarmTimer) return;
  const tick = function(){
    if (!window.__liveWarmQ.length){ clearInterval(window.__liveWarmTimer); window.__liveWarmTimer = null; return; }
    const list = window.__liveWarmQ.shift();
    window.__liveWarmed.add(list[0]);
    /* V288 · 候选依次试：404 就换下一个（jpeg/webp × mov/mp4），命中即已转码缓存 */
    (function tryAt(i){
      if (i >= list.length) return;
      try {
        fetch((window.__MEDIA_ORIGIN__ || '') + '/live?url=' + encodeURIComponent(list[i]))
          .then(function(r){ if (!r.ok) tryAt(i + 1); })
          .catch(function(){});
      } catch(e){}
    })(0);
  };
  window.__liveWarmTimer = setInterval(tick, 350);
  tick();
}
/* V285 · 从实况缩略图 URL 推出 live .mov 地址（列表接口只给 thumbs/imgs 没有 live_url） */
function liveCandidatesFromThumb(u){
  /* V288 · 实况缩略图/视频有多种目录与后缀：/live/<date>/<hash>/thumb.{webp,jpeg}、/live/<date>/<hash>.webp；
     视频可能是 <dir>/video.mov 或 <dir>/video.mp4（webp / jpeg 两种目录都见过）→ 返回候选列表按序试 */
  const m = String(u || '').match(/\/live\/(\d{4}\/\d{2}\/\d{2}\/[0-9a-f]+)(?:\/|\.(webp|jpeg|jpg))/i);
  if (!m) return [];
  const base = 'https://imgheybox.max-c.com/live/' + m[1];
  const isWebp = /^\.webp$/i.test((u || '').match(/\.[a-z0-9]+(?:\?|$)/i) || '') || /\/webp\//i.test(u || '') || /\.webp/i.test(u || '');
  const dirs = isWebp ? ['webp', 'jpeg'] : ['jpeg', 'webp'];
  const out = [];
  dirs.forEach(d => { ['video.mov', 'video.mp4'].forEach(e => out.push(base + '/' + d + '/' + e)); });
  return out;
}
function liveUrlFromThumb(u){
  const c = liveCandidatesFromThumb(u);
  return c.length ? c[0] : '';
}
const vidU = (u, lid) => (window.__VID_BASE__ || '/video') + (lid
  ? '?link_id=' + encodeURIComponent(String(lid))
  : '?url=' + encodeURIComponent(String(u || '')));

/* 点击反馈动画：加个类，动画结束自动摘掉（下次点击才能重新触发） */
function playPop(el){
  if (!el) return;
  el.classList.remove('anim');
  /* 强制回流，保证连续点击也能重播 */
  void el.offsetWidth;
  el.classList.add('anim');
  setTimeout(() => el.classList.remove('anim'), 420);
}
window.playPop = playPop;

/* 真实数据同步：点赞/收藏接口只回 status:ok，不带数字；动作成功后再拉一次
   /api/favcount（link/tree 轻量条数：up / count / awarded / faved）把界面写成服务端真值 */
async function refreshPostStats(lid, root, expect){
  try{
    if (!lid) return null;
    /* 写接口刚返回 ok 时，link/tree 那边可能还没来得及反映新状态（读到旧值就会把
       刚才的乐观 ±1 又打回去 → 数字先减再增、收藏刚点亮又灭）。所以带 expect：
       期望的 awarded/faved 不对就隔 350ms 重试，最多 4 次，对上才回写。 */
    let d = null;
    let matched = !expect;
    for (let i = 0; i < 4; i++){
      d = await get('/api/favcount?link_id=' + encodeURIComponent(String(lid)));
      if (!d || d.err) return d;
      if (!expect){ matched = true; break; }
      const okLike = expect.like == null || Number(d.awarded) === expect.like;
      const okFav  = expect.fav  == null || Number(d.faved)  === expect.fav;
      if (okLike && okFav){ matched = true; break; }
      await new Promise(r => setTimeout(r, 350));
    }
    if (expect){
      /* 状态位先变、数量后变（服务端计数有延迟）：匹配后再等 450ms 拉一次最终数字，
         避免「先显示 +1 又被旧数字打回去」的闪动 */
      await new Promise(r => setTimeout(r, 450));
      const d2 = await get('/api/favcount?link_id=' + encodeURIComponent(String(lid)));
      if (d2 && !d2.err) d = d2;
    }
    const box = root || document;
    const setNum = (el, n) => {
      if (!el || typeof n !== 'number') return;
      const sp = el.querySelector('span') || el.querySelector('b');
      if (sp) sp.textContent = String(n);
    };
    const likeEl = box.querySelector('.pf-like') || box.querySelector('.pc-like');
    const favEl = box.querySelector('.pf-fav') || box.querySelector('.pc-fav');
    /* 数量保护：若服务端返回的数字仍等于动作前的旧值，说明计数还没刷新（收藏数经常滞后很久），
       此时保留本地乐观 ±1，不要把它打回去造成「减了又增」；状态位照样按服务端 awarded/faved 校准 */
    if (likeEl){
      const up = Number(d.up);
      if (matched && !(expect && expect.likeBase != null && up === Number(expect.likeBase))) setNum(likeEl, up);
      /* 服务端状态位没跟上（一直没匹配上期望）就别动，保留刚点出来的 on —— 否则会“刚点亮又变灰” */
      if (matched && d.awarded != null) likeEl.classList.toggle('on', Number(d.awarded) === 1);
    }
    if (favEl){
      const cnt = Number(d.count);
      if (matched && !(expect && expect.favBase != null && cnt === Number(expect.favBase))) setNum(favEl, cnt);
      if (matched && d.faved != null) favEl.classList.toggle('on', Number(d.faved) === 1);
    }
    if (matched) {
      /* 只把「变了」的数字写进覆盖态：服务端计数仍等于基数时说明还没刷新，别把乐观值改回去 */
      try {
        const patch = { like: Number(d.awarded) === 1 ? 1 : 0, fav: Number(d.faved) === 1 ? 1 : 0 };
        if (!(expect && expect.likeBase != null && Number(d.up) === Number(expect.likeBase))) patch.likeCount = Number(d.up);
        if (!(expect && expect.favBase != null && Number(d.count) === Number(expect.favBase))) patch.favCount = Number(d.count);
        ovSet(lid, patch);
      } catch(e){}
    }
    return d;
  }catch(e){ return null; }
}
window.refreshPostStats = refreshPostStats;

/* 点赞/收藏的本地覆盖态：写接口成功后小黑盒的 link/tree 状态位可能延迟几秒才更新，
   这期间如果再打开详情 / 关闭详情回列表，读到的还是旧值 → 按钮又变灰。
   这里把「刚点过的状态 + 乐观数量」记下来，卡片与详情都按它渲染（内存内，刷新页面即清）。
   服务端真值对上后 refreshPostStats 会回写 ov。 */
function ovSet(lid, patch){
  try{
    if (!lid) return;
    window.__statOv = window.__statOv || {};
    window.__statOv[String(lid)] = Object.assign({}, window.__statOv[String(lid)] || {}, patch, { t: Date.now() });
  }catch(e){}
}
function applyStatOverride(lid){
  try{
    const ov = (window.__statOv || {})[String(lid)];
    if (!ov) return;
    const setOn = (el, v, n) => {
      if (!el) return;
      if (v != null) el.classList.toggle('on', !!v);
      if (n != null){ const sp = el.querySelector('span') || el.querySelector('b'); if (sp) sp.textContent = String(n); }
    };
    document.querySelectorAll('.post-card[data-id="' + String(lid) + '"]').forEach(card => {
      setOn(card.querySelector('.pc-like'), ov.like, ov.likeCount);
      setOn(card.querySelector('.pc-fav'), ov.fav, ov.favCount);
    });
    const pp = document.querySelector('#postPanel');
    if (pp && String(window.__curPostId || '') === String(lid)){
      setOn(pp.querySelector('.pf-like'), ov.like, ov.likeCount);
      setOn(pp.querySelector('.pf-fav'), ov.fav, ov.favCount);
    }
  }catch(e){}
}
window.ovSet = ovSet; window.applyStatOverride = applyStatOverride;

/* 图片加载失败兜底：缩略图 → 原图 → 标记失效（CSS 显示占位）
   有些老帖子的 thumbs 是不完整的 /web/bbs/... 地址，源站 404。 */
/* 我关注的人的 uid 集合：缓存一份，用来把关注按钮初始化成「已关注」 */
let __followingSet = null;
async function loadFollowingSet(){
  if (__followingSet) return __followingSet;
  __followingSet = new Set();
  try{
    const st = await get('/api/status', 8000);
    const uid = st && st.heybox_id;
    if (!uid) return __followingSet;
    const d = await get('/api/userfollow?userid=' + encodeURIComponent(String(uid)), 12000);
    arr(d.users).forEach(x => {
      const u = x.user || x;
      const id = u && (u.userid || u.user_id);
      if (id) __followingSet.add(String(id));
    });
  }catch(e){}
  return __followingSet;
}
window.loadFollowingSet = loadFollowingSet;

function imgFallback(el){
  if (!el || el.dataset.failed) return;
  /* 先把它藏起来：浏览器在 src 失效时会画一个破图标，
     在重试成功之前那一下很难看。重试链路走完之前保持透明。 */
  try { el.style.opacity = '0'; } catch(e){}
  const step = Number(el.dataset.try || 0);
  const full = el.dataset.full || '';
  const src  = el.dataset.src  || '';
  /* 依次尝试的候选地址，去重后按顺序试。
     注意 data-full 和 data-src 经常是同一个地址，
     所以不能只靠「两者不同」来决定要不要重试。 */
  const cands = [];
  const push = (u) => { if (u && !cands.includes(u)) cands.push(u); };
  push(src);
  push(full);
  /* 老帖子的 /web/bbs/... 是缺 /thumb.jpeg 的不完整地址，试一下去掉 /web */
  [src, full].forEach(u => {
    if (!u) return;
    const alt = u.replace('/web/bbs/', '/bbs/');
    if (alt !== u) push(alt);
    /* 再兜一层：给没有后缀的地址补 /thumb.jpeg */
    if (!/\.[a-z]{2,5}(\?|$)/i.test(u)) push(u.replace(/\/+$/, '') + '/thumb.jpeg');
  });
  const next = step + 1;
  if (next < cands.length){
    el.dataset.try = String(next);
    /* 换地址重试；onload 会把 opacity 还原 */
    el.onload = () => { try { el.style.opacity = ''; } catch(e){} };
    el.src = imgU(cands[next]);
    return;
  }
  if (!cands.length){
    /* V182 · 代理地址（/img?url=… 或 xhhimg）加载失败 → 把原始 URL 解码出来直接用 <img> 加载
       （<img> 不受 CORS 限制，很多时候直连能成） */
    if (!el.dataset.directTry){
      const curSrc = el.getAttribute('src') || '';
      const mm = /[?&]url=([^&#]+)/.exec(curSrc);
      if (mm){
        el.dataset.directTry = '1';
        try{
          const rawU = decodeURIComponent(mm[1]);
          if (/^https?:\/\//i.test(rawU)){
            el.onload = () => { try { el.style.opacity = ''; } catch(e){} };
            el.src = rawU;
            return;
          }
        }catch(e){}
      }
    }
    /* 没给 data-src/data-full：没有可换的候选地址。
       拿当前 src 去缓存重试一次，还是不行就立刻判失败并落首字占位，
       否则会永远卡在 opacity:0 的空圈。 */
    if (!el.dataset.retried){
      el.dataset.retried = '1';
      const orig = el.getAttribute('src') || '';
      setTimeout(() => {
        if (!el.isConnected || el.dataset.failed === '1') return;
        if (!orig){ el.dataset.failed = '1'; el.classList.add('img-broken'); makePh(el); return; }
        el.onload = () => { try { el.style.opacity = ''; } catch(e){} };
        el.src = orig + (orig.includes('?') ? '&' : '?') + '_r=' + Date.now();
      }, 600);
      return;
    }
    el.dataset.failed = '1';
    el.classList.add('img-broken');
    el.removeAttribute('src');
    try { el.style.opacity = ''; } catch(e){}
    makePh(el);
    return;
  }
  /* 候选地址都试过了，但失败很可能是瞬时的（代理抖动、上游限流）。
     先别判死刑：等 1.2 秒用原地址再试一次，还不行才标记失效。
     这样偶发失败能自愈，用户不用重新打开面板。 */
  if (!el.dataset.retried){
    el.dataset.retried = '1';
    setTimeout(() => {
      if (!el.isConnected || el.dataset.failed === '1') return;
      el.dataset.try = '0';
      el.onload = () => { try { el.style.opacity = ''; } catch(e){} };
      const first = cands[0] || '';
      if (first) el.src = imgU(first) + (first.includes('?') ? '&' : '?') + '_r=' + Date.now();
    }, 1200);
    return;
  }
  el.dataset.failed = '1';
  el.classList.add('img-broken');
  el.removeAttribute('src');
  try { el.style.opacity = ''; } catch(e){}
  makePh(el);
}
/* 分区图标彻底失败时，用分区名的首字占位，否则只剩一个空圈 */
function makePh(el){
  /* 分区标签（.pc-topic）图标加载失败：把 img 换成首字占位，而不是留一个空圈 */
  const tp = el && el.closest && el.closest('.pc-topic');
  if (tp && !tp.querySelector('.pc-topic-ph')){
    const nm = tp.dataset.tname || tp.textContent || '';
    const ch = String(nm || '·').trim().slice(0, 1) || '·';
    const ph = document.createElement('i');
    ph.className = 'pc-topic-ph';
    ph.textContent = ch;
    if (el.parentNode) el.parentNode.replaceChild(ph, el);
    return;
  }
  const ring = el.closest && el.closest('.chorus-opt .ring, .chorus-item .ring');
  if (ring && !ring.querySelector('.ph-char')){
    const opt = ring.closest('.chorus-opt, .chorus-item');
    const nm = opt ? (opt.querySelector('.nm, .name') || {}).textContent : '';
    const ch = String(nm || '·').trim().slice(0, 1) || '·';
    ring.innerHTML = '<span class="ph-char">' + esc(ch) + '</span>';
  }
}
window.imgFallback = imgFallback;

function mediaHtml(it){
  const thumbs = arr(it.thumbs);
  const fulls = arr(it.imgs);
  const list = (thumbs.length ? thumbs : fulls).slice(0,9);

  /* 视频帖：列表里直接给封面 + 播放键，点了就地换成 <video>，不用进详情 */
  const videoUrl = it.video_url || (it.video_info && it.video_info.url) || '';
  if (Number(it.has_video) === 1 && videoUrl){
    const cover = it.video_thumb || list[0] || '';
    /* 用视频真实宽高定比例。原来容器只有 min-height:180px，
       420 宽的列被压成 2.33:1，16:9 的视频两侧就留黑边、竖屏的更惨。
       video_info 里横竖都有 width/height（1920x1080、682x1244 都见过）。 */
    const vi = it.video_info || {};
    const vw = Number(vi.width) || 0;
    const vh = Number(vi.height) || 0;
    let ratioAttr = '';
    if (vw > 0 && vh > 0){
      let r = vw / vh;
      if (r > 2.4) r = 2.4;      /* 超宽收一下，别把卡片撑爆 */
      if (r < 0.5) r = 0.5;      /* 超高同理 */
      ratioAttr = ' style="aspect-ratio:' + r.toFixed(4) + '"';
    }
    const portrait = vw > 0 && vh > vw;
    return '<div class="pc-media one"><div class="pc-video' + (portrait ? ' portrait' : '') + '" data-vurl="' + esc(vidU(videoUrl, it.linkid || it.link_id)) + '"' +
      ' data-vposter="' + esc(cover) + '"' + ratioAttr + '>' +
      (cover ? '<img src="' + imgU(cover) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
      '<span class="pc-play"></span>' +
      (it.duration ? '<span class="pc-dur">' + esc(String(it.duration)) + '</span>' : '') +
      '</div></div>';
  }

  if(!list.length) return '';

  /* positions 是服务端算好的排版坐标：{imgs:[{top,left,width,height}], img_cnt}。
     两个用途：
       ① 多图时拿到真实列数（服务端按 left 递增排列，宽度相同就是等分列）；
       ② 单图/多图都能拿到宽高比，提前写进 aspect-ratio，
          图片下载完不会把下面的内容顶开（消除布局抖动）。 */
  const pos = it.positions || {};
  const posImgs = arr(pos.imgs);
  const posCnt = Number(pos.img_cnt) || posImgs.length || 0;
  /* 列数按张数定，保证最后一行不留孤位：
       2 张 → 2 列   3 张 → 3 列   4 张 → 2 列(2x2)
       5 张以上 → 3 列（3x2 / 3x3 都排得满） */
  const n = list.length;
  let cols = 0;
  if (n === 2) cols = 2;
  else if (n === 3) cols = 3;
  else if (n === 4) cols = 2;
  else if (n >= 5) cols = 3;
  const ratioOf = (i) => {
    const p = posImgs[i];
    if (!p || !p.width || !p.height) return '';
    const r = (p.width / p.height).toFixed(4);
    /* 只接受合理区间，避免服务端给异常值把卡片撑坏 */
    if (!(r > 0.2 && r < 5)) return '';
    return r;
  };

  /* data-src 管列表显示、data-full 管查看器。 */
  return `<div class="pc-media${list.length===1?' one':''}"${cols ? ` data-cols="${cols}"` : ''}>${
    list.map((u,i)=>{
      const full = originImg(fulls[i] || u);
      const animated = /\.gif$/i.test(full);
      /* 性能：gif 在列表里不再直接上原图。
         以前为了看到动效让 showSrc 指向原图，实测单个大 gif 能到 5MB+，
         一屏几张就吃掉好几 MB。现在列表用缩略图（静态首帧），
         原图地址留在 data-full，点开查看器或悬停时再换。 */
      const showSrc = u;
      const ar = list.length === 1 ? (it._ar || ratioOf(0)) : '';
      /* onerror 兜底：缩略图挂掉先换原图，原图也挂就标记为失效。
         实测有些老帖子的 thumbs 给的是 /web/bbs/xxx 这种缺 /thumb.jpeg
         后缀的不完整地址，源站直接 404。 */
      const liveCands = liveCandidatesFromThumb(u);
      const liveU = liveCands.length ? liveCands[0] : liveUrlFromThumb(full);
      if (liveU) queueLiveWarm(liveCands.length ? liveCands : [liveU]);
      const liveBadge = liveU ? '<span class="pc-live-badge" title="实况照片" aria-label="实况照片"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.1 2.5" stroke-linecap="round"/><circle cx="12" cy="12" r="5.1" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="12" cy="12" r="1.9" fill="currentColor" stroke="none"/></svg></span>' : '';
      return `<span class="pc-mcell"><img src="${imgU(showSrc)}" loading="lazy" decoding="async" data-src="${esc(showSrc)}" data-full="${esc(full)}"${animated?' data-anim="1"':''}${ar?` style="aspect-ratio:${ar};--ar:${ar}"`:''} data-try="0" onerror="imgFallback(this)" alt="">${liveBadge}</span>`;
    }).join('')}</div>`;
}
/* 搜索结果的标题/摘要带服务端高亮标记 <em>…</em>，
   esc() 之后会把它们转成 &lt;em&gt; 显示成字面量，这里再还原成真标签 */
function hlText(s){
  return esc(s || '')
    .replace(/&lt;em&gt;/gi, '<em>')
    .replace(/&lt;\/em&gt;/gi, '</em>');
}

/* ══ 给「只给了 userid」的条目补作者信息 ══════════════
   分区热点（/api/community_news）这类接口只返回 userid，
   没有 user 对象，卡片就渲染不出头像/昵称/等级/徽章。
   这里按 userid 去 /api/user 取 account_detail 补上，带内存缓存。 */
const __uInfoCache = new Map();

function uInfoFromDetail(ad){
  if (!ad) return null;
  return {
    userid: ad.userid,
    username: ad.username || '',
    avatar: ad.avatar || '',
    signature: ad.signature || '',
    level_info: ad.level_info || null,
    medals: arr(ad.medals),
    medal: arr(ad.medal)
  };
}

async function fetchUserInfo(uid){
  const key = String(uid || '');
  if (!key) return null;
  if (__uInfoCache.has(key)) return __uInfoCache.get(key);
  let info = null;
  try{
    const d = await get('/api/user?userid=' + encodeURIComponent(key), 12000);
    const r = (d && d.result) || {};
    info = uInfoFromDetail(r.account_detail || r.detail || r);
  }catch(e){ info = null; }
  __uInfoCache.set(key, info);
  return info;
}

/* 并发 6 路补全，缺失的用户信息写回 item.user */
async function hydrateUsers(items){
  const need = [];
  arr(items).forEach(it => {
    if (!it) return;
    const u = it.user;
    if (u && (u.username || u.avatar)) return;      // 已经有作者信息
    const uid = it.userid || (u && u.userid);
    if (uid) need.push({ it, uid: String(uid) });
  });
  if (!need.length) return items;
  const uniq = [...new Set(need.map(x => x.uid))];
  const CONC = 6;
  for (let i = 0; i < uniq.length; i += CONC){
    await Promise.all(uniq.slice(i, i + CONC).map(uid => fetchUserInfo(uid)));
  }
  need.forEach(({ it, uid }) => {
    const info = __uInfoCache.get(uid);
    if (info) it.user = Object.assign({}, info, it.user && it.user.userid ? it.user : {});
  });
  return items;
}




const ICON_ART_SVG = '<svg class="pc-ki" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3.8h7.2L18 7.6V20.2H7z"/><path d="M14.2 3.8v3.8H18"/><path d="M9.8 12.4h5.4M9.8 16h3.8"/></svg>';
const ICON_VID_SVG = '<svg class="pc-ki" viewBox="0 0 24 24" fill="currentColor"><path d="M8.4 5.6a1 1 0 0 1 1.52-.85l9.4 5.5a1.7 1.7 0 0 1 0 2.94l-9.4 5.5A1 1 0 0 1 8.4 17.8z"/></svg>';
function card(it, idx=0){
  const u=it.user||{};
  /* 发布时间/更新时间：不同接口字段名不一致，这里统一兜底 */
  const cAt = it.create_at || it.create_time || it.publish_time || it.timestamp || 0;
  const mAt = it.modify_at || it.update_time || it.modified_at || 0;
  const topics=arr(it.topics).slice(0,3);
  arr(it.topics).forEach(t=>{
    const id=t.topic_id||t.id||t.name; if(!id) return;
    const c=topicCount.get(id)||{id,name:t.name||'',n:0}; c.n++; topicCount.set(id,c);
  });
  return `<article class="post-card" data-id="${it.linkid}" data-t="${cAt||0}" data-m="${mAt||0}" data-like="${it.link_award_num||0}" data-cmt="${it.comment_num||0}" style="animation-delay:${Math.min(idx,8)*28}ms">
    <div class="pc-head">
      ${u.avatar?`<img class="pc-avatar" src="${imgU(u.avatar)}" loading="lazy" decoding="async" onerror="imgFallback(this)">`:'<div class="pc-avatar"></div>'}
      <span class="pc-author" data-user="${u.userid||it.userid||''}">${esc(u.username||'')}</span>${(() => {
        /* 等级牌：level_info.level */
        const lv = (u.level_info && u.level_info.level) || u.level || 0;
        const lvHtml = lv ? (levelBadge(lv) || '') : '';
        /* 认证 / 勋章：medals 里 achieved=1 的才算真拿到。
           不做类型过滤，优先展示「个人认证」（medal_id=31），
           没有就取第一个已获得的勋章。 */
        const got = arr(u.medals).filter(m => m && Number(m.achieved) === 1 && m.img_url);
        const badge = got.find(m => Number(m.medal_id) === 31) || got[0];
        const bHtml = badge
          ? '<img class="pc-cert" src="' + imgU(badge.img_url) + '" loading="lazy" alt="" title="' +
            esc(String(badge.name || '认证')) + '" onerror="imgFallback(this)">'
          : '';
        /* 顺序：认证徽章在前，等级牌在后 */
        return (lvHtml || bHtml) ? '<span class="pc-author-tags">' + bHtml + lvHtml + '</span>' : '';
      })()}
      <span class="pc-time">发布于${ts(cAt)}${mAt && mAt > cAt ? ` · 更新于${ts(mAt)}` : ''}</span>
      ${it.ip_location?`<span class="pc-ip">${esc(it.ip_location)}</span>`:''}
      ${it.has_video?'<span class="pc-kind video">视频</span>':(Number(it.link_tag)===11||Number(it.is_article)===1?'<span class="pc-kind art">文章</span>':'')}
    </div>
    <h2 class="pc-title">${emojiText(hlText(it.title||it.description||'无标题'))}</h2>
    ${it.title&&it.description?`<div class="pc-desc">${emojiText(hlText(it.description))}</div>`:''}
    ${mediaHtml(it)}
    <div class="pc-bottom">
    ${topics.length?`<div class="pc-topics">${topics.map(t=>{
      const pic = t.pic || t.pic_url || t.small_pic_url || TOPIC_ICONS[t.name] || '';
      return `<span class="pc-topic" data-topic="${t.topic_id||''}" data-tname="${esc(t.name)}">` +
        (pic
          ? `<img src="${imgU(pic)}" loading="lazy" alt="" onerror="imgFallback(this)">`
          : `<i class="pc-topic-ph">${esc((t.name || '·').slice(0, 1))}</i>`) +
        `<span class="pc-tname">` + esc(t.name).replace(/(\d+)/g, '<span class="pc-tnum">$1</span>') + `</span>` + `</span>`;
    }).join('')}</div>`:'<div class="pc-topics"></div>'}
    <div class="pc-foot">
      <span class="pc-like" data-like="${esc(String(it.linkid||it.link_id||''))}"><i class="hbi hbi-like">&#xE995;</i> <b>${it.link_award_num||0}</b></span><span class="pc-fav" data-fav="${esc(String(it.linkid||it.link_id||''))}" data-n="${Number(it.favour_count)||0}"><i class="hbi hbi-star">&#xE9F2;</i> <b>${it.favour_count||0}</b></span><span class="pc-stat"><i class="hbi hbi-comment">&#xE970;</i> <b>${it.comment_num||0}</b></span>${it.share_url?`<span class="pc-share" data-share="${esc(it.share_url)}" title="复制分享链接"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg></span>`:''}
    </div>
    </div>
  </article>`;
}

/* ── 社区分区（推荐 + 已选分区，按点击频率排序）──── */
let allTopics = [];                       // 全量分区缓存
let chorusReady = false;
let freq = {};                            // {topicId: 点击次数}
try { freq = JSON.parse(localStorage.getItem('xhh.freq') || '{}'); } catch(e){ freq = {}; }
/* 分区在条上的顺序 = 加入顺序。之前按点击次数排，会导致加一个分区它跳到中间去，
   和「只在末尾增删」的交互冲突。 */
let topicOrder = [];
try { topicOrder = JSON.parse(localStorage.getItem('xhh.order') || '[]'); } catch(e){ topicOrder = []; }
if (!Array.isArray(topicOrder)) topicOrder = [];
const saveFreq = () => {
  localStorage.setItem('xhh.freq', JSON.stringify(freq));
  localStorage.setItem('xhh.order', JSON.stringify(topicOrder));
};
/* 老数据没有 order 的，按现有 key 补一份，保证不丢分区 */
(function migrateOrder(){
  let changed = false;
  Object.keys(freq).forEach(id => {
    if (!topicOrder.includes(String(id))) { topicOrder.push(String(id)); changed = true; }
  });
  topicOrder = topicOrder.filter(id => freq[id]);
  if (changed) saveFreq();
})();

function addTopicOrder(id){
  id = String(id);
  if (!freq[id]) { freq[id] = 1; topicOrder.push(id); }
  else freq[id]++;
  saveFreq();
}
function removeTopicOrder(id){
  id = String(id);
  delete freq[id];
  topicOrder = topicOrder.filter(x => x !== id);
  saveFreq();
}

async function loadAllTopics(){
  if (allTopics.length) return allTopics;
  try{
    /* 优先用「我订阅的分区」，它带 small_pic_url 图标，而且顺序就是用户自己的 */
    let subs = [];
    try {
      const sd = await get('/api/subtopics');
      subs = arr(sd.topics).filter(t => t && t.id);
    } catch (e) { subs = []; }
    if (subs.length){
      allTopics = subs.map(t => ({ id: String(t.id), name: String(t.name || ''), pic: t.pic || t.pic_url || t.small_pic_url || '', alt: t.pic_alt || t.pic_url || '' }));
      chorusReady = true;
      return allTopics;
    }
    const d = await get('/api/topics'); const r = d.result || {};
    const obj = v => v && typeof v === 'object';
    let list = [];
    arr(r.categories).forEach(c => { if (obj(c)) arr(c.topics || c.list).forEach(t => obj(t) && list.push(t)); });
    if (!list.length){
      const hot = r.latest_hot_topics;
      if (Array.isArray(hot)) list = hot.filter(obj);
      else if (obj(hot)) list = arr(hot.children).filter(obj);
    }
    const push = v => { if (Array.isArray(v)) v.forEach(t => obj(t) && list.push(t));
      else if (obj(v)) arr(v.children || v.list).forEach(t => obj(t) && list.push(t)); };
    push(r.recommend_for_user_topics);
    const seen = new Set();
    allTopics = list.filter(t => {
      if (!obj(t)) return false;
      const id = t.topic_id || t.id;
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return { id: String(id), name: String(t.name || t.topic_name || ''),
               pic: t.pic_url || t.small_pic_url || t.icon || '' } && true;
    }).map(t => ({
      id: String(t.topic_id || t.id),
      name: String(t.name || t.topic_name || ''),
      pic: t.small_pic_url || t.pic_url || t.icon || '',
      alt: t.pic_url || ''
    }));
    chorusReady = true;
  }catch(e){ console.warn('分区加载失败', e); }
  return allTopics;
}

function pickedTopics(){
  /* 严格按加入顺序返回，增删只会发生在末尾 */
  const ids = topicOrder.filter(id => freq[id]);
  Object.keys(freq).forEach(id => { if (!ids.includes(String(id))) ids.push(String(id)); });
  return ids.map(id => allTopics.find(t => t.id === String(id))).filter(Boolean);
}

/* 推荐流快照：进分区时存，返回时贴回，避免重新请求 */
let feedsSnap = null;

function showBackFeeds(on){
  const b = $('#backFeeds');
  if (b) b.hidden = !on;
}

/* 分区返回：栈里有上一级分区就退回去，否则回推荐流 */
function navBackCommunity(){
  const stack = window.__navStack || [];
  const prev = stack.pop();
  if (prev && prev.type === 'community' && prev.id){
    window.__restoring = true;
    openCommunity(prev.id, prev.name || '', null, false)
      .then(() => {
        if (prev.scroll){
          const sc = document.querySelector('.scroller') || document.scrollingElement;
          if (sc){
            if (typeof window.setScrollInstant === 'function') window.setScrollInstant(sc, prev.scroll);
            else sc.scrollTop = prev.scroll;
          }
        }
      })
      .catch(()=>{})
      .finally(() => { window.__restoring = false; });
    return;
  }
  if (prev && prev.type === 'searchTopic'){
    sQ = prev.q || '';
    sType = 'topic';
    window.__sTypeChip = '';
    window.__sLastSQ = null;
    switchTab('scontent');
    return;
  }
  if (prev) stack.push(prev);
  backToFeeds();
}

function backToFeeds(){
  const stageEl = $('#stage');
  const snap = feedsSnap;
  feedsSnap = null;
  showBackFeeds(false);
  setChorusActive(null);
  const cw = $('#chorusWrap');
  if (cw) cw.hidden = false;
  $('#headTabs').innerHTML = '';
  if (snap && stageEl){
    state = { tab:'feeds', offset: snap.offset || 0, loading:false, done:false,
              communityId:null, communityName:'', lastval: snap.lastval || null, sort:'' };
    $('#feedTitle').textContent = '推荐';
    $('#feedSub').textContent = snap.sub || '';
    /* V137 · 回推荐也走 switchStage 的淡出+淡入过渡（之前直接 innerHTML 贴回快照 → 没有任何动画） */
    switchStage((box) => {
      box.innerHTML = snap.html;
      /* 回到离开时的滚动位置（瞬移，不能走 .scroller 的 scroll-behavior:smooth） */
      const sc = document.querySelector('.scroller') || document.scrollingElement;
      if (sc) setScrollInstant(sc, snap.scrollTop || 0);
    });
  } else {
    switchTab('feeds');
  }
}

/* 收藏数懒加载：列表接口不返回 favour_count，只能逐条问。
   用 IntersectionObserver 在卡片快进视口时才取，带缓存 + 并发上限 2，
   避免一屏 10 条同时打 10 个详情请求。 */
/* 收藏时间本地账本：/bbs/web/profile/favours 只给 create_at/modify_at，
   没有「收藏时间」，而且列表是按 modify_at 排的。
   所以在这里记下「我什么时候收藏的」，收藏页排序时优先用它 ——
   在本应用里刚收藏的会立刻排到最前面。 */
const FAVTIME_KEY = 'xhh.favTime';
function favTimeMap(){
  try { return JSON.parse(localStorage.getItem(FAVTIME_KEY) || '{}') || {}; }
  catch(e){ return {}; }
}
function favTimeSet(id, on){
  const m = favTimeMap();
  if (on) m[String(id)] = Date.now();
  else delete m[String(id)];
  try { localStorage.setItem(FAVTIME_KEY, JSON.stringify(m)); } catch(e){}
}

const favCache = new Map();
const favQueue = [];
let favRunning = 0;
let favObs = null;

function favPaint(el, id){
  if (!el || !el.isConnected) return;
  const v = favCache.get(id);
  if (v == null) return;
  const count = (typeof v === 'object') ? v.count : v;
  const faved = (typeof v === 'object') && v.faved;
  el.innerHTML = '<i class="hbi hbi-star">&#xE9F2;</i><b>' + count + '</b>';
  /* 用接口的 is_favour 恢复已收藏状态，刷新后不会丢 */
  el.classList.toggle('on', !!faved);
  /* 顺手把「文章」标识贴到标题行（列表接口没有 is_article，只能借详情）。
     已经有「视频」标识的就不再贴文章 —— 视频优先。 */
  const isArticle = (typeof v === 'object') && v.article;
  const card = el.closest('.post-card, .ac');   /* 动态/收藏/历史用的是 .ac */
  /* 历史接口的作者/摘要/封面常为空，用详情里的值补上（只补空缺） */
  if (card && typeof v === 'object' && card.classList.contains('ac')){
    if (v.name){
      const nm = card.querySelector('.ac-name');
      if (nm && !nm.textContent.trim()) nm.textContent = v.name;
    }
    if (v.avatar){
      const av = card.querySelector('.ac-av');
      if (av && av.tagName !== 'IMG'){
        const im = document.createElement('img');
        im.className = 'ac-av';
        im.loading = 'lazy';
        im.src = imgU(v.avatar);
        im.alt = '';
        av.replaceWith(im);
      }
    }
    if (v.desc){
      const main = card.querySelector('.ac-main');
      if (main && !main.querySelector('p')){
        const pEl = document.createElement('p');
        pEl.innerHTML = emojiText(esc(String(v.desc).slice(0, 90)));
        main.appendChild(pEl);
      }
    }
    /* 历史接口 topics 为空，分区标签从详情补 */
    if (v.topic){
      const foot = card.querySelector('.ac-foot');
      if (foot && !foot.querySelector('.ac-tag')){
        const sp = document.createElement('span');
        sp.className = 'ac-tag';
        sp.innerHTML = (v.topicPic
          ? '<img src="' + imgU(v.topicPic) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
          esc(v.topic);
        foot.appendChild(sp);
      }
    }
    if (v.thumb){
      const bodyEl = card.querySelector('.ac-body');
      if (bodyEl && !bodyEl.querySelector('.ac-thumb')){
        const im = document.createElement('img');
        im.className = 'ac-thumb';
        im.loading = 'lazy';
        im.src = imgU(v.thumb);
        im.alt = '';
        bodyEl.appendChild(im);
      }
    }
  }
  /* 历史/收藏接口的点赞评论常是 0，用详情里的真实值补上 */
  if (card && typeof v === 'object'){
    const stats = card.querySelectorAll('.ac-stat');
    if (stats.length >= 2){
      const fix = (el2, val) => {
        const b = el2 && el2.querySelector('b');
        if (b && val > 0 && b.textContent.trim() === '0') b.textContent = String(val);
      };
      fix(stats[0], v.up);
      fix(stats[1], v.comment);
    }
  }
  /* 用详情里的真实时间覆盖列表时间 —— 分区列表的 create_at 是活跃时间 */
  if (card && typeof v === 'object' && v.created > 0){
    /* .ac 卡片的时间在 .ac-time，帖子卡片在 .pc-time */
    const timeEl = card.querySelector('.pc-time') || card.querySelector('.ac-time');
    if (timeEl){
      timeEl.textContent = '发布于' + ts(v.created) +
        (v.modified && v.modified > v.created ? ' · 更新于' + ts(v.modified) : '');
    }
    /* 更新时间已经拼进 .pc-time，这里只清理旧版遗留的独立 .pc-edited 元素 */
    const stale = card.querySelector('.pc-edited');
    if (stale) stale.remove();
  }
  if (isArticle && card && !card.querySelector('.pc-kind')){
    const head = card.querySelector('.pc-head');
    if (head){
      const sp = document.createElement('span');
      sp.className = 'pc-kind art';
      sp.textContent = '文章';
      sp.title = '长文，点开看完整排版';
      head.appendChild(sp);
    }
  }
}

function favPump(){
  while (favRunning < 3 && favQueue.length){
    const job = favQueue.shift();
    const id = job.id;
    if (favCache.has(id)){ favPaint(job.el, id); continue; }
    favRunning++;
    get('/api/favcount?link_id=' + encodeURIComponent(id))
      .then(d => {
        favCache.set(id, {
        count: Number((d && d.count) || 0),
        faved: Number((d && d.faved) || 0),   /* 已收藏状态，刷新后靠它恢复 .on */
        article: Number((d && d.article) || 0),
        created: Number((d && d.created) || 0),
        modified: Number((d && d.modified) || 0),
        up: Number((d && d.up) || 0),
        comment: Number((d && d.comment) || 0),
        avatar: (d && d.avatar) || '',
        name: (d && d.name) || '',
        desc: (d && d.desc) || '',
        thumb: (d && d.thumb) || '',
        topic: (d && d.topic) || '',
        topicPic: (d && d.topic_pic) || ''
      });
        favPaint(job.el, id);
      })
      .catch(() => {
        /* 失败也要落地一个值并重绘，否则这条卡片会一直停在「只有星标没有数字」 */
        if (!favCache.has(id)) favCache.set(id, { count: 0, article: 0 });
        favPaint(job.el, id);
      })
      .finally(() => { favRunning--; favPump(); });
  }
}

/* 登录/退出后：收藏数和文章标识都依赖登录态，
   必须清缓存 + 清掉 data-watched 标记，让已渲染的卡片重新取一次 */
function resetFavour(){
  favCache.clear();
  favQueue.length = 0;
  favRunning = 0;
  document.querySelectorAll('.pc-fav[data-fav]').forEach(el => {
    delete el.dataset.watched;
    const card = el.closest('.post-card');
    if (card) card.querySelectorAll('.pc-kind').forEach(k => k.remove());
  });
  try { watchFavour(); } catch(e){}
}
window.resetFavour = resetFavour;

/* 列表卡片的收藏星标：点它应该是收藏/取消收藏，
   而不是因为冒泡到 .post-card 而打开帖子。
   用一次性全局委托处理，避免每次渲染重复绑。 */
let favClickBound = false;
function bindFavClick(){
  if (favClickBound) return;
  favClickBound = true;
  document.addEventListener('click', async (e) => {
    const el = e.target.closest && e.target.closest('.pc-fav[data-fav]');
    if (!el) return;
    e.stopPropagation();          /* 关键：别让卡片跳转 */
    e.preventDefault();
    const id = el.dataset.fav;
    if (!id || el.dataset.busy === '1') return;
    el.dataset.busy = '1';
    const on = !el.classList.contains('on');
    /* 先播动画再等接口：点下去立刻有反馈，不用等网络 */
    el.classList.toggle('on', on);
    if (typeof playPop === 'function') playPop(el);
    try{
      const r = await get('/api/favour?linkid=' + encodeURIComponent(id) + '&ftype=' + (on ? '1' : '2'));
      if (r && (r.status === 'ok' || r.result)){
        el.classList.toggle('on', on);
        const bEl = el.querySelector('b') || el.querySelector('span');
        let favBase = 0;
        if (bEl){
          const n = Number(String(bEl.textContent).replace(/[^\d]/g, '')) || 0;
          favBase = n;
          bEl.textContent = String(Math.max(0, n + (on ? 1 : -1)));
        }
        if (typeof window.toast === 'function') toast(on ? '已收藏' : '已取消收藏');
        favTimeSet(id, on);
        if (favCache) favCache.delete(id);
        try { ovSet(id, { fav: on ? 1 : 0, favCount: Math.max(0, favBase + (on ? 1 : -1)) }); applyStatOverride(id); refreshPostStats(id, el.closest('.post-card'), { fav: on ? 1 : 0, favBase: favBase }); } catch(e){}
      } else {
        el.classList.toggle('on', !on);   /* 回滚 */
        if (typeof window.toast === 'function') toast('收藏失败');
      }
    }catch(err){
      el.classList.toggle('on', !on);     /* 回滚 */
      if (typeof window.toast === 'function') toast('收藏失败');
    }finally{
      delete el.dataset.busy;
    }
  }, true);   /* 捕获阶段，抢在卡片委托之前 */
}

function watchFavour(){
  try { bindFavClick(); } catch(e){}
  if (!favObs){
    favObs = new IntersectionObserver(es => {
      es.forEach(en => {
        if (!en.isIntersecting) return;
        const el = en.target;
        favObs.unobserve(el);
        const id = el.dataset.fav;
        if (!id) return;
        if (favCache.has(id)){ favPaint(el, id); return; }
        /* 队列里已有同一个 link 就不重复排（watchFavour 会被多次调用） */
        if (favQueue.some(j => j.id === id)){ return; }
        favQueue.push({ el, id });
        favPump();
      });
    }, { rootMargin: '900px 0px' });   /* 提前 900px 预取，滚到时数据已就绪 */
  }
  /* 首批卡片直接入队，不等 IntersectionObserver */
  [...document.querySelectorAll('.pc-fav[data-fav]:not([data-watched])')].slice(0, 6).forEach(el => {
    el.dataset.watched = '1';
    const id = el.dataset.fav;
    if (!id || favQueue.some(j => j.id === id)) return;
    favQueue.push({ el, id });
  });
  favPump();
  document.querySelectorAll('.pc-fav[data-fav]:not([data-watched])').forEach(el => {
    el.dataset.watched = '1';
    if (favCache.has(el.dataset.fav)) favPaint(el, el.dataset.fav);
    else favObs.observe(el);
  });
}

/* 分区格子 / 更多按钮的点击绑定（增量更新时复用） */
function bindChorusItem(el){
  const box = document.querySelector('#chorus');
  if (!box || el.dataset.bound) return;
  el.dataset.bound = '1';
  el.onclick = () => {
    box.querySelectorAll('.chorus-item').forEach(x => x.classList.remove('on'));
    const mb = box.querySelector('#chorusMore') || (box.parentElement && box.parentElement.querySelector('#chorusMore'));
    if (mb) mb.classList.remove('on');
    el.classList.add('on');
    if (el.dataset.all){
      /* 有快照就贴回原样（不重新请求、不丢滚动位置），没有才真正切页 */
      if (feedsSnap) { backToFeeds(); }
      else { switchTab('feeds'); }
      return;
    }
    const id = el.dataset.cid;
    if (!id) return;
    addTopicOrder(id);
    openCommunity(id, el.dataset.cname);
  };
}


/* 分区栏：按可用宽度裁剪显示数量，放不下的隐藏（仍可用「更多」挑选） */
function trimChorus(keep){
  const box = document.querySelector('#chorus');
  if (!box) return;
  /* 有 chip 正在折叠/进场动画中就先不动，等动画自己收尾（避免动画中途被裁掉 → 卡一下） */
  if (box.querySelector('.chorus-item.v2-collapse')) return;
  const items = [...box.querySelectorAll('.chorus-item:not(.leaving)')];
  if (!items.length) return;
  items.forEach(el => el.classList.remove('v2-hide'));
  const wrap = box.parentElement || box;
  const more = wrap.querySelector('#chorusMore');
  const badge = more && more.querySelector('.cm-n');
  if (badge){ badge.textContent = ''; badge.classList.remove('on'); }
  const fit = () => box.scrollWidth <= (wrap.clientWidth - (more ? more.offsetWidth + 8 : 0)) + 2;
  const hideList = [];
  const hideOne = (i) => {
    const el = items[i];
    if (!el || el === keep || el.classList.contains('v2-hide')) return false;
    const w = Math.round(el.getBoundingClientRect().width);
    el.classList.add('v2-hide');
    hideList.push([el, w]);
    return true;
  };
  const apply = () => {
    const n = items.filter(el => el.classList.contains('v2-hide')).length;
    if (badge){ badge.textContent = n ? String(n) : ''; badge.classList.toggle('on', n > 0); }
    if (more) more.title = n ? ('还有 ' + n + ' 个分区，点开可选择') : '更多分区';
  };
  for (let i = items.length - 1; i >= 1; i--){
    if (fit()) break;
    hideOne(i);
  }
  apply();
  for (let k = 0; k < 6 && !fit(); k++){
    for (let i = items.length - 1; i >= 1; i--){
      if (hideOne(i)) break;
    }
    apply();
  }
  /* 被裁掉的 chip：先折叠收起（宽度→0 + 淡出），动画结束再 display:none */
  hideList.forEach(([el, w]) => {
    el.classList.remove('v2-hide');
    el.style.setProperty('--w', w + 'px');
    el.classList.add('v2-collapse');
    void el.offsetWidth;
    requestAnimationFrame(() => el.classList.add('v2-collapse-go'));
    setTimeout(() => {
      el.classList.remove('v2-collapse', 'v2-collapse-go');
      el.style.removeProperty('--w');
      el.classList.add('v2-hide');
    }, 340);
  });
}
window.trimChorus = trimChorus;


function bindChorusMore(btn){
  if (!btn || btn.dataset.bound) return;
  btn.dataset.bound = '1';
  btn.onclick = (e) => {
    e.stopPropagation();
    const box = document.querySelector('#chorus');
    if (box) box.querySelectorAll('.chorus-item').forEach(x => x.classList.remove('on'));
    btn.classList.add('on');
    openChorusPicker();
  };
}

function chorusItemEl(t){
  const el = document.createElement('div');
  el.className = 'chorus-item';
  el.dataset.cid = String(t.id);
  el.dataset.cname = t.name || '';
  el.title = t.name || '';
  /* 起始态交给 .entering 的 CSS（宽度 auto!important 会压过内联 width，所以不能再写内联） */
  const pic = t.pic || t.pic_url || t.small_pic_url || '';
  el.innerHTML = '<span class="ring">' +
    (pic ? '<img src="' + imgU(pic) + '" data-src="' + esc(pic) + '"' + (t.alt && t.alt !== pic ? ' data-full="' + esc(t.alt) + '"' : '') + ' loading="lazy" alt="" onerror="imgFallback(this)">' : esc((t.name || '').slice(0, 1))) +
    '</span><span class="name">' + esc(t.name || '') + '</span>';
  return el;
}

/* 进场：先量自然宽度 → 落到 width:0 起点 → 下一帧弹性展开到 var(--w)（iOS 风格） */
function growChorusItem(el){
  try{
    /* 新建的 chip 已经以"最终宽度"挂在 DOM 里 → 现在算出的可见集合就是最终布局；
       把挤不下的尾部 chip 用折叠动画收掉，新 chip 再展开，两边同时过渡，不会在动画末尾突然跳一下 */
    try { trimChorus(el); } catch(e){}
    const w = Math.round(el.getBoundingClientRect().width) || 80;
    el.style.setProperty('--w', w + 'px');
    el.classList.add('entering');
    void el.offsetWidth;                       /* 先把起点态落下去（同一帧内，不会闪） */
    requestAnimationFrame(() => {
      el.classList.add('entering-go');
      setTimeout(() => {
        el.classList.remove('entering', 'entering-go');
        el.style.removeProperty('--w');
      }, 420);
    });
  }catch(e){}
}

/* 分区栏能放几个：一格 64 + 间距 12，推荐和「更多」各占一格。
   宽度直接读 .chorus 自己的 clientWidth（布局后的真实宽度）。
   注意：分区栏隐藏时 clientWidth 是 0，这时要退回外层宽度估算，
   否则容量会被算成很小的值（之前 fallback 到 9，直接卡成只能放 7 个）。 */
/* 分区 chip 宽度：左右 padding 20 + 圆图标 26 + 间距 7 + 名字实测宽 + 边框 2 */
const __cwCache = new Map();
function chorusTextWidth(name){
  const k = String(name || '');
  if (__cwCache.has(k)) return __cwCache.get(k);
  let w;
  try{
    if (!window.__cMeet) window.__cMeet = document.createElement('canvas').getContext('2d');
    window.__cMeet.font = '12.5px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
    w = Math.min(window.__cMeet.measureText(k).width, 110);
  }catch(e){ w = Math.min(k.length * 12.5, 110); }
  __cwCache.set(k, w);
  return w;
}
function chorusChipW(t){
  return 20 + 26 + 7 + chorusTextWidth(t && t.name) + 2;
}
function chorusAvailWidth(){
  const box = document.querySelector('#chorus');
  const wrap = box && box.parentElement;
  const more = wrap && wrap.querySelector('#chorusMore');
  const w = wrap ? wrap.clientWidth : Math.max(600, (window.innerWidth || 1200) - 160);
  return Math.max(120, w - (more ? (more.offsetWidth || 96) : 96) - 8 - 6);
}
function chorusFitsAll(list){
  const avail = chorusAvailWidth();
  let used = 86;   /* 「推荐」固定占位 */
  for (const t of list){ used += chorusChipW(t) + 8; if (used > avail) return false; }
  return true;
}
function chorusCapacity(){
  const avail = chorusAvailWidth();
  const list = pickedTopics().slice(0, 60);
  let used = 86, n = 0;
  for (const t of list){
    const w = chorusChipW(t) + 8;
    if (used + w > avail) break;
    used += w; n++;
  }
  return Math.max(1, n);
}

let __chorusBoot = true;
setTimeout(function(){ __chorusBoot = false; }, 1500);

async function renderChorus(){
  const box = document.querySelector('#chorus');
  if (!box) return;
  /* 首次渲染前先摆骨架，否则分区数据没回来时这里只剩一条空边（很难看） */
  if (!box.querySelector('.chorus-item')){
    box.innerHTML = Array.from({ length: 8 }, () =>
      '<div class="chorus-skel"><span class="r"></span><span class="n"></span></div>').join('');
  }
  await loadAllTopics();
  box.querySelectorAll('.chorus-skel').forEach(el => el.remove());

  /* 不再按宽度截断分区：多了就横向滚动（chorus 自己 overflow-x:auto） */
  const all = pickedTopics();
  const picked = all.slice(0, 60);
  const wantIds = picked.map(t => String(t.id));

  /* 保证「推荐」和「更多」两个锚点一直在 */
  if (!box.querySelector('.chorus-item[data-all]')){
    const rec = document.createElement('div');
    rec.className = 'chorus-item on';
    rec.dataset.all = '1';
    /* 小火花：四角星 + 两个散点，比原来的字体图标更轻盈 */
    const SPARK = '<svg viewBox="0 0 24 24" fill="none" class="spark-ic">' +
      '<path d="M11 3.2c.32-.9 1.68-.9 2 0l1.46 4.12a4 4 0 0 0 2.42 2.42L21 11.2c.9.32.9 1.68 0 2l-4.12 1.46a4 4 0 0 0-2.42 2.42L13 21.2c-.32.9-1.68.9-2 0l-1.46-4.12a4 4 0 0 0-2.42-2.42L3 13.2c-.9-.32-.9-1.68 0-2l4.12-1.46a4 4 0 0 0 2.42-2.42L11 3.2Z" fill="url(#sparkGrad)"/>' +
      '<circle cx="19.4" cy="4.2" r="1.15" fill="#8ac6ff" opacity=".9"/>' +
      '<circle cx="5" cy="18.6" r=".85" fill="#8ac6ff" opacity=".7"/>' +
      '</svg>';
    rec.innerHTML = '<span class="ring">' + SPARK + '</span>' +
                    '<span class="name">推荐</span>';
    box.insertBefore(rec, box.firstChild);
    bindChorusItem(rec);
  }
  /* 「更多」放在滚动区外面（.chorus-wrap 右侧），分区再多也永远可见 */
  const wrapEl = box.parentElement || box;
  let moreBtn = wrapEl.querySelector('#chorusMore') || box.querySelector('#chorusMore');
  if (!moreBtn){
    moreBtn = document.createElement('button');
    moreBtn.className = 'chorus-more';
    moreBtn.id = 'chorusMore';
    moreBtn.title = '更多分区';
    moreBtn.innerHTML = '<span class="mglyph"><svg class="ic"><use href="#i-grid"/></svg></span><span>更多</span><span class="cm-n"></span>';
  }
  if (moreBtn.parentElement !== wrapEl) wrapEl.appendChild(moreBtn);
  bindChorusMore(moreBtn);

  /* FLIP 起点：把每一格现在的横向位置记在 dataset 上 */
  box.querySelectorAll('.chorus-item, .chorus-more').forEach(el => {
    el.dataset.px = el.getBoundingClientRect().left;
  });

  /* 1) 不再需要的分区：滑出（宽度收到 0 + 缩淡），动画结束再移除 */
  const cur = new Map();
  box.querySelectorAll('.chorus-item[data-cid]').forEach(el => cur.set(el.dataset.cid, el));
  cur.forEach((el, cid) => {
    if (wantIds.includes(cid)) return;
    if (el.classList.contains('leaving')) return;
    /* 记下当前宽度做起点 → 宽度收到 0 的 iOS 风格退出动画 */
    const w = Math.round(el.getBoundingClientRect().width || 80);
    el.style.setProperty('--w', w + 'px');
    el.classList.add('leaving');
    void el.offsetWidth;
    requestAnimationFrame(() => el.classList.add('leaving-go'));
    setTimeout(() => { el.remove(); try { trimChorus(); } catch(e){} }, 360);
  });

  /* 2) 只处理新增：已存在的分区一律不动。
     之前对每个 picked 都 insertBefore，等于把整条重新插一遍，
     元素被反复移出再插入 —— 这就是增删时其他分区"闪一下"的原因。 */
  picked.forEach(t => {
    const cid = String(t.id);
    if (cur.has(cid)) return;
    const el = chorusItemEl(t);
    box.appendChild(el);
    bindChorusItem(el);
    /* 启动阶段（前 1.5s）直接以最终宽度出现，不跑 width 过渡动画 —— 启动不卡一下 */
    if (!__chorusBoot) growChorusItem(el);
  });
  /* 增删都靠 width 过渡推开邻居，不再跑 FLIP —— 那会强制同步布局，
     和 width 动画抢同一帧，表现就是一顿一顿的。 */
  requestAnimationFrame(() => { try { trimChorus(); } catch(e){} });
}

/* FLIP 第二段：老格子从旧位置滑到新位置 */
function layoutChorus(){
  const box = document.querySelector('#chorus');
  if (!box) return;
  box.querySelectorAll('.chorus-item, .chorus-more').forEach(el => {
    if (el.classList.contains('entering') || el.classList.contains('leaving')) return;
    if (!el.dataset.px) return;
    const prev = Number(el.dataset.px);
    const now = el.getBoundingClientRect().left;
    const dx = prev - now;
    if (Math.abs(dx) < 1) return;
    el.style.animation = 'none';
    el.style.transform = 'translateX(' + dx + 'px)';
    void el.offsetWidth;
    el.style.transition = 'transform .3s var(--ease-out)';
    el.style.transform = '';
  });
}

function setChorusActive(cid){
  const box = document.querySelector('#chorus');
  if (!box) return;
  box.querySelectorAll('.chorus-item').forEach(x => {
    x.classList.toggle('on', cid ? x.dataset.cid === String(cid) : !!x.dataset.all);
  });
}

/* ── 分区选择面板 ─────────────────────────────────── */
async function openChorusPicker(){
  $('#chorusModal').classList.add('show');
  const body = $('#chorusBody');
  body.innerHTML = '<div class="spinner"></div>';
  await loadAllTopics();
  const sorted = [...allTopics].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  if (!sorted.length){ body.innerHTML = '<div class="empty">没有拿到分区列表</div>'; return; }

  const cap = chorusCapacity();
  const tip = $('#chorusHint');

  const qEl = $('#chorusQuery');
  const qClear = $('#chorusQueryClear');
  let searchResults = null;      /* null = 显示全部；数组 = 显示搜索结果 */

  const onOptClick = (el) => {
    const id = el.dataset.cid;
    if (freq[id]){
      removeTopicOrder(id);
    } else {
      const cand = allTopics.find(x => String(x.id) === String(id))
        || (searchResults || []).find(x => String(x.id) === String(id))
        || { id: String(id), name: ((el.querySelector('.nm') || {}).textContent || '') };
      if (!chorusFitsAll([...pickedTopics(), cand])){
        toast('分区栏放不下了，先删掉一个再加');
        return;
      }
      /* 搜索出来的分区可能不在 allTopics 里，
         不补进去的话 pickedTopics() 按 id 找不到它，加了也不显示。 */
      if (!allTopics.find(t => String(t.id) === String(id))){
        const hit = (searchResults || []).find(t => String(t.id) === String(id));
        if (hit) allTopics.push({ id: String(hit.id), name: hit.name || '', pic: hit.pic || hit.pic_url || '' });
      }
      addTopicOrder(id);
    }
    renderChorus();
    draw();
  };
  const draw = () => {
    const used = pickedTopics().length;
    if (tip){
      const shown = [...document.querySelectorAll('#chorus .chorus-item[data-cid]')]
        .filter(el => !el.classList.contains('v2-hide')).length;
      tip.textContent = searchResults
        ? '搜索结果 ' + searchResults.length + ' 个（点击即可添加/移除）'
        : ('已选 ' + used + ' 个');
      tip.classList.toggle('full', !searchResults && used >= cap);
    }
    /* 搜索结果和全量列表共用同一套格子渲染 */
    const source = searchResults || sorted;
    const key = source.map(t => t.id).join('|');
    const opts = body.querySelectorAll('.chorus-opt');
    if (body.dataset.keys === key && opts.length === source.length){
      /* 结构没变（只是选/取消）→ 只切换 on / blocked 类，不重建 DOM。
         重建 80+ 个格子会让模态层（带背景模糊）整块重绘 → 点击时卡一下。 */
      const picked = pickedTopics();
      const avail = chorusAvailWidth();
      let base = 86;
      picked.forEach(p => { base += chorusChipW(p) + 8; });
      for (let i = 0; i < opts.length; i++){
        const el = opts[i], t = source[i];
        const on = !!freq[t.id];
        el.classList.toggle('on', on);
        el.classList.toggle('blocked', !on && (base + chorusChipW(t) + 8 > avail));
      }
      return;
    }
    body.innerHTML = source.map(t => {
      const on = !!freq[t.id];
      /* 已经满了：未选中的项置灰，点了给提示 */
      const blocked = !on && !chorusFitsAll([...pickedTopics(), t]);
      return '<div class="chorus-opt' + (on ? ' on' : '') + (blocked ? ' blocked' : '') +
        '" data-cid="' + t.id + '" title="' + esc(t.name) + '">' +
        '<span class="ring">' + ((t.pic||t.pic_url||t.small_pic_url) ? '<img src="' + imgU(t.pic||t.pic_url||t.small_pic_url) + '" data-src="' + esc(t.pic||t.pic_url||t.small_pic_url) + '"' + ((t.alt||t.pic_alt) && (t.alt||t.pic_alt) !== (t.pic||t.pic_url||t.small_pic_url) ? ' data-full="' + esc(t.alt||t.pic_alt) + '"' : '') + ' loading="lazy" alt="" onerror="imgFallback(this)">' : esc(t.name.slice(0,1))) + '</span>' +
        '<span class="nm">' + esc(t.name) + '</span></div>';
    }).join('');
    body.dataset.keys = key;
    body.querySelectorAll('.chorus-opt').forEach(el => { el.onclick = () => onOptClick(el); });
  };
  draw();

  /* ── 搜索分区 ───────────────────────────────────── */
  if (qEl){
    let timer = 0;
    let seq = 0;
    const runSearch = async (q) => {
      const kw = String(q || '').trim();
      if (qClear) qClear.hidden = !kw;
      if (!kw){ searchResults = null; draw(); return; }
      const my = ++seq;
      try{
        const d = await get('/api/topicsearch?limit=30&q=' + encodeURIComponent(kw), 15000);
        if (my !== seq) return;                 /* 有更新的请求了，丢弃这次结果 */
        if (d && d.status && d.status !== 'ok'){
          searchResults = [];
        } else {
          const list = arr(d.topics).map(t => ({
            id: String(t.topic_id || t.id || ''),
            name: t.name || '',
            pic: t.pic || t.pic_url || t.small_pic_url || ''
          })).filter(t => t.id && t.name);
          /* 去重：接口偶尔会返同名同 id 的多条 */
          const seen = new Set();
          searchResults = list.filter(t => (seen.has(t.id) ? false : (seen.add(t.id), true)));
        }
        draw();
        if (!searchResults.length){
          body.innerHTML = '<div class="empty" style="grid-column:1/-1;padding:30px 0">没有找到「' + esc(kw) + '」相关的分区</div>';
        }
      }catch(e){
        if (my !== seq) return;
        searchResults = [];
        body.innerHTML = '<div class="empty" style="grid-column:1/-1;padding:30px 0">搜索失败：' + esc(String((e && e.message) || e)) + '</div>';
      }
    };
    qEl.oninput = () => {
      if (qClear) qClear.hidden = !qEl.value.trim();
      clearTimeout(timer);
      timer = setTimeout(() => runSearch(qEl.value), 260);
    };
    qEl.onkeydown = (e) => {
      if (e.key === 'Enter'){ e.preventDefault(); clearTimeout(timer); runSearch(qEl.value); }
      if (e.key === 'Escape'){ qEl.value = ''; runSearch(''); }
    };
    if (qClear) qClear.onclick = () => { qEl.value = ''; qEl.focus(); runSearch(''); };
  }
}
function closeChorusPicker(){ $('#chorusModal').classList.remove('show'); }


async function openCommunity(cid,cname,node,fromTag){
  /* 分区之间互相跳转也要能退回去：
     当前已在某个分区、且要进的是另一个分区 → 把当前分区压栈 */
  if (!window.__restoring && state.tab === 'community' && state.communityId && String(state.communityId) !== String(cid)){
    const sc = document.querySelector('.scroller') || document.scrollingElement;
    window.__navStack = window.__navStack || [];
    window.__navStack.push({
      type: 'community',
      id: String(state.communityId),
      name: state.communityName || '',
      scroll: sc ? sc.scrollTop : 0
    });
  }
  setChorusActive(cid);
  /* 分区页也要留着分区栏 —— 不然进来就切不到别的分区了 */
  const cw = $('#chorusWrap');
  if (cw) cw.hidden = false;
  /* 第一次进分区前，把推荐流的 DOM 原样存下来，返回时直接贴回去，
     不重新请求、不丢滚动位置和已加载的帖子 */
  const stageEl = $('#stage');
  const sc = document.querySelector('.scroller') || document.scrollingElement;
  if (state.tab === 'feeds' && stageEl && stageEl.children.length && !feedsSnap){
    feedsSnap = {
      html: stageEl.innerHTML,
      offset: state.offset,
      lastval: state.lastval,
      sub: $('#feedSub').textContent,
      scrollTop: sc ? sc.scrollTop : 0
    };
  }
  state={tab:'community',offset:0,loading:false,done:false,communityId:cid,communityName:cname,lastval:null,sort:'',order:'',buf:[],meta:new Map()};
  /* 返回键的显示条件：
       - 从帖子里的分区标签进来（要能回到帖子）
       - 栈里还有上一级分区（要能回到那个分区）
       - 存有推荐流快照（要能回到推荐页）——从推荐页点进分区也必须有返回键 */
  showBackFeeds(!!fromTag || !!feedsSnap || (window.__navStack || []).length > 0);
  $('#feedTitle').textContent=cname||'社区';
  /* 「综合」走分区信息流；「热点」走分区热榜（/api/community_news，和头条同源）。
     右边并排三个排序按钮：最新 / 最热 / 最多评论。
     上游 sort 参数实测无效（同参数两次内容完全不同，是随机推荐流），
     所以排序在客户端对已加载的帖子重排。 */
  /* V122 · 分区页的筛选项不再写死：由官方 /bbs/app/topic/feeds 返回的
     filters（顶部菜单，如 综合 / 热点）与 sort_filter（排序）渲染（在 loadMore 收到首个响应后调 renderCommunityHead） */
  state.menuId = ''; state.menuType = ''; state.sortKey = ''; state.menuIdx = null; state.cateId = '';
  state.filters = []; state.sortFilter = []; state.filtersRendered = false;
  try { $('#headTabs').innerHTML = ''; } catch(e){}
  switchStage((box)=>loadMore(box));
}

/* V125 · 分区页头部按钮的 iOS 风格滑块：两组滑块（菜单组 ht-tab / 排序组 ht-sort） */
function setupHeadTabsThumb(ht){
  try {
    if (!ht) return;
    let tabThumb = ht.querySelector(':scope > .ht-thumb-tab');
    let sortThumb = ht.querySelector(':scope > .ht-thumb-sort');
    if (!tabThumb){ tabThumb = el('span', 'ht-thumb ht-thumb-tab'); ht.appendChild(tabThumb); }
    if (!sortThumb){ sortThumb = el('span', 'ht-thumb ht-thumb-sort'); ht.appendChild(sortThumb); }
    const place = (thumb, btn) => {
      if (!btn){ thumb.style.opacity = '0'; return; }
      thumb.style.opacity = '1';
      thumb.style.left = btn.offsetLeft + 'px';
      thumb.style.top = btn.offsetTop + 'px';
      thumb.style.width = btn.offsetWidth + 'px';
      thumb.style.height = btn.offsetHeight + 'px';
    };
    const update = () => {
      place(tabThumb, ht.querySelector('.ht-tab.on') || ht.querySelector('.ht-tab'));
      const s = ht.querySelector('.ht-sort.on') || ht.querySelector('.ht-sort');
      place(sortThumb, s);
    };
    ht.__thumbUpdate = update;
    update();
    try { requestAnimationFrame(() => { tabThumb.classList.add('go'); sortThumb.classList.add('go'); }); } catch(e){}
    window.__headThumbResize = () => { try { update(); } catch(e){} };
    if (!window.__headThumbBound){
      window.__headThumbBound = true;
      window.addEventListener('resize', () => { try { if (window.__headThumbResize) window.__headThumbResize(); } catch(e){} });
    }
  } catch(e){}
}
window.setupHeadTabsThumb = setupHeadTabsThumb;

/* V122 · 分区页头部筛选（官方数据驱动）：state.filters / state.sortFilter 渲染 */
function renderCommunityHead(){
  const ht = $('#headTabs');
  if (!ht) return;
  const menus = arr(state.filters);
  const sorts = arr(state.sortFilter);
  let html = '';
  if (menus.length){
    /* V134 · 有些分区的「综合」和「热点」menu_id 都是 0（如 topic 550000）→ 不能按 menu_id 判断选中（两个都 .on 时点击被拦截）。
       改用数组下标 menuIdx 标识当前菜单 */
    html += menus.map((m, i) => {
      const active = Number(state.menuIdx == null ? 0 : state.menuIdx) === i;
      const _cate = (m.params && m.params.cate_id != null) ? String(m.params.cate_id) : '';
      return '<button class="ht-tab' + (active ? ' on' : '') + '" data-mi="' + i + '" data-menu="' + esc(String(m.menu_id || '')) +
        '" data-cate="' + esc(_cate) + '" data-type="' + esc(String(m.type || '')) + '" data-title="' + esc(String(m.title || '')) + '">' +
        esc(String(m.title || '')) + '</button>';
    }).join('');
  }
  if (menus.length && sorts.length) html += '<span class="ht-sep"></span>';
  if (sorts.length){
    html += sorts.map((s, i) => {
      const key = String(s.key || '');
      const active = state.sortKey ? (state.sortKey === key) : i === 0;
      return '<button class="ht-sort' + (active ? ' on' : '') + '" data-skey="' + esc(key) + '">' +
        esc(String(s.text || key)) + '</button>';
    }).join('');
  }
  /* 前端排序（官方 feeds 接口只给了 智能排序；这几个用已加载帖子的字段本地排） */
  const orders = [['reply','按更新时间'],['time','按发布时间'],['hot','最多点赞'],['fav','最多收藏'],['cmt','最多评论']];
  html += '<span class="ht-sep"></span>' + orders.map(o =>
    '<button class="ht-sort' + (state.order === o[0] ? ' on' : '') + '" data-order="' + o[0] + '">' + o[1] + '</button>').join('');
  ht.innerHTML = html;
  /* V133 · 事件委派（挂在 ht 上，只绑一次）：点击落在 ht 内任意 .ht-tab/.ht-sort 都能处理；
     不再给每个按钮单独 onclick（重绘/遮挡时容易丢 click）。 */
  if (!ht.__delegBound){
    ht.__delegBound = true;
    ht.addEventListener('click', (ev) => {
      const btn = ev.target && ev.target.closest ? ev.target.closest('.ht-tab, .ht-sort') : null;
      if (!btn || !ht.contains(btn)) return;
      if (btn.classList.contains('ht-tab')){
        if (btn.classList.contains('on')) return;
        ht.querySelectorAll('.ht-tab').forEach(x => x.classList.toggle('on', x === btn));
        state.menuIdx = Number(btn.dataset.mi || 0);
        state.menuId = (btn.dataset.menu && btn.dataset.menu !== '0') ? btn.dataset.menu : '';
        state.cateId = btn.dataset.cate || '';
        state.menuType = btn.dataset.type || '';
        state.sort = (state.menuType === 'hot_point') ? 'news' : '';
        state.order = '';
        state.offset = 0; state.done = false; state.lastval = null;
        state.buf = []; state.meta = new Map(); state.seenIds = new Set();
        try { if (ht.__thumbUpdate) ht.__thumbUpdate(); } catch(e){}
        switchStage((box) => loadMore(box));
        return;
      }
      if (btn.hasAttribute('data-skey')){
        if (btn.classList.contains('on')) return;
        ht.querySelectorAll('.ht-sort').forEach(x => x.classList.toggle('on', x === btn));
        state.sortKey = btn.dataset.skey || '';
        state.order = '';
        state.offset = 0; state.done = false; state.lastval = null;
        state.buf = []; state.meta = new Map(); state.seenIds = new Set();
        try { if (ht.__thumbUpdate) ht.__thumbUpdate(); } catch(e){}
        switchStage((box) => loadMore(box));
        return;
      }
      if (btn.hasAttribute('data-order')){
        const on = btn.classList.contains('on');
        ht.querySelectorAll('.ht-sort').forEach(x => x.classList.remove('on'));
        if (!on){
          btn.classList.add('on');
          state.order = btn.dataset.order || '';
        } else {
          state.order = '';
          const sk = ht.querySelector('.ht-sort[data-skey]');
          if (sk) sk.classList.add('on');
        }
        try { if (ht.__thumbUpdate) ht.__thumbUpdate(); } catch(e){}
        try { sortCommunityStage($('#stage')); } catch(e){}
      }
    });
  }
  setupHeadTabsThumb(ht);
}

/* 内容切换过渡 */
/* 页面切换。每次渲染都用一个专属容器，旧的切走时容器已被移除，
   所以还在跑的那次 render 即使晚醒，也只会写进一个脱离文档的节点，
   不会覆盖新页面的内容（来回快速点 tab 时最明显）。 */
async function switchStage(render){
  const stage=$('#stage');
  /* V270 · 任何页面切换先清掉搜索页头部状态（否则分区页的筛选会被 order:-1 排到左边、标题跑到右边） */
  { const hc = document.querySelector('.content-head'); if (hc) hc.classList.remove('searching');
    const sb = document.getElementById('srSearchBar'); if (sb && sb.parentNode) sb.parentNode.removeChild(sb); }
  stage.style.transition='opacity .14s ease, transform .14s ease';
  stage.style.opacity='0'; stage.style.transform='none';
  await sleep(140);
  stage.innerHTML='';
  const box = document.createElement('div');
  box.className = 'stage-slot';
  stage.appendChild(box);
  const p = render(box);
  // 第一次渲染慢（日报/榜单要抓数据）时不要把整页锁在 opacity:0，先放骨架出来
  setTimeout(() => {
    if (!box.isConnected) return;
    stage.style.transition='opacity .24s var(--ease-out), transform .24s var(--ease-out)';
    stage.style.opacity='1'; stage.style.transform='none';
  }, 60);
  await p;
  if (!box.isConnected) return;          // 期间已被切走
  stage.style.transition='opacity .24s var(--ease-out), transform .24s var(--ease-out)';
  stage.style.opacity='1'; stage.style.transform='none';
}

/* ── 列表加载 ─────────────────────────────────────── */
/* ══ 分区页：客户端排序 ═══════════════════════════════
   上游 sort 参数实测无效（同一参数两次内容完全不同，是随机推荐流），
   所以排序只对「已加载的帖子」重排：用 flex order 挪位置，
   不重新渲染卡片 —— card() 里有 topicCount 累加等副作用，重渲染会污染数据。 */
/* ══ 真实发布时间缓存 ═════════════════════════════════
   列表接口（/api/community_feeds）的 create_at 实际就是「最后更新时间」，
   和 modify_at 完全相等；真正的发布时间只有详情接口 /api/post 才给。
   实测 id=198360900：列表 create=12-04 01:36（=更新），详情 create=12-02 17:00。
   所以「最新」排序需要按需补拉详情，结果缓存在这里。 */
const __ctCache = new Map();
const __favCache = new Map();   /* 收藏数：列表接口不给，只有详情有 */

async function enrichCreateTimes(ids){
  /* 走服务端批量接口 /api/linktime：一次请求拿一批，
     服务端内部并发拉 /bbs/app/link/tree 并永久缓存（发布时间不会变）。
     之前是前端逐条打 /api/post（单条 ~1.9s），一页十几条会明显顿住。 */
  const todo = [...new Set(ids.map(String))].filter(id => id && !__ctCache.has(id)).slice(0, 24);
  if (!todo.length) return __ctCache;
  try{
    const d = await get('/api/linktime?ids=' + encodeURIComponent(todo.join(',')), 25000);
    const times = (d && d.times) || {};
    const favs = (d && d.favs) || {};
    todo.forEach(id => {
      __ctCache.set(id, Number(times[id] || 0) || 0);
      __favCache.set(id, Number(favs[id] || 0) || 0);
    });
  }catch(e){
    todo.forEach(id => {
      if (!__ctCache.has(id)) __ctCache.set(id, 0);
      if (!__favCache.has(id)) __favCache.set(id, 0);
    });
  }
  return __ctCache;
}

/* ══ 排序切换的过渡动画（FLIP） ═══════════════════════
   1. 先把每张卡片当前位置记下来（First）
   2. 改 flex order（Last）
   3. 用位差做反向位移，再动画归零（Invert / Play）
   这样卡片是「滑」到新位置，而不是瞬间跳。
   用 Web Animations API：WebView2 下比 transition 稳，也不影响 style 里的过渡。 */
/* V133 · 瞬移滚动：.scroller 有 scroll-behavior:smooth，直接改 scrollTop 会变成「从当前位置滑过去」的动画。
   重排后的定位恢复必须是瞬时的（用户不要那段从顶部滑下来的动画） */
function setScrollInstant(sc, top){
  if (!sc) return;
  try {
    const prev = sc.style.scrollBehavior;
    sc.style.scrollBehavior = 'auto';
    sc.scrollTop = top;
    sc.style.scrollBehavior = prev;
  } catch(e){ try { sc.scrollTop = top; } catch(_){} }
}
window.setScrollInstant = setScrollInstant;

function applyCardOrder(cards){
  /* V124/V127 · 两列瀑布流模式：按新顺序重排两列
     V127：原来直接 cards.forEach(appendChild) → 整张列表瞬间空掉 → 文档高度塌陷 → 浏览器把 scrollTop 夹回 0（滑着滑着回到顶部）。
     现在：先记住 scrollTop 与每张卡旧位置（FLIP First）→ 重排 → 立刻恢复 scrollTop → 再播放位移过渡动画。 */
  try {
    const list0 = cards && cards[0] ? cards[0].closest('.post-list') : null;
    if (list0 && list0.querySelector(':scope > .m-col')){
      const sc = document.querySelector('.scroller') || document.scrollingElement;
      const keepTop = sc ? sc.scrollTop : 0;
      const firstRect = new Map();
      cards.forEach(el => firstRect.set(el, el.getBoundingClientRect()));
      cards.forEach(el => list0.appendChild(el));
      layoutMasonry(list0.closest('.stage-slot') || list0.parentElement || list0);
      /* 容器高度已恢复，立刻把滚动位置放回去（同步完成，不会看到跳一下） */
      if (sc) setScrollInstant(sc, keepTop);
      /* V134 · 先把锚点卡片的滚动位置校正（瞬时）再做 FLIP 量测 → 既能保持阅读位置，也有重排的滑行动画 */
      try {
        if (window.__sortAnchor && window.__sortAnchor.id){
          const ae = list0.querySelector('.post-card[data-id="' + window.__sortAnchor.id + '"]');
          if (ae && sc){
            const ad = ae.getBoundingClientRect().top - window.__sortAnchor.top;
            if (Math.abs(ad) > 1) setScrollInstant(sc, sc.scrollTop + ad);
          }
        }
      } catch(e){}
      /* FLIP：从旧位置滑到新位置 */
      if (!window.__sortAnimOff){
        cards.forEach(el => {
          const a = firstRect.get(el);
          if (!a) return;
          const b = el.getBoundingClientRect();
          const dx = a.left - b.left, dy = a.top - b.top;
          if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
          try {
            el.animate(
              [{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }],
              { duration: 320, easing: 'cubic-bezier(.22,1,.36,1)' }
            );
          } catch(e){}
        });
      }
      return;
    }
  } catch(e){}
  const first = new Map();
  cards.forEach(el => first.set(el, el.getBoundingClientRect().top));
  cards.forEach((el, i) => { el.style.order = String(i); });
  try {
    if (window.__sortAnchor && window.__sortAnchor.id){
      const sc = document.querySelector('.scroller') || document.scrollingElement;
      const ae = list.querySelector('.post-card[data-id="' + window.__sortAnchor.id + '"]');
      if (sc && ae){
        const ad = ae.getBoundingClientRect().top - window.__sortAnchor.top;
        if (Math.abs(ad) > 1) setScrollInstant(sc, sc.scrollTop + ad);
      }
    }
  } catch(e){}
  if (window.__sortAnimOff) return;
  cards.forEach(el => {
    const before = first.get(el);
    if (before == null) return;
    const after = el.getBoundingClientRect().top;
    const dy = before - after;
    if (Math.abs(dy) < 1) return;
    try{
      el.animate(
        [{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }],
        { duration: 280, easing: 'cubic-bezier(.22,1,.36,1)' }
      );
    }catch(e){}
  });
}

function sortCommunityStage(stage){
  if (!stage) return;
  const list = stage.querySelector('.post-list');
  if (!list) return;
  const order = state.order || '';
  const cards = [...list.querySelectorAll('.post-card')];
  if (!order || !cards.length){
    /* 取消排序也要平滑归位 */
    const first = new Map();
    cards.forEach(el => first.set(el, el.getBoundingClientRect().top));
    cards.forEach(el => { el.style.order = ''; });
    cards.forEach(el => {
      const dy = (first.get(el) || 0) - el.getBoundingClientRect().top;
      if (Math.abs(dy) < 1) return;
      try{ el.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }],
                     { duration: 280, easing: 'cubic-bezier(.22,1,.36,1)' }); }catch(e){}
    });
    return;
  }
  /* V124 · 按回复时间：用卡片 data-m（列表接口的 modify_at / 最后活跃时间）降序 */
  if (order === 'reply'){
    cards.sort((a, b) => Number(b.dataset.m || 0) - Number(a.dataset.m || 0));
    applyCardOrder(cards);
    return;
  }
  /* 排序字段直接读 card() 渲进元素的那份（data-t / data-like / data-cmt），
     保证「排序依据」和「卡片上显示的发布时间」一定同源。 */
  if (order === 'time'){
    /* 用详情接口拿到的真实发布时间排序；还没补拉的先用列表时间占位 */
    const tOf = (el) => {
      const real = __ctCache.get(String(el.dataset.id || ''));
      return Number(real || el.dataset.t || 0);
    };
    cards.sort((a, b) => tOf(b) - tOf(a));
    applyCardOrder(cards);
    /* 补拉完成后重排一次，并把卡片上的「发布于」改成真实时间 */
    const ids = cards.map(el => el.dataset.id).filter(Boolean);
    if (ids.some(id => !__ctCache.has(String(id)))){
      enrichCreateTimes(ids).then(() => {
        if (state.order !== 'time') return;
        cards.forEach(el => {
          const real = __ctCache.get(String(el.dataset.id || ''));
          if (!real) return;
          const mAt = Number(el.dataset.m || 0);
          const t = el.querySelector('.pc-time');
          if (t) t.textContent = '发布于' + ts(real) +
            (mAt && mAt > real ? ' · 更新于' + ts(mAt) : '');
          const staleEd = el.querySelector('.pc-edited');
          if (staleEd) staleEd.remove();
        });
        cards.sort((a, b) => tOf(b) - tOf(a));
        applyCardOrder(cards);
      }).catch(()=>{});
    }
    return;
  }
  if (order === 'fav'){
    /* 列表接口没有 favour_count，只有详情有 —— 和「最新」一样按需补拉。
       补拉完成前先按已知值（多为 0）排，回来后重排并把收藏数写到卡片上。 */
    const fOf = (el) => Number(__favCache.get(String(el.dataset.id || '')) || 0);
    cards.sort((a, b) => fOf(b) - fOf(a));
    applyCardOrder(cards);
    const ids = cards.map(el => el.dataset.id).filter(Boolean);
    if (ids.some(id => !__favCache.has(String(id)))){
      enrichCreateTimes(ids).then(() => {
        if (state.order !== 'fav') return;
        cards.forEach(el => {
          const fav = Number(__favCache.get(String(el.dataset.id || '')) || 0);
          const box = el.querySelector('.pc-fav');
          if (!box) return;
          box.dataset.n = String(fav);
          const b = box.querySelector('b');
          if (b) b.textContent = String(fav);
        });
        cards.sort((a, b) => fOf(b) - fOf(a));
        applyCardOrder(cards);
      }).catch(()=>{});
    }
    return;
  }
  const key = order === 'hot' ? 'like' : 'cmt';
  cards.sort((a, b) => Number(b.dataset[key] || 0) - Number(a.dataset[key] || 0));
  applyCardOrder(cards);
}


/* 分帧插入：每帧只放 2 张卡，避免刷新/加载时一次性布局+绘制 10 张大卡把主线程占死 */

/* 把同一列表里的卡片按"自然高度相近"配对，让每行两张等高（CSS 栅格同一行 stretch），
   这样短卡不会被拉出一大块留白，也不会把高矮悬殊的帖子排在同一行。 */
let __mSeq = 0;
/* 瀑布流：两列独立排布、卡片保持自然高度（不拉伸 → 卡片内不再有留白）；
   按原始顺序把每张卡放进当前较矮的那一列。 */
function layoutMasonry(stage){
  /* V123 · 增量瀑布流：不再每次 loadMore 都 innerHTML='' 清空两列再重建
     （那样每加载一页整列先空一帧再重排 → 闪一下/卡一下）。
     现在只把「直接挂在 .post-list 下的新卡片」按列高追加进较矮的那一列，老卡片一律不动。 */
  try{
    const root = stage || document;
    const lists = root.querySelectorAll ? root.querySelectorAll('.post-list') : [];
    if (!lists.length) return;
    const wide = !!(window.matchMedia && window.matchMedia('(min-width:1181px)').matches);
    lists.forEach(list => {
      const cards = [...list.querySelectorAll('.post-card')];
      if (!cards.length) return;
      cards.forEach(c => { if (!c.dataset.mi) c.dataset.mi = String(++__mSeq); });

      if (!wide){
        const cols = [...list.querySelectorAll(':scope > .m-col')];
        if (cols.length){
          cols.forEach(c => { [...c.children].forEach(ch => list.appendChild(ch)); c.remove(); });
        }
        delete list.dataset.masonry;
        return;
      }

      let colA = list.querySelector(':scope > .m-col[data-i="0"]');
      let colB = list.querySelector(':scope > .m-col[data-i="1"]');
      if (!colA || !colB){
        colA = document.createElement('div'); colA.className = 'm-col'; colA.dataset.i = '0';
        colB = document.createElement('div'); colB.className = 'm-col'; colB.dataset.i = '1';
        list.appendChild(colA); list.appendChild(colB);
      }
      list.dataset.masonry = '1';
      /* 只处理直接挂在 list 下的（新追加的）卡片，逐个放进当前较矮的一列 */
      const loose = [...list.querySelectorAll(':scope > .post-card')];
      loose.forEach(c => {
        if (colA.offsetHeight <= colB.offsetHeight) colA.appendChild(c); else colB.appendChild(c);
      });
    });
  }catch(e){}
}
window.layoutMasonry = layoutMasonry;
window.pairCardsByHeight = layoutMasonry;

function insertCardsChunked(list, htmls, per){
  per = per || 2;
  return new Promise(function(resolve){
    let i = 0;
    const step = function(){
      if (!list || !list.isConnected) return resolve();
      const end = Math.min(i + per, htmls.length);
      list.insertAdjacentHTML('beforeend', htmls.slice(i, end).join(''));
      i = end;
      if (i < htmls.length){
        if (window.requestAnimationFrame) requestAnimationFrame(function(){ setTimeout(step, 0); });
        else setTimeout(step, 16);
      } else resolve();
    };
    step();
  });
}

/* 增量瀑布流插入：新卡直接放进较矮的那一列并就地测量高度，
   不再重建全部列（重建会让整页重排 → 滚动时"卡一下/拔一下屏"）。 */
async function insertMasonryChunked(list, htmls, per){
  per = per || 2;
  const cols = [...list.querySelectorAll(':scope > .m-col')];
  const wide = !!(window.matchMedia && window.matchMedia('(min-width:1181px)').matches);
  if (!wide || cols.length !== 2){
    await insertCardsChunked(list, htmls, per);
    layoutMasonry(document);
    return;
  }
  const hs = cols.map(c => c.getBoundingClientRect().height);
  for (let i = 0; i < htmls.length; i += per){
    const chunk = htmls.slice(i, i + per);
    for (const html of chunk){
      const idx = hs[0] <= hs[1] ? 0 : 1;
      const col = cols[idx];
      col.insertAdjacentHTML('beforeend', html);
      const ce = col.lastElementChild;
      if (ce && ce.classList && ce.classList.contains('post-card')) ce.dataset.mi = String(++__mSeq);
      hs[idx] = col.getBoundingClientRect().height;
    }
    await new Promise(r => (window.requestAnimationFrame ? requestAnimationFrame(() => setTimeout(r, 0)) : setTimeout(r, 0)));
  }
}

/* V123 · 已有两列时，把新卡片直接分帧塞进较矮的那一列（不再先挂到 .post-list 再搬家 → 不闪） */
function insertCardsIntoColsChunked(list, htmls, per){
  per = per || 2;
  return new Promise(function(resolve){
    let i = 0;
    const step = function(){
      if (!list || !list.isConnected) return resolve();
      const colA = list.querySelector(':scope > .m-col[data-i="0"]');
      const colB = list.querySelector(':scope > .m-col[data-i="1"]');
      if (!colA || !colB){ resolve(); return; }
      const end = Math.min(i + per, htmls.length);
      const tmp = document.createElement('div');
      tmp.innerHTML = htmls.slice(i, end).join('');
      [...tmp.children].forEach(card => {
        if (colA.offsetHeight <= colB.offsetHeight) colA.appendChild(card); else colB.appendChild(card);
      });
      i = end;
      if (i < htmls.length){
        if (window.requestAnimationFrame) requestAnimationFrame(function(){ setTimeout(step, 0); });
        else setTimeout(step, 16);
      } else resolve();
    };
    step();
  });
}
window.insertCardsIntoColsChunked = insertCardsIntoColsChunked;
window.insertMasonryChunked = insertMasonryChunked;

async function loadMore(box){
  if(state.done) return;
  const myState = state;
  const myEpoch = window.__tabEpoch || 0;
  /* 切 tab/筛选项时（带 box）上一个请求可能还在飞：等它落地再发新请求，否则新容器会白屏。
     滚动触发的（不带 box）正在加载就直接 return —— 不能排队：滚动事件每帧都来，
     V122 改成「等着再发」后一次滑动会排几十个 loadMore 队列，每完成一页下一个立刻接着拉 → 一滑就把所有帖子全加载了。
     另外等待者用序号去重，快速切换 tab 时只有最后一个接手。 */
  if(state.loading){
    if(!box) return;
    state.__waitSeq = (state.__waitSeq || 0) + 1;
    const mySeq = state.__waitSeq;
    let guard = 0;
    while(state.loading && guard++ < 300) await new Promise(r => setTimeout(r, 50));
    if(state.done || mySeq !== state.__waitSeq) return;
  }
  /* 失败冷却 1.5s：滚动事件很密，避免一直狂重试；同时不把失败当成「到底了」 */
  if(state.failAt && Date.now() - state.failAt < 1500) return;
  state.loading=true;
  const stage=box||$('#stage');
  const spin=el('div','spinner'); stage.appendChild(spin);
  try{
    let items=[], url=null, d=null, rawN=0;
    if(state.tab==='feeds') url=`/api/feeds?offset=${state.offset}` + (state.forceRefresh ? '&refresh=1' : '');
    else if(state.tab==='news') url = state.offset === 0 ? '/api/hotnews?limit=30' : `/api/news?offset=${state.offset}`;
    else if(state.tab==='topics'&&state.communityId) url=`/api/topic?id=${state.communityId}&offset=${state.offset}`;
    else if(state.tab==='community'){
      url = state.sort==='news'
        ? `/api/community_news?id=${state.communityId}&limit=10${state.lastval?`&lastval=${state.lastval}`:''}`
        : `/api/community_feeds?id=${state.communityId}&offset=${state.offset}&limit=10` +
          (state.menuId ? `&menu_id=${encodeURIComponent(state.menuId)}` : '') +
          (state.cateId ? `&cate_id=${encodeURIComponent(state.cateId)}` : '') +
          (state.sortKey ? `&sort=${encodeURIComponent(state.sortKey)}` : '') +
          (state.lastval ? `&lastval=${state.lastval}` : '');
    }
    if(url){
      d=await get(url);
      if (myEpoch !== (window.__tabEpoch || 0)) { spin.remove(); return; }
      if(d && d.status==='show_captcha'){
        spin.remove();
        stage.innerHTML=verifyHTML(d.cooldown || 180);
        bindVerify(stage.querySelector('.verify-view'), () => { try { switchTab(state.tab); } catch(e){} }, () => { try { switchTab(state.tab); } catch(e){} });
        return;
      }
      /* 接口失败（网络错误/限流/登录失效…）：一次失败不能把 state.done 设成 true，
         否则之后的滚动再也不会加载。这里只记失败时间并提示，下次下滑会重试。 */
      if(d && d.status && d.status !== 'ok'){
        spin.remove();
        state.failAt = Date.now();
        if(!document.getElementById('loadFailTip')){
          stage.insertAdjacentHTML('beforeend','<div class="end-tip" id="loadFailTip">加载失败，继续下滑重试</div>');
        }
        return;
      }
      /* V122 · 分区页：官方 filters / sort_filter → 渲染顶部筛选（首次响应时） */
      if (state.tab === 'community' && d && !state.filtersRendered && arr(d.filters).length){
        state.filters = arr(d.filters);
        if (arr(d.sort_filter).length) state.sortFilter = arr(d.sort_filter);
        if (!state.menuId && state.menuIdx == null && state.filters[0]){
          state.menuIdx = 0;
          const _m0 = String(state.filters[0].menu_id || '');
          state.menuId = (_m0 && _m0 !== '0') ? _m0 : '';
          state.cateId = (state.filters[0].params && state.filters[0].params.cate_id != null) ? String(state.filters[0].params.cate_id) : '';
          state.menuType = String(state.filters[0].type || '');
          state.sort = state.menuType === 'hot_point' ? 'news' : '';
        }
        state.filtersRendered = true;
        try { renderCommunityHead(); } catch(e){}
      }
      rawN = arr(d.links).length;
      items=arr(d.links).filter(x=>!blocked(x));
      /* 跨页去重：某页只有 8 条时 offset 会后移不到一页，下一页会重叠上一页尾部 */
      try{
        if (!state.seenIds) state.seenIds = new Set();
        const _seen = state.seenIds;
        items = items.filter(it => {
          const k = String(it.linkid || it.link_id || '');
          if (!k) return true;
          if (_seen.has(k)) return false;
          _seen.add(k);
          return true;
        });
      }catch(e){}
      /* V63：单图帖子先把图片预载出真实宽高比写进 it._ar —— 服务端 positions 的比例
         和真实图片比例经常对不上（1.0 vs 0.604、1.6 vs 1.778），单用它会留跳动；
         拿到真实比例后占位与加载后尺寸一致，卡片不再"撑大" */
      try{
        const arr1 = (v) => Array.isArray(v) ? v : [];
        const needAr = items.filter(it => {
          const vurl = it.video_url || (it.video_info && it.video_info.url) || '';
          if (Number(it.has_video) === 1 && vurl) return false;
          const th = arr1(it.thumbs), im = arr1(it.imgs);
          const lst = th.length ? th : im;
          return lst.length === 1 && !!lst[0];
        });
        if (needAr.length){
          /* V130 · 不再 await 预载：卡片先渲染，比例拿到后也不影响已渲的卡（只是占位更精确的小优化） */
          Promise.all(needAr.map(it => new Promise(res => {
            const th = arr1(it.thumbs), im = arr1(it.imgs);
            const u = (th.length ? th : im)[0];
            const pre = new Image();
            let done = false;
            const fin = () => { if (done) return; done = true;
              if (pre.naturalWidth > 0 && pre.naturalHeight > 0) it._ar = (pre.naturalWidth / pre.naturalHeight).toFixed(4);
              res();
            };
            pre.onload = fin; pre.onerror = fin;
            setTimeout(fin, 500);
            pre.src = imgU(u);
          }))).catch(() => {});
        }
      }catch(e){}
      if(d.lastval) state.lastval=d.lastval;
      /* 有的接口（如分区热点）只给 userid，这里统一补作者信息，
         否则卡片头像/昵称/等级/徽章全是空的 */
      try { await hydrateUsers(items); } catch(e){}
      if (myEpoch !== (window.__tabEpoch || 0)) { spin.remove(); return; }
    }
    spin.remove();
    if(!items.length){
      /* V230 · 零点上游每日重置时可能短暂返回空列表：
         首页 feeds / news / community / topics 第一页空结果自动重试（0.9s,1.8s,2.7s,3.6s），
         重试用完才显示空态，而且不把 state.done 写死（下滑还能再试） */
      if (state.offset === 0 && (state.tab === 'feeds' || state.tab === 'news' || state.tab === 'community' || state.tab === 'topics')){
        const tries = (state.emptyRetry = (state.emptyRetry || 0) + 1);
        if (tries <= 4){
          spin.remove();
          state.loading = false;
          setTimeout(() => { try { loadMore(); } catch(e){} }, 900 * tries);
          return;
        }
      }
      if (state.offset === 0 && (state.tab === 'feeds' || state.tab === 'news' || state.tab === 'community' || state.tab === 'topics')){
        /* 重试完仍空：不写死 done，给个提示，下滑还会再试 */
        state.failAt = Date.now();
        state.emptyRetry = 0;
        stage.insertAdjacentHTML('beforeend', '<div class="end-tip" id="loadFailTip">加载失败，继续下滑重试</div>');
        return;
      }
      state.done=true;
      if(state.offset===0) stage.innerHTML='<div class="empty">这里还没有内容</div>';
      else stage.insertAdjacentHTML('beforeend','<div class="end-tip">— 到底了 —</div>');
      return;
    }
    state.emptyRetry = 0;
    state.failAt = 0;
    const failTip = document.getElementById('loadFailTip');
    if (failTip) failTip.remove();
    if (myEpoch !== (window.__tabEpoch || 0) || !stage.isConnected) { spin.remove(); return; }
    let list=stage.querySelector('.post-list');
    if(!list){ list=el('div','post-list'); stage.appendChild(list); }
    const cardsHtml = items.map((it,i)=>card(it, state.offset?0:i));
    if (state.tab === 'community'){
      const wideNow = !!(window.matchMedia && window.matchMedia('(min-width:1181px)').matches);
      const hasCols = wideNow && list.querySelector(':scope > .m-col[data-i="0"]') && list.querySelector(':scope > .m-col[data-i="1"]');
      if (hasCols) await insertCardsIntoColsChunked(list, cardsHtml, 4);
      else await insertCardsChunked(list, cardsHtml, 4);
      layoutMasonry(stage);
      if (state.order){
        /* V131 · 滚动加载触发的重排：不播 FLIP 动画；并以当前视口最上方那张卡为锚点，
           重排后把滚动位置调回去，保证你正在看的那张卡不会从顶部滑走 */
        const sc2 = document.querySelector('.scroller') || document.scrollingElement;
        const cardsAll = [...stage.querySelectorAll('.post-card')];
        const anchorEl = cardsAll.find(el => el.getBoundingClientRect().bottom > 8);
        const anchorId = anchorEl ? anchorEl.dataset.id : '';
        const anchorTop = anchorEl ? anchorEl.getBoundingClientRect().top : 0;
        window.__sortAnchor = anchorId ? { id: anchorId, top: anchorTop } : null;
        try { sortCommunityStage(stage); } finally { window.__sortAnchor = null; }
      }
    } else if (list.querySelector(':scope > .m-col')){
      await insertMasonryChunked(list, cardsHtml);
    } else {
      await insertCardsChunked(list, cardsHtml);
      layoutMasonry(stage);
    }
    /* 游标按接口原始条数前进（被屏蔽/去重掉的也要算进去，否则会反复拉同一段） */
    state.offset += (rawN || items.length);
    __diagLog('loadMore: inserted +' + items.length + ' offset=' + state.offset + ' cards=' + document.querySelectorAll('#stage .post-card').length);
    state.forceRefresh = false;   /* 只在刷新那一次生效 */
    /* V130 · 分区页：加载完这一页就悄悄预取下一页（只是暖服务端缓存，不渲染）→ 滑到底时秒开 */
    try {
      if (state.tab === 'community' && state.sort !== 'news'){
        const nxt = state.offset;
        const pu = `/api/community_feeds?id=${state.communityId}&offset=${nxt}&limit=10` +
          (state.menuId ? `&menu_id=${encodeURIComponent(state.menuId)}` : '') +
          (state.cateId ? `&cate_id=${encodeURIComponent(state.cateId)}` : '') +
          (state.sortKey ? `&sort=${encodeURIComponent(state.sortKey)}` : '');
        setTimeout(() => { try { get(pu).catch(() => {}); } catch(e){} }, 250);
      } else if (state.tab === 'feeds'){
        /* V132 · 主页推荐流也预取下一页（暖服务端 20s 缓存），滑到底秒开，与分区页一致 */
        const pu2 = `/api/feeds?offset=${state.offset}`;
        setTimeout(() => { try { get(pu2).catch(() => {}); } catch(e){} }, 250);
      }
    } catch(e){}
    /* 一页不足 10 条 ≠ 到底：接口偶尔只吐 8~9 条（13:10 实测推荐流首屏只回 8 条），
       旧逻辑 items.length<10 就 done=true → 之后下滑永远不再加载。
       只有空页才算到底（跨页重复由 seenIds 去重后变空 → 自然当到底） */
    if(items.length<10){
      try{ __diagLog('loadMore: short page items=' + items.length + ' raw=' + (d && d.links ? arr(d.links).length : -1) + ' tab=' + state.tab + ' offset=' + state.offset); }catch(e){}
    }
    if(state.offset>=MAX_ITEMS){
      state.done=true;
      stage.insertAdjacentHTML('beforeend',
        '<div class="end-tip" id="endTip">已加载 ' + state.offset +
        ' 条 · 已达本次浏览上限，点右上角的刷新按钮可重新加载</div>');
      const rb = document.getElementById('feedRefresh');
      if (rb) rb.classList.add('show', 'hint');
    }
    /* 推荐页不显示「已加载 N 条」，只有分区/话题页才需要这个计数 */
    /* 推荐页和搜索结果页都不显示「已加载 N 条」，只在分区/话题页保留 */
    if (state.tab !== 'feeds' && state.tab !== 'scontent' && state.tab !== 'community') $('#feedSub').textContent = `已加载 ${state.offset} 条`;
    watchFavour();
    bindVideos(stage);
    renderRight();
  }catch(e){
    spin.remove();
    state.failAt = Date.now();
    try { if (typeof toast === 'function') toast('加载失败，稍后重试'); } catch(_){}
  }finally{ myState.loading=false; }
}

/* 右栏已按需求移除，保留空实现 */
function renderRight(){}

/* ── 详情面板 ─────────────────────────────────────── */
/* 消息未读角标：/api/messages 返回 unread，有未读就在消息图标上点个红点。
   之前消息按钮完全没有提示，进来才知道有新消息。 */
async function refreshUnreadBadge(){
  const btn = document.querySelector('.tb-act[data-act="msg"]');
  if (!btn) return;
  let n = 0;
  /* unread 可能有两种形态：数字，或 {award:0, comment:0} 这样的对象。
     之前直接 Number(d.unread)，遇到对象就是 NaN，红点永远出不来。 */
  const pickUnread = (v) => {
    if (v == null) return 0;
    if (typeof v === 'number') return v;
    if (typeof v === 'string') return Number(v) || 0;
    if (typeof v === 'object'){
      return Object.values(v).reduce((a, b) => a + (Number(b) || 0), 0);
    }
    return 0;
  };
  try{
    /* 优先用未读汇总接口：一次就给出全部 13 个分类
       （comment/award/follow/at/game_discount/heychat…），
       比按分类拉列表便宜，而且 total 是现成的。 */
    const d = await get('/api/unreadnum', 8000);
    const r = (d && d.result) || {};
    if (r && Object.keys(r).length){
      window.__unread = r;
      n = Number(r.total) || Object.keys(r).reduce((a, k) => a + (Number(r[k]) || 0), 0);
    } else {
      throw new Error('empty');
    }
  }catch(e){
    /* 兜底：老路子，只拿到一个总数 */
    try{
      const d = await get('/api/messages?kind=social&ltype=0', 8000);
      n = pickUnread(d && d.unread);
    }catch(e2){ n = 0; }
  }
  let badge = btn.querySelector('.tb-badge');
  if (!n){
    if (badge) badge.remove();
    btn.classList.remove('has-unread');
    return;
  }
  if (!badge){
    badge = document.createElement('i');
    badge.className = 'tb-badge';
    btn.appendChild(badge);
  }
  badge.textContent = n > 99 ? '99+' : String(n);
  btn.classList.add('has-unread');
}
window.refreshUnreadBadge = refreshUnreadBadge;

/* ══ 新消息轮询 ════════════════════════════════════════
   /bbs/app/api/notify/alert 和 follow/alert 只回一个 timestamp，
   轻量、适合轮询：时间戳变了说明有新通知/新关注，再去刷新未读角标。
   不直接拉列表，省流量也不打扰。 */
const __alertSeen = { notify: 0, follow: 0 };
let __alertTimer = 0;
async function pollAlertsOnce(){
  let changed = false;
  for (const [k, path] of [['notify', '/api/x?k=notifyalert'], ['follow', '/api/x?k=followalert']]){
    try{
      const d = await get(path, 8000);
      const ts = Number(((d && (d.result || d)) || {}).timestamp || 0);
      if (!ts) continue;
      if (__alertSeen[k] && ts > __alertSeen[k]) changed = true;
      __alertSeen[k] = ts;
    }catch(e){}
  }
  if (changed) { try{ await refreshUnreadBadge(); }catch(e){} }
}
function startAlertPoll(){
  if (__alertTimer) return;
  pollAlertsOnce();
  __alertTimer = setInterval(pollAlertsOnce, 60000);   /* 一分钟一次足够 */
}
window.startAlertPoll = startAlertPoll;

/* 统一导航栈：记录用户浏览的层级，帖子详情与个人资料都入栈。
   元素形如 { type:'post'|'user', id, scroll }
   —— 关闭当前页时弹出上一项并按 type 恢复对应面板，
      这样「列表→帖子A→资料页B→帖子C」能依次退回 B、A、列表。 */
window.__navStack = window.__navStack || [];
window.__curView = null;          /* { type, id } */

/* ══ V195 · 页面栈：多级页面共存（不再共用同一个面板互相覆盖） ══════════
   进入新页面前把当前整页 DOM（panel + backdrop + 滚动位置）摘下来存进栈；
   关闭当前页时移除当前页、把上一页原样挂回来（DOM/事件/滚动/页签状态都保留）。 */
window.__pageStack = [];
window.__pageTop = null;             /* { kind:'user'|'post'|'game', id } */
window.__PAGE_IDS = { user: ['userPanel', 'userBackdrop'], post: ['postPanel', 'postBackdrop'], game: ['gamePanel', 'gameBackdrop'] };
window.__pageEnsure = function(kind){
  const ids = window.__PAGE_IDS[kind];
  let panel = document.getElementById(ids[0]);
  if (!panel){
    panel = document.createElement('aside');
    panel.id = ids[0];
    panel.className = kind === 'user' ? 'panel wide' : 'panel';
    const inner = document.createElement('div');
    inner.className = 'panel-inner';
    inner.id = ids[0] + 'Inner';
    panel.appendChild(inner);
    document.body.appendChild(panel);
  }
  if (!document.getElementById(ids[1])){
    const bd = document.createElement('div');
    bd.className = 'panel-backdrop';
    bd.id = ids[1];
    document.body.insertBefore(bd, panel);
  }
  return panel;
};
window.__pagePushTop = function(kind, id){
  const top = window.__pageTop;
  if (top && top.kind === kind && String(top.id) === String(id)) return false;   /* 同一页刷新，不压栈 */
  if (top){
    const ids = window.__PAGE_IDS[top.kind];
    const panel = document.getElementById(ids[0]);
    const bd = document.getElementById(ids[1]);
    if (panel){
      const sc = panel.querySelector('.panel-inner');
      window.__pageStack.push({
        kind: top.kind, id: top.id, panel: panel, bd: bd,
        scroll: sc ? sc.scrollTop : 0,
        curView: window.__curView || null,
        gameStack: (top.kind === 'game' && window.__gameStack) ? JSON.parse(JSON.stringify(window.__gameStack)) : null
      });
      if (panel.parentNode) panel.parentNode.removeChild(panel);
      if (bd && bd.parentNode) bd.parentNode.removeChild(bd);
    }
    window.__pageTop = null;
  }
  return true;
};
window.__pageBack = function(){
  const st = window.__pageStack;
  if (!st || !st.length) return false;
  const top = window.__pageTop;
  if (top){
    const ids = window.__PAGE_IDS[top.kind];
    const panel = document.getElementById(ids[0]);
    const bd = document.getElementById(ids[1]);
    if (top.kind === 'game'){ try { if (typeof window.__gdStopMedia === 'function') window.__gdStopMedia(); } catch(e){} }
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    if (bd && bd.parentNode) bd.parentNode.removeChild(bd);
  }
  const e = st.pop();
  if (e.bd){
    if (e.bd.parentNode) e.bd.parentNode.removeChild(e.bd);
    document.body.appendChild(e.bd);
    e.bd.classList.add('show');
  }
  if (e.panel.parentNode) e.panel.parentNode.removeChild(e.panel);
  document.body.appendChild(e.panel);
  e.panel.classList.add('show');
  const sc = e.panel.querySelector('.panel-inner');
  if (sc && e.scroll){
    /* V243 · 关掉帖子/评论详情回到原页时直接定位，不要从顶部滑下来的动画 */
    if (typeof window.setScrollInstant === 'function') window.setScrollInstant(sc, e.scroll);
    else sc.scrollTop = e.scroll;
  }
  window.__pageTop = { kind: e.kind, id: e.id };
  window.__curView = e.curView || (e.kind === 'user' ? { type: 'user', id: e.id } : (e.kind === 'post' ? { type: 'post', id: e.id } : null));
  if (e.kind === 'game' && e.gameStack) window.__gameStack = e.gameStack;
  return true;
};

/* 把当前视图压栈（由 openPost / openUser 在打开新页前调用） */
function navPushCurrent(){
  /* V195 · 页面栈接管导航后，旧的 __navStack 不再入栈（否则关闭到栈底时会被旧条目重新打开） */
  if (window.__pageStack) return;
  if (window.__restoring) return;
  const v = window.__curView;
  if (!v || !v.id) return;
  const sc = v.type === 'post'
    ? document.querySelector('.post-main-scroll')
    : document.querySelector('#userPanelInner');
  window.__navStack.push({ type: v.type, id: v.id, scroll: sc ? sc.scrollTop : 0 });
}

/* 详情页里的 <video id="postVideo"> 也在同一套进度记忆里 */
function bindPostVideoProgress(retry){
  const v = document.querySelector('#postVideo');
  if (!v){
    /* 帖子内容是异步渲染的，DOM 还没出来就稍后再试几次 */
    if ((retry || 0) < 12) setTimeout(() => bindPostVideoProgress((retry || 0) + 1), 150);
    return;
  }
  if (v.dataset.progBound) return;
  v.dataset.progBound = '1';
  vApplyProgress(v, v.currentSrc || v.src);
  const save = () => vSaveProgress(v, v.currentSrc || v.src);
  v.addEventListener('timeupdate', save);
  v.addEventListener('pause', save);
  v.addEventListener('ended', save);
}

async function openPost(id, fromEl, opts){
  /* V282 · 每次重新进入帖子，实况图都允许“首次自动播一遍”（之前全局去重导致再进不播） */
  window.__livePlayed = new Set();
  /* 未登录：强制扫码登录，不进入帖子详情，也不弹人机验证页 */
  if (!me.logged){
    window.__pendingPost = String(id);
    try { openLogin(); } catch(e){ setTimeout(function(){ try { openLogin(); } catch(_){} }, 80); }
    try { toast('请先扫码登录后再查看帖子'); } catch(e){}
    return;
  }
  window.__pagePushTop('post', id);
  window.__pageEnsure('post');
  const panel=$('#postPanel'), bd=$('#postBackdrop'), inner=$('#postPanelInner');
  window.__pageTop = { kind: 'post', id: String(id) };
  try { panel.classList.remove('verify-mode'); } catch(e){}
  const cur = window.__curView;
  /* 从别处进入帖子：把当前视图压栈（同一帖子重复打开则不压） */
  if (!(cur && cur.type === 'post' && String(cur.id) === String(id))){
    navPushCurrent();
  }
  window.__curView = { type: 'post', id: String(id) };
  window.__curPostId = String(id);
  window.__replyTo = null;
  /* 转场起点：让放大动画从被点击的那张卡片位置长出来（小红书那种观感） */
  if (fromEl && fromEl.getBoundingClientRect){
    const r = fromEl.getBoundingClientRect();
    panel.style.transformOrigin =
      (r.left + r.width / 2) + 'px ' + (r.top + r.height / 2) + 'px';
  } else {
    panel.style.transformOrigin = '50% 50%';
  }
  /* 进详情页前，把列表区里正在播的视频停掉 —— 否则两层同时出声 */
  pauseVideosIn(document.querySelector('#stage') || document.body);

  /* 打开帖子时把它抬到最上层，并把其它面板压到遮罩之下。
     帖子面板比资料页矮，只靠 z-index 抬高层级的话，资料页会从上下
     露出边缘，看着像"帖子被压在资料页后面"。 */
  panel.style.setProperty('z-index', '90', 'important');
  if (bd) bd.style.setProperty('z-index', '89', 'important');
  /* V189 · 若从游戏详情(96)里打开帖子 → 帖子页要盖在游戏面板上 */
  const _gpP = $('#gamePanel');
  if (_gpP && _gpP.classList.contains('show')){
    panel.style.setProperty('z-index', '112', 'important');
    if (bd) bd.style.setProperty('z-index', '111', 'important');
  }
  /* 只保留「最新的帖子详情 + 个人资料」两层面板：
     消息/动态/收藏/历史这类列表面板打开帖子时直接关掉，不再叠在下面；
     个人资料页保留（用户可能要从帖子返回到它），但压到遮罩之下。 */
  const act = document.querySelector('#actPanel');
  if (act && act.classList.contains('show')){
    try { closeAct(); } catch(e){ act.classList.remove('show'); }
  }
  const up = document.querySelector('#userPanel');
  if (up && up.classList.contains('show')){
    up.dataset.prevZ = up.style.getPropertyValue('z-index') || '';
    up.style.setProperty('z-index', '78', 'important');   /* 压到遮罩 89 之下 */
  }
  bd.classList.add('show'); panel.classList.add('show');
  if (!(opts && opts.quiet)) inner.innerHTML='<div class="post-shell"><div class="post-main"><div class="panel-bar"><button class="btn-back icon-only btn-close" onclick="closePost()" title="关闭"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12"/></svg></button></div><div class="spinner"></div></div></div>';
  try{
    const d=await get(`/api/post?link_id=${id}&limit=20&pages=2`);
    if(d.need_login||d.status==='show_captcha'){
      try { panel.classList.add('verify-mode'); } catch(e){}
      inner.innerHTML='<div class="post-main-full"><div class="panel-bar"><button class="btn-back icon-only btn-close" onclick="closePost()" title="关闭"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg></button></div>' + verifyHTML(d.cooldown || 180) + '</div>';
      bindVerify(inner.querySelector('.verify-view'), () => { try { openPost(id); } catch(e){} }, () => { try { closePost(); } catch(e){} });
      return;
    }
    /* 接口返回空数据（帖子被删/不存在/id 非法）时给明确提示，
       否则会渲染出一个「发布于 / 关注 / （无正文）」的空骨架 */
    if (!d || !d.link || (!d.link.linkid && !d.link.link_id)){
      /* 帖子被删/下架时小黑盒返回 status:failed + msg（如「抱歉，没有找到你要的帖子」）。
         不占整个详情面板：直接关掉面板，弹一条小提示（toast）带出服务端原话。 */
      const why = (d && d.msg) ? String(d.msg) : '帖子不存在或已被删除';
      try { closePostPanel(); } catch(e){}
      try { toast(why); } catch(e){}
      return;
    }
    const L=d.link||{}, floors=(d.floors||[]).filter(cmNotDeleted), meta=d.meta||{}, u=L.user||{}, games=arr(d.games);
  /* 打开帖子就记一次：上报云端（云端历史才有记录）+ 写本地兜底
     云端对浏览时长有阈值要求，先按 12 秒上报，离开时若停留更久再补一次 */
  try{
    const lid0 = String(L.linkid || L.link_id || id || '');
    if (lid0){
      const t0 = Date.now();
      recordHist(lid0, L);
      get('/api/viewreport?link_id=' + encodeURIComponent(lid0) + '&ms=12000').catch(()=>{});
      /* 关闭帖子时，如果真实停留超过 12 秒，再报一次真实时长 */
      window.__viewT0 = { lid: lid0, t: t0 };
    }
  }catch(e){}
    markRead(id, L);
  bindPostVideoProgress();

    /* 帖子分两种排法：
       - 文章（长文 + 正文里嵌图）：图片留在正文原位，不抽出来，保持原作者的图文节奏
       - 个人动态（短文字 + 配图）：文字在上、图片在下面的大图区
       判断依据：正文里有没有内嵌图 + 纯文本长度。 */
    const bodyHtml = richText(L.text, L) || '<p>' + esc(L.description||'（无正文）') + '</p>';
    const gallery = [];
    const galleryLive = [];   /* V281 · 与 gallery 同下标：该图对应的实况 live_url（没有为空串） */
    const inlineImgs = (bodyHtml.match(/<img([^>]*)>/gi) || []).filter(m => !/cb-emoji/i.test(m));
    const plainLen = bodyHtml.replace(/<[^>]+>/g, '').replace(/\s/g, '').length;
    /* 优先用接口给的 is_article（最准），拿不到再用「有内嵌图 + 够长」兜底。
       视频帖优先按视频处理，不再当文章排。 */
    const videoUrl = L.video_url || (L.video_info && L.video_info.url) || '';
    const hasVideo = Number(L.has_video) === 1 && !!videoUrl;
    /* V282 · 只有接口明确 is_article=1 才算文章；is_article=0 的普通图文帖（哪怕字多）也走图集 */
    const isArticle = !hasVideo && (Number(L.is_article) === 1
      || (L.is_article == null && inlineImgs.length > 0 && plainLen > 150));

    let textOnly = bodyHtml;
    if (isArticle){
      /* 文章：图片原样留在正文里，gallery 只做查看器的图集索引 */
      inlineImgs.forEach(m => {
        const src = (m.match(/src=["']([^"']+)["']/i) || [])[1];
        if (src){ gallery.push(src); galleryLive.push(''); }
      });
    } else {
      /* V281 · 动态：正文里的图全部抽进同一个图集（实况 + 静态不再分开），实况地址按同下标记进 galleryLive */
      try {
        const gbox = document.createElement('div');
        gbox.innerHTML = textOnly;
        /* V282 · 按 DOM 顺序遍历 img（实况图和静态图顺序/下标一一对应，不再把实况排到最前） */
        [...gbox.querySelectorAll('img')].forEach(im => {
          if (im.classList.contains('cb-emoji')) return;
          const lw = im.closest('.live-wrap');
          const src = im.getAttribute('data-src') || im.getAttribute('src') || '';
          if (src){ gallery.push(src); galleryLive.push(lw ? (lw.dataset.live || '') : ''); }
          if (lw) lw.remove(); else im.remove();
        });
        textOnly = gbox.innerHTML;
      } catch(e){}
      /* 正文没图就用帖子自带的配图 */
      if (!gallery.length){
        arr(L.imgs && L.imgs.length ? L.imgs : L.thumbs).forEach(u => { gallery.push(u); galleryLive.push(''); });
      }
    }
    const topics = arr(L.topics).slice(0, 5);
    const totalCm = meta.total_floor_num || floors.length || 0;
    /* 排序档位由接口给（热门 / 正序 / 倒序），不要写死 */
    const cmSorts = arr(meta.sort_filter);
    const sortsHtml = cmSorts.length
      ? '<span class="cm-sorts">' + cmSorts.map((s, i) =>
          '<button class="' + (i === 0 ? 'on' : '') + '" data-sort="' + esc(s.key || '') + '">' +
            esc(s.text || '') + '</button>').join('') + '</span>'
      : '';
    /* richText 出来的 img src 可能已经是 /img?url=… 代理地址，别再包一层 */
    const toSrc = u => /\/img\?url=/.test(u) ? u : imgU(u);

    const LIVE_BADGE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.1 2.5" stroke-linecap="round"/><circle cx="12" cy="12" r="5.1" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="12" cy="12" r="1.9" fill="currentColor" stroke="none"/></svg>';
    const LIVE_SND_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.2L12 6v12l-4.8-3.5H4z" fill="currentColor"/><path class="w1" d="M15 9.2a4 4 0 010 5.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path class="w2" d="M17.4 7a7.2 7.2 0 010 10" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path class="mute" d="M15.6 9.4l4.6 5.2m0-5.2l-4.6 5.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
    const mediaHtml = gallery.length
      ? '<div class="pg-img">' +
          '<div class="pg-blur" id="pgBlur" style="background-image:url(' + toSrc(gallery[0]) + ')"></div>' +
          '<img id="pgImg" src="' + toSrc(gallery[0]) + '" alt="">' +
          '<video id="pgVid" class="pg-vid" muted playsinline preload="none" hidden></video>' +
          '<span id="pgLiveBadge" class="live-badge pg-live-badge" hidden title="实况照片" aria-label="实况照片">' + LIVE_BADGE_SVG + '</span>' +
          '<span id="pgLiveSnd" class="live-snd pg-live-snd" hidden title="关闭声音">' + LIVE_SND_SVG + '</span>' +
        (gallery.length > 1
          ? '<button class="pg-nav prev" data-step="-1" aria-label="上一张"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 6l-6 6 6 6"/></svg></button>' +
            '<button class="pg-nav next" data-step="1" aria-label="下一张"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 6l6 6-6 6"/></svg></button>' +
            '<div class="pg-dots">' + gallery.map((_, i) =>
              '<i' + (i === 0 ? ' class="on"' : '') + '></i>').join('') + '</div>' +
            '<span class="pg-count">1/' + gallery.length + '</span>'
          : '') +
        '</div>'
      : '<div class="pg-empty">这篇没有配图</div>';

    inner.innerHTML = `
      <div class="post-shell">
        <section class="post-main">
          <div class="post-main-bar"><button class="btn-back icon-only btn-close" onclick="closePost()" title="关闭"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12"/></svg></button>
            ${me.uid && String(u.userid) === String(me.uid)
              ? '<button class="btn-del" data-lid="' + esc(String(L.linkid||L.link_id||'')) + '">删除</button>' : ''}
          </div>
          <div class="post-main-scroll">
            <h1 class="post-title">${emojiText(esc(L.title||''))}</h1>
      <div class="post-byline">
              ${u.avatar ? '<img class="pa-av" src="' + imgU(u.avatar) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '<span class="pa-av"></span>'}
              <span class="pa-name" data-user="${u.userid||''}">${esc(u.username||'')}</span>${(() => {
                /* 和卡片作者区保持一致：徽章在前、等级在后 */
                const lv = (u.level_info && u.level_info.level) || u.level || 0;
                const lvHtml = lv ? (levelBadge(lv) || '') : '';
                const got = arr(u.medals).filter(m => m && Number(m.achieved) === 1 && m.img_url);
                const bd = got.find(m => Number(m.medal_id) === 31) || got[0];
                const bHtml = bd
                  ? '<img class="pc-cert" src="' + imgU(bd.img_url) + '" loading="lazy" alt="" title="' +
                    esc(String(bd.name || '认证')) + '" onerror="imgFallback(this)">'
                  : '';
                return (lvHtml || bHtml) ? '<span class="pa-tags">' + bHtml + lvHtml + '</span>' : '';
              })()}
              <span class="pa-meta"><span class="pa-time">发布于${ts(L.create_at)}${L.modify_at && L.modify_at > (L.create_at||0) ? ` · 更新于${ts(L.modify_at)}` : ''}</span>${L.ip_location ? `<span class="pa-time pa-ip">${esc(L.ip_location)}</span>` : ''}</span>
              ${me.uid && String(u.userid) !== String(me.uid)
                ? '<button class="btn-follow" data-uid="' + esc(u.userid||'') + '">关注</button>' : ''}
            </div>
            ${hasVideo ? '<div class="post-video"><video id="postVideo" src="' + esc(vidU(videoUrl, L.linkid || L.link_id)) + '"'
                + ' poster="' + esc(toSrc(L.video_thumb || (arr(L.thumbs)[0] || ''))) + '"'
                + ' controls playsinline preload="metadata"></video></div>' : ''}
            ${textOnly.trim() ? '<div class="post-text">' + textOnly + '</div>' : ''}
            ${topics.length ? '<div class="post-tags">' + topics.map(t =>
              '<span data-topic="' + esc(t.topic_id||t.id||t.name||'') + '" data-tname="' + esc(t.name||'') + '">' +
                ((t.pic || t.pic_url || TOPIC_ICONS[t.name]) ? '<img src="' + imgU(t.pic || t.pic_url || TOPIC_ICONS[t.name]) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
                esc(t.name||'') + '</span>').join('') + '</div>' : ''}
            ${!isArticle && gallery.length ? '<div class="post-gallery post-media">' + mediaHtml + '</div>' : ''}
          </div>
        </section>

        <aside class="post-side">
          <div class="cm-head">
            ${sortsHtml}
            <div class="post-foot">
              <button class="pf-btn pf-like${Number(L.is_award_link) === 1 ? ' on' : ''}" data-lid="${esc(String(L.linkid||L.link_id||''))}"><i class="hbi hbi-like">&#xE995;</i><span>${L.link_award_num||0}</span></button><button class="pf-btn pf-fav${Number(L.is_favour) === 1 ? ' on' : ''}" data-lid="${esc(String(L.linkid||L.link_id||''))}"><i class="hbi hbi-star">&#xE9F2;</i><span>${L.favour_count||0}</span></button><span class="pf-btn pf-static"><i class="hbi hbi-comment">&#xE970;</i><span>${L.comment_num||totalCm}</span></span><button class="pf-btn pf-share" data-share="${esc(String(L.share_url||''))}"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg></button>
            </div>
          </div>
          <div class="post-side-scroll" id="floorList">${floors.map((f,i)=>floorHTML(f,i)).join('')||'<div class="empty">还没有评论</div>'}
            ${(meta.has_more_floors && floors.length < Number(meta.total_floor_num || 0))
              ? '<div class="floor-more-tip" id="floorMoreTip">上滑加载更多评论</div>' : ''}
          </div>
          <div class="cm-box">
            <div class="cm-composer">
              <div class="cm-reply" id="cmReply" hidden></div>
              <div class="cm-pending" id="cmPending" hidden></div>
              <div id="cmInput" class="cm-editor" contenteditable="true" role="textbox" aria-multiline="true" data-ph="说点什么…" spellcheck="false"></div>
              <div class="cm-divider"></div>
              <div class="cm-toolbar">
                <button class="cm-ico" id="cmEmoji" title="表情" type="button">
                  <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.2 4.2 0 0 0 7 0M9 9.5h.01M15 9.5h.01" stroke-linecap="round"/></svg>
                </button>
                <button class="cm-ico" id="cmImage" title="上传图片" type="button">
                  <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4.5" width="18" height="15" rx="3"/><circle cx="8.5" cy="10" r="1.6"/><path d="M4.5 17l4.6-4.6a1.6 1.6 0 0 1 2.2 0L15 16" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </button>
                <button class="cm-ico cm-at" id="cmAt" title="提醒谁看（@）" type="button">@</button>
                <button class="cm-ico cm-cy2" id="cmCy" title="插眼（CY）" type="button">Cy</button>
                <button id="cmSend" type="button">发送</button>
              </div>
            </div>
          </div>
          </aside>
      </div>`;

    /* 评论列表加载器
       · 默认（首屏来自 /api/post 的 link/tree 分页）：滚动 → /api/post?page=N 追加
       · 点了「正序/倒序/热门」后：排序 handler 把全部数据（已全局排序）交给 setLocal，
         这里按 40 条一段做本地滚动加载（不再发网络请求） */
    (function(){
      const box = inner.querySelector('#floorList');
      if (!box) return;
      const lid = String(L.linkid || L.link_id || '');
      let page = Number(d.pages_loaded || 1) + 1;
      const total = Number(d.total_page || 1);
      let totalNum = Number(meta.total_floor_num || 0);
      let busy = false, done = false;
      let localAll = null;
      const CHUNK = 40;
      const seen = new Set();
      box.querySelectorAll('.floor').forEach(f => { const cid = f.dataset.cid; if (cid) seen.add(String(cid)); });

      const tipEl = () => box.querySelector('#floorMoreTip');
      const ensureTip = () => {
        let t = tipEl();
        if (!t){ t = document.createElement('div'); t.className = 'floor-more-tip'; t.id = 'floorMoreTip'; box.appendChild(t); }
        return t;
      };
      const finish = () => {
        done = true;
        const t = ensureTip();
        t.textContent = totalNum ? '没有更多评论了（共 ' + totalNum + ' 层）' : '没有更多评论了';
        t.classList.add('end');
        t.classList.remove('loading');
      };
      const appendFloors = (floors) => {
        const t = ensureTip();
        const tmp = document.createElement('div');
        tmp.innerHTML = floors.map((f, i) => floorHTML(f, i)).join('');
        [...tmp.children].forEach(node => box.insertBefore(node, t));
        bindFloors(box);
        bindFloorLikes(box);
      };
      const loadMore = async () => {
        if (busy || done) return;
        busy = true;
        let t = ensureTip();
        try{
          if (localAll){
            const chunk = localAll.splice(0, CHUNK);
            if (chunk.length) appendFloors(chunk);
            busy = false;
            if (!localAll.length){ finish(); return; }
            t = ensureTip(); t.classList.remove('loading','end');
            t.textContent = '上滑加载更多评论（已 ' + box.querySelectorAll('.floor').length + ' / ' + totalNum + '）';
            if (box.scrollHeight <= box.clientHeight + 40) setTimeout(loadMore, 0);
            return;
          }
          t.textContent = '加载中…';
          t.classList.add('loading');
          const dd = await get('/api/post?link_id=' + encodeURIComponent(lid) +
                               '&limit=20&page=' + page + '&pages=2');
          const fresh = arr(dd.floors).filter(f => {
            if (!cmNotDeleted(f)) return false;
            const cid = String(f.commentid || f.floor_num || '');
            if (!cid || seen.has(cid)) return false;
            seen.add(cid);
            return true;
          });
          if (fresh.length) appendFloors(fresh);
          page += Number(dd.pages_loaded || 1);
          busy = false;
          t = ensureTip();
          t.classList.remove('loading');
          if (!fresh.length && page > total){ finish(); return; }
          t.textContent = '上滑加载更多评论（已 ' + box.querySelectorAll('.floor').length + ' / ' + totalNum + '）';
          if (box.scrollHeight <= box.clientHeight + 40) loadMore();
        } catch (e){
          busy = false;
          t = ensureTip(); t.classList.remove('loading');
          t.textContent = '加载失败，上滑重试';
        }
      };
      box.addEventListener('scroll', () => {
        if (busy || done) return;
        if (box.scrollTop + box.clientHeight >= box.scrollHeight - 240) loadMore();
      }, { passive: true });

      window.__cmLoader = {
        /* 排序切换后：把剩余楼层交给本地分段渲染 */
        setLocal(arr2, total2){
          localAll = (arr2 || []).filter(cmNotDeleted);
          if (typeof total2 === 'number' && total2 > 0) totalNum = total2;
          done = false; busy = false;
          seen.clear();
          box.querySelectorAll('.floor').forEach(f => { const cid = f.dataset.cid; if (cid) seen.add(String(cid)); });
          const t = ensureTip();
          t.classList.remove('end', 'loading');
          if (!localAll.length){ finish(); return; }
          t.textContent = '上滑加载更多评论（已 ' + box.querySelectorAll('.floor').length + ' / ' + totalNum + '）';
          if (box.scrollHeight <= box.clientHeight + 40) setTimeout(loadMore, 0);
        }
      };

      /* 首屏内容不足一屏时自动补一页 */
      if (box.scrollHeight <= box.clientHeight + 40) loadMore();
    })();

    /* 空闲预取收藏：让「收藏」面板打开即出内容，不用现场等 1.5 秒 */
    setTimeout(() => { get('/api/favours').catch(() => {}); }, 2500);

    /* 回到顶部：评论列表滚过一屏后出现 */
    (function(){
      const side = inner.querySelector('.post-side');
      const sc = inner.querySelector('.post-side-scroll');
      if (!side || !sc) return;
      const btn = document.createElement('button');
      btn.id = 'backTopBtn';
      btn.className = 'to-top back-top';   /* 与主页共用同一套外观，位置由 .back-top 覆盖 */
      btn.title = '回到顶部';
      btn.innerHTML = '<svg class="tri" viewBox="0 0 24 24" width="16" height="16" ' +
        'fill="none" stroke="currentColor" stroke-width="2.6" ' +
        'stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M5 15l7-7 7 7"/></svg>';   /* 和主页同一个 chevron */
      side.appendChild(btn);
      /* 悬在评论输入栏上方：输入栏高度会随多行输入/图片缩略图变化，用 ResizeObserver 跟着 */
      const cmBoxEl = inner.querySelector('.cm-box');
      const fitTop = () => { try { btn.style.setProperty('bottom', ((cmBoxEl ? cmBoxEl.offsetHeight : 0) + 14) + 'px', 'important'); } catch(e){} };
      fitTop();
      if (window.ResizeObserver && cmBoxEl){ try { new ResizeObserver(fitTop).observe(cmBoxEl); } catch(e){} }
      btn.onclick = () => {
        sc.scrollTo({ top: 0, behavior: 'smooth' });
      };
      sc.addEventListener('scroll', () => {
        btn.classList.toggle('show', sc.scrollTop > 240);
      }, { passive: true });
    })();

    /* 图片全部加载失败时把容器收起来，避免留一块空白 */
  (function(){
    const box = inner.querySelector('.post-gallery');
    if (!box) return;
    const imgs = [...box.querySelectorAll('img')];
    if (!imgs.length){ box.remove(); return; }
    let bad = 0;
    imgs.forEach(im => {
      if (im.complete && im.naturalWidth === 0) bad++;
      im.addEventListener('error', () => {
        im.style.display = 'none';
        bad++;
        if (bad >= imgs.length) box.remove();
      }, { once: true });
    });
  })();

  /* 图片轮播（文章模式不渲染 .post-media，这里要确认节点存在） */
    if (gallery.length > 1 && inner.querySelector('.post-media')){
      const wrap = inner.querySelector('.post-media');
      const img = inner.querySelector('#pgImg');
      const blur = inner.querySelector('#pgBlur');
      const dots = arr(inner.querySelectorAll('.pg-dots i'));
      const cnt = inner.querySelector('.pg-count');
      let cur = 0;
      /* V283 · 切图先预加载再换（避免中间出现白/空帧导致卡一下），并预加载前后两张 */
      const preload = (u) => { try { const im = new Image(); im.src = u; } catch(e){} };
      let goSeq = 0;
      const go = (i) => {
        const next = (i + gallery.length) % gallery.length;
        /* V285 · 下标/小点/计数立即更新（快速连点也按最新下标累加，徽标同步不会错位）；
           图片依然等预加载完再换，序列号保证只应用最后一次点击 */
        cur = next;
        dots.forEach((d, k) => d.classList.toggle('on', k === cur));
        if (cnt) cnt.textContent = (cur + 1) + '/' + gallery.length;
        const mySeq = ++goSeq;
        const src = toSrc(gallery[next]);
        const apply = () => {
          if (mySeq !== goSeq) return;
          img.src = src;
          if (blur) blur.style.backgroundImage = 'url(' + src + ')';
          preload(toSrc(gallery[(next + 1) % gallery.length]));
          preload(toSrc(gallery[(next - 1 + gallery.length) % gallery.length]));
        };
        try {
          const pre = new Image();
          let done = false;
          const once = () => { if (!done){ done = true; apply(); } };
          pre.onload = once; pre.onerror = once;
          pre.src = src;
          if (pre.complete) once();
          setTimeout(once, 300);   /* 兜底：慢网也不至于卡住 */
        } catch(e){ apply(); }
      };
      inner.querySelectorAll('.pg-nav').forEach(b => b.onclick = () => go(cur + Number(b.dataset.step)));
      const mEl = inner.querySelector('.post-media');
      mEl.classList.add('has-nav');
      /* 图片比可视区高时贴顶显示（长图从头看起），否则居中 */
      const markScroll = () => mEl.classList.toggle('scrollable',
        mEl.scrollHeight > mEl.clientHeight + 2);
      if (img.complete) markScroll(); else img.onload = markScroll;
      const goWrap = go;
      inner.querySelectorAll('.pg-nav').forEach(b => {
        const old = b.onclick;
        b.onclick = () => { old(); requestAnimationFrame(markScroll); };
      });
      /* 点大图看原图 */
      img.onclick = () => openViewer(toSrc(gallery[cur]), gallery.map(toSrc));
      if (dots[0]) dots.forEach((d, k) => d.onclick = () => go(k));
    } else if (inner.querySelector('#pgImg')) {
      const one = inner.querySelector('#pgImg');
      const only = toSrc(gallery[0]);
      one.onclick = () => openViewer(only, [only]);
    }
    /* V284 · 图集 图片→实况 映射（放大查看器用） */
    (function(){
      try {
        window.__liveMap = window.__liveMap || {};
        gallery.forEach((u, i) => {
          const lu = galleryLive[i];
          if (!lu) return;
          window.__liveMap[u] = lu;
          window.__liveMap[toSrc(u)] = lu;
          window.__liveMap[vSrc(u)] = lu;
        });
      } catch(e){}
    })();

    /* V283 · 预热实况转码：打开帖子就后台请一次 /live（服务端把 .mov 转成 mp4 缓存），切到实况时基本秒开 */
    (function(){
      try {
        const seen = new Set();
        galleryLive.forEach(u => {
          if (!u || seen.has(u)) return;
          seen.add(u);
          fetch((window.__MEDIA_ORIGIN__ || '') + '/live?url=' + encodeURIComponent(u)).catch(()=>{});
        });
      } catch(e){}
    })();

    /* V281 · 图集里的实况照片：当前图是实况时自动播一遍（同 url 只自动一次）；点徽标重播；声音按钮切换 */
    (function(){
      const box = inner.querySelector('.post-media');
      if (!box) return;
      const v = inner.querySelector('#pgVid');
      const badge = inner.querySelector('#pgLiveBadge');
      const snd = inner.querySelector('#pgLiveSnd');
      if (!v || !badge || !snd) return;
      if (!window.__livePlayed) window.__livePlayed = new Set();
      let playing = false;
      const curIdx = () => {
        const cnt = box.querySelector('.pg-count');
        if (cnt){ const m = /\d+/.exec(cnt.textContent || ''); if (m) return Math.max(0, Number(m[0]) - 1); }
        return 0;
      };
      const syncSnd = () => { snd.classList.toggle('off', !!v.muted); snd.setAttribute('title', v.muted ? '打开声音' : '关闭声音'); };
      const stop = () => { try { v.pause(); } catch(e){}; v.hidden = true; playing = false; snd.hidden = true; box.classList.remove('pg-live-playing'); };
      const play = () => {
        const idx = curIdx(); const url = galleryLive[idx] || '';
        if (!url) return;
        const src = (window.__MEDIA_ORIGIN__ || '') + '/live?url=' + encodeURIComponent(url);
        if (v.getAttribute('src') !== src) v.setAttribute('src', src);
        try { v.currentTime = 0; } catch(e){}
        v.muted = false;
        const p = v.play();
        if (p && p.catch) p.catch((err) => { if (err && err.name !== 'NotAllowedError') return; if (!v.muted){ v.muted = true; syncSnd(); try { const p2 = v.play(); if (p2 && p2.catch) p2.catch(()=>{}); } catch(e){} } });
        v.hidden = false; playing = true; snd.hidden = false; box.classList.add('pg-live-playing');
        syncSnd();
      };
      const refresh = () => {
        const idx = curIdx(); const url = galleryLive[idx] || '';
        badge.hidden = !url;
        if (playing) stop();
        if (!url){ snd.hidden = true; return; }
        snd.hidden = true;
        if (!window.__livePlayed.has(url)){
          window.__livePlayed.add(url);
          play();
        }
      };
      v.addEventListener('ended', stop);
      v.addEventListener('error', stop);
      badge.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); play(); });
      snd.addEventListener('click', (e) => {
        e.stopPropagation(); e.preventDefault();
        if (!playing){ play(); return; }
        v.muted = !v.muted; syncSnd();
        if (!v.muted){ try { const p = v.play(); if (p && p.catch) p.catch(()=>{}); } catch(e){} }
      });
      box.querySelectorAll('.pg-nav').forEach(b => { const old = b.onclick; b.onclick = () => { if (old) old(); setTimeout(refresh, 0); }; });
      box.querySelectorAll('.pg-dots i').forEach(d => { const old = d.onclick; d.onclick = () => { if (old) old(); setTimeout(refresh, 0); }; });
      refresh();
    })();

    /* 删帖：第一次点变「确认删除」，3 秒内再点才真删 */
    const delBtn = inner.querySelector('.btn-del');
    if (delBtn) delBtn.onclick = async () => {
      const lid = delBtn.dataset.lid;
      if (!lid) return toast('拿不到帖子 id');
      if (!delBtn.dataset.armed) {
        delBtn.dataset.armed = '1';
        delBtn.textContent = '确认删除';
        delBtn.classList.add('armed');
        setTimeout(() => {
          if (delBtn.isConnected) {
            delete delBtn.dataset.armed;
            delBtn.textContent = '删除';
            delBtn.classList.remove('armed');
          }
        }, 3000);
        return;
      }
      delBtn.disabled = true;
      delBtn.textContent = '删除中…';
      try {
        const r = await get('/api/delpost?link_id=' + encodeURIComponent(lid));
        if (r.ok) {
          toast('已删除');
          try { if (typeof window.__gvReviewDeleted === 'function') window.__gvReviewDeleted(lid); } catch (e){}
          closePost(); switchTab(state.tab);
        }
        else { toast(r.msg || '删除失败'); delBtn.disabled = false; delBtn.textContent = '删除'; }
      } catch (e) { toast('删除失败'); delBtn.disabled = false; delBtn.textContent = '删除'; }
    };
    /* 列表里刚点过赞/收藏（服务端状态位可能还没刷新）：详情进来按本地覆盖态渲染，状态保持一致 */
    try{ applyStatOverride(L.linkid || L.link_id || id); }catch(e){}
    try{ bindFloors(inner); }catch(e){ console.warn('bindFloors', e); }
    try{ bindViewer(inner); }catch(e){ console.warn('bindViewer', e); }
    /* 底部工具条：统一挂在 cm-box 上做委托，单个按钮出问题也不影响整体 */
    (function(){
      const box = inner.querySelector('.cm-box');
      const inp = inner.querySelector('#cmInput');
      if (!box || !inp) return;
      let pending = [];             // 已上传待发送的图片 URL
      const pendingBox = inner.querySelector('#cmPending');
      const renderPending = () => {
        if (!pendingBox) return;
        if (!pending.length){ pendingBox.hidden = true; pendingBox.innerHTML = ''; return; }
        pendingBox.hidden = false;
        pendingBox.innerHTML = pending.map((u, i) =>
          '<span class="cm-pend-item"><img src="' + imgU(u) + '" alt=""><button type="button" data-rm="' + i + '" title="移除">×</button></span>').join('');
        /* 点缩略图放大查看（复用全站看图器） */
        pendingBox.querySelectorAll('.cm-pend-item img').forEach((im, i) => {
          im.onclick = (ev) => { ev.stopPropagation(); try { openViewer(pending[i], pending.slice()); } catch(e){} };
        });
      };
      if (pendingBox) pendingBox.addEventListener('click', (ev) => {
        const b = ev.target.closest && ev.target.closest('[data-rm]');
        if (!b) return;
        pending.splice(Number(b.dataset.rm), 1);
        renderPending();
      });
      const uploadFiles = async (files) => {
        for (const f of files){
          toast('图片上传中…（' + (f.name || '') + '）');
          const b64 = await new Promise(res => {
            const r = new FileReader();
            r.onload = () => res(String(r.result).split(',')[1] || '');
            r.readAsDataURL(f);
          });
          try{
            const r = await fetch('/api/upload', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: f.name || 'upload.png', mime: f.type || 'image/png', data: b64 })
            }).then(x => x.json());
            if (r.ok && r.url) pending.push(r.url);
            else toast(r.msg || '上传失败');
          }catch(e){ toast('上传失败'); }
        }
        renderPending();
        if (pending.length) toast('已添加 ' + pending.length + ' 张图片');
      };
      const pickImage = () => {
        const fi = document.createElement('input');
        fi.type = 'file';
        fi.accept = 'image/*';
        fi.multiple = true;
        fi.onchange = () => {
          const files = Array.from(fi.files || []).slice(0, Math.max(0, 9 - pending.length));
          if (!files.length){ toast('最多 9 张图片'); return; }
          uploadFiles(files);
        };
        fi.click();
      };
      /* Ctrl+V 粘贴图片 → 自动上传为待发图片 */
      inp.addEventListener('paste', (ev) => {
        const cd = ev.clipboardData || window.clipboardData;
        if (!cd) return;
        const files = [];
        const items = cd.items || [];
        for (const it of items){
          if (it.kind === 'file' && /^image\//.test(it.type || '')){
            const f = it.getAsFile && it.getAsFile();
            if (f) files.push(f);
          }
        }
        if (!files.length) return;
        ev.preventDefault();
        const room = Math.max(0, 9 - pending.length);
        if (!room){ toast('最多 9 张图片'); return; }
        uploadFiles(files.slice(0, room));
      });
      window.__cmPending = () => pending;
      box.addEventListener('click', (ev) => {
        const btn = ev.target.closest && ev.target.closest('button');
        if (!btn) return;
        if (btn.id === 'cmImage'){
          ev.preventDefault();
          pickImage();
        }
      });
    })();

    try{ bindEmojiPicker(inner); }catch(e){ console.warn('bindEmojiPicker', e); }
    try{ bindMentionPicker(inner); }catch(e){ console.warn('bindMentionPicker', e); }
    try{ bindCyPicker(inner); }catch(e){ console.warn('bindCyPicker', e); }
    /* 游戏卡：点一下关详情、开搜索面板、按游戏名搜内容 */
    inner.querySelectorAll('.pg-game').forEach(g => {
      g.onclick = () => {
        const n = g.dataset.gname;
        if (!n) return;
        const inp = $('#topSearch');
        if (inp) inp.value = n;
        closePost();
        openSearch();
        doSearch(n);
      };
    });
    /* 收藏 / 取消收藏 */
    const favBtn = inner.querySelector('.pf-fav');
    if (favBtn) favBtn.onclick = async () => {
      const lid = favBtn.dataset.lid;
      if (!lid) return toast('拿不到帖子 id');
      const on = favBtn.classList.toggle('on');
      if (typeof playPop === 'function') playPop(favBtn);
      favBtn.disabled = true;
      try {
        const r = await get('/api/favour?linkid=' + encodeURIComponent(lid) + '&ftype=' + (on ? '1' : '2'));
        if (r.ok) {
          const sp = favBtn.querySelector('span');
          let favBase = 0;
          if (sp) {
            const n = Number(sp.textContent) || 0;
            favBase = n;
            sp.textContent = Math.max(0, n + (on ? 1 : -1));
          }
          favTimeSet(lid, on);
          toast(on ? '已收藏' : '已取消收藏');
          try { ovSet(lid, { fav: on ? 1 : 0, favCount: Math.max(0, favBase + (on ? 1 : -1)) }); applyStatOverride(lid); refreshPostStats(lid, inner, { fav: on ? 1 : 0, favBase: favBase }); } catch(e){}
        } else {
          favBtn.classList.toggle('on', !on);
          toast(r.msg || '操作失败');
        }
      } catch (e) { favBtn.classList.toggle('on', !on); toast('操作失败'); }
      favBtn.disabled = false;
    };
    /* 点赞帖子 */
    const likeBtn = inner.querySelector('.pf-like');
    if (likeBtn) likeBtn.onclick = async () => {
      const lid = likeBtn.dataset.lid;
      if (!lid) return toast('拿不到帖子 id');
      if (likeBtn.dataset.busy === '1') return;
      likeBtn.dataset.busy = '1';
      const liked = likeBtn.classList.contains('on');
      /* 点下去就先播动画，别等接口 —— 之前放在 r.ok 分支里，
         网络慢或返回异常时用户完全看不到反馈。 */
      if (typeof playPop === 'function') playPop(likeBtn);
      likeBtn.disabled = true;
      try {
        /* award_type: 1=点赞，0=取消点赞（实测：1→is_award_link=1，0→0 且数量回落） */
        const r = await get('/api/award?linkid=' + encodeURIComponent(lid) + '&atype=' + (liked ? '0' : '1'));
        if (r.ok) {
          likeBtn.classList.toggle('on', !liked);
          const sp = likeBtn.querySelector('span');
          const oldL = Number((sp && sp.textContent) || 0);
          if (sp) sp.textContent = String(Math.max(0, oldL + (liked ? -1 : 1)));
          toast(liked ? '已取消点赞' : '已点赞');
          try { ovSet(lid, { like: liked ? 0 : 1, likeCount: Math.max(0, oldL + (liked ? -1 : 1)) }); applyStatOverride(lid); refreshPostStats(lid, inner, { like: liked ? 0 : 1, likeBase: oldL }); } catch(e){}
        } else toast(r.msg || '操作失败');
      } catch (e) { toast('操作失败'); }
      delete likeBtn.dataset.busy;
      likeBtn.disabled = false;
    };
    /* 评论数：点了给同款反馈（首页卡片底栏的评论按钮有 pop 动效）并聚焦输入框 */
    const pfStatic = inner.querySelector('.post-foot .pf-static');
    if (pfStatic) pfStatic.onclick = () => {
      if (typeof playPop === 'function') playPop(pfStatic);
      const inp0 = inner.querySelector('#cmInput');
      if (inp0){ try { inp0.focus(); } catch(e){} }
    };
    /* 发评论 */
    const cmInput = inner.querySelector('#cmInput');
    const cmSend = inner.querySelector('#cmSend');
    if (cmSend) cmSend.onclick = async () => {
      const text = (cmText(cmInput) || '').trim();
      const lid = likeBtn ? likeBtn.dataset.lid : '';
      const isCy = !!(cmInput && cmInput.querySelector('.cm-cy-tag'));
      const pendImgs = (window.__cmPending && window.__cmPending()) || [];
      if (!text && !isCy && !pendImgs.length) return toast('写点什么');
      if (!lid) return toast('拿不到帖子 id');
      cmSend.disabled = true;
      cmSend.textContent = '发送中…';
      try {
        const imgs = pendImgs;
        let cu = '/api/comment?linkid=' + encodeURIComponent(lid) +
                 '&text=' + encodeURIComponent(text) + (isCy ? '&is_cy=1' : '');
        if (imgs.length) cu += '&imgs=' + encodeURIComponent(imgs.join(';'));
        /* 回复某条评论/楼中楼：reply_id=被回复的评论 id，root_id=所在楼层的根评论 id */
        if (window.__replyTo && window.__replyTo.cid){
          cu += '&replyid=' + encodeURIComponent(window.__replyTo.cid) +
                '&rootid=' + encodeURIComponent(window.__replyTo.rootid || window.__replyTo.cid);
        }
        const r = await get(cu);
        if (r.ok) {
          let newCmt = null;
          try { newCmt = ((((r.result || {}).comment || {}).comment || [])[0]) || null; } catch(e){}
          const newCid = newCmt && newCmt.commentid ? String(newCmt.commentid) : '';
          const wasReply = !!(window.__replyTo && window.__replyTo.cid);
          toast('已发送');
          try { setReplyTarget(null); } catch(_){}
          cmInput.innerHTML = '';
          if (window.__cmPending) window.__cmPending().length = 0;

          /* V118 · 乐观插入：接口返回的 comment 对象直接渲染成楼层插到顶部，立刻看到自己的评论 */
          let newFloorEl = null;
          const insertNewTop = () => {
            try {
              const listEl = document.querySelector('#postPanel #floorList');
              if (!listEl || !newCmt || !newCid) return false;
              if (listEl.querySelector('.floor[data-cid="' + newCid + '"]')) return true;
              if (!newFloorEl){
                const tmp = document.createElement('div');
                tmp.innerHTML = floorHTML(newCmt, 0);
                newFloorEl = tmp.firstElementChild;
              }
              if (!newFloorEl) return false;
              const firstFl = listEl.querySelector('.floor');
              if (firstFl) listEl.insertBefore(newFloorEl, firstFl);
              else { const emp = listEl.querySelector('.empty'); if (emp) emp.remove(); listEl.appendChild(newFloorEl); }
              try { bindFloors(listEl); } catch(e){}
              return true;
            } catch(e){ return false; }
          };
          if (!wasReply) insertNewTop();

          /* V117/V118 · 发完评论保持当前排序刷新；索延迟时重试；刷新后没带上就把乐观插入的补回 */
          try {
            const sb = document.querySelector('#postPanel .cm-sorts');
            const curBtn = sb ? sb.querySelector('button.on') : null;
            const firstBtn = sb ? sb.querySelector('button') : null;
            const curKey = curBtn ? (curBtn.dataset.sort || '') : '';
            const firstKey = firstBtn ? (firstBtn.dataset.sort || '') : '';
            const clearSortCache = () => { try { Object.keys(window.__cmSortCache || {}).forEach(k => { if (k.indexOf(String(lid) + '|') === 0) delete window.__cmSortCache[k]; }); } catch(e){} };
            const hasNew = () => {
              if (!newCid) return true;
              try { return !!document.querySelector('#postPanel #floorList .floor[data-cid="' + newCid + '"]') || !!document.querySelector('#postPanel .sub-row[data-scid="' + newCid + '"]'); } catch(e){ return false; }
            };
            if (curBtn && curKey && curKey !== firstKey) {
              clearSortCache();
              await new Promise(res => setTimeout(res, 500));
              for (let attempt = 0; attempt < 3; attempt++) {
                if (attempt) await new Promise(res => setTimeout(res, 1200));
                clearSortCache();
                curBtn.classList.remove('on');
                if (typeof curBtn.onclick === 'function') await curBtn.onclick(); else curBtn.click();
                if (hasNew()) break;
              }
            } else {
              await new Promise(res => setTimeout(res, 400));
              await openPost(lid, fromEl, { quiet: true });
            }
            if (newCid && !hasNew()) insertNewTop();
          } catch(e) { try { await openPost(lid, fromEl, { quiet: true }); } catch(_){} if (newCid && !hasNew()) insertNewTop(); }
        } else toast(r.msg || '发送失败');
      } catch (e) { toast('发送失败'); }
      cmSend.disabled = false;
      cmSend.textContent = '发送';
    };
    /* 输入框：自适应高度 + Enter 发送（Shift+Enter 换行；中文输入法组词中不触发） */
    if (cmInput) {
      const growCm = () => { try { cmInput.style.height = 'auto'; cmInput.style.height = Math.min(120, Math.max(38, cmInput.scrollHeight)) + 'px'; } catch(e){} };
      cmInput.addEventListener('input', growCm);
      cmInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (cmSend) cmSend.click(); }
      });
      growCm();
    }
    /* 评论点赞（切换默认/热门后要重新绑，抽成函数） */
    function bindFloorLikes(root){
      root.querySelectorAll('.floor-top .like').forEach(el => {
        el.style.cursor = 'pointer';
        el.onclick = async (e) => {
          e.stopPropagation();
          const cid = el.dataset.cid;
          if (!cid) return;
          if (el.dataset.busy === '1') return;
          el.dataset.busy = '1';
          const on = el.classList.contains('on');
          /* 点下去立刻播动画，别等接口（接口慢或失败时用户也要有反馈） */
          if (typeof playPop === 'function') playPop(el);
          try {
            /* support_type: 1=赞, 0=取消（社区实测：1→is_support=1，0→is_support=0） */
            const r = await get('/api/support?commentid=' + encodeURIComponent(cid) + '&stype=' + (on ? '0' : '1'));
            if (r.ok) {
              el.classList.toggle('on', !on);
              const n = Number((el.textContent || '').replace(/\D/g, '')) || 0;
              el.innerHTML = '<i class="hbi hbi-like' + (!on ? ' hbi-star-on' : '') + '">&#xE995;</i> <b>' + Math.max(0, n + (on ? -1 : 1)) + '</b>';
              toast(on ? '已取消点赞' : '已赞');
            } else toast(r.msg || (on ? '取消点赞失败' : '点赞失败'));
          } catch (e) { toast(on ? '取消点赞失败' : '点赞失败'); }
          delete el.dataset.busy;
        };
      });
    }
    bindFloorLikes(inner);

    /* 评论排序：热门走 comment/hot/comments（另一套数据），
       正序/倒序用 link/tree 的同一页由后端按 create_at 排 */
    const sortBox = inner.querySelector('.cm-sorts');
    /* 排序选中块：一个胶囊滑块在「热门/正序/倒序」之间平滑滑过去（iOS 分段控件） */
    let placeSortThumb = () => {};
    if (sortBox){
      const thumb = document.createElement('span');
      thumb.className = 'cm-thumb';
      thumb.setAttribute('aria-hidden', 'true');
      sortBox.insertBefore(thumb, sortBox.firstChild);
      const place = (init) => {
        const cur = sortBox.querySelector('button.on') || sortBox.querySelector('button');
        if (!cur) return;
        const b = sortBox.getBoundingClientRect(), r = cur.getBoundingClientRect();
        if (init) thumb.classList.remove('go');
        thumb.style.width = r.width + 'px';
        thumb.style.height = r.height + 'px';
        /* 绝对定位的 0,0 在 padding box 原点（border 内侧），要减去边框宽度，
           否则胶囊整体偏右下 1px，字在胶囊里就不居中了 */
        const ox = sortBox.clientLeft || 0, oy = sortBox.clientTop || 0;
        thumb.style.transform = 'translate(' + (r.left - b.left - ox) + 'px,' + (r.top - b.top - oy) + 'px)';
        if (init) requestAnimationFrame(() => { try{ thumb.classList.add('go'); }catch(_){} });
      };
      place(true);
      placeSortThumb = () => place(false);
      window.addEventListener('resize', () => place(false));
    }
    if (sortBox) sortBox.querySelectorAll('button').forEach(btn => {
      btn.onclick = async () => {
        if (btn.classList.contains('on')) return;
        sortBox.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === btn));
        try{ placeSortThumb(); }catch(_){}
        const listEl = inner.querySelector('#floorList');
        if (!listEl) return;
        listEl.innerHTML = '<div class="spinner"></div>';
        const lid = String(L.linkid || L.link_id || '');
        const key = btn.dataset.sort || '';
        /* V118 · 点「热门」= 回到默认列表（/api/post 的 link/tree 全量分页 + 滚动加载）。
           不再用 /api/hotcmt —— 那个接口只给十几条「精选热评」、没有下一页，
           所以之前切回热门会缺评论、下滑也加载不出更多。 */
        if (key === 'hot') {
          try { await openPost(lid, null, { quiet: true }); } catch(e){ try { openPost(lid); } catch(_){} }
          return;
        }
        try {
          let fs = [];
          let totalNum2 = Number(meta.total_floor_num || 0);
          if (key === 'hot') {
            /* V118 · 热门也要翻页拉完（原来只取第 1 页 → 切回热门只剩一部分、下滑也加载不出更多） */
            const allHot = [], hotIds = new Set();
            let moreH = true;
            for (let pg = 1; pg <= 30 && moreH; pg++) {
              const dd = await get('/api/hotcmt?link_id=' + encodeURIComponent(lid) + '&page=' + pg);
              const lh = arr(dd.floors);
              let addedH = 0;
              lh.forEach(ff => {
                const id0 = String(ff.commentid || ff.floor_num || '');
                if (id0 && !hotIds.has(id0)) { hotIds.add(id0); allHot.push(ff); addedH++; }
              });
              if (pg === 1) {
                const num = inner.querySelector('.cm-num');
                if (num && dd.num) num.textContent = dd.num;
                if (dd.num) totalNum2 = Number(dd.num) || totalNum2;
              }
              moreH = !!dd.has_more && lh.length > 0 && addedH > 0;
            }
            fs = allHot;
          } else {
            /* 正序/倒序：并发拉全部分页（每页 50，4 路并发）+ 30s 缓存，再本地全局排序 */
            fs = await fetchAllFloors(lid, key, totalNum2 || Number(meta.total_floor_num || 0), Number(d.total_page || meta.total_page || 0));
            if (!totalNum2) totalNum2 = fs.length;
          }
          fs = fs.filter(cmNotDeleted);
          const CH = 40;
          const first = fs.slice(0, CH);
          listEl.innerHTML = first.length
            ? first.map((f, i) => floorHTML(f, i)).join('')
            : '<div class="empty">还没有评论</div>';
          bindFloors(listEl);
          bindFloorLikes(listEl);
          listEl.scrollTop = 0;
          /* 剩下的交给 loader：滚动到底按 40 条一段本地渲染（不再发请求） */
          try { if (window.__cmLoader && window.__cmLoader.setLocal) window.__cmLoader.setLocal(fs.slice(CH), Math.max(totalNum2 || 0, fs.length)); } catch(_){}
          /* 切排序的进场动效：整列楼层自下而上淡入，逐条错开一点 */
          try{
            listEl.classList.remove('sortAnim'); void listEl.offsetWidth; listEl.classList.add('sortAnim');
            setTimeout(() => { try { listEl.classList.remove('sortAnim'); } catch(_){} }, 700);
          }catch(_){}
        } catch (e) {
          listEl.innerHTML = '<div class="notice">切换失败：' + esc(e.message) + '</div>';
        }
      };
    });
    const fb = inner.querySelector('.btn-follow');
    /* 已经关注过的人，按钮要直接显示「已关注」，别还挂着「关注」 */
    if (fb){
      loadFollowingSet().then(set => {
        if (set && set.has(String(fb.dataset.uid))){
          fb.textContent = '已关注';
          fb.classList.add('done');
          /* 不要 disabled —— 再点一次要能取消关注 */
        }
      }).catch(()=>{});
    }
    if (fb) fb.onclick = async () => {
      if (fb.dataset.busy === '1') return;
      fb.dataset.busy = '1';
      fb.disabled = true;
      const wasDone = fb.classList.contains('done');
      const old = fb.textContent;
      fb.textContent = wasDone ? '取消中…' : '关注中…';
      const uid = String(fb.dataset.uid || '');
      try {
        const r = wasDone
          ? await get('/api/unfollow?userid=' + encodeURIComponent(uid))
          : await get('/api/follow?userid=' + encodeURIComponent(uid));
        if (r.ok){
          if (wasDone){
            fb.textContent = '关注';
            fb.classList.remove('done');
            if (__followingSet) __followingSet.delete(uid);
            toast('已取消关注');
          } else {
            fb.textContent = '已关注';
            fb.classList.add('done');
            if (__followingSet) __followingSet.add(uid);
            toast('已关注');
          }
        } else {
          fb.textContent = old;
          toast(r.msg || (wasDone ? '取消关注失败' : '关注失败'));
        }
      } catch (e) {
        fb.textContent = old;
        toast(wasDone ? '取消关注失败' : '关注失败');
      }
      delete fb.dataset.busy;
      fb.disabled = false;
    };
  }catch(e){
    /* 加载失败也不再铺一整页空面板：关掉面板，弹小提示 */
    try { closePostPanel(); } catch(_){}
    try { toast('加载失败：' + ((e && e.message) || '请稍后重试')); } catch(_){}
  }
}
/* 小黑盒等级徽章：APK 里按等级区间分的金色渐变条，501x30 */
/* [起, 止, 素材文件名] —— 11~21 级没有独立素材，复用 10 级的色条 */
const LV_RANGES = [[8,8,'8_8'],[9,9,'9_9'],[10,10,'10_10'],[11,21,'10_10'],
                   [22,23,'22_23'],[24,25,'24_25'],[26,29,'26_29'],[30,31,'30_31'],
                   [32,33,'32_33'],[34,35,'34_35'],[36,37,'36_37'],[38,39,'38_39'],
                   [40,41,'40_41'],[42,43,'42_43'],[44,45,'44_45'],[46,47,'46_47'],
                   [48,49,'48_49'],[50,51,'50_51']];
/* 高等级的光晕素材（正方形），叠加到色条上做旋转呼吸 */
const LV_GLOW = {28:'user_level_28_29_bg.png',36:'user_level_36_37.png',38:'user_level_38_39.png',
  40:'user_level_40_41.png',42:'user_level_42_43.png',44:'user_level_44_45.png',
  48:'user_level_48_49.png'};
function levelBadge(lv){
  const n = Number(lv) || 0;
  if (n < 8) return '';
  let pick = null;
  for (const r of LV_RANGES){ if (n >= r[0] && n <= r[1]) { pick = r; break; } }
  if (!pick) return '';
  const url = '/static/icon/level/lv_' + pick[2] + '.png';
  /* 素材尺寸不统一：多数是 501x30 宽条带，36~48 这档是 72~96 的方形完整徽章。
     方形不能再 repeat-x 平铺，否则被压成 16px 小方块反复拼贴。 */
  const LV_SQUARE = { '36_37':1, '38_39':1, '40_41':1, '42_43':1, '44_45':1, '48_49':1 };
  const isSquare = !!LV_SQUARE[pick[2]];
  /* 等级越高：流动越快、光效越强 —— 让不同等级一眼看出区别 */
  let tier = 'low', speed = '7s';
  if (n >= 40)      { tier = 'mythic'; speed = '2.6s'; }
  else if (n >= 30) { tier = 'epic';   speed = '3.4s'; }
  else if (n >= 22) { tier = 'rare';   speed = '4.6s'; }
  else              { tier = 'low';    speed = '7s'; }
  const glowKey = Object.keys(LV_GLOW).map(Number).filter(k => k <= n).pop();
  const glow = (n >= 28 && glowKey)
    ? '<i class="lv-glow" style="background-image:url(/static/level/' + LV_GLOW[glowKey] + ')"></i>'
    : '';
  const lastDigit = n % 10;
  const flat = (lastDigit === 1 || lastDigit === 7);   /* 1/7 是平顶平底字形，视觉上比带圆弧的 0/3/5/6/8/9 略高 */
  return '<span class="lv-bar lv-anim lv-' + tier + (isSquare ? ' lv-sq' : '') + (flat ? ' lv-flat' : '') + '" ' +
         'style="background-image:url(' + url + ');--lv-speed:' + speed + '">' +
         glow + '<b>Lv.' + n + '</b></span>';
}
/* 关注数之类的大数字压成「16.4万」 */
function fmtNum(n){
  n = Number(n) || 0;
  if (n >= 10000) return (n / 10000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + '万';
  return String(n);
}
/* V96 · contenteditable 评论编辑器辅助：读文本（emoji img→[cube_xxx]，@chip→@昵称）、光标处插入节点 */
function cmText(el){
  let out = '';
  (function walk(n){
    for (const c of n.childNodes){
      if (c.nodeType === 3) out += String(c.nodeValue || '').replace(/\u200b/g, '');
      else if (c.nodeType === 1){
        if (c.classList && c.classList.contains('cm-em')) out += (c.getAttribute('data-code') || '');
        else if (c.tagName === 'BR') out += '\n';
        else if (c.classList && c.classList.contains('cm-at')) out += c.textContent + '\u200b';
        else if (c.classList && c.classList.contains('cm-cy-tag')) { /* CY 图标标记：不算正文 */ }
        else walk(c);
      }
    }
  })(el);
  return out;
}
function cmInsert(inp, node, after){
  try { inp.focus(); } catch(e){}
  const sel = window.getSelection();
  let range;
  if (sel && sel.rangeCount && inp.contains(sel.anchorNode)) range = sel.getRangeAt(0);
  else { range = document.createRange(); range.selectNodeContents(inp); range.collapse(false); }
  range.deleteContents();
  const t = after ? document.createTextNode(after) : null;
  const frag = document.createDocumentFragment();
  frag.appendChild(node);
  if (t) frag.appendChild(t);
  range.insertNode(frag);
  try {
    const r2 = document.createRange();
    r2.setStartAfter(t || node);
    r2.collapse(true);
    sel.removeAllRanges(); sel.addRange(r2);
  } catch(e){}
}
/* 评论正文里 @昵称 上色（只处理标签外的文本） */
/* V111 · @ 上色：只染「@+认识的名字」。
   小黑盒服务端会把 \u200b / \u2060 这类零宽分隔符直接剥掉（实测存回来的文本没有），
   所以靠分隔符断句行不通 → 记住我们 @ 过的昵称（好友列表 / 搜索结果 / 选中过的人），
   正文里遇到 @ 先按已知昵称最长匹配，匹配到就只染到名字结尾；否则才退回通用 24 字规则。 */
window.__atNames = window.__atNames || (() => {
  try { const a = JSON.parse(localStorage.getItem('hb_at_names') || '[]'); return new Set(Array.isArray(a) ? a : []); }
  catch(e){ return new Set(); }
})();
window.addAtName = function(n){
  try {
    n = String(n || '').replace(/^@/, '').trim();
    if (!n) return;
    window.__atNames.add(n);
    localStorage.setItem('hb_at_names', JSON.stringify(Array.from(window.__atNames).slice(-500)));
  } catch(e){}
};
function atColor(html){
  if (!html || html.indexOf('@') < 0) return html;
  let names = [];
  try { names = Array.from(window.__atNames || []).filter(Boolean).sort((x, y) => y.length - x.length); } catch(e){}
  const decorate = (seg) => {
    let out = '', i = 0;
    while (i < seg.length){
      const ch = seg[i];
      if (ch === '@'){
        const rest = seg.slice(i + 1);
        let hit = '';
        for (const nm of names){ if (nm && rest.indexOf(nm) === 0){ hit = nm; break; } }
        if (!hit){
          const mm = rest.match(/^[\u4e00-\u9fa5A-Za-z0-9_\-]{1,24}/);
          if (mm) hit = mm[0];
        }
        if (hit){ out += '<span class="cm-mention">@' + hit + '</span>'; i += 1 + hit.length; continue; }
      }
      out += ch; i++;
    }
    return out;
  };
  return String(html).split(/(<[^>]*>)/g).map(seg => seg.charAt(0) === '<' ? seg : decorate(seg)).join('');
}
window.cmText = cmText; window.cmInsert = cmInsert;

/* V103 · 正序/倒序取全量：并发拉所有分页（每页 50，4 路并发）+ 30 秒内存缓存，再本地全局排序。
   之前串行一页页拉（3 页 = 3 次往返）所以点排序要好幾秒。 */
async function fetchAllFloors(lid, sort, totalNum, totalPages){
  window.__cmSortCache = window.__cmSortCache || {};
  const ck = String(lid) + '|' + String(sort);
  const hit = window.__cmSortCache[ck];
  if (hit && Date.now() - hit.t < 30000) return hit.floors.slice();
  const size = 50;
  const tn = Number(totalNum) || 0;
  /* 分页数必须用接口的 total_page：link/tree 的 limit 不生效，每页 3~17 条不定（limit 50 也是一页十几条），
     用 ceil(total_num/50) 算页数会只拉到第一页。 */
  const tp = Number(totalPages) || 0;
  let pages = tp > 0 ? tp : (tn > 0 ? Math.ceil(tn / 5) : 1);
  pages = Math.max(1, Math.min(60, pages));
  const chunks = new Array(pages);
  let next = 0;
  const worker = async () => {
    for (;;){
      const i = next++;
      if (i >= pages) return;
      try {
        const dd = await get('/api/floors?link_id=' + encodeURIComponent(lid) +
                             '&limit=' + size + '&sort=' + encodeURIComponent(sort) + '&page=' + (i + 1));
        chunks[i] = arr(dd.floors);
      } catch(e){ chunks[i] = []; }
    }
  };
  const ws = [];
  const n = Math.min(4, pages);
  for (let k = 0; k < n; k++) ws.push(worker());
  await Promise.all(ws);
  const all = [], ids = new Set();
  chunks.forEach(cs => (cs || []).forEach(ff => {
    const id0 = String(ff.commentid || ff.floor_num || '');
    if (id0 && !ids.has(id0)){ ids.add(id0); all.push(ff); }
  }));
  all.sort((x, y) => (Number(x.create_at) || 0) - (Number(y.create_at) || 0));
  if (sort === 'time_desc') all.reverse();
  window.__cmSortCache[ck] = { t: Date.now(), floors: all };
  return all.slice();
}
window.fetchAllFloors = fetchAllFloors;

/* V108 · 本会话内已删除的评论 id：接口可能短暂仍返回它，重渲染时过滤掉 */
function cmNotDeleted(f){
  try { const id0 = String((f && (f.commentid || f.floor_num)) || ''); return !(window.__deletedCmts && window.__deletedCmts.has(id0)); }
  catch(e){ return true; }
}
window.cmNotDeleted = cmNotDeleted;

function floorHTML(f,i=0){
  const u=f.user||{}, subs=arr(f.top_comment).filter(cmNotDeleted).slice(0,3);
  const total = f.child_num || subs.length;
  /* 等级 ≥ 25 的头像加一圈官方成就环渐变（token: --paint-achievement-completion-ring） */
  const uLv = (u.level_info && u.level_info.level) || u.level || 0;
  const ring = uLv >= 25 ? ' ring' : '';
  return `<div class="floor" data-cid="${esc(String(f.commentid || f.floor_num || ''))}" style="animation-delay:${Math.min(i,8)*22}ms">
    <span class="avw${ring}">${u.avatar?`<img class="av" src="${imgU(u.avatar)}" loading="lazy" decoding="async" onerror="imgFallback(this)">`:'<span class="av"></span>'}</span>
    <div class="floor-main">
      <div class="floor-top">
        <span class="name" data-user="${u.userid||''}">${esc(u.username||'')}</span>
        ${f.is_link_owner?'<span class="me">楼主</span>':''}
        ${(()=>{/* 认证徽章：和卡片/详情页同一套判断，achieved=1 且优先 medal_id=31 */
          const got = arr(u.medals).filter(m => m && Number(m.achieved) === 1 && m.img_url);
          const bd = got.find(m => Number(m.medal_id) === 31) || got[0];
          return bd ? '<img class="fl-cert" src="' + imgU(bd.img_url) + '" loading="lazy" alt="" title="' +
            esc(String(bd.name || '认证')) + '" onerror="imgFallback(this)">' : '';
        })()}
        ${(()=>{const lv=(u.level_info&&u.level_info.level)||u.level||0;return lv?(levelBadge(lv)||`<span class="lv-bar lv-anim lv-low" style="background-image:url(/static/icon/level/lv_10_10.png);--lv-speed:7s"><b>Lv.${esc(String(lv))}</b></span>`):''})()}
        <span class="pos">${ts(f.create_at)}${f.ip_location?' '+esc(f.ip_location):''}</span>
        <span class="like${Number(f.is_support) === 1 ? ' on' : ''}" data-cid="${esc(String(f.commentid || ''))}"><i class="hbi hbi-like">&#xE995;</i> <b>${f.up||0}</b></span>
        ${(u && u.userid && me.uid && String(u.userid) === String(me.uid)) ? '<span class="cm-del" data-cid="' + esc(String(f.commentid || '')) + '" title="删除这条评论">删除</span>' : ''}
      </div>
      <div class="floor-text">${Number(f.is_cy) === 1 ? '<img class="cy-badge" src="/static/icon/official_cy_badge.png" alt="Cy" title="插眼" loading="lazy">' : ''}${richText(f.text)||esc(f.text||'')}</div>
      ${cmImgs(f.imgs)}
      ${subs.length || total ? `<div class="sub-wrap">
        ${subs.map(subHTML).join('')}
        ${(total>subs.length||f.has_more)?`<button class="more-reply" data-sub="${f.commentid}" data-total="${total}">展开全部${total}条回复</button>`:''}
      </div>` : ''}
    </div>
  </div>`;
}
/* 评论里的图片（小黑盒评论支持配图，imgs[] 带 url/thumb/宽高） */
function cmImgs(imgs){
  const list = arr(imgs).filter(x => x && (x.url || x.thumb));
  if (!list.length) return '';
  /* 固定尺寸：1 张时单格大图，多张时三列方形网格 */
  const cls = list.length === 1 ? 'cm-imgs one' : 'cm-imgs';
  return '<div class="' + cls + '">' + list.map(x => {
    const url = x.url || x.thumb;
    return '<img class="cm-img" src="' + imgU(x.thumb || url) + '" data-full="' + esc(url) + '"' +
      ' loading="lazy" alt="" onerror="imgFallback(this)">';
  }).join('') + '</div>';
}

/* 绑定评论图片点击放大 */
function bindCmImgs(root){
  root.querySelectorAll('.cm-img').forEach(im => {
    im.onclick = () => {
      const all = [...root.querySelectorAll('.cm-img')].map(x => x.dataset.full).filter(Boolean);
      const cur = im.dataset.full;
      if (typeof openViewer === 'function' && cur) openViewer(cur, all.length ? all : [cur]);
    };
  });
}

function subHTML(s){
  const u=s.user||{}, ru=s.replyuser||{};
  /* V90 楼中楼：两行式
     ┌ 昵称 [楼主]  回复 @某人 …………………… 时间 地点
     └ 正文（单独一行，读起来更爽）
     图片跟在正文下面 */
  return `<div class="sub-row" data-scid="${esc(String(s.commentid || ''))}">` +
    `<div class="sr-head">` +
      `<span class="who" data-user="${u.userid||''}">${esc(u.username||'')}</span>` +
      (s.is_link_owner ? '<span class="sub-me">楼主</span>' : '') +
      (ru.username ? `<span class="rt">回复 <b data-user="${ru.userid||''}">${esc(ru.username)}</b></span>` : '') +
      `<span class="stm">${ts(s.create_at)}${s.ip_location?' '+esc(s.ip_location):''}</span>` +
      (String(u.userid||'') && me.uid && String(u.userid) === String(me.uid||'') ? `<span class="cm-del" data-cid="${esc(String(s.commentid||''))}" title="删除这条回复">删除</span>` : '') +
    `</div>` +
    `<div class="st">${Number(s.is_cy) === 1 ? '<img class="cy-badge" src="/static/icon/official_cy_badge.png" alt="Cy" title="插眼" loading="lazy">' : ''}${richText(s.text)||esc(s.text||'')}</div>` +
    cmImgs(s.imgs) +
  `</div>`;
}
function bindFloors(root){
  bindCmImgs(root);
  try{ bindFloorDelete(root); }catch(e){}
  try{ bindSubDelete(root); }catch(e){}
  try{ bindFloorReply(root); }catch(e){}
  root.querySelectorAll('[data-sub]').forEach(b=>{
    let expanded = false, box = null;
    const total = Number(b.dataset.total || 0);
    b.onclick = async () => {
      if (expanded && box){
        /* 收起：移除展开出来的那批，恢复按钮文案 */
        box.remove(); box = null; expanded = false;
        b.textContent = '展开全部' + total + '条回复';
        b.classList.remove('open');
        return;
      }
      b.disabled = true;
      const old = b.textContent;
      b.textContent = '加载中…';
      try{
        /* 楼中楼接口是分页的（limit 最多 20/页）→ 之前只取第一页，73 条回复只能显示 20 条。
           这里用 lastval 游标循环拉完所有页（最多 40 轮，按 commentid 去重） */
        const raw = [];
        const gotIds = new Set();
        let lastval = '';
        for (let round = 0; round < 40; round++){
          const q = '/api/sub?root_id=' + encodeURIComponent(b.dataset.sub) + '&limit=20' +
                    (lastval ? '&lastval=' + encodeURIComponent(lastval) : '');
          const d = await get(q);
          const list = arr(d && d.comments);
          let added = 0;
          list.forEach(x => {
            const id = String(x.commentid || '');
            if (id && !gotIds.has(id)){ gotIds.add(id); raw.push(x); added++; }
          });
          if (!d || !d.has_more || !list.length || !added) break;
          lastval = String(d.lastval || (list[list.length - 1] && (list[list.length - 1].commentid || '')) || '');
          if (!lastval) break;
        }
        /* 楼层里已经显示过的那几条不能再渲染一遍（否则展开后出现重复） */
        const shown = new Set();
        const wrap = b.closest('.sub-wrap') || b.parentNode;
        wrap.querySelectorAll('.sub-row[data-scid]').forEach(x => {
          const id = x.dataset.scid;
          if (id) shown.add(String(id));
        });
        const rest = raw.filter(x => !shown.has(String(x.commentid || '')) && cmNotDeleted(x));
        /* child_num 说有回复、sub/comments 实际返回 0 条（那条回复已被删除/折叠/隐藏）：
           不再撑出「没有更多回复了」的空盒子，直接把按钮收掉并提示一下 */
        if (!rest.length){
          b.remove();
          if (wrap && !wrap.querySelector('.sub-row[data-scid]')){ try { wrap.remove(); } catch(_){} }
          if (!raw.length) toast('这条回复已被删除');
          return;
        }
        box = el('div','sub-list more');
        box.innerHTML = rest.map(subHTML).join('');
        b.parentNode.insertBefore(box, b);
        expanded = true;
        b.textContent = '收起回复';
        b.classList.add('open');
        b.disabled = false;
        bindCmImgs(box);
      }catch(e){ b.textContent = old; b.disabled = false; toast('加载失败'); }
    };
  });
}
/* 表情面板：果女 59 个（U+E001–U+E03B），字形来自官方 CBDT 彩色位图字体。
   插入的是字符本身，不是 [cube_xxx] 语法 —— 这是和 cube 表情包完全不同的一套。
   渲染靠 CSS 里给文本容器挂的 "HB Fruity" fallback。
   注意：网页版和 App 没有这个字体，那边会显示成方块。 */
function bindEmojiPicker(root){
  const btn = root.querySelector('#cmEmoji');
  const box = root.querySelector('.cm-box');
  const inp = root.querySelector('#cmInput');
  if (!btn || !box || !inp) return;
  let pop = null;
  const build = () => {
    pop = el('div', 'emj-pop');
    pop.hidden = true;
    let groups = (EMOJI_GROUPS && EMOJI_GROUPS.length) ? EMOJI_GROUPS : null;
    if (!groups){
      const seen = new Set(); const arr = [];
      Object.keys(EMOJI_MAP || {}).forEach(k => {
        if (/^heygirl_/i.test(k)) return;
        const u = EMOJI_MAP[k]; if (!u || seen.has(u)) return; seen.add(u);
        arr.push({ code: k.startsWith('cube_') ? k.slice(5) : k, img: u });
      });
      groups = [{ code: 'cube', name: '表情', emojis: arr }];
    }
    pop.innerHTML = '<div class="emj-tabs">' + groups.map((g, i) =>
      '<button type="button" class="emj-tab' + (i === 0 ? ' on' : '') + '" data-gi="' + i + '">' + esc(String(g.name || g.code || '表情')) + '</button>').join('') +
      '</div><div class="emj-grid"></div>';
    document.querySelectorAll('.emj-prev').forEach(x => x.remove());
    box.appendChild(pop);
    const grid = pop.querySelector('.emj-grid');
    /* 悬停预览：放大图 + 名字小浮层 */
    const prev = el('div', 'emj-prev');
    document.body.appendChild(prev);
    grid.addEventListener('mouseover', (ev) => {
      const b = ev.target && ev.target.closest && ev.target.closest('.em.cube');
      if (!b || b === grid.__hv) return;
      grid.__hv = b;
      try {
        const src = (b.querySelector('img') || {}).src || '';
        prev.innerHTML = '<img src="' + src + '" alt=""><div class="nm">' + esc(b.title || '') + '</div>';
        prev.classList.add('show');
        const r = b.getBoundingClientRect();
        const w = prev.offsetWidth || 96, h = prev.offsetHeight || 110;
        let left = r.left + r.width / 2 - w / 2;
        let top = r.top - h - 8;
        if (top < 8) top = r.bottom + 8;
        prev.style.left = Math.max(8, Math.min(left, window.innerWidth - w - 8)) + 'px';
        prev.style.top = top + 'px';
      } catch(e){}
    });
    grid.addEventListener('mouseout', (ev) => {
      const b = ev.target && ev.target.closest && ev.target.closest('.em.cube');
      if (b && !(ev.relatedTarget && b.contains(ev.relatedTarget))){
        grid.__hv = null;
        prev.classList.remove('show');
      }
    });
    grid.addEventListener('scroll', () => { prev.classList.remove('show'); }, true);
    const render = (gi) => {
      const g = groups[gi] || groups[0] || { code: 'cube', emojis: [] };
      const gcode = g.code || 'cube';
      grid.innerHTML = (g.emojis || []).map(e => {
        const code = String(e.code || '');
        const tok = '[' + gcode + '_' + code + ']';
        return '<button type="button" class="em cube" data-code="' + esc(tok) + '" title="' + esc(code) + '">' +
          '<img src="' + imgU(e.img) + '" alt="' + esc(code) + '" loading="lazy" onerror="imgFallback(this)"></button>';
      }).join('') || '<div class="emj-empty">这个分类没有表情</div>';
      grid.querySelectorAll('.em.cube').forEach(b => {
        b.onclick = (ev) => {
          ev.preventDefault();
          const ch = b.dataset.code || '';
          const src = (b.querySelector('img') || {}).src || '';
          const node = document.createElement('img');
          node.className = 'cm-em';
          node.setAttribute('data-code', ch);
          node.src = src;
          node.alt = ch;
          cmInsert(inp, node);
          try { inp.dispatchEvent(new Event('input', { bubbles: true })); } catch(e2){}
        };
      });
    };
    render(0);
    pop.querySelectorAll('.emj-tab').forEach(t => {
      t.onclick = (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        pop.querySelectorAll('.emj-tab').forEach(x => x.classList.toggle('on', x === t));
        render(Number(t.dataset.gi));
      };
    });
  };
  btn.onclick = (ev) => {
    ev.stopPropagation();
    if (!pop) build();
    pop.hidden = !pop.hidden;
    btn.classList.toggle('on', !pop.hidden);
    if (pop.hidden) document.querySelectorAll('.emj-prev.show').forEach(x => x.classList.remove('show'));
  };
  document.addEventListener('click', (ev) => {
    if (pop && !pop.hidden && !pop.contains(ev.target) && ev.target !== btn) {
      pop.hidden = true;
      btn.classList.remove('on');
      document.querySelectorAll('.emj-prev.show').forEach(x => x.classList.remove('show'));
    }
  });
}

/* @ 好友：点 @ 按钮 → 搜用户（/api/search?type=user）→ 选中后把「@昵称 」插到光标处 */
function bindMentionPicker(root){
  const btn = root.querySelector('#cmAt');
  const box = root.querySelector('.cm-box');
  const inp = root.querySelector('#cmInput');
  if (!btn || !box || !inp) return;
  let pop = null, timer = null;
  let friends = null;
  const loadFriends = async () => {
    if (friends) return friends;
    try {
      const st = await get('/api/status', 8000);
      const uid = (st && st.heybox_id) || (me && me.uid) || '';
      const d = await get('/api/userfollow?userid=' + encodeURIComponent(String(uid)));
      const us = (d && d.users) || [];
      friends = us.map(u => ({ username: u.username, userid: u.userid, avatar: u.avatar || u.avartar })).filter(u => u.username);
    } catch(e) { friends = []; }
    return friends || [];
  };
  const build = () => {
    pop = el('div', 'at-pop');
    pop.hidden = true;
    pop.innerHTML = '<input class="at-q" placeholder="搜索要 @ 的人…" autocomplete="off">' +
      '<div class="at-list"></div>';
    box.appendChild(pop);
    const q = pop.querySelector('.at-q');
    const list = pop.querySelector('.at-list');
    const draw = (arr) => {
      arr.forEach(u => { try { window.addAtName(u.username); }catch(e){} });
      if (!arr.length){ list.innerHTML = '<div class="at-empty">没有找到用户</div>'; return; }
      list.innerHTML = arr.map(u => '<button type="button" class="at-item" data-name="' + esc(u.username) + '">' +
        (u.avatar || u.avartar ? '<img src="' + imgU(u.avatar || u.avartar) + '" alt="" onerror="imgFallback(this)">' : '') +
        '<span>' + esc(u.username) + '</span></button>').join('');
      list.querySelectorAll('.at-item').forEach(el2 => {
        el2.onclick = (ev) => {
          ev.preventDefault(); ev.stopPropagation();
          const name = el2.dataset.name || '';
          try { window.addAtName(name); }catch(e){}
          const node = document.createElement('span');
          node.className = 'cm-at';
          node.setAttribute('contenteditable', 'false');
          node.textContent = '@' + name;
          cmInsert(inp, node);
          try { inp.dispatchEvent(new Event('input', { bubbles: true })); } catch(_){}
          pop.hidden = true; btn.classList.remove('on');
        };
      });
    };
    pop.__redraw = draw;
    q.addEventListener('input', () => {
      clearTimeout(timer);
      const v = q.value.trim();
      if (!v){ loadFriends().then(arr => { try { if (pop && !pop.hidden) draw(arr); } catch(e){} }); return; }
      timer = setTimeout(async () => {
        try {
          const d = await get('/api/search?q=' + encodeURIComponent(v) + '&type=user');
          const arr = (d.items || []).map(x => x.info || {}).filter(u => u && u.username);
          draw(arr);
        } catch(_) { draw([]); }
      }, 260);
    });
    q.addEventListener('keydown', (e) => { if (e.key === 'Escape'){ pop.hidden = true; btn.classList.remove('on'); } });
  };
  btn.onclick = (ev) => {
    ev.stopPropagation();
    if (!pop) build();
    pop.hidden = !pop.hidden;
    btn.classList.toggle('on', !pop.hidden);
    if (!pop.hidden){
      try { pop.querySelector('.at-q').focus(); } catch(_){}
      const qq = pop.querySelector('.at-q');
      if (qq && !qq.value.trim()){
        loadFriends().then(arr => { try { if (pop && !pop.hidden && pop.__redraw) pop.__redraw(arr); } catch(e){} });
      }
    }
  };
  document.addEventListener('click', (ev) => {
    if (pop && !pop.hidden && !pop.contains(ev.target) && ev.target !== btn){
      pop.hidden = true; btn.classList.remove('on');
    }
  });
}
window.bindMentionPicker = bindMentionPicker;

/* V109 · 删除确认：评论区中心的小弹窗（替代浏览器原生 confirm 大框） */
function cmConfirm(msg){
  return new Promise(resolve => {
    const side = document.querySelector('#postPanel .post-side') || document.querySelector('#postPanel') || document.body;
    const wrap = document.createElement('div');
    wrap.className = 'cm-confirm-mask';
    wrap.innerHTML = '<div class="cm-confirm" role="dialog" aria-modal="true">' +
      '<div class="cm-confirm-ic"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></div>' +
      '<div class="cm-confirm-t">删除评论</div>' +
      '<div class="cm-confirm-m">' + esc(msg || '确定要删除这条评论吗？') + '</div>' +
      '<div class="cm-confirm-btns"><button type="button" class="cm-confirm-cancel">取消</button><button type="button" class="cm-confirm-ok">删除</button></div>' +
    '</div>';
    side.appendChild(wrap);
    const done = (v) => { try { wrap.remove(); } catch(e){} resolve(v); };
    wrap.querySelector('.cm-confirm-cancel').onclick = (e) => { e.preventDefault(); e.stopPropagation(); done(false); };
    wrap.querySelector('.cm-confirm-ok').onclick = (e) => { e.preventDefault(); e.stopPropagation(); done(true); };
    wrap.addEventListener('click', (e) => { if (e.target === wrap) done(false); });
    document.addEventListener('keydown', function onKey(ev){
      if (ev.key === 'Escape'){ try{ document.removeEventListener('keydown', onKey); }catch(e){} done(false); }
    });
    requestAnimationFrame(() => { try{ wrap.classList.add('show'); }catch(e){} });
  });
}
window.cmConfirm = cmConfirm;

/* V104 · 回复目标：点评论/「回复」→ 输入框上方显示「回复 @xx ×」，发送时带上 replyid/rootid */
function setReplyTarget(cid, name, rootid){
  if (!cid){
    window.__replyTo = null;
  } else {
    window.__replyTo = { cid: String(cid), rootid: String(rootid || cid), name: name || '' };
  }
  const box = document.querySelector('#postPanel #cmReply');
  if (!box) return;
  if (!window.__replyTo){ box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = '正在回复 <b>@' + esc(window.__replyTo.name) + '</b><button type="button" class="cm-reply-x" title="取消回复">×</button>';
  const x = box.querySelector('.cm-reply-x');
  if (x) x.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); setReplyTarget(null); };
  try { const inp = document.querySelector('#postPanel #cmInput'); if (inp) inp.focus(); } catch(e){}
}
window.setReplyTarget = setReplyTarget;

function bindFloorReply(root){
  root.querySelectorAll('.cm-reply-btn').forEach(el => {
    if (el.dataset.bound === '1') return;
    el.dataset.bound = '1';
    el.onclick = (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const fl = el.closest('.floor');
      setReplyTarget(el.dataset.cid, el.dataset.name || '', fl ? fl.dataset.cid : '');
    };
  });
  /* 点评论正文也能回复（别抢图片/链接/按钮） */
  root.querySelectorAll('.floor-text, .sub-row .st').forEach(el => {
    if (el.dataset.rbound === '1') return;
    el.dataset.rbound = '1';
    el.onclick = (ev) => {
      if (ev.target && ev.target.closest && ev.target.closest('a,img,button,.cm-reply-btn')) return;
      const fl = el.closest('.floor'); if (!fl) return;
      const isSub = !!el.closest('.sub-row');
      let cid = fl.dataset.cid, nm = '';
      if (isSub){ const sr = el.closest('.sub-row'); if (sr && sr.dataset.scid) cid = sr.dataset.scid; const wh = sr ? sr.querySelector('.sr-head .who') : null; nm = wh ? wh.textContent.trim() : ''; }
      else { const nmEl = fl.querySelector('.floor-top .name'); nm = nmEl ? nmEl.textContent : ''; }
      setReplyTarget(cid, nm || '', fl.dataset.cid);
    };
  });
}


/* V96 · 删除自己的评论/回复（小黑盒 /bbs/app/comment/delete，comment_id） */
function bindFloorDelete(root){
  root.querySelectorAll('.cm-del[data-cid]').forEach(el => {
    if (el.dataset.bound === '1') return;
    el.dataset.bound = '1';
    el.onclick = async (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const cid = el.dataset.cid;
      if (!cid || el.dataset.busy === '1') return;
      el.dataset.busy = '1';
      let okDel = true;
      if (window.cmConfirm) okDel = await window.cmConfirm('删除后不可恢复，确定要删除这条评论吗？');
      else if (!window.confirm('确定要删除这条评论吗？')) okDel = false;
      if (!okDel){ delete el.dataset.busy; return; }
      try{
        const r = await get('/api/delcomment?commentid=' + encodeURIComponent(cid));
        if (r.ok){
          /* 记下已删 id：接口可能短暂还返回它 / 本地排序缓存里也有 → 渲染时过滤掉 */
          window.__deletedCmts = window.__deletedCmts || new Set();
          window.__deletedCmts.add(String(cid));
          try {
            Object.keys(window.__cmSortCache || {}).forEach(k => {
              const c = window.__cmSortCache[k];
              if (c && c.floors) c.floors = c.floors.filter(x => String(x.commentid || '') !== String(cid));
            });
          } catch(e){}
          const host = el.closest('.sub-row') || el.closest('.floor');
          if (host) host.remove();
          /* 评论数 -1（不再整页重开 → 排序不跳回热门、不闪） */
          try {
            const sp = document.querySelector('#postPanel .post-foot .pf-static span');
            if (sp){ const n = Number(sp.textContent) || 0; if (n > 0) sp.textContent = String(n - 1); }
          } catch(e){}
          toast('已删除');
        } else toast(r.msg || '删除失败');
      }catch(e){ toast('删除失败'); }
      delete el.dataset.busy;
    };
  });
}
function bindSubDelete(root){ /* 楼中楼的 .cm-del 已包含在 bindFloorDelete(root) 的 querySelectorAll 里 */ }

/* V96 · Cy 插眼：弹小框输入内容 → POST /api/comment?...&is_cy=1（官方 create 接口 is_cy=1） */
function bindCyPicker(root){
  const btn = root.querySelector('#cmCy');
  const inp = root.querySelector('#cmInput');
  if (!btn || !inp) return;
  btn.onclick = (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    const has = inp.querySelector('.cm-cy-tag');
    if (has){ has.remove(); btn.classList.remove('on'); }
    else {
      const node = document.createElement('span');
      node.className = 'cm-cy-tag';
      node.setAttribute('contenteditable', 'false');
      const ic = document.createElement('img');
      ic.src = '/static/icon/official_cy_badge.png';
      ic.alt = 'CY';
      node.appendChild(ic);
      cmInsert(inp, node);
      btn.classList.add('on');
    }
    try { inp.dispatchEvent(new Event('input', { bubbles: true })); } catch(_){}
  };
}
window.bindCyPicker = bindCyPicker;

/* 关面板/切层时把里面的视频都停掉 —— 否则声音会在看不见的地方继续播 */
/* 详情页退出后，把它的进度同步回列表页里同一个视频 */
function syncProgressToList(lid){
  if (!lid) return;
  const t = (window.__vProg || {})[String(lid)];
  if (!t) return;
  document.querySelectorAll('.pc-video[data-vurl]').forEach(el => {
    if (!String(el.dataset.vurl || '').includes(String(lid))) return;
    const v = el.querySelector('video');
    if (!v) return;
    if (v.readyState >= 1) { try { v.currentTime = t; } catch(e){} }
    else v.addEventListener('loadedmetadata', () => { try { v.currentTime = t; } catch(e){} }, { once: true });
  });
}

function pauseVideosIn(scope){
  const root = scope || document;
  root.querySelectorAll('video').forEach(v => {
    try{
      if (!v.paused) v.pause();
      delete v.dataset.autoPaused;   /* 清掉「被滚走暂停」标记，下次打开正常起播 */
    }catch(e){}
  });
}

/* 只隐藏面板本身，不做上报/清理 —— 供导航栈切换上下层时用 */
function hidePostOnly(){
  const p = document.querySelector('#postPanel'), b = document.querySelector('#postBackdrop');
  if (p){ pauseVideosIn(p); p.classList.remove('show'); p.style.removeProperty('z-index'); }
  if (b){ b.classList.remove('show'); b.style.removeProperty('z-index'); }
}
function hideUserOnly(){
  const p = document.querySelector('#userPanel'), b = document.querySelector('#userBackdrop');
  if (p){ pauseVideosIn(p); p.classList.remove('show'); p.style.removeProperty('z-index'); }
  if (b){ b.classList.remove('show'); b.style.removeProperty('z-index'); }
}

/* 统一返回：弹出栈顶并按 type 恢复；栈空才真正关闭面板 */
function navBackFrom(kind){
  const stack = window.__navStack || [];
  /* 正在恢复上一页时再点关闭：这次点击直接吞掉，别让它落到 closeXxxPanel */
  if (window.__restoring) return true;
  const prev = stack.pop();
  window.__restoring = true;
  const fin = () => { window.__restoring = false; };
  if (prev && prev.id){
    /* 要恢复的和当前不是同一类 → 先把当前这层收起来，
       否则会出现「资料页和帖子同时显示」的双层残影 */
    if (prev.type !== kind){
      if (kind === 'post') hidePostOnly();
      else hideUserOnly();
    }
    if (prev.type === 'user'){
      openUser(prev.id).then(() => {
        if (prev.scroll){
          const el = document.querySelector('#userPanelInner');
          if (el){
            if (typeof window.setScrollInstant === 'function') window.setScrollInstant(el, prev.scroll);
            else el.scrollTop = prev.scroll;
          }
        }
      }).catch(()=>{}).finally(fin);
    } else {
      openPost(prev.id, null).then(() => {
        if (prev.scroll){
          const el = document.querySelector('.post-main-scroll');
          if (el){
            if (typeof window.setScrollInstant === 'function') window.setScrollInstant(el, prev.scroll);
            else el.scrollTop = prev.scroll;
          }
        }
      }).catch(()=>{}).finally(fin);
    }
    return true;
  }
  /* 栈空：关掉这一类面板，并清空栈（下次打开从零开始） */
  window.__navStack = [];
  window.__curView = null;
  if (kind === 'post'){ closePostPanel(); }
  else { closeUserPanel(); }
  fin();
  return true;
}

/* V138 · 点“关闭”就是关闭：不再走 navBackFrom（那会把上一个帖子/社区 id 当帖子重新 openPost → 关掉后反而显示别的帖子）。
   清空导航栈，直接收起帖子面板。 */
function closePost(){
  if (window.__pageBack && window.__pageBack()) return;
  window.__navStack = [];
  window.__restoring = false;
  window.__curView = null;
  closePostPanel();
}

function closePostPanel(){
  if (window.__pageTop && window.__pageTop.kind === 'post') window.__pageTop = null;
  try { const _vp = $('#postPanel'); if (_vp) _vp.classList.remove('verify-mode'); } catch(e){}
  const _dv = document.querySelector('#postVideo');
  if (_dv) vSaveProgress(_dv, _dv.currentSrc || _dv.src);
  const _dlid = _dv ? vKeyOf(_dv.currentSrc || _dv.src) : null;
  pauseVideosIn(document.querySelector('#postPanel'));
  syncProgressToList(_dlid);
  window.__curPostId = null;
  const v = window.__viewT0;
  if (v && v.lid){
    const ms = Date.now() - v.t;
    if (ms > 12000 && ms < 3600000){
      get('/api/viewreport?link_id=' + encodeURIComponent(v.lid) + '&ms=' + ms).catch(()=>{});
    }
    window.__viewT0 = null;
  }
  const _pp = $('#postPanel'), _bd = $('#postBackdrop');
  if (_pp) { _pp.classList.remove('show'); _pp.style.removeProperty('z-index'); }
  if (_bd) { _bd.classList.remove('show'); _bd.style.removeProperty('z-index'); }
  /* 恢复被压下的其它面板层级 */
  ['#userPanel', '#actPanel'].forEach(sel => {
    const el = document.querySelector(sel);
    if (!el) return;
    el.style.removeProperty('z-index');
    const pz = el.dataset.prevZ;
    if (pz) el.style.setProperty('z-index', pz, 'important');
    delete el.dataset.prevZ;
  });
}

/* ── 用户面板 ─────────────────────────────────────── */
async function openUser(uid){
  if(!uid) return;
  /* V195 · 页面栈：把上一页整页摘下来（保留 DOM/滚动），本页用全新面板 */
  window.__pagePushTop('user', uid);
  window.__pageEnsure('user');
  const panel=$('#userPanel'), bd=$('#userBackdrop'), inner=$('#userPanelInner');
  window.__pageTop = { kind: 'user', id: String(uid) };
  const _cur = window.__curView;
  /* V193 · 从游戏详情（z 96 / 抬高层）里点头像进资料页：不记入导航栈，
     否则关闭资料页时 navBackFrom 会把之前的资料页（常是“我的页面”）重新打开 */
  const _gp0 = $('#gamePanel');
  const _underRestore = !!window.__underRestore;
  if (_underRestore) window.__underRestore = false;
  const _fromGame = !_underRestore && !!(_gp0 && _gp0.classList.contains('show'));
  if (_fromGame){
    window.__navStack = [];
    /* V194 · 记录被本次资料页覆盖掉的下层资料页（A 的资料 → 游戏 → 好友资料，关闭好友后要保留 A 的资料） */
    if (_cur && _cur.type === 'user' && String(_cur.id) !== String(uid) && panel.classList.contains('show')){
      window.__underUser = { id: String(_cur.id), scroll: (document.querySelector('#userPanelInner') || {}).scrollTop || 0 };
    }
  } else if (!_underRestore && !(_cur && _cur.type === 'user' && String(_cur.id) === String(uid))){
    navPushCurrent();
  }
  window.__curView = { type: 'user', id: String(uid) };
  /* 从帖子详情里点用户名进来时，资料页要盖在详情页上面；
     从列表直接点则保持默认层级（资料页在下、详情页在上）。 */
  const pp = $('#postPanel');
  /* 「最近打开的在上」：
     从帖子详情点用户名 → 资料页要盖在帖子之上；
     资料页里再点帖子   → openPost 会反过来把资料页压到遮罩下。
     所以这里不仅要把资料页抬到 86，还要把帖子压到遮罩（85）之下，
     否则帖子会从资料页边缘露出来。 */
  panel.style.setProperty('z-index', '86', 'important');
  if (bd) bd.style.setProperty('z-index', '85', 'important');
  /* V189 · 从游戏详情里（悬停个人卡「查看资料」等）打开资料页 → 要盖在游戏面板(96)之上 */
  if (_fromGame){
    panel.style.setProperty('z-index', '120', 'important');
    if (bd) bd.style.setProperty('z-index', '119', 'important');
  }
  if (pp && pp.classList.contains('show')){
    pauseVideosIn(pp);   /* 帖子被压到下面看不见了，声音别继续 */
    pp.dataset.prevZ = pp.style.getPropertyValue('z-index') || '';
    pp.style.setProperty('z-index', '84', 'important');   /* 压到资料页遮罩 85 之下 */
    const pbd = $('#postBackdrop');
    if (pbd) pbd.style.setProperty('z-index', '83', 'important');
  }
  bd.classList.add('show'); panel.classList.add('show');
  inner.innerHTML='<div class="panel-bar"><button class="btn-back icon-only btn-close" onclick="closeUser()" title="关闭"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12"/></svg></button></div><div class="spinner"></div>';
  try{
    /* follow_cnt 才是这个账号的真实关注/粉丝数；
       account_detail.bbs_info 里的 follow_num/inter_follow_num 是「我」跟他的关系，常为 0 */
    const [u, fav, cntRes] = await Promise.all([
      get(`/api/userfull?userid=${uid}`),
      get('/api/favfolders').catch(()=>({result:{}})),
      get(`/api/userfollow?userid=${uid}`).catch(()=>({}))
    ]);
    const fcnt = (cntRes && cntRes.cnt) || {};
    /* 用户资料在 result.account_detail 里，不是 account（之前读错了所以一直"未知用户"） */
    const R = (u && u.result) || {};
    const a = R.account_detail || (u && u.account) || {};
    const bi = a.bbs_info || {};
    const lv = (a.level_info && a.level_info.level) || a.level || 0;
    const medal = (arr(a.medal)[0]) || (arr(a.medals)[0]) || null;
    inner.innerHTML=`<div class="panel-bar"><button class="btn-back icon-only btn-close" onclick="closeUser()" title="关闭"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12"/></svg></button></div>
      <div class="user-hero u-hero2">
        <div class="u-cover"></div>
        <div class="u-hero-body">
          ${a.avatar?`<img class="avatar" src="${imgU(a.avatar)}" onerror="imgFallback(this)">`:'<img class="avatar">'}
          <div class="uh-main">
            <div class="uh-info">
              <h2>
                <span class="u-name">${esc(a.username||'未知用户')}</span>
                ${lv?(levelBadge(lv)||''):''}
                ${medal?`<span class="u-cert">${medal.img_url?`<img src="${imgU(medal.img_url)}" alt="">`:''}${esc(medal.name||'')}</span>`:''}
              </h2>
              <p class="u-sign">${a.signature?esc(a.signature):'这个人很懒，什么都没写'}</p>
              <div class="u-chips">
                ${a.ip_location?`<span class="u-chip u-chip-ip"><span class="u-k">IP</span><b>${esc(String(a.ip_location).replace(/^IP[:：]\s*/,''))}</b></span>`:''}
                <span class="u-chip u-chip-posts"><span class="u-k">帖子</span><b id="uPostCnt">--</b></span>
                <span class="u-chip u-chip-follow"><span class="u-k">关注</span><b>${fcnt.follow_num!=null?fcnt.follow_num:(bi.follow_num||a.friends_count||0)}</b></span>
                <span class="u-chip u-chip-fans"><span class="u-k">粉丝</span><b>${fcnt.fan_num!=null?fcnt.fan_num:(bi.inter_follow_num||bi.friend_num||0)}</b></span>
              </div>
            </div>
            ${me.uid && String(a.userid||uid) !== String(me.uid)
              ? '<div class="u-acts"><button class="btn-follow u-follow" id="userFollowBtn" data-uid="' + esc(String(a.userid||uid)) + '">关注</button>' +
                '<button class="u-act-btn" id="userMsgBtn">私信</button></div>'
              : ''}
          </div>
        </div>
      </div>
      <div class="sec-head u-tabs" id="userPostsHead">
        <div class="u-tabbar" id="uTabbar">
          <button class="u-tab on" data-utab="posts">帖子</button>
          <button class="u-tab" data-utab="follow">关注</button>
          <button class="u-tab" data-utab="fans">粉丝</button>
          <button class="u-tab" data-utab="games">游戏</button>
        </div>
        <div class="u-sort-wrap" id="uSortWrap">
          <button type="button" class="u-sort-btn" id="uSortBtn" title="排序"><span>最新发布</span><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg></button>
          <div class="u-sort-menu" id="uSortMenu" hidden>
            <button type="button" class="u-sort-item on" data-usort="new">最新发布</button>
            <button type="button" class="u-sort-item" data-usort="old">最早发布</button>
            <button type="button" class="u-sort-item" data-usort="like">最多点赞</button>
            <button type="button" class="u-sort-item" data-usort="cmt">最多评论</button>
            <button type="button" class="u-sort-item" data-usort="fav">最多收藏</button>
          </div>
        </div>
        <span id="upCnt"></span>
      </div>
      <div id="userPosts"><div class="spinner"></div></div>`;

    /* V157 · 资料页封面 = 该用户 Steam 背景（有动态用动态，没有用静态图，都没有就保留默认渐变） */
    try{
      uhSteamFetch(String(a.userid || uid)).then(st => {
        if (!st) return;
        const cover = inner.querySelector('.u-hero2 .u-cover');
        if (!cover) return;
        const sv = st.sv || {};
        const head = (sv.profile && sv.profile.head_image) || '';
        const img = st.bgImg || head;
        if (st.bgVideo){
          const v = document.createElement('video');
          v.className = 'u-cover-vid';
          v.src = st.bgVideo;
          v.autoplay = true; v.muted = true; v.loop = true; v.playsInline = true;
          v.setAttribute('webkit-playsinline', '');
          v.addEventListener('error', () => {
            try { v.remove(); } catch(e){}
            if (img) cover.style.backgroundImage = 'url(' + imgU(img) + ')';
          });
          cover.appendChild(v);
        } else if (img){
          cover.style.backgroundImage = 'url(' + imgU(img) + ')';
        }
      }).catch(()=>{});
    } catch(e){}

    /* V154 · 资料页新头部按钮：私信（接口未开放，toast 说明）、更多（复制主页链接） */
    try{
      const _msgB = inner.querySelector('#userMsgBtn');
      if (_msgB) _msgB.onclick = (e) => { e.stopPropagation(); toast('私信需要 PC 端授权，网页接口没有开放发送消息的能力'); };
      const _moreB = inner.querySelector('#userMoreBtn');
      if (_moreB) _moreB.onclick = (e) => {
        e.stopPropagation();
        const link = 'https://www.xiaoheihe.cn/app/user/profile/' + encodeURIComponent(String(a.userid || uid));
        try { navigator.clipboard.writeText(link).then(()=>toast('主页链接已复制')).catch(()=>toast(link)); } catch(err){ toast(link); }
      };
    } catch(e){}

/* 资料页页签切换的动效：内容进场 + 计数弹一下 */
function uTabFx(hostEl, cntEl){
  if (hostEl){
    hostEl.classList.remove('u-tab-in');
    void hostEl.offsetWidth;          /* 强制回流，连续切换也能重播 */
    hostEl.classList.add('u-tab-in');
    setTimeout(() => { try { hostEl.classList.remove('u-tab-in'); } catch(e){} }, 320);
  }
}

    /* 帖子 / 关注 / 粉丝 三个页签：同一块区域切换，不再用返回键 */
    const tabPostsHtml = { v: '' };   /* 帖子列表渲染后再填进来，切回来时还原 */
    const tabBar = inner.querySelector('#uTabbar');
    try { if (typeof iosBind === 'function') iosBind(tabBar); } catch(e){}   /* V159 · 页签切换滑动动画 */
    const hostEl = inner.querySelector('#userPosts');

    const switchUserTab = async (kind) => {
      if (tabBar) tabBar.querySelectorAll('.u-tab').forEach(b => b.classList.toggle('on', b.dataset.utab === kind));
      try { const _ss = inner.querySelector('#uSortWrap'); if (_ss) _ss.style.display = (kind === 'posts') ? '' : 'none'; } catch(e){}
      /* V160 · 切页签前先摘掉「游戏」页残留的滚动监听：它以前只从 .scroller 摘、没从 panel-inner 摘，
         而且闭包里 kind 永远是 'games'、hostEl 又是同一个 #userPosts → 在粉丝页滚到底会触发它 loadPage/paint 把粉丝列表换成游戏列表 */
      try {
        const _prevUg = window.__ugScroll;
        if (_prevUg){
          const _sc0 = document.querySelector('.scroller') || document.scrollingElement;
          if (_sc0) _sc0.removeEventListener('scroll', _prevUg);
          if (inner) inner.removeEventListener('scroll', _prevUg);
          window.__ugScroll = null;
        }
        if (inner) inner.onscroll = null;
      } catch(e){}
      const tid = String(a.userid || uid || '');
      if (!hostEl) return;

      hostEl.classList.add('u-tab-out');
      if (kind === 'posts'){
        hostEl.classList.remove('u-tab-out');
        hostEl.innerHTML = tabPostsHtml.v || '<div class="empty" style="padding:30px 0">TA 这里暂时没有公开的帖子</div>';
        const c = $('#upCnt');
        if (c) c.textContent = tabPostsHtml.n || '';
        try { bindViewer(inner); bindVideos(inner); } catch(e){}
        try { watchFavour(); } catch(e){}
        uTabFx(hostEl, document.querySelector('#upCnt'));
        return;
      }

      /* 游戏页签：竖排卡片，两周时长用进度条，滚动自动加载，点卡片看详情 */
      if (kind === 'games'){
        /* ══ V164 · 方案二增强版：顶部统计 + 带计数筛选 + iOS 分组清单 + 环形成就进度 ══ */
        const c0 = $('#upCnt');
        hostEl.classList.remove('u-tab-out');
        if (c0) c0.textContent = '';

        const fmtOnline = (v) => fmtPlayers(v);
        const fmtH = (sec) => {
          const h = Number(sec) || 0;
          if (!h) return '';
          if (h < 3600) return Math.round(h / 60) + ' 分钟';
          return (h / 3600).toFixed(h < 36000 ? 1 : 0) + ' 小时';
        };
        const lastRunTxt = (t) => {
          const n = Number(t) || 0;
          if (!n) return '';
          const d = new Date(n * 1000);
          const now = new Date();
          const d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
          const dd = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
          const diff = Math.round((d0 - dd) / 86400000);
          if (diff <= 0) return '最后运行 今天';
          if (diff === 1) return '最后运行 昨天';
          if (diff < 30) return '最后运行 ' + diff + ' 天前';
          return '最后运行 ' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
        };
        const fmtHrs = (sec) => {
          const h = (Number(sec) || 0) / 3600;
          if (!h) return '0 小时';
          const t = h >= 100 ? Math.round(h) : Math.round(h * 10) / 10;
          return t + ' 小时';
        };
        const ringColor = (pct) => pct == null || pct <= 0 ? '#c9d3e0' : (pct >= 66 ? '#e5a23c' : (pct >= 40 ? '#2f86ff' : '#39a56a'));

        let offset = 0, total = 0, loading = false, done = false;
        let ugFilter = 'all', ugSort = 'recent';
        const gAll = [];
        let ugAchBusy = false;
        const achOf = (g) => __achCache.get(String(g.appid || '') + ':' + (tid || '')) || null;
        const achPct = (g) => { const a = achOf(g); return (a && a.t) ? Math.round(a.a / a.t * 100) : null; };

        hostEl.innerHTML =
          '<div class="ug-stats" id="ugStats"></div>' +
          '<div class="ug-filters" id="ugFilters">' +
            '<button type="button" class="ug-chip on" data-ugf="all">全部 <small data-cnt="all"></small></button>' +
            '<button type="button" class="ug-chip" data-ugf="recent">最近玩过 <small data-cnt="recent"></small></button>' +
            '<button type="button" class="ug-chip" data-ugf="ach">有成就 <small data-cnt="ach"></small></button>' +
            '<button type="button" class="ug-chip" data-ugf="clear">已通关 <small data-cnt="clear"></small></button>' +
            '<div class="u-sort-wrap ug-sortwrap">' +
              '<button type="button" class="u-sort-btn" id="ugSortBtn"><span>最近游玩</span><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg></button>' +
              '<div class="u-sort-menu" id="ugSortMenu" hidden>' +
                '<button type="button" class="u-sort-item on" data-ugsort="recent">最近游玩</button>' +
                '<button type="button" class="u-sort-item" data-ugsort="time">游玩时长</button>' +
                '<button type="button" class="u-sort-item" data-ugsort="ach">成就进度</button>' +
                '<button type="button" class="u-sort-item" data-ugsort="name">名称</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="ug-group">' +
            '<div class="ug-ghead" id="ugGhead"><b>全部游戏</b><span>按最近运行排序</span></div>' +
            '<div class="ug-list" id="ugList"></div>' +
          '</div>' +
          '<div class="ug-end" id="ugEnd" hidden>— 已经到底了 —</div>';

        const qs = (sel) => hostEl.querySelector(sel);

        const ugRow = (g) => {
          const cover = g.vertical_head_image || g.image || g.icon || '';
          const totalSec = Number(g.playtime_forever_seconds) || 0;
          const twoSec = Number(g.playtime_2weeks_seconds) || 0;
          const onTxt = fmtOnline(g.online_player);
          const lastTxt = lastRunTxt(g.last_playtime || g.last_play_time || g.own_time);
          const a = achOf(g);
          const pct = (a && a.t) ? Math.round(a.a / a.t * 100) : null;
          const appid = String(g.appid || '');
          return '<div class="ug-row" data-appid="' + esc(appid) + '" data-name="' + esc(String(g.name || '')) + '" data-online="' + esc(String(g.online_player == null ? '' : g.online_player)) + '">' +
            '<div class="ug-cover">' + (cover ? '<img src="' + imgU(cover) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') + '</div>' +
            '<div class="ug-mid">' +
              '<div class="ug-name">' + esc(String(g.name || '')) + (twoSec > 0 ? '<span class="ug-tag">最近玩过</span>' : '') + '</div>' +
              '<div class="ug-sub">' +
                (twoSec > 0 ? '<b>近两周 ' + esc(fmtHrs(twoSec)) + '</b>' : '<span class="ug-dim">近两周未玩</span>') +
                '<span>总时 ' + esc(fmtHrs(totalSec)) + '</span>' +
                (onTxt ? '<span class="ug-on">' + esc(onTxt) + ' 在线</span>' : '') +
              '</div>' +
              '<div class="ug-last">' + (lastTxt ? '<i></i>' + esc(lastTxt) : '') + '</div>' +
            '</div>' +
            '<div class="ug-ring" data-ach="' + esc(appid) + '" style="--p:' + (pct || 0) + '%;--rc:' + ringColor(pct) + '"><span>' + (pct == null ? '—' : pct + '%') + '</span></div>' +
            '<div class="ug-num"><b>' + ((a && a.t) ? (a.a + '/' + a.t) : '—') + '</b><span>成就</span></div>' +
          '</div>';
        };

        const passesG = (g) => {
          if (ugFilter === 'recent') return (Number(g.playtime_2weeks_seconds) || 0) > 0;
          if (ugFilter === 'ach'){ const a = achOf(g); return !!(a && a.a > 0); }
          if (ugFilter === 'clear'){ const a = achOf(g); return !!(a && a.t && a.a >= a.t); }
          return true;
        };
        const sortedG = () => {
          const arrG = gAll.filter(passesG).slice();
          if (ugSort === 'time') arrG.sort((x, y) => (Number(y.playtime_forever_seconds) || 0) - (Number(x.playtime_forever_seconds) || 0));
          else if (ugSort === 'ach') arrG.sort((x, y) => (achPct(y) == null ? -1 : achPct(y)) - (achPct(x) == null ? -1 : achPct(x)));
          else if (ugSort === 'name') arrG.sort((x, y) => String(x.name || '').localeCompare(String(y.name || ''), 'zh'));
          else arrG.sort((x, y) => (Number(y.last_playtime || y.last_play_time || y.own_time || 0)) - (Number(x.last_playtime || x.last_play_time || x.own_time || 0)));
          return arrG;
        };

        const paintRows = () => {
          const list = qs('#ugList');
          if (!list) return;
          /* V168 · FLIP：重排前记录旧位置，重排后从旧位置滑到新位置 */
          const oldR = new Map();
          list.querySelectorAll('.ug-row').forEach(el => { if (el.dataset.appid) oldR.set(el.dataset.appid, el.getBoundingClientRect()); });
          const arrG = sortedG();
          list.innerHTML = arrG.length ? arrG.map(ugRow).join('') : '<div class="empty" style="padding:26px 0">没有符合条件的游戏</div>';
          list.querySelectorAll('.ug-row').forEach(el => {
            if (el.dataset.bound) return;
            el.dataset.bound = '1';
            el.onclick = () => openGame(el.dataset.appid, el.dataset.name, el.dataset.online, false, tid, 'stats');
          });
          try { watchAchievements(list, tid); } catch(e){}
          if (oldR.size){
            list.querySelectorAll('.ug-row').forEach(el => {
              const a = oldR.get(el.dataset.appid);
              if (!a) return;
              const b = el.getBoundingClientRect();
              const dx = a.left - b.left, dy = a.top - b.top;
              if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
              try {
                el.animate(
                  [{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }],
                  { duration: 320, easing: 'cubic-bezier(.22,1,.36,1)' }
                );
              } catch(e){}
            });
          }
        };

        /* V168 · 成就数据回来后只更新已有行的数值/环形，不重建整个列表（避免刷新闪一下/卡一下） */
        const ugSyncRows = () => {
          hostEl.querySelectorAll('#ugList .ug-row').forEach(row => {
            const appid = String(row.dataset.appid || '');
            const g = gAll.find(x => String(x.appid || '') === appid);
            if (!g) return;
            const a = achOf(g);
            const pct = (a && a.t) ? Math.round(a.a / a.t * 100) : null;
            const ring = row.querySelector('.ug-ring');
            if (ring){
              ring.style.setProperty('--p', (pct || 0) + '%');
              ring.style.setProperty('--rc', ringColor(pct));
              const sp = ring.querySelector('span'); if (sp) sp.textContent = pct == null ? '—' : pct + '%';
            }
            const nb = row.querySelector('.ug-num b'); if (nb) nb.textContent = (a && a.t) ? (a.a + '/' + a.t) : '—';
          });
        };

        const paintChrome = () => {
          const sumSec = gAll.reduce((s, g) => s + (Number(g.playtime_forever_seconds) || 0), 0);
          const twoSec = gAll.reduce((s, g) => s + (Number(g.playtime_2weeks_seconds) || 0), 0);
          const playing = gAll.filter(g => (Number(g.playtime_2weeks_seconds) || 0) > 0).length;
          let aA = 0, aT = 0, achCount = 0, clearCount = 0, recentCount = 0;
          gAll.forEach(g => {
            const a = achOf(g);
            if (a && a.t){ aA += a.a; aT += a.t; if (a.a > 0) achCount++; if (a.a >= a.t) clearCount++; }
            if ((Number(g.playtime_2weeks_seconds) || 0) > 0) recentCount++;
          });
          const st = qs('#ugStats');
          if (st) st.innerHTML =
            '<div class="ug-st"><div class="k">最近两周</div><div class="v">' + esc(twoSec ? fmtHrs(twoSec) : '0 小时') + '</div></div>' +
            '<div class="ug-st"><div class="k">总游玩时长</div><div class="v">' + esc(fmtHrs(sumSec)) + '</div></div>' +
            '<div class="ug-st"><div class="k">游戏数量</div><div class="v">' + (total || gAll.length) + '<small>款</small></div></div>' +
            '<div class="ug-st"><div class="k">成就进度</div><div class="v">' + aA + '<small>个已解锁</small></div></div>';
          const setCnt = (k, n) => { const el = qs('[data-cnt="' + k + '"]'); if (el) el.textContent = String(n); };
          setCnt('all', gAll.length); setCnt('recent', recentCount); setCnt('ach', achCount); setCnt('clear', clearCount);
          const gh = qs('#ugGhead');
          if (gh){
            const ftxt = ugFilter === 'recent' ? '最近玩过' : (ugFilter === 'ach' ? '有成就' : (ugFilter === 'clear' ? '已通关' : '全部游戏'));
            const stxt = ugSort === 'time' ? '按游玩时长排序' : (ugSort === 'ach' ? '按成就进度排序' : (ugSort === 'name' ? '按名称排序' : '按最近运行排序'));
            gh.innerHTML = '<b>' + esc(ftxt) + '</b><span>' + esc(stxt) + '</span>';
          }
          const end = qs('#ugEnd'); if (end) end.hidden = !(done && gAll.length);
        };

        const ugFetchAch = (g) => {
          const key = String(g.appid || '') + ':' + (tid || '');
          if (__achCache.has(key)) return Promise.resolve(__achCache.get(key));
          return get('/api/gamestats?appid=' + encodeURIComponent(g.appid) + (tid ? '&userid=' + encodeURIComponent(tid) : ''), 12000)
            .then(r => {
              if (!(r && typeof r.achieved === 'number')) return null;
              let lu = 0;
              try { (r.ach_groups || []).forEach(gr => (gr.list || []).forEach(a => { const tt = Number(a.time) || 0; if (a.got && tt > lu) lu = tt; })); } catch(e){}
              return { a: r.achieved, t: r.total, lu: lu };
            })
            .catch(() => null)
            .then(res => { __achCache.set(key, res); return res; });
        };
        const ugLoadAllAch = async () => {
          if (ugAchBusy) return;
          ugAchBusy = true;
          let idx = 0;
          const worker = async () => {
            while (idx < gAll.length){
              const g = gAll[idx++];
              try { await ugFetchAch(g); } catch(e){}
            }
          };
          try { await Promise.all([worker(), worker(), worker()]); } catch(e){}
          ugAchBusy = false;
          if (hostEl.isConnected){
            /* 只原地更新数值，不重排/不重建 DOM（否则每加载一批成就就“刷新”卡一下） */
            ugSyncRows();
            paintChrome();
            if (ugFilter === 'ach' || ugFilter === 'clear') paintRows();
          }
        };
        window.__ugRefresh = () => { try { paintChrome(); } catch(e){} };

        /* 排序菜单 */
        const ugSortBtn = qs('#ugSortBtn'), ugSortMenu = qs('#ugSortMenu');
        const ugSortLabels = { recent: '最近游玩', time: '游玩时长', ach: '成就进度', name: '名称' };
        if (ugSortBtn && ugSortMenu){
          ugSortBtn.onclick = (e) => { e.stopPropagation(); ugSortMenu.hidden = !ugSortMenu.hidden; };
          ugSortMenu.querySelectorAll('[data-ugsort]').forEach(b => b.onclick = (e) => {
            e.stopPropagation();
            ugSort = b.dataset.ugsort || 'recent';
            ugSortMenu.querySelectorAll('[data-ugsort]').forEach(x => x.classList.toggle('on', x === b));
            const lb = ugSortBtn.querySelector('span'); if (lb) lb.textContent = ugSortLabels[ugSort] || '最近游玩';
            ugSortMenu.hidden = true;
            paintRows(); paintChrome();
          });
          try { inner.addEventListener('click', () => { ugSortMenu.hidden = true; }); } catch(e){}
        }
        /* 筛选胶囊 */
        try {
          hostEl.querySelectorAll('.ug-chip').forEach(b => b.onclick = (e) => {
            e.stopPropagation();
            ugFilter = b.dataset.ugf || 'all';
            hostEl.querySelectorAll('.ug-chip').forEach(x => x.classList.toggle('on', x === b));
            paintRows(); paintChrome();
            if (ugFilter === 'ach' || ugFilter === 'clear') ugLoadAllAch();
          });
        } catch(e){}

        const loadPage = async () => {
          if (loading || done) return;
          loading = true;
          try{
            const d = await get('/api/usergames?userid=' + encodeURIComponent(tid) + '&offset=' + offset + '&limit=24', 15000);
            const gs = arr(d.games);
            total = Number(d.game_count) || total;
            if (!gs.length){
              done = true;
              paintRows(); paintChrome();
              return;
            }
            const beforeN = gAll.length;
            gs.forEach(g => gAll.push(g));
            offset += gs.length;
            if (offset >= total) done = true;
            const listEl = qs('#ugList');
            if (listEl && beforeN > 0 && ugFilter === 'all' && ugSort === 'recent'){
              /* V168 · 滚动加载下一页：增量 append 新行（不重建已有行 → 不闪不卡） */
              listEl.insertAdjacentHTML('beforeend', gs.map(ugRow).join(''));
              listEl.querySelectorAll('.ug-row:not([data-bound])').forEach(el => {
                el.dataset.bound = '1';
                el.onclick = () => openGame(el.dataset.appid, el.dataset.name, el.dataset.online, false, tid, 'stats');
              });
              try { watchAchievements(listEl, tid); } catch(e){}
              paintChrome();
            } else {
              paintRows(); paintChrome();
            }
            ugLoadAllAch();   /* 后台补齐成就数据 → 统计卡/筛选计数/环形进度 */
            if (done) paintChrome();
          }catch(err){
            if (!gAll.length){
              const l = qs('#ugList');
              if (l) l.innerHTML = '<div class="notice">加载失败：' + esc(String((err && err.message) || err)) + '</div>';
            }
          }finally{
            loading = false;
          }
        };

        /* 滚动到底部自动续拉（不用「加载更多」按钮） */
        const sc = document.querySelector('.scroller') || document.scrollingElement;
        const onScroll = () => {
          const active = tabBar && tabBar.querySelector('.u-tab.on');
          const onGames = !!(active && active.dataset.utab === 'games');
          if (!document.body.contains(hostEl) || !onGames) {
            sc.removeEventListener('scroll', onScroll);
            const _p0 = hostEl.closest('.panel-inner');
            if (_p0) _p0.removeEventListener('scroll', onScroll);
            if (window.__ugScroll === onScroll) window.__ugScroll = null;
            return;
          }
          const panel = hostEl.closest('.panel-inner');
          const box = panel || sc;
          const rest = box.scrollHeight - box.scrollTop - box.clientHeight;
          if (rest < 240) loadPage();
        };
        hostEl.__ugScroll = onScroll;
        window.__ugScroll = onScroll;
        await loadPage();
        sc.addEventListener('scroll', onScroll, { passive: true });
        const pn = hostEl.closest('.panel-inner');
        if (pn) pn.addEventListener('scroll', onScroll, { passive: true });
        return;
      }

      const isFollow = kind === 'follow';
      const ck = kind + ':' + tid;
      window.__ulistPaged = window.__ulistPaged || {};
      const PAGE_N = 30;
      let ps = window.__ulistPaged[ck];
      const firstOpen = !ps;
      if (!ps) ps = window.__ulistPaged[ck] = { users: [], offset: 0, total: null, done: false, busy: false };
      hostEl.classList.remove('u-tab-out');
      try { inner.onscroll = null; } catch(e){}

      const uRowHtml = (u) => {
        const uu = u.user || u;
        const id = uu.userid || uu.user_id || '';
        const lv = (uu.level_info && uu.level_info.level) || uu.level || 0;
        return '<div class="u-row" data-uid="' + esc(String(id)) + '">' +
          ((uu.avatar || uu.avartar) ? '<img class="av" src="' + imgU(uu.avatar || uu.avartar) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '<span class="av"></span>') +
          '<span class="meta"><span class="nm">' + esc(uu.username || '') + (lv ? (levelBadge(lv) || '') : '') + '</span>' +
          '<span class="sub">' + esc(uu.signature || '') + '</span></span></div>';
      };
      const paintList = () => {
        if (!ps.users.length){
          hostEl.innerHTML = ps.done ? '<div class="empty" style="padding:30px 0">还没有' + (isFollow ? '关注' : '粉丝') + '</div>'
            : '<div class="empty" style="padding:30px 0"><span class="spinner" style="display:inline-block"></span></div>';
          return;
        }
        hostEl.innerHTML = '<div class="u-list">' + ps.users.map(uRowHtml).join('') + '</div>' +
          (ps.done ? '<div class="u-list-end">— 已经到底了 —</div>' : '<div class="u-list-more">加载中…</div>');
        hostEl.querySelectorAll('.u-row[data-uid]').forEach(x => x.onclick = () => openUser(x.dataset.uid));
      };
      const fetchULPage = async () => {
        if (ps.busy || ps.done) return false;
        ps.busy = true;
        try {
          const r = await get('/api/' + (isFollow ? 'userfollow' : 'userfans') + '?userid=' + encodeURIComponent(tid) + '&offset=' + ps.offset + '&limit=' + PAGE_N);
          const got = arr(r.users);
          const seen = new Set(ps.users.map(u => { const uu = u.user || u; return String(uu.userid || uu.user_id || ''); }));
          got.forEach(x => {
            const uu = x.user || x;
            const id = String(uu.userid || uu.user_id || '');
            if (!seen.has(id)){ seen.add(id); ps.users.push(x); }
          });
          ps.offset += got.length;
          const cnt = r.cnt || {};
          const tv = cnt.fan_num != null ? cnt.fan_num : cnt.follow_num;
          if (tv != null && !isNaN(Number(tv))) ps.total = Number(tv);
          if (!got.length || got.length < PAGE_N || (ps.total != null && ps.users.length >= ps.total)) ps.done = true;
          ps.busy = false;
          return true;
        } catch(err){
          ps.busy = false;
          try { hostEl.insertAdjacentHTML('beforeend', '<div class="notice" style="text-align:center;padding:12px 0">加载失败，滑动重试</div>'); } catch(e){}
          return false;
        }
      };

      const c0 = $('#upCnt'); if (c0) c0.textContent = '';
      if (firstOpen){
        hostEl.style.transition = 'opacity .12s';
        hostEl.style.opacity = '.45';
        hostEl.style.pointerEvents = 'none';
        paintList();
        await fetchULPage();
        hostEl.style.opacity = '';
        hostEl.style.pointerEvents = '';
        paintList();
      } else {
        paintList();
      }
      try {
        inner.onscroll = () => {
          if (!hostEl.isConnected) return;
          if (inner.scrollTop + inner.clientHeight < inner.scrollHeight - 260) return;
          if (ps.busy || ps.done) return;
          fetchULPage().then(ok => { if (ok && hostEl.isConnected) paintList(); });
        };
      } catch(e){}
      uTabFx(hostEl, c0);
    };

    if (tabBar) tabBar.querySelectorAll('.u-tab').forEach(b => {
      b.onclick = (e) => { e.stopPropagation(); switchUserTab(b.dataset.utab); };
    });
    /* V158 · 关注/粉丝胶囊只展示，不再点击跳转页签 */
    window.__switchUserTab = switchUserTab;

    /* 资料页的关注按钮：初始状态按关注列表判断，点了可关注/取消关注 */
    const ufb = inner.querySelector('#userFollowBtn');
    if (ufb){
      const fu = String(ufb.dataset.uid || '');
      loadFollowingSet().then(set => {
        if (set && set.has(fu)){ ufb.textContent = '已关注'; ufb.classList.add('done'); }
      }).catch(()=>{});
      ufb.onclick = async (e) => {
        e.stopPropagation();
        if (ufb.dataset.busy === '1') return;
        ufb.dataset.busy = '1';
        ufb.disabled = true;
        const wasDone = ufb.classList.contains('done');
        const old = ufb.textContent;
        ufb.textContent = wasDone ? '取消中…' : '关注中…';
        if (typeof playPop === 'function') playPop(ufb);
        try{
          const r = wasDone
            ? await get('/api/unfollow?userid=' + encodeURIComponent(fu))
            : await get('/api/follow?userid=' + encodeURIComponent(fu));
          if (r.ok){
            ufb.textContent = wasDone ? '关注' : '已关注';
            ufb.classList.toggle('done', !wasDone);
            if (__followingSet){ wasDone ? __followingSet.delete(fu) : __followingSet.add(fu); }
            /* 顺带把「关注」那个数字 ±1，别让它和按钮状态对不上 */
            const numEl = inner.querySelector('[data-ulist="follow"] b');
            if (numEl){
              const n = Number(numEl.textContent) || 0;
              numEl.textContent = String(Math.max(0, n + (wasDone ? -1 : 1)));
            }
            if (typeof toast === 'function') toast(wasDone ? '已取消关注' : '已关注');
          } else {
            ufb.textContent = old;
            if (typeof toast === 'function') toast(r.msg || (wasDone ? '取消关注失败' : '关注失败'));
          }
        }catch(err){
          ufb.textContent = old;
          if (typeof toast === 'function') toast(wasDone ? '取消关注失败' : '关注失败');
        }
        delete ufb.dataset.busy;
        ufb.disabled = false;
      };
    }


    const d=await get(`/api/userposts_v2?userid=${uid}&limit=30`);
    const list=arr(d.links).filter(x=>!blocked(x));
    /* V154 · 默认按最新发布排序（下拉排序匹配） */
    list.sort((x,y)=>(Number(y.create_at)||0)-(Number(x.create_at)||0));
    $('#upCnt').textContent=list.length?`${list.length} 条`:'';
    try { const _upc = inner.querySelector('#uPostCnt'); if (_upc) _upc.textContent = list.length ? String(list.length) : '0'; } catch(e){}
    try { const _tp = inner.querySelector('#uTabN-posts'); if (_tp) _tp.textContent = list.length ? String(list.length) : ''; } catch(e){}
    /* 用户帖子列表不重复带作者信息，这里用当前资料补上，否则卡片头像是空的 */
    const meInfo = { userid: a.userid || uid, username: a.username || '', avatar: a.avatar || '' };
    list.forEach(x => { if (!x.user || !(x.user.userid || x.user.avatar)) x.user = meInfo; });
    const postCountTxt = list.length ? `${list.length} 条` : '';
    const postsHtml = list.length
      ? `<div class="post-list">${list.map((x,i)=>card(x,i)).join('')}</div>`
      : '<div class="empty" style="padding:34px 0">TA 这里暂时没有公开的帖子</div>';
    window.__userPostsHtml = postsHtml;
    /* 存进页签缓存，切回来时直接还原，不用重新请求 */
    tabPostsHtml.v = postsHtml;
    tabPostsHtml.n = postCountTxt;
    $('#userPosts').innerHTML = postsHtml;
    bindViewer(inner);
    bindVideos(inner);
    try { watchFavour(); } catch(e){}   /* V159 · 帖子收藏数懒加载（之前没调用 → 收藏数一直 0） */
    /* V156 · iOS 风格排序菜单：最新/最早/最多点赞/最多评论/最多收藏（收藏数走 /api/linktime 批量补） */
    window.__userPostsList = list;
    const _sortBtn = inner.querySelector('#uSortBtn');
    const _sortMenu = inner.querySelector('#uSortMenu');
    const _uLabels = { new:'最新发布', old:'最早发布', like:'最多点赞', cmt:'最多评论', fav:'最多收藏' };
    let _uSortMode = 'new';
    const _uApplySort = (mode) => {
      _uSortMode = mode;
      const base = (window.__userPostsList || []).slice();
      const num = v => Number(v) || 0;
      const lid = x => String(x.linkid || x.link_id || '');
      const renderSorted = () => {
        /* V159 · FLIP：排序后卡片从旧位置滑到新位置 */
        const hp = $('#userPosts');
        const oldR = new Map();
        if (hp) hp.querySelectorAll('.post-card').forEach(el => { if (el.dataset.id) oldR.set(el.dataset.id, el.getBoundingClientRect()); });
        const html = '<div class="post-list">' + base.map((x,i)=>card(x,i)).join('') + '</div>';
        tabPostsHtml.v = html;
        if (hp) hp.innerHTML = html;
        try { bindViewer(inner); bindVideos(inner); watchFavour(); } catch(e){}
        if (hp && oldR.size){
          hp.querySelectorAll('.post-card').forEach(el => {
            const a = oldR.get(el.dataset.id); if (!a) return;
            const b = el.getBoundingClientRect();
            const dx = a.left - b.left, dy = a.top - b.top;
            if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
            try {
              el.animate(
                [{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }],
                { duration: 360, easing: 'cubic-bezier(.22,1,.36,1)' }
              );
            } catch(e){}
          });
        }
      };
      if (mode === 'old'){ base.sort((x,y)=>num(x.create_at)-num(y.create_at)); renderSorted(); return; }
      if (mode === 'like'){ base.sort((x,y)=>num(y.link_award_num)-num(x.link_award_num)); renderSorted(); return; }
      if (mode === 'cmt'){ base.sort((x,y)=>num(y.comment_num)-num(x.comment_num)); renderSorted(); return; }
      if (mode === 'fav'){
        const favOf = x => num(__favCache.get(lid(x)));
        base.sort((x,y)=>favOf(y)-favOf(x));
        renderSorted();
        const ids = base.map(lid).filter(Boolean);
        if (ids.some(id => !__favCache.has(id))){
          enrichCreateTimes(ids).then(() => {
            if (_uSortMode !== 'fav') return;
            base.sort((x,y)=>favOf(y)-favOf(x));
            renderSorted();
          }).catch(()=>{});
        }
        return;
      }
      base.sort((x,y)=>num(y.create_at)-num(x.create_at));
      renderSorted();
    };
    if (_sortBtn && _sortMenu){
      _sortBtn.onclick = (e) => { e.stopPropagation(); _sortMenu.hidden = !_sortMenu.hidden; };
      _sortMenu.querySelectorAll('[data-usort]').forEach(b => {
        b.onclick = (e) => {
          e.stopPropagation();
          const v = b.dataset.usort || 'new';
          _sortMenu.querySelectorAll('[data-usort]').forEach(x => x.classList.toggle('on', x === b));
          const lb = _sortBtn.querySelector('span'); if (lb) lb.textContent = _uLabels[v] || '最新发布';
          _sortMenu.hidden = true;
          _uApplySort(v);
        };
      });
      try { inner.addEventListener('click', () => { if (_sortMenu) _sortMenu.hidden = true; }); } catch(e){}
    }
  }catch(e){
    inner.innerHTML=`<div class="panel-bar"><button class="btn-back icon-only btn-close" onclick="closeUser()" title="关闭"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12"/></svg></button></div>
      <div class="notice">加载失败：${esc(e.message)}</div>`;
  }
}
function closeUser(){
  /* V195 · 页面栈：有上一页就整页还原（含滚动/页签），没有再关闭面板 */
  if (window.__pageBack && window.__pageBack()) return;
  window.__navStack = [];
  window.__curView = null;
  closeUserPanel();
}

function closeUserPanel(){
  if (window.__pageTop && window.__pageTop.kind === 'user') window.__pageTop = null;
  pauseVideosIn(document.querySelector('#userPanel'));
  const panel=$('#userPanel'), bd=$('#userBackdrop');
  panel.classList.remove('show'); bd.classList.remove('show');
  panel.style.removeProperty('z-index'); bd.style.removeProperty('z-index');
  /* 恢复被压下的帖子面板层级 */
  const _pp = $('#postPanel'), _pbd = $('#postBackdrop');
  if (_pp){
    _pp.style.removeProperty('z-index');
    const pz = _pp.dataset.prevZ;
    if (pz) _pp.style.setProperty('z-index', pz, 'important');
    delete _pp.dataset.prevZ;
  }
  if (_pbd) _pbd.style.removeProperty('z-index');
  /* V194 · 恢复被本次资料页覆盖掉的下层资料页（不抬到游戏面板上面） */
  if (window.__underUser){
    const _u = window.__underUser; window.__underUser = null;
    window.__underRestore = true;
    try {
      openUser(_u.id).then(() => {
        const _el = document.querySelector('#userPanelInner');
        if (_el && _u.scroll) _el.scrollTop = _u.scroll;
      }).catch(() => {});
    } catch(e){}
  }
}

/* ── 消息 / 动态 / 收藏 / 历史 ─────────────────────── */
const ACT_TITLE = { msg: '消息', feed: '动态', fav: '收藏', hist: '历史',
                    friends: '好友', talks: '会话' };
function closeAct(){
  $('#actPanel').classList.remove('show');
  $('#actBackdrop').classList.remove('show');
}
/* 帖子卡片（收藏 / 动态 / 历史共用）：左文右图 + 底部数据与分区 */
function acCard(x){
  const u = x.user || {};
  const thumb = x.thumb || x.pic || x.share_pic || arr(x.imgs)[0] || arr(x.image_urls)[0] || '';
  const tp = arr(x.topics)[0];
  const tag = tp ? tp.name : (x.topic_name || '');
  const tagIcon = (tp && (tp.pic || tp.pic_url || TOPIC_ICONS[tp.name])) || TOPIC_ICONS[tag] || '';
  const id = x.linkid || x.id || '';
  const cAt = x.create_at || x.create_time || x.publish_time || 0;
  const mAt = x.modify_at || x.update_time || x.modified_at || 0;
  const edited = mAt && cAt && mAt > cAt;
  /* 认证徽章 + 等级牌：和列表卡片、详情页同一套规则
       · 等级优先取 level_info.level（收藏接口里没有 u.level）
       · 徽章只要 medals 里 achieved===1 且有图，优先「个人认证」medal_id=31
       · 顺序：认证在前，等级在后 */
  const lvNum = (u.level_info && u.level_info.level) || u.level || 0;
  const lvHtml = lvNum ? (levelBadge(lvNum) || '') : '';
  const gotM = arr(u.medals).filter(m => m && Number(m.achieved) === 1 && m.img_url);
  const bdM = gotM.find(m => Number(m.medal_id) === 31) || gotM[0];
  const bHtml = bdM
    ? '<img class="pc-cert" src="' + imgU(bdM.img_url) + '" loading="lazy" alt="" title="' +
      esc(String(bdM.name || '认证')) + '" onerror="imgFallback(this)">'
    : '';
  return '<div class="ac" data-link="' + esc(id) + '">' +
    '<div class="ac-top">' +
      (u.avatar ? '<img class="ac-av" src="' + imgU(u.avatar) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '<span class="ac-av"></span>') +
      '<span class="ac-name" data-user="' + esc(u.userid||'') + '">' + esc(u.username||'') + '</span>' +
      ((bHtml || lvHtml) ? '<span class="ac-tags">' + bHtml + lvHtml + '</span>' : '') +
      '<span class="ac-time">发布于' + ts(cAt) +
        (edited ? ' · 更新于' + ts(mAt) : '') + '</span>' +
    '</div>' +
    '<div class="ac-body">' +
      '<div class="ac-main">' +
        '<h3>' + emojiText(esc(x.title || '(无标题)')) + '</h3>' +
        (x.description ? '<p>' + emojiText(esc(String(x.description).slice(0, 90))) + '</p>' : '') +
      '</div>' +
      (thumb ? '<img class="ac-thumb" src="' + imgU(thumb) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
    '</div>' +
    '<div class="ac-foot">' +
      '<span class="ac-stat ac-like" data-like="' + esc(id) + '"><i class="hbi hbi-like">&#xE995;</i><b>' + (x.up || x.link_award_num || 0) + '</b></span>' +
      '<span class="ac-stat pc-fav" data-fav="' + esc(id) + '"><i class="hbi hbi-star">&#xE9F2;</i><b>' +
        (x.favour_count || 0) + '</b></span>' +
      '<span class="ac-stat"><i class="hbi hbi-comment">&#xE970;</i><b>' + (x.comment_num || 0) + '</b></span>' +
      (x.share_url ? '<span class="ac-stat ac-share" data-share="' + esc(x.share_url) + '"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg></span>' : '') +
      (tag ? '<span class="ac-tag" data-topic="' + esc(String((tp && (tp.topic_id || tp.id)) || x.topic_id || '')) +
        '" data-tname="' + esc(String(tag)) + '" title="进入分区">' +
        (tagIcon ? '<img src="' + imgU(tagIcon) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
        esc(tag) + '</span>' : '') +
    '</div>' +
  '</div>';
}
/* 消息卡片：回复/点赞显示动作标签，有 obj_id 的可点进原帖 */
function acMsg(m){
  const mt = String(m.mtype || 0);
  const act = mt === '1' ? '回复了你' : (mt === '2' ? '赞了你' : (mt === '3' ? '@了你' : ''));
  /* 官方消息没有 obj_id，跳转信息在 linkid（帖子）或 weburl（H5）里 */
  /* 只用后端明确给的 linkid —— obj_id 可能是 appid（game_cmt），不能当帖子 id */
  const lid = m.linkid || '';
  const web = m.weburl || '';
  const attr = lid ? ' data-link="' + esc(lid) + '"'
             : (web ? ' data-web="' + esc(web) + '"' : '');
  /* 官方消息的「名字」是 sender，标题另起一行 */
  const name = m.sender || m.title || '系统消息';
  const head = (m.title && m.sender) ? m.title : '';
  return '<div class="ac msg' + (attr ? ' ac-clickable' : '') + '"' + attr + '>' +
    '<div class="ac-top">' +
      (m.img ? '<img class="ac-av" src="' + imgU(m.img) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '<span class="ac-av"></span>') +
      '<span class="ac-name">' + esc(name) + '</span>' +
      (act ? '<span class="ac-act">' + act + '</span>' : '') +
      '<span class="ac-time">' + ts(m.create_at) + '</span>' +
    '</div>' +
    (head ? '<div class="ac-headline">' + esc(head) + '</div>' : '') +
    (m.obj_content ? '<div class="ac-quote">' + emojiText(esc(String(m.obj_content).slice(0, 120))) + '</div>' : '') +
    (m.text ? '<div class="ac-text">' + emojiText(esc(m.text)) + '</div>' : '') +
    (m.link_title ? '<div class="ac-link">' + esc(m.link_title) + '</div>' : '') +
  '</div>';
}
async function openAct(kind, fromEl){
  const panel = $('#actPanel'), inner = $('#actPanelInner');
  /* 从图标正下方延展出来：右边缘对齐图标右缘，向下展开 */
  if (fromEl && fromEl.getBoundingClientRect) {
    const r = fromEl.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const w = Math.min(420, vw - 32);
    /* 面板水平居中对齐图标正下方（原来是右边缘对齐，偏右） */
    let left = (r.left + r.width / 2) - w / 2;
    left = Math.max(12, Math.min(left, vw - w - 12));
    const top = Math.round(r.bottom + 8);
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = top + 'px';
    panel.style.width = Math.round(w) + 'px';
    panel.style.height = Math.min(560, Math.max(280, vh - top - 24)) + 'px';
    panel.style.transformOrigin = 'top center';
  }
  panel.classList.add('show');
  $('#actBackdrop').classList.add('show');
  inner.scrollTop = 0;
  inner.innerHTML =
    '<div class="act-head"><h2>' + (ACT_TITLE[kind] || '') + '</h2>' +
    '<span class="cnt" id="actCnt"></span>' +
    '<button class="act-x" onclick="closeAct()">×</button></div>' +
    '<div id="actBody" class="ac-list"><div class="spinner"></div></div>';
  const body = $('#actBody');
  const cnt = $('#actCnt');
  if (!me.logged && (kind === 'msg' || kind === 'fav' || kind === 'feed')){
    body.innerHTML = loginWallHTML(kind);
    bindLoginWall(body);
    return;
  }
  const bindCards = (root) => {
    root.querySelectorAll('.ac[data-link]').forEach(el => {
      el.onclick = (e) => {
        if (e.target.closest('[data-user]')) return;
        const id = el.dataset.link;
        if (!id || id === '0') return;
        closeAct(); openPost(id);
      };
    });
    /* 分区标签：点它进该分区（不能冒泡到卡片，否则会打开帖子） */
    root.querySelectorAll('.ac-tag[data-topic]').forEach(el => {
      const cid = el.dataset.topic;
      if (!cid) return;
      el.style.cursor = 'pointer';
      el.onclick = (e) => {
        e.stopPropagation();
        closeAct();
        openCommunity(cid, el.dataset.tname || '');
      };
    });
    /* 官方消息里 openWindow 类的是 H5，交给系统浏览器 */
    root.querySelectorAll('.ac[data-web]').forEach(el => {
      el.onclick = (e) => {
        if (e.target.closest('[data-user]')) return;
        const u = el.dataset.web;
        if (!u) return;
        try{ if (window.__openExternal) window.__openExternal(u); else window.open(u, '_blank'); }catch(err){ toast('打不开这个链接'); }
      };
    });
  };
  try{
    if (kind === 'friends' || kind === 'talks'){
      /* 好友 / 会话：和消息一样的下拉面板。好友面板里带「好友 / 硬件排行」两个视图 */
      if (kind === 'friends'){
        /* 好友面板：4 个子类。数据源与导航页一致 ——
             好友     /api/friendlist（/chatroom/v2/friend/list，能通）
             互关/关注 /api/userfollow（互关过滤 is_follow===3）
             粉丝     /api/userfans
           is_follow: 1=我关注了对方 2=对方关注我 3=互相关注 */
        body.innerHTML =
          '<div class="fri-sum" id="friSum"></div>' +
          '<div class="fri-tabs" id="friView">' +
            '<button data-v="friend" class="on">好友</button>' +
            '<button data-v="mutual">互关</button>' +
            '<button data-v="follow">关注</button>' +
            '<button data-v="fans">粉丝</button>' +
          '</div><div id="friBody"><div class="spinner"></div></div>';
        const fb = $('#friBody');
        /* 顶部汇总：好友总数 / 在线数（/chatroom/account/get_user_some_info） */
        (async () => {
          try {
            const cs = await get('/api/chatstate', 10000);
            const box2 = body.querySelector('#friSum');
            if (!box2) return;
            if (!cs || (!cs.friend && !cs.online)) { box2.remove(); return; }
            box2.innerHTML = '<span>好友 <b>' + cs.friend + '</b> 人</span>' +
              '<span class="on">在线 <b>' + cs.online + '</b> 人</span>';
          } catch (e) {}
        })();

        const loadFri = async (v) => {
          fb.innerHTML = '<div class="spinner"></div>';
          try{
            const st = await get('/api/status', 8000);
            const myUid = (st && st.heybox_id) || me.uid || '';
            let users = [];
            if (v === 'friend'){
              const fl = await get('/api/friendlist', 12000);
              users = arr(fl.friends).map(x => x.user || x);
            } else if (v === 'mutual' || v === 'follow'){
              const d = await get('/api/userfollow?userid=' + encodeURIComponent(String(myUid)), 15000);
              let us = arr(d.users).map(x => x.user || x);
              if (v === 'mutual') us = us.filter(u => Number(u.is_follow) === 3);
              users = us;
            } else if (v === 'fans'){
              const d = await get('/api/userfans?userid=' + encodeURIComponent(String(myUid)), 15000);
              users = arr(d.users).map(x => x.user || x);
            }
            users = users.filter(u => u && (u.userid || u.user_id));
            if (cnt) cnt.textContent = users.length ? users.length + ' 人' : '';
            if (!users.length){
              const tips = { friend: '还没有好友', mutual: '还没有互相关注的人',
                             follow: '还没有关注任何人', fans: '还没有粉丝' };
              fb.innerHTML = '<div class="act-empty">' + esc(tips[v] || '暂无数据') + '</div>';
              return;
            }
            const REL = { 1: '已关注', 2: '粉丝', 3: '互相关注' };
            fb.innerHTML = '<div class="fr-list">' + users.map(u => {
              const id = u.userid || u.user_id || '';
              const av = u.avatar || u.avartar || '';
              const nm = u.username || u.name || '';
              const lv = (u.level_info && u.level_info.level) || u.level || 0;
              /* 等级牌用真图（levelBadge 按段位返回不同底纹），
                 徽章沿用卡片那套：medals 里 achieved=1 的才算拿到，
                 优先「个人认证」medal_id=31，没有就取第一个。 */
              const lvHtml = lv ? (levelBadge(lv) || '<span class="fr-lv">Lv.' + lv + '</span>') : '';
              const got = arr(u.medals).filter(m => m && Number(m.achieved) === 1 && m.img_url);
              const bd = got.find(m => Number(m.medal_id) === 31) || got[0];
              const bHtml = bd
                ? '<img class="fr-cert" src="' + imgU(bd.img_url) + '" loading="lazy" alt="" title="' +
                  esc(String(bd.name || '认证')) + '" onerror="imgFallback(this)">'
                : '';
              /* 顺序和别处一致：认证在前，等级在后 */
              const tags = (bHtml || lvHtml) ? '<span class="fr-tags">' + bHtml + lvHtml + '</span>' : '';
              const rel = v === 'friend' ? '好友' : (REL[Number(u.is_follow)] || '');
              /* is_follow: 1=我关注了对方 2=对方关注我 3=互相关注
                 按钮文案按关系分四档：
                   3 互关      → 私信
                   2 只是粉丝  → 回关
                   1 已关注    → 已关注（再点取消）
                   0 陌生人    → 关注 */
              const fs = Number(u.is_follow) || 0;
              const FLABEL = { 0: '关注', 1: '已关注', 2: '回关', 3: '私信' };
              const btn = '<button class="fr-follow fr-fs' + fs + '"' +
                ' data-fuid="' + esc(String(id)) + '"' +
                ' data-fs="' + fs + '">' + FLABEL[fs] + '</button>';
              return '<div class="fr-row" data-uid="' + esc(String(id)) + '">' +
                (av ? '<img class="fr-av" src="' + imgU(av) + '" loading="lazy" alt="" onerror="imgFallback(this)">'
                    : '<div class="fr-av ph"></div>') +
                '<div class="fr-main">' +
                  '<div class="fr-name">' + esc(nm) + tags + '</div>' +
                  '<div class="fr-meta">' + (rel ? esc(rel) : '') + '</div>' +
                '</div>' + btn +
              '</div>';
            }).join('') + '</div>';
            fb.querySelectorAll('.fr-row[data-uid]').forEach(x => {
              const uid = x.dataset.uid;
              if (uid) x.onclick = () => { closeAct(); openUser(uid); };
            });
            /* 关注 / 取关：就地切按钮文案和关系标签，不重拉列表 */
            fb.querySelectorAll('.fr-follow[data-fuid]').forEach(b => {
              b.onclick = async (e) => {
                e.stopPropagation();
                if (b.dataset.busy === '1') return;
                const uid2 = b.dataset.fuid;
                if (!uid2) return;
                b.dataset.busy = '1'; b.disabled = true;
                const fs = Number(b.dataset.fs) || 0;
                const oldTxt = b.textContent;
                const meta = b.parentElement.querySelector('.fr-meta');
                /* 互关 → 私信：接口未开放，如实说明 */
                if (fs === 3){
                  if (typeof toast === 'function')
                    toast('私信需要 PC 端授权，网页接口没有开放发送消息的能力');
                  delete b.dataset.busy; b.disabled = false;
                  return;
                }
                const willFollow = (fs === 0 || fs === 2);
                b.textContent = willFollow ? (fs === 2 ? '回关中…' : '关注中…') : '取消中…';
                try{
                  const r = willFollow
                    ? await get('/api/follow?userid=' + encodeURIComponent(uid2))
                    : await get('/api/unfollow?userid=' + encodeURIComponent(uid2));
                  if (r && r.ok){
                    /* 0→1 关注；2→3 回关后变互关；1→0 取消 */
                    const nfs = willFollow ? (fs === 2 ? 3 : 1) : 0;
                    b.dataset.fs = String(nfs);
                    b.className = 'fr-follow fr-fs' + nfs;
                    b.textContent = ({ 0: '关注', 1: '已关注', 2: '回关', 3: '私信' })[nfs];
                    if (meta){
                      meta.textContent = nfs === 3 ? '互相关注'
                                       : nfs === 1 ? '已关注'
                                       : nfs === 2 ? '粉丝' : '';
                    }
                    if (typeof toast === 'function')
                      toast(nfs === 3 ? '已回关，现在可以私信了' : (nfs === 1 ? '已关注' : '已取消关注'));
                  } else {
                    b.textContent = oldTxt;
                    if (typeof toast === 'function') toast((r && r.msg) || '操作失败');
                  }
                }catch(err){
                  b.textContent = oldTxt;
                  if (typeof toast === 'function') toast('操作失败');
                }
                delete b.dataset.busy; b.disabled = false;
              };
            });
          }catch(e){
            fb.innerHTML = '<div class="notice">加载失败：' + esc(e.message) + '</div>';
          }
        };
        body.querySelectorAll('#friView button').forEach(b => {
          b.onclick = () => {
            body.querySelectorAll('#friView button').forEach(x => x.classList.toggle('on', x === b));
            loadFri(b.dataset.v);
          };
        });
        await loadFri('friend');
      } else {
        const d = await get('/api/pc?k=talks');
        if (d.need_pc_login){
          body.innerHTML = '<div class="act-empty">会话列表需要 PC 端授权，' +
            '到账号菜单点「再扫一次」即可。</div>';
          if (cnt) cnt.textContent = '';
          return;
        }
        const r = talkListHTML(d);
        if (cnt) cnt.textContent = r.count ? r.count + ' 个' : '';
        body.innerHTML = r.html;
      }

    } else if (kind === 'msg'){      /* 分类：系统通知 / 用户互动（关注、游戏提醒…） */
      body.innerHTML =
        '<div class="msg-tabs">' +
          '<button class="on" data-mt="social:0">互动</button>' +
          '<button data-mt="official">官方</button>' +
          '<button data-mt="system">通知</button>' +
            '</div><div id="msgSubTabs"></div><div id="msgPcBar"></div>' +
        '<div id="msgList"><div class="spinner"></div></div>';

      /* 互动下面的 4 个子类。
         接口实测：list_type 只认 0（评论）/1（赞和收藏）/2，
         传 3 直接返回「无效的message_type」；
         「关注」要走 message_type=4（返回「关注了你」）。
         「@我的」官方没给可用参数，取值会被拒，界面上如实说明。 */
      const SUBS = [
        { key: 'social:0',  label: '评论',     q: '&ltype=0' },
        { key: 'social:aw', label: '赞和收藏', q: '&ltype=1' },
        { key: 'social:fw', label: '关注',     q: '&mtype=4' },
        { key: 'social:at', label: '@我的',    q: '&ltype=3' },
      ];
      /* 好友下的 4 个子类。数据源：
           好友     /api/friendlist（聊天室好友体系）
           互关/关注 /api/userfollow 里 is_follow===3 / 全部
           粉丝     /api/userfans */
      const SUBS_FRIEND = [
        { key: 'friend:all',    label: '好友' },
        { key: 'friend:mutual', label: '互关' },
        { key: 'friend:follow', label: '关注' },
        { key: 'friend:fans',   label: '粉丝' },
      ];
      let subGroup = 'social';
      const subBox = $('#msgSubTabs');
      const renderSubs = (group) => {
        subGroup = group || subGroup;
        const list = subGroup === 'friend' ? SUBS_FRIEND : SUBS;
        /* 每个子类右上角带自己的未读数（来自 /api/unreadnum） */
        const UN = {
          'social:0': 'comment',   'social:aw': 'award',
          'social:fw': 'follow',   'social:at': 'at',
        };
        const un = window.__unread || {};
        subBox.innerHTML = list.map((x, i) => {
          const cntU = Number(un[UN[x.key]] || 0);
          const badgeU = cntU ? '<i class="sub-badge">' + (cntU > 99 ? '99+' : cntU) + '</i>' : '';
          return '<button class="sub' + (i === 0 ? ' on' : '') + '" data-sub="' + x.key + '">' +
                 esc(x.label) + badgeU + '</button>';
        }).join('');
        subBox.querySelectorAll('button').forEach(b => {
          b.onclick = () => {
            subBox.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
            loadMsg(b.dataset.sub);
          };
        });
      };
      const showSubs = (on) => { subBox.style.display = on ? '' : 'none'; };
      /* PC 端未读汇总（只有 PC 登录后才拿得到） */
      (async () => {
        try {
          const u = await get('/api/pc?k=unread');
          const box0 = $('#msgPcBar');
          if (!u.ok || !u.result || !box0) return;
          const NAMES = { comment: '评论', award: '点赞', notify: '通知', friend: '好友',
                          follow: '关注', at: '@我', developer: '开发者',
                          heybox_notify: '官方', heychat: '聊天', team_asst: '组队',
                          game_discount: '折扣', mall_dvp_sum: '商城' };
          const parts = [];
          Object.keys(NAMES).forEach(k => { if (u.result[k]) parts.push(NAMES[k] + ' ' + u.result[k]); });
          if (parts.length) box0.innerHTML = '<div class="msg-pcbar">PC 端未读 · ' + parts.join(' · ') + '</div>';
        } catch (e) {}
      })();
      const listBox = $('#msgList');
      const loadMsg = async (mt) => {
        /* 子类 tab 只在「互动」「好友」下显示，且要放在所有分支之前。 */
        const mts = String(mt);
        const isSocial = mts.indexOf('social:') === 0;
        const isFriend = mts === 'friend' || mts.indexOf('friend:') === 0;
        showSubs(isSocial || isFriend);
        if (isFriend && subGroup !== 'friend') renderSubs('friend');
        if (isSocial && subGroup !== 'social') renderSubs('social');
        listBox.innerHTML = '<div class="spinner"></div>';
        try {


          let list;
          if (mt === 'system') {
            list = arr((await get('/api/messages')).list);
          } else if (mt === 'official') {
            /* 这个接口（official_msg_v2）本质就是「官方推送」：
               实测 sub_entry=act_msg_v1 与 sys_msg_v1 有 18/20 条完全相同，
               两个池子根本分不开活动与系统通知 —— 所以只保留一个「官方」tab，
               真正的系统通知在另一个接口（/bbs/app/message/list → 通知 tab）。 */
            const d = await get('/api/officialmsg?limit=30');
            list = arr(d.messages).map(m => ({
              img: m.sender_avatar || m.img || m.icon || '',
              title: m.title || m.entry_info && m.entry_info.name || '官方消息',
              sender: m.sender || '',
              text: m.text || m.content || m.summary || '',
              create_at: m.create_at || m.timestamp || 0,
              /* 后端已解析 protocol：帖子走 linkid，H5 走 weburl */
              linkid: m.linkid || '',
              weburl: m.weburl || '',
              obj_id: m.link_id || (m.obj && m.obj.linkid) || 0,
              mtype: 0,
            }));
          } else {
            const sub = String(mt).split(':')[1] || '0';
            const q = sub === 'aw' ? '&ltype=1'
                    : sub === 'fw' ? '&mtype=4'
                    : sub === 'at' ? '&ltype=3'
                    : '&ltype=0';
            const d = await get('/api/messages?kind=social' + q);
            if (sub === 'at' && d && d.status && d.status !== 'ok'){
              if (cnt) cnt.textContent = '';
              listBox.innerHTML = '<div class="act-empty">「@我的」这一类官方接口未开放（返回 ' +
                esc(String(d.status)) + '），需要 PC 端授权后才能取。</div>';
              return;
            }
            list = arr(d && d.list);
          }
          if (cnt) cnt.textContent = list.length ? list.length + ' 条' : '';
          listBox.innerHTML = list.length ? list.map(acMsg).join('') : '<div class="act-empty">这一类还没有消息</div>';
          bindCards(listBox);
        } catch (e) {
          listBox.innerHTML = '<div class="notice">加载失败：' + esc(e.message) + '</div>';
        }
      };
      body.querySelectorAll('.msg-tabs button').forEach(b => {
        b.onclick = () => {
          body.querySelectorAll('.msg-tabs button').forEach(x => x.classList.toggle('on', x === b));
          loadMsg(b.dataset.mt);
        };
      });
      renderSubs();
      await loadMsg('social:0');

    } else if (kind === 'feed'){
      /* 动态 = 订阅动态（我关注的人 / 订阅分区的新内容）。
         接口给 lastval 游标，能一直往下翻，所以做成「加载更多」。 */
      let lastval = '', total = 0;
      const clearMore = () => { const b = body.querySelector('.ac-more'); if (b) b.remove(); };
      const addMore = () => {
        clearMore();
        const b = el('button', 'btn-ghost ac-more');
        b.textContent = '加载更多';
        b.onclick = async () => {
          b.disabled = true; b.textContent = '加载中…';
          await loadFeed();
        };
        body.appendChild(b);
      };
      const loadFeed = async () => {
        try {
          const d = await get('/api/subscribed?limit=20' +
            (lastval ? '&lastval=' + encodeURIComponent(lastval) : ''));
          const list = arr(d.links);
          lastval = d.lastval || '';
          if (!total && !list.length) {
            /* 订阅为空时退回「我发布的」 */
            try {
              const mp = arr((await get('/api/myposts')).links);
              if (cnt) cnt.textContent = mp.length ? mp.length + ' 条' : '';
              body.innerHTML = mp.length ? mp.map(acCard).join('') : '<div class="act-empty">还没有动态</div>';
              bindCards(body);
              try { watchFavour(); } catch(e){}
              return;
            } catch (e) {}
            if (cnt) cnt.textContent = '';
            body.innerHTML = '<div class="act-empty">还没有动态</div>';
            return;
          }
          if (!total) body.innerHTML = '';
          clearMore();
          body.insertAdjacentHTML('beforeend', list.map(acCard).join(''));
          total += list.length;
          if (cnt) cnt.textContent = total + ' 条';
          bindCards(body);
          try { watchFavour(); } catch(e){}
          if (lastval && list.length >= 20) addMore();
        } catch (e) {
          clearMore();
          body.insertAdjacentHTML('beforeend',
            '<div class="notice">加载失败：' + esc(e.message) + '</div>');
        }
      };
      body.innerHTML = '<div class="spinner"></div>';
      await loadFeed();

    } else if (kind === 'fav'){
      /* 先用 web 版 favours（平铺、更全），拿不到再退回 app 的收藏夹分组 */
      let links = [];
      /* 这个接口本身就是按收藏时间倒序返回的；
         带 refresh=1 绕过服务端 45 秒缓存，刚收藏的能立刻排到最上面 */
      /* 不强制 refresh —— 每次打开都绕过缓存会让收藏页等上游 1.5s+；
         服务端缓存 2 分钟，需要最新时点「收藏」按钮二次打开或刷新 */
      try { links = arr((await get('/api/favours')).links); } catch (e) { links = []; }
      if (links.length){
        /* 排序：本地记录过收藏时间的按它倒序排最前；
           没有记录（历史收藏）保持接口原序，接在后面 */
        const local = favTimeMap();
        links = links.slice().sort((a, b) => {
          const ta = local[String(a.linkid)] || 0;
          const tb = local[String(b.linkid)] || 0;
          if (ta && tb) return tb - ta;
          if (ta) return -1;
          if (tb) return 1;
          return 0;
        });
        if (cnt) cnt.textContent = links.length + ' 条';
        body.innerHTML = links.map(acCard).join('');
        bindCards(body);
        try { watchFavour(); } catch(e){}
        return;
      }
      const d = await get('/api/favfolders');
      const folders = arr((d.result || {}).folders);
      const total = folders.reduce((n, f) => n + (f.count || arr(f.links).length), 0);
      if (cnt) cnt.textContent = total ? total + ' 条' : '';
      body.innerHTML = folders.length ? folders.map(f =>
        (f.name ? '<div class="ac-sec">' + esc(f.name) + ' <span>' + (f.count || arr(f.links).length) + '</span></div>' : '') +
        (arr(f.links).length ? arr(f.links).map(acCard).join('')
                             : '<div class="act-empty">这个收藏夹是空的</div>')
      ).join('') : '<div class="act-empty">收藏夹是空的</div>';
      bindCards(body);
      try { watchFavour(); } catch(e){}

    } else {
      /* 优先用云端浏览历史（iOS 抓包发现的 /bbs/app/profile/history/visit），
         拿不到再退回本地 localStorage */
    let list = [];
    try {
      const d = await get('/api/visit?limit=40');
      list = arr(d.links).filter(x => x && x.linkid);
    } catch (e) { list = []; }
    /* 本地记录必须并进来：客户端刚看的帖子云端可能还没同步，
       原来只有「云端完全为空」才用本地，导致永远看不到新记录 */
    let local = [];
    try { local = JSON.parse(localStorage.getItem('xhh.hist') || '[]'); } catch (e) { local = []; }
    const seen = new Set(list.map(x => String(x.linkid)));
    const extra = arr(local)
      .filter(h => h && h.id && !seen.has(String(h.id)))
      .map(h => ({
        linkid: h.id, title: h.title, description: h.description, user: h.user,
        thumb: h.thumb, up: h.up, comment_num: h.comment_num,
        topics: h.topics, create_at: h.create_at || Math.floor((h.ts || 0) / 1000),
      }));
    list = [...extra, ...list];   /* 本地在前：它们是最新浏览的 */
      if (cnt) cnt.textContent = list.length ? list.length + ' 条' : '';
      body.innerHTML = (list.length
        ? '<div class="hist-bar"><span>本地保存最近 ' + list.length + ' 条浏览记录</span>' +
          '<button id="histWipe" title="只删本机记录，不影响账号云端历史">清空本地</button></div>' +
          list.map(acCard).join('')
        : '<div class="act-empty">还没有浏览记录</div>');
      const wipe = body.querySelector('#histWipe');
      if (wipe) wipe.onclick = () => {
        try{ localStorage.removeItem('xhh.hist'); }catch(e){}
        try{ history = []; }catch(e){}
        body.innerHTML = '<div class="act-empty">已清空本地浏览记录</div>';
        if (cnt) cnt.textContent = '';
      };
      bindCards(body);
      try { watchFavour(); } catch(e){}
    }
  }catch(e){
    body.innerHTML = '<div class="notice">加载失败：' + esc(e.message) + '</div>';
  }
}

/* ── 更多数据：把探明的扩展接口都挂出来 ───────────── */
let mrLoaded = {};
const MORE_KEYS = [
  ['tasks', '每日任务'], ['subscribed', '订阅动态'], ['rolllist', '扭蛋房间'],
  ['rollrooms', '扭蛋活动'], ['prices', '全球价格'], ['newspick', '资讯详情'],
  ['followalert', '关注提醒'], ['notifyalert', '通知提醒'],
  ['authinfo', '认证信息'], ['versioninfo', '版本信息'], ['adsinfo', '广告信息'],
  ['voicecheck', '语音版本'], ['voicecontent', '语音更新'], ['qastate', '任务状态'],
];
/* 各接口的专用渲染：能做成卡片的就不摆 JSON */
const MR_RENDER = {
  /* 每日任务：按分组列出任务，标题 + 每条任务 */
  tasks(r){
    const groups = arr(r && r.task_list);
    const u = (r && r.user) || {};
    let h = '<div class="mr-user">';
    if (u.avatar) h += '<img src="' + imgU(u.avatar) + '" alt="">';
    h += '<b>' + esc(u.username || '') + '</b>';
    if (u.battery !== undefined) h += '<span class="mr-bat">🔋 ' + esc(String(u.battery)) + '</span>';
    h += '</div>';
    if (!groups.length) return h + '<div class="mr-none">没有任务数据</div>';
    groups.forEach(g => {
      const list = arr(g.tasks);
      h += '<div class="mr-group"><div class="mr-gtitle">' + esc(g.title || '任务') + '</div>';
      if (!list.length) h += '<div class="mr-none">暂时没有任务</div>';
      list.forEach(t => h +=
        '<div class="mr-task">' +
          '<span class="mr-tname">' + esc(t.title || t.name || t.desc || '') + '</span>' +
          '<span class="mr-tstat">' + esc(t.status_desc || t.progress_desc || (t.is_finished ? '已完成' : (t.button_text || ''))) + '</span>' +
        '</div>');
      h += '</div>';
    });
    return h;
  },
  /* 订阅动态：就是帖子流，直接复用卡片 */
  subscribed(r){
    const list = arr(r && r.moments);
    if (!list.length) return '<div class="mr-none">还没有订阅动态</div>';
    return '<div class="mr-posts">' + list.map(acCard).join('') + '</div>';
  },
  /* 扭蛋奖品列表 */
  rolllist(r){
    const list = arr(r);
    if (!list.length) return '<div class="mr-none">没有进行中的扭蛋</div>';
    return '<div class="mr-rolls">' + list.map(x =>
      '<div class="mr-roll">' +
        (x.award_img ? '<img src="' + imgU(x.award_img) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '<span class="mr-roll-ph"></span>') +
        '<div class="mr-roll-info">' +
          '<div class="mr-roll-t">' + esc(x.award_name || x.share_title || '') + '</div>' +
          '<div class="mr-roll-m">👥 ' + (x.joined_total || 0) + ' 人参与' +
            (x.award_end_time ? ' · ' + esc(x.award_end_time) : '') + '</div>' +
          (x.creator ? '<div class="mr-roll-c">by ' + esc(x.creator) + '</div>' : '') +
        '</div>' +
      '</div>').join('') + '</div>';
  },
  /* 扭蛋房间 */
  rollrooms(r){
    const rooms = arr(r && r.rooms);
    if (!rooms.length) return '<div class="mr-none">没有开放的房间</div>';
    return '<div class="mr-rooms">' + rooms.map(x => {
      const ui = x.user_info || {};
      return '<div class="mr-room">' +
        (ui.avatar ? '<img class="mr-room-av" src="' + imgU(ui.avatar) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '<span class="mr-room-av"></span>') +
        '<div class="mr-room-info">' +
          '<div class="mr-room-t">' + esc(x.room_title || (ui.username ? ui.username + ' 的房间' : '扭蛋房间')) + '</div>' +
          '<div class="mr-room-m">' + (x.people || 0) + ' 人 · ' + (x.game_count || 0) + ' 款游戏' +
            (x.price ? ' · ¥' + x.price : ' · 免费') + '</div>' +
          (x.roll_time_desc ? '<div class="mr-room-time">开奖 ' + esc(x.roll_time_desc) + '</div>' : '') +
        '</div>' +
        '<span class="mr-only-app" title="扭蛋房间没有 web 详情接口，只能在小黑盒 App 内打开">App</span>' +
      '</div>';
    }).join('') + '</div>';
  },
  /* 认证信息：手机号等做打码 */
  authinfo(r){
    const list = arr(r);
    if (!list.length) return '<div class="mr-none">没有认证信息</div>';
    return list.map(x => {
      const src = String(x.src_id || '');
      const masked = src.length > 6 ? src.slice(0, 3) + '****' + src.slice(-3) : src;
      return '<div class="mr-kv"><span>绑定方式</span><b>' +
        (x.src_id_type === 1 ? '手机号' : x.src_id_type === 2 ? '邮箱' : '其它') + '</b></div>' +
        '<div class="mr-kv"><span>账号</span><b>' + esc(masked) + '</b></div>' +
        '<div class="mr-kv"><span>已设密码</span><b>' + (x.has_password ? '是' : '否') + '</b></div>';
    }).join('');
  },
  /* 版本 / 语音 / 广告这类纯信息，排成 key-value */
  flat(r){
    if (!r || typeof r !== 'object') return '<div class="mr-none">无数据</div>';
    if (Array.isArray(r)) return mrPretty(r);
    const keys = Object.keys(r);
    if (!keys.length) return '<div class="mr-none">这个接口暂时没有返回数据</div>';
    return keys.map(k => {
      let v = r[k];
      if (typeof v === 'object') v = JSON.stringify(v);
      return '<div class="mr-kv"><span>' + esc(k) + '</span><b>' + esc(String(v).slice(0, 200)) + '</b></div>';
    }).join('');
  },
};
function openMore(){
  const mm = $('#moreModal');
  if (!mm) return;              /* 面板未渲染时直接跳过，别抛 TypeError */
  mm.classList.add('show');
  const tabs = $('#mrTabs');
  if (!tabs) return;
  if (!tabs.dataset.built) {
    tabs.innerHTML = MORE_KEYS.map(([k, n]) =>
      '<button data-k="' + k + '">' + n + '</button>').join('');
    tabs.dataset.built = '1';
    tabs.querySelectorAll('button').forEach(b => {
      b.onclick = () => { tabs.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); mrShow(b.dataset.k); };
    });
  }
  const first = tabs.querySelector('button');
  if (first) { tabs.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === first)); mrShow(first.dataset.k); }
}
function closeMore(){ const m = $('#moreModal'); if (m) m.classList.remove('show'); }
function mrPretty(v, depth){
  depth = depth || 0;
  if (v === null || v === undefined) return '<span class="mr-nil">null</span>';
  if (typeof v === 'string') return '<span class="mr-str">' + esc(v.length > 300 ? v.slice(0, 300) + '…' : v) + '</span>';
  if (typeof v === 'number' || typeof v === 'boolean') return '<span class="mr-num">' + v + '</span>';
  if (Array.isArray(v)) {
    if (!v.length) return '<span class="mr-nil">[]</span>';
    return '<div class="mr-arr">' + v.slice(0, 20).map(x => '<div class="mr-item">' + mrPretty(x, depth + 1) + '</div>').join('') +
      (v.length > 20 ? '<div class="mr-nil">…共 ' + v.length + ' 项</div>' : '') + '</div>';
  }
  if (depth > 3) return '<span class="mr-nil">{…}</span>';
  return '<div class="mr-obj">' + Object.entries(v).slice(0, 40).map(([k, x]) =>
    '<div class="mr-row"><span class="mr-key">' + esc(k) + '</span>' + mrPretty(x, depth + 1) + '</div>').join('') + '</div>';
}
async function mrShow(k){
  const body = $('#mrBody');
  if (mrLoaded[k]) { body.innerHTML = mrLoaded[k]; return; }
  body.innerHTML = '<div class="spinner"></div>';
  try{
    const d = await get('/api/x?k=' + k);
    let html;
    const fn = MR_RENDER[k];
    if (d.ok) {
      html = fn ? fn(d.result) : MR_RENDER.flat(d.result);
      if (fn && !html) html = MR_RENDER.flat(d.result);
    } else {
      html = '<div class="notice">' + esc(d.msg || '接口返回失败') + '</div>';
    }
    /* 订阅动态、扭蛋房间都能点进原帖 */
    if (k === 'subscribed') {
      body.innerHTML = html;
      body.querySelectorAll('[data-link]').forEach(el => {
        const id = el.dataset.link;
        if (!id || id === '0') return;
        el.style.cursor = 'pointer';
        el.onclick = () => { closeMore(); openPost(id); };
      });
    } else {
      body.innerHTML = html;
    }
    mrLoaded[k] = body.innerHTML;
    /* 展开原始 JSON 的入口 */
    const det = document.createElement('details');
    det.className = 'mr-raw';
    det.innerHTML = '<summary>原始 JSON</summary>' + mrPretty(d.result);
    body.appendChild(det);
  }catch(e){ body.innerHTML = '<div class="notice">加载失败</div>'; }
}
if ($('#mrClose')){
  $('#mrClose').onclick = closeMore;
  $('#moreModal').onclick = e => { if (e.target.id === 'moreModal') closeMore(); };
}

/* 我的游戏库：发帖时直接点选，省得每次搜 */
let CZ_MYGAMES = null;
async function czLoadMyGames(){
  const box = $('#czMine');
  if (!box) return;
  if (CZ_MYGAMES === null) {
    box.innerHTML = '<span class="cz-mine-hint">加载游戏库…</span>';
    try{
      /* 优先 PC 游戏库（需 PC 登录，含游玩时长），否则回退网页 owned_game */
      const d = await get('/api/mygames');
      CZ_MYGAMES = arr(d.games);
    }catch(e){ CZ_MYGAMES = []; }
  }
  if (!CZ_MYGAMES.length){ box.innerHTML = ''; return; }
  box.innerHTML = '<span class="cz-mine-label">我的游戏</span>' +
    CZ_MYGAMES.map(g => {
      const name = g.name || '';
      const id = g.id || '';
      const pic = g.pic || '';
      return '<button class="cz-mgame" data-id="' + esc(String(id)) + '" data-name="' + esc(name) + '" title="' + esc(name) + '">' +
        (pic ? '<img src="' + imgU(pic) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
        '<span>' + esc(name) + '</span></button>';
    }).join('');
  box.querySelectorAll('.cz-mgame').forEach(b => b.onclick = () => {
    czAppid = b.dataset.id;
    $('#czChosen').innerHTML = '已选：<b>' + esc(b.dataset.name) + '</b>';
    $('#czGame').value = b.dataset.name;
    $('#czDrop').classList.remove('show');
  });
}

/* ── 发帖：游戏短评 ───────────────────────────────── */
let czAppid = '', czScore = 0, czTimer = null;
function openCompose(){
  $('#composeModal').classList.add('show');
  czLoadMyGames();
  const inp = $('#czGame');
  if (inp) setTimeout(() => inp.focus(), 80);
}
function closeCompose(){ $('#composeModal').classList.remove('show'); $('#czDrop').classList.remove('show'); }
function czReset(){
  czAppid = ''; czScore = 0;
  if ($('#czGame')) $('#czGame').value = '';
  if ($('#czText')) $('#czText').value = '';
  if ($('#czChosen')) $('#czChosen').innerHTML = '';
  if ($('#czHint')) $('#czHint').textContent = '';
  document.querySelectorAll('#czStars i').forEach(x => x.classList.remove('on'));
  if ($('#czScoreTxt')) $('#czScoreTxt').textContent = '未评分';
}
async function czSearch(q){
  const drop = $('#czDrop');
  if (!drop) return;
  if (!q.trim()) { drop.classList.remove('show'); return; }
  try{
    const d = await get('/api/gamesearch?q=' + encodeURIComponent(q) + '&limit=8');
    const games = arr(d.games);
    drop.innerHTML = games.length ? games.map(g => {
      /* 通用搜索返回的是 {info:{name, steam_appid, image}} 这种嵌套结构 */
      const info = g.info || g;
      const name = info.name || info.game_name || info.title || '';
      const id = info.steam_appid || info.appid || info.game_id || '';
      const pic = info.image || info.pic || info.icon || '';
      return '<div class="cz-item" data-id="' + esc(String(id)) + '" data-name="' + esc(name) + '">' +
        (pic ? '<img src="' + imgU(pic) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '<span class="cz-ico"></span>') +
        '<span>' + esc(name) + '</span></div>';
    }).join('') : '<div class="cz-none">没搜到，换个关键词</div>';
    drop.classList.add('show');
    drop.querySelectorAll('.cz-item').forEach(el => el.onclick = () => {
      czAppid = el.dataset.id;
      $('#czChosen').innerHTML = '已选：<b>' + esc(el.dataset.name) + '</b>';
      $('#czGame').value = el.dataset.name;
      drop.classList.remove('show');
    });
  }catch(e){ drop.innerHTML = '<div class="cz-none">搜索失败</div>'; drop.classList.add('show'); }
}
if ($('#czGame')){
  $('#czGame').addEventListener('input', e => {
    czAppid = '';
    $('#czChosen').innerHTML = '';
    clearTimeout(czTimer);
    const q = e.target.value;
    czTimer = setTimeout(() => czSearch(q), 320);
  });
  $('#czStars').addEventListener('click', e => {
    const i = e.target.closest('i');
    if (!i) return;
    czScore = Number(i.dataset.v);
    document.querySelectorAll('#czStars i').forEach(x => x.classList.toggle('on', Number(x.dataset.v) <= czScore));
    $('#czScoreTxt').textContent = czScore + ' 星';
  });
  $('#czClose').onclick = closeCompose;
  $('#composeModal').onclick = e => { if (e.target.id === 'composeModal') closeCompose(); };
  $('#czSend').onclick = async () => {
    const text = ($('#czText').value || '').trim();
    const hint = $('#czHint');
    if (!czAppid) { hint.textContent = '先选一个游戏'; return; }
    if (!text) { hint.textContent = '写点正文吧'; return; }
    const btn = $('#czSend');
    btn.disabled = true; btn.textContent = '发布中…'; hint.textContent = '';
    try{
      const r = await get('/api/newpost?appid=' + encodeURIComponent(czAppid) +
                          '&score=' + czScore +
                          '&text=' + encodeURIComponent(text));
      if (r.ok) {
        toast('已发布');
        closeCompose(); czReset();
        switchTab(state.tab);
      } else { hint.textContent = r.msg || '发布失败'; }
    }catch(e){ hint.textContent = '发布失败'; }
    btn.disabled = false; btn.textContent = '发布';
  };
}

/* ── 搜索 ─────────────────────────────────────────── */
let sTimer=null, sQ='', sOff=0, sType='link';
let sSort='default', sTime='', sGType='';      /* 搜索结果的排序 / 时间筛选 */
/* 搜索输入框就在顶栏那颗胶囊里（#topSearch），面板只负责挂内容、从它下方延伸出去。
   这样点开前后是同一个输入框，形状/尺寸天然一致。 */
function placeSearchBox(){
  const trigger = $('#searchTrigger');
  const box = document.querySelector('#searchModal .search-box');
  if (!trigger || !box) return;
  const r = trigger.getBoundingClientRect();
  const vw = document.documentElement.clientWidth || window.innerWidth;
  /* 面板宽度和左缘跟随搜索框，窗口拉宽缩窄都对齐；
     搜索框收到图标态（很窄）时给一个 320 的可用下限，否则面板没法看。 */
  const w = Math.max(Math.round(r.width), 320);
  const left = Math.max(12, Math.round(r.left));
  box.style.setProperty('--sbox-w', Math.round(w) + 'px');
  box.style.left = Math.round(left) + 'px';
  box.style.top = Math.round(r.bottom + 8) + 'px';
  box.classList.toggle('narrow', w < 460);
}
function openSearch(){
  placeSearchBox();
  $('#searchModal').classList.add('show');
  const inp = $('#topSearch');
  if (inp) { inp.focus(); inp.select(); }
  const val = inp ? inp.value.trim() : '';
  if (val) suggest(val); else renderSearchIdle();
}
function closeSearch(){
  $('#searchModal').classList.remove('show');
  const inp = $('#topSearch');
  if (inp) inp.blur();
}

/* 搜索欢迎页：官方一次给 4 组数据（无标题推荐 / 热门游戏 / 黑盒热议 / 小程序）。
   条目里的 image 有三种形态，统一在 sPic() 收敛：
     null / {image:"https://…"} / {image:"{\"light\":…,\"dark\":…}"} */
function sPic(it){
  const im = it && it.image;
  if (!im || !im.image) return '';
  let u = im.image;
  if (typeof u === 'string' && u.charAt(0) === '{'){
    try { const o = JSON.parse(u); u = o.dark || o.light || ''; } catch(e){ u = ''; }
  }
  return u ? imgU(u) : '';
}
/* 官方给的序号渐变色，直接拿来做前几名的数字色 */
/* 热搜序号的颜色：接口会给 gradient 或纯色。
   直接用内联 background 会被历史 CSS 里的
   .s-hero-item .n{background:none!important} 压掉（字就隐形了），
   所以改成写 CSS 变量 + data 标记，颜色由样式表里的
   !important 规则来画。 */
/* V263 · 分区解析（topic_name → topic_id / pic_url）：搜索结果不含 topic_id，用 /api/topicsearch 查一次并缓存 */
const __topicCache = {};
async function resolveTopic(name){
  if (!name) return '';
  if (__topicCache[name]) return __topicCache[name].id;
  try{
    const d = await get('/api/topicsearch?q=' + encodeURIComponent(name));
    const topics = arr(d.topics);
    const t = topics.find(x => String(x.name || '') === name) || topics[0];
    if (t){
      __topicCache[name] = { id: String(t.topic_id || ''), pic: String(t.pic_url || '') };
      return __topicCache[name].id;
    }
  }catch(e){}
  __topicCache[name] = { id: '', pic: '' };
  return '';
}
function fillSearchTopicIcons(root){
  const pills = [...root.querySelectorAll('.s-topic-pill')];
  const names = [...new Set(pills.map(p => p.dataset.tname).filter(Boolean))];
  Promise.all(names.map(n => resolveTopic(n))).then(() => {
    pills.forEach(p => {
      const c = __topicCache[p.dataset.tname] || {};
      const img = p.querySelector('.ti');
      if (!img) return;
      if (c.pic) img.src = imgU(c.pic); else img.style.display = 'none';
    });
  }).catch(()=>{});
}
/* V267 · 页面/列表过渡动画重放 */
function replayAnim(el, cls){
  if (!el) return;
  try{
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }catch(e){}
}
function hotRankStyleAttr(it, i){
  const c = (it && it.index_color) || {};
  if (c.start_color && c.end_color && c.start_color !== c.end_color){
    return ' data-g="1" style="--c1:' + c.start_color + ';--c2:' + c.end_color + '"';
  }
  if (c.start_color){
    return ' data-s="1" style="--c:' + c.start_color + '"';
  }
  return '';
}

function sColor(it, i){
  const c = (it && it.index_color) || {};
  if (c.start_color && c.end_color && c.start_color !== c.end_color)
    return 'background:linear-gradient(135deg,' + c.start_color + ',' + c.end_color + ');-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent';
  if (c.start_color) return 'color:' + c.start_color;
  return i < 3 ? 'color:#ff7a45' : '';
}
function sClick(it){
  const rep = (it && it.report) || {};
  const t = rep.type || '', id = rep.id;
  if (t === 'news' && id) return { act: 'post', id: String(id) };
  if (t === 'game' && id) return { act: 'search', q: it.text || rep.raw_text || '' };
  return null;
}
async function renderSearchIdle(){
  const body=$('#searchBody');
  /* 搜索历史 + 黑盒热议 */
  let hist=[];
  try{ hist=JSON.parse(localStorage.getItem('xhh.search')||'[]'); }catch(e){}
  hist = Array.isArray(hist) ? hist : [];
  body.innerHTML =
    (hist.length
      ? '<div class="s-sec s-sec-row">搜索历史<button class="s-clear" id="histClear">清空</button></div>' +
        '<div class="s-chips s-hist">' +
        hist.slice(0, 10).map(h =>
          '<span class="s-chip" data-q="' + esc(h) + '" title="' + esc(h) + '">' +
          '<span class="ht">' + esc(h) + '</span>' +
          '<button class="s-chip-x" data-del="' + esc(h) + '" title="删除这条">' +
              '<svg viewBox="0 0 12 12" aria-hidden="true">' +
              '<path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
              '</svg></button></span>'
        ).join('') +
        '</div>'
      : '')
    + '<div id="swWrap"><div class="s-dim" style="padding:12px 18px">加载中…</div></div>';

  /* 点词搜索；点叉只删这一条 */
  body.querySelectorAll('.s-hist [data-q]').forEach(x => {
    x.onclick = () => doSearch(x.dataset.q);
  });
  body.querySelectorAll('.s-chip-x').forEach(b => {
    b.onclick = (e) => {
      e.stopPropagation();
      const w = b.dataset.del;
      let h2 = [];
      try { h2 = JSON.parse(localStorage.getItem('xhh.search') || '[]'); } catch(err){}
      h2 = (Array.isArray(h2) ? h2 : []).filter(x => x !== w);
      localStorage.setItem('xhh.search', JSON.stringify(h2));
      renderSearchIdle();
    };
  });
  const hc = body.querySelector('#histClear');
  if (hc) hc.onclick = (e) => {
    e.stopPropagation();
    localStorage.removeItem('xhh.search');
    renderSearchIdle();
  };

  let blocks = [];
  try {
    const d = await get('/api/searchwelcome');
    blocks = arr(((d || {}).result || {}).Lists);
  } catch (e) { blocks = []; }
  const wrap = document.querySelector('#swWrap');
  if (!wrap) return;

  const hot = blocks.find(b => (b.head_text || '').trim() === '黑盒热议');
  const items = arr(hot && hot.items);

  if (items.length){
    wrap.innerHTML = '<div class="s-rank" data-head="黑盒热搜">' +
      '<div class="s-rank-head">黑盒热搜</div>' +
      items.slice(0, 10).map((it, i) =>
        '<div class="s-rk" data-i="' + i + '">' +
          '<span class="n"' + hotRankStyleAttr(it, i) + '>' + (i + 1) + '</span>' +
          '<span class="t">' + esc(it.text || '') + '</span>' +
        '</div>').join('') + '</div>';
    wrap.querySelectorAll('.s-rk').forEach(el => {
      const it = items[Number(el.dataset.i)];
      /* 热搜条目是搜索词，点了应该走内容搜索页，不是直接打开帖子 */
      const word = (it.text || '').trim();
      if (!word) return;
      el.onclick = () => doSearch(word);
    });
    return;
  }

  /* 欢迎页拿不到就退回单独拉热榜 */
  wrap.innerHTML = '<div class="s-hot" id="hotList"><div class="s-dim">加载中…</div></div>';
  try {
    const d = await get('/api/hot');
    const list = arr(d.items);
    const box = document.querySelector('#hotList');
    if (!box) return;
    box.innerHTML = list.length
      ? list.map((x, i) =>
          '<div class="s-hot-item" data-link="' + esc(x.id) + '">' +
            '<span class="n' + (i < 3 ? ' top t' + (i + 1) : '') + '">' + (i + 1) + '</span>' +
            '<span class="t">' + esc(x.title) + '</span>' +
          '</div>').join('')
      : '<div class="s-dim" style="grid-column:1/-1">暂无热议内容</div>';
    box.querySelectorAll('[data-link]').forEach(x => x.onclick = () => {
      closeSearch(); openPost(x.dataset.link);
    });
  } catch (e) {
    const c = document.querySelector('#hotList');
    if (c) c.innerHTML = '<div class="s-dim">加载失败</div>';
  }
}


async function suggest(q){
  if(!q){ renderSearchIdle(); return; }
  try{
    const d=await get(`/api/suggest?q=${encodeURIComponent(q)}`);
    const list=d.suggestions||[];
    const body=$('#searchBody');
    body.innerHTML='<div class="s-sec">搜索建议</div>'+list.slice(0,10).map(s=>{
      const t=typeof s==='string'?s:(s.name||s.text||s.query||'');
      return `<div class="s-item" data-q="${esc(t)}"><span>⌕</span><span>${esc(t)}</span></div>`;
    }).join('');
    body.querySelectorAll('[data-q]').forEach(x=>x.onclick=()=>doSearch(x.dataset.q));
  }catch(e){}
}
async function doSearch(q){
  q=(q||($('#topSearch')||{}).value||'').trim(); if(!q) return;
  $('#topSearch').value=q; sQ=q; sOff=0; sType='link';
  let hist=[]; try{ hist=JSON.parse(localStorage.getItem('xhh.search')||'[]'); }catch(e){}
  hist=[q,...hist.filter(x=>x!==q)].slice(0,12);
  localStorage.setItem('xhh.search',JSON.stringify(hist));
  closeSearch();
  /* 搜索结果不再塞在搜索面板里，改成跳到导航栏的「内容 / 用户」两页 */
  document.querySelectorAll('#nav .search-tab').forEach(b => { b.hidden = false; });
  switchTab('scontent');
}

/* 搜索结果页：内容（帖子卡片）/ 用户（头像行） */
/* 搜索结果筛选条：排序方式 + 发布时间，选项优先用接口返回的 filter_list */
const S_FILTER_FALLBACK = [
  { key: 'sort_filter', desc: '排序方式', filters: [
    { key: 'default', desc: '默认排序' }, { key: 'create_date', desc: '最新发布' },
    { key: 'award_num', desc: '最多点赞' }, { key: 'comment_num', desc: '最多评论' } ] },
  { key: 'time_range', desc: '发布时间', filters: [
    { key: '', desc: '不限' }, { key: '7d', desc: '本周' }, { key: '30d', desc: '本月' },
    { key: '180d', desc: '半年内' }, { key: '360d', desc: '一年内' } ] },
];

const __sCache = new Map();
function sCacheKey(q, type){ return q + '|' + type + '|' + (sSort || 'default') + '|' + (sTime || '') + '|' + (sGType || ''); }
function searchLoaderHTML(){ return '<div class="sf-loading"><span class="sf-spin big"></span></div>'; }
function searchSkeletonHTML(){
  const sk = '<div class="sf-skel-card"><span class="sf-sk l1"></span><span class="sf-sk l2"></span><span class="sf-sk pic"></span><span class="sf-sk l3"></span></div>';
  return '<div class="sf-skel-list">' + sk + sk + '</div>';
}
const S_TYPES = [
  { k: 'link',  t: '内容' },
  { k: 'game',  t: '游戏' },
  { k: 'user',  t: '用户' },
  { k: 'topic', t: '话题' },
];
const GAME_TYPES = [
  { k: '', t: '全部' },
  { k: 'pc', t: 'PC' },
  { k: 'mobile', t: '手游' },
  { k: 'console', t: '主机' },
];
function searchFilterBar(d, type){
  let groups = arr(d && d.filter_list);
  if (!groups.length) groups = S_FILTER_FALLBACK;
  const sortGrp = groups.find(g => g.key === 'sort_filter') || S_FILTER_FALLBACK[0];
  const timeGrp = groups.find(g => g.key === 'time_range') || S_FILTER_FALLBACK[1];
  const sorts = arr(sortGrp.filters);
  const times = arr(timeGrp.filters);
  const curSort = sSort || 'default';
  const curTime = sTime || '';
  const curType = type || sType || 'link';
  const curLabel = (curType === 'link') ? (window.__sTypeChip || '内容')
    : ((S_TYPES.find(o => o.k === curType) || {}).t || '');
  /* V274 · 类型 / 排序 / 时间 三行统一用分段滑块（同行同边框）；游戏不再显示平台筛选 */
  let h = '<div class="sf-bar fbox">';
  h += '<div class="sf-row sf-type-row"><span class="sf-label">类型</span><div class="sf-seg">' +
    S_TYPES.map(o => {
      const on = (o.k === curType) && (o.t === curLabel);
      return '<button type="button" class="sf-seg-btn' + (on ? ' on' : '') + '" data-type="' + o.k + '" data-t="' + o.t + '">' + o.t + '</button>';
    }).join('') + '</div></div>';
  if (curType === 'link'){
    h += '<div class="sf-row"><span class="sf-label">排序</span><div class="sf-seg">' + sorts.map(o =>
      '<button type="button" class="sf-seg-btn' + (String(o.key) === String(curSort) ? ' on' : '') +
      '" data-sort="' + esc(o.key) + '">' + esc(o.desc || o.key) + '</button>').join('') + '</div></div>';
    h += '<div class="sf-row"><span class="sf-label">时间</span><div class="sf-seg">' + times.map(o =>
      '<button type="button" class="sf-seg-btn' + (String(o.key) === String(curTime) ? ' on' : '') +
      '" data-time="' + esc(o.key) + '">' + esc(o.desc || '不限') + '</button>').join('') + '</div></div>';
  }
  h += '</div>';
  return h;
}

function bindSearchFilters(stage, type){
  const bar = stage.querySelector('.sf-bar');
  if (!bar) return;
  /* V275 · iOS 滑动指示块：类型 / 排序 / 时间 三段都上 iosBind（白底滑块滑动） */
  bar.querySelectorAll('.sf-seg').forEach(seg => { try{ iosBind(seg, { active: '.on' }); }catch(e){} });
  bar.querySelectorAll('[data-type]').forEach(b => {
    b.onclick = () => {
      const t = b.dataset.type || 'link';
      const lab = b.dataset.t || '';
      /* V276b · 用实时 sType（闭包里的 type 是首次渲染的旧值，切过类型后会误判成“已选中”而不响应） */
      const curType = sType || type || 'link';
      const curLab = (curType === 'link') ? (window.__sTypeChip || '内容') : '';
      if (t === curType && (t !== 'link' || lab === curLab)) return;
      window.__sTypeChip = (t === 'link') ? lab : '';
      sType = t;
      sSort = ''; sTime = ''; sGType = ''; sOff = 0;
      /* V275 · 换类型不再整页重画（会闪）→ 只切分段 + 收起/展开筛选行 + 换列表 */
      switchSearchType(t, stage);
    };
  });
  bar.querySelectorAll('[data-sort]').forEach(b => {
    b.onclick = () => {
      if (sSort === b.dataset.sort) return;
      sSort = b.dataset.sort;
      sOff = 0;
      bar.querySelectorAll('[data-sort]').forEach(x => x.classList.toggle('on', x === b));
      refreshSearchResults(stage, sType || type || 'link');
    };
  });
  bar.querySelectorAll('[data-time]').forEach(b => {
    b.onclick = () => {
      if (sTime === b.dataset.time) return;
      sTime = b.dataset.time;
      sOff = 0;
      bar.querySelectorAll('[data-time]').forEach(x => x.classList.toggle('on', x === b));
      refreshSearchResults(stage, sType || type || 'link');
    };
  });
  bar.querySelectorAll('[data-game-type]').forEach(b => {
    b.onclick = () => {
      const v = b.dataset.gameType || '';
      if (sGType === v) return;
      sGType = v;
      sOff = 0;
      bar.querySelectorAll('[data-game-type]').forEach(x => x.classList.toggle('on', x === b));
      refreshSearchResults(stage, 'game');
    };
  });
}

async function renderSearchPage(type, box){
  const stage = box || $('#stage');
  /* 「内容」页常驻导航栏：没有搜索词时给一个搜索首页（大搜索框 + 黑盒热搜） */
  if (!sQ){
    const hc0 = document.querySelector('.content-head');
    if (hc0) hc0.classList.remove('searching');
    { const sb0 = document.getElementById('srSearchBar'); if (sb0) sb0.remove(); }
    $('#feedTitle').textContent = '';
    $('#feedTitle').removeAttribute('title');
    $('#feedSub').textContent = '';
    const ht0 = document.querySelector('#headTabs');
    if (ht0){ ht0.innerHTML = ''; ht0.onclick = null; }
    const leftSug = document.querySelector('#heroSug');
    if (leftSug) leftSug.remove();      /* 清掉上一轮可能残留的联想 */
    stage.innerHTML =
      '<div class="s-hero s-hero-v2">' +
        '<div class="s-hero-form">' +
          '<input id="heroSearch" placeholder="搜索游戏、帖子、用户…" autocomplete="off">' +
          '<button id="heroGo">搜索</button>' +
        '</div>' +
        '<div class="s-hero-hist" id="heroHist"></div>' +
        '<div class="s-card">' +
          '<div class="s-card-h"><b>黑盒热议</b></div>' +
          '<div id="heroHot" class="s-hot-grid"></div>' +
        '</div>' +
        '<div class="s-card">' +
          '<div class="s-card-h"><b>每日热点</b>' +
            '<span class="s-issue-pick" id="heroDailyPick">' +
              '<button type="button" class="s-issue-btn" id="heroDailyBtn"><span id="heroDailyBtnT">日期</span>' +
                '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M2.6 4.4 6 7.8l3.4-3.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
              '</button>' +
              '<div class="s-issue-menu" id="heroDailyMenu" hidden></div>' +
            '</span>' +
          '</div>' +
          '<div id="heroDaily" class="s-hot-grid"></div>' +
        '</div>' +
      '</div>';
    replayAnim(stage, 'hb-in');
    /* 搜索历史（和搜索面板共用 localStorage 的 xhh.search） */
    (() => {
      const box = stage.querySelector('#heroHist');
      if (!box) return;
      let hist = [];
      try { hist = JSON.parse(localStorage.getItem('xhh.search') || '[]'); } catch(e){}
      hist = Array.isArray(hist) ? hist.slice(0, 12) : [];
      /* V272 · 没有历史时也显示一行提示（之前整块隐藏，看不见会以为坏了） */
      const drawEmpty = () => {
        box.style.display = '';
        box.innerHTML = '<div class="s-hero-tip s-hero-tip-row">搜索历史</div>' +
          '<div class="s-hero-empty" style="padding:2px 2px 0">暂无搜索历史，搜索过的关键词会出现在这里</div>';
      };
      const drawHist = () => {
        let hs = [];
        try { hs = JSON.parse(localStorage.getItem('xhh.search') || '[]'); } catch(e){}
        hs = Array.isArray(hs) ? hs.slice(0, 12) : [];
        if (!hs.length){ drawEmpty(); return; }
        box.style.display = '';
        box.innerHTML =
          '<div class="s-hero-tip s-hero-tip-row">搜索历史' +
            '<button class="s-hero-clear" id="heroHistClear">清空</button></div>' +
          '<div class="s-hero-chips">' +
            hs.map(h =>
              '<span class="hero-chip" data-q="' + esc(h) + '" title="' + esc(h) + '">' +
                '<span class="ht">' + esc(h) + '</span>' +
                '<button class="hero-chip-x" data-del="' + esc(h) + '" title="删除这条">' +
                  '<svg viewBox="0 0 12 12" aria-hidden="true">' +
                  '<path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
                  '</svg></button></span>').join('') +
          '</div>';
        /* 点词搜索 */
        box.querySelectorAll('[data-q]').forEach(x => x.onclick = () => doSearch(x.dataset.q));
        /* 点叉只删这一条，和导航栏搜索面板行为一致 */
        box.querySelectorAll('.hero-chip-x').forEach(b => {
          b.onclick = (e) => {
            e.stopPropagation();
            const w = b.dataset.del;
            let h2 = [];
            try { h2 = JSON.parse(localStorage.getItem('xhh.search') || '[]'); } catch(err){}
            h2 = (Array.isArray(h2) ? h2 : []).filter(x => x !== w);
            localStorage.setItem('xhh.search', JSON.stringify(h2));
            drawHist();
          };
        });
        const c = box.querySelector('#heroHistClear');
        if (c) c.onclick = (e) => { e.stopPropagation(); localStorage.removeItem('xhh.search'); drawEmpty(); };
      };
      if (!hist.length){ drawEmpty(); return; }
      drawHist();
    })();

    const hi = stage.querySelector('#heroSearch');
    const go = () => { const v = (hi.value || '').trim(); if (v) doSearch(v); };
    stage.querySelector('#heroGo').onclick = go;
    hi.onkeydown = (e) => {
      if (e.key === 'Enter') go();
      if (e.key === 'Escape'){
        const box = stage.querySelector('#heroSug');
        if (box) box.remove();
      }
    };
    /* hero 输入框的联想下拉 */
    let heroTimer = 0;
    const killSug = () => {
      const b = stage.querySelector('#heroSug');
      if (b) b.remove();
    };
    hi.addEventListener('blur', () => setTimeout(() => {
      /* 焦点离开搜索框就收起（延迟一点，让面板内的点击先生效） */
      if (document.activeElement && document.activeElement.closest &&
          document.activeElement.closest('#heroSug')) return;
      killSug();
    }, 160));
    /* 抽成函数：输入时重建，重新获得焦点时也要重建
       —— 面板被 blur 移除后不会自己回来，必须靠 focus 补一次 */
    const showSug = () => {
      const q = hi.value.trim();
      clearTimeout(heroTimer);
      killSug();
      if (!q) return;
      heroTimer = setTimeout(async () => {
        try{
          const d = await get('/api/suggest?q=' + encodeURIComponent(q));
          const list = arr(d.suggestions)
            .map(x => (typeof x === 'string' ? x : (x && x.text) || ''))
            .filter(Boolean)
            .slice(0, 8);
          if (!list.length) return;
          const wrapEl = stage.querySelector('.s-hero-form');
          if (!wrapEl || !document.body.contains(hi)) return;
          if (stage.querySelector('#heroSug')) return;
          const box = document.createElement('div');
          box.id = 'heroSug';
          box.className = 's-sug';
          box.innerHTML = list.map(w => '<div class="s-sug-item" data-q="' + esc(w) + '">' + esc(w) + '</div>').join('');
          wrapEl.appendChild(box);
          box.querySelectorAll('[data-q]').forEach(x => x.onclick = () => doSearch(x.dataset.q));
        }catch(e){}
      }, 220);
    };
    hi.addEventListener('input', showSug);
    hi.addEventListener('focus', showSug);
    (async () => {
      const host = stage.querySelector('#heroHot');
      if (!host) return;
      try{
        const d = await get('/api/searchwelcome');
        const blocks = arr(((d || {}).result || {}).Lists);
        const hot = blocks.find(b => (b.head_text || '').trim() === '黑盒热议');
        const items = arr(hot && hot.items).slice(0, 10);
        if (!items.length){ host.innerHTML = '<div class="s-hero-empty">暂无热搜</div>'; return; }
        /* 数字颜色和导航栏热搜保持完全一致：直接用接口给的 index_color */
        host.innerHTML = items.map((it, i) =>
          '<div class="s-hero-item" data-i="' + i + '">' +
            '<span class="n"' + hotRankStyleAttr(it, i) + '>' + (i + 1) + '</span>' +
            '<span class="t">' + esc(it.text || '') + '</span>' +
          '</div>').join('');
        host.querySelectorAll('.s-hero-item').forEach(el => {
          const it = items[Number(el.dataset.i)];
          el.onclick = () => doSearch(it.text || '');
        });
      }catch(e){ host.innerHTML = '<div class="s-hero-empty">热搜加载失败</div>'; }
    })();

    /* V262 · 分类 chips（带词搜索；空词只切高亮） */
    (() => {
      const tb = stage.querySelector('#heroTypes');
      if (!tb) return;
      tb.querySelectorAll('span').forEach(x => x.onclick = () => {
        tb.querySelectorAll('span').forEach(y => y.classList.toggle('on', y === x));
        const v = ((stage.querySelector('#heroSearch') || {}).value || '').trim();
        if (v) doSearch(v);
      });
    })();

    /* V263 · 每日热点（小程序 516 → collection 68c528455c6766e13a7ce675）：日期下拉切换 + 分区标签可跳转 */
    (async () => {
      const host = stage.querySelector('#heroDaily');
      const pick = stage.querySelector('#heroDailyPick');
      const menu = stage.querySelector('#heroDailyMenu');
      const btnT = stage.querySelector('#heroDailyBtnT');
      const btn = stage.querySelector('#heroDailyBtn');
      if (!host) return;
      let issuesReady = false;
      if (pick && btn && menu){
        btn.onclick = (ev) => { ev.stopPropagation(); menu.hidden = !menu.hidden; };
        document.addEventListener('click', () => { if (menu) menu.hidden = true; });
      }
      const loadIssue = async (iss) => {
        host.innerHTML = '<div class="s-hero-empty" style="padding:12px 0">加载中…</div>';
        try{
          const d = await get('/api/collection?cid=68c528455c6766e13a7ce675&offset=0&limit=50' + (iss ? '&issue=' + encodeURIComponent(iss) : ''));
          const links = arr(d.links);
          if (!issuesReady && menu){
            issuesReady = true;
            const issList = arr(d.issue_filter).map(x => ({ val: String(x.val || ''), key: String(x.key) }));
            const curKey = String(d.issue_key == null ? '' : d.issue_key);
            menu.innerHTML = issList.map(x => '<button type="button" class="s-issue-it' + (x.key === curKey ? ' on' : '') + '" data-key="' + esc(x.key) + '" data-val="' + esc(x.val) + '">' + esc(x.val) + '</button>').join('');
            menu.querySelectorAll('.s-issue-it').forEach(b => {
              b.onclick = (ev) => {
                ev.stopPropagation();
                menu.hidden = true;
                menu.querySelectorAll('.s-issue-it').forEach(x => x.classList.toggle('on', x === b));
                if (btnT) btnT.textContent = b.dataset.val || '';
                loadIssue(b.dataset.key || '');
              };
            });
            const cur = issList.find(x => x.key === curKey);
            if (cur && btnT) btnT.textContent = cur.val;
          }
          if (!links.length){ host.innerHTML = '<div class="s-hero-empty" style="padding:12px 0">这一天没有热点</div>'; return; }
          host.innerHTML = links.map((it, i) => {
            const tp = String(it.topic_name || '').trim();
            return '<div class="s-hero-item s-daily-item" style="--i:' + i + '" data-lid="' + esc(String(it.linkid || '')) + '">' +
              '<span class="n' + (i < 3 ? ' t' + (i + 1) : '') + '">' + (i + 1) + '</span>' +
              '<span class="t">' + esc(String(it.title || '')) + '</span>' +
              (tp ? '<span class="s-topic-pill" data-tname="' + esc(tp) + '" title="进入「' + esc(tp) + '」分区"><img class="ti" alt=""><span class="tn">' + esc(tp) + '</span></span>' : '') +
            '</div>';
          }).join('');
          host.querySelectorAll('.s-daily-item').forEach(el => {
            el.onclick = (ev) => {
              if (ev.target.closest && ev.target.closest('.s-topic-pill')) return;
              const lid = el.dataset.lid;
              if (lid && typeof openPost === 'function') openPost(lid);
            };
          });
          host.querySelectorAll('.s-topic-pill').forEach(p => {
            p.onclick = async (ev) => {
              ev.stopPropagation();
              const nm = p.dataset.tname || '';
              if (!nm) return;
              try{
                const tid = await resolveTopic(nm);
                if (tid && typeof openCommunity === 'function') openCommunity(tid, nm);
              }catch(e){}
            };
          });
          host.classList.remove('hb-list-in'); void host.offsetWidth; host.classList.add('hb-list-in');
          try { fillSearchTopicIcons(host); } catch (e){}
        }catch(e){ host.innerHTML = '<div class="s-hero-empty">每日热点加载失败</div>'; }
      };
      await loadIssue('');
    })();
    return;
  }
  /* V269 · 搜索头部：返回键排在标题左边、长词省略号 + tooltip */
  $('#feedTitle').textContent = '搜索「' + sQ + '」';
  $('#feedTitle').title = sQ;
  const headEl = document.querySelector('.content-head');
  if (headEl) headEl.classList.add('searching');
  $('#headTabs').innerHTML =
    '<button class="back-hero" id="backHero" title="返回搜索首页" aria-label="返回搜索首页">' +
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" ' +
      'stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M15 18l-6-6 6-6"/></svg></button>';

  /* V270 · 关键词标题上方加一个搜索栏（可再次搜索） */
  let srBar = document.getElementById('srSearchBar');
  if (!srBar){
    srBar = document.createElement('div');
    srBar.id = 'srSearchBar';
    srBar.className = 'sr-bar';
    const hc1 = document.querySelector('.content-head');
    if (hc1 && hc1.parentNode) hc1.parentNode.insertBefore(srBar, hc1);
  }
  srBar.innerHTML = '<div class="sr-form"><input id="srQ" placeholder="搜索游戏、帖子、用户…" autocomplete="off" value="' + esc(sQ) + '"><button id="srGo" type="button">搜索</button></div>';
  (() => {
    const inp = srBar.querySelector('#srQ');
    const go = () => { const v = (inp.value || '').trim(); if (v) doSearch(v); };
    srBar.querySelector('#srGo').onclick = go;
    inp.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  })();

  const key = sCacheKey(sQ, type);
  const cached = __sCache.get(key);
  const sameQ = (window.__sLastSQ === sQ && window.__sLastType === type);
  window.__sLastSQ = sQ; window.__sLastType = type;

  /* V274 · 首次搜索（不在结果页）才整页转圈；换类型/换词时保留旧内容压暗 + 居中遮罩转圈，数据回来再过渡替换 */
  if (!cached && !sameQ) {
    const onResults = !!stage.querySelector('.sf-bar');
    if (onResults) {
      const cur = stage.querySelector('.post-list, .u-cards, .sg-list, .empty');
      if (cur) cur.classList.add('sf-busy');
    } else {
      stage.innerHTML = searchLoaderHTML();
    }
  }
  try{
    let d = cached;
    if (!d){
      if (type === 'topic'){
        d = await get('/api/topicsearch?q=' + encodeURIComponent(sQ));
      } else {
        d = await get(`/api/search?q=${encodeURIComponent(sQ)}&type=${type}&offset=0` +
          (sSort && sSort !== 'default' ? `&sort=${encodeURIComponent(sSort)}` : '') +
          (sTime ? `&time=${encodeURIComponent(sTime)}` : '') +
          (type === 'game' && sGType ? `&game_type=${encodeURIComponent(sGType)}` : ''));
      }
      try { __sCache.set(key, d); } catch(e2){}
    }
    stage.innerHTML = searchFilterBar(d, type) + searchItemsHTML(type, d);
    replayAnim(stage, 'hb-in');
    bindSearchFilters(stage, type);
    bindSearchResults(stage, type);
    bindSearchBack(stage, type);
    /* V295 · 搜索分页：回到首屏 → 重置偏移量 + 接上滚动加载 */
    sOff = arr(d && d.items).length;
    sMoreDone = false; sMoreBusy = false;
    bindSearchMore(stage, type);
  }catch(e){
    stage.innerHTML = '<div class="notice">搜索失败：' + esc(e.message) + '</div>';
    bindSearchBack(stage, type);
  }
}

/* V269 · 搜索结果列表 HTML（按类型：帖子 / 用户 / 游戏 / 话题） */
function searchItemsHTML(type, d){
  const items = arr(d && d.items);

  if (type === 'user'){
    const users = items.filter(i => i.type === 'user' && i.info).map(i => i.info);
    if (!users.length) return '<div class="empty">没有找到与「' + esc(sQ) + '」相关的用户</div>';
    return '<div class="u-cards">' + users.map(u => {
      const uid = u.userid || u.id || '';
      const lv = (u.level_info && u.level_info.level) || u.level || 0;
      const sig = u.signature || u.desc || '';
      return '<div class="u-card" data-uid="' + esc(String(uid)) + '">' +
        (u.avatar ? '<img class="u-av" src="' + imgU(u.avatar) + '" loading="lazy" alt="" onerror="imgFallback(this)">'
                  : '<span class="u-av"></span>') +
        '<div class="u-meta">' +
          '<div class="u-name">' + esc(u.username || u.name || '') +
            (lv ? (levelBadge(lv) || '') : '') + '</div>' +
          '<div class="u-sig">' + esc(sig.slice(0, 40)) + '</div>' +
        '</div>' +
      '</div>';
    }).join('') + '</div>';
  }

  if (type === 'game'){
    const games = items.filter(i => i.type === 'game' && i.info).map(i => i.info);
    if (!games.length) return '<div class="empty">没有找到与「' + esc(sQ) + '」相关的游戏</div>';
    return '<div class="sg-list">' + games.map(g => {
      const gid = g.steam_appid || g.appid || '';
      /* V272 · 评分 + 价格（免费 / 现价 / 原价 / 折扣） */
      let priceHtml = '';
      const pr = g.price || {};
      if (pr.current != null && pr.current !== ''){
        const curN = Number(pr.current);
        const initN = Number(pr.initial || 0);
        const disc = Number(pr.discount || 0);
        if (curN === 0){
          priceHtml = '<span class="sg-price free">免费</span>';
        } else {
          priceHtml = '<span class="sg-price">¥' + esc(String(pr.current)) + '</span>';
          if (initN > curN) priceHtml += '<span class="sg-price-old">¥' + esc(String(pr.initial)) + '</span>';
          if (disc > 0) priceHtml += '<span class="sg-disc">-' + disc + '%</span>';
        }
      }
      return '<div class="sg-row" data-appid="' + esc(String(gid)) + '" data-name="' + esc(g.name || '') + '">' +
        (g.image ? '<img class="sg-pic" loading="lazy" alt="" src="' + imgU(g.image) + '">' : '<span class="sg-pic"></span>') +
        '<div class="sg-meta">' +
          '<div class="sg-name">' + esc(g.name || '') + '</div>' +
          '<div class="sg-sub">' +
            (g.score ? '<span class="sg-score">' + esc(String(g.score)) + '</span>' : '') +
            (arr(g.genres).length ? '<span class="sg-genres">' + esc(arr(g.genres).slice(0, 3).join(' / ')) + '</span>' : '') +
          '</div>' +
        '</div>' +
        (priceHtml ? '<div class="sg-right">' + priceHtml + '</div>' : '') +
      '</div>';
    }).join('') + '</div>';
  }

  if (type === 'topic'){
    const topics = arr(d && d.topics);
    if (!topics.length) return '<div class="empty">没有找到与「' + esc(sQ) + '」相关的话题</div>';
    return '<div class="sg-list">' + topics.map(t => {
      return '<div class="sg-row" data-tid="' + esc(String(t.topic_id || '')) + '" data-tname="' + esc(t.name || '') + '">' +
        (t.pic_url ? '<img class="sg-pic round" loading="lazy" alt="" src="' + imgU(t.pic_url) + '">' : '<span class="sg-pic round"></span>') +
        '<div class="sg-meta"><div class="sg-name">' + esc(t.name || '') + '</div>' +
          '<div class="sg-sub">' + esc(t.show_desc || '') + '</div></div>' +
      '</div>';
    }).join('') + '</div>';
  }

  const links = items.filter(i => i.type === 'link' && i.info && i.info.linkid).map(i => i.info);
  if (!links.length) return '<div class="empty">没有找到与「' + esc(sQ) + '」相关的内容，换个关键词试试</div>';
  return '<div class="post-list">' + links.map((x, i) => card(x, i)).join('') + '</div>';
}

/* V269 · 绑定结果交互 */
function bindSearchResults(stage, type){
  if (type === 'user'){
    stage.querySelectorAll('.u-card, .usr-row').forEach(r => {
      const uid = r.dataset.uid;
      if (uid) r.onclick = () => openUser(uid);
    });
    return;
  }
  if (type === 'game'){
    stage.querySelectorAll('.sg-row[data-appid]').forEach(r => {
      r.onclick = () => openGame(r.dataset.appid, r.dataset.name || '', '', false);
    });
    return;
  }
  if (type === 'topic'){
    stage.querySelectorAll('.sg-row[data-tid]').forEach(r => {
      r.onclick = () => {
        if (!r.dataset.tid) return;
        /* V271 · 进分区前压一条“话题搜索结果”的返回栈，分区页标题前的返回键能回到话题列表 */
        window.__navStack = window.__navStack || [];
        window.__navStack.push({ type: 'searchTopic', q: sQ });
        openCommunity(r.dataset.tid, r.dataset.tname || '');
      };
    });
    return;
  }
  try { watchFavour(); } catch(e){}
  try { bindVideos(stage); } catch(e){}
}

/* V274 · 排序/时间/类型切换：旧列表压暗 + 居中遮罩转圈，数据回来原位替换淡入（不闪不卡） */
async function refreshSearchResults(stage, type){
  const key = sCacheKey(sQ, type);
  let d = __sCache.get(key);
  const old = stage.querySelector('.post-list, .u-cards, .sg-list, .empty');
  if (!d){
    if (old) old.classList.add('sf-busy');
    try{
      if (type === 'topic'){
        d = await get('/api/topicsearch?q=' + encodeURIComponent(sQ));
      } else {
        d = await get(`/api/search?q=${encodeURIComponent(sQ)}&type=${type}&offset=0` +
          (sSort && sSort !== 'default' ? `&sort=${encodeURIComponent(sSort)}` : '') +
          (sTime ? `&time=${encodeURIComponent(sTime)}` : '') +
          (type === 'game' && sGType ? `&game_type=${encodeURIComponent(sGType)}` : ''));
      }
      try { __sCache.set(key, d); } catch(e2){}
    }catch(e){
      if (old) old.classList.remove('sf-busy');
      return;
    }
  }
  const html = searchItemsHTML(type, d);
  if (old && old.isConnected) old.outerHTML = html;
  else stage.insertAdjacentHTML('beforeend', html);
  const nw = stage.querySelector('.post-list, .u-cards, .sg-list');
  if (nw){
    nw.style.opacity = '0';
    void nw.offsetWidth;
    nw.style.transition = 'opacity .2s ease';
    requestAnimationFrame(() => { nw.style.opacity = '1'; });
  }
  bindSearchResults(stage, type);
  /* V295 · 排序/时间/类型变了 → 重置分页状态并重新接滚动加载 */
  sOff = arr(d && d.items).length;
  sMoreDone = false; sMoreBusy = false;
  bindSearchMore(stage, type);
}

/* V275 · 切类型：不重画整个搜索页（无闪），只改分段选中态 + 筛选行收起动画 + 换列表 */
async function switchSearchType(t, stage){
  const bar = stage.querySelector('.sf-bar');
  if (!bar){ renderSearchPage(t, stage); return; }
  sType = t || 'link';
  sSort = ''; sTime = ''; sGType = ''; sOff = 0;
  window.__sLastType = sType;
  const isLink = (sType === 'link');
  bar.querySelectorAll('.sf-type-row .sf-seg-btn').forEach(b => {
    const on = (b.dataset.type === sType) && (sType !== 'link' || b.dataset.t === (window.__sTypeChip || '内容'));
    b.classList.toggle('on', on);
  });
  bar.querySelectorAll('.sf-row').forEach(r => {
    if (r.classList.contains('sf-type-row')) return;
    r.classList.toggle('sf-hide', !isLink);
  });
  bar.querySelectorAll('[data-sort]').forEach(b => b.classList.toggle('on', (b.dataset.sort || '') === 'default'));
  bar.querySelectorAll('[data-time]').forEach(b => b.classList.toggle('on', (b.dataset.time || '') === ''));
  await refreshSearchResults(stage, sType);
}
function setSearchBusy(bar, on){
  if (!bar) return;
  let sp = bar.querySelector('.sf-spin');
  if (on){
    if (!sp){ sp = document.createElement('span'); sp.className = 'sf-spin'; bar.appendChild(sp); }
  } else if (sp){ sp.remove(); }
}

/* V269 · 搜索返回键 */
function bindSearchBack(stage, type){
  const ht = document.querySelector('#headTabs');
  if (!ht) return;
  ht.onclick = (ev) => {
    if (ev.target.closest && ev.target.closest('#backHero')){
      ev.preventDefault();
      const head = document.querySelector('.content-head');
      const outT = 'opacity .18s var(--ease), transform .18s var(--ease)';
      const inT  = 'opacity .24s var(--ease-out), transform .24s var(--ease-out)';
      [stage, head].forEach(el => {
        if (!el) return;
        el.style.transition = outT;
        el.style.opacity = '0';
        el.style.transform = 'translateY(8px)';
      });
      setTimeout(() => {
        sQ = '';
        window.__sLastSQ = null;
        window.__sTypeChip = '';
        const h = document.querySelector('.content-head');
        if (h) h.classList.remove('searching');
        renderSearchPage(type, stage);
        [stage, head].forEach(el => {
          if (!el) return;
          el.style.transition = inT;
        });
        requestAnimationFrame(() => {
          [stage, head].forEach(el => {
            if (!el) return;
            el.style.opacity = '1';
            el.style.transform = 'none';
          });
        });
      }, 180);
    }
  };
}

/* ═══════════════════════════════════════════════════════════════
   V295 · 搜索结果分页：原来只拉 offset=0（帖子 10 条）且没有滚动加载 → 往下滑永远只有这一页。
   现在：滚到底部（提前 400px）自动请求下一页（offset += 上一页 items 数），追加卡片 +  masonry 分列 + 去重。
   ═══════════════════════════════════════════════════════════════ */
let sMoreBusy = false;
let sMoreDone = false;
let sMoreIO = null;

function sSearchURL(offset){
  return '/api/search?q=' + encodeURIComponent(sQ) + '&type=link&offset=' + offset +
    (sSort && sSort !== 'default' ? '&sort=' + encodeURIComponent(sSort) : '') +
    (sTime ? '&time=' + encodeURIComponent(sTime) : '');
}

async function loadMoreSearch(stage){
  if (sMoreBusy || sMoreDone) return;
  if (sType !== 'link') return;
  const st = stage || document.querySelector('#stage');
  const list = st && st.querySelector('.post-list');
  if (!list) return;
  sMoreBusy = true;
  const tip = st.querySelector('.sr-more-tip');
  if (tip) tip.textContent = '加载中…';
  try {
    const off = sOff || 0;
    const d = await get(sSearchURL(off));
    const items = arr(d && d.items);
    const links = items.filter(i => i.type === 'link' && i.info && i.info.linkid).map(i => i.info);
    sOff = off + items.length;
    if (!items.length || !links.length){
      sMoreDone = true;
      if (tip) tip.textContent = '没有更多了';
      return;
    }
    const have = new Set([...st.querySelectorAll('.post-card')].map(c => String(c.dataset.id)));
    const fresh = links.filter(x => !have.has(String(x.linkid)));
    if (!fresh.length){
      /* 这页全是重复（搜索排序有随机性）→ 再往后翻一页，最多 3 次 */
      sMoreBusy = false;
      if (!sMoreRetry) sMoreRetry = 0;
      if (sMoreRetry < 3){ sMoreRetry++; return loadMoreSearch(st); }
      sMoreRetry = 0; sMoreDone = true;
      if (tip) tip.textContent = '没有更多了';
      return;
    }
    sMoreRetry = 0;
    list.insertAdjacentHTML('beforeend', fresh.map((x, i) => card(x, i)).join(''));
    try { if (typeof layoutMasonry === 'function') layoutMasonry(st); } catch(e){}
    try { watchFavour(); } catch(e){}
    try { bindVideos(st); } catch(e){}
    if (tip) tip.textContent = '';
    /* V295 · 追加完如果底部提示还在可视区（列表没被撑高多少），IntersectionObserver 不会再次触发 → 主动续加载 */
    setTimeout(() => {
      const tp = st.querySelector('.sr-more-tip');
      if (!tp || sMoreDone || sMoreBusy) return;
      const r = tp.getBoundingClientRect();
      const vh = window.innerHeight || document.documentElement.clientHeight;
      if (r.top < vh + 500) loadMoreSearch(st);
    }, 80);
  } catch(e){
    if (tip) tip.textContent = '加载失败，点击重试';
    sMoreDone = false;
  } finally {
    sMoreBusy = false;
  }
}
let sMoreRetry = 0;

function bindSearchMore(stage, type){
  if (sMoreIO){ try { sMoreIO.disconnect(); } catch(e){} sMoreIO = null; }
  const oldTip = stage.querySelector('.sr-more-tip');
  if (oldTip) oldTip.remove();
  if (type !== 'link') return;
  const list = stage.querySelector('.post-list');
  if (!list) return;
  const tip = document.createElement('div');
  tip.className = 'sr-more-tip';
  tip.textContent = '';
  list.insertAdjacentElement('afterend', tip);
  tip.onclick = () => {
    if (sMoreBusy) return;
    if (sMoreDone){ /* 已经到底也允许手动再试 */ sMoreDone = false; }
    loadMoreSearch(stage);
  };
  if ('IntersectionObserver' in window){
    sMoreIO = new IntersectionObserver((ents) => {
      for (const en of ents){
        if (en.isIntersecting){ if (!sMoreDone) loadMoreSearch(stage); }
      }
    }, { root: null, rootMargin: '500px 0px' });
    sMoreIO.observe(tip);
  } else {
    /* 兜底：滚动监听 */
    const sc = document.querySelector('.scroller') || document.scrollingElement;
    if (sc){
      const onS = () => { if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 500) loadMoreSearch(stage); };
      sc.addEventListener('scroll', onS, { passive: true });
    }
  }
}

async function loadSearch(reset){
  try{
    const d=await get(`/api/search?q=${encodeURIComponent(sQ)}&type=${sType}&offset=${sOff}` +
    (sSort && sSort !== 'default' ? `&sort=${encodeURIComponent(sSort)}` : '') +
    (sTime ? `&time=${encodeURIComponent(sTime)}` : ''));
    const items=d.items||[];
    const body=$('#searchBody');
    if(reset){
      body.innerHTML=`<div class="s-sec">搜索「${esc(sQ)}」</div>
        <div class="s-chips" id="typeChips">
          <span data-t="link" class="${sType==='link'?'on':''}">内容</span>
          <span data-t="user" class="${sType==='user'?'on':''}">用户</span>
        </div><div id="sResults"></div>`;
      $$('#typeChips span').forEach(s=>s.onclick=()=>{ sType=s.dataset.t; sOff=0; loadSearch(true); });
    }
    const box=$('#sResults');
    const links=items.filter(i=>i.type==='link'&&i.info&&i.info.linkid).map(i=>i.info);
    const users=items.filter(i=>i.type==='user'&&i.info).map(i=>i.info);
    if(!links.length&&!users.length){ if(reset) body.innerHTML='<div class="empty">没有找到结果</div>'; return; }
    if(links.length) box.insertAdjacentHTML('beforeend',`<div style="padding:4px 18px"><div class="post-list">${links.map((x,i)=>card(x,i)).join('')}</div></div>`);
    if(users.length){
      box.insertAdjacentHTML('beforeend',users.map(u=>`<div class="s-item" data-user="${u.userid||u.id||''}">
        ${u.avatar?`<img src="${imgU(u.avatar)}" style="width:26px;height:26px;border-radius:50%">`:''}
        <span>${esc(u.username||u.name||'')}</span>
        ${u.level ? (levelBadge(u.level) || '') : ''}</div>`).join(''));
      $$('#sResults [data-user]').forEach(x=>x.onclick=()=>{ closeSearch(); openUser(x.dataset.user); });
    }
    sOff+=items.length;
    if(items.length) box.insertAdjacentHTML('beforeend',`<div style="text-align:center;padding:16px">
      <button class="btn-ghost" onclick="loadSearch(false)">加载更多</button></div>`);
  }catch(e){ $('#searchBody').innerHTML=`<div class="notice">搜索失败：${esc(e.message)}</div>`; }
}

/* ── 扫码登录 ─────────────────────────────────────── */
let qrTimer=null;
async function openLogin(){
  $('#loginModal').classList.add('show');
  /* 统一走网页端扫码：PC 客户端那套 cookie 与网页不通用，
     而且只影响 /heyboxpc/* 那几个接口，这里不再提供。 */
  loginApp = 'web';
  await refreshQr();
}
function closeLogin(){ $('#loginModal').classList.remove('show'); clearInterval(qrTimer); qrTimer=null; }

/* 登录二维码：app='web' 是网页/App 扫码，app='pc' 是 PC 客户端专用（换来的是
   /heyboxpc/* 那套 cookie，两者不通用，所以分开登） */
let loginApp = 'web';
async function refreshQr(){
  clearInterval(qrTimer);
  $('#qrWrap').innerHTML='<div class="qr-skeleton"></div>';
  $('#loginStatus').textContent='正在获取二维码…';
  const sub = $('#loginSub');
  if (sub) sub.textContent = loginApp === 'pc'
    ? 'PC 客户端专用码，扫码后解锁游戏库 / 消息 / 好友等接口'
    : '用小黑盒 App 扫描二维码';
  try{
    const d=await get('/api/qr' + (loginApp==='pc' ? '?app=pc' : ''));
    if(!d.ok){ $('#loginStatus').textContent='取码失败：'+(d.msg||'未知错误'); return; }
    $('#qrWrap').innerHTML=`<img src="${d.image}" alt="登录二维码">`;
    $('#loginStatus').textContent=`请用小黑盒 App 扫码（${d.expire} 秒内有效）`;
    let left=d.expire;
    qrTimer=setInterval(async()=>{
      left-=2;
      try{
        const s=await get('/api/qrstate');
        if(s.state==='ok'){
          clearInterval(qrTimer); qrTimer=null;
          if (s.app==='pc'){
            /* 扫完不能直接当成功——服务端有时会给一个无效 cookie，
               必须马上验证 /heyboxpc 认不认 */
            $('#loginStatus').textContent='正在验证 PC 授权…';
            try{
              const v = await get('/api/pcverify');
              if (v.ok){
                toast('PC 授权成功');
                $('#loginStatus').textContent='PC 授权成功，好友 / 会话 / 游戏库已解锁';
                $('#loginPc').hidden = true;
                setTimeout(()=>{ try{ refreshMe(); }catch(e){} }, 900);
              } else {
                $('#loginStatus').innerHTML =
                  'PC 授权未生效：' + (v.msg||'cookie 无效') +
                  '<br><span style="color:var(--text-3)">请刷新二维码重新扫一次</span>';
                toast('PC 授权未生效');
              }
            }catch(e){
              $('#loginStatus').textContent='验证失败：'+e.message;
            }
            return;
          }
  /* 网页登录成功：直接关弹窗刷新。PC 授权那套已取消，
     不能再因为 pc_logged_in=false 而卡在弹窗里不动。 */
  $('#loginStatus').textContent='登录成功，正在刷新…';
  await refreshMe();
  clearInterval(qrTimer); qrTimer = null;
  toast('登录成功');
  setTimeout(()=>{
    closeLogin(); refreshMe(); try{ resetFavour(); }catch(e){}   /* 不整页刷新，帖子列表保持不动 */
    const pp = window.__pendingPost; window.__pendingPost = null;
    if (pp){ setTimeout(()=>{ try{ openPost(pp); }catch(e){} }, 400); }   /* 登录前点的那篇帖子自动打开 */
  }, 600);
  return;
        }
        if(s.state==='scanned'){ $('#loginStatus').textContent='已扫码，请在手机上确认'; return; }
        if(s.state==='expired'||left<=0){
          clearInterval(qrTimer); qrTimer=null;
          $('#loginStatus').textContent='二维码已过期，请刷新';
          return;
        }
        const extra = s.raw_error ? `［${s.raw_error}］` : '';
        $('#loginStatus').textContent=`等待扫码…（剩 ${Math.max(left,0)} 秒）${extra}`;
      }catch(e){}
    }, 2000);
  }catch(e){
    $('#loginStatus').textContent='取码失败：'+e.message;
  }
}

/* 账号菜单里的 PC 登录状态：只显示状态，验证按钮点了才真去打一次 */
function renderPcState(logged){
  const box = $('#amPcState');
  if (!box) return;
  if (!logged){ box.hidden = true; return; }
  box.hidden = false;
  box.className = 'am-pcstate';
  box.innerHTML = '<span class="dot"></span><span>PC 客户端已登录</span>' +
    '<button id="amPcVerify">验证</button>';
  const b = box.querySelector('#amPcVerify');
  if (b) b.onclick = async (e) => {
    e.stopPropagation();
    b.disabled = true; b.textContent = '验证中…';
    try{
      const v = await get('/api/pcverify');
      box.className = 'am-pcstate ' + (v.ok ? 'on' : 'warn');
      box.innerHTML = '<span class="dot"></span><span>' +
        (v.ok ? 'PC 接口可用' : (v.msg || 'cookie 无效')) + '</span>';
    }catch(err){
      box.className = 'am-pcstate warn';
      box.innerHTML = '<span class="dot"></span><span>验证失败</span>';
    }
  };
}

async function refreshMe(){
  try{
    const s = await get('/api/status');
    me = { logged: !!s.logged_in, uid: s.heybox_id || '', name: s.nickname || '' };
    renderPcState(!!s.pc_logged_in);
    const acct = document.querySelector('#acct');
    if (me.logged){
      acct.className = 'account';
      acct.innerHTML = '<span class="av"><svg class="ic"><use href="#i-user"/></svg></span>';
      /* ── 账号卡片：定位 / 打开 / 关闭 ── */
      const positionAcctMenu = () => {
        const menu = document.querySelector('#acctMenu');
        if (!menu) return;
        const host = menu.offsetParent || document.querySelector('.tb-right');
        if (host){
          const hr = host.getBoundingClientRect();
          const ar = acct.getBoundingClientRect();
          const mw = menu.offsetWidth || 352;
          const vw = document.documentElement.clientWidth || window.innerWidth;
          const centerX = ar.left + ar.width / 2;
          let left = centerX - mw / 2;
          left = Math.max(8, Math.min(left, vw - mw - 8));
          menu.style.right = Math.round(hr.right - (left + mw)) + 'px';
          menu.style.transformOrigin = 'top center';
        }
      };
      let acctCloseTimer = null;
      const cancelAcctClose = () => { if (acctCloseTimer){ clearTimeout(acctCloseTimer); acctCloseTimer = null; } };
      const openAcctMenu = () => {
        cancelAcctClose();
        const menu = document.querySelector('#acctMenu');
        if (!menu) return;
        positionAcctMenu();
        if (!menu.classList.contains('show')){
          menu.classList.add('show');
          syncThemeThumb();
        }
        loadSteamCard();
      };
      const closeAcctMenu = () => {
        const menu = document.querySelector('#acctMenu');
        if (menu) menu.classList.remove('show');
      };
      const scheduleAcctClose = () => {
        cancelAcctClose();
        acctCloseTimer = setTimeout(closeAcctMenu, 320);
      };

      acct.onclick = (e) => {
        e.stopPropagation();
        const menu = document.querySelector('#acctMenu');
        if (menu && menu.classList.contains('show')) closeAcctMenu();
        else openAcctMenu();
      };

      /* ── Steam 展柜（预取 + 缓存，打开菜单即刻可见） ── */
      const steamCache = window.__steamCard || (window.__steamCard = { data: null, video: '', at: 0, task: null });
      const fetchSteamAll = () => {
        if (steamCache.task) return steamCache.task;
        steamCache.task = (async () => {
          try{
            const d2 = await get('/api/steamoverview?userid=' + encodeURIComponent(me.uid || ''), 15000);
            let video = '';
            const eq = (d2 && d2.equipped) || {};
            const rawEq = eq.mini_webm || eq.bg_webm || eq.mini_mp4 || eq.bg_mp4 || '';
            if (rawEq) video = mediaU(rawEq);
            const sid = (d2 && d2.profile && d2.profile.steam_id) || '';
            if (!video && sid){
              try{
                const vb = await get('/api/steambg?steam_id=' + encodeURIComponent(sid), 10000);
                if (vb && vb.status === 'ok'){
                  const raw = vb.webm || vb.mp4 || '';
                  if (raw) video = mediaU(raw);
                }
              } catch (e){}
            }
            steamCache.data = d2; steamCache.video = video; steamCache.at = Date.now();
          } catch (e){
            steamCache.task = null;
            return null;
          }
          return steamCache;
        })();
        return steamCache.task;
      };

      const renderSteamCard = (d2, bgVideo) => {
        const host2 = document.querySelector('#amSteam');
        if (!host2) return;
        if (!d2 || d2.status !== 'ok' || !d2.profile){ host2.hidden = true; return; }
        const pf = d2.profile, ov = arr(d2.overview);
        const bg = pf.head_image ? imgU(pf.head_image) : '';
        const cell = k => {
          const o = ov.find(x => x.key === k) || {};
          return '<div class="cell"><b>' + esc(String(o.value || 0)) + '</b>' +
            '<span>' + esc(String(o.desc || '')) + '</span></div>';
        };
        host2.innerHTML =
          '<div class="ams-banner"' + (bg ? ' style="background-image:url(' + esc(bg) + ')"' : '') + '>' +
            (bgVideo ? '<video class="ams-bgvid" src="' + esc(bgVideo) +
              '" autoplay muted loop playsinline preload="auto" onerror="this.remove()"></video>' : '') +
            '<div class="ams-id">' +
              '<span class="av">' +
                '<img class="av-img" src="' + imgU(pf.animated_avatar || pf.avatar || '') + '" alt="" onerror="imgFallback(this)">' +
                (((d2.equipped || {}).frame_img || pf.frame)
                  ? '<img class="av-frame" src="' + (((d2.equipped || {}).frame_img)
                      ? (d2.equipped.frame_img) : imgU(pf.frame)) + '" alt="" onerror="this.remove()">' : '') +
              '</span>' +
              '<span class="nm">' + esc(String(pf.name || '')) + '</span>' +
              '<span class="lv" title="Steam 等级">' +
                '<svg viewBox="0 0 24 24" aria-hidden="true">' +
                  '<defs><linearGradient id="amsLvG" x1="0" y1="0" x2="0" y2="1">' +
                    '<stop offset="0%" stop-color="#ff7a92"/>' +
                    '<stop offset="100%" stop-color="#d81b46"/>' +
                  '</linearGradient></defs>' +
                  '<polygon points="12,1.4 22.1,7.2 22.1,16.8 12,22.6 1.9,16.8 1.9,7.2" ' +
                    'fill="rgba(216,27,70,.16)" stroke="url(#amsLvG)" stroke-width="2" stroke-linejoin="round"/>' +
                '</svg>' +
                '<b class="lv-num">' + esc(String(pf.level || 0)) + '</b>' +
              '</span>' +
              '<span class="st">离线</span>' +
            '</div>' +
            '<span class="ams-next">›</span>' +
            '<div class="ams-stats">' + cell('worth') + cell('time') + cell('count') + '</div>' +
            '<div class="ams-games">' +
              (arr(d2.friends).length
                ? arr(d2.friends).slice(0, 8).map(x => '<span class="g fr" title="' + esc(String(x.name || '')) + '">' +
                    (x.avatar ? '<img src="' + imgU(x.avatar) + '" alt="" onerror="imgFallback(this)">' : '') +
                    '</span>').join('')
                : '<span class="g ph">?</span>') +
              '<span class="g ph">?</span><span class="g ph">?</span>' +
            '</div>' +
          '</div>';
        host2.hidden = false;
      };

      const loadSteamCard = () => {
        const host2 = document.querySelector('#amSteam');
        if (!host2) return;
        /* 已有缓存（预取或上次打开）→ 立刻渲染，不阻塞 */
        if (steamCache.data){
          renderSteamCard(steamCache.data, steamCache.video);
          return;
        }
        if (host2.dataset.skeleton !== '1'){
          host2.dataset.skeleton = '1';
          host2.innerHTML = '<div class="ams-banner ams-skel">' +
            '<div class="sk-row sk-av"></div><div class="sk-row sk-nm"></div>' +
            '<div class="sk-row sk-stats"></div></div>';
          host2.hidden = false;
        }
        fetchSteamAll().then(c => { if (c && c.data) renderSteamCard(c.data, c.video); });
      };
      /* 登录后空闲时预取，等真正打开菜单时就是「零等待」 */
      setTimeout(() => { if (me.uid) fetchSteamAll(); }, 1200);
      window.__prefetchSteamCard = fetchSteamAll;
      /* 点头像 / 昵称：打开自己的资料页（关掉下拉菜单） */
      (() => {
        const menu = document.querySelector('#acctMenu');
        const av = menu && menu.querySelector('.am-av');
        const nm = menu && menu.querySelector('.am-name');
        const go = (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (menu) menu.classList.remove('show');
          if (me.uid && typeof openUser === 'function') openUser(String(me.uid));
        };
        if (av) { av.onclick = go; av.title = '查看我的资料'; }
        if (nm) { nm.onclick = go; nm.title = '查看我的资料'; }
      })();

      const amName = document.querySelector('#amName');
      const amUid = document.querySelector('#amUid');
      if (amName) amName.textContent = me.name || me.uid || '—';
      if (amUid) amUid.textContent = me.uid ? ('ID: ' + me.uid) : '';

      /* 个人卡片补齐「资料页里有的一切」：认证徽章、等级、签名、
         勋章说明、关注数 / 粉丝数。数据走 /api/user + /api/userfollow。 */
      (async () => {
        if (!me.uid) return;
        let ad = null, fcnt = {};
        try {
          const [du, df] = await Promise.all([
            get('/api/user?userid=' + encodeURIComponent(me.uid), 12000).catch(() => null),
            get('/api/userfollow?userid=' + encodeURIComponent(me.uid), 12000).catch(() => null)
          ]);
          const r = (du && du.result) || {};
          ad = r.account_detail || r.detail || r || null;
          /* 真实的关注/粉丝数在 /api/userfollow 的 cnt 里
             （cnt.follow_num / cnt.fan_num），
             和资料页取的是同一个字段，别再读 account_detail 了。 */
          fcnt = (df && df.cnt) || {};
        } catch(e){}
        if (!ad) return;
        const $id = (x) => document.getElementById(x);

        /* 等级 */
        const lvEl = $id('amLv');
        const lv = (ad.level_info && ad.level_info.level) || ad.level || 0;
        if (lvEl && lv){
          lvEl.hidden = false;
          lvEl.innerHTML = (typeof levelBadge === 'function' ? (levelBadge(lv) || '') : '') ||
                           ('Lv.' + lv);
        }

        /* 认证徽章：和卡片/详情页/资料页同一套判断 */
        const certEl = $id('amCert');
        if (certEl){
          const got = arr(ad.medals).filter(m => m && Number(m.achieved) === 1 && m.img_url);
          const bd = got.find(m => Number(m.medal_id) === 31) || got[0];
          if (bd){
            certEl.hidden = false;
            certEl.innerHTML = '<img src="' + imgU(bd.img_url) + '" alt="" title="' +
              esc(bd.name || '') + '" onerror="imgFallback(this)">';
          }
        }

        /* 签名 + IP 属地 */
        const signEl = $id('amSign');
        if (signEl){
          const sig = (ad.signature || '').trim();
          if (sig){ signEl.hidden = false; signEl.textContent = sig; }
        }

        /* 勋章说明（取没拿到认证时的第一个已获得勋章） */
        const metaEl = $id('amMeta');
        if (metaEl){
          const got = arr(ad.medals).filter(m => m && Number(m.achieved) === 1 && m.img_url);
          const bd = got.find(m => Number(m.medal_id) === 31) || got[0];
          const ip = String(ad.ip_location || '').replace(/^IP[:：]\s*/, '');
          if (bd && (bd.name || ip)){
            metaEl.hidden = false;
            metaEl.textContent = [bd.name, ip].filter(Boolean).join(' · ');
          } else if (ip){
            metaEl.hidden = false;
            metaEl.textContent = ip;
          }
        }

        /* 关注 / 粉丝 */
        const statsEl = $id('amStats');
        const fCount = fcnt.follow_num != null ? fcnt.follow_num
                     : (fcnt.friends_count != null ? fcnt.friends_count : ad.friends_count);
        const fanCount = fcnt.fan_num != null ? fcnt.fan_num
                     : (fcnt.follower_count != null ? fcnt.follower_count : ad.follower_count);
        if (statsEl && (fCount != null || fanCount != null)){
          statsEl.hidden = false;
          const fa = $id('amFollow'), fn = $id('amFans');
          if (fa) fa.textContent = String(fCount != null ? fCount : 0);
          if (fn) fn.textContent = String(fanCount != null ? fanCount : 0);
        }
      })();
      jsLog('acct-bound onclick=' + (typeof acct.onclick));
      get('/api/avatar?userid=' + encodeURIComponent(me.uid)).then(a => {
        if (a && a.avatar){
          const url = '/img?url=' + encodeURIComponent(a.avatar);
          const av = acct.querySelector('.av');
          if (av) av.innerHTML = '<img src="' + url +
            '" alt="" style="width:100%;height:100%;object-fit:cover">';
          const amAv = document.querySelector('#acctMenu .am-av');
          if (amAv) amAv.innerHTML = '<img src="' + url + '" alt="">';
        }
      }).catch(() => {});
    } else {
      acct.className = 'account anon';
      acct.innerHTML = '<span class="av"><svg class="ic"><use href="#i-user"/></svg></span>'
        
      acct.onclick = (e) => { e.stopPropagation(); openLogin(); };
    }
    const ls = document.querySelector('#loginState');
    if (ls) ls.textContent = me.logged ? ('已登录 ' + (me.name || me.uid)) : '未登录';
    const lr = document.querySelector('#logoutRow');
    if (lr) lr.style.display = me.logged ? 'flex' : 'none';
    const lb = document.querySelector('#loginBtn');
    if (lb) lb.style.display = me.logged ? 'none' : 'inline-flex';
  }catch(e){
    const acct = document.querySelector('#acct');
    acct.className = 'account anon';
    acct.innerHTML = '<span class="av"><svg class="ic"><use href="#i-user"/></svg></span>';
  }
}

/* ── 每日信息差日报（实时，只收 24h 内的帖子） ───────── */
let dailyTimer = null;
let dlyData = null;
let dlyChan = 'pick';

const DLY_KIND_LABEL = { freebie: '免费', deal: '好价', news: '新闻', info: '资讯' };
const DLY_KIND_CLASS = { freebie: 'free', deal: 'deal', news: 'news', info: 'info' };
const DLY_OBTAIN_LABEL = { free: '直接领取', conditional: '有条件', lottery: '抽奖', trial: '试用', promo: '推广', paid: '需付费' };
const DLY_FRICTION_LABEL = { card: '需绑卡', auto_renew: '自动续费', realname: '需实名', edu: '学生认证', ship: '需邮寄', invite: '需拉新' };

function dlyTs(v){
  if (!v) return 0;
  if (typeof v === 'number') return v * 1000;
  const t = Date.parse(v);
  return isFinite(t) ? t : 0;
}
function dlyWhen(it){
  const ex = dlyTs(it.expires_at);
  if (ex && ex > Date.now()){
    const h = Math.round((ex - Date.now()) / 3600000);
    if (h < 24) return '还剩 ' + Math.max(1, h) + ' 小时';
    return '还剩 ' + Math.round(h / 24) + ' 天';
  }
  const t = dlyTs(it.published_at);
  if (!t) return '';
  const h = Math.round((Date.now() - t) / 3600000);
  if (h < 1) return '刚刚';
  if (h < 24) return h + ' 小时前';
  return Math.round(h / 24) + ' 天前';
}
function dlyBtnLabel(it){
  if (it.kind === 'freebie') return '领取 →';
  if (it.kind === 'deal') return '看详情 →';
  return '看原文 →';
}
function dlyOpen(it){
  if (!it) return;
  if (it.url){ rkOpenExt(it.url); return; }
  if (it.post_id){ openPost(it.post_id); return; }
}
function dlyMeta(it){
  const parts = [];
  if (it.source) parts.push(it.source);
  const w = dlyWhen(it);
  if (w) parts.push(w);
  const ob = DLY_OBTAIN_LABEL[it.obtain];
  if (ob) parts.push(ob);
  return parts.join(' · ');
}
function dlyFriHTML(it){
  const fr = arr(it.friction);
  return fr.map(f => '<em class="dlyx-fri">' + esc(DLY_FRICTION_LABEL[f] || f) + '</em>').join('');
}
function dlyRowHTML(it){
  const k = DLY_KIND_CLASS[it.kind] || 'info';
  return '<div class="dlyx-row" data-id="' + esc(it.id) + '">' +
    '<span class="dlyx-k k-' + k + '">' + (DLY_KIND_LABEL[it.kind] || '资讯') + '</span>' +
    '<div class="dlyx-rt"><b>' + esc(it.title) + '</b><span>' + esc(dlyMeta(it)) + dlyFriHTML(it) + '</span></div>' +
    '<span class="dlyx-rb">' + dlyBtnLabel(it) + '</span>' +
  '</div>';
}

async function renderDailyPage(box){
  if (dailyTimer){ clearInterval(dailyTimer); dailyTimer = null; }
  dlyChan = 'pick';
  box.innerHTML =
    '<div class="dlyx">' +
      '<header class="dlyx-head">' +
        '<div class="dlyx-hl"><h1 class="dlyx-title">每日速递</h1><span class="dlyx-date" id="dlyxDate"></span></div>' +
        '<button class="dlyx-refresh" id="dlyxRefresh"><span>⟳</span><em>刷新</em></button>' +
      '</header>' +
      '<p class="dlyx-sub" id="dlyxSub">每天 3 分钟，看完今天值得做的事 · 正在整理…</p>' +
      '<div id="dlyxBody"><div class="dlyx-skel"></div></div>' +
      '<footer class="dlyx-foot">每 30 分钟更新 · 数据来自 小黑盒 / Epic / Steam / 公开接口</footer>' +
    '</div>';

  const bodyEl = box.querySelector('#dlyxBody');
  const subEl = box.querySelector('#dlyxSub');
  const dateEl = box.querySelector('#dlyxDate');
  const btn = box.querySelector('#dlyxRefresh');

  const draw = (d) => {
    dlyData = d;
    const items = arr(d.items);
    const cnt = d.counts || {};
    const now = new Date();
    const t = d.generated_at ? new Date(d.generated_at * 1000) : now;
    const hhmm = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
    const wd = ['周日','周一','周二','周三','周四','周五','周六'][now.getDay()];
    dateEl.textContent = (now.getMonth() + 1) + '月' + now.getDate() + '日 ' + wd;
    subEl.innerHTML = '每天 3 分钟，看完今天值得做的事 · <b>' + (cnt.total != null ? cnt.total : items.length) + '</b> 条可执行 · 更新于 ' + hhmm;
    if (d.msg) subEl.innerHTML += ' · <span class="dlyx-warn">' + esc(d.msg) + '</span>';

    if (!items.length){
      bodyEl.innerHTML = '<div class="dlyx-empty">今天还没有筛出可执行的内容，过一会儿再刷新</div>';
      return;
    }

    const hero = items.find(x => x.kind === 'freebie') || items[0];
    const quicks = items.filter(x => x.id !== hero.id).slice(0, 4);
    const hk = DLY_KIND_CLASS[hero.kind] || 'info';

    const heroHtml =
      '<section class="dlyx-hero">' +
        '<div class="dlyx-big" data-id="' + esc(hero.id) + '">' +
          '<span class="dlyx-big-tag">今日头条 · ' + (DLY_KIND_LABEL[hero.kind] || '资讯') + '</span>' +
          '<h2>' + esc(hero.title) + '</h2>' +
          '<p>' + esc(hero.summary || '') + '</p>' +
          '<span class="dlyx-go">' + dlyBtnLabel(hero) + '</span>' +
        '</div>' +
        '<div class="dlyx-side">' +
          '<h3>今日快讯</h3>' +
          quicks.map(q => {
            const k = DLY_KIND_CLASS[q.kind] || 'info';
            return '<div class="dlyx-qi" data-id="' + esc(q.id) + '">' +
              '<i class="k-' + k + '"></i>' +
              '<div><b>' + esc(q.title) + '</b><span>' + esc((q.source || '') + (dlyWhen(q) ? ' · ' + dlyWhen(q) : '')) + '</span></div>' +
            '</div>';
          }).join('') +
        '</div>' +
      '</section>';

    const chans = [['pick','今日精选'],['freebie','真福利'],['deal','好价'],['news','新闻资讯'],['all','全部']];
    const chanHtml = '<div class="dlyx-chan">' + chans.map(([k, n]) =>
      '<span class="dlyx-c' + (k === dlyChan ? ' on' : '') + '" data-c="' + k + '">' + n + '</span>').join('') + '</div>';

    bodyEl.innerHTML = heroHtml + chanHtml + '<div class="dlyx-list" id="dlyxList"></div>';

    const tabsEl = bodyEl.querySelector('.dlyx-chan');
    try { iosBind(tabsEl, { active: '.on' }); } catch(e){}

    const listEl = bodyEl.querySelector('#dlyxList');
    const fillList = () => {
      let list = arr(dlyData && dlyData.items);
      if (dlyChan === 'pick') list = list.slice(0, 16);
      else if (dlyChan !== 'all') {
        if (dlyChan === 'news') list = list.filter(x => x.kind === 'news' || x.kind === 'info');
        else list = list.filter(x => x.kind === dlyChan);
      }
      list = list.filter(x => x.id !== hero.id);
      listEl.innerHTML = list.length ? list.map(dlyRowHTML).join('') : '<div class="dlyx-mempty">这个频道今天还没有内容</div>';
      const byId = {};
      arr(dlyData && dlyData.items).forEach(x => { byId[x.id] = x; });
      listEl.querySelectorAll('.dlyx-row').forEach(r => {
        r.onclick = () => dlyOpen(byId[r.dataset.id]);
      });
    };
    fillList();
    tabsEl.querySelectorAll('.dlyx-c').forEach(t => {
      t.onclick = () => {
        if (dlyChan === t.dataset.c) return;
        dlyChan = t.dataset.c;
        tabsEl.querySelectorAll('.dlyx-c').forEach(x => x.classList.toggle('on', x === t));
        fillList();
      };
    });
    bodyEl.querySelectorAll('.dlyx-big, .dlyx-qi').forEach(el => {
      const it = items.find(x => x.id === el.dataset.id);
      if (it) el.onclick = () => dlyOpen(it);
    });
  };

  const load = async (force) => {
    if (btn) btn.disabled = true;
    try {
      const d = await get('/api/daily' + (force ? '?force=1' : ''), 240000);
      draw(d);
    } catch (e){
      bodyEl.innerHTML = '<div class="dlyx-empty">加载失败：' + esc(e.message) + '</div>';
    }
    if (btn) btn.disabled = false;
  };

  if (btn) btn.onclick = () => load(true);
  await load(false);
}

/* ── 游戏榜单（iOS 风格 · 重做版） ─────────────────────
   结构：标题行（大标题 + 筛选入口）
        平台分段控件 + 排序 pill（一行，可横滑）
        TOP 3 大卡（宽屏三列 / 窄屏单列）
        其余名次紧凑行（宽屏两列）
   筛选收进底部面板，避免顶部堆三排控件。 */
let rkSort = 'popular', rkPlat = 'pc';
let rkPrice = [], rkTag = [], rkDisc = [], rkScore = [];
let rkMenuEl = null;

const RK_ICONS = {
  pc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="2.5" y="4" width="19" height="12.5" rx="2"/><path d="M9 20h6M12 16.5V20"/></svg>',
  xbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M6.4 6.6c3 2 8.2 7.2 10.6 10.8M17.6 6.6c-3 2-8.2 7.2-10.6 10.8"/></svg>',
  ps4: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 3.5 20.5 18.5H3.5L12 3.5Z"/><path d="M8.6 12.6h6.8M12 18.5v-3"/></svg>',
  switch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="3" y="4" width="8" height="16" rx="4"/><rect x="13" y="4" width="8" height="16" rx="4"/><circle cx="7" cy="9" r="1.2"/><circle cx="17" cy="15" r="1.2"/></svg>',
};
const RK_CHEV = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.6 6 7.6 9 4.6"/></svg>';

function rkRegionSign(r){
  if (!r) return '¥';
  if (/香港|HK/i.test(r)) return 'HK$';
  if (/台湾|TW/i.test(r)) return 'NT$';
  if (/日本|JP/i.test(r)) return 'JP¥';
  if (/美国|US/i.test(r)) return '$';
  if (/韩国|KR/i.test(r)) return '₩';
  if (/英国|UK/i.test(r)) return '£';
  return r + ' ';
}
function rkCloseMenu(){ if (rkMenuEl){ rkMenuEl.remove(); rkMenuEl = null; } }
document.addEventListener('click', rkCloseMenu);
window.addEventListener('scroll', rkCloseMenu, true);

/* 通用下拉（挂在 body，避免被 overflow 裁掉） */
function rkOpenMenu(anchor, items, curKey, onPick){
  const same = rkMenuEl && rkMenuEl.dataset.anchor === (anchor.dataset.anchorId || '');
  rkCloseMenu();
  if (same) return;
  const el = document.createElement('div');
  el.className = 'rk-menu-portal';
  el.dataset.anchor = anchor.dataset.anchorId || '';
  el.innerHTML = items.map(it =>
    '<div class="it' + (String(it.key) === String(curKey) ? ' on' : '') +
    '" data-k="' + esc(it.key) + '">' + esc(it.desc || it.key) + '</div>').join('');
  document.body.appendChild(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth, h = el.offsetHeight;
  const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
  let top = r.bottom + 6;
  if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
  el.style.left = Math.round(left) + 'px';
  el.style.top = Math.round(top) + 'px';
  el.querySelectorAll('.it').forEach(node => {
    node.onclick = (ev) => { ev.stopPropagation(); rkCloseMenu(); onPick(node.dataset.k); };
  });
  rkMenuEl = el;
}

/* 人数缩写：128399 → 12.8万 */
function rkNum(n){
  n = Number(n) || 0;
  if (!n) return '';
  if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '亿';
  if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '万';
  return String(n);
}
/* 周在线涨跌：-0.0038 → ↓0.4% */
function rkTrend(v){
  const n = Number(v) || 0;
  if (!n) return '';
  const pct = Math.abs(n * 100);
  if (pct < 0.1) return '';
  const dir = n > 0 ? 'up' : 'down';
  const txt = (n > 0 ? '+' : '-') + pct.toFixed(1).replace(/\.0$/, '') + '%';
  return '<i class="rkx-trend ' + dir + '">' + txt + '</i>';
}

/* 接口的评分筛选会把「无评分」的游戏也塞进来，这里再兜一次底 */
function rkSane(list){
  const hasScore = rkScore.length > 0;
  const lo = hasScore ? parseInt(rkScore[0], 10) : null;
  return (list || []).filter(x => {
    if (hasScore){
      const sc = Number(x.score);
      if (!isFinite(sc) || !x.score) return false;
      if (!(sc >= lo && sc < lo + 1)) return false;
    }
    if (rkPrice.length){
      const cur = String(x.price || '');
      const free = x.is_free || cur === '' || cur === '0';
      const disc = Number(x.discount) || 0;
      if (rkPrice.includes('free') && !free) return false;
      if (rkPrice.includes('discount') && !(disc > 0)) return false;
      if ((rkPrice.includes('lowest_price') || rkPrice.includes('new_lowest')) && String(x.is_lowest) !== '1') return false;
    }
    if (rkDisc.length){
      const want = rkDisc.map(v => parseInt(v, 10) * 10);
      if (!want.includes(Number(x.discount) || 0)) return false;
    }
    return true;
  });
}

function rkScoreCls(v){ const n = Number(v) || 0; return n >= 9 ? 'hi' : n >= 8 ? 'mid' : 'low'; }

function rkPriceHTML(x, big){
  const cur = String(x.price || '');
  const init = String(x.initial || '');
  const off = Number(x.discount) || 0;
  const unit = rkRegionSign(x.region);
  if (x.is_free || cur === '0') return '<span class="rkx-price">免费</span>';
  if (!cur) return '<span class="rkx-nodata">暂无价格</span>';
  return '<span class="rkx-price">' + unit + esc(cur) + '</span>' +
    (off > 0 && init && init !== cur ? '<s class="rkx-old">' + unit + esc(init) + '</s>' : '') +
    (String(x.is_lowest) === '1' ? '<span class="rkx-tag">史低</span>' : '');
}

/* 第 1–3 名：大卡（展示全部字段） */
function rkHeroCard(x, idx){
  const cover = x.image ? imgU(x.image) : (x.icon ? imgU(x.icon) : '');
  const medal = idx === 1 ? 'gold' : idx === 2 ? 'silver' : 'bronze';
  const trend = rkTrend(x.week_change);
  const peak = rkNum(x.peak_max);
  const tags = arr(x.tags).slice(0, 3);
  const hey = x.heybox_price || {};
  const heyOff = Number(hey.discount) || 0;
  return '<article class="rkx-hero" data-appid="' + esc(x.appid) + '" data-sid="' + esc(x.steam_appid) +
      '" data-name="' + esc(x.name) + '">' +
      '<div class="rkx-hero-cover">' +
        (cover ? '<img src="' + cover + '" alt="" loading="lazy" onerror="imgFallback(this)">' : '') +
        '<span class="rkx-medal ' + medal + '">' + idx + '</span>' +
        (Number(x.discount) > 0 ? '<span class="rkx-off">-' + x.discount + '%</span>' : '') +
        (x.owned ? '<span class="rkx-own">已拥有</span>' : '') +
        (x.followed ? '<span class="rkx-fol">已关注</span>' : '') +
      '</div>' +
      '<div class="rkx-hero-body">' +
        '<h3 class="rkx-hero-title" title="' + esc(x.name) + '">' + esc(x.name) + '</h3>' +
        '<div class="rkx-meta">' +
          (x.online ? '<span>在线 ' + esc(String(x.online)) + '</span>' : '') +
          (x.follow ? '<span>关注 ' + fmtNum(x.follow) + '</span>' : '') +
          (peak ? '<span>峰值 ' + peak + '</span>' : '') +
        '</div>' +
        '<div class="rkx-meta2">' +
          (x.release_date ? '<span>' + (x.is_release ? '发售 ' : '预计 ') + esc(x.release_date) + '</span>' : '') +
          tags.map(t => '<span class="rkx-flag">' + esc(t) + '</span>').join('') +
        '</div>' +
        '<div class="rkx-hero-foot">' +
          '<div class="rkx-priceline">' + rkPriceHTML(x, true) + '</div>' +
          (x.score ? '<span class="rkx-score ' + rkScoreCls(x.score) + '">' + esc(String(x.score)) + '</span>'
                   : '<span class="rkx-score none">—</span>') +
        '</div>' +
      '</div>' +
    '</article>';
}

/* 第 4 名之后：紧凑行（关键字段一行带过） */
function rkRow(x, idx){
  const cover = x.image ? imgU(x.image) : (x.icon ? imgU(x.icon) : '');
  const trend = rkTrend(x.week_change);
  const peak = rkNum(x.peak_max);
  const bits = [];
  if (x.release_date) bits.push((x.is_release ? '发售 ' : '预计 ') + x.release_date);
  if (peak) bits.push('峰值 ' + peak);
  if (x.followed) bits.push('已关注');
  return '<div class="rkx-row" data-appid="' + esc(x.appid) + '" data-sid="' + esc(x.steam_appid) +
      '" data-name="' + esc(x.name) + '">' +
      '<span class="rkx-no">' + idx + '</span>' +
      (cover ? '<img class="rkx-thumb" src="' + cover + '" alt="" loading="lazy" onerror="imgFallback(this)">'
             : '<span class="rkx-thumb"></span>') +
      '<div class="rkx-info">' +
        '<div class="rkx-name">' + esc(x.name) + '</div>' +
        '<div class="rkx-priceline">' + rkPriceHTML(x) +
        '</div>' +
        (bits.length ? '<div class="rkx-sub2">' + bits.map(b => '<span>' + esc(b) + '</span>').join('') + '</div>' : '') +
      '</div>' +
      (x.score ? '<span class="rkx-score sm ' + rkScoreCls(x.score) + '">' + esc(String(x.score)) + '</span>'
               : '<span class="rkx-score sm none">—</span>') +
    '</div>';
}

function rkBindItems(root){
  root.querySelectorAll('[data-appid]').forEach(el => {
    el.onclick = () => openGame(el.dataset.appid, el.dataset.name, '', false, el.dataset.sid, 'game');
  });
}

/* ═══════════════════════════════════════════════════════════════
   V304 · 游戏榜单上方：Steam 特卖节日（当前 + 下一场，带封面）+ Epic 喜加一
   ═══════════════════════════════════════════════════════════════ */
/* ═══════════════════════════════════════════════════════════════
   V311 · 特卖节日（最近 3 个，季节特卖+主题游戏节混排）+ 节日表弹窗
        + 喜加一（全部按钮 + 全部弹窗：可领取/即将开始/往期）
   ═══════════════════════════════════════════════════════════════ */
const RK_SALES = [
  { name: '春季特卖', kind: 'sale', cls: 's', start: '2026-03-12T00:00:00', end: '2026-03-19T00:00:00', url: 'https://store.steampowered.com/sale/springsale2026' },
  { name: '新品节', kind: 'fest', cls: 'g3', start: '2026-06-15T00:00:00', end: '2026-06-22T00:00:00', url: 'https://store.steampowered.com/sale/nextfest' },
  { name: '夏季特卖', kind: 'sale', cls: 's', start: '2026-06-25T00:00:00', end: '2026-07-09T00:00:00', url: 'https://store.steampowered.com/sale/summersale2026' },
  { name: '秋季特卖', kind: 'sale', cls: 'a', start: '2026-10-01T00:00:00', end: '2026-10-08T00:00:00', url: 'https://store.steampowered.com/sale/autumnsale2026' },
  { name: '尖叫节', kind: 'fest', cls: 'g4', start: '2026-10-26T00:00:00', end: '2026-11-02T00:00:00', url: 'https://store.steampowered.com/sale/screamfest2026' },
  { name: '冬季特卖', kind: 'sale', cls: 'w', start: '2026-12-17T00:00:00', end: '2027-01-04T00:00:00', url: 'https://store.steampowered.com/sale/wintersale2025' },
  { name: '策略游戏节', kind: 'fest', cls: 'g1', start: '2027-01-11T00:00:00', end: '2027-01-18T00:00:00', url: 'https://store.steampowered.com/sale/strategyfest' },
  { name: '格斗游戏节', kind: 'fest', cls: 'g2', start: '2027-02-09T00:00:00', end: '2027-02-16T00:00:00', url: 'https://store.steampowered.com/sale/fightingfest' },
  { name: '新品节', kind: 'fest', cls: 'g3', start: '2027-02-22T00:00:00', end: '2027-03-01T00:00:00', url: 'https://store.steampowered.com/sale/nextfest' },
  { name: '视觉小说节', kind: 'fest', cls: 'g4', start: '2027-03-08T00:00:00', end: '2027-03-15T00:00:00', url: 'https://store.steampowered.com/sale/visualnovelfest' },
  { name: '春季特卖', kind: 'sale', cls: 's', start: '2027-03-11T00:00:00', end: '2027-03-18T00:00:00', url: 'https://store.steampowered.com/sale/springsale2027' },
  { name: '桌游节', kind: 'fest', cls: 'g1', start: '2027-04-12T00:00:00', end: '2027-04-19T00:00:00', url: 'https://store.steampowered.com/sale/tabletopfest' },
  { name: '解谜游戏节', kind: 'fest', cls: 'g2', start: '2027-05-10T00:00:00', end: '2027-05-17T00:00:00', url: 'https://store.steampowered.com/sale/puzzlefest' },
  { name: '竞速游戏节', kind: 'fest', cls: 'g3', start: '2027-06-07T00:00:00', end: '2027-06-14T00:00:00', url: 'https://store.steampowered.com/sale/racingfest' },
  { name: '夏季特卖', kind: 'sale', cls: 's', start: '2027-06-24T00:00:00', end: '2027-07-08T00:00:00', url: 'https://store.steampowered.com/sale/summersale2027' },
  { name: '秋季特卖', kind: 'sale', cls: 'a', start: '2027-10-01T00:00:00', end: '2027-10-08T00:00:00', url: 'https://store.steampowered.com/sale/autumnsale2027' },
];
function rkSaleAll(){
  const now = Date.now();
  return RK_SALES.map(s => {
    const st = new Date(s.start).getTime(), en = new Date(s.end).getTime();
    return { name: s.name, kind: s.kind, cls: s.cls, url: s.url, s: st, e: en, live: now >= st && now < en, past: now >= en };
  }).sort((a, b) => a.s - b.s);
}
function rkSaleFmt(t){ const d = new Date(t); return (d.getMonth() + 1) + '月' + d.getDate() + '日'; }
function rkDaysLeft(t){ return Math.max(0, Math.ceil((t - Date.now()) / 86400000)); }
function rkOpenExt(u){ if (!u) return; if (window.__openExternal) window.__openExternal(u); else window.open(u, '_blank'); }

function rkFestCard(x){
  const cd = x.live ? ('还剩 ' + rkDaysLeft(x.e) + ' 天') : (rkDaysLeft(x.s) + ' 天后开始');
  /* V313 · 主题游戏节用默认背景（官方纹理）；季节特卖才用季节原画/换色 */
  const cls = (x.kind === 'fest') ? 'def' : x.cls;
  /* V316 · 只有正在进行中的节日可点（其他未开始的不可点） */
  return '<div class="rkx-fc ' + cls + (x.live ? '' : ' off') + '"' + (x.live ? ' data-url="' + esc(x.url || '') + '"' : '') + '>' +
    (x.live ? '<span class="rkx-fc-b">正在进行</span>' : '') +
    '<div class="rkx-fc-in">' +
      '<div class="rkx-fc-nn">Steam ' + esc(x.name) + '</div>' +
      '<div class="rkx-fc-dd">' + rkSaleFmt(x.s) + ' – ' + rkSaleFmt(x.e) + '</div>' +
      '<div class="rkx-fc-cd">' + cd + '</div>' +
    '</div></div>';
}
/* 大卡：当前进行中的节日（冬季特卖用官方动态 webm 背景，其它季节用原画裁切） */
function rkFestBig(x){
  const cd = x.live ? ('还剩 ' + rkDaysLeft(x.e) + ' 天') : (rkDaysLeft(x.s) + ' 天后开始');
  const useVideo = (x.kind === 'sale' && x.cls === 'w');
  const bg = useVideo
    ? '<video class="rkx-fbig-v" src="/static/img/steam_bg.mp4" poster="/static/img/steam_page_bg.webp" autoplay muted loop playsinline preload="auto"></video>'
    : '';
  const cls = (x.kind === 'fest') ? 'def' : x.cls;
  return '<div class="rkx-fbig' + (useVideo ? '' : ' ' + cls) + '" data-url="' + esc(x.url || '') + '">' +
    bg +
    '<span class="rkx-fbig-b">' + (x.live ? '正在进行' : '即将开始') + '</span>' +
    '<div class="rkx-fbig-in">' +
      '<div class="rkx-fbig-nn">Steam ' + esc(x.name) + '</div>' +
      '<div class="rkx-fbig-dd">' + rkSaleFmt(x.s) + ' – ' + rkSaleFmt(x.e) + '</div>' +
      '<div class="rkx-fbig-cd">' + cd + '</div>' +
    '</div></div>';
}
function fillSaleFest(el){
  if (!el) return;
  const all = rkSaleAll();
  const live = all.find(x => x.live);
  const main = live || all.find(x => !x.past);
  const rest = all.filter(x => !x.past && x !== main).slice(0, 3);
  el.innerHTML = (main ? rkFestBig(main) : '') +
    (rest.length ? '<div class="rkx-fut-grid">' + rest.map(rkFestCard).join('') + '</div>' : '');
  el.querySelectorAll('.rkx-fbig, .rkx-fc').forEach(c => {
    if (c.dataset.url) c.onclick = () => rkOpenExt(c.dataset.url);
    else c.onclick = null;
  });
}
function rkStatusPill(x){
  if (x.live) return '<span class="rkx-st now">进行中</span>';
  if (x.past) return '<span class="rkx-st gone">已结束</span>';
  return '<span class="rkx-st soon">' + rkDaysLeft(x.s) + ' 天后</span>';
}
function openSaleCalendar(){
  const all = rkSaleAll();
  let tab = 'all';
  const w = document.createElement('div');
  w.className = 'rkx-mask';
  w.innerHTML = '<div class="rkx-modal">' +
    '<div class="rkx-modal-h"><b>节日表</b>' +
      '<div class="rkx-mtabs">' +
        '<span class="rkx-mtab on" data-t="all">全部</span>' +
        '<span class="rkx-mtab" data-t="soon">即将到来</span>' +
        '<span class="rkx-mtab" data-t="past">已结束</span></div>' +
      '<span class="rkx-modal-x">✕</span></div>' +
    '<div class="rkx-mlist"></div></div>';
  document.body.appendChild(w);
  const tabsEl = w.querySelector('.rkx-mtabs');
  const listEl = w.querySelector('.rkx-mlist');
  try { iosBind(tabsEl, { active: '.on' }); } catch(e){}
  const renderList = () => {
    const list = all.filter(x => tab === 'all' ? true : tab === 'soon' ? !x.past : x.past);
    listEl.innerHTML = list.length ? list.map(x =>
      '<div class="rkx-mrow' + (x.live ? '' : ' off') + '"' + (x.live ? ' data-url="' + esc(x.url || '') + '"' : '') + '>' +
      '<i class="rkx-dot ' + (x.kind === 'sale' ? (x.cls === 'w' ? 'w' : x.cls === 's' ? 's' : 'a') : 'u') + '"></i>' +
      '<span class="rkx-mname">Steam ' + esc(x.name) + '</span>' +
      '<span class="rkx-mdate">' + rkSaleFmt(x.s) + ' – ' + rkSaleFmt(x.e) + '</span>' +
      rkStatusPill(x) + '</div>').join('') : '<div class="rkx-mempty">没有符合条件的节日</div>';
    listEl.classList.remove('rkx-fade'); void listEl.offsetWidth; listEl.classList.add('rkx-fade');
    listEl.querySelectorAll('.rkx-mrow').forEach(r => {
      if (r.dataset.url) r.onclick = () => rkOpenExt(r.dataset.url); else r.onclick = null;
    });
  };
  tabsEl.querySelectorAll('.rkx-mtab').forEach(t => {
    t.onclick = () => {
      if (tab === t.dataset.t) return;
      tab = t.dataset.t;
      tabsEl.querySelectorAll('.rkx-mtab').forEach(x => x.classList.toggle('on', x === t));
      renderList();
    };
  });
  const xb = w.querySelector('.rkx-modal-x'); if (xb) xb.onclick = () => w.remove();
  w.onclick = (e) => { if (e.target === w) w.remove(); };
  renderList();
}

/* ── Epic 喜加一 ── */
function rkEpicTime(iso){
  const t = new Date(iso).getTime();
  if (!isFinite(t)) return '';
  const d = new Date(t);
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function rkEpicLeft(iso){
  const t = new Date(iso).getTime();
  if (!isFinite(t)) return '';
  const ms = t - Date.now();
  if (ms <= 0) return '已结束';
  const h = Math.floor(ms / 3600000);
  if (h < 24) return '剩余 ' + Math.max(1, h) + ' 小时';
  return '剩余 ' + Math.ceil(ms / 86400000) + ' 天';
}
function rkEpicHistGet(){
  try { const a = JSON.parse(localStorage.getItem('rkEpicHist') || '[]'); return Array.isArray(a) ? a : []; } catch(e){ return []; }
}
function rkEpicHistSave(a){ try { localStorage.setItem('rkEpicHist', JSON.stringify(a.slice(-80))); } catch(e){} }
function rkEpicCard(it, mode){
  const img = it.image || it.tall || '';
  const isPast = mode === 'past';
  const isUp = mode === 'up';
  const tag = isPast ? '已结束' : isUp ? '即将开始' : '限时免费';
  const sub = isPast ? ('结束于 ' + rkEpicTime(it.end)) : isUp ? (rkEpicTime(it.start) + ' 开始') : ('截止 ' + rkEpicTime(it.end) + ' · ' + rkEpicLeft(it.end));
  const btn = isPast ? '已结束' : isUp ? '未开始' : '领取';
  return '<div class="rkx-gcard' + (isUp ? ' up' : '') + (isPast ? ' past' : '') + '" data-url="' + esc(it.url || '') + '">' +
    '<div class="rkx-gpic">' + (img ? '<img src="' + esc(img) + '" loading="lazy" alt="">' : '') +
      '<span class="rkx-gtag">' + tag + '</span></div>' +
    '<div class="rkx-gbody">' +
      '<div class="rkx-gtitle">' + esc(it.title || '') + '</div>' +
      '<div class="rkx-gsub">' + sub + '</div>' +
      '<button class="rkx-gbtn' + (isPast || isUp ? ' ghost' : '') + '" type="button">' + btn + '</button>' +
    '</div></div>';
}
async function fillEpicFree(el){
  if (!el) return;
  el.innerHTML = '<div class="rkx-ggrid"><div class="rkx-plus-loading">加载中…</div></div>';
  let d = null;
  try { d = await get('/api/epicfree', 12000); } catch(e){}
  const cur = arr(d && d.current).map(x => Object.assign({ _mode: 'cur' }, x));
  const up = arr(d && d.upcoming).map(x => Object.assign({ _mode: 'up' }, x));
  window.__rkEpic = { cur, up };
  /* 本地往期记录：每次看到当前限免就存档，结束后可查 */
  const hist = rkEpicHistGet();
  const keyOf = x => String(x.slug || x.title || '');
  cur.forEach(x => {
    if (!hist.some(h => keyOf(h) === keyOf(x))) hist.push({ title: x.title, image: x.image, tall: x.tall, url: x.url, slug: x.slug, start: x.start, end: x.end });
  });
  rkEpicHistSave(hist);
  const now = Date.now();
  const past = hist.filter(h => h.end && new Date(h.end).getTime() < now)
    .map(h => Object.assign({ _mode: 'past' }, h))
    .sort((a, b) => new Date(b.end) - new Date(a.end));
  window.__rkEpicPast = past;
  const cards = cur.concat(up).slice(0, 4);
  if (!cards.length){
    el.innerHTML = '<div class="rkx-ggrid"><div class="rkx-plus-loading">暂时没有限免游戏…</div></div>';
    el.classList.remove('has');
    return;
  }
  el.classList.add('has');
  let snow = '';
  for (let i = 0; i < 16; i++) {
    snow += '<i style="left:' + ((i * 37) % 100) + '%;animation-duration:' + (6 + (i % 5) * 2) + 's;animation-delay:-' + (i % 7) + 's"></i>';
  }
  el.innerHTML = '<div class="rkx-plus-snow" aria-hidden="true">' + snow + '</div>' +
    '<div class="rkx-ggrid">' + cards.map(x => rkEpicCard(x, x._mode)).join('') + '</div>';
  /* V314 · 只有点「领取」按钮才跳转；卡片其它区域不跳 */
  el.querySelectorAll('.rkx-gcard').forEach(c => {
    const btn = c.querySelector('.rkx-gbtn');
    if (btn) btn.onclick = (ev) => {
      ev.stopPropagation();
      if (c.classList.contains('up') || c.classList.contains('past')) return;
      rkOpenExt(c.dataset.url);
    };
  });
  /* V317 · 官方 Epic 假日特卖横幅（content-service；失败用本地打包的官方图兜底） */
  try {
    const sd = await get('/api/epicsale', 12000).catch(() => null);
    const bu = sd && sd.banner;
    if (bu) el.style.backgroundImage = 'url("' + imgU(bu) + '"), url("/static/img/epic_banner.jpg")';
  } catch(e){}

}

async function renderRankPage(box){
  rkCloseMenu();
  let rkOffset = 0, rkDone = false, rkBusy = false;
  const PAGE = 30;
  const joinVals = a => { const v = a.filter(Boolean); return v.length ? (v.length === 1 ? v[0] + ',' + v[0] : v.join(',')) : ''; };
  const qs = (offset, limit) => {
    let u = '/api/gamerank?sort=' + encodeURIComponent(rkSort) + '&offset=' + (offset || 0) + '&limit=' + (limit || PAGE);
    if (rkPlat) u += '&platform=' + encodeURIComponent(rkPlat);
    if (rkPrice.length) u += '&price=' + encodeURIComponent(rkPrice.join(','));
    if (rkTag.length) u += '&tag=' + encodeURIComponent(rkTag[0]);
    if (rkDisc.length) u += '&disc=' + encodeURIComponent(joinVals(rkDisc));
    if (rkScore.length) { const v = parseInt(rkScore[0], 10); u += '&score=' + encodeURIComponent(v + ',' + Math.min(10, v + 1)); }
    return u;
  };

  box.innerHTML =
    '<div class="rkx">' +
      '<header class="rkx-head">' +
        '<div class="rkx-head-l">' +
          '<h2 class="rkx-title">游戏榜单</h2>' +
          '<p class="rkx-sub" id="rkxSub">加载中…</p>' +
        '</div>' +
      '</header>' +
      /* V311 · 特卖节日（标题 + 节日表按钮 + 最近 3 个）+ 喜加一 */
      '<div class="rkx-festwrap">' +
        '<div class="rkx-sect"><b>特卖节日</b><span class="rkx-calbtn" id="rkxCalBtn"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>节日表</span></div>' +
        '<div class="rkx-festgrid" id="rkxFest"></div>' +
      '</div>' +
      '<div class="rkx-pluswrap">' +
        '<div class="rkx-sect"><b>喜加一</b></div>' +
        '<div class="rkx-plus" id="rkxPlus"></div>' +
      '</div>' +
      '<div class="rkx-controls">' +
        '<div class="rkx-sorts" id="rkxSorts"></div>' +
      '</div>' +
      '<div class="rkx-filters" id="rkxFilters"></div>' +
      '<div class="rkx-top3" id="rkxTop3"></div>' +
      '<div class="rkx-list" id="rkxList"><div class="spinner"></div></div>' +
      '<div class="rkx-more" id="rkxMore"></div>' +
    '</div>';

  const sortsEl = box.querySelector('#rkxSorts');
  const festEl = box.querySelector('#rkxFest');
  const plusEl = box.querySelector('#rkxPlus');
  try { fillSaleFest(festEl); } catch(e){}
  try { const cb = box.querySelector('#rkxCalBtn'); if (cb) cb.onclick = openSaleCalendar; } catch(e){}
  try { fillEpicFree(plusEl); } catch(e){}
  const top3El = box.querySelector('#rkxTop3');
  const listEl = box.querySelector('#rkxList');
  const moreEl = box.querySelector('#rkxMore');
  const subEl = box.querySelector('#rkxSub');


  let first = null;
  try{ first = await get(qs(0, PAGE), 20000); }catch(e){}

  /* 排序 pill */
  const sorts = [];
  arr(first && first.sorts).forEach(x => { const sub = arr(x.data); sub.length ? sub.forEach(y => sorts.push(y)) : sorts.push(x); });
  const sortable = (rkPlat === 'pc' || rkPlat === '');
  if (!sortable) rkSort = 'popular';
  sortsEl.classList.toggle('disabled', !sortable);
  sortsEl.innerHTML = sorts.map(g =>
    '<button class="rkx-sort' + (g.key === rkSort ? ' on' : '') + '" data-k="' + esc(g.key) + '">' +
    esc(g.desc || g.key) + '</button>').join('');
  sortsEl.querySelectorAll('.rkx-sort').forEach(b => {
    b.onclick = () => {
      if (!sortable || rkSort === b.dataset.k) return;
      rkSort = b.dataset.k;
      sortsEl.querySelectorAll('.rkx-sort').forEach(x => x.classList.toggle('on', x.dataset.k === rkSort));
      clearTimeout(box.__rkxReloadTimer);
      box.__rkxReloadTimer = setTimeout(() => {
        try { (box.__rkxReload || (() => renderRankPage(box)))(); } catch(e){}
      }, 160);
    };
  });

  /* 内联筛选行（原来点右上角按钮才出来的那四组，改成一排 chip） */
  const filtersEl = box.querySelector('#rkxFilters');
  const fmap0 = {};
  arr(first && first.filters).forEach(f => { fmap0[f.key] = f; });
  const fdefs = [
    { label: '付费', src: 'filter_price', get: () => rkPrice, set: v => rkPrice = v, single: true },
    { label: '类型', src: 'filter_tag', get: () => rkTag, set: v => rkTag = v, single: true },
    { label: '折扣', src: 'filter_discount_range', get: () => rkDisc, set: v => rkDisc = v, single: true },
    { label: '评分', src: 'filter_score', get: () => rkScore, set: v => rkScore = v, single: true, drop: ['10'] },
  ];
  /* V300 · 按 A3：四行平铺分段（大边框轨道）+ 选中白底蓝边 + 滑块动画 */
  if (filtersEl){
    filtersEl.innerHTML = fdefs.map((c, ci) => {
      const f = fmap0[c.src];
      if (!f) return '';
      const sel = c.get().map(String);
      const opts0 = arr(f.filters).filter(o => String(o.key) !== 'all' && !(c.drop || []).includes(String(o.key)));
      const opts = [{ key: '__all__', desc: '全部' }].concat(opts0);
      return '<div class="rkx-frow"><span class="rkx-flabel">' + esc(c.label) + '</span>' +
        '<div class="rkx-segtrack" data-ci="' + ci + '">' +
          opts.map(o => {
            const on = o.key === '__all__' ? !sel.length : sel.includes(String(o.key));
            return '<button class="rkx-seg' + (on ? ' on' : '') + '" data-k="' + esc(o.key) + '">' + esc(o.desc) + '</button>';
          }).join('') +
        '</div></div>';
    }).join('');
    filtersEl.querySelectorAll('.rkx-segtrack').forEach(track => {
      const ci = Number(track.dataset.ci);
      const c = fdefs[ci];
      if (!c) return;
      try { iosBind(track, { active: '.on' }); } catch(e){}
      track.querySelectorAll('.rkx-seg').forEach(b => {
        b.onclick = (ev) => {
          ev.stopPropagation();
          const k = b.dataset.k;
          const cur = c.get().map(String);
          if (k === '__all__') c.set([]);
          else if (c.single) c.set(cur[0] === k ? [] : [k]);
          else {
            const a2 = cur.slice();
            const i = a2.indexOf(k);
            i >= 0 ? a2.splice(i, 1) : a2.push(k);
            c.set(a2);
          }
          /* 就地切 .on（滑块有过渡动画），稍后再重绘榜单 */
          const sel2 = c.get().map(String);
          track.querySelectorAll('.rkx-seg').forEach(x => {
            const kk = x.dataset.k;
            x.classList.toggle('on', kk === '__all__' ? !sel2.length : sel2.includes(String(kk)));
          });
          /* V303 · 连点合并：60ms 内的多次点击只发最后一次 reload */
          clearTimeout(box.__rkxReloadTimer);
          box.__rkxReloadTimer = setTimeout(() => {
            try { (box.__rkxReload || (() => renderRankPage(box)))(); } catch(e){}
          }, 60);
        };
      });
    });
  }

  /* 副标题：排序 · 名次区间 */
  const fcount = rkPrice.length + rkTag.length + rkDisc.length + rkScore.length;

  let seen = new Set();
  const dedupe = (list) => (list || []).filter(x => {
    const k = String(x.appid || x.steam_appid || '');
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const firstList = dedupe(rkSane(arr(first && first.list)));
  subEl.textContent = firstList.length ? ('共 ' + firstList.length + ' 款在榜' + (fcount ? ' · ' + fcount + ' 项筛选' : '')) : '暂无结果';

  /* TOP 3 + 其余 */
  const top = firstList.slice(0, 3);
  const rest = firstList.slice(3);
  top3El.innerHTML = top.map((x, i) => rkHeroCard(x, i + 1)).join('');
  listEl.innerHTML = rest.length ? rest.map((x, i) => rkRow(x, i + 4)).join('')
    : (firstList.length ? '<div class="rkx-empty">后面没有了</div>' : '<div class="rkx-empty">没有符合条件的游戏</div>');
  rkBindItems(box);
  rkOffset = arr(first && first.list).length;   /* 按原始条数推进 */
  rkDone = !arr(first && first.list).length;
  moreEl.textContent = rkDone ? '' : '继续下滑看更多';
  if (!firstList.length && !rkDone) setTimeout(() => loadMore(), 60);

  /* V301 · 切换排序/筛选时不再整页重建（旧做法：innerHTML 清空 → 筛选条缩回去 + 页面闪白）。
     现在只刷新领奖台/列表区，筛选条与标签原地不动，滑块动画也能完整播完。 */
  let rkReloadSeq = 0;
  box.__rkxReload = async () => {
    const mySeq = ++rkReloadSeq;
    top3El.classList.add('rkx-is-out');
    listEl.classList.add('rkx-is-out');
    try {
      const d = await get(qs(0, PAGE), 20000).catch(() => null);
      /* 快速连点：只让最后一次请求落地，旧的直接丢弃（避免旧结果覆盖新结果） */
      if (mySeq !== rkReloadSeq) return;
      if (!box.isConnected || !d){
        top3El.classList.remove('rkx-is-out'); listEl.classList.remove('rkx-is-out');
        return;
      }
      seen = new Set();
      const list = dedupe(rkSane(arr(d && d.list)));
      const top = list.slice(0, 3);
      const rest = list.slice(3);
      top3El.innerHTML = top.map((x, i) => rkHeroCard(x, i + 1)).join('');
      listEl.innerHTML = rest.length ? rest.map((x, i) => rkRow(x, i + 4)).join('')
        : (list.length ? '<div class="rkx-empty">后面没有了</div>' : '<div class="rkx-empty">没有符合条件的游戏</div>');
      /* 逐张错峰淡入（高级感过渡） */
      [...top3El.children, ...listEl.children].forEach((el, i) => {
        try { el.style.animationDelay = Math.min(i * 16, 260) + 'ms'; } catch(e){}
      });
      rkBindItems(box);
      rkOffset = arr(d && d.list).length;
      rkDone = !arr(d && d.list).length;
      moreEl.textContent = rkDone ? '' : '继续下滑看更多';
      requestAnimationFrame(() => {
        /* 重新触发逐张动画（插入时父容器还是隐藏的，动画可能已跑完） */
        [...top3El.children, ...listEl.children].forEach(el => {
          try { el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; } catch(e){}
        });
        top3El.classList.remove('rkx-is-out');
        listEl.classList.remove('rkx-is-out');
      });
      if (!list.length && !rkDone) setTimeout(() => loadMore(), 60);
    } catch(e){
      top3El.classList.remove('rkx-is-out');
      listEl.classList.remove('rkx-is-out');
    }
  };

  /* iOS 滑动块 */
  try{ iosBind(sortsEl, { active: '.on' }); }catch(e){}


  /* 滚动加载：offset 按「接口原始条数」推进，
     过滤后这一页可能一条不剩 —— 那就接着翻下一��，直到接口真的返空。 */
  const loadMore = async () => {
    if (rkBusy || rkDone) return;
    rkBusy = true;
    moreEl.textContent = '加载中…';
    let shown = 0;
    for (let guard = 0; guard < 6; guard++){
      const d = await get(qs(rkOffset, PAGE), 20000).catch(() => null);
      const raw = arr(d && d.list);
      if (!raw.length){ rkDone = true; break; }          /* 接口真的没了 */
      const list = dedupe(rkSane(raw));
      if (list.length){
        listEl.insertAdjacentHTML('beforeend', list.map((x, i) => rkRow(x, rkOffset + i + 1)).join(''));
        rkBindItems(listEl);
        shown += list.length;
      }
      rkOffset += raw.length;
      if (shown >= 6) break;                              /* 够一屏了就停手 */
    }
    if (!rkDone && shown === 0){
      rkDone = true;
      moreEl.textContent = (rkPrice.length + rkTag.length + rkDisc.length + rkScore.length)
        ? '当前筛选下没有更多了' : '已经到底了';
    } else {
      moreEl.textContent = rkDone ? '已经到底了' : '继续下滑看更多';
    }
    rkBusy = false;
  };
  const sc = document.querySelector('#scroller');
  if (sc){
    if (window.__rkScrollOff) { try{ window.__rkScrollOff(); }catch(e){} }
    const onScroll = () => { if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 600) loadMore(); };
    sc.addEventListener('scroll', onScroll, { passive: true });
    window.__rkScrollOff = () => sc.removeEventListener('scroll', onScroll);
  }
}

/* 底部筛选面板 */
function rkFilterSheet(first, box, rerender){
  document.querySelectorAll('.rkx-sheet-wrap').forEach(n => n.remove());
  const fmap = {};
  arr(first && first.filters).forEach(f => { fmap[f.key] = f; });
  const defs = [
    { label: '付费状态', src: 'filter_price', get: () => rkPrice, set: v => rkPrice = v, single: true },
    { label: '游戏类型', src: 'filter_tag', get: () => rkTag, set: v => rkTag = v, single: true },
    { label: '折扣区间', src: 'filter_discount_range', get: () => rkDisc, set: v => rkDisc = v },
    { label: '评分', src: 'filter_score', get: () => rkScore, set: v => rkScore = v, single: true, drop: ['10'] },
  ];
  const wrap = document.createElement('div');
  wrap.className = 'rkx-sheet-wrap';
  wrap.innerHTML =
    '<div class="rkx-sheet-mask"></div>' +
    '<div class="rkx-sheet">' +
      '<div class="rkx-sheet-grip"></div>' +
      '<div class="rkx-sheet-head"><b>筛选</b><button class="rkx-sheet-x" aria-label="关闭">✕</button></div>' +
      '<div class="rkx-sheet-body">' +
        defs.map((c, ci) => {
          const f = fmap[c.src]; if (!f) return '';
          const opts = arr(f.filters).filter(o => String(o.key) !== 'all' && !(c.drop || []).includes(String(o.key)));
          return '<section class="rkx-fgroup" data-ci="' + ci + '">' +
              '<h4>' + esc(c.label) + '</h4>' +
              '<div class="rkx-chips">' + opts.map(o => {
                const on = c.get().map(String).includes(String(o.key));
                return '<button class="rkx-chip' + (on ? ' on' : '') + '" data-k="' + esc(o.key) + '">' + esc(o.desc) + '</button>';
              }).join('') + '</div>' +
            '</section>';
        }).join('') +
      '</div>' +
      '<div class="rkx-sheet-foot">' +
        '<button class="rkx-reset">重置</button>' +
        '<button class="rkx-apply">查看结果</button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('show'));

  const close = () => { wrap.classList.remove('show'); setTimeout(() => wrap.remove(), 220); };
  wrap.querySelector('.rkx-sheet-mask').onclick = close;
  wrap.querySelector('.rkx-sheet-x').onclick = close;

  wrap.querySelectorAll('.rkx-fgroup').forEach(sec => {
    const c = defs[Number(sec.dataset.ci)];
    sec.querySelectorAll('.rkx-chip').forEach(btn => {
      btn.onclick = () => {
        const k = btn.dataset.k;
        if (c.single){ c.set(c.get()[0] === k ? [] : [k]); }
        else {
          const cur = c.get().slice();
          const i = cur.indexOf(k);
          i >= 0 ? cur.splice(i, 1) : cur.push(k);
          c.set(cur);
        }
        /* 只刷新本组的选中态，不重绘整个面板 */
        sec.querySelectorAll('.rkx-chip').forEach(b2 =>
          b2.classList.toggle('on', c.get().map(String).includes(String(b2.dataset.k))));
      };
    });
  });
  wrap.querySelector('.rkx-reset').onclick = () => {
    rkPrice = []; rkTag = []; rkDisc = []; rkScore = [];
    close();
    setTimeout(() => rerender(box), 120);
  };
  wrap.querySelector('.rkx-apply').onclick = () => { close(); setTimeout(() => rerender(box), 120); };
}

/* ── 用户悬停卡片（鼠标移到别人的账户名也能看账户卡片） ───── */
const uhCache = new Map();
let uhEl = null, uhTimer = null, uhHide = null, uhUid = '';
function uhInit(){
  if (uhEl) return uhEl;
  uhEl = document.createElement('div');
  uhEl.id = 'uhCard';
  uhEl.className = 'uh-card';
  uhEl.hidden = true;
  uhEl.addEventListener('mouseenter', () => { if (uhHide){ clearTimeout(uhHide); uhHide = null; } });
  uhEl.addEventListener('mouseleave', uhScheduleHide);
  document.body.appendChild(uhEl);
  return uhEl;
}
function uhScheduleHide(){
  if (uhHide) clearTimeout(uhHide);
  uhHide = setTimeout(() => { if (uhEl) uhEl.hidden = true; uhUid = ''; }, 260);
}
function uhPlace(ev){
  const el = uhInit();
  el.hidden = false;
  const r = el.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  let x = ev.clientX + 14, y = ev.clientY + 16;
  if (x + r.width > vw - 8) x = ev.clientX - r.width - 14;
  if (y + r.height > vh - 8) y = Math.max(8, ev.clientY - r.height - 12);
  el.style.left = Math.max(8, x) + 'px';
  el.style.top = Math.max(8, y) + 'px';
}
async function uhFetch(uid){
  if (uhCache.has(uid)) return uhCache.get(uid);
  const task = (async () => {
    /* V147 · 只等用户资料（快），Steam 概览(含动态背景)另行异步补，不再用 Promise.all 拖住整张卡片 */
    const u = await get('/api/userfull?userid=' + encodeURIComponent(uid), 12000).catch(() => null);
    const R = (u && u.result) || {};
    const a = R.account_detail || {};
    const bi = a.bbs_info || {};
    /* V142 · 认证/勋章：medals 里 achieved=1 的取一个（优先个人认证 medal_id 31） */
    const mlist = [].concat(arr(a.medal), arr(a.medals)).filter(m => m && Number(m.achieved) === 1 && (m.img_url || m.name));
    const certObj = mlist.find(m => Number(m.medal_id) === 31) || mlist[0] || null;
    return {
      bgVideo: '',
      bgImg: '',
      cert: !!certObj,
      certImg: certObj ? (certObj.img_url || '') : '',
      certName: certObj ? (certObj.name || '已认证') : '',
      name: a.username || '',
      avatar: a.avatar || '',
      level: (a.level_info && a.level_info.level) || a.level || 0,
      sign: bi.signature || a.signature || '',
      follow: bi.follow_num != null ? bi.follow_num : (a.friends_count || 0),
      fans: bi.fan_num != null ? bi.fan_num : (bi.inter_follow_num || 0),
      steam: null
    };
  })();
  uhCache.set(uid, task);
  return task;
}
const uhSteamCache = new Map();
async function uhSteamFetch(uid){
  if (uhSteamCache.has(uid)) return uhSteamCache.get(uid);
  const task = (async () => {
    const sv = await get('/api/steamoverview?userid=' + encodeURIComponent(uid), 12000).catch(() => null);
    if (!(sv && sv.status === 'ok' && sv.profile)) return null;
    let bgVideo = '';
    let bgImg = '';
    const eq = sv.equipped || {};
    /* V144 · Steam equipped 自带静态大图也能当背景兜底 */
    bgImg = eq.mini_img || eq.bg_img || '';
    const rawEq = eq.mini_webm || eq.bg_webm || eq.mini_mp4 || eq.bg_mp4 || '';
    if (rawEq) bgVideo = mediaU(rawEq);
    if (!bgVideo && sv.profile.steam_id){
      /* 没有 equipped（没配动画背景）时才去抓主页 HTML 兜底 */
      try{
        const vb = await get('/api/steambg?steam_id=' + encodeURIComponent(sv.profile.steam_id), 10000);
        if (vb && vb.status === 'ok'){
          const raw = vb.webm || vb.mp4 || '';
          if (raw) bgVideo = mediaU(raw);
        }
      } catch (e){}
    }
    return { sv: sv, bgVideo: bgVideo, bgImg: bgImg };
  })();
  uhSteamCache.set(uid, task);
  return task;
}
function uhRender(d, uid){
  if (!d) return '<div class="uh-empty">加载失败</div>';
  const st = d.steam;
  const ov = st ? arr(st.overview) : [];
  const cell = k => {
    const o = ov.find(x => x.key === k) || {};
    return '<div class="c"><b>' + esc(String(o.value || 0)) + '</b><span>' + esc(String(o.desc || '')) + '</span></div>';
  };
  const lvHtml = d.level ? (levelBadge(d.level) || '<span class="uh-lv">Lv.' + esc(String(d.level)) + '</span>') : '';
  const certHtml = d.certImg
    ? '<img class="uh-cert uh-cert-img" src="' + imgU(d.certImg) + '" alt="" title="' + esc(d.certName || '已认证') + '" onerror="this.remove()">'
    : (d.cert ? '<span class="uh-cert" title="' + esc(d.certName || '已认证') + '">✓</span>' : '');
  return '<div class="uh-head">' +
      (d.avatar ? '<img class="uh-av" src="' + imgU(d.avatar) + '" alt="" onerror="imgFallback(this)">' : '<span class="uh-av"></span>') +
      '<div class="uh-meta">' +
        '<div class="uh-line"><span class="uh-name">' + esc(d.name || uid) + '</span>' +
          certHtml + lvHtml +
        '</div>' +
        (d.sign ? '<div class="uh-sign">' + esc(String(d.sign)) + '</div>' : '') +
        '<div class="uh-stats">' +
          '<button type="button" class="uh-chip" data-uh-tab="follow"><b>' + d.follow + '</b><span>关注</span></button>' +
          '<button type="button" class="uh-chip" data-uh-tab="fans"><b>' + d.fans + '</b><span>粉丝</span></button>' +
        '</div>' +
      '</div>' +
    '</div>' +
    (st ? '<div class="uh-steam"' +
        /* V149 · 有动态背景就只用视频（不再先铺静态图再被视频盖住）；没动态背景才用静态图 */
        ((!d.bgVideo && (st.profile.head_image || d.bgImg)) ? ' style="background-image:url(' + imgU(st.profile.head_image || d.bgImg) + ')"' : '') + '>' +
        (d.bgVideo ? '<video class="uh-st-vid" src="' + esc(d.bgVideo) + '" data-fbg="' + esc((st.profile.head_image || d.bgImg) ? imgU(st.profile.head_image || d.bgImg) : '') + '" autoplay muted loop playsinline webkit-playsinline preload="auto" onerror="if(this.dataset.fbg){this.parentNode.style.backgroundImage=\'url(\'+this.dataset.fbg+\')\'}this.remove()"></video>' : '') +
        '<div class="uh-st-top">' +
          '<img class="uh-st-av" src="' + imgU(st.profile.steam_avatar || st.profile.avatar || '') + '" alt="" onerror="this.remove()">' +
          '<span class="uh-st-nm">' + esc(String(st.profile.name || '')) + '</span>' +
          '<span class="uh-st-lv">' + esc(String(st.profile.level || 0)) + '</span>' +
          '<span class="uh-st-tag">STEAM</span>' +
        '</div>' +
        '<div class="uh-st-ov">' + cell('worth') + cell('time') + cell('count') + '</div>' +
      '</div>' : (d.steamWait ? '<div class="uh-steam uh-steam-ph" aria-hidden="true">' +
            '<div class="uh-st-top"><span class="uh-st-av"></span><span class="uh-st-nm">占位占位</span><span class="uh-st-lv">00</span><span class="uh-st-tag">STEAM</span></div>' +
            '<div class="uh-st-ov"><div class="c"><b>0000</b><span>账号价值 ¥</span></div><div class="c"><b>0000</b><span>游戏时长 h</span></div><div class="c"><b>0000</b><span>游戏数量</span></div></div>' +
          '</div>' : '')) +
    '<div class="uh-btns">' +
      '<button type="button" class="uh-btn uh-follow" data-uh-uid="' + esc(String(uid)) + '">关注</button>' +
      '<button type="button" class="uh-btn uh-more" data-uh-uid="' + esc(String(uid)) + '">查看资料</button>' +
    '</div>';
}
function uhBind(uid, box){
  try {
    const fbtn = box.querySelector('.uh-follow');
    if (fbtn){
      try { loadFollowingSet().then(set => { if (set && set.has(String(uid))){ fbtn.textContent = '已关注'; fbtn.classList.add('done'); } }).catch(()=>{}); } catch(e){}
      fbtn.onclick = async (ev) => {
        ev.stopPropagation(); ev.preventDefault();
        if (fbtn.dataset.busy === '1') return;
        fbtn.dataset.busy = '1';
        const was = fbtn.classList.contains('done');
        try {
          const r = was ? await get('/api/unfollow?userid=' + encodeURIComponent(uid))
                        : await get('/api/follow?userid=' + encodeURIComponent(uid));
          if (r && r.ok){
            fbtn.classList.toggle('done', !was);
            fbtn.textContent = was ? '关注' : '已关注';
            try { if (__followingSet && __followingSet.has){ if (was) __followingSet.delete(String(uid)); else __followingSet.add(String(uid)); } } catch(e){}
            toast(was ? '已取消关注' : '已关注');
          } else { toast((r && r.msg) || '操作失败'); }
        } catch(e){ toast('操作失败'); }
        delete fbtn.dataset.busy;
      };
    }
    box.querySelectorAll('.uh-chip').forEach(c => {
      c.onclick = async (ev) => {
        ev.stopPropagation(); ev.preventDefault();
        const tb = c.dataset.uhTab || '';
        box.hidden = true; uhUid = '';
        try {
          await openUser(uid);
          if (tb) setTimeout(() => { try { const bt = document.querySelector('#userPanel .u-tab[data-utab="' + tb + '"]'); if (bt) bt.click(); } catch(e){} }, 150);
        } catch(e){}
      };
    });
    const mb = box.querySelector('.uh-more');
    if (mb) mb.onclick = (ev) => { ev.stopPropagation(); ev.preventDefault(); box.hidden = true; uhUid = ''; try { openUser(uid); } catch(e){} };
    box.onclick = () => { box.hidden = true; uhUid = ''; if (typeof openUser === 'function') openUser(uid); };
  } catch(e){}
}

document.addEventListener('mouseover', (ev) => {
  const el = ev.target.closest('[data-uid],[data-user],.pa-name,.ac-name,.who');
  if (!el) return;
  if (el.tagName === 'BUTTON' || el.classList.contains('btn-follow') || el.classList.contains('fr-follow')) return;
  if (el.closest('#acctMenu') || el.closest('#uhCard')) return;
  if (el.closest('.u-chips') || el.closest('.u-acts') || el.closest('.u-chip')) return;  /* V158 · 资料页的关注/粉丝胶囊与按钮不弹悬停卡 */
  if (ev.target && ev.target.closest && ev.target.closest('.ug-list, .ug-group, #ugStats, .ug-filters')) return;  /* V166 · 游戏 tab 的成就环/行不弹悬停卡 */
  const uid = String(el.dataset.uid || el.dataset.user || '');
  if (!uid || (me && me.uid && String(me.uid) === uid)) return;
  if (uhHide){ clearTimeout(uhHide); uhHide = null; }
  if (uhUid === uid && uhEl && !uhEl.hidden) return;
  if (uhTimer){ clearTimeout(uhTimer); uhTimer = null; }
  const cx = ev.clientX, cy = ev.clientY;
  /* V151 · 鼠标一移上来就立刻显示卡片（不再等 80ms 延时）：本帧先贴出卡片骨架/占位，再逐层填内容 */
  uhUid = uid;
  const box = uhInit();
  box.innerHTML = '<div class="uh-skel"><div class="sk-av"></div><div class="sk-lines"><i></i><i></i><i></i></div></div>';
  uhPlace({ clientX: cx, clientY: cy });
  const pUser = uhFetch(uid);
  const pSteam = uhSteamFetch(uid);
  (async () => {
    const d = await pUser;
    if (uhUid !== uid) return;
    /* 用户资料到了：先画整张卡（Steam 段先给骨架占位），不等 Steam 接口 */
    box.innerHTML = uhRender(Object.assign({}, d, { steamWait: true }), uid);
    uhPlace({ clientX: cx, clientY: cy });
    uhBind(uid, box);
    let st = null;
    try { st = await pSteam; } catch(e){}
    if (uhUid !== uid) return;
    const d2 = st
      ? Object.assign({}, d, { steam: st.sv, bgVideo: st.bgVideo, bgImg: st.bgImg, steamWait: false })
      : Object.assign({}, d, { steamWait: false });
    box.innerHTML = uhRender(d2, uid);
    uhPlace({ clientX: cx, clientY: cy });
    uhBind(uid, box);
  })().catch(() => {});
});
document.addEventListener('mouseout', (ev) => {
  const el = ev.target.closest('[data-uid],[data-user],.pa-name,.ac-name,.who');
  if (!el) return;
  if (ev.relatedTarget && (el.contains(ev.relatedTarget))) return;
  if (uhTimer){ clearTimeout(uhTimer); uhTimer = null; }
  uhScheduleHide();
});

/* ── 图片查看器 ───────────────────────────────────── */
let vList=[], vIdx=0, vScale=1, vPanX=0, vPanY=0;
const V_MAX = 8;                      /* 最大放大 8 倍，够看清原图细节 */
/* 传进来的可能是原始外链，也可能是已经过 /img?url= 代理的地址，别再套一层 */
const vSrc = u => /\/img\?url=/.test(u) ? u : imgU(u);
function applyVScale(){
  const im = $('#viewerImg');
  if (!im) return;
  im.style.transformOrigin = 'center center';
  im.style.transform =
    'translate(' + vPanX + 'px,' + vPanY + 'px) scale(' + vScale.toFixed(3) + ')';
  im.style.cursor = vScale > 1 ? 'grab' : 'zoom-in';
  const vv = document.getElementById('viewerVid');
  if (vv){
    vv.style.transformOrigin = 'center center';
    vv.style.transform = 'translate(calc(-50% + ' + vPanX + 'px), calc(-50% + ' + vPanY + 'px)) scale(' + vScale.toFixed(3) + ')';
  }
  const box = document.querySelector('#viewerStage') || document.querySelector('#viewer');
  /* 放大时锁住滚动（靠拖拽平移），原始尺寸时允许上下滚动看长图 */
  if (box) box.style.overflow = vScale > 1 ? 'hidden' : 'auto';
}
/* V289 · 放大查看器里的实况视频尺寸对齐当前图片的显示尺寸（转码后视频只有 540 宽，不能让它决定显示大小） */
function fitViewerVid(){
  const v = document.getElementById('viewerVid');
  const im = document.getElementById('viewerImg');
  if (!v || !im) return;
  const w = im.offsetWidth, h = im.offsetHeight;
  if (!w || !h) return;
  v.style.width = w + 'px';
  v.style.height = h + 'px';
  v.style.maxWidth = 'none';
  v.style.maxHeight = 'none';
}
function zoomViewer(dir){
  if (dir === -99){ vScale = 1; vPanX = 0; vPanY = 0; applyVScale(); return; }
  const next = dir > 0 ? Math.min(V_MAX, vScale * 1.35) : Math.max(1, vScale / 1.35);
  vScale = next;
  if (vScale <= 1){ vPanX = 0; vPanY = 0; }
  applyVScale();
}
function openViewer(src,list){
  window.__viewerLivePlayed = new Set();   /* V284 · 每次打开查看器允许自动播一遍实况 */
  vList=(list&&list.length?list:[src]);
  const _multi = vList.length > 1;
  const _b1 = document.getElementById('viewerPrev'), _b2 = document.getElementById('viewerNext');
  if (_b1) _b1.style.display = _multi ? '' : 'none';
  if (_b2) _b2.style.display = _multi ? '' : 'none';
  vIdx=Math.max(0,vList.indexOf(src));
  vScale=1;
  vPanX=0; vPanY=0;
  $('#viewerImg').src=vSrc(vList[vIdx]);
  applyVScale();
  $('#viewerCnt').textContent=`${vIdx+1} / ${vList.length}`;
  $('#viewer').classList.add('show');
  try{ viewerLiveSync(vList[vIdx]); }catch(e){}
}
/* V284 · 放大查看器里的实况照片：自动播一遍（每次打开/切到该图）、点徽标重播、声音开关（徽标下方） */
function viewerLiveSync(raw){
  const vw = document.getElementById('viewer');
  if (!vw) return;
  let v = document.getElementById('viewerVid');
  if (!v){
    if (!window.__viewerLivePlayed) window.__viewerLivePlayed = new Set();
    v = document.createElement('video');
    v.id = 'viewerVid'; v.className = 'viewer-vid';
    v.muted = true; v.playsInline = true; v.preload = 'none'; v.hidden = true;
    const badge = document.createElement('span');
    badge.id = 'viewerLiveBadge'; badge.className = 'live-badge viewer-live-badge'; badge.hidden = true;
    badge.title = '实况照片'; badge.setAttribute('aria-label', '实况照片');
    badge.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.1 2.5" stroke-linecap="round"/><circle cx="12" cy="12" r="5.1" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="12" cy="12" r="1.9" fill="currentColor" stroke="none"/></svg>';
    const snd = document.createElement('span');
    snd.id = 'viewerLiveSnd'; snd.className = 'live-snd viewer-live-snd'; snd.hidden = true;
    snd.title = '关闭声音';
    snd.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.2L12 6v12l-4.8-3.5H4z" fill="currentColor"/><path class="w1" d="M15 9.2a4 4 0 010 5.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path class="w2" d="M17.4 7a7.2 7.2 0 010 10" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path class="mute" d="M15.6 9.4l4.6 5.2m0-5.2l-4.6 5.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
    vw.appendChild(v); vw.appendChild(badge); vw.appendChild(snd);
    const syncSnd = () => { snd.classList.toggle('off', !!v.muted); snd.title = v.muted ? '打开声音' : '关闭声音'; };
    const stop = () => {
      try { v.pause(); } catch(e){}
      v.hidden = true; snd.hidden = true;
      const im = document.getElementById('viewerImg'); if (im) im.style.visibility = '';
    };
    const play = () => {
      const cs = window.__viewerLiveCands || [];
      const cur = cs.length ? cs[Math.min(window.__viewerLiveIdx || 0, cs.length - 1)] : (window.__viewerLiveCur || '');
      if (!cur) return;
      const src = (window.__MEDIA_ORIGIN__ || '') + '/live?url=' + encodeURIComponent(cur);
      if (v.getAttribute('src') !== src) v.setAttribute('src', src);
      try { v.currentTime = 0; } catch(e){}
      v.muted = false;
      const p = v.play();
      if (p && p.catch) p.catch((err) => { if (err && err.name !== 'NotAllowedError') return; if (!v.muted){ v.muted = true; syncSnd(); try { const p2 = v.play(); if (p2 && p2.catch) p2.catch(()=>{}); } catch(e){} } });
      try { fitViewerVid(); } catch(e){}
      v.hidden = false; snd.hidden = false; syncSnd();
      const im = document.getElementById('viewerImg'); if (im) im.style.visibility = 'hidden';
    };
    v.addEventListener('ended', stop);
    v.addEventListener('error', () => {
      /* V288 · 该候选 URL 不存在时依次试下一个（jpeg/webp × mov/mp4） */
      const cs = window.__viewerLiveCands || [];
      if ((window.__viewerLiveIdx || 0) + 1 < cs.length){
        window.__viewerLiveIdx = (window.__viewerLiveIdx || 0) + 1;
        play();
      } else { stop(); }
    });
    badge.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); play(); });
    snd.addEventListener('click', (e) => {
      e.stopPropagation(); e.preventDefault();
      if (v.hidden){ play(); return; }
      v.muted = !v.muted; syncSnd();
      if (!v.muted){ try { const p = v.play(); if (p && p.catch) p.catch(()=>{}); } catch(e){} }
    });
    v.__viewerPlay = play;
    v.__viewerStop = stop;
  }
  const map = window.__liveMap || {};
  let live = map[raw] || map[vSrc(raw)] || '';
  let cands = [];
  if (!live){ cands = liveCandidatesFromThumb(raw); live = cands.length ? cands[0] : ''; }
  window.__viewerLiveCur = live;
  window.__viewerLiveCands = live ? (cands.length ? cands : [live]) : [];
  window.__viewerLiveIdx = 0;
  const badge = document.getElementById('viewerLiveBadge');
  const snd = document.getElementById('viewerLiveSnd');
  try { if (v.__viewerStop) v.__viewerStop(); else { v.pause(); v.hidden = true; snd.hidden = true; } } catch(e){}
  if (badge) badge.hidden = !live;
  if (snd) snd.hidden = true;
  /* V289 · 视频尺寸跟当前图片一致（图片加载完后重新量一次） */
  try {
    const im0 = document.getElementById('viewerImg');
    if (im0){ im0.removeEventListener('load', fitViewerVid); im0.addEventListener('load', fitViewerVid); }
    fitViewerVid();
  } catch(e){}
  if (live && !window.__viewerLivePlayed.has(live)){
    window.__viewerLivePlayed.add(live);
    try { v.__viewerPlay(); } catch(e){}
  }
}
function stepViewer(d){
  if(!vList.length) return;
  vIdx=(vIdx+d+vList.length)%vList.length;
  vScale=1;
  vPanX=0; vPanY=0;
  $('#viewerImg').src=vSrc(vList[vIdx]);
  applyVScale();
  $('#viewerCnt').textContent=`${vIdx+1} / ${vList.length}`;
  try{ viewerLiveSync(vList[vIdx]); }catch(e){}
}
function closeViewer(){ $('#viewer').classList.remove('show'); vScale=1; vPanX=0; vPanY=0; try{ const vv=document.getElementById('viewerVid'); if (vv && vv.__viewerStop) vv.__viewerStop(); const im=document.getElementById('viewerImg'); if (im) im.style.visibility=''; }catch(e){} }
/* 列表内就地把封面换成播放器。
   用元素级绑定而不是事件委托：委托在捕获阶段容易被别处的 stopPropagation 打乱，
   而视频这块交互又必须稳定响应。 */
/* 列表页滚动时，视频一旦滚出可视范围就暂停，避免"看不见却还在响"。
   滚回视野内时自动续播（标记 autoPaused 的才续，用户手动暂停的不动）。 */
const _vidIO = new IntersectionObserver((entries) => {
  entries.forEach(en => {
    const v = en.target;
    if (!(v instanceof HTMLVideoElement)) return;
    if (!en.isIntersecting){
      if (!v.paused){
        v.dataset.autoPaused = '1';
        try { v.pause(); } catch(e){}
      }
    } else if (v.dataset.autoPaused === '1'){
      delete v.dataset.autoPaused;
      v.play().catch(()=>{});
    }
  });
}, { threshold: 0.12 });

/* 很多视频源自带上下黑边（字幕条、录制留边），浏览器不会帮你裁。
   这里在首帧就绪后采样画面，估算出有效内容区间，
   把容器比例设成有效区间的比例、video 用 cover 填满 —— 黑边就被裁掉了。
   只在黑边占比超过 8% 时才处理，避免误伤本来就带黑色画面的视频。 */

function playVideoInline(el){
  if (!el) return;
  if (el.classList.contains('playing')){
    /* 卡片已经在播放态：点一下只做播放/暂停切换，
       顺便把外部（详情页）写入的最新进度同步过来 */
    const ex = el.querySelector('video');
    if (ex){
      vApplyProgress(ex, el.dataset.vurl);
      if (ex.paused) ex.play().catch(()=>{}); else ex.pause();
    }
    return;
  }
  const url = el.dataset.vurl;
  if (!url) return;
  const v = document.createElement('video');
  v.className = 'pc-video-el';
  v.src = url;
  if (el.dataset.vposter) v.poster = el.dataset.vposter;
  /* 原生 controls 底部有一层渐变阴影（在 shadow DOM 里，CSS 改不掉），
     换成不带底色的自定义控件 */
  v.controls = true;
  v.autoplay = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.setAttribute('webkit-playsinline', '');
  ['click','mousedown','dblclick','pointerdown'].forEach(t =>
    v.addEventListener(t, ev => ev.stopPropagation(), false));
  el.classList.add('playing');
  el.innerHTML = '';
  el.appendChild(v);
  _vidIO.observe(v);
  vApplyProgress(v, url);                          /* 接着上次看到的地方 */
  /* 光设 autoplay 属性不够：元素插进 DOM 之后浏览器不一定真的开播
     （自动播放策略、或插入时机早于属性生效）。这里是用户点击触发的，
     有手势上下文，显式调一次 play() 才能稳定播起来。 */
  try { const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); } catch(e){}
  v.addEventListener('timeupdate', () => vSaveProgress(v, url));
  v.addEventListener('pause', () => vSaveProgress(v, url));
  /* 按视频实际比例调整容器，竖屏不再被方形容器挤出大黑边 */

  v.addEventListener('loadedmetadata', () => {
    if (!v.videoWidth || !v.videoHeight) return;
    /* V102 去黑边：容器尺寸直接按视频实际比例算（内联 !important 压过 CSS 的 width:100%!important）
       宽取卡片宽度；若算出的高度超过上限（430 / 62vh），高度取上限、宽度按比例缩回去。
       这样容器比例 === 视频比例，object-fit:contain 就不会在左右/上下留黑边。 */
    const ratio = v.videoWidth / v.videoHeight;
    const pbox = el.parentElement;
    const pw = (pbox && pbox.clientWidth) || el.clientWidth || 360;
    const mh = Math.min(430, Math.round((window.innerHeight || 800) * 0.62));
    let w = pw, h = Math.round(w / ratio);
    if (h > mh){ h = mh; w = Math.round(h * ratio); }
    if (w > pw){ w = pw; h = Math.round(w / ratio); }
    el.style.setProperty('aspect-ratio', v.videoWidth + ' / ' + v.videoHeight, 'important');
    el.style.setProperty('width', w + 'px', 'important');
    el.style.setProperty('height', h + 'px', 'important');
    el.classList.add('sized');
  }, { once: true });
  /* 视频源失效（后端取不到直链或源站 404）时，浏览器只会给一块黑屏。
     这里捕获 error 并给出可读提示，同时清掉 playing 状态让用户能重试。
     本地流式代理（127.0.0.1:17871）失败时先退回 xhhvid 自定义协议再失败。 */
  const onVidErr = () => {
    try {
      if (v.src && v.src.indexOf('127.0.0.1:17871') >= 0 && el.dataset.vfallback !== '1'){
        el.dataset.vfallback = '1';
        v.src = v.src.replace(/^http:\/\/127\.0\.0\.1:\d+\/video/, 'http://xhhvid.localhost/video');
        v.load();
        try { const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); } catch(e){}
        return;
      }
    } catch(e){}
    v.removeEventListener('error', onVidErr);
    el.classList.remove('playing');
    const msg = document.createElement('div');
    msg.className = 'pc-video-fail';
    msg.textContent = '视频加载失败';
    el.innerHTML = '';
    el.appendChild(msg);
    if (typeof window.toast === 'function') toast('视频加载失败');
  };
  v.addEventListener('error', onVidErr);
  v.addEventListener('loadeddata', () => { try { v.removeEventListener('error', onVidErr); } catch(e){} }, { once: true });

  const p = v.play();
  if (p && p.catch) p.catch(() => { /* 自动播放被拦时用户点原生控件即可 */ });
}

function bindVideos(scope){
  (scope || document).querySelectorAll('.pc-video[data-vurl]').forEach(el => {
    /* 不能只看 data-vbound：卡片被重绘时会保留该属性、却把 onclick 清成 null，
       于是这里一直跳过重绑 → 视频点不动。必须以「handler 真的还在」为准。 */
    if (el.dataset.vbound && typeof el.onclick === 'function') return;
    el.dataset.vbound = '1';
    el.onclick = ev => { ev.stopPropagation(); ev.preventDefault(); playVideoInline(el); };
    /* 封面上的播放键是 pointer-events:none，点它也会落到容器上 */
  });
}

/* 图片放大查看：用一次性全局委托。
   - 用 data-full（原图）而不是 data-src（缩略图），否则放大了还是糊的
   - 只在同一个帖子的卡片范围内收集图片，不串到别的帖子 */
function bindViewer(root){
  if (bindViewer._done) return;
  bindViewer._done = true;
  document.addEventListener('click', e => {
    /* 视频区域不再在这里处理（改由 bindVideos 做元素级绑定），但要把事件挡住，
       避免落到下面的图片放大或卡片跳转 */
    if (e.target.closest && e.target.closest('.pc-video')) return;

    const im = e.target.closest && e.target.closest('img[data-src]');
    if (!im || !im.dataset.src) return;
    if (im.closest('.viewer')) return;        // 查看器内部自己不处理
    /* 分区图标（选择器/分区栏）只是选分区用的，点它不放大图片 */
    if (im.closest('.chorus-opt, .chorus-item, .chorus-more, #chorus, #chorusModal')) return;
    e.stopPropagation();
    e.preventDefault();
    const scope = im.closest('.post-card') || im.closest('.panel-inner') || document;
    const all = [...scope.querySelectorAll('img[data-src]')]
      .map(x => x.dataset.full || x.dataset.src);
    openViewer(im.dataset.full || im.dataset.src, all);
  }, true);

  /* 拖拽平移：放大后直接拖图片本身看其他位置 */
  const stage = document.querySelector('#viewerImg');
  let dragging = false, sx = 0, sy = 0, bx = 0, by = 0;
  if (stage){
    stage.addEventListener('mousedown', e => {
      if (vScale <= 1) return;
      dragging = true; sx = e.clientX; sy = e.clientY; bx = vPanX; by = vPanY;
      stage.style.cursor = 'grabbing';
      e.preventDefault();
      e.stopPropagation();
    });
    window.addEventListener('mousemove', e => {
      if (!dragging) return;
      vPanX = bx + (e.clientX - sx);
      vPanY = by + (e.clientY - sy);
      applyVScale();
      stage.style.cursor = 'grabbing';
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      applyVScale();
    });
    stage.addEventListener('dblclick', e => {
      e.stopPropagation();
      zoomViewer(vScale > 1 ? -99 : +1);   /* 双击：回到原尺寸 / 放大一档 */
    });
    /* 滚轮缩放 */
    stage.addEventListener('wheel', e => {
      e.preventDefault();
      e.stopPropagation();
      zoomViewer(e.deltaY < 0 ? +1 : -1);
    }, { passive: false });
  }
}


/* ── Tab 切换（统一入口）────────────────────────── */
function switchTab(tab){
  window.__tabEpoch = (window.__tabEpoch || 0) + 1;   /* V302 · 切页令牌：上一页还在飞的 loadMore 回来后发现令牌变了就丢弃结果，不再往新页面（榜单）里塞帖子 */
  /* 已经在这个页且不是分区页 —— 点击等于无操作，别重建列表。
     但列表若已经是空的（加载失败/被清空），必须允许重建，否则会卡死在空白页。 */
  if (tab === state.tab && !state.communityId && tab === 'feeds'){
    /* 只认真的卡片：.stage-slot 是空占位，有它反而说明内容没渲染出来 */
    const hasCards = document.querySelectorAll('#stage .post-card, #stage .ac').length > 0;
    if (hasCards) return;
  }
  document.querySelectorAll('#nav button').forEach(b =>
    b.classList.toggle('on', b.dataset.tab === tab));
  /* 顶栏那两个（好友/会话）也参与高亮 */
  document.querySelectorAll('.tb-act[data-tab]').forEach(b =>
    b.classList.toggle('on', b.dataset.tab === tab));
  state = { tab, offset:0, loading:false, done:false, communityId:null, communityName:'', lastval:null, sort:'', followUserId:null, followUserName:'', followUserAvatar:'' };
  showBackFeeds(false);
  feedsSnap = null;
  const titles = { follow:'关注', feeds:'推荐', topics:'话题', news:'资讯', games:'游戏',
                   following:'关注的游戏', pcinfo:'我的电脑', wallet:'钱包',
                   friends:'好友', talks:'会话' };
  $('#feedTitle').textContent = titles[tab] || '';
  $('#headTabs').innerHTML = '';
  $('#feedSub').textContent = '';
  { const ch = document.querySelector('.content-head'); if (ch) ch.classList.remove('searching');
    const sb1 = document.getElementById('srSearchBar'); if (sb1) sb1.remove(); }
  /* 分区栏只属于推荐页，其它页面一律不显示 */
  const cw = $('#chorusWrap');
  if (cw) cw.hidden = (tab !== 'feeds');
  /* 关注页顶部那排「我关注的人」 */
  const fbw = $('#followBarWrap');
  if (fbw) fbw.hidden = (tab !== 'follow');
  setChorusActive(null);
  switchStage((box) => {
    if (tab === 'follow') return renderFollowFeed(box);
    if (tab === 'topics') return renderTopics(box);
    if (tab === 'games') return renderGames(box);
    if (tab === 'following') return renderFollowing(box);
    if (tab === 'pcinfo') return renderPcInfo(box);
    if (tab === 'wallet') return renderWallet(box);
    if (tab === 'scontent') return renderSearchPage(sType || 'link', box);
    if (tab === 'rank') return renderRankPage(box);
    if (tab === 'daily') return renderDailyPage(box);
    if (tab === 'friends') return renderFriends(undefined, box);
    if (tab === 'talks') return renderTalks(box);
    return loadMore(box);
  });
}

/* ── 关注（/heyboxpc/following_list）── */
/* 关注页顶部：横排展示我关注的人，视觉沿用分区栏那套。
   数据来自 /api/userfollow（和资料页的关注列表同一个接口）。 */
async function renderFollowBar(){
  const box = $('#followBar');
  if (!box) return;
  /* 先摆骨架，别让数据回来前是一条空边 */
  if (!box.querySelector('.chorus-item')){
    box.innerHTML = Array.from({ length: 6 }, () =>
      '<div class="chorus-skel"><span class="r"></span><span class="n"></span></div>').join('');
  }
  try{
    const st = await get('/api/status', 8000);
    const uid = st && st.heybox_id;
    if (!uid){ box.innerHTML = ''; return; }
    const d = await get('/api/userfollow?userid=' + encodeURIComponent(String(uid)), 12000);
    const list = arr(d.users).map(x => x.user || x).filter(u => u && (u.userid || u.user_id));
    box.querySelectorAll('.chorus-skel').forEach(e => e.remove());
    if (!list.length){
      box.innerHTML = '<div class="chorus-item" style="opacity:.5;pointer-events:none">' +
        '<span class="ring" style="display:flex;align-items:center;justify-content:center;font-size:11px">∅</span>' +
        '<span class="nm">还没关注人</span></div>';
      return;
    }
    box.innerHTML = list.map(u => {
      const id = u.userid || u.user_id;
      const av = u.avatar || u.avartar || '';
      const nm = u.username || u.name || '';
      return '<div class="chorus-item" data-follow-user="' + esc(String(id)) + '"' +
        ' data-av="' + esc(av) + '" title="' + esc(nm) + '">' +
        '<span class="ring">' + (av ? '<img src="' + imgU(av) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') + '</span>' +
        '<span class="nm">' + esc(nm) + '</span></div>';
    }).join('');
    /* 点击头像 = 只看这个人的帖子；再点一次取消，回到全部关注。
       原来这里是打开资料页，但用户要的是过滤帖子流。
       长按头像（或点名字右侧的小箭头）才进资料页。 */
    box.querySelectorAll('[data-follow-user]').forEach(el => {
      const id = el.dataset.followUser;
      const on = state.followUserId && String(state.followUserId) === String(id);
      el.classList.toggle('on', !!on);
      el.onclick = async (e) => {
        e.stopPropagation();
        if (!id) return;
        const same = state.followUserId && String(state.followUserId) === String(id);
        state.followUserId = same ? null : id;
        state.followUserName = same ? '' : (el.querySelector('.nm') || {}).textContent || '';
        /* 必须用 data-av 里的原始地址：img.src 已经是 /img?url=... 代理地址，
           再交给 imgU() 会二次编码，最后 404。 */
        state.followUserAvatar = same ? '' : (el.dataset.av || '');
        box.querySelectorAll('[data-follow-user]').forEach(x => {
          x.classList.toggle('on', !!state.followUserId && x.dataset.followUser === String(state.followUserId));
        });
        try { await renderFollowFeed(); } catch(err){}
      };
      /* 想要看资料页：悬停时出的小按钮 */
      el.title = (el.querySelector('.nm') || {}).textContent + '（点击筛选帖子）';
    });
  }catch(e){
    box.querySelectorAll('.chorus-skel').forEach(x => x.remove());
    box.innerHTML = '';
  }
}
window.renderFollowBar = renderFollowBar;

/* 关注页：把原来「动态」面板里的订阅动态搬成独立页面。
   数据源不变，还是 /api/subscribed（带 lastval 游标翻页），
   订阅为空时退回「我发布的」。 */
async function renderFollowFeed(box){
  const stage = box || $('#stage');
  stage.innerHTML = '<div class="spinner"></div>';
  let lastval = state.lastval || '';
  let total = 0;
  let first = true;

  const more = () => {
    const old = stage.querySelector('.stage-more');
    if (old) old.remove();
    const b = document.createElement('button');
    b.className = 'btn-ghost stage-more';
    b.textContent = '加载更多';
    b.onclick = async () => { b.disabled = true; b.textContent = '加载中…'; await load(false); };
    /* 追加到 stage-slot 末尾，但不能塞进 .post-list —— 否则会被当成一张卡片 */
    const slot = stage.querySelector('.stage-slot') || stage;
    slot.appendChild(b);
  };

  const onlyUid = state.followUserId || '';

  const load = async (reset) => {
    if (reset){ lastval = ''; total = 0; stage.innerHTML = '<div class="stage-slot"></div>'; }
    /* 选中了某个人：只看 TA 的帖子 */
    if (onlyUid){
      try{
        const d = await get('/api/userposts_v2?limit=20&userid=' + encodeURIComponent(String(onlyUid)));
        const list = arr(d.links);
        const slot = stage.querySelector('.stage-slot') || stage;
        const who = state.followUserName || '该用户';
        if (list.length){
          /* userposts_v2 不返回作者信息（都是同一个人），
             卡片模板要读 it.user，这里补一份，否则作者名和头像都是空的。 */
          const who = state.followUserName || '';
          const wid = String(onlyUid);
          const av = state.followUserAvatar || '';
          slot.innerHTML = '<div class="post-list">' + list.map((x, i) => {
            if (!x.user) x.user = { username: who, userid: wid, avatar: av };
            else if (!x.user.avatar) x.user.avatar = av;
            return card(x, i);
          }).join('') + '</div>';
          total = list.length;
          try { if (typeof layoutMasonry === 'function') layoutMasonry(stage); } catch(e){}
        }else{
          slot.innerHTML = '<div class="empty" style="padding:40px;text-align:center">' +
            esc(who) + ' 还没有发过帖子</div>';
        }
        try { watchFavour(); } catch(e){}
        $('#feedTitle').textContent = who;
        $('#feedSub').textContent = '';   /* 关注页不显示条数 */
        return;
      }catch(e){
        const slot = stage.querySelector('.stage-slot') || stage;
        slot.innerHTML = '<div class="empty" style="padding:40px;text-align:center">加载失败：' +
          esc(String((e && e.message) || e)) + '</div>';
        return;
      }
    }
    /* 没选人：标题回到「关注」 */
    $('#feedTitle').textContent = '关注';
    try{
      const d = await get('/api/subscribed?limit=20' + (lastval ? '&lastval=' + encodeURIComponent(lastval) : ''));
      const list = arr(d.links);
      lastval = d.lastval || '';
      const slot = stage.querySelector('.stage-slot') || stage;
      if (first && !list.length){
        /* 订阅为空：退回我发布的 */
        first = false;
        try{
          const mp = arr((await get('/api/myposts')).links);
          slot.innerHTML = mp.length ? '<div class="post-list">' + mp.map((x,i)=>card(x,i)).join('') + '</div>'
            : '<div class="empty" style="padding:40px;text-align:center">还没有关注任何人</div>';
          try { if (typeof layoutMasonry === 'function') layoutMasonry(stage); } catch(e){}
          try { watchFavour(); } catch(e){}
          return;
        }catch(e){}
      }
      first = false;
      if (list.length){
        let pl = slot.querySelector('.post-list');
        if (!pl){
          slot.innerHTML = '<div class="post-list"></div>';
          pl = slot.querySelector('.post-list');
        }
        pl.insertAdjacentHTML('beforeend', list.map((x,i)=>card(x, total + i)).join(''));
        total += list.length;
        /* V293 · 立刻分列（否则 70ms 后 MutationObserver 才把卡片搬进 .m-col → 卡片跳一下） */
        try { if (typeof layoutMasonry === 'function') layoutMasonry(stage); } catch(e){}
        try { watchFavour(); } catch(e){}
      }
      if (lastval) more();
      else if (!total){
        slot.innerHTML = '<div class="empty" style="padding:40px;text-align:center">还没有关注任何人</div>';
      }
      $('#feedSub').textContent = '';   /* 关注页不显示条数 */
    }catch(e){
      const slot = stage.querySelector('.stage-slot') || stage;
      slot.innerHTML = '<div class="empty" style="padding:40px;text-align:center">加载失败：' +
        esc(String((e && e.message) || e)) + '</div>';
    }
  };
  /* V293 · 先填关注栏、再渲染卡片：关注栏在卡片之后才出现会把已显示的卡片整体往下推 10px（“帖子动一下”） */
  try { await renderFollowBar(); } catch(e){}
  await load(true);
}
window.renderFollowFeed = renderFollowFeed;

async function renderFollowing(box){
  const stage = box || $('#stage');
  stage.innerHTML = '<div class="spinner"></div>';
  try{
    const d = await get('/api/pc?k=following');
    if (d.need_pc_login){
      stage.innerHTML = '<div class="notice"><b>需要 PC 端授权</b><br>' +
        '关注列表用的是 PC 接口，到账号菜单点「再扫一次」即可。</div>';
      return;
    }
    const list = arr((d.result || {}).following);
    $('#feedSub').textContent = list.length ? list.length + ' 个' : '';
    if (!list.length){
      stage.innerHTML = '<div class="empty">还没有关注任何游戏</div>';
      return;
    }
    stage.innerHTML = '<div class="gw-list">' + list.map(g => {
      const name = g.name || '';
      const pic = g.image || g.appicon || '';
      const score = g.score || '';
      const p = g.price || {};
      const priceTxt = g.is_free ? '免费' : (p.current ? '¥' + p.current : '');
      return '<div class="gw-row" data-name="' + esc(name) + '">' +
        (pic ? '<img src="' + imgU(pic) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '<span class="ph"></span>') +
        '<span class="meta">' +
          '<span class="nm">' + esc(name) + '</span>' +
          '<span class="sub">' +
            (score ? '★ ' + esc(String(score)) + '　' : '') +
            (priceTxt ? '<em class="' + (g.is_free ? 'free' : '') + '">' + esc(priceTxt) + '</em>　' : '') +
            (g.follow_num ? fmtNum(g.follow_num) + ' 关注' : '') +
          '</span>' +
        '</span>' +
      '</div>';
    }).join('') + '</div>';

    stage.querySelectorAll('.gw-row').forEach(r => {
      const n = r.dataset.name;
      if (n) r.onclick = () => doSearch(n);
    });
  }catch(e){
    stage.innerHTML = '<div class="notice">关注列表加载失败：' + esc(e.message) + '</div>';
  }
}

/* ── 我的电脑（硬件评分 + 游戏运行记录）── */
async function renderPcInfo(box){
  const stage = box || $('#stage');
  stage.innerHTML = '<div class="spinner"></div>';
  try{
    const [rt, rec] = await Promise.all([
      get('/api/pc?k=hwrating').catch(() => ({})),
      get('/api/pc?k=hwrecord').catch(() => ({}))
    ]);
    if (rt.need_pc_login){
      stage.innerHTML = '<div class="notice"><b>需要 PC 端授权</b><br>' +
        '本机硬件评分由 PC 客户端采集，到账号菜单点「再扫一次」即可。</div>';
      return;
    }
    const info = ((rt.result || {}).hardware_info) || {};
    const name = (rt.result || {}).computer_name || '';
    const score = info.avg_perf_score;
    const lvl = info.avg_perf_level || '';
    const pct = Number(info.percentage) || 0;

    let h = '<div class="pc-hero">' +
      '<div class="pc-score"><b>' + esc(String(score == null ? '—' : score)) + '</b><span>性能分</span></div>' +
      '<div class="pc-side">' +
        (lvl ? '<span class="pc-lvl">' + esc(lvl) + ' 档</span>' : '') +
        (name ? '<span class="pc-name">' + esc(name) + '</span>' : '') +
      '</div>' +
    '</div>';
    if (pct){
      h += '<div class="pc-bar"><i style="width:' + Math.min(100, pct) + '%"></i></div>' +
           '<p class="pc-tip">性能超过 ' + pct + '% 的小黑盒用户</p>';
    }

    /* 五块硬件的明细：型号 / 分数 / 档位 / 击败百分比 */
    const PARTS = [['cpu', 'CPU'], ['gpus', '显卡'], ['memory', '内存'],
                   ['disks', '硬盘'], ['board', '主板']];
    const parts = PARTS.map(([k, label]) => {
      const p = info[k];
      return (p && (p.show_key || p.name)) ? { label, p } : null;
    }).filter(Boolean);
    if (parts.length){
      h += '<div class="s-sec">硬件明细<span>' + parts.length + '</span></div><div class="hw-list">' +
        parts.map(({ label, p }) => {
          const nm = p.show_key || p.name || '';
          const full = p.name || p.match_name || nm;
          const sc = p.perf_score;
          const pv = p.perf_level || '';
          const pp = Number(p.percentage) || 0;
          return '<div class="hw-row">' +
            '<span class="tag">' + esc(label) + '</span>' +
            '<span class="meta">' +
              '<span class="nm" title="' + esc(full) + '">' + esc(nm) + '</span>' +
              '<span class="bar"><i style="width:' + Math.min(100, pp) + '%"></i></span>' +
            '</span>' +
            '<span class="sc">' + esc(sc == null ? '' : String(sc)) +
              (pv ? '<i>' + esc(pv) + '</i>' : '') + '</span>' +
          '</div>';
        }).join('') + '</div>';
    }

    const ovs = arr((rec.result || {}).overviews);
    h += '<div class="s-sec">游戏运行记录' + (ovs.length ? '<span>' + ovs.length + '</span>' : '') + '</div>';
    if (ovs.length){
      h += '<div class="pc-list">' + ovs.map(o => {
        const gname = o.game_name || (o.game || {}).game_name || '';
        const pic = o.game_pic || (o.game || {}).game_pic || '';
        const cnt = o.count || o.record_count || '';
        return '<div class="pc-row">' +
          (pic ? '<img src="' + imgU(pic) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '<span class="ph"></span>') +
          '<span class="meta"><span class="nm">' + esc(gname) + '</span>' +
          '<span class="sub">' + (cnt ? esc(String(cnt)) + ' 次记录' : '') + '</span></span>' +
        '</div>';
      }).join('') + '</div>';
    } else {
      h += '<div class="act-empty">还没有游戏运行记录' +
           (pct ? '' : '，这台机器还没在官方 PC 客户端上跑过游戏') + '</div>';
    }
    stage.innerHTML = h;
  }catch(e){
    stage.innerHTML = '<div class="notice">硬件信息加载失败：' + esc(e.message) + '</div>';
  }
}

/* ── 钱包（H 币余额 + 收支流水）── */
async function renderWallet(box){
  const stage = box || $('#stage');
  stage.innerHTML = '<div class="spinner"></div>';
  try{
    const d = await get('/api/pc?k=hcoin');
    if (d.need_pc_login){
      stage.innerHTML = '<div class="notice"><b>需要登录</b><br>' +
        'H 币账户需要登录后查看。</div>';
      return;
    }
    const r = d.result || {};
    const bal = Number(r.hcoin) || 0;
    const hist = arr(r.history);

    let h = '<div class="wal-top">' +
      '<span class="v">' + bal.toLocaleString('zh-CN') + '</span>' +
      '<span class="u">H 币</span>' +
    '</div>';
    h += '<div class="s-sec">收支明细</div>';
    if (hist.length){
      h += '<div class="wal-list">' + hist.map(x => {
        const inc = x.type === 'inc';
        const v = Math.abs(Number(x.value) || 0);
        return '<div class="wal-row">' +
          '<span class="meta">' +
            '<span class="nm">' + esc(x.event_desc || '') + '</span>' +
            '<span class="tm">' + esc(x.timestamp || '') + '</span>' +
          '</span>' +
          '<span class="val ' + (inc ? 'inc' : 'dec') + '">' +
            (inc ? '+' : '-') + v +
          '</span>' +
        '</div>';
      }).join('') + '</div>';
    } else {
      h += '<div class="act-empty">还没有收支记录</div>';
    }
    stage.innerHTML = h;
  }catch(e){
    stage.innerHTML = '<div class="notice">钱包加载失败：' + esc(e.message) + '</div>';
  }
}

/* ── 好友（导航栏 / 顶栏）：列表 + 硬件排行两个视图 ── */
async function renderFriends(view, box){
  view = view || 'friend';
  const stage = box || $('#stage');
  const VIEWS = [
    { k: 'friend', t: '好友' },
    { k: 'mutual', t: '互关' },
    { k: 'follow', t: '关注' },
    { k: 'fans',   t: '粉丝' },
  ];
  stage.innerHTML =
    '<div class="fri-tabs">' +
      VIEWS.map(v => '<button data-v="' + v.k + '" class="' + (view === v.k ? 'on' : '') + '">' +
                     v.t + '</button>').join('') +
    '</div><div id="friBody"><div class="spinner"></div></div>';
  stage.querySelectorAll('.fri-tabs button').forEach(b => {
    b.onclick = () => renderFriends(b.dataset.v);
  });
  const body = $('#friBody');
  try{
    const st = await get('/api/status', 8000);
    const myUid = (st && st.heybox_id) || me.uid || '';
    let users = [];
    if (view === 'friend'){
      /* 好友 = 聊天室好友体系。PC 的 /heyboxpc/friend/list 一律 relogin，
         这里走 /chatroom/v2/friend/list（能通，当前 0 个也正常）。 */
      const fl = await get('/api/friendlist', 12000);
      users = arr(fl.friends).map(x => x.user || x);
    } else if (view === 'mutual' || view === 'follow'){
      const d = await get('/api/userfollow?userid=' + encodeURIComponent(String(myUid)), 15000);
      let us = arr(d.users).map(x => x.user || x);
      /* is_follow: 1=我关注了对方 2=对方关注我 3=互相关注 */
      if (view === 'mutual') us = us.filter(u => Number(u.is_follow) === 3);
      users = us;
    } else if (view === 'fans'){
      const d = await get('/api/userfans?userid=' + encodeURIComponent(String(myUid)), 15000);
      users = arr(d.users).map(x => x.user || x);
    }
    users = users.filter(u => u && (u.userid || u.user_id));
    $('#feedSub').textContent = users.length ? users.length + ' 人' : '';
    if (!users.length){
      const tips = { friend: '还没有好友', mutual: '还没有互相关注的人',
                     follow: '还没有关注任何人', fans: '还没有粉丝' };
      body.innerHTML = '<div class="act-empty">' + esc(tips[view] || '暂无数据') + '</div>';
      return;
    }
    const REL = { 1: '已关注', 2: '粉丝', 3: '互相关注' };
    body.innerHTML = '<div class="fr-list">' + users.map(u => {
      const id = u.userid || u.user_id || '';
      const av = u.avatar || u.avartar || '';
      const nm = u.username || u.name || '';
      const lv = (u.level_info && u.level_info.level) || u.level || 0;
      const lvHtml = lv ? (levelBadge(lv) || '<span class="fr-lv">Lv.' + lv + '</span>') : '';
      const got = arr(u.medals).filter(m => m && Number(m.achieved) === 1 && m.img_url);
      const bd = got.find(m => Number(m.medal_id) === 31) || got[0];
      const bHtml = bd
        ? '<img class="fr-cert" src="' + imgU(bd.img_url) + '" loading="lazy" alt="" title="' +
          esc(String(bd.name || '认证')) + '" onerror="imgFallback(this)">'
        : '';
      const tags = (bHtml || lvHtml) ? '<span class="fr-tags">' + bHtml + lvHtml + '</span>' : '';
      const rel = view === 'friend' ? '好友' : (REL[Number(u.is_follow)] || '');
      return '<div class="fr-row" data-uid="' + esc(String(id)) + '">' +
        (av ? '<img class="fr-av" src="' + imgU(av) + '" loading="lazy" alt="" onerror="imgFallback(this)">'
            : '<div class="fr-av ph"></div>') +
        '<div class="fr-main">' +
          '<div class="fr-name">' + esc(nm) + tags + '</div>' +
          (rel ? '<div class="fr-meta">' + esc(rel) + '</div>' : '') +
        '</div><span class="fr-go">›</span>' +
      '</div>';
    }).join('') + '</div>';
    body.querySelectorAll('.fr-row[data-uid]').forEach(x => {
      const uid = x.dataset.uid;
      if (uid) x.onclick = () => openUser(uid);
    });
  }catch(e){
    body.innerHTML = '<div class="notice">加载失败：' + esc(e.message) + '</div>';
  }
}

/* ── 会话（导航栏）── */
function talkListHTML(d){
  const talks = arr((d.result || {}).user_talks).filter(t => !t.hidden);
  if (!talks.length) return { count: 0, html: '<div class="empty">还没有会话</div>' };
  return {
    count: talks.length,
    html: '<div class="talk-list">' + talks.map(t => {
      const g = t.chat_group_info || {};
      const isGroup = t.entry === 'chat_group';
      const name = isGroup ? (g.chat_group_name || '') : (t.remarks || t.nickname || '');
      const pic = isGroup ? (g.chat_group_avatar || '') : (t.avatar || '');
      const unread = Number(t.new_msg_count) || 0;
      const tSec = t.update_time ? Math.floor(t.update_time / 1000) : 0;
      return '<div class="talk-row" data-gid="' + esc(String(g.chat_group_id || '')) + '">' +
        (pic ? '<img class="av' + (isGroup ? ' grp' : '') + '" src="' + imgU(pic) + '" loading="lazy" alt="" onerror="imgFallback(this)">'
             : '<span class="av"></span>') +
        '<span class="meta">' +
          '<span class="top">' +
            '<span class="nm">' + esc(name) + '</span>' +
            (t.is_top ? '<span class="pin">置顶</span>' : '') +
            (tSec ? '<span class="tm">' + ts(tSec) + '</span>' : '') +
          '</span>' +
          '<span class="msg">' +
            (t.is_mention ? '<em class="at">[有人@我]</em> ' : '') +
            esc((t.last_msg || '').slice(0, 60)) +
          '</span>' +
        '</span>' +
        (unread ? '<span class="badge">' + (unread > 99 ? '99+' : unread) + '</span>' : '') +
      '</div>';
    }).join('') + '</div>'
  };
}

async function renderTalks(box){
  const stage = box || $('#stage');
  stage.innerHTML = '<div class="spinner"></div>';
  try{
    const d = await get('/api/pc?k=talks');
    if (d.need_pc_login){
      stage.innerHTML = '<div class="notice"><b>需要 PC 端授权</b><br>' +
        '会话列表用的是 PC 接口，当前凭据调不通。到账号菜单点「再扫一次」即可。</div>';
      return;
    }
    const r = talkListHTML(d);
    $('#feedSub').textContent = r.count ? r.count + ' 个会话' : '';
    stage.innerHTML = r.html;
  }catch(e){
    stage.innerHTML = '<div class="notice">会话加载失败：' + esc(e.message) + '</div>';
  }
}


/* ── 好友列表（/heyboxpc/friend/list，需要 PC 授权）──
   渲染成 HTML 供消息面板复用。返回 {ok:false, reason} 表示需要授权。 */
function friendListHTML(d){
  if (d.need_pc_login){
    return {
      ok: false,
      html: '<div class="act-empty">好友列表用的是 PC 端接口，当前凭据调不通。<br>' +
            '到账号菜单点「再扫一次」授权后即可查看。</div>'
    };
  }
  const fs = arr((d.result || {}).friends);
  const rooms = arr((d.result || {}).friend_room);
  if (!fs.length && !rooms.length){
    return { ok: true, count: 0, html: '<div class="act-empty">还没有好友</div>' };
  }
  let h = '';
  if (fs.length){
    h += '<div class="fri-list">' + fs.map(f => {
      const u = f.user || f;
      const uid = String(u.userid || u.user_id || u.heybox_id || '');
      const lv = (u.level_info && u.level_info.level) || u.level || 0;
      const online = f.state === 1;
      return '<div class="fri-row" data-uid="' + esc(uid) + '">' +
        (u.avatar ? '<img class="av" src="' + imgU(u.avatar) + '" loading="lazy" alt="" onerror="imgFallback(this)">'
                  : '<span class="av"></span>') +
        '<span class="meta">' +
          '<span class="nm">' + esc(u.username || u.nickname || '') +
            (lv ? (levelBadge(lv) || '') : '') + '</span>' +
          '<span class="st">' + (online ? '在线' : '离线') + '</span>' +
        '</span>' +
        (online ? '<span class="fri-dot on"></span>' : '<span class="fri-dot"></span>') +
      '</div>';
    }).join('') + '</div>';
  }
  if (rooms.length){
    h += '<div class="ac-sec">好友房 <span>' + rooms.length + '</span></div><div class="fri-list">' +
      rooms.map(r =>
        '<div class="fri-row">' +
          (r.avatar ? '<img class="av" src="' + imgU(r.avatar) + '" loading="lazy" alt="" onerror="imgFallback(this)">'
                    : '<span class="av"></span>') +
          '<span class="meta"><span class="nm">' + esc(r.name || r.title || '') + '</span>' +
          '<span class="st">' + esc(r.desc || '') + '</span></span>' +
        '</div>').join('') + '</div>';
  }
  return { ok: true, count: fs.length + rooms.length, html: h };
}

/* ── 事件 ─────────────────────────────────────────── */
$$('#nav button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));

async function renderTopics(box){
  const stage = box || $('#stage');
  stage.innerHTML='<div class="spinner"></div>';
  try{
    const d=await get('/api/topics'); const r=d.result||{};
    const obj=v=>v&&typeof v==='object';
    let all=[]; arr(r.categories).forEach(c=>obj(c)&&((c.topics||c.list||[]).forEach(t=>obj(t)&&all.push(t))));
    if(!all.length){
      const hot=r.latest_hot_topics;
      if(Array.isArray(hot)) all=hot.filter(obj);
      else if(obj(hot)) all=arr(hot.children).filter(obj);
    }
    stage.innerHTML=`<div class="post-list"><div class="card-block" style="padding:16px 18px">
      <div style="display:flex;gap:7px;flex-wrap:wrap">${all.slice(0,48).map(t=>
        `<button class="btn-ghost" data-cid="${t.topic_id||t.id}" data-cname="${esc(t.name||t.topic_name||'')}">${esc(t.name||t.topic_name||'')}</button>`).join('')}</div>
      </div></div>`;
    $$('#stage [data-cid]').forEach(b=>b.onclick=()=>openCommunity(b.dataset.cid,b.dataset.cname,null));
    $('#feedSub').textContent=`${all.length} 个话题`;
  }catch(e){ stage.innerHTML=`<div class="notice">话题加载失败：${esc(e.message)}</div>`; }
}

async function renderGames(box){
  const stage=box||$('#stage');
  stage.innerHTML='<div class="spinner"></div>';
  try{
    const d=await get('/api/game?offset=0'); const blocks=d.all_list||[];
    let cards=[];
    blocks.forEach(b=>arr(b.items).forEach(it=>{
      const hc=it.header_content||{};
      const t=hc.title||it.name||it.game_name||'';
      const im=hc.img||hc.img_gif||it.icon||it.image||'';
      if(t) cards.push({t,im});
    }));
    if(!cards.length){ stage.innerHTML='<div class="empty">暂无推荐</div>'; return; }
    stage.innerHTML=`<div class="post-list"><div class="card-block" style="padding:14px 16px">
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(118px,1fr));gap:12px">
      ${cards.map(c=>`<div>${c.im?`<img src="${imgU(c.im)}" loading="lazy" style="width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:6px;background:var(--surface-3)" onerror="imgFallback(this)">`:''}
        <div style="font-size:11px;margin-top:6px;color:var(--text-2);line-height:1.4">${esc(c.t)}</div></div>`).join('')}
      </div></div></div>`;
    $('#feedSub').textContent=`${cards.length} 个推荐位`;
  }catch(e){ stage.innerHTML=`<div class="notice">${esc(e.message)}</div>`; }
}

/* 胶囊内任意位置都能拖窗口 —— 用「阈值拖动」自己实现：
   按下时不立刻移动，位移超过 4px 才判定为拖动并开始移动窗口；
   没超过就松开，仍然是一次正常点击（按钮、搜索框照常用）。
   不用 pywebview 的 drag-region：它是 mousedown 立即启动拖动，按钮会失效。 */
(function capsuleDrag(){
  const cap = document.querySelector('.topbar-inner');
  if (!cap) return;
  let state = 'idle';            // idle | pending | dragging
  let sx = 0, sy = 0, wx = 0, wy = 0, dragged = false, raf = 0, nx = 0, ny = 0;

  cap.addEventListener('mousedown', async (e) => {
    if (e.button !== 0) return;
    if (e.target.closest && e.target.closest('input,textarea,select')) return;
    state = 'pending';
    dragged = false;
    sx = e.screenX; sy = e.screenY;
    const api = window.pywebview && window.pywebview.api;
    if (api && api.get_pos){
      try { const p = await api.get_pos(); wx = p[0] || 0; wy = p[1] || 0; } catch(_) {}
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (state === 'idle') return;
    const dx = e.screenX - sx, dy = e.screenY - sy;
    if (state === 'pending'){
      if (Math.hypot(dx, dy) < 4) return;
      state = 'dragging';
      dragged = true;
    }
    if (state !== 'dragging') return;
    nx = wx + dx; ny = wy + dy;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const api = window.pywebview && window.pywebview.api;
      if (api && api.move_to) api.move_to(nx, ny);
    });
  });

  window.addEventListener('mouseup', () => {
    if (state === 'dragging'){
      /* 拖完的那次 click 要吞掉，否则松手会误触按钮 */
      setTimeout(() => { dragged = false; }, 0);
    }
    state = 'idle';
  });

  window.addEventListener('click', (e) => {
    if (dragged){
      e.stopPropagation();
      e.preventDefault();
      dragged = false;
    }
  }, true);
})();

/* 记录按下位置：拖动选字后松手浏览器仍会派发 click，
   用它和 click 坐标比对，位移过大的不算点击 */
let _downX = 0, _downY = 0;
document.addEventListener('mousedown', e => { _downX = e.clientX; _downY = e.clientY; }, true);

/* 全局点击委托 */
document.addEventListener('click',e=>{
  /* 动态/收藏/历史里的点赞（ac-like）—— 和卡片点赞一样，只是选择器不同 */
  const acLike = e.target.closest && e.target.closest('.ac-like[data-like]');
  if (acLike && !acLike.closest('.pc-foot')){
    e.stopPropagation(); e.preventDefault();
    if (acLike.dataset.busy) return;
    acLike.dataset.busy = '1';
    const lid = acLike.dataset.like;
    const bEl = acLike.querySelector('b');
    const oldN = Number((bEl && bEl.textContent) || 0);
    const liked = acLike.classList.contains('on');
    const nextN = Math.max(0, oldN + (liked ? -1 : 1));
    if (bEl) bEl.textContent = String(nextN);
    acLike.classList.toggle('on', !liked);
    if (typeof playPop === 'function') playPop(acLike);
    get('/api/like?linkid=' + encodeURIComponent(lid) + '&action=' + (liked ? 'cancel' : 'add'), 12000)
      .then(d => { if (d && d.ok === false) throw new Error(d.msg || 'fail'); })
      .catch(() => {
        if (bEl) bEl.textContent = String(oldN);
        acLike.classList.toggle('on', liked);
        if (typeof toast === 'function') toast('操作失败');
      })
      .finally(() => { delete acLike.dataset.busy; });
    return;
  }
  /* 列表页点赞：和收藏一样，点了不能触发卡片跳转。
     以前这里只是个图标，压根没有点击处理。 */
  const likeEl = e.target.closest && e.target.closest('.pc-like[data-like]');
  if (likeEl){
    e.stopPropagation(); e.preventDefault();
    if (likeEl.dataset.busy) return;
    likeEl.dataset.busy = '1';
    const lid = likeEl.dataset.like;
    const bEl = likeEl.querySelector('b');
    const oldN = Number((bEl && bEl.textContent) || 0);
    const liked = likeEl.classList.contains('on');
    const nextN = Math.max(0, oldN + (liked ? -1 : 1));
    if (bEl) bEl.textContent = String(nextN);
    likeEl.classList.toggle('on', !liked);
    playPop(likeEl);
    get('/api/like?linkid=' + encodeURIComponent(lid) + '&action=' + (liked ? 'cancel' : 'add'), 12000)
      .then(d => {
        if (d && (d.ok === false)) throw new Error(d.msg || 'fail');
        const n = Number(d && (d.up || d.count));
        if (bEl && n > 0) bEl.textContent = String(n);
        /* 服务端只回 ok，真实数字再拉一次 favcount 覆盖掉本地乐观值 */
        try { ovSet(lid, { like: liked ? 0 : 1, likeCount: nextN }); applyStatOverride(lid); refreshPostStats(lid, likeEl.closest('.post-card'), { like: liked ? 0 : 1, likeBase: oldN }); } catch(e){}
        if (typeof toast === 'function') toast(liked ? '已取消点赞' : '已点赞');
      })
      .catch(err => {
        if (bEl) bEl.textContent = String(oldN);
        likeEl.classList.toggle('on', liked);
        if (typeof toast === 'function') toast((err && err.message) || '点赞失败');
      })
      .finally(() => { delete likeEl.dataset.busy; });
    return;
  }
  /* 内容标签：点了按标签文字搜内容 */
  const ctag = e.target.closest && e.target.closest('.pc-ctag[data-ctag]');
  if (ctag && ctag.dataset.ctag){
    e.stopPropagation(); e.preventDefault();
    doSearch(ctag.dataset.ctag);
    return;
  }
  /* 话题：点了搜该话题 */
  const htag = e.target.closest && e.target.closest('.pc-hashtag[data-hashtag]');
  if (htag && htag.dataset.hashtag){
    e.stopPropagation(); e.preventDefault();
    doSearch(htag.dataset.hashtag);
    return;
  }
  /* 分享：复制 share_url 或帖子链接 */
  const sh = e.target.closest && e.target.closest('.pc-share[data-share], .pf-share[data-share]');
  if (sh && sh.dataset.share){
    e.stopPropagation(); e.preventDefault();
    if (typeof playPop === 'function') playPop(sh);
    const url = sh.dataset.share;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url);
      else { const t = document.createElement('textarea'); t.value = url; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
      if (typeof toast === 'function') toast('链接已复制');
    } catch(err){ if (typeof toast === 'function') toast('复制失败'); }
    return;
  }
  /* 评论数：先播一下点击反馈，再打开帖子 */
  const pcStat = e.target.closest && e.target.closest('.pc-foot > .pc-stat');
  if (pcStat){
    e.stopPropagation(); e.preventDefault();
    if (typeof playPop === 'function') playPop(pcStat);
    const cardEl = pcStat.closest('.post-card[data-id]');
    if (cardEl) setTimeout(() => { try { openPost(cardEl.dataset.id, cardEl); } catch(err){} }, 130);
    return;
  }
  /* 视频区域（封面、播放器、全屏中的控件）一律不往卡片详情跳 */
  if(e.target.closest && (e.target.closest('.pc-video') || e.target.closest('video') || e.target.closest('.post-video'))) return;
  const chip=e.target.closest('.pc-topic[data-topic]');
  if(chip&&chip.dataset.topic){ e.stopPropagation(); openCommunity(chip.dataset.topic,chip.dataset.tname||chip.textContent,null,true); return; }
  const usr=e.target.closest('[data-user]');
  if(usr&&usr.dataset.user){ e.stopPropagation(); openUser(usr.dataset.user); return; }
  const c=e.target.closest('.post-card[data-id]');
  if(c){
    /* 拖动过（选中文字、滑屏）不算点开：按下与松开的坐标差超过 6px 就跳过 */
    if(Math.hypot(e.clientX - _downX, e.clientY - _downY) > 6) return;
    /* 还有文字被选中时也不跳，方便复制 */
    const sel = window.getSelection();
    if(sel && String(sel).trim()) return;
    openPost(c.dataset.id, c);
  }
});

/* 滚动加载 */
const scroller = document.querySelector('#scroller');
const topbarEl = document.querySelector('#topbar');
/* 滞回：下滑超过 96 才收，回到 72 以下才展开。
   单一阈值会让顶部来回抖，搜索框宽度跟着一抽一抽的。 */
function syncTopbar(){
  if (!topbarEl) return;
  const st = scroller ? scroller.scrollTop : window.scrollY;
  const on = topbarEl.classList.contains('scrolled');
  if (!on && st > 96) topbarEl.classList.add('scrolled');
  else if (on && st < 72) topbarEl.classList.remove('scrolled');
}

/* 滚动：原生滚动 + rAF 节流。
   之前这里还挂了一个 window wheel 兜底手动改 scrollTop，跟原生滚动打架，
   每帧强制同步布局，滚起来一卡一卡的 —— 已移除。 */
let scrollRaf = 0;
function syncToTop(){
  const btn = $('#toTop');
  if (!btn) return;
  btn.classList.toggle('show', (scroller ? scroller.scrollTop : 0) > 700);
}
scroller.addEventListener('scroll', () => {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    syncTopbar();
    syncToTop();
    if (!['feeds','news','community'].includes(state.tab)) return;
    if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 620) loadMore();
  });
}, { passive: true });
if ($('#toTop')) $('#toTop').onclick = () => {
  scroller.scrollTo({ top: 0, behavior: 'smooth' });
};
/* 刷新推荐：清空列表、回到顶部、重新拉第一页 */
function refreshFeed(){
  const st = document.querySelector('#stage');
  /* 当前不在信息流页时，刷新按钮应该重绘当前页，而不是把页面刷成推荐流 */
  if (state.tab === 'daily'){ renderDailyPage(st); return; }
  if (state.tab === 'rank'){ renderRankPage(st); return; }
  if (state.tab === 'scontent'){ renderSearchPage('link', st); return; }
  state.offset = 0;
  state.done = false;
  state.seenIds = new Set();
  state.loading = false;
  state.forceRefresh = true;      /* 只有这个入口会真正拉新内容 */
  state.freshSince = Date.now();
  favCache.clear && favCache.clear();
  if (st) st.innerHTML = '';   /* 清空即可，加载圈由 loadMore 自己插/删 */
  scroller.scrollTo({ top: 0, behavior: 'auto' });
  const rb = document.getElementById('feedRefresh');
  if (rb) rb.classList.remove('hint');
  loadMore();
}
const rfb = document.getElementById('feedRefresh');
if (rfb){
  rfb.classList.add('show');                 /* 刷新按钮常驻 */
  rfb.onclick = () => { rfb.classList.add('spin'); setTimeout(() => rfb.classList.remove('spin'), 600); refreshFeed(); };
}

/* 快捷键 */
const isShown = (sel) => {
  const el = $(sel);
  return !!(el && el.classList && el.classList.contains('show'));
};
document.addEventListener('keydown',e=>{
  const ae = document.activeElement || {};
  const inInput=['INPUT','TEXTAREA'].includes(ae.tagName);
  if(e.key==='Escape'){
    /* ── 统一「从最上层往下关」 ───────────────────────────
       把所有可能打开的浮层列出来，各自带关闭函数；
       运行时取实际的 computed z-index（面板被临时抬高过也准），
       只关掉最上面那一个。这样不用再维护一堆 if 顺序，
       也不会出现「ESC 关错层」。 */
    /* 视频播放层是面板内部的子层（z-index 相对面板），不能参与全局比大小，
       只要有它在开着就先关它 */
    const ply = document.querySelector('#gdPlayer');
    if (ply && ply.classList.contains('show') && typeof closeGamePlayer === 'function'){
      return closeGamePlayer();
    }
    const LAYERS = [
      ['#viewer',        () => closeViewer()],
      ['#acctMenu',      () => { const m = $('#acctMenu'); if (m) m.classList.remove('show'); }],
      ['#chorusModal',   () => { if (typeof closeChorusPicker === 'function') closeChorusPicker(); else $('#chorusModal').classList.remove('show'); }],
      ['#composeModal',  () => { if (typeof closeCompose === 'function') closeCompose(); else $('#composeModal').classList.remove('show'); }],
      ['#searchModal',   () => closeSearch()],
      ['#loginModal',    () => closeLogin()],
      ['#settingsModal', () => $('#settingsModal').classList.remove('show')],
      ['#gdPlayer',      () => { if (typeof closeGamePlayer === 'function') closeGamePlayer(); }],
      ['#gdSheet',       () => { if (typeof closeSheet === 'function') closeSheet(); }],
      ['#postPanel',     () => closePost()],
      ['#gamePanel',     () => closeGame()],
      ['#userPanel',     () => closeUser()],
      ['#actPanel',      () => closeAct()],
    ];
    let topFn = null, topZ = -Infinity;
    LAYERS.forEach(([sel, fn], idx) => {
      const el = document.querySelector(sel);
      if (!el || !el.classList.contains('show')) return;
      const z = parseInt(getComputedStyle(el).zIndex, 10);
      const zz = isFinite(z) ? z : 0;
      /* z 相同（或都没设）时，列表里靠后的算「更内层」，优先关 */
      if (zz > topZ || (zz === topZ && idx > -1)){ topZ = zz; topFn = fn; }
    });
    if (topFn) return topFn();
  }
  if(!inInput&&(e.key==='/'||(e.ctrlKey&&e.key.toLowerCase()==='f'))){ e.preventDefault(); openSearch(); }
  if(isShown('#viewer')){
    if(e.key==='ArrowLeft') stepViewer(-1);
    if(e.key==='ArrowRight') stepViewer(1);
  }
});

/* 面板背景点击关闭 */
$('#postBackdrop').onclick=closePost;
$('#userBackdrop').onclick=closeUser;

/* 搜索触发：输入框就在胶囊里，点它即展开面板 */
$('#searchTrigger').onclick = openSearch;
/* 点搜索框只聚焦，不自动弹联想面板（面板由搜索图标或输入后触发） */
$('#topSearch').addEventListener('focus', () => { /* no-op */ });
$('#searchModal').onclick = e => { if (e.target.id === 'searchModal') closeSearch(); };
$('#topSearch').addEventListener('input', e => {
  const q = e.target.value.trim();
  clearTimeout(sTimer);
  const open = $('#searchModal').classList.contains('show');
  if (!q) { if (open) renderSearchIdle(); return; }
  /* 有输入才打开面板（单纯点击不会弹），然后给联想 */
  if (!open) openSearch();
  sTimer = setTimeout(() => suggest(q), 240);
});
$('#topSearch').addEventListener('keydown', e => {
  if (e.key === 'Enter') doSearch();
  if (e.key === 'Escape') closeSearch();
});

/* 登录 */
if ($('#loginBtn')) $('#loginBtn').onclick = openLogin;
if ($('#logoutBtn')) $('#logoutBtn').onclick = async () => {
  await fetch('/api/logout'); toast('已退出登录'); setTimeout(()=>{ refreshMe(); try{ resetFavour(); }catch(e){} }, 500);   /* 不整页刷新 */
};
$('#loginClose').onclick=closeLogin;
$('#qrRefresh').onclick=refreshQr;
$('#loginModal').onclick=e=>{ if(e.target.id==='loginModal') closeLogin(); };

/* 设置 */
$('#backFeeds') && ($('#backFeeds').onclick = navBackCommunity);
$('#chorusMore') && ($('#chorusMore').onclick = openChorusPicker);
$('#chorusClose') && ($('#chorusClose').onclick = closeChorusPicker);
$('#chorusModal') && ($('#chorusModal').onclick = e => { if (e.target.id === 'chorusModal') closeChorusPicker(); });
/* 账号下拉菜单：退出登录 */
(function(){
  const menu = document.querySelector('#acctMenu');
  if (!menu) return;
  document.addEventListener('click', e => {
    if (!e.target.closest('#acctMenu') && !e.target.closest('#acct')) menu.classList.remove('show');
  });
  menu.querySelectorAll('button[data-act]').forEach(b => b.onclick = async () => {
    const act = b.dataset.act;
    if (act === 'logout'){
      menu.classList.remove('show');
      await fetch('/api/logout'); toast('已退出登录'); setTimeout(()=>{ refreshMe(); try{ resetFavour(); }catch(e){} }, 500);   /* 不整页刷新 */
    }
  });
})();

/* 顶栏右侧功能按钮 */
/* 顶栏右侧：data-act 的开面板，data-tab 的切页面（好友/会话） */
$$('.tb-act').forEach(b => {
  b.onclick = () => {
    if (b.dataset.tab) switchTab(b.dataset.tab);
    else openAct(b.dataset.act, b);
  };
});


if ($('#actBackdrop')) $('#actBackdrop').onclick = closeAct;
/* 游戏卡片的成就进度：每款游戏要打一次 /api/gamestats，
   所以做成「可见才拉」+ 并发 3 + 内存缓存，避免一次 24 个请求打满。 */
const __achCache = new Map();
let __achRunning = 0;
const __achQueue = [];
let __achObs = null;
function achFlush(){
  while (__achRunning < 3 && __achQueue.length){
    const job = __achQueue.shift();
    __achRunning++;
    get('/api/gamestats?appid=' + encodeURIComponent(job.appid) +
        (job.uid ? '&userid=' + encodeURIComponent(job.uid) : ''), 12000)
      .then(r => {
        if (!(r && typeof r.achieved === 'number')) return null;
        let lu = 0;
        try { (r.ach_groups || []).forEach(gr => (gr.list || []).forEach(a => { const tt = Number(a.time) || 0; if (a.got && tt > lu) lu = tt; })); } catch(e){}
        return { a: r.achieved, t: r.total, lu: lu };
      })
      .catch(() => null)
      .then(res => {
        __achCache.set(job.appid + ':' + (job.uid || ''), res);
        achPaint(job.el, job.appid, job.uid, res);
      })
      .finally(() => { __achRunning--; achFlush(); });
  }
}
/* V164 · 「最新解锁 · 2 天前」文案 */
function ugAgoTxt(sec){
  const t = Number(sec) || 0;
  if (!t) return '';
  const d = (Date.now() / 1000 - t) / 86400;
  if (d < 1) return '最新解锁 · 今天';
  if (d < 2) return '最新解锁 · 昨天';
  if (d < 7) return '最新解锁 · ' + Math.floor(d) + ' 天前';
  if (d < 30) return '最新解锁 · ' + Math.floor(d / 7) + ' 周前';
  return '最新解锁 · ' + Math.floor(d / 30) + ' 个月前';
}
function achPaint(el, appid, uid, res){
  if (!el || !el.isConnected) return;
  const card = el.closest('.ug-row');
  if (!card) return;
  /* V164 · 环形成就进度（.ug-ring） */
  if (el.classList.contains('ug-ring')){
    const pct = (res && res.t) ? Math.round(res.a / res.t * 100) : null;
    el.style.setProperty('--p', (pct || 0) + '%');
    el.style.setProperty('--rc', pct == null || pct <= 0 ? '#c9d3e0' : (pct >= 66 ? '#e5a23c' : (pct >= 40 ? '#2f86ff' : '#39a56a')));
    const sp = el.querySelector('span'); if (sp) sp.textContent = pct == null ? '—' : pct + '%';
    const nb = card.querySelector('.ug-num b'); if (nb) nb.textContent = (res && res.t) ? (res.a + '/' + res.t) : '—';
    try { if (window.__ugRefresh) window.__ugRefresh(); } catch(e){}
    return;
  }
  /* 旧式文字成就元素（若还有其他地方用） */
  const bar = card.querySelector('.ug-bar-fill');
  if (!res || !res.t){ el.textContent = ''; if (bar) bar.style.width = '0%'; return; }
  const pct2 = Math.round(res.a / res.t * 100);
  el.textContent = res.a + '/' + res.t;
  el.title = '成就进度 ' + res.a + ' / ' + res.t + '（' + pct2 + '%）';
  if (bar) bar.style.width = Math.min(100, pct2) + '%';
}
function watchAchievements(root, uid){
  if (!window.IntersectionObserver) return;
  if (!__achObs){
    __achObs = new IntersectionObserver(list => {
      list.forEach(x => {
        if (!x.isIntersecting) return;
        const el = x.target;
        __achObs.unobserve(el);
        const appid = el.dataset.ach;
        if (!appid) return;
        const auid = el.dataset.uid || el.dataset.achUid || '';
        const ck = appid + ':' + auid;
        if (__achCache.has(ck)){ achPaint(el, appid, auid, __achCache.get(ck)); return; }
        __achQueue.push({ el, appid, uid: auid });
        achFlush();
      });
    }, { root: null, rootMargin: '120px' });
  }
  (root || document).querySelectorAll('.ug-ach[data-ach], .ug-ring[data-ach]').forEach(el => {
    /* V166 · 环形成就用 data-ach-uid 存用户 id；写 data-uid 会让全局悬停卡监听把它当作用户名元素 → 悬停弹卡片 */
    if (el.classList.contains('ug-ring')) el.dataset.achUid = uid || '';
    else el.dataset.uid = uid || '';
    __achObs.observe(el);
  });
}

/* 在线人数统一格式化：解析 "55.2万"/"57万"/8386 → 取整显示，不留小数。
   游戏卡片和游戏详情都走这一个函数，显示规则才一致。 */
function fmtPlayers(v){
  if (v == null || v === '') return '';
  let n = 0;
  if (typeof v === 'number') n = v;
  else {
    const t = String(v).trim();
    let mult = 1, body = t;
    if (t.endsWith('万')) { mult = 10000; body = t.slice(0, -1); }
    else if (t.endsWith('亿')) { mult = 100000000; body = t.slice(0, -1); }
    const f = parseFloat(body);
    n = isFinite(f) ? f * mult : 0;
  }
  if (!n) return '';
  if (n >= 100000000) return Math.round(n / 1e8) + '亿';
  if (n >= 10000) return Math.round(n / 10000) + '万';
  return String(Math.round(n));
}
window.fmtPlayers = fmtPlayers;

/* ══ 内置视频播放器（游戏预告片） ══════════════════════
   Steam / 小黑盒的视频都是 HLS(m3u8)，Chromium 内核不能直接播，
   用本地 vendored 的 hls.js 转成 MSE 喂给 <video>，不跳外部页面。 */
let __hlsLoading = null;
function ensureHls(){
  if (window.Hls) return Promise.resolve(true);
  if (__hlsLoading) return __hlsLoading;
  __hlsLoading = new Promise((resolve) => {
    const sc = document.createElement('script');
    sc.src = '/static/vendor/hls.min.js';
    sc.onload = () => resolve(!!window.Hls);
    sc.onerror = () => resolve(false);
    document.head.appendChild(sc);
  });
  return __hlsLoading;
}
async function playGameVideo(url, title){
  if (!url) return;
  let box = document.querySelector('#gdPlayer');
  if (!box){
    box = document.createElement('div');
    box.id = 'gdPlayer';
    box.className = 'gd-player';
    box.innerHTML =
      '<div class="gd-player-inner">' +
        '<video class="gd-video" controls playsinline preload="metadata"></video>' +
        '<button class="gd-player-x" title="关闭"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg></button>' +
      '</div>';
    document.querySelector('#gamePanel').appendChild(box);
    box.onclick = (ev) => { if (ev.target === box) box.querySelector('.gd-player-x').click(); };
    box.querySelector('.gd-player-x').onclick = () => closeGamePlayer();
  }
  const v = box.querySelector('video');
  const holder = box.querySelector('.gd-player-inner');
  if (holder) holder.style.aspectRatio = '';     /* 先用默认 16:9 */
  v.onloadedmetadata = () => {
    if (holder && v.videoWidth && v.videoHeight){
      holder.style.aspectRatio = v.videoWidth + ' / ' + v.videoHeight;
    }
  };
  box.classList.add('show');
  if (v.__hls){ try{ v.__hls.destroy(); }catch(e){} v.__hls = null; }
  v.removeAttribute('src');
  const isHls = /\.m3u8(\?|$)/i.test(url);
  if (isHls){
    const ok = await ensureHls();
    if (ok && window.Hls && window.Hls.isSupported()){
      const hls = new window.Hls({ maxBufferLength: 20 });
      hls.loadSource(url);
      hls.attachMedia(v);
      v.__hls = hls;
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => { v.play().catch(()=>{}); });
    } else if (v.canPlayType('application/vnd.apple.mpegurl')){
      v.src = url;
      v.play().catch(()=>{});
    } else {
      toast('这个视频格式播不了');
    }
  } else {
    v.src = url;
    v.play().catch(()=>{});
  }
}
function closeGamePlayer(){
  const box = document.querySelector('#gdPlayer');
  if (!box || !box.classList.contains('show')) return false;
  const v = box.querySelector('video');
  if (v){
    try{ v.pause(); }catch(e){}
    if (v.__hls){ try{ v.__hls.destroy(); }catch(e){} v.__hls = null; }
  }
  box.classList.remove('show');
  return true;
}
window.closeGamePlayer = closeGamePlayer;

window.playGameVideo = playGameVideo;

/* ══ 游戏详情面板 ═════════════════════════════════════
   数据 /api/gameinfo?appid=（/game/get_game_infos 单条） */
async function openGame(appid, name, onlineRaw, fromBack, uid, startTab){
  if (!appid) return;
  /* V195 · 页面栈：旧游戏整页摘进栈（保留统计页/滚动），新页用新建面板 */
  window.__pagePushTop('game', appid);
  window.__pageEnsure('game');
  window.__pageTop = { kind: 'game', id: String(appid) };
  if (!fromBack){
    window.__gameStack = window.__gameStack || [];
    const top = window.__gameStack[window.__gameStack.length - 1];
    if (!top || String(top.appid) !== String(appid)){
      window.__gameStack.push({ appid: String(appid), name: name || '',
                                online: onlineRaw == null ? '' : onlineRaw,
                                uid: uid == null ? '' : uid,
                                tab: startTab || 'game' });
    }
  }
  const panel = document.querySelector('#gamePanel');
  const bd = document.querySelector('#gameBackdrop');
  const inner = document.querySelector('#gamePanelInner');
  if (!panel || !inner) return;
  /* 层级：游戏面板盖在资料页(86)与帖子详情(90)之上，遮罩 95 */
  panel.style.setProperty('z-index', '96', 'important');
  if (bd) bd.style.setProperty('z-index', '95', 'important');
  /* V194 · 资料页若当前被抬到游戏面板之上（z 120，从游戏内打开的资料页）→ 打开游戏时把它压回 85，
     否则游戏详情会被资料页挡住，看起来「面板没出来」。关闭游戏后恢复 */
  const _upW = document.querySelector('#userPanel'), _ubdW = document.querySelector('#userBackdrop');
  if (_upW && _upW.classList.contains('show')){
    const _uz = Number((_upW.style.getPropertyValue('z-index') || '0').replace(/[^0-9]/g, '')) || 0;
    if (_uz > 96){
      _upW.dataset.gzPrev = _upW.style.getPropertyValue('z-index');
      if (_ubdW && _ubdW.style.getPropertyValue('z-index')) _ubdW.dataset.gzPrev = _ubdW.style.getPropertyValue('z-index');
      _upW.style.setProperty('z-index', '85', 'important');
      if (_ubdW) _ubdW.style.setProperty('z-index', '84', 'important');
    }
  }
  panel.classList.add('show');
  if (bd) bd.classList.add('show');
  inner.scrollTop = 0;               /* 换游戏时回到顶部，别停在上一个的滚动位置 */
  const __gdCloseSvg = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>';
  inner.innerHTML = '<div class="panel-bar"><button class="btn-back icon-only" onclick="closeGame()" title="关闭">' +
    __gdCloseSvg + '</button></div>' +
    '<div class="game-detail">' +
      '<div class="gd-tabs"><span class="gd-thumb" aria-hidden="true"></span>' +
        '<button class="on" data-gtab="game">游戏</button><button data-gtab="stats">统计</button></div>' +
      '<div class="gd-pane" data-pane="game"><div class="gd-loading"><div class="spinner"></div></div></div>' +
      '<div class="gd-pane" data-pane="stats" hidden><div id="gdStats"><div class="gd-loading"><div class="spinner"></div></div></div></div>' +
    '</div>';
  /* V192 · 加载中也能切换页签（spinner 固定在 pane 里，不再先居中再跳走） */
  let pendingTab = startTab || '';
  (() => {
    const tb = inner.querySelector('.gd-tabs');
    if (!tb) return;
    const th = tb.querySelector('.gd-thumb');
    const move = (btn) => { if (!th || !btn) return; th.style.width = btn.offsetWidth + 'px'; th.style.transform = 'translateX(' + btn.offsetLeft + 'px)'; };
    tb.querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        tb.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        const want = b.dataset.gtab;
        pendingTab = want;
        inner.querySelectorAll('.gd-pane').forEach(pn => { pn.hidden = pn.dataset.pane !== want; });
        move(b);
        inner.scrollTop = 0;
      };
    });
    move(tb.querySelector('button.on'));
    if (pendingTab){
      const bt = tb.querySelector('button[data-gtab="' + pendingTab + '"]');
      if (bt && !bt.classList.contains('on')) bt.click();
    }
  })();
  try{
    const d = await get('/api/gameinfo?appid=' + encodeURIComponent(appid), 15000);
    const g = (d && d.game) || {};
    if (!g.name){
      inner.innerHTML = '<div class="panel-bar"><button class="btn-back icon-only" onclick="closeGame()" title="关闭">' +
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></button></div>' +
        '<div class="act-empty">没有拿到这个游戏的资料</div>';
      return;
    }
    const pr = g.price || {};
    const hp = g.heybox_price || {};
    const disc = Number(pr.discount) || 0;
    /* 评分块：App 显示的是「拥有这款游戏」玩家的评分人数（comment_scores 里 score_type_name=拥有），
       不是顶层 comment_stats（那个含全部，数字会偏大） */
    const ownScore = arr(g.comment_scores).find(x => String(x.score_type_name || '') === '拥有') || {};
    const scoreVal = ownScore.score || g.score || '';
    const scoreNum = Number((ownScore.comment_stats || {}).score_comment)
      || Number((g.comment_stats || {}).score_comment) || 0;

    /* menu_v2 里的开发商 / 发行商 / 系列 / DLC 数 */
    const mv = t => {
      const it = arr(g.menu_v2).find(x => x && String(x.type) === t);
      return it ? String(it.value || '') : '';
    };
    const mvi = t => arr(g.menu_v2).find(x => x && String(x.type) === t) || {};
    const pick = (str2, re2) => { const m2 = String(str2 || '').match(re2); return m2 ? m2[1] : ''; };
    const devKey = String(mvi('developer').key || '');
    const pubKey = String(mvi('publisher').key || '');
    const frId = pick(mvi('franchise').prot, /[?&]fid=(\d+)/);
    const devName = mv('developer');
    const pubName = mv('publisher');
    const frName = mv('franchise');
    const dlcNum = mv('dlc').replace(/^查看\s*/, '').replace(/款$/, '');

    /* ── 详情顶部需要的数据：分类标签 / 特性 / 数据格子 ── */
    const chips = arr(g.common_tags).filter(x => x && x.type !== 'steam_aggre' && x.desc)
      .map(x => String(x.desc)).slice(0, 10);
    const aggre = arr(g.common_tags).find(x => x && x.type === 'steam_aggre') || {};
    const feats = (() => {
      const dl = arr(aggre.detail_list);
      const get = n => (dl.find(x => String(x.name || '').indexOf(n) >= 0) || {}).desc || '';
      const out = [];
      if (get('支持中文') === '是') out.push('<span class="gd-feat ok">中文</span>');
      const deck = get('Steam Deck');
      if (deck && deck !== '不支持') out.push('<span class="gd-feat ok">Steam Deck</span>');
      const ppl = get('支持人数');
      if (ppl) out.push('<span class="gd-feat">' + esc(ppl) + '</span>');
      const pad = get('手柄');
      if (pad && pad !== '不支持') out.push('<span class="gd-feat">手柄</span>');
      return out.join('');
    })();
    const statCells = (() => {
      const gd = arr((g.user_num || {}).game_data);
      if (!gd.length) return [];
      return gd.map(x => {
        const desc = String(x.desc || '');
        /* value 只有数字，单位在 hb_rich_text.attrs 里（如 56.5 + 万） */
        const attrs2 = arr((x.hb_rich_text || {}).attrs);
        const txt2 = attrs2.length ? attrs2.map(y => String(y.text || '')).join('').trim() : '';
        const val = txt2 || String(x.value || '');
        const peaks = arr(x.peak_values);
        let spark = '';
        if (peaks.length > 2){
          const vs = peaks.map(p => Number(p.peak_value) || 0);
          const mn = Math.min.apply(null, vs), mx = Math.max.apply(null, vs);
          const W = 100, H = 26, PADT = 3;
          /* 先做一次三点滑动平均，压掉单日毛刺，曲线才顺 */
          const smoothV = vs.map((v, i) => {
            const a = vs[Math.max(0, i - 1)], b = v, c = vs[Math.min(vs.length - 1, i + 1)];
            return (a + b + c) / 3;
          });
          /* 纵轴留一点余量（下界取 0.9×最小、上界取 1.05×最大），
             否则当 15 天数值只差 10% 时会被拉满整格，看着像剧烈震荡 */
          const rawMn = Math.min.apply(null, smoothV), rawMx = Math.max.apply(null, smoothV);
          const smn = rawMn - (rawMx - rawMn) * 0.1;
          const smx = rawMx + (rawMx - rawMn) * 0.05;
          const xy = smoothV.map((v, i) => [
            (i / (smoothV.length - 1) * W),
            (smx === smn ? H / 2 : PADT + (H - PADT) - (v - smn) / (smx - smn) * (H - PADT - PADT))
          ]);
          /* Catmull-Rom → 三次贝塞尔，得到圆滑曲线（不是折线） */
          let d2 = 'M' + xy[0][0].toFixed(2) + ',' + xy[0][1].toFixed(2);
          for (let i = 0; i < xy.length - 1; i++){
            const p0 = xy[i - 1] || xy[i];
            const p1 = xy[i];
            const p2 = xy[i + 1];
            const p3 = xy[i + 2] || p2;
            const c1x = p1[0] + (p2[0] - p0[0]) / 6;
            const c1y = p1[1] + (p2[1] - p0[1]) / 6;
            const c2x = p2[0] - (p3[0] - p1[0]) / 6;
            const c2y = p2[1] - (p3[1] - p1[1]) / 6;
            d2 += ' C' + c1x.toFixed(2) + ',' + c1y.toFixed(2) +
                  ' ' + c2x.toFixed(2) + ',' + c2y.toFixed(2) +
                  ' ' + p2[0].toFixed(2) + ',' + p2[1].toFixed(2);
          }
          const area = d2 + ' L' + W + ',' + H + ' L0,' + H + ' Z';
          spark = '<svg class="gd-spark" viewBox="0 0 100 ' + H + '" preserveAspectRatio="none">' +
            '<path d="' + area + '" class="gd-spark-fill" stroke="none"/></svg>';
        }
        const isTrend = desc.indexOf('趋势') >= 0 && spark;
        /* 可点开的格子：当前在线 / 史低价格 / 平均游戏时间 */
        const tapKey = (desc.indexOf('在线') >= 0 && desc.indexOf('峰值') < 0) ? 'online'
                     : desc.indexOf('平均游戏时间') >= 0 ? 'playtime'
                     : desc.indexOf('史低价格') >= 0 ? 'price' : '';
        const arrow = tapKey ? '<i class="gd-ar">▸</i>' : '';
        return '<div class="gd-stat' + (tapKey || isTrend ? ' tap' : '') + '"' +
          (tapKey ? ' data-sheet="' + tapKey + '"' : (isTrend ? ' data-sheet="trend"' : '')) + '>' +
          (isTrend ? spark : '<b>' + esc(val) + '</b>') +
          '<span>' + esc(desc) + arrow + '</span>' +
        '</div>';
      }).join('');
    })();

    /* V204 · 方案 E1-A 的 2×2 玻璃数据卡（当前在线 / 全语言好评率 / 小黑盒玩家数 / 平均游戏时间） */
    const e1aStats = (() => {
      const gd = arr((g.user_num || {}).game_data);
      if (!gd.length) return '';
      const info = x => {
        const a2 = arr((x.hb_rich_text || {}).attrs);
        const txt = a2.length ? a2.map(y => String(y.text || '')).join('').trim() : '';
        return txt || String(x.value || '');
      };
      const find = re => gd.find(x => re.test(String(x.desc || '')));
      const cur = find(/当前在线/), trend = find(/趋势/);
      const good = find(/好评率/), peak = find(/峰值/);
      const hb = find(/小黑盒玩家/), sales = find(/销量/);
      const avg = find(/平均游戏时间/), low = find(/史低/);
      const cell = (k, v, s, sheet) => v
        ? '<div class="gd-e1st' + (sheet ? ' tap' : '') + '"' + (sheet ? ' data-sheet="' + sheet + '"' : '') + '>' +
            '<div class="k">' + k + '</div><div class="v">' + esc(String(v)) + '</div>' +
            (s ? '<div class="s">' + s + '</div>' : '') +
          '</div>'
        : '';
      return cell('当前在线', cur && info(cur), '', '')
        + cell('全语言好评率', good && info(good), '', '')
        + cell('小黑盒玩家数', hb && info(hb), '', '')
        + cell('平均游戏时间', avg && info(avg), '', '');
    })();

    /* 折扣剩余天数 */
    const daysLeft = (() => {
      const ts = Number(g.deadline_timestamp || pr.deadline_timestamp || (g.price || {}).deadline_timestamp) || 0;
      if (!ts) return 0;
      const d = Math.ceil((ts - Date.now() / 1000) / 86400);
      return d > 0 ? d : 0;
    })();

    const priceHtml = g.is_free || pr.is_free
      ? '<span class="gprice free">免费</span>'
      : (Number(pr.current) > 0
        ? '<span class="gprice">¥' + esc(String(pr.current)) + '</span>' +
          (disc > 0 && pr.initial
            ? '<span class="gprice-old">¥' + esc(String(pr.initial)) + '</span>' +
              '<span class="gprice-off">-' + disc + '%</span>' +
              (Number(pr.is_lowest) ? '<span class="gprice-low">史低</span>' : '')
            : '')
        : '');
    /* 在线人数：没有独立接口，只能从「游戏库」那份数据带过来 */
    const cnNum2 = (v) => {
      if (v == null || v === '') return 0;
      if (typeof v === 'number') return Math.round(v);
      const t = String(v).trim();
      let mult = 1, body = t;
      if (t.endsWith('万')) { mult = 10000; body = t.slice(0, -1); }
      else if (t.endsWith('亿')) { mult = 100000000; body = t.slice(0, -1); }
      const n = parseFloat(body);
      return isFinite(n) ? Math.round(n * mult) : 0;
    };
    const onlineTxt = (() => {
      /* 详情接口自带「当前在线」（user_num.game_data，value 带 万 单位），
         比从游戏库带过来的更准，优先用它 */
      /* 优先用列表传进来的同一个值 —— 列表和详情本来就是两个接口，
         数值天然会差一点；从游戏库点进来时用同一个来源，显示才一致 */
      if (onlineRaw != null && String(onlineRaw) !== '' && fmtPlayers(onlineRaw)){
        return fmtPlayers(onlineRaw);
      }
      const gd = arr((g.user_num || {}).game_data);
      const hit = gd.find(x => String(x.desc || '').indexOf('当前在线') >= 0);
      if (hit && hit.value){
        /* value 只是数字（8280 就是 8280 人；4.7 万的时候
           单位在 hb_rich_text.attrs 的第二段里），所以优先拼 attrs */
        const attrs = arr((hit.hb_rich_text || {}).attrs);
        const txt = attrs.length ? attrs.map(x => String(x.text || '')).join('').trim() : String(hit.value || '');
        return fmtPlayers(txt) || txt;
      }
      const n = cnNum2(onlineRaw);
      if (!n) return '';
      return (typeof onlineRaw === 'string' && /[万亿]/.test(onlineRaw))
        ? onlineRaw
        : (n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + '万' : String(n));
    })();
    /* 平台图标：优先用 platforms_list（每个平台自带 name / platf / img_url）
       · steam → Steam 商店（用 steam_appid 拼）
       · 其它平台（epic/xbox/psn…）→ 小黑盒商城的购买页 purchase_url
         上游没有给各平台的官方商店链接，商城页是能跳的最准确目标 */
    const steamUrl = g.steam_appid ? 'https://store.steampowered.com/app/' + g.steam_appid + '/' : '';
    const buyUrl = g.purchase_url || '';
    const plist = arr(g.platforms_list);
    /* V218 · 只保留能跳转的 Steam 图标（其它平台没有可用链接，按要求去掉） */
    const plats = (plist.length
      ? plist.slice(0, 4).filter(pf => pf.platf === 'steam' && steamUrl).map(pf =>
          '<img class="gplat gplat-steam" data-shop="' + esc(steamUrl) + '" title="在 Steam 商店查看"' +
            ' src="' + imgU(pf.img_url || '') + '" loading="lazy" alt="' + esc(pf.name || 'Steam') +
            '" onerror="imgFallback(this)">'
        ).join('')
      : (steamUrl
          ? arr(g.platforms_icon).slice(0, 1).map(u => '<img class="gplat gplat-steam" data-shop="' + esc(steamUrl) + '" title="在 Steam 商店查看"' +
              ' src="' + imgU(u) + '" loading="lazy" alt="Steam" onerror="imgFallback(this)">').join('')
          : ''));
    inner.innerHTML =
      '<div class="panel-bar"><button class="btn-back icon-only" onclick="closeGame()" title="关闭">' +
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></button></div>' +
      '<div class="game-detail">' +
        '<div class="gd-tabs">' +
          '<span class="gd-thumb" aria-hidden="true"></span>' +
          '<button class="on" data-gtab="game">游戏</button>' +
          '<button data-gtab="stats">统计</button>' +
        '</div>' +
        '<div class="gd-pane" data-pane="game">' +
        /* ── 封面 = 媒体容器：点下面的缩略图，图/视频在封面里显示/播放 ── */
        (() => {
          const shots = arr(g.screenshots);
          const cover = g.image ? imgU(g.image) : '';
          const strip = shots.length
            ? '<div class="gd-media-strip" id="gdStrip">' + shots.map((m, i2) => {
                const th = m.thumbnail || m.url || '';
                const isV = m.type === 'movie';
                return '<div class="gd-shot' + (isV ? ' is-video' : '') + (i2 === 0 && !cover ? ' on' : '') + '"' +
                  ' data-hero="' + esc(String(m.url || th)) + '"' +
                  ' data-kind="' + (isV ? 'video' : 'image') + '"' +
                  ' data-vtitle="' + esc(String(m.name || g.name || '游戏视频')) + '">' +
                  (th ? '<img src="' + imgU(th) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
                  (isV ? '<span class="gd-play">▶</span>' : '') + '</div>';
              }).join('') + '</div>'
            : '';
          if (!cover && !strip) return '';
          return '<div class="gd-cover-card">' +
            '<div class="gd-hero-wrap">' +
            '<div class="gd-hero-media" id="gdHero">' +
              (cover ? '<img class="gd-cover" src="' + cover + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
            '</div>' +
            /* V217 · 封面媒体 上一个 / 下一个（低透明度） */
            '<button type="button" class="gd-hero-nav prev" id="gdHeroPrev" title="上一个" aria-label="上一个">' +
              '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 4.5 7.5 12 15 19.5"/></svg></button>' +
            '<button type="button" class="gd-hero-nav next" id="gdHeroNext" title="下一个" aria-label="下一个">' +
              '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 4.5 16.5 12 9 19.5"/></svg></button>' +
            '</div>' +
            /* 徽章放在 hero 外面 —— 切视频时会重写 hero 的 innerHTML，放里面会被清掉 */
            '<span class="gd-hcount" id="gdHCount">1 / ' + Math.max(1, shots.length + (cover ? 1 : 0)) + '</span>' +
            strip +
          '</div>';
        })() +

        /* ── V204 · 方案 E1-A：玻璃信息卡（标题·评分｜免费+全区价格｜标签） ── */
        '<div class="gd-sec"><div class="gd-ecard">' +
          '<div class="gd-ehead">' +
            '<span class="gd-etitle"><b>' + esc(String(g.name || name || '')) + '</b>' +
              (g.name_en ? '<i>' + esc(String(g.name_en)) + '</i>' : '') + '</span>' +
            (g.score ? '<span class="gd-ebadge">' + esc(String(scoreVal || g.score)) + '</span>' : '') +
            (g.score ? '<span class="gd-enum">' + (scoreNum >= 10000
              ? (scoreNum / 10000).toFixed(1).replace(/\.0$/, '') + '万人评分'
              : String(scoreNum || '') + '人评分') + '</span>' : '') +
          '</div>' +
          '<div class="gd-ehr"></div>' +
          '<div class="gd-eprice">' +
            ((g.is_free || pr.is_free)
              ? '<span class="gd-epmain">免费</span>'
              : (pr.current
                ? '<span class="gd-epmain">¥' + esc(String(pr.current)) + '</span>' +
                  (Number(pr.discount) > 0 && pr.initial && String(pr.initial) !== String(pr.current)
                    ? '<span class="gd-epwas">¥' + esc(String(pr.initial)) + '</span><i class="gd-epoff">-' + esc(String(pr.discount)) + '%</i>' +
                      (Number(pr.is_lowest) === 1 ? '<em class="gd-eplow">史低</em>' : '') : '')
                : '')) +
            '<button type="button" class="gd-eppill" id="gdToPrice">全区价格 / 趋势</button>' +
          '</div>' +
          '<div class="gd-ehr"></div>' +
          (() => {
            /* V216 · 方案 T-A：分组两行（支持 | 类型 | 热） */
            const hotRe = /热门|热销|热卖|促销|史低|新品/;
            const hotChips = chips.filter(c => hotRe.test(c));
            const typeChips = chips.filter(c => !hotRe.test(c));
            return '<div class="gd-echips">' +
              '<div class="gd-tagrow"><span class="gd-tlab">支持</span>' + plats + feats + '</div>' +
              (typeChips.length
                ? '<div class="gd-tagrow"><span class="gd-tlab">类型</span>' +
                  typeChips.map(c => '<span class="gd-echip">' + esc(c) + '</span>').join('') + '</div>'
                : '') +
              (hotChips.length
                ? '<div class="gd-tagrow"><span class="gd-tlab">热</span>' +
                  hotChips.map(c => '<span class="gd-echip hot">' + esc(c) + '</span>').join('') + '</div>'
                : '') +
              '</div>';
          })() +
        '</div></div>' +

        /* ── 数据格子：旧的保留但隐藏（data-sheet 弹层仍可被按钮触发）；显示用 E1-A 2×2 玻璃卡 ── */
        (statCells ? '<div class="gd-statgrid gd-statgrid-old">' + statCells + '</div>' : '') +
        (e1aStats ? '<div class="gd-sec"><div class="gd-e1stats">' + e1aStats + '</div></div>' : '') +
        /* V214 · 当前在线统计（内嵌在 4 张统计卡下面、时长统计上面） */
        (e1aStats
          ? '<div class="gd-sec-t gd-on-t">当前在线统计</div>' +
            '<div class="gd-ecard gd-oncard" id="gdOnCard"></div>'
          : '') +
        /* V213 · 方案 T4：时长统计内嵌在 4 张统计卡下面（数据后填） */
        (e1aStats
          ? '<div class="gd-sec-t gd-sec-t-pt">时长统计</div>' +
            '<div class="gd-ecard gd-ptcard" id="gdPtCard"><div class="gd-loading"><div class="spinner"></div></div></div>' +
            '<div class="gd-ptsec" id="gdHltbHead" hidden><b>通关时长</b><span>数据来源 HowLongToBeat</span></div>' +
            '<div class="gd-htb" id="gdHltb" hidden></div>'
          : '') +

        /* ── 游戏简介 + 获奖 ── */
        (g.about_the_game
          ? '<div class="gd-sec"><div class="gd-sec-t">游戏简介</div>' +
            '<div class="gd-ecard">' +
            (arr(g.game_award).length
              ? '<div class="gd-awards">' + arr(g.game_award).map(a =>
                  '<div class="gd-award">' +
                    '<svg viewBox="0 0 24 24" class="gd-award-ic"><path d="M6 3h12v5a6 6 0 0 1-12 0V3z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M9 18h6M12 14v4" stroke="currentColor" stroke-width="1.4"/></svg>' +
                    '<span class="d">' + esc(String(a.desc || '')) + '</span>' +
                    '<b>' + esc(String(a.detail_name || '')) + '</b>' +
                  '</div>').join('') + '</div>' : '') +
            '<p class="gd-about" data-fold="1">' + emojiText(esc(String(g.about_the_game))) + '</p>' +
            '<button class="gd-more">展开全部</button></div></div>' : '') +

        /* ── 信息两列 ── */
        '<div class="gd-sec-t gd-sec-t-info">详情</div>' +
        '<div class="gd-info2">' +
          (g.release_date ? '<div class="i2"><span>发布时间</span><b>' + esc(String(g.release_date)) + '</b></div>' : '') +
          (devName ? '<div class="i2"><span>开发商</span><b class="tap" data-sheet="dev" data-k="' + esc(devName) +
            '" data-dv="' + esc(devKey) + '" data-dvpub="' + esc(pubKey) + '">' + esc(devName) + ' ›</b></div>' : '') +
          (pubName ? '<div class="i2"><span>发行商</span><b class="tap" data-sheet="pub" data-k="' + esc(pubName) +
            '" data-dv="' + esc(pubKey) + '">' + esc(pubName) + ' ›</b></div>' : '') +
          (frName ? '<div class="i2"><span>系列</span><b class="tap" data-sheet="fr" data-k="' + esc(frName) +
            '" data-fid="' + esc(frId) + '">' + esc(frName) + ' ›</b></div>' : '') +
          /* 发行商下面是 DLCs，系列下面是媒体评分（与 App 版式一致） */
          '<div class="i2"><span>DLCs</span><b class="tap" data-sheet="dlc">' +
            (dlcNum ? '查看 DLC ›' : '无') + '</b></div>' +
          '<div class="i2" id="gdMcCell"><span>媒体评分</span><b class="mcv tap" data-sheet="mc">…</b></div>' +
        '</div>' +

        /* ── 网络延迟预估（数据来自 /proxy/game_rtt_info） ── */

        /* ── 游戏评价（评分统计 + 评价列表） ─────────── */
        '<div class="gd-sec gd-review" id="gdReview">' +
          '<div class="gv-head">' +
            '<span class="gv-title">游戏评价</span>' +
            '<div class="gv-tabs" id="gvTabs">' +
              '<span class="gv-thumb"></span>' +
              '<button class="on" data-t="stat">评分统计</button>' +
              '<button data-t="impress">印象评分</button>' +
            '</div>' +
          '</div>' +
          '<div class="gv-score">' +
            '<div class="gv-big"><b>' + esc(String(scoreVal || g.score || '')) + '</b>' +
              '<span>' + (scoreNum >= 10000 ? (scoreNum / 10000).toFixed(1).replace(/\.0$/, '') + '万人评分'
                                             : String(scoreNum || '') + '人评分') + '</span></div>' +
            '<div class="gv-stars">' + [5,4,3,2,1].map(n => {
              const v = Number(((g.comment_stats || {})['star_' + n]) || 0);
              return '<div class="gv-star"><span class="s">' +
                '<i class="on"></i>'.repeat(n) + '<i></i>'.repeat(5 - n) + '</span>' +
                '<span class="b"><i style="width:' + Math.min(100, v) + '%"></i></span></div>';
            }).join('') + '</div>' +
          '</div>' +
          '<div class="gv-publish" id="gvPublish">' +
            '<div class="gv-pub-main">' +
              '<div class="gv-pub-box">' +
                '<div class="gv-pub-stars" id="gvPubStars">' +
                  [1,2,3,4,5].map(i2 => '<button type="button" class="on" data-s="' + i2 + '">★</button>').join('') +
                '</div>' +
                '<div class="gv-pub-row">' +
                  '<textarea class="gv-pub-input" id="gvPubInput" rows="1" placeholder="说说你对这款游戏的看法…（可以写优缺点、游玩时长、推荐给谁）"></textarea>' +
                  '<span class="gv-pub-btn" id="gvPubSend">发布评价</span>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="gv-pane" id="gvImpress" hidden></div>' +
          '<div class="gv-pane" id="gvTrend" hidden></div>' +
          '<div class="gv-sorts" id="gvSorts">' +
            '<span class="gv-thumb"></span>' +
            '<button class="on" data-sort="recommend">推荐</button>' +
            '<button data-sort="new">最新</button>' +
            '<button data-sort="useful">有用</button>' +
            '<button data-sort="happy">欢乐</button>' +
          '</div>' +
          '<div class="gv-filters" id="gvFilters">' +
            '<div class="gv-drop" data-f="score"><span class="gv-chip">评分 <b>全部</b> ▾</span>' +
              '<div class="gv-menu" hidden>' +
                [['0','全部'],['5','5 星'],['4','4 星'],['3','3 星'],['2','2 星'],['1','1 星']].map(
                  ([v, t], i2) => '<div class="it' + (i2 === 0 ? ' on' : '') + '" data-v="' + v + '">' + t + '</div>'
                ).join('') +
              '</div></div>' +
            '<div class="gv-drop" data-f="dur"><span class="gv-chip">游戏时长 <b>全部</b> ▾</span>' +
              '<div class="gv-menu" hidden>' +
                [['0','全部'],['lt10','10 小时以内'],['10-50','10~50 小时'],['50-100','50~100 小时'],['100-500','100~500 小时'],['gt500','500 小时以上']].map(
                  ([v, t], i2) => '<div class="it' + (i2 === 0 ? ' on' : '') + '" data-v="' + v + '">' + t + '</div>'
                ).join('') +
              '</div></div>' +
            '<div class="gv-drop" data-f="time"><span class="gv-chip">发布时间 <b>全部</b> ▾</span>' +
              '<div class="gv-menu" hidden>' +
                [['0','全部'],['7','最近 7 天'],['30','最近 30 天'],['180','半年内'],['365','一年内']].map(
                  ([v, t], i2) => '<div class="it' + (i2 === 0 ? ' on' : '') + '" data-v="' + v + '">' + t + '</div>'
                ).join('') +
              '</div></div>' +
            '<div class="gv-drop" data-f="len"><span class="gv-chip">评论长度 <b>全部</b> ▾</span>' +
              '<div class="gv-menu" hidden>' +
                [['0','全部'],['short','短评（<50 字）'],['mid','中等（50~200 字）'],['long','长评（>200 字）']].map(
                  ([v, t], i2) => '<div class="it' + (i2 === 0 ? ' on' : '') + '" data-v="' + v + '">' + t + '</div>'
                ).join('') +
              '</div></div>' +
            '<div class="gv-drop" data-f="comtype"><span class="gv-chip" id="gvComtypeChip">是否拥有游戏 <b>全部</b> ▾</span>' +
              '<div class="gv-menu" hidden>' +
                [['','全部'],['1','拥有'],['0','想玩']].map(
                  ([v, t], i2) => '<div class="it' + (v === '' ? ' on' : '') + '" data-v="' + v + '">' + t + '</div>'
                ).join('') +
              '</div></div>' +
          '</div>' +
          '<div id="gvList"><div class="spinner"></div></div>' +
        '</div>' +

        /* ── 最新活动 ─────────────────────────── */
        (g.latest_event && g.latest_event.title
          ? '<div class="gd-sec"><div class="gd-sec-t">最新动态</div>' +
            '<div class="gd-event" data-link="' + esc(String(g.latest_event.link_id || '')) + '">' +
              '<div class="t">' + esc(String(g.latest_event.title || '')) + '</div>' +
              '<div class="m">' + esc(String(((g.latest_event.user || {}).username) || '')) +
                ' · ' + ts(g.latest_event.create_at || 0) +
                ' · ' + Number(g.latest_event.comment_num || 0) + ' 评论</div>' +
            '</div></div>' : '') +

        '</div>' +   /* /game pane */
        '<div class="gd-pane" data-pane="stats" hidden>' +
          '<div id="gdStats"><div class="gd-loading"><div class="spinner"></div></div></div>' +
          '<div id="gdExtraStats"></div>' +
        '</div>' +
      '</div>';
    /* Steam 图标 → 商店页（WebView 里用系统浏览器打开，避免把应用导航走） */
    inner.scrollTop = 0;
    /* 游戏 / 统计 页签切换 */
    const gdThumb = inner.querySelector('.gd-tabs .gd-thumb');
    const gdMoveThumb = (btn) => {
      if (!gdThumb || !btn) return;
      gdThumb.style.width = btn.offsetWidth + 'px';
      gdThumb.style.transform = 'translateX(' + btn.offsetLeft + 'px)';
    };
    inner.querySelectorAll('.gd-tabs button').forEach(b => {
      b.onclick = () => {
        inner.querySelectorAll('.gd-tabs button').forEach(x => x.classList.toggle('on', x === b));
        const want = b.dataset.gtab;
        inner.querySelectorAll('.gd-pane').forEach(pn => {
          pn.hidden = pn.dataset.pane !== want;
        });
        gdMoveThumb(b);
        const stk = window.__gameStack || [];
        const topE = stk[stk.length - 1];
        if (topE && String(topE.appid) === String(appid)) topE.tab = want;
        inner.scrollTop = 0;
      };
    });
    (function initGdThumb(){
      const b0 = inner.querySelector('.gd-tabs button.on');
      if (b0 && gdThumb){ gdThumb.style.transition = 'none'; gdMoveThumb(b0); requestAnimationFrame(() => { gdThumb.style.transition = ''; }); }
    })();
    /* 查看玩家统计 → 切到统计页签 */
    (() => {
      const b = inner.querySelector('#gdToStats');
      if (!b) return;
      b.onclick = () => {
        const t = inner.querySelector('.gd-tabs button[data-gtab="stats"]');
        if (t) t.click();
      };
    })();

    /* ── 底部上滑面板（点信息行里的开发商/发行商/系列/DLCs/媒体评分） ── */
    (() => {
      const host = document.querySelector('#gamePanel');
      if (!host) return;
      let sheet = host.querySelector('#gdSheet');
      if (!sheet){
        sheet = document.createElement('div');
        sheet.id = 'gdSheet';
        sheet.className = 'gd-sheet';
        sheet.innerHTML =
          '<div class="gd-sheet-back"></div>' +
          '<div class="gd-sheet-body"><div class="gd-sheet-bar">' +
            '<span class="t"></span><button class="x" title="关闭"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></button>' +
          '</div><div class="gd-sheet-cnt"></div></div>';
        host.appendChild(sheet);
        sheet.querySelector('.gd-sheet-back').onclick = () => { window.__closeSheetEl(sheet); };
        sheet.querySelector('.x').onclick = (ev) => { ev.stopPropagation(); window.__closeSheetEl(sheet); };
      }
      const titleEl = sheet.querySelector('.t');
      const cntEl = sheet.querySelector('.gd-sheet-cnt');

      window.closeSheet = () => {
        /* V217 · 关掉当前所有打开着的 sheet（页面栈恢复后旧闭包也指向当前 DOM） */
        document.querySelectorAll('.gd-sheet.show, #gdSheet.show').forEach(s2 => window.__closeSheetEl(s2));
      };
      /* V218 · sheet 关闭动画（下滑 + 遮罩淡出） */
      if (!window.__closeSheetEl){
        window.__closeSheetEl = (s2) => {
          if (!s2 || !s2.classList.contains('show') || s2.classList.contains('closing')) return;
          s2.classList.add('closing');
          setTimeout(() => { s2.classList.remove('show'); s2.classList.remove('closing'); }, 230);
        };
      }
      const openSheet = (title) => {
        sheet.classList.remove('pr-light');
        sheet.classList.remove('closing');
        titleEl.textContent = title;
        const oldVer = sheet.querySelector('.gd-sheet-bar .pr-verwrap');
        if (oldVer) oldVer.remove();
        cntEl.innerHTML = '<div class="spinner"></div>';
        sheet.classList.add('show');
        cntEl.scrollTop = 0;
      };
      const fail = (msg) => { cntEl.innerHTML = '<div class="empty" style="padding:24px 0">' + esc(msg) + '</div>'; };

      const priceHtml2 = x => {
        if (x.free) return '<span class="sh-free">免费</span>';
        if (!x.now) return '';
        /* V237 · 划线原价放折扣胶囊前面：¥现价 <s>¥原价</s> -xx% */
        return '<span class="sh-price">¥' + esc(String(x.now)) + '</span>' +
          (x.was && x.disc ? '<s>¥' + esc(String(x.was)) + '</s>' : '') +
          (x.disc ? '<span class="sh-off">-' + x.disc + '%</span>' : '');
      };
      const scoreHtml = sc => {
        const n = Number(sc);
        if (!n) return '<span class="sh-noscore">暂无评分</span>';
        const cls = n >= 9 ? 'a' : n >= 8 ? 'b' : 'c';
        return '<span class="sh-score ' + cls + '">' + esc(String(sc)) + '</span>';
      };

      /* ── DLC ── */
      const showDlc = async () => {
        openSheet('DLC');
        sheet.classList.add('pr-light');
        try {
          const d = await get('/api/gamedlc?appid=' +
            encodeURIComponent(String(g.steam_appid || g.appid || appid)), 20000);
          const list = arr(d && d.dlcs);
          if (!list.length){
            return fail(dlcNum
              ? '小黑盒标注了 ' + dlcNum + ' 款 DLC，但 Steam 没有给出 DLC 明细（这类通常是同系列版本包）'
              : '这款游戏没有 DLC');
          }
          titleEl.textContent = 'DLC · ' + list.length + ' 款';
          const listed = list.length;
          const claimed = Number(String(dlcNum || '').replace(/\D/g, '')) || 0;
          cntEl.innerHTML = '<div class="sh-list">' + list.map(x => {
            const pr2 = x.price || {};
            const off = Number(pr2.discount) || 0;
            return '<div class="sh-row" data-gid="' + esc(String(x.appid)) + '" data-gn="' + esc(String(x.name)) + '">' +
              (x.image ? '<img src="' + imgU(x.image) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
              '<div class="in"><div class="nm">' + esc(String(x.name)) + '</div>' +
              '<div class="sub">' + (x.score ? esc(String(x.score)) + ' 分' : '') + '</div></div>' +
              '<div class="pr">' + (Number(pr2.current) > 0
                ? '<span class="sh-price">¥' + esc(String(pr2.current)) + '</span>' : '') +
                (off ? '<span class="sh-off">-' + off + '%</span>' : '') + '</div></div>';
          }).join('') + '</div>';
          if (claimed > listed){
            cntEl.insertAdjacentHTML('beforeend',
              '<div class="dlc-note">小黑盒标注 ' + claimed + ' 款，其中 ' +
              (claimed - listed) + ' 款是单独售卖内容（升级包 / 通行证等），' +
              'Steam 接口没有把它们列进 DLC 明细</div>');
          }
          cntEl.querySelectorAll('.sh-row[data-gid]').forEach(el => {
            el.onclick = () => { closeSheet(); openGame(el.dataset.gid, el.dataset.gn, '', false, uid); };
          });
        } catch (e) { fail('DLC 加载失败'); }
      };

      /* ── 媒体评分 ── */
      const showMc = async () => {
        openSheet('媒体评分');
        sheet.classList.add('pr-light');
        try {
          const d = await get('/api/mc?appid=' +
            encodeURIComponent(String(g.steam_appid || g.appid || appid)), 15000);
          if (!d || !d.score) return fail('这款游戏没有媒体评分');
          const tt = (d.pos + d.neu + d.neg) || 1;
          const pc = n => Math.round(n / tt * 100);
          const revs = arr(d.reviews);
          cntEl.innerHTML =
            '<div class="mc-head"><span class="logo">Ⓜ</span><b>Metacritic</b></div>' +
            '<div class="mc-sum">' +
              '<div class="big">' + esc(String(d.score)) + '<span>' + d.total + '家媒体汇总</span></div>' +
              '<div class="bars">' +
                [['好评', pc(d.pos), 'p'], ['中评', pc(d.neu), 'n'], ['差评', pc(d.neg), 'g']].map(([lb, v, cls]) =>
                  '<div class="brow"><span class="lb">' + lb + '</span>' +
                  '<span class="track"><i class="' + cls + '" style="width:' + v + '%"></i></span>' +
                  '<b>' + v + '%</b></div>').join('') +
              '</div>' +
            '</div>' +
            '<div class="mc-thead"><span></span><span>媒体名称</span><span>评分</span><span>发布时间</span><span></span></div>' +
            '<div class="mc-list">' + revs.map(r2 =>
              '<div class="mc-item">' +
                '<div class="mc-line">' +
                  (r2.icon ? '<img src="' + imgU(r2.icon) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
                  '<span class="nm">' + esc(String(r2.media || '媒体')) + '</span>' +
                  '<b class="sc">' + esc(String(r2.score)) + '<i>/100</i></b>' +
                  '<span class="dt">' + (() => {
                    const dv2 = String(r2.date || '');
                    if (/^\d{9,}$/.test(dv2)){
                      const t2 = new Date(Number(dv2) * 1000);
                      return t2.getFullYear() + '.' + String(t2.getMonth() + 1).padStart(2, '0') + '.' +
                             String(t2.getDate()).padStart(2, '0');
                    }
                    return esc(dv2);
                  })() + '</span>' +
                  '<span class="ar">⌄</span>' +
                '</div>' +
                '<div class="mc-txt" hidden>' +
                  emojiText(esc(String(r2.text || r2.text_en || '（暂无译文）'))) +
                  (r2.text_en ? '<div class="en">' + esc(String(r2.text_en)) + '</div>' : '') +
                '</div>' +
              '</div>').join('') + '</div>' +
            (revs.length < Number(d.total)
              ? '<div class="mc-note">共 ' + d.total + ' 家媒体，接口可返回 ' + revs.length + ' 条</div>'
              : '');
          cntEl.querySelectorAll('.mc-item').forEach(it => {
            const txt = it.querySelector('.mc-txt');
            const ar = it.querySelector('.ar');
            it.querySelector('.mc-line').onclick = () => {
              txt.hidden = !txt.hidden;
              ar.textContent = txt.hidden ? '⌄' : '⌃';
            };
          });
        } catch (e) { fail('媒体评分加载失败'); }
      };

      /* 品牌主色：优先用接口给的色值，没有就从 logo 里取最饱和的主色 */
      const brandColor = (hex, logo) => new Promise(res => {
        const norm = v => {
          const t = String(v || '').trim();
          if (/^#?[0-9a-fA-F]{6}$/.test(t)) return t[0] === '#' ? t : '#' + t;
          if (/^#?[0-9a-fA-F]{3}$/.test(t)){
            const h2 = t.replace('#', '');
            return '#' + h2[0] + h2[0] + h2[1] + h2[1] + h2[2] + h2[2];
          }
          return '';
        };
        const given = norm(hex);
        if (given) return res(given);
        if (!logo) return res('');
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          try{
            const N = 24;
            const cv = document.createElement('canvas');
            cv.width = N; cv.height = N;
            const cx = cv.getContext('2d');
            cx.drawImage(img, 0, 0, N, N);
            const px = cx.getImageData(0, 0, N, N).data;
            let best = null, bestScore = -1;
            for (let i = 0; i < px.length; i += 4){
              const r2 = px[i], g2 = px[i + 1], b2 = px[i + 2], a2 = px[i + 3];
              if (a2 < 128) continue;
              const mx2 = Math.max(r2, g2, b2), mn2 = Math.min(r2, g2, b2);
              const sat = mx2 === 0 ? 0 : (mx2 - mn2) / mx2;
              const lum = (r2 * 0.299 + g2 * 0.587 + b2 * 0.114) / 255;
              if (lum > 0.94 || lum < 0.06) continue;
              const score = sat * 0.8 + (1 - Math.abs(lum - 0.45)) * 0.2;
              if (score > bestScore){ bestScore = score; best = [r2, g2, b2]; }
            }
            if (!best) return res('');
            const hx = n2 => n2.toString(16).padStart(2, '0');
            res('#' + hx(best[0]) + hx(best[1]) + hx(best[2]));
          } catch (e){ res(''); }
        };
        img.onerror = () => res('');
        img.src = logo;
      });

      /* ── 开发商 / 发行商 / 系列 ── */
      const showFirm = async (kind, name, dv, fid) => {
        const label = kind === 'dev' ? '开发商' : kind === 'pub' ? '发行商' : '系列';
        const isFr = kind === 'fr';
        openSheet(label + ' · ' + name);
        sheet.classList.add('pr-light');
        try {
          const qs = dv ? '&dvpid=' + encodeURIComponent(dv) : (fid ? '&fid=' + encodeURIComponent(fid) : '');
          if (!qs){
            /* 有些厂商（如 Team Jade）小黑盒没给 dvpid，prot 也是空的：
               退化成「当前游戏 + 同发行商的其他作品」 */
            const pubDv = arguments[4] || '';
            let extra = [];
            if (pubDv){
              try{
                const pd = await get('/api/firm?_=3&dvpid=' + encodeURIComponent(pubDv), 20000);
                extra = arr(pd && pd.games);
              } catch (e){ extra = []; }
            }
            const cur = { appid: String(g.steam_appid || g.appid || appid), name: String(g.name || name),
                          image: g.image || g.header_image || cover || '', score: String(g.score || ''),
                          free: !!g.is_free, now: String((g.price || {}).current || ''),
                          was: String((g.price || {}).initial || ''), disc: Number((g.price || {}).discount) || 0 };
            cntEl.innerHTML =
              '<div class="firm-head"><div class="row"><div class="info">' +
                '<div class="nm">' + esc(name) + '</div>' +
                '<div class="ds">小黑盒没有给这家厂商单独的详情页</div>' +
              '</div></div></div>' +
              '<div class="fr-count">当前游戏</div><div class="fr-list" id="fbList"></div>' +
              (extra.length ? '<div class="fr-count" style="margin-top:14px">同发行商作品</div>' +
                '<div class="fr-list" id="fbList2"></div>' : '');
            const mk = x2 =>
              '<div class="fr-row" data-gid="' + esc(String(x2.appid)) + '" data-gn="' + esc(String(x2.name)) + '">' +
                '<div class="cov">' + (x2.image ? '<img src="' + imgU(x2.image) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') + '</div>' +
                '<div class="in"><div class="nm">' + esc(String(x2.name)) + '</div>' +
                  '<div class="pr">' + priceHtml2(x2) + '</div></div>' + scoreHtml(x2.score) + '</div>';
            const l1 = cntEl.querySelector('#fbList');
            l1.innerHTML = mk(cur);
            if (extra.length) cntEl.querySelector('#fbList2').innerHTML = extra.map(mk).join('');
            cntEl.querySelectorAll('[data-gid]').forEach(el => {
              if (!el.dataset.gid) return;
              el.onclick = () => { closeSheet(); openGame(el.dataset.gid, el.dataset.gn, '', false, uid); };
            });
            return;
          }
          const d = await get('/api/firm?_=1' + qs, 15000);
          const games = arr(d && d.games);
          const brand = await brandColor(d.color, d.logo);
          const head =
            '<div class="firm-head' + (isFr ? ' fr' : '') + '"' +
              (brand ? ' style="--brand:' + esc(brand) + '"' : '') + '>' +
              (d.bg ? '<div class="bg" style="background-image:url(' + esc(imgU(d.bg)) + ')"></div>' : '') +
              '<div class="row">' +
                (d.logo ? '<img class="logo" src="' + esc(imgU(d.logo)) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
                '<div class="info"><div class="nm">' + esc(String(d.name || name)) + '</div>' +
                  (d.desc && !isFr ? '<div class="ds">' + esc(String(d.desc)) + '</div>' : '') +
                  (d.follows ? '<div class="fs">' + Number(d.follows).toLocaleString() + ' 关注者</div>' : '') +
                '</div>' +
              '</div>' +
            '</div>';

          /* 竖版封面：Steam 的 library_600x900，取不到再用横向图 */
          const vert = x => (/^\d+$/.test(String(x.appid))
            ? 'https://steamcdn-a.akamaihd.net/steam/apps/' + x.appid + '/library_600x900.jpg'
            : (x.image || ''));

          const rowHtml = x =>
            '<div class="fr-row" data-gid="' + esc(String(x.appid)) + '" data-gn="' + esc(String(x.name)) + '">' +
              '<div class="cov">' +
                (x.image ? '<img src="' + imgU(x.image) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
                (x.disc ? '<span class="off">-' + x.disc + '%</span>' : '') +
              '</div>' +
              '<div class="in"><div class="nm">' + esc(String(x.name)) + '</div>' +
                '<div class="pr">' + priceHtml2(x) + '</div></div>' +
              scoreHtml(x.score) +
            '</div>';

          const renderList = (el, list, emptyMsg) => {
            el.innerHTML = list.length ? list.map(rowHtml).join('')
              : '<div class="empty" style="padding:20px 0">' + esc(emptyMsg) + '</div>';
            el.querySelectorAll('[data-gid]').forEach(x2 => {
              if (!x2.dataset.gid) return;
              x2.onclick = () => { closeSheet(); openGame(x2.dataset.gid, x2.dataset.gn, '', false, uid); };
            });
          };

          if (isFr){
            cntEl.innerHTML = head +
              '<div class="fr-count">' + (Number(d.total) || games.length) + ' 款游戏</div>' +
              '<div class="fr-list" id="frList"></div>';
            renderList(cntEl.querySelector('#frList'), games, '暂无游戏');
          } else {
            /* 精选：全部横向铺开（竖版封面） */
            const picks = arr(d.recommend).length ? arr(d.recommend) : games.slice(0, 6);
            cntEl.innerHTML = head +
              '<div class="firm-sub">精选</div>' +
              '<div class="firm-cards">' + picks.map(x =>
                '<div class="fcard" data-gid="' + esc(String(x.appid)) + '" data-gn="' + esc(String(x.name)) + '">' +
                  '<div class="cv">' +
                    '<img src="' + esc(imgU(vert(x))) + '" loading="lazy" alt="" ' +
                      'onerror="this.src=\'' + esc(imgU(x.image || '')) + '\'">' +
                    '<div class="shade"></div>' +
                    '<div class="ov"><div class="nm">' + esc(String(x.name)) + '</div>' +
                      '<div class="pr">' + priceHtml2(x) + '</div></div>' +
                    scoreHtml(x.score) +
                  '</div>' +
                  (x.tags && x.tags.length ? '<div class="tg">' + esc(x.tags.join(' | ')) + '</div>' : '') +
                '</div>').join('') + '</div>' +
              '<div class="firm-tabs" id="firmTabs">' +
                [['all', '全部'], ['discount', '折扣'], ['newest', '即将推出']].map(([k2, lb], i2) =>
                  '<button class="' + (i2 === 0 ? 'on' : '') + '" data-f="' + k2 + '">' + lb + '</button>').join('') +
              '</div>' +
              '<div class="firm-list" id="firmList"></div>';

            const listEl = cntEl.querySelector('#firmList');
            /* 接口按官方 sort key 再拉一次（service 端目前忽略该参数，所以再本地兜底过滤） */
            const loadTab = async (f, btn) => {
              cntEl.querySelectorAll('#firmTabs button').forEach(x2 => x2.classList.toggle('on', x2 === btn));
              listEl.classList.add('switching');
              let list = games;
              try{
                const qs2 = (dv ? '&dvpid=' + encodeURIComponent(dv) : '') +
                            '&sort=' + encodeURIComponent(f);
                const dd = await get('/api/firm?_=2' + qs2, 20000);
                if (arr(dd && dd.games).length) list = arr(dd.games);
              } catch (e){ list = games; }
              if (f === 'discount') list = list.filter(x => x.disc > 0);
              if (f === 'newest') list = list.filter(x => !x.free && !x.now);
              renderList(listEl, list,
                f === 'discount' ? '暂无可折扣的游戏' : f === 'newest' ? '暂无即将推出的游戏' : '暂无作品');
              listEl.classList.remove('switching');
              listEl.classList.remove('fadein');
              void listEl.offsetWidth;
              listEl.classList.add('fadein');
            };
            loadTab('all', cntEl.querySelector('#firmTabs button'));
            cntEl.querySelectorAll('#firmTabs button').forEach(b => {
              b.onclick = () => loadTab(b.dataset.f, b);
            });
            cntEl.querySelectorAll('.fcard[data-gid]').forEach(el => {
              if (!el.dataset.gid) return;
              el.onclick = () => { closeSheet(); openGame(el.dataset.gid, el.dataset.gn, '', false, uid); };
            });
          }
          /* 简介展开/收起 */
          const ds = cntEl.querySelector('.firm-head .ds');
          if (ds && ds.scrollHeight > ds.clientHeight + 2){
            const b = document.createElement('button');
            b.className = 'ds-toggle';
            b.textContent = '展开';
            b.onclick = () => {
              const on = ds.classList.toggle('open');
              b.textContent = on ? '收起' : '展开';
            };
            ds.insertAdjacentElement('afterend', b);
          }
        } catch (e) { fail('加载失败'); }
      };

      /* ── 当前在线统计 ── */
      const showOnline = () => {
        openSheet('当前在线统计');
        const gd = arr((g.user_num || {}).game_data);
        const pick = d2 => gd.find(x => String(x.desc || '').indexOf(d2) >= 0) || {};
        const txt = x => {
          const a2 = arr((x.hb_rich_text || {}).attrs);
          return a2.length ? a2.map(y => String(y.text || '')).join('') : String(x.value || '');
        };
        const cur = pick('当前在线');
        const peak = pick('峰值');
        const trend = gd.find(x => String(x.desc || '').indexOf('趋势') >= 0) || {};
        const pv = arr(trend.peak_values).map(p2 => ({ t: Number(p2.time) || 0, v: Number(p2.peak_value) || 0 }));
        if (!pv.length) return fail('没有在线数据');
        const mn = Math.min.apply(null, pv.map(p2 => p2.v));
        const mx = Math.max.apply(null, pv.map(p2 => p2.v));
        const W = 100, H = 46;
        const pts = pv.map((p2, i2) => [
          i2 / (pv.length - 1) * W,
          mx === mn ? H / 2 : 4 + (H - 8) - (p2.v - mn) / (mx - mn) * (H - 8)
        ]);
        let d3 = 'M' + pts[0][0].toFixed(1) + ',' + pts[0][1].toFixed(1);
        for (let i2 = 1; i2 < pts.length; i2++){
          const p0 = pts[i2 - 1], p1 = pts[i2];
          const cx = (p0[0] + p1[0]) / 2;
          d3 += ' C' + cx.toFixed(1) + ',' + p0[1].toFixed(1) + ' ' + cx.toFixed(1) + ',' + p1[1].toFixed(1) +
                ' ' + p1[0].toFixed(1) + ',' + p1[1].toFixed(1);
        }
        const area = d3 + ' L' + W + ',' + H + ' L0,' + H + ' Z';
        const fmt = n2 => n2 >= 10000 ? (n2 / 10000).toFixed(1) + '万' : String(n2);
        cntEl.innerHTML =
          '<div class="st-hero">' +
            '<div class="big">' + esc(txt(cur) || '-') + '<span>当前在线</span></div>' +
            '<div class="side">' +
              '<div class="row"><span>今日峰值</span><b>' + fmt(pv[pv.length - 1].v) + '</b></div>' +
              '<div class="row"><span>15 日最高</span><b>' + fmt(mx) + '</b></div>' +
              '<div class="row"><span>15 日最低</span><b>' + fmt(mn) + '</b></div>' +
            '</div>' +
          '</div>' +
          '<div class="st-title">15 日在线趋势</div>' +
          '<div class="st-chart"><svg viewBox="0 0 100 ' + H + '" preserveAspectRatio="none">' +
            '<path d="' + area + '" class="st-fill" stroke="none"/>' +
            '<path d="' + d3 + '" fill="none" stroke="#6ab6ff" stroke-width="1.6" ' +
              'vector-effect="non-scaling-stroke" stroke-linejoin="round"/>' +
          '</svg></div>' +
          '<div class="st-axis"><span>' + ts(pv[0].t) + '</span><span>' + ts(pv[pv.length - 1].t) + '</span></div>' +
          (peak.value ? '<div class="st-note">昨日峰值 ' + esc(txt(peak)) + '</div>' : '');
      };

      /* ── 时长统计 ── */
      const showPlaytime = async () => {
        openSheet('时长统计');
        try{
          const d = await get('/api/playtime?appid=' +
            encodeURIComponent(String(g.steam_appid || g.appid || appid)), 15000);
          if (!d || d.status !== 'ok') return fail('没有时长数据');
          const sm = arr(d.summary), tab = arr(d.table), hl = d.hltb || {};
          const bars = tab.map(x => {
            const v = Number(x.v) || 0;
            return '<div class="pt-bar-wrap"><i style="height:' + Math.min(100, v) + '%"></i>' +
              '<span>' + esc(String(x.h)) + '</span></div>';
          }).join('');
          cntEl.innerHTML =
            '<div class="pt-sum">' + sm.map(x =>
              '<div class="cell"><b>' + esc(String(x.v)) + '</b><span>' + esc(String(x.k)) + '</span></div>').join('') +
            '</div>' +
            '<div class="st-title">小黑盒时长分布图</div>' +
            '<div class="pt-chart">' + bars + '</div>' +
            (arr(hl.rows).length
              ? '<div class="st-title" style="margin-top:16px">通关时长' +
                '<em class="pt-src">数据来源 HowLongToBeat</em></div>' +
                '<div class="pt-hltb">' + arr(hl.rows).map(x =>
                  '<div class="cell"><b>' + esc(String(x.v)) + '</b><span>' + esc(String(x.k)) + '</span></div>').join('') +
                '</div>'
              : '');
        } catch (e){ fail('时长统计加载失败'); }
      };

      /* ── 全区价格 / 趋势（对齐 App） ── */
      const REGION_CN = {
        CN:'中国', HK:'中国香港', TW:'中国台湾', MO:'中国澳门', JP:'日本', KR:'韩国',
        SG:'新加坡', MY:'马来西亚', TH:'泰国', ID:'印度尼西亚', VN:'越南', PH:'菲律宾',
        IN:'印度', PK:'巴基斯坦', BD:'孟加拉国', RU:'俄罗斯', UA:'乌克兰', TR:'土耳其',
        PL:'波兰', CZ:'捷克', HU:'匈牙利', RO:'罗马尼亚', GR:'希腊', DE:'德国',
        FR:'法国', IT:'意大利', ES:'西班牙', PT:'葡萄牙', NL:'荷兰', BE:'比利时',
        CH:'瑞士', AT:'奥地利', SE:'瑞典', NO:'挪威', DK:'丹麦', FI:'芬兰', IE:'爱尔兰',
        GB:'英国', US:'美国', CA:'加拿大', MX:'墨西哥', BR:'巴西', AR:'阿根廷',
        CL:'智利', CO:'哥伦比亚', PE:'秘鲁', UY:'乌拉圭', AU:'澳大利亚', NZ:'新西兰',
        ZA:'南非', EG:'埃及', SA:'沙特阿拉伯', AE:'阿联酋', IL:'以色列'
      };
      const regionName = x => x.region || REGION_CN[String(x.cc || '').toUpperCase()] ||
        String(x.cc || '区服').toUpperCase();

      /* V209 · 版本选择：切换版本时带 package_id 重新拉价格 */
      let pricePkg = '';
      const CUR_SYM = { CNY:'¥', USD:'$', EUR:'€', GBP:'£', JPY:'JP¥', KRW:'₩', UAH:'₴', INR:'₹', BRL:'R$', RUB:'₽', TRY:'₺',
        PLN:'zł', CAD:'CA$', AUD:'A$', HKD:'HK$', TWD:'NT$', THB:'฿', VND:'₫', SGD:'S$', MXN:'MX$', ARS:'AR$', CLP:'CL$',
        COP:'COL$', PEN:'S/', IDR:'Rp', MYR:'RM', PHP:'₱', NZD:'NZ$', NOK:'kr', SEK:'kr', CHF:'CHF ', ZAR:'R',
        CZK:'Kč', HUF:'Ft', RON:'lei', BGN:'лв', ILS:'₪', KZT:'₸' };
      const curSym = code => { const k = String(code || '').toUpperCase(); return CUR_SYM[k] || (k ? k + ' ' : '¥'); };
      const showPrice = async () => {
        openSheet('全区价格/趋势');
        sheet.classList.add('pr-light');   /* V207 · 方案 P2-A：浅色 iOS 分组风格 */
        const aid = String(g.steam_appid || g.appid || appid);
        let base;
        try{
          base = await get('/api/prices?appid=' + encodeURIComponent(aid) +
            (pricePkg ? '&package_id=' + encodeURIComponent(pricePkg) : ''), 20000);
        } catch (e){ base = null; }
        if (!base || base.status !== 'ok') return fail('没有价格数据');
        const regs = arr(base.regions), vers = arr(base.versions);
        if (!regs.length){
          return fail((g.is_free || (g.price || {}).is_free) ? '免费游戏，没有各区定价' : '没有价格数据');
        }

        /* 版本下拉放进面板标题栏 */
        const bar = sheet.querySelector('.gd-sheet-bar');
        let verWrap = bar.querySelector('.pr-verwrap');
        if (verWrap) verWrap.remove();
        if (vers.length){
          verWrap = document.createElement('div');
          verWrap.className = 'pr-verwrap';
          const curV = vers.find(v => v.on) || vers[0] || {};
          verWrap.innerHTML = '<button class="ver" id="prVer">' +
              esc(String(curV.desc || '选择版本')) + ' ▾</button>' +
            '<div class="pr-vermenu" id="prVerMenu" hidden>' + vers.map((v, i2) =>
              '<div class="it' + (v.on ? ' on' : '') + '" data-i="' + i2 + '" data-key="' +
              esc(String(v.key || '')) + '">' + esc(String(v.desc || '')) + '</div>').join('') +
            '</div>';
          bar.insertBefore(verWrap, bar.querySelector('.x'));
        }

        /* 分区历史缓存 */
        const histCache = {};
        const loadHist = async (cc) => {
          const k = String(cc || 'cn').toLowerCase();
          if (histCache[k]) return histCache[k];
          let d2 = null;
          try{
            d2 = await get('/api/prices?_=h&cc=' + encodeURIComponent(k) + '&appid=' + encodeURIComponent(aid) +
              (pricePkg ? '&package_id=' + encodeURIComponent(pricePkg) : ''), 20000);
          }
          catch (e){ d2 = null; }
          histCache[k] = (d2 && d2.status === 'ok') ? d2 : { history: [], lowest: {} };
          return histCache[k];
        };

        /* 阶梯方波：按容器真实像素绘制（圆点不会被拉成椭圆）+ hover 十字提示 */
        const paintChart = (host, d2, range) => {
          const hist = arr(d2.history);
          const now = Math.floor(Date.now() / 1000);
          const span = range === '6' ? 15552000 : range === '12' ? 31104000 : 0;
          const pts = hist.filter(x => !span || (now - x.t) <= span);
          if (pts.length < 2){ host.innerHTML = '<div class="pr-empty">这段时间没有价格记录</div>'; return; }

          /* V218 · 所有区服趋势统一换成人民币展示（用 rmb 字段，符号 ¥） */
          const cur = 'CNY';
          const curLocal = (pts[pts.length - 1].cur || d2.currency || 'CNY');
          const P = x => Number(x.rmb) || Number(x.p) || 0;
          const _allMin = Math.min.apply(null, arr(d2.history).map(P));
          const box = host.querySelector('.pr-chart');
          const W = Math.max(60, Math.round(box.clientWidth));
          const H = Math.max(40, Math.round(box.clientHeight));
          const PADT = 8, PADB = 8;
          const ps = pts.map(P);
          const mn = Math.min.apply(null, ps), mx = Math.max.apply(null, ps);
          const y = v => mx === mn ? H / 2 : PADT + (H - PADT - PADB) - (v - mn) / (mx - mn) * (H - PADT - PADB);
          const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
          const x = t => t1 === t0 ? 0 : (t - t0) / (t1 - t0) * W;

          let dp = 'M' + x(t0).toFixed(1) + ',' + y(P(pts[0])).toFixed(1);
          for (let i2 = 1; i2 < pts.length; i2++)
            dp += ' H' + x(pts[i2].t).toFixed(1) + ' V' + y(P(pts[i2])).toFixed(1);
          dp += ' H' + W;

          const fmtN = v => v >= 10000 ? Math.round(v).toLocaleString('en-US')
                                       : String(Math.round(v * 100) / 100);
          const dots = pts.map((p2, i2) => {
            /* 当前时间点（最后一个）不画点 */
            if (i2 === pts.length - 1) return '';
            const prev = pts[i2 - 1], next = pts[i2 + 1];
            const isLow = (!prev || P(p2) <= P(prev)) && (!next || P(p2) <= P(next));
            return isLow ? '<circle cx="' + x(p2.t).toFixed(1) + '" cy="' + y(P(p2)).toFixed(1) +
              '" r="3" class="pr-dot"/>' : '';
          }).join('');

          const grid = [0, 0.5, 1].map(f2 => {
            const gy = (PADT + (H - PADT - PADB) * f2).toFixed(1);
            return '<line x1="0" y1="' + gy + '" x2="' + W + '" y2="' + gy + '" class="pr-grid"/>';
          }).join('');

          box.innerHTML = '<svg class="pr-svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' +
            grid +
            '<path d="' + dp + ' L' + W + ',' + H + ' L0,' + H + ' Z" class="pr-area" stroke="none"/>' +
            '<path class="pr-line" d="' + dp + '" fill="none" stroke-width="1.6"/>' +
            dots +
            '<line class="pr-cross" x1="0" y1="0" x2="0" y2="' + H + '" style="display:none"/>' +
            '<rect class="pr-hit" x="0" y="0" width="' + W + '" height="' + H + '" fill="transparent"/>' +
          '</svg>' +
          '<div class="pr-tip" hidden style="display:none"></div>';

          /* Y 轴刻度 + 货币单位（都贴右对齐） */
          const yAxis = host.querySelector('.pr-yaxis');
          yAxis.innerHTML = '<span class="u">' + esc(cur) + '</span>' +
            [mx, mn].map((v, i2) =>
              '<span class="t" style="top:' + (PADT + (H - PADT - PADB) * (i2 ? 1 : 0)) + 'px">' +
              fmtN(v) + '</span>').join('');

          /* X 轴四段 */
          const fmtD = t => {
            const dt = new Date(t * 1000);
            return (dt.getMonth() + 1) + '-' + String(dt.getDate()).padStart(2, '0');
          };
          host.querySelector('.pr-axis').innerHTML =
            [0, 1 / 3, 2 / 3, 1].map(f2 => '<span>' + fmtD(t0 + (t1 - t0) * f2) + '</span>').join('');

          /* 史低次数：区间内价格等于史低价的次数（末尾「当前时间」那点不算） */
          let lows = 0;
          pts.forEach((p2, i2) => {
            if (i2 === pts.length - 1) return;
            if (P(p2) === mn) lows++;
          });
          const spanTxt = range === '6' ? '半年内史低 ' : range === '12' ? '一年内史低 ' : '累计史低 ';
          host.querySelector('.pr-foot').innerHTML =
            '<em>史低价格 ' + esc(cur) + ' ' + esc(fmtN(mn)) + '</em>' +
            '<span>' + spanTxt + lows + ' 次</span>';
          /* V209 · 史低标签：当前价 == 所选区间人民币最低时显示（跟随 6个月/12个月/全部 切换） */
          const _mnR = Math.min.apply(null, arr(d2.history).map(x => Number(x.rmb) || Number(x.p) || 0));
          const _tw = host.closest ? host.closest('.pr-trend') : null;
          const _cny = Number(_tw && _tw.dataset.curcny) || 0;
          const _tag = _tw ? _tw.querySelector('.pr-lowtag') : null;
          if (_tag) _tag.style.display = (_cny > 0 && _mnR > 0 && Math.abs(_cny - _mnR) < 0.02) ? '' : 'none';

          /* hover：十字线 + 提示框（日期 / 价格 / 折扣 / 本地价） */
          const svg = box.querySelector('.pr-svg');
          const cross = svg.querySelector('.pr-cross');
          const tip = box.querySelector('.pr-tip');
          svg.onmousemove = (ev) => {
            const r2 = svg.getBoundingClientRect();
            const px = ev.clientX - r2.left;
            const tt = t0 + (px / W) * (t1 - t0);
            let best = pts[0], bd = Infinity;
            pts.forEach(p2 => { const dd2 = Math.abs(p2.t - tt); if (dd2 < bd){ bd = dd2; best = p2; } });
            const bx = x(best.t), by = y(P(best));
            cross.setAttribute('x1', bx); cross.setAttribute('x2', bx);
            cross.style.display = '';
            const dt = new Date(best.t * 1000);
            const ds = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') +
                       '-' + String(dt.getDate()).padStart(2, '0');
            /* V221 · 史低按当前所选区间的最低（与底部「史低价格」一致）判断 */
            const _isLowPt = mn > 0 && Math.abs(P(best) - mn) < 0.02;
            tip.innerHTML = '<div class="d">' + ds + '</div>' +
              '<div class="p"><b>' + esc(curSym(cur)) + esc(String(Math.round(P(best) * 100) / 100)) + '</b>' +
                (best.d ? '<i>-' + best.d + '%</i>' : '') +
                (_isLowPt ? '<em class="pr-tiplow">史低</em>' : '') + '</div>' +
              '<div class="c">' + esc(curLocal) + ' ' + esc(String(best.p)) + '</div>';
            tip.hidden = false;
            tip.style.display = '';
            const tw = tip.offsetWidth;
            let left = bx - tw / 2;
            left = Math.max(2, Math.min(W - tw - 2, left));
            tip.style.left = left + 'px';
            tip.style.top = Math.max(0, by - tip.offsetHeight - 18) + 'px';
          };
          const hideTip = () => { tip.hidden = true; tip.style.display = 'none'; cross.style.display = 'none'; };
          svg.onmouseleave = hideTip;
          box.onmouseleave = hideTip;
          host.querySelector('.pr-axis').onmouseenter = hideTip;
          host.querySelector('.pr-foot').onmouseenter = hideTip;
        };

        /* 图表骨架（分档只在 .pr-body 内重绘，事件不丢） */
        const chartHtml = () =>
          '<div class="pr-curwrap"><div class="pr-yaxis"></div>' +
            '<div class="pr-chart"></div></div>' +
          '<div class="pr-axis"></div>' +
          '<div class="pr-foot"></div>';

        /* 区服行：史低标签按「现价 ≤ 该区史低」判断（与 App 一致） */
        const isLowest = x => {
          const cur = Number(x.current) || 0;
          const low = Number(String(x.low_price || '').replace(/[^\d.]/g, '')) || 0;
          if (!cur) return false;
          if (low) return cur <= low + 0.01;
          return !!x.lowest;
        };

        const rowHtml = (x, idx) =>
          '<div class="pr-region' + (idx === 0 ? ' open' : '') + '" data-idx="' + idx + '">' +
            '<div class="pr-head">' +
              (x.flag ? '<img src="' + imgU(x.flag) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
              '<span class="rg">' + esc(regionName(x)) + '</span>' +
              '<div class="col now"><b>' + (x.current ? '¥' + esc(String(x.current)) : '—') + '</b>' +
                (x.disc ? '<i class="off">-' + x.disc + '%</i>' : '') +

                (x.cur_local ? '<span class="sub">' + esc(String(x.cur_local)) + '</span>' : '') +
              '</div>' +
              '<div class="col was"><b>' + (x.initial ? '¥' + esc(String(x.initial)) : '') + '</b>' +
                (x.was_local ? '<span class="sub">' + esc(String(x.was_local)) + '</span>' : '') +
              '</div>' +
              '<span class="ar">' + (idx === 0 ? '⌃' : '⌄') + '</span>' +
            '</div>' +
            (idx === 0 ? '<div class="pr-trend" data-cc="' + esc(String(x.rcc || 'cn')) + '"></div>' : '') +
          '</div>';

        const _vdesc = String((vers.find(v => v.on) || vers[0] || {}).desc || '')
          .replace(/[()（）]/g, ' · ').replace(/\s+/g, ' ').replace(/\s*·\s*$/, '').trim();
        cntEl.innerHTML =
          '<div class="pr-headsub"><b>' + esc(_vdesc || '价格版本') + '</b><span>' + regs.length + ' 个区服</span></div>' +
          '<div class="pr-thead"><span>区服</span><span>现价/折扣</span><span>原价</span></div>' +
          '<div class="pr-sechead"><span>各区价格</span><span>按价格升序</span></div>' +
          '<div class="pr-list">' + regs.map(rowHtml).join('') + '</div>';

        /* 渲染某行的趋势 */
        const fillTrend = async (rowEl, cc) => {
          const wrap = rowEl.querySelector('.pr-trend');
          if (!wrap) return;
          wrap.innerHTML = '<div class="pr-empty">加载中…</div>';
          const d2 = await loadHist(cc);
          const _rg0 = regs.find(x => String(x.rcc || '').toLowerCase() === String(cc || '').toLowerCase()) || regs[0] || {};
          /* V209 · 史低判断：现价 == 历史区间最低（按人民币 rmb 比较；上游 low_price/lowest 字段常为空） */
          const _hist0 = arr(d2.history);
          const _mn0 = _hist0.length ? Math.min.apply(null, _hist0.map(x => Number(x.rmb) || Number(x.p) || 0)) : 0;
          const _cur0 = Number(String(_rg0.current || '').replace(/[^\d.]/g, '')) || 0;
          const _low0 = _cur0 > 0 && _mn0 > 0 && Math.abs(_cur0 - _mn0) < 0.02;
          wrap.dataset.curcny = String(_rg0.current || '');
          wrap.innerHTML =
            '<div class="pr-trend-top"><span class="pr-bigwrap"><b class="pr-big">' +
                (_rg0.current ? '¥' + esc(String(_rg0.current)) : '—') + '</b>' +
                (_rg0.disc ? '<em class="pr-offtxt">-' + esc(String(_rg0.disc)) + '%</em>' : '') +
              '</span>' +
              '<div class="pr-seg"><span class="pr-seg-thumb"></span>' +
                '<button data-r="6">6个月</button>' +
                '<button data-r="12" class="on">12个月</button>' +
                '<button data-r="all">全部</button>' +
              '</div></div>' +
            '<div class="pr-body">' + chartHtml() + '</div>';
          paintChart(wrap.querySelector('.pr-body'), d2, '12');
          const seg = wrap.querySelector('.pr-seg');
          const segMove = () => {
            const th = seg.querySelector('.pr-seg-thumb');
            const b2 = seg.querySelector('button.on');
            if (!th || !b2) return;
            th.style.width = b2.offsetWidth + 'px';
            th.style.transform = 'translateX(' + b2.offsetLeft + 'px)';
          };
          segMove();
          seg.onclick = (ev) => {
            const b = ev.target.closest('button');
            if (!b) return;
            ev.stopPropagation();
            seg.querySelectorAll('button').forEach(x2 => x2.classList.toggle('on', x2 === b));
            segMove();
            const body = wrap.querySelector('.pr-body');
            body.innerHTML = chartHtml();
            paintChart(body, d2, b.dataset.r);
          };
        };

        fillTrend(cntEl.querySelector('.pr-region'), regs[0].rcc || 'cn');

        /* 行展开 / 收起 */
        cntEl.querySelectorAll('.pr-region').forEach((el, i2) => {
          el.querySelector('.pr-head').onclick = () => {
            const on = el.classList.toggle('open');
            el.querySelector('.ar').textContent = on ? '⌃' : '⌄';
            if (on){
              if (!el.querySelector('.pr-trend')){
                const w = document.createElement('div');
                w.className = 'pr-trend';
                el.appendChild(w);
              }
              fillTrend(el, (regs[i2] || {}).rcc || 'cn');
            } else {
              const t2 = el.querySelector('.pr-trend');
              if (t2) t2.remove();
            }
          };
        });

        /* 版本下拉 */
        if (verWrap){
          const vb = verWrap.querySelector('#prVer');
          const vm = verWrap.querySelector('#prVerMenu');
          vb.onclick = (ev) => { ev.stopPropagation(); vm.hidden = !vm.hidden; };
          vm.querySelectorAll('.it').forEach(it => {
            it.onclick = (ev) => {
              ev.stopPropagation();
              vm.hidden = true;
              const v = vers[Number(it.dataset.i)] || {};
              if (v.on) return;   /* 当前版本 */
              pricePkg = String(v.key == null ? '' : v.key);
              showPrice();        /* V209 · 带 package_id 重新拉取价格/历史 */
            };
          });
        }
      };

      inner.querySelectorAll('[data-sheet]').forEach(el => {
        el.onclick = (ev) => {
          ev.stopPropagation();
          const k = el.dataset.sheet;
          if (k === 'dlc') showDlc();
          else if (k === 'mc') showMc();
          else if (k === 'online') showOnline();
          else if (k === 'playtime') showPlaytime();
          else if (k === 'price') showPrice();
          else if (k === 'trend') showOnline();
          else showFirm(k, el.dataset.k || '', el.dataset.dv || '', el.dataset.fid || '', el.dataset.dvpub || '');
        };
      });
    })();

    /* 媒体评分（信息行最后一格） */
    (async () => {
      const cell = inner.querySelector('#gdMcCell');
      if (!cell) return;
      const v = cell.querySelector('.mcv');
      try {
        const d = await get('/api/mc?appid=' + encodeURIComponent(String(g.steam_appid || g.appid || appid)), 12000);
        if (!d || !d.score){ cell.remove(); return; }
        const n = d.total;
        v.innerHTML = '<span class="mc-badge ' +
          (Number(d.score) >= 75 ? 'good' : Number(d.score) >= 50 ? 'mid' : 'bad') + '">' +
          esc(String(d.score)) + '</span>' +
          (n ? ' <em>' + (n >= 10000 ? (n / 10000).toFixed(1) + '万' : n) + '家综评 ›</em>' : '');
      } catch (e) { cell.remove(); }
    })();

    /* 游戏评价列表：/api/gamecomments（小黑盒的游戏评测短评） */
    (async () => {
      const box = inner.querySelector('#gvList');
      if (!box) return;
      let all = [];
      const stars = n => {
        const k = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
        return '<span class="gv-rstar">' + '<i class="on"></i>'.repeat(k) + '<i></i>'.repeat(5 - k) + '</span>';
      };
      /* V242 · 滑块位置计算（提前定义，render() 也能调用） */
      const moveThumb = wrap => {
        if (!wrap) return;
        const th = wrap.querySelector(':scope > .gv-thumb');
        const b = wrap.querySelector(':scope > button.on');
        if (!th || !b) return;
        const w = b.offsetWidth;
        if (!w) return;                 /* 不可见时先跳过，等可见后重试 */
        th.style.width = w + 'px';
        th.style.transform = 'translateX(' + b.offsetLeft + 'px)';
        wrap.classList.add('thumbs-on');
      };
      const syncThumbs = () => {
        moveThumb(inner.querySelector('#gvScopeSeg'));
        moveThumb(inner.querySelector('#gvTabs'));
        moveThumb(inner.querySelector('#gvSorts'));
      };
      let curSort2 = 'recommend';
      const filter = { score: '0', time: '0', len: '0', dur: '0' };
      /* play_state 形如 "总时长 696.5h(评价时 176.5h)"：解析总时长（小时） */
      const parseDur = x => {
        const m = String(x.play_state || '').match(/总时长\s*([\d.]+)\s*h/i);
        return m ? Number(m[1]) : -1;
      };
      const applyFilter = list => {
        let out = list.slice();
        if (filter.score !== '0') out = out.filter(x => Math.round(Number(x.score) || 0) === Number(filter.score));
        if (filter.dur && filter.dur !== '0'){
          out = out.filter(x => {
            const h = parseDur(x);
            if (h < 0) return false;
            if (filter.dur === 'lt10') return h < 10;
            if (filter.dur === '10-50') return h >= 10 && h < 50;
            if (filter.dur === '50-100') return h >= 50 && h < 100;
            if (filter.dur === '100-500') return h >= 100 && h < 500;
            if (filter.dur === 'gt500') return h >= 500;
            return true;
          });
        }
        if (filter.time !== '0'){
          const cut = (Date.now() / 1000) - Number(filter.time) * 86400;
          out = out.filter(x => Number(x.modify_at || x.create_at) >= cut);
        }
        if (filter.hot && filter.hot !== '0') out = out.filter(x => Number(x.up) >= Number(filter.hot));
        if (filter.len === 'short') out = out.filter(x => String(x.text || '').length < 50);
        else if (filter.len === 'mid'){
          const n2 = String(filter.len);
          out = out.filter(x => { const L2 = String(x.text || '').length; return L2 >= 50 && L2 <= 200; });
        }
        else if (filter.len === 'long') out = out.filter(x => String(x.text || '').length > 200);
        return out;
      };
      /* V248 · 我的 uid（判断哪些评价是自己写的 → 显示删除按钮） */
      let myUid = '';
      /* V254 · 上游「最新」列表不保证包含自己刚发的评价（实测时有时无）→ 用 /api/myreview 把「我的评价」固定补进最新列表 */
      const refreshMyReview = async () => {
        try {
          const mr = await get('/api/myreview?appid=' + aid);
          const lk = (mr && (mr.link || (mr.result && mr.result.link))) || null;
          if (!lk || !lk.linkid) return;
          let nick = '';
          try { const st = await get('/api/status', 8000); nick = (st && st.nickname) || ''; } catch (e){}
          let av = '';
          try { const avr = await get('/api/avatar?userid=' + encodeURIComponent(String(myUid || lk.userid || ''))); av = (avr && avr.avatar) || ''; } catch (e){}
          const t = Number(lk.create_at || 0);
          const prev = window.__gvMineItem;
          const same = prev && String(prev.linkid) === String(lk.linkid);
          window.__gvMineItem = {
            linkid: String(lk.linkid), text: lk.description || '', score: Number(lk.score || 0),
            up: same ? prev.up : Number(lk.up || 0), down: same ? prev.down : 0, happy: same ? prev.happy : 0,
            cmt: same ? prev.cmt : Number(lk.comment_num || 0),
            create_at: t, modify_at: Number(lk.modify_at || t) || t,
            userid: myUid || String(lk.userid || ''), username: nick || (same && prev.username) || '我',
            avatar: av || (same && prev.avatar) || '',
            play_state: lk.play_state || (same && prev.play_state) || '', usp: (same && prev.usp) || {}, _mine: true
          };
        } catch (e){}
      };
      try {
        get('/api/status', 8000).then(async st => {
          myUid = String((st && st.heybox_id) || '');
          await refreshMyReview();
          if (myUid){ try { render(curSort2); } catch (e){} }
        }).catch(()=>{});
      } catch (e){}
      window.__gvDeletedLinks = window.__gvDeletedLinks || new Set();
      window.__gvReviewDeleted = (lid) => {
        /* 帖子详情页删除成功后通知这里：立刻从评价列表里去掉 */
        try {
          window.__gvDeletedLinks.add(String(lid));
          const n0 = all.length;
          all = all.filter(x => String(x.linkid) !== String(lid));
          if (all.length !== n0) render(curSort2);
        } catch (e){}
      };
      const render = (sort) => {
        /* V251 · 刚发布的评价上游列表可能还没收录：先把乐观评价（__gvMineItem）置顶，等真实列表出现后让位 */
        try {
          const mi = window.__gvMineItem;
          if (mi && sort === 'new' && !all.some(x => String(x.linkid) === String(mi.linkid))){
            all.unshift(mi);
          }
        } catch (e){}
        let list = applyFilter(all);
        if (window.__gvDeletedLinks && window.__gvDeletedLinks.size){
          list = list.filter(x => !window.__gvDeletedLinks.has(String(x.linkid)));
        }
        if (!list.length && all.length){
          box.innerHTML = '<div class="empty" style="padding:20px 0">没有符合筛选条件的评价</div>';
          return;
        }
        if (sort === 'new') list.sort((a, b) => (b.modify_at || b.create_at) - (a.modify_at || a.create_at));
        else if (sort === 'useful') list.sort((a, b) => b.up - a.up);
        else if (sort === 'happy') list.sort((a, b) => b.happy - a.happy);
        else list.sort((a, b) => (b.up + b.cmt + b.happy) - (a.up + a.cmt + a.happy));
        box.innerHTML = list.length ? list.map(r2 => {
          /* V246 · 发布时间 + 修改时间（两者不同才显示修改时间） */
          const when = '发布于 ' + ts(r2.create_at) +
            (Number(r2.modify_at) && Number(r2.modify_at) !== Number(r2.create_at) ? ' · 修改于 ' + ts(r2.modify_at) : '');
          const _usp = r2.usp || {};
          const txt = String(r2.text || '');
          const long = txt.length > 160;
          /* V246 · play_state 有两种格式：「总时长 696.5h(评价时 176.5h)」和「总时长 2708.2h」
             （最新/有用/欢乐 排序里会出现后者）→ 评价时改可选，总时长都能显示 */
          const psm = String(r2.play_state || '').match(/总时长\s*([\d.]+\s*h)(?:\s*[（(]\s*评价时\s*([\d.]+\s*h)\s*[)）])?/i);
          const durHtml = psm
            ? '<span class="gv-tchip">总时长 ' + esc(psm[1]) + '</span>' +
              (psm[2] ? '<span class="gv-tchip">评价时 ' + esc(psm[2]) + '</span>' : '')
            : '';
          /* V246 · 一行对齐：头像 昵称 ★星级 总时长 评价时 发布时间/修改时间 */
          return '<div class="gv-item" data-lid="' + esc(String(r2.linkid || '')) + '">' +
            '<div class="gv-u">' +
              (r2.avatar ? '<img src="' + imgU(r2.avatar) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '') +
              '<span class="nm">' + esc(String(r2.username || '匿名玩家')) + '</span>' +
              '<span class="gv-ustar">' + stars(r2.score) + '</span>' +
              durHtml +
              '<span class="tm">' + esc(when) + '</span>' +
            '</div>' +
            '<div class="gv-text' + (long ? ' fold' : '') + '">' + emojiText(esc(txt)) + '</div>' +
            (long ? '<button class="gv-more">查看全文</button>' : '') +
            '<div class="gv-acts">' +
              '<span class="gv-act' + (Number(_usp.is_up) === 1 ? ' on' : '') + '" data-act="up"><img class="gv-emo" src="' + imgU('https://imgheybox.max-c.com/heybox/emoji/cube_163.png') + '" alt="" loading="lazy">有用 <span class="n">' + r2.up + '</span></span>' +
              '<span class="gv-act' + (Number(_usp.is_down) === 1 ? ' on' : '') + '" data-act="down"><img class="gv-emo" src="' + imgU('https://imgheybox.max-c.com/heybox/emoji/cube_162.png') + '" alt="" loading="lazy">没用 <span class="n">' + r2.down + '</span></span>' +
              '<span class="gv-act" data-act="happy"><img class="gv-emo" src="' + imgU('https://imgheybox.max-c.com/heybox/emoji/cube_32.png') + '" alt="" loading="lazy">欢乐 <span class="n">' + r2.happy + '</span></span>' +
              '<span class="gv-act" data-act="cmt"><img class="gv-emo" src="' + imgU('https://imgheybox.max-c.com/oa/2022/06/21/a7423566650ce7980cdc2a41170a604d.png') + '" alt="" loading="lazy">讨论 <span class="n">' + r2.cmt + '</span></span>' +
              (myUid && String(r2.userid || '') === myUid ? '<span class="gv-act gv-del" data-act="del">删除</span>' : '') +
            '</div>' +
          '</div>';
        }).join('') : '<div class="empty" style="padding:20px 0">还没有玩家评价</div>';
        /* V250 · 评价区自己的删除确认框（cmConfirm 的样式只挂在 #postPanel 里，游戏页里会“看不见”）
           → 用独立样式的确认框，挂 body、fixed 定位 */
        const gvConfirm = (msg) => new Promise(resolve => {
          const wrap = document.createElement('div');
          wrap.className = 'gv-confirm-mask';
          wrap.innerHTML = '<div class="gv-confirm" role="dialog" aria-modal="true">' +
            '<div class="gv-confirm-t">删除评价</div>' +
            '<div class="gv-confirm-m">' + esc(msg || '确定要删除这条评价吗？') + '</div>' +
            '<div class="gv-confirm-btns"><button type="button" class="gv-confirm-cancel">取消</button>' +
            '<button type="button" class="gv-confirm-ok">删除</button></div></div>';
          document.body.appendChild(wrap);
          const done = (v) => { try { wrap.remove(); } catch (e){} resolve(v); };
          wrap.querySelector('.gv-confirm-cancel').onclick = (e) => { e.preventDefault(); e.stopPropagation(); done(false); };
          wrap.querySelector('.gv-confirm-ok').onclick = (e) => { e.preventDefault(); e.stopPropagation(); done(true); };
          wrap.addEventListener('click', (e) => { if (e.target === wrap) done(false); });
          document.addEventListener('keydown', function onKey(ev){
            if (ev.key === 'Escape'){ try { document.removeEventListener('keydown', onKey); } catch(e){} done(false); }
          }, { once: true });
          requestAnimationFrame(() => { try { wrap.classList.add('show'); } catch (e){} });
        });
        /* V245 · 有用/没用：/api/gamecommentup（support_type 1/2/0）；讨论 → 打开详情；欢乐 接口未确认 */
        box.querySelectorAll('.gv-act').forEach(a => {
          a.onclick = async (ev) => {
            ev.stopPropagation();
            const act = a.dataset.act;
            const item = a.closest('.gv-item');
            const lid = item ? item.dataset.lid : '';
            const pop = () => { a.classList.remove('gv-pop'); void a.offsetWidth; a.classList.add('gv-pop'); };
            if (act === 'del'){
              /* V248 · 删除自己的评价：/api/delpost + 本地立刻移除（不等刷新、不等上游） */
              let okDel = false;
              try { okDel = await gvConfirm('删除后不可恢复，确定要删除这条评价吗？'); } catch (e){ okDel = false; }
              if (!okDel) return;
              pop();
              try {
                const rr = await get('/api/delpost?link_id=' + encodeURIComponent(lid));
                if (rr && rr.ok){
                  window.__gvDeletedLinks.add(String(lid));
                  all = all.filter(x => String(x.linkid) !== String(lid));
                  toast('已删除');
                  render(curSort2);
                } else { toast((rr && rr.msg) || '删除失败'); }
              } catch (e){ toast('删除失败'); }
              return;
            }
            if (act === 'cmt'){ pop(); if (item) item.click(); return; }
            if (act === 'happy'){ pop(); toast('欢乐操作暂未接入接口'); return; }
            pop();
            const xx = all.find(x => String(x.linkid) === String(lid));
            if (!xx) return;
            const usp = xx.usp || (xx.usp = {});
            const cur = Number(usp['is_' + act] || 0) === 1;
            const vote = cur ? 'cancel' : act;
            try {
              const rr = await get('/api/gamecommentup?linkid=' + encodeURIComponent(lid) + '&vote=' + vote);
              if (rr && rr.ok){
                usp['is_' + act] = cur ? 0 : 1;
                if (act === 'up') xx.up = Math.max(0, (Number(xx.up) || 0) + (cur ? -1 : 1));
                if (act === 'down') xx.down = Math.max(0, (Number(xx.down) || 0) + (cur ? -1 : 1));
                a.classList.toggle('on', !cur);
                const n = a.querySelector('.n');
                if (n) n.textContent = act === 'up' ? xx.up : xx.down;
                /* 计数数字弹一下 */
                a.classList.remove('gv-pop'); void a.offsetWidth; a.classList.add('gv-pop');
              } else {
                const msg = (rr && rr.msg) || '操作失败';
                toast(msg);
                if (rr && (rr.status === 'relogin' || /重新登录|需要登录|未登录/.test(msg))){
                  try { if (typeof openLogin === 'function') openLogin(); } catch (e){}
                }
              }
            } catch (e){ toast('操作失败'); }
          };
        });
        box.querySelectorAll('.gv-more').forEach(b => {
          b.onclick = (ev) => {
            ev.stopPropagation();
            const t = b.previousElementSibling;
            if (!t) return;
            const folded = t.classList.toggle('fold');
            b.textContent = folded ? '查看全文' : '收起';
          };
        });
        /* 点评价条目 → 打开这条评价的原文帖子
           （帖子面板 z-index 默认低于游戏面板，这里要把它抬到最上面） */
        box.querySelectorAll('.gv-item').forEach(it => {
          it.onclick = () => {
            const lid = it.dataset.lid;
            if (!lid) return;
            if (typeof openPost !== 'function') return;
            openPost(lid);
            setTimeout(() => {
              const pp = document.querySelector('#postPanel');
              const pb = document.querySelector('#postBackdrop');
              if (pp) pp.style.setProperty('z-index', '100', 'important');
              if (pb) pb.style.setProperty('z-index', '99', 'important');
            }, 60);
          };
        });
        /* V242 · 每次列表渲染完 / 数据到位后重算三组滑块（app 里偶发宽度为 0） */
        try { syncThumbs(); } catch (e){}
        try { syncScopeUI(); } catch (e){}
        /* 底部哨兵：滚到这里自动加载下一页评价 */
        const tip = document.createElement('div');
        tip.className = 'gv-sentinel';
        tip.id = 'gvSentinel';
        tip.textContent = doneFlag ? '没有更多评价了' : '上滑加载更多评价';
        if (doneFlag) tip.classList.add('end');
        box.appendChild(tip);
        if (!doneFlag) watchSentinel(tip);
      };

      /* 哨兵进入视野 → 拉下一页 */
      let ioReview = null;
      const watchSentinel = (tip) => {
        if (!window.IntersectionObserver) return;
        if (ioReview) ioReview.disconnect();
        const root = inner.closest('.panel-inner') || null;
        ioReview = new IntersectionObserver(entries => {
          entries.forEach(en => {
            if (en.isIntersecting && !loading && !doneFlag){
              tip.textContent = '加载中…';
              loadPage();
            }
          });
        }, { root: root, rootMargin: '200px' });
        ioReview.observe(tip);
      };
      const aid = encodeURIComponent(String(g.steam_appid || g.appid || appid));
      let offset = 0, doneFlag = false, loading = false, rounds = 0;
      let comtype = '';          /* '' 全部 / '1' 玩过(拥有) / '0' 想玩 */
      let starFilter = '';      /* '' 全部 / '1'~'5' */
      let sortType = '';        /* '' 默认推荐 / '1' 最新 / '2' 有用 / '4' 欢乐 */
      const resetLoad = async (keep) => {
        all = []; offset = 0; doneFlag = false; rounds = 0;
        if (keep){
          /* V245 · 排序/筛选：保留旧列表半透明，新数据到了直接替换；不再清成 spinner（会「闪一下」） */
          box.classList.add('gv-dim');
        } else {
          box.innerHTML = '<div class="spinner"></div>';
        }
        await loadPage();
        box.classList.remove('gv-dim');
      };
      /* V249 · 上游 limit=10 时会漏掉刚发布的评价（实测 limit=30 能拿到）→ 每页改 30 */
      const PAGE = 30;
      const loadPage = async () => {
        if (loading || doneFlag || rounds >= 60) return;
        loading = true;
        rounds++;
        try{
          let url = '/api/gamecomments?appid=' + aid + '&offset=' + offset + '&limit=' + PAGE;
          if (comtype) url += '&filter_comtype=' + comtype;
          if (starFilter) url += '&filter_star=' + starFilter;
          if (sortType) url += '&sort_type=' + sortType;
          const d = await get(url, 15000);
          const got = arr(d && d.list);
          const seen = new Set(all.map(x => x.linkid));
          let fresh = 0;
          got.forEach(x => { if (!seen.has(x.linkid)) { all.push(x); fresh++; } });
          offset += got.length;
          /* 这个接口每页条数在 9~10 之间抖动，不能用「不足一页」判结束；
             真正结束的标志是「这一页全是重复」或「返回空」 */
          if (!got.length || fresh === 0) doneFlag = true;
        } catch (e){ doneFlag = true; }
        loading = false;
        render(curSort2);
      };
      await loadPage();

      /* ── 三个 tab：评分统计 / 印象评分 / 评分趋势 ── */
      const paneStat = inner.querySelector('.gv-score');
      const panePub = inner.querySelector('#gvPublish');
      const paneSorts = inner.querySelector('#gvSorts');
      const paneFilters = inner.querySelector('#gvFilters');
      const paneList = inner.querySelector('#gvList');
      const paneImpress = inner.querySelector('#gvImpress');
      const paneTrend = inner.querySelector('#gvTrend');

      /* 印象评分：用「维度分数 + 官方 5 档文案」还原印象词（真实数据）；
         没有维度数据时才退回评价词频统计 */
      let dimLabels = null;
      const loadDimLabels = async () => {
        if (dimLabels !== null) return dimLabels;
        try{
          const d = await get('/api/dimlabels?appid=' +
            encodeURIComponent(String(g.steam_appid || g.appid || appid)), 15000);
          dimLabels = arr(d && d.dims);
        } catch (e){ dimLabels = []; }
        return dimLabels;
      };
      /* V241 · 提前预热维度的文案接口，切到「印象评分」不用等 */
      try { loadDimLabels(); } catch (e){}
      const buildImpressByDim = () => {
        const radar = arr(((g.multidimensional_score_radar || {}).dimension_list));
        if (!radar.length) return '';
        /* App 的顶点顺序：视觉画面（上）→ 上手难度 → 优化适配 → 玩法机制 → 音乐音效 */
        const order = ['视觉画面', '上手难度', '优化适配', '玩法机制', '音乐音效'];
        const items = order.map(nm => {
          const it = radar.find(x => x.dimension_name === nm) || {};
          const sc = Number(it.score) || 0;
          return { name: nm, score: sc };
        }).filter(x => x.name);
        if (items.length < 5) return '';
        const total = Number(((g.multidimensional_score_radar || {}).total_num) || 0);

        const W = 300, H = 240, cx = W / 2, cy = H / 2 - 4, R = 74;
        const N = items.length;
        const ang = i2 => -Math.PI / 2 + i2 * 2 * Math.PI / N;
        const pt = (i2, r2) => [cx + Math.cos(ang(i2)) * r2, cy + Math.sin(ang(i2)) * r2];

        /* 网格：5 圈 + 5 条轴线 */
        let grid = '';
        [0.2, 0.4, 0.6, 0.8, 1].forEach(f2 => {
          const ps = items.map((_, i2) => pt(i2, R * f2).map(n2 => n2.toFixed(1)).join(',')).join(' ');
          grid += '<polygon points="' + ps + '" fill="none" stroke="rgba(255,255,255,.10)" stroke-width="1"/>';
        });
        items.forEach((_, i2) => {
          const [x2, y2] = pt(i2, R);
          grid += '<line x1="' + cx + '" y1="' + cy + '" x2="' + x2.toFixed(1) +
                  '" y2="' + y2.toFixed(1) + '" stroke="rgba(255,255,255,.08)"/>';
        });

        /* 数据多边形（分数 0~10 映射到半径） */
        const dpts = items.map((it, i2) => pt(i2, R * Math.max(0.08, Math.min(1, it.score / 10)))
          .map(n2 => n2.toFixed(1)).join(',')).join(' ');
        let labels = '';
        items.forEach((it, i2) => {
          const [lx, ly] = pt(i2, R + 26);
          const anchor = Math.abs(lx - cx) < 6 ? 'middle' : (lx > cx ? 'start' : 'end');
          labels += '<text x="' + lx.toFixed(1) + '" y="' + (ly - 4).toFixed(1) +
            '" text-anchor="' + anchor + '" class="rv-dim">' + esc(it.name) + '</text>' +
            '<text x="' + lx.toFixed(1) + '" y="' + (ly + 11).toFixed(1) +
            '" text-anchor="' + anchor + '" class="rv-val">' + it.score.toFixed(1) + '</text>';
        });

        return '<div class="rv-radar"><svg viewBox="0 0 ' + W + ' ' + H + '">' +
            grid +
            '<polygon points="' + dpts + '" fill="rgba(255,159,67,.22)" stroke="#ff9f43" stroke-width="1.6"/>' +
            items.map((it, i2) => {
              const [x2, y2] = pt(i2, R * Math.max(0.08, Math.min(1, it.score / 10)));
              return '<circle cx="' + x2.toFixed(1) + '" cy="' + y2.toFixed(1) +
                '" r="2.6" fill="#ff9f43"/>';
            }).join('') +
            labels +
          '</svg></div>' +
          (total ? '<div class="rv-foot"><b>' + total + '</b> 人参与印象评分</div>' : '');
      };
      const buildImpress = () => {
        const byDim = buildImpressByDim();
        if (byDim) return byDim;
        const stop = new Set(['这个','那个','就是','还是','可以','没有','什么','感觉','真的','一个','但是','所以','而且',
          '因为','已经','我们','你们','他们','自己','时候','现在','非常','比较','特别','有点','一点','不是','这样',
          '那样','如果','然后','还有','不过','其实','觉得','游戏','玩家','这个游戏']);
        const freq = new Map();
        all.slice(0, 120).forEach(x => {
          const t = String(x.text || '').slice(0, 300).replace(/\[cube_[^\]]+\]/g, '').replace(/[^\u4e00-\u9fa5]/g, ' ');
          t.split(/\s+/).forEach(seg => {
            for (let n = 2; n <= 4; n++){
              for (let i = 0; i + n <= seg.length; i++){
                const w = seg.substr(i, n);
                if (stop.has(w)) continue;
                freq.set(w, (freq.get(w) || 0) + 1);
              }
            }
          });
        });
        /* 只保留 3~4 字词，去掉被更长词包含的碎片（大镖 / 镖客 / 大镖客 → 只留 大镖客），
           再按出现次数排序 */
        /* 含这些虚词/代词的片段直接丢弃（的时候、游戏的、这个游…） */
        const badChar = /[的了是我你他她它们这那个就在有和也都还很会说要能到过着把被从对给让吧呢啊呀哦嘛]/;
        let cand = [...freq.entries()].filter(([w, n2]) =>
          w.length >= 3 && !badChar.test(w) && n2 >= Math.max(2, Math.floor(all.length / 12)));
        cand.sort((a, b) => b[1] - a[1]);
        const picked = [];
        for (const [w, n2] of cand){
          if (picked.some(([pw]) => pw.includes(w) || w.includes(pw))) continue;
          picked.push([w, n2]);
          if (picked.length >= 12) break;
        }
        const top = picked;
        if (!top.length) return '<div class="empty" style="padding:18px 0">评价还不够多，暂无印象词</div>';
        const max = top[0][1];
        return '<div class="gv-imp-list">' + top.map(([w, n2]) =>
          '<div class="gv-imp"><span class="w">' + esc(w) + '</span>' +
            '<span class="b"><i style="width:' + Math.round(n2 / max * 100) + '%"></i></span>' +
            '<b>' + n2 + '</b></div>').join('') + '</div>';
      };

      /* 评分趋势：按月统计好评/差评条数（负向柱向下，和 App 一致） */
      const buildTrend = () => {
        const by = new Map();
        all.forEach(x => {
          const t = Number(x.create_at || x.modify_at) || 0;
          if (!t) return;
          const dt = new Date(t * 1000);
          const k = dt.getFullYear() * 100 + (dt.getMonth() + 1);
          if (!by.has(k)) by.set(k, { up: 0, down: 0, n: 0 });
          const o = by.get(k);
          const sc = Number(x.score) || 0;
          if (sc >= 4) o.up++;
          else if (sc > 0 && sc <= 2) o.down++;
          o.n++;
        });
        const keys = [...by.keys()].sort();
        if (!keys.length) return '<div class="empty" style="padding:18px 0">暂无评分趋势数据</div>';
        const last = keys.slice(-12);
        const mx = Math.max.apply(null, last.map(k => Math.max(by.get(k).up, by.get(k).down, 1)));
        const W = 320, H = 150, baseY = 92;
        const bw = Math.min(16, (W - 24) / last.length * 0.62);
        const step = (W - 24) / last.length;
        let bars = '', axis = '';
        last.forEach((k, i2) => {
          const o = by.get(k);
          const x2 = 12 + step * i2 + step / 2 - bw / 2;
          const uh = Math.max(1, o.up / mx * 62);
          const dh = Math.max(1, o.down / mx * 42);
          bars += '<rect x="' + x2.toFixed(1) + '" y="' + (baseY - uh).toFixed(1) + '" width="' + bw.toFixed(1) +
            '" height="' + uh.toFixed(1) + '" rx="2" fill="url(#rvUp)"/>';
          if (o.down > 0){
            bars += '<rect x="' + x2.toFixed(1) + '" y="' + baseY + '" width="' + bw.toFixed(1) +
              '" height="' + dh.toFixed(1) + '" rx="2" fill="rgba(255,255,255,.10)"/>';
          }
          const m = k % 100;
          if (i2 % 2 === 0 || last.length <= 6){
            axis += '<text x="' + (11 + step * i2 + step / 2).toFixed(1) + '" y="' + (H - 6) +
              '" text-anchor="middle" class="rv-mo">' + m + '月</text>';
          }
        });
        /* Y 轴刻度 */
        let yt = '';
        [0, 0.5, 1].forEach(f2 => {
          const v = Math.round(mx * f2);
          const y2 = baseY - 62 * f2;
          yt += '<text x="2" y="' + (y2 + 3) + '" class="rv-yt">' + v + '</text>';
          yt += '<line x1="26" y1="' + y2 + '" x2="' + (W - 4) + '" y2="' + y2 +
            '" stroke="rgba(255,255,255,.06)"/>';
        });
        const totalUp = last.reduce((n2, k) => n2 + by.get(k).up, 0);
        const totalDown = last.reduce((n2, k) => n2 + by.get(k).down, 0);
        return '<div class="rv-trend"><svg viewBox="0 0 ' + W + ' ' + H + '">' +
            '<defs><linearGradient id="rvUp" x1="0" y1="0" x2="0" y2="1">' +
              '<stop offset="0%" stop-color="#5aa9ff"/><stop offset="100%" stop-color="#2f6fd0"/>' +
            '</linearGradient></defs>' +
            yt +
            '<line x1="26" y1="' + baseY + '" x2="' + (W - 4) + '" y2="' + baseY +
              '" stroke="rgba(255,255,255,.18)"/>' +
            bars + axis +
          '</svg></div>' +
          '<div class="rv-foot">好评 ' + totalUp + ' 条 · 差评 ' + totalDown + ' 条（近 ' + last.length + ' 个月，基于已加载评价）</div>';
      };

      const showTab = (t) => {
        const isStat = t === 'stat';
        [paneStat, panePub, paneSorts, paneFilters, paneList].forEach(el => { if (el) el.hidden = !isStat; });
        if (paneImpress) paneImpress.hidden = t !== 'impress';
        if (paneTrend) paneTrend.hidden = t !== 'trend';
        if (t === 'impress' && paneImpress){
          paneImpress.innerHTML = '<div class="spinner"></div>';
          loadDimLabels().then(() => { paneImpress.innerHTML = buildImpress(); });
        }
        if (t === 'trend' && paneTrend){
          paneTrend.innerHTML = '<div class="spinner"></div>';
          (async () => {
            /* 趋势图样本越多越准：先补到 12 页（约 120 条）再画 */
            let guard = 0;
            while (all.length < 120 && !doneFlag && guard < 12){ guard++; await loadPage(); }
            paneTrend.innerHTML = buildTrend();
          })();
        }
        /* V241 · 切页的淡入动效：给显示中的内容加一次 gv-in */
        [paneStat, panePub, paneSorts, paneFilters, paneList, paneImpress].forEach(el => {
          if (!el || el.hidden) return;
          el.classList.remove('gv-in'); void el.offsetWidth; el.classList.add('gv-in');
        });
        try { syncThumbs(); } catch (e){}
      };
      inner.querySelectorAll('#gvTabs button').forEach(b => {
        b.onclick = () => {
          inner.querySelectorAll('#gvTabs button').forEach(x => x.classList.toggle('on', x === b));
          moveThumb(inner.querySelector('#gvTabs'));
          showTab(b.dataset.t);
        };
      });
      requestAnimationFrame(syncThumbs);
      setTimeout(syncThumbs, 350);
      setTimeout(syncThumbs, 1200);

      /* 排序切换 */
      let curSort = 'recommend';
      /* 接口只认 1=最新、2=有用，其它值等同默认（推荐）——所以「欢乐」没法做 */
      inner.querySelectorAll('#gvSorts button').forEach(b => {
        b.onclick = async () => {
          curSort = b.dataset.sort || 'recommend';
          curSort2 = curSort;
          inner.querySelectorAll('#gvSorts button').forEach(x => x.classList.toggle('on', x === b));
          moveThumb(inner.querySelector('#gvSorts'));
          /* 交给接口排序，才能覆盖全部评价（本地只排已加载的几十条） */
          sortType = curSort === 'new' ? '1' : curSort === 'useful' ? '2' : curSort === 'happy' ? '4' : '3';
          if (curSort === 'new'){ try { await refreshMyReview(); } catch (e){} }
          await resetLoad(true);
        };
      });

      /* 拥有范围：拥有 / 想玩 / 全部 —— 分段控件（走接口 filter_comtype） */
      const syncScopeUI = () => {
        const seg = inner.querySelector('#gvScopeSeg');
        if (seg){
          seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.v || '') === comtype));
          requestAnimationFrame(() => moveThumb(seg));
        }
        const cchip = inner.querySelector('#gvComtypeChip');
        if (cchip) cchip.innerHTML = '是否拥有游戏 <b>' + (comtype === '1' ? '拥有' : comtype === '0' ? '想玩' : '全部') + '</b> ▾';
      };
      (() => {
        const seg = inner.querySelector('#gvScopeSeg');
        if (!seg) return;
        seg.querySelectorAll('button').forEach(b => {
          b.onclick = async () => {
            comtype = b.dataset.v || '';
            syncScopeUI();
            await resetLoad();
          };
        });
        requestAnimationFrame(syncScopeUI);
      })();

      /* 筛选下拉：评分 / 发布时间 / 评价长度 */
      inner.querySelectorAll('#gvFilters .gv-drop').forEach(dropEl => {
        const chip = dropEl.querySelector('.gv-chip');
        const menu = dropEl.querySelector('.gv-menu');
        const field = dropEl.dataset.f;
        chip.onclick = (ev) => {
          ev.stopPropagation();
          inner.querySelectorAll('#gvFilters .gv-menu').forEach(m => { if (m !== menu) m.hidden = true; });
          inner.querySelectorAll('#gvFilters .gv-drop').forEach(d => { if (d !== dropEl) d.classList.remove('open'); });
          menu.hidden = !menu.hidden;
          dropEl.classList.toggle('open', !menu.hidden);
        };
        menu.querySelectorAll('.it').forEach(it => {
          it.onclick = (ev) => {
            ev.stopPropagation();
            menu.querySelectorAll('.it').forEach(x => x.classList.toggle('on', x === it));
            menu.hidden = true;
            dropEl.classList.remove('open');
            const label = it.textContent.trim();
            const name = chip.textContent.trim().split(' ')[0];
            chip.innerHTML = name + ' <b>' + esc(label) + '</b> ▾';
            if (field === 'score'){
              /* 评分走接口的 filter_star，重载列表才能拿到全部数据 */
              starFilter = (it.dataset.v === '0' ? '' : it.dataset.v);
              chip.classList.toggle('active', !!starFilter);
              resetLoad(true);
              return;
            }
            if (field === 'comtype'){
              /* 是否拥有游戏 → 接口 filter_comtype（与顶部拥有/想玩/全部同步） */
              comtype = it.dataset.v || '';
              syncScopeUI();
              resetLoad(true);
              return;
            }
            filter[field] = it.dataset.v;
            chip.classList.toggle('active', it.dataset.v !== '0');
            render(curSort);
          };
        });
      });
      document.addEventListener('click', () => {
        inner.querySelectorAll('#gvFilters .gv-menu').forEach(m => m.hidden = true);
        inner.querySelectorAll('#gvFilters .gv-drop').forEach(d => d.classList.remove('open'));
      }, { once: true });
      /* 点击发布评价 */
      const pub = inner.querySelector('#gvPublish');
      if (pub){
        /* V244 · 发布评价真的能发：输入正文 + 选星 → /api/newpost（web 写接口，RND16 签名已在客户端） */
        pub.style.cursor = 'default';
        const ta = inner.querySelector('#gvPubInput');
        const btn = inner.querySelector('#gvPubSend');
        const sw = inner.querySelector('#gvPubStars');
        const setStars = n2 => {
          if (!sw) return;
          sw.dataset.v = String(n2);
          sw.querySelectorAll('button').forEach(x => x.classList.toggle('on', Number(x.dataset.s) <= n2));
        };
        if (sw){
          sw.querySelectorAll('button').forEach(x => {
            x.onclick = (ev) => { ev.stopPropagation(); setStars(Number(x.dataset.s)); };
          });
          setStars(5);
        }
        const fit = () => {
          if (!ta) return;
          ta.style.height = 'auto';
          ta.style.height = Math.min(120, Math.max(20, ta.scrollHeight)) + 'px';
        };
        if (ta){
          ta.addEventListener('input', fit);
          ta.addEventListener('click', e => e.stopPropagation());
        }
        pub.onclick = (ev) => { ev.stopPropagation(); if (ta) ta.focus(); };
        if (btn && ta){
          btn.onclick = async (ev) => {
            ev.stopPropagation();
            const text = (ta.value || '').trim();
            if (!text){ toast('写点内容吧'); ta.focus(); return; }
            /* V245 · 上游校验「有效评价字数需要超过 5 个字」（重复/相同的字会被判无效） */
            const _uniq = new Set(text.replace(/\s+/g, '').split('')).size;
            if (text.replace(/\s+/g, '').length < 6 || _uniq <= 5){
              toast('有效字数需超过 5 个字（重复的字只算一次），请写点具体内容');
              ta.focus();
              return;
            }
            if (btn.dataset.busy) return;
            btn.dataset.busy = '1'; btn.textContent = '发布中…';
            try {
              const chosenScore = Number(sw ? sw.dataset.v : 5);
              const r = await get('/api/newpost?appid=' + aid + '&score=' + chosenScore + '&text=' + encodeURIComponent(text));
              if (r && r.ok){
                toast('已发布');
                ta.value = ''; fit(); setStars(5);
                /* V251 · 乐观置顶：用 myreview 取回刚发的评价，先插到「最新」列表最上面（不等上游收录） */
                try {
                  const mr = await get('/api/myreview?appid=' + aid);
                  const lk = (mr && (mr.link || (mr.result && mr.result.link))) || null;
                  if (lk && lk.linkid){
                    const lid = String(lk.linkid);
                    let nick = '';
                    try { const st = await get('/api/status', 8000); nick = (st && st.nickname) || ''; } catch (e){}
                    const tnow = Number(lk.create_at || Math.floor(Date.now() / 1000));
                    /* V253 · 乐观卡片也要带自己的头像（/api/avatar?userid=） */
                    let myAv = '';
                    try {
                      const avr = await get('/api/avatar?userid=' + encodeURIComponent(String(myUid || lk.userid || '')));
                      myAv = (avr && avr.avatar) || '';
                    } catch (e){}
                    window.__gvMineItem = {
                      linkid: lid, text: lk.description || text, score: Number(lk.score || chosenScore),
                      up: 0, down: 0, happy: 0, cmt: 0, create_at: tnow, modify_at: tnow,
                      userid: myUid || String(lk.userid || ''), username: nick || '我', avatar: myAv,
                      play_state: lk.play_state || '', usp: {}, _mine: true
                    };
                  }
                } catch (e){}
                /* 切到「最新」并重载（新评价排最上面） */
                const nb = [...inner.querySelectorAll('#gvSorts button')].find(b => b.dataset.sort === 'new');
                if (nb && !nb.classList.contains('on')){ nb.click(); }
                else { await resetLoad(true); }
                /* 3 秒后再同步一次真实数据（真实列表收录后乐观条目自动让位） */
                setTimeout(() => { try { if (curSort2 === 'new') resetLoad(true); } catch (e){} }, 3000);
              } else {
                const msg = (r && r.msg) || '发布失败';
                toast(msg);
                /* 登录态失效：直接弹扫码登录 */
                if (r && (r.status === 'relogin' || /重新登录|需要登录|未登录/.test(msg))){
                  try { if (typeof openLogin === 'function') openLogin(); } catch (e){}
                }
              }
            } catch (e){ toast('发布失败'); }
            delete btn.dataset.busy; btn.textContent = '发布评价';
          };
        }
      }
    })();

    /* 价格条右侧按钮：滑出「全区价格/趋势」面板（复用数据格子那条通路） */
    (() => {
      const b = inner.querySelector('#gdToPrice');
      if (!b) return;
      b.onclick = () => {
        const cell = inner.querySelector('.gd-stat[data-sheet="price"]');
        if (cell) cell.click();
        else toast('没有价格数据');
      };
    })();

    /* 封面 = 媒体容器：点缩略图在封面里切换图片 / 播放视频
       · 滚出视野自动暂停
       · 每个视频记住自己的播放进度，切回来接着放 */
    (() => {
      const hero = inner.querySelector('#gdHero');
      const strip = inner.querySelector('#gdStrip');
      if (!hero || !strip) return;
      const heroPos = new Map();          /* url → 播放秒数 */
      let curHls = null;
      let curUrl = '';

      const savePos = () => {
        const v = hero.querySelector('video');
        if (v && curUrl && v.currentTime > 0) heroPos.set(curUrl, v.currentTime);
      };
      const resetHero = () => {
        savePos();
        if (curHls){ try { curHls.destroy(); } catch (e) {} curHls = null; }
        const v = hero.querySelector('video');
        if (v){ try { v.pause(); } catch (e) {} }
        curUrl = '';
      };
      let curImg = '';
      const card2 = hero.closest('.gd-cover-card');
      const showImage = (url, el) => {
        resetHero();
        if (card2) card2.classList.remove('playing');
        curImg = url;
        hero.innerHTML = '<img class="gd-cover" src="' + imgU(url) + '" loading="lazy" alt="" onerror="imgFallback(this)">';
        strip.querySelectorAll('.gd-shot').forEach(x => x.classList.toggle('on', x === el));
      };
      const showVideo = async (url, el) => {
        resetHero();
        if (card2) card2.classList.add('playing');
        curUrl = url;
        hero.innerHTML = '<video class="gd-cover gd-hero-video" controls autoplay playsinline preload="metadata"></video>';
        const v = hero.querySelector('video');
        strip.querySelectorAll('.gd-shot').forEach(x => x.classList.toggle('on', x === el));
        const doResume = () => {
          const t = heroPos.get(url) || 0;
          if (t > 0.5 && isFinite(v.duration) && v.duration > 0 && t < v.duration - 1){
            try { v.currentTime = t; } catch (e) {}
          }
          v.play().catch(() => {});
        };
        /* 关键：HLS 在 MANIFEST_PARSED 时 duration 往往还是 NaN，
           这时 seek 会被忽略。所以等 loadedmetadata / canplay 再定位。 */
        const resume = () => {
          if (isFinite(v.duration) && v.duration > 0) { doResume(); return; }
          v.addEventListener('loadedmetadata', doResume, { once: true });
          v.addEventListener('canplay', doResume, { once: true });
        };
        v.addEventListener('timeupdate', () => {
          if (v.currentTime > 0) heroPos.set(url, v.currentTime);
        });
        if (/\.m3u8(\?|$)/i.test(url)){
          const ok = await ensureHls();
          if (ok && window.Hls && window.Hls.isSupported()){
            const hls = new window.Hls({ maxBufferLength: 20 });
            hls.loadSource(url); hls.attachMedia(v);
            curHls = hls;
            hls.on(window.Hls.Events.MANIFEST_PARSED, resume);
            return;
          }
        }
        v.addEventListener('loadedmetadata', resume, { once: true });
        v.src = url;
      };

      const hcount = inner.querySelector('#gdHCount');
      const syncCount = el => {
        if (!hcount) return;
        const all = [...strip.querySelectorAll('.gd-shot')];
        const i2 = all.indexOf(el);
        if (i2 >= 0) hcount.textContent = (i2 + 1) + ' / ' + all.length;
        /* V218 · 让当前缩略图滚到可视区中间 */
        try{
          const left = el.offsetLeft - Math.max(0, (strip.clientWidth - el.offsetWidth) / 2);
          strip.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
        } catch(e){}
      };
      strip.querySelectorAll('.gd-shot').forEach(el => {
        el.onclick = () => {
          const url = el.dataset.hero;
          if (!url) return;
          syncCount(el);
          if (el.dataset.kind === 'video') showVideo(url, el);
          else showImage(url, el);
        };
      });
      /* V217 · 封面上一个 / 下一个按钮 */
      (() => {
        const go = (d) => {
          const all = [...strip.querySelectorAll('.gd-shot')];
          if (!all.length) return;
          let cur = all.findIndex(x => x.classList.contains('on'));
          if (cur < 0) cur = 0;
          const nx = (cur + d + all.length) % all.length;
          all[nx].click();
        };
        const pv = inner.querySelector('#gdHeroPrev'), nx2 = inner.querySelector('#gdHeroNext');
        if (pv) pv.onclick = (ev) => { ev.stopPropagation(); go(-1); };
        if (nx2) nx2.onclick = (ev) => { ev.stopPropagation(); go(1); };
      })();

      /* 关闭面板 / 切页时调用：彻底停掉视频与 HLS，避免后台还在出声 */
      window.__gdStopMedia = () => {
        resetHero();
        const v = hero.querySelector('video');
        if (v){
          try { v.pause(); } catch (e) {}
          try { v.removeAttribute('src'); v.load(); } catch (e) {}
        }
        hero.innerHTML = '';
        if (card2) card2.classList.remove('playing');
      };

      /* 滚出视野暂停（保留进度，不自动续播） */
      let wasPlaying = false;
      if (window.IntersectionObserver){
        const io = new IntersectionObserver(entries => {
          entries.forEach(en => {
            const v = hero.querySelector('video');
            if (!v) return;
            if (!en.isIntersecting){
              if (!v.paused){ wasPlaying = true; savePos(); try { v.pause(); } catch (e) {} }
            } else if (wasPlaying){
              /* 滚回来接着播（只续 因为滚出视野而暂停 的那次） */
              wasPlaying = false;
              v.play().catch(() => {});
            }
          });
        }, { threshold: 0.2 });
        io.observe(hero);
      }

      /* 点封面大图 → 原图查看器（视频上不响应） */
      hero.onclick = (ev) => {
        if (ev.target.tagName === 'VIDEO') return;
        const img = hero.querySelector('img');
        if (!img || !img.src) return;
        try {
          /* 把这一组图片都带过去，查看器里就能上一张/下一张 */
          const list = [...strip.querySelectorAll('.gd-shot')]
            .filter(x => x.dataset.kind === 'image')
            .map(x => x.dataset.hero)
            .filter(Boolean);
          const cur = curImg || (img.src.match(/[?&]url=([^&]+)/) ? decodeURIComponent(img.src.match(/[?&]url=([^&]+)/)[1]) : img.src);
          openViewer(cur, list.length ? list : [cur]);
        } catch (e) {}
      };
    })();

    /* 指定了起始页签（从游戏卡片点进来默认看「统计」）就直接切过去 */
    if (pendingTab || startTab){
      const __tb = inner.querySelector('.gd-tabs button[data-gtab="' + (pendingTab || startTab) + '"]');
      if (__tb) __tb.click();
    }

    /* V214 · 内嵌「当前在线统计」：当前在线大数字 + 今日峰值/15日最高/15日最低 + 15日趋势 + 昨日峰值 */
    (() => {
      const host = inner.querySelector('#gdOnCard');
      if (!host) return;
      const gd = arr((g.user_num || {}).game_data);
      const pick = d2 => gd.find(x => String(x.desc || '').indexOf(d2) >= 0) || {};
      const txt = x => {
        const a2 = arr((x.hb_rich_text || {}).attrs);
        return a2.length ? a2.map(y => String(y.text || '')).join('') : String(x.value || '');
      };
      const cur = pick('当前在线');
      const peak = pick('峰值');
      const trend = gd.find(x => String(x.desc || '').indexOf('趋势') >= 0) || {};
      const pv = arr(trend.peak_values).map(p2 => ({ t: Number(p2.time) || 0, v: Number(p2.peak_value) || 0 }));
      if (!pv.length){ host.innerHTML = '<div class="gd-pt-empty">暂无在线数据</div>'; return; }
      const mn = Math.min.apply(null, pv.map(p2 => p2.v));
      const mx = Math.max.apply(null, pv.map(p2 => p2.v));
      const W = 100, H = 46;
      const pts = pv.map((p2, i2) => [
        i2 / (pv.length - 1) * W,
        mx === mn ? H / 2 : 4 + (H - 8) - (p2.v - mn) / (mx - mn) * (H - 8)
      ]);
      let d3 = 'M' + pts[0][0].toFixed(1) + ',' + pts[0][1].toFixed(1);
      for (let i2 = 1; i2 < pts.length; i2++){
        const p0 = pts[i2 - 1], p1 = pts[i2];
        const cx = (p0[0] + p1[0]) / 2;
        d3 += ' C' + cx.toFixed(1) + ',' + p0[1].toFixed(1) + ' ' + cx.toFixed(1) + ',' + p1[1].toFixed(1) +
              ' ' + p1[0].toFixed(1) + ',' + p1[1].toFixed(1);
      }
      const area = d3 + ' L' + W + ',' + H + ' L0,' + H + ' Z';
      const fmt = n2 => n2 >= 10000 ? (n2 / 10000).toFixed(1) + '万' : String(n2);
      host.innerHTML =
        '<div class="gd-onhead">' +
          '<div class="gd-onbig"><b>' + esc(txt(cur) || '—') + '</b><span>当前在线</span></div>' +
          '<div class="gd-onstats">' +
            '<div class="r"><span>今日峰值</span><b>' + fmt(pv[pv.length - 1].v) + '</b></div>' +
            (peak.value ? '<div class="r"><span>昨日峰值</span><b>' + esc(txt(peak)) + '</b></div>' : '') +
            '<div class="r"><span>15 日最高</span><b>' + fmt(mx) + '</b></div>' +
            '<div class="r"><span>15 日最低</span><b>' + fmt(mn) + '</b></div>' +
          '</div>' +
        '</div>' +
        '<div class="gd-onchart">' +
          '<span class="gd-ony gd-ony1">' + fmt(mx) + '</span>' +
          '<span class="gd-ony gd-ony2">' + fmt(mn) + '</span>' +
          '<div class="gd-onplot"><svg viewBox="0 0 100 ' + H + '" preserveAspectRatio="none">' +
            '<path d="' + area + '" class="gd-onfill" stroke="none"/>' +
            '<path d="' + d3 + '" fill="none" stroke="#0a84ff" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>' +
          '</svg></div>' +
        '</div>' +
        '<div class="gd-onaxis"><span>' + esc(ts(pv[0].t)) + '</span><span>' + esc(ts(pv[pv.length - 1].t)) + '</span></div>';

      /* V215 · 图表悬停：显示对应时间点的在线数 */
      const plot = host.querySelector('.gd-onplot');
      if (plot){
        const tip = document.createElement('div');
        tip.className = 'gd-ontip';
        tip.style.display = 'none';
        host.appendChild(tip);
        const dot = document.createElement('span');
        dot.className = 'gd-ondot';
        dot.style.display = 'none';
        plot.appendChild(dot);
        const fmtDate = t => {
          const d4 = new Date(Number(t) * 1000);
          return (d4.getMonth() + 1) + '月' + d4.getDate() + '日 ' +
            String(d4.getHours()).padStart(2, '0') + ':' + String(d4.getMinutes()).padStart(2, '0');
        };
        plot.querySelector('svg').onmousemove = (ev) => {
          const r3 = plot.getBoundingClientRect();
          if (!r3.width) return;
          const fr = Math.max(0, Math.min(1, (ev.clientX - r3.left) / r3.width));
          const idx = Math.round(fr * (pv.length - 1));
          const pt2 = pv[idx];
          tip.innerHTML = '<span class="d">' + fmtDate(pt2.t) + '</span><b>' + fmt(pv[idx].v) + '</b>';
          tip.style.display = '';
          dot.style.display = '';
          const fx2 = pv.length > 1 ? idx / (pv.length - 1) : 0.5;
          const fy2 = mx === mn ? 0.5 : 1 - (pv[idx].v - mn) / (mx - mn);
          dot.style.left = (fx2 * 100) + '%';
          dot.style.top = ((4 + (46 - 8) * fy2) / 46 * 100) + '%';
          const tw = tip.offsetWidth, th = tip.offsetHeight;
          const hx = r3.left - host.getBoundingClientRect().left + r3.width * (idx / (pv.length - 1));
          tip.style.left = Math.max(4, Math.min(host.clientWidth - tw - 4, hx - tw / 2)) + 'px';
          tip.style.top = Math.max(0, r3.top - host.getBoundingClientRect().top - th - 6) + 'px';
        };
        plot.querySelector('svg').onmouseleave = () => { tip.style.display = 'none'; dot.style.display = 'none'; };
      }
    })();

    /* V213 · 方案 T4：内嵌「时长统计」（/api/playtime：平均时长+排名 / 时长分布 / 通关时长 HLTB） */
    (async () => {
      const host = inner.querySelector('#gdPtCard');
      if (!host) return;
      try{
        const d = await get('/api/playtime?appid=' + encodeURIComponent(String(g.steam_appid || g.appid || appid)), 15000);
        if (!d || d.status !== 'ok'){ host.innerHTML = '<div class="gd-pt-empty">暂无时长数据</div>'; return; }
        const sm = arr(d.summary), tab = arr(d.table), hl = d.hltb || {};
        const avg = sm.find(x => String(x.k || '').indexOf('平均时长') >= 0 && String(x.k || '').indexOf('排名') < 0) || {};
        const rank = sm.find(x => String(x.k || '').indexOf('排名') >= 0) || {};
        const bars = tab.map(x => {
          const v = Math.max(0, Math.min(100, Number(x.v) || 0));
          return '<div class="gd-ptb"><i style="height:' + (v || 4) + '%"></i></div>';
        }).join('');
        const hLabels = tab.length
          ? '<div class="gd-ptx"><span>0h</span><span>' + esc(String(tab[0].h)) + 'h</span>' +
            '<span>' + esc(String(tab[Math.floor((tab.length - 1) / 2)].h)) + 'h</span>' +
            '<span>' + esc(String(tab[tab.length - 1].h)) + 'h</span></div>'
          : '';
        host.innerHTML =
          '<div class="gd-pth">' +
            '<div class="gd-ptbig"><b>' + esc(String(avg.v || '—')) + '</b><span>' + esc(String(avg.k || '平均时长')) + '</span></div>' +
            (rank.v ? '<span class="gd-ptpill">排名 ' + esc(String(rank.v)) + '</span>' : '') +
          '</div>' +
          (bars ? '<div class="gd-ptbars">' + bars + '</div>' + hLabels : '');
        /* V217 · 时长分布柱 hover：高亮 + 提示该区间小时数 */
        if (tab.length){
          const bwrap = host.querySelector('.gd-ptbars');
          if (bwrap){
            const tip2 = document.createElement('div');
            tip2.className = 'gd-pttip';
            tip2.style.display = 'none';
            host.appendChild(tip2);
            bwrap.querySelectorAll('.gd-ptb').forEach((bEl, bi) => {
              const barI = bEl.querySelector('i');
              if (!barI) return;
              barI.style.cursor = 'pointer';
              barI.onmouseenter = () => {
                bwrap.classList.add('hovering');
                bEl.classList.add('on');
                tip2.textContent = String(tab[bi].h) + ' 小时';
                tip2.style.display = '';
                const hr3 = host.getBoundingClientRect(), br3 = barI.getBoundingClientRect();
                tip2.style.left = Math.max(4, Math.min(host.clientWidth - tip2.offsetWidth - 4, br3.left - hr3.left + br3.width / 2 - tip2.offsetWidth / 2)) + 'px';
                tip2.style.top = Math.max(0, br3.top - hr3.top - tip2.offsetHeight - 6) + 'px';
              };
              barI.onmouseleave = () => { bwrap.classList.remove('hovering'); bEl.classList.remove('on'); tip2.style.display = 'none'; };
            });
          }
        }
        const hr = arr(hl.rows);
        if (hr.length){
          const hh = inner.querySelector('#gdHltbHead'), hb2 = inner.querySelector('#gdHltb');
          if (hh) hh.hidden = false;
          if (hb2){
            hb2.hidden = false;
            hb2.innerHTML = hr.map(x => '<div class="gd-htbc"><b>' + esc(String(x.v || '—')) + '</b><span>' + esc(String(x.k || '')) + '</span></div>').join('');
          }
        }
      } catch(e){
        host.innerHTML = '<div class="gd-pt-empty">暂无时长数据</div>';
      }
    })();
    inner.querySelectorAll('[data-shop]').forEach(el => {
      el.style.cursor = 'pointer';
      el.onclick = () => {
        try{
          if (window.__openExternal) window.__openExternal(el.dataset.shop);
          else window.open(el.dataset.shop, '_blank');
        }catch(err){ toast('打不开这个链接'); }
      };
    });
    /* 简介展开/收起 */
    const ab = inner.querySelector('.gd-about');
    const moreBtn = inner.querySelector('.gd-more');
    if (ab && moreBtn){
      /* V217 · 展开/收起 高度动画 */
      moreBtn.onclick = () => {
        const folded = ab.dataset.fold === '1';
        const lh = parseFloat(getComputedStyle(ab).lineHeight) || 20;
        const startH = Math.round(ab.getBoundingClientRect().height);
        if (folded){
          ab.dataset.fold = '0';
          const full = ab.scrollHeight;
          ab.style.transition = 'none';
          ab.style.height = startH + 'px';
          ab.getBoundingClientRect();
          requestAnimationFrame(() => {
            ab.style.transition = 'height .3s cubic-bezier(.22,1,.36,1)';
            ab.style.height = full + 'px';
            setTimeout(() => { ab.style.height = ''; ab.style.transition = ''; }, 330);
          });
        } else {
          const full = ab.scrollHeight;
          const target = Math.round(lh * 3);
          ab.style.transition = 'none';
          ab.style.height = full + 'px';
          ab.getBoundingClientRect();
          requestAnimationFrame(() => {
            ab.style.transition = 'height .3s cubic-bezier(.22,1,.36,1)';
            ab.style.height = target + 'px';
            setTimeout(() => { ab.dataset.fold = '1'; ab.style.height = ''; ab.style.transition = ''; }, 330);
          });
        }
        moreBtn.textContent = folded ? '收起' : '展开全部';
      };
    }
    /* 截图 / 视频：图片走查看器，视频交给系统浏览器 */
    inner.querySelectorAll('[data-shot]').forEach(el => {
      el.onclick = () => {
        const u = el.dataset.shot;
        if (!u) return;
        if (el.dataset.kind === 'video'){
          playGameVideo(u, el.dataset.vtitle || '');
        } else {
          try{ openViewer(u); }catch(e){}
        }
      };
    });
    /* 最新动态 → 打开帖子 */
    inner.querySelectorAll('.gd-event[data-link]').forEach(el => {
      el.onclick = () => {
        const id = el.dataset.link;
        if (!id) return;
        /* 不关游戏面板，也不要把它压低 —— 压低会被资料页(86)盖住，
           看起来就像「游戏卡片被关了」。改成把帖子面板抬到最上面：
           帖子 100 / 帖子遮罩 99，游戏面板保持 96。 */
        openPost(id);
        setTimeout(() => {
          const pp2 = document.querySelector('#postPanel');
          const pb2 = document.querySelector('#postBackdrop');
          if (pp2) pp2.style.setProperty('z-index', '100', 'important');
          if (pb2) pb2.style.setProperty('z-index', '99', 'important');
        }, 60);
      };
    });

    /* 统计页（V174 · 紧凑单列卡片 + 成就大卡，宽度收敛到 540）
       数据仍来自 /api/gamestats + /api/gameachlist */
    (async () => {
      try{
        const appIdStr = String(g.steam_appid || g.appid || appid);
        /* V182 · gamestats 与 gameachlist 并行（以前串行：gamestats → ach_list → 补全接口，一层层等） */
        const uq = (uid ? '&userid=' + encodeURIComponent(uid) : '');
        const _par = await Promise.all([
          get('/api/gamestats?appid=' + encodeURIComponent(appIdStr) + uq, 12000).catch(() => null),
          get('/api/gameachlist?appid=' + encodeURIComponent(appIdStr) + uq, 15000).catch(() => null)
        ]);
        const r = _par[0];
        if (!r || r.status !== 'ok') return;
        const al = _par[1];
        const who = r.is_me ? '我' : (r.nickname || 'TA');

        let fullAch = arr(al && al.list);
        /* V181 · 明细不全（ach_list 失败或只回了部分）时：
           ① /api/steamachuser —— Steam 社区成就页：全量 schema + 全局完成率 + 该用户解锁表（internal_key → unlocked/unlock_time）
           ② 不行再退 /api/gameachall —— 全量 + 全局完成率，但没有用户解锁状态（按名字从 ach_list / 抽样对） */
        if (r.total && fullAch.length < r.total){
          try{
            const ach2 = await get('/api/steamachuser?appid=' + encodeURIComponent(appIdStr) +
              (r.steamid ? '&steamid=' + encodeURIComponent(r.steamid) : ''), 18000);
            const l2 = arr(ach2 && ach2.list);
            if (l2.length > fullAch.length){
              const gotSet = {};
              fullAch.forEach(x => { if (x.got) gotSet[String(x.name || '')] = 1; });
              if (!fullAch.length){
                arr(r.ach_groups).forEach(g => arr(g.list).forEach(a => { if (a.got) gotSet[String(a.name || '')] = 1; }));
              }
              fullAch = l2.map(x => ({
                name: x.name || '', desc: x.desc || '', icon: x.icon || x.icon_off || '',
                got: (x.got != null ? (Number(x.got) ? 1 : 0) : (gotSet[String(x.name || '')] ? 1 : 0)),
                percent: (x.percent != null ? Number(x.percent) : -1),
                hidden: x.hidden, time: x.time
              }));
            }
          }catch(e){}
        }
        if (r.total && fullAch.length < r.total){
          try{
            const ach3 = await get('/api/gameachall?appid=' + encodeURIComponent(appIdStr) +
              (r.steamid ? '&steamid=' + encodeURIComponent(r.steamid) : ''), 15000);
            const l3 = arr(ach3 && ach3.list);
            if (l3.length > fullAch.length){
              const gotSet = {};
              fullAch.forEach(x => { if (x.got) gotSet[String(x.name || '')] = 1; });
              if (!fullAch.length){
                arr(r.ach_groups).forEach(g => arr(g.list).forEach(a => { if (a.got) gotSet[String(a.name || '')] = 1; }));
              }
              fullAch = l3.map(x => ({
                name: x.name || '', desc: x.desc || '', icon: x.icon || x.icon_off || '',
                got: gotSet[String(x.name || '')] ? 1 : 0,
                percent: (x.percent != null ? Number(x.percent) : -1),
                hidden: x.hidden
              }));
            }
          }catch(e){}
        }

        const groups = [];
        if (fullAch.length){
          const rare = fullAch.filter(a => a.percent >= 0 && a.percent < 10);
          const norm = fullAch.filter(a => !(a.percent >= 0 && a.percent < 10));
          if (rare.length) groups.push({ rarity: '(完成率0~10%)', list: rare, achieved: rare.filter(a => a.got).length, total: rare.length });
          if (norm.length) groups.push({ rarity: '(完成率10~100%)', list: norm, achieved: norm.filter(a => a.got).length, total: norm.length });
        } else {
          arr(r.ach_groups).forEach(g => groups.push(g));
        }
        const allAch = [];
        groups.forEach(g => arr(g.list).forEach(a => allAch.push(a)));

        const hs = arr(r.headers);
        const cl = r.clear || {};
        const clWhen = cl.year ? (cl.year + '年' + (cl.month ? cl.month + '月' + (cl.day ? cl.day + '日' : '') : '')) : '';
        const pctAch = r.total ? Math.round(r.achieved / r.total * 100) : 0;

        const bits = [];
        bits.push('<div class="gse">');
        bits.push('<div class="gse-h">' + esc(who) + '的游玩数据</div>');

        const cardOf = (k, v, s) =>
          '<div class="gse-st"><div class="k">' + esc(String(k || '')) + '</div><div class="v">' + v + '</div>' +
          (s ? '<div class="s">' + s + '</div>' : '') + '</div>';
        let cardsHtml = '';
        let achHeadVal = '';
        hs.forEach(h => {
          const lab = String(h.label || '').replace('：', '');
          if (lab === '成就进度'){ achHeadVal = String(h.value || ''); return; }
          let v = esc(String(h.value || ''));
          let s = '';
          if (lab === '游戏时长'){ if (h.per){ v += '<small>小时</small>'; s = '超过 ' + esc(String(h.per)) + ' 的玩家'; } }
          else if (lab === '两周内时长'){ if (h.per){ v += '<small>小时</small>'; s = esc(String(h.per)); } }
          cardsHtml += cardOf(lab, v, s);
        });
        let sAch = '';
        if (cl.is_cleared || cl.is_story) sAch = (cl.is_story ? '剧情通关' : '已通关') + (clWhen ? ' · ' + clWhen : '');
        cardsHtml += cardOf('成就进度', (r.achieved != null ? r.achieved : esc(achHeadVal)) + '<small>' + (r.total != null ? ' / ' + r.total : '') + '</small>', sAch);
        bits.push('<div class="gse-stats">' + cardsHtml + '</div>');

        /* 成就大卡（V178 · 方案 M）：环形进度 + 稀有分布 chips + 最近解锁 + 展开全部成就 */
        if (r.total || allAch.length){
          const pctNum = (a) => { const v = Number(a && a.percent); return (a && a.percent != null && a.percent !== '' && !isNaN(v)) ? v : null; };
          const isRareA = (a) => { const v = pctNum(a); return v != null && v < 10; };
          const grpChips = groups.map(g => {
            const lab = String(g.rarity || '').replace(/[()（）]/g, '').replace('完成率', '');
            return '<span class="gse-chip amber">' + esc(lab + ' ' + g.achieved + '/' + g.total) + '</span>';
          }).join('');
          const gotAch = allAch.filter(a => a.got);
          const allN = allAch.length, gotN = gotAch.length;
          const rareAll = allAch.filter(isRareA).length;
          const rareGot = gotAch.filter(isRareA).length;
          const hasRare = rareAll > 0;
          const recent = (rareGot > 0 ? gotAch.filter(isRareA) : gotAch).slice(0, 2);

          bits.push('<div class="gse-card gse-ach">' +
            '<div class="gse-achhead">' +
              '<div class="gse-ring" style="--p:' + pctAch + '%;--rc:#e5a23c"><span>' + pctAch + '%</span></div>' +
              '<div class="gse-actx">' +
                '<div class="gse-actit">成就进度' +
                  (hasRare ? ' <span class="gse-chip amber">稀有 ' + (rareAll ? Math.round(rareGot / rareAll * 100) : 0) + '%</span>' : '') +
                  (cl.is_cleared || cl.is_story ? ' <span class="gse-chip green">' + (cl.is_story ? '剧情通关' : '已通关') + '</span>' : '') +
                '</div>' +
                '<div class="gse-acsub">已获得 ' + (r.achieved || 0) + ' / ' + (r.total || 0) + ' · 完成度 ' + pctAch + '%</div>' +
                '<div class="gse-bar"><i style="width:' + pctAch + '%"></i></div>' +
                (grpChips ? '<div class="gse-rchips">' + grpChips + '</div>' : '') +
              '</div>' +
            '</div>' +
            (recent.length ? '<div class="gse-minis">' + recent.map(a =>
              '<div class="gse-mini ' + (isRareA(a) ? 'rare' : 'silver') + '">' +
                '<span class="gse-mic">' + (a.icon ? '<img src="' + imgU(a.icon) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '<i></i>') + '</span>' +
                '<span class="gse-mtx"><b>' + esc(String(a.name || '')) + '</b><i>' + (isRareA(a) ? '稀有' : '普通') + ' · 已解锁</i></span>' +
              '</div>').join('') + '</div>' : '') +
            (groups.length ? '<div class="gse-achfoot"><button type="button" class="gse-more" id="gdAchAll">展开全部成就</button></div>' : '') +
            (groups.length ? '<div class="gse-allach" id="gdAllAch"><div class="acx-in">' +
              '<div class="acx-head"><div class="t">全部成就</div><div class="s">已获得 ' + gotN + ' / ' + allN + '</div>' +
                '<button type="button" class="acx-close" id="gdAchClose">收起</button></div>' +
              ((r.total && allN < r.total) ? '<div class="acx-note">仅加载到 ' + allN + ' / ' + r.total + ' 条成就明细（明细接口没返回全部）<button type="button" class="acx-retry" id="gdAchRetry">重试</button></div>' : '') +
              '<div class="acx-tabs">' +
                '<button type="button" class="acx-tab on" data-af="all">全部 ' + allN + '</button>' +
                '<button type="button" class="acx-tab" data-af="got">已获得 ' + gotN + '</button>' +
                '<button type="button" class="acx-tab" data-af="locked">未获得 ' + (allN - gotN) + '</button>' +
                (hasRare ? '<button type="button" class="acx-tab" data-af="rare">稀有 ' + rareAll + '</button>' : '') +
              '</div>' +
              groups.map((g, gi) => {
                const gl = arr(g.list);
                if (!gl.length) return '';
                const lab = String(g.rarity || '').replace(/[()（）]/g, '').replace('完成率', '');
                const mr = String(g.rarity || '').match(/(\d+)\s*[~～-]\s*(\d+)/);
                const isRareG = !!mr && Number(mr[1]) === 0;
                return '<div class="acx-group' + (isRareG ? ' rare' : '') + '">' +
                  '<div class="acx-gh"><span class="t">' + (isRareG ? '稀有成就 · ' : '') + esc(lab) + '</span><span class="n">' + g.achieved + ' / ' + g.total + '</span></div>' +
                  '<div class="acx-grid">' + gl.map(a => {
                    const rare = isRareA(a);
                    return '<button type="button" class="acx-item' + (a.got ? ' got' : '') + (rare ? ' shine' : ' silver') + '"' +
                      ' data-got="' + (a.got ? 1 : 0) + '" data-rare="' + (rare ? 1 : 0) + '"' +
                      ' data-nm="' + esc(String(a.name || '')) + '" data-ds="' + esc(String(a.desc || '')) + '"' +
                      ' data-pc="' + (a.percent != null && a.percent !== '' ? esc(String(a.percent)) + '%' : '') + '">' +
                      '<span class="acx-ic">' + (a.icon ? '<img src="' + imgU(a.icon) + '" decoding="async" alt="" onerror="imgFallback(this)">' : '<span class="ph"></span>') + '</span>' +
                    '</button>';
                  }).join('') + '</div></div>';
              }).join('') +
            '</div></div>' : '') +
            '<div class="acx-tip" id="acxTip" hidden></div>' +
          '</div>');
        }

        /* Steam 好友相关（V186：不再用「等 N 位好友」按钮，直接展示接口给的 14 个头像；带 data-uid 的悬停弹个人卡） */
        const fr = r.friends || {};
        const fbars = arr(fr.bars).slice().sort((a, b) => (Number(b.hour) || 0) - (Number(a.hour) || 0));
        if (fbars.length || arr(fr.owned_list).length){
          const maxH = Math.max.apply(null, fbars.map(b => Number(b.hour) || 0).concat([1]));
          const avOne = x => {
            const tip = !x.uid
              ? ' title="Steam 好友 · 未绑定小黑盒账号' + (x.steamid ? '（' + esc(String(x.steamid)) + '）' : '') + '"'
              : (x.name ? ' title="' + esc(String(x.name)) + '"' : '');
            if (!x.avatar) return '<span class="gse-avph"' + (x.uid ? ' data-uid="' + esc(String(x.uid)) + '"' : '') + tip + '>?</span>';
            return '<img src="' + imgU(x.avatar) + '" alt=""' +
              (x.uid ? ' data-uid="' + esc(String(x.uid)) + '"' : ' data-steam="' + esc(String(x.steamid || '')) + '"') +
              tip + ' onerror="imgFallback(this)">';
          };
          const avsOf = list => arr(list).map(avOne).join('');
          const ownedN = fr.owned || 0;
          bits.push('<div class="gse-secT">Steam 好友相关</div>' +
            '<div class="gse-card gse-frcard">' +
            '<div class="gse-subcnt">拥有这款游戏 <span class="gse-chip">' + ownedN + ' 人</span></div>' +
            '<div class="gse-avs">' + avsOf(fr.owned_list) + '</div>' +
            fbars.map(b => {
              const h = Number(b.hour) || 0;
              const w = Math.max(1.5, Math.round(h / maxH * 1000) / 10);
              const nm = b.name || b.desc || '黑盒均值';
              const tag = b.name ? (b.desc || '') : '同款玩家';
              return '<div class="gse-fitem' + (b.is_me ? ' me' : '') + '">' +
                '<div class="gse-ftop"><b>' + esc(String(nm)) + '</b>' +
                  (tag ? '<span class="tag">' + esc(String(tag)) + '</span>' : '') +
                  '<span class="num">' + esc(String(h)) + 'h</span></div>' +
                '<div class="track"><i style="width:' + w + '%"></i></div>' +
              '</div>';
            }).join('') +
          '</div>');
        }

        /* DLCs */
        const dl = r.dlc || {};
        if (arr(dl.list).length){
          bits.push('<div class="gse-secT">DLC</div>' +
            '<div class="gse-card">' +
            '<div class="gse-subcnt">拥有 <span class="gse-chip gray">' + (dl.owned || 0) + ' / ' + (dl.total != null ? dl.total : arr(dl.list).length) + '</span></div>' +
            '<div class="gse-dlcs">' + arr(dl.list).map(d => {
              const da = d.appid || '';
              return '<div class="gse-dlc' + (d.owned ? ' own' : '') + (da ? ' link' : '') + '"' +
                (da ? ' data-appid="' + esc(String(da)) + '" data-name="' + esc(String(d.name || '')) + '"' : '') + '>' +
                (d.thumb ? '<img class="im" src="' + imgU(d.thumb) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '<span class="im"></span>') +
                '<span class="nm">' + esc(d.name) + '</span>' +
                '<span class="st">' + (d.owned ? '已拥有' : '未拥有') + '</span></div>';
            }).join('') + '</div>' +
          '</div>');
        }

        /* 游戏徽章 */
        const bd = r.badge || {};
        if (bd.name || Number(bd.level) > 0 || bd.cards || bd.card_total || (bd.card_list && bd.card_list.length)){
          const gotBadge = (Number(bd.level) > 0);
          bits.push('<div class="gse-secT">游戏徽章</div>' +
            '<div class="gse-card">' +
            '<div class="gse-badge link" id="gdBadge" role="button" tabindex="0">' +
              (bd.image ? '<img class="bi" src="' + imgU(bd.image) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '<span class="bi">?</span>') +
              '<div class="in"><div class="nm">' + esc(bd.name || '未获得徽章') + '</div>' +
                '<div class="sub">' + (gotBadge ? ('等级 ' + esc(String(bd.level)) + ' · ') : '') + '完成卡牌收集可提升徽章等级</div></div>' +
              '<div class="cards"><b>' + (bd.cards || 0) + ' / ' + (bd.card_total || bd.card_types || bd.cards || 0) + '</b>已收集卡牌' + (bd.card_types ? ' · ' + bd.card_types + ' 种' : '') + '</div>' +
            '</div>' +
          '</div>');
        }

        bits.push('</div>');
        const box = inner.querySelector('#gdStats');
        if (!box) return;
        box.innerHTML = (bits.length > 2) ? bits.join('') : '<div class="act-empty">这款游戏还没有统计数据</div>';
        const achCard = box.querySelector('.gse-ach');
        const achBtn = box.querySelector('#gdAchAll');
        const achClose = box.querySelector('#gdAchClose');
        const achWrap = box.querySelector('#gdAllAch');
        const setAchOpen = (v) => {
          if (!achWrap) return;
          achWrap.classList.toggle('open', !!v);
          if (achCard) achCard.classList.toggle('open', !!v);
        };
        if (achBtn && achWrap) achBtn.onclick = () => setAchOpen(!achWrap.classList.contains('open'));
        if (achClose && achWrap) achClose.onclick = () => setAchOpen(false);
        box.querySelectorAll('.acx-tab').forEach(t => {
          t.onclick = () => {
            box.querySelectorAll('.acx-tab').forEach(x => x.classList.toggle('on', x === t));
            const k = t.dataset.af || 'all';
            box.querySelectorAll('.acx-item').forEach(el => {
              const got = el.dataset.got === '1', rare = el.dataset.rare === '1';
              const show = k === 'all' || (k === 'got' && got) || (k === 'locked' && !got) || (k === 'rare' && rare);
              el.style.display = show ? '' : 'none';
            });
            box.querySelectorAll('.acx-group').forEach(g => {
              const any = Array.prototype.some.call(g.querySelectorAll('.acx-item'), el => el.style.display !== 'none');
              g.style.display = any ? '' : 'none';
            });
            if (achWrap && achWrap.classList.contains('open')) achWrap.style.maxHeight = 'none';
            if (typeof acxAnimateIn === 'function') acxAnimateIn();
          };
        });
        /* 成就图标 hover → 小浮框预览（名字 / 描述 / 完成率 / 解锁状态） */
        const acxTip = box.querySelector('#acxTip');
        box.querySelectorAll('.acx-item').forEach(el => {
          el.onmouseenter = () => {
            if (!acxTip || !achCard) return;
            const pct = el.dataset.pc || '';
            const got = el.dataset.got === '1';
            acxTip.innerHTML = '<div class="t">' + esc(el.dataset.nm || '') + '</div>' +
              (el.dataset.ds ? '<div class="d">' + esc(el.dataset.ds) + '</div>' : '') +
              '<div class="p">' + (pct ? '完成率 ' + esc(pct) + ' · ' : '') + (got ? '已解锁' : '未解锁') + '</div>';
            acxTip.hidden = false;
            const r = el.getBoundingClientRect();
            const cr = achCard.getBoundingClientRect();
            const tw = acxTip.offsetWidth, th = acxTip.offsetHeight;
            let left = r.left - cr.left + r.width / 2 - tw / 2;
            let top = r.top - cr.top - th - 8;
            if (top < 6) top = r.bottom - cr.top + 8;
            left = Math.max(6, Math.min(left, cr.width - tw - 6));
            acxTip.style.left = left + 'px';
            acxTip.style.top = top + 'px';
          };
          el.onmouseleave = () => { if (acxTip) acxTip.hidden = true; };
        });
        /* V187 · DLC 行可点 → 打开该 DLC 对应的游戏详情；徽章卡可点 → 弹出卡牌列表 */
        /* V192 · 点 Steam 好友头像 → 直接打开该用户资料页（有 uid 的） */
        box.querySelectorAll('.gse-avs img[data-uid]').forEach(el => {
          el.onclick = () => { try { openUser(el.dataset.uid); } catch(e){} };
        });
        box.querySelectorAll('.gse-dlc[data-appid]').forEach(el => {
          el.onclick = () => { try { openGame(String(el.dataset.appid), el.dataset.name || '', '', false, uid, 'game'); } catch(e){} };
        });
        const badgeEl = box.querySelector('#gdBadge');
        if (badgeEl) badgeEl.onclick = () => {
          const cards = arr(bd && bd.card_list);
          const oldM = document.getElementById('gdbMask'); if (oldM) oldM.remove();
          const m = document.createElement('div');
          m.id = 'gdbMask'; m.className = 'gdb-mask';
          m.innerHTML = '<div class="gdb-card">' +
            '<div class="gdb-h"><div><div class="t">游戏徽章</div><div class="s">' +
              esc(String((bd && bd.name) || '未获得徽章')) +
              (Number(bd && bd.level) > 0 ? ' · 等级 ' + esc(String(bd.level)) : '') + '</div></div>' +
              '<button type="button" class="gdb-x" id="gdbClose" title="关闭"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></button></div>' +
            (cards.length ? '<div class="gdb-grid">' + cards.map((c, ci) =>
              '<button type="button" class="gdb-item' + (c.got ? ' got' : '') + '" data-i="' + ci + '">' +
                (c.img ? '<img src="' + imgU(c.img) + '" alt="" onerror="imgFallback(this)">' : '<span class="ph"></span>') +
                '<span class="n">' + esc(String(c.name || '')) + '</span>' +
                '<span class="g">' + (c.got ? '已收集' : '未收集') + '</span>' +
              '</button>').join('') + '</div>' : '<div class="gdb-empty">没有卡牌数据</div>') +
            '<div class="gdb-foot">卡牌 ' + (bd.cards || 0) + ' / ' + (bd.card_total || bd.card_types || bd.cards || 0) + ' 张' +
              (bd.card_types ? ' · ' + bd.card_types + ' 种' : '') + '</div>' +
          '</div>';
          document.body.appendChild(m);
          const closeM = () => {
            if (m.classList.contains('closing')) return;
            m.classList.add('closing');
            setTimeout(() => { try { m.remove(); } catch(e){} }, 200);
          };
          m.onclick = (ev) => { if (ev.target === m) closeM(); };
          const cx = m.querySelector('#gdbClose'); if (cx) cx.onclick = closeM;
        };
        const achRetry = box.querySelector('#gdAchRetry');
        if (achRetry) achRetry.onclick = () => {
          openGame(String(g.steam_appid || g.appid || appid), g.name || name || '', '', true, uid, 'stats');
        };
        /* V180 · 切换筛选时给新出现的图标加一个逐项入场动画 */
        function acxAnimateIn(){
          let di = 0;
          box.querySelectorAll('.acx-item').forEach(el => {
            const ic = el.querySelector('.acx-ic');
            if (!ic) return;
            if (el.style.display === 'none'){ ic.style.animation = ''; ic.style.animationDelay = ''; return; }
            ic.style.animation = 'none';
            void ic.offsetWidth;
            ic.style.animation = 'acxIn .26s cubic-bezier(.2,.8,.3,1) both';
            ic.style.animationDelay = Math.min(di * 12, 240) + 'ms';
            di++;
          });
        }
      }catch(e){}
    })();



  }catch(e){
    inner.innerHTML = '<div class="panel-bar"><button class="btn-back icon-only" onclick="closeGame()" title="关闭">' +
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></button></div>' +
      '<div class="notice">加载失败：' + esc(String((e && e.message) || e)) + '</div>';
  }
}
function closeGame(){
  if (window.__pageBack && window.__pageBack()) return;
  const panel = document.querySelector('#gamePanel');
  const bd = document.querySelector('#gameBackdrop');
  const st = window.__gameStack || [];
  /* 有上一级游戏（比如从 DLC 点进来的）就先退回那一张卡片，
     而不是把整个游戏面板关掉 */
  if (st.length > 1){
    st.pop();
    const prev = st[st.length - 1];
    /* V189 · 退回上一级时回到当时的页签（从统计页点 DLC 进来 → 返回统计页而不是游戏页） */
    openGame(prev.appid, prev.name, prev.online, true, prev.uid, prev.tab || 'game');
    return;
  }
  /* 关面板前必须把视频停掉 —— 否则面板隐藏了声音还在放 */
  try { if (typeof window.__gdStopMedia === 'function') window.__gdStopMedia(); } catch (e) {}
  window.__gameStack = [];
  if (window.__pageTop && window.__pageTop.kind === 'game') window.__pageTop = null;
  if (panel) panel.classList.remove('show');
  if (bd) bd.classList.remove('show');
  /* V194 · 恢复被压下去的资料页层级 */
  const _upR = document.querySelector('#userPanel'), _ubdR = document.querySelector('#userBackdrop');
  if (_upR && _upR.dataset.gzPrev){
    _upR.style.setProperty('z-index', _upR.dataset.gzPrev, 'important');
    delete _upR.dataset.gzPrev;
    if (_ubdR && _ubdR.dataset.gzPrev){ _ubdR.style.setProperty('z-index', _ubdR.dataset.gzPrev, 'important'); delete _ubdR.dataset.gzPrev; }
  }
}
window.openGame = openGame;
window.closeGame = closeGame;
if (document.querySelector('#gameBackdrop')) document.querySelector('#gameBackdrop').onclick = closeGame;

window.closeAct = closeAct;
/* 主题快捷切换（顶栏按钮已移除，保留守卫避免空引用崩溃） */
if ($('#themeBtn')) $('#themeBtn').onclick = () => {
  cfg.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  saveCfg(); applyCfg();
};

/* 图片查看器 */
$('#viewerClose').onclick=closeViewer;
$('#viewerPrev').onclick=()=>stepViewer(-1);
$('#viewerNext').onclick=()=>stepViewer(1);
$('#viewer').onclick=e=>{ if(e.target.id==='viewer') closeViewer(); };
/* 滚轮缩放图片查看器 */
$('#viewer').addEventListener('wheel', e => {
  if (!$('#viewer').classList.contains('show')) return;
  e.preventDefault();
  const step = e.deltaY < 0 ? 1.12 : 0.89;
  vScale = Math.min(8, Math.max(0.3, vScale * step));
  applyVScale();
}, { passive: false });
/* 双击复位 */
$('#viewerImg').addEventListener('dblclick', e => { e.stopPropagation(); vScale = 1; applyVScale(); });

/* ── 启动 ─────────────────────────────────────────── */
/* 拖动期间关掉毛玻璃：backdrop-filter 每帧重算，是拖动卡顿的主因 */
(function(){
  const tb = document.querySelector('#topbar');
  if (!tb) return;
  tb.addEventListener('mousedown', e => {
    if (e.target.closest('button, input, .searchbar, .account')) return;
    document.body.classList.add('dragging');
  });
  window.addEventListener('mouseup', () => document.body.classList.remove('dragging'));
  window.addEventListener('blur', () => document.body.classList.remove('dragging'));
})();
bindWindow();
syncTopbar();
window.addEventListener('pywebviewready', bindWindow);

/* 启动后把默认焦点清掉。
   WebView2 打开页面时会把焦点给第一个可聚焦元素（导航里的「关注」），
   浏览器随即给它画一圈焦点框，看起来就像「关注被选中了」。
   键盘用户按 Tab 时仍会正常出现焦点框（下面 CSS 保留 :focus-visible）。 */
(function clearStartupFocus(){
  const isTyping = el => el && el.matches && el.matches('input, textarea, [contenteditable]');
  const clear = () => {
    const ae = document.activeElement;
    if (ae && ae !== document.body && !isTyping(ae)) {
      try { ae.blur(); } catch(e){}
    }
  };
  window.addEventListener('load', () => { setTimeout(clear, 60); setTimeout(clear, 400); });
})();
setTimeout(bindWindow, 800);

(async()=>{
  applyCfg();
  __diagLog('boot: applyCfg done inner=' + window.innerWidth + 'x' + window.innerHeight + ' dpr=' + (window.devicePixelRatio||1) + ' vis=' + (document.visibilityState||''));
  /* 这两张表要在首次渲染之前就位，否则第一屏的分区图标是空的 */
  await Promise.all([loadEmojiMap(), loadTopicIcons()]);
  __diagLog('boot: emoji+topics ready topics=' + allTopics.length);
  await refreshMe();
  __diagLog('boot: refreshMe done');
  renderChorus().then(() => {
    // 首次使用：默认带 4 个热门分区，避免只有「推荐」
    if (!Object.keys(freq).length && allTopics.length){
      allTopics.slice(0, 4).forEach(t => { if (!freq[t.id]) { freq[t.id] = 1; topicOrder.push(String(t.id)); } });
      saveFreq(); renderChorus();
    }
    __diagLog('boot: renderChorus done chips=' + document.querySelectorAll('#chorus .chorus-item').length);
  });
  loadMore();
  bindViewer(document);
  /* 窗口宽度变化后重新算能放几个分区（防抖，别每帧重排） */
  let chorusRzTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(chorusRzTimer);
    chorusRzTimer = setTimeout(() => {
      const cw = $('#chorusWrap');
      if (cw && !cw.hidden) renderChorus();
    }, 220);
  });
  const m=location.hash.match(/#\/post\/(\d+)/);
  if(m) setTimeout(()=>openPost(m[1]),400);
})();

window.closePost=closePost; window.closeUser=closeUser; window.loadSearch=loadSearch;


/* ── iOS 风格滑动指示块 ────────────────────────────
   给容器塞一个绝对定位的 .ios-thumb，跟随 .on 按钮移动，
   CSS 里用弹簧曲线缓动；容器有任何 class 变化都会重算位置。 */
function iosBind(host, opts){
  if (!host) return null;
  opts = opts || {};
  host.classList.add('ios-host');
  let thumb = host.querySelector(':scope > .ios-thumb');
  if (!thumb){
    thumb = document.createElement('i');
    thumb.className = 'ios-thumb';
    host.insertBefore(thumb, host.firstChild);
  }
  const place = (animate) => {
    const active = host.querySelector(opts.active || '.on');
    if (!active || !active.getBoundingClientRect().width){
      thumb.style.opacity = '0';
      return;
    }
    const hr = host.getBoundingClientRect();
    const ar = active.getBoundingClientRect();
    if (!animate) thumb.style.transition = 'none';
    thumb.style.opacity = '1';
    thumb.style.width = Math.round(ar.width) + 'px';
    thumb.style.height = Math.round(ar.height) + 'px';
    thumb.style.transform = 'translate(' + Math.round(ar.left - hr.left - host.clientLeft) + 'px,' +
                            Math.round(ar.top - hr.top - host.clientTop) + 'px)';
    thumb.style.borderRadius = getComputedStyle(active).borderRadius || '12px';
    if (!animate){
      void thumb.offsetWidth;
      thumb.style.transition = '';
    }
  };
  if (!host.__iosObs){
    host.__iosObs = new MutationObserver(() => place(true));
    host.__iosObs.observe(host, { subtree: true, attributes: true, attributeFilter: ['class'] });
    /* resize 监听全局只挂一次，避免每次重绘都往 window 上叠一个闭包 */
    if (!window.__iosResizeBound){
      window.__iosResizeBound = true;
      window.addEventListener('resize', () => {
        document.querySelectorAll('.ios-host').forEach(h => { try { h.__iosPlace && h.__iosPlace(false); } catch(e){} });
      });
    }
  }
  host.__iosPlace = place;
  place(false);
  setTimeout(() => place(false), 120);
  return host;
}

/* ── 顶栏主题切换（太阳/月亮）────────────────────── */
(function(){
  const btn = document.getElementById('themeToggle');
  const icon = document.getElementById('themeIcon');
  if (!btn || !icon) return;
  const SUN = '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.2v2.4M12 19.4v2.4' +
    'M4.2 4.2l1.7 1.7M18.1 18.1l1.7 1.7M2.2 12h2.4M19.4 12h2.4' +
    'M4.2 19.8l1.7-1.7M18.1 5.9l1.7-1.7"/>';
  const MOON = '<path d="M20.5 13.2A8.6 8.6 0 1 1 10.8 3.5a6.8 6.8 0 0 0 9.7 9.7z"/>';
  const DROP = '<path d="M12 3.1c3.5 4.3 5.8 7.3 5.8 9.9a5.8 5.8 0 1 1-11.6 0C6.2 10.4 8.5 7.4 12 3.1z"/>'
             + '<path d="M9.4 13.4a2.7 2.7 0 0 0 2.4 2.8" opacity=".55"/>';
  const NAME = { dark:'深色', light:'浅色' };
  const NEXT = { dark:'light', light:'dark' };   /* V294 · 去掉液态玻璃，只剩 深/浅 两态 */
  const cur = () => document.documentElement.getAttribute('data-theme') || 'dark';
  const paint = () => {
    const m = cur();
    icon.innerHTML = m === 'light' ? SUN : MOON;  /* V159 · 图标对应当前主题（深色=月亮，浅色=太阳）；V294 去掉液态玻璃 */
    btn.title = '当前：' + (NAME[m] || m) + ' — 点击切换到' + (NAME[NEXT[m]] || '');
    btn.dataset.mode = m;
  };
  btn.onclick = (e) => {
    e.stopPropagation();
    cfg.theme = NEXT[cur()] || 'dark';
    saveCfg();
    applyCfg();
    paint();
  };
  paint();
  window.__paintThemeToggle = paint;
})();

/* 顶栏导航：iOS 滑动块 */
try{
  const navEl = document.getElementById('nav');
  if (navEl) iosBind(navEl);
  const segEl = document.getElementById('segTheme');
  if (segEl) iosBind(segEl);
}catch(e){}

/* 启动后拉一次未读数 */
try { setTimeout(() => { if (typeof refreshUnreadBadge === 'function') refreshUnreadBadge(); }, 3000); } catch(e){}

/* ══ 人机验证页 + 登录墙（统一组件） ═════════════════════════ */
function verifyHTML(cooldown){
  const cd = Math.max(0, parseInt(cooldown || 180, 10) || 180);
  return '<div class="verify-view"><div class="verify-card">' +
    '<button class="verify-x" data-v="close" title="关闭" aria-label="关闭"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg></button>' +
    '<div class="verify-orb"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4.5 6v6c0 4.4 3.1 8.3 7.5 9 4.4-.7 7.5-4.6 7.5-9V6L12 3z"/><path d="M9 12.2l2.1 2.1 4-4.2"/></svg></div>' +
    '<h3 class="verify-title">需要完成一次人机验证</h3>' +
    '<p class="verify-desc">小黑盒检测到你短时间内的请求较多，完成一次验证就能继续浏览。</p>' +
    '<ol class="verify-steps">' +
      '<li><i>1</i><span>点「打开小黑盒验证」，在浏览器里打开任意帖子页</span></li>' +
      '<li><i>2</i><span>按页面提示完成滑块或点选验证</span></li>' +
      '<li><i>3</i><span>回到这里点「我已验证，重试」</span></li>' +
    '</ol>' +
    '<div class="verify-cd" data-cd="' + cd + '">冷却剩余 <b>' + cd + '</b> 秒，结束后自动重试</div>' +
    '<div class="verify-acts">' +
      '<button class="verify-btn primary" data-v="open">打开小黑盒验证</button>' +
      '<button class="verify-btn" data-v="retry">我已验证，重试</button>' +
    '</div>' +
    '<p class="verify-tip">一直不过的话：退出登录后重新扫码，刷新一下 Cookie</p>' +
  '</div></div>';
}
function bindVerify(root, retry, onClose){
  if (!root) return;
  const bx = root.querySelector('[data-v="close"]');
  if (bx) bx.onclick = () => { try { onClose && onClose(); } catch(e){} };
  const cdEl = root.querySelector('.verify-cd');
  let left = cdEl ? (parseInt(cdEl.dataset.cd, 10) || 0) : 0;
  const tick = setInterval(() => {
    if (!document.body.contains(root)){ clearInterval(tick); return; }
    left = Math.max(0, left - 1);
    const b = cdEl && cdEl.querySelector('b'); if (b) b.textContent = left;
    if (left <= 0){ clearInterval(tick); try { retry && retry(); } catch(e){} }
  }, 1000);
  const bo = root.querySelector('[data-v="open"]');
  if (bo) bo.onclick = () => {
    const u = 'https://www.xiaoheihe.cn/';
    if (window.__openExternal) window.__openExternal(u);
    else window.open(u, '_blank');
  };
  const br = root.querySelector('[data-v="retry"]');
  if (br) br.onclick = () => { clearInterval(tick); try { retry && retry(); } catch(e){} };
}
function loginWallHTML(kind){
  const t = { msg: '消息', fav: '收藏', feed: '动态' }[kind] || '这个功能';
  return '<div class="login-wall">' +
    '<div class="login-wall-ico"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10" width="14" height="10" rx="3"/><path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10"/><circle cx="12" cy="15" r="1.3"/></svg></div>' +
    '<b class="login-wall-t">登录后查看' + t + '</b>' +
    '<p class="login-wall-d">这部分内容在你自己的账号里，需要登录小黑盒才能读取。</p>' +
    '<button class="verify-btn primary" data-lw="login">扫码登录</button>' +
    '<p class="verify-tip">游客可以正常看推荐、搜索、榜单、日报和帖子详情</p>' +
  '</div>';
}
function bindLoginWall(root){
  const b = root && root.querySelector('[data-lw="login"]');
  if (b) b.onclick = () => {
    try { closeAct(); } catch(e){}
    try { openLogin(); } catch(e){ setTimeout(() => { try { openLogin(); } catch(_){} }, 60); }
  };
}

/* ═══════════════════════════════════════════════════════════════
   V2 · iOS Liquid Glass 壳层逻辑（侧栏 / 分段 / 右栏 / 滚动收起）
   ═══════════════════════════════════════════════════════════════ */
(function(){
  if (!document.documentElement.classList.contains('v2')) return;
  const q = s => document.querySelector(s);
  const page = q('#v2Page'), seg = q('#nav');
  const sc = q('#scroller');

  /* 顶部：分段控件 */
  if (seg){
    seg.querySelectorAll('button[data-tab]').forEach(b => {
      b.onclick = () => { try { switchTab(b.dataset.tab); } catch(e){} };
    });
  }
  /* 收藏/历史/消息/好友 → 独立页面（把弹层展开为整页） */
  if (seg){
    seg.querySelectorAll('.tb-act').forEach(b => {
      b.addEventListener('click', () => {
        document.querySelectorAll('#nav button').forEach(x => x.classList.remove('on'));
        b.classList.add('on');
        document.documentElement.classList.add('actpage');
      });
    });
  }
  const __origCloseAct = window.closeAct;
  if (typeof __origCloseAct === 'function'){
    window.closeAct = function(){
      document.documentElement.classList.remove('actpage');
      document.querySelectorAll('#nav .tb-act').forEach(x => x.classList.remove('on'));
      return __origCloseAct.apply(this, arguments);
    };
  }
  /* 刷新按钮 */
  const rf = q('#v2Refresh');
  if (rf) rf.onclick = () => {
    rf.classList.remove('v2-spin'); void rf.offsetWidth; rf.classList.add('v2-spin');
    setTimeout(() => rf.classList.remove('v2-spin'), 900);
    try { refreshFeed(); } catch(e){}
  };

  /* 同步高亮 + 右栏显隐 */
  function syncV2(tab){
    document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    if (page) page.classList.add('no-rail');
    if (tab === 'games'){ const t = document.querySelector('#feedTitle'); if (t) t.textContent = '游戏库'; const s2 = document.querySelector('#feedSub'); if (s2) s2.textContent = ''; }
    document.documentElement.setAttribute('data-tab', tab || '');
  }
  /* 包一层 switchTab */
  const origSwitch = window.switchTab;
  if (typeof origSwitch === 'function'){
    window.switchTab = function(tab){
      try { if (document.documentElement.classList.contains('actpage') && typeof closeAct === 'function') closeAct(); } catch(e){}
      const r = origSwitch.apply(this, arguments);
      try { syncV2(tab); } catch(e){}
      return r;
    };
  }

  /* 滚动收起大标题（HIG：Large title → compact） */
  if (sc){
    let raf = 0, lastTop = sc.scrollTop, hoverReveal = false;
    sc.addEventListener('scroll', () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const st = sc.scrollTop;
        const h = document.documentElement;
        h.classList.toggle('v2-scrolled', st > 46);
        if (st > lastTop + 1 && st > 12){
          h.classList.add('v2-top-hide');       /* 只要往下滑就收导航栏（不等阈值） */
          hoverReveal = false;
        } else if (st < lastTop - 1 || st < 12){
          h.classList.remove('v2-top-hide');    /* 往上滑 / 回到顶部 → 出现 */
          hoverReveal = false;
        }
        lastTop = st;
      });
    }, { passive: true });
    /* 鼠标到窗口顶部 → 导航栏浮现；鼠标移开顶部 → 自动收回 */
    document.addEventListener('mousemove', (e) => {
      const h = document.documentElement;
      if (e.clientY <= 60){
        if (h.classList.contains('v2-top-hide')){ h.classList.remove('v2-top-hide'); hoverReveal = true; }
      } else if (hoverReveal && e.clientY > 84){
        hoverReveal = false;
        if (sc.scrollTop > 12) h.classList.add('v2-top-hide');
      }
    }, { passive: true });
    /* 鼠标整个离开窗口/顶栏区域也收回 */
    ['topbar'].forEach(function(id){
      const el = document.getElementById(id);
      if (el) el.addEventListener('mouseleave', function(){
        if (hoverReveal && sc.scrollTop > 12){
          hoverReveal = false;
          document.documentElement.classList.add('v2-top-hide');
        }
      });
    });
  }

  /* ── 右栏 ─────────────────────────────────────────── */
  let railStarted = false;
  function skel(n){ return new Array(n||3).fill('<div class="v2-skel"></div>').join(''); }
  function railCard(id, title, body, more){
    return '<section class="v2-card" id="' + id + '"><div class="v2-w-h"><i></i>' + title +
      (more ? '<span class="v2-more" data-v2more="' + more + '">' + (more === 'daily' ? '全部 ›' : '') + '</span>' : '') +
      '</div><div class="v2-w-b">' + body + '</div></section>';
  }
  async function ensureRail(){
    if (!rail || railStarted) return;
    railStarted = true;
    rail.innerHTML =
      railCard('v2WDaily', '今日信息差日报', skel(3), 'daily') +
      railCard('v2WHot', '黑盒热榜', skel(4)) +
      railCard('v2WGame', '我的游戏', skel(1), 'games') +
      railCard('v2WTopic', '热门分区', '<div class="v2-topics">' + new Array(6).fill('<span class="v2-skel" style="width:64px;height:26px;border-radius:13px;display:inline-block"></span>').join('') + '</div>');
    rail.querySelectorAll('[data-v2more]').forEach(el => el.onclick = () => {
      const k = el.dataset.v2more;
      try { closeAct && closeAct(); } catch(e){}
      switchTab(k);
    });
    // 日报
    loadRail('v2WDaily', '/api/daily', d => {
      const items = [];
      arr(d.sections).forEach(s => arr(s.items).forEach(it => items.push(it)));
      if (!items.length) return '<div class="v2-di-s" style="padding:10px 0">今天还没筛出可执行的信息</div>';
      const KG = { '免费领取': ['免费', 'g'], '兑换码': ['兑换码', 'o'], '限时开抢': ['开抢', 'r'], '好价史低': ['史低', 'g'], '优惠券': ['券', 'o'], '积分兑换': ['积分', 'g'], '行情信号': ['行情', 'o'], '生活服务': ['生活', 'g'], '生意经': ['生意', 'o'], '情报': ['情报', 'g'] };
      return items.slice(0, 4).map(it => {
        const k = KG[it.kind] || [String(it.kind || '情报').slice(0, 2), 'o'];
        const h = it.h != null ? (it.h < 1 ? Math.round(it.h * 60) + ' 分钟前' : it.h.toFixed(1) + ' 小时前') : '';
        return '<div class="v2-di" data-post="' + esc(String(it.id)) + '"><span class="v2-k ' + k[1] + '">' + esc(k[0]) + '</span><div><div class="v2-di-t">' + esc(it.title || '') + '</div><div class="v2-di-s">' + esc(h) + '</div></div></div>';
      }).join('');
    }, () => '<div class="v2-di-s" style="padding:10px 0">日报加载失败</div>', 'daily');
    // 热榜
    loadRail('v2WHot', '/api/hot', d => {
      const items = arr(d.items).slice(0, 4);
      if (!items.length) return '<div class="v2-di-s" style="padding:10px 0">暂无热榜</div>';
      return items.map((it, i) =>
        '<div class="v2-rk" data-post="' + esc(String(it.id || '')) + '"><b class="' + (i > 1 ? 'n' : '') + '">' + (i + 1) + '</b><span>' + esc(it.title || '') + '</span></div>').join('');
    });
    // 我的游戏
    loadRail('v2WGame', '/api/mygames', d => {
      const gs = arr(d.games).slice(0, 1);
      if (!gs.length) return '<div class="v2-di-s" style="padding:10px 0">' + (me && me.logged ? '还没有游戏记录' : '登录后显示游戏库') + '</div>';
      return gs.map(g => '<div class="v2-game" data-appid="' + esc(String(g.id)) + '" data-name="' + esc(g.name || '') + '">' +
        (g.pic ? '<img src="' + imgU(g.pic) + '" alt="" loading="lazy" onerror="imgFallback(this)">' : '<span class="ph"></span>') +
        '<div style="min-width:0"><b>' + esc(g.name || '') + '</b><span>我的游戏库</span></div></div>').join('');
    });
    // 热门分区
    loadRail('v2WTopic', '/api/subtopics', d => {
      const ts = arr(d.topics).slice(0, 6);
      if (!ts.length) return '<div class="v2-di-s" style="padding:10px 0">暂无分区</div>';
      return '<div class="v2-topics">' + ts.map(t => '<span class="v2-topic" data-tid="' + esc(String(t.id)) + '" data-tname="' + esc(t.name || '') + '">' + esc(t.name || '') + '</span>').join('') + '</div>';
    });
  }
  function loadRail(id, url, build, fallback, moreTo){
    const host = () => document.querySelector('#' + id + ' .v2-w-b');
    get(url, 40000).then(d => {
      const h = host(); if (!h) return;
      h.innerHTML = build(d || {});
      h.querySelectorAll('[data-post]').forEach(el => el.onclick = () => {
        const pid = el.dataset.post; if (pid) { try { openPost(pid); } catch(e){} }
      });
      h.querySelectorAll('[data-appid]').forEach(el => el.onclick = () => {
        try { openGame(el.dataset.appid, el.dataset.name); } catch(e){}
      });
      h.querySelectorAll('[data-tid]').forEach(el => el.onclick = () => {
        try { switchTab('feeds'); openCommunity(el.dataset.tid, el.dataset.tname); } catch(e){}
      });
    }).catch(() => {
      const h = host(); if (!h) return;
      h.innerHTML = fallback ? fallback() : '<div class="v2-di-s" style="padding:10px 0">加载失败</div>';
    });
  }

  /* 账号卡文字（#acct 只有头像，文字由这里维护） */
  {
    setInterval(() => {
      const n = q('#v2MeName'), s = q('#v2MeSub');
      if (!n || !s) return;
      try {
        if (typeof me !== 'undefined' && me && me.logged){
          n.textContent = me.name || ('用户 ' + (me.uid || ''));
          s.textContent = '已登录 · Lv 信息见菜单';
        } else {
          n.textContent = '未登录';
          s.textContent = '点击扫码登录';
        }
      } catch(e){}
    }, 800);
  }

  /* 启动 */
  try { syncV2((typeof state !== 'undefined' && state && state.tab) || 'feeds'); } catch(e){}
})();

/* ═══════════════════════════════════════════════════════════════
   V3 · 游戏库页重做（原 /api/game 推荐位页面太旧）→ 我的游戏网格
   ═══════════════════════════════════════════════════════════════ */
window.renderGames = async function(box){
  const stage = box || document.querySelector('#stage');
  if (!stage) return;
  stage.innerHTML = '<div class="spinner"></div>';
  const fmtH = sec => {
    const h = (Number(sec) || 0) / 3600;
    if (h <= 0) return '';
    return h >= 100 ? Math.round(h) + 'h' : h.toFixed(1).replace(/\.0$/, '') + 'h';
  };
  const fmtDate = ts => {
    const n = Number(ts) || 0; if (!n) return '';
    const d = new Date(n * 1000);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  try {
    let gs = [];
    try {
      const d = await get('/api/usergames', 20000);
      gs = (d && d.games) || [];
    } catch(e){ gs = []; }
    if (!gs.length){
      try {
        const d2 = await get('/api/mygames', 20000);
        gs = ((d2 && d2.games) || []).map(g => ({ appid: g.id, name: g.name, image: g.pic }));
      } catch(e2){ gs = []; }
    }
    if (!gs.length){
      stage.innerHTML = '<div class="v2-empty">' + ((typeof me !== 'undefined' && me && me.logged) ? '你的游戏库还是空的' : '登录后查看你的游戏库') + '</div>';
      return;
    }
    gs = gs.slice().sort((a, b) => (Number(b.playtime_forever_seconds) || 0) - (Number(a.playtime_forever_seconds) || 0));
    const totalSec = gs.reduce((n, g) => n + (Number(g.playtime_forever_seconds) || 0), 0);
    const sub = document.querySelector('#feedSub');
    if (sub) sub.textContent = gs.length + ' 款游戏 · 总时长 ' + (fmtH(totalSec) || '—');
    stage.innerHTML = '<div class="v2-games">' + gs.map(g => {
      const cover = g.image || g.vertical_head_image || g.pic || '';
      const total = fmtH(g.playtime_forever_seconds);
      const recent = fmtH(g.playtime_2weeks_seconds);
      const last = fmtDate(g.last_playtime);
      const meta = [];
      if (total) meta.push('总时长 ' + total);
      if (recent) meta.push('近两周 ' + recent);
      if (!meta.length && last) meta.push('最近 ' + last);
      return '<div class="v2-gcard" data-appid="' + esc(String(g.appid || g.id || '')) + '" data-name="' + esc(g.name || '') + '">' +
        '<div class="v2-gcov">' +
          (cover ? '<img src="' + imgU(cover) + '" loading="lazy" alt="" onerror="imgFallback(this)">' : '<span class="v2-gph"></span>') +
        '</div>' +
        '<b>' + esc(g.name || '') + '</b>' +
        '<span class="v2-gmeta">' + esc(meta.join(' · ') || '暂无时长数据') + '</span>' +
        (last ? '<span class="v2-glast">最近游玩 ' + esc(last) + '</span>' : '') +
      '</div>';
    }).join('') + '</div>';
    stage.querySelectorAll('.v2-gcard').forEach(el => {
      el.onclick = () => { try { openGame(el.dataset.appid, el.dataset.name); } catch(e){} };
    });
  } catch (e){
    stage.innerHTML = '<div class="v2-empty">加载失败：' + esc(e.message) + '</div>';
  }
};

/* V4：顶栏「回到顶部」按钮（取代底部悬浮按钮） */
(function(){
  const btn = document.querySelector('#v2Top');
  const sc = document.querySelector('#scroller');
  if (!btn || !sc) return;
  btn.onclick = () => {
    btn.classList.remove('v2-pop'); void btn.offsetWidth; btn.classList.add('v2-pop');
    setTimeout(() => btn.classList.remove('v2-pop'), 520);
    sc.scrollTo({ top: 0, behavior: 'smooth' });
  };
  let raf = 0;
  sc.addEventListener('scroll', () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      btn.classList.toggle('show', sc.scrollTop > 260);
    });
  }, { passive: true });
})();

/* ═══════════════════════════════════════════════════════════════
   V8 · 主题自适应图标（顶栏 logo + 窗口图标） / 内容页 logo 同步
   ═══════════════════════════════════════════════════════════════ */
(function(){
  if (!document.documentElement.classList.contains('v2')) return;
  const LOGO = {
    light: '/static/icon/logo34-light.png?v=4',
    dark:  '/static/icon/logo34-dark.png?v=4',
    glass: '/static/icon/logo34-glass.png?v=4'
  };
  const TILE = {
    light: '/static/icon/app-icon-light.png?v=3',
    dark:  '/static/icon/app-icon-dark.png?v=3',
    glass: '/static/icon/app-icon-glass.png?v=3'
  };
  const curKey = () => {
    const t = document.documentElement.getAttribute('data-theme') || 'dark';
    return LOGO[t] ? t : 'dark';
  };
  function applyIcon(){
    const key = curKey();
    const img = document.getElementById('v2TopLogo');
    if (img && !img.src.endsWith(LOGO[key])) img.src = LOGO[key];
    const hl = document.querySelector('.s-hero-logo');
    if (hl && !hl.src.endsWith(TILE[key])) hl.src = TILE[key];
    try {
      const inv = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
      if (inv) inv('set_theme_icon', { theme: key }).catch(function(){});
    } catch(e){}
  }
  new MutationObserver(applyIcon).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const stage = document.getElementById('stage');
  if (stage) new MutationObserver(applyIcon).observe(stage, { childList: true });
  applyIcon();
})();

/* V12：顶栏浮动后，在顶栏区域滚轮也转发给内容滚动区（不阻挡滚动） */
(function(){
  if (!document.documentElement.classList.contains('v2')) return;
  const tb = document.querySelector('#topbar');
  const sc = document.querySelector('#scroller');
  if (!tb || !sc) return;
  tb.addEventListener('wheel', function(e){
    if (!e.deltaY) return;
    sc.scrollTop += e.deltaY;
    e.preventDefault();
  }, { passive: false });
})();

/* 窗口宽度变化后重新按高度配对（防抖） */
(function(){
  let t = 0;
  window.addEventListener('resize', function(){
    clearTimeout(t);
    t = setTimeout(function(){
      try { if (typeof layoutMasonry === 'function') layoutMasonry(document); } catch(e){}
      try { if (typeof trimChorus === 'function') trimChorus(); } catch(e){}
    }, 180);
  });
})();

/* ═══════════════════════════════════════════════════════════════
   V33 · iOS 26 Liquid Glass：为 #nav 生成圆角矩形法线位移图 + SVG 折射滤镜；
         任何直接往 .post-list 塞卡片的页面（关注/搜索/我的发布…）自动补瀑布流
   ═══════════════════════════════════════════════════════════════ */
(function(){
  if (!document.documentElement.classList.contains('v2')) return;
  const nav = document.getElementById('nav');
  if (!nav) return;
  const NS = 'http://www.w3.org/2000/svg';
  const FID = 'lgNavRefract';
  try {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;';
    const defs = document.createElementNS(NS, 'defs');
    const filter = document.createElementNS(NS, 'filter');
    filter.setAttribute('id', FID);
    filter.setAttribute('filterUnits', 'userSpaceOnUse');
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    const feImg = document.createElementNS(NS, 'feImage');
    feImg.setAttribute('preserveAspectRatio', 'none');
    feImg.setAttribute('result', 'map');
    const feDisp = document.createElementNS(NS, 'feDisplacementMap');
    feDisp.setAttribute('in', 'SourceGraphic');
    feDisp.setAttribute('in2', 'map');
    feDisp.setAttribute('xChannelSelector', 'R');
    feDisp.setAttribute('yChannelSelector', 'G');
    filter.appendChild(feImg); filter.appendChild(feDisp);
    defs.appendChild(filter); svg.appendChild(defs);
    document.body.appendChild(svg);

    const SCALE = 14;
    function buildMap(w, h, radius){
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      const img = ctx.createImageData(w, h);
      const d = img.data;
      const band = Math.min(24, h * 0.55);
      const cx = w / 2, cy = h / 2;
      const ix0 = w / 2 - radius, iy0 = h / 2 - radius;
      for (let y = 0; y < h; y++){
        for (let x = 0; x < w; x++){
          const px = x + .5 - cx, py = y + .5 - cy;
          const qx = Math.abs(px) - ix0, qy = Math.abs(py) - iy0;
          const ax = Math.max(qx, 0), ay = Math.max(qy, 0);
          const sd = Math.min(Math.max(qx, qy), 0) + Math.hypot(ax, ay) - radius;
          let nx = 0, ny = 0;
          if (ax > 0 || ay > 0){
            const l = Math.hypot(ax, ay) || 1;
            nx = (ax / l) * (px < 0 ? -1 : 1);
            ny = (ay / l) * (py < 0 ? -1 : 1);
          } else if (qx > qy){ nx = px < 0 ? -1 : 1; }
          else { ny = py < 0 ? -1 : 1; }
          let t = 1 - (-sd) / band;
          if (t < 0) t = 0; else if (t > 1) t = 1;
          const k = t * t * (3 - 2 * t);
          const dx = -nx * k, dy = -ny * k;     /* 向内折射（透镜） */
          const i = (y * w + x) * 4;
          d[i]     = Math.round(127.5 + dx * 127.5);
          d[i + 1] = Math.round(127.5 + dy * 127.5);
          d[i + 2] = 128;
          d[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      return c.toDataURL('image/png');
    }
    let lastKey = '';
    function refresh(){
      const r = nav.getBoundingClientRect();
      const w = Math.max(60, Math.round(r.width));
      const h = Math.max(24, Math.round(r.height));
      const key = w + 'x' + h;
      if (key === lastKey) return;
      lastKey = key;
      filter.setAttribute('x', '0'); filter.setAttribute('y', '0');
      filter.setAttribute('width', String(w)); filter.setAttribute('height', String(h));
      feImg.setAttribute('width', String(w)); feImg.setAttribute('height', String(h));
      feImg.setAttributeNS('http://www.w3.org/1999/xlink', 'href', buildMap(w, h, h / 2));
      feDisp.setAttribute('scale', String(SCALE));
      document.documentElement.classList.add('v2-lg-refract');
    }
    /* 别在启动关键路径上同步算位移图（像素循环 + PNG 编码要 15~22ms）：等首帧画完再建 */
    let __refT = 0;
    setTimeout(refresh, 180);
    try { new ResizeObserver(function(){ clearTimeout(__refT); __refT = setTimeout(refresh, 160); }).observe(nav); } catch(e){}
  } catch(e){}
})();

/* 自动瀑布流：关注页 / 搜索结果 / 我的发布 等直接塞 <div class="post-list">…卡…</div> 的地方，
   检测到有「直接子卡片、还没分列」就调用 layoutMasonry 分到两列（避免被 flex 行挤成一条）。 */
(function(){
  function needsLayout(){
    const lists = document.querySelectorAll('.post-list');
    for (const l of lists){
      if (l.querySelector(':scope > .m-col')) continue;
      if (l.querySelector(':scope > .post-card')) return true;
    }
    return false;
  }
  let t = 0;
  function run(){
    if (typeof layoutMasonry !== 'function') return;
    if (!needsLayout()) return;
    try { layoutMasonry(document); } catch(e){}
  }
  try {
    const obs = new MutationObserver(function(){
      clearTimeout(t);
      t = setTimeout(run, 70);
    });
    const stage = document.getElementById('stage');
    if (stage) obs.observe(stage, { childList: true, subtree: true });
  } catch(e){}
})();


/* ═══════════════════════════════════════════════════════════════
   V57 · 瀑布流图片加载后重平衡
        单图卡片 .pc-media.one img 是 width/height:auto（高度要等图片加载才知道），
        insertMasonryChunked 插入时立刻量列高 → 图片没加载的卡片量出来很矮 →
        被放进某一列后图片加载完把该列撑得很高 → 另一列下方整段空白（帖子像没加载出来）。
        这里监听列表内图片 load，检测两列高度差超过阈值时重新 layoutMasonry 平衡。
   ═══════════════════════════════════════════════════════════════ */
(function(){
  let t = 0;
  function rebalance(){
    try{
      document.querySelectorAll('.post-list[data-masonry="1"]').forEach(list => {
        const cols = [...list.querySelectorAll(':scope > .m-col')];
        if (cols.length !== 2) return;
        const h0 = cols[0].getBoundingClientRect().height;
        const h1 = cols[1].getBoundingClientRect().height;
        if (Math.abs(h0 - h1) > 80){
          /* 增量平衡：把较高列末尾的卡片搬到较矮列（最多 4 张），不重建整列 DOM；
             仍差太多才退回 layoutMasonry */
          try {
            for (let k = 0; k < 4; k++){
              const a = cols[0].getBoundingClientRect().height;
              const b = cols[1].getBoundingClientRect().height;
              const diff = a - b;
              if (Math.abs(diff) <= 80) break;
              const tall = diff > 0 ? cols[0] : cols[1];
              const short = diff > 0 ? cols[1] : cols[0];
              const last = tall.lastElementChild;
              if (!last || !last.classList.contains('post-card')) break;
              short.appendChild(last);
              const a2 = cols[0].getBoundingClientRect().height;
              const b2 = cols[1].getBoundingClientRect().height;
              if (Math.abs(a2 - b2) >= Math.abs(diff)){ tall.appendChild(last); break; }
            }
            const da = cols[0].getBoundingClientRect().height;
            const db = cols[1].getBoundingClientRect().height;
            if (Math.abs(da - db) > 120){
              try { if (typeof layoutMasonry === 'function') layoutMasonry(document); } catch(e){}
            }
          } catch(e){}
        }
      });
    }catch(e){}
  }
  function schedule(){
    clearTimeout(t);
    t = setTimeout(rebalance, 240);
  }
  document.addEventListener('load', function(e){
    const el = e.target;
    if (el && el.tagName === 'IMG') { try { el.classList.add('img-ok'); } catch(_){} }
    if (el && el.tagName === 'IMG' && el.closest && el.closest('.post-list[data-masonry="1"] .m-col')) schedule();
  }, true);
})();



/* ═══════════════════════════════════════════════════════════════
   V61 · 启动诊断：把启动阶段的分水岭耗时 / 长任务 / 帧间隔 / 窗口尺寸变化
        写进 exe 同目录的 tauri.log（通过 js_log），用于定位冷启动卡顿
   ═══════════════════════════════════════════════════════════════ */
function __diagLog(m){
  try{
    if (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke){
      window.__TAURI__.core.invoke('js_log', { msg: '[diag] ' + Math.round(performance.now()) + 'ms ' + m });
    }
  }catch(e){}
}
(function(){
  if (!window.__TAURI__) return;
  try{
    const po = new PerformanceObserver(list => {
      list.getEntries().forEach(e => {
        if (e.duration >= 50) __diagLog('longtask dur=' + Math.round(e.duration) + ' start=' + Math.round(e.startTime));
      });
    });
    po.observe({ entryTypes: ['longtask'], buffered: true });
  }catch(e){}
  try{
    let last = performance.now(), n = 0;
    function tick(t){
      const dt = t - last; last = t;
      if (dt > 120 && performance.now() < 25000) __diagLog('frame gap ' + Math.round(dt) + 'ms');
      if (++n < 1500) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }catch(e){}
  try{
    let lw = window.innerWidth, lh = window.innerHeight;
    window.addEventListener('resize', function(){
      if (performance.now() < 15000){
        __diagLog('resize ' + lw + 'x' + lh + ' -> ' + window.innerWidth + 'x' + window.innerHeight);
        lw = window.innerWidth; lh = window.innerHeight;
      }
    });
  }catch(e){}
})();


/* ═══════════════════════════════════════════════════════════════
   V71 · 分区标签图标按名补全
        帖子的 topics 里常常只有分区名/id、没有图标（也不是「我订阅的分区」），
        于是只能显示首字占位。这里对出现占位的 .pc-topic，用分区名向服务端
        查一次 /api/topicicon（走 /bbs/app/topic/search），拿到图标后把首字换回 img。
   ═══════════════════════════════════════════════════════════════ */
const __topicIconCache = new Map();      /* name -> {pic, alt} | null */
const __topicIconLoading = new Map();    /* name -> Promise */

function applyTopicIcon(tp, r){
  try{
    if (!tp || !r || !r.pic) return;
    if (tp.querySelector('img')) return;
    const img = document.createElement('img');
    img.src = imgU(r.pic);
    img.loading = 'lazy';
    img.alt = '';
    if (r.alt && r.alt !== r.pic) img.dataset.full = r.alt;
    img.onerror = function(){ try { imgFallback(img); } catch(e){} };
    const ph = tp.querySelector('.pc-topic-ph');
    if (ph) ph.replaceWith(img); else tp.insertBefore(img, tp.firstChild);
  }catch(e){}
}

function fillTopicIcons(root){
  try{
    const scope = root || document;
    const phs = [...scope.querySelectorAll('.pc-topic .pc-topic-ph')];
    if (!phs.length) return;
    const names = [];
    phs.forEach(ph => {
      const tp = ph.closest('.pc-topic');
      if (!tp || tp.dataset.iconTried) return;
      const nm = String(tp.dataset.tname || tp.textContent || '').trim();
      if (!nm) return;
      tp.dataset.iconTried = '1';
      if (__topicIconCache.has(nm)){
        applyTopicIcon(tp, __topicIconCache.get(nm));
        return;
      }
      if (!names.includes(nm)) names.push(nm);
    });
    names.slice(0, 6).forEach(nm => {
      if (__topicIconLoading.has(nm)) return;
      const pr = get('/api/topicicon?name=' + encodeURIComponent(nm), 8000)
        .then(r => { __topicIconCache.set(nm, r && r.pic ? r : null); return r; })
        .catch(() => { __topicIconCache.set(nm, null); })
        .finally(() => { __topicIconLoading.delete(nm); try{ fillTopicIcons(document); }catch(e){} });
      __topicIconLoading.set(nm, pr);
    });
  }catch(e){}
}
window.fillTopicIcons = fillTopicIcons;

(function(){
  try{
    let t = 0;
    const mo = new MutationObserver(function(){
      clearTimeout(t);
      t = setTimeout(function(){ try{ fillTopicIcons(document); }catch(e){} }, 180);
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }catch(e){}
})();


/* ═══════════════════════════════════════════════════════════════
   V77 · 关闭按钮液态玻璃：生成 32×32 圆形法线位移图 + SVG 折射滤镜，
        给 .btn-close 的 backdrop-filter: url(#lgCloseRefract) 用（同顶栏那套）
   ═══════════════════════════════════════════════════════════════ */
(function(){
  try{
    if (!document.documentElement.classList.contains('v2')) return;
    if (document.getElementById('lgCloseRefract')) return;
    const NS = 'http://www.w3.org/2000/svg';
    const FID = 'lgCloseRefract';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;';
    const defs = document.createElementNS(NS, 'defs');
    const filter = document.createElementNS(NS, 'filter');
    filter.setAttribute('id', FID);
    filter.setAttribute('filterUnits', 'userSpaceOnUse');
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    const feImg = document.createElementNS(NS, 'feImage');
    feImg.setAttribute('preserveAspectRatio', 'none');
    feImg.setAttribute('result', 'map');
    const feDisp = document.createElementNS(NS, 'feDisplacementMap');
    feDisp.setAttribute('in', 'SourceGraphic');
    feDisp.setAttribute('in2', 'map');
    feDisp.setAttribute('xChannelSelector', 'R');
    feDisp.setAttribute('yChannelSelector', 'G');
    feDisp.setAttribute('scale', '9');
    filter.appendChild(feImg); filter.appendChild(feDisp);
    defs.appendChild(filter); svg.appendChild(defs);
    document.body.appendChild(svg);

    const W = 32, H = 32, R = 16;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(W, H);
    const d = img.data;
    const band = 12, cx = W / 2, cy = H / 2;
    for (let y = 0; y < H; y++){
      for (let x = 0; x < W; x++){
        const px = x + .5 - cx, py = y + .5 - cy;
        const r = Math.hypot(px, py) || 1;
        const sd = r - R;                         /* 圆的 SDF（负=内部） */
        let t = 1 - (-sd) / band;                 /* 边缘 1 → 中心 0 */
        if (t < 0) t = 0; else if (t > 1) t = 1;
        const k = t * t * (3 - 2 * t);
        const dx = -(px / r) * k, dy = -(py / r) * k;   /* 向内折射（透镜） */
        const i = (y * W + x) * 4;
        d[i]     = Math.round(127.5 + dx * 127.5);
        d[i + 1] = Math.round(127.5 + dy * 127.5);
        d[i + 2] = 128;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    filter.setAttribute('x', '0'); filter.setAttribute('y', '0');
    filter.setAttribute('width', String(W)); filter.setAttribute('height', String(H));
    feImg.setAttribute('width', String(W)); feImg.setAttribute('height', String(H));
    feImg.setAttributeNS('http://www.w3.org/1999/xlink', 'href', c.toDataURL('image/png'));
    document.documentElement.classList.add('v2-close-lg');
  }catch(e){}
})();
