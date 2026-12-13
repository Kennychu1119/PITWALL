import { FINAL_ENGINE_VERSION } from "./final-engine.ts";
import { contains, INCIDENT_POLICY, incidentManifest, INITIAL_AUTHORITY, phaseLabel, pitAccess, raceCap, transition, wrap,
  type EventFixture, type RaceAuthority, type RaceIncident } from "./dynamic-race-control.ts";
import { advanceSafetyCar, safetyCarStart, safetyCarPlan, SAFETY_CAR_ROUTE, type SafetyCar } from "./dynamic-safety-car.ts";
import { HEAT_LENGTH_M, heatGeometryAt } from "./heat-motion.ts";
import { HYBRID_PROFILE } from "./hybrid-energy.ts";
import { checkeredTime, finishLappedCars } from "./endurance-finish.ts";
import { heatClassification, type HeatAudit, type HeatControl, type HeatSetup } from "./physical-heat.ts";
import { advancePhysicalPitHeat, createPhysicalPitHeat, type PhysicalPitHeat, type PitPerformance } from "./physical-pit-heat.ts";
import { canFinishPitVisit, physicalPitRoute, pitRouteOpportunity } from "./physical-pit-route.ts";
import type { PhysicalTrack } from "./physical-track.ts";
import { samplePhysicalTrack, signedTrackGap } from "./physical-track.ts";
import { paceTeams } from "./pace-heat.ts";
import { reachableSpeedAt } from "./reachable-solo.ts";
import { advanceOvertakeTiming, overtakeEnergy, startOvertakeTiming, SUZUKA_OVERTAKE, type OvertakeTiming } from "./suzuka-overtake.ts";
import type { TyreConfig, TyrePerformance, TyreStart } from "./tyre-heat.ts";
import { tyreEquilibriumGripPpm, tyreNomination } from "./tyre-model.ts";
import type { TyreCompound } from "../../domain/simulation.ts";

export const DYNAMIC_HEAT_VERSION = "frenet-dynamic-race-control-1.0.0";
export const STRATEGY_HEAT_VERSION = "frenet-racecraft-strategy-1.0.0";
export const STRATEGY_PURSUIT_VERSION = "frenet-racecraft-strategy-1.1.0";
export const STRATEGY_TOW_VERSION = "frenet-racecraft-strategy-1.2.0";
export const STRATEGY_RACING_VERSION = "frenet-racecraft-strategy-1.3.0";
export const STRATEGY_PASSING_VERSION = "frenet-racecraft-strategy-1.4.0";
export const PREDICTIVE_VERSION = "frenet-predictive-racecraft-0.1.0";
export const FIRST_COMPETITIVE_VERSION = "frenet-competitive-1.0.0-rc.1";
export const SECOND_COMPETITIVE_VERSION = "frenet-competitive-1.0.0-rc.2";
export const THIRD_COMPETITIVE_VERSION = "frenet-competitive-1.0.0-rc.3";
export const RELEASE_CANDIDATE_VERSION = "frenet-competitive-1.0.0-rc.4";
export const RC5_VERSION = "frenet-competitive-1.0.0-rc.5";
export const RC6A_VERSION = "frenet-competitive-1.0.0-rc.6a";
export const RC6B_VERSION = "frenet-competitive-1.0.0-rc.6b";
export const RC6C_VERSION = "frenet-competitive-1.0.0-rc.6c";
const dynamicVersions = [DYNAMIC_HEAT_VERSION, STRATEGY_HEAT_VERSION, STRATEGY_PURSUIT_VERSION, STRATEGY_TOW_VERSION, STRATEGY_RACING_VERSION, STRATEGY_PASSING_VERSION, PREDICTIVE_VERSION, FIRST_COMPETITIVE_VERSION, SECOND_COMPETITIVE_VERSION, THIRD_COMPETITIVE_VERSION, RELEASE_CANDIDATE_VERSION, RC5_VERSION, RC6A_VERSION, RC6B_VERSION, RC6C_VERSION, FINAL_ENGINE_VERSION] as const;
export const SUZUKA_OVERTAKE_VERSION = "frenet-suzuka-overtake-0.1.0";
export const SUZUKA_PASSING_VERSION = "frenet-suzuka-overtake-0.2.0";
export type DynamicVersion = typeof dynamicVersions[number] | typeof SUZUKA_OVERTAKE_VERSION | typeof SUZUKA_PASSING_VERSION;
const vscEndingTicks = 120;
const minActiveScTicks = 360;
type Condition = "normal" | "derated" | "retiring" | "retired";
type TeamDecision = { tick: number; id: string; action: "pit" | "stay"; reason: string; estimateS: number };
type DriverTiming = { readonly lineTick: number; readonly lastLapTicks: number | null; readonly vscDeltaUs: number };
export interface EventPerformance {
  clock(): number;
  authorityMs: number;
  safetyCarMs: number;
  aiMs: number;
}
export interface DynamicRaceHeat extends PhysicalPitHeat {
  readonly dynamicRace: DynamicVersion;
  readonly eventPolicy: typeof INCIDENT_POLICY | "synthetic-circuit-incidents-1.0.0";
  readonly scRoute: string;
  readonly fixture: EventFixture;
  readonly seed: number;
  readonly schedule: readonly RaceIncident[];
  readonly authority: RaceAuthority;
  readonly safetyCar: SafetyCar;
  readonly condition: readonly Condition[];
  readonly restartLines: readonly (number | null)[];
  readonly driverTiming: readonly DriverTiming[];
  readonly decisions: readonly TeamDecision[];
  readonly overtakeTiming?: OvertakeTiming;
}

