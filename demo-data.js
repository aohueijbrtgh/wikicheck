// WikiCheck demo article data: made-up scores, edits, talk page and source texts for demo.html, so the tour can show
// every feature at once without touching the network. Halden Bridge, its town and every source are invented.
// The source texts are judged by the real checker; tests/demo.test.mjs makes sure they still give the verdicts the tour
// talks about (the sentences there must match demo.html word for word).
globalThis.WikiCheckDemo = (() => {
  const HOST = 'en.wikipedia.org';
  const TITLE = 'Halden Bridge';
  const NOTE = 'Demo article: everything on this page, including the scores and sources, is made up to show what WikiCheck does.';

  const FILL = ' The bridge is one of the best known landmarks in the town, and its towers can be seen from most of the old harbour.' +
    ' Local groups hold a small festival on the bridge every summer, when it is closed to cars for one afternoon.' +
    ' Ferries still cross the river a little further downstream, as they did before the bridge was built.' +
    ' Walkers can cross on the wide footpath on the south side, which has benches and old lamps along its length.' +
    ' At night the cables are lit in white, and the lights are switched off for an hour each spring for Earth Hour.' +
    ' The town museum keeps a large model of the bridge and a collection of photographs taken while it was being built.' +
    ' Boats taller than the deck must wait for high water to pass, which happens only a few times a year at most.';

  // Keyed by the citation's link (or its DOI). Citations with no entry here can't be read (the two books).
  const SOURCES = {
    'https://haldengazette.example/news/bridge-turns-92': {
      title: 'Halden Bridge turns 92',
      text: 'Halden Bridge turns 92. The steel suspension bridge over the River Ast opened in 1931 and now carries about 18,000 vehicles a day, according to figures from the town council.' +
        ' Traffic has more than doubled since the 1980s, when the council last counted cars on the crossing.' + FILL
    },
    'https://halden.gov.example/transport/cycle-lane': {
      title: 'New cycle lane on Halden Bridge',
      text: 'New cycle lane on Halden Bridge. In 2024 the council added a cycle lane on the north side of the bridge, separated from traffic by a low kerb.' +
        ' The lane links the riverside path with the town centre and is open all year.' + FILL
    },
    'https://haldengazette.example/news/bridge-reopens': {
      title: 'Halden Bridge reopens after cable repairs',
      text: 'Halden Bridge reopens after cable repairs. Halden Bridge reopened to traffic on Tuesday after a year of repairs to two of its main cables.' +
        ' The bridge was closed in 2018 after inspectors found cracks in two of its main cables, and drivers had to use the ferry or a long detour.' + FILL
    },
    '10.5555/demo.1958.0412': {
      kind: 'abstract',
      title: 'The main span of Halden Bridge',
      text: 'The main span of Halden Bridge. The main span of the Halden Bridge is 412 metres long, the longest suspension span in the country at the time of writing.' +
        ' This paper describes the design of the deck and the stiffening trusses, and the loads they were built to carry.' + FILL
    },
    'https://bridgehistory.example/paint-and-corrosion': {
      title: 'Paint and corrosion on early suspension bridges',
      text: 'Paint and corrosion on early suspension bridges. We compare the paint systems used on five suspension bridges built between 1925 and 1935, including the Halden Bridge.' +
        ' Lead based paint protected the towers well, but the deck steel rusted where water collected.' + FILL
    },
    'https://dailyrumour.example/travel/most-photographed-bridges': {
      title: 'The most photographed bridges',
      text: 'The most photographed bridges. A 2021 online poll named Halden Bridge the most photographed bridge in the region, ahead of two railway viaducts.' +
        ' Readers sent in more than four hundred pictures of the bridge at sunset.' + FILL
    }
  };

  function read(src) {
    const key = (src.direct || [])[0] || src.doi;
    const s = SOURCES[key];
    if (!s) return { ok: false, error: 'not in the demo', tried: [key].filter(Boolean) };
    const kind = s.kind || 'html';
    const words = (s.text.match(/\S+/g) || []).length;
    return { ok: true, url: s.kind === 'abstract' ? `https://doi.org/${key}` : key, kind, text: s.text, title: s.title, words, prose: words, note: kind === 'abstract' ? 'abstract only (demo)' : undefined };
  }

  // The made-up WP:RSP list: one deprecated site and one reliable one.
  const RSP = {
    domains: {
      'dailyrumour.example': { s: 'd', n: 'Daily Rumour (made up for the demo)', id: 'demo' },
      'haldengazette.example': { s: 'gr', n: 'Halden Gazette (made up for the demo)', id: 'demo' }
    },
    paths: []
  };

  const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();

  // The same shape the background worker returns for a real article. explain comes from scoring.js.
  function result(explain) {
    const sus = { revid: 3, user: '203.0.113.7', timestamp: ago(2), revertRisk: 0.91, url: '#' };
    const recent = { revid: 2, user: 'BridgeFan42', timestamp: ago(70), revertRisk: 0.06, url: '#' };
    return {
      title: TITLE,
      accuracy: 66,
      reliability: 58,
      reliabilityNote: null,
      reliabilityTag: null,
      status: { level: 'bad', text: 'Suspicious recent edit still live', short: '⚠ Suspicious edit' },
      notes: [NOTE],
      disambig: false,
      explain,
      accuracyBreakdown: [
        { label: 'Quality grade', value: 'C-class', score: 55 },
        { label: 'ML quality model', value: '61/100', score: 61 },
        { label: 'Sourcing', value: '8 refs (24.2 per 1k words), 86% of body paragraphs cited, 1 citation needed', score: 78 },
        { label: 'Source quality (WP:RSP)', value: '1 of 4 refs found on the list rated unreliable (1 deprecated/blacklisted), 3 generally reliable', score: 63 },
        { label: 'Cleanliness', value: '1 dubious/unclear tags, 0 cleanup banners', score: 95 },
        { label: 'Live suspicious edits', value: '-8 penalty', score: null }
      ],
      reliabilityBreakdown: [
        { label: 'Risk in the next 30 days', value: '11% chance it shows vandalism for hours (a rough estimate)', score: 89 },
        { label: 'How often it gets hit', value: '1.5 reverted edits per month (registered editors count half)', score: null },
        { label: 'Time showing reverted content', value: '0.40% of the last 365 days (typical fix: 25 min)', score: null },
        { label: 'Edits per month', value: '9', score: null },
        { label: 'Protection', value: 'None', score: null },
        { label: 'Watchers', value: 'Fewer than 30 (more watchers raises risk: it marks a prominent target)', score: null },
        { label: 'Anonymous editors', value: '34% of the last 50 edits (more anonymous editing raises risk)', score: null },
        { label: 'New or anonymous editors', value: '3 of last 9 edits (shown for context; not part of the score)', score: null },
        { label: 'Newest edit revert risk', value: '91%', score: 9 },
        { label: 'Activity this week', value: '2 edits, 0 reverts', score: null }
      ],
      lastGood: { revid: 2, timestamp: recent.timestamp, skipped: 1, viewUrl: '#', compareUrl: '#' },
      lastEdit: { timestamp: sus.timestamp, user: sus.user, comment: '', url: '#' },
      recentEdits: [
        { revid: 3, user: sus.user, anon: true, timestamp: sus.timestamp, comment: '', sizeDelta: 66, revertRisk: 0.91, revertRiskAdj: 0.91, editCount: null, flags: ['insult'], suspicious: true, watch: false, url: '#' },
        { revid: 2, user: recent.user, anon: false, timestamp: recent.timestamp, comment: 'Cycle lane opened, per council page', sizeDelta: 212, revertRisk: 0.06, revertRiskAdj: 0.03, editCount: 1240, flags: [], suspicious: false, watch: false, url: '#' }
      ],
      historyUrl: '#',
      liftwingAvailable: true,
      windowEdits: 2,
      windowSkipped: 0,
      windowCapped: false,
      windowShort: false,
      highlightEdits: [
        { ...sus, segments: [{ kind: 'sus', text: 'Honestly it is the ugliest bridge ever built and nobody likes it.', old: null, before: '', after: '' }] },
        { ...recent, segments: [{ kind: 'recent', text: 'added a cycle lane on the north side of the bridge', old: 'widened the footpath on the north side', before: '', after: '' }] }
      ]
    };
  }

  const TALK = () => ({
    exists: true,
    edits: 11,
    editors: 4,
    threads: [
      { name: 'Disputed opening year: 1931 or 1932?', edits: 7, users: 3, last: ago(20), fact: true, url: '#' },
      { name: 'New photo for the infobox', edits: 4, users: 2, last: ago(150), fact: false, url: '#' }
    ],
    factThreads: 1,
    url: '#'
  });

  function history() {
    const scores = [97, 100, 94, 88, 100, 96, 91, 99, 82, 95, 98, 71];
    const now = new Date();
    const months = scores.map((score, i) => {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (11 - i), 1));
      const edits = 6 + ((i * 7) % 9);
      return { key: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`, score, edits, reverted: Math.round(edits * (1 - score / 100)), partial: i === 11 };
    });
    return { months, complete: true };
  }

  return { HOST, TITLE, SOURCES, read, RSP, result, talk: TALK, history };
})();
