// WikiCheck background service worker.
// Fetches free Wikimedia data (MediaWiki Action API + Lift Wing ML models) and computes scores.
import { computeScores, scanAddedText, isTrustedUser, isUnestablished, extractSegments, segmentLooksBad, isTempName } from './scoring.js';
import { mwFetch } from './wikiapi.js';
import { WILDCARD_DNS, LOCAL_SUFFIXES } from './pagecheck.js';

const UA = `WikiCheck/${chrome.runtime.getManifest().version} (Chrome extension; accuracy and vandalism radar)`;
let requestCount = 0; // reported with each analysis (approximate when two articles load at the same time)
const CACHE_TTL_MS = 10 * 60 * 1000;
const memCache = new Map();

// Lift Wing endpoints. api.wikimedia.org is being migrated during 2026, so we try a list
// of routes and remember which one worked.
const LIFTWING_BASES = [
  'https://api.wikimedia.org/service/lw/inference/v1/models/',
  'https://inference.wikimedia.org/v1/models/'
];
let liftwingBaseIdx = 0;

// ---------- private network guard ----------
// Source checks download cited pages. A public link could redirect to an address on your own network (a router,
// printer or intranet page); extract.js checks the first and final address, but the browser follows the hops in
// between by itself. These rules make Chrome refuse any request WikiCheck itself makes to a private, loopback or
// link-local address, at every hop, and to names that only work on a local network or that point wherever you
// ask (nip.io and the like). A public name that its owner points at a private address still gets through, since
// an extension can't look up addresses itself. They only touch this extension's requests, never pages you browse, and only
// take effect where WikiCheck has host access (that is, once source checks are turned on).
const H = '([:/?#]|$)';
const PRIVATE_URL_RX = [
  `^https?://(localhost|[^/:?#]+\\.(${LOCAL_SUFFIXES.map((d) => d.replace(/\./g, '\\.')).join('|')}))\\.?${H}`,
  `^https?://(127|10|0)\\.[0-9]+\\.[0-9]+\\.[0-9]+${H}`,
  `^https?://(192\\.168|169\\.254|172\\.(1[6-9]|2[0-9]|3[01])|100\\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))\\.[0-9]+\\.[0-9]+${H}`,
  `^https?://\\[(::1?|f[cd][0-9a-f]*:[^\\]]*|fe80:[^\\]]*|::ffff:[^\\]]*)\\]`,
  // A name with no dot ("printer", "router") is looked up on the local network.
  `^https?://[^/:?#.\\[]+\\.?${H}`,
  // Public names that point to any address you put in them (192.168.1.1.nip.io) or to this computer.
  `^https?://([^/:?#]+\\.)?(${WILDCARD_DNS.map((d) => d.replace(/\./g, '\\.')).join('|')})\\.?${H}`
];
export const PRIVATE_RULES = PRIVATE_URL_RX.map((regexFilter, i) => ({
  id: 9001 + i,
  priority: 1,
  action: { type: 'block' },
  condition: { regexFilter, isUrlFilterCaseSensitive: false, initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest', 'other'] }
}));
chrome.declarativeNetRequest?.updateSessionRules({ removeRuleIds: PRIVATE_RULES.map((r) => r.id), addRules: PRIVATE_RULES }).catch(() => {});

// Saved settings from v1.1 kept the old 3-day default; move them to 7 days.
chrome.runtime.onInstalled.addListener(({ reason }) => {
  // First install: open the demo article with its guided tour.
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('demo.html') });
  if (reason !== 'update') return;
  chrome.storage.sync.get({ recentDaysMigrated: false, recentDays: null }, (s) => {
    if (s.recentDaysMigrated) return;
    const patch = { recentDaysMigrated: true };
    if (s.recentDays === 3 || s.recentDays === '3') patch.recentDays = 7;
    chrome.storage.sync.set(patch);
  });
});

