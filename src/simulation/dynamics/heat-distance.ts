export const MONZA_FULL_DISTANCE = { id: "monza-full-distance-1.0.0", laps: 53, tickLimit: 120_000 } as const;
export const FULL_HEAT_DISTANCES = {
  monza: MONZA_FULL_DISTANCE,
  silverstone: { id: "silverstone-full-distance-1.0.0", laps: 52, tickLimit: 150_000 },
  suzuka: { id: "suzuka-full-distance-1.0.0", laps: 53, tickLimit: 150_000 },
} as const;
export type FullHeatDistance = (typeof FULL_HEAT_DISTANCES)[keyof typeof FULL_HEAT_DISTANCES];
export const LEGACY_HEAT_TICK_LIMIT = 60_000;

export function heatTickLimit(setup: { endurance?: FullHeatDistance["id"] }) {
  return Object.values(FULL_HEAT_DISTANCES).find(distance => distance.id === setup.endurance)?.tickLimit ?? LEGACY_HEAT_TICK_LIMIT;
}
