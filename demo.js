// WikiCheck demo page: stands in for the background worker and for chrome.storage, so the real page scripts
// (content.js, verify.js and the rest) run on the made-up article in demo.html exactly as on Wikipedia, with no
// network. Settings changed here (mode, highlights) stay on this page and don't change the user's own settings.
(() => {
  const real = globalThis.chrome;
  const D = globalThis.WikiCheckDemo;
  const later = (f, ms = 250) => setTimeout(f, ms);
  // The user's defaults, but in Research mode so the tour can show everything (position follows the user's own choice).
  const { position, ...rest } = globalThis.WikiCheckUtil.DEFAULTS;
  const SYNC = { ...rest, mode: 'research' };

  // ---------- storage: an in-memory copy, seeded from the real settings ----------
  const listeners = new Set();
  // The badge position follows the user's own choice.
  let userPosition = null;
  const ready = new Promise((resolve) => {
    try { real.storage.sync.get('position', (s) => { userPosition = s && s.position; resolve(); }); } catch { resolve(); }
  });
  function area(seed, isSync) {
    const data = { ...seed };
    const pick = (keys) => {
      if (keys == null) return { ...data };
      if (typeof keys === 'string') return keys in data ? { [keys]: data[keys] } : {};
      if (Array.isArray(keys)) return Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]));
      return Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, k in data ? data[k] : v]));
    };
    const done = (cb, v) => { if (cb) later(() => cb(v), 0); return Promise.resolve(v); };
    return {
      get: (keys, cb) => ready.then(() => {
        if (userPosition && !('position' in data) && isSync) data.position = userPosition;
        return done(typeof keys === 'function' ? keys : cb, pick(typeof keys === 'function' ? null : keys));
      }),
      set(obj, cb) {
        const changes = {};
        for (const [k, v] of Object.entries(obj)) { changes[k] = { oldValue: data[k], newValue: v }; data[k] = v; }
        later(() => listeners.forEach((f) => f(changes, 'demo')), 0);
        return done(cb);
      },
      remove: (keys, cb) => { [].concat(keys).forEach((k) => delete data[k]); return done(cb); },
      data
    };
  }
  // Research mode with every highlight on, so the tour can show everything.
  const sync = area(SYNC, true);
  const local = area({});

  // ---------- messages the background worker would answer ----------
  let explain = null;
  const getExplain = () => explain || (explain = import('./scoring.js').then((m) => m.EXPLAIN));
  function answer(msg) {
    switch (msg && msg.type) {
      case 'analyze': return getExplain().then((ex) => ({ ok: true, result: D.result(ex) }));
      case 'talk': return { ok: true, talk: D.talk() };
      case 'history': return { ok: true, history: D.history() };
      case 'rsp': return { ok: true, rsp: D.RSP };
      case 'readCitation': return D.read(msg.src || {});
      case 'rerank': return { ok: false, error: 'The demo uses word matching only' };
      case 'openMap': toast('The link map opens in Chrome\'s side panel on real Wikipedia articles.'); return { ok: true };
      case 'grantSources': return { ok: true };
      default: return null;
    }
  }
  function sendMessage(msg, cb) {
    const p = new Promise((resolve) => later(() => Promise.resolve(answer(msg)).then(resolve), msg && msg.type === 'readCitation' ? 400 + Math.random() * 500 : 250));
    if (typeof cb === 'function') { p.then(cb); return undefined; }
    return p;
  }

  function toast(text) {
    const t = document.createElement('div');
    t.className = 'demo-toast';
    t.textContent = text;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 4000);
  }

  const fake = {
    runtime: {
      getManifest: () => real.runtime.getManifest(),
      getURL: (p) => real.runtime.getURL(p),
      sendMessage,
      onMessage: { addListener() {}, removeListener() {} },
      lastError: undefined
    },
    storage: {
      sync,
      local,
      onChanged: { addListener: (f) => listeners.add(f), removeListener: (f) => listeners.delete(f) }
    }
  };
  // The page scripts read "chrome" when they run, so the stand-in must be in place before they load.
  Object.defineProperty(globalThis, 'chrome', { value: fake, configurable: true, writable: true });
  globalThis.WikiCheckDemoChrome = real; // the tour uses the real API to open the help page
})();
