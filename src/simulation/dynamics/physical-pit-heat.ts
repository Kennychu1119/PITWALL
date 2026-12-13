import { f12026Brazil } from "../../data/rosters/f1-2026-brazil.ts";
import { checkeredTime } from "./endurance-finish.ts";
import type { TyreCompound } from "../../domain/simulation.ts";
import { advanceHybridRecoveryHeat, createHybridRecoveryHeat, type HybridRecoveryHeat } from "./hybrid-recovery-heat.ts";
import { edgeAt, heatClassification, type HeatAudit, type HeatSetup } from "./physical-heat.ts";
import { canFinishPitVisit, physicalPitRoute, PIT_BOX_ORDER, pitBoxMm, pitPathClear, pitRouteLap, pitRouteOpportunity, reservePitPath,
  SYNTHETIC_MONZA_PIT, type PitConnector } from "./physical-pit-route.ts";
import type { PhysicalTrack } from "./physical-track.ts";
import type { TyreConfig, TyrePerformance } from "./tyre-heat.ts";
import { initializeTyreSet, TYRE_COMPOUNDS, tyreNomination, tyreReservationGripPpm, type TyreSetState } from "./tyre-model.ts";

export const PHYSICAL_PIT_HEAT_VERSION = "frenet-physical-pit-1.0.0";
const teams = new Map(f12026Brazil.drivers.map(d => [d.driverId as string, d.teamId as string]));
const queueGap = 18_000;
const bayClearanceMm = 36_000;
const baySeparationMm = 86_000;
const maxOrders = 1024;
const positionToleranceMm = 30;
type PitOrder = { readonly id: number; readonly driverId: string; readonly issuedTick: number; readonly effectiveTick: number;
  readonly compound: TyreCompound | null; readonly result: "queued" | "requested" | "cancelled" | "locked" | "too-late" | "duplicate" | "no-request";
  readonly targetLap?: number };
type PitRequest = { readonly compound: TyreCompound; readonly origin: number };
type ActivePit = PitRequest & { readonly entry: PitConnector; readonly enteredTick: number;
  readonly phase: "entry" | "lane" | "queue" | "service" | "release" | "exit" | "merge";
  readonly queuedTicks: number; readonly releaseTicks: number; readonly servicedTick?: number; readonly serviceTick?: number;
  readonly laneTick?: number; readonly mergeTick?: number };
type PitResult = { readonly compound: TyreCompound; readonly oldTyre: TyreSetState; readonly set: number;
  readonly enteredTick: number; readonly laneTick?: number; readonly serviceTick: number; readonly servicedTick: number;
  readonly mergeTick?: number; readonly rejoinedTick?: number; readonly queuedTicks: number; readonly releaseTicks?: number };
interface PitCar {
  readonly team: string;
  readonly compound: TyreCompound;
  readonly request?: PitRequest;
  readonly active?: ActivePit;
  readonly history: readonly PitResult[];
  readonly feedback?: "entry-missed" | "deferred";
}
export interface PhysicalPitHeat extends HybridRecoveryHeat {
  readonly physicalPit: typeof PHYSICAL_PIT_HEAT_VERSION;
  readonly routeVersion: string;
  readonly pit: readonly PitCar[];
  readonly pitJournal: readonly PitOrder[];
  readonly pitConsumed: number;
  readonly pitAi: boolean;
}

export function createPhysicalPitHeat(track: PhysicalTrack, setup: HeatSetup, teamId: string, tyres?: Partial<TyreConfig>, pitAi = true): PhysicalPitHeat {
  const route = physicalPitRoute(track);
  const base = createHybridRecoveryHeat(track, setup, teamId, tyres);
  const pit = base.pace.core.heat.setup.vehicles.map(car => {
    const team = teams.get(car.id);
    if (!team || !PIT_BOX_ORDER.includes(team)) throw new Error(`Missing pit box for ${car.id}`);
    return { team, compound: base.config.starts[car.id].compound, history: [] };
  });
  return { ...base, physicalPit: PHYSICAL_PIT_HEAT_VERSION, routeVersion: route.id, pit, pitJournal: [], pitConsumed: 0, pitAi };
}

