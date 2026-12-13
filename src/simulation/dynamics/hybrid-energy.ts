import type { PaceMode } from "../../domain/simulation.ts";

/** Synthetic dry-race calibration referencing FIA Section C Issue 21, C5.2,
 * and Section B Issue 09, B7.2. Power is at the wheels unless marked DC. */
export const HYBRID_PROFILE = Object.freeze({
  id: "pitwall-dry-2026-oct19-1",
  storeJ: 4_000_000,
  initialJ: 2_500_000,
  rechargePerLapJ: 7_000_000,
  maxDcW: 350_000,
  boostIncreaseW: 150_000,
  iceShare: .82,
  deploymentEfficiency: .92,
  recoveryEfficiency: .84,
  massKg: 800,
  boostTicks: 50,
});

export const ENERGY_MODES = ["AUTO", "SAVE", "RECHARGE", "BOOST"] as const;
export type EnergyMode = typeof ENERGY_MODES[number];
const automaticShare = { PUSH: .95, BALANCED: .65, MANAGE: .30 } as const;
export type EnergyBalance = { readonly storedJ: number; readonly deployedJ: number; readonly recoveredJ: number };
export type EnergyForecast = {
  readonly strategyPace?: PaceMode;
  readonly pursuit?: true;
  readonly slipstream?: true;
  readonly continuousRacecraft?: true;
  readonly considersExit?: true;
  readonly queueClearance?: true;
  readonly rollingApproach?: true;
  readonly earlyExitReservation?: true;
  readonly stalledRejoin?: true;
  readonly deadlockRecovery?: true;
  readonly strategicDepth?: true;
  readonly competitiveRacecraft?: true;
  readonly tacticalStint?: true;
  readonly strategicEnergy?: true;
  readonly predictiveExit?: true;
  readonly overtake?: { readonly lapMm: number; readonly activeUntilMm: number; readonly rechargeLap: number | null };
  readonly balance: EnergyBalance;
  readonly mode: EnergyMode;
  readonly boostUntilTick: number;
  readonly reserveJ: number;
};
export type EnergyFlow = {
  readonly iceW: number;
  readonly requestedDcW: number;
  readonly permittedDcW: number;
  readonly wheelDeployJ: number;
  readonly dcDeployJ: number;
  readonly wheelRegenJ: number;
  readonly dcRegenJ: number;
  readonly overtakeExtraDcJ?: number;
  /** RC.6C: DC energy credited to the store by the BMS charge-sustain mode. */
  readonly crankChargeJ?: number;
};
export type HybridPower = {
  readonly iceW: number;
  readonly requestedDcW: number;
  readonly permittedDcW: number;
  readonly referenceDcW?: number;
  /** RC.6C: ICE power diverted to the generator by the BMS charge-sustain mode. */
  readonly crankW?: number;
};

export const initialEnergy = (): EnergyBalance => ({ storedJ: HYBRID_PROFILE.initialJ, deployedJ: 0, recoveredJ: 0 });

export function deploymentLimitW(speedMps: number, accelerationSection: boolean) {
  const kph = speedMps * 3.6;
  if (kph < 50 || kph >= 345) return 0;
  const curve = kph < 340 ? 1800 - 5 * kph : 6900 - 20 * kph;
  return Math.floor(Math.min(accelerationSection ? 350 : 250, curve) * 1000);
}

