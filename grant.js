const msg = document.getElementById('msg');
chrome.permissions.contains({ origins: ['<all_urls>'] }, (has) => {
  if (has) msg.textContent = 'Source checks are already enabled. You can close this tab.';
});
document.getElementById('go').onclick = () => {
  chrome.permissions.request({ origins: ['<all_urls>'] }, (ok) => {
    msg.textContent = ok
      ? 'Done. WikiCheck goes back to your article and carries on with the check. This tab will close.'
      : 'Not enabled. Source checks stay off until you allow it.';
    if (ok) setTimeout(() => window.close(), 1500);
  });
};
