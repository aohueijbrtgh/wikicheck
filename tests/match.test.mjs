// Unit tests for the text matcher (match.js). Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
await import('../util.js');
await import('../match.js');
const M = globalThis.WikiCheckMatch;

const SRC = 'Marie Curie won the Nobel Prize in Physics in 1903, shared with Pierre Curie and Henri Becquerel. ' +
  'She was the first woman to win a Nobel Prize. In 1911 she received a second Nobel Prize, this time in Chemistry, ' +
  'for her discovery of the elements polonium and radium. She remains the only person to win Nobel Prizes in two sciences. ' +
  'Curie was born in Warsaw in 1867 and moved to Paris in 1891 to continue her studies at the University of Paris.';

test('splitSentences keeps normal sentences apart', () => {
  const s = M.splitSentences('The first sentence ends here. The second one starts after it.').map((x) => x.text);
  assert.deepEqual(s, ['The first sentence ends here.', 'The second one starts after it.']);
});

test('splitSentences rejoins a sentence broken across lines', () => {
  const s = M.splitSentences('The cat sat on the mat and then it\nwent home to sleep. A new one.').map((x) => x.text);
  assert.equal(s[0], 'The cat sat on the mat and then it went home to sleep.');
});

test('a claim stated in the source is Supported', () => {
  const m = M.match('Curie won the Nobel Prize in Physics in 1903.', M.prepare(SRC));
  assert.equal(M.verdict(m, 'html').cls, 'good');
});

test('the Supported note lists figures, not words like "first"', () => {
  const m = M.match('Curie was the first woman to win the Nobel Prize in Physics, in 1903.', M.prepare(SRC));
  const v = M.verdict(m, 'html');
  assert.equal(v.cls, 'good');
  assert.match(v.note, /1903/);
  assert.doesNotMatch(v.note, /<b>first<\/b>/);
});

test('an unrelated claim is Not confirmed (grey), not called false', () => {
  const m = M.match('The Eiffel Tower was finished in 1889 for the World Fair held in Paris.', M.prepare(SRC.repeat(2)));
  const v = M.verdict(m, 'html');
  assert.equal(v.cls, 'bad');
  assert.equal(v.label, 'Not confirmed');
});

test('a figure the source never mentions is flagged', () => {
  const m = M.match('Curie won the Nobel Prize in Physics in 1907.', M.prepare(SRC));
  assert.ok((m.missingFigures || []).some((t) => t.raw === '1907'));
  assert.notEqual(M.verdict(m, 'html').cls, 'good');
});

test('a very short page gives "Little article text" instead of a verdict', () => {
  const m = M.match('The Eiffel Tower was finished in 1889 for the World Fair held in Paris.', M.prepare('Cookie settings. Accept all.'));
  assert.equal(M.verdict(m, 'html').label, 'Little article text');
});

test('the AI score combines word match and meaning', () => {
  const base = { score: 0.3, total: 10, missingFigures: [], numsInPassage: [], prose: 1000 };
  assert.ok(M.withAI(base, 0.9).score > M.TA.good);
  assert.ok(M.withAI(base, 0.1).score < M.TA.mid);
});

test('thresholds stay at the chosen balanced setting', () => {
  assert.deepEqual(M.TA, { good: 0.64, mid: 0.56 });
});

test('a figure the matched passage contradicts is flagged, even if the source mentions it elsewhere', () => {
  const filler = Array.from({ length: 8 }, (_, i) => `Visitors in season ${i + 1} admired the carved white plaster and the mirrored glass on every wall.`).join(' ');
  const src = 'The temple project began in 1997 under the artist Chalermchai Kositpipat. ' + filler +
    ' The artist expects the full temple complex to be completed in 2080, long after his death. ' + filler +
    ' A separate city plan for the province looks ahead to 2070.';
  const claim = 'The artist expects the full temple complex to be completed in 2070.';
  const m = M.match(claim, M.prepare(src));
  assert.ok(m.excerpt.includes('2080'));
  assert.equal((m.missingFigures || []).length, 0); // 2070 is in the source...
  assert.ok((m.figuresOffPassage || []).some((t) => t.raw === '2070')); // ...but not in the passage that matches
  const v = M.verdict(m, 'html');
  assert.notEqual(v.cls, 'good');
  assert.match(v.note, /2070/);
});

test('a figure in the matched passage still gives Supported', () => {
  const filler = Array.from({ length: 8 }, (_, i) => `Visitors in season ${i + 1} admired the carved white plaster and the mirrored glass on every wall.`).join(' ');
  const src = filler + ' The artist expects the full temple complex to be completed in 2070, long after his death. ' + filler;
  const m = M.match('The artist expects the full temple complex to be completed in 2070.', M.prepare(src));
  assert.equal((m.figuresOffPassage || []).length, 0);
  assert.equal(M.verdict(m, 'html').cls, 'good');
});

const NEWS = 'Former President Joe Biden returned Monday to Syracuse University for the unveiling of his official portrait at the College of Law. ' +
  'Biden graduated from the law school in 1968 and spoke to students and faculty at the ceremony. The portrait will hang in the main hall of the college. ' +
  'University leaders said the visit drew hundreds of guests to the campus for the afternoon event.';

test('a date the source never states gives "Matches, except the date", with what the source says instead', () => {
  const m = M.match('On April 13, Biden returned to Syracuse University for a ceremony unveiling his official portrait at the College of Law.', M.prepare(NEWS));
  const v = M.verdict(m, 'html');
  assert.equal(v.label, 'Matches, except the date');
  assert.match(v.note, /April 13/);
  assert.match(v.note, /Monday/);
});

test('a date the source states in another format counts as found', () => {
  const P = M.prepare(NEWS + ' Published 2026-04-13.');
  assert.deepEqual(M.datesNotIn('On April 13, Biden returned to Syracuse.', P).missing, []);
  assert.deepEqual(M.datesNotIn('On 13 April 2026, Biden returned to Syracuse.', P).missing, []);
  assert.equal(M.datesNotIn('On April 14, Biden returned to Syracuse.', P).missing.length, 1);
});

test('only real dates are read: not "may", not dates in brackets', () => {
  assert.deepEqual(M.claimDates('Votes may 5 times differ.'), []);
  assert.deepEqual(M.claimDates('Smith (born April 5, 1950) is a writer.'), []);
  assert.deepEqual(M.claimDates('In March 2026, Biden spoke at the memorial.').map((d) => d.raw), ['March 2026']);
});

test('a missing month-year date is reported once, as the date, not also as a missing year', () => {
  const m = { total: 6, score: 0.8, ai: true, prose: 500, missingFigures: [{ raw: '2026' }], figuresOffPassage: [],
    missingDates: [{ raw: 'March 2026', year: '2026', month: 3 }], relativeDay: 'Friday' };
  const v = M.verdict(m, 'html');
  assert.equal(v.label, 'Matches, except the date');
  assert.doesNotMatch(v.note, /never mentions/);
  assert.match(v.note, /March 2026/);
  assert.match(v.note, /Friday/);
});
