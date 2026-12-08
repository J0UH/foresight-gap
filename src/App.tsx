import { useEffect, useMemo, useState } from "react";
import { buildPersistenceForecast } from "./core/baselines.js";
import { generateCsvTemplate, parseForecastCsv, type ParsedCsvForecast } from "./core/csv.js";
import { computeReferenceSchedules, evaluateForecast } from "./core/evaluate.js";
import { DEFAULT_RETWIN_SPEC, type BatterySpec } from "./core/types.js";
import { getSnapshot, SNAPSHOTS } from "./data/datasets.js";
import type { PriceSnapshot } from "./data/types.js";
import { CsvDropControl } from "./ui/CsvDropControl.js";
import { DayDetail } from "./ui/DayDetail.js";
import { DayStrip } from "./ui/DayStrip.js";
import { InlineParam, type InlineParamOption } from "./ui/InlineParam.js";
import { PublishedContext } from "./ui/PublishedContext.js";

type ForecastSource = "d1" | "d7" | "csv";

const PERIOD_OPTIONS: readonly InlineParamOption<PriceSnapshot["id"]>[] = SNAPSHOTS.map((s) => ({
  value: s.id,
  label: s.label,
}));

const DURATION_OPTIONS: readonly InlineParamOption<string>[] = [
  { value: "1", label: "1h" },
  { value: "2", label: "2h" },
  { value: "4", label: "4h" },
];

const RTE_OPTIONS: readonly InlineParamOption<string>[] = [
  { value: "0.85", label: "85% RTE" },
  { value: "0.9025", label: "90.25% RTE" },
  { value: "0.95", label: "95% RTE" },
];

const CYCLES_OPTIONS: readonly InlineParamOption<string>[] = [
  { value: "1", label: "1.0 cycle/day" },
  { value: "1.5", label: "1.5 cycles/day" },
  { value: "2", label: "2.0 cycles/day" },
];

const SOC_OPTIONS: readonly InlineParamOption<string>[] = [
  { value: "0.10-0.90", label: "10–90% SoC" },
  { value: "0.05-0.95", label: "5–95% SoC" },
  { value: "0.00-1.00", label: "0–100% SoC" },
];

function fmtEur(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}€${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
}

