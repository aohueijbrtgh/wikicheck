// Version 1 of the claim matcher (WikiCheck 1.5 to 1.8), kept only so the test page can compare old and new.
globalThis.WikiCheckMatchV1 = (() => {
  const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // ---------- text helpers ----------
  const STOP = new Set(('a an the and or but nor so yet of in on at to for from by with without about into onto over under ' +
    'after before since until during between among through across against per via as than then also too very more most ' +
    'less least much many some any all each every both either neither no not only own same such other another ' +
    'is are was were be been being am has have had having do does did done will would shall should can could may might must ' +
    'it its it\'s this that these those there here their them they he him his she her hers we us our you your i me my ' +
    'who whom whose which what when where why how while whereas although though because if unless whether ' +
    'said says stated one ones first new later early including include includes included according known called named well however ' +
    'de la le el los las der die das und von du des en et').split(/\s+/));
  const NUMWORDS = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
    eleven: '11', twelve: '12', twenty: '20', thirty: '30', forty: '40', fifty: '50', hundred: '100', thousand: '1000' };

  function fold(w) {
    return w.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, '');
  }
  function stem(w) {
    if (/^\d/.test(w)) return w;
    if (NUMWORDS[w]) return NUMWORDS[w];
    if (w.length > 6 && /ies$/.test(w)) return w.slice(0, -3) + 'y';
    if (w.length > 6 && /(ing|ed)$/.test(w)) return w.replace(/(ing|ed)$/, '');
    if (w.length > 5 && /ly$/.test(w)) return w.slice(0, -2);
    if (w.length > 4 && /es$/.test(w) && /(ss|sh|ch|x|z)es$/.test(w)) return w.slice(0, -2);
    if (w.length > 3 && /s$/.test(w) && !/ss$/.test(w)) return w.slice(0, -1);
    return w;
  }
  const TOKEN = /[\p{L}\p{N}](?:[\p{L}\p{N}’'.,-]*[\p{L}\p{N}])?/gu;
  function tokens(text) {
    const out = [];
    for (const m of text.matchAll(TOKEN)) {
      let t = m[0];
      if (/^\d[\d,.]*$/.test(t)) { out.push({ raw: t, key: t.replace(/,/g, '').replace(/\.0+$/, ''), num: true, idx: m.index }); continue; }
      // split hyphenated or dotted words into parts ("mid-1990s" -> mid, 1990s)
      for (const part of t.split(/[-.,]/)) {
        if (!part) continue;
        const f = fold(part);
        const dec = f.match(/^(\d{3,4})s$/); // "1990s"
        out.push({ raw: part, key: dec ? dec[1] : stem(f), num: /^\d/.test(f), idx: m.index });
      }
    }
    return out;
  }
  function keySet(text) {
    const s = new Set();
    for (const t of tokens(text)) s.add(t.key);
    return s;
  }

  // Key terms of a claim, weighted: numbers 3, names 2, other content words 1.
  function claimTerms(claim) {
    const terms = new Map();
    const sentStarts = new Set([0]);
    for (const m of claim.matchAll(/[.!?]["”)]?\s+/g)) sentStarts.add(m.index + m[0].length);
    for (const t of tokens(claim)) {
      const f = fold(t.raw);
      if (!t.num && (STOP.has(f) || f.length < 3)) continue;
      if (t.num && t.key.length < 2 && !NUMWORDS[f]) continue; // lone digits are too common to mean anything
      const isName = !t.num && /^\p{Lu}/u.test(t.raw) && !sentStarts.has(t.idx);
      const w = t.num || NUMWORDS[f] ? 3 : isName ? 2 : 1;
      const prev = terms.get(t.key);
      if (!prev || prev.w < w) terms.set(t.key, { key: t.key, raw: t.raw, w, num: w === 3 });
    }
    return [...terms.values()];
  }

  // ---------- matching ----------
  function match(claim, text) {
    const terms = claimTerms(claim);
    const total = terms.reduce((s, t) => s + t.w, 0);
    const sents = text.split(/\n|(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 2).slice(0, 8000);
    const sets = sents.map(keySet);
    const all = new Set();
    for (const s of sets) for (const k of s) all.add(k);
    let best = { score: 0, i: 0, hits: new Set() };
    for (let i = 0; i < sets.length; i++) {
      const hits = new Set();
      for (let j = i; j < Math.min(sets.length, i + 3); j++) for (const t of terms) if (sets[j].has(t.key)) hits.add(t.key);
      let sc = 0;
      for (const t of terms) if (hits.has(t.key)) sc += t.w;
      if (sc > best.score) best = { score: sc, i, hits };
    }
    const window = sents.slice(best.i, best.i + 3).join(' ');
    return {
      terms,
      total,
      coverage: total ? best.score / total : 0,
      anywhere: total ? terms.reduce((s, t) => s + (all.has(t.key) ? t.w : 0), 0) / total : 0,
      excerpt: window,
      hits: best.hits,
      missing: terms.filter((t) => !all.has(t.key)),
      missingNums: terms.filter((t) => t.num && !all.has(t.key)),
      words: text.split(/\s+/).length
    };
  }

  function verdict(m) {
    if (m.total < 3) return { cls: 'unk', label: 'Too little to match', note: 'This sentence has too few distinctive words to check by text matching.' };
    if (m.missingNums.length && m.coverage < 0.75) {
      return { cls: 'bad', label: 'Number not found in source', note: `The source never mentions ${m.missingNums.map((t) => `<b>${esc(t.raw)}</b>`).join(', ')}. The figure may be wrong, outdated, or from a different source.` };
    }
    if (m.coverage >= 0.6 && !m.missingNums.length) return { cls: 'good', label: 'Matching passage found', note: 'The source has a passage containing most of this sentence\'s key words and all of its numbers.' };
    if (m.coverage >= 0.6) return { cls: 'mid', label: 'Mostly matches', note: `Most key words appear together, but ${m.missingNums.map((t) => `<b>${esc(t.raw)}</b>`).join(', ')} doesn't appear anywhere in the source.` };
    if (m.coverage >= 0.4) return { cls: 'mid', label: 'Partial match', note: 'Some of the key words appear together. The source may paraphrase, or may back up only part of the sentence.' };
    return { cls: 'bad', label: 'Claim not found', note: 'The sentence\'s key words don\'t appear together anywhere in the page. The source may say it in other words, or may not support it.' };
  }

  return { match, verdict, claimTerms };
})();
