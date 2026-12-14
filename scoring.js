// WikiCheck scoring. Pure functions, no network.
import { RELIABILITY_MODEL } from './reliability-model.js';
import './util.js';

export const EXPLAIN = {
  accuracy:
    'Accuracy (0 to 100, higher is better) is a rough estimate of how well sourced and maintained the article is right now. It blends: ' +
    'quality (30%), mostly from Wikipedia\'s own grade (Featured, Good, B, C), with a quarter from the Wikimedia article quality model as a check on old grades (half when it rates the article far below its grade) ' +
    '(15% for Start and Stub articles or ungraded ones, because a short article is not a wrong one and the model mostly repeats Sourcing); ' +
    'sourcing (35%), from citation density, the share of body paragraphs with at least one citation, and how many claims are tagged [citation needed]; ' +
    'source quality (15%), which drops smoothly (at most 60 points) when citations point to sites Wikipedia\'s perennial sources list (WP:RSP) rates unreliable, deprecated or blacklisted (counted among the refs whose site is on that list); ' +
    'and cleanliness (20%), which drops for [dubious]-style tags and cleanup or dispute banners. Parts that cannot be measured are left out rather than guessed. ' +
    'If the newest edits look like vandalism and nobody has reviewed them yet, the score takes an extra penalty because the text you see may be wrong. ' +
    'It measures how well the article is sourced and maintained, not whether every fact is true.',
  reliability:
    'Reliability (0 to 100, higher is better) estimates how likely you are to land on a vandalized version in the next 30 days. ' +
    'It comes from a model trained on about 17,000 snapshots of 3,500 English Wikipedia articles (random ones and the most-viewed ones): ' +
    'each was rebuilt as it stood on a past date, then checked for whether it showed vandalism for at least 3 hours in total over the next 30 days. ' +
    'Vandalism here means a reverted edit by an anonymous or temporary account, or a revert by the anti-vandal bot ClueBot NG or one whose summary says vandalism; ' +
    'reverts between registered editors are treated as content disputes and not counted. ' +
    'The model weighs how often the article was hit before, how much of the time it showed reverted content, how busy it is, the share of anonymous editors, ' +
    'whether it is edit-protected and how many people watch it. Busy, prominent pages and anonymous editing raise the risk; edit protection lowers it, ' +
    'because it keeps new and anonymous accounts out. These are patterns in the data, not proven causes. ' +
    'An unreviewed newest edit with a high revert risk lowers the score further. Treat the score as a rough estimate from past patterns, not a forecast.',
  status:
    'The status line looks only at the newest edits that no experienced editor has touched since. Each is checked by the revert risk ' +
    'model and scanned for typical graffiti: profanity, shouting, keyboard mashing and big blanking. "Suspicious" means at least one ' +
    'of those edits is still live and looks like vandalism (revert risk of 90% or more, or graffiti found in the diff). ' +
    '"Worth a look" means a revert risk of 75% or more (70% for anonymous or temporary accounts) without other signs. ' +
    'The revert risk model over-flags newcomers, so the score is discounted for registered editors with an edit history ' +
    '(10% off at 100+ edits, 20% at 500+, 30% at 1,000+ or with trusted rights). "Last good version" opens the article as it was just before the oldest suspicious edit.'
};

const { CLASS_SCORE, gradeOf } = globalThis.WikiCheckUtil;
const TRUSTED_GROUPS = ['sysop', 'bot', 'rollbacker', 'reviewer', 'autoreviewer', 'patroller', 'extendedconfirmed', 'bureaucrat', 'oversight', 'checkuser'];

export function isTrustedUser(u) {
  if (!u || u.missing || u.invalid) return false;
  if ((u.groups || []).some((g) => TRUSTED_GROUPS.includes(g))) return true;
  return (u.editcount || 0) >= 1000;
}

// How much to trust the revert risk model's score for this editor (1 = full weight).
export function experienceFactor(r) {
  if (r._anon) return 1;
  const u = r._user;
  if (!u || u.missing || u.invalid) return 1;
  if (isTrustedUser(u)) return 0.7;
  const n = u.editcount || 0;
  if (n >= 500) return 0.8;
  if (n >= 100) return 0.9;
  return 1;
}

export function isUnestablished(u, atTs) {
  if (!u || u.missing || u.invalid) return true;
  if ((u.editcount || 0) < 100) return true;
  if (u.registration) {
    const age = Date.parse(atTs || Date.now()) - Date.parse(u.registration);
    if (age < 30 * 86400e3) return true;
  }
  return false;
}

// --- Diff scanning ---------------------------------------------------------
// Strong words count in any case. Slang that is also an ordinary name or word ("Lol" the film, "Poop deck",
// "XD" the processor feature) counts only when written in lower case, the way graffiti usually is.
const BAD = [
  // Deliberately excludes words that appear in normal encyclopedic text (sex, gay, fat, balls, Hitler...).
  'fuck', 'fucking', 'fucked', 'fucker', 'shit', 'shitty', 'bullshit', 'bitch', 'cunt', 'dickhead', 'pussy', 'asshole',
  'wanker', 'twat', 'slut', 'whore', 'faggot', 'retard', 'retarded', 'nigger', 'nigga', 'butthole', 'boobs',
  'deez nuts', 'sucks balls', 'is gay', 'is a loser', 'is ugly', 'is stupid', 'is dumb', 'smells bad', 'sussy', 'amogus'
];
const SLANG = ['poopy', 'poop', 'fart', 'farts', 'lol', 'lmao', 'lmfao', 'rofl', 'hahaha', 'hahahaha', 'xd', 'yolo', 'skibidi',
  'rizz', 'gyatt', 'bruh', 'stinks'];
