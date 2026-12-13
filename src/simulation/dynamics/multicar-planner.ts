import {
  lateral, longitudinalPad, MAX_LATERAL_SPEED, paceTarget, PLANNING_TICKS, poseAt, rollout, sectionIndex,
  shiftedStop, station, TICKS_PER_SECOND,
  type MotionPath, type PlannerPace, type PlannerPose, type PlannerVehicle, type Prediction, type RoadSection,
  LATERAL_PAD_MM, tacticalTargets,
} from "./planner-motion.ts";
import { sweptOverlapEntry } from "./planner-sweep.ts";

export const MULTICAR_PLANNER_VERSION = "frenet-multicar-1.0.0";
const MAX_TICKS = 2000;
const PACE_MODES = ["PUSH", "BALANCED", "MANAGE"] as const;

export interface PlannerScenario {
  readonly road: readonly RoadSection[];
  readonly vehicles: readonly PlannerVehicle[];
}

export interface PlannerCommand {
  readonly slot: number;
  readonly pace: PlannerPace;
}

export interface ClearedPass {
  readonly tick: number;
  readonly passingSlot: number;
  readonly passedSlot: number;
}

export interface PlannerState {
  readonly tick: number;
  readonly fleet: readonly PlannerPose[];
  readonly paces: readonly PlannerPace[];
  readonly bank: readonly MotionPath[];
  readonly defenseUsed: readonly boolean[];
  readonly clearOrder: readonly number[]; // last disjoint order per pair
  readonly passes: readonly ClearedPass[];
}

export interface PlannerRun {
  readonly version: typeof MULTICAR_PLANNER_VERSION;
  readonly scenario: PlannerScenario;
  readonly tailEnd: number;
  readonly state: PlannerState;
  readonly journal: readonly { readonly tick: number; readonly commands: readonly PlannerCommand[] }[];
}

export interface PlannerMetrics {
  readonly now: () => number;
  predictionMs: number;
  candidateMs: number;
  sweptMs: number;
  pairChecks: number;
  sweptIntervals: number;
  roadRejections: number;
  conflictRejections: number;
  trajectoryBuffers: number;
  trajectoryBytes: number;
}

export function createPlannerMetrics(now: () => number): PlannerMetrics {
  return { now, predictionMs: 0, candidateMs: 0, sweptMs: 0, pairChecks: 0, sweptIntervals: 0,
    roadRejections: 0, conflictRejections: 0, trajectoryBuffers: 0, trajectoryBytes: 0 };
}

const valid = (n: unknown, low: number, high: number): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= low && n <= high;

const lateralPad = (a: PlannerVehicle, b: PlannerVehicle) => Math.ceil((a.widthMm + b.widthMm) / 2) + LATERAL_PAD_MM;

function conflict(a: Prediction, b: Prediction, last: number, metrics?: PlannerMetrics): boolean {
  if (metrics) metrics.pairChecks++;
  const halfS = longitudinalPad(a.vehicle, b.vehicle);
  const halfD = lateralPad(a.vehicle, b.vehicle);
  const p = a.path, q = b.path;
  if (last > 1 && (p.toMm + halfS < q.fromMm || q.toMm + halfS < p.fromMm ||
    p.maxLateralMm + halfD < q.minLateralMm || q.maxLateralMm + halfD < p.minLateralMm)) return false;
  let ds = station(p, 0) - station(q, 0), dd = lateral(p, 0) - lateral(q, 0);
  for (let t = 1; t <= last; t++) {
    const nextS = station(p, t) - station(q, t);
    const nextD = lateral(p, t) - lateral(q, t);
    if (metrics) metrics.sweptIntervals++;
    if (sweptOverlapEntry(ds, nextS, dd, nextD, halfS, halfD) !== null) return true;
    ds = nextS; dd = nextD;
  }
  return false;
}

function compatible(candidate: Prediction, bank: readonly Prediction[], last: number, metrics?: PlannerMetrics) {
  const started = metrics?.now() ?? 0;
  const safe = bank.every(other => other.vehicle.slot === candidate.vehicle.slot || !conflict(candidate, other, last, metrics));
  if (metrics) metrics.sweptMs += metrics.now() - started;
  return safe;
}

