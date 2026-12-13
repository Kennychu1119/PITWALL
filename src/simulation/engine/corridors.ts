import type { CorridorBattle, CorridorEvent, DriverCorridor } from "../../domain/corridors.ts";
import { corridorLabel } from "../../domain/corridors.ts";
import type { StrategyDriverState, StrategyState } from "../../domain/strategy.ts";
import { circuitSection } from "../../data/circuits/registry.ts";
import { DISTANCE_SCALE } from "./fixed-progress.ts";
import { effectiveLapTimeMs } from "./pace-model.ts";
import { cautionRestricted } from "./race-control.ts";
import { onMainRoute, physicalGapSubunits, type TrafficPlan } from "./traffic.ts";

export const initialCorridor = (): DriverCorridor => ({ offset: 0, target: "RACING_LINE", cooldownUntilTick: 0 });

/** Signed physical separation in a local, circular neighborhood. */
export function corridorGap(attacker: StrategyDriverState, defender: StrategyDriverState, state: StrategyState) {
  const lap = state.scenario.lapUnits * DISTANCE_SCALE;
  const gap = physicalGapSubunits(attacker, defender, state.scenario);
  return gap <= lap / 2 ? gap : gap - lap;
}

function eligible(car: StrategyDriverState, state: StrategyState) {
  if (!onMainRoute(car) || car.pit.phase === "PIT_COMMITTED") return false;
  return car.pit.phase !== "PIT_REQUESTED" || car.pit.targetLap !== car.completedLaps
    || car.lapProgressUnits < state.scenario.pitModel.decisionUnits - 2_500;
}

function event(battle: CorridorBattle, action: CorridorEvent["action"], tick: number, reason: string): CorridorEvent {
  return { type: "corridor-battle", action, driverId: battle.attackerId, opponentId: battle.defenderId,
    tick, atUs: tick * 100_000, reason };
}

function targetOffset(lane: DriverCorridor, amplitude: number) {
  return lane.target === "LEFT_CORRIDOR" ? -amplitude : lane.target === "RIGHT_CORRIDOR" ? amplitude : 0;
}

/** A car already held against the next car's buffer leaves no longitudinal
 * slot in front of it. A pair cannot race three-wide around that third car. */
function blockedByCarAhead(state: StrategyState, plan: TrafficPlan | undefined, attackerId: string) {
  const traffic = state.scenario.trafficModel!;
  return !!plan && plan.aheadDriverId !== attackerId
    && plan.gapSubunits <= traffic.minimumGapUnits * DISTANCE_SCALE
    && plan.defenderLapTimeMs >= plan.attackerLapTimeMs;
}

/** Extra room is needed to advance past a defender before returning to line.
 * A train that is stretching can open that room while the pair closes. */
function closingPocket(state: StrategyState, plan: TrafficPlan | undefined, pairedId: string) {
  if (!plan || plan.aheadDriverId === pairedId) return false;
  const buffer = state.scenario.trafficModel!.minimumGapUnits * DISTANCE_SCALE;
  return plan.gapSubunits < buffer * 1.15 && plan.defenderLapTimeMs >= plan.attackerLapTimeMs;
}

export interface CorridorStep {
  readonly drivers: readonly StrategyDriverState[];
  readonly battles: readonly CorridorBattle[];
  /** Only these pairs may ignore one another's longitudinal following cap. */
  readonly separated: ReadonlyMap<string, string>;
  readonly lanePeers?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly events: readonly CorridorEvent[];
}

function staysSeparated(before: number, after: number, separation: number): boolean {
  return Math.abs(before) >= separation && Math.abs(after) >= separation && Math.sign(before) === Math.sign(after);
}

/** Preserve lateral clearance until there is room to merge longitudinally.
 * Each offset changes over the same tick, so equal signs and clearance at both
 * endpoints also guarantee clearance between them in this corridor model. */
