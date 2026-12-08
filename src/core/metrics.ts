export interface DailyMetricInput {
  readonly spearman: number;
  readonly spreadEurMwh: number;
}

export interface BootstrapDayInput {
  readonly forecastRevEurPerMw: number;
  readonly perfectRevEurPerMw: number;
  readonly baselineRevEurPerMw?: number;
}

export interface BootstrapOptions {
  readonly resamples?: number;
  readonly seed?: number;
}

export interface BootstrapResult {
  readonly resamples: number;
  readonly seed: number;
  /** 95% percentile bootstrap CI for capture ratio sum(rev_f) / sum(rev_perf). */
  readonly captureRatioCi95: readonly [number, number];
  /** 95% percentile bootstrap CI for total captured EUR/MW over the evaluated window. */
  readonly capturedEurPerMwCi95: readonly [number, number];
  /** Present when baselineRevEurPerMw is supplied on every day. */
  readonly deltaCaptureRatioCi95?: readonly [number, number];
  readonly deltaEurPerMwCi95?: readonly [number, number];
}

/**
 * Computes average ranks (1-based) with exact tie handling.
 * Equal values receive the arithmetic mean of their sorted positions.
 */
export function averageRanks(values: readonly number[]): Float64Array {
  const n = values.length;
  const ranks = new Float64Array(n);
  if (n === 0) return ranks;

  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => (values[a] ?? 0) - (values[b] ?? 0));

  let start = 0;
  while (start < n) {
    const startIdx = order[start] ?? 0;
    const val = values[startIdx] ?? 0;
    let end = start + 1;
    while (end < n && (values[order[end] ?? 0] ?? 0) === val) {
      end++;
    }
    // 1-based positions are (start + 1) .. end; mean is (start + 1 + end) / 2
    const avgRank = (start + 1 + end) / 2;
    for (let k = start; k < end; k++) {
      ranks[order[k] ?? 0] = avgRank;
    }
    start = end;
  }

  return ranks;
}

export function pearsonCorrelation(x: ArrayLike<number>, y: ArrayLike<number>): number {
  const n = x.length;
  if (n !== y.length || n < 2) return Number.NaN;

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += x[i] ?? 0;
    sumY += y[i] ?? 0;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < n; i++) {
    const dx = (x[i] ?? 0) - meanX;
    const dy = (y[i] ?? 0) - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }

  const denom = Math.sqrt(varX * varY);
  if (denom === 0) return Number.NaN;
  return Math.max(-1, Math.min(1, cov / denom));
}

/**
 * Spearman rank correlation between forecast and actual prices within a single day.
 * Returns NaN when either vector has zero variance (flat price profile).
 */
export function spearmanRankCorrelation(
  forecast: readonly number[],
  actual: readonly number[],
): number {
  if (forecast.length !== actual.length || forecast.length < 2) return Number.NaN;
  return pearsonCorrelation(averageRanks(forecast), averageRanks(actual));
}

export function dailySpread(prices: readonly number[]): number {
  if (prices.length === 0) return 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const p of prices) {
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return max - min;
}

/**
 * Spread-weighted Spearman rank correlation across days:
 *   rho_sw = sum_d(w_d * rho_d) / sum_d(w_d), where w_d = max(a_d) - min(a_d).
 * Days with undefined Spearman (zero variance) are excluded from numerator and denominator.
 */
export function spreadWeightedSpearman(days: readonly DailyMetricInput[]): number {
  let num = 0;
  let den = 0;
  for (const day of days) {
    if (!Number.isFinite(day.spearman) || !Number.isFinite(day.spreadEurMwh) || day.spreadEurMwh <= 0) {
      continue;
    }
    num += day.spreadEurMwh * day.spearman;
    den += day.spreadEurMwh;
  }
  return den > 0 ? num / den : Number.NaN;
}

export function meanFinite(values: readonly number[]): number {
  let sum = 0;
  let count = 0;
  for (const v of values) {
    if (Number.isFinite(v)) {
      sum += v;
      count++;
    }
  }
  return count > 0 ? sum / count : Number.NaN;
}

export function mae(forecast: readonly number[], actual: readonly number[]): number {
  const n = actual.length;
  if (n === 0 || forecast.length !== n) return Number.NaN;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += Math.abs((forecast[i] ?? 0) - (actual[i] ?? 0));
  }
  return sum / n;
}

export function rmse(forecast: readonly number[], actual: readonly number[]): number {
  const n = actual.length;
  if (n === 0 || forecast.length !== n) return Number.NaN;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const d = (forecast[i] ?? 0) - (actual[i] ?? 0);
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / n);
}

