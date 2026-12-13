import { tyreThermalBounds, tyreThermalStatus } from "./tyre-model.ts";
import { ENERGY_MODES, HYBRID_PROFILE, initialEnergy, rechargeLimit, settleForecast, type EnergyFlow, type EnergyForecast, type EnergyMode } from "./hybrid-energy.ts";
import { edgeAt, type HeatAudit, type HeatMetrics, type HeatSetup } from "./physical-heat.ts";
import { signedTrackGap, type PhysicalTrack } from "./physical-track.ts";
import type { PaceReplay, PaceReceipt } from "./pace-heat.ts";
import { hydrateVerifiedPaceRecord } from "./pace-snapshot.ts";
import { advanceTyreHeat, createTyreHeat, replayTyreInputs, saveTyreHeat, tyreTelemetry,
  type TyreConfig, type TyreHeat, type TyrePerformance } from "./tyre-heat.ts";

export const HYBRID_HEAT_VERSION = "frenet-physical-heat-hybrid-1.0.0";
export const HYBRID_SNAPSHOT_FORMAT = "pitwall-experimental-hybrid-snapshot-1";
const LIMIT = 8_000_000;
type EnergyCommand = {
  id: string; driverId: string; mode: EnergyMode; issuedTick: number; effectiveTick: number;
};
type EnergyEntry = { command: EnergyCommand; result: PaceReceipt };
type EnergyCar = EnergyForecast & { readonly lastFlow?: EnergyFlow };
export interface HybridHeat extends TyreHeat {
  readonly hybrid: typeof HYBRID_HEAT_VERSION;
  readonly energy: readonly EnergyCar[];
  readonly energyJournal: readonly EnergyEntry[];
  readonly pendingEnergy: readonly number[];
}
export type HybridReplay = PaceReplay & { readonly energyJournal?: readonly EnergyEntry[] };
export type SignedHybridSnapshot = {
  format: typeof HYBRID_SNAPSHOT_FORMAT; raw: string; signature: Uint8Array<ArrayBuffer>;
};

export function createHybridHeat(track: PhysicalTrack, setup: HeatSetup, team: string, config?: Partial<TyreConfig>): HybridHeat {
  const tyres = createTyreHeat(track, setup, team, config);
  return { ...tyres, hybrid: HYBRID_HEAT_VERSION, energy: tyres.tyres.map(() => ({
    balance: initialEnergy(), mode: "AUTO", boostUntilTick: 0, reserveJ: 650_000,
  })), energyJournal: [], pendingEnergy: [] };
}

export function submitEnergy<T extends HybridHeat>(run: T, driverId: string, mode: EnergyMode): T {
  const { tick, setup, drivers } = run.pace.core.heat;
  if (!ENERGY_MODES.includes(mode) || typeof driverId !== "string" || driverId.length > 80)
    throw new Error("Invalid energy command");
  const index = run.energyJournal.length;
  if (index >= 4096) throw new Error("Energy command journal limit reached");
  const slot = setup.vehicles.findIndex(car => car.id === driverId);
  const reason = slot < 0 ? "unknown-driver" : !run.pace.controlledIds.includes(driverId) ? "source-not-authorized"
    : drivers[slot].finishUs !== null ? "driver-not-running" : null;
  const id = `energy-${index + 1}`;
  const entry: EnergyEntry = { command: { id, driverId, mode, issuedTick: tick, effectiveTick: tick + 1 },
    result: { commandId: id, status: reason ? "rejected" : "accepted", reason, atTick: tick } };
  return { ...run, energyJournal: [...run.energyJournal, entry],
    pendingEnergy: reason ? run.pendingEnergy : [...run.pendingEnergy, index] };
}

