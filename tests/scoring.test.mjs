// Unit tests for the scoring maths (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeScores, exposureStats, isTempName, extractSegments } from '../scoring.js';

const now = Date.parse('2026-12-01T00:00:00Z');
const hoursAgo = (h) => new Date(now - h * 3600e3).toISOString();
const revsEvery = (n, stepH, tagsAt = {}) => Array.from({ length: n }, (_, i) => ({ revid: 1000 - i, parentid: 999 - i, user: 'U', timestamp: hoursAgo(i * stepH + 40 * 24), tags: tagsAt[i] || [], _trusted: true }));
const score = ({ cls, ml, dom, revs = revsEvery(30, 24), page = {} }) => computeScores({
  page: { title: 'T', protection: [], pageassessments: cls ? { P: { class: cls } } : {}, ...page },
  revs: revs.slice(0, 50), allRevs: revs, tail: [], articleQuality: ml == null ? null : { score: ml }, dom, viewingOld: false, host: 'en.wikipedia.org', now
});

test('temporary account names', () => {
  assert.equal(isTempName('~2025-12345-67'), true);
  assert.equal(isTempName('Alice'), false);
  assert.equal(isTempName(undefined), false);
});

test('exposureStats: a reverted edit is open until the next revert', () => {
  // Newest first: revert at 10h ago, reverted edit at 12h ago -> 2 hours exposed.
  const revs = [
    { timestamp: hoursAgo(10), tags: ['mw-undo'] },
    { timestamp: hoursAgo(12), tags: ['mw-reverted'], anon: true },
    { timestamp: hoursAgo(100), tags: [] }
  ];
  const e = exposureStats(revs, now);
  assert.equal(e.reverted, 1);
  assert.equal(e.medianMinutes, 120);
  assert.ok(e.share > 0 && e.share < 0.001);
});

test('accuracy: a well-sourced stub is not marked down for being short', () => {
  const good = score({ cls: 'Stub', ml: 0.15, dom: { words: 180, refs: 3, paras: { body: 3, cited: 3 } } });
  const bad = score({ cls: 'Stub', ml: 0.1, dom: { words: 180, refs: 0, paras: { body: 3, cited: 0 } } });
  assert.ok(good.accuracy >= 80, `got ${good.accuracy}`);
  assert.ok(bad.accuracy < 50, `got ${bad.accuracy}`);
});

test('accuracy: tiny articles get credit for refs', () => {
  const two = score({ cls: 'Stub', dom: { words: 30, refs: 2 } });
  const none = score({ cls: 'Stub', dom: { words: 30, refs: 0 } });
  assert.ok(two.accuracy > none.accuracy);
});

test('accuracy: one bad source among a few costs a moderate amount, more bad sources cost more', () => {
  const base = { cls: 'B', ml: 0.7, dom: { words: 3000, refs: 25, paras: { body: 15, cited: 13 } } };
  const sq = (src) => score({ ...base, dom: { ...base.dom, sources: src } }).accuracyBreakdown.find((b) => b.label.startsWith('Source quality')).score;
  const clean = sq({ checked: 4, bad: 0, good: 2 });
  const one = sq({ checked: 4, bad: 1, good: 2 });
  const half = sq({ checked: 10, bad: 5, good: 2 });
  assert.ok(clean - one > 10 && clean - one < 35, `one bad ref cost ${clean - one}`);
  assert.ok(half < one && half > 20);
});

test('accuracy: an old Featured grade the ML model disagrees with counts less', () => {
  const dom = { words: 5000, refs: 60, paras: { body: 30, cited: 25 } };
  assert.ok(score({ cls: 'FA', ml: 0.4, dom }).accuracy < score({ cls: 'FA', ml: 0.95, dom }).accuracy);
});

test('reliability: protected, heavily watched pages get an explanation', () => {
  // A busy page that is often vandalized.
  const revs = revsEvery(200, 3, Object.fromEntries(Array.from({ length: 200 }, (_, i) => [i, i % 10 === 1 ? ['mw-reverted'] : i % 10 === 0 ? ['mw-undo'] : []])));
  revs.forEach((r, i) => { if (i % 10 === 1) r.anon = true; });
  const r = score({ dom: {}, revs, page: { protection: [{ type: 'edit', level: 'autoconfirmed' }], watchers: 20000 } });
  assert.match(r.reliabilityNote, /edit protection lowers the risk/);
  assert.equal(r.reliabilityTag, '🛡 Protected, watched target');
  assert.equal(score({ dom: {}, revs, page: { watchers: 50 } }).reliabilityNote, null);
});

test('scores stay within 0 to 100', () => {
  const revs = revsEvery(200, 1, Object.fromEntries(Array.from({ length: 200 }, (_, i) => [i, i % 2 ? ['mw-reverted'] : ['mw-undo']])));
  for (const dom of [{}, { words: 50000, refs: 2000, banners: 9, inlineFlags: 40, disputed: true, citationNeeded: 99 }]) {
    const r = score({ dom, revs });
    assert.ok(r.accuracy >= 0 && r.accuracy <= 100 && r.reliability >= 0 && r.reliability <= 100);
  }
});

// One changed row of a MediaWiki diff table: the old line with <del> parts, the new line with <ins> parts.
const diffRow = (oldHtml, newHtml) => `<tr><td class="diff-marker"></td><td class="diff-deletedline diff-side-deleted"><div>${oldHtml}</div></td><td class="diff-marker"></td><td class="diff-addedline diff-side-added"><div>${newHtml}</div></td></tr>`;

