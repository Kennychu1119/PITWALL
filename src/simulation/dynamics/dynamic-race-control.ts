import type { HeatPose } from "./heat-motion.ts";
import type { HeatSetup } from "./physical-heat.ts";

export const INCIDENT_POLICY = "synthetic-monza-incidents-1.0.0";
export const EVENT_FIXTURES = ["seeded", "green", "yellow", "vsc", "safety-car", "double-stack", "restart", "retirement", "escalation"] as const;
export type EventFixture = typeof EVENT_FIXTURES[number];
export type Phase = "GREEN" | "VSC_DEPLOYED" | "VSC_ACTIVE" | "VSC_ENDING" |
  "SC_DEPLOYED" | "SC_FORMING" | "SC_ACTIVE" | "SC_ENDING" | "RESTART";
type Region = { readonly fromMm: number; readonly toMm: number };
export type RaceIncident = {
  readonly id: string;
  readonly tick: number;
  readonly duration: number;
  readonly response: "YELLOW" | "DOUBLE_YELLOW" | "VSC" | "SC";
  readonly region?: Region;
  readonly driverId?: string;
  readonly severity?: "derate" | "withdraw";
};
export type RaceMessage = { readonly tick: number; readonly text: string };
export interface RaceAuthority {
  readonly phase: Phase;
  readonly since: number;
  readonly eventId: string | null;
  readonly clearAt: number;
  readonly restartAt: number | null;
  readonly pickupId: string | null;
  readonly flags: readonly RaceIncident[];
  readonly history: readonly RaceMessage[];
}

export const INITIAL_AUTHORITY: RaceAuthority = { phase: "GREEN", since: 0, eventId: null, clearAt: 0,
  restartAt: null, pickupId: null, flags: [], history: [] };

export const wrap = (s: number, lap: number) => ((s % lap) + lap) % lap;
export function contains(region: Region, station: number, lap: number, preview = 0) {
  const span = wrap(region.toMm - region.fromMm, lap);
  const progress = wrap(station - region.fromMm, lap);
  return progress < span || lap - progress <= preview;
}

export function incidentManifest(setup: HeatSetup, fixture: EventFixture, seed = setup.seed): readonly RaceIncident[] {
  const make = (id: string, tick: number, response: RaceIncident["response"], duration: number,
    details?: Pick<RaceIncident, "region" | "driverId" | "severity">): RaceIncident => ({ id, tick, response, duration, ...details });
  const yellow = make("flag", 480, "YELLOW", 420, { region: { fromMm: 1_450_000, toMm: 2_180_000 } });
  const vsc = make("vsc", 1345, "VSC", 465);
  const sc = make("safety-car", 760, "SC", 450);
  const retire = make("reliability", 970, "DOUBLE_YELLOW", 170, {
    driverId: setup.vehicles[Math.min(4, setup.vehicles.length - 1)].id, severity: "withdraw",
  });
  switch (fixture) {
    case "green": return [];
    case "yellow": return [yellow];
    case "vsc": return [vsc];
    case "safety-car": case "double-stack": case "restart": return [sc];
    case "retirement": return [retire];
    case "escalation": return [yellow, make("escalation-vsc", 590, "VSC", 350), sc, { ...retire, tick: 2350 }];
  }
  let word = (seed ^ 0x94a27eb9) >>> 0 || 1;
  const draw = () => { word ^= word << 13; word ^= word >>> 17; word ^= word << 5; return (word >>> 0) / 4294967296; };
  if (draw() >= .52) return [];
  const driverId = setup.vehicles[Math.floor(draw() * setup.vehicles.length)].id;
  const tick = 740 + Math.floor(draw() * Math.max(600, (setup.laps - 3) * 950));
  const roll = draw();
  const response = roll < .50 ? "YELLOW" : roll < .85 ? "VSC" : "SC";
  const severity = draw() < .42 ? "withdraw" : "derate";
  return [make("seeded-1", tick, response, response === "VSC" ? 400 : response === "SC" ? 470 : 145, { driverId, severity })];
}

export const phaseLabel: Record<Phase, string> = {
  GREEN: "Green flag", VSC_DEPLOYED: "Virtual Safety Car deployed", VSC_ACTIVE: "Virtual Safety Car active",
  VSC_ENDING: "VSC ending", SC_DEPLOYED: "Safety Car deployed", SC_FORMING: "Forming Safety Car queue",
  SC_ACTIVE: "Safety Car active", SC_ENDING: "Safety Car in this lap", RESTART: "Restart pending · hold position to control line",
};

export function transition(state: RaceAuthority, phase: Phase, tick: number, details?: Partial<RaceAuthority>): RaceAuthority {
  return { ...state, ...details, phase, since: tick, history: [...state.history, { tick, text: phaseLabel[phase] }] };
}

export function raceCap(state: RaceAuthority, pose: HeatPose, lap: number) {
  const { phase } = state;
  let target = phase.startsWith("VSC") ? 37 : phase.startsWith("SC") ? 47 : phase === "RESTART" ? 52 : Infinity;
  for (const flag of state.flags) {
    const region = flag.region!;
    const speed = flag.response === "DOUBLE_YELLOW" ? 25 : 36;
    const before = contains(region, pose.sMm, lap) ? 0 : wrap(region.fromMm - pose.sMm, lap);
    target = Math.min(target, Math.sqrt(speed * speed + 8 * before / 1000));
  }
  return target;
}

export function pitAccess(phase: Phase) {
  return { entryOpen: phase !== "SC_DEPLOYED", exitOpen: phase !== "RESTART" };
}

