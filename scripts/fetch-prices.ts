/**
 * Fetches 15-minute DE-LU day-ahead cleared prices from Fraunhofer ISE Energy-Charts API
 * (underlying data: Bundesnetzagentur | SMARD.de, CC BY 4.0) with exponential backoff on 429,
 * groups by Europe/Berlin delivery day, and writes versioned snapshots with SHA-256 provenance.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

interface EnergyChartsResponse {
  license_info?: string;
  unix_seconds: number[];
  price: (number | null)[];
  unit: string;
}

interface DayPrices {
  date: string; // YYYY-MM-DD in Europe/Berlin
  unixSeconds: number[];
  pricesEurMwh: number[];
}

interface PriceSnapshot {
  id: string;
  label: string;
  zone: "DE-LU";
  unit: "EUR/MWh";
  resolutionMinutes: 15;
  timezone: "Europe/Berlin";
  evalStart: string;
  evalEnd: string;
  defaultDay: string;
  provenance: {
    kind: "measured";
    provider: "Fraunhofer ISE Energy-Charts API";
    upstreamSource: "Bundesnetzagentur | SMARD.de";
    license: string;
    endpoint: string;
    fetchedAtUtc: string;
    rawSha256: string;
  };
  days: DayPrices[];
}

const WINDOWS = [
  {
    id: "q1-2026",
    label: "Q1 2026 (90 days)",
    fetchStart: "2025-12-24",
    fetchEnd: "2026-03-31",
    evalStart: "2026-01-01",
    evalEnd: "2026-03-31",
    defaultDay: "2026-03-04",
    localSeed: "/tmp/bess_data/q1.json",
  },
  {
    id: "sep-2026",
    label: "Sep 2026 spikes (30 days)",
    fetchStart: "2026-08-25",
    fetchEnd: "2026-09-30",
    evalStart: "2026-09-01",
    evalEnd: "2026-09-30",
    defaultDay: "2026-09-14",
    localSeed: "",
  },
  {
    id: "nov-dec-2026",
    label: "Nov–Dec 2026 (28 days)",
    fetchStart: "2026-11-03",
    fetchEnd: "2026-12-07",
    evalStart: "2026-11-10",
    evalEnd: "2026-12-07",
    defaultDay: "2026-12-03",
    localSeed: "",
  },
] as const;

const berlinDateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchWithBackoff(url: string, attempts = 5): Promise<string> {
  let delay = 1500;
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(url, {
      headers: { "User-Agent": "foresight-gap/0.1 (+https://github.com/J0UH/foresight-gap)" },
    });
    if (res.ok) {
      return await res.text();
    }
    if (res.status === 429 || res.status >= 500) {
      console.warn(`HTTP ${res.status} on ${url}, retrying in ${delay}ms...`);
      await sleep(delay);
      delay *= 2;
      continue;
    }
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  throw new Error(`Exhausted retries fetching ${url}`);
}

function groupByBerlinDay(raw: EnergyChartsResponse): DayPrices[] {
  const byDay = new Map<string, { unixSeconds: number[]; pricesEurMwh: number[] }>();
  for (let i = 0; i < raw.unix_seconds.length; i++) {
    const ts = raw.unix_seconds[i];
    const p = raw.price[i];
    if (ts === undefined || p === undefined || p === null || !Number.isFinite(p)) {
      continue;
    }
    const dayStr = berlinDateFmt.format(new Date(ts * 1000));
    let bucket = byDay.get(dayStr);
    if (!bucket) {
      bucket = { unixSeconds: [], pricesEurMwh: [] };
      byDay.set(dayStr, bucket);
    }
    bucket.unixSeconds.push(ts);
    bucket.pricesEurMwh.push(Math.round(p * 100) / 100);
  }
  return Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, data]) => ({
      date,
      unixSeconds: data.unixSeconds,
      pricesEurMwh: data.pricesEurMwh,
    }));
}

async function main() {
  const outDir = resolve("src/data/snapshots");
  mkdirSync(outDir, { recursive: true });
  const fetchedAtUtc = new Date().toISOString();
  const manifest: Array<Omit<PriceSnapshot, "days"> & { dayCount: number; evalDayCount: number; minPrice: number; maxPrice: number }> = [];

  for (const w of WINDOWS) {
    const endpoint = `https://api.energy-charts.info/price?bzn=DE-LU&start=${w.fetchStart}&end=${w.fetchEnd}`;
    let rawText: string;
    if (w.localSeed && existsSync(w.localSeed)) {
      rawText = readFileSync(w.localSeed, "utf8");
      console.log(`Loaded local seed for ${w.id}: ${w.localSeed}`);
    } else {
      console.log(`Fetching ${w.id} from ${endpoint}...`);
      rawText = await fetchWithBackoff(endpoint);
      await sleep(2200);
    }
    const rawSha256 = createHash("sha256").update(rawText).digest("hex");
    const parsed = JSON.parse(rawText) as EnergyChartsResponse;
    const days = groupByBerlinDay(parsed);
    const evalDays = days.filter((d) => d.date >= w.evalStart && d.date <= w.evalEnd);

    // Ensure every eval day has at least 92 intervals (DST spring-forward is 92, normal is 96, fall-back is 100)
    for (const d of evalDays) {
      if (d.pricesEurMwh.length < 92) {
        throw new Error(`Incomplete day ${d.date} in ${w.id}: ${d.pricesEurMwh.length} intervals`);
      }
    }

    const allEvalPrices = evalDays.flatMap((d) => d.pricesEurMwh);
    const minPrice = Math.min(...allEvalPrices);
    const maxPrice = Math.max(...allEvalPrices);

    const snapshot: PriceSnapshot = {
      id: w.id,
      label: w.label,
      zone: "DE-LU",
      unit: "EUR/MWh",
      resolutionMinutes: 15,
      timezone: "Europe/Berlin",
      evalStart: w.evalStart,
      evalEnd: w.evalEnd,
      defaultDay: w.defaultDay,
      provenance: {
        kind: "measured",
        provider: "Fraunhofer ISE Energy-Charts API",
        upstreamSource: "Bundesnetzagentur | SMARD.de",
        license: parsed.license_info ?? "CC BY 4.0",
        endpoint,
        fetchedAtUtc,
        rawSha256,
      },
      days,
    };

    const outPath = resolve(outDir, `${w.id}.json`);
    writeFileSync(outPath, JSON.stringify(snapshot));
    console.log(
      `Wrote ${outPath}: ${days.length} total days (${evalDays.length} eval), min=${minPrice}, max=${maxPrice}, sha256=${rawSha256.slice(0, 12)}`,
    );
    const { days: _omit, ...meta } = snapshot;
    manifest.push({
      ...meta,
      dayCount: days.length,
      evalDayCount: evalDays.length,
      minPrice,
      maxPrice,
    });
  }

  writeFileSync(resolve("src/data/provenance.json"), JSON.stringify(manifest, null, 2) + "\n");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
