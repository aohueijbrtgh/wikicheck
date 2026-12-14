// WikiCheck claim check: hover a citation [n], click "✓ check", and WikiCheck reads every source cited for that
// sentence (web page, PDF, open-access paper or abstract, or an archived copy) and judges whether they back its
// general statement, together and part by part, with word matching plus a small on-device AI model.
// "Check all" runs it for every citation on the page and puts a ✓, ~, ✗ or ? next to each [n].
globalThis.WikiCheckVerify = (() => {
  const CONTENT = '#mw-content-text .mw-parser-output';
  const REF_AREA = 'ol.references, .reflist, .refbegin, .mw-references-wrap, .navbox';
  const M = globalThis.WikiCheckMatch;
  const VCSS = `
    :host { all: initial; }
    .pill { position: fixed; z-index: 2147483002; display: none; font: 700 11px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #36c; color: #fff; border: 0; border-radius: 10px; padding: 4px 7px; cursor: pointer; box-shadow: 0 2px 6px rgba(0,0,0,.25); }
    .pill:hover { background: #2a4b8d; }
    .card { position: fixed; z-index: 2147483003; display: none; width: 380px; max-height: 70vh; overflow: auto;
      font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #202122; background: #fff;
      border: 1px solid #c8ccd1; border-radius: 8px; box-shadow: 0 6px 22px rgba(0,0,0,.22); }
    .hd { display: flex; align-items: center; justify-content: space-between; padding: 7px 10px; font-weight: 700; font-size: 12px; background: #eaf3ff; color: #2a4b8d; }
    .hd button { all: unset; cursor: pointer; font-size: 16px; line-height: 1; padding: 0 2px; color: inherit; }
    .bd { padding: 8px 10px; }
    .lbl { font-size: 11px; color: #54595d; text-transform: uppercase; letter-spacing: .03em; margin: 8px 0 2px; }
    .lbl:first-child { margin-top: 0; }
    .claim { font-style: italic; }
    .res { margin-top: 8px; padding: 8px; border-radius: 6px; }
    .res .v { font-weight: 800; margin-bottom: 2px; }
    .good { background: #d5fdf4; color: #0b5e4a; } .mid { background: #fef6e7; color: #7a4a00; } .bad { background: #f0f1f3; color: #3a3d42; } .unk { background: #f0f1f3; color: #3a3d42; }
    .ex { margin-top: 4px; padding: 6px 8px; border-left: 3px solid #c8ccd1; background: #f8f9fa; word-wrap: break-word; }
    mark { background: #fde68a; color: inherit; padding: 0 1px; border-radius: 2px; }
    .meta { color: #54595d; font-size: 12px; margin-top: 6px; }
    .miss b { font-weight: 600; }
    a { color: #36c; text-decoration: none; } a:hover { text-decoration: underline; }
    .btn { all: unset; cursor: pointer; display: inline-block; margin-top: 8px; background: #36c; color: #fff; font-weight: 700; padding: 5px 12px; border-radius: 5px; }
    .spin { display: inline-block; width: 10px; height: 10px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: s .8s linear infinite; vertical-align: -1px; margin-right: 6px; }
    @keyframes s { to { transform: rotate(360deg); } }
    :host(.dark) .card { background: #1f2023; color: #eaecf0; border-color: #3a3d42; }
    :host(.dark) .hd { background: #1d2b45; color: #9db6f0; }
    :host(.dark) .lbl, :host(.dark) .meta { color: #a2a9b1; }
    :host(.dark) .ex { background: #2a2c30; border-color: #4a4d52; }
    :host(.dark) mark { background: #6b5310; }
    :host(.dark) .good { background: #123d33; color: #8ee8cf; } :host(.dark) .mid { background: #3f3018; color: #f0c070; }
    :host(.dark) .bad { background: #2a2c30; color: #c8ccd1; } :host(.dark) .unk { background: #2a2c30; color: #c8ccd1; }
    .why { margin: 6px 0 0; padding-left: 16px; font-size: 12px; }
    .why li { margin: 1px 0; }
    .bar { height: 6px; border-radius: 3px; background: #eaecf0; margin-top: 6px; overflow: hidden; }
    .bar > span { display: block; height: 100%; }
    .bar .good { background: #14866d; } .bar .mid { background: #c27c0e; } .bar .bad { background: #72777d; } .bar .unk { background: #a2a9b1; }
    .links { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 6px; font-size: 12px; }
    :host(.dark) .bar { background: #3a3d42; }
    :host(.dark) a { color: #88a3e8; }`;
  const { esc, clip, isDark } = globalThis.WikiCheckUtil;
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

  let root, pill, card, hoverSup = null, openSup = null, pillTimer = null, hideTimer = null;
  let pendingGrant = null; // the citation whose card asked for permission, checked again once it is granted


  // ---------- reading sources (one download per citation, shared by every [n] that cites it) ----------
  const readCache = new Map(); // ref li -> Promise<read result>
  function readSource(li) {
    if (!readCache.has(li)) {
      const src = M.sourcesOf(li);
      const p = (src.direct.length || src.archived.length || src.ids.length || src.doi || src.pmc)
        ? new Promise((resolve) => chrome.runtime.sendMessage({ type: 'readCitation', src }, (r) => resolve(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message, tried: [] } : r || { ok: false, tried: [] })))
        : Promise.resolve({ ok: false, noLink: true, isBook: src.isBook, tried: [] });
      readCache.set(li, p.then((r) => { if (r.needPermission || (!r.ok && !r.noLink && /Extension context/.test(r.error || ''))) readCache.delete(li); return r; }));
    }
    return readCache.get(li);
  }

  // One request at a time: the model runs on this computer, and parallel calls only queue up anyway.
  let aiChain = Promise.resolve();
  function rerank(claim, passages) {
    const run = () => new Promise((resolve) => chrome.runtime.sendMessage({ type: 'rerank', claim, passages }, (r) => resolve(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : r)));
    const p = aiChain.then(run, run);
    aiChain = p.catch(() => {});
    return p;
  }

  const results = new Map(); // sup -> result (shared by every citation on the same sentence)
  const C = globalThis.WikiCheckClaim;
  const pending = new Map(); // sup -> promise, so "Check all" doesn't judge one sentence twice
  function checkSup(sup) {
    if (results.has(sup)) return Promise.resolve(results.get(sup));
    if (pending.has(sup)) return pending.get(sup);
    const cl = C.cluster(sup);
    const p = judgeCluster(sup, cl).finally(() => { for (const s of cl.sups) pending.delete(s); });
    for (const s of cl.sups) pending.set(s, p);
    return p;
  }
  async function judgeCluster(sup, { c, sups }) {
    if (!c || !c.claim) return { sup, error: 'no-claim', c };
    // The same footnote cited twice in one sentence is read and listed once.
    const seen = new Set();
    const cites = sups.map((s) => ({ sup: s, label: s.textContent.trim(), li: M.refItem(s) })).filter((x) => x.li && !seen.has(x.li) && seen.add(x.li));
    if (!cites.length) return { sup, error: 'no-claim', c };
    await Promise.all(cites.map(async (x) => { x.read = await readSource(x.li); }));
    const out = { sup, sups, c, cites, read: cites[0].read };
    if (cites.some((x) => x.read.needPermission)) { out.read = cites.find((x) => x.read.needPermission).read; out.v = { cls: 'unk', label: 'needs permission' }; return out; }
    for (const x of cites) if (x.read.ok && !x.why) x.why = C.unjudgeable(x.read);
    const readable = cites.filter((x) => x.read.ok && !x.why);
    if (readable.length) {
      const sources = readable.map((x) => { x.read.prep = x.read.prep || M.prepare(x.read.text); return { id: x.label, cite: x, read: x.read, prep: x.read.prep }; });
      const j = await C.judge(c.claim, sources, rerank);
      out.j = j;
      out.m = j.m;
      out.read = j.bestWhole.src.read;
      out.aiError = j.aiError;
      out.v = j.v;
    } else if (cites.length === 1) out.v = { cls: 'unk', label: "Can't read: " + cantRead(cites[0].read, cites[0].why) };
    else out.v = { cls: 'unk', label: "Can't read: " + [...new Set(cites.map((x) => cantRead(x.read, x.why)))].join(', ') };
    for (const s of sups) results.set(s, out);
    return out;
  }

  // ---------- card ----------
  function ensureUI() {
    if (root) return;
    const el = document.createElement('div');
    el.id = 'wikicheck-verify';
    el.setAttribute('translate', 'no');
    el.classList.add('notranslate');
    root = el.attachShadow({ mode: 'closed' }); // the page can't read the card (it shows the source text)
    root.innerHTML = `<style>${VCSS}</style><button class="pill" title="Check whether the cited source contains this claim">✓ check</button><div class="card" role="dialog" aria-label="Does the source back this up?" aria-live="polite" tabindex="-1"></div>`;
    pill = root.querySelector('.pill');
    card = root.querySelector('.card');
    pill.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    pill.addEventListener('mouseleave', () => schedulePillHide());
    // Buttons that download sources answer only real clicks, not a script on the Wikipedia page pressing them.
    pill.addEventListener('focus', () => clearTimeout(hideTimer));
    // The pill sits at the end of the page in the tab order, so Shift+Tab goes back to its citation instead.
    pill.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && e.shiftKey && hoverSup) { e.preventDefault(); hoverSup.querySelector('a')?.focus(); }
    });
    // e.detail is 0 for a press of Enter or Space: then the card takes the focus, so it is read out.
    pill.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (hoverSup && e.isTrusted) open(hoverSup, e.detail === 0); });
    card.addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('click', (e) => { if (openSup && !el.contains(e.target)) close(); });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !openSup) return;
      const back = root.activeElement ? openSup.querySelector('a') : null;
      close();
      back?.focus(); // keyboard users return to the citation they checked
    });
    window.addEventListener('scroll', () => { pill.style.display = 'none'; if (openSup) place(openSup); }, { passive: true });
    document.body.appendChild(el);
  }
  function schedulePillHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { pill.style.display = 'none'; hoverSup = null; }, 500);
  }
  // Chrome's Translate has rewritten the sentence, so it can't be compared with its source.
  const translated = () => /\btranslated-(ltr|rtl)\b/.test(document.documentElement.className);
  function showPill(sup) {
    if (translated()) return;
    ensureUI();
    root.host.classList.toggle('dark', isDark());
    clearTimeout(hideTimer);
    hoverSup = sup;
    const r = sup.getBoundingClientRect();
    pill.style.left = `${Math.min(window.innerWidth - 70, r.right + 3)}px`;
    pill.style.top = `${Math.max(2, r.top - 4)}px`;
    pill.style.display = 'block';
  }
  function place(sup) {
    const r = sup.getBoundingClientRect();
    const w = 380;
    card.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left - 20))}px`;
    const below = r.bottom + 8;
    const h = card.offsetHeight || 260;
    card.style.top = `${below + h > window.innerHeight - 8 && r.top - h - 8 > 8 ? r.top - h - 8 : below}px`;
  }
  function close() {
    openSup = null;
    pendingGrant = null;
    if (card) card.style.display = 'none';
    if (globalThis.CSS && CSS.highlights) CSS.highlights.delete('wc-claim');
  }
  function render(html) {
    card.innerHTML = `<div class="hd"><span>Does the source back this up?</span><button title="Close">×</button></div><div class="bd">${html}</div>`;
    card.querySelector('.hd button').onclick = close;
    if (openSup) place(openSup);
  }

  // Marks the words of the passage that match the sentence's key terms.
  function markPassage(excerpt, hits) {
    const ex = clip(excerpt, 700);
    const spans = [];
    for (const t of M.tokens(ex)) {
      if (!t.keys.some((k) => hits.has(k))) continue;
      const at = ex.indexOf(t.raw, t.idx);
      if (at >= 0) spans.push([at, at + t.raw.length]);
    }
    spans.sort((a, b) => a[0] - b[0]);
    let out = '', last = 0;
    for (const [a, b] of spans) {
      if (a < last) continue;
      out += esc(ex.slice(last, a)) + `<mark>${esc(ex.slice(a, b))}</mark>`;
      last = b;
    }
    return out + esc(ex.slice(last));
  }

  function explain(r) {
    const m = r.m;
    const why = [];
    const kinds = { num: 'numbers and dates', name: 'names', word: 'other key words', month: 'months' };
    for (const k of ['num', 'name', 'word']) {
      const ts = m.terms.filter((t) => t.kind === k);
      if (!ts.length) continue;
      const inP = ts.filter((t) => m.hits.has(t.key));
      const absent = ts.filter((t) => m.missing.includes(t));
      let line = `${kinds[k]}: ${inP.length} of ${ts.length} in the passage`;
      if (absent.length) line += `; not anywhere in the source: ${absent.slice(0, 6).map((t) => `<b>${esc(t.raw)}</b>`).join(', ')}`;
      why.push(line);
    }
    if (m.phrase > 0 && m.terms.length > 3) why.push(`word pairs in the same order as the sentence: ${Math.round(m.phrase * 100)}%`);
    if (m.ai) why.push(`meaning match from the on-device AI model: ${Math.round(m.cos * 100)}% similar (word match ${Math.round(m.lexScore * 100)}/100)`);
    else if (r.aiError) why.push('word matching only: the on-device AI model could not run (' + esc(r.aiError) + ')');
    return why;
  }

  // A short, specific reason a source could not be read, shown on the ? badge and in the card.
  function cantRead(read, why) {
    if (!read) return 'not checked';
    if (why) return why;
    if (read.noLink) return read.isBook ? 'book, no online copy' : 'print or offline source, no link';
    const w = (read.tried || []).map((t) => t.why || '').join(' | ') + ' ' + (read.error || '');
    if (/paywall|sign-in/i.test(w)) return 'paywall or sign-in';
    if (/no text layer|scanned/i.test(w)) return 'PDF scan with no text';
    if (/almost no readable text/i.test(w)) return 'cookie wall or JavaScript-only page';
    if (/blocks automated/i.test(w)) return 'site blocks downloads';
    if (/redirects to the site/i.test(w)) return 'link redirects to homepage';
    if (/consent wall/i.test(w)) return 'cookie wall';
    if (/page gone/i.test(w)) return 'dead link';
    if (/too long/i.test(w)) return 'site too slow';
    if (/could not connect/i.test(w)) return 'site unreachable';
    if (/not a web page/i.test(w)) return 'not a web page or PDF';
    return 'download failed';
  }
  function renderResult(r) {
    const claimHtml = `<div class="lbl">Sentence</div><div class="claim">“${esc(clip(r.c.claim, 320))}”</div>`;
    const read = r.read;
    if (read.needPermission) {
      render(`${claimHtml}<div class="res unk"><div class="v">One-time setup</div>To read cited sources, WikiCheck needs Chrome's permission to download pages from other sites. It only does this when you ask it to check.</div>
        <button class="btn">Enable source checks</button>`);
      card.querySelector('.btn').onclick = (e) => { if (e.isTrusted) { pendingGrant = openSup; chrome.runtime.sendMessage({ type: 'grantSources' }); } };
      return;
    }
    if (!r.j && r.cites && r.cites.length > 1) {
      render(`${claimHtml}<div class="res unk"><div class="v">${esc(r.v.label)}</div>None of the ${r.cites.length} sources cited for this sentence could be read.</div><ul class="why">${r.cites.map((x) => `<li>${esc(x.label)} ${esc(cantRead(x.read, x.why))}</li>`).join('')}</ul>
        <div class="meta">That's not a sign the claim is wrong, only that it can't be checked automatically.</div>`);
      return;
    }
    if (read.noLink) {
      render(`${claimHtml}<div class="res unk"><div class="v">Can't read: ${esc(cantRead(read))}</div>${read.isBook ? 'This citation is a book with no online copy linked.' : 'This citation has no web page to download. It\'s probably a print or offline source.'}</div>`);
      return;
    }
    if (read.ok && !r.j) {
      render(`${claimHtml}<div class="res unk"><div class="v">${esc(r.v.label)}</div>Text came back from <a href="${esc(read.url)}" target="_blank" rel="noreferrer">${esc(host(read.url))}</a>, but WikiCheck can't judge it (${esc(cantRead(read, r.cites[0].why))}).</div>
        <div class="meta">That's not a sign the claim is wrong, only that it can't be checked automatically.</div>`);
      return;
    }
    if (!read.ok) {
      render(`${claimHtml}<div class="res unk"><div class="v">Can't read: ${esc(cantRead(read))}</div>${(read.tried || []).map((t) => `<div>${/^https?:/.test(t.url) ? `<a href="${esc(t.url)}" target="_blank" rel="noreferrer">${esc(host(t.url))}</a>` : esc(t.url)}: ${esc(t.why)}</div>`).join('') || esc(read.error || '')}</div>
        <div class="meta">That's not a sign the claim is wrong, only that it can't be checked automatically.</div>`);
      return;
    }
    const { m, v, j } = r;
    const pct = Math.round(m.score * 100);
    const T = m.ai ? M.TA : M.T;
    const sym = (x) => (x >= T.good ? '✓' : x >= T.mid ? '~' : '✗');
    const srcName = (s) => `${esc(s.id)} ${esc(host(s.read.url))}`;
    const jumpFor = (u) => (u.m.fragment && u.src.read.kind !== 'abstract' && u.src.read.kind !== 'pdf' ? `${u.src.read.url.split('#')[0]}#:~:${u.m.fragment}` : u.src.read.url);
    const multi = r.cites.length > 1;
    let detail;
    if (j.useParts) {
      detail = `<div class="lbl">Each part of the sentence</div>` + j.parts.map((p) => `<div class="ex"><b>${sym(p.score)}</b> “${esc(clip(p.text, 160))}”<br><span class="meta">Best match: <a href="${esc(jumpFor(p))}" target="_blank" rel="noreferrer">${srcName(p.src)}</a> · ${Math.round(p.score * 100)}/100</span>${p.score >= T.mid ? `<div>${markPassage(clip(p.m.excerpt, 320), p.m.hits)}</div>` : ''}</div>`).join('');
    } else {
      const w = j.bestWhole;
      detail = m.score >= 0.2 ? `<div class="lbl">Closest passage${multi ? ` (in ${srcName(w.src)})` : ' in the source'}</div><div class="ex">${markPassage(w.m.excerpt, w.m.hits)}</div>` : '';
    }
    const srcRows = r.cites.map((x) => {
      if (!x.read.ok || x.why) return `<li>${esc(x.label)} can't read: ${esc(cantRead(x.read, x.why))}</li>`;
      const w = j.whole.find((u) => u.src.cite === x);
      return `<li>${esc(x.label)} <a href="${esc(w ? jumpFor(w) : x.read.url)}" target="_blank" rel="noreferrer">${esc(x.read.title ? clip(x.read.title, 60) : host(x.read.url))}</a> (${esc(host(x.read.url))}${x.read.note ? ', ' + esc(x.read.note) : ''}${x.read.saved ? ', saved copy' : ''})${w ? ` · whole sentence ${Math.round(w.score * 100)}/100` : ''}</li>`;
    }).join('');
    render(`${claimHtml}
      <div class="res ${v.cls}"><div class="v">${esc(v.label)}</div>${j.useParts ? 'Its parts are backed by different passages' + (multi ? ' or sources' : '') + '. ' : ''}${v.note}
        <div class="bar" title="Match score ${pct} out of 100. Supported from ${Math.round(T.good * 100)}, partly from ${Math.round(T.mid * 100)}."><span class="${v.cls}" style="width:${Math.max(4, pct)}%"></span></div></div>
      ${detail}
      <div class="lbl">Why</div><ul class="why">${explain({ m: j.bestWhole.m, aiError: r.aiError }).map((x) => `<li>${x}</li>`).join('')}</ul>
      <div class="lbl">${multi ? 'Sources cited for this sentence, judged together' : 'Source'}</div><ul class="why">${srcRows}</ul>
      <div class="meta">${m.ai ? 'Judges the general statement, not exact wording: word matching plus a small AI model that runs on your computer (the text never leaves it). A match is not proof, so read the passage to be sure.' : 'Text matching only: a match is not proof, and a source that says it in other words can look like a miss. Read the passage to be sure.'}</div>`);
  }

  function resume() {
    const sup = pendingGrant;
    pendingGrant = null;
    if (sup && openSup === sup) open(sup);
  }
  async function open(sup, focusCard = false) {
    ensureUI();
    root.host.classList.toggle('dark', isDark());
    pill.style.display = 'none';
    openSup = sup;
    card.style.display = 'block';
    if (focusCard) card.focus({ preventScroll: true });
    const c = M.claimFor(sup);
    if (c && c.range && globalThis.CSS && CSS.highlights && globalThis.Highlight) {
      const h = new Highlight(c.range);
      h.priority = 5;
      CSS.highlights.set('wc-claim', h);
    }
    if (!c || !c.claim) { render(`<div class="res unk"><div class="v">Couldn't find the sentence</div>This citation isn't attached to regular article text.</div>`); return; }
    if (!results.has(sup)) render(`<div class="lbl">Sentence</div><div class="claim">“${esc(clip(c.claim, 320))}”</div><div class="meta"><span class="spin"></span>Reading the source…</div>`);
    let r;
    try { r = await checkSup(sup); } catch (e) {
      if (openSup === sup) render(`<div class="res unk"><div class="v">Check failed</div>Something went wrong reading this citation (${esc(String(e && e.message || e))}). That's not a sign the claim is wrong.</div>`);
      return;
    }
    if (openSup !== sup) return;
    if (r.error) { render(`<div class="res unk"><div class="v">Couldn't find the citation</div></div>`); return; }
    renderResult(r);
    for (const s of r.sups || [sup]) badge(s, r);
  }

  // ---------- check all ----------
  const SYMBOL = { good: '✓', mid: '~', bad: '✗', unk: '?' };
  const TITLE = { good: 'Supported by the cited source(s)', mid: 'Partly supported', bad: 'Not confirmed by the readable source text', unk: "Can't read the source" };
  // Marks shown on the page, by citation and sentence, so they can be saved and put back when the article is reopened.
  const marks = new Map(); // key -> { cls, label, score }
  let onMarks = null;
  const supKey = (sup) => `${sup.textContent.trim()}|${(M.claimFor(sup)?.claim || '').slice(0, 240)}`;
  function badge(sup, r) {
    if (!r || !r.v || r.v.label === 'needs permission') return;
    const mk = { cls: r.v.cls, label: r.v.label, score: r.m ? Math.round(r.m.score * 100) : null };
    marks.set(supKey(sup), mk);
    drawMark(sup, mk);
    if (onMarks) onMarks();
  }
  function drawMark(sup, mk) {
    let b = sup.nextElementSibling;
    if (!b || !b.classList.contains('wc-vb')) {
      b = document.createElement('span');
      b.className = 'wc-vb';
      b.setAttribute('role', 'button');
      b.tabIndex = 0;
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (e.isTrusted) open(sup); });
      b.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.isTrusted) { e.preventDefault(); open(sup, true); } });
      sup.after(b);
    }
    b.className = `wc-vb wc-vb-${mk.cls}`;
    b.textContent = SYMBOL[mk.cls];
    b.setAttribute('aria-label', `${TITLE[mk.cls]}. Show details`);
    b.title = mk.cls === 'unk' ? `${mk.label}. Not counted as wrong. Click for details.` : `${TITLE[mk.cls]}${mk.score != null ? ` (match ${mk.score}%)` : ''}. Click for details.`;
  }
  // Puts back saved marks. Citations whose sentence has changed since are left unmarked.
  function restore(saved) {
    let n = 0;
    for (const sup of allSups()) {
      const mk = saved[supKey(sup)];
      if (!mk || !SYMBOL[mk.cls]) continue;
      marks.set(supKey(sup), mk);
      drawMark(sup, mk);
      n++;
    }
    return n;
  }
  // Citations in infoboxes and tables back data cells, not sentences, so they aren't checked.
  const checkable = (s) => !s.closest(REF_AREA) && !s.closest('.infobox, table');
  function allSups() {
    const content = document.querySelector(CONTENT);
    if (!content) return [];
    return [...content.querySelectorAll('sup.reference')].filter(checkable);
  }
  let running = null;
  const LIMIT = 400;
  async function checkAll(onProgress, limit = LIMIT) {
    if (running) return running;
    const sups = allSups().slice(0, limit);
    const counts = { good: 0, mid: 0, bad: 0, unk: 0, why: {}, total: sups.filter((s) => M.refItem(s)).length, done: 0, needPermission: false };
    let stop = false;
    running = (async () => {
      // Group by source so each one is downloaded once; four downloads at a time.
      const byLi = new Map();
      for (const s of sups) { const li = M.refItem(s); if (!li) continue; if (!byLi.has(li)) byLi.set(li, []); byLi.get(li).push(s); }
      const queue = [...byLi.values()];
      const worker = async () => {
        while (queue.length && !stop) {
          const group = queue.shift();
          for (const s of group) {
            // One citation that fails (an odd link, a matcher edge case) is marked "?" instead of stopping the run.
            const r = await checkSup(s).catch((e) => ({ sup: s, v: { cls: 'unk', label: "Can't read: check failed" }, error: String(e && e.message || e) }));
            if (r.read && r.read.needPermission) { counts.needPermission = true; stop = true; break; }
            counts.done++;
            if (r.v) counts[r.v.cls]++;
            if (r.v && r.v.cls === 'unk') { const k = r.v.label.replace("Can't read: ", ''); counts.why[k] = (counts.why[k] || 0) + 1; }
            badge(s, r);
            onProgress && onProgress({ ...counts, why: { ...counts.why } });
          }
        }
      };
      try { await Promise.all([worker(), worker(), worker(), worker()]); } finally { running = null; }
      // stopped: you pressed Stop before every citation was checked, so the counts cover only part of the page.
      onProgress && onProgress({ ...counts, finished: true, stopped: stop && !counts.needPermission });
      return counts;
    })();
    running.stop = () => { stop = true; running.stopping = true; };
    return running;
  }
  function stopAll() { if (running) running.stop(); }
  function summary() {
    const s = { good: 0, mid: 0, bad: 0, unk: 0, checked: 0 };
    for (const r of results.values()) { if (r.v) { s[r.v.cls]++; s.checked++; } }
    return s;
  }

  function init() {
    const content = document.querySelector(CONTENT);
    if (!content) return;
    content.addEventListener('mouseover', (e) => {
      const sup = e.target.closest && e.target.closest('sup.reference');
      if (!sup || !checkable(sup)) return;
      clearTimeout(pillTimer);
      pillTimer = setTimeout(() => showPill(sup), 200);
    });
    // Keyboard users: tabbing to a citation shows the "✓ check" button next to it (Tab again to reach it).
    content.addEventListener('focusin', (e) => {
      const sup = e.target.closest && e.target.closest('sup.reference');
      if (!sup || !checkable(sup)) return;
      showPill(sup);
      if (!pill || pill.style.display !== 'block') return;
      if (!pill.dataset.kb) {
        pill.dataset.kb = '1';
        pill.addEventListener('blur', () => schedulePillHide());
      }
      // The pill sits outside the article in the tab order, so move it right after the citation's link.
      const a = sup.querySelector('a');
      if (a && !a.dataset.wcTab) {
        a.dataset.wcTab = '1';
        a.addEventListener('keydown', (k) => {
          if (k.key === 'Tab' && !k.shiftKey && pill.style.display === 'block' && hoverSup === sup) { k.preventDefault(); pill.focus(); }
        });
      }
    });
    content.addEventListener('focusout', (e) => {
      const sup = e.target.closest && e.target.closest('sup.reference');
      if (sup && pill && root.activeElement !== pill) schedulePillHide();
    });
    content.addEventListener('mouseout', (e) => {
      const sup = e.target.closest && e.target.closest('sup.reference');
      if (!sup) return;
      clearTimeout(pillTimer);
      if (pill) schedulePillHide();
    });
  }

  init();
  return { cardRoot: () => root, open, resume, checkAll, stopAll, summary, restore, LIMIT, marks: () => Object.fromEntries(marks), set onMarks(f) { onMarks = f; }, isRunning: () => !!running, isStopping: () => !!(running && running.stopping), total: () => allSups().filter((s) => M.refItem(s)).length };
})();
