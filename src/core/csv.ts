import type { PriceSnapshot } from "../data/types.js";
import { buildPersistenceForecast, getEvalDays } from "./baselines.js";

export interface ParsedCsvForecast {
  readonly format: "timestamp" | "date-interval";
  readonly forecastByDate: ReadonlyMap<string, readonly number[]>;
  readonly matchedDays: number;
  readonly totalEvalDays: number;
  readonly partialDays: readonly string[];
  readonly ignoredRows: number;
  readonly duplicateRows: number;
  readonly warnings: readonly string[];
}

function detectDelimiter(line: string): string {
  const commas = (line.match(/,/g) ?? []).length;
  const semis = (line.match(/;/g) ?? []).length;
  const tabs = (line.match(/\t/g) ?? []).length;
  if (semis > commas && semis >= tabs) return ";";
  if (tabs > commas && tabs > semis) return "\t";
  return ",";
}

function splitRow(line: string, delimiter: string): string[] {
  return line
    .split(delimiter)
    .map((cell) => cell.trim().replace(/^"(.*)"$/, "$1").trim());
}

interface ParsedTimestamp {
  readonly unixSec: number;
  readonly assumedUtc: boolean;
}

const HAS_TZ_RE = /(Z|[+-]\d{2}:?\d{2})$/i;

function parseTimestampSeconds(raw: string): ParsedTimestamp | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;

  // Numeric Unix timestamp (seconds or milliseconds)
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num)) return null;
    // Heuristic: values >= 1e12 are milliseconds
    return {
      unixSec: Math.abs(num) >= 1e12 ? Math.round(num / 1000) : Math.round(num),
      assumedUtc: false,
    };
  }

  // ISO-8601 datetime string (replace space separator if present).
  // When no timezone offset or Z is present, interpret explicitly as UTC rather than local machine TZ.
  const normalized = trimmed.includes("T") ? trimmed : trimmed.replace(" ", "T");
  const hasTz = HAS_TZ_RE.test(normalized);
  const withTz = hasTz ? normalized : `${normalized}Z`;
  const ms = Date.parse(withTz);
  if (Number.isNaN(ms)) return null;
  return { unixSec: Math.round(ms / 1000), assumedUtc: !hasTz };
}

function parsePriceNumber(
  raw: string,
  allowDecimalComma: boolean,
): { value: number; convertedComma: boolean } | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (allowDecimalComma && /^-?\d+,\d+$/.test(trimmed)) {
    const num = Number(trimmed.replace(",", "."));
    return Number.isFinite(num) ? { value: num, convertedComma: true } : null;
  }
  const num = Number(trimmed);
  return Number.isFinite(num) ? { value: num, convertedComma: false } : null;
}

function isIsoDate(raw: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(raw.trim());
}

function detectHourlyFlat(forecastByDate: ReadonlyMap<string, readonly number[]>): boolean {
  let totalHours = 0;
  let flatHours = 0;
  for (const prices of forecastByDate.values()) {
    for (let i = 0; i + 3 < prices.length; i += 4) {
      totalHours++;
      const p0 = prices[i]!;
      if (
        Math.abs(prices[i + 1]! - p0) < 1e-9 &&
        Math.abs(prices[i + 2]! - p0) < 1e-9 &&
        Math.abs(prices[i + 3]! - p0) < 1e-9
      ) {
        flatHours++;
      }
    }
  }
  return totalHours > 0 && flatHours / totalHours >= 0.5;
}

/**
 * Parses a local forecast CSV against a PriceSnapshot's evaluation days.
 *
 * Supported formats:
 *   1. Timestamp + price (2+ columns):
 *        timestamp_utc,forecast_eur_mwh
 *        2026-01-01T00:00:00Z,64.20
 *      (ISO-8601 with timezone, ISO-8601 treated as UTC with warning, or Unix seconds/ms.)
 *   2. Date + interval index + price (3+ columns):
 *        date,interval,forecast_eur_mwh
 *        2026-01-01,0,64.20
 *      (0-based or 1-based interval index within Europe/Berlin delivery day.)
 *
 * Only complete evaluation days (every interval present) are included in forecastByDate.
 */
