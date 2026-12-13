import type { StrategyState } from "../../domain/strategy.ts";
import type { RaceGap } from "../../domain/simulation.ts";
import { getGapToAhead, getRaceOrder } from "./selectors.ts";
import { effectiveLapTimeMs } from "./pace-model.ts";
import { cautionRestricted } from "./race-control.ts";
import { onMainRoute, physicalGapSubunits, trafficPlans } from "./traffic.ts";
import { corridorGap } from "./corridors.ts";
import { DISTANCE_SCALE } from "./fixed-progress.ts";

/** Presentation policy v1. These thresholds never affect racing physics. */
export const BATTLE_PRESENTATION = { version: 1, closeUnits: 45_000, minimumFollowingTicks: 10, resultTicks: 100 } as const;
export type BattleStatus = "CLOSING" | "WITHIN_ATTACK_RANGE" | "DEFENDING" | "OVERTAKE_OPPORTUNITY" | "COUNTERATTACK"
  | "ATTACKING" | "SIDE_BY_SIDE" | "ATTACK_ABORTED" | "PASS_COMPLETED";
export interface Battle {
  readonly id: string; readonly attackerId: string; readonly defenderId: string;
  readonly position: number; readonly status: BattleStatus; readonly tick: number;
  readonly gapUnits: number; readonly gap: RaceGap; readonly advantageMs: number;
  readonly followingSinceTick: number | null; readonly thirdDriverId: string | null;
  readonly lapped?: boolean;
}
export interface BroadcastEvent {
  readonly id: string; readonly tick: number; readonly priority: "CRITICAL" | "IMPORTANT" | "INFORMATIONAL";
  readonly kind: "LEAD_CHANGE" | "OVERTAKE_COMPLETED" | "LAPPED_TRAFFIC" | "FASTEST_LAP" | "PIT_REJOIN" | "TYRES_FITTED" | "RACE_CONTROL" | "AI_TACTIC" | "VEHICLE_CONDITION" | "CORRIDOR_BATTLE";
  readonly driverIds: readonly string[]; readonly detail: string;
}
export interface BattleTelemetry { readonly battles: readonly Battle[]; readonly events: readonly BroadcastEvent[] }

/** Entire field, one snapshot. No cache, random values, render time or mutable observer.
 * Replaying/restoring an old state therefore restores its presentation exactly. */
