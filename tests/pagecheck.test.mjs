// Tests for spotting dead links that redirect to a homepage, and cookie walls (pagecheck.js). Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { landedOnHomepage as home, looksLikeCookieWall as wall } from '../pagecheck.js';

test('a story that lands on the front page is caught', () => {
  assert.equal(home('https://www.example-news.com/politics/2019/05/14/bridge-reopens', 'https://www.example-news.com/'), true);
  assert.equal(home('http://example-news.com/story.php?id=123', 'https://www.example-news.com/index.html'), true);
  assert.equal(home('https://example-news.com/2019/story', 'https://example-news.com/en/'), true);
});

test('a story that lands on its section page is caught', () => {
  assert.equal(home('https://site.org/news/2019/05/story-title', 'https://site.org/news/'), true);
});

test('normal redirects are left alone', () => {
  assert.equal(home('http://site.org/article/123', 'https://www.site.org/article/123'), false); // https and www
  assert.equal(home('https://site.org/article/123', 'https://site.org/article/123/the-title'), false); // slug added
  assert.equal(home('https://site.org/story', 'https://site.org/en/story'), false); // language prefix added
  assert.equal(home('https://site.org/a/b/c', 'https://site.org/x/y'), false); // moved elsewhere
  assert.equal(home('https://site.org/', 'https://site.org/'), false); // the citation is the front page itself
  assert.equal(home('https://bit.ly/abc', 'https://other.org/'), true); // a shortener to a front page
});

test('archive copies compare the archived addresses', () => {
  assert.equal(home('https://web.archive.org/web/2019id_/https://site.org/news/story', 'https://web.archive.org/web/20190601id_/https://site.org/'), true);
  assert.equal(home('https://web.archive.org/web/2019id_/https://site.org/news/story', 'https://web.archive.org/web/20190601id_/https://site.org/news/story'), false);
});

const CONSENT_PAGE = 'Before you continue. We and our partners use cookies and data to deliver and maintain services, measure audience engagement and site statistics. If you click Accept all, we and our 240 partners will also use cookies and data to develop and improve new services and deliver and measure the effectiveness of personalised ads. You can also click Reject all. Select Manage your preferences to see more options, including legitimate interests, vendors and how personal data is used. Visit our privacy policy to learn more. Accept all Reject all Manage your preferences';
const ARTICLE = ('The bridge reopened to traffic on Tuesday after a year of repairs to two of its main cables, the town council said. ' +
  'Inspectors found cracks in the cables in 2018, and the bridge was closed while engineers replaced them strand by strand. ').repeat(12);

test('a consent page is a cookie wall', () => {
  assert.equal(wall(CONSENT_PAGE, 60), true);
});

test('an article that mentions cookies in a footer is not', () => {
  assert.equal(wall(ARTICLE + ' This site uses cookies. Read our privacy policy. Manage your preferences.', 400), false);
});
