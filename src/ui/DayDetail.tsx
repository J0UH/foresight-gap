import { useMemo, useState } from "react";
import type { DayEvaluation } from "../core/evaluate.js";

interface DayDetailProps {
  readonly day: DayEvaluation;
  readonly forecastLabel: string;
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onJumpWorstGap: () => void;
  readonly isWorstGapDay: boolean;
}

const WIDTH = 904;
const PRICE_TOP = 18;
const PRICE_H = 166;
const PRICE_BOTTOM = PRICE_TOP + PRICE_H;

const TRACK1_TOP = PRICE_BOTTOM + 24;
const TRACK_H = 38;
const TRACK2_TOP = TRACK1_TOP + TRACK_H + 18;
const TRACK2_BOTTOM = TRACK2_TOP + TRACK_H;
const HEIGHT = TRACK2_BOTTOM + 24;

const PAD_LEFT = 52;
const PAD_RIGHT = 64;

const BERLIN_TIME_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Berlin",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatBerlinTime(unixSec: number): string {
  return BERLIN_TIME_FMT.format(new Date(unixSec * 1000));
}

function buildStepPath(
  values: readonly number[],
  xOfIdx: (i: number) => number,
  yOfPrice: (p: number) => number,
): string {
  const n = values.length;
  if (n === 0) return "";
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const x0 = xOfIdx(i);
    const x1 = xOfIdx(i + 1);
    const y = yOfPrice(values[i]!);
    if (i === 0) {
      parts.push(`M ${x0.toFixed(1)} ${y.toFixed(1)}`);
    } else {
      parts.push(`L ${x0.toFixed(1)} ${y.toFixed(1)}`);
    }
    parts.push(`L ${x1.toFixed(1)} ${y.toFixed(1)}`);
  }
  return parts.join(" ");
}

function niceStep(range: number): number {
  if (range <= 60) return 20;
  if (range <= 160) return 50;
  if (range <= 360) return 100;
  if (range <= 800) return 200;
  return 250;
}

