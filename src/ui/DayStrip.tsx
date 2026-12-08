import { useMemo } from "react";
import type { DayEvaluation } from "../core/evaluate.js";

interface DayStripProps {
  readonly days: readonly DayEvaluation[];
  readonly selectedDate: string;
  readonly hoveredDate: string | null;
  readonly onSelectDate: (date: string) => void;
  readonly onHoverDate: (date: string | null) => void;
}

const WIDTH = 936;
const HEIGHT = 148;
const PAD_LEFT = 44;
const PAD_RIGHT = 10;
const PAD_TOP = 18;
const PAD_BOTTOM = 22;

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const m = Number(parts[1]) - 1;
  const d = Number(parts[2]);
  return `${months[m] ?? ""} ${d}`;
}

export function DayStrip({
  days,
  selectedDate,
  hoveredDate,
  onSelectDate,
  onHoverDate,
}: DayStripProps) {
  const plotW = WIDTH - PAD_LEFT - PAD_RIGHT;
  const plotH = HEIGHT - PAD_TOP - PAD_BOTTOM;

  const { maxRev, minRev, worstGapDate, tickIndices } = useMemo(() => {
    let maxVal = 100;
    let minVal = 0;
    let worstGap = -Infinity;
    let worstDate = days[0]?.date ?? "";

    for (const d of days) {
      const p = d.perfectSchedule.revenueEurPerMw;
      const c = d.forecastSchedule.revenueEurPerMw;
      if (p > maxVal) maxVal = p;
      if (c > maxVal) maxVal = c;
      if (c < minVal) minVal = c;
      if (d.captureGapEurPerMw > worstGap) {
        worstGap = d.captureGapEurPerMw;
        worstDate = d.date;
      }
    }

    const ceilMax = Math.ceil(maxVal / 50) * 50;
    const floorMin = minVal < 0 ? Math.floor(minVal / 50) * 50 : 0;

    const ticks: number[] = [];
    if (days.length > 0) {
      ticks.push(0);
      const step = Math.max(1, Math.round(days.length / 5));
      for (let i = step; i < days.length - Math.floor(step / 2); i += step) {
        if (!ticks.includes(i)) ticks.push(i);
      }
      if (!ticks.includes(days.length - 1)) {
        ticks.push(days.length - 1);
      }
    }

    return {
      maxRev: ceilMax,
      minRev: floorMin,
      worstGapDate: worstDate,
      tickIndices: ticks,
    };
  }, [days]);

  const span = Math.max(1, maxRev - minRev);
  const yOf = (val: number) => PAD_TOP + ((maxRev - val) / span) * plotH;
  const zeroY = yOf(0);
  const barSlot = days.length > 0 ? plotW / days.length : plotW;
  const barWidth = Math.max(2.5, Math.min(20, barSlot * 0.74));

  const activeDate = hoveredDate ?? selectedDate;
  const activeDay = days.find((d) => d.date === activeDate) ?? days[0];

  return (
    <section className="panel" aria-label="Daily battery revenue capture strip">
      <div className="panel-head">
        <div className="panel-title-group">
          <h2 className="panel-title">Daily revenue</h2>
          <div className="inline-legend">
            <span className="swatch-item">
              <span className="swatch swatch-perfect" />
              Perfect
            </span>
            <span className="swatch-item">
              <span className="swatch swatch-captured" />
              Captured
            </span>
          </div>
        </div>
        <div className="panel-meta">
          {activeDay
            ? `${activeDay.date} · €${Math.round(activeDay.forecastSchedule.revenueEurPerMw)} / €${Math.round(activeDay.perfectSchedule.revenueEurPerMw)}/MW · gap €${Math.round(activeDay.captureGapEurPerMw)}`
            : ""}
        </div>
      </div>

      <div className="chart-scroll">
        <svg
          className="chart-svg"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          role="img"
          aria-label="Bar strip comparing daily perfect foresight revenue against forecast captured revenue"
          onMouseLeave={() => onHoverDate(null)}
        >
          <line
            x1={PAD_LEFT}
            x2={WIDTH - PAD_RIGHT}
            y1={PAD_TOP}
            y2={PAD_TOP}
            stroke="var(--border)"
            strokeDasharray="2 3"
          />
          <line
            x1={PAD_LEFT}
            x2={WIDTH - PAD_RIGHT}
            y1={yOf(maxRev / 2)}
            y2={yOf(maxRev / 2)}
            stroke="var(--border)"
            strokeDasharray="2 3"
          />
          <line
            x1={PAD_LEFT}
            x2={WIDTH - PAD_RIGHT}
            y1={zeroY}
            y2={zeroY}
            stroke="var(--border-strong)"
          />

          <text x={PAD_LEFT - 7} y={PAD_TOP + 3.5} textAnchor="end" className="chart-axis-text">
            €{maxRev}
          </text>
          <text
            x={PAD_LEFT - 7}
            y={yOf(maxRev / 2) + 3.5}
            textAnchor="end"
            className="chart-axis-text"
          >
            €{Math.round(maxRev / 2)}
          </text>
          <text x={PAD_LEFT - 7} y={zeroY + 3.5} textAnchor="end" className="chart-axis-text">
            €0
          </text>

          {days.map((day, idx) => {
            const cx = PAD_LEFT + (idx + 0.5) * barSlot;
            const x = cx - barWidth / 2;
            const perf = day.perfectSchedule.revenueEurPerMw;
            const cap = day.forecastSchedule.revenueEurPerMw;
            const isSelected = day.date === selectedDate;
            const isHovered = day.date === hoveredDate;
            const isWorst = day.date === worstGapDate;

            const perfTop = yOf(Math.max(0, perf));
            const perfH = Math.max(0, zeroY - perfTop);

            const capTop = cap >= 0 ? yOf(cap) : zeroY;
            const capH = Math.abs(yOf(cap) - zeroY);

            return (
              <g
                key={day.date}
                style={{ cursor: "pointer" }}
                onMouseEnter={() => onHoverDate(day.date)}
                onClick={() => onSelectDate(day.date)}
              >
                <rect
                  x={PAD_LEFT + idx * barSlot}
                  y={PAD_TOP - 6}
                  width={barSlot}
                  height={plotH + 12}
                  fill={
                    isSelected
                      ? "var(--accent-soft)"
                      : isHovered
                        ? "rgba(17, 17, 16, 0.04)"
                        : "transparent"
                  }
                />

                <rect
                  x={x}
                  y={perfTop}
                  width={barWidth}
                  height={perfH}
                  fill={isSelected ? "#d0d4e2" : "var(--perfect-bar)"}
                  rx={1.5}
                />

                <rect
                  x={x}
                  y={capTop}
                  width={barWidth}
                  height={capH}
                  fill={
                    cap < 0
                      ? "var(--loss)"
                      : isSelected
                        ? "var(--accent)"
                        : "var(--captured-bar)"
                  }
                  rx={1.5}
                />

                {isWorst && (
                  <circle
                    cx={cx}
                    cy={Math.max(7, perfTop - 5)}
                    r={2.5}
                    fill="var(--loss)"
                  />
                )}

                {isSelected && (
                  <line
                    x1={cx}
                    x2={cx}
                    y1={zeroY + 2}
                    y2={zeroY + 7}
                    stroke="var(--accent)"
                    strokeWidth={2}
                  />
                )}
              </g>
            );
          })}

          {(() => {
            const worstIdx = days.findIndex((d) => d.date === worstGapDate);
            if (worstIdx < 0) return null;
            const worstDay = days[worstIdx]!;
            const cx = PAD_LEFT + (worstIdx + 0.5) * barSlot;
            const anchor = cx > WIDTH - 180 ? "end" : cx < PAD_LEFT + 130 ? "start" : "middle";
            const xText = anchor === "end" ? cx - 6 : anchor === "start" ? cx + 6 : cx;
            return (
              <text
                x={xText}
                y={10}
                textAnchor={anchor}
                className="chart-axis-text"
                style={{ fill: "var(--loss)" }}
              >
                worst gap · {formatShortDate(worstDay.date)} (-€
                {Math.round(worstDay.captureGapEurPerMw)}/MW)
              </text>
            );
          })()}

          {tickIndices.map((idx) => {
            const d = days[idx];
            if (!d) return null;
            const cx = PAD_LEFT + (idx + 0.5) * barSlot;
            const anchor = idx === 0 ? "start" : idx === days.length - 1 ? "end" : "middle";
            return (
              <text
                key={d.date}
                x={cx}
                y={HEIGHT - 4}
                textAnchor={anchor}
                className="chart-axis-text"
              >
                {formatShortDate(d.date)}
              </text>
            );
          })}
        </svg>
      </div>
    </section>
  );
}
