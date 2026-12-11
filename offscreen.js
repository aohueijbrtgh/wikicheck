// Hidden page that reads cited sources (it has a DOM parser and can run the PDF reader).
import { readCitation } from './extract.js';
import { rerank } from './semantic.js';

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen' || msg.type !== 'readCitation') return false;
  readCitation(msg.src)
    .then((r) => sendResponse(r))
    .catch((e) => sendResponse({ ok: false, tried: [{ url: '', why: String(e && e.message || e) }] }));
  return true;
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen' || msg.type !== 'rerank') return false;
  const t0 = performance.now();
  rerank(msg.claim, msg.passages, msg.which)
    .then((r) => sendResponse({ ok: true, ...r, ms: Math.round(performance.now() - t0) }))
    .catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});

