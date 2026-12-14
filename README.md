# WikiCheck

WikiCheck is a Chrome extension for reading Wikipedia with a critical eye. On any article it shows:

- how well **sourced and maintained** the article looks,
- how likely it is to be **vandalised**,
- which recent edits look **suspicious**,
- whether each **cited source actually says what the sentence claims**.

Everything it shows is a quick, rough estimate that helps you decide where to look more closely. It isn't a verdict on whether the article is right.

It's free. It needs no account, no API key and no paid service, and its AI model runs on your own computer.

## Install

You need Google Chrome, version 116 or newer. Other Chromium browsers such as Edge and Brave will probably work, but they haven't been tested.

1. **Download it.** On this repository's GitHub page, open **Releases** (on the right), and under the newest version download **wikicheck-extension.zip**. Unzip it into a folder you'll keep, such as `Downloads\wikicheck-extension`. Chrome loads the extension from this folder every time, so don't delete or move it.
   - Or click the green **Code** button and choose **Download ZIP**. That works too, because Chrome ignores the extra files. It unzips into a folder named `wikicheck-main`.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the folder from step 1, the one that contains `manifest.json`.
5. Optional: click the puzzle-piece icon in Chrome's toolbar and pin WikiCheck, so its settings are one click away.

### Updating to a new version

Download the newest release and unzip it over the same folder, replacing the old files. Then go to `chrome://extensions` and click the round **reload** arrow on the WikiCheck card. Reload any open Wikipedia tabs afterwards.

## Using it

Open any Wikipedia article. A small badge with the article's scores appears next to the title. Click it to open the panel with the details.

The first time you install WikiCheck, it opens a short tour on a made-up demo article that shows every feature at once. **Show the tour again** in the toolbar popup (or the link on the help page) brings it back.

### Scores

- **Accuracy (0–100)** comes from the article's quality grade and Wikimedia's article-quality model, how well it's cited (citations per 1,000 words, paragraphs with no citation, [citation needed] tags), how many of its sources Wikipedia rates unreliable, and cleanup or dispute tags. It's a rough guide to sourcing and upkeep, not a check of whether the facts are true.
- **Reliability (0–100)**: higher means the article is less likely to show vandalised content in the next 30 days. It's based on how often past edits were reverted, how busy and how anonymous recent editing is, page protection and the number of watchers. The model was trained on about 17,000 past snapshots of 3,500 articles (details in `tools/reliability/report.md`). It's a rough estimate from past patterns, not a forecast. Edit protection raises the score; busy, prominent pages and anonymous editing lower it.
- **Suspicious edits** are highlighted in red and recent edits in yellow. Hover a highlight to see who changed it and when. If the newest edits look like vandalism, the panel links to the last good version.
- **Source quality**: sentences that rely on sites Wikipedia rates as unreliable are marked, and the badge counts them.

### Checking sources

Hover over any citation like [1] and click **✓ check**, or click **✓ Check all citations** in the panel. WikiCheck downloads every source cited for that sentence and judges whether they back its overall statement. It looks at the sources together and at each part of the sentence. Exact wording doesn't matter, because a small AI model compares meaning as well as words.

Each citation then gets a mark:

| Mark | Meaning |
|---|---|
| **✓ Supported** | A source says the same thing, in meaning if not in the same words. |
| **~ Partly supported** | The sources back part of the sentence, or say something close. **Matches, except a figure** or **except the date** means a source backs the sentence but never gives that number or date (news stories often say "Monday" instead of the date), so check it. |
| **✗ Not confirmed** (grey) | WikiCheck couldn't find it in the readable text of the source. This does **not** mean the sentence is wrong. Paraphrases are sometimes missed, so open the source and check. |
| **? Can't read** | The source couldn't be judged, and WikiCheck says why. Common reasons are a book, a paywall, a source not in English, a dead link or a page that needs JavaScript. These are not counted as wrong. |

Click a mark to see the passage WikiCheck found, the best source for each part of the sentence, and a link to the source.

After **Check all**, the badge at the top shows a summary such as **✓ 68% supported**: the share of citations with a readable source that back their sentence. Hover it for the full split.

**Saved checks:** the marks, the summary and the downloaded source text are saved on your computer, so when you reopen an article they come straight back, and a new check doesn't download the same sources again. Downloaded sources are kept for 30 days. To clear them, click the WikiCheck icon and choose **Forget saved checks**. Saved marks carry over to new versions of WikiCheck, unless an update changes how citations are judged; then the marks start fresh, but the saved sources are still reused.

**How much to trust it:** each mark is a quick, rough estimate, not proof either way. Read the passage before you rely on a ✓, and treat a grey ✗ as "worth a look".