const BAD_RE = new RegExp(`\\b(${BAD.join('|')})\\b`, 'gi');
const SLANG_RE = new RegExp(`\\b(${SLANG.join('|')})\\b(?! deck)`, 'g');
const SELF_RE = /\b(is my (bf|gf|boyfriend|girlfriend|bestie|friend)|was here|i love you|i am the best|my name is|follow me|subscribe to)\b/gi;
// Shouting is all-caps ordinary words, not a list of acronyms (NASA ESA JAXA...).
const SHOUT_WORDS = /\b(THE|AND|IS|ARE|YOU|THIS|THAT|WAS|HE|SHE|IT|MY|HIS|HER|NOT|SUCKS|LOVE|HATE)\b/g;

// Diff HTML to plain text (decodeEntities is defined further down, with the highlight helpers).
const decode = (s) => decodeEntities(s.replace(/<[^<>]+>/g, ''));

// Text a reader would see: refs, templates, link targets and bare URLs are dropped, so numbers in infoboxes,
// archive ids and URLs don't look like keyboard mashing or repeated characters.
const readable = (t) => t.split('\n').map((line) => wikiToPlain(line)).join('\n').replace(/(?:https?:)?\/\/\S+/g, ' ');

// Diffs bigger than this are only read in part (a whole new article is far smaller), so one huge edit can't hold up
// the background worker.
export const MAX_DIFF_HTML = 1_000_000;

// The first MAX_DIFF_HTML characters, not cutting a tag in half, with the open cell closed so its text still counts.
function capDiff(html) {
  if (html.length <= MAX_DIFF_HTML) return html;
  let cut = html.slice(0, MAX_DIFF_HTML);
  if (cut.lastIndexOf('<') > cut.lastIndexOf('>')) cut = cut.slice(0, cut.lastIndexOf('<'));
  return cut + '</ins></del></div></td></tr>';
}

// The inner HTML of each <td class="… cls …">…</td> in a diff table. Split by hand rather than matched with one
// pattern: a lazy "anything up to </td>" would rescan the rest of the text from every <td that has no end.
function tdCells(html, cls) {
  const out = [];
  for (const part of html.split('<td').slice(1)) {
    const m = /^ class="([^"<>]*)"[^<>]*>/.exec(part);
    const end = part.indexOf('</td>');
    if (m && end >= m[0].length && m[1].split(/\s+/).includes(cls)) out.push(part.slice(m[0].length, end));
  }
  return out;
}

// The text inside each <tag>…</tag>, found the same way.
function marked(inner, tag) {
  const out = [];
  for (const part of inner.split(`<${tag}`).slice(1)) {
    const open = /^(?:\s[^<>]*)?>/.exec(part);
    const end = part.indexOf(`</${tag}>`);
    if (open && end >= open[0].length) out.push(part.slice(open[0].length, end));
  }
  return out;
}

function cells(html, cls) {
  return tdCells(html, cls).map((inner) => {
    const marks = marked(inner, cls === 'diff-addedline' ? 'ins' : 'del');
    return decode(marks.length ? marks.join(' ') : inner);
  }).join('\n');
}

function countBad(t) {
  return (t.match(BAD_RE) || []).length + (t.match(SLANG_RE) || []).length + (t.match(SELF_RE) || []).length;
}

export function scanAddedText(html) {
  html = capDiff(html);
  const addedRaw = cells(html, 'diff-addedline');
  const added = readable(addedRaw);
  const removed = readable(cells(html, 'diff-deletedline'));
  const flags = [];
  const bad = countBad(added) - countBad(removed);
  if (bad > 0) flags.push(`${bad} slang or profanity term${bad > 1 ? 's' : ''} added`);
  const letters = added.replace(/[^A-Za-z]/g, '');
  const caps = added.replace(/[^A-Z]/g, '');
  if (letters.length >= 40 && caps.length / letters.length > 0.6 && (added.match(SHOUT_WORDS) || []).length >= 2) flags.push('lots of ALL CAPS');
  if (/(\p{L})\1{6,}/u.test(added)) flags.push('repeated characters');
  if (/!{3,}|\?{3,}/.test(addedRaw.replace(/(?:https?:)?\/\/\S+/g, ' '))) flags.push('excessive punctuation');
  // Word by word (a word of 7 or more letters with no vowel): one pattern over the whole text would backtrack on a
  // long run of consonants.
  if ((added.match(/\w{7,}/g) || []).some((w) => /^[bcdfghjklmnpqrstvwxz]+$/i.test(w))) flags.push('keyboard mashing');
  return { flags, addedChars: added.length, removedChars: removed.length, severity: Math.min(1, flags.length * 0.35 + Math.max(0, bad) * 0.15) };
}

// --- Main scoring -----------------------------------------------------------
const clamp = (x, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x));

const assessmentClass = (page) => gradeOf(page.pageassessments);

