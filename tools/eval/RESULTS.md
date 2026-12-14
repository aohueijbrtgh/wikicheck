# Source check on WiCE (2026-12-12, WikiCheck 2.6.3)

Labelled test set: [WiCE](https://github.com/ryokamoi/wice) (Kamoi et al., EMNLP 2023), dev + test, 707 real Wikipedia
sentences with the text of the page they cite, labelled by people as supported (226), partially supported (406) or
not supported (75). The not-supported ones are hard cases: same topic, mostly the same words, but the source doesn't
back the sentence. Run with `node tools/eval/wice-eval.mjs` (see the header of that file).

Verdicts: good = Supported, mid = Partly supported or Matches except a figure or the date, bad = Not confirmed,
unk = too little to judge, skip = source not judgeable (not English etc.).

## Baseline: word match plus on-device model, top 6 passages (what ships)

| Human label | n | good | mid | bad | unk | skip |
|---|---|---|---|---|---|---|
| supported | 226 | 68.6% | 22.1% | 8.8% | 0.4% | 0.0% |
| partially supported | 406 | 41.9% | 40.6% | 15.5% | 2.0% | 0.0% |
| not supported | 75 | 22.7% | 14.7% | 50.7% | 10.7% | 1.3% |

- Supported sentences called Supported: 68.6% (Supported or Partly: 90.7%).
- Not-supported sentences called Supported: 23.0% (Supported or Partly: 37.8%).
- Word match only (no model): 61.1% and 10.8%.

## Show the model the top 20 passages instead of 6

Supported called Supported 69.9% (+1.3), not supported called Supported 21.6% (-1.4); 26 of 707 verdicts change,
mostly for the better, and it takes about twice as long. Too small to count as a real gain: not shipped.

## Support spread over several citations

175 sentences whose supporting sentences sit far apart in the source, with the source cut between them and passed as
two citations (`--spread`). Supported verdicts went up, not down (supported: 40 to 45 of 71), because each part of the
sentence is already judged against every cited source and the best one counts. No change needed.

## Stricter "Supported" threshold (0.70 since 2.11.3)

Share of sentences whose combined score reaches the threshold (before figure checks):

| threshold | supported | partially supported | not supported |
|---|---|---|---|
| 0.64 (until 2.11.2) | 81% | 65% | 23% |
| 0.70 (current) | 70% | 48% | 12% |
| 0.75 | 56% | 32% | 8% |
| 0.80 | 40% | 16% | 1% |

### Rerun after the change (2026-12-14, WikiCheck 2.11.3)

Full verdicts, same 707 sentences, top 6 passages, before (0.64) and after (0.70):

| Human label | good | mid | bad | unk | skip |
|---|---|---|---|---|---|
| supported, 0.64 | 67.7% | 23.0% | 8.8% | 0.4% | 0.0% |
| supported, 0.70 | 57.5% | 32.7% | 8.8% | 0.9% | 0.0% |
| partially supported, 0.64 | 38.7% | 43.1% | 16.3% | 2.0% | 0.0% |
| partially supported, 0.70 | 29.3% | 52.0% | 16.5% | 2.2% | 0.0% |
| not supported, 0.64 | 22.7% | 14.7% | 50.7% | 10.7% | 1.3% |
| not supported, 0.70 | 12.0% | 25.3% | 50.7% | 10.7% | 1.3% |

- Not-supported sentences called Supported: 23.0% to 12.2%.
- Supported sentences called Supported: 67.7% to 57.5%; the rest moved to Partly, so Supported or Partly stays about the same (90.7% to 90.3%).
- "Not confirmed" verdicts barely change: the stricter line only moves sentences between Supported and Partly.
