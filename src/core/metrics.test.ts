import { describe, expect, it } from "vitest";
import { getSnapshot, SNAPSHOTS } from "../data/datasets.js";
import { alignIntervalLength, buildPersistenceForecast, getEvalDays } from "./baselines.js";
import { generateCsvTemplate, parseForecastCsv } from "./csv.js";
import { evaluateForecast } from "./evaluate.js";
import {
  averageRanks,
  mae,
  pairedDayBootstrap,
  spearmanRankCorrelation,
  spreadWeightedSpearman,
  topQuantileMae,
} from "./metrics.js";
import { DEFAULT_RETWIN_SPEC } from "./types.js";

describe("metrics", () => {
  it("computes average ranks with exact tie handling", () => {
    const ranks = averageRanks([10, 30, 20, 20, 40]);
    expect(Array.from(ranks)).toEqual([1, 4, 2.5, 2.5, 5]);
  });

  it("computes Spearman correlation for monotone, anti-monotone, tied, and flat vectors", () => {
    expect(spearmanRankCorrelation([1, 2, 3, 4], [10, 20, 35, 99])).toBeCloseTo(1, 12);
    expect(spearmanRankCorrelation([1, 2, 3, 4], [99, 35, 20, 10])).toBeCloseTo(-1, 12);
    expect(spearmanRankCorrelation([5, 5, 5, 5], [1, 2, 3, 4])).toBeNaN();
    const tied = spearmanRankCorrelation([1, 2, 2, 4], [10, 20, 30, 40]);
    expect(tied).toBeGreaterThan(0.9);
    expect(tied).toBeLessThan(1.0);
  });

  it("weights daily Spearman by actual daily spread", () => {
    const sw = spreadWeightedSpearman([
      { spearman: 0.2, spreadEurMwh: 10 },
      { spearman: 0.9, spreadEurMwh: 90 },
      { spearman: Number.NaN, spreadEurMwh: 50 },
    ]);
    expect(sw).toBeCloseTo((0.2 * 10 + 0.9 * 90) / 100, 12);
  });

  it("computes MAE and top-5% spike MAE", () => {
    const actual = Array.from({ length: 20 }, (_, i) => i * 10);
    const forecast = actual.map((v, i) => (i === 19 ? v - 50 : v - 2));
    expect(mae(forecast, actual)).toBeCloseTo((19 * 2 + 50) / 20, 12);
    expect(topQuantileMae(forecast, actual, 0.95)).toBeCloseTo(50, 12);
  });

  it("produces deterministic paired day-bootstrap CIs", () => {
    const days = [
      { forecastRevEurPerMw: 80, perfectRevEurPerMw: 100, baselineRevEurPerMw: 70 },
      { forecastRevEurPerMw: 90, perfectRevEurPerMw: 120, baselineRevEurPerMw: 85 },
      { forecastRevEurPerMw: 60, perfectRevEurPerMw: 80, baselineRevEurPerMw: 55 },
      { forecastRevEurPerMw: 110, perfectRevEurPerMw: 130, baselineRevEurPerMw: 95 },
    ];
    const r1 = pairedDayBootstrap(days, { resamples: 1000, seed: 42 });
    const r2 = pairedDayBootstrap(days, { resamples: 1000, seed: 42 });
    expect(r1).toEqual(r2);
    expect(r1.captureRatioCi95[0]).toBeLessThan(r1.captureRatioCi95[1]);
    expect(r1.deltaEurPerMwCi95![0]).toBeGreaterThan(0);
  });
});

