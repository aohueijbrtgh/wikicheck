// Development only: lets the developer reload the unpacked extension after new files are unzipped,
// by opening a Wikipedia page whose address ends in #wikicheck-reload-<token>. Remove before a store release
// (this file, its manifest entry, and the devReload handler in background.js).
(() => {
  const m = location.hash.match(/^#wikicheck-reload-([0-9a-f]{16})$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  chrome.runtime.sendMessage({ type: 'devReload', token: m[1] });
})();
