// WikiCheck research helpers: what kind of source backs each sentence (journal, book, news, website,
// or nothing), how old the sources are section by section, and which dispute tags the article carries.
// Everything is read from the page itself; nothing is fetched here.
globalThis.WikiCheckResearch = (() => {
  const REF_AREA = 'ol.references, .reflist, .refbegin, .mw-references-wrap, .navbox';
  const SKIP_SECTIONS = /^(references|notes|footnotes|citations|sources|bibliography|works cited|see also|external links|further reading|notes and references|references and notes|general references|explanatory notes)$/i;
  const TYPES = {
    journal: { label: 'Journal / academic', short: 'Journal', rank: 5 },
    book: { label: 'Book', short: 'Book', rank: 4 },
    news: { label: 'News / magazine', short: 'News', rank: 3 },
    web: { label: 'Website', short: 'Website', rank: 2 },
    other: { label: 'Other / unclear', short: 'Other', rank: 1 },
    none: { label: 'No citation', short: 'Uncited', rank: 0 }
  };
  const THIS_YEAR = new Date().getFullYear();

  // ---------- reference classification ----------
  // Shortened footnotes ("Smith 2010, p. 5") link to the full citation in a bibliography.
  function citeEl(li) {
    const c = li.querySelector('cite.citation');
    if (c) return c;
    const a = li.querySelector('a[href^="#CITEREF"]');
    if (a) {
      const t = document.getElementById(decodeURIComponent(a.getAttribute('href').slice(1)));
      if (t) return t.matches('cite') ? t : (t.querySelector('cite') || t);
    }
    return null;
  }
  function refType(li) {
    const c = citeEl(li);
    const cls = c ? c.className : '';
    const text = (c || li).textContent;
    if (/\b(journal|conference|thesis|arxiv|biorxiv|medrxiv|ssrn|report|techreport)\b/.test(cls)) return 'journal';
    if (/\b(book|encyclopaedia|encyclopedia|dictionary)\b/.test(cls)) return 'book';
    if (/\b(news|newspaper|magazine|pressrelease|interview|episode|av-media-notes)\b/.test(cls)) return 'news';
    const scope = c || li;
    if (scope.querySelector('a[href*="doi.org/"], a[href*="pubmed.ncbi"], a[href*="ncbi.nlm.nih.gov/pmc"], a[href*="arxiv.org/abs"], a[href*="jstor.org/stable"]') ||
      /\bdoi:\s*10\.|\bPMID\b|\bBibcode\b/.test(text)) return 'journal';
    if (/\bISBN\b/.test(text)) return 'book';
    if (/\b(web|av-media)\b/.test(cls) || scope.querySelector('a.external')) return 'web';
    return 'other';
  }
  // Publication year: CS1 puts it in "(2010)" after the authors, or as a date after the title.
  // Access and archive dates are dropped first.
  function refYear(li) {
    const c = citeEl(li) || li;
    let text = c.textContent
      .replace(/(Retrieved|Accessed|Archived)[^.]*?(\d{4})\.?/gi, ' ')
      .replace(/original on [^.]*\./gi, ' ');
    const paren = text.match(/\((?:[^()]*?\s)?(1[5-9]\d\d|20\d\d)[a-z]?\)/);
    let y = paren ? +paren[1] : null;
    if (!y) {
      const all = [...text.matchAll(/\b(1[5-9]\d\d|20\d\d)\b/g)].map((m) => +m[1]).filter((v) => v <= THIS_YEAR);
      y = all.length ? all[all.length - 1] : null; // dates usually come after any year in the title
    }
    return y && y <= THIS_YEAR ? y : null;
  }
  function refItem(sup) {
    const a = sup.querySelector('a[href^="#"]');
    if (!a) return null;
    try { return document.getElementById(decodeURIComponent(a.getAttribute('href').slice(1))); } catch { return null; }
  }

  // ---------- sections ----------
  function sections(root) {
    const heads = [...root.querySelectorAll('h2')].filter((h) => !h.closest('.toc, #toc, .navbox, table'));
    const label = (h) => [...h.childNodes].filter((n) => !(n.nodeType === 1 && n.classList.contains('wc-age-chip'))).map((n) => n.textContent).join('');
    return heads.map((h) => ({ el: h.closest('.mw-heading') || h, name: label(h).replace(/\[edit\]/g, '').trim() }));
  }
  function sectionOf(el, secs) {
    let found = null;
    for (const s of secs) {
      if (s.el.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) found = s;
      else break;
    }
    return found; // null = lead
  }

  // ---------- text ranges ----------
  function textMap(block) {
    const nodes = [];
    const refs = [];
    let text = '';
    const walk = (n) => {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) { nodes.push({ node: c, start: text.length }); text += c.nodeValue; }
        else if (c.nodeType === 1) {
          if (c.matches('sup.reference')) { refs.push({ pos: text.length, el: c }); continue; }
          if (c.matches('sup.noprint, .Inline-Template, style, script, .mw-editsection')) continue;
          walk(c);
        }
      }
    };
    walk(block);
    return { text, nodes, refs };
  }
  function rangeOf(map, start, end) {
    const { nodes } = map;
    if (!nodes.length || end <= start) return null;
    const at = (pos, isEnd) => {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (isEnd ? n.start < pos : n.start <= pos) return [n.node, Math.min(pos - n.start, n.node.nodeValue.length)];
      }
      return [nodes[0].node, 0];
    };
    try {
      const r = document.createRange();
      r.setStart(...at(start, false));
      r.setEnd(...at(end, true));
      return r;
    } catch { return null; }
  }

  // ---------- analysis ----------
  function analyze(root) {
    const out = { refs: new Map(), typeCounts: {}, passages: [], sections: [], disputes: disputes(root) };
    if (!root) return out;
    for (const li of root.querySelectorAll('ol.references > li')) {
      out.refs.set(li, { type: refType(li), year: refYear(li) });
    }
    const secs = sections(root);
    const firstHead = secs[0]?.el;
    const bySection = new Map(); // name -> Set of ref li
    const blocks = [...root.querySelectorAll('p, li, dd, blockquote')].filter((b) =>
      !b.closest(REF_AREA) && !b.closest('table, .infobox, .navbox, .hatnote, .thumb, figure, .gallery, .toc, .mw-heading, .reflist, .sidebar') &&
      !(b.matches('li') && !b.querySelector('sup.reference') && b.textContent.length < 120));
    for (const b of blocks) {
      const sec = sectionOf(b, secs);
      if (sec && SKIP_SECTIONS.test(sec.name)) continue;
      const map = textMap(b);
      if (map.text.trim().length < 30) continue;
      const isLead = !firstHead || !(firstHead.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      // Cited passages: from the previous citation (with text between) up to each citation group.
      let i = 0;
      let start = 0;
      while (i < map.refs.length) {
        let j = i;
        while (j + 1 < map.refs.length && map.text.slice(map.refs[j].pos, map.refs[j + 1].pos).trim() === '') j++;
        const cut = map.refs[i].pos;
        let best = null;
        for (let k = i; k <= j; k++) {
          const li = refItem(map.refs[k].el);
          const info = li && out.refs.get(li);
          if (info) {
            if (!best || TYPES[info.type].rank > TYPES[best.type].rank) best = info;
            const key = sec ? sec.name : '(Lead)';
            if (!bySection.has(key)) bySection.set(key, { sec, refs: new Set() });
            bySection.get(key).refs.add(li);
          }
        }
        let s = start;
        while (s < cut && /\s/.test(map.text[s])) s++;
        if (best && cut - s > 3) out.passages.push({ type: best.type, range: rangeOf(map, s, cut), sups: map.refs.slice(i, j + 1).map((r) => r.el) });
        start = map.refs[j].pos;
        i = j + 1;
      }
      // Uncited tail: text after the last citation that ends a sentence. The lead is skipped,
      // because Wikipedia leads summarize cited material from the body.
      if (!isLead) {
        let s = start;
        while (s < map.text.length && /[\s.,;:]/.test(map.text[s])) s++;
        let e = map.text.length;
        while (e > s && /\s/.test(map.text[e - 1])) e--;
        const tail = map.text.slice(s, e);
        if (tail.length >= 40 && /[.!?]["'”’)]?$/.test(tail)) out.passages.push({ type: 'none', range: rangeOf(map, s, e), sups: [] });
      }
    }
    for (const p of out.passages) out.typeCounts[p.type] = (out.typeCounts[p.type] || 0) + 1;

    // Source age per section.
    for (const [name, { sec, refs }] of bySection) {
      const years = [...refs].map((li) => out.refs.get(li)?.year).filter(Boolean).sort((a, b) => a - b);
      if (!years.length) continue;
      const median = years[Math.floor((years.length - 1) / 2)];
      const old = years.filter((y) => THIS_YEAR - y >= 20).length;
      out.sections.push({ name, el: sec?.el || null, n: years.length, median, newest: years[years.length - 1], oldShare: old / years.length, old: years.length >= 3 && ((THIS_YEAR - median >= 20 && THIS_YEAR - years[years.length - 1] >= 8) || THIS_YEAR - years[years.length - 1] >= 15) });
    }
    const allYears = [...out.refs.values()].map((r) => r.year).filter(Boolean).sort((a, b) => a - b);
    out.medianYear = allYears.length ? allYears[Math.floor((allYears.length - 1) / 2)] : null;
    out.datedRefs = allYears.length;
    out.newestYear = allYears.length ? allYears[allYears.length - 1] : null;
    return out;
  }

  // ---------- dispute tags ----------
  const DISPUTE_RX = /neutrality|factual accuracy|disputed|dispute|hoax|misleading|contradict|unbalanced|one-sided|undue weight|original research|synthesis|verification|self-published|unreliable|outdated|out of date|update|POV|weasel|peacock|fringe|systemic bias|globalize|worldwide view/i;
  function disputes(root) {
    const out = { banners: [], inline: {} };
    if (!root) return out;
    const BANNER = '.ambox, .box-Disputed, .box-POV';
    const seen = new Set();
    for (const b of root.querySelectorAll(BANNER)) {
      if (b.closest(REF_AREA) || seen.has(b)) continue;
      seen.add(b);
      const txt = (b.querySelector('.mbox-text-span, .mbox-text') || b).textContent.replace(/\s+/g, ' ').trim();
      if (!DISPUTE_RX.test(txt)) continue;
      const first = txt.split(/(?<=\.)\s/)[0].slice(0, 160);
      const secs = sections(root);
      const sec = sectionOf(b, secs);
      const sig = first + '|' + (sec ? sec.name : '');
      if (seen.has(sig)) continue; // the same banner placed twice, or nested banner markup
      seen.add(sig);
      out.banners.push({ text: first, section: sec ? sec.name : null, el: b, strong: /neutrality|factual accuracy|disputed|hoax|misleading|contradict/i.test(txt) });
    }
    for (const sup of root.querySelectorAll('sup.Inline-Template, sup.Template-Fact')) {
      if (sup.closest(REF_AREA)) continue;
      const label = (sup.textContent || '').replace(/[[\]]/g, '').trim().toLowerCase();
      if (!label) continue;
      out.inline[label] = (out.inline[label] || 0) + 1;
    }
    return out;
  }

  // ---------- page marks ----------
  const PRIORITY = { 'wc-type-none': 0, 'wc-type-web': 0, 'wc-type-other': 0, 'wc-type-news': 0, 'wc-type-book': 0, 'wc-type-journal': 0 };
  function applyTypes(data, on) {
    if (!(globalThis.CSS && CSS.highlights && globalThis.Highlight)) return;
    for (const k of Object.keys(PRIORITY)) CSS.highlights.delete(k);
    if (!on || !data) return;
    const groups = {};
    for (const p of data.passages) {
      if (!p.range || p.range.collapsed) continue;
      (groups[p.type] ||= []).push(p.range);
    }
    for (const [t, ranges] of Object.entries(groups)) {
      const h = new Highlight(...ranges);
      h.priority = -1; // under the vandalism / unreliable-source highlights
      CSS.highlights.set(`wc-type-${t}`, h);
    }
  }
  function applyAgeChips(data, on) {
    document.querySelectorAll('.wc-age-chip').forEach((e) => e.remove());
    if (!on || !data) return;
    for (const s of data.sections) {
      if (!s.old || !s.el) continue;
      const chip = document.createElement('span');
      chip.className = 'wc-age-chip';
      chip.textContent = `📅 Sources here are old: median ${s.median}, newest ${s.newest}`;
      chip.title = `${s.n} dated sources in this section; half were published in ${s.median} or earlier. Old sources can be fine for history, but for science, medicine or current events look for newer research.`;
      const h = s.el.matches('h2') ? s.el : s.el.querySelector('h2');
      (h || s.el).appendChild(chip);
    }
  }

  return { analyze, applyTypes, applyAgeChips, TYPES };
})();
