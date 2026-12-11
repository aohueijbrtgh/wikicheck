// Test harness for the source checker. Not used by the extension itself.
import { readCitation } from './extract.js';

const M = globalThis.WikiCheckMatch;
const V1 = globalThis.WikiCheckMatchV1;
const $ = (id) => document.getElementById(id);
const DEFAULT = ['Coffee', 'Jupiter', 'Barack Obama', 'COVID-19 pandemic', 'Climate change', 'Python (programming language)', 'The Beatles',
  'Eiffel Tower', 'Photosynthesis', 'Bitcoin', 'Taylor Swift', 'Roman Empire', 'Albert Einstein', 'Amazon rainforest', 'Tesla, Inc.'];
$('arts').value = DEFAULT.join('\n');

async function articleCites(title, k) {
  const r = await fetch(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(title)}&prop=text&format=json&formatversion=2&redirects=1`);
  const j = await r.json();
  const doc = new DOMParser().parseFromString(`<div class="mw-parser-output">${j.parse.text}</div>`, 'text/html');
  const sups = [...doc.querySelectorAll('p sup.reference')].filter((s) => !s.closest('ol.references, .reflist, table'));
  const items = [];
  const seenLi = new Set();
  for (const sup of sups) {
    const li = M.refItem(sup);
    if (!li || seenLi.has(li)) continue;
    const src = M.sourcesOf(li);
    if (!(src.direct.length || src.archived.length || src.doi || src.pmc || src.ids.length)) continue;
    const c = M.claimFor(sup);
    if (!c || c.claim.length < 30) continue;
    seenLi.add(li);
    items.push({ title, claim: c.claim, src, key: JSON.stringify([src.direct, src.doi, src.pmc, src.archived]) });
  }
  // Spread the sample across the article.
  const step = Math.max(1, Math.floor(items.length / k));
  return items.filter((_, i) => i % step === 0).slice(0, k);
}

function auc(pos, neg) {
  let s = 0;
  for (const p of pos) for (const n of neg) s += p > n ? 1 : p === n ? 0.5 : 0;
  return pos.length && neg.length ? s / (pos.length * neg.length) : NaN;
}
const pct = (x) => (100 * x).toFixed(1) + '%';

async function run() {
  const titles = $('arts').value.split('\n').map((s) => s.trim()).filter(Boolean);
  const k = +$('k').value;
  const all = [];
  for (const t of titles) {
    $('status').textContent = `Collecting citations from ${t}…`;
    try { all.push(...await articleCites(t, k)); } catch (e) { console.warn(t, e); }
  }
  // Read every source, six at a time.
  let done = 0;
  const queue = [...all];
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length) {
      const it = queue.shift();
      const t0 = Date.now();
      try { it.read = await readCitation(it.src); } catch (e) { it.read = { ok: false, tried: [{ why: String(e) }] }; }
      it.ms = Date.now() - t0;
      $('status').textContent = `Read ${++done} of ${all.length} sources…`;
    }
  }));
  // Old reader: only HTML from the cited URL or the archive link in the citation.
  const how = (r) => !r.ok ? 'failed' : r.kind === 'abstract' ? 'abstract' : r.kind === 'pdf' ? 'pdf' : /Europe PMC/.test(r.note || '') ? 'pmc' : /open-access/.test(r.note || '') ? 'oa' : /Wayback/.test(r.note || '') ? 'wayback' : /archived/.test(r.note || '') ? 'archive-link' : 'page';
  const readable = all.filter((it) => it.read.ok);
  const byHow = {};
  for (const it of all) { const h = how(it.read); byHow[h] = (byHow[h] || 0) + 1; }
  const oldReadable = all.filter((it) => ['page', 'archive-link'].includes(how(it.read))).length;

  // Pairs: each sentence with its own source (positive) and with another source in the same article (negative).
  const pairs = [];
  const byArt = new Map();
  for (const it of readable) { if (!byArt.has(it.title)) byArt.set(it.title, []); byArt.get(it.title).push(it); }
  for (const list of byArt.values()) {
    list.forEach((it, i) => {
      pairs.push({ label: 1, claim: it.claim, read: it.read, it });
      const other = list[(i + Math.ceil(list.length / 2)) % list.length];
      if (other !== it && other.key !== it.key) pairs.push({ label: 0, claim: other.claim, read: it.read, it });
    });
  }
  for (const p of pairs) {
    p.m2 = M.match(p.claim, p.read.text);
    p.v2 = M.verdict(p.m2, p.read.kind);
    p.m1 = V1.match(p.claim, p.read.text);
    p.v1 = V1.verdict(p.m1);
  }
  const pos = pairs.filter((p) => p.label === 1), neg = pairs.filter((p) => p.label === 0);
  const rate = (list, f) => list.length ? list.filter(f).length / list.length : 0;
  const tune = [];
  for (let g = 0.4; g <= 0.85; g += 0.02) {
    const tpr = rate(pos, (p) => p.m2.score >= g && !p.m2.missingNums.length), fpr = rate(neg, (p) => p.m2.score >= g && !p.m2.missingNums.length);
    tune.push({ g: +g.toFixed(2), tpr, fpr });
  }
  const res = {
    articles: titles.length, citations: all.length,
    reading: { readable: readable.length, rate: pct(readable.length / all.length), oldReaderWouldRead: oldReadable, oldRate: pct(oldReadable / all.length), byHow },
    pairs: { positives: pos.length, negatives: neg.length },
    v1: {
      auc: auc(pos.map((p) => p.m1.coverage), neg.map((p) => p.m1.coverage)).toFixed(3),
      posFound: pct(rate(pos, (p) => p.v1.cls === 'good')), negFound: pct(rate(neg, (p) => p.v1.cls === 'good')),
      posNotFound: pct(rate(pos, (p) => p.v1.cls === 'bad')), negNotFound: pct(rate(neg, (p) => p.v1.cls === 'bad'))
    },
    v2: {
      auc: auc(pos.map((p) => p.m2.score), neg.map((p) => p.m2.score)).toFixed(3),
      posFound: pct(rate(pos, (p) => p.v2.cls === 'good')), negFound: pct(rate(neg, (p) => p.v2.cls === 'good')),
      posNotFound: pct(rate(pos, (p) => p.v2.cls === 'bad')), negNotFound: pct(rate(neg, (p) => p.v2.cls === 'bad')),
      posMid: pct(rate(pos, (p) => p.v2.cls === 'mid')), negMid: pct(rate(neg, (p) => p.v2.cls === 'mid'))
    },
    tune: tune.map((t) => `${t.g}: found ${pct(t.tpr)} of real pairs, ${pct(t.fpr)} of wrong pairs`),
    medianMs: all.map((a) => a.ms).sort((a, b) => a - b)[Math.floor(all.length / 2)]
  };
  window.__eval = { res, pairs, all };
  $('summary').textContent = JSON.stringify(res, null, 2);
  $('status').textContent = 'Done.';
  // Lowest-scoring real pairs, for reading by hand.
  const worst = pos.slice().sort((a, b) => a.m2.score - b.m2.score).slice(0, 40);
  $('detail').innerHTML = '<h2>Real pairs with the lowest scores</h2><table><tr><th>score</th><th>claim</th><th>best passage</th><th>source</th></tr>' +
    worst.map((p) => `<tr><td>${p.m2.score.toFixed(2)}</td><td>${p.claim.replace(/</g, '&lt;')}</td><td>${p.m2.excerpt.slice(0, 300).replace(/</g, '&lt;')}</td><td>${(p.read.url || '').replace(/</g, '&lt;')} ${p.read.kind} ${p.read.words}w</td></tr>`).join('') + '</table>';
}
$('go').onclick = run;
if (location.hash === '#auto') run();
