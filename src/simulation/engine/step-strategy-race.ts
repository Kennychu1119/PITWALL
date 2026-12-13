import { realCircuit } from "../../data/circuits/real-circuits.ts";
import { CORRIDOR_MODEL_VERSIONS } from "../../domain/corridors.ts";
import { advanceDynamicEvents } from "./dynamic-events.ts";
import { allocatePitBoxes, reconcilePitBoxes } from "./pit-boxes.ts";
import { advanceRaceControl, cautionLapTime, yellowInterval } from "./race-control.ts";
import type { GateCrossing, RaceEvent, RaceEventPayload } from "../../domain/simulation.ts";
import type { PitPhase, StrategyDriverState, StrategyEvent, StrategyState } from "../../domain/strategy.ts";
import { DISTANCE_SCALE, distanceForDuration, microsecondsToBoundary } from "./fixed-progress.ts";
import { chooseOpponentCommands } from "./opponent-policy.ts";
import { coordinateTeamPitRequests } from "./team-pit-policy.ts";
import { chooseRacecraftDecisions } from "./racecraft-policy.ts";
import { effectiveLapTimeMs, modeledWearPerLapSubunits, wearForDistance } from "./pace-model.ts";
import { submitRaceCommand } from "./strategy-commands.ts";
import { getGapToAhead, getRaceOrder } from "./selectors.ts";
import { onMainRoute, trafficPlans } from "./traffic.ts";
import { finishCorridors, prepareCorridors } from "./corridors.ts";

interface LocalEvent { readonly atUs: number; readonly payload: RaceEventPayload }
interface Projection {
  readonly driver: StrategyDriverState;
  readonly raceEvents: readonly LocalEvent[];
  readonly strategyEvents: readonly StrategyEvent[];
  readonly lineSnapshots: readonly { readonly crossing: GateCrossing; readonly driver: StrategyDriverState }[];
}

function syncProgress(driver: StrategyDriverState, subunits: number, lapUnits: number): StrategyDriverState {
  const units = Math.floor(subunits / DISTANCE_SCALE);
  return {
    ...driver, progressSubunits: subunits, totalProgressUnits: units,
    progressRemainder: subunits % DISTANCE_SCALE,
    completedLaps: Math.floor(units / lapUnits), lapProgressUnits: units % lapUnits,
    tyreAgeUnits: Math.floor(driver.tyreAgeSubunits / DISTANCE_SCALE),
  };
}

