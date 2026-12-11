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

const EMBED = 'Xenova/all-MiniLM-L6-v2'; // sentence embeddings: paraphrase similarity
let embedP = null;
async function embedder() {
  if (!embedP) embedP = tf().then((m) => m.pipeline('feature-extraction', EMBED, { dtype: 'q8' })).catch((e) => { embedP = null; throw e; });
  return embedP;
}

// Scores each passage against the claim by meaning. Returns { cos: [cosine similarity per passage] }.
export async function rerank(claim, passages) {
  const e = await embedder();
  const t = await e([claim, ...passages], { pooling: 'mean', normalize: true });
  const v = t.tolist();
  return { cos: v.slice(1).map((p) => p.reduce((s, x, i) => s + x * v[0][i], 0)) };
}
