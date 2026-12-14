# WikiCheck: notes for Claude

A Manifest V3 Chrome extension that scores Wikipedia articles and checks citations. Plain JS, no bundler and no framework. Everything is free: the MediaWiki API, Wikimedia Lift Wing, OpenAlex/Europe PMC, the Wayback Machine, and an on-device model via transformers.js. Read this file first, then only the files your task touches.

## Tone

WikiCheck gives quick, rough estimates. In anything users read (panel, help, README, store text), don't claim how accurate a score or check is (no AUC figures, no "right 9 times in 10"). Test results belong in `tools/` reports and code comments.

## Commands

- `npm install` once, then `npm run check` runs lint, tests and the release build. CI runs the same thing.
- `npm test` runs `node --test tests/*.test.mjs` (no network: Chrome and Wikipedia are faked). `npm run lint` runs eslint (page scripts and tests), which mostly checks `no-undef`. If you add a page-script global, add it to `eslint.config.mjs`.
- `sh build.sh` makes the dev zip (keeps the self-reload hook). `sh build.sh --release` makes the store zip (drops `devreload.js` and the `// DEV-ONLY-START … DEV-ONLY-END` block in `background.js`). Output goes to `dist/wikicheck-extension.zip`. It ships an allowlist (top-level `.js`/`.html`/`.css`, manifest, LICENSE, PRIVACY.md, `icons/*.png`, `lib/`); `tools/install-wikicheck.ps1` uses the same list.

## Files

Page scripts are classic scripts that share `globalThis.WikiCheck*` objects. They load in the manifest order: util, panel-style, highlight, sources, match, claimcheck, verify, research, domsignals, content (and devreload in dev builds). `prefetch.js` runs at `document_start`, after its own copy of `util.js`.

