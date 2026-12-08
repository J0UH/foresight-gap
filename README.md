# foresight-gap

Measure how much of perfect-foresight battery revenue a day-ahead electricity price forecast captures, in EUR/MW, on your own machine.

**Live app:** [j0uh.github.io/foresight-gap](https://j0uh.github.io/foresight-gap/) (runs 100% client-side under `Content-Security-Policy: connect-src 'none'`)

`foresight-gap` is an open-source measuring instrument for 15-minute European day-ahead price forecasts (starting with Germany/Luxembourg, `DE-LU`). It solves a reference battery dispatch dynamic program on forecast prices, settles the resulting physical schedule against realized day-ahead prices, and reports revenue capture with paired day-level bootstrap confidence intervals.

It is not a commercial dispatch optimizer and does not ship synthetic or mocked vendor curves. Every price curve in this repository is either measured (`Bundesnetzagentur | SMARD.de` via Fraunhofer ISE Energy-Charts), computed from an explicit baseline or local CSV, or cited in prose from a published study.

![foresight-gap interface showing Q1 2026 DE-LU daily capture strip and 15-minute dispatch detail](docs/screenshot.png)

## Why revenue capture instead of MAE

Mean absolute error (MAE) weights a flat 50 EUR/MWh afternoon the same as a 740 EUR/MWh evening peak, and penalizes an additive bias that leaves battery charge/discharge ordering unchanged. On the real 2026 `DE-LU` snapshots committed in this repo (1 MW / 2 MWh, 90.25% RTE, 10 to 90% SoC, 1.5 cycles/day, `chargeSubsteps = 4`):

| Period (DE-LU 15-min) | Days | Max price | D-1 MAE | D-1 spread-weighted Spearman | D-1 capture (95% CI) | Remaining gap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Q1 2026 (`2026-01-01` to `2026-03-31`) | 90 | €429/MWh | €27.89/MWh | 0.722 | 77.4% (72.4 to 81.6%) | €3,336/MW |
| Sep 2026 (`2026-09-01` to `2026-09-30`) | 30 | €740/MWh | €49.69/MWh | 0.860 | 88.6% (85.2 to 91.9%) | €1,252/MW |
| Nov-Dec 2026 (`2026-11-10` to `2026-12-07`) | 28 | €994/MWh | €67.21/MWh | 0.636 | 63.6% (51.1 to 73.4%) | €2,476/MW |

Comparing Q1 2026 to September 2026 illustrates the problem with MAE directly: D-1 persistence MAE rose 1.78x in September (€49.69 vs €27.89/MWh), yet revenue capture rose from 77.4% to 88.6% because the daily peak-and-trough shape stayed much more predictable (spread-weighted Spearman 0.860 vs 0.722). In contrast, during Nov-Dec 2026 (including Monday `2026-12-07`, where D-1 left €485/MW on the table in one day), persistence capture dropped to 63.6%.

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

1. Timestamp + price (recommended, UTC ISO-8601 or Unix seconds/milliseconds; ISO strings without a `Z` or offset are interpreted as UTC with a warning):
   ```csv
   timestamp_utc,forecast_eur_mwh
   2026-01-01T00:00:00.000Z,64.20
   ```
2. Local delivery date + interval index (`0..95` or `1..96`, automatically detected):
   ```csv
   date,interval,forecast_eur_mwh
   2026-01-01,0,64.20
   ```

Comma, semicolon (including European decimal commas), and tab delimiters are accepted. Incomplete days are excluded with an explicit warning rather than zero-filled.

### Local privacy guarantee

Trading desks will not upload proprietary price forecasts to a third-party server. The Vite production build injects a strict Content Security Policy as the first tag in `dist/index.html`:

```text
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none';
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
- Settlement: solve the backward DP exact on the lattice using the **forecast** price vector `f` to obtain the deterministic day-ahead schedule `k*(f)`, then settle that exact physical dispatch against the **actual** cleared price vector `a`.

### Lattice discretization, tie-breaking, and performance

- **No simultaneous charge/discharge:** Selecting one signed action `k` per interval prevents the negative-price simultaneous charge/discharge artifact of naive LP relaxations, while still allowing physically feasible multi-interval cycling up to `C_max` when consecutive intervals are negative.
- **Discretization effect on raw euros vs. capture ratios:** Because `socLevels`, `maxThroughputSteps`, and `maxDischargeSteps` use integer `floor`, the default interactive lattice (`chargeSubsteps = 4`, `delta = P * dt * eta / 4`) slightly truncates usable capacity (~96.5% on 2h) and caps grid export per interval at `RTE * P` (0.90 MW on 90.25% RTE). On Q1 2026, default interactive perfect foresight is €14,775/MW against €15,166/MW at `--delta 0.025` and €15,293/MW at `--delta 0.0125` (-3.4%). Capture ratios stay within ~0.2 percentage points across resolutions (77.4% at `chargeSubsteps = 4`, 77.5% at `delta = 0.025`, 77.2% at `delta = 0.0125`). Use `--delta 0.025` or `--delta 0.0125` in the CLI when raw euro sensitivity across RTE values matters.
- **Tie-breaking for flat forecasts:** Strict `>` in the backward pass breaks exact ties in favor of idling now (acting as late as possible within a flat block). For genuinely 15-minute forecasts this is negligible; for hourly-flat forecasts repeated across four quarter-hours, the CSV parser emits an explicit warning because flat-block tie resolution affects realized settlement.
- **Runtime:** On Q1 2026 (90 days), one 90-day solve at `chargeSubsteps = 4` takes ~150 ms in V8 (~0.5 s for cold evaluation of perfect foresight + baseline). For 4h interactive browser runs, the UI uses `chargeSubsteps = 2` so worst-case 4h / 2-cycle / 0-100% specs stay responsive (~1 s instead of ~4.5 s, with <0.1 pp effect on capture ratio).

## Metrics and uncertainty

- **Capture ratio:** `sum_d(rev_forecast_d) / sum_d(rev_perfect_d)` (ratio of period sums, never the unweighted mean of daily ratios).
- **Spread-weighted Spearman:** Because public write-ups do not publish their exact weighting formula, we define it explicitly as:
  ```text
  rho_sw = sum_d(w_d * rho_d) / sum_d(w_d),   where w_d = max(a_d) - min(a_d)
  ```
  and `rho_d` is the tie-adjusted Spearman rank correlation between forecast `f_d` and actual `a_d` on day `d`. Days with zero price variance are excluded from numerator and denominator.
- **Paired day-level bootstrap (95% CI):** Resamples whole delivery days with replacement (deterministic Mulberry32 PRNG, 2,000 draws in both UI and CLI), preserving within-day autocorrelation and pairing forecast, perfect foresight, and D-1 persistence on identical day draws. Note that iid day resampling does not model multi-day weather-regime persistence, so true uncertainty across correlated multi-day cold snaps or wind droughts is wider than an iid day interval.
- **Leakage-free baselines:** `D-1` and `D-7` persistence read strictly prior calendar days from the committed lookback buffer (`d - 1` or `d - 7`) and align Europe/Berlin wall-clock hours across DST transitions (`96 -> 92` drops local `02:00-03:00`; `92 -> 96` bridges `01:45` to `03:00`).

## Published context (cited separately)

Public commercial studies do not disclose every dispatch convention (exact cycle counting basis, bid rejection mechanics, or end-of-day SoC rule). Rather than claiming exact reproduction or plotting third-party numbers on our computed euro axis, we cite them separately below:

| Source (Q1 2026 DE-LU, 15-min, 2h, 95% one-way eff., 10-90% SoC, 1.5 cyc/d) | Perfect foresight | D-1 persistence | D-1 capture |
| --- | ---: | ---: | ---: |
| This repo, 15-min lattice DP (`chargeSubsteps = 4`, interactive default) | €14,775/MW | €11,439/MW | 77.4% |
| This repo, 15-min lattice DP (`delta = 0.025 MWh`, CLI `--delta 0.025`) | €15,166/MW | €11,755/MW | 77.5% |
| Re-Twin Energy x Electricity Maps case study (published, accessed 2026-12-08) | €13,914/MW | €10,904/MW | 78.4% |

Our 15-minute reference DP totals sit 6 to 10% above Re-Twin's published euros (while D-1 MAE matches closely at €27.89/MWh vs €27.9/MWh, and D-1 capture aligns at 77.4 to 77.5% vs 78.4%).

Cited studies:

- **Re-Twin Energy x Electricity Maps (Q1 2026, DE 15-min day-ahead):** Published €10,904/MW (78.4%) for previous-day persistence, €11,628/MW (83.6%) for Re-Twin's own forecast, €12,163/MW (87.4%, +€535/MW) for Electricity Maps GridCast, and €13,914/MW for perfect foresight. [Case study](https://www.electricitymaps.com/resources/case-studies/re-twin-energy-measures-how-much-a-better-day-ahead-forecast-is-worth-to-a-battery) and [Re-Twin methodology](https://re-twin.energy/blogs/impact-of-day-ahead-forecast) (accessed 2026-12-08).
- **FlexUp x Electricity Maps (1 Oct 2025 to 1 Jun 2026, DE day-ahead):** 1 MW / 2 MWh, 85% RTE, 0 to 100% SoC, 2.0 cycles/day, realistic bid rejection; published €41,302/MW (81.2%) for naive persistence, €46,162/MW (90.7%, +€4,860/MW, 97.1% fill rate) for the Electricity Maps forecast, and €50,877/MW for perfect foresight, highlighting spread-weighted Spearman over MAE. [Publication](https://www.electricitymaps.com/resources/publications/bess-forecast-accuracy-day-ahead-revenue-capture) (accessed 2026-12-08).

## Plugging in a commercial forecast API

Evaluating a commercial day-ahead forecast (such as Electricity Maps GridCast via its historical forecast endpoint filtered strictly before gate closure, `/forecasts/past?lastIssuedBefore=<D-1 12:00 CET>`) requires credentials and strict vintage discipline so post-auction updates never leak into the backtest. Export the pre-gate-closure 15-minute curve as a two-column CSV (`timestamp_utc,forecast_eur_mwh`) and score it locally in the browser or via `pnpm score -- --csv`.

## Data provenance and attribution

All measured price snapshots in `src/data/snapshots/` were fetched via the [Fraunhofer ISE Energy-Charts API](https://api.energy-charts.info/) (`bzn=DE-LU`, 15-minute day-ahead auction prices) and carry reproducible SHA-256 hashes in [`src/data/provenance.json`](src/data/provenance.json).

- **Upstream source:** `Bundesnetzagentur | SMARD.de`
- **License for measured price data:** [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (`Bundesnetzagentur | SMARD.de`)
- **Changes made:** Raw API prices were rounded to two decimal places and regrouped into `Europe/Berlin` local delivery days; no price values were interpolated or altered.
- **Refresh script:** `pnpm fetch-prices` (throttled with backoff for Energy-Charts rate limits)

## Tests

```bash
pnpm typecheck
pnpm test
pnpm build
```

Test coverage includes closed-form analytical cycles, negative-price single-interval exclusivity and cycle capping, golden Q1 2026 euro verification, `fast-check` property invariants (SoC/power/cycle feasibility, perfect-foresight dominance, nested-lattice monotonicity, positive price homogeneity), DST transitions (92-interval and 100-interval days), Spearman ties, paired bootstrap determinism, timezone-less UTC CSV handling, hourly-flat detection, decimal-comma CSV support, CLI validation, and production CSP injection.

## License and non-affiliation

Code is released under the [MIT License](LICENSE). Measured price snapshots are attributed to `Bundesnetzagentur | SMARD.de` under CC BY 4.0 via Fraunhofer ISE Energy-Charts.

This is an independent open-source project. It is not affiliated with, sponsored by, or endorsed by Electricity Maps, Re-Twin Energy, FlexUp, or Fraunhofer ISE.