function protectionInfo(page) {
  const edit = (page.protection || []).filter((p) => p.type === 'edit').map((p) => p.level);
  const pending = !!(page.flagged && (page.flagged.protection_level || page.flagged.level != null));
  if (edit.includes('sysop')) return 'Fully protected';
  if (edit.includes('templateeditor')) return 'Template-protected';
  if (edit.includes('extendedconfirmed')) return 'Extended-confirmed protected';
  if (edit.includes('autoconfirmed')) return 'Semi-protected';
  if (pending) return 'Pending changes review';
  return 'Unprotected (anyone can edit)';
}

const REVERTED_TAG = 'mw-reverted';
const REVERT_TAGS = ['mw-rollback', 'mw-undo', 'mw-manual-revert'];

// Weighted average that skips components we could not measure (null) and renormalizes.
function blend(parts) {
  let sum = 0;
  let w = 0;
  for (const [v, wt] of parts) if (v != null) { sum += v * wt; w += wt; }
  return w ? sum / w : 50;
}

// How much of the time window did the article show content that was later reverted?
// Each exposure runs from a reverted edit to the next revert, capped at 7 days. Reverted edits from
// registered accounts count half: on busy pages they are mostly content disputes between editors,
// while anonymous and temporary accounts are where most graffiti comes from.
export function exposureStats(allRevs, now) {
  const chron = allRevs.slice().reverse();
  const yearAgo = now - 365 * 86400e3;
  const startIdx = chron.findIndex((r) => Date.parse(r.timestamp) >= yearAgo);
  const win = startIdx < 0 ? [] : chron.slice(startIdx);
  let windowStart = win.length ? Date.parse(win[0].timestamp) : now;
  if (allRevs.length < 200 || startIdx > 0) windowStart = Math.min(windowStart, yearAgo); // full year covered
  windowStart = Math.min(windowStart, now - 30 * 86400e3);
  let exposed = 0;
  let open = null;
  let openWeight = 1;
  let reverted = 0;
  const durations = [];
  for (const r of win) {
    const ts = Date.parse(r.timestamp);
    const isRevert = (r.tags || []).some((t) => REVERT_TAGS.includes(t));
    if (open != null && isRevert) {
      const d = Math.min(ts - open, 7 * 86400e3);
      exposed += d * openWeight;
      durations.push(d);
      open = null;
    }
    if ((r.tags || []).includes(REVERTED_TAG)) {
      const anon = !!(r.anon || r.temp || isTempName(r.user));
      const w = anon ? 1 : 0.5;
      reverted += w;
      if (open == null) { open = ts; openWeight = w; } else openWeight = Math.max(openWeight, w);
    }
  }
  if (open != null) { const d = Math.min(now - open, 7 * 86400e3); exposed += d * openWeight; durations.push(d); }
  const days = Math.max(1, (now - windowStart) / 86400e3);
  durations.sort((a, b) => a - b);
  return {
    days: Math.round(days),
    edits: win.length,
    share: exposed / (now - windowStart),
    revertedPer30: (reverted / days) * 30,
    reverted,
    medianMinutes: durations.length ? Math.round(durations[durations.length >> 1] / 60e3) : null
  };
}

// Temporary accounts are named like ~2025-12345-67.
export function isTempName(u) {
  return typeof u === 'string' && /^~\d{4}-/.test(u);
}

// Inputs of the Reliability model, as the article stood at time `now`. Shared with tools/reliability, so the model
// is trained on exactly what the extension computes. allRevs = up to 200 newest revisions, newest first.
const isAnonRev = (r) => !!(r.anon || r.temp || r.userhidden || isTempName(r.user));
// Edit protection in force at time t, rebuilt from protection log events (list=logevents&letype=protect).
export function protectionAt(log, t) {
  const ev = (log || []).filter((e) => Date.parse(e.timestamp) <= t).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0];
  if (!ev || ev.action === 'unprotect') return [];
  const d = (ev.params?.details || []).find((x) => x.type === 'edit');
  if (!d || d.level === '*') return [];
  const exp = d.expiry && !/^infinit/.test(d.expiry) ? Date.parse(d.expiry) : Infinity;
  return exp > t ? [{ type: 'edit', level: d.level }] : [];
}

