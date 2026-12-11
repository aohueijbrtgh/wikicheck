// Development only: source-checker test run, started by opening a Wikipedia page with #wikicheck-eval.
(() => {
  if (!location.hash.startsWith('#wikicheck-eval')) return;
// Test harness for the source checker. Not used by the extension itself.

const M = globalThis.WikiCheckMatch;
const V1 = globalThis.WikiCheckMatchV1;

const DEFAULT = ['Coffee', 'Jupiter', 'Barack Obama', 'COVID-19 pandemic', 'Climate change', 'Python (programming language)', 'The Beatles',
  'Eiffel Tower', 'Photosynthesis', 'Bitcoin', 'Taylor Swift', 'Roman Empire', 'Albert Einstein', 'Amazon rainforest', 'Tesla, Inc.'];

async function articleCites(title, k) {
  const r = await fetch(`/w/api.php?action=parse&page=${encodeURIComponent(title)}&prop=text&format=json&formatversion=2&redirects=1`);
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

const status = (t) => { document.documentElement.dataset.wcEvalStatus = t; };
const readCitation = (src) => new Promise((resolve) => chrome.runtime.sendMessage({ type: 'readCitation', src }, (r) => resolve(chrome.runtime.lastError ? { ok: false, tried: [{ why: chrome.runtime.lastError.message }] } : r)));
async function run(titles, k) {
  const all = [];
  for (const t of titles) {
    status(`Collecting citations from ${t}…`);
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
      status(`Read ${++done} of ${all.length} sources…`);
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
  for (const it of readable) it.prep = M.prepare(it.read.text);
  for (const p of pairs) {
    p.m2 = M.match(p.claim, p.it.prep);
    p.v2 = M.verdict(p.m2, p.read.kind);
    p.m1 = V1.match(p.claim, p.read.text);
    p.v1 = V1.verdict(p.m1);
  }
  const pos = pairs.filter((p) => p.label === 1), neg = pairs.filter((p) => p.label === 0);

  const base = { specFloor: 1, phraseW: 0, pen2: 1, pen3: 1, maxWin: 3, docW: 0 };
  const feats = pairs.map((p) => {
    const m = M.match(p.claim, p.it.prep, base);
    const nt = m.terms.filter((t) => t.kind === 'num').length;
    return [p.label, +m.coverage.toFixed(3), +m.phrase.toFixed(3), +m.docCoverage.toFixed(3), +p.m2.score.toFixed(3), +p.m1.coverage.toFixed(3), nt, m.numsInPassage.length, m.missingNums.length, m.namesMissing.length, +m.total.toFixed(1), m.terms.length, p.read.kind === 'abstract' ? 1 : 0, Math.round(Math.log2(m.sentences + 1))];
  });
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
      posMid: pct(rate(pos, (p) => p.v2.cls === 'mid')), negMid: pct(rate(neg, (p) => p.v2.cls === 'mid')),
      posUnk: pct(rate(pos, (p) => p.v2.cls === 'unk')), negUnk: pct(rate(neg, (p) => p.v2.cls === 'unk'))
    },
    tune: tune.map((t) => `${t.g}: found ${pct(t.tpr)} of real pairs, ${pct(t.fpr)} of wrong pairs`),
    medianMs: all.map((a) => a.ms).sort((a, b) => a - b)[Math.floor(all.length / 2)]
  };
  const worst = pos.slice().sort((a, b) => a.m2.score - b.m2.score).slice(0, 25).map((p) => ({ s: +p.m2.score.toFixed(2), claim: p.claim.slice(0, 220), passage: p.m2.excerpt.slice(0, 260), kind: p.read.kind, words: p.read.words }));
  const falsePos = neg.filter((p) => p.v2.cls === 'good').map((p) => ({ s: +p.m2.score.toFixed(2), claim: p.claim.slice(0, 200), passage: p.m2.excerpt.slice(0, 220) }));
  const fails = all.filter((a) => !a.read.ok).map((a) => (a.read.tried || []).map((t) => (t.why || '')).join(' / ').slice(0, 120));
  const features = pairs.map((p) => [p.label, +p.m2.score.toFixed(3), +p.m2.coverage.toFixed(3), +p.m2.phrase.toFixed(3), p.m2.missingNums.length, p.m2.terms.filter((t) => t.kind === 'num').length, +p.m1.coverage.toFixed(3), p.read.kind]);
  // On-device model features: re-read the best lexical passages with a cross-encoder and sentence embeddings.
  const ml = [];
  if (params.get('ml')) {
    const rerank = (claim, passages) => new Promise((resolve) => chrome.runtime.sendMessage({ type: 'rerank', claim, passages }, (r) => resolve(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : r)));
    let n = 0, msTot = 0;
    for (const p of pairs) {
      const m = M.match(p.claim, p.it.prep, { topK: 6 });
      const passages = (m.candidates || []).map((c) => c.text.slice(0, 1200));
      let r = { ok: true, cross: [], cos: [] };
      if (passages.length) r = await rerank(p.claim, passages);
      if (!r.ok) { status('model error ' + r.error); ml.push(null); continue; }
      msTot += r.ms || 0;
      const best = (arr) => arr && arr.length ? Math.max(...arr) : -99;
      ml.push([p.label, p.it.title, +m.score.toFixed(3), +m.coverage.toFixed(3), +best(r.cross).toFixed(3), +best(r.cos).toFixed(3), r.cross?.[0] ?? -99, m.prose, p.read.kind, passages.length]);
      status(`Model ${++n} of ${pairs.length} (${Math.round(msTot / n)} ms each)`);
    }
  }
  const out = document.createElement('pre');
  out.id = 'wc-eval-out';
  out.hidden = true;
  out.textContent = JSON.stringify({ res, feats, ml, worst, falsePos, fails, features });
  document.body.appendChild(out);
  // The texts and claims, so scoring changes can be tried in the page without re-reading every source.
  const corpus = document.createElement('pre');
  corpus.id = 'wc-eval-corpus';
  corpus.hidden = true;
  corpus.textContent = JSON.stringify({ texts: readable.map((it) => ({ t: it.title, kind: it.read.kind, text: it.read.text })), pairs: pairs.map((p) => [p.label, readable.indexOf(p.it), p.claim]) });
  document.body.appendChild(corpus);
  status('done');
}
const params = new URLSearchParams(location.hash.slice(1).split('&').slice(1).join('&'));
setTimeout(() => run((params.get('arts') || DEFAULT.join('|')).split('|'), +(params.get('k') || 12)).catch((e) => status('error ' + e)), 500);

})();
