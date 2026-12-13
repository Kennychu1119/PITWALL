import { EXIT_HEAT_VERSION } from "./exit-heat.ts";
import { PHYSICAL_HEAT_VERSION } from "./physical-heat.ts";
import { RACECRAFT_HEAT_VERSION } from "./racecraft-heat.ts";
import { readPaceRecord, savePaceHeat, type PaceHeat } from "./pace-heat.ts";
import { heatTickLimit } from "./heat-distance.ts";

export const PACE_SNAPSHOT_FORMAT = "pitwall-experimental-pace-snapshot-1";
const FORMAT = PACE_SNAPSHOT_FORMAT;
const encoder = new TextEncoder();
const bytes = (raw: string) => encoder.encode(FORMAT + "\n" + raw);

export interface SignedPaceSnapshot {
  readonly format: typeof FORMAT;
  readonly raw: string;
  readonly signature: Uint8Array<ArrayBuffer>;
}

export async function signPaceSnapshot(run: PaceHeat, key: CryptoKey): Promise<SignedPaceSnapshot> {
  const raw = savePaceHeat(run);
  if (raw.length > 4_000_000) throw new Error("Pace snapshot exceeds size limit");
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes(raw)));
  return { format: FORMAT, raw, signature };
}

export async function loadPaceSnapshot(initial: PaceHeat, snapshot: SignedPaceSnapshot, key: CryptoKey): Promise<PaceHeat> {
  if (snapshot?.format !== FORMAT || typeof snapshot.raw !== "string" || snapshot.raw.length > 4_000_000 ||
    !(snapshot.signature instanceof Uint8Array) || snapshot.signature.length !== 32 ||
    !await crypto.subtle.verify("HMAC", key, snapshot.signature, bytes(snapshot.raw))) {
    throw new Error("Pace snapshot integrity check failed");
  }
  return hydrateVerifiedPaceRecord(initial, snapshot.raw);
}

// The owning snapshot format must authenticate the bytes before calling this.
export function hydrateVerifiedPaceRecord(initial: PaceHeat, raw: string): PaceHeat {
  const { road, setup } = initial.core.heat;
  const data = readPaceRecord(road.track, raw, heatTickLimit(setup));
  const { exit } = data;
  const { tick, drivers, clear, events } = exit.state.heat;
  if (data.teamId !== initial.teamId || exit.version !== EXIT_HEAT_VERSION ||
    exit.state.version !== RACECRAFT_HEAT_VERSION || exit.state.heat.version !== PHYSICAL_HEAT_VERSION ||
    JSON.stringify(exit.state.heat.setup) !== JSON.stringify(setup)) throw new Error("Pace snapshot belongs to a different heat");
  const run: PaceHeat = { ...initial, controls: data.controls, journal: data.journal, pending: data.pending,
    core: { model: EXIT_HEAT_VERSION, heat: { road, setup, tick, drivers, clear, events },
      commitments: exit.state.commitments, leases: exit.leases, waitingSince: exit.waitingSince } };
  if (savePaceHeat(run) !== raw) throw new Error("Noncanonical pace snapshot");
  return run;
}