function projectDriver(state: StrategyState, initial: StrategyDriverState, trafficPenaltyMs = 0, trafficCap?: number): Projection {
  if (initial.status !== "running") return { driver: initial, raceEvents: [], strategyEvents: [], lineSnapshots: [] };
  const { scenario } = state;
  const lapSubunits = scenario.lapUnits * DISTANCE_SCALE;
  const track = scenario.circuit && scenario.circuit.geometryVersion !== "monza-1.0.0"
    ? realCircuit(scenario.circuit.id, scenario.circuit.geometryVersion) : undefined;
  const baseUs = state.elapsedMs * 1000;
  const tick = state.tick + 1;
  let driver = initial;
  let usedUs = 0;
  const raceEvents: LocalEvent[] = [];
  const strategyEvents: StrategyEvent[] = [];
  const lineSnapshots: { crossing: GateCrossing; driver: StrategyDriverState }[] = [];

  function phase(phaseValue: PitPhase, atUs: number, changes: Partial<StrategyDriverState["pit"]> = {}) {
    driver = { ...driver, pit: { ...driver.pit, ...changes, phase: phaseValue } };
    strategyEvents.push({ type: "pit-phase", driverId: driver.driverId, phase: phaseValue, tick, atUs });
  }

  function box(action: "queued" | "service-start" | "service-complete" | "released" | "double-stack-completed", atUs: number) {
    strategyEvents.push({ type: "pit-box", action, driverId: driver.driverId, teamId: driver.teamId, tick, atUs, waitingUs: driver.pit.waitingUs ?? 0 });
  }

  // At most a few boundaries per tick; guard a malformed scenario against a zero-time loop.
  for (let iteration = 0; usedUs < 100_000 && iteration < 80; iteration++) {
    if (driver.pit.phase === "PIT_WAIT") {
      if (state.pitBoxes?.[driver.teamId]?.occupantId === driver.driverId) {
        phase("PIT_APPROACH", baseUs + usedUs, { operation: { ...driver.pit.operation, released: baseUs + usedUs } });
      } else {
        driver = { ...driver, pit: { ...driver.pit, waitingUs: (driver.pit.waitingUs ?? 0) + 100_000 - usedUs } };
        break;
      }
    }
    if (trafficCap !== undefined && driver.progressSubunits >= trafficCap && ["ON_TRACK", "PIT_REQUESTED", "PIT_COMMITTED"].includes(driver.pit.phase)) break;
    if (driver.pit.phase === "PIT_SERVICE") {
      const span = Math.min(100_000 - usedUs, driver.pit.serviceRemainingUs);
      usedUs += span;
      const remaining = driver.pit.serviceRemainingUs - span;
      driver = { ...driver, pit: { ...driver.pit, serviceRemainingUs: remaining } };
      if (remaining === 0) {
        const from = driver.compound;
        const to = driver.pit.targetCompound!;
        const oldTyreAgeSubunits = driver.tyreAgeSubunits;
        const oldTyreWearSubunits = driver.tyreWearSubunits;
        const beforeLapTimeMs = effectiveLapTimeMs(driver, scenario);
        driver = { ...driver, compound: to, tyreAgeSubunits: 0, tyreAgeUnits: 0, tyreWearSubunits: 0 };
        strategyEvents.push({ type: "tyre-fitted", driverId: driver.driverId, from, to, lap: driver.completedLaps + 1,
          oldTyreAgeSubunits, oldTyreWearSubunits, beforeLapTimeMs,
          afterLapTimeMs: effectiveLapTimeMs(driver, scenario), tick, atUs: baseUs + usedUs });
        if (scenario.sharedPitModel) {
          box("service-complete", baseUs + usedUs);
          if ((driver.pit.waitingUs ?? 0) > 100_000) box("double-stack-completed", baseUs + usedUs);
        }
        phase(scenario.sharedPitModel ? "PIT_CLEARANCE" : "PIT_EXIT", baseUs + usedUs, { stops: driver.pit.stops + 1,
          ...(scenario.sharedPitModel ? { operation: { ...driver.pit.operation, fitted: baseUs + usedUs } } : {}) });
      }
      continue;
    }

    const current = driver.progressSubunits;
    const lapIndex = Math.floor(current / lapSubunits);
    const lapPosition = current % lapSubunits;
    const boundaries: { distance: number; kind: "gate" | "decision" | "entry" | "lane" | "service" | "exit" | "traffic" | "yellow" | "clearance"; gateIndex?: number }[] = [];
    for (let i = 0; i < scenario.timingGates.length; i++) {
      const gate = scenario.timingGates[i] * DISTANCE_SCALE;
      boundaries.push({ distance: (lapIndex + (gate <= lapPosition ? 1 : 0)) * lapSubunits + gate, kind: "gate", gateIndex: i });
    }
    const yellow = yellowInterval(state);
    if (yellow) for (const units of [yellow.from, yellow.to]) {
      const distance = lapIndex * lapSubunits + units * DISTANCE_SCALE;
      if (distance > current) boundaries.push({ distance, kind: "yellow" });
    }
    const pit = scenario.pitModel;
    if (driver.pit.phase === "PIT_REQUESTED" && driver.pit.targetLap !== null) boundaries.push({ distance: driver.pit.targetLap * lapSubunits + pit.decisionUnits * DISTANCE_SCALE, kind: "decision" });
    if (driver.pit.phase === "PIT_COMMITTED") boundaries.push({ distance: driver.pit.targetLap! * lapSubunits + pit.entryUnits * DISTANCE_SCALE, kind: "entry" });
    if (driver.pit.phase === "PIT_ENTRY") boundaries.push({ distance: driver.pit.targetLap! * lapSubunits + (pit.entryUnits + 1) * DISTANCE_SCALE, kind: "lane" });
    if (driver.pit.phase === "PIT_LANE") boundaries.push({ distance: driver.pit.targetLap! * lapSubunits + (pit.serviceUnits - (scenario.sharedPitModel?.approachUnits ?? 0)) * DISTANCE_SCALE, kind: "service" });
    if (driver.pit.phase === "PIT_APPROACH") boundaries.push({ distance: driver.pit.targetLap! * lapSubunits + pit.serviceUnits * DISTANCE_SCALE, kind: "service" });
    if (driver.pit.phase === "PIT_CLEARANCE") boundaries.push({ distance: driver.pit.targetLap! * lapSubunits + (pit.serviceUnits + scenario.sharedPitModel!.clearanceUnits) * DISTANCE_SCALE, kind: "clearance" });
    if (driver.pit.phase === "PIT_EXIT") boundaries.push({ distance: driver.pit.targetLap! * lapSubunits + pit.exitUnits * DISTANCE_SCALE, kind: "exit" });
    if (trafficCap !== undefined && ["ON_TRACK", "PIT_REQUESTED", "PIT_COMMITTED"].includes(driver.pit.phase) && trafficCap > current) boundaries.push({ distance: trafficCap, kind: "traffic" });
    const boundary = boundaries.filter((item) => item.distance > current).sort((a, b) => a.distance - b.distance || (a.kind === "gate" ? -1 : 1))[0];
    if (!boundary) throw new Error("No upcoming race boundary");
    let lapTime = effectiveLapTimeMs(driver, scenario) + (["ON_TRACK", "PIT_REQUESTED", "PIT_COMMITTED"].includes(driver.pit.phase) ? trafficPenaltyMs : 0);
    if (["PIT_LANE", "PIT_ENTRY", "PIT_EXIT", "PIT_APPROACH", "PIT_CLEARANCE"].includes(driver.pit.phase)) {
      lapTime = track?.pitEquivalentLapMs ?? Math.ceil(lapTime * 1_000_000 / pit.laneSpeedPpm);
    }
    if (["ON_TRACK", "PIT_REQUESTED", "PIT_COMMITTED"].includes(driver.pit.phase)) {
      if (track) lapTime = Math.ceil(lapTime * track.sectorPacePpm[driver.sectorIndex] / 1_000_000);
      lapTime = cautionLapTime(state, driver, lapTime);
    }
    const remainingUs = 100_000 - usedUs;
    const distance = boundary.distance - current;
    const boundaryUs = microsecondsToBoundary(distance, scenario.lapUnits, lapTime);
    const span = Math.min(remainingUs, boundaryUs);
    let next = boundaryUs <= remainingUs ? boundary.distance : current + distanceForDuration(scenario.lapUnits, lapTime, span);
    // Caution rejoin yields at the merge, never moves a car backwards or inserts
    // it into an occupied queue. A conservative full-tick clearance covers motion
    // of the main-route cars whose projections have not yet been resolved.
    const mergeBlocked = boundary.kind === "exit" && boundaryUs <= remainingUs
      && state.raceControl && state.raceControl.phase !== "GREEN"
      && state.drivers.some((other) => onMainRoute(other) && other.driverId !== driver.driverId
        && Math.min((other.progressSubunits - next + lapSubunits * 100) % lapSubunits,
          (next - other.progressSubunits + lapSubunits * 100) % lapSubunits) < 4000 * DISTANCE_SCALE);
    if (mergeBlocked) next = Math.max(current, boundary.distance - 1);
    const moved = next - current;
    if (moved < 0 || !Number.isSafeInteger(next)) throw new Error("Invalid strategy progress");
    const wearCap = scenario.compoundModel[driver.compound].maxModeledWearLaps * lapSubunits;
    driver = { ...driver, tyreAgeSubunits: driver.tyreAgeSubunits + moved,
      tyreWearSubunits: Math.min(wearCap, driver.tyreWearSubunits + wearForDistance(scenario, driver.compound, driver.paceMode, moved)) };
    driver = syncProgress(driver, next, scenario.lapUnits);
    if (mergeBlocked) break;
    usedUs += span;
    if (boundaryUs > remainingUs) break;
    const crossingAtUs = baseUs + usedUs;
    if (boundary.kind === "gate") {
      const sequence = (driver.timing.at(-1)?.sequence ?? 0) + 1;
      const previousAtUs = driver.timing.at(-1)?.atUs ?? 0;
      const crossing: GateCrossing = {
        sequence, gateIndex: boundary.gateIndex!, lap: Math.floor((boundary.distance - 1) / lapSubunits) + 1,
        atUs: crossingAtUs, sectorTimeUs: crossingAtUs - previousAtUs,
      };
      driver = { ...driver, timing: [...driver.timing, crossing], sectorIndex: boundary.gateIndex! === scenario.timingGates.length - 1 ? 0 : boundary.gateIndex! + 1 };
      raceEvents.push({ atUs: crossingAtUs, payload: { type: "timing-gate", driverId: driver.driverId, crossing } });
      if (boundary.gateIndex === scenario.timingGates.length - 1) {
        const durationUs = crossingAtUs - driver.lapStartedAtUs;
        driver = { ...driver, lapTimesUs: [...driver.lapTimesUs, durationUs], lapStartedAtUs: crossingAtUs };
        raceEvents.push({ atUs: crossingAtUs, payload: { type: "lap-completed", driverId: driver.driverId, completedLaps: crossing.lap } });
        strategyEvents.push({ type: "lap-time", driverId: driver.driverId, lap: crossing.lap, durationUs,
          compound: driver.compound, paceMode: driver.paceMode, tyreAgeSubunits: driver.tyreAgeSubunits,
          tyreWearSubunits: driver.tyreWearSubunits, tick, atUs: crossingAtUs });
        lineSnapshots.push({ crossing, driver });
      }
    } else if (boundary.kind === "decision") phase("PIT_COMMITTED", crossingAtUs);
    else if (boundary.kind === "entry") phase("PIT_ENTRY", crossingAtUs, scenario.sharedPitModel ? { operation: { ...driver.pit.operation, entry: crossingAtUs } } : {});
    else if (boundary.kind === "lane") phase("PIT_LANE", crossingAtUs);
    else if (boundary.kind === "service") {
      if (scenario.sharedPitModel && driver.pit.phase === "PIT_LANE") {
        phase("PIT_WAIT", crossingAtUs, { arrivalAtUs: crossingAtUs, waitingUs: 0, operation: { ...driver.pit.operation, approach: crossingAtUs, queued: crossingAtUs } });
        box("queued", crossingAtUs);
      } else {
        phase("PIT_SERVICE", crossingAtUs, { serviceRemainingUs: pit.serviceMs * 1000,
          ...(scenario.sharedPitModel ? { operation: { ...driver.pit.operation, service: crossingAtUs } } : {}) });
        if (scenario.sharedPitModel) box("service-start", crossingAtUs);
      }
    }
    else if (boundary.kind === "clearance") {
      box("released", crossingAtUs);
      phase("PIT_EXIT", crossingAtUs, { operation: { ...driver.pit.operation, clearance: crossingAtUs } });
    }
    else if (boundary.kind === "exit") phase("ON_TRACK", crossingAtUs, { targetCompound: null, targetLap: null,
      ...(scenario.sharedPitModel ? { operation: { ...driver.pit.operation, rejoin: crossingAtUs } } : {}) });
    else if (boundary.kind === "traffic") break;
    if (span === 0 && iteration === 79) throw new Error("Strategy boundary loop stalled");
  }
  return { driver, raceEvents, strategyEvents, lineSnapshots };
}

