import type { RacecraftMode, RacecraftPolicy, RacecraftState } from "../../domain/racecraft.ts";
import type { PaceMode } from "../../domain/simulation.ts";
import type { RaceCommand, StrategyDriverState, StrategyState } from "../../domain/strategy.ts";
import { DISTANCE_SCALE } from "./fixed-progress.ts";
import { effectiveLapTimeMs, wearForDistance, tyreDegradationMs } from "./pace-model.ts";
import { cautionRestricted } from "./race-control.ts";
import { getRaceOrder } from "./selectors.ts";
import { onMainRoute, physicalGapSubunits } from "./traffic.ts";

export const fictionalRacecraftPolicy: RacecraftPolicy = {
  version: 1, provenance: "fictional", evaluationTicks: 10, minimumActionTicks: 60,
  maximumPushTicks: 160, cooldownTicks: 200,
  attackGapUnits: 26_000, defendGapUnits: 6_000, disengageGapUnits: 40_000, zoneApproachUnits: 60_000,
  minimumAdvantageMs: 400, defendThreatMs: 100, maximumAttackDegradationMs: 2200,
  conserveEntryDegradationMs: 1600, conserveExitDegradationMs: 1100,
  extraWearBudgetPpm: 100_000, counterattackTicks: 600,
};

export const initialRacecraft = (): RacecraftState => ({ mode: "CRUISE", sinceTick: 0, lastDecisionTick: 0, cooldownUntilTick: 0,
  targetDriverId: null, startingAgeSubunits: 0, startingWearSubunits: 0, reason: "initial-balanced" });

export function validateRacecraftPolicy(p: RacecraftPolicy): void {
  if (p.version !== 1 || p.provenance !== "fictional") throw new Error("Unsupported fictional racecraft policy");
  const keys = Object.keys(fictionalRacecraftPolicy);
  if (keys.length !== Object.keys(p).length || keys.some(key => !Object.hasOwn(p, key))) throw new Error("Incomplete racecraft policy");
  for (const [key, value] of Object.entries(p)) {
    if (["version", "provenance"].includes(key)) continue;
    const maximum = key === "extraWearBudgetPpm" ? 1_000_000 : 100_000;
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error(`Invalid racecraft parameter: ${key}`);
  }
  if (p.evaluationTicks > p.minimumActionTicks || p.minimumActionTicks >= p.maximumPushTicks
    || p.defendGapUnits > p.attackGapUnits || p.attackGapUnits >= p.disengageGapUnits
    || p.conserveExitDegradationMs >= p.conserveEntryDegradationMs
    || p.conserveEntryDegradationMs > p.maximumAttackDegradationMs) throw new Error("Inconsistent racecraft thresholds");
}

export interface RacecraftDecision {
  readonly driverId: string;
  readonly next: RacecraftState;
  readonly pace: PaceMode;
  readonly command: RaceCommand | null;
  readonly gapUnits: number | null;
  readonly advantageMs: number | null;
}

const aggressive = (mode: RacecraftMode) => ["ATTACK", "DEFEND", "COUNTERATTACK"].includes(mode);
const modePace = (mode: RacecraftMode): PaceMode => aggressive(mode) ? "PUSH" : mode === "CONSERVE" ? "MANAGE" : "BALANCED";

/** Decisions all observe the same completed-tick state (with current caution
 * transition applied). No future manifest, player queue contents or results are
 * inspected. Each changed pace is submitted through the normal command path. */
