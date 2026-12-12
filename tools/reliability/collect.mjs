// Builds the Reliability training data from the Wikipedia API. Needs internet, so it runs in GitHub Actions
// (.github/workflows/reliability.yml); locally: node tools/reliability/collect.mjs
// 1. Picks articles once and saves them to titles.json (random articles plus the most-viewed ones); reruns reuse them.
// 2. For each article and snapshot date T0 it rebuilds what the extension would have seen at T0 (the 200 newest
//    revisions, edit protection from the protection log, today's watcher count) and computes the model inputs with the
//    extension's own code (reliabilityFeatures in scoring.js).
// 3. Outcomes, for the 30 days after T0: `hours`, during which the article showed any edit that was later reverted, and
//    `vandalHours`, counting only vandalism: the reverted edit came from an anonymous or temporary account, or the revert
//    was made by an anti-vandal bot (ClueBot NG) or its summary says vandalism. Reverts between registered editors with
//    no such sign are treated as content disputes, not vandalism.
// Articles are split into train and test by a hash of the title. Test articles get only the newest snapshot and train
// articles only older ones whose 30-day outcome ends before it, so the test set is later in time and unseen.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { reliabilityFeatures, protectionAt } from '../../scoring.js';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const API = 'https://en.wikipedia.org/w/api.php';
const UA = 'WikiCheck-reliability-fit/1.0 (https://github.com/aohueijbrtgh/wikicheck)';
export const TRAIN_T0 = ['2025-08-01', '2025-11-01', '2026-02-01', '2026-05-01', '2026-08-01'];
export const TEST_T0 = '2026-10-01';
export const FEATURES = ['hits', 'exposure', 'activity', 'anon', 'protected', 'watchers', 'hits30', 'revertShare', 'quietDays', 'size', 'anon30', 'trend', 'fixMinutes', 'spike', 'views', 'protExpired', 'living', 'rrMean'];
const N_RANDOM = 3000;
const TOP_MONTHS = ['2025/07', '2025/10', '2026/01', '2026/04', '2026/07', '2026/09'];
const TOP_PER_MONTH = 400;
const DAY = 86400e3;
const REVERT_TAGS = ['mw-rollback', 'mw-undo', 'mw-manual-revert'];
const NS = /^(Special|Wikipedia|File|Portal|Help|Category|Template|User|Talk|Draft|Module|MediaWiki):/;

export const isTest = (title) => crypto.createHash('sha1').update(title).digest()[0] < 64; // 25% of articles

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, params) {
  const u = url + (params ? '?' + new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params }) : '');
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': UA, 'Api-User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      if (r.status === 429 || r.status >= 500) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (j.error?.code === 'maxlag') throw new Error('maxlag');
      return j;
    } catch (e) {
      if (i >= 6) throw e;
      await sleep(1000 * 2 ** i);
    }
  }
}

async function pickTitles() {
  const random = new Set();
  while (random.size < N_RANDOM) {
    const j = await get(API, { action: 'query', list: 'random', rnnamespace: '0', rnfilterredir: 'nonredirects', rnlimit: '500' });
    for (const p of j.query.random) random.add(p.title);
  }
  const top = new Set();
  for (const m of TOP_MONTHS) {
    const j = await get(`https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/${m}/all-days`);
    const arts = j.items[0].articles.map((a) => a.article.replace(/_/g, ' ')).filter((t) => t !== 'Main Page' && !NS.test(t));
    for (const t of arts.slice(0, TOP_PER_MONTH)) top.add(t);
  }
  return { random: [...random].slice(0, N_RANDOM).sort(), top: [...top].filter((t) => !random.has(t)).sort() };
}