/**
 * MAE restricted to intervals whose actual price sits at or above the given quantile
 * (e.g. quantile = 0.95 measures error on the top 5% price spikes).
 */
export function topQuantileMae(
  forecast: readonly number[],
  actual: readonly number[],
  quantile = 0.95,
): number {
  const n = actual.length;
  if (n === 0 || forecast.length !== n) return Number.NaN;
  const sorted = Float64Array.from(actual);
  sorted.sort();
  const threshold = quantileSorted(sorted, Math.min(1, Math.max(0, quantile)));

  let sum = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const a = actual[i] ?? 0;
    if (a >= threshold) {
      sum += Math.abs((forecast[i] ?? 0) - a);
      count++;
    }
  }
  return count > 0 ? sum / count : Number.NaN;
}

/** Deterministic Mulberry32 PRNG returning values in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantileSorted(sorted: Float64Array, p: number): number {
  const n = sorted.length;
  if (n === 0) return Number.NaN;
  if (n === 1) return sorted[0] ?? Number.NaN;
  const pos = p * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return (sorted[lo] ?? 0) * (1 - frac) + (sorted[hi] ?? 0) * frac;
}

/**
 * Paired day-level percentile bootstrap over delivery days.
 * Resamples whole days (preserving within-day price autocorrelation) using the same
 * day draw for forecast, perfect foresight, and optional baseline.
 */
export function pairedDayBootstrap(
  days: readonly BootstrapDayInput[],
  options: BootstrapOptions = {},
): BootstrapResult {
  const resamples = options.resamples ?? 2000;
  const seed = options.seed ?? 20261208;
  const dCount = days.length;

  const hasBaseline = dCount > 0 && days.every((d) => typeof d.baselineRevEurPerMw === "number");

  if (dCount === 0 || resamples < 1) {
    return {
      resamples,
      seed,
      captureRatioCi95: [Number.NaN, Number.NaN],
      capturedEurPerMwCi95: [Number.NaN, Number.NaN],
    };
  }

  const rng = mulberry32(seed);
  const captureDraws = new Float64Array(resamples);
  const eurDraws = new Float64Array(resamples);
  const deltaCaptureDraws = hasBaseline ? new Float64Array(resamples) : null;
  const deltaEurDraws = hasBaseline ? new Float64Array(resamples) : null;

  let captureValidCount = 0;
  let deltaCaptureValidCount = 0;

  for (let b = 0; b < resamples; b++) {
    let sumF = 0;
    let sumP = 0;
    let sumB = 0;

    for (let k = 0; k < dCount; k++) {
      const idx = Math.floor(rng() * dCount);
      const day = days[idx]!;
      sumF += day.forecastRevEurPerMw;
      sumP += day.perfectRevEurPerMw;
      if (hasBaseline) {
        sumB += day.baselineRevEurPerMw ?? 0;
      }
    }

    eurDraws[b] = sumF;
    if (sumP > 0) {
      captureDraws[captureValidCount++] = sumF / sumP;
      if (deltaCaptureDraws) {
        deltaCaptureDraws[deltaCaptureValidCount++] = (sumF - sumB) / sumP;
      }
    }
    if (deltaEurDraws) {
      deltaEurDraws[b] = sumF - sumB;
    }
  }

  eurDraws.sort();
  const captureSlice = captureDraws.subarray(0, captureValidCount);
  captureSlice.sort();

  const result: BootstrapResult = {
    resamples,
    seed,
    captureRatioCi95: [
      quantileSorted(captureSlice, 0.025),
      quantileSorted(captureSlice, 0.975),
    ],
    capturedEurPerMwCi95: [
      quantileSorted(eurDraws, 0.025),
      quantileSorted(eurDraws, 0.975),
    ],
  };

  if (deltaCaptureDraws && deltaEurDraws) {
    const deltaCapSlice = deltaCaptureDraws.subarray(0, deltaCaptureValidCount);
    deltaCapSlice.sort();
    deltaEurDraws.sort();
    return {
      ...result,
      deltaCaptureRatioCi95: [
        quantileSorted(deltaCapSlice, 0.025),
        quantileSorted(deltaCapSlice, 0.975),
      ],
      deltaEurPerMwCi95: [
        quantileSorted(deltaEurDraws, 0.025),
        quantileSorted(deltaEurDraws, 0.975),
      ],
    };
  }

  return result;
}