export function parseForecastCsv(csvText: string, snapshot: PriceSnapshot): ParsedCsvForecast {
  const lines = csvText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  if (lines.length === 0) {
    throw new Error("CSV file is empty.");
  }

  const delimiter = detectDelimiter(lines[0]!);
  const allowDecimalComma = delimiter !== ",";
  const firstCells = splitRow(lines[0]!, delimiter);
  if (firstCells.length < 2) {
    throw new Error(
      "Expected at least 2 columns: (timestamp, forecast_eur_mwh) or (date, interval, forecast_eur_mwh).",
    );
  }

  // Determine whether first row is a header
  const firstLooksLikeDateIntervalData =
    firstCells.length >= 3 &&
    isIsoDate(firstCells[0]!) &&
    /^\d+$/.test(firstCells[1]!) &&
    parsePriceNumber(firstCells[2]!, allowDecimalComma) !== null;
  const firstLooksLikeTimestampData =
    parseTimestampSeconds(firstCells[0]!) !== null &&
    parsePriceNumber(firstCells[1]!, allowDecimalComma) !== null;

  const hasHeader = !firstLooksLikeDateIntervalData && !firstLooksLikeTimestampData;
  const dataLines = hasHeader ? lines.slice(1) : lines;

  if (dataLines.length === 0) {
    throw new Error("CSV contains a header row but no forecast rows.");
  }

  // Peek at first data row to decide format
  const sampleCells = splitRow(dataLines[0]!, delimiter);
  const isDateIntervalFormat =
    sampleCells.length >= 3 && isIsoDate(sampleCells[0]!) && /^\d+$/.test(sampleCells[1]!);

  const evalDays = getEvalDays(snapshot);
  const warnings: string[] = [];
  let ignoredRows = 0;
  let duplicateRows = 0;
  let convertedCommas = 0;
  let assumedUtcCount = 0;

  if (isDateIntervalFormat) {
    const rawByDate = new Map<string, Map<number, number>>();
    const evalDayByDate = new Map(evalDays.map((d) => [d.date, d]));
    let minInterval = Number.POSITIVE_INFINITY;
    let maxInterval = Number.NEGATIVE_INFINITY;

    for (let idx = 0; idx < dataLines.length; idx++) {
      const cells = splitRow(dataLines[idx]!, delimiter);
      if (cells.length < 3) {
        throw new Error(`Row ${idx + (hasHeader ? 2 : 1)} has fewer than 3 columns.`);
      }
      const date = cells[0]!;
      if (!isIsoDate(date)) {
        throw new Error(`Row ${idx + (hasHeader ? 2 : 1)}: invalid date "${date}".`);
      }
      const interval = Number(cells[1]!);
      const parsedPrice = parsePriceNumber(cells[2]!, allowDecimalComma);
      if (!Number.isInteger(interval) || parsedPrice === null) {
        throw new Error(
          `Row ${idx + (hasHeader ? 2 : 1)}: invalid interval or price ("${cells[1]}", "${cells[2]}").`,
        );
      }
      if (parsedPrice.convertedComma) convertedCommas++;
      if (!evalDayByDate.has(date)) {
        ignoredRows++;
        continue;
      }
      if (interval < minInterval) minInterval = interval;
      if (interval > maxInterval) maxInterval = interval;

      let dayMap = rawByDate.get(date);
      if (!dayMap) {
        dayMap = new Map<number, number>();
        rawByDate.set(date, dayMap);
      }
      if (dayMap.has(interval)) {
        duplicateRows++;
      }
      dayMap.set(interval, parsedPrice.value);
    }

    // Auto-detect 1-based intervals (1..96) vs 0-based (0..95)
    const oneBased = minInterval === 1 && maxInterval >= 92;
    const offset = oneBased ? 1 : 0;
    if (oneBased) {
      warnings.push("Detected 1-based interval indices (1..96); shifted to 0-based.");
    }

    const forecastByDate = new Map<string, readonly number[]>();
    const partialDays: string[] = [];
    const truncatedDays: string[] = [];

    for (const day of evalDays) {
      const dayMap = rawByDate.get(day.date);
      if (!dayMap) continue;
      const n = day.pricesEurMwh.length;
      const arr = new Array<number>(n);
      let complete = true;
      for (let i = 0; i < n; i++) {
        const val = dayMap.get(i + offset);
        if (val === undefined) {
          complete = false;
          break;
        }
        arr[i] = val;
      }
      if (complete) {
        forecastByDate.set(day.date, arr);
        if (dayMap.size > n) {
          truncatedDays.push(`${day.date} (used ${n} of ${dayMap.size})`);
        }
      } else {
        partialDays.push(day.date);
      }
    }

    if (forecastByDate.size === 0) {
      throw new Error(
        `No complete evaluation days matched ${snapshot.label} (${snapshot.evalStart} to ${snapshot.evalEnd}).`,
      );
    }
    if (partialDays.length > 0) {
      warnings.push(
        `Skipped ${partialDays.length} incomplete day(s): ${partialDays.slice(0, 3).join(", ")}${partialDays.length > 3 ? ", ..." : ""}.`,
      );
    }
    if (truncatedDays.length > 0) {
      warnings.push(`Ignored extra interval rows on ${truncatedDays.join(", ")}.`);
    }
    if (ignoredRows > 0) {
      warnings.push(`Ignored ${ignoredRows} row(s) outside ${snapshot.label}.`);
    }
    if (duplicateRows > 0) {
      warnings.push(`Overwrote ${duplicateRows} duplicate interval row(s) with later values.`);
    }
    if (convertedCommas > 0) {
      warnings.push(`Converted ${convertedCommas} decimal-comma price value(s).`);
    }
    if (detectHourlyFlat(forecastByDate)) {
      warnings.push(
        "Detected hourly-flat intervals; ties within an hour resolve to acting as late as possible under the DP tie rule.",
      );
    }

    return {
      format: "date-interval",
      forecastByDate,
      matchedDays: forecastByDate.size,
      totalEvalDays: evalDays.length,
      partialDays,
      ignoredRows,
      duplicateRows,
      warnings,
    };
  }

  // Timestamp format: match against exact unixSeconds of evalDays
  const slotByUnix = new Map<number, { date: string; index: number }>();
  for (const day of evalDays) {
    for (let i = 0; i < day.unixSeconds.length; i++) {
      slotByUnix.set(day.unixSeconds[i]!, { date: day.date, index: i });
    }
  }

  const valuesByDate = new Map<string, Map<number, number>>();
  for (let idx = 0; idx < dataLines.length; idx++) {
    const cells = splitRow(dataLines[idx]!, delimiter);
    if (cells.length < 2) {
      throw new Error(`Row ${idx + (hasHeader ? 2 : 1)} has fewer than 2 columns.`);
    }
    const parsedTs = parseTimestampSeconds(cells[0]!);
    const parsedPrice = parsePriceNumber(cells[1]!, allowDecimalComma);
    if (parsedTs === null || parsedPrice === null) {
      throw new Error(
        `Row ${idx + (hasHeader ? 2 : 1)}: could not parse timestamp "${cells[0]}" or price "${cells[1]}".`,
      );
    }
    if (parsedTs.assumedUtc) assumedUtcCount++;
    if (parsedPrice.convertedComma) convertedCommas++;

    const slot = slotByUnix.get(parsedTs.unixSec);
    if (!slot) {
      ignoredRows++;
      continue;
    }
    let dayMap = valuesByDate.get(slot.date);
    if (!dayMap) {
      dayMap = new Map<number, number>();
      valuesByDate.set(slot.date, dayMap);
    }
    if (dayMap.has(slot.index)) {
      duplicateRows++;
    }
    dayMap.set(slot.index, parsedPrice.value);
  }

  const forecastByDate = new Map<string, readonly number[]>();
  const partialDays: string[] = [];

  for (const day of evalDays) {
    const dayMap = valuesByDate.get(day.date);
    if (!dayMap) continue;
    const n = day.pricesEurMwh.length;
    if (dayMap.size !== n) {
      partialDays.push(day.date);
      continue;
    }
    const arr = new Array<number>(n);
    let complete = true;
    for (let i = 0; i < n; i++) {
      const v = dayMap.get(i);
      if (v === undefined) {
        complete = false;
        break;
      }
      arr[i] = v;
    }
    if (complete) {
      forecastByDate.set(day.date, arr);
    } else {
      partialDays.push(day.date);
    }
  }

  if (forecastByDate.size === 0) {
    throw new Error(
      `No complete evaluation days matched ${snapshot.label} (${snapshot.evalStart} to ${snapshot.evalEnd}). Check UTC timestamps and 15-minute alignment.`,
    );
  }
  if (assumedUtcCount > 0) {
    warnings.push(
      `Assumed UTC for ${assumedUtcCount} timestamp(s) without an explicit Z or timezone offset.`,
    );
  }
  if (partialDays.length > 0) {
    warnings.push(
      `Skipped ${partialDays.length} incomplete day(s): ${partialDays.slice(0, 3).join(", ")}${partialDays.length > 3 ? ", ..." : ""}.`,
    );
  }
  if (ignoredRows > 0) {
    warnings.push(`Ignored ${ignoredRows} row(s) outside ${snapshot.label}.`);
  }
  if (duplicateRows > 0) {
    warnings.push(`Overwrote ${duplicateRows} duplicate timestamp row(s) with later values.`);
  }
  if (convertedCommas > 0) {
    warnings.push(`Converted ${convertedCommas} decimal-comma price value(s).`);
  }
  if (detectHourlyFlat(forecastByDate)) {
    warnings.push(
      "Detected hourly-flat intervals; ties within an hour resolve to acting as late as possible under the DP tie rule.",
    );
  }

  return {
    format: "timestamp",
    forecastByDate,
    matchedDays: forecastByDate.size,
    totalEvalDays: evalDays.length,
    partialDays,
    ignoredRows,
    duplicateRows,
    warnings,
  };
}

