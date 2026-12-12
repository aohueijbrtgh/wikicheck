// The demo article (demo.html) promises certain verdicts in its tour. These tests run its made-up sources through
// the real checker so a change to the matcher can't quietly break the tour. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
await import('../util.js');
await import('../match.js');
await import('../claimcheck.js');
await import('../demo-data.js');
const M = globalThis.WikiCheckMatch;
const C = globalThis.WikiCheckClaim;
const D = globalThis.WikiCheckDemo;
const html = readFileSync(new URL('../demo.html', import.meta.url), 'utf8');

async function verdict(sentence, src) {
  assert.ok(html.includes(sentence), `demo.html no longer has: ${sentence}`);
  const read = D.read(src);
  assert.ok(read.ok, 'the demo source can be read');
  const j = await C.judge(sentence, [{ id: '1', label: '1', read, prep: M.prepare(read.text) }], async () => ({ ok: false }));
  return j.v;
}

test('demo [1] is Supported', async () => {
  assert.equal((await verdict('It opened in 1931 and carries about 18,000 vehicles a day.', { direct: ['https://haldengazette.example/news/bridge-turns-92'] })).cls, 'good');
});

test('demo [4] is "Matches, except the date", naming Tuesday', async () => {
  const v = await verdict('On May 14, it reopened to traffic after a year of cable repairs.', { direct: ['https://haldengazette.example/news/bridge-reopens'] });
  assert.equal(v.label, 'Matches, except the date');
  assert.match(v.note, /Tuesday/);
});

test('demo [7] is Not confirmed', async () => {
  assert.equal((await verdict('Its cables were spun in place from about 9,000 steel wires each.', { direct: ['https://bridgehistory.example/paint-and-corrosion'] })).cls, 'bad');
});

test('the demo result has what the panel reads', () => {
  const r = D.result({ accuracy: '', reliability: '', status: '' });
  for (const k of ['accuracy', 'reliability', 'status', 'notes', 'accuracyBreakdown', 'reliabilityBreakdown', 'recentEdits', 'highlightEdits', 'lastEdit', 'historyUrl']) assert.ok(k in r, k);
  for (const e of r.highlightEdits) for (const s of e.segments) assert.ok(html.includes(s.text), `highlight text missing from demo.html: ${s.text}`);
  assert.equal(D.talk().factThreads, 1);
  assert.equal(D.history().months.length, 12);
});
