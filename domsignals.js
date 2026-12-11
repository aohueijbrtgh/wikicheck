// Page signals used by the Accuracy score: words, references, [citation needed] and other inline tags,
// cleanup banners, and how many body paragraphs carry a citation. Works on any parsed article root.
globalThis.WikiCheckDomSignals = function domSignals(root) {
  if (!root) return {};
  let words = 0;
  for (const p of root.querySelectorAll('p')) {
    if (p.closest('table, .reflist, .navbox, .infobox, .hatnote')) continue;
    words += (p.textContent.trim().match(/\S+/g) || []).length;
  }
  const refs = root.querySelectorAll('ol.references > li').length;
  const REF_AREA = '.reflist, ol.references, .refbegin, .navbox, .mw-references-wrap';
  const inBody = (el) => !el.closest(REF_AREA); // tags inside the reference list are about sources, not claims
  const cn = new Set([...root.querySelectorAll('sup.Template-Fact')].filter(inBody));
  root.querySelectorAll('a[href*="Citation_needed"]').forEach((a) => { const s = a.closest('sup'); if (s && inBody(s)) cn.add(s); });
  const inlineFlags = [...root.querySelectorAll('sup.Inline-Template')].filter((s) => !cn.has(s) && inBody(s)).length;
  const BANNER = '.ambox-content, .ambox-style, .ambox-delete, .ambox-speedy';
  const banners = [...root.querySelectorAll(BANNER)].filter((b) => !b.querySelector(BANNER));
  const disputed = banners.some((b) => /neutrality|factual accuracy|disputed|hoax|may be misleading/i.test(b.textContent));
  // Body paragraphs (not the lead, which by convention is often uncited) with at least one citation.
  const leadSec = root.children[0]?.tagName === 'SECTION' ? root.children[0] : null;
  const firstH = root.querySelector('.mw-heading, h2');
  const paras = { body: 0, cited: 0 };
  for (const p of root.querySelectorAll('p')) {
    if (p.closest('table, .infobox, blockquote, .reflist, .navbox, .hatnote, figure')) continue;
    if ((p.textContent.match(/\S+/g) || []).length < 20) continue;
    const isLead = leadSec ? leadSec.contains(p) : !firstH || (p.compareDocumentPosition(firstH) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (isLead) continue;
    paras.body++;
    if (p.querySelector('sup.reference')) paras.cited++;
  }
  return { words, refs, citationNeeded: cn.size, inlineFlags, banners: banners.length, disputed, paras };
};
