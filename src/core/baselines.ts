import type { DayPrices, PriceSnapshot } from "../data/types.js";

/**
 * Pure UTC calendar date shift on YYYY-MM-DD strings.
 */
export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) {
    throw new Error(`Invalid ISO date: ${isoDate}`);
  }
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/**
 * Aligns a persistence day's 15-minute profile to a target day's interval count,
 * preserving Europe/Berlin wall-clock hour alignment across DST transitions:
 *   - Spring forward (96 -> 92): drops missing local 02:00-03:00 (indices 8..11).
 *   - Day after spring forward (92 -> 96): interpolates local 02:00-03:00 between 01:45 and 03:00.
 *   - Fall back (96 -> 100): duplicates local 02:00-03:00 (indices 8..11).
 *   - Day after fall back (100 -> 96): averages the repeated local 02:00-03:00 hour (indices 8..15 -> 8..11).
 * Falls back to linear position resampling for any other length pair.
 */
export function alignIntervalLength(source: readonly number[], targetLen: number): number[] {
  const srcLen = source.length;
  if (srcLen === targetLen) return [...source];
  if (srcLen === 0 || targetLen === 0) return [];

  if (srcLen === 96 && targetLen === 92) {
    return [...source.slice(0, 8), ...source.slice(12)];
  }

  if (srcLen === 92 && targetLen === 96) {
    const before = source[7] ?? 0;
    const after = source[8] ?? before;
    const bridged = [1, 2, 3, 4].map((step) => before + ((after - before) * step) / 5);
    return [...source.slice(0, 8), ...bridged, ...source.slice(8)];
  }

  if (srcLen === 96 && targetLen === 100) {
    return [...source.slice(0, 12), ...source.slice(8, 12), ...source.slice(12)];
  }

  if (srcLen === 100 && targetLen === 96) {
    const mergedHour = [0, 1, 2, 3].map(
      (k) => ((source[8 + k] ?? 0) + (source[12 + k] ?? 0)) / 2,
    );
    return [...source.slice(0, 8), ...mergedHour, ...source.slice(16)];
  }

  if (targetLen === 1) return [source[0] ?? 0];
  const out = new Array<number>(targetLen);
  for (let i = 0; i < targetLen; i++) {
    const pos = (i * (srcLen - 1)) / (targetLen - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(srcLen - 1, Math.ceil(pos));
    const frac = pos - lo;
    out[i] = (source[lo] ?? 0) * (1 - frac) + (source[hi] ?? 0) * frac;
  }
  return out;
}

export function getEvalDays(snapshot: PriceSnapshot): readonly DayPrices[] {
  return snapshot.days.filter(
    (day) => day.date >= snapshot.evalStart && day.date <= snapshot.evalEnd,
  );
}

/**
 * Builds a strictly leakage-free persistence baseline:
 * for delivery day d, uses actual cleared prices from day (d - lagDays).
 * Throws if the lagged day is absent from the snapshot.
 */
export function buildPersistenceForecast(
  snapshot: PriceSnapshot,
  lagDays: number,
): Map<string, readonly number[]> {
  if (!Number.isInteger(lagDays) || lagDays < 1) {
    throw new Error(`lagDays must be a positive integer (got ${lagDays})`);
  }

  const byDate = new Map<string, DayPrices>();
  for (const day of snapshot.days) {
    byDate.set(day.date, day);
  }

  const evalDays = getEvalDays(snapshot);
  const forecast = new Map<string, readonly number[]>();

  for (const day of evalDays) {
    const lagDate = shiftIsoDate(day.date, -lagDays);
    const lagDay = byDate.get(lagDate);
    if (!lagDay) {
      throw new Error(
        `Snapshot ${snapshot.id} is missing lag day ${lagDate} needed for D-${lagDays} persistence on ${day.date}`,
      );
    }
    forecast.set(day.date, alignIntervalLength(lagDay.pricesEurMwh, day.pricesEurMwh.length));
  }

  return forecast;
}
