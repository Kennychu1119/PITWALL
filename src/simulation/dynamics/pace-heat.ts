import { f12026Brazil } from "../../data/rosters/f1-2026-brazil.ts";
import { LEGACY_HEAT_TICK_LIMIT } from "./heat-distance.ts";
import type { PaceMode } from "../../domain/simulation.ts";
import type { CommandResult, RaceCommand } from "../../domain/strategy.ts";
import { advanceExitHeat, createExitHeat, saveExitHeat, type ExitHeat } from "./exit-heat.ts";
import { localPlannerStation } from "./physical-planner-adapter.ts";
import type { HeatAudit, HeatMetrics, HeatSetup } from "./physical-heat.ts";
import type { PhysicalTrack } from "./physical-track.ts";
import type { EnergyForecast } from "./hybrid-energy.ts";

export const PACE_HEAT_VERSION = "frenet-physical-heat-player-pace-1.0.0";
export const PACE_MODES = ["PUSH", "BALANCED", "MANAGE"] as const;
export type PaceCommand = Extract<RaceCommand, { type: "SET_PACE" }>;
export type PaceReceipt = Omit<CommandResult, "status"> & {
  readonly status: CommandResult["status"] | "superseded";
};
export type PaceEntry = { readonly command: PaceCommand; readonly result: PaceReceipt };
export type PaceControl = { readonly mode: PaceMode; readonly effectiveTick: number | null };

export interface PaceHeat {
  readonly model: typeof PACE_HEAT_VERSION;
  readonly core: ExitHeat;
  readonly teamId: string;
  readonly controlledIds: readonly string[];
  readonly controls: Readonly<Record<string, PaceControl>>;
  readonly journal: readonly PaceEntry[];
  readonly pending: readonly number[];
}

export function paceTeams(setup: HeatSetup) {
  const grid = new Set(setup.vehicles.map(car => car.id));
  return f12026Brazil.teams.flatMap(team => {
    const drivers = f12026Brazil.drivers.filter(driver => driver.teamId === team.teamId && grid.has(driver.driverId));
    return drivers.length === 2 ? [{ ...team, drivers }] : [];
  });
}

export function createPaceHeat(track: PhysicalTrack, setup: HeatSetup, teamId: string, initialGrip?: ReadonlyMap<string, number>): PaceHeat {
  if (!["monza", "suzuka", "silverstone"].includes(track.geometry.id)) throw new Error("Unsupported pace circuit");
  const team = paceTeams(setup).find(candidate => candidate.teamId === teamId);
  if (!team) throw new Error("Select a team with both drivers in the heat");
  const controlledIds = team.drivers.map(driver => driver.driverId);
  return { model: PACE_HEAT_VERSION, core: createExitHeat(track, setup, initialGrip), teamId, controlledIds,
    controls: Object.fromEntries(controlledIds.map(id => [id, { mode: "BALANCED", effectiveTick: null }])),
    journal: [], pending: [] };
}

export function paceThrottlePpm(base: number, mode: PaceMode) {
  if (mode === "PUSH") return 1_000_000;
  if (mode === "MANAGE") return Math.round(base * .94);
  return base;
}

export function submitPace(run: PaceHeat, targetDriverId: string, pace: PaceMode): PaceHeat {
  const { tick, drivers, setup } = run.core.heat;
  if (typeof targetDriverId !== "string" || targetDriverId.length > 80 || !PACE_MODES.includes(pace))
    throw new Error("Invalid pace command");
  if (run.journal.length >= 4096) throw new Error("Pace command journal limit reached");
  const index = run.journal.length;
  const command: PaceCommand = { type: "SET_PACE", id: `player-${index + 1}`, source: "player",
    targetDriverId, pace, issuedTick: tick, effectiveTick: tick + 1 };
  const slot = setup.vehicles.findIndex(car => car.id === targetDriverId);
  const reason = slot < 0 ? "unknown-driver" : !run.controlledIds.includes(targetDriverId) ? "source-not-authorized"
    : drivers[slot].finishUs !== null ? "driver-not-running" : null;
  const result: PaceReceipt = { commandId: command.id, status: reason ? "rejected" : "accepted", reason, atTick: tick };
  return { ...run, journal: [...run.journal, { command, result }], pending: reason ? run.pending : [...run.pending, index] };
}

function effectiveCommands(run: PaceHeat) {
  const tick = run.core.heat.tick + 1;
  const latest = new Map<string, number>();
  const journal = [...run.journal], controls = { ...run.controls };
  for (const i of run.pending) latest.set(journal[i].command.targetDriverId, i);
  for (const i of run.pending) {
    const { command } = journal[i];
    const applied = latest.get(command.targetDriverId) === i;
    if (applied) controls[command.targetDriverId] = { mode: command.pace, effectiveTick: tick };
    journal[i] = { command, result: { commandId: command.id, status: applied ? "executed" : "superseded",
      reason: applied ? null : "later-command-at-same-tick", atTick: tick } };
  }
  return { ...run, journal, controls, pending: [] };
}

