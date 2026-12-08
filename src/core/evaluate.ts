import type { PriceSnapshot } from "../data/types.js";
import { buildPersistenceForecast, getEvalDays } from "./baselines.js";
import { solveAndSettle } from "./dp.js";
import {
  dailySpread,
  mae,
  meanFinite,
  pairedDayBootstrap,
  rmse,
  spearmanRankCorrelation,
  spreadWeightedSpearman,
  topQuantileMae,
  type BootstrapResult,
} from "./metrics.js";
import type { BatterySpec, SettledDaySchedule } from "./types.js";

export interface ReferenceSchedules {
  readonly snapshotId: PriceSnapshot["id"];
  readonly perfectByDate: ReadonlyMap<string, SettledDaySchedule>;
  readonly d1ByDate: ReadonlyMap<string, SettledDaySchedule>;
}

export interface DayEvaluation {
  readonly date: string;
  readonly unixSeconds: readonly number[];
  readonly actualPrices: readonly number[];
  readonly forecastPrices: readonly number[];
  readonly perfectSchedule: SettledDaySchedule;
  readonly forecastSchedule: SettledDaySchedule;
  readonly baselineSchedule?: SettledDaySchedule;
  readonly spreadEurMwh: number;
  readonly maeEurMwh: number;
  readonly rmseEurMwh: number;
  readonly spearman: number;
  readonly captureGapEurPerMw: number;
}

export interface BaselineComparison {
  readonly baselineLabel: string;
  readonly baselineEurPerMw: number;
  readonly baselineCaptureRatio: number;
  readonly deltaEurPerMw: number;
  readonly deltaCaptureRatio: number;
}

export interface EvaluationSummary {
  readonly snapshotId: PriceSnapshot["id"];
  readonly snapshotLabel: string;
  readonly forecastLabel: string;
  readonly daysEvaluated: number;
  readonly totalEvalDays: number;
  readonly spec: BatterySpec;
  readonly perfectEurPerMw: number;
  readonly capturedEurPerMw: number;
  readonly remainingGapEurPerMw: number;
  /** Ratio of sums: sum(captured) / sum(perfect). Never a mean of daily ratios. */
  readonly captureRatio: number;
  readonly maeEurMwh: number;
  readonly rmseEurMwh: number;
  readonly top5PctSpikeMaeEurMwh: number;
  readonly meanDailySpearman: number;
  readonly spreadWeightedSpearman: number;
  readonly meanCyclesPerDay: number;
  readonly perfectMeanCyclesPerDay: number;
  readonly bootstrap: BootstrapResult;
  readonly baselineComparison?: BaselineComparison;
  readonly days: readonly DayEvaluation[];
}

export function computeReferenceSchedules(
  snapshot: PriceSnapshot,
  spec: BatterySpec,
): ReferenceSchedules {
  const evalDays = getEvalDays(snapshot);
  const d1Forecast = buildPersistenceForecast(snapshot, 1);

  const perfectByDate = new Map<string, SettledDaySchedule>();
  const d1ByDate = new Map<string, SettledDaySchedule>();

  for (const day of evalDays) {
    perfectByDate.set(day.date, solveAndSettle(day.pricesEurMwh, day.pricesEurMwh, spec));
    const d1Prices = d1Forecast.get(day.date)!;
    d1ByDate.set(day.date, solveAndSettle(d1Prices, day.pricesEurMwh, spec));
  }

  return {
    snapshotId: snapshot.id,
    perfectByDate,
    d1ByDate,
  };
}

export interface EvaluateOptions {
  readonly reference?: ReferenceSchedules;
  /** Optional precomputed settled schedules for the forecast itself (avoids re-solving D-1). */
  readonly precomputedForecastByDate?: ReadonlyMap<string, SettledDaySchedule>;
  readonly compareToD1?: boolean;
  readonly bootstrapResamples?: number;
  readonly bootstrapSeed?: number;
}

