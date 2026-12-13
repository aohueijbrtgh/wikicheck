// Tests for spotting dead links that redirect to a homepage (redirect.js). Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { landedOnHomepage as home } from '../redirect.js';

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
