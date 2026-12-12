// Fits the Reliability model on data.csv and writes ../../reliability-model.js and report.md.
//   node tools/reliability/fit.mjs
// Logistic regression with a small L2 penalty, fitted with Newton's method (no dependencies). The penalty and the
// feature set are chosen by 5-fold cross-validation on the training articles only (folds by article); the held-out
// test set (a later snapshot of other articles) is used once, at the end, to report AUC and calibration.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DIR = path.dirname(new URL(import.meta.url).pathname);
// Outcome: the article showed vandalism (see collect.mjs) for at least 3 hours in total in the 30 days after T0.
// LABEL=all uses every reverted edit instead, including content disputes between registered editors.
const LABEL_HOURS = 3;
const LABEL_COL = process.env.LABEL === 'all' ? 'hours' : 'vandalHours';
// Candidate sets, simplest first. Protection and watchers are confounded (pages get protected and watched because
// they are attacked), so they are kept only if they clearly help on articles the model was not fitted on.
const SETS = {
  'history, activity, anonymous share': ['hits', 'exposure', 'activity', 'anon'],
  'current six (adds protection, watchers)': ['hits', 'exposure', 'activity', 'anon', 'protected', 'watchers'],
  'history, activity': ['hits', 'exposure', 'activity']
};
// Shown in the report only, as a preview of what extra history signals could add (phase 2).
const PHASE1 = ['hits', 'exposure', 'activity', 'anon'];
const CANDIDATES = ['spike', 'views', 'protExpired', 'living', 'trend', 'fixMinutes', 'rrMean', 'hits30', 'revertShare', 'quietDays', 'size', 'anon30'];
const PREVIEW = { 'all signals': [...PHASE1, 'protected', 'watchers', ...CANDIDATES] };
const LAMBDAS = [0.01, 0.1, 1, 10];
const OLD = { features: SETS['current six (adds protection, watchers)'], mean: [0.143, 0.261, 0.731, 0.085, 0.087, 2.282], sd: [0.315, 0.474, 0.807, 0.15, 0.282, 2.655], weights: [0.29, 0.07, 0.38, -0.14, 0.29, 0.2], intercept: -4.16 };

function readCsv(file) {
  const [head, ...lines] = fs.readFileSync(file, 'utf8').trim().split('\n');
  const cols = head.split(',');
  return lines.map((l) => {
    const m = l.match(/^("(?:[^"\\]|\\.)*"),(.*)$/);
    const vals = [JSON.parse(m[1]), ...m[2].split(',')];
    const r = Object.fromEntries(cols.map((c, i) => [c, i < 4 ? vals[i] : Number(vals[i])]));
    r.y = r[LABEL_COL] >= LABEL_HOURS ? 1 : 0;
    r.yAll = r.hours >= LABEL_HOURS ? 1 : 0;
    return r;
  });
}

const sigmoid = (z) => 1 / (1 + Math.exp(-z));
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

function fit(rows, feats, lambda) {
  const mean = feats.map((f) => rows.reduce((s, r) => s + r[f], 0) / rows.length);
  const sd = feats.map((f, k) => Math.sqrt(rows.reduce((s, r) => s + (r[f] - mean[k]) ** 2, 0) / rows.length) || 1);
  const X = rows.map((r) => [1, ...feats.map((f, k) => (r[f] - mean[k]) / sd[k])]);
  const p = feats.length + 1;
  let b = new Array(p).fill(0);
  for (let it = 0; it < 50; it++) {
    const g = new Array(p).fill(0);
    const H = Array.from({ length: p }, () => new Array(p).fill(0));
    rows.forEach((r, i) => {
      const x = X[i];
      const mu = sigmoid(x.reduce((s, v, k) => s + v * b[k], 0));
      const w = mu * (1 - mu);
      for (let a = 0; a < p; a++) {
        g[a] += (r.y - mu) * x[a];
        for (let c = 0; c < p; c++) H[a][c] += w * x[a] * x[c];
      }
    });
    for (let a = 1; a < p; a++) { g[a] -= lambda * b[a]; H[a][a] += lambda; }
    const step = solve(H, g);
    b = b.map((v, k) => v + step[k]);
    if (Math.max(...step.map(Math.abs)) < 1e-8) break;
  }
  return { features: feats, mean, sd, weights: b.slice(1), intercept: b[0] };
}

const predict = (m, r) => sigmoid(m.intercept + m.features.reduce((s, f, k) => s + m.weights[k] * (r[f] - m.mean[k]) / m.sd[k], 0));

function auc(ys, ps) {
  const idx = ps.map((_, i) => i).sort((a, b) => ps[a] - ps[b]);
  let sumPos = 0, nPos = 0;
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && ps[idx[j + 1]] === ps[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) if (ys[idx[k]]) { sumPos += avg; nPos++; }
    i = j + 1;
  }
  return (sumPos - (nPos * (nPos + 1)) / 2) / (nPos * (idx.length - nPos));
}