export function evaluateForecast(
  snapshot: PriceSnapshot,
  forecastLabel: string,
  forecastByDate: ReadonlyMap<string, readonly number[]>,
  spec: BatterySpec,
  options: EvaluateOptions = {},
): EvaluationSummary {
  const evalDays = getEvalDays(snapshot);
  const compareToD1 = options.compareToD1 ?? true;
  const reference =
    options.reference && options.reference.snapshotId === snapshot.id
      ? options.reference
      : computeReferenceSchedules(snapshot, spec);

  const days: DayEvaluation[] = [];
  const allForecast: number[] = [];
  const allActual: number[] = [];

  let sumPerfect = 0;
  let sumCaptured = 0;
  let sumBaseline = 0;
  let sumCycles = 0;
  let sumPerfectCycles = 0;

  for (const day of evalDays) {
    const fPrices = forecastByDate.get(day.date);
    if (!fPrices) continue;
    if (fPrices.length !== day.pricesEurMwh.length) {
      throw new Error(
        `Forecast length (${fPrices.length}) does not match actual prices (${day.pricesEurMwh.length}) on ${day.date}`,
      );
    }

    const perfectSchedule =
      reference.perfectByDate.get(day.date) ??
      solveAndSettle(day.pricesEurMwh, day.pricesEurMwh, spec);
    const forecastSchedule =
      options.precomputedForecastByDate?.get(day.date) ??
      solveAndSettle(fPrices, day.pricesEurMwh, spec);
    const baselineSchedule = compareToD1 ? reference.d1ByDate.get(day.date) : undefined;

    const spreadEurMwh = dailySpread(day.pricesEurMwh);
    const dayMae = mae(fPrices, day.pricesEurMwh);
    const dayRmse = rmse(fPrices, day.pricesEurMwh);
    const daySpearman = spearmanRankCorrelation(fPrices, day.pricesEurMwh);

    const dayEval: DayEvaluation = {
      date: day.date,
      unixSeconds: day.unixSeconds,
      actualPrices: day.pricesEurMwh,
      forecastPrices: fPrices,
      perfectSchedule,
      forecastSchedule,
      ...(baselineSchedule ? { baselineSchedule } : {}),
      spreadEurMwh,
      maeEurMwh: dayMae,
      rmseEurMwh: dayRmse,
      spearman: daySpearman,
      captureGapEurPerMw: perfectSchedule.revenueEurPerMw - forecastSchedule.revenueEurPerMw,
    };
    days.push(dayEval);

    sumPerfect += perfectSchedule.revenueEurPerMw;
    sumCaptured += forecastSchedule.revenueEurPerMw;
    sumCycles += forecastSchedule.cyclesUsed;
    sumPerfectCycles += perfectSchedule.cyclesUsed;
    if (baselineSchedule) {
      sumBaseline += baselineSchedule.revenueEurPerMw;
    }

    for (let i = 0; i < day.pricesEurMwh.length; i++) {
      allForecast.push(fPrices[i]!);
      allActual.push(day.pricesEurMwh[i]!);
    }
  }

  if (days.length === 0) {
    throw new Error(`No evaluation days matched forecast "${forecastLabel}" in ${snapshot.id}.`);
  }

  const captureRatio = sumPerfect > 0 ? sumCaptured / sumPerfect : Number.NaN;
  const bootstrapInputs = days.map((d) => ({
    forecastRevEurPerMw: d.forecastSchedule.revenueEurPerMw,
    perfectRevEurPerMw: d.perfectSchedule.revenueEurPerMw,
    ...(compareToD1 && d.baselineSchedule
      ? { baselineRevEurPerMw: d.baselineSchedule.revenueEurPerMw }
      : {}),
  }));

  const bootstrap = pairedDayBootstrap(bootstrapInputs, {
    ...(options.bootstrapResamples !== undefined
      ? { resamples: options.bootstrapResamples }
      : {}),
    ...(options.bootstrapSeed !== undefined ? { seed: options.bootstrapSeed } : {}),
  });

  const baselineComparison: BaselineComparison | undefined =
    compareToD1 && days.every((d) => d.baselineSchedule !== undefined)
      ? {
          baselineLabel: "D-1 persistence",
          baselineEurPerMw: sumBaseline,
          baselineCaptureRatio: sumPerfect > 0 ? sumBaseline / sumPerfect : Number.NaN,
          deltaEurPerMw: sumCaptured - sumBaseline,
          deltaCaptureRatio:
            sumPerfect > 0 ? (sumCaptured - sumBaseline) / sumPerfect : Number.NaN,
        }
      : undefined;

  return {
    snapshotId: snapshot.id,
    snapshotLabel: snapshot.label,
    forecastLabel,
    daysEvaluated: days.length,
    totalEvalDays: evalDays.length,
    spec,
    perfectEurPerMw: sumPerfect,
    capturedEurPerMw: sumCaptured,
    remainingGapEurPerMw: sumPerfect - sumCaptured,
    captureRatio,
    maeEurMwh: mae(allForecast, allActual),
    rmseEurMwh: rmse(allForecast, allActual),
    top5PctSpikeMaeEurMwh: topQuantileMae(allForecast, allActual, 0.95),
    meanDailySpearman: meanFinite(days.map((d) => d.spearman)),
    spreadWeightedSpearman: spreadWeightedSpearman(days),
    meanCyclesPerDay: sumCycles / days.length,
    perfectMeanCyclesPerDay: sumPerfectCycles / days.length,
    bootstrap,
    ...(baselineComparison ? { baselineComparison } : {}),
    days,
  };
}