function diverseStartingTyres(setup: HeatSetup, team: string, seed: number, tyres?: Partial<TyreConfig>): Partial<TyreConfig> {
  const playerDrivers = new Set<string>(paceTeams(setup).find(entry => entry.teamId === team)?.drivers.map(driver => driver.driverId));
  const starts: Record<string, TyreStart> = {};
  for (const { id } of setup.vehicles) {
    if (playerDrivers.has(id)) continue;
    let key = seed | 0;
    for (const char of id) key = Math.imul(key ^ char.charCodeAt(0), 16777619);
    const choice = (key >>> 0) % 10;
    starts[id] = { compound: choice < 2 ? "soft" : choice < 5 ? "hard" : "medium" };
  }
  return { ...tyres, starts: { ...starts, ...tyres?.starts } };
}

export function createDynamicRaceHeat(track: PhysicalTrack, setup: HeatSetup, team: string, fixture: EventFixture,
  tyres?: Partial<TyreConfig>, seed = setup.seed, version: DynamicVersion = DYNAMIC_HEAT_VERSION): DynamicRaceHeat {
  const rc6a = version === RC6A_VERSION;
  const rc6b = version === RC6B_VERSION;
  const rc6c = version === RC6C_VERSION || version === FINAL_ENGINE_VERSION;
  const rc6bc = rc6b || rc6c;
  const rc6 = rc6a || rc6bc;
  const queueClearance = version === RELEASE_CANDIDATE_VERSION || version === RC5_VERSION || rc6;
  const stalledRejoin = version === THIRD_COMPETITIVE_VERSION || queueClearance;
  const tacticalStint = version === SECOND_COMPETITIVE_VERSION || stalledRejoin;
  const competitive = version === FIRST_COMPETITIVE_VERSION || tacticalStint;
  const considersExit = version === STRATEGY_PASSING_VERSION || version === SUZUKA_PASSING_VERSION || version === PREDICTIVE_VERSION || competitive;
  const overtake = version === SUZUKA_OVERTAKE_VERSION || version === SUZUKA_PASSING_VERSION;
  if (overtake && (track.geometry.id !== "suzuka" || track.sha256 !== SUZUKA_OVERTAKE.geometryHash || fixture !== "green"))
    throw new Error("Overtake prototype supports the pinned Suzuka geometry and green-flag races");
  if (!overtake && !dynamicVersions.some(candidate => candidate === version))
    throw new Error("Unknown dynamic race model");
  const continuousRacecraft = version === STRATEGY_RACING_VERSION || overtake || considersExit;
  const tyreOptions = continuousRacecraft ? diverseStartingTyres(setup, team, seed, tyres) : tyres;
  const base = createPhysicalPitHeat(track, setup, team,
    rc6bc ? { ...tyreOptions, calibration: "rc6b" } : tyreOptions, fixture === "green" && !rc6);
  const route = physicalPitRoute(track), regional = route.anchorMm !== undefined;
  const { vehicles } = base.pace.core.heat.setup;
  const overtakeTiming = overtake ? startOvertakeTiming(vehicles.length) : undefined;
  const energy = version === DYNAMIC_HEAT_VERSION ? base.energy : base.energy.map(car => ({
    ...car, strategyPace: "BALANCED" as const,
    ...(version !== STRATEGY_HEAT_VERSION && { pursuit: true as const }),
    ...((version === STRATEGY_TOW_VERSION || continuousRacecraft) && { slipstream: true as const }),
    ...(continuousRacecraft && { continuousRacecraft: true as const }),
    ...(considersExit && { considersExit: true as const }),
    ...(queueClearance && { queueClearance: true as const }),
    ...((version === RC5_VERSION || rc6) && track.geometry.id === "monza" && { rollingApproach: true as const }),
    ...((version === RC5_VERSION || rc6) && track.geometry.id === "suzuka" && { earlyExitReservation: true as const }),
    ...(stalledRejoin && { stalledRejoin: true as const }),
    ...(rc6 && { deadlockRecovery: true as const }),
    ...(rc6bc && { strategicDepth: true as const }),
    ...(rc6c && { competitiveRacecraft: true as const }),
    ...(tacticalStint && { tacticalStint: true as const }),
    ...(competitive && { strategicEnergy: true as const }),
    ...((version === PREDICTIVE_VERSION || competitive) && { predictiveExit: true as const }),
    ...(overtakeTiming && { overtake: { lapMm: track.geometry.lengthMm, activeUntilMm: 0, rechargeLap: null } }),
  }));
  return { ...base, energy, dynamicRace: version, eventPolicy: regional ? "synthetic-circuit-incidents-1.0.0" : INCIDENT_POLICY,
    scRoute: regional ? `${track.geometry.id}-synthetic-safety-car-spur-1.0.0` : SAFETY_CAR_ROUTE,
    fixture, seed, schedule: incidentManifest({ ...setup, vehicles }, fixture, seed),
    authority: INITIAL_AUTHORITY, safetyCar: safetyCarStart(route), condition: vehicles.map(() => "normal"),
    restartLines: vehicles.map(() => null), driverTiming: vehicles.map(() => ({ lineTick: 0, lastLapTicks: null, vscDeltaUs: 0 })), decisions: [],
    ...(overtakeTiming && { overtakeTiming }) };
}