// extra (optional, each part may be missing): views = daily pageviews, oldest first, ending the day before `now`;
// protLog = protection log events; rr = Wikimedia revert-risk scores of the newest edits; living = in Living people.
export function reliabilityFeatures({ page, allRevs, now, extra = {} }) {
  const exp = exposureStats(allRevs, now);
  const daysCovered = allRevs.length >= 200 ? Math.max(1, (now - Date.parse(allRevs[allRevs.length - 1].timestamp)) / 86400e3) : 90;
  const editsPer30 = (allRevs.filter((r) => now - Date.parse(r.timestamp) < 90 * 86400e3).length / Math.min(90, daysCovered)) * 30;
  const recent = allRevs.slice(0, 50);
  const anonFrac = recent.length ? recent.filter(isAnonRev).length / recent.length : 0;
  const protEdit = (page.protection || []).some((p) => p.type === 'edit' && p.level !== '*') ? 1 : 0;
  const last30 = allRevs.filter((r) => now - Date.parse(r.timestamp) < 30 * 86400e3);
  const isReverted = (r) => (r.tags || []).includes(REVERTED_TAG);
  const hits30n = last30.filter(isReverted).length;
  const hitsPrev60 = allRevs.filter((r) => { const age = now - Date.parse(r.timestamp); return age >= 30 * 86400e3 && age < 90 * 86400e3 && isReverted(r); }).length;
  const views = extra.views || [];
  const mean = (a) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
  const x = {
    hits: Math.log1p(exp.revertedPer30),
    exposure: Math.sqrt(exp.share) * 10,
    activity: Math.log1p(editsPer30),
    anon: anonFrac,
    protected: protEdit,
    watchers: Math.log1p(Math.max(0, page.watchers || 0)),
    // Extra candidates (used only if the fit picks them).
    hits30: Math.log1p(hits30n),
    revertShare: exp.edits ? exp.reverted / exp.edits : 0,
    quietDays: allRevs.length ? Math.log1p((now - Date.parse(allRevs[0].timestamp)) / 86400e3) : Math.log1p(365),
    size: Math.log1p((allRevs[0]?.size || 0) / 1000),
    anon30: last30.length ? last30.filter(isAnonRev).length / last30.length : 0,
    // Candidates added for the retrain (phase 2).
    trend: Math.log1p(hits30n) - Math.log1p(hitsPrev60 / 2),
    fixMinutes: Math.log1p(exp.medianMinutes ?? 0),
    spike: views.length >= 30 ? Math.log((mean(views.slice(-7)) + 1) / (mean(views.slice(0, -7)) + 1)) : 0,
    views: views.length ? Math.log1p(mean(views.slice(-60))) : 0,
    protExpired: extra.protLog && !protEdit && [7, 14, 30].some((d) => protectionAt(extra.protLog, now - d * 86400e3).length) ? 1 : 0,
    living: extra.living ? 1 : 0,
    rrMean: extra.rr && extra.rr.length ? mean(extra.rr) : 0.25
  };
  return { exp, editsPer30, anonFrac, protEdit, x };
}

// Chance (0 to 1) that the article shows reverted content for hours in the next 30 days.
export function reliabilityRisk(x, model = RELIABILITY_MODEL) {
  return 1 / (1 + Math.exp(-(model.intercept + reliabilityContribution(x, model.features, model))));
}
// Sum of the named features' terms in the model's score (features the model doesn't use add 0).
export function reliabilityContribution(x, names, model = RELIABILITY_MODEL) {
  let z = 0;
  model.features.forEach((f, k) => { if (names.includes(f)) z += model.weights[k] * (x[f] - model.mean[k]) / model.sd[k]; });
  return z;
}