export function submitPhysicalPit(run: PhysicalPitHeat, driverId: string, compound: TyreCompound | null): PhysicalPitHeat {
  const { tick, drivers, setup } = run.pace.core.heat;
  const slot = setup.vehicles.findIndex(car => car.id === driverId);
  if (slot < 0 || !run.pace.controlledIds.includes(driverId)) throw new Error("Pit command requires a controlled driver");
  if (compound !== null && !TYRE_COMPOUNDS.includes(compound)) throw new Error("Invalid requested tyre compound");
  if (run.pitJournal.length >= maxOrders || drivers.every(driver => driver.finishUs !== null)) throw new Error("Pit command queue closed");
  return { ...run, pitJournal: [...run.pitJournal, { id: run.pitJournal.length + 1, driverId, compound,
    issuedTick: tick, effectiveTick: tick + 1, result: "queued" }] };
}

export function replayPhysicalPitInputs(run: PhysicalPitHeat, entries: readonly PitOrder[]): PhysicalPitHeat {
  for (let i = run.pitJournal.length; i < entries.length && entries[i].issuedTick === run.pace.core.heat.tick; i++) {
    run = submitPhysicalPit(run, entries[i].driverId, entries[i].compound);
  }
  return run;
}

export function pitOpportunity(s: number, lap: number) {
  return pitRouteOpportunity(s, lap, SYNTHETIC_MONZA_PIT);
}

export interface PitRaceControl {
  readonly entryOpen: boolean;
  readonly exitOpen: boolean;
  readonly retiring: ReadonlySet<number>;
}

export interface PitPerformance {
  clock: () => number;
  overheadMs: number;
  routeMs: number;
  collisionMs: number;
  arbitrationMs: number;
  candidates: number;
}