const relWearRate = { C1: 0.72, C2: 0.85, C3: 1.0, C4: 1.18, C5: 1.40 } as const;
const rc6bRelWear = { C1: 3900, C2: 4850, C3: 5450, C4: 6450, C5: 8200 } as const;
const rc6bRelHeat = { C1: .97, C2: 1.02, C3: 1.06, C4: 1.05, C5: 1.11 } as const;
const rc6bStintCap: Readonly<Record<TyreCompound, number>> = { soft: 22, medium: 31, hard: 43 };
const rc6bWarmupCostS: Readonly<Record<TyreCompound, number>> = { soft: .15, medium: .65, hard: 1.25 };

function estimateNetPitLossS(heat: DynamicRaceHeat["pace"]["core"]["heat"], authority: RaceAuthority, route: ReturnType<typeof physicalPitRoute>) {
  const anchor = route.anchorMm ?? 0;
  const steps = 10;
  const spanMm = route.exitMm - route.entryStartMm;
  const stepM = spanMm / steps / 1000;
  const phaseCap = authority.phase.startsWith("SC") ? 32 : authority.phase.startsWith("VSC") ? 37 : Infinity;
  let trackTimeS = 0;
  for (let i = 0; i < steps; i++) {
    const sM = (anchor + route.entryStartMm + spanMm * (i + 0.5) / steps) / 1000;
    const vMps = Math.max(12, Math.min(phaseCap, 0.90 * reachableSpeedAt(heat.road.solver, sM)));
    trackTimeS += stepM / vMps;
  }
  return Math.max(16, Math.round(48 - trackTimeS));
}

