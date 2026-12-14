// WikiCheck source reader. Gets readable text for a citation, trying in order:
// the cited page itself (HTML, or PDF via pdf.js), the open-access full text or abstract of a DOI
// (OpenAlex, Europe PMC), the archive copy linked in the citation, and the Wayback Machine.
// Runs in an extension page (offscreen document or the test page), never in Wikipedia's page.
import * as pdfjs from './lib/pdf.min.mjs';
import { keepEmbedded } from './embedded.js';
import { landedOnHomepage, looksLikeCookieWall, WILDCARD_DNS, LOCAL_SUFFIXES } from './pagecheck.js';

pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdf.worker.min.mjs');

const MAX_BYTES = 8 * 1024 * 1024; // web pages
const MAX_PDF_BYTES = 40 * 1024 * 1024; // a PDF can't be read when cut short, so it gets more room
const MIN_WORDS = 120;
// Words in real sentences (8+ words ending in . ! or ?). Menus, cookie banners and link lists don't count.
const MIN_PROSE = 150;
export function proseWords(text) {
  let n = 0;
  for (const s of text.split(/\n+|(?<=[.!?]["\u201d\u2019)]*)\s+/)) {
    const w = s.trim().split(/\s+/).length;
    if (w >= 8 && /[.!?]["\u201d\u2019)]*$/.test(s.trim())) n += w;
  }
  return n;
}

export function isPrivateHost(h) {
  h = h.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h === 'localhost' || (!h.includes('.') && !h.includes(':'))) return true;
  if ([...LOCAL_SUFFIXES, ...WILDCARD_DNS].some((d) => h === d || h.endsWith('.' + d))) return true;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [+m[1], +m[2]];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  // IPv6: anything under ::/96 (loopback, unspecified, IPv4-mapped and IPv4-compatible), unique-local fc00::/7,
  // link-local fe80::/10 and NAT64 64:ff9b::, which can lead back to IPv4 addresses on your network.
  if (h.includes(':')) return h.startsWith('::') || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith('64:ff9b:');
  return false;
}

async function get(url, accept) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('unsupported link');
  if (isPrivateHost(u.hostname)) throw new Error('private network address');
  const res = await fetch(u.href, {
    credentials: 'omit', redirect: 'follow', referrerPolicy: 'no-referrer',
    headers: { Accept: accept || 'text/html,application/xhtml+xml,application/pdf;q=0.9,text/plain;q=0.8,*/*;q=0.5' },
    signal: AbortSignal.timeout(15000)
  });
  if (isPrivateHost(new URL(res.url).hostname)) throw new Error('redirected to a private network address');
  return res;
}

// Returns the body, cut at max bytes; cut tells whether anything was left out.
async function readBody(res, max = MAX_BYTES) {
  if (!res.body) return { buf: new Uint8Array(0), cut: false };
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
    if (total > max) { reader.cancel().catch(() => {}); break; }
  }
  const buf = new Uint8Array(Math.min(total, max));
  let off = 0;
  for (const c of chunks) { const n = Math.min(c.length, buf.length - off); buf.set(c.subarray(0, n), off); off += n; if (off >= buf.length) break; }
  return { buf, cut: total > max };
}

function decode(buf, type) {
  let charset = (type.match(/charset=([\w-]+)/i) || [])[1] || 'utf-8';
  let text;
  try { text = new TextDecoder(charset).decode(buf); } catch { text = new TextDecoder('utf-8').decode(buf); }
  const meta = text.slice(0, 4000).match(/<meta[^>]+charset=["']?([\w-]+)/i);
  if (meta && meta[1].toLowerCase() !== charset.toLowerCase()) { try { text = new TextDecoder(meta[1]).decode(buf); } catch { /* keep */ } }
  return text;
}

// ---------- HTML ----------
const PAYWALL = /(subscribe|subscription|sign in|log in|register) (now )?to (continue|read)|to continue reading|this (article|content) is (only )?(available|for) (to )?subscribers|already a subscriber|create a free account to/i;
// Boxes of other stories ("Trending", "Most read", "Recommended", "More from"...) and lists that are mostly links.
// Their headlines can match a sentence by chance, so they are dropped, but never a block holding the article itself.
const OTHER_STORIES = ['trending', 'most-read', 'mostread', 'most-popular', 'mostpopular', 'popular', 'recommend', 'more-from', 'morefrom',
  'read-more', 'readmore', 'read-next', 'readnext', 'up-next', 'related', 'newsletter', 'promo', 'outbrain', 'taboola', 'sidebar', 'rail']
  .map((k) => `[class*="${k}" i], [id*="${k}" i]`).join(', ');
function stripLists(doc) {
  const total = (doc.body?.textContent.match(/\S+/g) || []).length || 1;
  const words = (e) => (e.textContent.match(/\S+/g) || []).length;
  const holdsArticle = (e) => e.matches('body, main, article, [role="main"]') || e.querySelector('article, main, [role="main"], [itemprop="articleBody"]') || words(e) > total * 0.4;
  for (const e of [...doc.querySelectorAll(OTHER_STORIES)]) if (e.isConnected && !holdsArticle(e)) e.remove();
  // Lists of links: three or more links whose text is most of the block's text.
  for (const e of [...doc.querySelectorAll('ul, ol, div, section')]) {
    if (!e.isConnected || holdsArticle(e)) continue;
    const links = e.querySelectorAll('a');
    if (links.length < 3) continue;
    const linkWords = [...links].reduce((n, a) => n + words(a), 0);
    if (linkWords >= words(e) * 0.7) e.remove();
  }
}

export function htmlText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const title = (doc.querySelector('meta[property="og:title"]')?.content || doc.title || '').trim();
  const desc = (doc.querySelector('meta[property="og:description"]')?.content || doc.querySelector('meta[name="description"]')?.content || '').trim();
  // Structured data often carries the full article text even on pages built with JavaScript.
  const ld = [];
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const walk = (o) => {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) return o.forEach(walk);
        for (const k of ['articleBody', 'text', 'description', 'abstract', 'headline']) if (typeof o[k] === 'string' && o[k].length > 40) ld.push(o[k]);
        for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v);
      };
      walk(JSON.parse(s.textContent));
    } catch { /* bad JSON */ }
  }
  // Frameworks (Next.js, Nuxt...) embed page content as JSON; the article's own prose in it is a fallback (see embedded.js).
  const embedded = [];
  for (const s of doc.querySelectorAll('script#__NEXT_DATA__, script[type="application/json"], script#__NUXT_DATA__')) {
    const txt = s.textContent;
    if (txt.length > 3e6) continue;
    for (const m of txt.matchAll(/"((?:[^"\\]|\\.){80,})"/g)) {
      let v;
      try { v = JSON.parse(`"${m[1]}"`); } catch { continue; }
      if (/\s/.test(v) && !/^[\w-]+:\/\//.test(v) && (v.match(/ /g) || []).length > 10) embedded.push(v);
    }
  }
  doc.querySelectorAll('script, style, noscript, svg, template, iframe, form, nav, header, footer, aside, button, select, ' +
    '[role="navigation"], [role="banner"], [role="contentinfo"], [aria-hidden="true"], .cookie, .cookies, #cookie-banner, .advert, .ad, .related, .newsletter')
    .forEach((e) => e.remove());
  stripLists(doc);
  doc.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, figcaption, dd, dt, br, div, section, article, tr, pre')
    .forEach((e) => e.append('\n'));
  const body = doc.body ? doc.body.textContent : '';
  let text = [title, desc, ...ld, body].join('\n');
  const words = (body.match(/\S+/g) || []).length;
  if (words < 300 && embedded.length) {
    const kept = keepEmbedded(embedded.map((v) => v.replace(/<[^>]+>/g, ' ')), title, desc);
    if (kept.length) text += '\n' + kept.join('\n');
  }
  text = text.replace(/[ \t ]+/g, ' ').replace(/\n\s*\n+/g, '\n');
  return { text, title, paywall: PAYWALL.test(body.slice(0, 200000)) && words < 600 };
}

