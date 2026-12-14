// Picks the article's own text out of the long strings a page embeds as JSON (Next.js, Nuxt...), which WikiCheck reads
// when the page itself shows little text (paywalls, pages built with JavaScript). Those strings also hold code, site
// settings, keyword lists, author bios and teasers for other articles, which must not be read as the source.
// Pure functions, so tests can run them; extract.js uses them in the offscreen page.
const STOP = new Set(('the and for are but not you all any can had her was one our out has his how its may new now old see two way who did get '
  + 'from that this with have will your they been were said what when which their there about would these other into more some than then them '
  + 'also after first over such only most made just like where while could should after before under since between during against').split(' '));

// Distinctive words, cut to 5 letters so "campaign" matches "campaigns" and "company" matches "companies".
function keyWords(s) {
  return new Set((String(s).toLowerCase().normalize('NFKD').match(/\p{L}[\p{L}'’]+/gu) || [])
    .filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.slice(0, 5)));
}

// Real sentences, not code, settings or lists.
export function looksLikeProse(s) {
  const t = String(s).trim();
  if (/[{}]|=>|\bfunction\s*\(|\bwindow\.|\b(var|let|const)\s+\w+\s*=|":|<\/?[a-z][^<>]*>/i.test(t)) return false;
  const chars = t.replace(/\s/g, '');
  if (!chars.length || (chars.match(/\p{L}/gu) || []).length / chars.length < 0.8) return false;
  // At least one sentence: ends in . ! or ? (a setting's description or a keyword list usually doesn't).
  return /[.!?]["”’)]*$/.test(t) || /[.!?]["”’)]*\s+["“‘]?\p{Lu}/u.test(t);
}

// Keeps the prose strings, then only the run of them from the first to the last that shares at least two distinctive
// words with the page's title or summary. The article's paragraphs sit together in the data; what lies outside that run
// (other articles' teasers, bios, site blurbs) is left out. Without a usable title, every prose string is kept.
export function keepEmbedded(strings, title = '', summary = '') {
  const seen = new Set();
  const list = [];
  for (const raw of strings) {
    const s = String(raw).replace(/\s+/g, ' ').trim();
    if (!seen.has(s) && looksLikeProse(s)) { seen.add(s); list.push(s); }
  }
  const head = keyWords(`${String(title).split(/ [-|–—] /)[0]} ${summary}`);
  if (head.size < 2) return list;
  const related = list.map((s) => { let n = 0; for (const w of keyWords(s)) if (head.has(w)) n++; return n >= 2; });
  const first = related.indexOf(true);
  return first < 0 ? [] : list.slice(first, related.lastIndexOf(true) + 1);
}
