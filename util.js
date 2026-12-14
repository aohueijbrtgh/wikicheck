// Small helpers shared by WikiCheck's page scripts (loaded first), its extension pages and the service worker
// (scoring.js imports this file). Nothing here touches the page when it loads, so it runs anywhere.
globalThis.WikiCheckUtil = (() => {
  const ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  // Escapes text for use inside HTML.
  const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ENT[c]);
  const clip = (x, n) => (x.length > n ? x.slice(0, n) + '…' : x);
  // Follows Wikipedia's own light/dark setting (or the computer's, when Wikipedia is set to automatic).
  const isDark = () => {
    const h = document.documentElement.classList;
    return h.contains('skin-theme-clientpref-night') || (h.contains('skin-theme-clientpref-os') && matchMedia('(prefers-color-scheme: dark)').matches);
  };
  // decodeURIComponent that keeps the text as it is instead of throwing on a stray '%'.
  const decode = (x) => { try { return decodeURIComponent(x); } catch { return x; } };
  const ago = (ts) => {
    const s = (Date.now() - Date.parse(ts)) / 1000;
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    const d = Math.round(s / 86400);
    return `${d} day${d === 1 ? '' : 's'} ago`;
  };
  // Settings and their defaults, for the page, the popup and the early prefetch.
  const DEFAULTS = Object.freeze({ mode: 'quick', position: 'title', recentDays: 7, highlights: true, flagged: true, sourceTypes: true, ageChips: true });
  // Wikipedia quality grades as scores, and the one grade WikiCheck shows for an article: the grade most of its
  // WikiProjects give (the higher one on a tie). The panel and the link map both use it.
  const CLASS_SCORE = Object.freeze({ fa: 97, fl: 95, a: 88, ga: 85, b: 70, c: 55, start: 38, stub: 22, list: 60 });
  const gradeOf = (pageassessments) => {
    const counts = {};
    for (const v of Object.values(pageassessments || {})) {
      const c = String(v.class || '').toLowerCase();
      if (CLASS_SCORE[c] != null) counts[c] = (counts[c] || 0) + 1;
    }
    const entries = Object.entries(counts).sort((a, b) => b[1] - a[1] || CLASS_SCORE[b[0]] - CLASS_SCORE[a[0]]);
    return entries.length ? entries[0][0] : null;
  };
  // The Wikipedia site the article is on. WikiCheck's demo page (demo.html) is not on Wikipedia, so it names one; only
  // an extension page can do that, so nothing on a real page (such as an element with id="WikiCheckDemo") can.
  const siteHost = () => {
    const demo = location.protocol === 'chrome-extension:' && globalThis.WikiCheckDemo?.HOST;
    return typeof demo === 'string' ? demo : location.hostname;
  };
  return { esc, clip, isDark, ago, decode, siteHost, DEFAULTS, CLASS_SCORE, gradeOf };
})();
