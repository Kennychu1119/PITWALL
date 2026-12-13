import { loadHybridRecoverySnapshot, saveHybridRecoveryHeat, HYBRID_RECOVERY_SNAPSHOT_FORMAT } from "./hybrid-recovery-snapshot.ts";
import type { PhysicalPitHeat } from "./physical-pit-heat.ts";

export const PHYSICAL_PIT_SNAPSHOT_FORMAT = "pitwall-experimental-physical-pit-snapshot-1";
const limit = 8_000_000;
const encoded = (format: string, raw: string) => new TextEncoder().encode(`${format}\n${raw}`);
export type SignedPhysicalPitSnapshot = { format: typeof PHYSICAL_PIT_SNAPSHOT_FORMAT; raw: string; signature: Uint8Array<ArrayBuffer> };

export function savePhysicalPitHeat(run: PhysicalPitHeat) {
  return JSON.stringify({ version: run.physicalPit, route: run.routeVersion, base: saveHybridRecoveryHeat(run),
    pit: run.pit, pitJournal: run.pitJournal, pitConsumed: run.pitConsumed, pitAi: run.pitAi });
}

export async function signPhysicalPitSnapshot(run: PhysicalPitHeat, key: CryptoKey): Promise<SignedPhysicalPitSnapshot> {
  const raw = savePhysicalPitHeat(run);
  if (raw.length > limit) throw new Error("Physical pit snapshot exceeds size limit");
  return { format: PHYSICAL_PIT_SNAPSHOT_FORMAT, raw,
    signature: new Uint8Array(await crypto.subtle.sign("HMAC", key, encoded(PHYSICAL_PIT_SNAPSHOT_FORMAT, raw))) };
}

export async function loadPhysicalPitSnapshot(initial: PhysicalPitHeat, snapshot: SignedPhysicalPitSnapshot, key: CryptoKey): Promise<PhysicalPitHeat> {
  if (snapshot.format !== PHYSICAL_PIT_SNAPSHOT_FORMAT || typeof snapshot.raw !== "string" || snapshot.raw.length > limit ||
    !(snapshot.signature instanceof Uint8Array) || snapshot.signature.length !== 32 ||
    !await crypto.subtle.verify("HMAC", key, snapshot.signature, encoded(snapshot.format, snapshot.raw))) throw new Error("Invalid physical pit snapshot signature");
  const data = JSON.parse(snapshot.raw);
  if (data.version !== initial.physicalPit || data.route !== initial.routeVersion || data.pitAi !== initial.pitAi ||
    !Array.isArray(data.pit) || data.pit.length !== initial.pit.length || typeof data.base !== "string") throw new Error("Incompatible physical pit snapshot");
  // The outer signature authenticated this exact nested record. Use the existing
  // direct loader to restore its canonical plans and shared lease references.
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoded(HYBRID_RECOVERY_SNAPSHOT_FORMAT, data.base)));
  const base = await loadHybridRecoverySnapshot(initial, { format: HYBRID_RECOVERY_SNAPSHOT_FORMAT, raw: data.base, signature }, key);
  const run = { ...initial, ...base, pit: data.pit, pitJournal: data.pitJournal, pitConsumed: data.pitConsumed };
  if (savePhysicalPitHeat(run) !== snapshot.raw) throw new Error("Noncanonical physical pit snapshot");
  return run;
}