// ---------- PDF ----------
export async function pdfText(buf) {
  const task = pdfjs.getDocument({ data: buf, isEvalSupported: false, disableFontFace: true, useSystemFonts: false });
  try {
    const pdf = await task.promise;
    const pages = Math.min(pdf.numPages, 60);
    const parts = [];
    for (let i = 1; i <= pages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      let line = '';
      for (const it of tc.items) {
        line += it.str + (it.hasEOL ? '\n' : ' ');
      }
      parts.push(line.replace(/-\n(?=\p{Ll})/gu, '')); // re-join words hyphenated across lines
    }
    const meta = await pdf.getMetadata().catch(() => null);
    return { text: parts.join('\n'), title: meta?.info?.Title || '', pages: pdf.numPages };
  } finally {
    task.destroy().catch(() => {}); // frees the PDF worker even when reading fails
  }
}

// ---------- one URL ----------
export async function readUrl(url) {
  const res = await get(url);
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.ok) { res.body?.cancel().catch(() => {}); return { ok: false, url, error: `the site answered ${res.status}` + (res.status === 403 || res.status === 429 ? ' (it blocks automated downloads)' : res.status === 404 || res.status === 410 ? ' (page gone)' : '') }; }
  // A moved or deleted page that the site sends to its front page: treated like a dead link, so the archive is tried.
  if (landedOnHomepage(url, res.url)) { res.body?.cancel().catch(() => {}); return { ok: false, url: res.url, error: 'the link redirects to the site\'s homepage (page gone)' }; }
  const { buf, cut } = await readBody(res, type.includes('pdf') ? MAX_PDF_BYTES : MAX_BYTES);
  const isPdf = type.includes('pdf') || (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46);
  if (isPdf) {
    if (cut) return { ok: false, url: res.url, error: `PDF is too big to read here (over ${Math.round((type.includes('pdf') ? MAX_PDF_BYTES : MAX_BYTES) / 1048576)} MB)` };
    let p;
    try { p = await pdfText(buf); } catch { return { ok: false, url: res.url, error: 'the PDF could not be read (damaged or protected)' }; }
    const words = (p.text.match(/\S+/g) || []).length;
    if (words < 50) return { ok: false, url: res.url, error: 'PDF has no text layer (scanned image)' };
    return { ok: true, url: res.url, kind: 'pdf', text: p.text, title: p.title, words, note: `PDF, ${p.pages} page${p.pages === 1 ? '' : 's'}${p.pages > 60 ? ', first 60 read' : ''}` };
  }
  if (type && !/text\/|html|xml|json/.test(type)) return { ok: false, url: res.url, error: 'not a web page or PDF' };
  const raw = decode(buf, type);
  const isHtml = /html|xml/.test(type) || /<html|<body|<p[\s>]/i.test(raw.slice(0, 20000));
  const h = isHtml ? htmlText(raw) : { text: raw, title: '' };
  const words = (h.text.match(/\S+/g) || []).length;
  const prose = proseWords(h.text);
  // A cookie or consent notice instead of the article: treated like a dead link, so the archive is tried.
  if (looksLikeCookieWall(h.text, prose)) return { ok: false, url: res.url, error: 'a cookie or consent wall instead of the article' };
  return { ok: true, url: res.url, kind: 'html', text: h.text, title: h.title, words, prose, paywall: h.paywall };
}