function evaluate(m, rows) {
  const ys = rows.map((r) => r.y);
  const ps = rows.map((r) => predict(m, r));
  const order = ps.map((_, i) => i).sort((a, b) => ps[a] - ps[b]);
  const bins = [];
  for (let b = 0; b < 10; b++) {
    const ids = order.slice(Math.floor((b * order.length) / 10), Math.floor(((b + 1) * order.length) / 10));
    bins.push({ n: ids.length, predicted: ids.reduce((s, i) => s + ps[i], 0) / ids.length, observed: ids.reduce((s, i) => s + ys[i], 0) / ids.length });
  }
  return {
    n: rows.length,
    rate: ys.reduce((a, b) => a + b, 0) / ys.length,
    auc: auc(ys, ps),
    brier: ps.reduce((s, p, i) => s + (p - ys[i]) ** 2, 0) / ps.length,
    ece: bins.reduce((s, b) => s + (b.n / ps.length) * Math.abs(b.predicted - b.observed), 0),
    meanPredicted: ps.reduce((a, b) => a + b, 0) / ps.length,
    bins
  };
}

const fold = (title) => crypto.createHash('md5').update(title).digest()[0] % 5;
function cvAuc(rows, feats, lambda) {
  const ys = [], ps = [];
  for (let k = 0; k < 5; k++) {
    const m = fit(rows.filter((r) => fold(r.title) !== k), feats, lambda);
    for (const r of rows.filter((r) => fold(r.title) === k)) { ys.push(r.y); ps.push(predict(m, r)); }
  }
  return auc(ys, ps);
}

const rows = readCsv(path.join(DIR, 'data.csv'));
const train = rows.filter((r) => r.split === 'train');
const test = rows.filter((r) => r.split === 'test');
const cv = [];
for (const [name, feats] of Object.entries({ ...SETS, ...PREVIEW })) for (const l of LAMBDAS) cv.push({ name, feats, lambda: l, auc: cvAuc(train, feats, l), preview: !!PREVIEW[name] });
const eligible = cv.filter((c) => !c.preview);
const best = Math.max(...eligible.map((c) => c.auc));
const chosen = eligible.find((c) => c.auc >= best - 0.005); // simplest set within 0.005 of the best
const phase1 = fit(train, chosen.feats, chosen.lambda);
// Phase 2: forward selection of the extra signals on top of the phase 1 set. A signal is kept only if it raises the
// cross-validated AUC on training articles by at least 0.003. Revert risk is left out if too few edits got a score.
const cov = fs.existsSync(path.join(DIR, 'coverage.json')) ? JSON.parse(fs.readFileSync(path.join(DIR, 'coverage.json'), 'utf8')) : null;
const rrUsable = cov && cov.rrCalls && cov.rrOk / cov.rrCalls >= 0.9;
let feats = [...chosen.feats];
let featAuc = chosen.auc;
const steps = [];
for (;;) {
  const tries = CANDIDATES.filter((c) => !feats.includes(c) && (c !== 'rrMean' || rrUsable)).map((c) => ({ c, auc: cvAuc(train, [...feats, c], chosen.lambda) }));
  const bestTry = tries.sort((a, b) => b.auc - a.auc)[0];
  if (!bestTry || bestTry.auc - featAuc < 0.003) break;
  steps.push({ ...bestTry, gain: bestTry.auc - featAuc });
  feats.push(bestTry.c);
  featAuc = bestTry.auc;
}
const model = fit(train, feats, chosen.lambda);
const res = { old: evaluate(OLD, test), phase1: evaluate(phase1, test), new: evaluate(model, test) };
const bySource = Object.fromEntries(['random', 'top'].map((s) => [s, Object.fromEntries([['old', OLD], ['phase1', phase1], ['new', model]].map(([k, m]) => [k, evaluate(m, test.filter((r) => r.source === s))]))]));
const alt = Object.fromEntries(Object.entries({ ...SETS, ...PREVIEW }).map(([n, f]) => {
  const lam = cv.filter((c) => c.name === n).sort((a, b) => b.auc - a.auc)[0].lambda;
  return [n, evaluate(fit(train, f, lam), test).auc];
}));

const r4 = (v) => +v.toFixed(4);
const nArt = (rs) => new Set(rs.map((r) => r.title)).size;
const t0s = [...new Set(train.map((r) => r.t0))].sort();
fs.writeFileSync(path.join(DIR, '../../reliability-model.js'), `// Generated by tools/reliability/fit.mjs. Do not edit by hand: rerun the fit instead (see tools/reliability/report.md).
// Trained on ${train.length} snapshots of ${nArt(train)} English Wikipedia articles (T0 ${t0s[0]} to ${t0s[t0s.length - 1]}).
// Held-out test: ${test.length} other articles at ${test[0]?.t0}. Test AUC ${res.new.auc.toFixed(3)} (previous model ${res.old.auc.toFixed(3)}).
export const RELIABILITY_MODEL = {
  features: ${JSON.stringify(model.features)},
  mean: ${JSON.stringify(model.mean.map(r4))},
  sd: ${JSON.stringify(model.sd.map(r4))},
  weights: ${JSON.stringify(model.weights.map(r4))},
  intercept: ${r4(model.intercept)},
  trainedOn: ${nArt(rows)},
  testAuc: ${r4(res.new.auc)}
};
`);

