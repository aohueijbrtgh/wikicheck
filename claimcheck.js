// Claim-level check: does the sentence's general statement follow from its sources, taken together?
// The sentence is judged as a whole against each source, and also split into its parts (sentences and
// clauses), so a sentence whose parts come from different sources can still count as supported.
// Exact wording doesn't matter: each passage is scored with word matching plus an on-device sentence model.
globalThis.WikiCheckClaim = (() => {
  const M = globalThis.WikiCheckMatch;
  const words = (s) => (s.match(/\S+/g) || []).length;

  // Splits a sentence into the parts a reader would check separately: sentences, then clauses after
  // ";" or ", and / but / while / whereas / although / which / who". Short pieces stay with their neighbour.
  function splitClaim(claim) {
    const sents = claim.split(/(?<=[.!?]["”)]?)\s+(?=["“(]?[\p{Lu}\d])/u);
    let parts = [];
    for (const s of sents) {
      const pieces = s.split(/;\s+|,\s+(?=(?:and|but|while|whereas|although|though|which|who|making|leading|including)\b)/);
      let cur = '';
      for (const p of pieces) {
        if (cur && words(cur) >= 6 && words(p) >= 6) { parts.push(cur); cur = p; } else cur = cur ? cur + ', ' + p : p;
      }
      if (cur) {
        if (words(cur) < 6 && parts.length) parts[parts.length - 1] += ' ' + cur; else parts.push(cur);
      }
    }
    parts = parts.map((p) => p.trim()).filter(Boolean);
    // At most four parts: merge the shortest neighbours.
    while (parts.length > 4) {
      let k = 0;
      for (let i = 1; i < parts.length - 1; i++) if (words(parts[i]) + words(parts[i + 1]) < words(parts[k]) + words(parts[k + 1])) k = i;
      parts.splice(k, 2, parts[k] + ' ' + parts[k + 1]);
    }
    return parts.length ? parts : [claim];
  }

  // All citations attached to the same sentence (e.g. "…in 2010.[3][4]"), so their sources are judged together.
  function cluster(sup) {
    const c = M.claimFor(sup);
    if (!c) return { c: null, sups: [sup] };
    const block = sup.closest('p, li, dd, dt, td, th, blockquote, figcaption, caption') || sup.parentElement;
    // Citations inside the same sentence belong together too ("…surgeons,[57] including to obviate amputations…[59]"):
    // a claim that contains another one takes in its citations, and the longest claim is judged against all of them.
    const all = [...block.querySelectorAll('sup.reference')].map((s) => ({ s, c: s === sup ? c : M.claimFor(s) })).filter((x) => x.c && x.c.claim);
    let cur = c;
    let group = new Set([sup]);
    for (let changed = true; changed;) {
      changed = false;
      for (const x of all) {
        if (group.has(x.s)) continue;
        if (x.c.claim.includes(cur.claim) || cur.claim.includes(x.c.claim)) {
          group.add(x.s);
          if (x.c.claim.length > cur.claim.length) cur = x.c;
          changed = true;
        }
      }
    }
    return { c: cur, sups: all.map((x) => x.s).filter((s) => group.has(s)) };
  }

  // Version of the checker's verdicts. Saved checks are kept across WikiCheck updates while this stays the same.
  // Bump it whenever a change to match.js, claimcheck.js, extract.js or semantic.js can change a verdict or a mark.
  const FORMAT = 6; // 2: dates checked against the source (2.7.2); 3: a missing date is reported once, not also as a missing year (2.7.3); 4: page code and other articles' teasers no longer read as source text (2.9.1); 5: homepage redirects and cookie walls are not judged, other-story boxes are dropped (2.9.2); 6: stricter "Supported" with the on-device model (2.11.3)
  // How many of the best word-matched passages the on-device model re-reads (the eval in tools/eval can change it).
  const TOPK = { n: 6 };
  // Scores one piece of text against one source: word match, then the sentence model on the best passages.
  async function unit(text, src, ai) {
    const m = M.match(text, src.prep, { topK: TOPK.n });
    if (!ai || !m.candidates || !m.candidates.length) return { m, score: m.score, ai: false };
    const r = await ai(text, m.candidates.map((x) => x.text.slice(0, 1200)));
    if (!r || !r.ok || !r.cos || !r.cos.length) return { m, score: m.score, ai: false, aiError: r?.error || 'unavailable' };
    const best = r.cos.indexOf(Math.max(...r.cos));
    const mm = M.withAI(m, r.cos[best]);
    if (m.score < M.T.mid && best > 0) {
      mm.excerpt = m.candidates[best].text;
      mm.fragment = null;
      mm.figuresOffPassage = M.figuresOffText(text, mm.excerpt, m.missingFigures); // judge figures against the passage shown
    }
    return { m: mm, score: mm.score, ai: true };
  }

  // sources: [{ id, label, read, prep }] (readable ones). ai(text, passages) -> { ok, cos[] } or null.
  async function judge(claim, sources, ai) {
    const parts = splitClaim(claim);
    const whole = [];
    for (const s of sources) whole.push({ src: s, ...(await unit(claim, s, ai)) });
    whole.sort((a, b) => b.score - a.score);
    const bestWhole = whole[0];
    let partRes = [];
    if (parts.length > 1) {
      for (const p of parts) {
        if (M.match(p, sources[0].prep).total < 1.5) continue; // too few distinctive words to judge alone
        const per = [];
        for (const s of sources) per.push({ src: s, ...(await unit(p, s, ai)) });
        per.sort((a, b) => b.score - a.score);
        partRes.push({ text: p, ...per[0] });
      }
      if (partRes.length < 2) partRes = [];
    }
    const partsScore = partRes.length ? Math.min(...partRes.map((p) => p.score)) : -1;
    const useParts = partsScore > bestWhole.score || (partRes.length > 0 && partRes.some((p) => p.ai && p.score >= M.TA.good) && bestWhole.score < M.TA.mid);
    const score = Math.max(bestWhole.score, partsScore);
    // Some parts clearly found, others not: partly supported rather than not found.
    const someParts = partRes.length && partRes.some((p) => p.ai && p.score >= M.TA.good);
    // A figure counts as missing only if no source mentions it.
    const missingFigures = (bestWhole.m.missingFigures || []).filter((t) => whole.every((w) => (w.m.missingFigures || []).some((x) => x.raw === t.raw)));
    // A figure missing from the matched passage counts only if no source's passage mentions it.
    const figuresOffPassage = (bestWhole.m.figuresOffPassage || []).filter((t) => whole.every((w) => [...(w.m.figuresOffPassage || []), ...(w.m.missingFigures || [])].some((x) => x.raw === t.raw)));
    // A date counts as missing only if no source states it.
    const missingDates = (bestWhole.m.missingDates || []).filter((d) => whole.every((w) => (w.m.missingDates || []).some((x) => x.key === d.key)));
    const relativeDay = missingDates.length ? whole.map((w) => w.m.relativeDay).find(Boolean) || null : null;
    const m = { ...bestWhole.m, score, missingFigures, figuresOffPassage, missingDates, relativeDay, prose: Math.max(...whole.map((w) => w.m.prose ?? 0)), ai: whole.some((w) => w.ai) };
    const kind = sources.every((s) => s.read.kind === 'abstract') ? 'abstract' : bestWhole.src.read.kind;
    let v = M.verdict(m, kind);
    if (someParts && v.cls === 'bad') v = { cls: 'mid', label: 'Partly supported', note: 'Some parts of the sentence are backed by the source' + (sources.length > 1 ? 's' : '') + ', others weren\'t found. Check the parts marked ✗ below.' };
    return { score, m, kind, v, whole, bestWhole, parts: partRes, useParts, aiError: whole.find((w) => w.aiError)?.aiError };
  }

  // Sources that can't be judged even though text came back: another language, or a book preview page.
  const EN = new Set(['the', 'and', 'of', 'to', 'in', 'is', 'was', 'for', 'that', 'with', 'as', 'by', 'on', 'from', 'it', 'are', 'were', 'his', 'her', 'their']);
  function unjudgeable(read) {
    const text = read.text || '';
    const w = text.slice(0, 20000).toLowerCase().match(/[\p{L}']+/gu) || [];
    if (w.length >= 80 && w.filter((x) => EN.has(x)).length / w.length < 0.06) return 'source not in English';
    if (/Common terms and phrases|No preview available|Snippet view|Limited preview/.test(text) && (read.words || w.length) < 1500) return 'book preview only';
    return null;
  }

  return { splitClaim, cluster, judge, unjudgeable, TOPK, FORMAT };
})();
