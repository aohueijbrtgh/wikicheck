// Measures WikiCheck's source check on WiCE: real Wikipedia sentences, the text of the page each one cites,
// and a human label (supported, partially_supported, not_supported). It runs the extension's own
// match.js and claimcheck.js, and the same on-device model (Xenova/all-MiniLM-L6-v2, 8-bit) in Node.
//
//   sh tools/eval/fetch-wice.sh                                  # once: downloads the data (not kept in git)
//   npm install --no-save @huggingface/transformers@3.8.1        # once: the model runner (same version as lib/)
//   node tools/eval/wice-eval.mjs [--set dev|test|all] [--topk 6] [--no-ai] [--split] [--limit N] [--out file.jsonl]
//
// --split cuts each source into two halves and passes them as two citations, to test sentences whose
// support is spread over several sources. Set WIKICHECK_MODELS to a folder holding Xenova/all-MiniLM-L6-v2
// to run without downloading the model from Hugging Face.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i < 0 ? d : process.argv[i + 1]; };
const flag = (k) => process.argv.includes(k);
const SET = arg('--set', 'all');
const TOPK = +arg('--topk', 6);
const LIMIT = +arg('--limit', 0);
const OUT = arg('--out', '');
const AI = !flag('--no-ai');
const SPLIT = flag('--split');
// --spread: only sentences whose supporting sentences sit far apart in the source, cut between them, so
// each citation holds part of the support (the case Wikimedia's T399642 says every tool struggles with).
const SPREAD = flag('--spread');

await import(path.join(root, 'util.js'));
await import(path.join(root, 'match.js'));
await import(path.join(root, 'claimcheck.js'));
const M = globalThis.WikiCheckMatch;
const C = globalThis.WikiCheckClaim;
C.TOPK.n = TOPK;

let ai = null;
if (AI) {
  const { pipeline, env } = await import('@huggingface/transformers');
  if (process.env.WIKICHECK_MODELS) { env.allowRemoteModels = false; env.localModelPath = process.env.WIKICHECK_MODELS; }
  const embed = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', { dtype: 'q8', revision: '751bff37182d3f1213fa05d7196b954e230abad9' }) // the version semantic.js pins;
  // The same computation as semantic.js rerank().
  ai = async (claim, passages) => {
    const v = (await embed([claim, ...passages], { pooling: 'mean', normalize: true })).tolist();
    return { ok: true, cos: v.slice(1).map((p) => p.reduce((s, x, i) => s + x * v[0][i], 0)) };
  };
}

const sets = SET === 'all' ? ['dev', 'test'] : [SET];
let rows = sets.flatMap((s) => fs.readFileSync(path.join(here, 'data', `${s}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
const cutOf = (r) => {
  const ids = [...new Set((r.supporting_sentences || [])[0] || [])].sort((a, b) => a - b);
  for (let i = 0; i + 1 < ids.length; i++) if (ids[i + 1] - ids[i] >= 6) return Math.floor((ids[i] + ids[i + 1]) / 2) + 1;
  return null;
};
if (SPREAD) rows = rows.filter((r) => cutOf(r) != null);
if (LIMIT) rows = rows.slice(0, LIMIT);

const src = (id, text) => {
  const read = { ok: true, kind: 'html', text, words: (text.match(/\S+/g) || []).length };
  return { id, label: String(id), read, prep: M.prepare(text) };
};
const out = [];
const t0 = Date.now();
for (const [n, r] of rows.entries()) {
  const ev = r.evidence;
  let sources;
  if (SPREAD) {
    const h = cutOf(r);
    sources = [src(1, ev.slice(0, h).join('\n')), src(2, ev.slice(h).join('\n'))];
  } else if (SPLIT) {
    const h = Math.ceil(ev.length / 2);
    sources = [src(1, ev.slice(0, h).join('\n')), src(2, ev.slice(h).join('\n'))];
  } else sources = [src(1, ev.join('\n'))];
  const why = C.unjudgeable(sources[0].read);
  let cls, label, score = null;
  if (why) { cls = 'skip'; label = why; } else {
    const j = await C.judge(r.claim, sources, ai);
    cls = j.v.cls; label = j.v.label; score = +j.score.toFixed(4);
  }
  out.push({ id: r.meta.id, gold: r.label, cls, label, score });
  if ((n + 1) % 50 === 0) process.stderr.write(`${n + 1}/${rows.length} in ${Math.round((Date.now() - t0) / 1000)} s\n`);
}
if (OUT) fs.writeFileSync(OUT, out.map((x) => JSON.stringify(x)).join('\n') + '\n');

// Verdict mix per human label. "good" = Supported, "mid" = Partly supported / Matches except a figure,
// "bad" = Not confirmed, "unk" = Too little to match / Little article text, "skip" = can't judge the source.
const GOLD = ['supported', 'partially_supported', 'not_supported'];
const CLS = ['good', 'mid', 'bad', 'unk', 'skip'];
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '-');
console.log(`WiCE ${SET}, ${out.length} sentences, ${AI ? `on-device model, top ${TOPK} passages` : 'word match only'}${SPREAD ? ', support spread over two citations' : SPLIT ? ', source split in two' : ''}`);
console.log(['human label'.padEnd(20), 'n'.padStart(4), ...CLS.map((c) => c.padStart(7))].join(' '));
for (const g of GOLD) {
  const xs = out.filter((x) => x.gold === g);
  console.log([g.padEnd(20), String(xs.length).padStart(4), ...CLS.map((c) => pct(xs.filter((x) => x.cls === c).length, xs.length).padStart(7))].join(' '));
}
const of = (g, c) => { const xs = out.filter((x) => x.gold === g && x.cls !== 'skip'); return [xs.filter((x) => c.includes(x.cls)).length, xs.length]; };
const [a, b] = of('supported', ['good']), [c, d] = of('not_supported', ['good']), [e, f] = of('supported', ['good', 'mid']), [g, h] = of('not_supported', ['good', 'mid']);
console.log(`\nSupported sentences called Supported: ${pct(a, b)}; called Supported or Partly: ${pct(e, f)}`);
console.log(`Unsupported sentences called Supported: ${pct(c, d)}; called Supported or Partly: ${pct(g, h)}`);
console.log(`(${Math.round((Date.now() - t0) / 1000)} s)`);
