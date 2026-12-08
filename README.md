# foresight-gap

Measure how much of perfect-foresight battery revenue a day-ahead electricity price forecast captures, in EUR/MW, on your own machine.

`foresight-gap` is an open-source measuring instrument for 15-minute European day-ahead price forecasts (starting with Germany/Luxembourg, `DE-LU`). It solves an exact reference battery dispatch problem on forecast prices, settles the resulting physical schedule against realized day-ahead prices, and reports revenue capture with paired day-level bootstrap confidence intervals.

It is not a commercial dispatch optimizer and does not ship synthetic or mocked vendor curves. Every price curve in this repository is either measured (`Bundesnetzagentur | SMARD.de` via Fraunhofer ISE Energy-Charts), computed from an explicit baseline or local CSV, or cited in prose from a published study.

## Why revenue capture instead of MAE

Mean absolute error (MAE) weights a flat 50 EUR/MWh afternoon the same as a 740 EUR/MWh evening peak, and penalizes an additive bias that leaves battery charge/discharge ordering unchanged. On the real 2026 `DE-LU` snapshots committed in this repo (1 MW / 2 MWh, 90.25% RTE, 10 to 90% SoC, 1.5 cycles/day, `chargeSubsteps = 4`):

| Period (DE-LU 15-min) | Days | Max price | D-1 MAE | D-1 spread-weighted Spearman | D-1 capture (95% CI) | Remaining gap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Q1 2026 (`2026-01-01` to `2026-03-31`) | 90 | €429/MWh | €27.89/MWh | 0.722 | 77.4% (72.4 to 81.6%) | €3,336/MW |
| Sep 2026 spikes (`2026-09-01` to `2026-09-30`) | 30 | €740/MWh | €49.69/MWh | 0.860 | 88.6% (85.2 to 91.9%) | €1,252/MW |
| Nov-Dec 2026 (`2026-11-10` to `2026-12-07`) | 28 | €994/MWh | €67.21/MWh | 0.636 | 63.6% (51.1 to 73.4%) | €2,476/MW |

Comparing Q1 2026 to September 2026 illustrates the problem with MAE directly: D-1 persistence MAE nearly doubled in September (€49.69 vs €27.89/MWh), yet revenue capture rose from 77.4% to 88.6% because the daily peak-and-trough shape stayed much more predictable (spread-weighted Spearman 0.860 vs 0.722). In contrast, during Nov-Dec 2026 (including Monday `2026-12-07`, where D-1 left €485/MW on the table in one day), persistence capture dropped to 63.6%.

## Quickstart

Requires Node 22+ and `pnpm`.

```bash
pnpm install
pnpm test
pnpm dev
```

### Local CLI scorer

Score the built-in baselines or your own forecast CSV without leaving the terminal:

```bash
# Score D-1 persistence on Q1 2026 (default interactive lattice)
pnpm score -- --period q1-2026 --baseline d1

# Score at finer lattice resolution (delta = 0.025 MWh, N = 64 SoC levels)
pnpm score -- --period q1-2026 --baseline d1 --delta 0.025

# Export a 15-minute timestamp template for September 2026
pnpm score -- --period sep-2026 --template sep-template.csv

# Score a local forecast CSV and emit JSON
pnpm score -- --period sep-2026 --csv path/to/forecast.csv --json
```

Supported CSV formats:

1. Timestamp + price (recommended, UTC ISO-8601 or Unix seconds/milliseconds):
   ```csv
   timestamp_utc,forecast_eur_mwh
   2026-01-01T00:00:00.000Z,64.20
   ```
2. Local delivery date + interval index (`0..95` or `1..96`, automatically detected):
   ```csv
   date,interval,forecast_eur_mwh
   2026-01-01,0,64.20
   ```

Comma, semicolon, and tab delimiters are accepted. Incomplete days are excluded with an explicit warning rather than zero-filled.

### Local privacy guarantee

Trading desks will not upload proprietary price forecasts to a third-party server. The Vite production build injects a strict Content Security Policy into `dist/index.html`:

```text
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none';
```