// ---------- cache ----------
// Results are kept in memory and in chrome.storage.session, which survives the service worker
// going to sleep but is cleared when the browser closes.
async function cacheGet(key, ttl) {
  const m = memCache.get(key);
  if (m && Date.now() - m.t < ttl) { memCache.delete(key); memCache.set(key, m); return m.v; } // most recently used last
  try {
    const s = (await chrome.storage.session.get(key))[key];
    if (s && Date.now() - s.t < ttl) { memCache.set(key, s); return s.v; }
  } catch { /* session storage unavailable */ }
  return null;
}
function cacheSet(key, v) {
  const e = { t: Date.now(), v };
  memCache.set(key, e);
  if (memCache.size > 60) memCache.delete(memCache.keys().next().value); // oldest first
  chrome.storage.session.set({ [key]: e }).catch(async () => {
    // Over the session quota: drop the oldest half and retry once.
    const all = await chrome.storage.session.get(null);
    const old = Object.entries(all).filter(([, x]) => x && x.t).sort((a, b) => a[1].t - b[1].t);
    await chrome.storage.session.remove(old.slice(0, Math.ceil(old.length / 2)).map(([k]) => k));
    chrome.storage.session.set({ [key]: e }).catch(() => {});
  });
}
async function cached(key, ttl, fn) {
  const hit = await cacheGet(key, ttl);
  if (hit != null) return hit;
  const v = await fn();
  cacheSet(key, v);
  return v;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.target === 'offscreen') return false; // for the offscreen document
  // DEV-ONLY-START (removed by ./build.sh --release; see devreload.js): reload the unpacked extension from disk.
  if (msg && msg.type === 'devReload') {
    const fromWiki = sender.url && /^https:\/\/[a-z-]+\.wikipedia\.org\//.test(sender.url);
    if (fromWiki && msg.token === 'e7b91a86a838971a' && chrome.runtime.getManifest().update_url === undefined) chrome.runtime.reload();
    return false;
  }
  // DEV-ONLY-END
  if (msg && msg.type === 'prefetch') {
    if (msg.payload?.host && msg.payload?.title) prefetch(msg.payload);
    return false;
  }
  if (msg && msg.type === 'analyze') {
    analyze(msg.payload)
      .then((r) => sendResponse({ ok: true, result: r }))
      .catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (msg && msg.type === 'rsp') {
    loadRSP()
      .then((r) => sendResponse({ ok: true, rsp: r }))
      .catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (msg && msg.type === 'history') {
    cached(`h|${msg.payload.host}|${msg.payload.title}`, 30 * 60 * 1000, () => loadHistory(msg.payload))
      .then((r) => sendResponse({ ok: true, history: r }))
      .catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (msg && msg.type === 'openMap') {
    // Must run synchronously inside the click's user gesture.
    if (sender.tab) chrome.sidePanel.open({ tabId: sender.tab.id }).catch(() => chrome.sidePanel.open({ windowId: sender.tab.windowId }).catch(() => {}));
    return false;
  }
  if (msg && msg.type === 'talk') {
    cached(`t|${msg.payload.host}|${msg.payload.title}`, 10 * 60 * 1000, () => loadTalk(msg.payload))
      .then((r) => sendResponse({ ok: true, talk: r }))
      .catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (msg && msg.type === 'rerank') {
    ensureOffscreen()
      .then(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'rerank', claim: msg.claim, passages: msg.passages }))
      .then((r) => sendResponse(r || { ok: false, error: 'no answer' }), (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg && msg.type === 'readCitation') {
    readCitation(msg.src)
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, error: String(e && e.message || e), tried: [] }));
    return true;
  }
  if (msg && msg.type === 'clearSaved') {
    clearSaved().then(() => sendResponse({ ok: true }), (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg && msg.type === 'grantSources') {
    chrome.tabs.create({ url: chrome.runtime.getURL('grant.html') });
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

// ---------- Talk page activity ----------
// Recent talk page edits, grouped by the discussion they were in ("/* Section */" in the edit summary).
// Words that point to an argument about content. Plain "source", "cite" or "claim" are left out: they match routine threads.
const FACT_RX = /disput|inaccura|incorrect|\bwrong\b|mistake|\bfalse\b|misleading|misrepresent|\bpov\b|neutral|\bbias|undue|unreliable|reliability|citation needed|fact.?check|factual|contradict|outdated|hoax|fringe|original research|\bsynth|verif|accuracy|propaganda|cherry.?pick/i;
async function loadTalk({ host, title }) {
  const api = `https://${host}/w/api.php`;
  const since = new Date(Date.now() - 30 * 86400e3).toISOString();
  const q = await mw(api, { action: 'query', titles: `Talk:${title}`, prop: 'revisions|info', rvprop: 'timestamp|user|comment', rvlimit: '200', rvend: since });
  const page = q?.query?.pages?.[0];
  if (!page || page.missing) return { exists: false, edits: 0, editors: 0, threads: [] };
  const revs = (page.revisions || []).filter((r) => Date.parse(r.timestamp) >= Date.parse(since));
  const threads = new Map();
  for (const r of revs) {
    const m = (r.comment || '').match(/\/\*\s*(.+?)\s*\*\//);
    const name = m ? m[1] : /new section/i.test(r.comment || '') ? (r.comment || '').replace(/^.*?new section[:\s]*/i, '') : null;
    if (!name) continue;
    const t = threads.get(name) || { name, edits: 0, users: new Set(), last: r.timestamp };
    t.edits++;
    t.users.add(r.user);
    if (r.timestamp > t.last) t.last = r.timestamp;
    threads.set(name, t);
  }
  const list = [...threads.values()]
    .map((t) => ({ name: t.name, edits: t.edits, users: t.users.size, last: t.last, fact: FACT_RX.test(t.name), url: `https://${host}/wiki/Talk:${encodeURIComponent(title.replace(/ /g, '_'))}#${encodeURIComponent(t.name.replace(/ /g, '_'))}` }))
    .sort((a, b) => (b.fact - a.fact) || (b.last > a.last ? 1 : -1));
  return {
    exists: true,
    edits: revs.length,
    editors: new Set(revs.map((r) => r.user)).size,
    // Fact threads sort first, so keeping at least that many means every counted debate is listed.
    threads: list.slice(0, Math.max(8, list.filter((t) => t.fact).length)),
    factThreads: list.filter((t) => t.fact && t.users >= 2).length,
    url: `https://${host}/wiki/Talk:${encodeURIComponent(title.replace(/ /g, '_'))}`
  };
}

// ---------- Reading cited sources ----------
// Done in an offscreen document (it can parse HTML and run pdf.js). What was read is saved on this computer
// (IndexedDB) for 30 days, so reopening an article or checking another sentence doesn't download a source again.
// Failed downloads are kept for a day only, in case the site was briefly down.
let offscreenReady = null;
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument?.()) return;
  if (!offscreenReady) {
    offscreenReady = chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['DOM_PARSER', 'WORKERS'], justification: 'Read the text of cited web pages and PDFs to check them against Wikipedia sentences.' })
      .catch((e) => { if (!/single offscreen|already/i.test(String(e))) throw e; })
      .finally(() => { offscreenReady = null; });
  }
  await offscreenReady;
}

const SOURCE_TTL = 30 * 86400e3, SOURCE_FAIL_TTL = 86400e3, SOURCE_MAX = 1500;
const sourceMem = new Map();
let dbP = null;
function sourceDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbP) {
    dbP = new Promise((resolve) => {
      const req = indexedDB.open('wikicheck-sources', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('s', { keyPath: 'k' }).createIndex('t', 't');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  }
  return dbP;
}
function idb(store, mode, fn) {
  return sourceDb().then((db) => db && new Promise((resolve) => {
    const tx = db.transaction(store, mode);
    const r = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(r && 'result' in r ? r.result : true);
    tx.onerror = tx.onabort = () => resolve(null);
  })).catch(() => null);
}
async function sourceGet(k) {
  const e = sourceMem.get(k) || await idb('s', 'readonly', (st) => st.get(k));
  if (!e) return null;
  if (Date.now() - e.t > (e.v.ok ? SOURCE_TTL : SOURCE_FAIL_TTL)) return null;
  sourceMem.set(k, e);
  if (sourceMem.size > 80) sourceMem.delete(sourceMem.keys().next().value);
  return e.v;
}
let sourcePuts = 0;
function sourcePut(k, v) {
  const e = { k, t: Date.now(), v };
  sourceMem.set(k, e);
  if (sourceMem.size > 80) sourceMem.delete(sourceMem.keys().next().value);
  idb('s', 'readwrite', (st) => st.put(e));
  if (++sourcePuts % 50 === 1) pruneSources();
}
// Keeps the newest SOURCE_MAX sources.
function pruneSources() {
  idb('s', 'readwrite', (st) => {
    const count = st.count();
    count.onsuccess = () => {
      let extra = count.result - SOURCE_MAX;
      if (extra <= 0) return;
      st.index('t').openCursor().onsuccess = (ev) => {
        const c = ev.target.result;
        if (!c || extra-- <= 0) return;
        c.delete();
        c.continue();
      };
    };
  });
}
async function clearSaved() {
  sourceMem.clear();
  await idb('s', 'readwrite', (st) => st.clear());
  const all = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('checks|')));
}