function fmtSignedEur(n: number): string {
  const sign = n >= 0 ? "+" : "-";
  return `${sign}€${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
}

function fmtPct(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

export function App() {
  const [periodId, setPeriodId] = useState<PriceSnapshot["id"]>("q1-2026");
  const [source, setSource] = useState<ForecastSource>("d1");
  const [durationStr, setDurationStr] = useState<string>("2");
  const [rteStr, setRteStr] = useState<string>("0.9025");
  const [cyclesStr, setCyclesStr] = useState<string>("1.5");
  const [socStr, setSocStr] = useState<string>("0.10-0.90");
  const [customCsv, setCustomCsv] = useState<{ fileName: string; rawText: string } | null>(null);
  const [windowDragging, setWindowDragging] = useState(false);

  const snapshot = useMemo(() => getSnapshot(periodId), [periodId]);
  const [selectedDate, setSelectedDate] = useState<string>(snapshot.defaultDay);
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);

  useEffect(() => {
    setSelectedDate(snapshot.defaultDay);
    setHoveredDate(null);
  }, [snapshot]);

  const spec: BatterySpec = useMemo(() => {
    const [minS, maxS] = socStr.split("-").map(Number);
    const durationHours = Number(durationStr);
    return {
      ...DEFAULT_RETWIN_SPEC,
      durationHours,
      roundTripEfficiency: Number(rteStr),
      maxCyclesPerDay: Number(cyclesStr),
      socMin: minS ?? 0.1,
      socMax: maxS ?? 0.9,
      // Use 2 substeps for 4h interactive runs to keep worst-case solve time responsive (<1s)
      chargeSubsteps: durationHours >= 4 ? 2 : 4,
    };
  }, [durationStr, rteStr, cyclesStr, socStr]);

  const csvParseState = useMemo((): { parsed: ParsedCsvForecast | null; error: string | null } => {
    if (!customCsv) return { parsed: null, error: null };
    try {
      return { parsed: parseForecastCsv(customCsv.rawText, snapshot), error: null };
    } catch (err) {
      return {
        parsed: null,
        error: err instanceof Error ? err.message : "Could not parse forecast CSV.",
      };
    }
  }, [customCsv, snapshot]);

  // Cache perfect foresight and D-1 schedules per (snapshot, spec)
  const reference = useMemo(
    () => computeReferenceSchedules(snapshot, spec),
    [snapshot, spec],
  );

  const usingCustomCsv = source === "csv" && csvParseState.parsed !== null && customCsv !== null;

  const summary = useMemo(() => {
    if (usingCustomCsv && csvParseState.parsed && customCsv) {
      return evaluateForecast(
        snapshot,
        customCsv.fileName,
        csvParseState.parsed.forecastByDate,
        spec,
        {
          reference,
          compareToD1: true,
          bootstrapResamples: 2000,
        },
      );
    }

    const lag = source === "d7" ? 7 : 1;
    const label = source === "d7" ? "D-7 persistence" : "D-1 persistence";
    const forecastByDate = buildPersistenceForecast(snapshot, lag);
    return evaluateForecast(snapshot, label, forecastByDate, spec, {
      reference,
      ...(lag === 1 ? { precomputedForecastByDate: reference.d1ByDate } : {}),
      compareToD1: true,
      bootstrapResamples: 2000,
    });
  }, [snapshot, source, spec, reference, usingCustomCsv, csvParseState.parsed, customCsv]);

  // Ensure selectedDate always points to a day present in summary.days (important for partial CSVs)
  useEffect(() => {
    if (summary.days.length === 0) return;
    if (!summary.days.some((d) => d.date === selectedDate)) {
      setSelectedDate(summary.days[0]!.date);
      setHoveredDate(null);
    }
  }, [summary.days, selectedDate]);

  const worstGapDate = useMemo(() => {
    let best = summary.days[0]?.date ?? snapshot.defaultDay;
    let maxGap = -Infinity;
    for (const d of summary.days) {
      if (d.captureGapEurPerMw > maxGap) {
        maxGap = d.captureGapEurPerMw;
        best = d.date;
      }
    }
    return best;
  }, [summary.days, snapshot.defaultDay]);

  const effectiveSelectedDate = summary.days.some((d) => d.date === selectedDate)
    ? selectedDate
    : (summary.days[0]?.date ?? snapshot.defaultDay);

  const activeDate =
    hoveredDate && summary.days.some((d) => d.date === hoveredDate)
      ? hoveredDate
      : effectiveSelectedDate;

  const activeDayIdx = useMemo(() => {
    const idx = summary.days.findIndex((d) => d.date === activeDate);
    return idx >= 0 ? idx : 0;
  }, [summary.days, activeDate]);

  const selectedDayIdx = useMemo(() => {
    const idx = summary.days.findIndex((d) => d.date === effectiveSelectedDate);
    return idx >= 0 ? idx : 0;
  }, [summary.days, effectiveSelectedDate]);

  const activeDay = summary.days[activeDayIdx] ?? summary.days[0]!;

  // Keyboard arrow stepping across delivery days (clears hover pin so detail tracks selection)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === "ArrowLeft" && selectedDayIdx > 0) {
        e.preventDefault();
        setHoveredDate(null);
        setSelectedDate(summary.days[selectedDayIdx - 1]!.date);
      } else if (e.key === "ArrowRight" && selectedDayIdx < summary.days.length - 1) {
        e.preventDefault();
        setHoveredDate(null);
        setSelectedDate(summary.days[selectedDayIdx + 1]!.date);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedDayIdx, summary.days]);

  // Window-level CSV drag-and-drop so a dropped file never navigates the browser away
  useEffect(() => {
    let dragDepth = 0;
    const onDragEnter = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
        dragDepth++;
        setWindowDragging(true);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
      }
    };
    const onDragLeave = () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setWindowDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      dragDepth = 0;
      setWindowDragging(false);
      const file = e.dataTransfer?.files[0];
      if (!file) return;
      e.preventDefault();
      void file.text().then((rawText) => {
        setCustomCsv({ fileName: file.name, rawText });
        setSource("csv");
      });
    };
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  const handleDownloadTemplate = () => {
    const csv = generateCsvTemplate(snapshot);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `foresight-gap-template-${snapshot.id}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleLoadCsv = (fileName: string, rawText: string) => {
    setCustomCsv({ fileName, rawText });
    setSource("csv");
  };

  const forecastProse = usingCustomCsv
    ? customCsv!.fileName
    : source === "d7"
      ? "last week's prices (D-7)"
      : "yesterday's prices (D-1)";

  const partialCoverageNote =
    summary.daysEvaluated < summary.totalEvalDays
      ? ` on the ${summary.daysEvaluated} of ${summary.totalEvalDays} days it covers`
      : "";

  const ci = summary.bootstrap.captureRatioCi95;
  const deltaComp = summary.baselineComparison;
  const deltaEurCi = summary.bootstrap.deltaEurPerMwCi95;
  const deltaCapCi = summary.bootstrap.deltaCaptureRatioCi95;
  const showDeltaLine = (source === "d7" || usingCustomCsv) && deltaComp && deltaEurCi && deltaCapCi;

  return (
    <main className={`page ${windowDragging ? "is-window-dragging" : ""}`}>
      <header className="masthead">
        <div className="masthead-brand">
          <span className="wordmark">foresight-gap</span>
          <span className="masthead-sub">Day-ahead battery revenue capture instrument</span>
        </div>
        <div className="masthead-meta">
          <span>DE-LU 15-min MTU</span>
          {import.meta.env.PROD ? (
            <span
              className="csp-pill"
              title="Production build enforces Content-Security-Policy: connect-src 'none'. Local CSV files never leave the browser."
            >
              connect-src &apos;none&apos;
            </span>
          ) : (
            <span className="csp-pill" title="Strict CSP connect-src 'none' is injected in production builds">
              dev mode
            </span>
          )}
        </div>
      </header>

      <p className="lead-sentence">
        In{" "}
        <InlineParam
          ariaLabel="Evaluation period"
          value={periodId}
          options={PERIOD_OPTIONS}
          onChange={setPeriodId}
        />
        , dispatching on {forecastProse}
        {partialCoverageNote} earned a 1 MW /{" "}
        <InlineParam
          ariaLabel="Battery duration"
          value={durationStr}
          options={DURATION_OPTIONS}
          onChange={setDurationStr}
        />{" "}
        battery (
        <InlineParam
          ariaLabel="Round-trip efficiency"
          value={rteStr}
          options={RTE_OPTIONS}
          onChange={setRteStr}
        />
        ,{" "}
        <InlineParam
          ariaLabel="Maximum daily cycles"
          value={cyclesStr}
          options={CYCLES_OPTIONS}
          onChange={setCyclesStr}
        />
        ,{" "}
        <InlineParam
          ariaLabel="State of charge window"
          value={socStr}
          options={SOC_OPTIONS}
          onChange={setSocStr}
        />
        ) <span className="num">{fmtEur(summary.capturedEurPerMw)}/MW</span>, which is{" "}
        <span className="num">{fmtPct(summary.captureRatio)}</span> of the{" "}
        <span className="num">{fmtEur(summary.perfectEurPerMw)}/MW</span> perfect foresight allowed{" "}
        <span className="ci">
          (95% CI: {fmtPct(ci[0])} to {fmtPct(ci[1])})
        </span>
        . A better forecast is competing for the remaining{" "}
        <span className="num">{fmtEur(summary.remainingGapEurPerMw)}/MW</span>.
      </p>

      {showDeltaLine && (
        <p className="lead-delta">
          Paired against D-1 persistence over {summary.daysEvaluated} days:{" "}
          <span className={deltaComp.deltaEurPerMw >= 0 ? "delta-pos" : "delta-neg"}>
            {fmtSignedEur(deltaComp.deltaEurPerMw)}/MW
          </span>{" "}
          (
          {deltaComp.deltaCaptureRatio >= 0 ? "+" : ""}
          {(deltaComp.deltaCaptureRatio * 100).toFixed(1)} pp, paired 95% CI:{" "}
          {fmtSignedEur(deltaEurCi[0])} to {fmtSignedEur(deltaEurCi[1])}/MW).
        </p>
      )}

      <div className="metric-strip">
        <div className="metric-items">
          <span>
            MAE <strong>€{summary.maeEurMwh.toFixed(2)}/MWh</strong>
          </span>
          <span>
            Top-5% spike MAE <strong>€{summary.top5PctSpikeMaeEurMwh.toFixed(1)}/MWh</strong>
          </span>
          <span>
            Spread-weighted Spearman{" "}
            <strong>{summary.spreadWeightedSpearman.toFixed(3)}</strong>
          </span>
          <span>
            Cycling <strong>{summary.meanCyclesPerDay.toFixed(2)}/d</strong>
          </span>
        </div>
        <div className="provenance-tags">
          <span className="prov-tag">
            <span className="prov-dot prov-dot-measured" />
            Measured: SMARD.de (CC BY 4.0)
          </span>
          <span className="prov-tag">
            <span className="prov-dot prov-dot-computed" />
            Computed: lattice DP
          </span>
        </div>
      </div>

      <div className="source-bar">
        <div className="segmented" role="tablist" aria-label="Forecast source">
          <button
            type="button"
            role="tab"
            aria-selected={source === "d1"}
            className={`seg-btn ${source === "d1" ? "is-active" : ""}`}
            onClick={() => setSource("d1")}
          >
            D-1 persistence
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={source === "d7"}
            className={`seg-btn ${source === "d7" ? "is-active" : ""}`}
            onClick={() => setSource("d7")}
          >
            D-7 persistence
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={source === "csv"}
            className={`seg-btn ${source === "csv" ? "is-active" : ""}`}
            onClick={() => setSource("csv")}
          >
            {customCsv ? `CSV: ${customCsv.fileName}` : "Your forecast CSV (local)"}
          </button>
        </div>

        <div className="source-actions">
          <button type="button" className="text-action" onClick={handleDownloadTemplate}>
            Download 15-min CSV template
          </button>
        </div>
      </div>

      {source === "csv" && (
        <CsvDropControl
          snapshot={snapshot}
          fileName={customCsv?.fileName ?? null}
          parsed={csvParseState.parsed}
          error={csvParseState.error}
          onLoadCsv={handleLoadCsv}
          onClearCsv={() => {
            setCustomCsv(null);
            setSource("d1");
          }}
          onDownloadTemplate={handleDownloadTemplate}
        />
      )}

      <DayStrip
        days={summary.days}
        selectedDate={effectiveSelectedDate}
        hoveredDate={hoveredDate}
        onSelectDate={(date) => {
          setSelectedDate(date);
          setHoveredDate(null);
        }}
        onHoverDate={setHoveredDate}
      />

      <DayDetail
        day={activeDay}
        forecastLabel={summary.forecastLabel}
        hasPrev={selectedDayIdx > 0}
        hasNext={selectedDayIdx < summary.days.length - 1}
        onPrev={() => {
          setHoveredDate(null);
          setSelectedDate(summary.days[Math.max(0, selectedDayIdx - 1)]!.date);
        }}
        onNext={() => {
          setHoveredDate(null);
          setSelectedDate(
            summary.days[Math.min(summary.days.length - 1, selectedDayIdx + 1)]!.date,
          );
        }}
        onJumpWorstGap={() => {
          setHoveredDate(null);
          setSelectedDate(worstGapDate);
        }}
        isWorstGapDay={activeDay.date === worstGapDate}
      />

      <PublishedContext snapshot={snapshot} />
    </main>
  );
}
