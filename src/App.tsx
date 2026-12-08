import { useEffect, useMemo, useRef, useState } from "react";
import { buildPersistenceForecast } from "./core/baselines.js";
import {
  generateCsvTemplate,
  generateSampleBlendCsv,
  parseForecastCsv,
  type ParsedCsvForecast,
} from "./core/csv.js";
import { computeReferenceSchedules, evaluateForecast } from "./core/evaluate.js";
import { DEFAULT_RETWIN_SPEC, type BatterySpec } from "./core/types.js";
import { getSnapshot, SNAPSHOTS } from "./data/datasets.js";
import type { PriceSnapshot } from "./data/types.js";
import { DayDetail } from "./ui/DayDetail.js";
import { DayStrip } from "./ui/DayStrip.js";
import { PublishedContext } from "./ui/PublishedContext.js";

type BaselineKind = "d1" | "d7";

const PERIOD_LABELS: Record<PriceSnapshot["id"], string> = {
  "q1-2026": "Q1 2026",
  "sep-2026": "Sep 2026",
  "nov-dec-2026": "Nov–Dec 2026",
};

const DURATIONS = ["1", "2", "4"] as const;
const RTES = [
  { value: "0.85", label: "85%" },
  { value: "0.9025", label: "90.25%" },
  { value: "0.95", label: "95%" },
] as const;
const CYCLES = ["1", "1.5", "2"] as const;
const SOCS = [
  { value: "0.10-0.90", label: "10–90%" },
  { value: "0.05-0.95", label: "5–95%" },
  { value: "0.00-1.00", label: "0–100%" },
] as const;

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
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [periodId, setPeriodId] = useState<PriceSnapshot["id"]>("q1-2026");
  const [baseline, setBaseline] = useState<BaselineKind>("d1");
  const [durationStr, setDurationStr] = useState<string>("2");
  const [rteStr, setRteStr] = useState<string>("0.9025");
  const [cyclesStr, setCyclesStr] = useState<string>("1.5");
  const [socStr, setSocStr] = useState<string>("0.10-0.90");
  const [specOpen, setSpecOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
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

  const reference = useMemo(
    () => computeReferenceSchedules(snapshot, spec),
    [snapshot, spec],
  );

  const usingCustomCsv = csvParseState.parsed !== null && customCsv !== null;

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

    const lag = baseline === "d7" ? 7 : 1;
    const label = baseline === "d7" ? "D-7 persistence" : "D-1 persistence";
    const forecastByDate = buildPersistenceForecast(snapshot, lag);
    return evaluateForecast(snapshot, label, forecastByDate, spec, {
      reference,
      ...(lag === 1 ? { precomputedForecastByDate: reference.d1ByDate } : {}),
      compareToD1: true,
      bootstrapResamples: 2000,
    });
  }, [snapshot, baseline, spec, reference, usingCustomCsv, csvParseState.parsed, customCsv]);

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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (drawerOpen || e.altKey || e.metaKey || e.ctrlKey) return;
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
  }, [drawerOpen, selectedDayIdx, summary.days]);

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

  const handleLoadSample = () => {
    const rawText = generateSampleBlendCsv(snapshot);
    setCustomCsv({ fileName: `sample-d1-d7-blend-${snapshot.id}.csv`, rawText });
  };

  const ci = summary.bootstrap.captureRatioCi95;
  const deltaComp = summary.baselineComparison;
  const deltaEurCi = summary.bootstrap.deltaEurPerMwCi95;
  const showDelta = (baseline === "d7" || usingCustomCsv) && deltaComp && deltaEurCi;
  const rteCompact = rteStr === "0.9025" ? "90.3%" : `${Math.round(Number(rteStr) * 100)}%`;

  return (
    <main className={`shell ${windowDragging ? "is-window-dragging" : ""}`}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.txt,text/csv,text/plain"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void file.text().then((rawText) => setCustomCsv({ fileName: file.name, rawText }));
          }
          e.target.value = "";
        }}
      />

      <header className="topbar">
        <div className="brand">
          <span className="wordmark">foresight-gap</span>
          <span className="zone-tag">DE-LU · 15m</span>
        </div>
        <div className="topbar-right">
          <span
            className="local-badge"
            title={
              import.meta.env.PROD
                ? "Production build enforces Content-Security-Policy: connect-src 'none'. Local CSV files never leave the browser."
                : "Dev mode (strict CSP connect-src 'none' is injected in production builds)"
            }
          >
            <span className="local-dot" />
            {import.meta.env.PROD ? "Local only" : "Dev"}
          </span>
          <button type="button" className="ghost-btn" onClick={() => setDrawerOpen(true)}>
            Methodology &amp; benchmarks
          </button>
        </div>
      </header>

      <div className="toolbar">
        <div className="toolbar-left">
          <div className="range-group" role="group" aria-label="Evaluation period">
            {SNAPSHOTS.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={periodId === s.id}
                className={`range-btn ${periodId === s.id ? "is-active" : ""}`}
                onClick={() => setPeriodId(s.id)}
              >
                {PERIOD_LABELS[s.id]}
              </button>
            ))}
          </div>

          <span className="toolbar-divider" aria-hidden="true" />

          <button
            type="button"
            className={`spec-toggle ${specOpen ? "is-open" : ""}`}
            aria-expanded={specOpen}
            onClick={() => setSpecOpen((v) => !v)}
          >
            <span>
              1 MW / {durationStr}h · {rteCompact} · {cyclesStr}c
            </span>
            <span className="chevron" aria-hidden="true">
              &#9662;
            </span>
          </button>
        </div>

        <div className="toolbar-right">
          {!usingCustomCsv && (
            <button
              type="button"
              className="ghost-btn"
              onClick={() => setBaseline((b) => (b === "d1" ? "d7" : "d1"))}
              title="Toggle built-in persistence baseline between yesterday (D-1) and last week (D-7)"
            >
              Baseline: {baseline === "d1" ? "D-1" : "D-7"}
            </button>
          )}
          <button
            type="button"
            className="ghost-btn"
            onClick={handleLoadSample}
            title="Scores a strictly leakage-free 50/50 blend of D-1 and D-7 prices through the local CSV parser"
          >
            Try sample
          </button>
          <button type="button" className="ghost-btn" onClick={handleDownloadTemplate}>
            Template
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => fileInputRef.current?.click()}
          >
            {customCsv ? "Replace CSV" : "Score CSV"}
          </button>
        </div>
      </div>

      {specOpen && (
        <div className="spec-panel" aria-label="Battery parameters">
          <div className="spec-group">
            <span className="spec-label">Duration</span>
            <div className="pill-row">
              {DURATIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`pill-btn ${durationStr === d ? "is-active" : ""}`}
                  onClick={() => setDurationStr(d)}
                >
                  {d}h
                </button>
              ))}
            </div>
          </div>

          <div className="spec-group">
            <span className="spec-label">RTE</span>
            <div className="pill-row">
              {RTES.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  className={`pill-btn ${rteStr === r.value ? "is-active" : ""}`}
                  onClick={() => setRteStr(r.value)}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div className="spec-group">
            <span className="spec-label">Cycles/d</span>
            <div className="pill-row">
              {CYCLES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`pill-btn ${cyclesStr === c ? "is-active" : ""}`}
                  onClick={() => setCyclesStr(c)}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div className="spec-group">
            <span className="spec-label">SoC</span>
            <div className="pill-row">
              {SOCS.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  className={`pill-btn ${socStr === s.value ? "is-active" : ""}`}
                  onClick={() => setSocStr(s.value)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {customCsv && (
        <div className="csv-banner">
          <div className="csv-status">
            {csvParseState.parsed ? (
              <>
                <strong>{customCsv.fileName}</strong> · {csvParseState.parsed.matchedDays}/
                {csvParseState.parsed.totalEvalDays} days matched locally
                {csvParseState.parsed.warnings.length > 0 && (
                  <span className="csv-inline-warn">
                    {" "}
                    · {csvParseState.parsed.warnings.join(" ")}
                  </span>
                )}
              </>
            ) : (
              <span className="csv-inline-error">
                <strong>{customCsv.fileName}:</strong> {csvParseState.error}
              </span>
            )}
          </div>
          <button type="button" className="ghost-btn" onClick={() => setCustomCsv(null)}>
            Clear CSV
          </button>
        </div>
      )}

      <section className="kpi-strip" aria-label="Period revenue capture summary">
        <div>
          <div className="kpi-label">
            Revenue capture
            {summary.daysEvaluated < summary.totalEvalDays && (
              <span className="partial-pill">
                {summary.daysEvaluated}/{summary.totalEvalDays}d
              </span>
            )}
          </div>
          <div className="kpi-value">{fmtPct(summary.captureRatio)}</div>
          <div className="kpi-sub">
            95% CI {fmtPct(ci[0])}–{fmtPct(ci[1])}
          </div>
        </div>

        <div>
          <div className="kpi-label">Foresight gap</div>
          <div className="kpi-value">{fmtEur(summary.remainingGapEurPerMw)}/MW</div>
          <div className="kpi-sub">
            {fmtEur(summary.capturedEurPerMw)} / {fmtEur(summary.perfectEurPerMw)} perfect
          </div>
        </div>

        <div>
          <div className="kpi-label">SW Spearman</div>
          <div className="kpi-value">{summary.spreadWeightedSpearman.toFixed(3)}</div>
          <div className="kpi-sub">
            MAE €{summary.maeEurMwh.toFixed(1)} · Spike €{summary.top5PctSpikeMaeEurMwh.toFixed(0)}
          </div>
        </div>

        {showDelta && (
          <div>
            <div className="kpi-label">vs. D-1 (paired)</div>
            <div
              className={`kpi-value ${deltaComp.deltaEurPerMw >= 0 ? "is-gain" : "is-loss"}`}
            >
              {fmtSignedEur(deltaComp.deltaEurPerMw)}/MW
            </div>
            <div className="kpi-sub">
              {deltaComp.deltaCaptureRatio >= 0 ? "+" : ""}
              {(deltaComp.deltaCaptureRatio * 100).toFixed(1)} pp · CI{" "}
              {fmtSignedEur(deltaEurCi[0])} to {fmtSignedEur(deltaEurCi[1])}
            </div>
          </div>
        )}
      </section>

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

      <footer className="micro-footer">
        <span>
          Drop a forecast CSV anywhere to score locally · Measured: SMARD.de (CC BY 4.0) via
          Energy-Charts · MIT
        </span>
        <button type="button" className="micro-link" onClick={() => setDrawerOpen(true)}>
          Published studies &amp; provenance &rarr;
        </button>
      </footer>

      <PublishedContext
        snapshot={snapshot}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />
    </main>
  );
}