function recordBuffer(metrics: PlannerMetrics | undefined, path: MotionPath) {
  if (metrics) {
    metrics.trajectoryBuffers++;
    metrics.trajectoryBytes += path.points.byteLength;
  }
  return path;
}

function orderAt(a: PlannerPose, b: PlannerPose, clearance: number) {
  const gap = a.stationMm - b.stationMm;
  return Math.abs(gap) > clearance ? Math.sign(gap) : 0;
}

export function createPlannerRun(input: PlannerScenario): PlannerRun {
  if (!Array.isArray(input?.road) || input.road.length < 1 || input.road.length > 64 ||
    !Array.isArray(input.vehicles) || input.vehicles.length < 1 || input.vehicles.length > 22) {
    throw new Error("Invalid planner field or road");
  }
  const road = input.road.map((section, i) => {
    if (!valid(section.startMm, 0, 10_000_000_000) ||
      (i === 0 ? section.startMm !== 0 : section.startMm <= input.road[i - 1].startMm) ||
      !valid(section.halfWidthMm, 1000, 20_000) || !valid(section.speedLimitMmps, 1000, 95_000) ||
      (section.inside !== 1 && section.inside !== -1)) throw new Error("Invalid planner road section");
    return Object.freeze({ startMm: section.startMm, halfWidthMm: section.halfWidthMm,
      speedLimitMmps: section.speedLimitMmps, inside: section.inside });
  });
  const vehicles = [...input.vehicles].sort((a, b) => a.slot - b.slot).map((v, i, sorted) => {
    const p = v.initial;
    if (!valid(v.slot, 1, 1000) || (i > 0 && sorted[i - 1].slot === v.slot) || !p ||
      !valid(p.stationMm, 0, 10_000_000_000) || !valid(p.lateralMm, -20_000, 20_000) ||
      !valid(p.speedMmps, 0, 95_000) || !valid(p.lateralMmps, -MAX_LATERAL_SPEED, MAX_LATERAL_SPEED) ||
      Math.abs(p.lateralMmps) > p.speedMmps / 5 ||
      !valid(v.cruiseMmps, 1200, 93_800) || !valid(v.brakeMmps2, 6000, 20_000) ||
      !valid(v.driveMmps2, 0, 12_000) || !valid(v.lengthMm, 1000, 6500) ||
      !valid(v.widthMm, 1000, 3000) || typeof v.canDefend !== "boolean" || !PACE_MODES.includes(v.pace)) {
      throw new Error("Invalid planner vehicle");
    }
    return Object.freeze({ slot: v.slot, initial: Object.freeze({ stationMm: p.stationMm, lateralMm: p.lateralMm,
      speedMmps: p.speedMmps, lateralMmps: p.lateralMmps }), pace: v.pace,
      cruiseMmps: v.cruiseMmps, driveMmps2: v.driveMmps2, brakeMmps2: v.brakeMmps2,
      lengthMm: v.lengthMm, widthMm: v.widthMm, canDefend: v.canDefend });
  });
  const scenario = Object.freeze({ road: Object.freeze(road), vehicles: Object.freeze(vehicles) });
  const highestSpeed = Math.min(Math.max(...road.map(s => s.speedLimitMmps)),
    Math.max(...vehicles.map(v => Math.max(v.initial.speedMmps, paceTarget(v, "PUSH")))));
  const lowestBrakeDelta = Math.min(...vehicles.map(v => Math.floor(v.brakeMmps2 / TICKS_PER_SECOND)));
  const tailEnd = PLANNING_TICKS + Math.max(5, Math.ceil(highestSpeed / lowestBrakeDelta));
  const fleet = vehicles.map(v => v.initial);
  const clearOrder: number[] = [];
  for (let i = 0; i < fleet.length; i++) {
    for (let j = i + 1; j < fleet.length; j++) clearOrder.push(orderAt(fleet[i], fleet[j], longitudinalPad(vehicles[i], vehicles[j])));
  }
  return { version: MULTICAR_PLANNER_VERSION, scenario, tailEnd, journal: [],
    state: { tick: 0, fleet, paces: vehicles.map(v => v.pace), bank: [],
      defenseUsed: vehicles.map(() => false), clearOrder, passes: [] } };
}

/** A single immutable round of shadow predictions. Prune only a car farther
 * than a worst-case 95 m/s closing distance over the entire stop horizon. */
