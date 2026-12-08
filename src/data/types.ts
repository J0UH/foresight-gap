export type DataKind = "measured" | "computed" | "published";

export interface DayPrices {
  readonly date: string; // YYYY-MM-DD in Europe/Berlin
  readonly unixSeconds: readonly number[];
  readonly pricesEurMwh: readonly number[];
}

export interface SnapshotProvenance {
  readonly kind: "measured";
  readonly provider: string;
  readonly upstreamSource: string;
  readonly license: string;
  readonly endpoint: string;
  readonly fetchedAtUtc: string;
  readonly rawSha256: string;
}

export interface PriceSnapshot {
  readonly id: "q1-2026" | "sep-2026" | "nov-dec-2026";
  readonly label: string;
  readonly zone: "DE-LU";
  readonly unit: "EUR/MWh";
  readonly resolutionMinutes: 15;
  readonly timezone: "Europe/Berlin";
  readonly evalStart: string;
  readonly evalEnd: string;
  readonly defaultDay: string;
  readonly provenance: SnapshotProvenance;
  readonly days: readonly DayPrices[];
}

export interface PublishedBenchmark {
  readonly id: string;
  readonly kind: "published";
  readonly title: string;
  readonly sourceUrl: string;
  readonly accessedDate: string;
  readonly marketAndPeriod: string;
  readonly batterySpec: string;
  readonly summary: string;
  readonly rows: readonly {
    readonly forecast: string;
    readonly eurPerMw: number | null;
    readonly capturePct: number | null;
    readonly note?: string;
  }[];
}