export function advanceHybridHeat(run: HybridHeat, metrics?: HeatMetrics, audit?: HeatAudit, timing?: TyrePerformance): HybridHeat {
  const { tick, setup, drivers, road } = run.pace.core.heat;
  if (drivers.every(car => car.finishUs !== null)) return run;
  const energy = run.energy.map(car => car.mode === "BOOST" && tick >= car.boostUntilTick
    ? { ...car, mode: "AUTO" as const } : car);
  const updatedJournal = run.pendingEnergy.length ? [...run.energyJournal] : undefined;
  const journal = updatedJournal ?? run.energyJournal;
  const latest = new Map(run.pendingEnergy.map(i => [journal[i].command.driverId, i]));
  if (updatedJournal) {
    for (const i of run.pendingEnergy) {
      const { command } = updatedJournal[i];
      const applied = latest.get(command.driverId) === i;
      if (applied) {
        const slot = setup.vehicles.findIndex(car => car.id === command.driverId);
        energy[slot] = { ...energy[slot], mode: command.mode,
          boostUntilTick: command.mode === "BOOST" ? tick + HYBRID_PROFILE.boostTicks : 0 };
      }
      updatedJournal[i] = { command, result: { commandId: command.id, status: applied ? "executed" : "superseded",
        reason: applied ? null : "later-command-at-same-tick", atTick: tick + 1 } };
    }
  }
  // Each competitor uses the same controller. A nearby car gives a reason
  // to spend more of the reserve; the leader otherwise saves more energy.
  const forecasts = energy.map((car, slot) => {
    const pose = drivers[slot].pose;
    const challenged = drivers.some((peer, index) => index !== slot && peer.finishUs === null &&
      Math.abs(signedTrackGap(road.track, pose.sMm, peer.pose.sMm)) < 25_000);
    const reserveJ = challenged ? 450_000 : 850_000;
    if (!car.strategyPace) return { ...car, reserveJ };
    const id = setup.vehicles[slot].id;
    const pending = run.pace.pending.findLast(index => run.pace.journal[index].command.targetDriverId === id);
    let strategyPace = pending === undefined ? run.pace.controls[id]?.mode ?? "BALANCED" : run.pace.journal[pending].command.pace;
    if (car.slipstream && !run.pace.controls[id]) {
      // Review the AI's stint in intervals so catching and lifting are sustained
      // decisions. Player cars keep their own effective pace order.
      strategyPace = car.strategyPace;
      const interval = car.strategicDepth ? 64 : 96;
      if (drivers[slot].crossedLaps > 0 && (tick + slot * 11) % interval === 0) {
        const tyre = run.tyres[slot];
        if (car.strategicDepth) {
          const calibration = run.config.calibration;
          const vehicleControl = run.pace.core.heat.control?.vehicle(slot);
          const neutralized = Boolean(vehicleControl?.followsAcrossLanes(pose) || vehicleControl?.inhibitsDeployment(pose));
          const { low, high } = tyreThermalBounds(tyre.code, calibration);
          const degrees = tyre.temperatureMilliC / 1000;
          const recovering = strategyPace === "MANAGE";
          const overheated = degrees > high + (recovering ? .4 : 2.0);
          const warm = degrees > high - 1.5;
          const cold = degrees < low - 1.5;
          const lowCharge = car.balance.storedJ < (recovering ? 1_650_000 : 900_000);
          const completedLaps = Math.max(0, pose.sMm / road.lapMm);
          const remainingLaps = Math.max(0, setup.laps - completedLaps);
          const ageLaps = tyre.distanceMm / road.lapMm;
          const wear = tyre.wearPpb / 1e9;
          const wearRate = ageLaps > .6 ? wear / ageLaps : .018;
          const projectedEndWear = wear + remainingLaps * wearRate;
          let aheadGap = Infinity, aheadSlot = -1, behindGap = Infinity, carsAhead52m = 0;
          for (let i = 0; i < drivers.length; i++) {
            if (i === slot || drivers[i].plan.withdrawn || drivers[i].finishUs !== null) continue;
            const gap = signedTrackGap(road.track, pose.sMm, drivers[i].pose.sMm);
            if (gap > 0) {
              if (gap < 52_000) carsAhead52m++;
              if (gap < aheadGap) { aheadGap = gap; aheadSlot = i; }
            } else if (-gap < behindGap) {
              behindGap = -gap;
            }
          }
          const myBase = (setup.vehicles[slot].powerPpm / 1e6) * (setup.vehicles[slot].throttlePpm / 1e6);
          const aheadBase = aheadSlot >= 0
            ? (setup.vehicles[aheadSlot].powerPpm / 1e6) * (setup.vehicles[aheadSlot].throttlePpm / 1e6) : myBase;
          const gripDelta = aheadSlot >= 0 ? (tyre.gripPpm - run.tyres[aheadSlot].gripPpm) / 1e6 : 0;
          const closingMps = aheadSlot >= 0 ? (pose.speedMmps - drivers[aheadSlot].pose.speedMmps) / 1000 : 0;
          const relPaceAdv = (myBase - aheadBase) + gripDelta * 1.2;
          const attackingNow = drivers[slot].plan.intent.startsWith("attack");
          const trafficLimited = tick > 0 && Boolean(edgeAt(drivers[slot].plan, tick - 1).trafficLimited);
          const boxedInTrain = !attackingNow && behindGap > 18_000 &&
            ((aheadGap < 20_000 && carsAhead52m >= 2) || (trafficLimited && aheadGap < 15_000 && relPaceAdv < .008));
          const attackWindow = aheadGap <= 26_000 && !boxedInTrain && (attackingNow || closingMps > .25 || relPaceAdv > .010);
          const catchWindow = aheadGap > 26_000 && aheadGap <= 50_000 && relPaceAdv > .018 &&
            car.balance.storedJ > 2_350_000 && projectedEndWear < .56;
          const defendWindow = behindGap <= 18_000 && aheadGap > 24_000;
          const outLapPush = completedLaps > 1.3 && ageLaps < 1.25;
          const prePitPush = remainingLaps > 7 && projectedEndWear > .96 && wear > .44 && aheadGap > 16_000;
          const finalSprint = remainingLaps <= 1.8 && wear < .70 && (aheadGap < 38_000 || behindGap < 25_000);
          const stretchStint = remainingLaps > 3.5 && remainingLaps <= 28 &&
            projectedEndWear >= .56 && projectedEndWear <= .84 && !defendWindow && !attackingNow;
          if (neutralized || overheated || lowCharge || wear > .72) {
            strategyPace = "MANAGE";
          } else if (boxedInTrain) {
            strategyPace = "MANAGE";
          } else if (stretchStint && (warm || projectedEndWear > .64)) {
            strategyPace = "MANAGE";
          } else if (!warm && car.balance.storedJ > 1_450_000 &&
            (outLapPush || (cold && ageLaps < 1.6) || attackWindow || defendWindow || prePitPush || finalSprint || catchWindow)) {
            strategyPace = "PUSH";
          } else {
            strategyPace = "BALANCED";
          }
        } else {
          const pressing = drivers.some((peer, i) => {
            if (i === slot || peer.plan.withdrawn || peer.finishUs !== null) return false;
            const gap = signedTrackGap(road.track, pose.sMm, peer.pose.sMm);
            return gap > 0 && gap < 115_000;
          });
          if (car.continuousRacecraft) {
            const recovering = strategyPace === "MANAGE";
            const lowCharge = car.balance.storedJ < (recovering ? 2_150_000 : 1_050_000);
            const overheated = car.tacticalStint
              ? tyreThermalStatus({ ...tyre, temperatureMilliC: tyre.temperatureMilliC - (recovering ? 0 : 3500) }) === "hot"
              : tyre.temperatureMilliC > (recovering ? 105_000 : 116_000);
            const canAttack = pressing && !lowCharge && !overheated && car.balance.storedJ > 1_400_000;
            strategyPace = overheated || lowCharge || tyre.wearPpb > 670_000_000 ? "MANAGE" : canAttack ? "PUSH" : "BALANCED";
          } else {
            const highWear = tyre.wearPpb > 650_000_000;
            const hot = tyre.temperatureMilliC > 109_000;
            const preparingToAttack = pressing && !hot && car.balance.storedJ > 1_100_000;
            strategyPace = highWear || (hot && !pressing) ? "MANAGE" : preparingToAttack ? "PUSH" : "BALANCED";
          }
        }
      }
    }
    return { ...car, strategyPace, reserveJ };
  });
  const next = advanceTyreHeat(run, metrics, audit, timing, forecasts);
  const settled = next.pace.core.heat.drivers.map((driver, slot): EnergyCar => {
    const prior = drivers[slot];
    const car = forecasts[slot];
    if (prior.finishUs !== null) return { ...car, lastFlow: undefined };
    const flow = edgeAt(driver.plan, tick).energyFlow;
    return { ...settleForecast(car, flow, prior.pose.sMm, driver.pose.sMm, road.lapMm), lastFlow: flow };
  });
  return { ...next, hybrid: run.hybrid, energy: settled, energyJournal: journal, pendingEnergy: [] };
}

