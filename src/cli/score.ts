import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { buildPersistenceForecast } from "../core/baselines.js";
import { generateCsvTemplate, parseForecastCsv } from "../core/csv.js";
import { evaluateForecast, type EvaluationSummary } from "../core/evaluate.js";
import { DEFAULT_RETWIN_SPEC, type BatterySpec, type CycleBasis } from "../core/types.js";
import { getSnapshot, SNAPSHOTS } from "../data/datasets.js";
import type { PriceSnapshot } from "../data/types.js";

export interface CliOptions {
  readonly period: PriceSnapshot["id"];
  readonly baseline: "d1" | "d7";
  readonly csvPath?: string;
  readonly templateOut?: string;
  readonly durationHours: number;
  readonly roundTripEfficiency: number;
  readonly socMin: number;
  readonly socMax: number;
  readonly maxCyclesPerDay: number;
  readonly cycleBasis: CycleBasis;
  readonly deltaMwh?: number;
  readonly resamples: number;
  readonly json: boolean;
  readonly help: boolean;
}

const VALID_PERIODS = new Set<PriceSnapshot["id"]>(SNAPSHOTS.map((s) => s.id));

export function parseCliArgs(argv: readonly string[]): CliOptions {
  let period: PriceSnapshot["id"] = "q1-2026";
  let baseline: "d1" | "d7" = "d1";
  let csvPath: string | undefined;
  let templateOut: string | undefined;
  let durationHours = DEFAULT_RETWIN_SPEC.durationHours;
  let roundTripEfficiency = DEFAULT_RETWIN_SPEC.roundTripEfficiency;
  let socMin = DEFAULT_RETWIN_SPEC.socMin;
  let socMax = DEFAULT_RETWIN_SPEC.socMax;
  let maxCyclesPerDay = DEFAULT_RETWIN_SPEC.maxCyclesPerDay;
  let cycleBasis: CycleBasis = DEFAULT_RETWIN_SPEC.cycleBasis;
  let deltaMwh: number | undefined;
  let resamples = 2000;
  let json = false;
  let help = false;

  const nextValue = (i: number, flag: string): string => {
    const val = argv[i + 1];
    if (val === undefined || val.startsWith("--")) {
      throw new Error(`Missing value for ${flag}`);
    }
    return val;
  };

  const parseNum = (
    raw: string,
    flag: string,
    bounds: { min?: number; minExclusive?: number; max?: number; integer?: boolean } = {},
  ): number => {
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      throw new Error(`Invalid numeric value for ${flag}: "${raw}"`);
    }
    if (bounds.integer && !Number.isInteger(n)) {
      throw new Error(`${flag} must be an integer (got "${raw}")`);
    }
    if (bounds.min !== undefined && n < bounds.min) {
      throw new Error(`${flag} must be >= ${bounds.min} (got ${n})`);
    }
    if (bounds.minExclusive !== undefined && n <= bounds.minExclusive) {
      throw new Error(`${flag} must be > ${bounds.minExclusive} (got ${n})`);
    }
    if (bounds.max !== undefined && n > bounds.max) {
      throw new Error(`${flag} must be <= ${bounds.max} (got ${n})`);
    }
    return n;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") continue;
    switch (arg) {
      case "--help":
      case "-h":
        help = true;
        break;
      case "--json":
        json = true;
        break;
      case "--period": {
        const val = nextValue(i, arg) as PriceSnapshot["id"];
        if (!VALID_PERIODS.has(val)) {
          throw new Error(
            `Unknown --period "${val}". Valid options: ${Array.from(VALID_PERIODS).join(", ")}`,
          );
        }
        period = val;
        i++;
        break;
      }
      case "--baseline": {
        const val = nextValue(i, arg);
        if (val !== "d1" && val !== "d7") {
          throw new Error(`Invalid --baseline "${val}". Use "d1" or "d7".`);
        }
        baseline = val;
        i++;
        break;
      }
      case "--csv":
        csvPath = nextValue(i, arg);
        i++;
        break;
      case "--template":
        templateOut = nextValue(i, arg);
        i++;
        break;
      case "--duration":
        durationHours = parseNum(nextValue(i, arg), arg, { minExclusive: 0 });
        i++;
        break;
      case "--rte":
        roundTripEfficiency = parseNum(nextValue(i, arg), arg, { minExclusive: 0, max: 1 });
        i++;
        break;
      case "--soc-min":
        socMin = parseNum(nextValue(i, arg), arg, { min: 0, max: 1 });
        i++;
        break;
      case "--soc-max":
        socMax = parseNum(nextValue(i, arg), arg, { min: 0, max: 1 });
        i++;
        break;
      case "--cycles":
        maxCyclesPerDay = parseNum(nextValue(i, arg), arg, { min: 0 });
        i++;
        break;
      case "--cycle-basis": {
        const val = nextValue(i, arg);
        if (val !== "usable" && val !== "nameplate") {
          throw new Error(`Invalid --cycle-basis "${val}". Use "usable" or "nameplate".`);
        }
        cycleBasis = val;
        i++;
        break;
      }
      case "--delta":
        deltaMwh = parseNum(nextValue(i, arg), arg, { minExclusive: 0 });
        i++;
        break;
      case "--resamples":
        resamples = parseNum(nextValue(i, arg), arg, { min: 1, integer: true });
        i++;
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (socMax <= socMin) {
    throw new Error(`--soc-max (${socMax}) must be greater than --soc-min (${socMin})`);
  }

  return {
    period,
    baseline,
    ...(csvPath !== undefined ? { csvPath } : {}),
    ...(templateOut !== undefined ? { templateOut } : {}),
    durationHours,
    roundTripEfficiency,
    socMin,
    socMax,
    maxCyclesPerDay,
    cycleBasis,
    ...(deltaMwh !== undefined ? { deltaMwh } : {}),
    resamples,
    json,
    help,
  };
}

export function buildSpecFromOptions(opts: CliOptions): BatterySpec {
  return {
    powerMw: 1.0,
    durationHours: opts.durationHours,
    roundTripEfficiency: opts.roundTripEfficiency,
    socMin: opts.socMin,
    socMax: opts.socMax,
    maxCyclesPerDay: opts.maxCyclesPerDay,
    cycleBasis: opts.cycleBasis,
    dtHours: 0.25,
    ...(opts.deltaMwh !== undefined ? { deltaMwh: opts.deltaMwh } : { chargeSubsteps: 4 }),
  };
}

const fmtEur = (n: number): string =>
  `${n < 0 ? "-" : ""}EUR ${Math.round(Math.abs(n)).toLocaleString("en-US")}`;

const fmtSignedEur = (n: number): string =>
  `${n >= 0 ? "+" : "-"}EUR ${Math.round(Math.abs(n)).toLocaleString("en-US")}`;

const fmtPct = (ratio: number): string => `${(ratio * 100).toFixed(1)}%`;

const fmtSignedPctPts = (ratio: number): string =>
  `${ratio >= 0 ? "+" : ""}${(ratio * 100).toFixed(1)} pp`;

export function formatScorecard(
  summary: EvaluationSummary,
  snapshot: PriceSnapshot,
  warnings: readonly string[] = [],
): string {
  const { spec, bootstrap, baselineComparison } = summary;
  const lines: string[] = [];

  lines.push(`foresight-gap scorecard`);
  lines.push(`-----------------------`);
  lines.push(
    `Period:   ${snapshot.label} (${snapshot.zone}, ${snapshot.evalStart} to ${snapshot.evalEnd}, ${summary.daysEvaluated}/${summary.totalEvalDays} days)`,
  );
  lines.push(`Forecast: ${summary.forecastLabel}`);
  lines.push(
    `Battery:  1 MW / ${spec.durationHours} MWh | RTE ${(spec.roundTripEfficiency * 100).toFixed(2)}% | SoC ${Math.round(spec.socMin * 100)}-${Math.round(spec.socMax * 100)}% | ${spec.maxCyclesPerDay} cycles/day (${spec.cycleBasis})`,
  );
  lines.push(`Measured: ${snapshot.provenance.upstreamSource} via ${snapshot.provenance.provider} (${snapshot.provenance.license})`);
  lines.push("");

  lines.push(`Revenue capture (computed via exact lattice DP)`);
  lines.push(`  Perfect foresight: ${fmtEur(summary.perfectEurPerMw)}/MW`);
  lines.push(
    `  Captured:          ${fmtEur(summary.capturedEurPerMw)}/MW  (95% CI: ${fmtEur(bootstrap.capturedEurPerMwCi95[0])} to ${fmtEur(bootstrap.capturedEurPerMwCi95[1])})`,
  );
  lines.push(
    `  Capture ratio:     ${fmtPct(summary.captureRatio)}  (95% CI: ${fmtPct(bootstrap.captureRatioCi95[0])} to ${fmtPct(bootstrap.captureRatioCi95[1])})`,
  );
  lines.push(`  Remaining gap:     ${fmtEur(summary.remainingGapEurPerMw)}/MW`);
  lines.push(
    `  Mean cycling:      ${summary.meanCyclesPerDay.toFixed(2)} cycles/day (perfect: ${summary.perfectMeanCyclesPerDay.toFixed(2)})`,
  );

  if (baselineComparison && bootstrap.deltaEurPerMwCi95 && bootstrap.deltaCaptureRatioCi95) {
    lines.push("");
    lines.push(`Paired delta vs ${baselineComparison.baselineLabel}`);
    lines.push(
      `  Revenue delta:     ${fmtSignedEur(baselineComparison.deltaEurPerMw)}/MW  (95% CI: ${fmtSignedEur(bootstrap.deltaEurPerMwCi95[0])} to ${fmtSignedEur(bootstrap.deltaEurPerMwCi95[1])})`,
    );
    lines.push(
      `  Capture delta:     ${fmtSignedPctPts(baselineComparison.deltaCaptureRatio)}  (95% CI: ${fmtSignedPctPts(bootstrap.deltaCaptureRatioCi95[0])} to ${fmtSignedPctPts(bootstrap.deltaCaptureRatioCi95[1])})`,
    );
  }

  lines.push("");
  lines.push(`Error and rank correlation`);
  lines.push(`  MAE:                     EUR ${summary.maeEurMwh.toFixed(2)}/MWh`);
  lines.push(`  RMSE:                    EUR ${summary.rmseEurMwh.toFixed(2)}/MWh`);
  lines.push(`  Top-5% spike MAE:        EUR ${summary.top5PctSpikeMaeEurMwh.toFixed(2)}/MWh`);
  lines.push(`  Mean daily Spearman:     ${summary.meanDailySpearman.toFixed(3)}`);
  lines.push(`  Spread-weighted Spearman:${summary.spreadWeightedSpearman.toFixed(3)}`);

  const worstDays = [...summary.days]
    .sort((a, b) => b.captureGapEurPerMw - a.captureGapEurPerMw)
    .slice(0, 5);

  lines.push("");
  lines.push(`Largest daily capture gaps`);
  lines.push(`  Date        Spread    Perfect  Captured      Gap  Spearman`);
  for (const d of worstDays) {
    const spread = `${d.spreadEurMwh.toFixed(0).padStart(5)} EUR`;
    const perf = `${Math.round(d.perfectSchedule.revenueEurPerMw).toString().padStart(7)}`;
    const cap = `${Math.round(d.forecastSchedule.revenueEurPerMw).toString().padStart(8)}`;
    const gap = `${Math.round(d.captureGapEurPerMw).toString().padStart(8)}`;
    const rho = Number.isFinite(d.spearman) ? d.spearman.toFixed(2).padStart(8) : "     n/a";
    lines.push(`  ${d.date}  ${spread}  ${perf}  ${cap}  ${gap}  ${rho}`);
  }

  if (warnings.length > 0) {
    lines.push("");
    lines.push(`Warnings`);
    for (const w of warnings) {
      lines.push(`  - ${w}`);
    }
  }

  return lines.join("\n");
}

function usageText(): string {
  return [
    "Usage: pnpm score -- [options]",
    "",
    "Options:",
    "  --period <id>          q1-2026 (default), sep-2026, or nov-dec-2026",
    "  --csv <path>           Score a local forecast CSV (runs 100% offline)",
    "  --baseline <d1|d7>     Score built-in persistence baseline when --csv is omitted (default: d1)",
    "  --template <path>      Write a 15-minute CSV template for --period (use '-' for stdout)",
    "  --duration <hours>     Battery duration in hours (default: 2)",
    "  --rte <0-1>            Round-trip efficiency (default: 0.9025 = 95% one-way)",
    "  --cycles <num>         Max equivalent full cycles per day (default: 1.5)",
    "  --soc-min <0-1>        Minimum state of charge (default: 0.10)",
    "  --soc-max <0-1>        Maximum state of charge (default: 0.90)",
    "  --cycle-basis <basis>  usable (default) or nameplate",
    "  --delta <mwh>          Explicit DP lattice step in MWh (e.g. 0.025)",
    "  --resamples <n>        Paired day-bootstrap resamples (default: 2000)",
    "  --json                 Output machine-readable JSON",
    "  --help                 Show this help",
  ].join("\n");
}

export function runCli(argv: readonly string[]): { stdout: string; exitCode: number } {
  const opts = parseCliArgs(argv);
  if (opts.help) {
    return { stdout: usageText(), exitCode: 0 };
  }

  const snapshot = getSnapshot(opts.period);

  if (opts.templateOut !== undefined) {
    const csv = generateCsvTemplate(snapshot);
    if (opts.templateOut === "-") {
      return { stdout: csv, exitCode: 0 };
    }
    writeFileSync(opts.templateOut, csv, "utf8");
    return {
      stdout: `Wrote ${snapshot.label} CSV template to ${opts.templateOut}`,
      exitCode: 0,
    };
  }

  const spec = buildSpecFromOptions(opts);
  let forecastLabel: string;
  let forecastByDate: ReadonlyMap<string, readonly number[]>;
  let warnings: readonly string[] = [];

  if (opts.csvPath !== undefined) {
    const raw = readFileSync(opts.csvPath, "utf8");
    const parsed = parseForecastCsv(raw, snapshot);
    forecastLabel = `Local CSV (${basename(opts.csvPath)})`;
    forecastByDate = parsed.forecastByDate;
    warnings = parsed.warnings;
  } else {
    const lag = opts.baseline === "d7" ? 7 : 1;
    forecastLabel = `D-${lag} persistence`;
    forecastByDate = buildPersistenceForecast(snapshot, lag);
  }

  const summary = evaluateForecast(snapshot, forecastLabel, forecastByDate, spec, {
    compareToD1: true,
    bootstrapResamples: opts.resamples,
  });

  if (opts.json) {
    const { days: _days, ...aggregate } = summary;
    return {
      stdout: JSON.stringify(
        {
          ...aggregate,
          provenance: snapshot.provenance,
          warnings,
        },
        null,
        2,
      ),
      exitCode: 0,
    };
  }

  return {
    stdout: formatScorecard(summary, snapshot, warnings),
    exitCode: 0,
  };
}

// Execute only when invoked directly as a script
const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  try {
    const { stdout, exitCode } = runCli(process.argv.slice(2));
    console.log(stdout);
    process.exit(exitCode);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}`);
    process.exit(1);
  }
}
