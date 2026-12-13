import type { ScenarioEntry } from "../../domain/simulation.ts";
import type { StartingGridModel } from "../../domain/strategy.ts";

function seededOffset(seed: number, driverId: string, variationMs: number): number {
  let hash = seed >>> 0;
  for (const char of driverId) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return Math.floor(hash / 0x100000000 * (variationMs * 2 + 1)) - variationMs;
}

/** Runs once before tick zero. Identical configuration and seed yield the same grid. */
export function generateStartingGrid(entries: readonly ScenarioEntry[], model: StartingGridModel, seed: number): readonly ScenarioEntry[] {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff
    || !Number.isSafeInteger(model.spacingUnits) || model.spacingUnits < 1 || model.spacingUnits > 20_000
    || model.provenance !== "fictional") throw new Error("Invalid fictional starting grid");
  const ids = entries.map((entry) => entry.driverId);
  if (new Set(ids).size !== entries.length) throw new Error("Duplicate grid driver");
  const values = model.mode === "qualifying" ? model.qualifyingLapTimeMs : model.positions;
  if (Object.keys(values).length !== entries.length || ids.some((id) => !Object.hasOwn(values, id))) throw new Error("Starting grid references do not match entries");
  let ranked: readonly ScenarioEntry[];
  if (model.mode === "qualifying") {
    if (!Number.isSafeInteger(model.variationMs) || model.variationMs < 0 || model.variationMs > 500
      || Object.values(values).some((score) => !Number.isSafeInteger(score) || score < 100 || score > 3_600_000)) throw new Error("Invalid fictional qualifying performance");
    ranked = [...entries].sort((a, b) =>
      model.qualifyingLapTimeMs[a.driverId] + seededOffset(seed, a.driverId, model.variationMs)
      - model.qualifyingLapTimeMs[b.driverId] - seededOffset(seed, b.driverId, model.variationMs)
      || a.driverId.localeCompare(b.driverId));
  } else {
    if (Object.values(values).some((position) => !Number.isSafeInteger(position) || position < 1 || position > entries.length)
      || new Set(Object.values(values)).size !== entries.length) throw new Error("Invalid explicit starting positions");
    ranked = [...entries].sort((a, b) => model.positions[a.driverId] - model.positions[b.driverId]);
  }
  const positionById = new Map(ranked.map((entry, index) => [entry.driverId, index + 1]));
  return entries.map((entry) => ({ ...entry, gridPosition: positionById.get(entry.driverId)! }));
}
