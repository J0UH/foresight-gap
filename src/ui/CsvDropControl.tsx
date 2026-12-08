import { useRef, useState } from "react";
import type { ParsedCsvForecast } from "../core/csv.js";
import type { PriceSnapshot } from "../data/types.js";

interface CsvDropControlProps {
  readonly snapshot: PriceSnapshot;
  readonly fileName: string | null;
  readonly parsed: ParsedCsvForecast | null;
  readonly error: string | null;
  readonly onLoadCsv: (fileName: string, rawText: string) => void;
  readonly onClearCsv: () => void;
  readonly onDownloadTemplate: () => void;
}

export function CsvDropControl({
  snapshot,
  fileName,
  parsed,
  error,
  onLoadCsv,
  onClearCsv,
  onDownloadTemplate,
}: CsvDropControlProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const readFile = async (file: File) => {
    const text = await file.text();
    onLoadCsv(file.name, text);
  };

  return (
    <div
      className={`csv-drop ${dragging ? "is-dragging" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files[0];
        if (file) {
          void readFile(file);
        }
      }}
    >
      <div className="csv-drop-copy">
        {fileName && parsed ? (
          <>
            <strong>{fileName}</strong> matched{" "}
            <strong>
              {parsed.matchedDays} of {parsed.totalEvalDays}
            </strong>{" "}
            evaluation days in {snapshot.label} ({parsed.format} format). Parsed locally in this
            browser tab.
          </>
        ) : (
          <>
            <strong>Score your own day-ahead forecast (or a GridCast export) locally.</strong> Drop
            a CSV with <code>timestamp_utc,forecast_eur_mwh</code> or{" "}
            <code>date,interval,forecast_eur_mwh</code> for {snapshot.label}. Nothing leaves your
            machine; the production build enforces <code>connect-src &apos;none&apos;</code>.
          </>
        )}
      </div>

      <div className="csv-drop-actions">
        <input
          ref={inputRef}
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          style={{ display: "none" }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void readFile(file);
            }
            e.target.value = "";
          }}
        />
        <button
          type="button"
          className="btn-quiet"
          onClick={() => inputRef.current?.click()}
        >
          {fileName ? "Replace CSV" : "Choose CSV file"}
        </button>
        {fileName && (
          <button type="button" className="text-action" onClick={onClearCsv}>
            Clear
          </button>
        )}
        <button type="button" className="text-action" onClick={onDownloadTemplate}>
          Download template
        </button>
      </div>

      {error && <div className="csv-feedback is-error">{error}</div>}
      {!error && parsed && parsed.warnings.length > 0 && (
        <div className="csv-feedback is-warn">{parsed.warnings.join(" ")}</div>
      )}
    </div>
  );
}