// ---------- archives ----------
function waybackRaw(u) {
  // web.archive.org/web/2019.../URL -> the raw archived page without the Wayback toolbar.
  return u.replace(/^(https?:\/\/(?:web|wayback)\.archive\.org\/web\/)(\d{1,14})(?:[a-z_]{2,3}_)?\//, '$1$2id_/');
}
async function waybackFor(url, access) {
  const ts = access ? (() => { const d = new Date(access); return isNaN(d) ? '' : d.toISOString().slice(0, 10).replace(/-/g, ''); })() : '';
  const r = await get(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}${ts ? '&timestamp=' + ts : ''}`, 'application/json');
  const j = await r.json();
  const snap = j?.archived_snapshots?.closest;
  return snap && snap.available && /^2\d\d/.test(snap.status || '200') ? waybackRaw(snap.url.replace(/^http:/, 'https:')) : null;
}

// ---------- DOI / PubMed Central ----------
async function openAlex(doi) {
  const r = await get(`https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?select=title,abstract_inverted_index,best_oa_location,open_access`, 'application/json');
  if (!r.ok) return null;
  const j = await r.json();
  let abstract = '';
  if (j.abstract_inverted_index) {
    const words = [];
    // Positions are word numbers; a huge one (a malformed answer) would make a giant sparse array, so it is skipped.
    for (const [w, pos] of Object.entries(j.abstract_inverted_index)) for (const p of Array.isArray(pos) ? pos : []) if (Number.isInteger(p) && p >= 0 && p < 20000) words[p] = w;
    abstract = words.filter(Boolean).join(' ');
  }
  const oa = j.best_oa_location || {};
  return { title: j.title || '', abstract, oaUrls: [oa.pdf_url, oa.landing_page_url, j.open_access?.oa_url].filter(Boolean) };
}
async function europePmc(pmc) {
  const r = await get(`https://www.ebi.ac.uk/europepmc/webservices/rest/${pmc}/fullTextXML`, 'application/xml');
  if (!r.ok) return null;
  const xml = await r.text();
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  doc.querySelectorAll('ref-list, xref, table-wrap-foot').forEach((e) => e.remove());
  doc.querySelectorAll('p, title, sec, abstract').forEach((e) => e.append('\n'));
  const text = (doc.documentElement.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n');
  return { text, title: doc.querySelector('article-title')?.textContent || '' };
}

// ---------- the whole chain for one citation ----------
// src: {direct[], archived[], ids[], doi, pmc, access}
export async function readCitation(src) {
  const tried = [];
  const good = (r) => r && r.ok && r.words >= MIN_WORDS && !(r.paywall && r.words < 400) && !(r.kind === 'html' && r.prose < MIN_PROSE);
  let thin = null; // a page with little article text, kept in case nothing better turns up
  const attempt = async (label, fn) => {
    try {
      const r = await fn();
      if (good(r)) return r;
      if (r && r.ok && !r.paywall && r.words >= 40 && (!thin || r.prose > thin.prose)) thin = r;
      if (r && r.ok) tried.push({ url: r.url, why: r.paywall ? 'paywall or sign-in wall' : 'almost no readable text (a page built with JavaScript, or a cookie wall)' });
      else if (r) tried.push({ url: r.url, why: r.error });
    } catch (e) {
      tried.push({ url: label, why: /timed? ?out|abort/i.test(String(e)) ? 'took too long to answer' : /Failed to fetch|NetworkError/i.test(String(e)) ? 'could not connect' : String(e.message || e) });
    }
    return null;
  };
  let abstract = null;
  // 1. Full text from PubMed Central.
  if (src.pmc) {
    const r = await attempt(`Europe PMC ${src.pmc}`, async () => {
      const p = await europePmc(src.pmc);
      return p ? { ok: true, url: `https://europepmc.org/article/PMC/${src.pmc}`, kind: 'html', text: p.text, title: p.title, words: (p.text.match(/\S+/g) || []).length, note: 'full text from Europe PMC' } : null;
    });
    if (r) return { ...r, tried };
  }
  // 2. The cited page itself.
  for (const u of [...src.direct, ...src.ids].slice(0, 3)) {
    const r = await attempt(u, () => readUrl(u));
    if (r) return { ...r, tried };
  }
  // 3. DOI: open-access copy, then the abstract.
  if (src.doi) {
    let oa = null;
    try { oa = await openAlex(src.doi); } catch (e) { tried.push({ url: `OpenAlex ${src.doi}`, why: 'could not look up the DOI' }); }
    for (const u of (oa?.oaUrls || []).slice(0, 2)) {
      const r = await attempt(u, () => readUrl(u));
      if (r) return { ...r, tried, note: (r.note ? r.note + ', ' : '') + 'open-access copy' };
    }
    const r = await attempt(`https://doi.org/${src.doi}`, () => readUrl(`https://doi.org/${src.doi}`));
    if (r) return { ...r, tried };
    if (oa?.abstract) abstract = { ok: true, url: `https://doi.org/${src.doi}`, kind: 'abstract', text: (oa.title ? oa.title + '.\n' : '') + oa.abstract, title: oa.title, words: oa.abstract.split(/\s+/).length, note: 'abstract only (OpenAlex)' };
  }
  // 4. Archive copies: the one in the citation, then the Wayback Machine.
  for (const u of src.archived.slice(0, 2)) {
    const r = await attempt(u, () => readUrl(waybackRaw(u)));
    if (r) return { ...r, url: u, tried, note: 'archived copy' };
  }
  const orig = src.direct[0];
  if (orig && !src.archived.length) {
    let snap = null;
    try { snap = await waybackFor(orig, src.access); } catch { /* none */ }
    if (snap) {
      const r = await attempt(snap, () => readUrl(snap));
      if (r) return { ...r, url: snap.replace('id_/', '/'), tried, note: 'archived copy (Wayback Machine)' };
    } else tried.push({ url: 'Wayback Machine', why: 'no archived copy' });
  }
  if (abstract) return { ...abstract, tried };
  if (thin) return { ...thin, thin: true, tried, note: 'only a little article text could be read' };
  return { ok: false, tried };
}
