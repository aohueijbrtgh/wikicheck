// WikiCheck tour: a step-by-step walk through the demo article (demo.html). Each step points a bubble at one
// feature that the real page scripts drew on the page. Starts on its own when the page opens.
(() => {
  // WikiCheck's parts are closed to page scripts; the demo page shares the extension's script world, so it asks them.
  const wc = () => globalThis.WikiCheckPanel?.root() || null;
  const verifyCard = () => globalThis.WikiCheckVerify?.cardRoot()?.querySelector('.card') || null;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function setPanel(open) {
    const r = wc();
    const panel = r && r.querySelector('.panel');
    if (panel && panel.hidden === open) r.querySelector('.badge').click();
  }
  // Escape closes the citation card (and the panel, which the steps reopen when they need it).
  const closeCard = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  // Panel and citation card closed: the article itself is what the step points at.
  function plain() { closeCard(); setPanel(false); }
  async function check(id) {
    setPanel(false);
    const sup = document.getElementById(id);
    sup.scrollIntoView({ block: 'center' });
    await globalThis.WikiCheckVerify.open(sup);
    for (let i = 0; i < 20 && !(verifyCard() && verifyCard().querySelector('.res')); i++) await wait(100);
    return verifyCard();
  }

  const STEPS = [
    { title: 'Welcome to WikiCheck', text: 'This made-up article shows everything WikiCheck can point out, all at once. Real articles usually show only a few of these. Use Next or the arrow keys to go through it.' },
    { title: 'Two scores', text: 'Accuracy is a rough estimate of how well sourced and maintained the article is. Reliability estimates how likely it is to show vandalism in the next month. Click the badge any time for the breakdown.', before: plain, target: () => wc()?.querySelector('.badge') },
    { title: 'Suspicious edit alert', text: 'When a recent edit looks like vandalism and is still live, the badge says so, and the panel offers the last good version of the article.', before: plain, target: () => wc()?.querySelector('.alert:not([hidden])') },
    { title: 'Possible vandalism', text: 'Text added by that edit is highlighted in red. Hover a highlight to see who changed it and when; Alt+click opens the change itself.', before: plain, target: () => document.querySelector('mark.wc-sus') },
    { title: 'Recent edits', text: 'Yellow marks text changed in the last 7 days (you can change the time window in the toolbar popup).', before: plain, target: () => document.querySelector('mark.wc-recent') },
    { title: 'Tagged by editors', text: 'Orange marks claims that Wikipedia editors tagged [citation needed], [dubious] and the like.', before: plain, target: () => document.querySelector('mark.wc-flag') },
    { title: 'Jump between highlights', text: 'In the panel, click a color to jump to the next highlight of that kind. ◀ ▶ step back and forth, and so do n and Shift+N on the keyboard. The panel stays on screen while you go.', before: () => { closeCard(); setPanel(true); }, target: () => wc()?.querySelector('.keys'), side: ['right', 'left', 'below', 'above'] },
    { title: 'Unreliable sources', text: 'This sentence cites a site that Wikipedia\'s list of perennial sources rates unreliable or deprecated (here, a made-up one), so it\'s shown in red and counted on the badge.', before: plain, target: () => document.querySelector('sup.wc-badsrc')?.closest('p') },
    { title: 'Talk page debates', text: 'Arguments about facts or sources on the article\'s talk page in the last 30 days. Click the chip to see them, with links.', before: plain, target: () => wc()?.querySelector('.dispchip:not([hidden])') },
    { title: 'Old sources', text: 'In Research mode, a section whose sources are all old gets a note at its heading. That\'s fine for history, less so for science, medicine or news.', before: plain, target: () => document.querySelector('.wc-age-chip') },
    { title: 'Checking a citation', text: 'Hover any citation like [1] and click ✓ check. WikiCheck reads the source and looks for a passage that backs the sentence. This one is supported.', before: () => check('cite_ref-1'), target: verifyCard, side: ['right', 'left', 'below', 'above'] },
    { title: 'Matches, except the date', text: 'Here the source backs the sentence but never gives its date (it says "Tuesday" instead), so the date is worth a look. Each mark is a quick, rough estimate, so read the passage before you rely on it.', before: () => check('cite_ref-4b'), target: verifyCard, side: ['right', 'left', 'below', 'above'] },
    { title: 'Check all citations', text: 'The panel holds the score breakdowns, the edit history and the list of recent edits. Check all citations puts ✓, ~, ✗ or ? next to every [n]. Try it on this page.', before: () => { closeCard(); setPanel(true); }, target: () => wc()?.querySelector('.panel'), side: ['right', 'left', 'below', 'above'] },
    { title: 'Quick check or Research', text: 'Quick check shows the essentials. Research adds source types (the colored tints), source age and disputes. The 🗺 Map button opens a map of linked articles in Chrome\'s side panel.', before: plain, target: () => wc()?.querySelector('.modebtn') },
    { title: 'You\'re set', text: 'Open any Wikipedia article to try it. You can take this tour again from the toolbar popup or the help page.' }
  ];

  // ---------- bubble and ring ----------
  const CSS = `
    :host { all: initial; }
    .ring { position: fixed; z-index: 2147483646; pointer-events: none; border: 3px solid #36c; border-radius: 8px;
      box-shadow: 0 0 0 4px rgba(51,102,204,.25); transition: all .2s ease; display: none; }
    .bub { position: fixed; z-index: 2147483647; width: 320px; box-sizing: border-box; padding: 14px 16px 12px; border-radius: 10px;
      font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #202122; background: #fff;
      border: 1px solid #c8ccd1; box-shadow: 0 10px 30px rgba(0,0,0,.28); }
    .n { font-size: 12px; color: #54595d; }
    h3 { margin: 2px 0 6px; font-size: 16px; }
    p { margin: 0 0 12px; }
    .row { display: flex; gap: 8px; align-items: center; }
    button { font: 700 13px/1 inherit; font-family: inherit; border-radius: 5px; padding: 7px 12px; cursor: pointer; border: 1px solid #c8ccd1; background: #f8f9fa; color: #202122; }
    button.next { margin-left: auto; background: #36c; border-color: #36c; color: #fff; }
    button.next:hover { background: #2a4b8d; }
    button.x { position: absolute; top: 6px; right: 8px; border: 0; background: none; font-size: 18px; padding: 2px 4px; color: #54595d; }
    @media (prefers-color-scheme: dark) {
      .bub { background: #1f2023; color: #eaecf0; border-color: #3a3d42; }
      .n, button.x { color: #a2a9b1; }
      button { background: #2a2c30; color: #eaecf0; border-color: #4a4d52; }
      .ring { border-color: #88a3e8; }
    }`;
  const host = document.createElement('div');
  host.id = 'wikicheck-tour';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${CSS}</style><div class="ring"></div>
    <div class="bub" role="dialog" aria-live="polite" hidden><button class="x" title="End the tour" aria-label="End the tour">×</button>
      <div class="n"></div><h3></h3><p></p>
      <div class="row"><button class="back">Back</button><button class="next">Next</button></div></div>`;
  const ring = root.querySelector('.ring');
  const bub = root.querySelector('.bub');
  // Clicks in the tour stay in the tour, so they don't close the panel or the citation card it points at.
  host.addEventListener('click', (e) => e.stopPropagation());
  host.addEventListener('mousedown', (e) => e.stopPropagation());

  let at = -1, target = null, token = 0, frame = 0;

  function place() {
    const vw = innerWidth, vh = innerHeight, w = bub.offsetWidth, h = bub.offsetHeight, gap = 14, m = 8;
    // The panel redraws itself when late data arrives, which replaces a target inside it: look it up again.
    if (target && !target.isConnected && STEPS[at]?.target) target = STEPS[at].target();
    const r = target && target.isConnected ? target.getBoundingClientRect() : null;
    if (!r || (!r.width && !r.height)) {
      ring.style.display = 'none';
      bub.style.left = `${(vw - w) / 2}px`;
      bub.style.top = `${Math.max(m, (vh - h) / 2)}px`;
      return;
    }
    ring.style.display = 'block';
    Object.assign(ring.style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
    const clampX = (x) => Math.min(Math.max(m, x), vw - w - m);
    const clampY = (y) => Math.min(Math.max(m, y), vh - h - m);
    const spots = {
      below: r.bottom + gap + h < vh - m && { x: clampX(r.left + r.width / 2 - w / 2), y: r.bottom + gap },
      above: r.top - gap - h > m && { x: clampX(r.left + r.width / 2 - w / 2), y: r.top - gap - h },
      right: r.right + gap + w < vw - m && { x: r.right + gap, y: clampY(r.top) },
      left: r.left - gap - w > m && { x: r.left - gap - w, y: clampY(r.top) }
    };
    const order = STEPS[at].side || ['below', 'above', 'right', 'left'];
    const spot = order.map((k) => spots[k]).find(Boolean) || { x: vw - w - m, y: vh - h - m };
    bub.style.left = `${spot.x}px`;
    bub.style.top = `${spot.y}px`;
  }
  function loop() { place(); frame = requestAnimationFrame(loop); }

  async function go(i) {
    if (i < 0 || i >= STEPS.length) return;
    const my = ++token;
    at = i;
    const s = STEPS[i];
    bub.hidden = true;
    ring.style.display = 'none';
    try { if (s.before) await s.before(); } catch { /* the step still shows, just without its target */ }
    if (my !== token) return;
    target = s.target ? s.target() : null;
    if (target && !s.side) target.scrollIntoView({ block: 'center' });
    root.querySelector('.n').textContent = `${i + 1} of ${STEPS.length}`;
    root.querySelector('h3').textContent = s.title;
    root.querySelector('p').textContent = s.text;
    root.querySelector('.back').hidden = i === 0;
    root.querySelector('.next').textContent = i === STEPS.length - 1 ? 'Done' : 'Next';
    bub.hidden = false;
    place();
    root.querySelector('.next').focus({ preventScroll: true });
  }

  function end() {
    token++;
    cancelAnimationFrame(frame);
    host.remove();
    target = null;
    closeCard();
  }

  root.querySelector('.next').onclick = () => (at === STEPS.length - 1 ? end() : go(at + 1));
  root.querySelector('.back').onclick = () => go(at - 1);
  root.querySelector('.x').onclick = end;
  document.addEventListener('keydown', (e) => {
    if (!host.isConnected) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); root.querySelector('.next').click(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(at - 1); }
    else if (e.key === 'Escape' && e.isTrusted) end();
  });

  // Waits for the page scripts to finish drawing (scores, highlights, source marks) before starting.
  async function start() {
    for (let i = 0; i < 50; i++) {
      const b = wc()?.querySelector('.badge');
      if (b && !b.classList.contains('loading') && document.querySelector('mark.wc-sus') && document.querySelector('.wc-age-chip')) break;
      await wait(100);
    }
    if (!host.isConnected) { document.body.appendChild(host); cancelAnimationFrame(frame); loop(); }
    go(0);
  }
  document.getElementById('tour-start').addEventListener('click', (e) => { e.stopPropagation(); start(); });
  start();
})();
