import { useEffect } from "react";
import { PUBLISHED_BENCHMARKS } from "../data/published.js";
import type { PriceSnapshot } from "../data/types.js";

interface PublishedContextProps {
  readonly snapshot: PriceSnapshot;
  readonly open: boolean;
  readonly onClose: () => void;
}

export function PublishedContext({ snapshot, open, onClose }: PublishedContextProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Methodology and published benchmarks"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="drawer-sheet">
        <div className="drawer-head">
          <h2 className="drawer-title">Methodology &amp; published benchmarks</h2>
          <button type="button" className="ghost-btn" onClick={onClose}>
            Close
          </button>
        </div>

        <section className="drawer-section">
          <h3>Published benchmarks (not plotted on computed axis)</h3>
          <p>
            Commercial studies do not publish every dispatch constraint (cycle basis, bid
            rejection, end-of-day SoC). Published figures below are kept strictly off the computed
            euro axis; compare capture ratios and paired deltas rather than raw euros across
            studies.
          </p>

          {PUBLISHED_BENCHMARKS.map((bench) => (
            <article key={bench.id} className="published-card">
              <div className="published-kicker">Published · accessed {bench.accessedDate}</div>
              <h4>
                <a href={bench.sourceUrl} target="_blank" rel="noreferrer">
                  {bench.title}
                </a>
              </h4>
              <p className="published-meta">
                {bench.marketAndPeriod} · {bench.batterySpec}
              </p>
              <p>
                {bench.summary}{" "}
                {bench.id === "retwin-de-q1-2026" && (
                  <a
                    href="https://re-twin.energy/blogs/impact-of-day-ahead-forecast"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Re-Twin methodology
                  </a>
                )}
              </p>
              <table className="published-table">
                <thead>
                  <tr>
                    <th>Forecast</th>
                    <th className="num">EUR/MW</th>
                    <th className="num">Capture</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {bench.rows.map((row) => (
                    <tr key={row.forecast}>
                      <td>{row.forecast}</td>
                      <td className="num">
                        {row.eurPerMw !== null ? `€${row.eurPerMw.toLocaleString("en-US")}` : "n/a"}
                      </td>
                      <td className="num">
                        {row.capturePct !== null ? `${row.capturePct.toFixed(1)}%` : "n/a"}
                      </td>
                      <td>{row.note ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </article>
          ))}
        </section>

        <section className="drawer-section">
          <h3>Reference battery model &amp; uncertainty</h3>
          <p>
            Solved exact on a discrete <code>(SoC, cumulative discharged throughput)</code> lattice
            using backward dynamic programming. Each 15-minute MTU picks one signed action,
            excluding simultaneous charge/discharge at negative prices. Floor discretization
            slightly understates raw euros (~3% on default Q1) while keeping capture ratios within
            ~0.2 pp of finer grids; exact ties resolve to acting later.
          </p>
          <p>
            Capture ratio is <code>sum(captured) / sum(perfect)</code> with 2,000 paired
            day-level bootstrap draws. Spread-weighted Spearman weights each delivery day&apos;s
            rank correlation by <code>max(a) - min(a)</code>.
          </p>
        </section>

        <section className="drawer-section">
          <h3>Commercial API integration seam</h3>
          <p>
            This tool does not fabricate vendor curves. Export pre-gate-closure forecasts (for
            example via <code>/forecasts/past?lastIssuedBefore=...</code> before EPEX 12:00 CET) to
            a two-column CSV and drop it into the CSV tab or run{" "}
            <code>pnpm score -- --csv path/to/forecast.csv</code>. Production builds enforce{" "}
            <code>connect-src &apos;none&apos;</code>.
          </p>
        </section>

        <section className="drawer-section">
          <h3>Provenance &amp; non-affiliation</h3>
          <p>
            <strong>{snapshot.label}:</strong> {snapshot.provenance.upstreamSource} via{" "}
            {snapshot.provenance.provider} ({snapshot.provenance.license}). Changes made: prices
            rounded to 2 decimals and regrouped by Europe/Berlin delivery day. Fetched{" "}
            {snapshot.provenance.fetchedAtUtc.slice(0, 10)}, SHA-256{" "}
            <code>{snapshot.provenance.rawSha256.slice(0, 12)}</code>.
          </p>
          <p>
            Independent open-source instrument (MIT license). Not affiliated with or endorsed by
            Electricity Maps, Re-Twin Energy, FlexUp, or Fraunhofer ISE.
          </p>
        </section>
      </div>
    </div>
  );
}
