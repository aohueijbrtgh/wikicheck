# WikiCheck privacy policy

Last updated: 14 December 2026

WikiCheck is a browser extension that helps you judge the trustworthiness of Wikipedia articles.

## What WikiCheck does not do
- It does not collect, store or sell personal information.
- It has no developer server. Nothing you read or do is sent to the developer.
- It does not use analytics, ads or tracking.

## Network requests it makes
All of these requests go straight from your browser to the site named, so, as with any web page you open, each of those sites sees your IP address. WikiCheck sends no cookies with them and adds nothing that identifies you.

- Wikipedia and Wikimedia: when you open a Wikipedia article, WikiCheck requests public data about that article (edit history, quality ratings, links, talk page activity) from the article's Wikipedia site and from Wikimedia's Lift Wing service (api.wikimedia.org or inference.wikimedia.org). These are the same public APIs Wikipedia itself uses, Wikimedia sees your IP address as it does when you read Wikipedia, and Wikimedia's own privacy policy applies to them.
- Cited sources (optional): only if you turn on source checks and click "✓ check" on a citation, WikiCheck downloads that cited web page to judge whether it backs the sentence. No cookies are sent. The cited site sees an ordinary visit from your IP address, as if you had opened the link. Citations are written by Wikipedia editors, and anyone can edit Wikipedia, so a citation can point at a site that records who visits it: check only citations you would be comfortable opening yourself. If that page can't be read, WikiCheck may also look the citation up on Europe PMC, OpenAlex (by DOI) and the Internet Archive's Wayback Machine (archive.org), sending only the citation's DOI, PubMed Central ID or URL. Those services also see your IP address. "Check all citations" does the same for every citation on the page you are reading.
- On-device AI model (optional, with source checks): the first time you check a citation, WikiCheck downloads a small open-source AI model that compares the meaning of sentences (all-MiniLM-L6-v2, about 23 MB, Apache 2.0) from Hugging Face (which sees your IP address for that download) and keeps it in the browser cache. WikiCheck always downloads the same fixed version and checks every file against a checksum built into the extension, so a changed file is never used. The model then runs entirely on your computer. Article text, sentences and sources are never sent to Hugging Face or anywhere else.

## Protection for your home or office network
Source checks download cited pages. To keep a link from sending WikiCheck to a device on your own network (a router, printer or intranet page), WikiCheck sets browser rules (Chrome's declarativeNetRequest) that block its own requests to private, loopback and link-local addresses, to local names without a dot, and to public names made to point at such addresses (like nip.io), including through redirects. A website could still point its own name at a private address, which an extension can't detect, but WikiCheck never sends cookies, only reads pages, and keeps what it reads on your computer. The rules apply only to WikiCheck's own requests, never to pages you browse, and nothing is logged or sent anywhere.

## What it stores on your device
- Your settings (mode, badge position, highlight options), in Chrome's sync storage. If you use Chrome Sync, Google copies these settings to your other devices; they contain nothing about what you read.
- Recent article scores, for up to 30 minutes, in Chrome's session storage, which is cleared when the browser closes.
- Source checks: the marks and summary for articles you checked (the 200 most recent articles), and the text of downloaded sources for 30 days, so reopening an article doesn't download them again. "Forget saved checks" in the toolbar popup deletes all of it. This stays on your computer and is never sent anywhere.
- A cached copy of Wikipedia's public list of perennial sources, refreshed weekly.

## Changes
If this policy changes, the new version will be posted at this address with a new date.

## Contact
Questions or concerns: open an issue at https://github.com/aohueijbrtgh/wikicheck/issues
