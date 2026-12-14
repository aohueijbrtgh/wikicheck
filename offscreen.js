// Hidden page that reads cited sources (it has a DOM parser and can run the PDF reader).
import { readCitation } from './extract.js';
import { rerank } from './semantic.js';

// Only the background worker asks this page for work: it checks that source checks are allowed first.
const fromBackground = (sender) => sender.id === chrome.runtime.id && !sender.tab && sender.url === chrome.runtime.getURL('background.js');

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen' || msg.type !== 'readCitation' || !fromBackground(sender)) return false;
  readCitation(msg.src)
    .then((r) => sendResponse(r))
    .catch((e) => sendResponse({ ok: false, tried: [{ url: '', why: String(e && e.message || e) }] }));
  return true;
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen' || msg.type !== 'rerank' || !fromBackground(sender)) return false;
  const t0 = performance.now();
  rerank(msg.claim, msg.passages)
    .then((r) => sendResponse({ ok: true, ...r, ms: Math.round(performance.now() - t0) }))
    .catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});

