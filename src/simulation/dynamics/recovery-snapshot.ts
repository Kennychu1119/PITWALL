import { EXIT_HEAT_VERSION, type ExitHeat } from "./exit-heat.ts";
import { prepareHeatRoad, type HeatRoad } from "./heat-motion.ts";
import { OFFLINE_RECOVERY_VERSION, saveOfflineRecoveryHeat, type OfflineRecoveryHeat } from "./offline-recovery-heat.ts";
import { PHYSICAL_HEAT_VERSION, type PhysicalHeat } from "./physical-heat.ts";
import type { PhysicalTrack } from "./physical-track.ts";
import { RACECRAFT_HEAT_VERSION } from "./racecraft-heat.ts";

export const RECOVERY_SNAPSHOT_FORMAT = "pitwall-experimental-recovery-snapshot-1";
const LIMIT = 2_000_000;
const roads = new WeakMap<PhysicalTrack, HeatRoad>();
const encoder = new TextEncoder();

export interface SignedRecoverySnapshot {
  readonly format: typeof RECOVERY_SNAPSHOT_FORMAT;
  readonly state: string;
  readonly signature: readonly number[];
}

export async function recoveryDigest(state: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(state))),
    byte => byte.toString(16).padStart(2, "0")).join("");
}

function signedBytes(state: string) {
  return encoder.encode(RECOVERY_SNAPSHOT_FORMAT + "\n" + state);
}

export async function signRecoverySnapshot(run: OfflineRecoveryHeat, key: CryptoKey): Promise<SignedRecoverySnapshot> {
  const state = saveOfflineRecoveryHeat(run);
  if (state.length > LIMIT) throw new Error("Recovery snapshot exceeds size limit");
  roads.set(run.core.heat.road.track, run.core.heat.road);
  const signature = Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, signedBytes(state))));
  return { format: RECOVERY_SNAPSHOT_FORMAT, state, signature };
}

type Serialized = {
  version: string;
  origin?: OfflineRecoveryHeat["origin"];
  recovery: OfflineRecoveryHeat["recovery"];
  exit: {
    version: string;
    state: {
      version: string;
      heat: Omit<PhysicalHeat, "road"> & { version: string; geometryHash: string };
      commitments: ExitHeat["commitments"];
    };
    leases: ExitHeat["leases"];
    waitingSince: ExitHeat["waitingSince"];
  };
};

export type SnapshotTimings = Record<"integrityMs" | "parseMs" | "identityMs" | "roadMs" | "hydrateMs" | "canonicalMs", number>;

async function verifiedState(track: PhysicalTrack, raw: string, verify: () => Promise<boolean>) {
  if (typeof raw !== "string" || raw.length > LIMIT) throw new Error("Invalid recovery snapshot size");
  const begin = performance.now();
  if (!await verify()) throw new Error("Recovery snapshot integrity check failed");
  const verified = performance.now();
  const data = JSON.parse(raw) as Serialized;
  const parsed = performance.now();
  const exit = data?.exit, physical = exit?.state?.heat, count = physical?.drivers?.length;
  if (data?.version !== OFFLINE_RECOVERY_VERSION || exit?.version !== EXIT_HEAT_VERSION ||
    exit.state?.version !== RACECRAFT_HEAT_VERSION || physical?.version !== PHYSICAL_HEAT_VERSION ||
    physical.geometryHash !== track.sha256 || !["monza", "suzuka", "silverstone"].includes(track.geometry.id) ||
    !Number.isSafeInteger(physical.tick) || physical.tick < 0 || physical.tick > 60_000 ||
    !Number.isInteger(count) || count < 1 || count > 22 || physical.setup?.vehicles?.length !== count ||
    physical.clear?.length !== count * (count - 1) / 2 || !Array.isArray(physical.events) ||
    exit.waitingSince?.length !== count || exit.state.commitments?.length !== count ||
    data.recovery?.length !== count || !Array.isArray(exit.leases)) {
    throw new Error("Incompatible recovery snapshot");
  }
  if (data.origin && (!["D", "F", "G"].includes(data.origin.model) || typeof data.origin.checkpoint !== "string")) {
    throw new Error("Incompatible recovery snapshot origin");
  }
  const identified = performance.now();
  let road = roads.get(track);
  if (!road) {
    road = prepareHeatRoad(track);
    roads.set(track, road);
  }
  const roadReady = performance.now();
  // The cancellation path uses object identity to remove the live lease.
  const recovery = data.recovery.map((entry, slot) => {
    if (entry?.phase !== "waiting" && entry?.phase !== "executing") return entry;
    const lease = exit.leases.find(candidate => candidate.owner === slot &&
      JSON.stringify(candidate) === JSON.stringify(entry.lease));
    if (!lease) throw new Error("Missing active recovery lease");
    return { ...entry, lease };
  });
  const run: OfflineRecoveryHeat = { model: OFFLINE_RECOVERY_VERSION, origin: data.origin, recovery, core: {
    model: EXIT_HEAT_VERSION, heat: { road, setup: physical.setup, tick: physical.tick,
      drivers: physical.drivers, clear: physical.clear, events: physical.events },
    commitments: exit.state.commitments, leases: exit.leases, waitingSince: exit.waitingSince,
  } };
  const hydrated = performance.now();
  if (saveOfflineRecoveryHeat(run) !== raw) throw new Error("Noncanonical recovery snapshot");
  const timings: SnapshotTimings = { integrityMs: verified - begin, parseMs: parsed - verified, identityMs: identified - parsed,
    roadMs: roadReady - identified, hydrateMs: hydrated - roadReady, canonicalMs: performance.now() - hydrated };
  return { run, timings };
}

// The expected digest comes from the application manifest or an independently
// verified replay. A self-declared checksum in a user file never grants trust.
export function restorePinnedRecoverySnapshot(track: PhysicalTrack, raw: string, expected: string) {
  return verifiedState(track, raw, async () => /^[a-f0-9]{64}$/.test(expected) && await recoveryDigest(raw) === expected);
}

export function restoreSignedRecoverySnapshot(track: PhysicalTrack, snapshot: SignedRecoverySnapshot, key: CryptoKey) {
  if (snapshot?.format !== RECOVERY_SNAPSHOT_FORMAT || !Array.isArray(snapshot.signature) ||
    snapshot.signature.length !== 32 || snapshot.signature.some(x => !Number.isInteger(x) || x < 0 || x > 255)) {
    throw new Error("Invalid recovery snapshot envelope");
  }
  return verifiedState(track, snapshot.state,
    () => crypto.subtle.verify("HMAC", key, new Uint8Array(snapshot.signature), signedBytes(snapshot.state)));
}