export function advancePhysicalPitHeat(run: PhysicalPitHeat, timing?: TyrePerformance, performance?: PitPerformance,
  control?: PitRaceControl, observe?: HeatAudit): PhysicalPitHeat {
  const { core } = run.pace, { heat } = core, { drivers, road, setup, tick } = heat, lap = road.lapMm;
  if (drivers.every(driver => driver.finishUs !== null)) return run;
  const route = physicalPitRoute(road.track), goal = setup.laps * lap;
  const start = performance?.clock() ?? 0;
  const cars = [...run.pit];
  const journal = run.pitConsumed === run.pitJournal.length ? run.pitJournal : [...run.pitJournal];
  for (let i = run.pitConsumed; i < journal.length; i++) {
    const order = journal[i], slot = setup.vehicles.findIndex(car => car.id === order.driverId);
    const car = cars[slot], driver = drivers[slot], origin = pitRouteOpportunity(driver.pose.sMm, lap, route);
    let result: PitOrder["result"] = "requested";
    if (car.active || control?.retiring.has(slot)) result = "locked";
    else if (order.compound === null) result = car.request ? "cancelled" : "no-request";
    else if (car.request?.compound === order.compound) result = "duplicate";
    else if (driver.finishUs !== null || !canFinishPitVisit(origin, goal, route) || Number.isFinite(checkeredTime(heat))) result = "too-late";
    if (result === "cancelled") cars[slot] = { ...car, request: undefined, feedback: undefined };
    if (result === "requested" && order.compound !== null) cars[slot] = { ...car, feedback: undefined, request: { compound: order.compound, origin } };
    (journal as PitOrder[])[i] = { ...order, result, ...(result === "requested" && { targetLap: pitRouteLap(origin, lap, route) }) };
  }

  const projected = [...drivers], tyres = [...run.tyres];
  const bank = drivers.map(driver => driver.plan);
  const leases = core.leases.filter(lease => lease.exitAt > tick);
  const priority = drivers.map((_, slot) => slot).sort((a, b) => drivers[b].pose.sMm - drivers[a].pose.sMm ||
    (setup.vehicles[a].id < setup.vehicles[b].id ? -1 : 1));
  function install(slot: number, plan: typeof bank[number], until: number) {
    bank[slot] = plan;
    projected[slot] = { ...drivers[slot], plan, target: null };
    const replaced = leases.findIndex(lease => lease.owner === slot && lease.slots.length === 1);
    if (replaced >= 0) leases.splice(replaced, 1);
    leases.push({ owner: slot, slots: [slot], startsAt: tick, exitAt: until });
  }

  for (const slot of priority) {
    const driver = drivers[slot], pose = driver.pose, vehicle = setup.vehicles[slot];
    let car = cars[slot];
    if (driver.finishUs !== null) continue;
    if (run.pitAi && !run.pace.controlledIds.includes(vehicle.id) && !car.request && !car.active && !car.history.length && tick % 32 === slot % 32 &&
      !Number.isFinite(checkeredTime(heat))) {
      const firstLap = Math.max(1, Math.floor(setup.laps / 2) - 1);
      const threshold = 42_000_000 + (vehicle.id.charCodeAt(vehicle.id.length - 1) % 7) * 3_000_000;
      const origin = pitRouteOpportunity(pose.sMm, lap, route);
      const busy = cars.some(other => other.team === car.team && (other.active || other.request?.origin === origin));
      if (driver.crossedLaps >= firstLap && canFinishPitVisit(origin, goal, route) && !busy && tyres[slot].wearPpb >= threshold) {
        const compound = car.compound === "medium" && setup.laps - origin / lap <= 3 ? "soft" : car.compound === "hard" ? "medium" : "hard";
        cars[slot] = car = { ...car, request: { compound, origin } };
      }
    }
    const active = car.active;
    if (!active && !car.request) continue;
    const box = pitBoxMm(car.team), request = active ?? car.request!;
    const s = pose.sMm - request.origin;
    const makePlan = (entry: PitConnector, stop: number, speedCap: number, driveTicks: number, merge = false) => {
      const started = performance?.clock() ?? 0;
      const plan = reservePitPath(road, pose, tick, { route, origin: request.origin, box, stop, entry, merge, speedCap,
        gripPpm: tyreReservationGripPpm(tyres[slot]), powerPpm: vehicle.powerPpm, energy: run.energy[slot], driveTicks });
      if (performance) {
        performance.routeMs += performance.clock() - started;
        performance.candidates++;
      }
      return plan;
    };
    const safe = (plan: typeof bank[number] | null): plan is typeof bank[number] => {
      if (!plan) return false;
      const started = performance?.clock() ?? 0;
      const clear = pitPathClear(road, plan, bank, slot, tick) &&
        (!heat.control?.external || pitPathClear(road, plan, [heat.control.external], -1, tick));
      if (performance) performance.collisionMs += performance.clock() - started;
      return clear;
    };
    if (!active) {
      if (s > route.entryDeadlineMm) {
        const origin = request.origin + lap;
        cars[slot] = !canFinishPitVisit(origin, goal, route) ? { ...car, request: undefined, feedback: "entry-missed" }
          : { ...car, request: { ...request, origin }, feedback: "deferred" };
      } else if (s >= route.entryStartMm && (control?.entryOpen ?? true) &&
        !leases.some(lease => lease.exitAt > tick && lease.slots.includes(slot))) {
        // An incoming car behind another team may use an upstream box with a
        // disjoint work zone. A downstream box would require overtaking a
        // stationary service car and can trap both at crossing bay connectors.
        const blockedByServiceZone = cars.some((peer, index) => {
          if (peer.team === car.team || !peer.active) return false;
          const peerStation = drivers[index].pose.sMm - peer.active.origin;
          if (peerStation <= s) return false;
          const peerBox = pitBoxMm(peer.team);
          return box > peerBox - baySeparationMm && peerStation < peerBox + bayClearanceMm;
        });
        if (blockedByServiceZone) continue;
        const entry = { start: s, d: pose.dMm, slope: pose.slopePpm / 1e6 };
        const stop = Math.min(-64_000, ...cars.flatMap((peer, index) => peer.active &&
          drivers[index].pose.sMm - peer.active.origin > s ? [bank[index].still.end.sMm - peer.active.origin - 14_000] : []));
        const plan = stop > route.laneStartMm ? makePlan(entry, stop, 85, 110) : null;
        if (safe(plan) && plan.still.end.sMm >= request.origin + route.laneStartMm) {
          // A checked pit diversion supersedes tactical intent. Recovery leases
          // remain exclusive and every incumbent trajectory stays in the bank.
          install(slot, plan, tick + plan.spans.length + 1);
          cars[slot] = { ...car, request: undefined, feedback: undefined, active: { ...request, entry, enteredTick: tick + 1,
            phase: "entry", queuedTicks: 0, releaseTicks: 0 } };
        }
      }
      continue;
    }
    if (active.phase === "entry" && s < route.laneStartMm) continue;
    if (active.phase === "merge") continue;
    if (active.phase === "service" && tick < active.serviceTick! + route.serviceTicks) {
      install(slot, driver.plan, tick + 2);
      continue;
    }
    let state = active;
    if (state.phase === "entry") state = { ...state, phase: "lane", laneTick: tick };
    if (state.phase === "service") {
      if (control?.retiring.has(slot)) {
        // The driver has stopped in the separated work bay and served the
        // clearance dwell. This model abstracts movement into the garage.
        const plan = { ...driver.plan, withdrawn: true as const };
        install(slot, plan, tick + 2);
        projected[slot] = { ...projected[slot], finishUs: tick * 100_000 };
        cars[slot] = { ...car, active: undefined, request: undefined, feedback: undefined };
        continue;
      }
      const oldTyre = tyres[slot];
      tyres[slot] = initializeTyreSet({ code: tyreNomination(road.track.geometry.id)[state.compound], temperatureMilliC: 70_000, wearPpb: 0 }, run.config.calibration);
      state = { ...state, phase: "release", servicedTick: tick };
      car = { ...car, compound: state.compound, history: [...car.history, { compound: state.compound, oldTyre,
        set: car.history.length + 2, enteredTick: state.enteredTick, laneTick: state.laneTick,
        serviceTick: state.serviceTick!, servicedTick: tick, queuedTicks: state.queuedTicks }] };
    }
    const arbitration = performance?.clock() ?? 0;
    const teammateAhead = cars.some((peer, index) => {
      if (index === slot || peer.team !== car.team || !peer.active) return false;
      const peerStation = drivers[index].pose.sMm - peer.active.origin;
      return peerStation > s && peerStation < box + 29_000;
    });
    if (performance) performance.arbitrationMs += performance.clock() - arbitration;
    const occupied = teammateAhead && !state.servicedTick;
    const target = state.servicedTick ? route.holdMm : occupied ? box - queueGap : box;
    const stopped = pose.speedMmps === 0;
    const at = (station: number) => Math.abs(s - station) <= positionToleranceMm && stopped;
    if (!occupied && !state.servicedTick && at(box)) state = { ...state, phase: "service", serviceTick: tick };
    if (occupied && at(target)) state = { ...state, phase: "queue", queuedTicks: state.queuedTicks + 1 };
    if (state.phase === "queue" && !occupied) state = { ...state, phase: "lane" };
    if (state.phase === "service") install(slot, driver.plan, tick + 2);
    else if (state.servicedTick && at(route.holdMm) && (control?.exitOpen ?? true)) {
      const plan = makePlan(state.entry, route.exitMm + 55_000, 22.222, 105, true);
      if (safe(plan) && plan.still.end.sMm >= state.origin + route.exitMm && plan.still.end.dMm === 0) {
        install(slot, plan, tick + plan.spans.length + 1);
        state = { ...state, phase: "merge", mergeTick: tick };
      }
    } else if (tick % 4 === slot % 4 || state.phase === "release") {
      const slow = state.servicedTick ? 22.222 : s >= box - 47_000 ? 11 : 22.222;
      for (const duration of [25, 14, 6]) {
        const plan = makePlan(state.entry, target, slow, duration);
        if (!safe(plan) || edgeAt(plan, tick).end.sMm <= pose.sMm) continue;
        install(slot, plan, tick + plan.spans.length + 1);
        if (state.phase === "release") state = { ...state, phase: "exit" };
        break;
      }
    }
    if (state.phase === "release") state = { ...state, releaseTicks: state.releaseTicks + 1 };
    // A stopped pit car retains its reservation between planner reviews.
    if (!leases.some(lease => lease.slots.includes(slot) && lease.exitAt > tick)) install(slot, bank[slot], tick + 2);
    cars[slot] = { ...car, active: state };
  }

  const baseStart = performance?.clock() ?? 0;
  const next = advanceHybridRecoveryHeat({ ...run, tyres, pace: { ...run.pace, core: { ...core, leases,
    heat: { ...heat, drivers: projected } } } }, undefined, observe, timing);
  const baseEnd = performance?.clock() ?? 0;
  const after = next.pace.core.heat;
  const rejoined = new Set<number>();
  for (const [slot, car] of cars.entries()) {
    const active = car.active;
    if (active?.phase !== "merge" || after.drivers[slot].pose.sMm < active.origin + route.exitMm) continue;
    rejoined.add(slot);
    cars[slot] = { ...car, active: undefined, history: car.history.map((item, index) => index === car.history.length - 1
      ? { ...item, mergeTick: active.mergeTick, rejoinedTick: after.tick, releaseTicks: active.releaseTicks } : item) };
  }
  const inPit = new Set(cars.flatMap((car, index) => car.active || rejoined.has(index) ? [setup.vehicles[index].id] : []));
  const events = after.events === heat.events ? after.events : [...heat.events, ...after.events.slice(heat.events.length)
    .filter(event => !inPit.has(event.driver) && !inPit.has(event.rival))];
  if (performance) performance.overheadMs += baseStart - start + performance.clock() - baseEnd;
  return { ...next, physicalPit: run.physicalPit, routeVersion: run.routeVersion, pit: cars, pitJournal: journal,
    pitConsumed: journal.length, pitAi: run.pitAi, pace: { ...next.pace, core: { ...next.pace.core,
      leases: next.pace.core.leases.filter(lease => !rejoined.has(lease.owner)), heat: { ...after, events } } } };
}

