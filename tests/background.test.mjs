// Runs the background service worker with a fake Chrome and fake Wikipedia replies (no network),
// then checks that an article analysis comes back with a reliability score.
import { test } from 'node:test';
import assert from 'node:assert/strict';

let listener;
const store = {};
const area = { get: async (k) => (k == null ? store : typeof k === 'string' ? { [k]: store[k] } : {}), set: async (o) => Object.assign(store, o), remove: async () => {} };
globalThis.chrome = {
  runtime: { onMessage: { addListener: (f) => (listener = f) }, onInstalled: { addListener() {} }, getManifest: () => ({ version: 'test' }), getURL: (x) => x, reload() {} },
  storage: { session: area, local: area, sync: { get: (d, cb) => cb(d), set() {} } },
  offscreen: {}, tabs: {}, sidePanel: { setPanelBehavior() {} }, permissions: { contains: async () => true }
};
const now = Date.now();
const revs = Array.from({ length: 30 }, (_, i) => ({ revid: 1000 - i, parentid: 999 - i, user: i < 6 ? 'Alice' : 'User' + (i % 4), userid: 5, timestamp: new Date(now - i * 3600e3).toISOString(), comment: 'edit', size: 50000 + i, tags: [] }));
globalThis.fetch = async (url) => {
  const u = String(url);
  const json = (o) => ({ ok: true, status: 200, json: async () => o, headers: new Map() });
  if (u.includes(':predict')) return json(u.includes('articlequality') ? { output: { probabilities: { Stub: 0.1, B: 0.9 }, prediction: 'B' } } : { output: { probabilities: { true: 0.1, false: 0.9 } } });
  if (u.includes('list=users')) return json({ query: { users: [{ name: 'Alice', editcount: 5000, groups: ['user', 'autoconfirmed', 'extendedconfirmed'], registration: '2010-01-01T00:00:00Z' }] } });
  if (u.includes('action=compare')) return json({ compare: { body: '<tr><td class="diff-addedline"><div>Some <ins class="diffchange">added text here.</ins></div></td></tr>' } });
  if (u.includes('prop=info')) return json({ query: { pages: [{ ns: 0, title: 'Test', pageid: 1, length: 50000, watchers: 100, protection: [], revisions: revs, pageprops: {} }] } });
  return json({ query: { pages: [] } });
};

const bg = await import('../background.js');
const send = (msg) => new Promise((res) => { const r = listener(msg, { url: 'https://en.wikipedia.org/wiki/Test' }, res); if (!r) res(null); });

test('analysing an article returns a reliability score', async () => {
  const a = await send({ type: 'analyze', payload: { host: 'en.wikipedia.org', title: 'Test', revid: 1000, recentDays: 7, dom: {} } });
  assert.ok(a && a.ok, 'analysis succeeded: ' + (a && a.error));
  const r = a.result.reliability;
  assert.ok(typeof r === 'number' && r >= 0 && r <= 100, 'score between 0 and 100, got ' + r);
  assert.ok(Array.isArray(a.result.reliabilityBreakdown) && a.result.reliabilityBreakdown.length > 0);
});

test('the talk-page request answers without crashing', async () => {
  const t = await send({ type: 'talk', payload: { host: 'en.wikipedia.org', title: 'Test' } });
  assert.ok(t !== undefined);
});

