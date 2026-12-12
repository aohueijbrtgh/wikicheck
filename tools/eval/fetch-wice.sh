#!/bin/sh
# Downloads the WiCE dataset (Kamoi et al., EMNLP 2023: real Wikipedia sentences, the text of the pages
# they cite, and human labels: supported / partially_supported / not_supported) into tools/eval/data/.
# The data isn't stored in this repo: the source texts come from Common Crawl and aren't ours to share.
# Annotations: ODC-BY. Wikipedia text: CC BY-SA. https://github.com/ryokamoi/wice
set -e
cd "$(dirname "$0")"
mkdir -p data
for s in dev test; do
  curl -sSfL -o "data/$s.jsonl" "https://raw.githubusercontent.com/ryokamoi/wice/main/data/entailment_retrieval/claim/$s.jsonl"
done
wc -l data/*.jsonl
