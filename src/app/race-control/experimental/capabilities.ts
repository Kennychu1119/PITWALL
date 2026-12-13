import { FULL_HEAT_DISTANCES, MONZA_FULL_DISTANCE, type FullHeatDistance } from "../../../simulation/dynamics/heat-distance.ts";

export const CIRCUIT_CAPABILITIES = [
  { id: "monza", name: "Monza", road: "Qualified", fleet: "Qualified", tyres: "Qualified", energy: "Qualified", pit: "Synthetic, qualified", safetyCar: "Synthetic, qualified", flags: "Local yellow and VSC qualified" },
  { id: "silverstone", name: "Silverstone", road: "Qualified", fleet: "22 cars", tyres: "Physical tyre dynamics", energy: "Base hybrid", pit: "Synthetic, experimental", safetyCar: "Synthetic, experimental", flags: "Local yellow and VSC" },
  { id: "suzuka", name: "Suzuka", road: "Qualified · grade-separated crossing", fleet: "22 cars", tyres: "Physical tyre dynamics", energy: "Base hybrid", pit: "Synthetic, experimental", safetyCar: "Synthetic, experimental", flags: "Local yellow and VSC" },
  { id: "spa", name: "Spa-Francorchamps", road: "Restricted geometry", fleet: "Unavailable", tyres: "Unavailable", energy: "Unavailable", pit: "Unavailable", safetyCar: "Unavailable", flags: "Unavailable" },
  { id: "monaco", name: "Monaco", road: "Restricted geometry", fleet: "Unavailable", tyres: "Unavailable", energy: "Unavailable", pit: "Unavailable", safetyCar: "Unavailable", flags: "Unavailable" },
  { id: "bellara", name: "Bellara", road: "Production model only", fleet: "Unavailable", tyres: "Unavailable", energy: "Unavailable", pit: "Unavailable", safetyCar: "Unavailable", flags: "Unavailable" },
] as const;

export const MONZA_DISTANCES = [
  { laps: 8, fixture: "0", slot: "monza" },
  { laps: 12, fixture: "endurance", slot: "endurance" },
  { laps: 25, fixture: "endurance", slot: "monza-25" },
  { laps: MONZA_FULL_DISTANCE.laps, fixture: "endurance", slot: MONZA_FULL_DISTANCE.id, endurance: MONZA_FULL_DISTANCE.id },
] as const;

export type UnifiedCircuit = keyof typeof FULL_HEAT_DISTANCES;

export function acceptsUnifiedCircuit(id: string): id is UnifiedCircuit {
  return Object.hasOwn(FULL_HEAT_DISTANCES, id);
}

type RaceDistance = { laps: number; fixture: string; slot: string; endurance?: FullHeatDistance["id"] };

export function unifiedDistances(circuit: UnifiedCircuit): readonly RaceDistance[] {
  if (circuit === "monza") return MONZA_DISTANCES;
  const fixture = circuit === "silverstone" ? "6" : "4";
  const full = FULL_HEAT_DISTANCES[circuit];
  return [
    { laps: 8, fixture, slot: `${circuit}-8` },
    { laps: 15, fixture, slot: `${circuit}-15` },
    { laps: full.laps, fixture, slot: full.id, endurance: full.id },
  ];
}

export function parseIncidentSeed(raw: string) {
  if (!/^\d{1,10}$/.test(raw)) return null;
  const seed = Number(raw);
  return seed <= 0xffffffff ? seed : null;
}

