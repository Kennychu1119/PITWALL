import type { DynamicModel, IncidentInput, IncidentKind } from "../../domain/dynamic-events.ts";

/** Versioned counter-based 32-bit mixing. Each stable key is a distinct draw;
 * adding a draw in one stream never consumes another stream's random state. */
export function dynamicDraw(seed: number, stream: string, driverId: string, index: number, draw: number): number {
  let word = (seed ^ 0x9e3779b9) >>> 0;
  for (const code of `v1/${stream}/${driverId}/${index}/${draw}`) { word ^= code.charCodeAt(0); word = Math.imul(word, 16777619) >>> 0; }
  word ^= word >>> 16; word = Math.imul(word, 0x7feb352d); word ^= word >>> 15; word = Math.imul(word, 0x846ca68b); word ^= word >>> 16;
  return (word >>> 0) / 4294967296;
}
export const INCIDENT_KINDS: readonly IncidentKind[] = ["SMALL_ERROR", "MODERATE_ERROR", "TEMPORARY_FAULT", "PERSISTENT_FAULT", "RETIREMENT"];
/** Disjoint windows: Bernoulli exposure p = rate/hour * windowHours.
 * At most one input per category/driver/window; independently sampled categories.
 * Inputs are exogenous; eligibility and retirement hazard location are endogenous. */
export function generateIncidentManifest(model: Omit<DynamicModel, "manifest">, driverIds: readonly string[], maxTick = 60_000): readonly IncidentInput[] {
  if (model.mode === "CONTROLLED") return [];
  const inputs: IncidentInput[] = [];
  for (const driverId of [...driverIds].sort()) for (const kind of INCIDENT_KINDS) {
    const stream = kind.endsWith("ERROR") ? "DRIVING_MISTAKES" : "MECHANICAL_RELIABILITY";
    for (let index = 0; index * model.exposureTicks < maxTick; index++) {
      const chance = model.ratesPerVehicleHourPpm[kind] / 1e6 * model.exposureTicks / 36_000;
      if (dynamicDraw(model.seed, `${stream}/${kind}`, driverId, index, 0) >= chance) continue;
      const tick = index * model.exposureTicks + 1 + Math.floor(dynamicDraw(model.seed, `${stream}/${kind}`, driverId, index, 1) * model.exposureTicks);
      if (tick <= maxTick) inputs.push({ id: `incident-v1/${kind}/${driverId}/${index}`, driverId, kind, tick, ...model.effects[kind] });
    }
  }
  return inputs.sort((a, b) => a.tick - b.tick || a.driverId.localeCompare(b.driverId, "en") || a.id.localeCompare(b.id, "en"));
}
export function fictionalDynamicModel(driverIds: readonly string[], seed: number, enabled: boolean): DynamicModel {
  const model: Omit<DynamicModel, "manifest"> = {
    version: 1, provenance: "fictional", seed, mode: enabled ? "DYNAMIC" : "CONTROLLED",
    exposureTicks: 600, variationTicks: 100, variationMs: 140,
    consistencyPpm: Object.fromEntries(driverIds.map(id => [id, 1_000_000])),
    ratesPerVehicleHourPpm: { SMALL_ERROR: 650000, MODERATE_ERROR: 180000, TEMPORARY_FAULT: 220000, PERSISTENT_FAULT: 65000, RETIREMENT: 45000 },
    effects: { SMALL_ERROR: { lapPenaltyMs: 1200, durationTicks: 40 }, MODERATE_ERROR: { lapPenaltyMs: 3500, durationTicks: 60 },
      TEMPORARY_FAULT: { lapPenaltyMs: 2500, durationTicks: 200 }, PERSISTENT_FAULT: { lapPenaltyMs: 1600, durationTicks: null }, RETIREMENT: { lapPenaltyMs: 0, durationTicks: null } },
    hazards: [{ fromUnits: 333333, toUnits: 500000, response: "LOCAL_YELLOW", clearanceTicks: 300 },
      { fromUnits: 500000, toUnits: 650000, response: "VSC", clearanceTicks: 400 },
      { fromUnits: 650000, toUnits: 780000, response: "SC", clearanceTicks: 1000 }],
  };
  return { ...model, manifest: generateIncidentManifest(model, driverIds) };
}

export function validateDynamicModel(model: DynamicModel, driverIds: readonly string[]) {
  const integer = (v: number, min: number, max: number) => Number.isSafeInteger(v) && v >= min && v <= max;
  if (model.version !== 1 || model.provenance !== "fictional" || !["CONTROLLED", "DYNAMIC"].includes(model.mode)
    || !integer(model.seed, 0, 0xffffffff) || !integer(model.exposureTicks, 1, 36000)
    || !integer(model.variationTicks, 10, 36000) || !integer(model.variationMs, 0, 500)) throw Error("Invalid dynamic model");
  for (const id of driverIds) if (!integer(model.consistencyPpm[id], 0, 1000000)) throw Error("Invalid driver consistency");
  for (const kind of INCIDENT_KINDS) {
    const effect = model.effects[kind];
    if (!integer(model.ratesPerVehicleHourPpm[kind], 0, 1000000) || !effect || !integer(effect.lapPenaltyMs, 0, 10000)
      || (effect.durationTicks !== null && !integer(effect.durationTicks, 1, 6000))) throw Error("Invalid dynamic exposure/effect");
  }
  if (model.hazards.length > 16) throw Error("Too many hazard zones");
  for (const h of model.hazards) if (!integer(h.fromUnits, 0, 999999) || !integer(h.toUnits, h.fromUnits + 1, 1000000)
    || !integer(h.clearanceTicks, 101, 3000) || !["LOCAL_YELLOW", "VSC", "SC"].includes(h.response)) throw Error("Invalid hazard zone");
  if (model.manifest.length > 4096) throw Error("Incident manifest too large");
  const ids = new Set<string>(); let previous = 0;
  for (const input of model.manifest) {
    if (!input.id || ids.has(input.id) || !driverIds.includes(input.driverId) || !INCIDENT_KINDS.includes(input.kind)
      || !integer(input.tick, Math.max(1, previous), 60000) || !integer(input.lapPenaltyMs, 0, 10000)
      || (input.durationTicks !== null && !integer(input.durationTicks, 1, 6000))) throw Error("Invalid incident manifest");
    previous = input.tick; ids.add(input.id);
  }
}
