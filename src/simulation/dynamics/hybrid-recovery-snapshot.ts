import { hydrateVerifiedHybridRecord, saveHybridHeat } from "./hybrid-heat.ts";
import { type HybridRecoveryHeat } from "./hybrid-recovery-heat.ts";

export const HYBRID_RECOVERY_SNAPSHOT_FORMAT = "pitwall-experimental-hybrid-recovery-snapshot-1";
const limit = 8_000_000;
const bytes = (raw: string) => new TextEncoder().encode(`${HYBRID_RECOVERY_SNAPSHOT_FORMAT}\n${raw}`);

export type SignedHybridRecoverySnapshot = {
  format: typeof HYBRID_RECOVERY_SNAPSHOT_FORMAT;
  raw: string;
  signature: Uint8Array<ArrayBuffer>;
};

export function saveHybridRecoveryHeat(run: HybridRecoveryHeat): string {
  return JSON.stringify({ version: run.hybridRecovery, hybrid: JSON.parse(saveHybridHeat(run)), recovery: run.recovery });
}

export async function signHybridRecoverySnapshot(run: HybridRecoveryHeat, key: CryptoKey): Promise<SignedHybridRecoverySnapshot> {
  const raw = saveHybridRecoveryHeat(run);
  if (raw.length > limit) throw new Error("Hybrid recovery checkpoint exceeds size limit");
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes(raw)));
  return { format: HYBRID_RECOVERY_SNAPSHOT_FORMAT, raw, signature };
}

export async function loadHybridRecoverySnapshot(initial: HybridRecoveryHeat, snapshot: SignedHybridRecoverySnapshot,
  key: CryptoKey): Promise<HybridRecoveryHeat> {
  if (snapshot.format !== HYBRID_RECOVERY_SNAPSHOT_FORMAT || typeof snapshot.raw !== "string" || snapshot.raw.length > limit ||
    !(snapshot.signature instanceof Uint8Array) || snapshot.signature.length !== 32 ||
    !await crypto.subtle.verify("HMAC", key, snapshot.signature, bytes(snapshot.raw))) {
    throw new Error("Hybrid recovery checkpoint integrity check failed");
  }
  const data = JSON.parse(snapshot.raw) as { version: string; hybrid: unknown; recovery: HybridRecoveryHeat["recovery"] };
  if (data.version !== initial.hybridRecovery || !Array.isArray(data.recovery) || data.recovery.length !== initial.recovery.length)
    throw new Error("Incompatible hybrid recovery checkpoint");
  const hybrid = hydrateVerifiedHybridRecord(initial, JSON.stringify(data.hybrid));
  const recovery = data.recovery.map((state, slot) => {
    if (state?.phase !== "waiting" && state?.phase !== "executing") return state;
    // The executor uses the same lease object when removing an invalidated merge.
    const lease = hybrid.pace.core.leases.find(candidate => candidate.owner === slot &&
      JSON.stringify(candidate) === JSON.stringify(state.lease));
    if (!lease) throw new Error("Hybrid recovery checkpoint is missing an active lease");
    return { ...state, lease };
  });
  const run = { ...hybrid, hybridRecovery: initial.hybridRecovery, recovery };
  if (saveHybridRecoveryHeat(run) !== snapshot.raw) throw new Error("Noncanonical hybrid recovery checkpoint");
  return run;
}
