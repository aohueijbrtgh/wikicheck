# WikiCheck

A Chrome extension (Manifest V3) that scores any Wikipedia article you open and checks its citations against their sources. Free, with no API keys and no paid services.

## Install (unpacked)
1. Run `./build.sh` (or zip the folder without `dev/`), then unzip `dist/wikicheck-extension.zip` somewhere permanent.
2. Open `chrome://extensions`, turn on **Developer mode** and click **Load unpacked**. Pick the unzipped folder.
3. Open any Wikipedia article. A badge appears next to the title. Click it for details.

## What it does
- **Accuracy (0–100)**: quality grade, the Wikimedia article-quality model, references per 1,000 words and cleanup or dispute tags. It agrees with Wikipedia's own quality grades (AUC 0.98 on 136 graded articles).
- **Reliability (0–100)**: a logistic model fitted on 310 articles. It predicts the chance an article shows reverted (vandalised) content in the next 30 days from past revert rate, edit activity, anonymous share, protection and watchers (AUC 0.85).
- **Vandalism alerts and highlights**: recent and suspicious edits are highlighted in the text, with links to the last good version.
- **Source quality**: citations are matched against Wikipedia's perennial sources list.
- **Claim check** (`✓ check` on any [n], or **Check all citations**): reads every source cited for a sentence, including web pages, PDFs, open-access papers, abstracts and Wayback copies. It judges whether they back the sentence's general statement, together and part by part, using word matching plus a small sentence-embedding model (all-MiniLM-L6-v2) that runs on your computer. Results show ✓ supported, ~ partly, ✗ not found, or ? can't read with the reason (paywall, book, other language…).

## Privacy
Article data comes from the Wikipedia/Wikimedia APIs. Sources are downloaded only when you ask for a check. The AI model is downloaded once from Hugging Face (about 23 MB) and runs locally, so text never leaves your computer.

## Layout
- `background.js`, `scoring.js`: data fetching and scores (service worker)
- `content.js`, `highlight.js`, `panel-style.js`, `domsignals.js`, `research.js`, `sources.js`: page UI
- `match.js`, `claimcheck.js`, `verify.js`, `extract.js`, `semantic.js`, `offscreen.js`: claim check
- `lib/`: transformers.js + ONNX Runtime (Apache-2.0) and pdf.js (Apache-2.0)
- `dev/`: measurement and evaluation tools (not part of the build)
- `devreload.js`: development self-reload hook. **Remove it, and the `devReload` handler in background.js, before a Chrome Web Store release.**

## Tests

`npm install`, then `npm test` (unit tests, no network) and `npm run lint`. GitHub runs both on every push
(`.github/workflows/ci.yml`) and also builds the zip to check that no test or key files end up in it.