| File | What it does |
|---|---|
| `background.js` | Service worker (ES module). Fetches page info, revisions and Lift Wing data, calls `computeScores`, caches results. Message types: analyze, prefetch, history, talk, rsp, readCitation, rerank, grantSources, clearSaved, openMap, devReload (dev only). |
| `wikiapi.js` | `mwFetch`: one MediaWiki API call (JSON, 12 s timeout), shared by the background and the map. |
| `scoring.js` | Pure scoring functions, no network: `computeScores` (Accuracy and Reliability 0 to 100), `exposureStats`, vandalism heuristics (`scanAddedText`, `segmentLooksBad`). Accuracy's weights are set by hand; Reliability's come from `reliability-model.js`. Its patterns read text anyone can edit, so keep them free of backtracking (`tests/scoring.test.mjs` times them on hostile input). |
| `reliability-model.js` | Generated weights of the Reliability model (by `tools/reliability/fit.mjs`). Don't edit by hand. |
| `content.js` | Badge next to the title and the details panel (in a closed shadow root, styled by `panel-style.js`, plus `content.css`). Wires up everything else. Controls that change settings or fetch data only answer real clicks (`isTrusted`). |
| `domsignals.js` | Counts words, refs, inline tags, banners and cited paragraphs for the Accuracy score. |
| `highlight.js` | Marks suspicious and recent edits and editor-tagged claims in the article (CSS Highlight API). |
| `sources.js` | Matches citations against WP:RSP (the perennial sources list) to flag unreliable sites. |
| `research.js` | Source types, source age by section, and dispute tags, all read from the page. |
| `verify.js` | The citation checker UI ("✓ check" and "Check all"), marks, and saved checks. |
| `match.js` | Word-level matcher: finds the passage in a source that best covers a sentence. No AI. |
| `claimcheck.js` | Judges the whole sentence and its parts against all of its sources together. `FORMAT` versions the verdicts: bump it when a change can alter a verdict, or saved checks from older versions will be shown as if current. |
| `extract.js` | Gets readable source text from HTML or PDF, a DOI's open-access text, the archive link, or Wayback. Runs in the offscreen page. |
| `embedded.js` | Picks the article's own prose out of a page's embedded JSON (code, settings and other articles' teasers are left out). Used by `extract.js`. If you change what the reader keeps, raise `READER` in `background.js` so saved sources are read again. |
| `pagecheck.js` | `landedOnHomepage` (a dead link the site sends to its front page or a section page) and `looksLikeCookieWall`. `extract.js` treats both like a 404, so the archive is tried. Also `LOCAL_SUFFIXES` and `WILDCARD_DNS`, the name lists the private network guard uses in both `extract.js` and `background.js`. |
| `offscreen.html/js` | Hidden page with a DOM parser and pdf.js. Hosts `extract.js` and `semantic.js`. Takes work from the background worker only. |
| `semantic.js` | On-device model (transformers.js plus ONNX wasm in `lib/`) used to rerank passages. Pinned to one Hugging Face commit; each file is checked against its SHA-256 before use. To update the model, change `REVISION` and `FILES` together (and the revision in `tools/eval/wice-eval.mjs`). |
| `map.html/js` | Side-panel link map: a force graph of links out and links in. |
| `popup.html/js` | Toolbar popup: settings, storage used, and "Forget saved checks". |
| `grant.html/js` | Tab that asks for the optional `<all_urls>` permission needed for source checks. |
| `help.html/js` | Help page. |
| `demo.html/css`, `demo-data.js`, `demo.js`, `tour.js` | Demo article and guided tour, opened once on install and from the popup and help page. `demo.js` stands in for the background and `chrome.storage` (in memory, so the demo never changes the user's settings), then the real page scripts run on the made-up article from `demo-data.js`. `tour.js` points bubbles at each feature. `tests/demo.test.mjs` checks the demo sources still give the verdicts the tour describes. |
| `util.js` | Shared helpers (HTML escaping etc.), the settings `DEFAULTS`, and `CLASS_SCORE` / `gradeOf` (the one quality-grade rule for the panel and the map). A classic script with no side effects on load: content scripts, popup, map and demo load it with a script tag, and `scoring.js` imports it, so it also runs in the service worker and in Node tests. |
| `devreload.js` | Dev only. Opening `https://*.wikipedia.org/wiki/…#wikicheck-reload-<token>` reloads the unpacked extension. The token is in `background.js`. |
| `lib/` | Vendored pdf.js, transformers.js and onnxruntime wasm, with their licenses. Don't edit. |
| `tests/` | node:test suites: background (faked end to end), scoring, claimcheck, match, embedded, pagecheck, demo, manifest (every file the manifest names exists). Linted too. |
| `tools/eval/` | Measures the source check on the WiCE dataset (`wice-eval.mjs`, `fetch-wice.sh`, results in `RESULTS.md`). Not shipped. |
| `tools/reliability/` | Rebuilds the Reliability model: `collect.mjs` samples articles, `fit.mjs` fits it and writes `report.md` and `reliability-model.js`. Run by `.github/workflows/reliability.yml`. Not shipped. |
| `tools/install-wikicheck.ps1` | Installs any version into the user's unpacked folder on Windows (see below). Not shipped. |

## Releasing

1. Bump `version` in `manifest.json` in the same PR as the change. Versions go up by patch for fixes and by minor for features.
2. Merge, then run Actions > Release > Run workflow (or publish a release tagged `v<version>`). `release.yml` tests, runs `build.sh --release` and attaches `wikicheck-extension.zip`. The tag must match the manifest.
3. Never ship `.pem` or `.crx` files, `devreload.js`, `tests/`, `tools/`, `node_modules/` or `.github/`. `build.sh` and CI enforce this.
4. Every CI run also uploads the dev and release zips as an artifact named `wikicheck-<sha>`, kept for 14 days.

## Installing on the user's PC

The user loads the unpacked extension from `%USERPROFILE%\Downloads\wikicheck-extension`. To install any version, run on that machine:

```
powershell -ExecutionPolicy Bypass -File "%USERPROFILE%\Downloads\wikicheck-extension\install-wikicheck.ps1" <version> [-Release]
```

`<version>` is `main`, a PR number such as `3`, a branch, a tag such as `v2.4.7`, or a sha. The script downloads the source from codeload (public repo, no login), builds it the same way `build.sh` does, copies only the changed files (it never deletes anything), and for dev builds opens a Wikipedia tab that makes Chrome reload the extension. A release build can't reload itself, so the user has to click reload on `chrome://extensions`.