function nearby(s: number, bank: readonly Prediction[], slot: number, tail: number) {
  return bank.filter(other => other.vehicle.slot !== slot &&
    Math.abs(other.path.fromMm - s) <= tail * 9500 + 6500);
}

function attackContext(pose: PlannerPose, prediction: Prediction, neighbours: readonly Prediction[]) {
  let ahead = false;
  let rear: Prediction | undefined;
  for (const other of neighbours) {
    const distance = other.path.fromMm - pose.stationMm;
    const delta = prediction.path.points[2] - other.path.points[2];
    if (distance > 0 && distance < 65_000 && (delta > 300 || prediction.path.score - other.path.score > 1400)) {
      ahead = true;
    }
    if (distance < -longitudinalPad(prediction.vehicle, other.vehicle) && distance > -34_000 &&
      delta < -850 && (!rear || other.path.fromMm > rear.path.fromMm)) rear = other;
  }
  return { ahead, rear };
}

export function advancePlanner(run: PlannerRun, commands: readonly PlannerCommand[] = [], metrics?: PlannerMetrics): PlannerRun {
  const { state, tailEnd, scenario: { vehicles, road } } = run;
  if (state.tick >= MAX_TICKS) throw new Error("Experimental planner tick limit");
  const paces = [...state.paces];
  const seen = new Set<number>();
  for (const { slot, pace } of commands) {
    const i = vehicles.findIndex(v => v.slot === slot);
    if (i < 0 || seen.has(slot) || !PACE_MODES.includes(pace)) throw new Error("Invalid planner command");
    paces[i] = pace;
    seen.add(slot);
  }
  const predictedAt = metrics?.now() ?? 0;
  const nominal = vehicles.map((vehicle, i): Prediction => ({ vehicle, path: recordBuffer(metrics, rollout(
    road, vehicle, state.fleet[i], paces[i],
    { intent: "follow", targetMm: state.bank[i]?.targetMm ?? state.fleet[i].lateralMm }, tailEnd, [],
  )) }));
  const bank = vehicles.map((vehicle, i): Prediction => ({ vehicle, path: recordBuffer(metrics, state.bank[i]
    ? shiftedStop(state.bank[i])
    : rollout(road, vehicle, state.fleet[i], paces[i], { intent: "yield", targetMm: state.fleet[i].lateralMm },
      tailEnd, [], true)) }));
  const local = nominal.map(({ vehicle, path }) => nearby(path.fromMm, nominal, vehicle.slot, tailEnd));
  if (metrics) metrics.predictionMs += metrics.now() - predictedAt;
  if (state.tick === 0 && bank.some(item => !item.path.roadLegal || !compatible(item, bank, tailEnd, metrics))) {
    throw new Error("No jointly safe braking continuation for initial field");
  }

  const generatedAt = metrics?.now() ?? 0;
  const contexts = nominal.map((prediction, i) => attackContext(state.fleet[i], prediction, local[i]));
  const options = vehicles.map((vehicle, i) => {
    const pose = state.fleet[i];
    const prior = state.bank[i];
    return tacticalTargets(pose, road[sectionIndex(road, pose.stationMm)], prior?.targetMm ?? pose.lateralMm,
      prior !== undefined && ((prior.intent === "attack-left" || prior.intent === "attack-right") || prior.targetMm !== 0),
      vehicle.canDefend && !state.defenseUsed[i] && contexts[i].rear !== undefined)
      .map(action => recordBuffer(metrics, rollout(road, vehicle, pose, paces[i], action, tailEnd, local[i])));
  });
  if (metrics) metrics.candidateMs += metrics.now() - generatedAt;

  // Synchronous SGTP-inspired response: each car evaluates the same nominal
  // bank. These responses inform ranking but are never committed as a group.
  const response = vehicles.map((vehicle, i) => {
    const choose = options[i].filter(path => path.roadLegal).sort((a, b) => b.score - a.score);
    return choose.find(path => compatible({ vehicle, path }, local[i], PLANNING_TICKS, metrics)) ?? bank[i].path;
  });
  const defenseUsed = contexts.map((context, i) => context.rear !== undefined && state.defenseUsed[i]);
  // Fixed forward-to-back arbitration lets a leader leave its stopped
  // fallback before a follower plans to occupy the released space.
  const priority = vehicles.map((_, i) => i).sort((a, b) =>
    state.fleet[b].stationMm - state.fleet[a].stationMm || vehicles[a].slot - vehicles[b].slot);
  for (const i of priority) {
    const vehicle = vehicles[i];
    const context = contexts[i];
    const defenderIndex = context.rear === undefined ? -1 : vehicles.findIndex(v => v.slot === context.rear!.vehicle.slot);
    const chaseLane = defenderIndex < 0 ? 0 : lateral(response[defenderIndex], 9);
    const ranked = options[i].map((path, order) => {
      const attack = path.intent === "attack-left" || path.intent === "attack-right";
      const defend = path.intent === "defend-inside" || path.intent === "defend-outside";
      const continuity = path.targetMm === state.bank[i]?.targetMm ? (defenseUsed[i] ? 4000 : 700) : 0;
      const cover = defend ? Math.max(0, 5400 - Math.abs(path.targetMm - chaseLane)) : 0;
      const score = path.score + continuity + cover - Math.abs(path.targetMm) * .25 -
        (attack && !context.ahead ? 7000 : 0);
      return { path, score, order, defend };
    }).sort((a, b) => b.score - a.score || a.order - b.order);
    for (const option of ranked) {
      if (!option.path.roadLegal) {
        if (metrics) metrics.roadRejections++;
        continue;
      }
      const candidate = { vehicle, path: option.path };
      if (!compatible(candidate, bank, tailEnd, metrics)) {
        if (metrics) metrics.conflictRejections++;
        continue;
      }
      bank[i] = candidate;
      if (option.defend) defenseUsed[i] = true;
      break;
    }
  }
  if (bank.some(item => !compatible(item, bank, 1, metrics))) throw new Error("Unsafe planner commit");

  const fleet = bank.map(item => poseAt(item.path, 1));
  const clearOrder = [...state.clearOrder];
  const passes = [...state.passes];
  let pair = 0;
  for (let i = 0; i < fleet.length; i++) {
    for (let j = i + 1; j < fleet.length; j++, pair++) {
      const next = orderAt(fleet[i], fleet[j], longitudinalPad(vehicles[i], vehicles[j]));
      if (!next) continue;
      if (clearOrder[pair] && clearOrder[pair] !== next) {
        passes.push({ tick: state.tick + 1, passingSlot: vehicles[next > 0 ? i : j].slot,
          passedSlot: vehicles[next > 0 ? j : i].slot });
      }
      clearOrder[pair] = next;
    }
  }
  const tick = state.tick + 1;
  const journal = commands.length
    ? [...run.journal, { tick, commands: commands.map(({ slot, pace }) => ({ slot, pace })) }]
    : run.journal;
  return { ...run, journal, state: { tick, fleet, paces, bank: bank.map(item => item.path), defenseUsed, clearOrder, passes } };
}

