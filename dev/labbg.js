// Development only: measurement lab for the Accuracy and Reliability scores. Imported by background.js
// while tuning; remove the import (and this file, lab.js) before a store release.
import { computeScores, exposureStats } from './scoring.js';

const API = 'https://en.wikipedia.org/w/api.php';
async function mw(params) {
  const url = new URL(API);
  for (const [k, v] of Object.entries({ format: 'json', formatversion: '2', origin: '*', ...params })) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { 'Api-User-Agent': 'WikiCheck-lab/1.0' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error('api ' + res.status);
  return res.json();
}
async function articleQuality(revid) {
  const res = await fetch('https://api.wikimedia.org/service/lw/inference/v1/models/articlequality:predict', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rev_id: revid, lang: 'en' }), signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) return null;
  const j = await res.json();
  return typeof j?.score === 'number' ? { score: j.score } : typeof j?.output?.score === 'number' ? { score: j.output.score } : null;
}
const isAnon = (r) => !!(r.anon || r.temp || /^~\d{4}-/.test(r.user || '') || /^[\d.:a-f]+$/i.test(r.user || ''));

// Accuracy: page signals come from the lab page (parsed HTML); the grade is the label and is NOT given to the score.
async function labAcc({ title, dom }) {
  const q = await mw({ action: 'query', titles: title, prop: 'info|revisions|pageassessments', inprop: 'protection|watchers', rvprop: 'ids|timestamp', rvlimit: '1', palimit: '50' });
  const page = q?.query?.pages?.[0];
  if (!page || page.missing) return null;
  const label = gradeOf(page);
  const aq = await articleQuality(page.revisions[0].revid).catch(() => null);
  const now = Date.now();
  const base = { page: { ...page, pageassessments: undefined }, revs: page.revisions, allRevs: page.revisions, tail: [], dom, viewingOld: false, host: 'en.wikipedia.org', now };
  const noModel = computeScores({ ...base, articleQuality: null });
  const withModel = computeScores({ ...base, articleQuality: aq });
  return { title, label, aq: aq?.score ?? null, accNoModel: noModel.accuracy, accWithModel: withModel.accuracy, dom };
}
function gradeOf(page) {
  const counts = {};
  for (const v of Object.values(page.pageassessments || {})) { const c = String(v.class || '').toLowerCase(); if (c) counts[c] = (counts[c] || 0) + 1; }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

// Reliability: score the article as it stood DAYS_BACK days ago, then see what happened in the next 30 days.
const DAYS_BACK = 45;
async function labRel({ title }) {
  const now = Date.now();
  const T = now - DAYS_BACK * 86400e3;
  const revs = [];
  let cont = null;
  for (let i = 0; i < 4; i++) {
    const j = await mw({ action: 'query', titles: title, prop: 'revisions|info', inprop: 'protection|watchers', rvprop: 'ids|timestamp|user|size|tags|flags', rvlimit: '500', rvend: new Date(now - 420 * 86400e3).toISOString(), ...(cont || {}) });
    const p = j?.query?.pages?.[0];
    if (!p || p.missing) return null;
    revs.push(...(p.revisions || []));
    if (!revs.page) revs.page = p;
    if (!j.continue) break;
    cont = j.continue;
  }
  const page = revs.page;
  const before = revs.filter((r) => Date.parse(r.timestamp) < T);
  if (!before.length) return null;
  const win = revs.filter((r) => { const t = Date.parse(r.timestamp); return t >= T && t < T + 30 * 86400e3; });
  for (const r of before) { r._anon = isAnon(r); r._unestablished = r._anon; }
  const asOf = computeScores({ page, revs: before.slice(0, 50), allRevs: before.slice(0, 200), tail: [], articleQuality: null, dom: {}, viewingOld: false, host: 'en.wikipedia.org', now: T });
  const expB = exposureStats(before.slice(0, 200), T);
  // What happened next: time showing later-reverted content, and how many reverted edits (anonymous counted fully).
  const after = exposureStats(win.length ? win : [], T + 30 * 86400e3);
  const revertedAnon = win.filter((r) => (r.tags || []).includes('mw-reverted') && isAnon(r)).length;
  const reverted = win.filter((r) => (r.tags || []).includes('mw-reverted')).length;
  const protNow = (page.protection || []).some((p) => p.type === 'edit' && p.level !== '*');
  return {
    title, rel: asOf.reliability,
    f: { share: expB.share, per30: expB.revertedPer30, edits: expB.edits, days: expB.days, anonFrac: before.slice(0, 50).filter((r) => r._anon).length / Math.min(50, before.length),
      editsPer30: before.filter((r) => Date.parse(r.timestamp) > T - 90 * 86400e3).length / 3, prot: protNow ? 1 : 0, watchers: page.watchers ?? -1 },
    y: { share: win.length ? after.share : 0, reverted, revertedAnon, edits: win.length }
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !/^lab(Acc|Rel)$/.test(msg.type)) return false;
  (msg.type === 'labAcc' ? labAcc(msg) : labRel(msg)).then((r) => sendResponse({ ok: true, r }), (e) => sendResponse({ ok: false, error: String(e) }));
  return true;
});