// Version of what the reader keeps from a page. Raising it makes saved sources be read again.
// 2: drops code, settings and other articles' teasers from a page's embedded data (2.9.1).
// 3: links that redirect to the site's homepage and cookie walls count as dead, so the archived copy is read instead;
//    other-story boxes and link lists are dropped from pages (2.9.2).
const READER = 3;
async function readCitation(src) {
  const granted = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  if (!granted) return { ok: false, needPermission: true, tried: [] };
  const key = JSON.stringify([READER, src.direct, src.archived, src.ids, src.doi, src.pmc]);
  const hit = await sourceGet(key);
  if (hit) return { ...hit, saved: true };
  await ensureOffscreen();
  const v = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'readCitation', src });
  // Don't keep failures caused by this computer being offline.
  if (v && (v.ok || ((v.tried || []).length && navigator.onLine !== false))) sourcePut(key, v);
  return v || { ok: false, tried: [] };
}

// ---------- Wikipedia:Reliable sources/Perennial sources (WP:RSP) ----------
// Parsed from the English Wikipedia list and cached for a week. Statuses: gr = generally reliable,
// nc = no consensus, gu = generally unreliable, d = deprecated, b = blacklisted, m = mixed.
const RSP_TTL = 7 * 86400e3, RSP_RETRY = 3600e3;
let rspMem = null;
let rspLoading = null; // one download at a time, shared by every tab that asks
let rspFailedAt = 0;
// After a failed download, the last list that worked is used (however old) and no new download is tried for an
// hour, so a change to the list's format or an outage doesn't make every article download it again.
async function loadRSP() {
  if (rspMem && Date.now() - rspMem.t < RSP_TTL) return rspMem.data;
  const stored = (await chrome.storage.local.get('rsp')).rsp;
  const usable = stored && stored.v === 1 && stored.data ? stored : null;
  if (usable && Date.now() - usable.t < RSP_TTL) { rspMem = usable; return usable.data; }
  const failedAt = Math.max(rspFailedAt, (await chrome.storage.local.get('rspFailedAt')).rspFailedAt || 0);
  if (Date.now() - failedAt < RSP_RETRY) {
    if (usable) return usable.data;
    throw new Error('Could not read the reliable sources list');
  }
  rspLoading ||= downloadRSP().catch((e) => {
    rspFailedAt = Date.now();
    chrome.storage.local.set({ rspFailedAt }).catch(() => {});
    if (usable) return usable.data;
    throw e;
  }).finally(() => { rspLoading = null; });
  return rspLoading;
}
async function downloadRSP() {
  const titles = Array.from({ length: 10 }, (_, i) => `Wikipedia:Reliable sources/Perennial sources/${i + 1}`).join('|');
  const j = await mw('https://en.wikipedia.org/w/api.php', { action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', titles });
  const domains = {};
  const paths = [];
  for (const pg of j?.query?.pages || []) {
    const w = pg.revisions?.[0]?.slots?.main?.content || '';
    for (const row of w.split(/\n\|-/).slice(1)) {
      const status = (row.match(/RSPSTATUS\|(\w+)/) || row.match(/class="s-(\w+)"/) || [])[1];
      const uses = row.match(/\{\{WP:RSPUSES\|([^}]*)\}\}/);
      if (!status || !uses) continue;
      const id = (row.match(/id="([^"]+)"/) || [])[1] || '';
      const name = ((row.match(/\n\|\s*\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/) || []).slice(1).filter(Boolean).pop() || id).trim();
      for (let d of uses[1].split('|')) {
        d = d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '');
        if (!d || d.includes('=')) continue;
        const entry = { s: status, n: name, id };
        if (d.includes('/')) paths.push([d, entry]);
        else if (!domains[d]) domains[d] = entry;
      }
    }
  }
  if (Object.keys(domains).length < 100) throw new Error('Could not read the reliable sources list');
  rspMem = { t: Date.now(), v: 1, data: { domains, paths } };
  chrome.storage.local.set({ rsp: rspMem });
  return rspMem.data;
}