export function getBattleTelemetry(state: StrategyState, order = getRaceOrder(state)): BattleTelemetry {
  const positions = new Map(order.map((d, i) => [d.driverId, i + 1]));
  const plans = trafficPlans(state);
  const active = state.drivers.filter(onMainRoute);
  const battles: Battle[] = [];
  const engaged = new Set<string>();
  for (const reservation of state.corridorBattles ?? []) {
    const attacker = active.find(car => car.driverId === reservation.attackerId);
    const defender = active.find(car => car.driverId === reservation.defenderId);
    if (!attacker || !defender) continue;
    const gapUnits = Math.abs(corridorGap(attacker, defender, state)) / DISTANCE_SCALE;
    const model = state.scenario.corridorModel!;
    const sideBySide = reservation.sideBySideTick !== null && gapUnits <= model.overlapUnits
      && Math.abs(attacker.corridor!.offset - defender.corridor!.offset) >= model.separation;
    const lapped = Math.abs(attacker.progressSubunits - defender.progressSubunits) >= state.scenario.lapUnits * DISTANCE_SCALE / 2;
    const status = reservation.outcome === "ABORT" ? "ATTACK_ABORTED" : reservation.outcome === "PASS" ? "PASS_COMPLETED"
      : sideBySide ? "SIDE_BY_SIDE" : "ATTACKING";
    const timing = getGapToAhead(state, attacker.driverId, order);
    battles.push({ id: `${attacker.driverId}>${defender.driverId}`, attackerId: attacker.driverId, defenderId: defender.driverId,
      position: Math.min(positions.get(attacker.driverId)!, positions.get(defender.driverId)!), tick: state.tick, status,
      gapUnits, gap: !lapped && timing.aheadDriverId === defender.driverId ? timing.gap : { kind: "unavailable", reason: "order-changed-since-gate" },
      advantageMs: effectiveLapTimeMs(defender, state.scenario) - effectiveLapTimeMs(attacker, state.scenario),
      followingSinceTick: null, thirdDriverId: null, lapped });
    engaged.add(attacker.driverId);
    engaged.add(defender.driverId);
  }
  for (const attacker of active) {
    if (engaged.has(attacker.driverId)) continue;
    let defender: typeof attacker | undefined;
    let closest = Infinity;
    for (const rival of active) {
      if (rival === attacker) continue;
      const gap = physicalGapSubunits(attacker, rival, state.scenario);
      if (gap <= 0 || gap > closest || (gap === closest && defender && rival.driverId.localeCompare(defender.driverId) >= 0)) continue;
      defender = rival;
      closest = gap;
    }
    if (!defender) continue;
    if (engaged.has(defender.driverId)) continue;
    // A modulo-lap neighbour can be a lapped car. Require cumulative proximity
    // and adjacent race positions, including correct handling at the finish line.
    const cumulative = defender.progressSubunits - attacker.progressSubunits;
    if (cumulative <= 0 || cumulative > BATTLE_PRESENTATION.closeUnits * 1_000_000
      || positions.get(attacker.driverId)! !== positions.get(defender.driverId)! + 1
      || cautionRestricted(state, attacker) || cautionRestricted(state, defender)) continue;
    const advantageMs = effectiveLapTimeMs(defender, state.scenario) - effectiveLapTimeMs(attacker, state.scenario);
    if (advantageMs <= 0) continue; // A tightly packed starting grid is not seven active attacks.
    const plan = plans[attacker.driverId];
    const entry = state.strategyEvents.findLast(e => (e.type === "traffic-entered" || e.type === "traffic-cleared") && e.driverId === attacker.driverId);
    const followingSinceTick = entry?.type === "traffic-entered" && entry.aheadDriverId === defender.driverId ? entry.tick : null;
    // Debounce newly established following; the wider closing phase remains visible.
    if (followingSinceTick !== null && state.tick - followingSinceTick < BATTLE_PRESENTATION.minimumFollowingTicks) continue;
    const reversed = !state.scenario.corridorModel && state.strategyEvents.findLast(e => e.type === "overtake-completed" && e.positionGained
      && e.driverId === defender.driverId && e.aheadDriverId === attacker.driverId);
    const uninterrupted = reversed && !state.strategyEvents.some(e => e.tick > reversed.tick && e.type === "pit-phase" && e.phase === "PIT_ENTRY" && [attacker.driverId, defender.driverId].includes(e.driverId));
    const status: BattleStatus = state.scenario.corridorModel ? (plan ? "WITHIN_ATTACK_RANGE" : "CLOSING") : uninterrupted && advantageMs > 0
      ? "COUNTERATTACK" : plan?.mayPass ? "OVERTAKE_OPPORTUNITY" : plan && cumulative <= (state.scenario.trafficModel?.minimumGapUnits ?? 650) * 2e6 ? "DEFENDING"
      : plan ? "WITHIN_ATTACK_RANGE" : "CLOSING";
    if (!plan && advantageMs <= 0) continue; // Nearness alone is not a closing claim.
    battles.push({ id: `${attacker.driverId}>${defender.driverId}`, attackerId: attacker.driverId, defenderId: defender.driverId,
      position: positions.get(defender.driverId)!, tick: state.tick, status, gapUnits: cumulative / 1_000_000,
      gap: getGapToAhead(state, attacker.driverId, order).gap, advantageMs, followingSinceTick, thirdDriverId: null });
  }
  const grouped = battles.map(b => ({ ...b, thirdDriverId: battles.find(x => x.defenderId === b.attackerId)?.attackerId ?? null }));
  grouped.sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));

  const events: BroadcastEvent[] = [];
  let fastestUs = Infinity;
  const commits = new Map<string, number>();
  const changes = new Map<string, Extract<StrategyState["strategyEvents"][number], {type: "position-change"}>>();
  for (const event of state.strategyEvents) {
    if (event.type !== "position-change") continue;
    const key = `${event.tick}/${event.driverId}`;
    if (!changes.has(key)) changes.set(key, event);
  }
  state.strategyEvents.forEach((e, index) => {
    const base = { id: `strategy-${index}`, tick: e.tick };
    if (e.type === "corridor-battle" && e.action !== "BATTLE_RESOLVED") {
      events.push({ ...base, priority: e.action === "SIDE_BY_SIDE_STARTED" ? "IMPORTANT" : "INFORMATIONAL", kind: "CORRIDOR_BATTLE",
        driverIds: [e.driverId, e.opponentId], detail: `${e.action.replaceAll("_", " ")} · ${e.reason.replaceAll("-", " ")}` });
    } else if (e.type === "ai-decision") {
      events.push({ ...base, priority: e.to === "COUNTERATTACK" ? "IMPORTANT" : "INFORMATIONAL", kind: "AI_TACTIC",
        driverIds: [e.driverId], detail: `${e.to} · ${e.pace} confirmed · ${e.reason.replaceAll("-", " ")}` });
    } else if (e.type === "overtake-completed") {
      const change = changes.get(`${e.tick}/${e.driverId}`);
      const lead = e.positionGained && change?.type === "position-change" && change.to === 1;
      events.push({ ...base, priority: lead ? "CRITICAL" : e.positionGained ? "IMPORTANT" : "INFORMATIONAL",
        kind: lead ? "LEAD_CHANGE" : e.positionGained ? "OVERTAKE_COMPLETED" : "LAPPED_TRAFFIC",
        driverIds: [e.driverId, e.aheadDriverId], detail: e.positionGained && change?.type === "position-change"
          ? `P${change.from} → P${change.to} · on-track pass` : "Physical pass · no race position gained" });
    } else if (e.type === "lap-time" && e.durationUs < fastestUs) {
      fastestUs = e.durationUs;
      events.push({ ...base, priority: "IMPORTANT", kind: "FASTEST_LAP", driverIds: [e.driverId], detail: `L${e.lap} · ${(e.durationUs / 1e6).toFixed(3)} s · fastest completed lap so far` });
    } else if (e.type === "tyre-fitted") {
      events.push({ ...base, priority: "IMPORTANT", kind: "TYRES_FITTED", driverIds: [e.driverId], detail: `L${e.lap} · ${e.from.toUpperCase()} → ${e.to.toUpperCase()}` });
    } else if (e.type === "pit-phase") {
      if (e.phase === "PIT_COMMITTED" && e.positionAtTickEnd !== undefined) commits.set(e.driverId, e.positionAtTickEnd);
      if (e.phase === "ON_TRACK") events.push({ ...base, priority: "IMPORTANT", kind: "PIT_REJOIN", driverIds: [e.driverId],
        detail: `Back on track · ${commits.has(e.driverId) ? `P${commits.get(e.driverId)}` : "Position unavailable"} → ${e.positionAtTickEnd ? `P${e.positionAtTickEnd}` : "unavailable"} · pit interval, other cars also act` });
    }
  });
  state.raceControl?.history.forEach((e, index) => events.push({ id: `control-${index}`, tick: e.tick,
    priority: "CRITICAL", kind: "RACE_CONTROL", driverIds: [], detail: e.phase.replaceAll("_", " ") }));
  state.dynamic?.events.filter(e => e.transition !== "INELIGIBLE").forEach(e => events.push({
    id: e.id, tick: e.tick, priority: e.kind === "RETIREMENT" ? "CRITICAL" : e.kind.endsWith("FAULT") ? "IMPORTANT" : "INFORMATIONAL",
    kind: "VEHICLE_CONDITION", driverIds: [e.driverId],
    detail: `${e.kind.replaceAll("_", " ")} · ${e.transition} · ${e.kind === "RETIREMENT" ? "DNF; no finish time" : `modeled +${e.lapPenaltyMs} ms/lap, not elapsed loss`}` }));
  events.sort((a, b) => a.tick - b.tick || a.id.localeCompare(b.id));
  return { battles: grouped, events };
}
