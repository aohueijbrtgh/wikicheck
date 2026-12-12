import { mwFetch } from './wikiapi.js';
// WikiCheck link map (Chrome side panel): the articles the current one links to and the ones that
// link back, as a small force-directed graph. Free MediaWiki API only.
const CLASS_SCORE = { fa: 97, fl: 95, a: 88, ga: 85, b: 70, c: 55, start: 38, stub: 22, list: 60 };
const $ = (id) => document.getElementById(id);
const svg = $('svg');
const vp = $('vp');
const tip = $('tip');
const msg = $('msg');
const MAX_MIN = 5, MAX_MAX = 100;
const clampMax = (v) => Math.min(MAX_MAX, Math.max(MAX_MIN, Math.round(+v) || 32));
const maxArticles = () => clampMax($('max').value);
function setMsg(text, busy = false) {
  msg.style.display = text ? 'flex' : 'none';
  $('msgText').textContent = text || '';
  msg.querySelector('.spin').style.display = busy ? '' : 'none';
}
const NS = 'http://www.w3.org/2000/svg';
const NOT_ARTICLE = 'not an article';
const { esc, decode } = globalThis.WikiCheckUtil;

let current = { tabId: null, host: null, title: null };
let graph = null; // { nodes, edges }
let view = { x: 0, y: 0, k: 1 };
let anim = 0;
let viewMoved = false; // set once you pan or zoom, so the map stops refitting itself
let loadSeq = 0;

// ---------- data ----------
const MAP_UA = `WikiCheck/${chrome.runtime.getManifest().version} (Chrome extension; link map)`;
const mw = (host, params) => mwFetch(`https://${host}/w/api.php`, params, MAP_UA);
const chunks = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

function parseTab(tab) {
  try {
    const u = new URL(tab.url);
    if (!/\.wikipedia\.org$/.test(u.hostname)) return null;
    let t = null;
    const m = u.pathname.match(/^\/wiki\/([^?#]+)/);
    if (m) t = decode(m[1]).replace(/_/g, ' ');
    else if (u.searchParams.get('title')) t = u.searchParams.get('title').replace(/_/g, ' ');
    if (!t || /^(Special|Talk|User|Wikipedia|File|Help|Category|Portal|Template|Draft):/i.test(t)) return null;
    return { host: u.hostname, title: t };
  } catch { return null; }
}

function askTab(tabId) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, { type: 'getLinks' }, (r) => resolve(chrome.runtime.lastError ? null : r));
  });
}