export function advancePaceHeat(run: PaceHeat, metrics?: HeatMetrics, audit?: HeatAudit,
  gripBySlot?: readonly number[], energyBySlot?: readonly EnergyForecast[]): PaceHeat {
  const { heat } = run.core;
  if (heat.drivers.every(driver => driver.finishUs !== null)) return run;
  const next = run.pending.length ? effectiveCommands(run) : run;
  // Project effort into every Phase F forecast made this tick, including exit
  // reservations. Execution still consumes the exact edge in the accepted bank.
  const setup = heat.setup;
  const active = gripBySlot !== undefined || energyBySlot !== undefined || next.controlledIds.some(id => next.controls[id].mode !== "BALANCED");
  const core = advanceExitHeat(active ? { ...run.core, heat: { ...heat, setup: {
    ...setup, vehicles: setup.vehicles.map((car, slot) => {
      const control = Object.hasOwn(next.controls, car.id) ? next.controls[car.id] : undefined;
      const forecast = energyBySlot?.[slot];
      const mode = control?.mode ?? (forecast?.slipstream ? forecast.strategyPace : undefined);
      const effort = mode ? { ...car, throttlePpm: paceThrottlePpm(car.throttlePpm, mode) } : car;
      const projected = heat.control ? { ...effort, control: heat.control.vehicle(slot) } : effort;
      return energyBySlot ? { ...projected, gripPpm: gripBySlot?.[slot], energy: energyBySlot[slot] }
        : gripBySlot ? { ...effort, gripPpm: gripBySlot[slot] } : effort;
    }),
  } } } : run.core, metrics, audit);
  return { ...next, core: active ? { ...core, heat: { ...core.heat, setup } } : core };
}

export function paceTelemetry(run: PaceHeat) {
  const { tick, drivers, setup, road } = run.core.heat;
  return run.controlledIds.map(id => {
    const slot = setup.vehicles.findIndex(car => car.id === id);
    const car = setup.vehicles[slot], driver = drivers[slot], control = run.controls[id];
    const pending = run.pending.filter(i => run.journal[i].command.targetDriverId === id).map(i => run.journal[i]);
    const last = run.journal.findLast(entry => entry.command.targetDriverId === id);
    let gapMm = Infinity, relativeSpeedMmps: number | null = null;
    for (const [i, peer] of drivers.entries()) {
      if (i === slot || peer.finishUs !== null || Math.abs(peer.pose.dMm - driver.pose.dMm) > 2700) continue;
      const local = localPlannerStation(road.track, driver.pose.sMm, peer.pose.sMm, 80_000);
      const gap = local === null ? Infinity : local - driver.pose.sMm;
      if (gap > 0 && gap < gapMm) {
        gapMm = gap;
        relativeSpeedMmps = driver.pose.speedMmps - peer.pose.speedMmps;
      }
    }
    return { id, tick, ...control, throttlePpm: paceThrottlePpm(car.throttlePpm, control.mode),
      balancedThrottlePpm: car.throttlePpm, speedMmps: driver.pose.speedMmps, accelerationMmps2: driver.accelerationMmps2,
      sMm: driver.pose.sMm, gapMm: Number.isFinite(gapMm) ? gapMm : null, relativeSpeedMmps,
      intent: driver.plan.intent, planTick: driver.plan.tick, held: run.core.leases.some(lease => lease.slots.includes(slot)),
      finished: driver.finishUs !== null, pending, last };
  });
}

export function savePaceHeat(run: PaceHeat) {
  return JSON.stringify({ version: PACE_HEAT_VERSION, roster: f12026Brazil.id + "@" + f12026Brazil.version,
    teamId: run.teamId, controls: run.controls,
    journal: run.journal, pending: run.pending, exit: JSON.parse(saveExitHeat(run.core)) });
}

export interface PaceReplay {
  readonly endTick: number;
  readonly journal: readonly PaceEntry[];
}

// State at T includes all commands submitted after reaching T. The cursor is
// the number of entries already seen. Branching keeps that prefix.
export function replayPaceInputs(run: PaceHeat, source: PaceReplay) {
  for (let i = run.journal.length; i < source.journal.length; i++) {
    const { command } = source.journal[i];
    if (command.issuedTick !== run.core.heat.tick) break;
    run = submitPace(run, command.targetDriverId, command.pace);
  }
  return run;
}

export function restorePaceByReplay(track: PhysicalTrack, raw: string) {
  const data = readPaceRecord(track, raw);
  const { setup, tick } = data.exit.state.heat;
  const source = { endTick: tick, journal: data.journal };
  let run = replayPaceInputs(createPaceHeat(track, setup, data.teamId), source);
  while (run.core.heat.tick < tick) {
    const next = advancePaceHeat(run);
    if (next === run) throw new Error("Pace record extends past completion");
    run = replayPaceInputs(next, source);
  }
  if (savePaceHeat(run) !== raw) throw new Error("Pace replay mismatch");
  return run;
}

export type PaceRecord = {
  version: string; roster: string; teamId: string; controls: PaceHeat["controls"]; journal: PaceHeat["journal"]; pending: PaceHeat["pending"];
  exit: { version: string; leases: ExitHeat["leases"]; waitingSince: ExitHeat["waitingSince"]; state: {
    version: string; commitments: ExitHeat["commitments"];
    heat: Omit<ExitHeat["heat"], "road"> & { version: string; geometryHash: string };
  } };
};

export function readPaceRecord(track: PhysicalTrack, raw: string, tickLimit = LEGACY_HEAT_TICK_LIMIT): PaceRecord {
  if (typeof raw !== "string" || raw.length > 4_000_000) throw new Error("Invalid pace record size");
  const data = JSON.parse(raw) as PaceRecord;
  const heat = data?.exit?.state?.heat;
  if (data?.version !== PACE_HEAT_VERSION || data.roster !== f12026Brazil.id + "@" + f12026Brazil.version ||
    heat?.geometryHash !== track.sha256 ||
    !Number.isSafeInteger(heat?.tick) || heat.tick < 0 || heat.tick > tickLimit ||
    !Array.isArray(data.journal) || data.journal.length > 4096) throw new Error("Incompatible pace record");
  return data;
}