function adaptiveStrategy(run: DynamicRaceHeat, authority: RaceAuthority, condition: readonly Condition[]) {
  const { heat } = run.pace.core;
  const { drivers, setup, tick, road } = heat;
  const route = physicalPitRoute(road.track);
  const pit = [...run.pit], energy = [...run.energy], decisions: TeamDecision[] = [];
  const controlled = new Set(run.pace.controlledIds);
  const neutral = authority.phase !== "GREEN" && authority.phase !== "RESTART";
  const checkered = Number.isFinite(checkeredTime(heat));
  const rc6a = run.dynamicRace === RC6A_VERSION;
  const rc6c = run.dynamicRace === RC6C_VERSION || run.dynamicRace === FINAL_ENGINE_VERSION;
  const rc6b = run.dynamicRace === RC6B_VERSION || rc6c;
  const rc6 = rc6a || rc6b;
  const entryOpen = pitAccess(authority.phase).entryOpen;
  const basePitLossS = rc6 ? estimateNetPitLossS(heat, authority, route)
    : authority.phase.startsWith("SC") ? 22 : authority.phase.startsWith("VSC") ? 27 : 36;
  const estimateS = rc6b ? basePitLossS + (neutral ? 2 : 4) : basePitLossS;
  const log = (id: string, action: TeamDecision["action"], reason: string) => decisions.push({ tick: tick + 1, id, action, reason, estimateS });
  const nomination = rc6 ? tyreNomination(road.track.geometry.id) : undefined;
  for (let slot = 0; slot < drivers.length; slot++) {
    const driver = drivers[slot], id = setup.vehicles[slot].id, car = pit[slot], status = condition[slot];
    if (driver.finishUs !== null) continue;
    const origin = pitRouteOpportunity(driver.pose.sMm, road.lapMm, route);
    if (status === "retiring") {
      if (!car.active && canFinishPitVisit(origin, setup.laps * road.lapMm, route)) pit[slot] = { ...car, request: { compound: car.compound, origin } };
      continue;
    }
    if ((!rc6 && run.fixture === "green") || controlled.has(id) || (tick + slot * 11) % 64 !== 0) continue;
    if (rc6b) {
      const state = energy[slot];
      if (neutral) {
        energy[slot] = { ...state, mode: state.balance.storedJ < 3_650_000 ? "RECHARGE" : "SAVE", boostUntilTick: 0 };
      } else if (!(state.mode === "BOOST" && tick < state.boostUntilTick)) {
        let nearestAhead = Infinity, nearestBehind = Infinity, aheadCount32m = 0;
        for (let other = 0; other < drivers.length; other++) {
          if (other === slot || pit[other].active || drivers[other].finishUs !== null) continue;
          const g = signedTrackGap(road.track, driver.pose.sMm, drivers[other].pose.sMm);
          if (g > 0) {
            if (g < 32_000) aheadCount32m++;
            if (g < nearestAhead) nearestAhead = g;
          } else if (-g < nearestBehind) {
            nearestBehind = -g;
          }
        }
        const straight = Math.abs(samplePhysicalTrack(road.track, driver.pose.sMm).curvatureE8) < 220_000;
        const attackSoc = rc6c ? 1_650_000 : 2_750_000;
        const defendSoc = rc6c ? 1_950_000 : 2_750_000;
        const attackOpportunity = (rc6c && driver.target !== null && nearestAhead <= 30_000) ||
          (nearestAhead >= (rc6c ? 5_500 : 6_500) && nearestAhead <= (rc6c ? 28_000 : 26_000) && aheadCount32m <= 1);
        const defendOpportunity = nearestBehind <= 15_000 && nearestAhead > (rc6c ? 24_000 : 28_000);
        const canSurge = authority.phase === "GREEN" && driver.crossedLaps > 0 && straight &&
          driver.pose.speedMmps > (rc6c ? 50_000 : 52_000) &&
          ((attackOpportunity && state.balance.storedJ > attackSoc) ||
            (defendOpportunity && state.balance.storedJ > defendSoc));
        if (canSurge) {
          energy[slot] = { ...state, mode: "BOOST", boostUntilTick: tick + HYBRID_PROFILE.boostTicks };
        } else if (state.balance.storedJ < 800_000 ||
          (nearestAhead < 17_000 && aheadCount32m >= 2 && nearestBehind > 22_000 && state.balance.storedJ < 2_600_000)) {
          energy[slot] = { ...state, mode: "SAVE", boostUntilTick: 0 };
        } else {
          energy[slot] = { ...state, mode: "AUTO", boostUntilTick: 0 };
        }
      }
    } else if (!rc6a || run.fixture !== "green") {
      const state = energy[slot];
      energy[slot] = { ...state, mode: neutral && state.balance.storedJ < 3_550_000 ? "RECHARGE"
        : neutral || state.balance.storedJ < 850_000 ? "SAVE" : "AUTO" };
    }
    if (checkered || car.active || (!rc6 && car.history.length) || origin >= (setup.laps - 1) * road.lapMm) continue;
    const remaining = setup.laps - origin / road.lapMm;
    const tyre = run.tyres[slot];
    const wear = tyre.wearPpb / 1e9;
    const age = tyre.distanceMm / road.lapMm;
    const traffic = drivers.some((peer, other) => {
      if (other === slot || pit[other].active || peer.finishUs !== null) return false;
      const gap = signedTrackGap(road.track, driver.pose.sMm, peer.pose.sMm);
      return gap > 0 && gap < 25_000;
    });
    const teammateBusy = pit.some((peer, index) => index !== slot && peer.team === car.team &&
      (peer.active || peer.request?.origin === origin));
    if (rc6b && nomination) {
      if (!entryOpen || !canFinishPitVisit(origin, setup.laps * road.lapMm, route) || car.history.length >= 3) continue;
      if (remaining < (wear > .85 ? 1.5 : 2.5)) continue;
      const estLapS = (run.driverTiming[slot].lastLapTicks ?? Math.round(road.lapMm / 3500)) / 10;
      const straightMinS = road.lapMm / 1000 / 84.15;
      const gripSensitivity = Math.max(.38, Math.min(.66, (1 - straightMinS / Math.max(90, estLapS)) * .92));
      const wearPerLap = Math.max(.008, wear / Math.max(.75, age));
      const candidates: readonly TyreCompound[] = remaining <= 16 ? ["soft", "medium", "hard"]
        : remaining <= 28 ? ["medium", "hard", "soft"] : ["hard", "medium", "soft"];
      let bestCompound: TyreCompound = candidates[0];
      let bestNetGain = -Infinity;
      let bestFreshGrip = tyre.gripPpm;
      const sampleFracs = [.2, .5, .85] as const;
      for (const cand of candidates) {
        const candCode = nomination[cand];
        const candCap = rc6bStintCap[cand];
        const horizon = Math.min(remaining, candCap);
        const candWearPerLap = wearPerLap * (rc6bRelWear[candCode] / rc6bRelWear[tyre.code]);
        const estTemp = Math.max(88_000, Math.min(104_000,
          Math.round(tyre.temperatureMilliC + (rc6bRelHeat[candCode] - rc6bRelHeat[tyre.code]) * 48_000)));
        let sumDeltaGrip = 0;
        for (const frac of sampleFracs) {
          const oldW = Math.min(1, wear + frac * horizon * wearPerLap);
          const newW = Math.min(1, frac * horizon * candWearPerLap);
          const oldG = tyreEquilibriumGripPpm({ code: tyre.code, temperatureMilliC: tyre.temperatureMilliC, wearPpb: Math.round(oldW * 1e9) }, "rc6b");
          const newG = tyreEquilibriumGripPpm({ code: candCode, temperatureMilliC: estTemp, wearPpb: Math.round(newW * 1e9) }, "rc6b");
          sumDeltaGrip += (newG - oldG) / 1e6;
        }
        const meanDeltaGrip = sumDeltaGrip / sampleFracs.length;
        const futureStopObligation = remaining > candCap + 2
          ? Math.min(estimateS * .88, ((remaining - candCap) / candCap) * estimateS * .78) : 0;
        const rulePenalty = setup.laps >= 20 && car.history.length === 0 && cand === car.compound ? -20 : 0;
        const netGain = horizon * meanDeltaGrip * estLapS * gripSensitivity - rc6bWarmupCostS[cand] - futureStopObligation + rulePenalty;
        if (netGain > bestNetGain) {
          bestNetGain = netGain;
          bestCompound = cand;
          bestFreshGrip = tyreEquilibriumGripPpm({ code: candCode, temperatureMilliC: estTemp, wearPpb: 40_000_000 }, "rc6b");
        }
      }
      const trafficExitRisk = drivers.some((peer, other) => {
        if (other === slot || pit[other].active || peer.finishUs !== null) return false;
        const gapBehind = signedTrackGap(road.track, peer.pose.sMm, driver.pose.sMm);
        const speedMps = Math.max(25, peer.pose.speedMmps / 1000);
        const timeBehindS = gapBehind / 1000 / speedMps;
        return gapBehind > 0 && Math.abs(timeBehindS - estimateS) < 4;
      });
      const instantLossS = Math.max(0, (bestFreshGrip - tyre.gripPpm) / 1e6) * estLapS * gripSensitivity;
      const amortizedRate = estimateS / Math.max(9, Math.min(remaining, 25));
      const windowReady = instantLossS >= amortizedRate * (neutral ? .52 : .88) ||
        (neutral && wear >= .24 && remaining >= 9) ||
        (traffic && wear >= .36 && remaining >= 11) ||
        wear >= .54;
      const benefit = bestNetGain + (traffic ? 2.8 : 0);
      const threshold = estimateS + (teammateBusy ? 6.5 : 0) + (trafficExitRisk ? 2.5 : 0) + car.history.length * 3.5 + (slot % 3) * .8;
      const minWear = neutral ? .20 : .28;
      const minAge = 2.5;
      if (!car.request && age >= minAge && wear >= minWear && windowReady && benefit > threshold) {
        pit[slot] = { ...car, request: { origin, compound: bestCompound } };
        log(id, "pit", teammateBusy ? "Estimated gain exceeds shared-box delay" : `${authority.phase} · wear and remaining distance`);
      } else if (car.request && teammateBusy && benefit < threshold - 5 && driver.pose.sMm < origin - 420_000) {
        pit[slot] = { ...car, request: { ...car.request, origin: origin + road.lapMm } };
        log(id, "stay", "Staggering the stop around teammate occupancy");
      } else if (neutral && tick - authority.since < 64) {
        log(id, "stay", teammateBusy ? "Teammate committed" : "Stint still viable");
      }
      continue;
    }
    if (rc6a && nomination) {
      if (!entryOpen || !canFinishPitVisit(origin, setup.laps * road.lapMm, route) || car.history.length >= 3) continue;
      if (remaining < (wear > 0.85 ? 1.5 : 2.5)) continue;
      const estLapS = (run.driverTiming[slot].lastLapTicks ?? Math.round(road.lapMm / 38)) / 10;
      const wearPerLap = Math.max(0.004, wear / Math.max(0.75, age));
      const oldMidWear = Math.min(1, wear + 0.5 * remaining * wearPerLap);
      const oldMidGrip = tyreEquilibriumGripPpm({ code: tyre.code, temperatureMilliC: tyre.temperatureMilliC, wearPpb: Math.round(oldMidWear * 1e9) });
      const candidates: readonly TyreCompound[] = remaining <= 12 ? ["soft", "medium", "hard"] : remaining <= 24 ? ["medium", "hard", "soft"] : ["hard", "medium", "soft"];
      let bestCompound: TyreCompound = candidates[0];
      let bestNetGain = -Infinity;
      for (const cand of candidates) {
        const candCode = nomination[cand];
        const candWearPerLap = wearPerLap * (relWearRate[candCode] / relWearRate[tyre.code]);
        const newMidWear = Math.min(1, 0.5 * remaining * candWearPerLap);
        const estTemp = Math.max(85_000, Math.min(125_000, Math.round(tyre.temperatureMilliC - (relWearRate[tyre.code] - relWearRate[candCode]) * 8000)));
        const newMidGrip = tyreEquilibriumGripPpm({ code: candCode, temperatureMilliC: estTemp, wearPpb: Math.round(newMidWear * 1e9) });
        const dGrip = (newMidGrip - oldMidGrip) / 1e6;
        const rulePenalty = setup.laps >= 20 && car.history.length === 0 && cand === car.compound ? -18 : 0;
        const netGain = remaining * dGrip * estLapS * 0.85 + rulePenalty;
        if (netGain > bestNetGain) {
          bestNetGain = netGain;
          bestCompound = cand;
        }
      }
      const trafficExitRisk = drivers.some((peer, other) => {
        if (other === slot || pit[other].active || peer.finishUs !== null) return false;
        const gapBehind = signedTrackGap(road.track, peer.pose.sMm, driver.pose.sMm);
        const speedMps = Math.max(25, peer.pose.speedMmps / 1000);
        const timeBehindS = gapBehind / 1000 / speedMps;
        return gapBehind > 0 && Math.abs(timeBehindS - estimateS) < 4;
      });
      const benefit = bestNetGain + (traffic ? 2.5 : 0);
      const threshold = estimateS + (teammateBusy ? 6 : 0) + (trafficExitRisk ? 2.5 : 0) + car.history.length * 4 + (slot % 3);
      const minWear = neutral ? 0.08 : 0.14;
      const minAge = 2.0;
      if (!car.request && age >= minAge && wear >= minWear && benefit > threshold) {
        pit[slot] = { ...car, request: { origin, compound: bestCompound } };
        log(id, "pit", teammateBusy ? "Estimated gain exceeds shared-box delay" : `${authority.phase} · wear and remaining distance`);
      } else if (car.request && teammateBusy && benefit < threshold - 5 && driver.pose.sMm < origin - 420_000) {
        pit[slot] = { ...car, request: { ...car.request, origin: origin + road.lapMm } };
        log(id, "stay", "Staggering the stop around teammate occupancy");
      } else if (neutral && tick - authority.since < 64) {
        log(id, "stay", teammateBusy ? "Teammate committed" : "Stint still viable");
      }
      continue;
    }
    const pacePenalty = Math.max(0, ((run.driverTiming[slot].lastLapTicks ?? 1500) - 1500) / 10);
    const benefit = remaining * (wear * 49 + Math.max(0, 1_025_000 - tyre.gripPpm) / 3400)
      + Math.min(3, pacePenalty) + (traffic ? 1.7 : 0);
    const threshold = estimateS + (teammateBusy ? 8 : 0) + (slot % 4);
    const compound: TyreCompound = remaining <= 3 ? "soft" : car.compound === "hard" ? "medium" : "hard";
    const baseWear = neutral ? .035 : .064;
    if (!car.request && age >= 1.7 && wear >= baseWear && benefit > threshold &&
      (neutral || driver.crossedLaps >= Math.floor(setup.laps / 2) - 1)) {
      pit[slot] = { ...car, request: { origin, compound } };
      log(id, "pit", teammateBusy ? "Estimated gain exceeds shared-box delay" : `${authority.phase} · wear and remaining distance`);
    } else if (car.request && teammateBusy && benefit < threshold - 7 && driver.pose.sMm < origin - 420_000) {
      pit[slot] = { ...car, request: { ...car.request, origin: origin + road.lapMm } };
      log(id, "stay", "Staggering the stop around teammate occupancy");
    } else if (neutral && tick - authority.since < 64) log(id, "stay", teammateBusy ? "Teammate committed" : "Stint still viable");
  }
  return { pit, energy, decisions };
}