const pct = (v) => (v * 100).toFixed(1) + '%';
const table = (e) => e.bins.map((b, i) => `| ${i + 1} | ${pct(b.predicted)} | ${pct(b.observed)} |`).join('\n');
const report = `# Reliability model fit

Outcome: the article showed ${LABEL_COL === 'hours' ? 'content that was later reverted' : 'vandalism (a reverted edit by an anonymous or temporary account, or one reverted by ClueBot NG or with a revert summary mentioning vandalism)'} for at least ${LABEL_HOURS} hours in total during the 30 days after T0. ${LABEL_COL === 'hours' ? '' : `Counting every reverted edit, including disputes between registered editors, ${(rows.filter((r) => r.yAll).length / rows.length * 100).toFixed(1)}% of snapshots would qualify, against ${(rows.filter((r) => r.y).length / rows.length * 100).toFixed(1)}% for vandalism only.`}

- Data: ${rows.length} snapshots of ${nArt(rows)} articles (random articles plus the most-viewed ones)${cov && cov.articlesDone < cov.articles ? `; partial run, ${cov.articlesDone} of ${cov.articles} articles collected before the time limit` : ''}.
- Train: ${train.length} snapshots of ${nArt(train)} articles at T0 ${t0s.join(', ')}; ${pct(train.filter((r) => r.y).length / train.length)} had the outcome.
- Test: ${test.length} snapshots of ${nArt(test)} other articles at T0 ${test[0]?.t0}; ${pct(res.new.rate)} had the outcome.

## Chosen model

Phase 1 (current signals): ${chosen.name}, L2 penalty ${chosen.lambda}.
Phase 2 signals kept (cross-validated AUC gain): ${steps.length ? steps.map((x) => `${x.c} +${x.gain.toFixed(3)}`).join(', ') : 'none'}. Revert risk ${rrUsable ? 'was a candidate' : `was not a candidate (scored ${cov ? cov.rrOk + ' of ' + cov.rrCalls : 'no'} edits)`}.
Final features: ${model.features.join(', ')}.
Weights per standard deviation: ${model.features.map((f, k) => `${f} ${model.weights[k].toFixed(2)}`).join(', ')}.

## Cross-validated AUC on training articles

| Feature set | ${LAMBDAS.map((l) => 'λ=' + l).join(' | ')} |
|---|${LAMBDAS.map(() => '---').join('|')}|
${Object.keys({ ...SETS, ...PREVIEW }).map((n) => `| ${n} | ${LAMBDAS.map((l) => cv.find((c) => c.name === n && c.lambda === l).auc.toFixed(3)).join(' | ')} |`).join('\n')}

## Held-out test

| | Previous model | Phase 1 refit | Final model |
|---|---|---|---|
| AUC | ${res.old.auc.toFixed(3)} | ${res.phase1.auc.toFixed(3)} | ${res.new.auc.toFixed(3)} |
| AUC, random articles | ${bySource.random.old.auc.toFixed(3)} | ${bySource.random.phase1.auc.toFixed(3)} | ${bySource.random.new.auc.toFixed(3)} |
| AUC, most-viewed articles | ${bySource.top.old.auc.toFixed(3)} | ${bySource.top.phase1.auc.toFixed(3)} | ${bySource.top.new.auc.toFixed(3)} |
| Brier score (lower is better) | ${res.old.brier.toFixed(4)} | ${res.phase1.brier.toFixed(4)} | ${res.new.brier.toFixed(4)} |
| Calibration error, ECE (lower is better) | ${pct(res.old.ece)} | ${pct(res.phase1.ece)} | ${pct(res.new.ece)} |
| Average predicted vs actual | ${pct(res.old.meanPredicted)} vs ${pct(res.old.rate)} | ${pct(res.phase1.meanPredicted)} vs ${pct(res.phase1.rate)} | ${pct(res.new.meanPredicted)} vs ${pct(res.new.rate)} |

Test AUC of each feature set (best λ): ${Object.entries(alt).map(([n, a]) => `${n} ${a.toFixed(3)}`).join('; ')}.

### Calibration, new model (test, by tenth of predicted risk)

| Tenth | Predicted | Actual |
|---|---|---|
${table(res.new)}

### Calibration, previous model

| Tenth | Predicted | Actual |
|---|---|---|
${table(res.old)}
`;
fs.writeFileSync(path.join(DIR, 'report.md'), report);
console.log(report);