export function hybridPower(forecast: EnergyForecast, tick: number, speed: number, totalW: number, accelerationSection: boolean, stationMm?: number, accelerationRoom = 1, nominalTotalW = totalW): HybridPower {
  const p = HYBRID_PROFILE;
  if (forecast.strategicDepth) {
    const { balance, mode, reserveJ } = forecast;
    const boostActive = mode === "BOOST" && tick < forecast.boostUntilTick && balance.storedJ > 380_000;
    // RC.6C: the low-charge ICE reduction is a charge-sustain mode. The power it
    // takes from the wheels is credited to the store (see hybridFlow), so it is
    // only engaged while the store and the lap recharge allowance can accept it.
    const sustainRoomJ = forecast.competitiveRacecraft
      ? Math.min(p.storeJ - balance.storedJ, rechargeLimit(forecast, stationMm) - balance.recoveredJ) : 0;
    const depletedDerate = balance.storedJ < 440_000 && mode !== "RECHARGE" &&
      (!forecast.competitiveRacecraft || sustainRoomJ >= 20_000);
    const iceShare = depletedDerate ? .52 : .65;
    const baseIceW = boostActive ? Math.max(totalW, nominalTotalW * .99) : totalW;
    const iceW = baseIceW * iceShare;
    const crankW = forecast.competitiveRacecraft && depletedDerate ? baseIceW * (.65 - .52) : 0;
    const autoMax = (nominalTotalW * .35) / p.deploymentEfficiency;
    const paceShare = forecast.strategyPace === "PUSH" ? .86 : forecast.strategyPace === "MANAGE" ? .28 : .58;
    const available = Math.max(0, Math.min(1, (balance.storedJ - reserveJ) / 1_500_000));
    const automatic = autoMax * paceShare * available * (accelerationSection ? 1 : .45) * accelerationRoom;
    const saveAvail = Math.max(0, Math.min(1, (balance.storedJ - Math.max(reserveJ, 1_100_000)) / 1_500_000));
    const saveDemand = accelerationSection && speed * 3.6 < 245
      ? autoMax * .15 * saveAvail * accelerationRoom : 0;
    const dcLimit = deploymentLimitW(speed, accelerationSection || boostActive);
    const boostTaper = Math.max(0, Math.min(1, (balance.storedJ - 380_000) / 520_000));
    const boostDemand = Math.min(p.maxDcW, dcLimit) * boostTaper;
    const requestedDcW = mode === "RECHARGE" ? 0 : mode === "SAVE" ? saveDemand : boostActive ? boostDemand : automatic;
    const permittedDcW = Math.floor(Math.min(requestedDcW, dcLimit, Math.max(0, balance.storedJ - 150_000) * 10));
    return { iceW, requestedDcW: Math.floor(requestedDcW), permittedDcW, ...(crankW > 0 && { crankW }) };
  }
  // Preserve peak combined power. A larger electrical share makes a slight
  // surplus during braking useful on the next acceleration section.
  const iceW = totalW * (forecast.continuousRacecraft ? .69 : p.iceShare);
  const maximum = (totalW - iceW) / p.deploymentEfficiency;
  const eligible = forecast.overtake && stationMm !== undefined && forecast.overtake.activeUntilMm > 0 &&
    stationMm < forecast.overtake.activeUntilMm;
  const { balance, mode, reserveJ } = forecast;
  let automatic = accelerationSection && balance.storedJ > reserveJ
    ? maximum * Math.min(1, (balance.storedJ - reserveJ) / 1_700_000) : 0;
  if (forecast.strategyPace) {
    const effort = automaticShare[forecast.strategyPace];
    const available = Math.max(0, Math.min(1, (balance.storedJ - reserveJ) / 1_700_000));
    automatic = maximum * effort * available * (accelerationSection ? 1 : .5);
  }
  // AUTO saves the motor for usable traction and a rising speed envelope.
  if (forecast.strategicEnergy) automatic *= accelerationRoom;
  const boostActive = mode === "BOOST" && tick < forecast.boostUntilTick;
  const boostDemand = forecast.strategicEnergy
    ? Math.min(maximum, balance.storedJ / .5)
    : Math.min(maximum, automatic + p.boostIncreaseW);
  const requestedDcW = mode === "SAVE" || mode === "RECHARGE" ? 0
    : boostActive ? boostDemand : automatic;
  const permittedDcW = Math.floor(Math.min(requestedDcW, deploymentLimitW(speed, accelerationSection), balance.storedJ * 10));
  if (eligible && accelerationSection && mode !== "SAVE" && mode !== "RECHARGE") {
    // Suzuka event Base Overtake approximation, plus 60 kW of modelled
    // electrical headroom. The same store, speed and traction still bind.
    const kph = speed * 3.6;
    const curve = kph < 50 ? 0 : kph <= 340 ? 350_000 : Math.max(0, (355 - kph) * (350_000 / 15));
    const available = Math.max(0, Math.min(1, (balance.storedJ - reserveJ) / 1_700_000));
    const extra = boostActive ? 60_000 : 60_000 * automaticShare[forecast.strategyPace ?? "BALANCED"] * available;
    return { iceW, requestedDcW: Math.floor(requestedDcW + extra), referenceDcW: permittedDcW,
      permittedDcW: Math.floor(Math.min(requestedDcW + extra, curve, balance.storedJ * 10)) };
  }
  return { iceW, requestedDcW: Math.floor(requestedDcW), permittedDcW };
}

