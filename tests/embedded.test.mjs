// Tests for the embedded-data filter (embedded.js), with strings like those in a news site's Next.js data.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepEmbedded, looksLikeProse } from '../embedded.js';

const TITLE = 'Cruz campaign paid $750,000 to ‘psychographic profiling’ company';
const DESC = 'Cambridge Analytica, which helps candidates target voters, also received $220,000 from Ben Carson.';
const P1 = 'Ted Cruz’s presidential campaign made payments totaling $750,372 to Cambridge Analytica, a data analytics company that specializes in voter personality profiling, according to the Federal Election Commission.';
const P2 = 'Another GOP presidential campaign, Carson for America, paid the company $220,000 for “data management service” and “web service.”';
const STRINGS = [
  P1,
  'The firm says its models sort voters by temperament, though outside researchers have questioned how well that works in practice.',
  P2,
  'Frances Stead Sellers is an associate editor of The Washington Post and frequent moderator for Washington Post Live events.',
  'If true, will use a spoofed user agent to scrape and summarize content from paywalled sources',
  '  \n\twindow.wapo = {"render":{"id":"8d8ac200","engine":"spectrum","env":"prod"},"canonicalUrl":"/politics/cruz-campaign-paid-750000-to-psychographic-profiling-company/"};',
  'postpolitics,post politics,politics,washington post politics,politics news,political news,washington post political news',
  'Newly declassified files chronicle the military\'s investigation of a wave of UFO sightings in the mid-Atlantic region.',
  P1
];

test('code, settings and keyword lists are not prose', () => {
  assert.equal(looksLikeProse(STRINGS[5]), false);
  assert.equal(looksLikeProse(STRINGS[4]), false);
  assert.equal(looksLikeProse(STRINGS[6]), false);
  assert.equal(looksLikeProse('function a(){ return b; } var x = 1; console.log("done with the loading of the page now.");'), false);
  assert.equal(looksLikeProse(P1), true);
});

test('keeps the article\'s paragraphs and drops code, bios and other articles\' teasers', () => {
  const kept = keepEmbedded(STRINGS, TITLE + ' - The Washington Post', DESC);
  assert.deepEqual(kept, [P1, STRINGS[1], P2]);
  assert.ok(!kept.join(' ').includes('window.wapo'));
  assert.ok(!kept.join(' ').includes('UFO'));
});

test('nothing shares the title: nothing is kept', () => {
  assert.deepEqual(keepEmbedded([STRINGS[3], STRINGS[7]], TITLE, DESC), []);
});

test('without a usable title, prose strings are kept but code still is not', () => {
  assert.deepEqual(keepEmbedded([P1, STRINGS[5], P1], ''), [P1]);
});

test('a page can\'t stall the reader with a long run of half-open tags', () => {
  const t0 = performance.now();
  for (const s of ['<a'.repeat(30000), '<ref'.repeat(20000) + '.', 'let ' + 'a'.repeat(60000)]) looksLikeProse(s);
  assert.ok(performance.now() - t0 < 500);
});
