// Starts the article analysis as the page begins to load, so the scores are ready sooner.
// content.js picks up the result when it runs. Only plain article views are prefetched.
(() => {
  const m = location.pathname.match(/^\/wiki\/([^/]+)$/);
  if (!m || location.search) return;
  let title;
  try { title = decodeURIComponent(m[1]).replace(/_/g, ' '); } catch { return; }
  if (title === 'Main Page') return;
  // Namespaces in any language look like "Prefix:Name" with no space after the colon (Talk:, Benutzer:, Discussion:).
  // Articles such as "Star Wars: Episode IV" have a space. The rare article without one ("Re:Zero") just isn't
  // prefetched; content.js still scores it once the page has loaded.
  if (/^[^:]+:\S/.test(title)) return;
  chrome.storage.sync.get({ recentDays: globalThis.WikiCheckUtil.DEFAULTS.recentDays }, (s) => {
    chrome.runtime.sendMessage({ type: 'prefetch', payload: { host: location.hostname, title, recentDays: s.recentDays } });
  });
})();