export function advanceDynamicRaceHeat(run: DynamicRaceHeat, timing?: TyrePerformance, perf?: PitPerformance,
  eventPerf?: EventPerformance, observe?: HeatAudit): DynamicRaceHeat {
  const { heat } = run.pace.core;
  const { tick, road, drivers, setup } = heat;
  if (drivers.every(driver => driver.finishUs !== null)) return run;
  const route = physicalPitRoute(road.track);
  const start = eventPerf?.clock() ?? 0;
  const now = tick + 1, lap = road.lapMm, condition = [...run.condition], restartLines = [...run.restartLines];
  let authority = run.authority;
  const message = (text: string) => { authority = { ...authority, history: [...authority.history, { tick: now, text }] }; };
  const flags = authority.flags.filter(flag => now < flag.tick + flag.duration);
  if (flags.length !== authority.flags.length) message("Local restrictions cleared where safe");
  let global: RaceIncident | undefined;
  for (const incident of run.schedule) {
    if (incident.tick !== now) continue;
    const slot = setup.vehicles.findIndex(car => car.id === incident.driverId);
    if (slot >= 0 && drivers[slot].finishUs === null && incident.severity) {
      condition[slot] = incident.severity === "withdraw" ? "retiring" : "derated";
      message(incident.driverId + (incident.severity === "withdraw" ? " · withdrawing to pit box" : " · reduced propulsion"));
    }
    if (incident.response === "YELLOW" || incident.response === "DOUBLE_YELLOW") {
      const s = slot >= 0 ? drivers[slot].pose.sMm : 0;
      const region = incident.region ?? { fromMm: wrap(s - 180_000, lap), toMm: wrap(s + 145_000, lap) };
      flags.push({ ...incident, region });
      message(incident.response === "DOUBLE_YELLOW" ? "Double yellow · local incident" : "Yellow flag · local restriction");
    } else if (!global || incident.response === "SC") global = incident;
  }
  if (flags.length !== authority.flags.length || flags.some((flag, index) => flag !== authority.flags[index])) authority = { ...authority, flags };
  if (global && !authority.phase.startsWith("SC") && authority.phase !== "RESTART") {
    authority = transition(authority, global.response === "SC" ? "SC_DEPLOYED" : "VSC_DEPLOYED", now,
      { eventId: global.id, clearAt: now + global.duration, restartAt: null, pickupId: null });
  } else if (authority.phase === "VSC_DEPLOYED" && now - authority.since >= 30) {
    authority = transition(authority, "VSC_ACTIVE", now);
  } else if (authority.phase === "VSC_ACTIVE" && now >= authority.clearAt) {
    authority = transition(authority, "VSC_ENDING", now, { clearAt: now + vscEndingTicks });
  } else if (authority.phase === "VSC_ENDING" && now >= authority.clearAt) {
    authority = transition(authority, "GREEN", now, { eventId: null });
  }
  const leader = drivers.map((driver, slot) => ({ driver, slot })).filter(({ driver, slot }) =>
    driver.finishUs === null && !run.pit[slot].active && condition[slot] !== "retiring")
    .sort((a, b) => b.driver.pose.sMm - a.driver.pose.sMm)[0];
  let sc = run.safetyCar;
  if (authority.phase === "SC_FORMING" && leader && wrap(sc.pose.sMm - leader.driver.pose.sMm, lap) <= 68_000) {
    authority = transition(authority, "SC_ACTIVE", now, { pickupId: setup.vehicles[leader.slot].id });
  } else if (authority.phase === "SC_ACTIVE" && now >= authority.clearAt && now - authority.since >= minActiveScTicks) {
    authority = transition(authority, "SC_ENDING", now);
  } else if (authority.phase === "RESTART" && (!leader || leader.driver.pose.sMm >= authority.restartAt!)) {
    authority = transition(authority, "GREEN", now, { eventId: null, pickupId: null, restartAt: null });
  }
  let scMs = 0;
  if (authority.phase.startsWith("SC") || sc.phase !== "parked") {
    const planning = eventPerf?.clock() ?? 0;
    sc = safetyCarPlan(sc, heat, authority.phase === "SC_DEPLOYED", authority.phase === "SC_ENDING", leader?.driver.pose);
    if (eventPerf) scMs = eventPerf.clock() - planning;
    if (authority.phase === "SC_DEPLOYED" && sc.phase === "track") authority = transition(authority, "SC_FORMING", now);
    if (authority.phase === "SC_ENDING" && sc.phase === "returning" && leader) {
      for (const [slot, driver] of drivers.entries()) restartLines[slot] = (Math.floor(driver.pose.sMm / lap) + 1) * lap;
      authority = transition(authority, "RESTART", now, { restartAt: restartLines[leader.slot] });
    }
  }
  for (const [i, line] of restartLines.entries()) if (line !== null && drivers[i].pose.sMm >= line) restartLines[i] = null;
  const restricted = (s: number, preview = 0, slot?: number) => authority.phase !== "GREEN" ||
    (slot !== undefined && restartLines[slot] !== null && s < restartLines[slot]!) ||
    authority.flags.some(flag => contains(flag.region!, s, lap, preview));
  const controls: HeatControl | undefined = authority.phase === "GREEN" && !authority.flags.length && !sc.plan &&
    condition.every(value => value === "normal" || value === "retired") && restartLines.every(line => line === null) ? undefined : {
      restricted, external: sc.plan ?? undefined,
      vehicle: slot => ({
        cap: pose => raceCap(authority, pose, lap),
        nominalPower: condition[slot] === "derated" || condition[slot] === "retiring" ? .62 : 1,
        inhibitsDeployment: pose => restricted(pose.sMm, 0, slot) || condition[slot] === "retiring" || condition[slot] === "derated",
        followsAcrossLanes: pose => restricted(pose.sMm, 20_000, slot),
      }),
    };
  const aiStart = eventPerf?.clock() ?? 0;
  const ai = adaptiveStrategy(run, authority, condition);
  if (eventPerf) {
    eventPerf.aiMs += eventPerf.clock() - aiStart;
    eventPerf.safetyCarMs += scMs;
    eventPerf.authorityMs += aiStart - start - scMs;
  }
  const access = pitAccess(authority.phase);
  const base = advancePhysicalPitHeat({ ...run, energy: ai.energy, pit: ai.pit,
    pace: { ...run.pace, core: { ...run.pace.core, heat: { ...heat, control: controls } } } }, timing, perf,
    { ...access, retiring: new Set(condition.flatMap((status, slot) => status === "retiring" ? [slot] : [])) }, observe);
  sc = advanceSafetyCar(sc, tick, route);
  const moved = base.pace.core.heat;
  const advanced = setup.endurance ? finishLappedCars(heat, moved, slot => !!base.pit[slot].active) : moved;
  const finishedPits = Number.isFinite(checkeredTime(advanced)) ? base.pit.map(car => car.request
    ? { ...car, request: undefined, feedback: "entry-missed" as const } : car) : base.pit;
  const vsc = authority.phase.startsWith("VSC");
  const newVsc = vsc && (!run.authority.phase.startsWith("VSC") || run.authority.eventId !== authority.eventId);
  const driverTiming = run.driverTiming.map((prior, i): DriverTiming => {
    const before = drivers[i], after = advanced.drivers[i];
    if (condition[i] === "retiring" && after.finishUs !== null) {
      condition[i] = "retired";
      message(setup.vehicles[i].id + (after.plan.withdrawn ? " · retired in team bay" : " · retired at race distance"));
    }
    const crossed = after.crossedLaps > before.crossedLaps;
    const margin = newVsc ? 0 : prior.vscDeltaUs;
    const delta = vsc && !base.pit[i].active && before.finishUs === null
      ? margin + 100_000 - Math.round((after.pose.sMm - before.pose.sMm) * 1000 / 37) : margin;
    return { lineTick: crossed ? now : prior.lineTick, lastLapTicks: crossed ? now - prior.lineTick : prior.lastLapTicks, vscDeltaUs: delta };
  });
  const overtakeTiming = run.overtakeTiming && advanceOvertakeTiming(run.overtakeTiming, heat, advanced, new Set(
    base.pit.flatMap((pit, slot) => pit.active || run.pit[slot].active ? [slot] : [])));
  const overtakeState = overtakeTiming && { overtakeTiming, energy: base.energy.map((car, slot) => ({
    ...car, overtake: overtakeEnergy(overtakeTiming.drivers[slot], road.lapMm, car.overtake),
  })) };
  return { ...run, ...base, ...overtakeState, pit: finishedPits, pace: advanced === moved ? base.pace
    : { ...base.pace, core: { ...base.pace.core, heat: advanced } }, authority, safetyCar: sc, condition, restartLines, driverTiming,
    decisions: ai.decisions.length ? [...run.decisions, ...ai.decisions] : run.decisions };
}