const fmtDuration = (min) => (min == null ? 'n/a' : min < 60 ? `${min} min` : min < 2880 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} days`);

export function computeScores({ page, revs, allRevs, tail, articleQuality, dom, viewingOld, host, now }) {
  allRevs = allRevs || revs;
  const notes = [];
  const latest = revs[0];
  const disambig = page.pageprops?.disambiguation != null; // the API gives it as an empty string

  // ----- Accuracy -----
  const cls = assessmentClass(page);
  const mlQuality = articleQuality?.score != null ? clamp(articleQuality.score * 100) : null;
  const words = dom.words || 0;
  const refs = dom.refs || 0;
  const refsPer1k = words > 0 ? (refs / words) * 1000 : 0;
  // Quality leans on Wikipedia's own grade. The ML model mostly measures length and references, which Sourcing
  // already covers, so it only adds a quarter (a check on old grades) or stands in when there is no grade.
  let quality;
  // When the model rates the article far below its grade (an old grade the article no longer earns), it counts half.
  if (cls && mlQuality != null) {
    const mlShare = CLASS_SCORE[cls] - mlQuality > 30 ? 0.5 : 0.25;
    quality = (1 - mlShare) * CLASS_SCORE[cls] + mlShare * mlQuality;
  }
  else if (cls) quality = CLASS_SCORE[cls];
  else if (mlQuality != null) quality = mlQuality;
  else quality = clamp(20 + Math.min(words, 6000) / 100 + Math.min(refs, 80) * 0.4); // rough fallback
  // Stub and Start grades say an article is short, not that it is wrong, and without a grade Quality mostly repeats
  // Sourcing. In those cases Quality counts half as much (15% instead of 30%).
  const qualityWeight = cls && !['stub', 'start'].includes(cls) ? 0.3 : 0.15;
  // Verifiability: citation density (saturates at 8 refs per 1,000 words, and needs a few refs at all),
  // the share of body paragraphs that carry a citation, and the share of claims tagged [citation needed].
  // A short article needs fewer refs: about one per 200 words, between 2 and 5.
  // Under 80 words there is too little text to measure density: neutral 50, plus 25 per ref (2 refs = full marks).
  const density = words < 80 ? Math.min(100, 50 + 25 * refs) : clamp(refsPer1k * 12.5) * Math.min(1, refs / Math.max(2, Math.min(5, words / 200)));
  const paras = dom.paras || null;
  const citedShare = paras && paras.body >= 3 ? paras.cited / paras.body : null;
  const cn = dom.citationNeeded || 0;
  const cnShare = cn / Math.max(1, refs + cn);
  let sourcing = citedShare == null ? density : 0.4 * density + 0.6 * citedShare * 100;
  sourcing = clamp(sourcing * (1 - Math.min(0.8, cnShare * 1.5)));
  // Cleanup and dispute templates are only recognized on English Wikipedia.
  const englishWiki = host.startsWith('en.');
  let cleanliness = null;
  if (englishWiki) {
    cleanliness = 100;
    cleanliness -= Math.min(25, (dom.inlineFlags || 0) * 5);
    cleanliness -= Math.min(48, (dom.banners || 0) * 12);
    if (dom.disputed) cleanliness -= 30;
    cleanliness = clamp(cleanliness);
  }

  // Source quality from WP:RSP matches found in the reference list.
  const src = dom.sources || null;
  let sourceQuality = null;
  if (src && src.checked >= 3) {
    // Smooth, capped penalty. Four extra neutral refs are added to the count so a single bad ref among a
    // handful checked does not sink the score: 1 bad of 4 costs about 24 points, half bad costs about 45, at most 60.
    const badShare = src.bad / (src.checked + 4);
    const goodShare = src.good / src.checked;
    const badPenalty = 60 * (1 - Math.exp(-4 * badShare));
    sourceQuality = clamp(85 + goodShare * 15 - badPenalty - Math.min(20, (src.deprecated || 0) * 4));
  }
  let accuracy = blend([[quality, qualityWeight], [sourcing, 0.35], [sourceQuality, 0.15], [cleanliness, 0.2]]);

  // ----- Suspicious live edits -----
  // Revert risk alone is noisy for brand new accounts, so a high score only counts as
  // "suspicious" when it is very high, comes from an anonymous/temporary account, or
  // the diff itself contains graffiti signals.
  const suspicious = [];
  const watchList = [];
  for (const r of tail) {
    const rr = (r._rr ?? 0) * experienceFactor(r);
    r._rrAdj = r._rr == null ? null : rr;
    const scan = r._scan || { flags: [], severity: 0 };
    const isRevert = (r.tags || []).some((t) => REVERT_TAGS.includes(t));
    if (isRevert) continue;
    if (scan.flags.length || rr >= 0.9) suspicious.push(r);
    else if (rr >= 0.75 || (rr >= 0.7 && r._anon)) watchList.push(r);
  }
  let vandalPenalty = 0;
  if (!viewingOld && suspicious.length) {
    const worst = Math.max(...suspicious.map((r) => Math.max(r._rrAdj ?? 0, r._scan?.severity ?? 0)));
    vandalPenalty = Math.round(10 + 25 * worst);
  } else if (!viewingOld && watchList.length) {
    vandalPenalty = 5;
  }
  accuracy -= vandalPenalty;
  accuracy = Math.round(clamp(accuracy));

  // ----- Reliability -----
  const prot = protectionInfo(page);
  const windowRevs = revs;
  const exp = exposureStats(allRevs, now);
  const unestCount = windowRevs.filter((r) => r._unestablished).length;
  // Only an unreviewed newest edit counts; one made by an experienced editor is fine.
  const latestRR = latest._rrAdj ?? latest._rr;
  const latestReviewed = !tail.includes(latest);
  const rrScore = latestReviewed ? 100 : latestRR == null ? 70 : clamp(100 - Math.max(0, latestRR - 0.5) * 200);
  const weekAgo = now - 7 * 86400e3;
  const recentReverts = revs.filter((r) => Date.parse(r.timestamp) > weekAgo && (r.tags || []).some((t) => REVERT_TAGS.includes(t))).length;
  const editsLastWeek = revs.filter((r) => Date.parse(r.timestamp) > weekAgo).length;
  // Logistic regression fitted by tools/reliability/fit.mjs; reliability-model.js says on what data and how well it tested.
  const rf = reliabilityFeatures({ page, allRevs, now });
  const { editsPer30, protEdit, anonFrac } = rf;
  const riskPct = reliabilityRisk(rf.x) * 100; // chance of showing reverted content for hours in the next 30 days
  // Watchers raise the risk estimate (they mark prominent pages that attract vandalism), which readers don't expect,
  // so a heavily watched page says why its score is low.
  // Shown only when the risk is notable (5%+, a score below about 78) and watchers raise it (1,000+ watchers).
  const targetZ = (page.watchers || 0) >= 1000 && riskPct >= 5 ? reliabilityContribution(rf.x, ['watchers']) : 0;
  const effect = (f) => { const w = RELIABILITY_MODEL.weights[RELIABILITY_MODEL.features.indexOf(f)]; return !w ? 'is not part of the score' : w > 0 ? 'raises the risk' : 'lowers the risk'; };
  const bigWatch = (page.watchers || 0) >= 2000;
  const reliabilityTag = targetZ < 0.3 ? null : protEdit ? '🛡 Protected, watched target' : '👁 Watched target';
  const reliabilityNote = targetZ < 0.3 ? null
    : protEdit ? `Popular vandalism target${bigWatch ? ', closely watched' : ''}. Its edit protection lowers the risk, but how prominent and busy it is raises it.`
      : 'Prominent page that attracts vandalism. Many people watch it, so bad edits are usually fixed fast, but it is hit often.';
  // Square root spreads the scale: 1% risk -> 90, 5% -> 78, 20% -> 55, 50% -> 29.
  let reliability = 100 * (1 - Math.sqrt(riskPct / 100));
  // Right now: an unreviewed newest edit with high revert risk lowers it further.
  if (!latestReviewed) reliability *= 0.75 + 0.25 * (rrScore / 100);
  const editWar = recentReverts >= 3;
  reliability = Math.round(clamp(reliability));

  // ----- Status -----
  let status;
  const latestIsRevert = (latest.tags || []).some((t) => REVERT_TAGS.includes(t));
  if (viewingOld) status = { level: 'info', text: 'You are viewing an old revision', short: 'Old revision' };
  else if (suspicious.length) status = { level: 'bad', text: `Suspicious recent edit${suspicious.length > 1 ? 's' : ''} still live`, short: '⚠ Suspicious edit' };
  else if (latestIsRevert && now - Date.parse(latest.timestamp) < 3 * 86400e3) {
    // Called vandalism only when an anonymous or temporary account's edit was undone; between registered
    // editors a revert is usually a disagreement about content.
    const undone = revs.filter((r) => r !== latest && now - Date.parse(r.timestamp) < 3 * 86400e3 && (r.tags || []).includes(REVERTED_TAG));
    status = { level: 'warn', text: undone.some(isAnonRev) ? 'Vandalism was recently reverted' : 'An edit was recently reverted', short: '↺ Recently reverted' };
  }
  else if (editWar) status = { level: 'warn', text: 'Heavy revert activity this week', short: '⚔ Many reverts' };
  else if (watchList.length) status = { level: 'warn', text: 'Recent edits worth a look (not yet reviewed)', short: '✎ Check recent edit' };
  else if (tail.length) status = { level: 'ok', text: 'Recent edits look normal (not yet reviewed)' };
  else status = { level: 'ok', text: 'No unreviewed recent edits' };

  if (exp.edits < 20) notes.push(`${exp.edits ? `Only ${exp.edits} edit${exp.edits === 1 ? '' : 's'}` : 'No edits'} in the last year, so Reliability has little history to go on.`);
  if (!englishWiki) notes.push('Quality grades, cleanup banners and [citation needed] tags are only read on English Wikipedia, so Accuracy here leans on sourcing and the quality model.');
  if (disambig) notes.push('This is a disambiguation page, so scores are not very meaningful.');
  if (latestRR == null && articleQuality == null) notes.push('Wikimedia\'s machine learning service did not respond, so scores use page data only.');

  // Last good version: just before the oldest suspicious edit that is still live.
  let lastGood = null;
  if (!viewingOld && suspicious.length) {
    const oldestSus = suspicious[suspicious.length - 1];
    if (oldestSus.parentid) {
      const prev = revs.find((x) => x.revid === oldestSus.parentid);
      lastGood = {
        revid: oldestSus.parentid,
        timestamp: prev?.timestamp || null,
        skipped: revs.indexOf(oldestSus) + 1,
        viewUrl: `https://${host}/w/index.php?oldid=${oldestSus.parentid}`,
        compareUrl: `https://${host}/w/index.php?diff=cur&oldid=${oldestSus.parentid}`
      };
    }
  }
  const diffUrl = (r) => `https://${host}/w/index.php?diff=${r.revid}&oldid=${r.parentid}`;
  return {
    title: page.title,
    accuracy,
    reliability,
    reliabilityNote,
    reliabilityTag,
    status,
    notes,
    disambig,
    explain: EXPLAIN,
    accuracyBreakdown: [
      { label: 'Quality grade', value: cls ? cls.toUpperCase() + '-class' : 'Not graded', score: cls ? CLASS_SCORE[cls] : null },
      { label: 'ML quality model', value: articleQuality?.score != null ? `${Math.round(articleQuality.score * 100)}/100` : 'Unavailable', score: articleQuality?.score != null ? Math.round(articleQuality.score * 100) : null },
      { label: 'Sourcing', value: `${refs} refs (${refsPer1k.toFixed(1)} per 1k words)${citedShare != null ? `, ${Math.round(citedShare * 100)}% of body paragraphs cited` : ''}${cn ? `, ${cn} citation needed` : ''}`, score: Math.round(sourcing) },
      { label: 'Source quality (WP:RSP)', value: src && src.checked ? `${src.bad} of ${src.checked} refs found on the list rated unreliable${src.deprecated ? ` (${src.deprecated} deprecated/blacklisted)` : ''}, ${src.good} generally reliable` : englishWiki ? 'Not checked' : 'Not checked (English Wikipedia only)', score: sourceQuality == null ? null : Math.round(sourceQuality) },
      { label: 'Cleanliness', value: englishWiki ? `${dom.inlineFlags || 0} dubious/unclear tags, ${dom.banners || 0} cleanup banners${dom.disputed ? ', accuracy or neutrality disputed' : ''}` : 'Not checked (English Wikipedia only)', score: cleanliness == null ? null : Math.round(cleanliness) },
      ...(vandalPenalty ? [{ label: 'Live suspicious edits', value: `-${vandalPenalty} penalty`, score: null }] : [])
    ],
    reliabilityBreakdown: [
      { label: 'Risk in the next 30 days', value: `${riskPct < 1 ? riskPct.toFixed(1) : Math.round(riskPct)}% chance it shows vandalism for hours (a rough estimate)`, score: Math.round(100 - riskPct) },
      { label: 'How often it gets hit', value: `${exp.revertedPer30.toFixed(1)} reverted edits per month (registered editors count half)`, score: null },
      { label: 'Time showing reverted content', value: `${(exp.share * 100).toFixed(exp.share < 0.01 ? 2 : 1)}% of the last ${exp.days} days (typical fix: ${fmtDuration(exp.medianMinutes)})`, score: null },
      { label: 'Edits per month', value: `${Math.round(editsPer30)}`, score: null },
      { label: 'Protection', value: `${prot}${protEdit ? ` (keeps new and anonymous accounts out, so it ${effect('protected')})` : ''}`, score: null },
      { label: 'Watchers', value: `${page.watchers == null ? 'Fewer than 30' : page.watchers.toLocaleString()} (more watchers ${effect('watchers')}: it marks a prominent target)`, score: null },
      { label: 'Anonymous editors', value: `${Math.round(anonFrac * 100)}% of the last ${Math.min(50, allRevs.length)} edits (more anonymous editing ${effect('anon')})`, score: null },
      { label: 'New or anonymous editors', value: `${unestCount} of last ${windowRevs.length} edits (shown for context; not part of the score)`, score: null },
      { label: 'Newest edit revert risk', value: latestReviewed ? 'Made by an experienced editor' : latestRR == null ? 'Unavailable' : `${Math.round(latestRR * 100)}%`, score: latestReviewed || latestRR != null ? Math.round(rrScore) : null },
      { label: 'Activity this week', value: `${editsLastWeek} edit${editsLastWeek === 1 ? '' : 's'}, ${recentReverts} revert${recentReverts === 1 ? '' : 's'}${editWar ? ' (possible edit war)' : ''}`, score: null }
    ],
    lastGood,
    lastEdit: { timestamp: latest.timestamp, user: latest.user, comment: latest.comment, url: latest.parentid ? diffUrl(latest) : null },
    recentEdits: tail.map((r) => ({
      revid: r.revid,
      user: r.user,
      anon: r._anon,
      timestamp: r.timestamp,
      comment: r.comment,
      sizeDelta: (() => { const i = revs.indexOf(r); return i >= 0 && revs[i + 1] ? r.size - revs[i + 1].size : null; })(),
      revertRisk: r._rr,
      revertRiskAdj: r._rrAdj,
      editCount: r._user?.editcount ?? null,
      flags: r._scan?.flags || [],
      suspicious: suspicious.includes(r),
      watch: watchList.includes(r),
      url: r.parentid ? diffUrl(r) : null
    })),
    historyUrl: `https://${host}/w/index.php?title=${encodeURIComponent(page.title)}&action=history`
  };
}