// ---------- Monthly stability history ----------
async function loadHistory(p) {
  const api = `https://${p.host}/w/api.php`;
  const since = new Date();
  since.setUTCMonth(since.getUTCMonth() - 11, 1);
  since.setUTCHours(0, 0, 0, 0);
  const revs = [];
  let cont = null;
  let complete = true;
  for (let page = 0; page < 3; page++) {
    const j = await mw(api, { action: 'query', titles: p.title, redirects: '1', prop: 'revisions', rvprop: 'timestamp|tags', rvlimit: '500', rvend: since.toISOString(), ...(cont || {}) });
    revs.push(...(j?.query?.pages?.[0]?.revisions || []));
    if (!j.continue) { cont = null; break; }
    cont = j.continue;
  }
  if (cont) complete = false;
  const months = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(since);
    d.setUTCMonth(since.getUTCMonth() + i);
    months.push({ key: d.toISOString().slice(0, 7), edits: 0, reverted: 0 });
  }
  const byKey = Object.fromEntries(months.map((m) => [m.key, m]));
  const oldest = revs.length ? revs[revs.length - 1].timestamp.slice(0, 7) : null;
  for (const r of revs) {
    const m = byKey[r.timestamp.slice(0, 7)];
    if (!m) continue;
    m.edits++;
    if ((r.tags || []).includes('mw-reverted')) m.reverted++;
  }
  for (const m of months) {
    m.partial = !complete && oldest && m.key <= oldest;
    // Smooth: 5% reverted -> 82, 10% -> 67, 25% -> 37, 50% -> 14.
    m.score = m.edits ? Math.round(100 * Math.exp(-4 * (m.reverted / m.edits))) : null;
  }
  return { months, complete };
}