/**
 * Generates a ready-to-edit 15-minute CSV template for a snapshot, pre-filled with
 * D-1 persistence prices so users can test local scoring immediately or overwrite
 * column 2 with their own day-ahead forecast.
 */
export function generateCsvTemplate(snapshot: PriceSnapshot): string {
  const evalDays = getEvalDays(snapshot);
  const d1 = buildPersistenceForecast(snapshot, 1);
  const lines = ["timestamp_utc,forecast_eur_mwh"];

  for (const day of evalDays) {
    const prices = d1.get(day.date);
    if (!prices) continue;
    for (let i = 0; i < day.unixSeconds.length; i++) {
      const iso = new Date(day.unixSeconds[i]! * 1000).toISOString();
      const val = (prices[i] ?? 0).toFixed(2);
      lines.push(`${iso},${val}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Generates a strictly leakage-free example CSV using a 50/50 blend of D-1 and D-7
 * actual prices so users can immediately test the local CSV parser and paired bootstrap
 * without uploading proprietary forecasts or mocking a vendor curve.
 */
export function generateSampleBlendCsv(snapshot: PriceSnapshot): string {
  const evalDays = getEvalDays(snapshot);
  const d1 = buildPersistenceForecast(snapshot, 1);
  const d7 = buildPersistenceForecast(snapshot, 7);
  const lines = ["timestamp_utc,forecast_eur_mwh"];

  for (const day of evalDays) {
    const p1 = d1.get(day.date);
    const p7 = d7.get(day.date);
    if (!p1 || !p7) continue;
    for (let i = 0; i < day.unixSeconds.length; i++) {
      const iso = new Date(day.unixSeconds[i]! * 1000).toISOString();
      const val = (0.5 * (p1[i] ?? 0) + 0.5 * (p7[i] ?? 0)).toFixed(2);
      lines.push(`${iso},${val}`);
    }
  }

  return `${lines.join("\n")}\n`;
}