async function buildGraph(host, title, tabId, max, showOut, showIn) {
  // Links out, in reading order from the page itself; the API's alphabetical list is the fallback.
  const fromPage = await askTab(tabId);
  let canonical = fromPage?.title || title;
  let outList = fromPage?.links?.map((l) => l.t) || null;
  const counts = new Map((fromPage?.links || []).map((l) => [l.t, l.count]));
  // Most-mentioned first; ties keep reading order.
  if (counts.size) outList = outList.map((t, i) => ({ t, i, c: counts.get(t) || 0 })).sort((a, b) => b.c - a.c || a.i - b.i).map((x) => x.t);
  if (!outList) {
    const j = await mw(host, { action: 'query', titles: title, redirects: '1', prop: 'links', plnamespace: '0', pllimit: 'max' });
    const pg = j.query?.pages?.[0];
    // The page didn't answer as an article, so check its namespace: talk and user pages in other languages
    // ("Diskussion:", "Benutzer:") get past the English names in parseTab.
    if (pg && pg.ns !== 0) throw new Error(NOT_ARTICLE);
    canonical = pg?.title || title;
    outList = (pg?.links || []).map((l) => l.title);
  }
  const bl = await mw(host, { action: 'query', list: 'backlinks', bltitle: canonical, blnamespace: '0', bllimit: '500', blfilterredir: 'nonredirects' });
  const backSet = new Set((bl.query?.backlinks || []).map((b) => b.title));

  // Which of the first 100 outgoing links also link back here (one query per 50 titles).
  const firstOut = outList.slice(0, Math.max(100, max));
  const mutual = new Set();
  for (const group of chunks(firstOut, 50)) {
    const j = await mw(host, { action: 'query', titles: group.join('|'), redirects: '1', prop: 'links', pltitles: canonical, pllimit: 'max' }).catch(() => null);
    const redirects = new Map((j?.query?.redirects || []).map((r) => [r.to, r.from]));
    for (const p of j?.query?.pages || []) {
      if (!p.links?.length) continue;
      mutual.add(p.title);
      if (redirects.has(p.title)) mutual.add(redirects.get(p.title)); // the page linked via a redirect
    }
  }
  for (const t of backSet) if (outList.includes(t)) mutual.add(t);

  const slots = max - 1;
  const chosen = new Map(); // title -> rel
  const add = (t, rel) => { if (chosen.size < slots && !chosen.has(t) && t !== canonical) chosen.set(t, rel); };
  const outQuota = showIn ? Math.round(slots * 0.62) : slots;
  if (showOut && showIn) for (const t of outList) { if (chosen.size >= outQuota) break; if (mutual.has(t)) add(t, 'both'); }
  if (showOut) for (const t of outList) { if (chosen.size >= outQuota) break; add(t, mutual.has(t) ? (showIn ? 'both' : 'out') : 'out'); }
  if (showIn) {
    // Rank incoming links by article size, a cheap stand-in for importance.
    const cands = [...backSet].filter((t) => !chosen.has(t)).slice(0, 200);
    const sized = [];
    for (const group of chunks(cands, 50)) {
      const j = await mw(host, { action: 'query', titles: group.join('|'), prop: 'info' }).catch(() => null);
      for (const p of j?.query?.pages || []) sized.push({ t: p.title, len: p.length || 0 });
    }
    if (fromPage && sized.length) {
      const r = await new Promise((resolve) => chrome.tabs.sendMessage(tabId, { type: 'countMentions', titles: sized.map((x) => x.t) }, (x) => resolve(chrome.runtime.lastError ? null : x)));
      (r?.counts || []).forEach((c, i) => { sized[i].c = c; counts.set(sized[i].t, c); });
    }
    sized.sort((a, b) => (b.c || 0) - (a.c || 0) || b.len - a.len);
    for (const s of sized) add(s.t, mutual.has(s.t) ? (showOut ? 'both' : 'in') : 'in');
  }
  if (showOut) for (const t of outList) add(t, mutual.has(t) ? 'both' : 'out');

  // Quality class and short description for each node.
  const titles = [canonical, ...chosen.keys()];
  const info = new Map();
  for (const group of chunks(titles, 50)) {
    const j = await mw(host, { action: 'query', titles: group.join('|'), redirects: '1', prop: 'pageassessments|description|pageprops', ppprop: 'disambiguation', palimit: '500' }).catch(() => null);
    for (const p of j?.query?.pages || []) {
      const classes = Object.values(p.pageassessments || {}).map((a) => (a.class || '').toLowerCase()).filter((c) => CLASS_SCORE[c] != null);
      classes.sort((a, b) => CLASS_SCORE[b] - CLASS_SCORE[a]);
      const cls = classes[0] || null;
      info.set(p.title, { cls, score: cls ? CLASS_SCORE[cls] : null, desc: p.description || '', missing: !!p.missing, disambig: p.pageprops && 'disambiguation' in p.pageprops });
    }
    for (const r of j?.query?.redirects || []) if (info.has(r.to)) info.set(r.from, info.get(r.to));
    for (const n of j?.query?.normalized || []) if (info.has(n.to)) info.set(n.from, info.get(n.to));
  }
  const nodes = [{ id: canonical, rel: 'center', ...(info.get(canonical) || {}), score: fromPage?.score?.accuracy ?? info.get(canonical)?.score ?? null, wc: fromPage?.score || null }];
  for (const [t, rel] of chosen) {
    const i = info.get(t) || {};
    if (i.missing) continue;
    nodes.push({ id: t, rel, ...i });
  }
  // How often each subject is mentioned in this article (links-in articles may not be mentioned at all).
  const missingCounts = nodes.slice(1).filter((n) => !counts.has(n.id)).map((n) => n.id);
  if (missingCounts.length && fromPage) {
    const r = await new Promise((resolve) => chrome.tabs.sendMessage(tabId, { type: 'countMentions', titles: missingCounts }, (x) => resolve(chrome.runtime.lastError ? null : x)));
    (r?.counts || []).forEach((c, i) => counts.set(missingCounts[i], c));
  }
  for (const n of nodes.slice(1)) n.count = counts.has(n.id) ? counts.get(n.id) : null;
  const edges = nodes.slice(1).map((n) => ({ a: nodes[0], b: n, rel: n.rel }));
  return { nodes, edges, center: canonical, totals: { out: outList.length, in: backSet.size, mutual: mutual.size } };
}

