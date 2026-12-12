const pos = document.getElementById('pos');
const days = document.getElementById('days');
const hl = document.getElementById('hl');
const flagged = document.getElementById('flagged');
const mode = document.getElementById('mode');
document.getElementById('ver').textContent = chrome.runtime.getManifest().version;
chrome.storage.sync.get({ mode: 'quick', position: 'title', recentDays: 7, highlights: true, flagged: true }, (s) => {
  mode.value = s.mode;
  pos.value = s.position;
  days.value = String(s.recentDays);
  hl.checked = s.highlights;
  flagged.checked = s.flagged;
});
mode.onchange = () => {
  chrome.storage.sync.set({ mode: mode.value });
};
pos.onchange = () => chrome.storage.sync.set({ position: pos.value });
days.onchange = () => chrome.storage.sync.set({ recentDays: Number(days.value) });
hl.onchange = () => chrome.storage.sync.set({ highlights: hl.checked });
flagged.onchange = () => chrome.storage.sync.set({ flagged: flagged.checked });

const clearBtn = document.getElementById('clear');
clearBtn.onclick = () => {
  clearBtn.disabled = true;
  chrome.runtime.sendMessage({ type: 'clearSaved' }, (r) => {
    clearBtn.textContent = r && r.ok ? 'Forgotten' : 'Could not clear';
    showUsage();
    setTimeout(() => { clearBtn.textContent = 'Forget saved checks'; clearBtn.disabled = false; }, 2000);
  });
};

// Storage used on this computer: saved source text (IndexedDB) and check results (chrome.storage.local),
// shown apart from the AI model, which "Forget saved checks" keeps. Chrome's figures are approximate.
const size = (b) => (b < 1024 ? '0 KB' : b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(b < 10485760 ? 1 : 0)} MB`);
async function showUsage() {
  const el = document.getElementById('usage');
  try {
    const est = await navigator.storage.estimate();
    const d = est.usageDetails || {};
    const keys = Object.keys(await chrome.storage.local.get(null)).filter((k) => k.startsWith('checks|'));
    const results = keys.length ? await chrome.storage.local.getBytesInUse(keys) : 0;
    const saved = (d.indexedDB || 0) + results;
    el.textContent = `Saved checks: ${size(saved)}${d.caches ? ` · AI model (kept): ${size(d.caches)}` : ''}`;
    el.title = `Source text ${size(d.indexedDB || 0)}, check results ${size(results)}${d.caches ? `, AI model ${size(d.caches)} (not removed by Forget saved checks)` : ''}`;
  } catch { el.textContent = ''; }
}
showUsage();

const tone = (s) => (s >= 75 ? 'good' : s >= 50 ? 'mid' : 'bad');
const cur = document.getElementById('current');
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
if (tab?.id && /^https:\/\/[^/]+\.wikipedia\.org\//.test(tab.url || '')) {
  chrome.tabs.sendMessage(tab.id, { type: 'getResult' }, (res) => {
    if (chrome.runtime.lastError || !res) return;
    if (res.error) { cur.textContent = `Could not score this page: ${res.error}`; return; }
    if (!res.result) { cur.textContent = 'Still checking this article…'; return; }
    const r = res.result;
    if (r.disambig) { cur.textContent = 'Disambiguation page: not scored. Open one of the articles it lists.'; return; }
    cur.className = '';
    cur.innerHTML = `<div class="muted"></div>
      <div class="scores">
        <div class="score" title="How well written and well sourced the article is (0 to 100)"><div class="num ${tone(r.accuracy)}">${r.accuracy}</div>Accuracy</div>
        <div class="score" title="How unlikely the article is to show vandalism in the next 30 days (0 to 100)"><div class="num ${tone(r.reliability)}">${r.reliability}</div>Reliability</div>
      </div><div class="${r.status.level === 'bad' ? 'bad' : r.status.level === 'ok' ? 'good' : 'mid'}"></div>`;
    cur.firstElementChild.textContent = r.title;
    cur.lastElementChild.textContent = r.status.text;
  });
}
