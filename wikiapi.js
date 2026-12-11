// MediaWiki Action API request, shared by the service worker and the link map.
export async function mwFetch(api, params, ua) {
  const url = new URL(api);
  for (const [k, v] of Object.entries({ format: 'json', formatversion: '2', origin: '*', ...params })) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { 'Api-User-Agent': ua }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`MediaWiki API ${res.status}`);
  return res.json();
}