// Network part of an analysis: page info, editors, Lift Wing scores and diffs. Started early by
// prefetch.js (at page start) so it overlaps with the page loading; analyze() then picks it up.
const HL_MAX = 60; // most diffs fetched for highlighting per page
async function fetchCore(p) {
  let tAQ = 0, tDiffs = 0;
  const recentDays = Number(p.recentDays ?? 7);
  const api = `https://${p.host}/w/api.php`;
  const lang = p.host.split('.')[0];
  const t0 = Date.now(), r0 = requestCount;
  // 1. Page info, protection, watchers, assessments, last 50 revisions with tags.
  const q = await mw(api, {
    action: 'query',
    titles: p.title,
    redirects: '1',
    prop: 'info|revisions|pageprops|pageassessments|flagged',
    inprop: 'protection|watchers',
    rvprop: 'ids|timestamp|user|userid|comment|size|tags|flags',
    rvlimit: '200',
    ppprop: 'disambiguation|wikibase_item',
    palimit: '50'
  });
  const tQ = Date.now() - t0;
  const page = q?.query?.pages?.[0];
  if (!page || page.missing || page.invalid) throw new Error('Page not found');
  if (page.ns !== 0) throw new Error('Not an article');
  const allRevs = page.revisions || [];
  const revs = allRevs.slice(0, 50); // detailed checks use the newest 50; exposure history uses all 200
  if (!revs.length) throw new Error('No revisions');
  // Article quality needs only the revision id, so it starts now, alongside the editor lookup.
  const evalRevId = p.oldid ? Number(p.oldid) : revs[0].revid;
  const aqJob = liftwing('articlequality', { rev_id: evalRevId, lang })
    .then((x) => { tAQ = Date.now() - t0; return x; })
    .then(parseArticleQuality)
    .catch(() => null);

  // 2. Info about the editors in this window.
  // The newest 50 edits come first; editors further back in the highlight window are looked up too
  // (at most 150 names), so the bot check below sees their groups.
  const named = (r) => !r.anon && !r.temp && r.user && !isTempName(r.user);
  const inWindow = (r) => recentDays > 0 && Date.now() - Date.parse(r.timestamp) < recentDays * 86400e3;
  const names = [...new Set([...revs.filter(named), ...(p.oldid ? [] : allRevs.slice(50).filter((r) => named(r) && inWindow(r)))].map((r) => r.user))].slice(0, 150);
  const users = {};
  await Promise.all(Array.from({ length: Math.ceil(names.length / 50) }, (_, i) => names.slice(i * 50, i * 50 + 50)).map(async (group) => {
    const u = await mw(api, { action: 'query', list: 'users', ususers: group.join('|'), usprop: 'editcount|groups|registration' }).catch(() => null);
    for (const x of u?.query?.users || []) users[x.name] = x;
  }));
  const tU = Date.now() - t0;
  for (const r of revs) {
    r._anon = !!(r.anon || r.temp || isTempName(r.user) || r.userhidden);
    r._user = users[r.user] || null;
    r._trusted = !r._anon && isTrustedUser(r._user);
    r._unestablished = r._anon || isUnestablished(r._user, r.timestamp);
  }

  // 3. The "unreviewed tail": newest edits not yet followed by an edit from a trusted editor.
  const now = Date.now();
  const tail = [];
  for (const r of revs) {
    if (r._trusted) break;
    if (now - Date.parse(r.timestamp) > 30 * 86400e3) break;
    tail.push(r);
    if (tail.length >= 5) break;
  }

  // Revision we are evaluating for quality (old revision if user is viewing one).
  const toScore = new Map();
  toScore.set(revs[0].revid, revs[0]);
  for (const r of tail) toScore.set(r.revid, r);

  // 4. Lift Wing revert risk for the latest edit + unreviewed tail; article quality; diff scans.
  const rrJobs = [...toScore.values()].map(async (r) => {
    r._rr = await liftwing('revertrisk-language-agnostic', { rev_id: r.revid, lang }).then(parseRevertRisk).catch(() => null);
  });
  // Edits whose added text we highlight: the unreviewed tail plus anything in the "recent" window,
  // skipping reverts (they restore old text), edits that were themselves reverted, and bots.
  const REVERTS = ['mw-rollback', 'mw-undo', 'mw-manual-revert'];
  // Looks through all 200 fetched revisions (not just the newest 50), so a busy article still
  // shows the whole window. Capped at HL_MAX diffs, fetched a few at a time.
  const eligible = p.oldid ? [] : allRevs.filter((r) => {
    if (!r.parentid) return false;
    if ((r.tags || []).some((t) => t === 'mw-reverted' || REVERTS.includes(t))) return false;
    if ((users[r.user]?.groups || []).includes('bot') || /bot$/i.test(r.user || '')) return false;
    return tail.includes(r) || (recentDays > 0 && now - Date.parse(r.timestamp) < recentDays * 86400e3);
  });
  // Back-to-back edits by the same person are fetched as one diff (fewer requests; same added text).
  // Edits in the unreviewed tail stay separate, since each one is scored on its own.
  const picked = eligible.slice(0, HL_MAX);
  const pickedSet = new Set(picked);
  const hlEdits = [];
  for (let k = 0; k < picked.length; k++) {
    const r = picked[k];
    if (tail.includes(r)) { hlEdits.push(r); continue; }
    let last = r, i = allRevs.indexOf(r);
    while (pickedSet.has(allRevs[i + 1]) && !tail.includes(allRevs[i + 1]) && allRevs[i + 1].user === r.user && allRevs[i + 1].revid === last.parentid) {
      last = allRevs[++i];
      k++;
    }
    hlEdits.push(last === r ? r : { ...r, parentid: last.parentid, _merged: true });
  }
  const diffSet = new Set([...tail.filter((r) => r.parentid), ...hlEdits]);
  const diffQueue = [...diffSet];
  const diffOne = async (r) => {
    const c = await mw(api, { action: 'compare', fromrev: String(r.parentid), torev: String(r.revid), prop: 'diff|size' }).catch(() => null);
    const html = c?.compare?.body || '';
    r._segments = extractSegments(html);
    if (!tail.includes(r)) return;
    r._scan = scanAddedText(html);
    // Blanking check uses byte sizes, which is more reliable than the diff text.
    const i = allRevs.indexOf(r);
    const prev = allRevs[i + 1];
    if (prev && prev.size > 0) {
      const delta = r.size - prev.size;
      if (delta < -2000 && -delta / prev.size > 0.3) {
        r._scan.flags.push(`removed ${Math.round((-delta / prev.size) * 100)}% of the article`);
        r._scan.severity = Math.min(1, r._scan.severity + 0.5);
      }
    }
  };
  const diffJobs = Array.from({ length: 6 }, async () => {
    while (diffQueue.length) await diffOne(diffQueue.shift());
    tDiffs = Math.max(tDiffs, Date.now() - t0);
  });
  const [aq] = await Promise.all([aqJob, ...rrJobs, ...diffJobs]);
  const steps = { tQ, tU, tAQ, tDiffs, tAll: Date.now() - t0, pre: !!p.pre };
  return { page, revs, allRevs, tail, aq, eligible, hlEdits, diffSet, now, t0, r0, steps };
}