// Maps are kept for 10 minutes in session storage, so going back to an article is instant.
async function cachedGraph(host, title, tabId, max, showOut, showIn) {
  const key = `m|${host}|${title}|${max}|${showOut}|${showIn}`;
  try {
    const hit = (await chrome.storage.session.get(key))[key];
    if (hit && Date.now() - hit.t < 10 * 60 * 1000) {
      const nodes = hit.v.nodes.map((n) => ({ ...n }));
      return { ...hit.v, nodes, edges: nodes.slice(1).map((n) => ({ a: nodes[0], b: n, rel: n.rel })) };
    }
  } catch { /* no cache */ }
  const g = await buildGraph(host, title, tabId, max, showOut, showIn);
  const plain = { center: g.center, totals: g.totals, nodes: g.nodes.map(({ id, rel, cls, score, desc, disambig, wc, count }) => ({ id, rel, cls, score, desc, disambig, wc, count })) };
  chrome.storage.session.set({ [key]: { t: Date.now(), v: plain } }).catch(() => {});
  return g;
}

// ---------- layout ----------
function layout(g) {
  const W = svg.clientWidth || 360, H = svg.clientHeight || 400;
  const c = g.nodes[0];
  c.x = W / 2; c.y = H / 2; c.fixed = true;
  const n = g.nodes.length - 1;
  const R0 = 140 + 9 * Math.sqrt(n); // more articles, a wider orbit
  const orbit = (d) => R0 - Math.min(R0 * 0.55, 18 * Math.sqrt(d.count || 0)) - (d.rel === 'both' ? 20 : 0);
  g.nodes.slice(1).forEach((d, i) => {
    const a = (i / Math.max(1, n)) * Math.PI * 2;
    const r = orbit(d);
    d.x = c.x + Math.cos(a) * r + (Math.random() - 0.5) * 10;
    d.y = c.y + Math.sin(a) * r + (Math.random() - 0.5) * 10;
    d.vx = d.vy = 0;
  });
  let alpha = 1;
  cancelAnimationFrame(anim);
  const tick = () => {
    const ns = g.nodes;
    for (let i = 0; i < ns.length; i++) {
      for (let j = i + 1; j < ns.length; j++) {
        const a = ns[i], b = ns[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        let d2 = dx * dx + dy * dy || 0.01;
        if (d2 > 4 * R0 * R0) continue;
        const f = ((1000 + 40 * ((a.r || 7) + (b.r || 7)) ** 1.5) / d2) * alpha;
        const d = Math.sqrt(d2);
        dx /= d; dy /= d;
        if (!a.fixed) { a.vx -= dx * f; a.vy -= dy * f; }
        if (!b.fixed) { b.vx += dx * f; b.vy += dy * f; }
      }
    }
    for (const e of g.edges) {
      // The more a subject is mentioned, the closer it sits to the center.
      const len = orbit(e.b);
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = ((d - len) / d) * 0.05 * alpha;
      if (!e.b.fixed) { e.b.vx -= dx * f; e.b.vy -= dy * f; }
    }
    for (const d of ns) {
      if (d.fixed) continue;
      d.vx *= 0.8; d.vy *= 0.8;
      d.x += d.vx; d.y += d.vy;
    }
    draw(g);
    alpha *= 0.985;
    if (alpha > 0.02) anim = requestAnimationFrame(tick);
    else {
      placeLabels(g);
      if (!viewMoved) fit(); // settle into view once the layout stops, unless you've moved it
    }
  };
  anim = requestAnimationFrame(tick);
}

const color = (s) => (s == null ? 'var(--none)' : s >= 75 ? 'var(--good)' : s >= 50 ? 'var(--mid)' : 'var(--bad)');
// Node size grows with the square root of how often the subject is mentioned in the article.
function radius(d) {
  if (d.rel === 'center') return 16;
  if (d.count == null) return 7;
  return Math.min(22, 4.5 + 3 * Math.sqrt(d.count));
}
const short = (t, n = 24) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

const ABBR = { fa: 'FA', fl: 'FL', a: 'A', ga: 'GA', b: 'B', c: 'C', start: 'S', stub: 'St', list: 'L' };
const LABELS_SHOWN = 24; // with more articles than this, only the most mentioned keep a label until hovered
const svgEl = (tag, attrs = {}) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };
const relText = (d) => (d.rel === 'both' ? 'both ways' : d.rel === 'out' ? 'linked from here' : 'links here');