function fullFieldLanePeers(state: StrategyState, lanes: Map<string, DriverCorridor>) {
  const model = state.scenario.corridorModel!;
  const active = state.drivers.filter(onMainRoute);
  const buffer = state.scenario.trafficModel!.minimumGapUnits * DISTANCE_SCALE;
  const range = state.scenario.trafficModel!.followingUnits * DISTANCE_SCALE;
  const closePairs = active.flatMap((a, index) => active.slice(index + 1).flatMap(b => {
    if (a.corridor!.offset === 0 && b.corridor!.offset === 0
      && lanes.get(a.driverId)!.offset === 0 && lanes.get(b.driverId)!.offset === 0) return [];
    const gap = Math.abs(corridorGap(a, b, state));
    return gap <= range ? [{ a, b, gap }] : [];
  }));
  const offsets = (a: StrategyDriverState, b: StrategyDriverState) => [
    a.corridor!.offset - b.corridor!.offset,
    lanes.get(a.driverId)!.offset - lanes.get(b.driverId)!.offset,
  ] as const;

  // Undo conflicting lane changes together. A reverted change can expose a
  // second conflict, so repeat until the remaining moves are compatible.
  while (true) {
    const hold = new Set<StrategyDriverState>();
    for (const { a, b, gap } of closePairs) {
      const [before, after] = offsets(a, b);
      if (gap < buffer && !staysSeparated(before, after, model.separation) && Math.abs(after) < Math.abs(before)) {
        if (lanes.get(a.driverId)!.offset !== a.corridor!.offset) hold.add(a);
        if (lanes.get(b.driverId)!.offset !== b.corridor!.offset) hold.add(b);
      }
    }
    if (!hold.size) break;
    for (const car of hold) lanes.set(car.driverId, { ...lanes.get(car.driverId)!, offset: car.corridor!.offset });
  }

  const peers = new Map<string, Set<string>>();
  const add = (a: string, b: string) => {
    if (!peers.has(a)) peers.set(a, new Set());
    peers.get(a)!.add(b);
  };
  for (const { a, b } of closePairs) {
    if (cautionRestricted(state, a) || cautionRestricted(state, b)) continue;
    if (staysSeparated(...offsets(a, b), model.separation)) {
      add(a.driverId, b.driverId);
      add(b.driverId, a.driverId);
    }
  }
  return peers;
}

/** Reserve at most one pair per car. Existing reservations take precedence.
 * New contenders are ordered by physical gap, then stable grid slot. */