/** Pure 100 ms transition. Commands are applied at the start of their effective tick. */
export function stepStrategyRace(input: StrategyState): StrategyState {
  if (input.status === "completed") return input;
  let state = allocatePitBoxes(advanceRaceControl(advanceDynamicEvents(input)));
  if (state.scenario.teamPitPolicy) state = coordinateTeamPitRequests(state);
  else for (const command of chooseOpponentCommands(state)) state = submitRaceCommand(state, command);
  const tactics = chooseRacecraftDecisions(state);
  for (const decision of tactics) if (decision.command) state = submitRaceCommand(state, decision.command);
  const tick = state.tick + 1;
  const atUs = state.elapsedMs * 1000;
  const commandResults = [...state.commandResults];
  const commandEvents: StrategyEvent[] = [];
  const ready = state.commands.filter((command) => command.effectiveTick === tick
    && !state.commandResults.some(result => result.commandId === command.id && result.status === "rejected"));
  const controlled = state.drivers.map((original) => {
    let driver = original;
    for (const command of ready.filter((candidate) => candidate.targetDriverId === driver.driverId)) {
      let reason: string | null = null;
      if (driver.status !== "running") reason = "driver-not-running";
      else if (command.type === "REQUEST_PIT" && driver.pit.phase !== "ON_TRACK") reason = "pit-request-already-active";
      if (reason) {
        commandResults.push({ commandId: command.id, status: "rejected", reason, atTick: tick });
        commandEvents.push({ type: "command-rejected", commandId: command.id, driverId: driver.driverId, reason, tick, atUs });
        continue;
      }
      if (command.type === "SET_PACE") {
        const beforeLapTimeMs = effectiveLapTimeMs(driver, state.scenario);
        const beforeWearPerLapSubunits = modeledWearPerLapSubunits(driver, state.scenario, driver.paceMode);
        const from = driver.paceMode;
        driver = { ...driver, paceMode: command.pace };
        commandEvents.push({ type: "pace-applied", commandId: command.id, driverId: driver.driverId,
          from, to: command.pace, compound: driver.compound, tyreWearSubunits: driver.tyreWearSubunits,
          beforeLapTimeMs, afterLapTimeMs: effectiveLapTimeMs(driver, state.scenario),
          beforeWearPerLapSubunits, afterWearPerLapSubunits: modeledWearPerLapSubunits(driver, state.scenario, command.pace), tick, atUs });
      }
      else {
        const lapSubunits = state.scenario.lapUnits * DISTANCE_SCALE;
        const currentLap = Math.floor(driver.progressSubunits / lapSubunits);
        const beforeDecision = driver.progressSubunits % lapSubunits < state.scenario.pitModel.decisionUnits * DISTANCE_SCALE;
        driver = { ...driver, pit: { ...driver.pit, phase: "PIT_REQUESTED", targetCompound: command.compound,
          ...(state.scenario.sharedPitModel ? { arrivalAtUs: 0, waitingUs: 0, operation: { requested: atUs } } : {}),
          targetLap: currentLap + (beforeDecision ? 0 : 1) } };
        commandEvents.push({ type: "pit-phase", driverId: driver.driverId, phase: "PIT_REQUESTED", tick, atUs });
      }
      commandResults.push({ commandId: command.id, status: "executed", reason: null, atTick: tick });
      commandEvents.push({ type: "command-executed", commandId: command.id, driverId: driver.driverId, tick, atUs });
    }
    const tactic = tactics.find(item => item.driverId === driver.driverId);
    if (tactic && driver.racecraft && driver.paceMode === tactic.pace && (!tactic.command
      || commandResults.some(result => result.commandId === tactic.command!.id && result.status === "executed"))) {
      commandEvents.push({ type: "ai-decision", driverId: driver.driverId, from: driver.racecraft.mode,
        to: tactic.next.mode, pace: tactic.pace, targetDriverId: tactic.next.targetDriverId,
        reason: tactic.next.reason, commandId: tactic.command?.id ?? null,
        gapUnits: tactic.gapUnits, advantageMs: tactic.advantageMs, tick, atUs });
      driver = { ...driver, racecraft: tactic.next };
    }
    return driver;
  });
  const trafficState = { ...state, drivers: controlled };
  const corridor = state.scenario.corridorModel ? prepareCorridors(trafficState, trafficPlans(trafficState)) : null;
  const driving = corridor?.drivers ?? controlled;
  const plans = corridor ? trafficPlans({ ...trafficState, drivers: driving }, corridor.separated, corridor.lanePeers) : trafficPlans(trafficState);
  const clearing = new Map<string, string>();
  for (const battle of corridor?.battles ?? []) {
    if (battle.outcome === "PASS") clearing.set(battle.defenderId, battle.attackerId);
    if (battle.outcome === "ABORT") clearing.set(battle.attackerId, battle.defenderId);
  }
  const resolved = new Map<string, Projection>();
  const resolving = new Set<string>();
  const resolve = (driver: StrategyDriverState): Projection => {
    const cached = resolved.get(driver.driverId);
    if (cached) return cached;
    const plan = plans[driver.driverId];
    if (!plan || resolving.has(driver.driverId)) return projectDriver(state, driver);
    resolving.add(driver.driverId);
    const aheadBefore = driving.find((other) => other.driverId === plan.aheadDriverId)!;
    const aheadAfter = resolve(aheadBefore).driver;
    const minimumGap = state.scenario.trafficModel!.minimumGapUnits * DISTANCE_SCALE;
    // The cars still occupy distinct corridors after crossing. Build merge
    // clearance gradually instead of demanding a full car length in one tick.
    const gap = clearing.get(driver.driverId) === plan.aheadDriverId
      ? Math.min(minimumGap, plan.gapSubunits + state.scenario.corridorModel!.clearanceGainUnitsPerTick * DISTANCE_SCALE)
      : minimumGap;
    let cap = plan.mayPass ? undefined : Math.max(driver.progressSubunits,
      driver.progressSubunits + plan.gapSubunits + aheadAfter.progressSubunits - aheadBefore.progressSubunits
      - gap);
    for (const clearance of plan.clearances ?? []) {
      const other = driving.find(car => car.driverId === clearance.driverId)!;
      const otherEnd = resolve(other).driver.progressSubunits;
      const buffer = clearing.get(driver.driverId) === other.driverId
        ? Math.min(minimumGap, clearance.gapSubunits + state.scenario.corridorModel!.clearanceGainUnitsPerTick * DISTANCE_SCALE)
        : minimumGap;
      const limit = Math.max(driver.progressSubunits, driver.progressSubunits + clearance.gapSubunits
        + otherEnd - other.progressSubunits - buffer);
      cap = Math.min(cap ?? limit, limit);
    }
    const projection = projectDriver(state, driver, plan.penaltyMs, cap);
    resolving.delete(driver.driverId);
    resolved.set(driver.driverId, projection);
    return projection;
  };
  const projected = driving.map(resolve);
  const withTraffic = projected.map((projection) => {
    if (!["traffic-v3", "competition-v4", "race-control-v5", "race-control-dynamic-v5", "racecraft-v6", "racecraft-dynamic-v6", "dynamic-events-v7", "dynamic-events-controlled-v7", "dynamic-events-grid12-v7", "dynamic-events-grid12-controlled-v7", "dynamic-events-grid22-v7", "dynamic-events-grid22-controlled-v7", "dynamic-events-local22-v7", "dynamic-events-local22-controlled-v7", "dynamic-events-grid22-calibrated-v7", "dynamic-events-grid22-shared-v7", "dynamic-events-grid22-calibrated-controlled-v7", "dynamic-events-grid22-shared-controlled-v7", "dynamic-events-local22-calibrated-v7", "dynamic-events-local22-shared-v7", "dynamic-events-local22-calibrated-controlled-v7", "dynamic-events-local22-shared-controlled-v7", "dynamic-events-grid22-team-v8", "dynamic-events-grid22-team-controlled-v8", "dynamic-events-local22-team-v8", "dynamic-events-local22-team-controlled-v8", ...CORRIDOR_MODEL_VERSIONS].includes(state.scenario.modelVersion)) return projection;
    return { ...projection, driver: { ...projection.driver,
      followingDriverId: onMainRoute(projection.driver) ? plans[projection.driver.driverId]?.aheadDriverId ?? null : null } };
  });
  let chequeredAtUs = state.chequeredAtUs;
  let winnerId = state.winnerId;
  if (chequeredAtUs === null) {
    const candidates = withTraffic.flatMap((projection) => projection.lineSnapshots
      .filter((item) => item.crossing.lap === state.scenario.raceLaps)
      .map((item) => ({ item, driver: projection.driver })));
    candidates.sort((a, b) => a.item.crossing.atUs - b.item.crossing.atUs || a.driver.gridPosition - b.driver.gridPosition);
    if (candidates.length) {
      chequeredAtUs = candidates[0].item.crossing.atUs;
      winnerId = candidates[0].driver.driverId;
    }
  }
  const raceEvents: { event: RaceEventPayload; atUs: number; grid: number }[] = [];
  if (state.chequeredAtUs === null && chequeredAtUs !== null) raceEvents.push({ event: { type: "chequered", driverId: winnerId! }, atUs: chequeredAtUs, grid: 0 });
  const strategyEvents = [...state.strategyEvents, ...commandEvents];
  const drivers = withTraffic.map((projection) => {
    const finish = chequeredAtUs === null ? undefined : projection.lineSnapshots.find((item) => item.crossing.atUs >= chequeredAtUs!);
    const limitUs = finish?.crossing.atUs ?? Infinity;
    for (const item of projection.raceEvents.filter((candidate) => candidate.atUs <= limitUs)) raceEvents.push({ event: item.payload, atUs: item.atUs, grid: projection.driver.gridPosition });
    strategyEvents.push(...projection.strategyEvents.filter((item) => item.atUs <= limitUs));
    if (!finish) return projection.driver;
    raceEvents.push({ event: { type: "driver-finished", driverId: projection.driver.driverId, completedLaps: finish.crossing.lap }, atUs: limitUs, grid: projection.driver.gridPosition });
    return { ...finish.driver, status: "finished" as const, finishAtUs: limitUs,
      ...(["traffic-v3", "competition-v4", "race-control-v5", "race-control-dynamic-v5", "racecraft-v6", "racecraft-dynamic-v6", "dynamic-events-v7", "dynamic-events-controlled-v7", "dynamic-events-grid12-v7", "dynamic-events-grid12-controlled-v7", "dynamic-events-grid22-v7", "dynamic-events-grid22-controlled-v7", "dynamic-events-local22-v7", "dynamic-events-local22-controlled-v7", "dynamic-events-grid22-calibrated-v7", "dynamic-events-grid22-shared-v7", "dynamic-events-grid22-calibrated-controlled-v7", "dynamic-events-grid22-shared-controlled-v7", "dynamic-events-local22-calibrated-v7", "dynamic-events-local22-shared-v7", "dynamic-events-local22-calibrated-controlled-v7", "dynamic-events-local22-shared-controlled-v7", "dynamic-events-grid22-team-v8", "dynamic-events-grid22-team-controlled-v8", "dynamic-events-local22-team-v8", "dynamic-events-local22-team-controlled-v8", ...CORRIDOR_MODEL_VERSIONS].includes(state.scenario.modelVersion) ? { followingDriverId: null } : {}) };
  });
  const completed = drivers.every((driver) => driver.status !== "running");
  const completedAtUs = completed ? Math.max(...drivers.map((driver) => driver.finishAtUs ?? (driver.condition?.retiredTick ?? tick) * 100000)) : null;
  let next: StrategyState = {
    ...state, tick, elapsedMs: tick * 100, drivers, commandResults, strategyEvents,
    chequeredAtUs, winnerId, completedAtUs,
    status: completed ? "completed" : chequeredAtUs === null ? "running" : "chequered",
  };
  const maneuver = corridor ? finishCorridors(trafficState, next, corridor) : null;
  if (maneuver) {
    next = { ...next, drivers: maneuver.drivers, corridorBattles: maneuver.battles };
    strategyEvents.push(...maneuver.events);
  }
  const oldPositions = new Map(getRaceOrder(input).map((driver, index) => [driver.driverId, index + 1]));
  const newPositions = new Map(getRaceOrder(next).map((driver, index) => [driver.driverId, index + 1]));
  const sampledAtUs = next.elapsedMs * 1000;
  for (const pass of maneuver?.passes ?? []) {
    const driverId = pass.attacker.driverId;
    const aheadDriverId = pass.defender.driverId;
    const attacker = controlled.find(car => car.driverId === driverId)!;
    const defender = controlled.find(car => car.driverId === aheadDriverId)!;
    strategyEvents.push({ type: "overtake-completed", driverId, aheadDriverId, gapSubunits: pass.gapSubunits,
      attackerLapTimeMs: effectiveLapTimeMs(attacker, state.scenario), defenderLapTimeMs: effectiveLapTimeMs(defender, state.scenario),
      positionGained: oldPositions.get(driverId)! > oldPositions.get(aheadDriverId)!
        && newPositions.get(driverId)! < newPositions.get(aheadDriverId)!, tick, atUs: sampledAtUs });
  }
  if (["traffic-v3", "competition-v4", "race-control-v5", "race-control-dynamic-v5", "racecraft-v6", "racecraft-dynamic-v6", "dynamic-events-v7", "dynamic-events-controlled-v7", "dynamic-events-grid12-v7", "dynamic-events-grid12-controlled-v7", "dynamic-events-grid22-v7", "dynamic-events-grid22-controlled-v7", "dynamic-events-local22-v7", "dynamic-events-local22-controlled-v7", "dynamic-events-grid22-calibrated-v7", "dynamic-events-grid22-shared-v7", "dynamic-events-grid22-calibrated-controlled-v7", "dynamic-events-grid22-shared-controlled-v7", "dynamic-events-local22-calibrated-v7", "dynamic-events-local22-shared-v7", "dynamic-events-local22-calibrated-controlled-v7", "dynamic-events-local22-shared-controlled-v7", "dynamic-events-grid22-team-v8", "dynamic-events-grid22-team-controlled-v8", "dynamic-events-local22-team-v8", "dynamic-events-local22-team-controlled-v8", ...CORRIDOR_MODEL_VERSIONS].includes(state.scenario.modelVersion)) for (const driver of next.drivers) {
    const previous = state.drivers.find((item) => item.driverId === driver.driverId)!;
    const plan = plans[driver.driverId];
    if (previous.followingDriverId !== driver.followingDriverId) {
      if (previous.followingDriverId) strategyEvents.push({ type: "traffic-cleared", driverId: driver.driverId,
        aheadDriverId: previous.followingDriverId, gapSubunits: 0, tick, atUs: sampledAtUs });
      if (plan && driver.followingDriverId) strategyEvents.push({ type: "traffic-entered", driverId: driver.driverId,
        aheadDriverId: plan.aheadDriverId, gapSubunits: plan.gapSubunits, tick, atUs: sampledAtUs });
    }
    if (plan?.mayPass) {
      const aheadBefore = state.drivers.find((item) => item.driverId === plan.aheadDriverId)!;
      const aheadAfter = next.drivers.find((item) => item.driverId === plan.aheadDriverId)!;
      if (!onMainRoute(driver) || !onMainRoute(aheadAfter)) continue;
      const gained = driver.progressSubunits - previous.progressSubunits >= plan.gapSubunits
        + aheadAfter.progressSubunits - aheadBefore.progressSubunits;
      if (gained || previous.followingDriverId !== plan.aheadDriverId) strategyEvents.push({ type: gained ? "overtake-completed" : "overtake-opportunity",
        driverId: driver.driverId, aheadDriverId: plan.aheadDriverId, gapSubunits: plan.gapSubunits,
        attackerLapTimeMs: plan.attackerLapTimeMs, defenderLapTimeMs: plan.defenderLapTimeMs,
        positionGained: gained && oldPositions.get(driver.driverId)! > oldPositions.get(aheadBefore.driverId)!
          && newPositions.get(driver.driverId)! < newPositions.get(aheadAfter.driverId)!, tick, atUs: sampledAtUs });
    }
  }
  for (const driver of next.drivers) {
    const from = oldPositions.get(driver.driverId)!;
    const to = newPositions.get(driver.driverId)!;
    if (from !== to) strategyEvents.push({ type: "position-change", driverId: driver.driverId, from, to, tick, atUs: sampledAtUs });
  }
  const gateDriverIds = new Set(raceEvents.filter((item) => item.event.type === "timing-gate")
    .map((item) => item.event.type === "timing-gate" ? item.event.driverId : ""));
  for (const driverId of gateDriverIds) {
    const driver = next.drivers.find((candidate) => candidate.driverId === driverId)!;
    const { aheadDriverId, gap } = getGapToAhead(next, driverId);
    strategyEvents.push({ type: "gap-sample", driverId, aheadDriverId, gap,
      gateSequence: driver.timing.at(-1)!.sequence, tick, atUs: sampledAtUs });
  }
  if (completed) raceEvents.push({ event: { type: "race-completed", classification: getRaceOrder(next).map((driver) => driver.driverId) }, atUs: completedAtUs!, grid: 0 });
  const priority = { "race-started": 0, chequered: 1, "timing-gate": 2, "lap-completed": 3, "driver-finished": 4, "race-completed": 5 };
  raceEvents.sort((a, b) => a.atUs - b.atUs || priority[a.event.type] - priority[b.event.type] || a.grid - b.grid);
  const previousStrategyEvents = state.strategyEvents.length;
  strategyEvents.splice(previousStrategyEvents, strategyEvents.length - previousStrategyEvents,
    ...strategyEvents.slice(previousStrategyEvents).map((event) => event.type === "pit-phase"
      ? { ...event, positionAtTickEnd: newPositions.get(event.driverId)! } : event)
      .sort((a, b) => a.atUs - b.atUs || a.driverId.localeCompare(b.driverId)));
  const appended: RaceEvent[] = raceEvents.map(({ event, atUs }, index) => ({ ...event, atUs, tick, sequence: state.events.length + index }));
  next = { ...next, events: appended.length ? [...state.events, ...appended] : state.events };
  return reconcilePitBoxes(next);
}