function render(g) {
  const E = $('edges'), N = $('nodes');
  E.textContent = '';
  N.textContent = '';
  for (const e of g.edges) {
    e.el = svgEl('path', { class: `edge ${e.rel}` });
    E.appendChild(e.el);
  }
  for (const d of g.nodes) d.r = radius(d);
  const labelled = new Set(g.nodes.slice(1).slice().sort((a, b) => b.r - a.r || (b.count ?? -1) - (a.count ?? -1)).slice(0, LABELS_SHOWN));
  const allLabels = $('allLabels').checked;
  for (const d of g.nodes) {
    const center = d.rel === 'center';
    const gEl = svgEl('g', { class: `node${center ? ' center' : ''}${!center && !allLabels && !labelled.has(d) ? ' minor' : ''}` });
    const col = color(d.score);
    if (center) gEl.appendChild(svgEl('circle', { class: 'halo', r: d.r + 6 }));
    gEl.appendChild(svgEl('circle', { class: 'ring', r: d.r, fill: col, 'fill-opacity': center ? 1 : 0.28, stroke: col }));
    const ab = ABBR[d.cls];
    if (ab && d.r >= 9 && !center) {
      const a = svgEl('text', { class: 'abbr', 'text-anchor': 'middle', dy: '0.35em' });
      a.textContent = ab;
      gEl.appendChild(a);
    }
    const t = svgEl('text', { class: 'lbl', 'text-anchor': 'middle', dy: d.r + 13 });
    t.textContent = short(d.id, center ? 34 : 22);
    gEl.appendChild(t);
    d.el = gEl;
    wireNode(d, g);
    N.appendChild(gEl);
  }
  const list = $('list');
  list.innerHTML = g.nodes.slice(1).slice().sort((a, b) => (b.count ?? -1) - (a.count ?? -1)).map((d) => `<li><span class="sw" style="background:${color(d.score)}"></span><a href="#" data-t="${esc(d.id)}" title="${esc(d.id)}">${esc(d.id)}</a> <span class="muted small m">${relText(d)}${d.count != null ? ` · ${d.count}×` : ''}${d.cls ? ' · ' + d.cls.toUpperCase() : ''}</span></li>`).join('');
  list.querySelectorAll('a').forEach((a) => (a.onclick = (e) => { e.preventDefault(); go(a.dataset.t); }));
  const c = g.totals;
  const chip = (v, txt, tip) => `<span class="chip" title="${tip}">${v ? `<i style="background:${v}"></i>` : ''}${txt}</span>`;
  $('chips').innerHTML = chip('var(--out)', `${c.out} out`, 'Articles this one links to') +
    chip('var(--in)', `${c.in}${c.in >= 500 ? '+' : ''} in`, `Articles that link to this one${c.in >= 500 ? ' (Wikipedia lists at most 500)' : ''}`) +
    chip('var(--both)', `${c.mutual} both ways`, 'Articles that link here and that this one links to') +
    chip('', `showing ${g.nodes.length - 1}`, 'Articles on the map. Change it with the slider below.');
  applyFind();
}

