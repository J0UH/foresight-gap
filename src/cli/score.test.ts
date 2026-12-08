import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateCsvTemplate } from "../core/csv.js";
import { getSnapshot } from "../data/datasets.js";
import { parseCliArgs, runCli } from "./score.js";

describe("score CLI", () => {
  it("parses options and rejects invalid period or baseline", () => {
    const opts = parseCliArgs([
      "--period",
      "sep-2026",
      "--baseline",
      "d7",
      "--duration",
      "4",
      "--rte",
      "0.85",
      "--cycles",
      "2",
      "--json",
    ]);
    expect(opts.period).toBe("sep-2026");
    expect(opts.baseline).toBe("d7");
    expect(opts.durationHours).toBe(4);
    expect(opts.roundTripEfficiency).toBe(0.85);
    expect(opts.maxCyclesPerDay).toBe(2);
    expect(opts.json).toBe(true);

    expect(() => parseCliArgs(["--period", "unknown"])).toThrow(/Unknown --period/);
    expect(() => parseCliArgs(["--baseline", "d3"])).toThrow(/Invalid --baseline/);
    expect(() => parseCliArgs(["--duration", "abc"])).toThrow(/Invalid numeric value/);
    expect(() => parseCliArgs(["--resamples", "abc"])).toThrow(/Invalid numeric value/);
    expect(() => parseCliArgs(["--rte", "1.5"])).toThrow(/<= 1/);
    expect(() => parseCliArgs(["--soc-min", "0.9", "--soc-max", "0.1"])).toThrow(/greater than/);
  });

  it("scores a local CSV file and emits valid JSON output", () => {
    const dir = mkdtempSync(join(tmpdir(), "foresight-gap-cli-"));
    try {
      const sep = getSnapshot("sep-2026");
      const csvFile = join(dir, "sample-sep.csv");
      writeFileSync(csvFile, generateCsvTemplate(sep), "utf8");

      const { stdout, exitCode } = runCli([
        "--period",
        "sep-2026",
        "--csv",
        csvFile,
        "--resamples",
        "200",
        "--json",
      ]);
      expect(exitCode).toBe(0);
      const parsed = JSON.parse(stdout) as {
        snapshotId: string;
        daysEvaluated: number;
        captureRatio: number;
        spreadWeightedSpearman: number;
      };
      expect(parsed.snapshotId).toBe("sep-2026");
      expect(parsed.daysEvaluated).toBe(30);
      expect(parsed.captureRatio).toBeGreaterThan(0.5);
      expect(Number.isFinite(parsed.spreadWeightedSpearman)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("renders a readable plain-text scorecard", () => {
    const { stdout, exitCode } = runCli([
      "--period",
      "nov-dec-2026",
      "--baseline",
      "d1",
      "--resamples",
      "200",
    ]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("foresight-gap scorecard");
    expect(stdout).toContain("Spread-weighted Spearman:");
    expect(stdout).toContain("Largest daily capture gaps");
  });
});
