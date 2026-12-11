// On-device language models for the source checker, run in the offscreen page with transformers.js.
// The model files are downloaded from Hugging Face the first time they are used, then kept in the browser cache.
// Nothing about the article or the source is sent anywhere: the models run locally.
let tfP = null;
async function tf() {
  if (!tfP) {
    tfP = import('./lib/transformers.min.js').then((m) => {
      m.env.allowLocalModels = false;
      m.env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('lib/');
      m.env.backends.onnx.wasm.numThreads = 1; // offscreen pages are not cross-origin isolated
      return m;
    });
  }
  return tfP;
}

const CROSS = 'Xenova/ms-marco-MiniLM-L-6-v2'; // reranker: how well a passage answers/supports a sentence
const EMBED = 'Xenova/all-MiniLM-L6-v2'; // sentence embeddings: paraphrase similarity
let crossP = null, embedP = null;
async function cross() {
  if (!crossP) crossP = (async () => {
    const m = await tf();
    return { tok: await m.AutoTokenizer.from_pretrained(CROSS), model: await m.AutoModelForSequenceClassification.from_pretrained(CROSS, { dtype: 'q8' }) };
  })().catch((e) => { crossP = null; throw e; });
  return crossP;
}
async function embedder() {
  if (!embedP) embedP = tf().then((m) => m.pipeline('feature-extraction', EMBED, { dtype: 'q8' })).catch((e) => { embedP = null; throw e; });
  return embedP;
}

// Scores each passage against the claim. Returns { cross: [logit...], cos: [cosine...] }.
export async function rerank(claim, passages, which = ['cross', 'cos']) {
  const out = {};
  if (which.includes('cross')) {
    const { tok, model } = await cross();
    const inputs = tok(passages.map(() => claim), { text_pair: passages, padding: true, truncation: true, max_length: 256 });
    const { logits } = await model(inputs);
    out.cross = logits.tolist().map((r) => r[0]);
  }
  if (which.includes('cos')) {
    const e = await embedder();
    const t = await e([claim, ...passages], { pooling: 'mean', normalize: true });
    const v = t.tolist();
    out.cos = v.slice(1).map((p) => p.reduce((s, x, i) => s + x * v[0][i], 0));
  }
  return out;
}