// Edges bend slightly so lines that run side by side stay apart.
function draw(g) {
  for (const e of g.edges) {
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y;
    const mx = (e.a.x + e.b.x) / 2 - dy * 0.12, my = (e.a.y + e.b.y) / 2 + dx * 0.12;
    e.el.setAttribute('d', `M${e.a.x},${e.a.y}Q${mx},${my} ${e.b.x},${e.b.y}`);
  }
  for (const d of g.nodes) d.el.setAttribute('transform', `translate(${d.x},${d.y})`);
}

// Labels that would overlap: each label sits below its circle, or above it if that's free; if neither is
// free it's hidden until you hover the article. Bigger (more mentioned) articles get their pick first.
function placeLabels(g) {
  const placed = [];
  const clash = (b) => placed.some((p) => b.x < p.x + p.w && p.x < b.x + b.w && b.y < p.y + p.h && p.y < b.y + b.h);
  const order = g.nodes.slice().sort((a, b) => (a.rel === 'center' ? -1 : b.rel === 'center' ? 1 : b.r - a.r || (b.count ?? -1) - (a.count ?? -1)));
  for (const d of order) {
    const t = d.el.querySelector('.lbl');
    d.el.classList.remove('lbl-off');
    t.setAttribute('dy', d.r + 13);
    if (d.el.classList.contains('minor')) continue; // hidden until hover anyway
    const bb = t.getBBox(); // in the node's own coordinates, label below the circle
    const box = (shift) => ({ x: d.x + bb.x - 2, y: d.y + bb.y + shift - 1, w: bb.width + 4, h: bb.height + 2 });
    const below = box(0), above = box(-(2 * d.r + 18)); // dy goes from r + 13 to -(r + 5)
    if (!clash(below)) placed.push(below);
    else if (d.rel !== 'center' && !clash(above)) { t.setAttribute('dy', -(d.r + 5)); placed.push(above); }
    else if (d.rel === 'center') placed.push(below);
    else d.el.classList.add('lbl-off');
  }
}

// Highlights articles whose title contains the search text.
function applyFind() {
  if (!graph) return;
  const q = $('find').value.trim().toLowerCase();
  for (const d of graph.nodes) {
    const hit = !!q && d.rel !== 'center' && d.id.toLowerCase().includes(q);
    d.el.classList.toggle('hit', hit);
    d.el.classList.toggle('dim', !!q && !hit && d.rel !== 'center');
  }
  for (const e of graph.edges) e.el.classList.toggle('dim', !!q && !e.b.el.classList.contains('hit'));
}
function zoomBy(f) {
  viewMoved = true;
  const W = svg.clientWidth / 2, H = svg.clientHeight / 2;
  const k = Math.min(4, Math.max(0.2, view.k * f));
  view.x = W - ((W - view.x) / view.k) * k;
  view.y = H - ((H - view.y) / view.k) * k;
  view.k = k;
  applyView();
}
function applyView() { vp.setAttribute('transform', `translate(${view.x},${view.y}) scale(${view.k})`); }

function fit() {
  if (!graph) return;
  const xs = graph.nodes.map((d) => d.x), ys = graph.nodes.map((d) => d.y);
  const minX = Math.min(...xs) - 70, maxX = Math.max(...xs) + 70, minY = Math.min(...ys) - 30, maxY = Math.max(...ys) + 40;
  const W = svg.clientWidth, H = svg.clientHeight;
  const k = Math.min(1.6, Math.max(0.3, Math.min(W / (maxX - minX), H / (maxY - minY))));
  view = { k, x: W / 2 - ((minX + maxX) / 2) * k, y: H / 2 - ((minY + maxY) / 2) * k };
  applyView();
}