const inflight = new Map(); // host|title|days -> { t, promise } started by a prefetch
async function prefetch(p) {
  const k = `${p.host}|${p.title}|${Number(p.recentDays ?? 7)}`;
  const old = inflight.get(k);
  if (old && Date.now() - old.t < 60e3) return;
  if (await cacheGet('seen|' + k, CACHE_TTL_MS)) return; // a saved result will be used instead
  const promise = fetchCore({ ...p, pre: true });
  const entry = { t: Date.now(), promise };
  inflight.set(k, entry);
  // A redirect resolves to another title; file the work under that one too.
  promise.then((c) => {
    const real = c.page.title;
    if (real && real !== p.title) inflight.set(`${p.host}|${real}|${Number(p.recentDays ?? 7)}`, entry);
  }).catch(() => {});
  setTimeout(() => { for (const [key, e] of inflight) if (e === entry) inflight.delete(key); }, 60e3);
}
// The network part of the last few analyses, for a minute: the page asks again once the reliable sources
// list arrives (it changes only the page signals), and that second ask shouldn't download everything again.
const coreMem = new Map(); // host|title|days|oldid -> { t, promise }
function getCore(p) {
  const k = `${p.host}|${p.title}|${Number(p.recentDays ?? 7)}`;
  const memKey = `${k}|${p.oldid || ''}`;
  const sameRev = (c) => c && (!p.revid || p.oldid || String(c.revs[0].revid) === String(p.revid));
  const mem = coreMem.get(memKey);
  const reuse = mem && !p.force && Date.now() - mem.t < 60e3;
  const promise = (async () => {
    if (reuse) {
      const c = await mem.promise.catch(() => null);
      if (sameRev(c)) return c;
    }
    const pre = inflight.get(k);
    inflight.delete(k);
    if (pre && !p.oldid && !p.force) {
      const c = await pre.promise.catch(() => null);
      // Use it only if it saw the same revision the page shows.
      if (sameRev(c)) return c;
    }
    return fetchCore(p);
  })();
  coreMem.delete(memKey);
  coreMem.set(memKey, { t: reuse ? mem.t : Date.now(), promise });
  if (coreMem.size > 8) coreMem.delete(coreMem.keys().next().value);
  promise.catch(() => { if (coreMem.get(memKey)?.promise === promise) coreMem.delete(memKey); });
  return promise;
}