describe("persistence baselines and DST handling", () => {
  it("aligns 96->92 and 92->96 while preserving wall-clock hours outside 02:00-03:00", () => {
    const normal = Array.from({ length: 96 }, (_, i) => i);
    const spring = alignIntervalLength(normal, 92);
    expect(spring.length).toBe(92);
    // 00:00..01:45 unchanged
    expect(spring.slice(0, 8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    // 03:00..23:45 shifted onto indices 8..91
    expect(spring[8]).toBe(12);
    expect(spring[91]).toBe(95);

    const nextDay = alignIntervalLength(spring, 96);
    expect(nextDay.length).toBe(96);
    expect(nextDay.slice(0, 8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(nextDay[12]).toBe(12);
    expect(nextDay[95]).toBe(95);
  });

  it("builds leakage-free D-1 and D-7 persistence across all committed snapshots", () => {
    for (const snap of SNAPSHOTS) {
      const evalDays = getEvalDays(snap);
      const d1 = buildPersistenceForecast(snap, 1);
      const d7 = buildPersistenceForecast(snap, 7);
      expect(d1.size).toBe(evalDays.length);
      expect(d7.size).toBe(evalDays.length);

      // Verify D-1 matches prior day's actual prices on a normal 96-interval day
      const sampleDay = evalDays[10]!;
      const prevDay = snap.days.find((d) => d.date === evalDays[9]!.date)!;
      if (sampleDay.pricesEurMwh.length === prevDay.pricesEurMwh.length) {
        expect(d1.get(sampleDay.date)).toEqual(prevDay.pricesEurMwh);
      }
    }
  });
});

describe("end-to-end Q1 2026 DE-LU evaluation sanity", () => {
  it("matches reference Q1 2026 D-1 persistence capture, MAE, and spread-weighted Spearman", () => {
    const q1 = getSnapshot("q1-2026");
    const d1 = buildPersistenceForecast(q1, 1);
    const summary = evaluateForecast(q1, "D-1 persistence", d1, DEFAULT_RETWIN_SPEC, {
      compareToD1: true,
      bootstrapResamples: 1000,
    });

    expect(summary.daysEvaluated).toBe(90);
    // Sanity bounds on measured Q1 2026 DE-LU SMARD/Energy-Charts snapshot
    expect(summary.maeEurMwh).toBeGreaterThan(27.0);
    expect(summary.maeEurMwh).toBeLessThan(28.2);
    expect(summary.meanDailySpearman).toBeGreaterThan(0.7);
    expect(summary.meanDailySpearman).toBeLessThan(0.73);
    expect(summary.spreadWeightedSpearman).toBeGreaterThan(0.72);
    expect(summary.spreadWeightedSpearman).toBeLessThan(0.75);
    expect(summary.captureRatio).toBeGreaterThan(0.76);
    expect(summary.captureRatio).toBeLessThan(0.79);
    // Comparing D-1 against itself yields exact zero delta
    expect(summary.baselineComparison?.deltaEurPerMw).toBeCloseTo(0, 9);
    expect(summary.bootstrap.deltaEurPerMwCi95).toEqual([0, 0]);
    // Bootstrap CI brackets point capture ratio
    expect(summary.bootstrap.captureRatioCi95[0]).toBeLessThan(summary.captureRatio);
    expect(summary.bootstrap.captureRatioCi95[1]).toBeGreaterThan(summary.captureRatio);
  });

  it("evaluates D-7 persistence cleanly against D-1 on all three periods", () => {
    for (const snap of SNAPSHOTS) {
      const d7 = buildPersistenceForecast(snap, 7);
      const summary = evaluateForecast(snap, "D-7 persistence", d7, DEFAULT_RETWIN_SPEC, {
        compareToD1: true,
        bootstrapResamples: 500,
      });
      expect(summary.daysEvaluated).toBe(summary.totalEvalDays);
      expect(summary.captureRatio).toBeGreaterThan(0.4);
      expect(summary.captureRatio).toBeLessThanOrEqual(1.0);
      expect(Number.isFinite(summary.spreadWeightedSpearman)).toBe(true);
      expect(summary.baselineComparison).toBeDefined();
    }
  });
});

describe("local CSV forecast parser", () => {
  it("round-trips the generated Q1 2026 template including the 92-interval DST day", () => {
    const q1 = getSnapshot("q1-2026");
    const csv = generateCsvTemplate(q1);
    const parsed = parseForecastCsv(csv, q1);

    expect(parsed.format).toBe("timestamp");
    expect(parsed.matchedDays).toBe(90);
    expect(parsed.partialDays).toEqual([]);
    expect(parsed.forecastByDate.get("2026-03-29")?.length).toBe(92);

    const d1Summary = evaluateForecast(
      q1,
      "D-1 persistence",
      buildPersistenceForecast(q1, 1),
      DEFAULT_RETWIN_SPEC,
      { compareToD1: false, bootstrapResamples: 200 },
    );
    const csvSummary = evaluateForecast(
      q1,
      "CSV template",
      parsed.forecastByDate,
      DEFAULT_RETWIN_SPEC,
      { compareToD1: false, bootstrapResamples: 200 },
    );
    // Template rounds prices to 2 decimals; captured revenue should agree within a few euros
    expect(Math.abs(csvSummary.capturedEurPerMw - d1Summary.capturedEurPerMw)).toBeLessThan(15);
  });

  it("supports semicolon-separated 1-based date+interval CSV and skips partial days", () => {
    const sep = getSnapshot("sep-2026");
    const day0 = getEvalDays(sep)[0]!;
    const day1 = getEvalDays(sep)[1]!;

    const lines = ["date;interval;forecast_eur_mwh"];
    day0.pricesEurMwh.forEach((p, idx) => {
      lines.push(`${day0.date};${idx + 1};${p.toFixed(2)}`);
    });
    // Partial second day (only 10 intervals)
    for (let idx = 0; idx < 10; idx++) {
      lines.push(`${day1.date};${idx + 1};100.00`);
    }

    const parsed = parseForecastCsv(lines.join("\n"), sep);
    expect(parsed.format).toBe("date-interval");
    expect(parsed.matchedDays).toBe(1);
    expect(parsed.partialDays).toEqual([day1.date]);
    expect(parsed.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it("throws actionable errors on empty or unmatched CSVs", () => {
    const sep = getSnapshot("sep-2026");
    expect(() => parseForecastCsv("", sep)).toThrow(/empty/i);
    expect(() =>
      parseForecastCsv("timestamp_utc,forecast_eur_mwh\n2020-01-01T00:00:00Z,50\n", sep),
    ).toThrow(/No complete evaluation days/i);
  });

  it("interprets timezone-less ISO timestamps explicitly as UTC with a warning", () => {
    const q1 = getSnapshot("q1-2026");
    const withZ = generateCsvTemplate(q1);
    const withoutZ = withZ.replace(/\.000Z,/g, ",");
    const parsedWithZ = parseForecastCsv(withZ, q1);
    const parsedNoZ = parseForecastCsv(withoutZ, q1);

    expect(parsedNoZ.matchedDays).toBe(90);
    expect(parsedNoZ.forecastByDate.get("2026-01-15")).toEqual(
      parsedWithZ.forecastByDate.get("2026-01-15"),
    );
    expect(parsedNoZ.warnings.some((w) => /Assumed UTC/i.test(w))).toBe(true);
  });

  it("accepts semicolon decimal-comma prices and warns on hourly-flat inputs", () => {
    const sep = getSnapshot("sep-2026");
    const day0 = getEvalDays(sep)[0]!;
    const lines = ["timestamp_utc;forecast_eur_mwh"];
    day0.unixSeconds.forEach((ts, idx) => {
      const hourVal = 50 + Math.floor(idx / 4) * 3;
      const iso = new Date(ts * 1000).toISOString();
      lines.push(`${iso};${hourVal.toFixed(2).replace(".", ",")}`);
    });
    const parsed = parseForecastCsv(lines.join("\n"), sep);
    expect(parsed.matchedDays).toBe(1);
    expect(parsed.warnings.some((w) => /decimal-comma/i.test(w))).toBe(true);
    expect(parsed.warnings.some((w) => /hourly-flat/i.test(w))).toBe(true);
  });
});