// Current watchers (history is not available) and canonical titles, 50 at a time. Disambiguation pages are skipped.
async function pageInfo(titles) {
  const out = {};
  for (let i = 0; i < titles.length; i += 50) {
    const chunk = titles.slice(i, i + 50);
    const j = await get(API, { action: 'query', titles: chunk.join('|'), redirects: '1', prop: 'info|pageprops|categories', inprop: 'watchers', ppprop: 'disambiguation', clcategories: 'Category:Living people', cllimit: 'max' });
    const norm = Object.fromEntries([...(j.query.normalized || []), ...(j.query.redirects || [])].map((n) => [n.from, n.to]));
    const pages = Object.fromEntries((j.query.pages || []).map((p) => [p.title, p]));
    for (const t of chunk) {
      let c = t;
      for (let k = 0; k < 3 && norm[c]; k++) c = norm[c];
      const p = pages[c];
      if (p && !p.missing && p.ns === 0 && !p.pageprops?.disambiguation) out[t] = { title: p.title, watchers: p.watchers || 0, living: !!(p.categories || []).length };
    }
  }
  return out;
}

// Daily user pageviews, keyed by YYYYMMDD, from the pageviews API (one request per article for the whole range).
async function pageviews(title) {
  const t = encodeURIComponent(title.replace(/ /g, '_'));
  const j = await get(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${t}/daily/20250501/20261001`).catch(() => null);
  return Object.fromEntries((j?.items || []).map((x) => [x.timestamp.slice(0, 8), x.views]));
}
function viewsBefore(byDay, t0, days = 67) {
  const out = [];
  for (let d = days; d >= 1; d--) out.push(byDay[new Date(t0 - d * DAY).toISOString().slice(0, 10).replace(/-/g, '')] || 0);
  return out;
}

// Wikimedia revert-risk score for one revision (Lift Wing). Turned off for the rest of the run after repeated failures,
// for example when rate-limited.
let rrFails = 0;
async function revertRisk(revid) {
  if (rrFails > 50) return null;
  try {
    const r = await fetch('https://api.wikimedia.org/service/lw/inference/v1/models/revertrisk-language-agnostic:predict', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA }, body: JSON.stringify({ rev_id: revid, lang: 'en' }), signal: AbortSignal.timeout(10000)
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const p = (await r.json())?.output?.probabilities?.true;
    rrFails = 0;
    return typeof p === 'number' ? p : null;
  } catch {
    rrFails++;
    return null;
  }
}
let rrCalls = 0, rrOk = 0;

// Revisions up to t1, newest first, until 200 revisions at or before t0 are in hand.
async function revisionsBefore(title, t0, t1) {
  const revs = [];
  let cont = {};
  for (let page = 0; page < 8; page++) {
    const j = await get(API, { action: 'query', titles: title, prop: 'revisions', rvprop: 'ids|timestamp|user|tags|flags|size|comment', rvlimit: '500', rvstart: new Date(t1).toISOString(), ...cont });
    revs.push(...(j.query.pages?.[0]?.revisions || []));
    if (!j.continue || revs.filter((r) => Date.parse(r.timestamp) <= t0).length >= 200) return { revs, complete: true };
    cont = j.continue;
  }
  return { revs, complete: false };
}

// Hours in (t0, t1] during which the article showed an edit that was later reverted: an exposure opens at a
// reverted edit and closes at the next revert (or at t1). Returns all such hours and the vandalism-only hours.
const VANDAL_RX = /vandal|\brvv\b|graffiti|nonsense|disruptive|test edit|blanking|cluebot/i;
const isAnon = (r) => !!(r.anon || r.temp || r.userhidden || /^~\d{4}-/.test(r.user || ''));
export function exposureHours(revs, t0, t1) {
  let open = null;
  let openAnon = false;
  let hours = 0;
  let vandalHours = 0;
  const add = (end, vandal) => {
    const h = Math.max(0, (Math.min(end, t1) - Math.max(open, t0)) / 3600e3);
    hours += h;
    if (vandal) vandalHours += h;
  };
  for (const r of revs.slice().reverse()) {
    const ts = Date.parse(r.timestamp);
    if (open != null && (r.tags || []).some((t) => REVERT_TAGS.includes(t))) {
      if (ts > t0) add(ts, openAnon || VANDAL_RX.test(r.comment || '') || /cluebot/i.test(r.user || ''));
      open = null;
    }
    if ((r.tags || []).includes('mw-reverted')) {
      if (open == null) { open = ts; openAnon = isAnon(r); } else openAnon ||= isAnon(r);
    }
  }
  if (open != null) add(t1, openAnon);
  return { hours, vandalHours };
}

async function snapshot(info, log, views, t0iso) {
  const t0 = Date.parse(t0iso + 'T00:00:00Z');
  const t1 = t0 + 30 * DAY;
  const { revs, complete } = await revisionsBefore(info.title, t0, t1);
  if (!complete) return null;
  const before = revs.filter((r) => Date.parse(r.timestamp) <= t0).slice(0, 200);
  if (!before.length) return null; // the article did not exist yet
  const rr = [];
  for (const r of before.slice(0, 1)) { // the newest edit only: one Lift Wing call per snapshot keeps the run under a few hours
    rrCalls++;
    const p = await revertRisk(r.revid);
    if (p != null) { rr.push(p); rrOk++; }
  }
  const extra = { views: viewsBefore(views, t0), protLog: log, rr, living: info.living };
  const f = reliabilityFeatures({ page: { protection: protectionAt(log, t0), watchers: info.watchers }, allRevs: before, now: t0, extra });
  return { ...f.x, ...exposureHours(revs, t0, t1) };
}

async function pool(items, n, fn) {
  let i = 0;
  let done = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      await fn(items[i++]);
      if (++done % 250 === 0) console.log(`${done}/${items.length} articles`);
    }
  }));
}

async function main() {
  const titlesFile = path.join(DIR, 'titles.json');
  if (!fs.existsSync(titlesFile)) fs.writeFileSync(titlesFile, JSON.stringify(await pickTitles(), null, 1) + '\n');
  const { random, top } = JSON.parse(fs.readFileSync(titlesFile, 'utf8'));
  const source = Object.fromEntries([...random.map((t) => [t, 'random']), ...top.map((t) => [t, 'top'])]);
  const infos = await pageInfo(Object.keys(source));
  const rows = [];
  let failed = 0;
  let done = 0;
  // Saves what is collected so far every 200 articles, so a run that hits the time limit still leaves usable data.
  const save = () => {
    const sorted = rows.slice().sort((a, b) => a.title.localeCompare(b.title) || a.t0.localeCompare(b.t0));
    const cols = ['title', 'source', 'split', 't0', ...FEATURES, 'hours', 'vandalHours'];
    const num = (v) => (typeof v === 'number' ? +v.toFixed(4) : v);
    fs.writeFileSync(path.join(DIR, 'data.csv'), [cols.join(','), ...sorted.map((r) => cols.map((c) => (c === 'title' ? JSON.stringify(r[c]) : num(r[c]))).join(','))].join('\n') + '\n');
    fs.writeFileSync(path.join(DIR, 'coverage.json'), JSON.stringify({ rrOk, rrCalls, articlesDone: done, articles: Object.keys(infos).length }) + '\n');
  };
  await pool(Object.entries(infos), 10, async ([orig, info]) => {
    try {
      const lj = await get(API, { action: 'query', list: 'logevents', letype: 'protect', letitle: info.title, lelimit: '100', leprop: 'timestamp|type|details' });
      const log = lj.query?.logevents || [];
      const views = await pageviews(info.title);
      const test = isTest(info.title);
      for (const t0 of test ? [TEST_T0] : TRAIN_T0) {
        const s = await snapshot(info, log, views, t0);
        if (s) rows.push({ title: info.title, source: source[orig], split: test ? 'test' : 'train', t0, ...s });
      }
    } catch (e) {
      failed++;
      console.warn(info.title, e.message);
    }
    if (++done % 200 === 0) save();
  });
  save();
  console.log(`Wrote ${rows.length} snapshots from ${Object.keys(infos).length} articles (${failed} failed); revert risk scored for ${rrOk} of ${rrCalls} edits`);
}

if (path.resolve(process.argv[1] || '') === path.resolve(new URL(import.meta.url).pathname)) await main();
