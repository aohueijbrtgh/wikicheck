// WikiCheck content script: reads article page signals, asks the background worker for scores,
// and renders a badge next to the title (or in the top right corner) plus a details panel.
(() => {
  if (window.__wikicheckLoaded) return;
  window.__wikicheckLoaded = true;

  const body = document.body;
  const params = new URLSearchParams(location.search);
  const isArticle = body.classList.contains('ns-0') && body.classList.contains('action-view') &&
    !body.classList.contains('page-Main_Page') && !params.has('diff');
  if (!isArticle) return;

  const canonical = document.querySelector('link[rel="canonical"]')?.href || location.href;
  const m = canonical.match(/\/wiki\/([^?#]+)/);
  if (!m) return;
  const { esc, ago, isDark, decode, DEFAULTS } = globalThis.WikiCheckUtil;
  // The site this article is on. WikiCheck's demo page (demo.html) is not on Wikipedia, so it names one.
  const site = globalThis.WikiCheckDemo?.HOST || location.hostname;
  const title = decode(m[1]).replace(/_/g, ' ');
  const oldid = params.get('oldid');

  let lastResult = null;
  let pinEdits = false; // see scrollToEdits
  let lastError = null;
  let settings = { ...DEFAULTS };
  const VERSION = chrome.runtime.getManifest().version;
  // Quick check: scores, suspected vandalism, recent edits and unreliable sources.
  // Research: adds source types, source age, and every dispute tag and talk page thread.
  const quick = () => settings.mode !== 'research';
  // MediaWiki's page config is inline in <head>.
  const pageConfig = (name) => {
    for (const sc of document.head.querySelectorAll('script:not([src])')) {
      const m = sc.textContent.match(new RegExp(`"${name}":(\\d+)`));
      if (m) return m[1];
    }
    return null;
  };
  const revid = pageConfig('wgCurRevisionId');
  // On a pending-changes page, readers who aren't logged in see the last accepted version, not the newest edit.
  const shownRev = pageConfig('wgRevisionId');
  const stable = !oldid && shownRev && revid && shownRev !== revid ? shownRev : null;
  // Chrome's Translate rewrites the article text, which then no longer matches the edits or the cited sources.
  const translated = () => /\btranslated-(ltr|rtl)\b/.test(document.documentElement.className);
  let lastCheck = null;
  let hlCounts = { sus: 0, recent: 0, flag: 0, src: 0 };
  let domCache = null;
  let srcResult = null;
  let history = null; // { months, complete } once loaded
  let historyState = 'idle';
  let research = null; // source types, source ages, dispute tags (read from the page)
  let talk = null; // talk page activity, once loaded
  const contentRoot = () => document.querySelector('#mw-content-text .mw-parser-output');

  function applyHighlights() {
    if (!lastResult) return;
    const on = settings.highlights && !translated();
    hlCounts = WikiCheckHL.apply(contentRoot(), lastResult, { enabled: on, flagged: settings.flagged, recent: true });
    hlCounts.src = WikiCheckSources.mark(contentRoot(), on ? srcResult : null, WikiCheckHL.registerMeta, { sentences: true });
    applyResearch();
    refreshPanel();
  }

  // Re-read after highlights are drawn, since wrapping text in highlight marks moves text nodes.
  function applyResearch() {
    WikiCheckResearch.applyAgeChips(null, false);
    research = WikiCheckResearch.analyze(contentRoot());
    WikiCheckResearch.applyTypes(research, settings.sourceTypes && settings.highlights && !quick());
    WikiCheckResearch.applyAgeChips(research, settings.ageChips && !quick());
    if (lastResult) renderBadge(); // dispute chip depends on the research data
  }

  function loadTalk() {
    chrome.runtime.sendMessage({ type: 'talk', payload: { host: site, title } }, (res) => {
      talk = chrome.runtime.lastError || !res || !res.ok ? { error: true } : res.talk;
      renderBadge();
      refreshPanel();
    });
  }

  // Article links in reading order (first appearance), leaving out navboxes, references and hatnotes,
  // with how often each linked subject is mentioned in the article (by title or by any link text used for it).
  const LINK_SKIP = '.navbox, .reflist, ol.references, .hatnote, .metadata, .sistersitebox, .authority-control, .mw-editsection, .catlinks, .portalbox, .noprint';
  function bodyLinks() {
    const root = contentRoot();
    if (!root) return [];
    const byTitle = new Map();
    // Wikipedia writes article links either as "/wiki/X" or as full addresses on the same site.
    for (const a of root.querySelectorAll('a[href*="/wiki/"]')) {
      if (a.closest(LINK_SKIP) || a.hostname !== site) continue;
      const m = a.pathname.match(/^\/wiki\/([^#?]+)/);
      if (!m) continue;
      const t = decode(m[1]).replace(/_/g, ' ');
      if (/^[^:]+:/.test(t) && !/^[^:]+: /.test(t)) continue; // namespaces like File:, Help:, Category:
      if (t === title) continue;
      let e = byTitle.get(t);
      if (!e) { e = { t, links: 0, aliases: new Set() }; byTitle.set(t, e); }
      e.links++;
      const txt = (a.textContent || '').trim();
      if (txt.length >= 2 && txt.length <= 60) e.aliases.add(txt);
    }
    const out = [...byTitle.values()].slice(0, 400);
    for (const e of out) e.count = Math.max(e.links, mentions([e.t, ...e.aliases]));
    return out.map((e) => ({ t: e.t, count: e.count, links: e.links }));
  }

  // Counts phrases with a table of every 1- to 5-word sequence in the article text, built once.
  let ngramCache = null;
  const normWords = (x) => x.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
  function ngrams() {
    if (ngramCache) return ngramCache;
    const root = contentRoot();
    const parts = [];
    if (root) {
      for (const el of root.querySelectorAll('p, li, dd, td, th, figcaption, blockquote')) {
        if (el.closest(LINK_SKIP)) continue;
        if (el.querySelector('p, li, dd, td, th')) continue; // count each piece of text once
        parts.push(el.textContent);
      }
    }
    const words = normWords(parts.join(' \n '));
    const map = new Map();
    for (let i = 0; i < words.length; i++) {
      let k = '';
      for (let n = 0; n < 5 && i + n < words.length; n++) {
        k = n ? k + ' ' + words[i + n] : words[i];
        map.set(k, (map.get(k) || 0) + 1);
      }
    }
    ngramCache = map;
    return map;
  }
  function mentions(terms) {
    const map = ngrams();
    let best = 0;
    const seen = new Set();
    for (const raw of terms) {
      for (const variant of [raw, raw.replace(/\s*\([^)]*\)\s*$/, '')]) {
        const w = normWords(variant);
        if (!w.length || w.length > 5) continue;
        const k = w.join(' ');
        if (seen.has(k)) continue;
        seen.add(k);
        if (k.length < 3) continue;
        best = Math.max(best, (map.get(k) || 0) + (/s$/.test(k) ? 0 : map.get(k + 's') || 0)); // plural too
      }
    }
    return best;
  }

  // ---------- page signals ----------
  const domSignals = () => globalThis.WikiCheckDomSignals(document.querySelector('#mw-content-text .mw-parser-output'));

  // ---------- UI ----------
  const host = document.createElement('span');
  host.id = 'wikicheck-host';
  host.setAttribute('translate', 'no'); // keep Chrome's Translate out of WikiCheck's own text
  host.classList.add('notranslate');
  // Closed: scripts on the Wikipedia page can't reach into the badge or panel. WikiCheck's own scripts get it from
  // WikiCheckPanel, which lives in the extension's script world (the page can't see it; the demo tour uses it).
  const shadow = host.attachShadow({ mode: 'closed' });
  globalThis.WikiCheckPanel = { root: () => shadow };
  shadow.innerHTML = `<style>${globalThis.WIKICHECK_CSS}</style>
    <button class="badge loading" part="badge" title="WikiCheck: click for details" aria-expanded="false" aria-controls="wc-panel">
      <span class="chip"><span class="dot"></span><span class="lbl">Accuracy</span><b class="acc">…</b></span>
      <span class="chip"><span class="dot"></span><span class="lbl">Reliability</span><b class="rel">…</b></span>
      <span class="relchip" hidden></span>
      <span class="alert" hidden></span>
      <span class="srcchip" hidden></span>
      <span class="srcchip dispchip" hidden></span>
      <span class="sumchip" hidden></span>
    </button>
    <button class="mapbtn modebtn" title="Switch between Quick check and Research"></button>
    <button class="mapbtn" title="Open the link map in Chrome's side panel">🗺 Map</button>
    <div class="panel" id="wc-panel" role="region" aria-label="WikiCheck details" hidden></div>
    <div class="sr" aria-live="polite" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)"></div>`;
  const badge = shadow.querySelector('.badge');
  const panel = shadow.querySelector('.panel');
  function refreshPanel() { if (!panel.hidden) renderPanel(); }
  const announce = (text) => { shadow.querySelector('.sr').textContent = text; };
  // Opens or closes the panel. An open panel is pinned where it is on screen (unless the badge itself is pinned to
  // the corner), so jumping to a highlight, which scrolls the article, doesn't carry the panel away with it.
  function showPanel(open) {
    panel.hidden = !open;
    badge.setAttribute('aria-expanded', String(open));
    if (open) pinPanel();
  }
  function pinPanel() {
    const fixedHost = settings.position === 'corner' || !document.querySelector('#firstHeading');
    panel.classList.toggle('pinned', !fixedHost);
    if (fixedHost) { panel.style.top = panel.style.left = panel.style.maxHeight = ''; return; }
    const b = host.getBoundingClientRect();
    const top = Math.max(8, Math.min(b.bottom + 6, innerHeight - 240));
    panel.style.top = `${top}px`;
    panel.style.left = `${Math.max(8, Math.min(b.left, innerWidth - 400))}px`;
    panel.style.maxHeight = `${Math.max(200, Math.min(innerHeight * 0.7, innerHeight - top - 12))}px`;
  }
  window.addEventListener('resize', () => { if (!panel.hidden) pinPanel(); });

  function place() {
    host.classList.toggle('dark', isDark());
    shadow.host.dataset.pos = settings.position;
    if (settings.position === 'corner') {
      document.body.appendChild(host);
    } else {
      const h1 = document.querySelector('#firstHeading');
      if (h1) h1.appendChild(host); else document.body.appendChild(host);
    }
    shadow.querySelector('.badge').classList.toggle('corner', settings.position === 'corner' || !document.querySelector('#firstHeading'));
    panel.classList.toggle('corner', settings.position === 'corner');
  }

  badge.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const path = e.composedPath();
    const fromDisputes = path.includes(badge.querySelector('.dispchip'));
    // The edit alert ("Suspicious edit", "Check recent edit"…) jumps to the list of recent edits.
    const fromAlert = path.includes(badge.querySelector('.alert')) && !!lastResult;
    showPanel(fromDisputes || fromAlert ? true : panel.hidden);
    if (!panel.hidden) {
      panel.scrollTop = 0; // a newly opened panel starts at the top
      renderPanel();
      loadHistory();
      // The dispute / talk debate chip jumps straight to the list of debates.
      // Scrolls only the panel; scrollIntoView would also scroll the article page.
      const d = fromDisputes && panel.querySelector('.disputes');
      if (d) panel.scrollTop += d.getBoundingClientRect().top - panel.getBoundingClientRect().top;
      pinEdits = fromAlert;
      if (fromAlert) {
        const r = panel.querySelector('details.recent');
        if (r) r.open = true;
        scrollToEdits();
      }
    }
  });
  const modeBtn = shadow.querySelector('.modebtn');
  function renderModeBtn() {
    modeBtn.textContent = quick() ? '⚡ Quick check' : '🔬 Research';
    modeBtn.classList.toggle('research', !quick());
    modeBtn.title = quick() ? 'Quick check: vandalism, recent edits, [citation needed] tags, unreliable sources and talk page debates. Click for Research mode (adds source types, source age and the full list of disputes).'
      : 'Research: everything. Click for Quick check (vandalism, recent edits, [citation needed] tags and unreliable sources).';
  }
  modeBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.isTrusted) return; // settings change only on a real click, never from a script on the page
    chrome.storage.sync.set({ mode: quick() ? 'research' : 'quick' });
  });
  shadow.querySelector('.mapbtn:not(.modebtn)').addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    chrome.runtime.sendMessage({ type: 'openMap' });
  });
  let jumpKind = null; // the kind of highlight being stepped through, and where you are: { at, of }
  let jumpPos = null;
  // A click on the article closes the panel, except on a highlight (you may be stepping through them).
  document.addEventListener('click', (e) => { if (!e.composedPath().includes(host) && !e.target.closest?.('mark.wc-hl')) showPanel(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) {
      const inside = shadow.activeElement && panel.contains(shadow.activeElement);
      showPanel(false);
      if (inside) badge.focus(); // keyboard users land back on the badge
      return;
    }
    // n / Shift+N step through the highlights of the kind last picked in the panel.
    if ((e.key === 'n' || e.key === 'N') && jumpKind && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = e.composedPath()[0];
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      jump(jumpKind, e.shiftKey ? -1 : 1);
    }
  });
  function jump(kind, dir) {
    jumpKind = kind;
    jumpPos = WikiCheckHL.next(kind, dir);
    const j = panel.querySelector('.jump');
    if (j) j.outerHTML = jumpBar();
    wireJump();
  }
  const KIND_NAME = { sus: 'possibly vandalized', recent: 'recently edited', flag: 'tagged by editors', src: 'unreliable source' };
  function jumpBar() {
    if (!jumpKind || !jumpPos) return '<div class="jump" style="display:none"></div>';
    return `<div class="jump"><button class="jp" aria-label="Previous">◀</button><span class="small">${jumpPos.at} of ${jumpPos.of} ${KIND_NAME[jumpKind]}</span><button class="jn" aria-label="Next">▶</button>
      <span class="muted small">or press n / Shift+N</span></div>`;
  }
  function wireJump() {
    const j = panel.querySelector('.jump');
    if (!j) return;
    j.querySelector('.jp')?.addEventListener('click', () => jump(jumpKind, -1));
    j.querySelector('.jn')?.addEventListener('click', () => jump(jumpKind, 1));
  }

  const tone = (s) => (s >= 75 ? 'good' : s >= 50 ? 'mid' : 'bad');
  // One-line hover help for the two scores (badge chips and panel boxes).
  const ACC_TIP = (n) => `Accuracy ${n}/100: how well written and well sourced the article is (quality rating, citations, unreliable sources, cleanup tags). Click for the breakdown.`;
  const REL_TIP = (n, note) => `Reliability ${n}/100: how unlikely the article is to show vandalism in the next 30 days (past reverts, how busy and anonymous editing is).${note ? ' ' + note : ''} Click for the breakdown.`;

  function renderBadge() {
    if (!lastResult && !lastError) return; // the talk page can answer before the scores do
    badge.classList.remove('loading');
    const chips = badge.querySelectorAll('.chip');
    const alert = badge.querySelector('.alert');
    badge.querySelector('.relchip').hidden = true; // shown again below when it applies
    if (lastError) {
      chips.forEach((c) => (c.hidden = true));
      alert.hidden = false;
      alert.className = 'alert err';
      alert.textContent = 'WikiCheck: unavailable';
      alert.title = `Could not score this page: ${lastError}. Click for details and to try again.`;
      return;
    }
    const r = lastResult;
    if (r.disambig) {
      // A list of links to other articles: there is nothing to score.
      chips.forEach((c) => (c.hidden = true));
      alert.hidden = false;
      alert.className = 'alert ok';
      alert.textContent = 'Disambiguation page: not scored';
      alert.title = 'This page only lists articles with similar names, so WikiCheck does not score it. Open one of the articles to see its scores.';
      badge.querySelectorAll('.srcchip, .sumchip').forEach((e) => (e.hidden = true));
      return;
    }
    chips.forEach((c) => (c.hidden = false));
    chips[0].className = `chip ${tone(r.accuracy)}`;
    chips[0].querySelector('b').textContent = r.accuracy;
    chips[0].title = ACC_TIP(r.accuracy);
    chips[1].className = `chip ${tone(r.reliability)}`;
    chips[1].querySelector('b').textContent = r.reliability;
    chips[1].title = REL_TIP(r.reliability, r.reliabilityNote);
    // Shown on the badge so readers see why a protected, watched page scores low without opening the panel.
    const rc = badge.querySelector('.relchip');
    rc.hidden = !r.reliabilityTag;
    rc.textContent = r.reliabilityTag || '';
    rc.title = r.reliabilityNote ? `Why Reliability is not higher: ${r.reliabilityNote}` : '';
    if (r.status.short) {
      alert.hidden = false;
      alert.className = `alert ${r.status.level}`;
      alert.textContent = r.status.short;
      alert.title = `${r.status.text} Click for the edits and the last good version.`;
    } else alert.hidden = true;
    const sc = badge.querySelector('.srcchip');
    const nBad = srcResult ? srcResult.bad : 0;
    sc.hidden = !nBad;
    sc.textContent = `⚠ ${nBad} unreliable source${nBad === 1 ? '' : 's'}`;
    sc.title = `${nBad === 1 ? 'One citation uses a site' : `${nBad} citations use sites`} that Wikipedia's list of perennial sources rates unreliable or deprecated. The sentences they back are highlighted in red.`;
    const dc = badge.querySelector('.dispchip');
    const strong = research ? research.disputes.banners.filter((b) => b.strong).length : 0;
    const factTalk = talk && !talk.error ? talk.factThreads : 0;
    const bits = [];
    if (strong) bits.push(`⚑ ${strong === 1 ? 'Disputed' : strong + ' dispute tags'}`);
    if (factTalk) bits.push(`💬 ${factTalk} talk debate${factTalk === 1 ? '' : 's'}`);
    dc.hidden = !bits.length;
    dc.textContent = bits.join(' · ');
    const factNames = factTalk ? talk.threads.filter((t) => t.fact && t.users >= 2).map((t) => '• ' + t.name) : [];
    dc.title = factNames.length ? `Talk page debates about facts or sources:\n${factNames.join('\n')}\nClick to see them with links.` : strong ? 'The article carries dispute or neutrality tags from editors. Click to see them.' : 'Click for details';
    renderSummaryChip();
  }

  // After "Check all": the share of readable citations whose source supports the sentence.
  function renderSummaryChip() {
    const el = badge.querySelector('.sumchip');
    const c = lastCheck;
    if (!c || c.needPermission || (!c.finished && !c.done)) { el.hidden = true; return; }
    el.hidden = false;
    if (!c.finished) { el.className = 'sumchip run'; el.textContent = `Checking ${c.done}/${c.total}…`; el.title = 'Checking citations against their sources'; return; }
    const judged = (c.good || 0) + (c.mid || 0) + (c.bad || 0);
    const pct = (n) => Math.round((100 * n) / judged);
    if (!judged) { el.className = 'sumchip'; el.textContent = '? sources unreadable'; el.title = `None of the ${c.unk || 0} checked citations could be read.`; return; }
    el.className = `sumchip ${tone(pct(c.good))}`;
    el.textContent = `✓ ${pct(c.good)}% supported${c.stopped ? ' (stopped early)' : ''}`;
    el.title = `Of ${judged} citations whose source could be read: ${pct(c.good)}% supported, ${pct(c.mid || 0)}% partly, ${pct(c.bad || 0)}% not confirmed.` +
      (c.unk ? ` ${c.unk} more couldn't be read and aren't counted.` : '') + (c.stopped ? ` Stopped after ${c.done} of ${c.total} citations, so this covers only part of the article.` : '') + (c.savedAt ? ` Saved check from ${ago(c.savedAt)}.` : '');
  }

  function rows(list) {
    return list.map((x) => `<tr><td>${esc(x.label)}</td><td class="v">${esc(x.value)}</td>
      <td class="s">${x.score == null ? '' : `<span class="pill ${tone(x.score)}">${x.score}</span>`}</td></tr>`).join('');
  }

  // Redraws the panel but keeps your place: open or closed sections and the scroll position stay as they were,
  // so the panel doesn't jump when the talk page, history or new results arrive.
  const sectionKey = (d) => (d.querySelector('summary')?.firstChild?.textContent || '').replace(/[\d()]/g, '').trim();
  // After a click on the edit alert, the panel stays on the recent edits while the history chart above
  // them loads, until the reader scrolls or clicks in the panel.
  function scrollToEdits() {
    const r = panel.querySelector('details.recent');
    if (r) panel.scrollTop += r.getBoundingClientRect().top - panel.getBoundingClientRect().top;
  }
  for (const ev of ['wheel', 'pointerdown', 'keydown', 'touchstart']) panel.addEventListener(ev, () => { pinEdits = false; }, { passive: true });
  function renderPanel() {
    const open = new Map([...panel.querySelectorAll('details')].map((d) => [sectionKey(d), d.open]));
    const top = panel.scrollTop;
    // Keeps keyboard focus on the same control when the panel is redrawn.
    const f = shadow.activeElement && panel.contains(shadow.activeElement) ? shadow.activeElement : null;
    const fSel = f && (f.dataset.kind ? `[data-kind="${f.dataset.kind}"]` : f.dataset.mode ? `[data-mode="${f.dataset.mode}"]` : f.classList.length ? '.' + [...f.classList].join('.') : null);
    drawPanel();
    if (fSel) panel.querySelector(fSel)?.focus({ preventScroll: true });
    for (const d of panel.querySelectorAll('details')) {
      const k = sectionKey(d);
      if (open.has(k) && d.open !== open.get(k)) d.open = open.get(k);
    }
    panel.scrollTop = top;
    if (pinEdits) scrollToEdits();
  }
  function drawPanel() {
    if (lastError) {
      panel.innerHTML = `<div class="hd"><b>WikiCheck</b></div><p class="muted">Could not score this page: ${esc(lastError)}</p>
        <button class="btn refresh">Try again</button>`;
      panel.querySelector('.refresh').onclick = (e) => { if (e.isTrusted) run(true); };
      return;
    }
    if (!lastResult) { panel.innerHTML = '<p class="muted">Checking this article…</p>'; return; }
    const r = lastResult;
    if (r.disambig) {
      panel.innerHTML = `<div class="hd"><b>WikiCheck</b><span class="muted small">${esc(r.title)}</span></div>
        <p>This is a disambiguation page: it only lists articles with similar names, so WikiCheck doesn't score it. Open one of the articles to see its scores.</p>`;
      return;
    }
    const edits = r.recentEdits.length
      ? r.recentEdits.map((e) => `<li class="${e.suspicious ? 'sus' : e.watch ? 'watch' : ''}">
          <div><b>${esc(e.user || 'hidden')}</b>${e.anon ? ' <span class="tag">anon/temp</span>' : e.editCount != null ? ` <span class="tag">${e.editCount.toLocaleString()} edits</span>` : ''}
          <span class="muted">· ${ago(e.timestamp)}${e.sizeDelta != null ? ` · ${e.sizeDelta > 0 ? '+' : ''}${e.sizeDelta} bytes` : ''}</span></div>
          <div class="muted small">${esc(e.comment || '(no edit summary)')}</div>
          <div class="small">Revert risk: ${e.revertRisk == null ? 'n/a' : `<b class="${(e.revertRiskAdj ?? e.revertRisk) >= 0.75 ? 'badtxt' : ''}">${Math.round(e.revertRisk * 100)}%</b>${e.revertRiskAdj != null && Math.round(e.revertRiskAdj * 100) !== Math.round(e.revertRisk * 100) ? ` <span class="muted">(${Math.round(e.revertRiskAdj * 100)}% after editor experience)</span>` : ''}`}
          ${e.flags.length ? ` · <span class="badtxt">${esc(e.flags.join(', '))}</span>` : ''}
          ${e.url ? ` · <a href="${esc(e.url)}" target="_blank">view diff</a>` : ''}</div></li>`).join('')
      : '<li class="muted">None. The newest edit was made or reviewed by an experienced editor.</li>';
    panel.innerHTML = `
      <div class="hd"><b>WikiCheck</b><span class="muted small">${esc(r.title)}</span></div>
      <div class="modes" role="radiogroup" aria-label="Mode">
        <button class="mode ${quick() ? 'on' : ''}" data-mode="quick" role="radio" aria-checked="${quick()}">Quick check</button>
        <button class="mode ${quick() ? '' : 'on'}" data-mode="research" role="radio" aria-checked="${!quick()}">Research</button>
      </div>
      <div class="status ${r.status.level}">${esc(r.status.text)}</div>
      ${r.lastGood ? `<div class="lastgood">
        <div><b>Last good version</b> <span class="muted small">${r.lastGood.timestamp ? ago(r.lastGood.timestamp) : ''} · before the newest ${r.lastGood.skipped > 1 ? r.lastGood.skipped + ' edits' : 'edit'}</span></div>
        <div class="lg-btns"><a class="btn primary" href="${esc(r.lastGood.viewUrl)}">Open last good version</a>
        <a class="btn" href="${esc(r.lastGood.compareUrl)}" target="_blank">See what changed since</a></div></div>` : ''}
      <div class="scores">
        <div class="score ${tone(r.accuracy)}" title="${esc(ACC_TIP(r.accuracy).replace(' Click for the breakdown.', ' The breakdown is below.'))}"><div class="num">${r.accuracy}</div><div>Accuracy</div></div>
        <div class="score ${tone(r.reliability)}" title="${esc(REL_TIP(r.reliability, r.reliabilityNote).replace(' Click for the breakdown.', ' The breakdown is below.'))}"><div class="num">${r.reliability}</div><div>Reliability</div></div>
      </div>
      ${r.reliabilityNote ? `<p class="note">🛡 Reliability: ${esc(r.reliabilityNote)}</p>` : ''}
      ${r.notes.map((n) => `<p class="note">${esc(n)}</p>`).join('')}
      ${r.pending ? `<p class="small"><a href="${esc(r.pending.url)}" target="_blank">See the pending edit${r.pending.count === 1 ? '' : 's'}</a></p>` : ''}
      ${translated() ? '<p class="note">Chrome has translated this page, so highlights and source checks are off: they need the original text. Show the original to use them.</p>' : ''}
      <div class="legend">
        <label class="toggle"><input type="checkbox" class="hl-toggle" ${settings.highlights ? 'checked' : ''}> Highlight text in the article</label>
        <div class="keys">
          <button class="key sus" data-kind="sus" title="Text added by recent edits that look like vandalism. Click to jump to the next one." ${hlCounts.sus ? '' : 'disabled'}><span class="sw"></span>Possibly vandalized <b>${hlCounts.sus}</b></button>
${`<button class="key recent" data-kind="recent" title="Text changed by recent edits. Change the window in the toolbar popup. Click to jump to the next one." ${hlCounts.recent ? '' : 'disabled'}><span class="sw"></span>Edited in last ${settings.recentDays > 0 ? (settings.recentDays === 1 ? '24 h' : settings.recentDays + ' days') : '(off)'} <b>${hlCounts.recent}</b></button>`}
<button class="key flag" data-kind="flag" title="Claims editors tagged [citation needed], [dubious] and similar. Click to jump to the next one." ${hlCounts.flag ? '' : 'disabled'}><span class="sw"></span>Tagged by editors <b>${hlCounts.flag}</b></button>
          <button class="key src" data-kind="src" title="Sentences backed by sites Wikipedia rates unreliable. Click to jump to the next one." ${hlCounts.src ? '' : 'disabled'}><span class="sw"></span>Unreliable sources <b>${srcResult ? srcResult.bad : 0}</b></button>
        </div>
        ${settings.highlights && !r.hlPending && !hlCounts.sus && !hlCounts.recent && !hlCounts.flag ? `<div class="note">Nothing to highlight here. ${oldid ? 'You are viewing an old revision, so recent edits are not highlighted.' : r.windowEdits ? `${r.windowEdits} recent edit${r.windowEdits > 1 ? 's' : ''} only changed references, links or formatting, which can't be shown in the text.` : r.windowSkipped > 0 ? `No edits by people to show from the last ${settings.recentDays === 1 ? '24 hours' : settings.recentDays + ' days'}: the ${r.windowSkipped} edit${r.windowSkipped > 1 ? 's' : ''} in that time ${r.windowSkipped > 1 ? 'were bot edits, reverts or reverted edits' : 'was a bot edit, a revert or a reverted edit'}, which aren't highlighted.` : settings.recentDays > 0 ? `No edits in the last ${settings.recentDays === 1 ? '24 hours' : settings.recentDays + ' days'}. You can widen the window in the toolbar popup.` : 'Highlighting of recent edits is off. Turn it on in the toolbar popup.'}</div>` : ''}
        ${r.windowCapped ? `<div class="muted small">This article had ${r.windowEdits} edits in the window; the newest 60 are highlighted.</div>` : ''}
        ${r.windowShort ? `<div class="muted small">This article is so busy that its last 200 edits don't reach back the full ${settings.recentDays} days, so older edits in the window aren't shown.</div>` : ''}
        ${jumpBar()}
        ${lastResult.hlPending ? '<div class="muted small">Loading the highlights for recent edits…</div>' : ''}
        <div class="muted small">Click a color to jump to the next one. Hover a highlight to see what changed and who did it; Alt+click opens the diff.</div>
        <div class="checkall">
          <button class="btn ca-btn" ${WikiCheckVerify.isStopping() || translated() ? 'disabled' : ''}>${caLabel()}</button>
          <span class="muted small ca-status">${checkStatus()}</span>
        </div>
        <div class="muted small">Or hover any citation like [1] and click <b>✓ check</b>. Each [n] gets a mark: <b class="vb g">✓</b> supported, <b class="vb m">~</b> partly, <b class="vb b">✗</b> not confirmed (grey, not a claim that it's wrong), <b class="vb u">?</b> couldn't read.</div>
      </div>
      ${quick() ? renderTalkDebates() : ''}
      ${quick() ? `<p class="muted small">Quick check shows suspected vandalism, recent edits, [citation needed] and other editor tags, unreliable sources and talk page debates about facts. Switch to <b>Research</b> for source types, source age, and every dispute tag and talk page thread.</p>` : renderResearch()}
      <details><summary>Accuracy breakdown <span class="q">how is this computed?</span></summary>
        <p class="explain">${esc(r.explain.accuracy)}</p><table>${rows(r.accuracyBreakdown)}</table></details>
      <details><summary>Reliability breakdown <span class="q">how is this computed?</span></summary>
        <p class="explain">${esc(r.explain.reliability)}</p><table>${rows(r.reliabilityBreakdown)}</table></details>
      <details class="hist" open><summary>Stability history <span class="q">last 12 months</span></summary>
        <div class="histbody">${renderHistory()}</div></details>
      <details class="recent" ${r.status.level === 'bad' ? 'open' : ''}><summary>Unreviewed recent edits (${r.recentEdits.length})</summary>
        <p class="explain">${esc(r.explain.status)}</p><ul class="edits">${edits}</ul></details>
      <div class="ft">
        <a href="${esc(r.historyUrl)}" target="_blank">Page history</a>
        ${r.lastEdit.url ? `<a href="${esc(r.lastEdit.url)}" target="_blank">Last edit (${ago(r.lastEdit.timestamp)})</a>` : ''}
        <a href="${esc(reportUrl())}" target="_blank" rel="noreferrer" title="Opens a new issue on WikiCheck's GitHub page (needs a GitHub account)">Report a wrong score or flag</a>
        <button class="btn refresh">Refresh</button>
      </div>
      <div class="ver muted small">WikiCheck ${esc(VERSION)}${r.cached ? ' · saved result from the last few minutes' : ''}</div>`;
    panel.querySelector('.refresh').onclick = (e) => { if (e.isTrusted) run(true); };
    panel.querySelector('.ca-btn').onclick = (e) => {
      e.stopPropagation();
      // Only a real click starts downloads, not a script on the Wikipedia page pressing the button.
      if (!e.isTrusted) return;
      if (WikiCheckVerify.isRunning()) {
        WikiCheckVerify.stopAll();
        e.currentTarget.textContent = caLabel();
        e.currentTarget.disabled = true;
        const st = panel.querySelector('.ca-status');
        if (st) st.textContent = checkStatus();
        return;
      }
      startCheckAll();
    };
    // Settings change only on a real click: a script on the page can't switch highlights or modes (they sync to all
    // your devices). A script's click() on a checkbox is cancelled before it ticks it, since the change event that
    // follows would count as trusted.
    const real = (e, f) => { if (e.isTrusted) f(); };
    panel.querySelectorAll('input[type="checkbox"]').forEach((c) => c.addEventListener('click', (e) => { if (!e.isTrusted) e.preventDefault(); }));
    panel.querySelectorAll('.mode').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); real(e, () => chrome.storage.sync.set({ mode: b.dataset.mode })); }));
    panel.querySelector('.hl-toggle').onchange = (e) => real(e, () => chrome.storage.sync.set({ highlights: e.target.checked }));
    panel.querySelectorAll('.key').forEach((b) => (b.onclick = () => jump(b.dataset.kind, 1)));
    wireJump();
    panel.querySelector('details.hist').addEventListener('toggle', (e) => { if (e.target.open) loadHistory(); });
    wireChart();
    const st = panel.querySelector('.types-toggle');
    if (st) st.onchange = (e) => real(e, () => chrome.storage.sync.set({ sourceTypes: e.target.checked }));
    const ag = panel.querySelector('.age-toggle');
    if (ag) ag.onchange = (e) => real(e, () => chrome.storage.sync.set({ ageChips: e.target.checked }));
  }

  // ---------- check all citations ----------
  let waitingForGrant = false; // Check all asked for permission; it starts again once that is granted
  function startCheckAll() {
    lastCheck = { done: 0, total: WikiCheckVerify.total() };
    WikiCheckVerify.checkAll((c) => {
      lastCheck = c;
      renderSummaryChip();
      if (c.finished) {
        saveChecks(true);
        if (!c.needPermission) announce(`Check finished: ${c.good || 0} supported, ${c.mid || 0} partly, ${c.bad || 0} not confirmed, ${c.unk || 0} can't be read.`);
      }
      const st = panel.querySelector('.ca-status');
      if (st) st.textContent = checkStatus();
      const b = panel.querySelector('.ca-btn');
      if (b) { b.textContent = c.finished ? '✓ Check all citations' : caLabel(); b.disabled = !c.finished && WikiCheckVerify.isStopping(); }
      if (c.needPermission && c.finished) { waitingForGrant = true; chrome.runtime.sendMessage({ type: 'grantSources' }); }
    });
    renderPanel();
  }
  // A new issue on WikiCheck's GitHub page, with the article and version filled in (opened only when you click it).
  function reportUrl() {
    const r = lastResult;
    const body = `Article: https://${site}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}\nWikiCheck ${VERSION}${r ? `, Accuracy ${r.accuracy}, Reliability ${r.reliability}, status: ${r.status.text}` : ''}\n\nWhat looks wrong:\n`;
    return `https://github.com/aohueijbrtgh/wikicheck/issues/new?title=${encodeURIComponent('Wrong score or flag: ' + title)}&body=${encodeURIComponent(body)}`;
  }
  // After Stop, sources already being downloaded still finish (up to about 20 seconds), so the button says so.
  function caLabel() { return !WikiCheckVerify.isRunning() ? '✓ Check all citations' : WikiCheckVerify.isStopping() ? 'Stopping…' : 'Stop checking'; }
  function checkStatus() {
    const c = lastCheck;
    if (!c) { const n = WikiCheckVerify.total(); return `${n} citations${n > WikiCheckVerify.LIMIT ? ` (the first ${WikiCheckVerify.LIMIT} are checked)` : ''}. Downloads each cited source once; can take a minute.`; }
    if (c.needPermission) return 'Allow source checks in the tab that just opened. The check starts by itself once you do.';
    if (c.savedAt) return `Saved check from ${ago(c.savedAt)}: ✓ ${c.good || 0} supported · ~ ${c.mid || 0} partly · ✗ ${c.bad || 0} not confirmed · ? ${c.unk || 0} can't be read. Check again to update it (saved sources aren't downloaded again).`;
    const parts = `✓ ${c.good || 0} supported · ~ ${c.mid || 0} partly · ✗ ${c.bad || 0} not confirmed · ? ${c.unk || 0} can't be read`;
    const why = Object.entries(c.why || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(', ');
    const tail = c.finished && why ? `. Can't read (not counted as wrong): ${why}.` : '';
    if (c.finished && c.stopped) return `Stopped after ${c.done} of ${c.total}: ${parts}${tail}`;
    if (!c.finished && WikiCheckVerify.isStopping()) return `Stopping: finishing the downloads already started (${c.done} of ${c.total} checked)… ${parts}`;
    return c.finished ? `Done: ${parts}${tail}` : `Checking ${c.done} of ${c.total}… ${parts}`;
  }

  // ---------- research section: disputes, source types, source age ----------
  // Quick check: just the talk page threads about facts or sources, each linking to its section.
  function renderTalkDebates() {
    const list = talk && !talk.error && talk.threads ? talk.threads.filter((t) => t.fact && t.users >= 2) : [];
    if (!list.length) return '';
    return `<div class="disputes"><b>Talk page debates about facts or sources</b> <span class="muted small">(last 30 days)</span>
      <ul class="talk">${list.map((t) => `<li class="fact"><a href="${esc(t.url)}" target="_blank">${esc(t.name)}</a> <span class="muted small">${t.edits} edit${t.edits === 1 ? '' : 's'}, ${t.users} ${t.users === 1 ? 'person' : 'people'}, ${ago(t.last)}</span></li>`).join('')}</ul>
      <a class="small" href="${esc(talk.url)}" target="_blank">Open talk page</a></div>`;
  }

  function renderResearch() {
    if (!research) return '';
    const d = research.disputes;
    const inline = Object.entries(d.inline).sort((a, b) => b[1] - a[1]);
    const anyDispute = d.banners.length || inline.length || (talk && talk.factThreads);
    let talkHtml;
    if (!talk) talkHtml = '<p class="muted small">Loading talk page activity…</p>';
    else if (talk.error) talkHtml = '<p class="muted small">Could not load the talk page.</p>';
    else if (!talk.exists) talkHtml = '<p class="muted small">This article has no talk page yet.</p>';
    else talkHtml = `<p class="small">Talk page: <b>${talk.edits}</b> edit${talk.edits === 1 ? '' : 's'} by <b>${talk.editors}</b> ${talk.editors === 1 ? 'person' : 'people'} in the last 30 days. <a href="${esc(talk.url)}" target="_blank">Open talk page</a></p>
      ${talk.threads.length ? `<ul class="talk">${talk.threads.map((t) => `<li${t.fact ? ' class="fact"' : ''}><a href="${esc(t.url)}" target="_blank">${esc(t.name)}</a> <span class="muted small">${t.edits} edit${t.edits === 1 ? '' : 's'}, ${t.users} ${t.users === 1 ? 'person' : 'people'}, ${ago(t.last)}${t.fact ? ' · about facts or sources' : ''}</span></li>`).join('')}</ul>` : ''}`;
    const tc = research.typeCounts;
    const total = Object.values(tc).reduce((a, b) => a + b, 0) || 1;
    const order = ['journal', 'book', 'news', 'web', 'other', 'none'];
    const T = WikiCheckResearch.TYPES;
    const bar = order.filter((k) => tc[k]).map((k) => `<span class="seg t-${k}" style="flex:${tc[k]}" title="${esc(T[k].label)}: ${tc[k]}"></span>`).join('');
    const legend = order.filter((k) => tc[k]).map((k) => `<span class="tk"><span class="sw t-${k}"></span>${esc(T[k].short)} <b>${Math.round((tc[k] / total) * 100)}%</b></span>`).join('');
    const thisYear = new Date().getFullYear();
    const secRows = research.sections.filter((x) => x.n >= 2).map((x) => `<tr${x.old ? ' class="old"' : ''}><td>${esc(x.name)}</td><td class="v">${x.median}</td><td class="v">${x.newest}</td><td class="v">${x.n}</td></tr>`).join('');
    return `<details class="research disputes" ${anyDispute ? 'open' : ''}><summary>Disputes ${d.banners.length || (talk && talk.factThreads) ? `<span class="pill bad">${d.banners.length + (talk && talk.factThreads ? talk.factThreads : 0)}</span>` : ''}</summary>
        ${d.banners.length ? `<ul class="disp">${d.banners.map((b) => `<li class="${b.strong ? 'strong' : ''}">${esc(b.text)}${b.section ? ` <span class="muted small">(section: ${esc(b.section)})</span>` : ' <span class="muted small">(whole article)</span>'}</li>`).join('')}</ul>` : '<p class="muted small">No dispute or neutrality tags on the article.</p>'}
        ${inline.length ? `<p class="small">Inline tags: ${inline.map(([k, n]) => `<b>${esc(k)}</b> ×${n}`).join(', ')}</p>` : ''}
        ${talkHtml}
      </details>
      <details class="research" open><summary>What backs each claim <span class="q">source types</span></summary>
        <div class="typebar">${bar}</div><div class="typekeys">${legend}</div>
        <label class="toggle"><input type="checkbox" class="types-toggle" ${settings.sourceTypes ? 'checked' : ''}> Highlight each sentence in its source type's color</label>
        <p class="muted small">Sorted by the citation's own type: journal, book, news, website. "Uncited" counts body sentences after the last citation in a paragraph (the intro is skipped, as it summarizes cited material). The source type says nothing about whether that particular source is good.</p>
      </details>
      <details class="research"><summary>Source age <span class="q">${research.medianYear ? `median ${research.medianYear}` : 'no dates found'}</span></summary>
        ${research.datedRefs ? `<p class="small">${research.datedRefs} sources have a publication year. Half are from <b>${research.medianYear}</b> or earlier; the newest is from ${research.newestYear}.</p>` : ''}
        ${secRows ? `<table class="ages"><tr><th>Section</th><th>Median</th><th>Newest</th><th>Sources</th></tr>${secRows}</table>` : ''}
        <label class="toggle"><input type="checkbox" class="age-toggle" ${settings.ageChips ? 'checked' : ''}> Warn at section headings when sources are old (3 or more dated sources, and either half from ${thisYear - 20} or earlier with none newer than ${thisYear - 8}, or none newer than ${thisYear - 15})</label>
        <p class="muted small">Old sources are fine for history, but for science, medicine or current events check for newer research.</p>
      </details>`;
  }

  // ---------- stability history chart ----------
  function loadHistory() {
    if (historyState === 'loading' || historyState === 'done') return;
    historyState = 'loading';
    renderPanel();
    chrome.runtime.sendMessage({ type: 'history', payload: { host: site, title } }, (res) => {
      if (chrome.runtime.lastError || !res || !res.ok) historyState = 'error';
      else { history = res.history; historyState = 'done'; }
      if (!panel.hidden) renderPanel();
    });
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthName = (key, long) => { const [y, mm] = key.split('-'); return `${MONTHS[+mm - 1]}${long ? ' ' + y : ''}`; };

  function renderHistory() {
    if (historyState === 'idle' || historyState === 'loading') return '<p class="muted small">Loading edit history…</p>';
    if (historyState === 'error' || !history) return '<p class="muted small">Could not load the edit history.</p>';
    const W = 352, H = 118, top = 14, bottom = 20, left = 24, right = 4;
    const ph = H - top - bottom;
    const n = history.months.length;
    const slot = (W - left - right) / n;
    const bw = Math.min(20, slot - 4);
    const y = (v) => top + ph - (v / 100) * ph;
    let marks = '';
    history.months.forEach((m, i) => {
      const cx = left + slot * i + slot / 2;
      const x = cx - bw / 2;
      if (m.score == null) {
        marks += `<rect x="${x}" y="${y(0) - 2}" width="${bw}" height="2" rx="1" class="empty"/>`;
      } else {
        const h = Math.max(3, y(0) - y(m.score));
        const r = Math.min(4, bw / 2, h);
        const yt = y(0) - h;
        marks += `<path class="bar ${m.partial ? 'partial' : ''}" d="M${x},${y(0)} V${yt + r} Q${x},${yt} ${x + r},${yt} H${x + bw - r} Q${x + bw},${yt} ${x + bw},${yt + r} V${y(0)} Z"/>`;
      }
      if (i % 2 === 0 || i === n - 1) marks += `<text x="${cx}" y="${H - 6}" class="ax" text-anchor="middle">${monthName(m.key)}</text>`;
      marks += `<rect class="hit" data-i="${i}" x="${left + slot * i}" y="${top}" width="${slot}" height="${ph}"/>`;
    });
    const grid = [0, 50, 100].map((v) => `<line x1="${left}" x2="${W - right}" y1="${y(v)}" y2="${y(v)}" class="${v === 0 ? 'base' : 'grid'}"/><text x="${left - 4}" y="${y(v) + 3}" class="ax" text-anchor="end">${v}</text>`).join('');
    const scored = history.months.filter((m) => m.score != null);
    const avg = scored.length ? Math.round(scored.reduce((a, m) => a + m.score, 0) / scored.length) : null;
    const worst = scored.reduce((w, m) => (!w || m.score < w.score ? m : w), null);
    const summary = avg == null ? 'No edits in the last 12 months.'
      : `Average ${avg}. Lowest: ${monthName(worst.key, true)} (${worst.score}).`;
    return `<div class="chart-title">Monthly stability score (share of edits that were not reverted)</div>
      <div class="chart"><svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Monthly stability score for the last 12 months. ${esc(summary)}">${grid}${marks}</svg>
      <div class="ctip" hidden></div></div>
      <div class="muted small">${esc(summary)}${history.complete ? '' : ' Older months are incomplete because the page is edited very often.'}</div>`;
  }

  function wireChart() {
    const chart = panel.querySelector('.chart');
    if (!chart || !history) return;
    const tipEl = chart.querySelector('.ctip');
    chart.querySelectorAll('.hit').forEach((h) => {
      h.addEventListener('mouseenter', () => {
        const m = history.months[+h.dataset.i];
        tipEl.innerHTML = `<b>${esc(monthName(m.key, true))}</b><br>${m.score == null ? 'No edits' : `Stability ${m.score}<br>${m.edits} edit${m.edits === 1 ? '' : 's'}, ${m.reverted} reverted`}${m.partial ? '<br><i>partial data</i>' : ''}`;
        tipEl.hidden = false;
        const box = chart.getBoundingClientRect();
        const hb = h.getBoundingClientRect();
        const xMid = hb.left - box.left + hb.width / 2;
        tipEl.style.left = `${Math.min(Math.max(0, xMid - 60), box.width - 124)}px`;
        h.classList.add('on');
      });
      h.addEventListener('mouseleave', () => { tipEl.hidden = true; h.classList.remove('on'); });
    });
  }

  function getRSP() {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'rsp' }, (res) => resolve(chrome.runtime.lastError || !res || !res.ok ? null : res.rsp));
    });
  }

  // ---------- saved checks ----------
  // Marks and the "Check all" summary are kept per article in chrome.storage.local (on this computer only),
  // so they come back when the article is reopened. They survive WikiCheck updates unless the checker itself
  // changed (WikiCheckClaim.FORMAT); checks saved before formats existed count as format 1 if made by 2.6.3.
  const CHECK_FORMAT = globalThis.WikiCheckClaim.FORMAT;
  const sameFormat = (saved) => saved.fmt != null ? saved.fmt === CHECK_FORMAT : CHECK_FORMAT === 1 && saved.ver === '2.6.3';
  const checksKey = `checks|${site}|${title}`;
  let saveTimer = null;
  function saveChecks(now) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const marks = WikiCheckVerify.marks();
      if (!Object.keys(marks).length) return;
      // A stopped run keeps its marks but no summary: it covers only part of the article.
      const counts = lastCheck && lastCheck.stopped ? null
        : lastCheck && lastCheck.finished && !lastCheck.needPermission ? (({ savedAt, ...c }) => c)(lastCheck) : (await chrome.storage.local.get(checksKey))[checksKey]?.counts || null;
      const entry = { [checksKey]: { ver: VERSION, fmt: CHECK_FORMAT, t: Date.now(), counts, marks } };
      try {
        await chrome.storage.local.set(entry);
        if (now) await pruneChecks(199);
      } catch {
        // Chrome's storage for extensions is full (10 MB): drop the older half of the saved checks and try once more.
        try { await pruneChecks(null); await chrome.storage.local.set(entry); } catch { /* not saved this time */ }
      }
    }, now ? 0 : 1500);
  }
  // Keeps this article and the `keep` most recently checked others (null: the newer half of them).
  async function pruneChecks(keep) {
    const all = await chrome.storage.local.get(null);
    const saved = Object.entries(all).filter(([k]) => k.startsWith('checks|') && k !== checksKey).sort((a, b) => b[1].t - a[1].t);
    const old = saved.slice(keep ?? Math.floor(saved.length / 2)).map(([k]) => k);
    if (old.length) await chrome.storage.local.remove(old);
  }
  let restored = false;
  function restoreChecks() {
    if (restored) return;
    restored = true;
    chrome.storage.local.get(checksKey, (o) => {
      const saved = o[checksKey];
      if (!saved || !sameFormat(saved)) return;
      WikiCheckVerify.restore(saved.marks || {});
      if (saved.counts && !lastCheck) { lastCheck = { ...saved.counts, finished: true, savedAt: new Date(saved.t).toISOString() }; renderSummaryChip(); refreshPanel(); }
    });
  }
  WikiCheckVerify.onMarks = () => saveChecks(false);

  // Each run is numbered, so an answer that arrives after a newer run started is ignored.
  let runSeq = 0;
  let rspWait = null; // the reliable sources list, while it is still downloading
  function useRSP(rsp) {
    srcResult = WikiCheckSources.check(contentRoot(), rsp);
    const { checked, good, bad, deprecated } = srcResult;
    domCache.sources = { checked, good, bad, deprecated };
  }
  async function run(force = false) {
    const seq = ++runSeq;
    lastError = null;
    badge.classList.add('loading');
    if (!panel.hidden) renderPanel();
    if (!domCache) {
      loadTalk();
      domCache = domSignals(); // measure before highlights change the DOM
      // WP:RSP is English Wikipedia's list, so other languages are not checked against it.
      if (site.startsWith('en.')) rspWait = getRSP();
    }
    if (rspWait) {
      // The list is saved for a week, so this is usually instant. When it has to be downloaded, the scores
      // don't wait for it: they are shown first and worked out again (from saved data) once it arrives.
      const p = rspWait;
      const rsp = await Promise.race([p, new Promise((r) => setTimeout(() => r(undefined), 1500))]);
      if (rsp !== undefined) {
        rspWait = null;
        if (rsp) useRSP(rsp);
      } else {
        p.then((late) => {
          if (rspWait !== p) return;
          rspWait = null;
          if (late) { useRSP(late); run(); }
        });
      }
    }
    if (seq !== runSeq) return;
    const payload = { host: site, title, oldid, revid, stable, dom: domCache, force, recentDays: settings.recentDays };
    chrome.runtime.sendMessage({ type: 'analyze', payload }, (res) => {
      const err = chrome.runtime.lastError;
      if (seq !== runSeq) return; // a newer run has started; its answer will be shown instead
      if (err || !res) lastError = err?.message || 'No response';
      else if (!res.ok) lastError = res.error;
      else lastResult = res.result;
      if (lastError === 'Not an article') { host.remove(); return; }
      renderBadge();
      if (lastResult) applyHighlights();
      restoreChecks();
      if (!panel.hidden) renderPanel();
      // The scores came first; the highlights for recent edits follow once their diffs are downloaded.
      if (lastResult && lastResult.hlPending) {
        const r = lastResult;
        chrome.runtime.sendMessage({ type: 'highlights', payload: { ...payload, hlKey: r.hlKey } }, (h) => {
          if (chrome.runtime.lastError || seq !== runSeq || lastResult !== r) return;
          lastResult = { ...r, hlPending: false, highlightEdits: h && h.ok ? h.highlightEdits : [] };
          applyHighlights();
        });
      }
    });
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type === 'getResult') sendResponse({ result: lastResult, error: lastError, title });
    if (msg?.type === 'countMentions') sendResponse({ counts: (msg.titles || []).map((t) => mentions([t])) });
    // Source checks were just allowed in the tab that "Check all" or "✓ check" opened: carry on where you left off.
    if (msg?.type === 'sourcesGranted') {
      if (waitingForGrant && lastCheck?.needPermission && !WikiCheckVerify.isRunning()) { waitingForGrant = false; startCheckAll(); }
      WikiCheckVerify.resume();
    }
    if (msg?.type === 'getLinks') sendResponse({ title, links: bodyLinks(), score: lastResult ? { accuracy: lastResult.accuracy, reliability: lastResult.reliability } : null });
  });

  // Follow Wikipedia's light/dark switch live.
  let wasTranslated = translated();
  new MutationObserver(() => {
    host.classList.toggle('dark', isDark());
    // Translate turned on or off: highlights go off while the text is translated and come back after.
    if (translated() !== wasTranslated) { wasTranslated = translated(); applyHighlights(); }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => host.classList.toggle('dark', isDark()));

  chrome.storage.sync.get(null, (s) => { settings = { ...DEFAULTS, ...s }; renderModeBtn(); place(); run(); });
  chrome.storage.onChanged.addListener((ch) => {
    for (const k of Object.keys(ch)) if (k in DEFAULTS) settings[k] = ch[k].newValue ?? DEFAULTS[k];
    if (ch.position) { place(); if (!panel.hidden) pinPanel(); }
    if (ch.recentDays) run();
    else if (ch.highlights || ch.flagged) applyHighlights();
    else if (ch.mode) { renderModeBtn(); applyHighlights(); }
    else if (ch.sourceTypes || ch.ageChips) { applyResearch(); if (!panel.hidden) renderPanel(); }
  });
})();