export function DayDetail({
  day,
  forecastLabel,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onJumpWorstGap,
  isWorstGapDay,
}: DayDetailProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const n = day.actualPrices.length;
  const plotW = WIDTH - PAD_LEFT - PAD_RIGHT;
  const xOfIdx = (i: number) => PAD_LEFT + (i / Math.max(1, n)) * plotW;

  const { yMin, yMax, yTicks, peakActualIdx, peakActualVal, hasNegative } = useMemo(() => {
    let minP = Number.POSITIVE_INFINITY;
    let maxP = Number.NEGATIVE_INFINITY;
    let peakIdx = 0;
    let peakVal = Number.NEGATIVE_INFINITY;
    let anyNeg = false;

    for (let i = 0; i < n; i++) {
      const a = day.actualPrices[i]!;
      const f = day.forecastPrices[i]!;
      if (a < minP) minP = a;
      if (f < minP) minP = f;
      if (a > maxP) maxP = a;
      if (f > maxP) maxP = f;
      if (a > peakVal) {
        peakVal = a;
        peakIdx = i;
      }
      if (a < 0) anyNeg = true;
    }

    const rawSpan = Math.max(20, maxP - minP);
    const step = niceStep(rawSpan);
    const lo = minP < 0 ? Math.floor((minP - rawSpan * 0.06) / step) * step : 0;
    const hi = Math.ceil((maxP + rawSpan * 0.08) / step) * step;

    const ticks: number[] = [];
    for (let v = lo; v <= hi + 1e-6; v += step) {
      ticks.push(Math.round(v));
    }

    return {
      yMin: lo,
      yMax: hi,
      yTicks: ticks,
      peakActualIdx: peakIdx,
      peakActualVal: peakVal,
      hasNegative: anyNeg,
    };
  }, [day, n]);

  const yOfPrice = (p: number) =>
    PRICE_TOP + ((yMax - p) / Math.max(1, yMax - yMin)) * PRICE_H;

  const actualPath = useMemo(
    () => buildStepPath(day.actualPrices, xOfIdx, yOfPrice),
    [day.actualPrices, n, yMin, yMax],
  );
  const forecastPath = useMemo(
    () => buildStepPath(day.forecastPrices, xOfIdx, yOfPrice),
    [day.forecastPrices, n, yMin, yMax],
  );

  // Compute max absolute MW for track scaling
  const maxPowerMw = useMemo(() => {
    let m = 1;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(day.forecastSchedule.gridImportMw[i] ?? 0);
      const b = Math.abs(day.perfectSchedule.gridImportMw[i] ?? 0);
      if (a > m) m = a;
      if (b > m) m = b;
    }
    return m;
  }, [day, n]);

  const hourTicks = useMemo(() => {
    // Pick exact Europe/Berlin on-the-hour ticks (works cleanly on 92- and 100-interval DST days)
    const wanted = new Set(["00:00", "06:00", "12:00", "18:00"]);
    const out: Array<{ x: number; label: string }> = [];
    const seen = new Set<string>();
    for (let idx = 0; idx < n; idx++) {
      const label = formatBerlinTime(day.unixSeconds[idx] ?? 0);
      if (wanted.has(label) && !seen.has(label)) {
        seen.add(label);
        out.push({ x: xOfIdx(idx), label });
      }
    }
    out.push({ x: PAD_LEFT + plotW, label: "24:00" });
    return out;
  }, [day.unixSeconds, n, plotW]);

  // Direct end-of-line label positions with simple anti-overlap nudge
  const lastActualY = yOfPrice(day.actualPrices[n - 1] ?? 0);
  const lastForecastY = yOfPrice(day.forecastPrices[n - 1] ?? 0);
  let actualLabelY = lastActualY;
  let forecastLabelY = lastForecastY;
  if (Math.abs(actualLabelY - forecastLabelY) < 13) {
    if (actualLabelY <= forecastLabelY) {
      actualLabelY = Math.max(PRICE_TOP + 10, actualLabelY - 6);
      forecastLabelY = Math.min(PRICE_BOTTOM - 4, forecastLabelY + 7);
    } else {
      forecastLabelY = Math.max(PRICE_TOP + 10, forecastLabelY - 6);
      actualLabelY = Math.min(PRICE_BOTTOM - 4, actualLabelY + 7);
    }
  }

  const slotW = plotW / Math.max(1, n);
  const zeroPriceY = yOfPrice(0);
  const dstNote =
    n === 92
      ? "92 intervals (DST spring forward)"
      : n === 100
        ? "100 intervals (DST fall back)"
        : "96 x 15-min";

  const describeMw = (mw: number): string => {
    if (mw > 0.01) return `charge +${mw.toFixed(2)} MW`;
    if (mw < -0.01) return `discharge ${mw.toFixed(2)} MW`;
    return "idle";
  };

  return (
    <section className="viz-section" aria-label="Selected day prices and battery dispatch">
      <div className="viz-header">
        <div className="day-nav-bar">
          <h2 className="viz-title">{day.date}</h2>
          <span className="viz-hint">({dstNote})</span>
          <button
            type="button"
            className="day-nav-btn"
            onClick={onPrev}
            disabled={!hasPrev}
            aria-label="Previous day"
          >
            &larr;
          </button>
          <button
            type="button"
            className="day-nav-btn"
            onClick={onNext}
            disabled={!hasNext}
            aria-label="Next day"
          >
            &rarr;
          </button>
          {!isWorstGapDay && (
            <button type="button" className="day-nav-btn" onClick={onJumpWorstGap}>
              Jump to largest gap
            </button>
          )}
        </div>

        <div className="day-stats">
          <span>
            Spread <strong>€{Math.round(day.spreadEurMwh)}/MWh</strong>
          </span>
          <span>
            Captured <strong>€{Math.round(day.forecastSchedule.revenueEurPerMw)}</strong> / €
            {Math.round(day.perfectSchedule.revenueEurPerMw)}/MW
          </span>
          <span>
            Gap{" "}
            <strong style={{ color: day.captureGapEurPerMw > 0 ? "var(--loss)" : "var(--ink)" }}>
              €{Math.round(day.captureGapEurPerMw)}/MW
            </strong>
          </span>
          <span>
            Spearman{" "}
            <strong>{Number.isFinite(day.spearman) ? day.spearman.toFixed(2) : "n/a"}</strong>
          </span>
          <span>
            MAE <strong>€{day.maeEurMwh.toFixed(1)}</strong>
          </span>
        </div>
      </div>

      <div className="chart-scroll">
        <svg
          className="chart-svg"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          role="img"
          aria-label={`15-minute price curves and battery dispatch for ${day.date}`}
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const svgX = ((e.clientX - rect.left) / rect.width) * WIDTH;
            if (svgX < PAD_LEFT || svgX > PAD_LEFT + plotW) {
              setHoverIdx(null);
              return;
            }
            const idx = Math.min(n - 1, Math.max(0, Math.floor(((svgX - PAD_LEFT) / plotW) * n)));
            setHoverIdx(idx);
          }}
        >
        {/* Negative-price shaded band */}
        {hasNegative && zeroPriceY < PRICE_BOTTOM && (
          <rect
            x={PAD_LEFT}
            y={zeroPriceY}
            width={plotW}
            height={PRICE_BOTTOM - zeroPriceY}
            fill="var(--negative-tint)"
          />
        )}

        {/* Horizontal gridlines and price labels */}
        {yTicks.map((tick) => {
          const y = yOfPrice(tick);
          const isZero = tick === 0;
          return (
            <g key={tick}>
              <line
                x1={PAD_LEFT}
                x2={PAD_LEFT + plotW}
                y1={y}
                y2={y}
                stroke={isZero ? "var(--rule-strong)" : "var(--rule)"}
                strokeDasharray={isZero ? undefined : "2 3"}
              />
              <text x={PAD_LEFT - 8} y={y + 3.5} textAnchor="end" className="chart-axis-text">
                {tick < 0 ? `-€${Math.abs(tick)}` : `€${tick}`}
              </text>
            </g>
          );
        })}

        {/* Forecast curve (dashed steel cobalt so overlap never hides actual) */}
        <path
          d={forecastPath}
          fill="none"
          stroke="var(--forecast-line)"
          strokeWidth={1.45}
          strokeDasharray="4 3"
          opacity={0.92}
        />

        {/* Actual measured price curve (crisp black ink) */}
        <path d={actualPath} fill="none" stroke="var(--ink)" strokeWidth={1.8} />

        {/* Direct peak price callout on actual curve */}
        {(() => {
          const px = xOfIdx(peakActualIdx + 0.5);
          const py = yOfPrice(peakActualVal);
          const anchor = px > PAD_LEFT + plotW - 95 ? "end" : px < PAD_LEFT + 95 ? "start" : "middle";
          const dx = anchor === "end" ? -6 : anchor === "start" ? 6 : 0;
          return (
            <g>
              <circle cx={px} cy={py} r={2.8} fill="var(--ink)" />
              <text
                x={px + dx}
                y={Math.max(11, py - 6)}
                textAnchor={anchor}
                className="chart-axis-text"
                style={{ fill: "var(--ink)", fontWeight: 600 }}
              >
                peak €{peakActualVal.toFixed(0)} at{" "}
                {formatBerlinTime(day.unixSeconds[peakActualIdx] ?? 0)}
              </text>
            </g>
          );
        })()}

        {/* Direct end-of-line series labels (no legend box) */}
        <text
          x={PAD_LEFT + plotW + 6}
          y={actualLabelY + 4}
          className="chart-direct-label"
          fill="var(--ink)"
        >
          Actual
        </text>
        <text
          x={PAD_LEFT + plotW + 6}
          y={forecastLabelY + 4}
          className="chart-direct-label"
          fill="var(--forecast-line)"
        >
          Forecast
        </text>

        {/* Dispatch Track 1: Forecast schedule */}
        <g>
          <text
            x={PAD_LEFT}
            y={TRACK1_TOP - 5}
            className="chart-axis-text"
            style={{ fill: "var(--ink-secondary)", fontWeight: 500 }}
          >
            {forecastLabel} dispatch (up: charge, down: discharge)
          </text>
          <line
            x1={PAD_LEFT}
            x2={PAD_LEFT + plotW}
            y1={TRACK1_TOP + TRACK_H / 2}
            y2={TRACK1_TOP + TRACK_H / 2}
            stroke="var(--rule-strong)"
          />
          {Array.from(day.forecastSchedule.gridImportMw).map((mw, idx) => {
            if (Math.abs(mw) < 1e-4) return null;
            const halfH = TRACK_H / 2 - 2;
            const h = (Math.abs(mw) / maxPowerMw) * halfH;
            const midY = TRACK1_TOP + TRACK_H / 2;
            const y = mw > 0 ? midY - h : midY;
            return (
              <rect
                key={idx}
                x={xOfIdx(idx) + 0.5}
                y={y}
                width={Math.max(1.5, slotW - 1)}
                height={h}
                fill={mw > 0 ? "var(--charge)" : "var(--discharge)"}
                opacity={0.9}
              />
            );
          })}
          <text
            x={PAD_LEFT + plotW + 6}
            y={TRACK1_TOP + TRACK_H / 2 + 4}
            className="chart-axis-text"
          >
            {day.forecastSchedule.cyclesUsed.toFixed(2)} cyc
          </text>
        </g>

        {/* Dispatch Track 2: Perfect foresight reference */}
        <g>
          <text
            x={PAD_LEFT}
            y={TRACK2_TOP - 5}
            className="chart-axis-text"
            style={{ fill: "var(--ink-muted)" }}
          >
            Perfect foresight dispatch (reference)
          </text>
          <line
            x1={PAD_LEFT}
            x2={PAD_LEFT + plotW}
            y1={TRACK2_TOP + TRACK_H / 2}
            y2={TRACK2_TOP + TRACK_H / 2}
            stroke="var(--rule)"
          />
          {Array.from(day.perfectSchedule.gridImportMw).map((mw, idx) => {
            if (Math.abs(mw) < 1e-4) return null;
            const halfH = TRACK_H / 2 - 2;
            const h = (Math.abs(mw) / maxPowerMw) * halfH;
            const midY = TRACK2_TOP + TRACK_H / 2;
            const y = mw > 0 ? midY - h : midY;
            return (
              <rect
                key={idx}
                x={xOfIdx(idx) + 0.5}
                y={y}
                width={Math.max(1.5, slotW - 1)}
                height={h}
                fill={mw > 0 ? "var(--charge)" : "var(--discharge)"}
                opacity={0.48}
              />
            );
          })}
          <text
            x={PAD_LEFT + plotW + 6}
            y={TRACK2_TOP + TRACK_H / 2 + 4}
            className="chart-axis-text"
          >
            {day.perfectSchedule.cyclesUsed.toFixed(2)} cyc
          </text>
        </g>

        {/* Interactive crosshair across price curve and both dispatch tracks */}
        {hoverIdx !== null && (
          <g pointerEvents="none">
            <line
              x1={xOfIdx(hoverIdx + 0.5)}
              x2={xOfIdx(hoverIdx + 0.5)}
              y1={PRICE_TOP}
              y2={TRACK2_BOTTOM}
              stroke="var(--ink-muted)"
              strokeDasharray="2 2"
            />
            <circle
              cx={xOfIdx(hoverIdx + 0.5)}
              cy={yOfPrice(day.actualPrices[hoverIdx]!)}
              r={3.5}
              fill="var(--ink)"
            />
            <circle
              cx={xOfIdx(hoverIdx + 0.5)}
              cy={yOfPrice(day.forecastPrices[hoverIdx]!)}
              r={3}
              fill="var(--forecast-line)"
            />
          </g>
        )}

        {/* Shared time axis */}
        {hourTicks.map((t, pos) => (
          <text
            key={pos}
            x={t.x}
            y={HEIGHT - 4}
            textAnchor={pos === 0 ? "start" : pos === hourTicks.length - 1 ? "end" : "middle"}
            className="chart-axis-text"
          >
            {t.label}
          </text>
        ))}
        <text
          x={PAD_LEFT + plotW + 6}
          y={HEIGHT - 4}
          className="chart-axis-text"
        >
          Berlin
        </text>
        </svg>
      </div>

      {/* Fixed-height single-line scrub readout */}
      <div className="chart-readout">
        {hoverIdx !== null ? (
          <>
            {formatBerlinTime(day.unixSeconds[hoverIdx] ?? 0)} CET/CEST | Actual €
            {(day.actualPrices[hoverIdx] ?? 0).toFixed(2)}/MWh | Forecast €
            {(day.forecastPrices[hoverIdx] ?? 0).toFixed(2)}/MWh | Forecast:{" "}
            {describeMw(day.forecastSchedule.gridImportMw[hoverIdx] ?? 0)} | Perfect:{" "}
            {describeMw(day.perfectSchedule.gridImportMw[hoverIdx] ?? 0)}
          </>
        ) : (
          <>Move pointer across the day to read 15-minute prices and dispatch actions. Use left/right arrow keys to step days.</>
        )}
      </div>
    </section>
  );
}
