import type { CorridorModel } from "../../domain/corridors.ts";

/** Bellara monitor arc-length fractions. Inside is the signed SVG normal,
 * sampled against the tangent change of the authored centerline. The model
 * uses abstract view-box clearance, not meters or a second circuit path. */
const SECTIONS = [
  { until: 55_000, kind: "STRAIGHT", inside: 0, limit: 18_000 },
  { until: 95_000, kind: "APEX", inside: -1, limit: 14_000 },
  { until: 129_000, kind: "CORNER_ENTRY", inside: -1, limit: 16_000 },
  { until: 165_000, kind: "APEX", inside: -1, limit: 14_000 },
  { until: 183_000, kind: "CORNER_EXIT", inside: 1, limit: 16_000 },
  { until: 214_000, kind: "APEX", inside: 1, limit: 14_000 },
  { until: 240_000, kind: "CORNER_EXIT", inside: -1, limit: 16_000 },
  { until: 395_000, kind: "BEND", inside: 0, limit: 16_000 },
  { until: 455_000, kind: "CORNER_ENTRY", inside: -1, limit: 17_000 },
  { until: 489_000, kind: "APEX", inside: -1, limit: 14_000 },
  { until: 540_000, kind: "CORNER_EXIT", inside: 1, limit: 16_000 },
  { until: 735_000, kind: "BEND", inside: 0, limit: 15_000 },
  { until: 1_000_000, kind: "STRAIGHT", inside: 0, limit: 18_000 },
] as const;

export function bellaraCorridorSection(progressUnits: number, lapUnits: number) {
  const ppm = Math.floor(progressUnits * 1_000_000 / lapUnits);
  return SECTIONS.find(section => ppm < section.until) ?? SECTIONS[0];
}

export const bellaraCorridorModel: CorridorModel = {
  version: 1, geometry: "bellara-monitor-2.0.0",
  attackOffset: 14_000, defendOffset: 7_000, shiftPerTick: 1_400, separation: 11_200,
  overlapUnits: 3_500, attackGapUnits: 4_200, clearanceUnits: 3_500,
  clearanceGainUnitsPerTick: 60,
  maximumAttackTicks: 180, cooldownTicks: 45,
};

export const calibratedBellaraCorridorModel: CorridorModel = {
  ...bellaraCorridorModel, version: 2, blockedOverlapTicks: 40,
};