**The first time** you check a source, WikiCheck opens a tab with an **Allow source checks** button. Click it, and Chrome asks you to let WikiCheck read data on all sites. Cited pages can be on any website, so it needs this permission to download them. Then go back to the article and check again. The first check also downloads the AI model once (about 23 MB, see [The AI model](#the-ai-model)), so it takes a little longer.

### Settings

Click the WikiCheck icon in Chrome's toolbar to:

- switch between **Quick check** and **Research** mode. Both modes mark [citation needed] and other claims editors tagged. Both also flag an article tagged as disputed and list talk-page debates about facts or sources. Research adds colour tints for the type of source behind each sentence, warnings for old sources, and the full list of dispute tags and recent talk-page threads in the panel. You can also switch mode with the button next to the badge.
- move the badge (next to the title, or the top right corner),
- turn text highlighting on or off,
- choose how far back to highlight recent edits (24 hours to 30 days),
- turn the [citation needed] marks on or off,
- **Forget saved checks**. The popup shows how much space saved checks use, and the size of the AI model, which is kept.

The **🗺 Map** button next to the badge opens Chrome's side panel with a map of the articles this one links to and from. Bigger dots are mentioned more often in the article and sit closer to it, and the letters show Wikipedia's quality rating. Choose how many articles to show (5 to 100) with the slider; the choice is remembered. With many articles, only the most mentioned ones keep a label until you hover (tick **All labels** to show every one). Type in the search box to find an article in the map, and use + / − / ⤢ to zoom and fit. The menu at the top right switches the map between light, dark and your system's setting.

## The AI model

Source checks use one small AI model, which compares the meaning of the sentence with passages from the source:

| | |
|---|---|
| Model | [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) by sentence-transformers, in the ready-to-run [Xenova/all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2) version (8-bit, `onnx/model_quantized.onnx`) |
| What it does | Turns each piece of text into a list of numbers that captures its meaning, so WikiCheck can tell how close two pieces of text are. It doesn't write or generate text. |
| Licence | Apache 2.0 |
| Downloaded from | Hugging Face (`huggingface.co/Xenova/all-MiniLM-L6-v2`), the first time you check a source |
| Size | about 23 MB |
| Stored in | Chrome's cache for the extension (named `transformers-cache`), so it's downloaded only once. It goes away when you remove WikiCheck. |
| Runs with | [Transformers.js](https://github.com/huggingface/transformers.js) 3.8.1 (Apache 2.0) and ONNX Runtime Web (MIT), both included in `lib/`, so only the model itself is downloaded |

The model runs on your computer. Article and source text are never sent to Hugging Face or anywhere else.

## Privacy

- WikiCheck has no server of its own and collects nothing. Everything it downloads goes straight from your browser to the site, so each site sees your IP address, just as when you open a page yourself.
- Article data comes from Wikipedia's and Wikimedia's public APIs.
- Sources are downloaded only when you ask for a check. To find a readable copy, WikiCheck may also look the source up on the Internet Archive (Wayback Machine), OpenAlex or Europe PMC. No cookies are sent, so you're never signed in on those sites. The sites do see a visit from your IP address, as they would if you opened the link yourself.
- Downloaded source text is saved only on your computer, for 30 days. **Forget saved checks** in the toolbar popup deletes it.
- Full details: [privacy policy](PRIVACY.md).
- The AI model is downloaded once from Hugging Face and runs on your computer. Article and source text are never sent anywhere.

## For developers

### Files

- `background.js`, `scoring.js`, `prefetch.js`: data fetching and the scores (service worker; `prefetch.js` starts the work as the page loads)
- `util.js`: small helpers shared by the other scripts
- `content.js`, `highlight.js`, `panel-style.js`, `domsignals.js`, `research.js`, `sources.js`: the badge, panel and highlights on the page
- `match.js`, `claimcheck.js`, `verify.js`, `extract.js`, `semantic.js`, `offscreen.js`: source checking
- `popup.*`, `help.*`, `map.*`, `grant.*`: the settings popup, help page, link map and permission page
- `demo.*`, `demo-data.js`, `tour.js`: the demo article and its guided tour (runs the real page scripts on made-up data, with no network)
- `icons/`: the extension's icons (`icons/src/` holds the SVG drawings they are made from)
- `lib/`: Transformers.js (Apache-2.0) with ONNX Runtime Web (MIT), and pdf.js (Apache-2.0), each with its licence file
- `tests/`: automatic tests
- `devreload.js`: a development hook that reloads the extension. `./build.sh --release` leaves it out, so use that build for the Chrome Web Store.

### Tests

```sh
npm install
npm test        # unit tests, no network needed
npm run lint    # checks the code for mistakes
```

GitHub runs these on every push (`.github/workflows/ci.yml`) and builds the zip to make sure no test files or keys end up in it. A green ✓ next to a commit on GitHub means everything passed. A red ✗ means something broke, and the **Actions** tab shows what.

### Building

You don't need to build anything to use WikiCheck: Chrome can load this folder as it is. The build only makes a clean zip.

- `./build.sh` writes `dist/wikicheck-extension.zip` for testing. It keeps `devreload.js`, a hook that reloads the extension after new files are unzipped.
- `./build.sh --release` writes the Chrome Web Store version, with the reload hook and its handler in `background.js` removed.

Both leave out `tests/`, the build and test setup files, and any `.pem` or `.crx` key files. Never commit a `.pem` key file.

To publish a release, update `version` in `manifest.json` and push it. Then on GitHub open **Actions → Release → Run workflow**. GitHub tests the code, builds the store-ready zip and publishes it as release `v<version>` in a minute or two.

## Licence

WikiCheck is in the public domain ([The Unlicense](LICENSE)): anyone can use, copy, change or sell it, for any purpose, with no conditions. The third-party libraries in `lib/` keep their own licences (Apache 2.0 and MIT), as does the AI model (Apache 2.0).