test('extractSegments: a cut with nothing in its place becomes a removed marker', () => {
  const segs = extractSegments(diffRow(
    'Critics have called it one of the worst personality tests<del class="diffchange"> in existence</del>, citing poor reliability.',
    'Critics have called it one of the worst personality tests, citing poor reliability.'
  ));
  assert.equal(segs.length, 1);
  assert.equal(segs[0].text, '');
  assert.equal(segs[0].removed.trim(), 'in existence');
  assert.match(segs[0].before, /worst personality tests\s*$/);
  assert.match(segs[0].after, /^, citing/);
});

test('extractSegments: replaced words pair with what they replaced, not a removed marker', () => {
  const segs = extractSegments(diffRow(
    'The bridge was designed by <del class="diffchange">John Adam</del> in the year 1901 for the city.',
    'The bridge was designed by <ins class="diffchange">John Adams</ins> in the year 1901 for the city.'
  ));
  assert.equal(segs.length, 1);
  assert.equal(segs[0].text, 'John Adams');
  assert.equal(segs[0].old, 'John Adam');
  assert.equal(segs[0].removed, undefined);
});

test('extractSegments: a cut of only punctuation is not marked', () => {
  const segs = extractSegments(diffRow(
    'The bridge was opened in 1901<del class="diffchange">,</del> and it carries a road and a railway.',
    'The bridge was opened in 1901 and it carries a road and a railway.'
  ));
  assert.equal(segs.length, 0);
});

test('scanAddedText: ordinary edits are not flagged as graffiti', async () => {
  const { scanAddedText } = await import('../scoring.js');
  const row = (t) => `<tr><td class="diff-addedline diff-side-added"><div>${t}</div></td></tr>`;
  for (const t of ['| population = 10000000', 'In 2020 its GDP was $1000000000.', 'See https://example.com/abc?id=xkcdbfhrtq',
    '&lt;ref&gt;{{cite web|url=https://x.org/bcdfghjk|title=A}}&lt;/ref&gt;', 'Agencies: NASA ESA JAXA CNSA ISRO ROSCOSMOS CSA UKSA DLR CNES ASI KARI',
    'Lol is a 2012 film.', 'The poop deck of the ship.', 'Intel XD bit'])
    assert.deepEqual(scanAddedText(row(t)).flags, [], t);
});

test('scanAddedText: graffiti is still flagged', async () => {
  const { scanAddedText } = await import('../scoring.js');
  const row = (t) => `<tr><td class="diff-addedline diff-side-added"><div>${t}</div></td></tr>`;
  for (const t of ['john is gay lol', 'THIS ARTICLE IS STUPID AND YOU ARE ALL IDIOTS', 'aaaaaaaaaaa', 'asdfghjkl qwrtzxcvbnm', 'he sucks!!!', 'my name is jake and i was here'])
    assert.ok(scanAddedText(row(t)).flags.length, t);
});

test('reading a diff takes time in proportion to its size, whatever the edit says', async () => {
  const { scanAddedText, wikiToPlain } = await import('../scoring.js');
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const row = (t) => `<tr><td class="diff-addedline diff-side-added"><div><ins class="diffchange">${esc(t)}</ins></div></td></tr>`;
  // Each of these took seconds to minutes with the old patterns, which backtracked.
  const hostile = {
    equals: '='.repeat(40000) + 'a',
    links: '[[File:' + '[['.repeat(20000),
    pipes: '[[' + 'a|'.repeat(20000),
    refs: '<ref'.repeat(10000),
    tags: '<a'.repeat(20000),
    external: '[//' + 'x '.repeat(20000),
    consonants: 'b'.repeat(40000) + 'a',
    cells: '<td class="' + 'diff-addedline '.repeat(5000)
  };
  for (const [name, t] of Object.entries(hostile)) {
    const html = name === 'cells' ? t : row(t);
    const t0 = performance.now();
    extractSegments(html);
    scanAddedText(html);
    wikiToPlain(t);
    assert.ok(performance.now() - t0 < 500, `${name} took ${Math.round(performance.now() - t0)} ms`);
  }
  // A diff bigger than the cap is read in part, not refused.
  assert.ok(scanAddedText(row('word '.repeat(300000))).addedChars > 100000);
});

test('one grade rule: the grade most WikiProjects give, the higher one on a tie', () => {
  const { gradeOf } = globalThis.WikiCheckUtil;
  assert.equal(gradeOf({ a: { class: 'B' }, b: { class: 'B' }, c: { class: 'GA' } }), 'b');
  assert.equal(gradeOf({ a: { class: 'C' }, b: { class: 'B' } }), 'b');
  assert.equal(gradeOf({ a: { class: '' }, b: { class: 'Unknown' } }), null);
  assert.equal(gradeOf(undefined), null);
});

test('a recent revert is called vandalism only when it undid an anonymous edit', () => {
  const revs = (anon) => [
    { revid: 3, parentid: 2, user: 'Reviewer', timestamp: hoursAgo(2), tags: ['mw-undo'], _trusted: true },
    { revid: 2, parentid: 1, user: anon ? '~2026-1-1' : 'Bob', anon, timestamp: hoursAgo(3), tags: ['mw-reverted'] },
    ...revsEvery(20, 24)
  ];
  const s = (anon) => score({ dom: {}, revs: revs(anon) }).status;
  assert.equal(s(true).text, 'Vandalism was recently reverted');
  assert.equal(s(false).text, 'An edit was recently reverted');
  assert.equal(s(false).short, '↺ Recently reverted');
});
