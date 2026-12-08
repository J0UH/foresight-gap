import type { PublishedBenchmark } from "./types.js";

/**
 * Cited published benchmarks kept strictly separate from computed curves.
 * Never plotted on the same euro axis as local runs because commercial dispatch
 * conventions (cycle counting basis, bid rejection, end-of-day SoC boundary)
 * differ from our minimal reference battery.
 */
export const PUBLISHED_BENCHMARKS: readonly PublishedBenchmark[] = [
  {
    id: "retwin-de-q1-2026",
    kind: "published",
    title: "Re-Twin Energy x Electricity Maps (DE day-ahead, Q1 2026)",
    sourceUrl:
      "https://www.electricitymaps.com/resources/case-studies/re-twin-energy-measures-how-much-a-better-day-ahead-forecast-is-worth-to-a-battery",
    accessedDate: "2026-12-08",
    marketAndPeriod: "Germany (DE-LU) 15-min day-ahead, Jan–Mar 2026",
    batterySpec: "10 MW / 2h standalone BESS, 95% one-way eff., 10–90% SoC, 1.5 cycles/day",
    summary:
      "Re-Twin's methodology note specifies German 15-minute day-ahead prices. Our reference 15-min lattice DP sits 6–10% higher in raw EUR/MW (€14,775 interactive / €15,166 at delta=0.025 vs. €13,914 published) due to undisclosed dispatch constraints, while D-1 capture ratios align closely (77.4–77.5% vs. 78.4%).",
    rows: [
      { forecast: "Previous-day persistence", eurPerMw: 10904, capturePct: 78.4 },
      { forecast: "Re-Twin own forecast", eurPerMw: 11628, capturePct: 83.6 },
      {
        forecast: "Electricity Maps GridCast",
        eurPerMw: 12163,
        capturePct: 87.4,
        note: "+€535/MW vs Re-Twin",
      },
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
    batterySpec:
      "1 MW / 2 MWh BESS, 85% RTE, 0–100% SoC, 2.0 cycles/day, realistic bid rejection",
    summary:
      "Showed MAE correlates poorly with captured battery revenue and introduced spread-weighted Spearman rank correlation as a better predictor of dispatch value.",
    rows: [
      { forecast: "Naive persistence", eurPerMw: 41302, capturePct: 81.2 },
      {
        forecast: "Electricity Maps forecast",
        eurPerMw: 46162,
        capturePct: 90.7,
        note: "+€4,860/MW vs persistence; 97.1% fill rate",
      },
      { forecast: "Perfect foresight", eurPerMw: 50877, capturePct: 100.0 },
    ],
  },
] as const;