export function chooseRacecraftDecisions(state: StrategyState): readonly RacecraftDecision[] {
  const p = state.scenario.racecraftPolicy;
  if (!p || state.status === "completed") return [];
  const tick = state.tick + 1;
  const lap = state.scenario.lapUnits * DISTANCE_SCALE;
  const order = getRaceOrder(state);
  const positions = new Map(order.map((d, i) => [d.driverId, i]));
  const active = state.drivers.filter(onMainRoute);
  const paceStrategy = state.scenario.modelVersion.endsWith("-v15");
  const decisions: RacecraftDecision[] = [];
  for (const driver of state.drivers) {
    if (driver.teamId === state.scenario.controlledTeamId || driver.status !== "running" || !driver.racecraft) continue;
    // The chequered flag closes new attacks. A finishing AI may still execute
    // one normal BALANCED command, so a burst never becomes permanent PUSH.
    if (state.status === "chequered" && driver.paceMode !== "PUSH") continue;
    const old = driver.racecraft;
    // An already accepted own pit request takes precedence over racing intent.
    const pendingOwnPit = state.commands.some(c => c.source === "opponent" && c.type === "REQUEST_PIT"
      && c.targetDriverId === driver.driverId && c.effectiveTick === tick);
    const restricted = cautionRestricted(state, driver);
    const pitting = driver.pit.phase !== "ON_TRACK" || pendingOwnPit;
    if (!restricted && !pitting && state.status !== "chequered" && tick % p.evaluationTicks !== 1) continue;
    const degradation = tyreDegradationMs(driver, state.scenario);
    const remaining = state.scenario.raceLaps * lap - driver.progressSubunits;
    const pushUsed = aggressive(old.mode);
    const balancedWear = wearForDistance(state.scenario, driver.compound, "BALANCED",
      Math.max(0, driver.tyreAgeSubunits - old.startingAgeSubunits));
    const extraWear = Math.max(0, driver.tyreWearSubunits - old.startingWearSubunits - balancedWear);

    let mode: RacecraftMode = old.mode;
    let target: StrategyDriverState | null = null;
    let gapUnits: number | null = null, advantageMs: number | null = null;
    let reason = old.reason;
    const pick = (next: RacecraftMode, why: string) => { mode = next; reason = why; };
    if (state.status === "chequered") pick("RECOVER", "chequered-cooldown");
    else if (restricted || pitting) pick("RECOVER", restricted ? "caution-restriction" : "pit-priority");
    else if (driver.condition?.active.length) pick("RECOVER", "vehicle-performance-limited");
    else if (pushUsed && (tick - old.sinceTick >= p.maximumPushTicks || extraWear >= lap * p.extraWearBudgetPpm / 1_000_000
      || degradation >= p.maximumAttackDegradationMs)) pick("RECOVER", degradation >= p.maximumAttackDegradationMs ? "tyre-budget" : "attack-budget");
    else if (paceStrategy && pushUsed && state.corridorBattles?.some(battle =>
      !battle.outcome && battle.attackerId === driver.driverId && battle.defenderId === old.targetDriverId)) continue;
    else if (tick - old.lastDecisionTick < p.minimumActionTicks) continue;
    else if (old.mode === "RECOVER" && tick < old.cooldownUntilTick) continue;
    else {
      const nearest = active.filter(d => d.driverId !== driver.driverId)
        .map(d => ({ driver: d, gap: physicalGapSubunits(driver, d, state.scenario) }))
        .filter(x => x.gap > 0).sort((a, b) => a.gap - b.gap || a.driver.driverId.localeCompare(b.driver.driverId))[0];
      const behind = active.filter(d => d.driverId !== driver.driverId)
        .map(d => ({ driver: d, gap: physicalGapSubunits(d, driver, state.scenario) }))
        .filter(x => x.gap > 0).sort((a, b) => a.gap - b.gap || a.driver.driverId.localeCompare(b.driver.driverId))[0];
      const directAhead = nearest && positions.get(nearest.driver.driverId) === positions.get(driver.driverId)! - 1
        && nearest.driver.progressSubunits > driver.progressSubunits && nearest.driver.progressSubunits - driver.progressSubunits < lap;
      const directBehind = behind && positions.get(behind.driver.driverId) === positions.get(driver.driverId)! + 1
        && driver.progressSubunits > behind.driver.progressSubunits && driver.progressSubunits - behind.driver.progressSubunits < lap;
      const zoneDistance = Math.min(...state.scenario.trafficModel!.zones.map(z =>
        driver.lapProgressUnits >= z.fromUnits && driver.lapProgressUnits < z.toUnits ? 0
          : (z.fromUnits - driver.lapProgressUnits + state.scenario.lapUnits) % state.scenario.lapUnits));
      const canPush = tick >= old.cooldownUntilTick && degradation < p.maximumAttackDegradationMs && remaining > 0;
      const attackAdvantage = nearest ? effectiveLapTimeMs(nearest.driver, state.scenario)
        - effectiveLapTimeMs({ ...driver, paceMode: "PUSH" }, state.scenario) : 0;
      const threat = behind ? effectiveLapTimeMs({ ...driver, paceMode: "BALANCED" }, state.scenario)
        - effectiveLapTimeMs(behind.driver, state.scenario) : 0;
      // Hysteresis: an established action can tolerate a wider physical gap.
      const attackRange = pushUsed && old.targetDriverId === nearest?.driver.driverId ? p.disengageGapUnits : p.attackGapUnits;
      const corridor = state.scenario.corridorModel;
      // Spend the burst near a usable attack rather than far up the following
      // window. Estimate only the next burst's clear-air closing distance.
      const launchRange = corridor?.version === 4 && !pushUsed && nearest
        ? Math.min(attackRange * DISTANCE_SCALE, corridor.attackGapUnits * DISTANCE_SCALE
          + lap * p.maximumPushTicks * 100 * Math.max(0, attackAdvantage)
            / (effectiveLapTimeMs(nearest.driver, state.scenario) * effectiveLapTimeMs({ ...driver, paceMode: "PUSH" }, state.scenario)))
        : attackRange * DISTANCE_SCALE;
      if (canPush && directAhead && nearest.gap <= launchRange
        && !cautionRestricted(state, nearest.driver) && zoneDistance <= p.zoneApproachUnits
        && attackAdvantage >= p.minimumAdvantageMs) {
        target = nearest.driver; gapUnits = Math.floor(nearest.gap / DISTANCE_SCALE); advantageMs = attackAdvantage;
        const lost = state.strategyEvents.findLast(e => e.type === "overtake-completed" && e.positionGained
          && e.driverId === target!.driverId && e.aheadDriverId === driver.driverId);
        const renewed = lost && tick - lost.tick <= p.counterattackTicks
          && !state.strategyEvents.some(e => e.type === "pit-phase" && e.phase === "PIT_ENTRY" && e.tick > lost.tick
            && [driver.driverId, target!.driverId].includes(e.driverId));
        pick(renewed ? "COUNTERATTACK" : "ATTACK", renewed ? "recent-place-lost" : "pace-and-zone-opportunity");
      } else if (canPush && directBehind && behind.gap <= p.defendGapUnits * DISTANCE_SCALE
        && !cautionRestricted(state, behind.driver) && threat >= p.defendThreatMs) {
        target = behind.driver; gapUnits = Math.floor(behind.gap / DISTANCE_SCALE); advantageMs = -threat;
        pick("DEFEND", "credible-rear-challenge");
      } else if (pushUsed) pick("RECOVER", "opportunity-ended");
      else if (remaining >= 2 * lap && driver.tyreAgeSubunits >= lap
        && degradation >= (old.mode === "CONSERVE" ? p.conserveExitDegradationMs : p.conserveEntryDegradationMs)) pick("CONSERVE", "degradation-and-distance");
      else pick("CRUISE", "sustainable-balanced");
    }
    // Keep one action clock even if its target changes: an AI cannot renew its
    // PUSH budget by changing opponent or switching ATTACK to DEFEND.
    const sameBurst = pushUsed && aggressive(mode);
    if (mode === old.mode && (!aggressive(mode) || target?.driverId === old.targetDriverId)) continue;
    const pace = modePace(mode);
    const next: RacecraftState = { mode, reason, targetDriverId: target?.driverId ?? null,
      lastDecisionTick: tick,
      sinceTick: sameBurst ? old.sinceTick : tick,
      cooldownUntilTick: pushUsed && !aggressive(mode) ? tick + p.cooldownTicks : old.cooldownUntilTick,
      startingAgeSubunits: sameBurst ? old.startingAgeSubunits : driver.tyreAgeSubunits,
      startingWearSubunits: sameBurst ? old.startingWearSubunits : driver.tyreWearSubunits };
    decisions.push({ driverId: driver.driverId, next, pace, gapUnits, advantageMs,
      command: pace === driver.paceMode ? null : { type: "SET_PACE", id: `racecraft:${driver.driverId}:${tick}`,
        source: "opponent", targetDriverId: driver.driverId, issuedTick: state.tick, effectiveTick: tick, pace } });
  }
  return decisions;
}