async function analyze(p) {
  const recentDays = Number(p.recentDays ?? 7);
  // The page's revision id is part of the key, so a new edit always gets a fresh analysis.
  // The page signals (refs, tags, sources) are in it too, since Accuracy is computed from them.
  const key = `a|${p.host}|${p.title}|${p.oldid || p.revid || 'cur'}|${recentDays}|${hashStr(JSON.stringify(p.dom || {}))}`;
  if (!p.force) {
    const hit = await cacheGet(key, CACHE_TTL_MS);
    if (hit) return { ...hit, cached: true };
  }


  const { page, revs, allRevs, tail, aq, eligible, hlEdits, diffSet, now, t0, r0, steps } = await getCore(p);

  const result = computeScores({
    page,
    revs,
    allRevs,
    tail,
    articleQuality: aq,
    dom: p.dom || {},
    viewingOld: !!p.oldid,
    host: p.host,
    now
  });
  result.liftwingAvailable = revs[0]._rr != null || aq != null;
  result.windowEdits = eligible.length;
  // Edits in the window that aren't highlighted (bots, reverted edits and their reverts), so the panel doesn't say "no edits".
  result.windowSkipped = p.oldid || recentDays <= 0 ? 0 : allRevs.filter((r) => now - Date.parse(r.timestamp) < recentDays * 86400e3).length - eligible.length;
  result.windowCapped = eligible.length > HL_MAX;
  // 200 revisions may not reach back the whole window on very busy articles.
  const oldest = allRevs[allRevs.length - 1];
  result.windowShort = !p.oldid && recentDays > 0 && allRevs.length >= 200 && oldest && now - Date.parse(oldest.timestamp) < recentDays * 86400e3;
  const flagged = new Map(result.recentEdits.map((e) => [e.revid, e]));
  result.highlightEdits = hlEdits.map((r) => {
    const e = flagged.get(r.revid);
    const editSus = !!(e && (e.suspicious || e.watch));
    return {
      revid: r.revid,
      user: r.user,
      timestamp: r.timestamp,
      revertRisk: r._rr ?? null,
      url: `https://${p.host}/w/index.php?diff=${r.revid}&oldid=${r.parentid}`,
      segments: (r._segments || []).map((sg) => ({ ...sg, kind: editSus || segmentLooksBad(sg.text) ? 'sus' : 'recent' }))
    };
  }).filter((h) => h.segments.length);
  result.perf = { ms: Date.now() - t0, requests: requestCount - r0, diffs: diffSet.size, ...steps };
  cacheSet(key, result);
  cacheSet(`seen|${p.host}|${p.title}|${recentDays}`, 1);
  return result;
}

