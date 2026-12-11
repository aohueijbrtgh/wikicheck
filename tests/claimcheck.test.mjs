// Unit tests for the sentence-level judge (claimcheck.js). Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
await import('../util.js');
await import('../match.js');
await import('../claimcheck.js');
const M = globalThis.WikiCheckMatch;
const C = globalThis.WikiCheckClaim;

const src = (id, text, kind = 'html') => ({ id, label: String(id), read: { ok: true, kind, text }, prep: M.prepare(text) });
const FILLER = (' The museum is open every day except Mondays and public holidays in the summer season.' +
  ' Visitors can buy tickets at the entrance or online, and children under twelve go in for free.' +
  ' A guided tour of the old laboratory runs twice a day and lasts about forty minutes in total.' +
  ' The building was restored in the nineteen nineties with help from several foundations and private donors.').repeat(3); // about 200 words, enough to count as a real article page

test('splitClaim splits a sentence into its separate statements', () => {
  const p = C.splitClaim('Curie won the Nobel Prize in 1903, and she won another in 1911 for discovering polonium and radium.');
  assert.equal(p.length, 2);
  assert.match(p[1], /^and she won another/);
});

test('splitClaim keeps a short sentence whole', () => {
  assert.deepEqual(C.splitClaim('Curie was born in Warsaw.'), ['Curie was born in Warsaw.']);
});

test('unjudgeable spots a source not in English', () => {
  const pl = 'Maria Skłodowska urodziła się w Warszawie jako córka nauczycieli i studiowała fizykę oraz chemię w Paryżu. '.repeat(10);
  assert.equal(C.unjudgeable({ text: pl }), 'source not in English');
});

test('unjudgeable spots a book preview page', () => {
  assert.equal(C.unjudgeable({ text: 'Madame Curie: A Biography. Snippet view. Common terms and phrases: radium, polonium, Paris.' }), 'book preview only');
});

test('unjudgeable accepts a normal English page', () => {
  assert.equal(C.unjudgeable({ text: 'Marie Curie won the Nobel Prize in Physics in 1903, and she was the first woman to do so. '.repeat(10) }), null);
});

test('two sources that each back half of a sentence are judged together', async () => {
  const claim = 'Curie won the Nobel Prize in Physics in 1903 together with Becquerel, and she later received the Nobel Prize in Chemistry in 1911 for discovering polonium and radium.';
  const a = src(1, 'Curie won the Nobel Prize in Physics in 1903 together with Becquerel and her husband.' + FILLER);
  const b = src(2, 'In 1911 she received the Nobel Prize in Chemistry for discovering polonium and radium.' + FILLER);
  const r = await C.judge(claim, [a, b], null);
  assert.ok(r.parts.length >= 2, 'sentence was split into parts');
  const used = new Set(r.parts.map((p) => p.src.id));
  assert.deepEqual([...used].sort(), [1, 2], 'each part found in a different source');
  assert.notEqual(r.v.cls, 'bad');
});

test('with the AI, a paraphrase found by meaning counts as Supported', async () => {
  const claim = 'The physicist was the first woman ever awarded the prize.';
  const s = src(1, 'No woman had won the award before Curie did, making her a pioneer.' + FILLER);
  const ai = async (_t, passages) => ({ ok: true, cos: passages.map((p, i) => (i === 0 ? 0.92 : 0.1)) });
  const r = await C.judge(claim, [s], ai);
  assert.equal(r.v.cls, 'good');
});

test('with the AI, an unrelated sentence stays Not confirmed', async () => {
  const claim = 'Curie was the first woman ever awarded the Nobel Prize in Physics, in Stockholm.';
  const s = src(1, 'The bridge was rebuilt in steel after the flood destroyed the wooden one.' + FILLER);
  const ai = async (_t, passages) => ({ ok: true, cos: passages.map(() => 0.05) });
  const r = await C.judge(claim, [s], ai);
  assert.equal(r.v.label, 'Not confirmed', r.v.label);
});