export function hybridTelemetry(run: HybridHeat) {
  return tyreTelemetry(run).map(row => {
    const slot = run.pace.core.heat.setup.vehicles.findIndex(car => car.id === row.id);
    const car = run.energy[slot];
    const driver = run.pace.core.heat.drivers[slot];
    return { ...row, energy: { ...car, ...(car.strategyPace && { trafficLimited: row.tick > 0 && !!edgeAt(driver.plan, row.tick - 1).trafficLimited }),
      percent: car.balance.storedJ / HYBRID_PROFILE.storeJ * 100,
      rechargeRemainingJ: rechargeLimit(car, driver.pose.sMm) - car.balance.recoveredJ,
      last: run.energyJournal.findLast(entry => entry.command.driverId === row.id) } };
  });
}

export function replayHybridInputs<T extends HybridHeat>(run: T, source: HybridReplay): T {
  run = { ...run, ...replayTyreInputs(run, source) };
  const journal = source.energyJournal ?? [];
  for (let i = run.energyJournal.length; i < journal.length; i++) {
    const { command } = journal[i];
    if (command.issuedTick !== run.pace.core.heat.tick) break;
    run = submitEnergy(run, command.driverId, command.mode);
  }
  return run;
}

export function saveHybridHeat(run: HybridHeat): string {
  return JSON.stringify({ version: run.hybrid, profile: HYBRID_PROFILE.id, tyre: JSON.parse(saveTyreHeat(run)),
    energy: run.energy, energyJournal: run.energyJournal, pendingEnergy: run.pendingEnergy });
}

