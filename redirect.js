// Spots a dead link that a site quietly sends to its front page or a section page instead of answering 404.
// Pure function, so tests can run it; extract.js uses it in the offscreen page.

// Archive links carry the original address: web.archive.org/web/2019.../https://site/path -> https://site/path.
function original(u) {
  const m = u.pathname.match(/^\/web\/\d{1,14}(?:[a-z_]{2,3}_)?\/(.+)$/);
  if (/^(web|wayback)\.archive\.org$/.test(u.hostname) && m) {
    try { return new URL(/^https?:/.test(m[1]) ? m[1] : `http://${m[1]}`); } catch { return u; }
  }
  return u;
}
const segments = (u) => u.pathname.replace(/\/(index|default|home)(\.[a-z]+)?$/i, '/').split('/').filter(Boolean);
// Language or edition prefixes a front page can sit under ("/en/", "/us/", "/en-gb/").
const LANG = /^[a-z]{2}(-[a-z]{2})?$/i;

// True when the cited link pointed at a specific page but the site answered with its front page
// or with a section page above it (e.g. /news/2019/05/story -> /news/).
export function landedOnHomepage(requested, final) {
  let a, b;
  try { a = original(new URL(requested)); b = original(new URL(final)); } catch { return false; }
  const from = segments(a), to = segments(b);
  if (!from.length || (from.length === 1 && LANG.test(from[0]))) return false; // the citation itself is a front page
  if (!to.length || (to.length === 1 && LANG.test(to[0]))) return true; // the front page
  const host = (u) => u.hostname.replace(/^www\./, '').toLowerCase();
  if (host(a) !== host(b) || to.length >= from.length) return false;
  // A section page: the start of the cited path and nothing more.
  return to.every((s, i) => s.toLowerCase() === from[i].toLowerCase());
}
