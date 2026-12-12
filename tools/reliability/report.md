# Reliability model fit

Outcome: the article showed vandalism (a reverted edit by an anonymous or temporary account, or one reverted by ClueBot NG or with a revert summary mentioning vandalism) for at least 3 hours in total during the 30 days after T0. Counting every reverted edit, including disputes between registered editors, 13.5% of snapshots would qualify, against 6.4% for vandalism only.

- Data: 18609 snapshots of 4759 articles (random articles plus the most-viewed ones).
- Train: 17391 snapshots of 3545 articles at T0 2025-08-01, 2025-11-01, 2026-02-01, 2026-05-01, 2026-08-01; 6.5% had the outcome.
- Test: 1218 snapshots of 1214 other articles at T0 2026-10-01; 5.0% had the outcome.

## Chosen model

Phase 1 (current signals): current six (adds protection, watchers), L2 penalty 0.01.
Phase 2 signals kept (cross-validated AUC gain): none. Revert risk was a candidate.
Final features: hits, exposure, activity, anon, protected, watchers.
Weights per standard deviation: hits 0.12, exposure 0.32, activity 0.93, anon 0.46, protected -0.67, watchers 0.24.

## Cross-validated AUC on training articles

| Feature set | λ=0.01 | λ=0.1 | λ=1 | λ=10 |
|---|---|---|---|---|
| history, activity, anonymous share | 0.899 | 0.899 | 0.899 | 0.899 |
| current six (adds protection, watchers) | 0.912 | 0.912 | 0.912 | 0.912 |
| history, activity | 0.881 | 0.881 | 0.881 | 0.882 |
| all signals | 0.917 | 0.917 | 0.917 | 0.917 |

## Held-out test

| | Previous model | Phase 1 refit | Final model |
|---|---|---|---|
| AUC | 0.875 | 0.927 | 0.927 |
| AUC, random articles | 0.971 | 0.969 | 0.969 |
| AUC, most-viewed articles | 0.663 | 0.813 | 0.813 |
| Brier score (lower is better) | 0.0503 | 0.0367 | 0.0367 |
| Calibration error, ECE (lower is better) | 4.0% | 1.0% | 1.0% |
| Average predicted vs actual | 6.3% vs 5.0% | 6.0% vs 5.0% | 6.0% vs 5.0% |

Test AUC of each feature set (best λ): history, activity, anonymous share 0.924; current six (adds protection, watchers) 0.927; history, activity 0.914; all signals 0.941.

### Calibration, new model (test, by tenth of predicted risk)

| Tenth | Predicted | Actual |
|---|---|---|
| 1 | 0.5% | 0.0% |
| 2 | 0.6% | 0.0% |
| 3 | 0.7% | 0.0% |
| 4 | 0.8% | 0.0% |
| 5 | 1.0% | 0.0% |
| 6 | 1.3% | 0.8% |
| 7 | 2.3% | 2.5% |
| 8 | 5.2% | 3.3% |
| 9 | 12.6% | 11.5% |
| 10 | 34.8% | 32.0% |

### Calibration, previous model

| Tenth | Predicted | Actual |
|---|---|---|
| 1 | 0.6% | 0.0% |
| 2 | 0.7% | 0.0% |
| 3 | 0.8% | 0.0% |
| 4 | 0.8% | 0.0% |
| 5 | 0.9% | 0.0% |
| 6 | 1.0% | 1.7% |
| 7 | 2.3% | 2.5% |
| 8 | 5.6% | 4.1% |
| 9 | 12.6% | 25.4% |
| 10 | 37.8% | 16.4% |
