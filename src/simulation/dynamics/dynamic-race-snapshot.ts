import { RC6C_VERSION, type DynamicRaceHeat } from "./dynamic-race-heat.ts";
import { FINAL_ENGINE_VERSION } from "./final-engine.ts";
import { loadPhysicalPitSnapshot, PHYSICAL_PIT_SNAPSHOT_FORMAT, savePhysicalPitHeat } from "./physical-pit-snapshot.ts";

export const DYNAMIC_RACE_SNAPSHOT_FORMAT = "pitwall-experimental-dynamic-race-snapshot-1";
const bytes = (format: string, raw: string) => new TextEncoder().encode(`${format}\n${raw}`);
const limit = 10_000_000;
export type SignedDynamicRaceSnapshot = { format: typeof DYNAMIC_RACE_SNAPSHOT_FORMAT; raw: string; signature: Uint8Array<ArrayBuffer> };

export function saveDynamicRaceHeat(run: DynamicRaceHeat) {
  return JSON.stringify({ version: run.dynamicRace, policy: run.eventPolicy, route: run.scRoute, fixture: run.fixture,
    seed: run.seed, schedule: run.schedule, authority: run.authority, safetyCar: run.safetyCar, condition: run.condition,
    restartLines: run.restartLines, driverTiming: run.driverTiming, decisions: run.decisions,
    ...(run.overtakeTiming && { overtakeTiming: run.overtakeTiming }), pit: savePhysicalPitHeat(run) });
}

export async function signDynamicRaceSnapshot(run: DynamicRaceHeat, key: CryptoKey): Promise<SignedDynamicRaceSnapshot> {
  const raw = saveDynamicRaceHeat(run);
  if (raw.length > limit) throw new Error("Dynamic race snapshot exceeds size limit");
  return { format: DYNAMIC_RACE_SNAPSHOT_FORMAT, raw,
    signature: new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes(DYNAMIC_RACE_SNAPSHOT_FORMAT, raw))) };
}

export async function loadDynamicRaceSnapshot(initial: DynamicRaceHeat, snapshot: SignedDynamicRaceSnapshot, key: CryptoKey): Promise<DynamicRaceHeat> {
  if (snapshot.format !== DYNAMIC_RACE_SNAPSHOT_FORMAT || typeof snapshot.raw !== "string" || snapshot.raw.length > limit ||
    !(snapshot.signature instanceof Uint8Array) || snapshot.signature.length !== 32 ||
    !await crypto.subtle.verify("HMAC", key, snapshot.signature, bytes(snapshot.format, snapshot.raw))) throw new Error("Invalid dynamic race snapshot signature");
  const data = JSON.parse(snapshot.raw);
  if (data.version === RC6C_VERSION && initial.dynamicRace === FINAL_ENGINE_VERSION)
    throw new Error("This checkpoint uses RC.6C. Select RC.6C · Archive in the Garage, or use the original preview for an earlier RC.6C build.");
  if (data.version !== initial.dynamicRace || data.policy !== initial.eventPolicy || data.route !== initial.scRoute ||
    data.fixture !== initial.fixture || data.seed !== initial.seed || JSON.stringify(data.schedule) !== JSON.stringify(initial.schedule) ||
    typeof data.pit !== "string" || !!data.overtakeTiming !== !!initial.overtakeTiming ||
    (data.overtakeTiming && data.overtakeTiming.drivers?.length !== initial.overtakeTiming?.drivers.length))
    throw new Error("Dynamic race checkpoint belongs to a different scenario");
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes(PHYSICAL_PIT_SNAPSHOT_FORMAT, data.pit)));
  const pit = await loadPhysicalPitSnapshot(initial, { format: PHYSICAL_PIT_SNAPSHOT_FORMAT, raw: data.pit, signature }, key);
  const run: DynamicRaceHeat = { ...initial, ...pit, authority: data.authority, safetyCar: data.safetyCar, condition: data.condition,
    restartLines: data.restartLines, driverTiming: data.driverTiming, decisions: data.decisions,
    ...(data.overtakeTiming && { overtakeTiming: data.overtakeTiming }) };
  if (saveDynamicRaceHeat(run) !== snapshot.raw) throw new Error("Noncanonical dynamic race snapshot");
  return run;
}
