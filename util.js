// Small helpers shared by WikiCheck's page scripts (loaded first) and its extension pages.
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
  return { esc, clip, isDark, ago, decode };
})();