export function dynamicClassification(run: DynamicRaceHeat) {
  const { heat } = run.pace.core;
  return heatClassification(heat).map(row => {
    const slot = heat.setup.vehicles.findIndex(driver => driver.id === row.id);
    const retired = run.condition[slot] === "retired";
    return { ...row, retired, finishUs: retired ? null : row.finishUs };
  }).sort((a, b) => Number(a.retired) - Number(b.retired) ||
    (heat.setup.endurance && ((a.finishUs !== null && b.finishUs !== null) || (a.retired && b.retired)) ? b.laps - a.laps : 0) ||
    (a.finishUs ?? Infinity) - (b.finishUs ?? Infinity) || b.sMm - a.sMm);
}

function onTrackBattles(run: DynamicRaceHeat) {
  const { heat } = run.pace.core;
  if (run.authority.phase !== "GREEN") return [];
  const live = heat.drivers.flatMap((driver, slot) => driver.finishUs === null && !driver.plan.withdrawn &&
    !run.pit[slot].active && driver.pose.speedMmps >= 15_000 ? [{ driver, slot, id: heat.setup.vehicles[slot].id }] : []);
  return live.flatMap(({ driver, slot, id }, index) => live.slice(index + 1).flatMap(peer => {
    const longitudinalMm = Math.abs(driver.pose.sMm - peer.driver.pose.sMm);
    const lateralMm = Math.abs(driver.pose.dMm - peer.driver.pose.dMm);
    const alongside = longitudinalMm <= HEAT_LENGTH_M * 1000 && lateralMm >= 1900;
    const attacking = driver.target === peer.slot || peer.driver.target === slot;
    if (!alongside && (!attacking || longitudinalMm > 24_000 || lateralMm < 900)) return [];
    const a = peer.driver.target === slot ? peer.driver : driver;
    const b = a === driver ? peer.driver : driver;
    const direction = Math.sign(a.pose.dMm - b.pose.dMm);
    const curvature = samplePhysicalTrack(heat.road.track, Math.round((a.pose.sMm + b.pose.sMm) / 2)).curvatureE8;
    const side = Math.abs(curvature) < 500_000 ? direction > 0 ? "left" : "right"
      : Math.sign(curvature) === direction ? "inside" : "outside";
    return [{ driver: a === driver ? id : peer.id, rival: a === driver ? peer.id : id,
      alongside, lateralMm, longitudinalMm, side }];
  })).sort((a, b) => Number(b.alongside) - Number(a.alongside) || a.longitudinalMm - b.longitudinalMm).slice(0, 8);
}

