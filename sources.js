// WikiCheck source check: matches the article's citations against Wikipedia's
// perennial sources list (WP:RSP) and reports which references point to unreliable sites.
globalThis.WikiCheckSources = (() => {
  const LABEL = {
    gr: 'Generally reliable',
    nc: 'No consensus on reliability',
    m: 'Mixed reliability',
    gu: 'Generally unreliable',
    d: 'Deprecated',
    b: 'Blacklisted'
  };
  const BAD = new Set(['gu', 'd', 'b']);
  const RANK = { b: 5, d: 4, gu: 3, nc: 2, m: 2, gr: 1 };

  // Unwrap archive links so the original site is what gets checked.
  function originalUrl(href) {
    try {
      const u = new URL(href);
      const h = u.hostname.replace(/^www\./, '');
      if (h === 'web.archive.org' || h === 'wayback.archive.org') {
        const m = u.pathname.match(/^\/web\/[^/]+\/(.+)$/);
        if (m) return new URL(m[1].startsWith('http') ? m[1] : `http://${m[1]}`);
      }
      if (/^(archive\.(ph|today|is|li|vn|fo|md)|ghostarchive\.org|webcitation\.org)$/.test(h)) return null;
      return u;
    } catch { return null; }
  }

  const ID_HOSTS = /(^|\.)(doi\.org|arxiv\.org|ncbi\.nlm\.nih\.gov|semanticscholar\.org|scixplorer\.org|adsabs\.harvard\.edu|hdl\.handle\.net|worldcat\.org|jstor\.org|osti\.gov|ssrn\.com|europepmc\.org|openlibrary\.org|zbmath\.org|mathscinet\.ams\.org|search\.worldcat\.org)$/;
  function isIdentifier(a) {
    // CS1 citations render identifiers as "<a href="/wiki/ArXiv_(identifier)">arXiv</a>:<a class=external>...".
    let prev = a.previousSibling;
    while (prev && prev.nodeType === 3 && /^[\s:]*$/.test(prev.nodeValue)) prev = prev.previousSibling;
    if (prev && prev.nodeType === 1 && prev.matches('a[href*="_(identifier)"], abbr')) return true;
    try { return ID_HOSTS.test(new URL(a.href).hostname); } catch { return false; }
  }

  function lookup(url, rsp) {
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const full = host + url.pathname.toLowerCase();
    // A listed path matches itself and what is below it ("site.com/blog" not "site.com/blogger").
    for (const [p, entry] of rsp.paths) if (full === p || full.startsWith(p.endsWith('/') ? p : p + '/')) return { domain: p, ...entry };
    const parts = host.split('.');
    for (let i = 0; i < parts.length - 1; i++) {
      const d = parts.slice(i).join('.');
      // Own entries only: a domain named like a built-in ("constructor", "__proto__") is not a list entry.
      if (Object.hasOwn(rsp.domains, d)) return { domain: d, ...rsp.domains[d] };
    }
    return null;
  }

  function check(root, rsp) {
    const out = { checked: 0, good: 0, bad: 0, deprecated: 0, badRefs: [] };
    if (!root || !rsp) return out;
    for (const li of root.querySelectorAll('ol.references > li')) {
      // Identifier links (doi, arXiv, PMID, Bibcode...) point to databases, not to the source itself,
      // so only the citation's own URLs are checked. An arXiv link with no DOI is a preprint and does count.
      const primary = [];
      const ids = [];
      for (const a of li.querySelectorAll('a.external[href]')) {
        (isIdentifier(a) ? ids : primary).push(a);
      }
      let candidates = primary;
      if (!primary.length && ids.some((a) => /arxiv\.org/.test(a.href)) && !ids.some((a) => /doi\.org/.test(a.href))) {
        candidates = ids.filter((a) => /arxiv\.org/.test(a.href));
      }
      let worst = null;
      for (const a of candidates) {
        const u = originalUrl(a.href);
        if (!u) continue;
        const hit = lookup(u, rsp);
        if (hit && (!worst || RANK[hit.s] > RANK[worst.s])) worst = hit;
      }
      if (!worst) continue;
      out.checked++;
      if (worst.s === 'gr') out.good++;
      if (BAD.has(worst.s)) {
        out.bad++;
        if (worst.s !== 'gu') out.deprecated++;
        out.badRefs.push({ li, ...worst, label: LABEL[worst.s] });
      }
    }
    return out;
  }

  // Put a small tag in the reference list and mark the inline [n] markers that cite it.
  // Sentences that cite an unreliable source, highlighted with the CSS Custom Highlight API
  // (no changes to the page's markup). Hovering one shows the same card as its [n] marker.
  let sentenceRanges = []; // [{range, sup}]
  function setSentenceHighlight() {
    if (!(globalThis.CSS && CSS.highlights && globalThis.Highlight)) return;
    if (sentenceRanges.length) CSS.highlights.set('wc-unrel', new Highlight(...sentenceRanges.map((x) => x.range)));
    else CSS.highlights.delete('wc-unrel');
  }
  let hoverOn = null;
  let moveTimer = 0;
  document.addEventListener('mousemove', (e) => {
    if (!sentenceRanges.length || moveTimer) return;
    moveTimer = setTimeout(() => { moveTimer = 0; }, 60);
    let node, offset;
    if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(e.clientX, e.clientY);
      if (p) { node = p.offsetNode; offset = p.offset; }
    } else if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (r) { node = r.startContainer; offset = r.startOffset; }
    }
    let hit = null;
    if (node && node.nodeType === 3) {
      for (const x of sentenceRanges) {
        try {
          if (x.range.isPointInRange(node, offset)) {
            const rect = [...x.range.getClientRects()].find((c) => e.clientY >= c.top - 2 && e.clientY <= c.bottom + 2 && e.clientX >= c.left - 2 && e.clientX <= c.right + 2);
            if (rect) { hit = { x, rect }; break; }
          }
        } catch { /* range from a node that is gone */ }
      }
    }
    if (hit && hoverOn !== hit.x) {
      hoverOn = hit.x;
      globalThis.WikiCheckHL?.showTip(hit.x.sup, hit.rect);
    } else if (!hit && hoverOn) {
      hoverOn = null;
      globalThis.WikiCheckHL?.hideTip();
    }
  }, { passive: true });

  function mark(root, result, registerMeta, opts = {}) {
    document.querySelectorAll('.wc-src-tag').forEach((e) => e.remove());
    document.querySelectorAll('.wc-badsrc').forEach((e) => e.classList.remove('wc-badsrc'));
    document.querySelectorAll('.wc-badsrc-li').forEach((e) => e.classList.remove('wc-badsrc-li'));
    sentenceRanges = [];
    setSentenceHighlight();
    if (!result) return 0;
    for (const ref of result.badRefs) {
      const meta = {
        kind: 'src',
        domain: ref.domain,
        name: ref.n,
        label: ref.label,
        status: ref.s,
        rspUrl: `https://en.wikipedia.org/wiki/Wikipedia:Reliable_sources/Perennial_sources#${encodeURIComponent((ref.id || ref.n).replace(/ /g, '_'))}`
      };
      const tag = document.createElement('span');
      tag.className = `wc-src-tag wc-src-${ref.s}`;
      tag.textContent = `⚠ ${ref.label} source: ${ref.domain}`;
      registerMeta(tag, meta);
      ref.li.appendChild(tag);
      ref.li.classList.add('wc-badsrc-li');
      if (ref.li.id) {
        const sel = `a[href="#${CSS.escape(ref.li.id)}"]`;
        root.querySelectorAll(sel).forEach((a) => {
          const sup = a.closest('sup.reference');
          if (sup && !sup.closest('ol.references')) {
            sup.classList.add('wc-badsrc');
            registerMeta(sup, meta);
            const c = globalThis.WikiCheckMatch?.claimFor(sup);
            if (opts.sentences !== false && c && c.range && !c.range.collapsed) sentenceRanges.push({ range: c.range, sup });
          }
        });
      }
    }
    setSentenceHighlight();
    return result.badRefs.length;
  }

  return { check, mark, LABEL };
})();
