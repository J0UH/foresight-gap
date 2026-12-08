import { PUBLISHED_BENCHMARKS } from "../data/published.js";
import type { PriceSnapshot } from "../data/types.js";

interface PublishedContextProps {
  readonly snapshot: PriceSnapshot;
}

export function PublishedContext({ snapshot }: PublishedContextProps) {
  return (
    <section className="context-section" aria-label="Published benchmarks and methodology">
      <h2 className="context-heading">Published context (cited separately, not plotted above)</h2>
      <p className="context-intro">
        Commercial backtests rarely publish every dispatch constraint (cycle counting basis, bid
        rejection, or end-of-day SoC boundary). To avoid false precision, published figures below
        are kept strictly off the computed euro axis. Compare capture ratios and paired deltas
        rather than raw euros across studies.
      </p>

      <div className="published-grid">
        {PUBLISHED_BENCHMARKS.map((bench) => (
          <article key={bench.id} className="published-block">
            <div className="published-kicker">
              Published | accessed {bench.accessedDate}
            </div>
            <h3 className="published-title">
              <a href={bench.sourceUrl} target="_blank" rel="noreferrer">
                {bench.title}
              </a>
            </h3>
            <p className="published-meta">
              {bench.marketAndPeriod} | {bench.batterySpec}
            </p>
            <p className="published-summary">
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
      </div>

      <div className="seam-note">
        <strong>Where a commercial forecast plugs in:</strong> This repository does not fabricate
        a synthetic vendor curve. To benchmark Electricity Maps GridCast or any trading-desk model
        on the same SMARD.de price snapshots, export historical day-ahead forecasts issued before
        the EPEX 12:00 CET gate closure (for example via{" "}
        <code>/forecasts/past?lastIssuedBefore=...</code>) to a two-column CSV and score it locally
        above or via <code>pnpm score -- --csv path/to/forecast.csv</code>.
      </div>

      <footer className="footer">
        <div>
          <strong>Data provenance ({snapshot.label}):</strong> {snapshot.provenance.upstreamSource}{" "}
          via {snapshot.provenance.provider}, licensed under {snapshot.provenance.license}. Changes
          made: prices rounded to 2 decimals and grouped into Europe/Berlin delivery days. Snapshot
          fetched {snapshot.provenance.fetchedAtUtc.slice(0, 10)} (SHA-256{" "}
          <code>{snapshot.provenance.rawSha256.slice(0, 12)}</code>).
        </div>
        <div>
          <strong>Method:</strong> Backward dynamic programming solved exact on a discrete (SoC,
          cumulative discharged throughput) lattice. Single signed action per 15-minute MTU
          excludes simultaneous charge and discharge at negative prices; floor discretization
          slightly understates raw euros (by ~3% on default Q1) while keeping capture ratios within
          ~0.2 pp of finer grids. Exact ties resolve to acting later. Spread-weighted Spearman
          weights each delivery day&apos;s rank correlation by{" "}
          <code>max(a) - min(a)</code>.
        </div>
        <div>
          <strong>Notice:</strong> Independent open-source measuring instrument (MIT license). Not
          affiliated with or endorsed by Electricity Maps, Re-Twin Energy, FlexUp, or Fraunhofer
          ISE.
        </div>
      </footer>
    </section>
  );
}
