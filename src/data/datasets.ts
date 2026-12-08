import q1Raw from "./snapshots/q1-2026.json" with { type: "json" };
import sepRaw from "./snapshots/sep-2026.json" with { type: "json" };
import novDecRaw from "./snapshots/nov-dec-2026.json" with { type: "json" };
import type { PriceSnapshot } from "./types.js";

export const SNAPSHOTS: readonly PriceSnapshot[] = [
  q1Raw as unknown as PriceSnapshot,
  sepRaw as unknown as PriceSnapshot,
  novDecRaw as unknown as PriceSnapshot,
];

export function getSnapshot(id: PriceSnapshot["id"]): PriceSnapshot {
  const found = SNAPSHOTS.find((s) => s.id === id);
  if (!found) {
    throw new Error(`Unknown snapshot id: ${id}`);
  }
  return found;
}