// --- Highlight support -------------------------------------------------------
// Turns a MediaWiki diff into plain-text fragments that the edit added, each with a bit of
// surrounding context so the content script can find it in the rendered article.
const S_OPEN = '\u0001';
const S_CLOSE = '\u0002';
const keepMarks = (x) => x.replace(/[^\u0001\u0002]/g, '');

function decodeEntities(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&ndash;/g, '–').replace(/&mdash;/g, '—').replace(/&amp;/g, '&');
}

// Every pattern here takes time in proportion to the text: anyone can put any text in an edit, and a pattern that
// backtracks (a run of "[[" with no "]]", "<ref" with no ">") would freeze the background worker for minutes.
// Character classes stop at the next opening bracket, and headings are counted rather than matched.
// tests/scoring.test.mjs times them on hostile input.
export function wikiToPlain(s) {
  s = s.replace(/<!--[\s\S]*?(-->|$)/g, keepMarks);
  s = s.replace(/<ref[^<>]*\/>/gi, keepMarks).replace(/<ref[^<>]*>[\s\S]*?(<\/ref>|$)/gi, keepMarks);
  for (let i = 0; i < 6; i++) s = s.replace(/\{\{[^{}]*\}\}/g, keepMarks);
  s = s.replace(/\{\{[\s\S]*$/g, keepMarks).replace(/^[\s\S]*?\}\}/g, keepMarks);
  s = s.replace(/\[\[(?:File|Image|Category|Datei|Bild|Kategorie|Fichier|Archivo):[^[\]]*(?:\[\[[^[\]]*\]\][^[\]]*)*\]\]/gi, keepMarks);
  // Inner links first, so a link inside a caption ("[[a [[b]] c]]") still comes out as text.
  for (let i = 0; i < 2; i++) {
    s = s.replace(/\[\[([^[\]|]*)\|([^[\]]*)\]\]/g, (a, x, y) => keepMarks(x) + y);
    s = s.replace(/\[\[([^[\]]*)\]\]/g, '$1');
  }
  s = s.replace(/\[(?:https?:)?\/\/[^\s[\]]+\s([^[\]]*)\]/g, '$1').replace(/\[(?:https?:)?\/\/[^[\]]*\]/g, keepMarks);
  s = s.replace(/'{2,5}/g, '');
  s = s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^<>]+>/g, '');
  s = stripHeading(s);
  s = s.replace(/^[\u0001\u0002]*[*#:;]+/, (x) => keepMarks(x));
  s = s.replace(/^([\u0001\u0002]*)\s*[|!][\w\s-]*=\s*/, '$1'); // template/infobox parameter
  s = s.replace(/^([\u0001\u0002]*)\s*(\{\||\|\}|\|-|\||!)/, '$1');
  s = s.replace(/\|\||!!/g, ' ');
  s = s.replace(/__[A-Z]+__/g, '');
  return decodeEntities(s);
}

// "== Heading ==" -> "Heading": the same number of = on both ends, counted instead of matched with a backreference.
function stripHeading(s) {
  const t = s.trim();
  let a = 0, b = 0;
  while (t[a] === '=') a++;
  while (b < t.length - a && t[t.length - 1 - b] === '=') b++;
  if (a === t.length) return a > 1 ? '='.repeat(a % 2) : s; // only = signs: a heading marker with nothing in it
  const n = Math.min(a, b);
  return n && t.length > 2 * n ? t.slice(n, t.length - n).trim() : s;
}

// Plain text of one diff cell plus the [start, end) ranges that were marked (ins/del).
function cellRanges(inner, tag) {
  const has = new RegExp(`<${tag}\\b`).test(inner);
  inner = has
    ? inner.replace(new RegExp(`<${tag}[^<>]*>`, 'g'), S_OPEN).replace(new RegExp(`</${tag}>`, 'g'), S_CLOSE)
    : S_OPEN + inner + S_CLOSE;
  inner = decodeEntities(inner.replace(/<[^<>]+>/g, ''));
  const plain = wikiToPlain(inner);
  let text = '';
  let open = null;
  const ranges = [];
  for (const ch of plain) {
    if (ch === S_OPEN) { if (open == null) open = text.length; }
    else if (ch === S_CLOSE) { if (open != null) { ranges.push([open, text.length]); open = null; } }
    else text += ch;
  }
  if (open != null) ranges.push([open, text.length]);
  // Merge ranges separated by tiny gaps (diffs often split one phrase into several marks).
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] - last[1] <= 3) last[1] = r[1];
    else merged.push([...r]);
  }
  const out = [];
  for (let [x, y] of merged) {
    while (x < y && /\s/.test(text[x])) x++;
    while (y > x && /\s/.test(text[y - 1])) y--;
    out.push([x, y]);
  }
  return { text, ranges: out.filter(([x, y]) => y > x) };
}