// Short, stable string hash (FNV-1a) for cache keys.
function hashStr(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

function mw(api, params) {
  requestCount++;
  return mwFetch(api, params, UA);
}

async function liftwing(model, body) {
  for (let i = 0; i < LIFTWING_BASES.length; i++) {
    const idx = (liftwingBaseIdx + i) % LIFTWING_BASES.length;
    try {
      requestCount++;
      const res = await fetch(`${LIFTWING_BASES[idx]}${model}:predict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Api-User-Agent': UA },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000)
      });
      if (res.status === 404 || res.status === 410 || res.status >= 500) continue; // try next route
      if (!res.ok) throw new Error(`Lift Wing ${res.status}`);
      liftwingBaseIdx = idx;
      return await res.json();
    } catch (e) {
      if (i === LIFTWING_BASES.length - 1) throw e;
    }
  }
  throw new Error('Lift Wing unavailable');
}

function parseRevertRisk(j) {
  const p = j?.output?.probabilities;
  if (p && typeof p.true === 'number') return p.true;
  return null;
}

function parseArticleQuality(j) {
  // Language-agnostic model: { score: 0..1, ... }
  if (typeof j?.score === 'number') return { score: j.score };
  if (typeof j?.output?.score === 'number') return { score: j.output.score };
  return null;
}
