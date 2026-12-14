// WikiCheck claim matcher, version 2. Shared by the page (✓ check, check all) and the test page.
// Free and local: no AI. It finds the passage in a source that best covers a sentence's key terms,
// with numbers, dates, word forms, common synonyms and topic words handled explicitly.
globalThis.WikiCheckMatch = (() => {
  const { esc } = globalThis.WikiCheckUtil;
  // ---------- Porter stemmer (Martin Porter, 1980) ----------
  const step2list = { ational: 'ate', tional: 'tion', enci: 'ence', anci: 'ance', izer: 'ize', bli: 'ble', alli: 'al', entli: 'ent', eli: 'e', ousli: 'ous',
    ization: 'ize', ation: 'ate', ator: 'ate', alism: 'al', iveness: 'ive', fulness: 'ful', ousness: 'ous', aliti: 'al', iviti: 'ive', biliti: 'ble', logi: 'log' };
  const step3list = { icate: 'ic', ative: '', alize: 'al', iciti: 'ic', ical: 'ic', ful: '', ness: '' };
  const c = '[^aeiou]', v = '[aeiouy]', C = c + '[^aeiouy]*', V = v + '[aeiou]*';
  const mgr0 = new RegExp('^(' + C + ')?' + V + C), meq1 = new RegExp('^(' + C + ')?' + V + C + '(' + V + ')?$'),
    mgr1 = new RegExp('^(' + C + ')?' + V + C + V + C), sV = new RegExp('^(' + C + ')?' + v);
  function porter(w) {
    if (w.length < 3) return w;
    let stem, suffix, re, re2, re3, re4;
    const first = w[0];
    if (first === 'y') w = 'Y' + w.slice(1);
    re = /^(.+?)(ss|i)es$/; re2 = /^(.+?)([^s])s$/;
    if (re.test(w)) w = w.replace(re, '$1$2'); else if (re2.test(w)) w = w.replace(re2, '$1$2');
    re = /^(.+?)eed$/; re2 = /^(.+?)(ed|ing)$/;
    if (re.test(w)) { const fp = re.exec(w); if (mgr0.test(fp[1])) w = w.slice(0, -1); }
    else if (re2.test(w)) {
      const fp = re2.exec(w); stem = fp[1];
      if (sV.test(stem)) {
        w = stem;
        re2 = /(at|bl|iz)$/; re3 = /([^aeiouylsz])\1$/; re4 = new RegExp('^' + C + v + '[^aeiouwxy]$');
        if (re2.test(w)) w += 'e'; else if (re3.test(w)) w = w.slice(0, -1); else if (re4.test(w)) w += 'e';
      }
    }
    re = /^(.+?)y$/;
    if (re.test(w)) { const fp = re.exec(w); stem = fp[1]; if (sV.test(stem)) w = stem + 'i'; }
    re = /^(.+?)(ational|tional|enci|anci|izer|bli|alli|entli|eli|ousli|ization|ation|ator|alism|iveness|fulness|ousness|aliti|iviti|biliti|logi)$/;
    if (re.test(w)) { const fp = re.exec(w); stem = fp[1]; suffix = fp[2]; if (mgr0.test(stem)) w = stem + step2list[suffix]; }
    re = /^(.+?)(icate|ative|alize|iciti|ical|ful|ness)$/;
    if (re.test(w)) { const fp = re.exec(w); stem = fp[1]; suffix = fp[2]; if (mgr0.test(stem)) w = stem + step3list[suffix]; }
    re = /^(.+?)(al|ance|ence|er|ic|able|ible|ant|ement|ment|ent|ou|ism|ate|iti|ous|ive|ize)$/; re2 = /^(.+?)(s|t)(ion)$/;
    if (re.test(w)) { const fp = re.exec(w); stem = fp[1]; if (mgr1.test(stem)) w = stem; }
    else if (re2.test(w)) { const fp = re2.exec(w); stem = fp[1] + fp[2]; if (mgr1.test(stem)) w = stem; }
    re = /^(.+?)e$/;
    if (re.test(w)) {
      const fp = re.exec(w); stem = fp[1]; re2 = new RegExp('^' + C + v + '[^aeiouwxy]$');
      if (mgr1.test(stem) || (meq1.test(stem) && !re2.test(stem))) w = stem;
    }
    if (/ll$/.test(w) && mgr1.test(w)) w = w.slice(0, -1);
    if (first === 'y') w = 'y' + w.slice(1);
    return w;
  }

  // ---------- words ----------
  const STOP = new Set(('a an the and or but nor so yet of in on at to for from by with without about into onto over under ' +
    'after before since until during between among through across against per via as than then also too very more most ' +
    'less least much many some any all each every both either neither no not only own same such other another ' +
    'is are was were be been being am has have had having do does did done will would shall should can could may might must ' +
    'it its this that these those there here their them they he him his she her hers we us our you your i me my ' +
    'who whom whose which what when where why how while whereas although though because if unless whether ' +
    'said says stated according known called named well however also including include includes included ' +
    'approximately about around roughly nearly almost circa ca over under up out just still yet even ' +
    'de la le el los las der die das und von du des en et'
  ).split(/\s+/));
  // Groups of words that usually mean the same thing in an encyclopedic claim; each maps to the first.
  const SYN_GROUPS = [
    'birth born', 'death die dead deceas mortal fatal', 'kill slain murder', 'begin start commenc launch initi', 'end finish conclud cease',
    'buy purchas acquir acquisit', 'larg big biggest largest greatest major', 'small littl smallest tini', 'increas rise rose risen grow grew grown growth gain',
    'decreas declin fall fell fallen drop reduc reduct', 'earliest first', 'found establish creat form', 'win won victori',
    'lose lost defeat', 'marri wed wife husband spous', 'child son daughter', 'releas publish issu',
    'film movi', 'compani firm corpor busi', 'percent per cent', 'studi research', 'peopl person individu resid inhabit',
    'produc product manufactur make made output', 'cost price', 'citi town', 'locat situat', 'appoint name', 'build construct built',
    'consid regard', 'show demonstr reveal', 'often frequent common', 'world global worldwid', 'popular wide',
    'leav left depart', 'move relocat', 'use util employ', 'help aid assist', 'arriv reach',
    'receiv award', 'sale sold sell', 'record set', 'approxim estim', 'author writer', 'king monarch', 'war conflict',
    'leader head chief', 'govern administr', 'region area', 'larger bigger'
  ];
  const SYN = new Map();
  for (const g of SYN_GROUPS) { const ws = g.split(' '); for (const w of ws) if (!SYN.has(w)) SYN.set(w, ws[0]); }
  const IRREG = { men: 'man', women: 'woman', children: 'child', people: 'peopl', mice: 'mous', geese: 'goos', feet: 'foot', teeth: 'tooth',
    went: 'go', gone: 'go', began: 'begin', begun: 'begin', took: 'take', taken: 'take', gave: 'give', given: 'give', wrote: 'write', written: 'write',
    became: 'becom', become: 'becom', bought: 'buy', sold: 'sell', built: 'build', held: 'hold', led: 'lead', found: 'found', won: 'win', lost: 'lose', met: 'meet' };
  const NUMWORDS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
    thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40,
    fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, dozen: 12 };
  const ORDINALS = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11,
    twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20, 'twenty-first': 21 };
  const MULT = { thousand: 1e3, million: 1e6, mn: 1e6, billion: 1e9, bn: 1e9, trillion: 1e12, tn: 1e12 };
  const MONTHS = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
    aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 };

  const fold = (w) => w.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[’'`´]/g, '');
  function wordKey(f) {
    if (IRREG[f]) return SYN.get(IRREG[f]) || IRREG[f];
    const s = porter(f);
    return SYN.get(s) || s;
  }

  // Number value -> keys. Large numbers also get rounded keys, so "11 million" matches "11,000,000"
  // and "10.8 million" matches "about 11 million" only loosely (rounded key, lower weight).
  function numKeys(val) {
    if (!isFinite(val)) return [];
    const keys = ['#' + +val.toPrecision(6)];
    if (Math.abs(val) >= 1000) keys.push('#~' + +val.toPrecision(2));
    return keys;
  }
  function parseNumber(raw) {
    let s = raw.replace(/[\s  ]/g, '');
    // 1,234,567 or 1.234.567 (thousands) vs 3,5 (decimal comma) vs 3.5
    if (/^\d{1,3}([,.]\d{3})+$/.test(s) && !/^\d{1,3}\.\d{3}$/.test(s.replace(/,/g, '§'))) s = s.replace(/[,.]/g, '');
    else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
    else s = s.replace(/,/g, '');
    const v = parseFloat(s);
    return isNaN(v) ? null : v;
  }

  // Tokens: {key, raw, num, name, idx}. Text positions are kept so passages can be shown and linked.
  const TOK = /(\d{1,4})(?:st|nd|rd|th)\b|(\d[\d,.\u00a0\u202f]*\d|\d)(\s*(?:%|percent|per\s+cent))?(?:\s*(thousand|million|billion|trillion|bn|mn|tn)\b)?|([\p{L}][\p{L}\p{M}\u2019'-]*)/giu;
  function tokens(text) {
    const out = [];
    let prevMultTarget = null;
    for (const m of text.matchAll(TOK)) {
      if (m[1] != null) { out.push({ keys: ['#' + +m[1], 'ord' + +m[1]], raw: m[0], num: true, idx: m.index }); continue; }
      if (m[2] != null) {
        let val = parseNumber(m[2]);
        if (val == null) continue;
        const isYear = /^\d{4}$/.test(m[2]) && val >= 1000 && val <= 2100 && !m[4];
        if (m[4]) val *= MULT[m[4].toLowerCase()];
        const keys = isYear ? ['#' + val] : numKeys(val);
        if (m[3]) keys.push('%' + +val.toPrecision(6));
        out.push({ keys, raw: m[0].trim(), num: true, year: isYear, idx: m.index });
        prevMultTarget = out[out.length - 1];
        continue;
      }
      const raw = m[5];
      for (const part of raw.split(/[-’']/)) {
        if (!part) continue;
        const f = fold(part);
        if (!f) continue;
        if (MULT[f] && prevMultTarget && f.length > 2 && out[out.length - 1] === prevMultTarget) {
          // A multiplier the number pattern didn't take ("11-million"): skip it rather than count it as a word.
          continue;
        }
        if (NUMWORDS[f] != null) { out.push({ keys: numKeys(NUMWORDS[f]), raw: part, num: true, word: true, idx: m.index }); continue; }
        if (ORDINALS[f] != null && f !== 'second') { out.push({ keys: ['ord' + ORDINALS[f], '#' + ORDINALS[f], wordKey(f)], raw: part, num: true, word: true, idx: m.index }); continue; }
        if (MONTHS[f] && (f.length > 3 || /^[A-Z]/.test(part))) { out.push({ keys: ['mon' + MONTHS[f]], raw: part, month: true, idx: m.index }); continue; }
        if (f === 'percent' || f === 'cent') continue;
        out.push({ keys: [wordKey(f)], raw: part, f, stop: STOP.has(f) || f.length < 3, cap: /^\p{Lu}/u.test(part), idx: m.index });
      }
      prevMultTarget = null;
    }
    return out;
  }

  // ---------- dates ----------
  // Day dates ("April 13", "13 April 2023", "2023-04-13", "4/13/2023") and month-year phrases ("in March 2026").
  // A day number alone counts like an ordinary word in matching, so dates get their own check: the source has to
  // state that day somewhere, in any common format.
  const MON_RX = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
  const monthOf = (s) => MONTHS[fold(s).replace('.', '')] || MONTHS[fold(s).slice(0, 3)];
  const okDay = (m, d) => m && d >= 1 && d <= 31;
  function dayDates(text) {
    const out = new Map(); // key "m-d" -> raw text
    // Month names count only capitalized, so "may" and "march" as ordinary words are not dates.
    const add = (mon, d, raw) => { const m = monthOf(mon); if (/^\p{Lu}/u.test(mon) && okDay(m, d) && !out.has(m + '-' + d)) out.set(m + '-' + d, raw.trim()); };
    for (const x of text.matchAll(new RegExp(`\\b${MON_RX}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*(?:[:.]\\d|%|million|billion))`, 'gi'))) add(x[1], +x[2], x[0]);
    for (const x of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+${MON_RX}(?![\\p{L}])`, 'giu'))) add(x[2], +x[1], x[0]);
    return out;
  }
  // Every day a source states, also in numeric forms, which only count there (a sentence on Wikipedia spells dates out).
  function sourceDays(text) {
    const keys = new Set(dayDates(text).keys());
    for (const x of text.matchAll(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) keys.add(+x[2] + '-' + +x[3]);
    for (const x of text.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{2}|\d{4})\b/g)) { keys.add(+x[1] + '-' + +x[2]); keys.add(+x[2] + '-' + +x[1]); }
    for (const x of text.matchAll(/\b(\d{4})(\d{2})(\d{2})\b/g)) if (+x[1] >= 1900 && +x[1] <= 2100) keys.add(+x[2] + '-' + +x[3]); // URLs and IDs like 20230425
    return keys;
  }
  const MONTH_YEAR = new RegExp(`\\b(?:in|by|since|until|from|during|of)\\s+(?:early\\s+|late\\s+|mid-)?${MON_RX}\\s*,?\\s+(\\d{4})\\b`, 'gi');
  // The dates a claim states: day dates, and month-year phrases that don't already carry a day.
  function claimDates(claim) {
    const plain = plainClaim(claim);
    const days = [...dayDates(plain)].map(([key, raw]) => ({ key, raw, day: true }));
    const months = [];
    for (const x of plain.matchAll(MONTH_YEAR)) {
      const m = monthOf(x[1]);
      if (m && /^\p{Lu}/u.test(x[1]) && !days.some((d) => d.key.startsWith(m + '-'))) months.push({ key: m + '/' + x[2], raw: x[0].replace(/^\S+\s+/, ''), month: m, year: x[2] });
    }
    return [...days, ...months];
  }
  // Relative dates news stories use instead of the date itself.
  const RELATIVE_DAY = /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|yesterday|today|tonight|last week|this week|earlier this (?:week|month))\b/;
  // The claim's dates that a source never states. Returns { missing, relative } (relative: how the source refers to days instead).
  function datesNotIn(claim, P) {
    const want = claimDates(claim);
    if (!want.length) return { missing: [], relative: null };
    const text = P.text || '';
    P.days = P.days || sourceDays(text);
    const missing = want.filter((d) => {
      if (d.day) return !P.days.has(d.key);
      if (!text.includes(d.year)) return true;
      const names = Object.keys(MONTHS).filter((k) => MONTHS[k] === d.month).map((k) => k[0].toUpperCase() + k.slice(1));
      return !new RegExp(`\\b(${names.join('|')})\\b`).test(text) && ![...P.days].some((k) => k.startsWith(d.month + '-'));
    });
    const rel = missing.length ? (text.match(RELATIVE_DAY) || [])[1] || null : null;
    return { missing, relative: rel };
  }

  const numValue = (t) => +String(t.keys[0]).replace(/^#~?|^ord|^%/, '');
  // ---------- claim terms ----------
  function claimTerms(claim) {
    const toks = tokens(claim);
    const sentStarts = new Set([0]);
    for (const m of claim.matchAll(/[.!?]["”)]?\s+/g)) sentStarts.add(m.index + m[0].length);
    const terms = new Map();
    const seq = []; // content-word keys in order, for phrase (bigram) matching
    for (const t of toks) {
      if (t.stop) continue;
      if (t.num && !t.year && !t.word && t.keys[0] && /^#\d$/.test(t.keys[0])) continue; // lone digits mean little
      const kind = t.num ? 'num' : t.month ? 'month' : t.cap && !sentStarts.has(t.idx) ? 'name' : 'word';
      // Years and specific figures are strong evidence. Small whole numbers ("six", "1st", "10 April") turn up
      // everywhere, so they count like an ordinary word (measured: weighting them 3 doubled false matches).
      const small = kind === 'num' && !t.year && (t.word || (numValue(t) < 32 && !/[.%]/.test(t.raw)));
      const w = kind === 'num' ? (small ? 1 : 3) : kind === 'name' ? 2 : kind === 'month' ? 1.5 : 1;
      const key = t.keys[0];
      const prev = terms.get(key);
      if (!prev || prev.w < w) terms.set(key, { key, keys: t.keys, raw: t.raw, w, kind, strong: kind === 'num' && !small });
      if (!t.num) seq.push(key);
    }
    const bigrams = [];
    for (let i = 0; i + 1 < seq.length; i++) if (seq[i] !== seq[i + 1]) bigrams.push(seq[i] + ' ' + seq[i + 1]);
    return { terms: [...terms.values()], bigrams: [...new Set(bigrams)] };
  }

  // ---------- source text ----------
  function splitSentences(text) {
    // Ends at . ! ? followed by space, quote or end (not inside "7.5"), or at a line break.
    const out = [];
    const re = /[.!?]+["\u201d\u2019)\]]*(?=\s|$)|\n+/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      const end = m.index + m[0].length;
      const s = text.slice(last, end).trim();
      if (s.length > 2) out.push({ text: s, start: last });
      last = end;
      if (out.length > 12000) break;
    }
    const tail = text.slice(last).trim();
    if (tail.length > 2) out.push({ text: tail, start: last });
    // Merge splits after common abbreviations ("Dr.", "U.S.", "c.", "No.").
    const merged = [];
    for (const s of out) {
      const prev = merged[merged.length - 1];
      // Also rejoin a sentence that a page broke across lines ("…his colleague Pierre" / "could find room…"):
      // the previous piece has no end punctuation, is long enough not to be a heading, and the next starts lower-case or mid-sentence.
      const broken = prev && !/[.!?:;"\u201d\u2019)\]]$/.test(prev.text) && prev.text.split(/\s+/).length >= 6 && /^[\p{Ll}\d,;(\u2013\u2014-]|^(?:[A-Z][a-z]+ ){0,2}[a-z]/u.test(s.text) && prev.text.length < 600;
      if (prev && (broken || (/\b(?:[A-Z]|Dr|Mr|Mrs|Ms|St|No|Vol|pp|c|ca|vs|etc|U\.S|Inc|Ltd|Jr|Sr|Mt|Ft|Gen|Col|Lt|Rev|Prof)\.$/.test(prev.text) && prev.text.length < 400))) {
        prev.text += ' ' + s.text;
      } else merged.push({ ...s });
    }
    return merged;
  }

  // ---------- matching ----------
  // Returns how well the best 1-3 sentence passage covers the claim, weighting rare terms above
  // topic words that appear all over the source.
  // Tokenize a source once; checking many sentences against the same source reuses it.
  function prepare(text) {
    const sents = splitSentences(text);
    const sets = sents.map((s) => {
      const keys = new Set();
      const seq = [];
      for (const t of tokens(s.text)) {
        for (const k of t.keys) keys.add(k);
        if (!t.num && !t.stop) seq.push(t.keys[0]);
      }
      for (let i = 0; i + 1 < seq.length; i++) keys.add(seq[i] + ' ' + seq[i + 1]);
      return keys;
    });
    const df = new Map();
    for (const s of sets) for (const k of s) df.set(k, (df.get(k) || 0) + 1);
    let prose = 0;
    for (const s of sents) { const w = s.text.split(/\s+/).length; if (w >= 8 && /[.!?]["\u201d\u2019)]*$/.test(s.text)) prose += w; }
    return { prepared: true, text, sents, sets, df, prose, words: (text.match(/\S+/g) || []).length };
  }
  // Settings chosen on the test set (180 citations from 15 articles, 2026-12): rare-word down-weighting
  // and window-length penalties both made results worse, so they are off.
  const DEF = { specFloor: 1, specK: 2.2, phraseW: 0.15, pen2: 1, pen3: 1, maxWin: 3, docW: 0, sizePen: 0.01 };
  function match(claim, src, o) {
    o = o ? { ...DEF, ...o } : DEF;
    const P = src && src.prepared ? src : prepare(src || '');
    const { terms, bigrams } = claimTerms(claim);
    const { sents, sets, df } = P;
    const N = sets.length || 1;
    const has = (set, t) => t.keys.some((k) => set.has(k));
    // Specificity: a term found in most of the source's sentences is a topic word and counts for less.
    const spec = (t) => {
      if (o.specFloor >= 1 || t.kind === 'num') return 1;
      const d = Math.max(...t.keys.map((k) => df.get(k) || 0));
      if (!d) return 1;
      return Math.max(o.specFloor, 1 - Math.min(1, (d / N) * o.specK));
    };
    const weights = terms.map((t) => t.w * spec(t));
    const total = weights.reduce((a, b) => a + b, 0);
    const inDoc = (t) => t.keys.some((k) => df.has(k));
    const inDocW = terms.reduce((a, t, j) => a + (inDoc(t) ? weights[j] : 0), 0);
    const docCov = total ? inDocW / total : 0;
    let best = { score: 0, cov: 0, phr: 0, i: 0, len: 1, hits: new Set() };
    const cands = [];
    for (let i = 0; i < sets.length; i++) {
      for (let len = 1; len <= o.maxWin && i + len <= sets.length; len++) {
        const hits = new Set();
        let got = 0;
        terms.forEach((t, j) => {
          for (let k = i; k < i + len; k++) if (has(sets[k], t)) { hits.add(t.key); got += weights[j]; break; }
        });
        let ph = 0;
        for (const b of bigrams) for (let k = i; k < i + len; k++) if (sets[k].has(b)) { ph++; break; }
        const cov = total ? got / total : 0;
        const phr = bigrams.length ? ph / bigrams.length : cov;
        // Longer windows must earn their extra sentences.
        const pen = len === 1 ? 1 : len === 2 ? o.pen2 : o.pen3 - (len - 3) * 0.02;
        const score = ((1 - o.phraseW - o.docW) * cov + o.phraseW * phr + o.docW * docCov) * pen;
        if (score > best.score) best = { score, cov, phr, i, len, hits };
        if (o.topK && score > 0) cands.push({ score, i, len });
      }
    }
    // The best few non-overlapping passages, for the on-device model to re-read.
    let candidates = null;
    if (o.topK) {
      cands.sort((a, b) => b.score - a.score);
      const used = new Set();
      candidates = [];
      for (const c of cands) {
        if (candidates.length >= o.topK) break;
        let clash = false;
        for (let k = c.i; k < c.i + c.len; k++) if (used.has(k)) clash = true;
        if (clash) continue;
        for (let k = c.i; k < c.i + c.len; k++) used.add(k);
        candidates.push({ score: c.score, i: c.i, len: c.len, text: sents.slice(c.i, c.i + c.len).map((x) => x.text).join(' ') });
      }
    }
    // Long sources match more words by chance; a small size penalty corrects for that.
    best.score = Math.max(0, best.score - o.sizePen * Math.log2(N + 1));
    const passage = sents.slice(best.i, best.i + best.len);
    // Figures in the claim the source never mentions, skipping unit conversions in brackets and "As of 2021",
    // which Wikipedia adds itself.
    const plain = plainClaim(claim);
    const missingNums = terms.filter((t) => t.kind === 'num' && !inDoc(t));
    const missingFigures = missingNums.filter((t) => t.strong && plain.includes(t.raw));
    // Figures the source mentions somewhere, but not in or right next to the matched passage: "2070" in the
    // sentence may be backed by a passage that says 2080, with 2070 elsewhere in the source.
    const near = sents.slice(Math.max(0, best.i - 1), best.i + best.len + 1).map((s) => s.text).join(' ');
    const figuresOffPassage = figuresNotIn(terms, plain, near).filter((t) => inDoc(t));
    const dates = datesNotIn(claim, P);
    return {
      terms,
      total,
      score: best.score,
      coverage: best.cov,
      phrase: best.phr,
      hits: best.hits,
      excerpt: passage.map((s) => s.text).join(' '),
      fragment: passage.length ? fragmentFor(passage[0].text, passage[passage.length - 1].text) : null,
      missing: terms.filter((t) => !inDoc(t)),
      missingNums,
      missingFigures,
      figuresOffPassage,
      missingDates: dates.missing,
      relativeDay: dates.relative,
      candidates,
      prose: P.prose,
      numsInPassage: terms.filter((t) => t.kind === 'num' && best.hits.has(t.key)),
      namesMissing: terms.filter((t) => t.kind === 'name' && !inDoc(t)),
      sentences: N,
      docCoverage: docCov,
      words: P.words
    };
  }

  // The claim's specific figures (years, amounts) that a piece of text doesn't mention.
  function figuresNotIn(terms, plain, text) {
    const keys = new Set();
    for (const t of tokens(text)) for (const k of t.keys) keys.add(k);
    return terms.filter((t) => t.strong && plain.includes(t.raw) && !t.keys.some((k) => keys.has(k)));
  }
  function plainClaim(claim) { return claim.replace(/\([^()]*\)/g, ' ').replace(/\b[Aa]s of (?:\w+ )?\d{4}/g, ' '); }
  // Same check for a passage chosen later (the one the on-device model rated closest in meaning).
  function figuresOffText(claim, text, missingFigures = []) {
    const { terms } = claimTerms(claim);
    return figuresNotIn(terms, plainClaim(claim), text).filter((t) => !missingFigures.some((x) => x.raw === t.raw));
  }

  // Text fragment (#:~:text=) so the source opens scrolled to the passage, where the browser supports it.
  function fragmentFor(first, last) {
    const clean = (s) => s.replace(/\s+/g, ' ').trim();
    const a = clean(first).split(' ');
    const b = clean(last).split(' ');
    const enc = (s) => encodeURIComponent(s).replace(/-/g, '%2D').replace(/,/g, '%2C');
    if (a.length <= 8 && first === last) return 'text=' + enc(clean(first));
    return 'text=' + enc(a.slice(0, 4).join(' ')) + ',' + enc(b.slice(-4).join(' '));
  }

  // Thresholds from two test sets of real citations (each sentence paired with its own source, and with
  // another source from the same article), counting only sources with real article text:
  //                         tuning set (15 articles)   unseen set (12 articles)
  //   score >= 0.46         35% real, 0% wrong          24% real, 0.9% wrong   -> "Supported"
  //   score >= 0.34         48% real, 2.8% wrong        38% real, 4.7% wrong   -> at least "Partly matches"
  // The rest of the real citations score lower, mostly because the source words it differently,
  // so "not found" means the words weren't found, not that the claim is false.
  const T = { good: 0.46, mid: 0.34, minProse: 150 };
  // With the on-device model. 0.64 caught 90% of truly supported sentences at about 3% false matches (27 articles),
  // but on WiCE's harder cases (same topic, not backed) 23% of unsupported sentences still reached "Supported".
  // 0.70 (2.11.3) trades some true "Supported" verdicts (shown as "Partly" instead) for fewer false ones: see tools/eval/RESULTS.md.
  const TA = { good: 0.70, mid: 0.56 };
  // Word matching plus the on-device sentence model (cosine similarity between the claim and the best candidate
  // passages). Logistic model fitted on the tuning citations; see T for the thresholds.
  const AI = { wLex: 2.38, wCos: 2.98, b: -2.00 };
  function withAI(m, cos) {
    const z = AI.wLex * m.score + AI.wCos * cos + AI.b;
    return { ...m, lexScore: m.score, cos, score: 1 / (1 + Math.exp(-z)), ai: true };
  }
  function verdict(m, kind) {
    const nums = (list) => list.map((t) => `<b>${esc(t.raw)}</b>`).join(', ');
    if (m.total < 2.5) return { cls: 'unk', label: 'Too little to match', note: 'This sentence has too few distinctive words to check by text matching.' };
    const abstractOnly = kind === 'abstract';
    const dates = m.missingDates || [];
    // A year that belongs to a missing date ("March 2026") is reported once, as part of the date.
    const inDate = (t) => dates.some((d) => d.year === t.raw);
    const never = (m.missingFigures || []).filter((t) => !inDate(t));
    const off = (m.figuresOffPassage || []).filter((t) => !never.some((x) => x.raw === t.raw) && !inDate(t));
    const figs = [...never, ...off];
    const figNote = (never.length ? ` The source never mentions ${nums(never)}, so check that figure.` : '') +
      (off.length ? ` The matching passage doesn't mention ${nums(off)} (the source does elsewhere), so check that figure.` : '');
    const dateNote = !dates.length ? '' : ` The source never gives the date ${nums(dates)}` +
      (m.relativeDay ? ` (it says "${esc(m.relativeDay)}" instead), so check the date against when the source was published.` : ', so check that date.');
    const t = m.ai ? TA : T;
    const figsIn = (m.numsInPassage || []).filter((x) => /\d/.test(x.raw)); // figures only, not words like "first"
    if (m.score >= t.good && !figs.length && dates.length) return { cls: 'mid', label: 'Matches, except the date', note: 'A passage covers the rest of this sentence.' + dateNote };
    if (m.score >= t.good && !figs.length) return { cls: 'good', label: 'Supported', note: (m.ai ? 'The source says the same thing, in meaning if not in the same words' : 'A passage in the source covers this sentence\'s key terms') + (figsIn.length ? ', including ' + nums(figsIn) : '') + '.' };
    if (m.prose != null && m.prose < T.minProse && !abstractOnly && m.score < t.good) return { cls: 'unk', label: 'Little article text', note: 'Only a little article text could be read from this page (it may load its text with JavaScript or sit behind a cookie or sign-in wall), so WikiCheck can\'t judge it.' };
    if (m.score >= t.good) return { cls: 'mid', label: 'Matches, except a figure', note: 'A passage covers this sentence\'s key terms.' + figNote + dateNote };
    if (m.prose != null && m.prose < T.minProse && !abstractOnly) return { cls: 'unk', label: 'Little article text', note: 'Only a little article text could be read from this page (it may load its text with JavaScript or sit behind a cookie or sign-in wall), so a miss here means little.' };
    if (m.score >= t.mid) return { cls: 'mid', label: 'Partly supported', note: 'The source covers some of this, or says something close. It may support only part of the sentence.' + figNote + dateNote };
    if (abstractOnly) return { cls: 'unk', label: 'Not in the abstract', note: 'Only the abstract could be read, and it doesn\'t cover this sentence. The full paper may.' };
    return { cls: 'bad', label: 'Not confirmed', note: (m.ai ? 'WikiCheck couldn\'t find this in the readable text of the source. That doesn\'t mean it\'s wrong: paraphrases are sometimes missed, so open the source and check.' : 'The sentence\'s key terms don\'t appear together anywhere in the source. Often the source just words it differently, so open it and check.') + figNote + dateNote };
  }

  // ---------- the claim behind a citation ----------
  const SKIP = 'sup.reference, .wc-vb, sup.noprint, .Inline-Template, style, script, .mw-editsection, .reference-text, .mw-cite-backlink, .noprint';
  const BLOCK = 'p, li, dd, dt, td, th, blockquote, figcaption, caption';
  function claimFor(sup) {
    const block = sup.closest(BLOCK) || sup.parentElement;
    if (!block) return null;
    const doc = sup.ownerDocument;
    const pieces = [];
    const refs = [];
    let text = '';
    const walk = (node) => {
      for (let c = node.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) { pieces.push({ node: c, start: text.length, end: text.length + c.nodeValue.length }); text += c.nodeValue; }
        else if (c.nodeType === 1) {
          if (c.matches('sup.reference')) { refs.push({ pos: text.length, el: c }); continue; }
          if (c.matches(SKIP)) continue;
          walk(c);
        }
      }
    };
    walk(block);
    const me = refs.findIndex((r) => r.el === sup);
    if (me < 0) return null;
    const cut = refs[me].pos;
    let start = 0;
    for (let i = me - 1; i >= 0; i--) if (text.slice(refs[i].pos, cut).trim().length > 0) { start = refs[i].pos; break; }
    let claim = text.slice(start, cut);
    // A fragment ("…, including to obviate amputations.") or a very short piece is read with the start of its sentence.
    if (claim.trim().length < 40 || /^\s*(?:[\p{Ll},;:)\u2013\u2014-]|(?:and|or|but|including|while|which|who|whose|where|although|though)\b)/u.test(claim)) {
      const head = text.slice(0, start);
      const m = head.match(/(?:^|[.!?]["”)]?\s+)(?=[^.!?]*$)/);
      start = m ? m.index + m[0].length : 0;
      claim = text.slice(start, cut);
    }
    if (claim.length > 600) {
      const sents = claim.split(/(?<=[.!?]["”)]?)\s+(?=["“(]?[\p{Lu}\d])/u);
      let keep = '';
      for (let i = sents.length - 1; i >= 0 && keep.length < 350; i--) keep = sents[i] + (keep ? ' ' + keep : '');
      start = cut - keep.length;
      claim = keep;
    }
    start += claim.length - claim.trimStart().length;
    claim = claim.trim().replace(/\s+/g, ' ');
    let range = null;
    try {
      const a = pieces.find((p) => start >= p.start && start < p.end) || pieces[0];
      const b = [...pieces].reverse().find((p) => cut > p.start && cut <= p.end) || pieces[pieces.length - 1];
      range = doc.createRange();
      range.setStart(a.node, Math.max(0, start - a.start));
      range.setEnd(b.node, Math.min(b.node.nodeValue.length, cut - b.start));
    } catch { range = null; }
    return { claim, range };
  }

  // ---------- what a citation points to ----------
  const ARCHIVE = /^(web\.archive\.org|wayback\.archive\.org|archive\.(ph|today|is|li|vn|fo|md)|ghostarchive\.org|webcitation\.org)$/;
  const LOOKUP_ONLY = /(^|\.)(worldcat\.org|openlibrary\.org|books\.google\.[a-z.]+|google\.[a-z.]+|isbnsearch\.org|wikidata\.org|wikipedia\.org|jstor\.org|archive\.org)$/;
  function refItem(sup) {
    const a = sup.querySelector('a[href^="#"]');
    if (!a) return null;
    try { return sup.ownerDocument.getElementById(decodeURIComponent(a.getAttribute('href').slice(1))); } catch { return null; }
  }
  // Follows shortened footnotes ("Smith 2010, p. 5") to the full citation.
  function fullCite(li) {
    const a = li.querySelector('a[href^="#CITEREF"]');
    if (!li.querySelector('cite') && a) {
      const t = li.ownerDocument.getElementById(decodeURIComponent(a.getAttribute('href').slice(1)));
      if (t) return t;
    }
    return li;
  }
  function sourcesOf(li) {
    const el = fullCite(li);
    const direct = [], archived = [], ids = [];
    let doi = null, pmc = null;
    for (const a of el.querySelectorAll('a[href]')) {
      let u;
      try { u = new URL(a.href, 'https://en.wikipedia.org/'); } catch { continue; }
      if (!/^https?:$/.test(u.protocol)) continue;
      const h = u.hostname.replace(/^www\./, '');
      if (/wikipedia\.org$|wikimedia\.org$|wikidata\.org$/.test(h)) continue;
      if (h === 'doi.org' || h === 'dx.doi.org') { if (!doi) { try { doi = decodeURIComponent(u.pathname.slice(1)); } catch { doi = u.pathname.slice(1); } } continue; }
      const pm = u.href.match(/ncbi\.nlm\.nih\.gov\/pmc\/articles\/(PMC\d+)|europepmc\.org\/(?:abstract\/)?(?:article\/)?PMC\/?(PMC\d+)/i) || u.href.match(/pmc\.ncbi\.nlm\.nih\.gov\/articles\/(PMC\d+)/i);
      if (pm) { pmc = pmc || (pm[1] || pm[2]).toUpperCase(); continue; }
      if (ARCHIVE.test(h)) archived.push(u.href);
      else if (/(^|\.)(ncbi\.nlm\.nih\.gov|europepmc\.org|arxiv\.org|hdl\.handle\.net|semanticscholar\.org|scixplorer\.org|adsabs\.harvard\.edu|osti\.gov|ssrn\.com|zbmath\.org)$/.test(h)) ids.push(u.href);
      else if (!LOOKUP_ONLY.test(h)) direct.push(u.href);
    }
    if (!doi) { const m = el.textContent.match(/\bdoi:\s*(10\.\d{4,9}\/[^\s]+)/i); if (m) doi = m[1].replace(/[.,;]$/, ''); }
    const access = (el.textContent.match(/(?:Retrieved|Accessed)\s+([^.]+?\d{4})/i) || [])[1] || null;
    return { direct: [...new Set(direct)], archived: [...new Set(archived)], ids: [...new Set(ids)], doi, pmc, access, isBook: /\bISBN\b/.test(el.textContent) };
  }

  return { match, prepare, verdict, withAI, AI, claimTerms, tokens, porter, claimFor, refItem, sourcesOf, splitSentences, figuresOffText, claimDates, datesNotIn, T, TA };
})();