export function extractSegments(html) {
  const segs = [];
  const rows = capDiff(html).split(/<tr\b/);
  const squash = (x) => x.replace(/\s+/g, ''); // spaces dropped: a cut often leaves one space more or less
  for (const row of rows) {
    const [addCell] = tdCells(row, 'diff-addedline');
    if (addCell == null) continue;
    const [delCell] = tdCells(row, 'diff-deletedline');
    const add = cellRanges(addCell, 'ins');
    const del = delCell != null && /<del\b/.test(delCell) ? cellRanges(delCell, 'del') : null;
    // A changed line with no <ins> only lost text: nothing in it is new.
    if (del && !/<ins\b/.test(addCell)) add.ranges = [];
    // Text the edit cut without putting anything in its place: the words on either side now meet in the new line.
    // Those become "removed" segments (an empty text with the cut words), and the rest pair up with the added text.
    const delTexts = [];
    if (del) {
      const newPlain = squash(add.text);
      let cut = 0; // characters of earlier deletions, so offsets count in the old line without them
      const kept = del.ranges.reduce((t, [x, y], i) => t + del.text.slice(i ? del.ranges[i - 1][1] : 0, x), '') + del.text.slice(del.ranges.length ? del.ranges[del.ranges.length - 1][1] : 0);
      for (const [x, y] of del.ranges) {
        const removed = del.text.slice(x, y);
        const at = x - cut;
        cut += y - x;
        const before = kept.slice(Math.max(0, at - 30), at);
        const after = kept.slice(at, at + 30);
        const joined = squash(before.slice(-20) + after.slice(0, 20));
        const pure = removed.replace(/[^\p{L}\p{N}]/gu, '').length >= 2 && joined.length >= 10 && newPlain.includes(joined);
        if (pure) segs.push({ text: '', removed: removed.length > 300 ? removed.slice(0, 300) + '…' : removed, old: null, before, after });
        else delTexts.push(removed);
      }
    }
    add.ranges.forEach(([a, b], i) => {
      const seg = add.text.slice(a, b);
      if (seg.replace(/[^\p{L}\p{N}]/gu, '').length < 2) return;
      let old = null;
      if (delTexts.length) {
        if (delTexts.length === add.ranges.length) old = delTexts[i];
        else if (add.ranges.length === 1) old = delTexts.join(' … ');
        else if (i < delTexts.length) old = delTexts[i];
        if (old != null && !old.trim()) old = null;
        if (old && old.length > 300) old = old.slice(0, 300) + '…';
      }
      segs.push({ text: seg, old, before: add.text.slice(Math.max(0, a - 30), a), after: add.text.slice(b, b + 30) });
    });
  }
  return segs.slice(0, 60);
}

export function segmentLooksBad(t) {
  BAD_RE.lastIndex = SLANG_RE.lastIndex = SELF_RE.lastIndex = 0;
  return BAD_RE.test(t) || SLANG_RE.test(t) || SELF_RE.test(t);
}