function plainState(state: PlannerState) {
  return { ...state, bank: state.bank.map(path => ({ ...path, points: Array.from(path.points) })) };
}

export function savePlannerCheckpoint(run: PlannerRun): string {
  return JSON.stringify({ version: run.version, scenario: run.scenario, journal: run.journal, state: plainState(run.state) });
}

/** Verify every authoritative field and the braking bank through journal replay. */
export function restorePlannerCheckpoint(json: string): PlannerRun {
  if (json.length > 3_000_000) throw new Error("Experimental checkpoint exceeds size limit");
  const data = JSON.parse(json);
  if (data?.version !== MULTICAR_PLANNER_VERSION || !valid(data.state?.tick, 0, MAX_TICKS) ||
    !Array.isArray(data.journal) || data.journal.length > data.state.tick) throw new Error("Invalid planner checkpoint");
  let run = createPlannerRun(data.scenario);
  let journalIndex = 0;
  for (let tick = 1; tick <= data.state.tick; tick++) {
    const entry = data.journal[journalIndex];
    const commands = entry?.tick === tick ? data.journal[journalIndex++].commands : [];
    if (!Array.isArray(commands) || commands.length > run.scenario.vehicles.length) throw new Error("Invalid planner journal");
    run = advancePlanner(run, commands);
  }
  if (journalIndex !== data.journal.length || savePlannerCheckpoint(run) !== JSON.stringify(data)) {
    throw new Error("Planner checkpoint mismatch");
  }
  return run;
}