export function prepareCorridors(state: StrategyState, plans: Readonly<Record<string, TrafficPlan>>): CorridorStep {
  const model = state.scenario.corridorModel!;
  const fullField = model.version === 5;
  const packRacing = model.version === 4 || fullField;
  const allowPassingTrain = fullField && state.scenario.circuit?.id !== "monaco";
  const tick = state.tick + 1;
  const cars = new Map(state.drivers.map(car => [car.driverId, car]));
  const lanes = new Map(state.drivers.map(car => [car.driverId, car.corridor!]));
  const events: CorridorEvent[] = [];
  const battles: CorridorBattle[] = [];
  const occupied = new Set<string>();

  const release = (id: string) => {
    const lane = lanes.get(id)!;
    lanes.set(id, { ...lane, target: "RACING_LINE", cooldownUntilTick: tick + model.cooldownTicks });
  };

  for (const original of state.corridorBattles!) {
    const attacker = cars.get(original.attackerId)!;
    const defender = cars.get(original.defenderId)!;
    const gap = corridorGap(attacker, defender, state);
    const pocketClosed = packRacing && !allowPassingTrain && closingPocket(state, plans[defender.driverId], attacker.driverId);
    const gain = model.clearanceUnits * DISTANCE_SCALE / 10;
    const closing = original.closing;
    let battle = closing && !original.outcome && gap <= closing.bestGapSubunits - gain
      ? { ...original, closing: { bestGapSubunits: gap, lastGainTick: tick } } : original;
    // A meaningful gain can extend an already separated attempt once the
    // nominal budget elapses. Stalled pairs and Monaco keep the normal bound.
    const age = tick - battle.committedTick;
    const extending = packRacing && state.scenario.circuit?.id !== "monaco"
      && battle.sideBySideTick !== null && battle.closing && !pocketClosed
      && tick - battle.closing.lastGainTick <= 50 && age < 2 * model.maximumAttackTicks;
    let reason: string | null = null;
    if (!eligible(attacker, state) || !eligible(defender, state)) reason = "pit-or-inactive";
    else if (cautionRestricted(state, attacker) || cautionRestricted(state, defender)) reason = "race-control";
    else if (age >= model.maximumAttackTicks && !extending) reason = "commitment-expired";
    else if (gap > state.scenario.trafficModel!.followingUnits * DISTANCE_SCALE) reason = "gap-opened";
    else if (packRacing && pocketClosed && battle.sideBySideTick !== null
      && tick - battle.sideBySideTick >= model.blockedOverlapTicks
      && gap >= 0 && gap <= model.overlapUnits * DISTANCE_SCALE) reason = "blocked-by-traffic";
    else if (!pocketClosed && tick - battle.committedTick >= 20 &&
      effectiveLapTimeMs(defender, state.scenario) <= effectiveLapTimeMs(attacker, state.scenario)) reason = "advantage-lost";
    else if (!allowPassingTrain && model.version !== 1 && gap === 0 && battle.sideBySideTick !== null
      && tick - battle.sideBySideTick >= model.blockedOverlapTicks
      && blockedByCarAhead(state, plans[defender.driverId], attacker.driverId)) reason = "blocked-by-traffic";
    if (reason && !battle.outcome) {
      battle = { ...battle, outcome: "ABORT" };
      events.push(event(battle, "ATTACK_ABORTED", tick, reason));
    }
    if (battle.outcome && (!onMainRoute(attacker) || !onMainRoute(defender) || Math.abs(gap) >= model.clearanceUnits * DISTANCE_SCALE)) {
      release(attacker.driverId);
      release(defender.driverId);
      events.push(event(battle, "BATTLE_RESOLVED", tick, battle.outcome));
      continue;
    }
    occupied.add(attacker.driverId);
    occupied.add(defender.driverId);
    battles.push(battle);
  }

  const candidates = state.drivers.filter(car => plans[car.driverId]?.mayPass
    && plans[car.driverId].gapSubunits <= model.attackGapUnits * DISTANCE_SCALE)
    .sort((a, b) => plans[a.driverId].gapSubunits - plans[b.driverId].gapSubunits || a.gridPosition - b.gridPosition);
  for (const attacker of candidates) {
    const defender = cars.get(plans[attacker.driverId].aheadDriverId)!;
    const a = lanes.get(attacker.driverId)!;
    const d = lanes.get(defender.driverId)!;
    if (occupied.has(attacker.driverId) || occupied.has(defender.driverId)
      || a.offset !== 0 || d.offset !== 0 || a.cooldownUntilTick > tick || d.cooldownUntilTick > tick
      || !eligible(attacker, state) || !eligible(defender, state)) continue;
    if (packRacing ? !allowPassingTrain && closingPocket(state, plans[defender.driverId], attacker.driverId)
      : model.version !== 1 && blockedByCarAhead(state, plans[defender.driverId], attacker.driverId)) continue;
    const section = circuitSection(attacker.lapProgressUnits, state.scenario.lapUnits, state.scenario.circuit);
    if (section.kind === "APEX" || section.limit < model.attackOffset) continue;
    // Prefer the inside normal at entry and the outside normal on exit. On
    // straights the grid slot makes the choice stable, even after a re-attack.
    const preferred = (section.kind === "CORNER_EXIT" ? -section.inside : section.inside) || (attacker.gridPosition % 2 ? -1 : 1);
    const side = allowPassingTrain ? [preferred, -preferred].find(candidate => !state.drivers.some(other => {
      if (other === attacker || other === defender || !onMainRoute(other)) return false;
      const lane = lanes.get(other.driverId)!;
      return (Math.sign(lane.offset) === candidate || lane.target === corridorLabel(candidate))
        && Math.abs(corridorGap(attacker, other, state)) <= 2 * model.attackGapUnits * DISTANCE_SCALE;
    })) : preferred;
    if (side === undefined) continue;
    lanes.set(attacker.driverId, { ...a, target: corridorLabel(side) });
    if (defender.racecraft?.mode === "DEFEND") lanes.set(defender.driverId, { ...d, target: corridorLabel(-side) });
    const battle: CorridorBattle = { attackerId: attacker.driverId, defenderId: defender.driverId,
      committedTick: tick, sideBySideTick: null, outcome: null,
      ...(packRacing ? { closing: { bestGapSubunits: plans[attacker.driverId].gapSubunits, lastGainTick: tick } } : {}),
    };
    battles.push(battle);
    occupied.add(attacker.driverId);
    occupied.add(defender.driverId);
    events.push(event(battle, "ATTACK_LINE_COMMITTED", tick, section.kind));
  }

  const defenders = new Set(battles.map(battle => battle.defenderId));
  for (const car of state.drivers) {
    const lane = lanes.get(car.driverId)!;
    if (!onMainRoute(car)) continue;
    const target = targetOffset(lane, defenders.has(car.driverId) ? model.defendOffset : model.attackOffset);
    const offset = lane.offset + Math.max(-model.shiftPerTick, Math.min(model.shiftPerTick, target - lane.offset));
    if (offset !== lane.offset) lanes.set(car.driverId, { ...lane, offset });
  }
  const lanePeers = fullField ? fullFieldLanePeers(state, lanes) : undefined;
  const drivers = state.drivers.map((car): StrategyDriverState => {
    if (car.status === "retired") return car;
    const lane = lanes.get(car.driverId)!;
    if (!onMainRoute(car)) return lane.offset || lane.target !== "RACING_LINE"
      ? { ...car, corridor: { ...lane, offset: 0, target: "RACING_LINE" } } : car;
    const next = lanes.get(car.driverId)!;
    return next === car.corridor ? car : { ...car, corridor: next };
  });

  const separated = new Map<string, string>();
  for (const { attackerId, defenderId, outcome } of battles) {
    if (outcome) continue;
    const previous = cars.get(attackerId)!.corridor!.offset - cars.get(defenderId)!.corridor!.offset;
    const next = lanes.get(attackerId)!.offset - lanes.get(defenderId)!.offset;
    if (staysSeparated(previous, next, model.separation)) {
      separated.set(attackerId, defenderId);
      separated.set(defenderId, attackerId);
    }
  }
  return { drivers, battles, separated, events, lanePeers };
}