With `connect-src 'none'`, the browser blocks all `fetch`, `XHR`, and WebSocket calls from the built app. CSV files are parsed and scored entirely in client memory.

## Reference battery model

Each delivery day in `Europe/Berlin` local time has `T` 15-minute market time units (`T = 96` on normal days, `T = 92` on spring DST days such as `2026-03-29`, `T = 100` on autumn DST days).

Given power `P` (MW), duration `H` (hours), nameplate capacity `E_nom = P * H` (MWh), usable window `[socMin, socMax]` (`E_use = E_nom * (socMax - socMin)`), round-trip efficiency `RTE` (`eta = sqrt(RTE)` one-way), daily cycle cap `C_max`, and stored-energy grid step `delta` (MWh):

- State at interval `t`: `(i, j)` where `i in {0..N}` is stored energy above `socMin` in units of `delta`, and `j in {0..J}` is cumulative discharged stored energy today in units of `delta`.
- Action at interval `t`: a single integer `k in {-kd..+kc}`:
  - Idle (`k = 0`): reward `0`, next state `(i, j)`.
  - Charge (`k > 0`, `i + k <= N`): grid import `k * delta / eta` MWh, reward `-p_t * k * delta / eta`, next state `(i + k, j)`.
  - Discharge (`k < 0`, `m = -k`, `i >= m`, `j + m <= J`): grid export `m * delta * eta` MWh, reward `+p_t * m * delta * eta`, next state `(i - m, j + m)`.
- Boundary conditions: start each day at `(i = 0, j = 0)` (`socMin`) with terminal value `V_T(i, j) = 0` (end-of-day SoC unconstrained).
- Settlement: solve the backward DP on the **forecast** price vector `f` to obtain the deterministic day-ahead action schedule `k*(f)`, then settle that exact physical dispatch against the **actual** cleared price vector `a`.

### Why lattice DP instead of LP or a greedy heuristic

- A naive LP relaxation with separate charge and discharge variables (`c_t, d_t >= 0`) can charge and discharge simultaneously inside the same negative-price interval to burn energy through round-trip losses. Selecting one signed action `k` per interval prevents simultaneous charge/discharge by construction while still allowing physically feasible multi-interval cycling up to `C_max` when consecutive prices are negative.
- A greedy top-k / bottom-k price heuristic ignores state-of-charge coupling across morning and evening peaks. Backward DP finds the exact optimum on the lattice and handles arbitrary daily length `T` without hardcoding 96 intervals.
- Interactive UI runs use `chargeSubsteps = 4` (`delta = P * dt * eta / 4`) so full-power charging is an exact integer step and 90 days solve in ~150 ms in V8. The CLI accepts `--delta 0.025` (`N = 64, J = 96`) for finer discretization. Capture ratios agree closely across both resolutions (77.4% at `chargeSubsteps = 4` vs 77.5% at `delta = 0.025 MWh` for Q1 2026 D-1 persistence).

## Metrics and uncertainty

- **Capture ratio:** `sum_d(rev_forecast_d) / sum_d(rev_perfect_d)` (ratio of period sums, never the unweighted mean of daily ratios).
- **Spread-weighted Spearman:** Because public write-ups do not publish their exact weighting formula, we define it explicitly as:
  ```text
  rho_sw = sum_d(w_d * rho_d) / sum_d(w_d),   where w_d = max(a_d) - min(a_d)
  ```
  and `rho_d` is the tie-adjusted Spearman rank correlation between forecast `f_d` and actual `a_d` on day `d`. Days with zero price variance are excluded from numerator and denominator.
- **Paired day-level bootstrap (95% CI):** Resamples whole delivery days with replacement (deterministic Mulberry32 PRNG, 2,000 draws in CLI, 1,000 in browser), preserving within-day autocorrelation and pairing forecast, perfect foresight, and D-1 persistence on identical day draws.
- **Leakage-free baselines:** `D-1` and `D-7` persistence read strictly prior calendar days from the committed lookback buffer (`d - 1` or `d - 7`) and align Europe/Berlin wall-clock hours across DST transitions (`96 -> 92` drops local `02:00-03:00`; `92 -> 96` bridges `01:45` to `03:00`).