test('private network guard blocks private addresses and nothing public', () => {
  const rx = bg.PRIVATE_RULES.map((r) => new RegExp(r.condition.regexFilter, 'i'));
  const blocked = (u) => rx.some((r) => r.test(u));
  for (const u of ['http://localhost/', 'http://localhost:8080/x', 'http://192.168.1.1/admin', 'https://10.0.0.5', 'http://127.0.0.1:631/', 'http://172.16.0.1/', 'http://169.254.169.254/latest', 'http://100.64.1.1/', 'http://printer.local/', 'http://wiki.corp/x', 'http://[::1]/', 'http://[fe80::1]/', 'http://[fd00::2]:80/', 'http://0.0.0.0/',
    'http://printer/', 'http://router:8080/setup', 'http://localhost./', 'http://intranet./x', 'http://192.168.1.1.nip.io/', 'https://10-0-0-1.sslip.io/', 'http://app.localtest.me/', 'http://lvh.me:3000/', 'http://nas.home.arpa/',
    'http://[::7f00:1]/', 'http://[::ffff:c0a8:101]/', 'http://[64:ff9b::a00:1]/', 'http://[febf::1]/', 'http://198.18.0.1/', 'http://239.255.255.250:1900/'])
    assert.ok(blocked(u), u);
  for (const u of ['https://www.nytimes.com/2020/a.html', 'https://10.1038.example.org/', 'https://en.wikipedia.org/w/api.php', 'https://172.32.0.1/', 'https://192.169.1.1/', 'https://localhost.example.com/', 'https://web.archive.org/web/2020/http://192.168.1.1/', 'https://nip.io.example.com/', 'https://notnip.io/', 'https://example.com./a', 'https://198.20.0.1/', 'https://[2606:4700::1111]/', 'https://223.5.5.5/'])
    assert.ok(!blocked(u), u);
});

test('asking again with new page signals reuses the downloaded data', async () => {
  let calls = 0;
  const real = globalThis.fetch;
  globalThis.fetch = async (...a) => { calls++; return real(...a); };
  const payload = { host: 'en.wikipedia.org', title: 'Reuse', revid: 1000, recentDays: 7, dom: {} };
  const first = send({ type: 'analyze', payload });
  const second = send({ type: 'analyze', payload: { ...payload, dom: { sources: { checked: 5, good: 5, bad: 0 } } } });
  const [a, b] = await Promise.all([first, second]);
  assert.ok(a.ok && b.ok);
  const once = calls;
  await send({ type: 'analyze', payload: { ...payload, dom: { refs: 3 } } });
  assert.equal(calls, once, 'no new downloads within a minute');
  globalThis.fetch = real;
});

test('a failed reliable-sources download is not retried on every article', async () => {
  let calls = 0;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, ...a) => { if (String(url).includes('Perennial')) calls++; return real(url, ...a); };
  const r1 = await send({ type: 'rsp' });
  const r2 = await send({ type: 'rsp' });
  assert.ok(!r1.ok && !r2.ok);
  assert.equal(calls, 1);
  globalThis.fetch = real;
});

test('scores come back with highlights now or on a second ask', async () => {
  const payload = { host: 'en.wikipedia.org', title: 'Hl', revid: 1000, recentDays: 7, dom: {} };
  const a = await send({ type: 'analyze', payload });
  assert.ok(a.ok, a.error);
  let hl = a.result.highlightEdits;
  if (a.result.hlPending) {
    const h = await send({ type: 'highlights', payload: { ...payload, hlKey: a.result.hlKey } });
    assert.ok(h.ok, h.error);
    hl = h.highlightEdits;
  }
  assert.ok(hl.length > 0, 'recent edits are highlighted');
  assert.ok(hl[0].segments.some((s) => s.text.includes('added text here')));
});

test('a pending-changes page is scored as the accepted version readers see', async () => {
  const payload = { host: 'en.wikipedia.org', title: 'Pending', revid: 1000, stable: 995, recentDays: 7, dom: {} };
  const a = await send({ type: 'analyze', payload });
  assert.ok(a.ok, a.error);
  assert.equal(a.result.pending.count, 5);
  assert.ok(a.result.pending.url.includes('oldid=995'));
  assert.equal(a.result.lastEdit.timestamp, revs[5].timestamp, 'the newest edit shown is the accepted one');
  assert.equal(a.result.recentEdits.length, 0, 'an accepted version has no unreviewed edits');
  assert.match(a.result.notes[0], /5 newer edits are waiting for review/);
  assert.equal(a.result.status.text, 'Showing the accepted version: 5 newer edits wait for review');
});
