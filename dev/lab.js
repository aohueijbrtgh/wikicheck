// Development only: runs the score measurements when a Wikipedia page is opened with #wikicheck-lab-acc or
// #wikicheck-lab-rel. Results go into a hidden <pre id="wc-lab-out">. Remove before a store release.
(() => {
  const mode = (location.hash.match(/^#wikicheck-lab-(acc|rel)/) || [])[1];
  if (!mode) return;
  const params = new URLSearchParams(location.hash.split('&').slice(1).join('&'));
  const N = +(params.get('n') || 40);
  const status = (t) => { document.documentElement.dataset.wcLab = t; };
  const api = async (p) => (await fetch('/w/api.php?' + new URLSearchParams({ format: 'json', formatversion: '2', ...p }))).json();
  const send = (msg) => new Promise((res) => chrome.runtime.sendMessage(msg, (r) => res(chrome.runtime.lastError ? null : r)));
  const LETTERS = 'ABCDEFGHIJKLMNOPRSTW';
  // Featured and Good articles from their categories; everything else from random articles (graded by WikiProjects).
  async function sampleCat(cat, n) {
    const out = new Set();
    for (let tries = 0; out.size < n && tries < 15; tries++) {
      const letter = LETTERS[Math.floor(Math.random() * LETTERS.length)] + 'aeiou'[Math.floor(Math.random() * 5)];
      const j = await api({ action: 'query', list: 'categorymembers', cmtitle: cat, cmlimit: '6', cmnamespace: '0', cmstartsortkeyprefix: letter });
      for (const m of j?.query?.categorymembers || []) out.add(m.title);
    }
    return [...out].slice(0, n);
  }
  async function sampleRandom(n) {
    const out = new Set();
    while (out.size < n) {
      const r = await api({ action: 'query', list: 'random', rnnamespace: '0', rnlimit: '50' });
      for (const m of r?.query?.random || []) out.add(m.title);
    }
    return [...out].slice(0, n);
  }
  async function pool(items, k, fn) {
    const q = [...items];
    let done = 0;
    const res = [];
    await Promise.all(Array.from({ length: k }, async () => { while (q.length) { const it = q.shift(); try { const r = await fn(it); if (r) res.push(r); } catch (e) { console.warn(e); } status(`${++done} of ${items.length}`); } }));
    return res;
  }
  async function runAcc() {
    const rsp = (await send({ type: 'rsp' }))?.rsp;
    const titles = [];
    titles.push(...await sampleCat('Category:Featured articles', N), ...await sampleCat('Category:Good articles', N), ...await sampleRandom(N * 4));
    return pool(titles, 4, async (title) => {
      const j = await api({ action: 'parse', page: title, prop: 'text', redirects: '1' });
      const doc = new DOMParser().parseFromString(`<div class="mw-parser-output">${j.parse.text}</div>`, 'text/html');
      const root = doc.querySelector('.mw-parser-output');
      const dom = globalThis.WikiCheckDomSignals(root);
      if (rsp) { const s = WikiCheckSources.check(root, rsp); dom.sources = { checked: s.checked, good: s.good, bad: s.bad, deprecated: s.deprecated }; }
      return (await send({ type: 'labAcc', title, dom }))?.r;
    });
  }
  async function runRel() {
    const titles = new Set();
    // Well-known topics (they attract most vandalism), Featured and Good articles, and random articles.
    const v = await api({ action: 'query', prop: 'links', titles: 'Wikipedia:Vital articles', pllimit: 'max', plnamespace: '0' });
    const vital = (v?.query?.pages?.[0]?.links || []).map((l) => l.title).sort(() => Math.random() - 0.5);
    for (const t of vital.slice(0, N * 2)) titles.add(t);
    for (const t of await sampleCat('Category:Good articles', N)) titles.add(t);
    for (const t of await sampleCat('Category:Featured articles', N)) titles.add(t);
    for (const t of await sampleRandom(N)) titles.add(t);
    return pool([...titles], 4, async (title) => (await send({ type: 'labRel', title }))?.r);
  }
  setTimeout(async () => {
    try {
      const rows = mode === 'acc' ? await runAcc() : await runRel();
      const out = document.createElement('pre');
      out.id = 'wc-lab-out';
      out.hidden = true;
      out.textContent = JSON.stringify(rows);
      document.body.appendChild(out);
      status('done ' + rows.length);
    } catch (e) { status('error ' + e); }
  }, 300);
})();