// ---------- interaction ----------
function toGraph(ev) {
  const r = svg.getBoundingClientRect();
  return { x: (ev.clientX - r.left - view.x) / view.k, y: (ev.clientY - r.top - view.y) / view.k };
}
function wireNode(d, g) {
  let down = null, moved = false;
  d.el.addEventListener('pointerdown', (ev) => {
    ev.stopPropagation();
    down = { x: ev.clientX, y: ev.clientY };
    moved = false;
    d.el.setPointerCapture(ev.pointerId);
  });
  d.el.addEventListener('pointermove', (ev) => {
    if (down) {
      if (Math.abs(ev.clientX - down.x) + Math.abs(ev.clientY - down.y) > 4) moved = true;
      if (moved) { const p = toGraph(ev); d.x = p.x; d.y = p.y; d.fixed = true; draw(g); }
      return;
    }
    showTip(d, ev);
  });
  d.el.addEventListener('pointerup', () => {
    if (down && moved) placeLabels(g); // a dragged article may now overlap, or free up, other labels
    if (down && !moved && d.rel !== 'center') go(d.id);
    down = null;
  });
  d.el.addEventListener('pointerenter', (ev) => {
    showTip(d, ev);
    const linked = new Set([d, g.nodes[0]]);
    for (const n of g.nodes) n.el.classList.toggle('dim', !linked.has(n) && d.rel !== 'center');
    for (const e of g.edges) e.el.classList.toggle('dim', d.rel !== 'center' && e.b !== d);
  });
  d.el.addEventListener('pointerleave', () => {
    tip.style.display = 'none';
    for (const n of g.nodes) n.el.classList.remove('dim');
    for (const e of g.edges) e.el.classList.remove('dim');
    applyFind();
  });
}
function showTip(d, ev) {
  const rel = d.rel === 'center' ? 'This article' : d.rel === 'both' ? 'Links both ways' : d.rel === 'out' ? 'This article links to it' : 'It links to this article';
  const q = d.rel === 'center' && d.wc ? `WikiCheck: accuracy ${d.wc.accuracy}, reliability ${d.wc.reliability}` :
    d.cls ? `Wikipedia rating: ${d.cls.toUpperCase()}-class` : d.disambig ? 'Disambiguation page' : 'Not rated by Wikipedia editors';
  const badge = d.cls ? `<span class="badge" style="background:${color(d.score)}">${esc(d.cls.toUpperCase())}</span> ` : '';
  tip.innerHTML = `<b class="t">${esc(d.id)}</b>${d.desc ? `<div class="muted">${esc(d.desc)}</div>` : ''}<div class="row">${esc(rel)}</div>${d.rel !== 'center' && d.count != null ? `<div class="row">Mentioned <b>${d.count}</b> time${d.count === 1 ? '' : 's'} in this article</div>` : ''}<div class="row">${badge}<span class="muted">${esc(q)}</span></div>${d.rel !== 'center' ? '<div class="row muted">Click to open</div>' : ''}`;
  const r = $('wrap').getBoundingClientRect();
  tip.style.display = 'block';
  tip.style.left = `${Math.min(r.width - 270, Math.max(4, ev.clientX - r.left + 12))}px`;
  tip.style.top = `${Math.max(4, ev.clientY - r.top + 12)}px`;
}

let pan = null;
svg.addEventListener('pointerdown', (ev) => { pan = { x: ev.clientX - view.x, y: ev.clientY - view.y }; svg.classList.add('panning'); svg.setPointerCapture(ev.pointerId); });
svg.addEventListener('pointermove', (ev) => { if (pan) { viewMoved = true; view.x = ev.clientX - pan.x; view.y = ev.clientY - pan.y; applyView(); } });
svg.addEventListener('pointerup', () => { pan = null; svg.classList.remove('panning'); });
svg.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  viewMoved = true;
  const r = svg.getBoundingClientRect();
  const mx = ev.clientX - r.left, my = ev.clientY - r.top;
  const k = Math.min(4, Math.max(0.2, view.k * Math.exp(-ev.deltaY * 0.0015)));
  view.x = mx - ((mx - view.x) / view.k) * k;
  view.y = my - ((my - view.y) / view.k) * k;
  view.k = k;
  applyView();
}, { passive: false });