/** Finalize the reservation from actual movement. Race order and timing
 * remain owned by the existing engine. An expired reservation only returns
 * to the center when longitudinally clear. */
export function finishCorridors(before: StrategyState, after: StrategyState, prepared: CorridorStep) {
  const model = before.scenario.corridorModel!;
  const previous = new Map(before.drivers.map(car => [car.driverId, car]));
  const current = new Map(after.drivers.map(car => [car.driverId, car]));
  const events = [...prepared.events];
  const battles: CorridorBattle[] = [];
  const passes: { attacker: StrategyDriverState; defender: StrategyDriverState; gapSubunits: number }[] = [];
  const reset = new Set<string>();
  for (let battle of prepared.battles) {
    const a = current.get(battle.attackerId)!;
    const d = current.get(battle.defenderId)!;
    const gap = corridorGap(a, d, after);
    if (!onMainRoute(a) || !onMainRoute(d)) {
      if (!battle.outcome) events.push(event(battle, "ATTACK_ABORTED", after.tick, "pit-or-inactive"));
      events.push(event(battle, "BATTLE_RESOLVED", after.tick, battle.outcome ?? "ABORT"));
      reset.add(a.driverId);
      reset.add(d.driverId);
      continue;
    }
    if (!battle.outcome && prepared.separated.get(a.driverId) === d.driverId) {
      const beforeGap = corridorGap(previous.get(a.driverId)!, previous.get(d.driverId)!, before);
      if (battle.sideBySideTick === null && Math.min(Math.abs(beforeGap), Math.abs(gap)) <= model.overlapUnits * DISTANCE_SCALE) {
        battle = { ...battle, sideBySideTick: after.tick };
        events.push(event(battle, "SIDE_BY_SIDE_STARTED", after.tick, "separated-corridors"));
      }
      if (beforeGap >= 0 && gap < 0) {
        battle = { ...battle, outcome: "PASS" };
        passes.push({ attacker: a, defender: d, gapSubunits: beforeGap });
      }
    }
    battles.push(battle);
  }
  // A car already beside the train can clear another opponent before it has
  // room to merge. Count only a signed crossing with swept lateral clearance.
  for (const [id, peers] of prepared.lanePeers ?? []) {
    const attacker = current.get(id)!;
    if (!onMainRoute(attacker)) continue;
    for (const peer of peers) {
      if (prepared.separated.get(id) === peer) continue;
      const defender = current.get(peer)!;
      if (!onMainRoute(defender)) continue;
      const beforeGap = corridorGap(previous.get(id)!, previous.get(peer)!, before);
      if (beforeGap >= 0 && corridorGap(attacker, defender, after) < 0) {
        passes.push({ attacker, defender, gapSubunits: beforeGap });
      }
    }
  }
  const drivers = after.drivers.map((car): StrategyDriverState => {
    if (!onMainRoute(car)) {
      if (car.status === "retired" && car.corridor!.offset !== 0) {
        // A DNF remains where it stopped, but cannot reserve a corridor.
        return { ...car, corridor: { ...car.corridor!, target: corridorLabel(car.corridor!.offset) } };
      }
      return car.corridor!.offset || car.corridor!.target !== "RACING_LINE"
        ? { ...car, corridor: initialCorridor() } : car;
    }
    if (reset.has(car.driverId)) return { ...car, corridor: { ...car.corridor!, target: "RACING_LINE", cooldownUntilTick: after.tick + model.cooldownTicks } };
    return car;
  });
  return { drivers, battles, events, passes };
}
