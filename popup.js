const pos = document.getElementById('pos');
const days = document.getElementById('days');
const hl = document.getElementById('hl');
const flagged = document.getElementById('flagged');
const mode = document.getElementById('mode');
document.getElementById('ver').textContent = chrome.runtime.getManifest().version;
chrome.storage.sync.get({ mode: 'quick', position: 'title', recentDays: 7, highlights: true, flagged: true }, (s) => {
  mode.value = s.mode;
  document.body.classList.toggle('quick', s.mode !== 'research');
  pos.value = s.position;
  days.value = String(s.recentDays);
  hl.checked = s.highlights;
  flagged.checked = s.flagged;
});
mode.onchange = () => {
  chrome.storage.sync.set({ mode: mode.value });
  document.body.classList.toggle('quick', mode.value !== 'research');
};
pos.onchange = () => chrome.storage.sync.set({ position: pos.value });
days.onchange = () => chrome.storage.sync.set({ recentDays: Number(days.value) });
hl.onchange = () => chrome.storage.sync.set({ highlights: hl.checked });
flagged.onchange = () => chrome.storage.sync.set({ flagged: flagged.checked });

const clearBtn = document.getElementById('clear');
clearBtn.onclick = () => {
  clearBtn.disabled = true;
  chrome.runtime.sendMessage({ type: 'clearSaved' }, (r) => { clearBtn.textContent = r && r.ok ? 'Forgotten' : 'Could not clear'; });
};

const tone = (s) => (s >= 75 ? 'good' : s >= 50 ? 'mid' : 'bad');
const cur = document.getElementById('current');
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
if (tab?.id && /^https:\/\/[^/]+\.wikipedia\.org\//.test(tab.url || '')) {
  chrome.tabs.sendMessage(tab.id, { type: 'getResult' }, (res) => {
    if (chrome.runtime.lastError || !res) return;
    if (res.error) { cur.textContent = `Could not score this page: ${res.error}`; return; }
    if (!res.result) { cur.textContent = 'Still checking this article…'; return; }
    const r = res.result;
    cur.className = '';
    cur.innerHTML = `<div class="muted"></div>
      <div class="scores">
        <div class="score"><div class="num ${tone(r.accuracy)}">${r.accuracy}</div>Accuracy</div>
        <div class="score"><div class="num ${tone(r.reliability)}">${r.reliability}</div>Reliability</div>
      </div><div class="${r.status.level === 'bad' ? 'bad' : r.status.level === 'ok' ? 'good' : 'mid'}"></div>`;
    cur.firstElementChild.textContent = r.title;
    cur.lastElementChild.textContent = r.status.text;
  });
}