const signedBytes = (raw: string) => new TextEncoder().encode(HYBRID_SNAPSHOT_FORMAT + "\n" + raw);

export async function signHybridSnapshot(run: HybridHeat, key: CryptoKey): Promise<SignedHybridSnapshot> {
  const raw = saveHybridHeat(run);
  if (raw.length > LIMIT) throw new Error("Hybrid checkpoint exceeds size limit");
  return { format: HYBRID_SNAPSHOT_FORMAT, raw, signature: new Uint8Array(await crypto.subtle.sign("HMAC", key, signedBytes(raw))) };
}

export async function loadHybridSnapshot(initial: HybridHeat, snapshot: SignedHybridSnapshot, key: CryptoKey): Promise<HybridHeat> {
  if (snapshot.format !== HYBRID_SNAPSHOT_FORMAT || typeof snapshot.raw !== "string" || snapshot.raw.length > LIMIT ||
    !(snapshot.signature instanceof Uint8Array) || snapshot.signature.length !== 32 ||
    !await crypto.subtle.verify("HMAC", key, snapshot.signature, signedBytes(snapshot.raw))) {
    throw new Error("Hybrid checkpoint integrity check failed");
  }
  return hydrateVerifiedHybridRecord(initial, snapshot.raw);
}

// The checkpoint format owning these bytes must authenticate them first.
export function hydrateVerifiedHybridRecord(initial: HybridHeat, raw: string): HybridHeat {
  const data = JSON.parse(raw);
  if (data.version !== initial.hybrid || data.profile !== HYBRID_PROFILE.id ||
    JSON.stringify(data.tyre?.config) !== JSON.stringify(initial.config) ||
    data.tyre.tyres?.length !== initial.tyres.length || data.energy?.length !== initial.energy.length ||
    data.energy.some((car: EnergyCar, i: number) => Boolean(car.strategyPace) !== Boolean(initial.energy[i].strategyPace) ||
      car.pursuit !== initial.energy[i].pursuit || car.slipstream !== initial.energy[i].slipstream ||
      car.continuousRacecraft !== initial.energy[i].continuousRacecraft ||
      car.considersExit !== initial.energy[i].considersExit ||
      car.queueClearance !== initial.energy[i].queueClearance ||
      car.rollingApproach !== initial.energy[i].rollingApproach ||
      car.earlyExitReservation !== initial.energy[i].earlyExitReservation ||
      car.stalledRejoin !== initial.energy[i].stalledRejoin ||
      car.deadlockRecovery !== initial.energy[i].deadlockRecovery ||
      car.strategicDepth !== initial.energy[i].strategicDepth ||
      car.competitiveRacecraft !== initial.energy[i].competitiveRacecraft ||
      car.tacticalStint !== initial.energy[i].tacticalStint ||
      car.strategicEnergy !== initial.energy[i].strategicEnergy ||
      car.predictiveExit !== initial.energy[i].predictiveExit ||
      car.overtake?.lapMm !== initial.energy[i].overtake?.lapMm))
    throw new Error("Incompatible hybrid checkpoint");
  const run = { ...initial, pace: hydrateVerifiedPaceRecord(initial.pace, JSON.stringify(data.tyre.pace)),
    tyres: data.tyre.tyres, energy: data.energy, energyJournal: data.energyJournal, pendingEnergy: data.pendingEnergy };
  if (saveHybridHeat(run) !== raw) throw new Error("Noncanonical hybrid checkpoint");
  return run;
}
