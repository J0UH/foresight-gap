import type { PublishedBenchmark } from "./types.js";

/**
 * Cited published benchmarks kept strictly separate from computed curves.
 * Never plotted on the same euro axis as local runs because exact dispatch
 * conventions (cycle counting basis, bid rejection, settlement granularity)
 * are not fully specified in public write-ups.
 */
export const PUBLISHED_BENCHMARKS: readonly PublishedBenchmark[] = [
  {
    id: "retwin-de-q1-2026",
    kind: "published",
    title: "Re-Twin Energy x Electricity Maps (DE day-ahead, Q1 2026)",
    sourceUrl:
      "https://www.electricitymaps.com/resources/case-studies/re-twin-energy-measures-how-much-a-better-day-ahead-forecast-is-worth-to-a-battery",
    accessedDate: "2026-12-08",
    marketAndPeriod: "Germany (DE-LU) day-ahead, Jan–Mar 2026",
    batterySpec: "10 MW / 2h standalone BESS, 95% one-way eff., 10–90% SoC, 1.5 cycles/day",
    summary:
      "Published as a representative 2h case. Our independent 15-min and hourly-averaged lattice DP brackets these euro totals (€13,324 to €15,293 perfect foresight vs. €13,914 published); compare capture ratios rather than raw euros.",
    rows: [
      { forecast: "Previous-day persistence", eurPerMw: 10904, capturePct: 78.4 },
      { forecast: "Re-Twin own forecast", eurPerMw: 11628, capturePct: 83.6 },
      { forecast: "Electricity Maps GridCast", eurPerMw: 12163, capturePct: 87.4, note: "+€535/MW vs Re-Twin" },
      { forecast: "Perfect foresight", eurPerMw: 13914, capturePct: 100.0 },
    ],
  },
  {
    id: "flexup-de-2025-2026",
    kind: "published",
    title: "FlexUp x Electricity Maps (DE day-ahead, Oct 2025 – Jun 2026)",
    sourceUrl:
      "https://www.electricitymaps.com/resources/publications/bess-forecast-accuracy-day-ahead-revenue-capture",
    accessedDate: "2026-12-08",
    marketAndPeriod: "Germany (DE-LU) day-ahead, 1 Oct 2025 – 1 Jun 2026 (8 months)",
    batterySpec: "1 MW / 2 MWh BESS, 85% round-trip efficiency, realistic bid rejection",
    summary:
      "Showed MAE correlates poorly with captured battery revenue and introduced spread-weighted Spearman rank correlation as a better predictor of dispatch value.",
    rows: [
      {
        forecast: "Electricity Maps GridCast",
        eurPerMw: null,
        capturePct: 90.7,
        note: "+€4,860/MW above naive persistence; 97.1% fill rate",
      },
    ],
  },
] as const;
