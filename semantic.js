// On-device language models for the source checker, run in the offscreen page with transformers.js.
// The model files are downloaded from Hugging Face the first time they are used, then kept in the browser cache.
// Nothing about the article or the source is sent anywhere: the models run locally.
//
// The model is pinned to one exact version (a Hugging Face commit), and every file is checked against its SHA-256
// before it is used or saved. A changed or tampered file is refused, and the checker falls back to word matching.
const EMBED = 'Xenova/all-MiniLM-L6-v2'; // sentence embeddings: paraphrase similarity
const REVISION = '751bff37182d3f1213fa05d7196b954e230abad9';
const FILES = {
  'config.json': '7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7',
  'tokenizer.json': 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0',
  'tokenizer_config.json': '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
  'onnx/model_quantized.onnx': 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1'
};
const CACHE = `wikicheck-model-${REVISION.slice(0, 12)}`;
const SOURCE = `https://huggingface.co/${EMBED}/resolve/${REVISION}/`;
// transformers.js is pointed at an address inside the extension that holds no model, so it can never download a
// file itself: every file it asks for comes from verifiedFile() below, or not at all.
const NOWHERE = chrome.runtime.getURL('no-model/');

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function verifiedFile(name) {
  const want = FILES[name];
  if (!want) return undefined;
  const cache = await caches.open(CACHE);
  const hit = await cache.match(SOURCE + name);
  if (hit) return hit; // only verified files are ever saved
  const res = await fetch(SOURCE + name, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error(`model download failed (${res.status})`);
  const bytes = await res.arrayBuffer();
  if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== want) throw new Error(`model file ${name} does not match its checksum`);
  const ok = new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.byteLength) } });
  await cache.put(SOURCE + name, ok.clone()).catch(() => {});
  return ok;
}

let failure = null; // why the last model file was refused, shown instead of transformers.js's own "file not found"
let tfP = null;
async function tf() {
  if (!tfP) {
    tfP = import('./lib/transformers.min.js').then((m) => {
      m.env.allowLocalModels = false;
      m.env.useBrowserCache = false;
      m.env.remoteHost = NOWHERE;
      m.env.useCustomCache = true;
      m.env.customCache = {
        // transformers.js asks for NOWHERE/<model>/resolve/<revision>/<file>; anything else is not ours.
        match: async (key) => {
          const prefix = `${NOWHERE}${EMBED}/resolve/${REVISION}/`;
          if (typeof key !== 'string' || !key.startsWith(prefix)) return undefined;
          try { return await verifiedFile(key.slice(prefix.length)); } catch (e) { failure = e; return undefined; }
        },
        put: async () => {} // verifiedFile() saves files itself, after checking them
      };
      m.env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('lib/');
      m.env.backends.onnx.wasm.numThreads = 1; // offscreen pages are not cross-origin isolated
      // Files from earlier versions, saved without checks and never used again.
      caches.delete('transformers-cache').catch(() => {});
      return m;
    });
  }
  return tfP;
}

let embedP = null;
// After a failed load, the same error is given for a while instead of trying again for every citation: a file that
// keeps failing its checksum would otherwise be downloaded again and again (the model file alone is 23 MB).
const RETRY_AFTER = 10 * 60e3;
let lastFailure = null;
async function embedder() {
  if (lastFailure && Date.now() - lastFailure.at < RETRY_AFTER) throw lastFailure.error;
  if (!embedP) {
    failure = null;
    embedP = tf().then((m) => m.pipeline('feature-extraction', EMBED, { dtype: 'q8', revision: REVISION }))
      .catch((e) => {
        embedP = null;
        lastFailure = { at: Date.now(), error: failure || e };
        throw lastFailure.error;
      });
  }
  return embedP;
}

// Scores each passage against the claim by meaning. Returns { cos: [cosine similarity per passage] }.
export async function rerank(claim, passages) {
  const e = await embedder();
  const t = await e([claim, ...passages], { pooling: 'mean', normalize: true });
  const v = t.tolist();
  return { cos: v.slice(1).map((p) => p.reduce((s, x, i) => s + x * v[0][i], 0)) };
}
