// Starts the article analysis as the page begins to load, so the scores are ready sooner.
// content.js picks up the result when it runs. Only plain article views are prefetched.
(() => {
  const m = location.pathname.match(/^\/wiki\/([^/]+)$/);
  if (!m || location.search) return;
  let title;
  try { title = decodeURIComponent(m[1]).replace(/_/g, ' '); } catch { return; }
  if (/^(Main Page|Special:|Talk:|User( talk)?:|Wikipedia( talk)?:|File( talk)?:|Template( talk)?:|Help( talk)?:|Category( talk)?:|Portal( talk)?:|Draft( talk)?:|Module( talk)?:|MediaWiki( talk)?:|TimedText( talk)?:)/i.test(title)) return;
  chrome.storage.sync.get({ recentDays: 7 }, (s) => {
    chrome.runtime.sendMessage({ type: 'prefetch', payload: { host: location.hostname, title, recentDays: s.recentDays } });
  });
})();