function go(title) {
  if (current.tabId == null) return;
  const url = `https://${current.host}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
  // If the article's tab was closed meanwhile, open it in a new tab instead.
  chrome.tabs.update(current.tabId, { url }).catch(() => chrome.tabs.create({ url }));
}

// Refit when the side panel is resized, unless you've panned or zoomed.
let resizeTimer = 0;
new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (graph && !viewMoved) fit(); }, 150); }).observe(svg);

// ---------- loading and following the tab ----------
async function load(force = true) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const p = tab && parseTab(tab);
  // Switching windows or tabs back to the same article keeps the map (and anything you dragged) as it is.
  if (!force && p && graph && p.host === current.host && p.title === current.title && tab.id === current.tabId) return;
  const seq = ++loadSeq;
  if (!p) {
    $('title').textContent = '—';
    setMsg('Open a Wikipedia article to see its link map.');
    $('edges').textContent = ''; $('nodes').textContent = ''; $('chips').textContent = '';
    graph = null;
    return;
  }
  current = { tabId: tab.id, ...p };
  $('title').textContent = p.title;
  setMsg('Loading links…', true);
  try {
    const g = await cachedGraph(p.host, p.title, tab.id, maxArticles(), $('showOut').checked, $('showIn').checked);
    if (seq !== loadSeq) return;
    graph = g;
    $('title').textContent = g.center;
    setMsg(g.nodes.length > 1 ? '' : 'No linked articles found.');
    render(g);
    view = { x: 0, y: 0, k: 1 };
    viewMoved = false;
    applyView();
    layout(g);
    setTimeout(fit, 900);
    $('title').title = g.center;
  } catch (e) {
    if (seq !== loadSeq) return;
    if (e.message === NOT_ARTICLE) { $('edges').textContent = ''; $('nodes').textContent = ''; $('chips').textContent = ''; graph = null; }
    setMsg(e.message === NOT_ARTICLE ? 'Open a Wikipedia article to see its link map.' : `Could not load the map: ${e.message}`);
  }
}

let reloadTimer = 0;
const soon = (ms = 600) => { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => load(false), ms); };
chrome.tabs.onActivated.addListener(() => soon(200));
chrome.tabs.onUpdated.addListener((id, info, tab) => {
  if (!tab.active) return;
  if (info.status === 'complete' || info.url) {
    const p = parseTab(tab);
    if (p && (p.title !== current.title || p.host !== current.host || !graph)) soon(info.status === 'complete' ? 900 : 1500);
  }
});
chrome.windows?.onFocusChanged?.addListener(() => soon(300));
// How many articles to show (5-100), remembered in Chrome's sync storage with the other settings.
let maxTimer = 0;
function setMax(v, save) {
  const n = clampMax(v);
  $('max').value = $('maxRange').value = n;
  if (!save) return;
  chrome.storage.sync.set({ mapMax: n });
  clearTimeout(maxTimer);
  maxTimer = setTimeout(() => load(true), 450); // wait until the slider stops moving
}
$('maxRange').oninput = () => setMax($('maxRange').value, false);
$('maxRange').onchange = () => setMax($('maxRange').value, true);
$('max').onchange = () => setMax($('max').value, true);
['showOut', 'showIn'].forEach((id) => ($(id).onchange = () => load(true)));
$('allLabels').onchange = () => {
  chrome.storage.sync.set({ mapAllLabels: $('allLabels').checked });
  if (graph) { render(graph); draw(graph); placeLabels(graph); }
};
$('find').oninput = applyFind;
$('fit').onclick = fit;
$('zin').onclick = () => zoomBy(1.25);
$('zout').onclick = () => zoomBy(0.8);
// Light, dark or follow the system (default), remembered in sync storage.
function setTheme(v) {
  $('theme').value = v;
  if (v === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = v;
}
$('theme').onchange = () => { setTheme($('theme').value); chrome.storage.sync.set({ mapTheme: $('theme').value }); };
chrome.storage.sync.get({ mapMax: 32, mapAllLabels: false, mapTheme: 'auto' }, (s) => {
  setTheme(['light', 'dark'].includes(s.mapTheme) ? s.mapTheme : 'auto');
  setMax(s.mapMax, false);
  $('allLabels').checked = !!s.mapAllLabels;
  load();
});