## Published benchmark bracket

Public commercial studies do not disclose every dispatch convention (exact cycle basis, hourly vs. 15-minute settlement, bid rejection mechanics, or end-of-day SoC rule). Rather than claiming exact reproduction or plotting third-party numbers on our euro axis, we cite them separately and show how our independent DP brackets the Q1 2026 euro totals:

| Source (Q1 2026 DE-LU, 2h, 95% one-way eff., 10-90% SoC, 1.5 cyc/d) | Perfect foresight | D-1 persistence | D-1 capture |
| --- | ---: | ---: | ---: |
| This repo, 15-min lattice DP (`chargeSubsteps = 4`, interactive default) | €14,775/MW | €11,439/MW | 77.4% |
| This repo, 15-min lattice DP (`delta = 0.025 MWh`, CLI `--delta 0.025`) | €15,166/MW | €11,755/MW | 77.5% |
| Re-Twin Energy x Electricity Maps case study (published, accessed 2026-12-08) | €13,914/MW | €10,904/MW | 78.4% |

Cited studies:

- **Re-Twin Energy x Electricity Maps (Q1 2026, DE day-ahead):** Published €10,904/MW (78.4%) for previous-day persistence, €11,628/MW (83.6%) for Re-Twin's own forecast, €12,163/MW (87.4%, +€535/MW) for Electricity Maps GridCast, and €13,914/MW for perfect foresight. [Case study](https://www.electricitymaps.com/resources/case-studies/re-twin-energy-measures-how-much-a-better-day-ahead-forecast-is-worth-to-a-battery) (accessed 2026-12-08).
- **FlexUp x Electricity Maps (Oct 2025 to Jun 2026, DE day-ahead):** 1 MW / 2 MWh, 85% RTE with realistic bid rejection; published 90.7% revenue capture for GridCast (+€4,860/MW above naive persistence, 97.1% fill rate) and highlighted spread-weighted Spearman over MAE. [Publication](https://www.electricitymaps.com/resources/publications/bess-forecast-accuracy-day-ahead-revenue-capture) (accessed 2026-12-08).

## Plugging in a commercial forecast API

Evaluating a commercial day-ahead forecast (such as Electricity Maps GridCast via a historical forecast endpoint filtered to gate closure, e.g. `/forecasts/past?lastIssuedBefore=<D-1 12:00 CET>`) requires credentials and must enforce strict vintage timing so post-auction updates never leak into the backtest. Export the pre-gate-closure 15-minute curve as a two-column CSV (`timestamp_utc,forecast_eur_mwh`) and run it locally through the web dropzone or `pnpm score -- --csv`.

## Data provenance and attribution

All measured price snapshots in `src/data/snapshots/` were fetched via the [Fraunhofer ISE Energy-Charts API](https://api.energy-charts.info/) (`bzn=DE-LU`, 15-minute day-ahead auction prices) and carry SHA-256 hashes in [`src/data/provenance.json`](src/data/provenance.json).

- **Upstream source:** `Bundesnetzagentur | SMARD.de`
- **License for measured price data:** [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (`Bundesnetzagentur | SMARD.de`)
- **Refresh script:** `pnpm fetch-prices` (throttled with backoff for Energy-Charts rate limits)

## Tests

```bash
pnpm typecheck
pnpm test
pnpm build
```

Test coverage includes closed-form analytical cycles, negative-price single-interval exclusivity and cycle capping, golden Q1 2026 euro verification, `fast-check` property invariants (SoC/power/cycle feasibility, perfect-foresight dominance, nested-lattice monotonicity, positive price homogeneity), DST transitions (92-interval and 100-interval days), Spearman ties, paired bootstrap determinism, CSV round-tripping, CLI execution, and production CSP injection.

## License and non-affiliation

Code is released under the [MIT License](LICENSE). Measured price snapshots are attributed to `Bundesnetzagentur | SMARD.de` under CC BY 4.0 via Fraunhofer ISE Energy-Charts.

This is an independent open-source project. It is not affiliated with, sponsored by, or endorsed by Electricity Maps, Re-Twin Energy, FlexUp, or Fraunhofer ISE.
