// WikiCheck highlighter: finds text added by recent edits in the rendered article and marks it.
// Kinds: "sus" (suspicious / possibly vandalized), "recent" (recently edited),
// "flag" (claims Wikipedia editors tagged with [citation needed], [dubious], etc).
globalThis.WikiCheckHL = (() => {
  const SKIP = 'sup.reference, .mw-ref, .mw-editsection, style, script, .mw-cite-backlink, sup.Inline-Template, .wc-legend, #wikicheck-host, .noprint.Inline-Template';
  const REF_AREA = '.reflist, ol.references, .refbegin, .navbox, .mw-references-wrap';
  const PRIORITY = { sus: 3, flag: 2, recent: 1 };
  const cursor = { sus: -1, recent: -1, flag: -1, src: -1 };
  const HOVER = 'mark.wc-hl, sup.wc-badsrc, .wc-src-tag';
  const meta = new WeakMap();

  // Build a whitespace-normalized text index of root: text plus, per character, its (node, offset).
  function buildIndex(root, stopAt) {
    const nodes = [];
    const offs = [];
    let text = '';
    let lastSpace = true;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode(n) {
        if (n.nodeType === 1) return n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = walker.nextNode())) {
      if (stopAt && (stopAt === n || stopAt.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      const v = n.nodeValue;
      for (let i = 0; i < v.length; i++) {
        let ch = v[i];
        if (/\s/.test(ch) || ch === ' ') {
          if (lastSpace) continue;
          ch = ' ';
          lastSpace = true;
        } else lastSpace = false;
        text += ch;
        nodes.push(n);
        offs.push(i);
      }
    }
    return { text, nodes, offs };
  }

  const norm = (s) => s.replace(/[\s ]+/g, ' ');

  function locate(idx, seg) {
    const t = norm(seg.text);
    const tries = [
      [norm(seg.before).slice(-20), norm(seg.after).slice(0, 20)],
      [norm(seg.before).slice(-10), ''],
      ['', norm(seg.after).slice(0, 10)]
    ];
    for (const [b, a] of tries) {
      if (!b && !a) continue;
      const i = idx.text.indexOf(b + t + a);
      if (i >= 0) return [i + b.length, i + b.length + t.length];
    }
    const i = idx.text.indexOf(t);
    if (i < 0) return null;
    if (t.length < 25 && idx.text.indexOf(t, i + 1) >= 0) return null; // short and ambiguous
    if (t.length < 4) return null;
    return [i, i + t.length];
  }

  // Where text was cut: the words on either side, which now meet, found once in the page (spaces ignored).
  // Returns the index position just after the words before the cut, or null when missing or ambiguous.
  function locatePoint(idx, seg) {
    if (!idx.compact) {
      let c = '';
      const map = [];
      for (let i = 0; i < idx.text.length; i++) if (idx.text[i] !== ' ') { c += idx.text[i]; map.push(i); }
      idx.compact = c;
      idx.cmap = map;
    }
    const strip = (x) => (x || '').replace(/[\s ]+/g, '');
    for (const n of [20, 12]) {
      const b = strip(seg.before).slice(-n), a = strip(seg.after).slice(0, n);
      if (!b || b.length + a.length < 10) continue;
      const i = idx.compact.indexOf(b + a);
      if (i < 0 || idx.compact.indexOf(b + a, i + 1) >= 0) continue;
      return idx.cmap[i + b.length - 1] + 1;
    }
    return null;
  }

  // Convert [start, end) in the index into per-node pieces.
  function pieces(idx, start, end) {
    const out = [];
    for (let i = start; i < end; i++) {
      const node = idx.nodes[i];
      const last = out[out.length - 1];
      if (last && last.node === node) last.to = idx.offs[i] + 1;
      else out.push({ node, from: idx.offs[i], to: idx.offs[i] + 1 });
    }
    return out;
  }

  function wrapAll(items) {
    // items: {node, from, to, kind, title, url}. Highest priority first, no overlaps per node. from === to is a cut.
    items.sort((a, b) => PRIORITY[b.kind] - PRIORITY[a.kind]);
    const byNode = new Map();
    for (const it of items) {
      const list = byNode.get(it.node) || [];
      if (list.some((x) => it.from < x.to && x.from < it.to)) continue;
      list.push(it);
      byNode.set(it.node, list);
    }
    for (const [node, list] of byNode) {
      list.sort((a, b) => b.from - a.from); // wrap from the end so earlier offsets stay valid
      for (const it of list) {
        if (!node.parentNode) continue;
        const tail = node.splitText(it.from);
        const mark = document.createElement('mark');
        mark.className = `wc-hl wc-${it.kind}${it.from === it.to ? ' wc-rm' : ''}`;
        meta.set(mark, it.meta);
        if (it.meta?.url) mark.dataset.diff = it.meta.url;
        tail.parentNode.insertBefore(mark, tail);
        if (it.from === it.to) continue; // a cut: the mark stays empty and draws its own sign
        tail.splitText(it.to - it.from);
        mark.appendChild(tail);
      }
    }
  }

  function clear() {
    document.querySelectorAll('mark.wc-hl').forEach((m) => {
      const p = m.parentNode;
      while (m.firstChild) p.insertBefore(m.firstChild, m);
      p.removeChild(m);
      p.normalize();
    });
    cursor.sus = cursor.recent = cursor.flag = cursor.src = -1;
    if (globalThis.CSS && CSS.highlights) { CSS.highlights.delete('wc-recent-sent'); CSS.highlights.delete('wc-sus-sent'); }
  }

  const { ago, esc, isDark } = globalThis.WikiCheckUtil;

  function apply(root, result, opts) {
    clear();
    if (!root || !opts.enabled) return counts();
    const items = [];
    const idx = buildIndex(root);
    for (const e of result.highlightEdits || []) {
      for (const seg of e.segments) {
        if (seg.kind === 'recent' && opts.recent === false) continue; // a caller can ask for suspected vandalism only
        if (seg.removed) {
          // A cut: an empty mark where the text was, showing what was removed on hover.
          const p = locatePoint(idx, seg);
          if (p == null || !idx.nodes[p - 1]) continue;
          const m = { kind: seg.kind, text: '', removed: seg.removed, user: e.user, timestamp: e.timestamp, revertRisk: e.revertRisk, url: e.url, host: globalThis.WikiCheckDemo?.HOST || location.hostname };
          const off = idx.offs[p - 1] + 1;
          items.push({ node: idx.nodes[p - 1], from: off, to: off, kind: seg.kind, title: 'removed', meta: m });
          continue;
        }
        const r = locate(idx, seg);
        if (!r) continue;
        const m = { kind: seg.kind, text: seg.text, old: seg.old, user: e.user, timestamp: e.timestamp, revertRisk: e.revertRisk, url: e.url, host: globalThis.WikiCheckDemo?.HOST || location.hostname };
        for (const pc of pieces(idx, r[0], r[1])) items.push({ ...pc, kind: seg.kind, title: seg.text, meta: m });
      }
    }
    if (opts.flagged) {
      const sups = root.querySelectorAll('sup.Inline-Template, sup.Template-Fact');
      for (const sup of sups) {
        if (sup.closest(REF_AREA)) continue; // tags inside the reference list are about sources, not claims
        const block = sup.closest('p, li, dd, td, th, figcaption');
        if (!block || !root.contains(block)) continue;
        const label = (sup.textContent || '').replace(/[[\]]/g, '').trim() || 'flagged';
        const bidx = buildIndex(block, sup);
        let end = bidx.text.length;
        while (end > 0 && bidx.text[end - 1] === ' ') end--;
        // Sentence start: after the last ". " / "! " / "? " before the tag (or the block start).
        const before = bidx.text.slice(0, end);
        const mm = [...before.matchAll(/[.!?]["'”’)\]]?\s(?=\S)/g)];
        let start = mm.length ? mm[mm.length - 1].index + mm[mm.length - 1][0].length : 0;
        if (end - start < 3) continue;
        const href = sup.querySelector('a')?.href || null;
        const m = { kind: 'flag', label, text: bidx.text.slice(start, end), help: href };
        for (const pc of pieces(bidx, start, end)) items.push({ ...pc, kind: 'flag', title: label + start, meta: m });
      }
    }
    wrapAll(items);
    tintSentences();
    return counts();
  }

  // The changed words get the strong color; the rest of each sentence they sit in gets a light
  // tint of the same color, so the whole edited sentence reads as highlighted.
  const SENT_BLOCK = 'p, li, dd, dt, td, th, blockquote, figcaption, caption';
  function sentenceRange(el) {
    const block = el.closest(SENT_BLOCK);
    if (!block) return null;
    const nodes = [];
    let text = '';
    let at = -1, atEnd = -1;
    const walk = (n) => {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c === el) at = text.length;
        if (c.nodeType === 3) { nodes.push({ node: c, start: text.length }); text += c.nodeValue; }
        else if (c.nodeType === 1 && !c.matches('sup.reference, sup.noprint, style, .mw-editsection')) walk(c);
        if (c === el) atEnd = text.length;
      }
    };
    walk(block);
    if (at < 0) return null;
    const before = text.slice(0, at);
    const mm = [...before.matchAll(/[.!?]["'”’)\]]?\s(?=\S)/g)];
    let start = mm.length ? mm[mm.length - 1].index + mm[mm.length - 1][0].length : 0;
    const after = text.slice(atEnd).match(/[.!?](?=["'”’)\]]?(\s|$))/);
    let end = after ? atEnd + after.index + 1 : text.length;
    while (start < at && /\s/.test(text[start])) start++;
    const find = (pos, isEnd) => {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (isEnd ? n.start < pos : n.start <= pos) return [n.node, Math.min(pos - n.start, n.node.nodeValue.length)];
      }
      return [nodes[0].node, 0];
    };
    try {
      const r = document.createRange();
      r.setStart(...find(start, false));
      r.setEnd(...find(end, true));
      return r;
    } catch { return null; }
  }
  function tintSentences() {
    if (!(globalThis.CSS && CSS.highlights && globalThis.Highlight)) return;
    const recent = [], sus = [];
    const seen = new Set();
    for (const m of document.querySelectorAll('mark.wc-recent, mark.wc-sus')) {
      const r = sentenceRange(m);
      if (!r) continue;
      const sig = r.toString() + '|' + m.classList.contains('wc-sus');
      if (seen.has(sig)) continue;
      seen.add(sig);
      (m.classList.contains('wc-sus') ? sus : recent).push(r);
    }
    recent.length ? CSS.highlights.set('wc-recent-sent', new Highlight(...recent)) : CSS.highlights.delete('wc-recent-sent');
    sus.length ? CSS.highlights.set('wc-sus-sent', new Highlight(...sus)) : CSS.highlights.delete('wc-sus-sent');
  }

  function sameBlock(a, b) { return a.closest('p, li, td, dd, th') === b.closest('p, li, td, dd, th'); }
  function groupCount(cls) { return groups(cls).length; }

  function counts() {
    // Groups of adjacent marks from the same edit count as one highlight.
    return {
      sus: groupCount('wc-sus'),
      recent: groupCount('wc-recent'),
      flag: groupCount('wc-flag'),
      src: document.querySelectorAll('sup.wc-badsrc').length
    };
  }

  // Adjacent marks of the same kind count as one highlight.
  function groups(cls) {
    if (cls === 'wc-src') return [...document.querySelectorAll('sup.wc-badsrc')].map((x) => [x]);
    const all = [...document.querySelectorAll(`mark.${cls}`)];
    const out = [];
    for (const m of all) {
      const prev = out[out.length - 1];
      if (prev && meta.get(prev[prev.length - 1]) === meta.get(m) && sameBlock(prev[prev.length - 1], m)) prev.push(m);
      else out.push([m]);
    }
    return out;
  }

  // Jumps to the next (dir 1) or previous (dir -1) highlight of a kind. Returns { at, of } (1-based) or null.
  function next(kind, dir = 1) {
    const g = groups(`wc-${kind}`);
    if (!g.length) return null;
    cursor[kind] = cursor[kind] < 0 && dir < 0 ? g.length - 1 : (cursor[kind] + dir + g.length) % g.length;
    const target = g[cursor[kind]];
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    target[0].scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
    target.forEach((m) => {
      m.classList.remove('wc-pulse');
      void m.offsetWidth;
      m.classList.add('wc-pulse');
    });
    return { at: cursor[kind] + 1, of: g.length };
  }

  // ---------- hover card ----------
  const TIP_CSS = `
    :host { all: initial; position: fixed; z-index: 2147483001; display: none; }
    .card { width: 320px; font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #202122;
      background: #fff; border: 1px solid #c8ccd1; border-radius: 8px; box-shadow: 0 6px 22px rgba(0,0,0,.2); overflow: hidden; }
    .hd { padding: 6px 10px; font-weight: 700; font-size: 12px; }
    .sus .hd, .src .hd { background: #fee7e6; color: #bf3c2c; } .recent .hd { background: #fef6e7; color: #a66200; } .flag .hd { background: #fff1e0; color: #b35a00; }
    .bd { padding: 8px 10px; }
    .lbl { font-size: 11px; color: #54595d; text-transform: uppercase; letter-spacing: .03em; margin-bottom: 2px; }
    .chg { margin-bottom: 8px; word-wrap: break-word; }
    del { background: #fee7e6; color: #8a1f11; text-decoration: line-through; padding: 0 2px; border-radius: 2px; }
    ins { background: #d5fdf4; color: #0b5e4a; text-decoration: none; padding: 0 2px; border-radius: 2px; }
    .arrow { color: #72777d; margin: 0 4px; }
    .meta { color: #54595d; font-size: 12px; }
    .risk-hi { color: #bf3c2c; font-weight: 700; }
    .links { margin-top: 6px; display: flex; gap: 12px; font-size: 12px; }
    a { color: #36c; text-decoration: none; } a:hover { text-decoration: underline; }
    :host(.dark) .card { background: #1f2023; color: #eaecf0; border-color: #3a3d42; }
    :host(.dark) .meta, :host(.dark) .lbl { color: #a2a9b1; }
    :host(.dark) .sus .hd, :host(.dark) .src .hd { background: #4a1f1b; color: #ff8173; } :host(.dark) .recent .hd { background: #3f3018; color: #e8a33a; }
    :host(.dark) .flag .hd { background: #3f2a14; color: #f0a050; }
    :host(.dark) del { background: #4a1f1b; color: #ffb3aa; } :host(.dark) ins { background: #123d33; color: #8ee8cf; }
    :host(.dark) a { color: #88a3e8; }`;
  let tipHost = null;
  let tip = null;
  let hideTimer = null;
  const clip = (x, n = 220) => globalThis.WikiCheckUtil.clip(x, n);

  function ensureTip() {
    if (tipHost) return;
    tipHost = document.createElement('div');
    tipHost.id = 'wikicheck-tip';
    const sh = tipHost.attachShadow({ mode: 'closed' });
    sh.innerHTML = `<style>${TIP_CSS}</style><div class="card"></div>`;
    tip = sh.querySelector('.card');
    tipHost.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    tipHost.addEventListener('mouseleave', scheduleHide);
    document.body.appendChild(tipHost);
  }
  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (tipHost) tipHost.style.display = 'none'; }, 250);
  }
  function showTip(mark, rectOverride) {
    const m = meta.get(mark);
    if (!m) return;
    ensureTip();
    clearTimeout(hideTimer);
    tipHost.classList.toggle('dark', isDark());
    let html;
    if (m.kind === 'src') {
      html = `<div class="hd">⚠ ${esc(m.label)} source</div><div class="bd">
        <div class="chg">This citation points to <b>${esc(m.domain)}</b>${m.name && m.name.toLowerCase() !== m.domain ? ` (${esc(m.name)})` : ''}.</div>
        <div class="meta">Wikipedia editors rate this site as <b>${esc(m.label.toLowerCase())}</b> in their perennial sources list. Claims that rely only on it deserve extra caution.</div>
        <div class="links"><a href="${esc(m.rspUrl)}" target="_blank">See the WP:RSP entry ↗</a></div></div>`;
    } else if (m.kind === 'flag') {
      html = `<div class="hd">Tagged by Wikipedia editors: ${esc(m.label)}</div><div class="bd">
        <div class="meta">Editors marked this claim as needing attention. Treat it with caution until a source is added or the issue is fixed.</div>
        ${m.help ? `<div class="links"><a href="${esc(m.help)}" target="_blank">What this tag means ↗</a></div>` : ''}</div>`;
    } else {
      const head = m.kind === 'sus' ? '⚠ Possibly vandalized' : '✎ Recently edited';
      const change = m.removed != null
        ? `<div class="lbl">Removed</div><div class="chg"><del>${esc(clip(m.removed))}</del></div>`
        : m.old
        ? `<div class="lbl">Changed</div><div class="chg"><del>${esc(clip(m.old))}</del><span class="arrow">→</span><ins>${esc(clip(m.text))}</ins></div>`
        : `<div class="lbl">Added</div><div class="chg"><ins>${esc(clip(m.text))}</ins></div>`;
      const risk = m.revertRisk != null
        ? ` · revert risk <span class="${m.revertRisk >= 0.75 ? 'risk-hi' : ''}">${Math.round(m.revertRisk * 100)}%</span>` : '';
      const user = m.user ? `<a href="https://${esc(m.host)}/wiki/Special:Contributions/${encodeURIComponent(m.user)}" target="_blank">${esc(m.user)}</a>` : 'hidden user';
      html = `<div class="hd">${head}</div><div class="bd">${change}
        <div class="meta">by ${user} · ${esc(ago(m.timestamp))}${risk}</div>
        <div class="links"><a href="${esc(m.url)}" target="_blank">View full diff ↗</a></div></div>`;
    }
    tip.className = `card ${m.kind}`;
    tip.innerHTML = html;
    tipHost.style.display = 'block';
    const r = rectOverride || mark.getBoundingClientRect();
    const w = 322;
    const th = tip.offsetHeight;
    let x = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    let y = r.bottom + 6;
    if (y + th > window.innerHeight - 8) y = Math.max(8, r.top - th - 6);
    tipHost.style.left = `${x}px`;
    tipHost.style.top = `${y}px`;
  }
  document.addEventListener('mouseover', (e) => {
    const mk = e.target.closest && e.target.closest(HOVER);
    if (mk) showTip(mk);
  });
  document.addEventListener('mouseout', (e) => {
    const mk = e.target.closest && e.target.closest(HOVER);
    const to = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest(HOVER);
    if (mk && !(to && meta.get(to) === meta.get(mk))) scheduleHide();
  });
  window.addEventListener('scroll', () => { if (tipHost) tipHost.style.display = 'none'; }, { passive: true });

  document.addEventListener('click', (e) => {
    const m = e.target.closest && e.target.closest('mark.wc-hl');
    if (m && e.altKey && m.dataset.diff) {
      e.preventDefault();
      window.open(m.dataset.diff, '_blank');
    }
  }, true);

  const registerMeta = (el, m) => meta.set(el, m);
  return { apply, clear, next, counts, registerMeta, showTip, hideTip: scheduleHide };
})();
