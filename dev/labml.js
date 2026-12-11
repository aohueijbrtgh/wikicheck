// Development only: a bridge so a test page opened with #wikicheck-ml can read sources, cut them into passages
// and score passages with any on-device model. Remove before a store release.
(() => {
  if (!location.hash.startsWith('#wikicheck-ml')) return;
  const M = globalThis.WikiCheckMatch;
  const preps = new Map();
  const send = (msg) => new Promise((res) => chrome.runtime.sendMessage(msg, (r) => res(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : r)));
  async function cites(title, k) {
    const r = await fetch(`/w/api.php?action=parse&page=${encodeURIComponent(title)}&prop=text&format=json&formatversion=2&redirects=1`);
    const j = await r.json();
    const doc = new DOMParser().parseFromString(`<div class="mw-parser-output">${j.parse.text}</div>`, 'text/html');
    const sups = [...doc.querySelectorAll('p sup.reference')].filter((s) => !s.closest('ol.references, .reflist, table'));
    const items = [], seen = new Set();
    for (const sup of sups) {
      const li = M.refItem(sup);
      if (!li || seen.has(li)) continue;
      const src = M.sourcesOf(li);
      if (!(src.direct.length || src.archived.length || src.doi || src.pmc || src.ids.length)) continue;
      const c = M.claimFor(sup);
      if (!c || c.claim.length < 30) continue;
      seen.add(li);
      items.push({ title, claim: c.claim, src, key: JSON.stringify([src.direct, src.doi, src.pmc, src.archived]), ref: li.textContent.replace(/\s+/g, ' ').slice(0, 200) });
    }
    const step = Math.max(1, Math.floor(items.length / k));
    return items.filter((_, i) => i % step === 0).slice(0, k);
  }
  // Every sentence with all of its citations (sources judged together).
  async function claims(title, k) {
    const r = await fetch(`/w/api.php?action=parse&page=${encodeURIComponent(title)}&prop=text&format=json&formatversion=2&redirects=1`);
    const j = await r.json();
    const doc = new DOMParser().parseFromString(`<div class="mw-parser-output">${j.parse.text}</div>`, 'text/html');
    const sups = [...doc.querySelectorAll('p sup.reference')].filter((s) => !s.closest('ol.references, .reflist, table'));
    const groups = new Map();
    for (const sup of sups) {
      const c = M.claimFor(sup);
      if (!c || c.claim.length < 30) continue;
      const li = M.refItem(sup);
      if (!li) continue;
      const block = sup.closest('p');
      const key = c.claim;
      if (!groups.has(key)) groups.set(key, { title, claim: c.claim, srcs: [], keys: [], labels: [] });
      const g = groups.get(key);
      const src = M.sourcesOf(li);
      const sk = JSON.stringify([src.direct, src.doi, src.pmc, src.archived]);
      if (g.keys.includes(sk)) continue;
      g.keys.push(sk); g.srcs.push(src); g.labels.push(sup.textContent.trim()); void block;
    }
    const all = [...groups.values()];
    const step = Math.max(1, Math.floor(all.length / k));
    return all.filter((_, i) => i % step === 0).slice(0, k);
  }
  const ai = (claim, passages) => send({ type: 'rerank', claim, passages, which: ['cos'] });
  const ops = {
    claims: (d) => claims(d.title, d.k || 12),
    judge: async (d) => {
      const sources = d.tids.filter((t) => preps.has(t)).map((t) => ({ id: t, read: { kind: d.kinds?.[t] || 'html' }, prep: preps.get(t) }));
      if (!sources.length) return { ok: false };
      const j = await globalThis.WikiCheckClaim.judge(d.claim, sources, d.noAI ? null : ai);
      return { ok: true, score: j.score, whole: j.bestWhole.score, parts: j.parts.map((p) => [p.text, +p.score.toFixed(3), p.src.id]), useParts: j.useParts, cls: j.v.cls, nParts: globalThis.WikiCheckClaim.splitClaim(d.claim).length };
    },
    cites: (d) => cites(d.title, d.k || 12),
    read: (d) => send({ type: 'readCitation', src: d.src }),
    prep: (d) => { const p = M.prepare(d.text); preps.set(d.tid, p); return { prose: p.prose, n: p.sents.length }; },
    sents: (d) => preps.get(d.tid).sents.map((s) => s.text),
    cands: (d) => { const m = M.match(d.claim, preps.get(d.tid), d.opts || { topK: 6 }); return { score: m.score, coverage: m.coverage, prose: m.prose, candidates: (m.candidates || []).map((c) => ({ i: c.i, len: c.len, s: c.score, text: c.text })) }; },
    model: (d) => send({ type: 'labScore', spec: d.spec })
  };
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.wcLab !== 'req') return;
    Promise.resolve().then(() => ops[e.data.op](e.data)).then((res) => window.postMessage({ wcLab: 'res', id: e.data.id, res }, '*'),
      (err) => window.postMessage({ wcLab: 'res', id: e.data.id, res: { ok: false, error: String(err) } }, '*'));
  });
  document.documentElement.dataset.wcMl = 'ready';
})();