/** One fixed tick of mechanical work. DC losses round against the store. */
export function hybridFlow(forecast: EnergyForecast, power: HybridPower,
  wheelWorkJ: number, distanceM: number, effectiveSpeedMps: number, kineticGainJ = 0, stationMm?: number): EnergyFlow {
  const p = HYBRID_PROFILE;
  const competitive = Boolean(forecast.competitiveRacecraft);
  const iceCapJ = power.iceW * distanceM / Math.max(8, effectiveSpeedMps);
  let iceJ = Math.min(Math.max(0, wheelWorkJ), iceCapJ);
  if (forecast.strategicDepth) {
    if (kineticGainJ > 0 && power.permittedDcW > 0 && wheelWorkJ > 0 && wheelWorkJ <= iceCapJ) {
      const motorW = power.permittedDcW * p.deploymentEfficiency;
      // RC.6C: when the wheels are traction limited and the ICE alone already
      // meets the demand, extra BOOST torque fill does no additional work. The
      // motor then only participates with the same transient fill as AUTO.
      const fillShare = forecast.mode === "BOOST" && !competitive ? .78 : .12;
      const torqueFillJ = fillShare * Math.min(kineticGainJ, wheelWorkJ) * motorW / (motorW + power.iceW);
      iceJ = Math.min(iceJ, Math.max(0, wheelWorkJ - torqueFillJ));
    }
  } else if (forecast.strategyPace && kineticGainJ > 0 && power.permittedDcW > 0) {
    // Blend the commanded motor share into useful acceleration even at partial
    // throttle. A following cap or a constant speed creates no kinetic demand.
    const motorW = power.permittedDcW * p.deploymentEfficiency;
    const assistJ = Math.min(kineticGainJ, wheelWorkJ) * motorW / (motorW + power.iceW);
    iceJ = Math.min(iceJ, Math.max(0, wheelWorkJ - assistJ));
  }
  const dcDeployJ = Math.min(Math.floor(power.permittedDcW / 10),
    Math.ceil(Math.max(0, wheelWorkJ - iceJ) / p.deploymentEfficiency));
  // RC.6C: regeneration is a braking-side effect. A deployment window that is
  // still open does not reduce what the MGU-K can recover under braking.
  const capture = forecast.strategicDepth
    ? (forecast.mode === "RECHARGE" ? .90 : forecast.mode === "SAVE" ? .64
      : forecast.mode === "BOOST" && !competitive ? .24 : .52)
    : (forecast.mode === "RECHARGE" ? .85 : forecast.mode === "SAVE" ? .65 : .52);
  const roomJ = Math.min(p.storeJ - forecast.balance.storedJ, rechargeLimit(forecast, stationMm) - forecast.balance.recoveredJ);
  const wheelRegenJ = Math.floor(Math.min(Math.max(0, -wheelWorkJ) * capture,
    p.maxDcW / 10 / p.recoveryEfficiency, roomJ / p.recoveryEfficiency));
  let dcRegenJ = Math.floor(wheelRegenJ * p.recoveryEfficiency);
  // RC.6C: ICE power withdrawn by the low-charge sustain mode is generated into
  // the store through the same recovery efficiency, inside the same DC limit
  // and lap recharge allowance. Nothing is shed without a ledger entry.
  let crankChargeJ = 0;
  if (competitive && power.crankW) {
    const shedJ = power.crankW * distanceM / Math.max(8, effectiveSpeedMps);
    const headroomJ = Math.min(roomJ - dcRegenJ, p.maxDcW / 10 - dcRegenJ);
    crankChargeJ = Math.max(0, Math.min(Math.floor(shedJ * p.recoveryEfficiency), Math.floor(headroomJ)));
    dcRegenJ += crankChargeJ;
  }
  return { iceW: Math.floor(iceJ * 10), requestedDcW: power.requestedDcW, permittedDcW: power.permittedDcW,
    wheelDeployJ: Math.floor(dcDeployJ * p.deploymentEfficiency), dcDeployJ,
    wheelRegenJ, dcRegenJ,
    ...(crankChargeJ > 0 && { crankChargeJ }),
    ...(power.referenceDcW !== undefined && { overtakeExtraDcJ: Math.max(0, dcDeployJ - Math.floor(power.referenceDcW / 10)) }) };
}

export function rechargeLimit(forecast: EnergyForecast, stationMm?: number) {
  const overtake = forecast.overtake;
  if (!overtake) return HYBRID_PROFILE.rechargePerLapJ;
  return stationMm !== undefined && Math.floor(stationMm / overtake.lapMm) === overtake.rechargeLap ? 9_000_000 : 8_500_000;
}

export function settleEnergy(balance: EnergyBalance, flow: EnergyFlow | undefined, crossedLine: boolean,
  rechargePerLapJ: number = HYBRID_PROFILE.rechargePerLapJ): EnergyBalance {
  const deployed = flow?.dcDeployJ ?? 0;
  const recovered = flow?.dcRegenJ ?? 0;
  const storedJ = balance.storedJ - deployed + recovered;
  if (storedJ < 0 || storedJ > HYBRID_PROFILE.storeJ || balance.recoveredJ + recovered > rechargePerLapJ)
    throw new Error("Hybrid reservation exceeds energy ledger limits");
  return { storedJ, deployedJ: crossedLine ? 0 : balance.deployedJ + deployed,
    recoveredJ: crossedLine ? 0 : balance.recoveredJ + recovered };
}

export function settleForecast<T extends EnergyForecast>(car: T, flow: EnergyFlow | undefined, startMm: number, endMm: number, lapMm: number): T {
  const startLap = Math.floor(startMm / lapMm), endLap = Math.floor(endMm / lapMm);
  const crossed = startLap !== endLap;
  const balance = settleEnergy(car.balance, flow, crossed, rechargeLimit(car, startMm));
  const overtake = car.overtake;
  if (!overtake || !crossed) return { ...car, balance };
  return { ...car, balance, overtake: { ...overtake,
    rechargeLap: endLap * lapMm < overtake.activeUntilMm ? endLap : null } };
}
