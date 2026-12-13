import { RACECRAFT_2026_MODELS, REAL_CIRCUIT_MODELS, type CircuitReference } from "./circuits.ts";

export const CALIBRATED_CORRIDOR_MODEL_VERSIONS = [
  ...RACECRAFT_2026_MODELS,
  ...REAL_CIRCUIT_MODELS,
  "dynamic-events-grid22-bellara-balance-v11", "dynamic-events-grid22-bellara-balance-controlled-v11",
  "dynamic-events-f122-monza-corridor-v10", "dynamic-events-f122-monza-corridor-controlled-v10",
  "dynamic-events-grid22-monza-corridor-v10", "dynamic-events-grid22-monza-corridor-controlled-v10",

  "dynamic-events-f122-corridor-v10", "dynamic-events-f122-corridor-controlled-v10",

  "dynamic-events-grid22-corridor-v10", "dynamic-events-grid22-corridor-controlled-v10",

  "dynamic-events-local22-corridor-v10", "dynamic-events-local22-corridor-controlled-v10",

] as const;



export const CORRIDOR_MODEL_VERSIONS = [

  "dynamic-events-grid22-corridor-v9", "dynamic-events-grid22-corridor-controlled-v9",

  "dynamic-events-local22-corridor-v9", "dynamic-events-local22-corridor-controlled-v9",

  ...CALIBRATED_CORRIDOR_MODEL_VERSIONS,

] as const;



export type CorridorModelVersion = typeof CORRIDOR_MODEL_VERSIONS[number];



export function isCorridorModel(version: string): version is CorridorModelVersion {

  return (CORRIDOR_MODEL_VERSIONS as readonly string[]).includes(version);

}



export function isCalibratedCorridorModel(version: string): boolean {

  return (CALIBRATED_CORRIDOR_MODEL_VERSIONS as readonly string[]).includes(version);

}



export type Corridor = "RACING_LINE" | "LEFT_CORRIDOR" | "RIGHT_CORRIDOR";

export interface DriverCorridor {

  /** Signed displacement along the circuit SVG normal, in thousandths of a view-box unit. */

  readonly offset: number;

  readonly target: Corridor;

  readonly cooldownUntilTick: number;

}



export type CorridorOutcome = "PASS" | "ABORT";

export interface CorridorBattle {

  readonly attackerId: string;

  readonly defenderId: string;

  readonly committedTick: number;

  readonly sideBySideTick: number | null;

  readonly outcome: CorridorOutcome | null;
  readonly closing?: { readonly bestGapSubunits: number; readonly lastGainTick: number };

}



interface CorridorGeometry {

  readonly geometry: "bellara-monitor-2.0.0" | CircuitReference["geometryVersion"];

  readonly attackOffset: number;

  readonly defendOffset: number;

  readonly shiftPerTick: number;

  readonly separation: number;

  readonly overlapUnits: number;

  readonly attackGapUnits: number;

  readonly clearanceUnits: number;

  readonly clearanceGainUnitsPerTick: number;

  readonly maximumAttackTicks: number;

  readonly cooldownTicks: number;

}



export type CorridorModel = CorridorGeometry & (

  { readonly version: 1 } |

  { readonly version: 2 | 3 | 4 | 5; readonly blockedOverlapTicks: number }

);



export interface CorridorEvent {

  readonly type: "corridor-battle";

  readonly action: "ATTACK_LINE_COMMITTED" | "SIDE_BY_SIDE_STARTED" | "ATTACK_ABORTED" | "BATTLE_RESOLVED";

  readonly driverId: string;

  readonly opponentId: string;

  readonly tick: number;

  readonly atUs: number;

  readonly reason: string;

}



export function corridorLabel(offset: number): Corridor {

  return offset < 0 ? "LEFT_CORRIDOR" : offset > 0 ? "RIGHT_CORRIDOR" : "RACING_LINE";

}