export function dynamicTelemetry(run: DynamicRaceHeat) {
  const { heat } = run.pace.core;
  const { authority, safetyCar } = run;
  const point = safetyCar.phase === "parked" && authority.phase !== "SC_DEPLOYED" ? undefined : heatGeometryAt(heat.road, safetyCar.pose);
  return { phase: authority.phase, label: phaseLabel[authority.phase], flags: authority.flags.map(flag => ({
    id: flag.id, ...flag.region!, double: flag.response === "DOUBLE_YELLOW",
  })), lapMm: heat.road.lapMm, messages: authority.history.slice(-12), ...pitAccess(authority.phase),
    ...((run.dynamicRace === STRATEGY_TOW_VERSION || run.dynamicRace === STRATEGY_RACING_VERSION ||
      run.dynamicRace === STRATEGY_PASSING_VERSION || run.dynamicRace === PREDICTIVE_VERSION || run.dynamicRace === FIRST_COMPETITIVE_VERSION || run.dynamicRace === SECOND_COMPETITIVE_VERSION || run.dynamicRace === THIRD_COMPETITIVE_VERSION || run.dynamicRace === RELEASE_CANDIDATE_VERSION || run.dynamicRace === RC5_VERSION || run.dynamicRace === RC6A_VERSION || run.dynamicRace === RC6B_VERSION || run.dynamicRace === RC6C_VERSION || run.dynamicRace === FINAL_ENGINE_VERSION || run.overtakeTiming) && {
      trackPasses: heat.events.filter(event => event.action === "pass").slice(-8),
    }),
    battles: onTrackBattles(run),
    sc: point && { x: point.xMm, y: point.yMm, speed: safetyCar.pose.speedMmps, phase: safetyCar.phase },
    deltas: heat.setup.vehicles.flatMap((vehicle, slot) => run.pace.controlledIds.includes(vehicle.id)
      ? [{ id: vehicle.id, delta: run.driverTiming[slot].vscDeltaUs / 1e6, condition: run.condition[slot] }] : []),
    latestDecision: run.decisions.at(-1),
    ...(run.overtakeTiming && { overtake: run.pace.controlledIds.map(id => {
      const slot = heat.setup.vehicles.findIndex(car => car.id === id);
      const timing = run.overtakeTiming!.drivers[slot];
      return { id, ...timing, active: timing.activeUntilMm > 0 && timing.activeUntilMm > heat.drivers[slot].pose.sMm &&
        heat.drivers[slot].finishUs === null };
    }) }),
  };
}