export function physicalPitTelemetry(run: PhysicalPitHeat) {
  const { heat } = run.pace.core;
  const route = physicalPitRoute(heat.road.track);
  return heatClassification(heat).map(row => {
    const slot = heat.setup.vehicles.findIndex(car => car.id === row.id);
    const state = run.pit[slot], active = state.active;
    const phase: ActivePit["phase"] | "requested" | "track" = active?.phase ?? (state.request ? "requested" : "track");
    return { id: row.id, team: state.team, compound: state.compound, phase,
      requested: state.request?.compound ?? active?.compound, targetLap: state.request ? pitRouteLap(state.request.origin, heat.road.lapMm, route) : undefined,
      feedback: state.feedback, heldAtExit: active?.phase === "exit" && heat.drivers[slot].pose.speedMmps === 0 &&
        heat.drivers[slot].pose.sMm >= active.origin + route.holdMm - positionToleranceMm,
      serviceRemaining: active?.phase === "service" ? Math.max(0, active.serviceTick! + route.serviceTicks - heat.tick) : 0,
      history: state.history.map(({ compound, set, enteredTick, servicedTick, rejoinedTick, queuedTicks, releaseTicks }) =>
        ({ compound, set, enteredTick, servicedTick, rejoinedTick, queuedTicks, releaseTicks })),
      receipt: run.pitJournal.findLast(order => order.driverId === row.id) };
  });
}
