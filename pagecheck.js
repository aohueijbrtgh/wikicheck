// Checks on a downloaded page that say it isn't the cited article: a dead link that the site quietly sends to its
// front page or a section page, and a cookie or consent wall shown instead of the article.
// Pure functions, so tests can run them; extract.js uses them in the offscreen page.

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

// Consent-wall wording. A real article may mention cookies or privacy once or twice; a wall is mostly this.
const CONSENT = /\b(cookies?|consent|privacy (policy|settings|choices)|personal data|partners|vendors|legitimate interests?|accept all|reject all|manage (your )?(preferences|options|settings)|your choices|we and our|store and\/or access information|precise geolocation|ad(vertising)? (and content )?measurement|opt[ -]out)\b/gi;

// True when a page's text is mostly a cookie or consent notice with little article text.
// words: all words in the page text; prose: words in real sentences (see proseWords in extract.js).
export function looksLikeCookieWall(text, prose) {
  const words = (String(text).match(/\S+/g) || []).length;
  if (!words || words > 1500) return false; // long enough to hold the article as well
  const hits = (String(text).match(CONSENT) || []).length;
  return hits >= 6 && hits / words >= 0.02 && (prose < 600 || hits / words >= 0.04);
}

// Public domains whose names resolve to any address written in them (10.0.0.1.nip.io) or to this computer
// (localtest.me). Source checks never download from them (extract.js and the private network rules in background.js).
// Name endings used only inside home and office networks (home.arpa is the standard one for home networks).
export const LOCAL_SUFFIXES = ['localhost', 'local', 'internal', 'lan', 'home', 'corp', 'intranet', 'home.arpa'];
export const WILDCARD_DNS = ['nip.io', 'sslip.io', 'xip.io', 'traefik.me', 'localtest.me', 'lvh.me', 'vcap.me', 'lacolhost.com'];
