import { hydrateVerifiedPaceRecord } from "./pace-snapshot.ts";
import { advanceTyreHeat, replayTyreInputs, saveTyreHeat, TYRE_HEAT_VERSION, type TyreHeat } from "./tyre-heat.ts";
import type { PaceRecord, PaceReplay } from "./pace-heat.ts";

export const TYRE_SNAPSHOT_FORMAT = "pitwall-experimental-tyre-snapshot-1";
const LIMIT = 4_000_000;
const encoder = new TextEncoder();
const bytes = (raw: string) => encoder.encode(TYRE_SNAPSHOT_FORMAT + "\n" + raw);
export interface SignedTyreSnapshot {
  readonly format: typeof TYRE_SNAPSHOT_FORMAT;
  readonly raw: string;
  readonly signature: Uint8Array<ArrayBuffer>;
}

type TyreRecord = { version: string; config: TyreHeat["config"]; tyres: TyreHeat["tyres"]; pace: PaceRecord };

function readRecord(initial: TyreHeat, raw: string): TyreRecord {
  if (typeof raw !== "string" || raw.length > LIMIT) throw new Error("Invalid tyre checkpoint size");
  const data = JSON.parse(raw) as TyreRecord;
  if (data?.version !== TYRE_HEAT_VERSION || JSON.stringify(data.config) !== JSON.stringify(initial.config) ||
    data.tyres?.length !== initial.tyres.length || !data.pace) throw new Error("Incompatible tyre checkpoint");
  return data;
}

export async function signTyreSnapshot(run: TyreHeat, key: CryptoKey): Promise<SignedTyreSnapshot> {
  const raw = saveTyreHeat(run);
  if (raw.length > LIMIT) throw new Error("Tyre checkpoint exceeds size limit");
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes(raw)));
  return { format: TYRE_SNAPSHOT_FORMAT, raw, signature };
}

export async function loadTyreSnapshot(initial: TyreHeat, snapshot: SignedTyreSnapshot, key: CryptoKey): Promise<TyreHeat> {
  if (snapshot?.format !== TYRE_SNAPSHOT_FORMAT || typeof snapshot.raw !== "string" || snapshot.raw.length > LIMIT ||
    !(snapshot.signature instanceof Uint8Array) || snapshot.signature.length !== 32 ||
    !await crypto.subtle.verify("HMAC", key, snapshot.signature, bytes(snapshot.raw))) throw new Error("Tyre checkpoint integrity check failed");
  const data = readRecord(initial, snapshot.raw);
  const pace = hydrateVerifiedPaceRecord(initial.pace, JSON.stringify(data.pace));
  const restored = { ...initial, pace, tyres: data.tyres };
  if (saveTyreHeat(restored) !== snapshot.raw) throw new Error("Noncanonical tyre checkpoint");
  return restored;
}

export function restoreTyreByReplay(initial: TyreHeat, raw: string) {
  const data = readRecord(initial, raw);
  const source: PaceReplay = { journal: data.pace.journal, endTick: data.pace.exit.state.heat.tick };
  if (!Number.isSafeInteger(source.endTick) || source.endTick < 0 || source.endTick > 60_000 ||
    !Array.isArray(source.journal) || source.journal.length > 4096) throw new Error("Invalid tyre replay journal");
  let run = replayTyreInputs(initial, source);
  while (run.pace.core.heat.tick < source.endTick) {
    const next = advanceTyreHeat(run);
    if (next === run) throw new Error("Tyre replay extends past finish");
    run = replayTyreInputs(next, source);
  }
  if (saveTyreHeat(run) !== raw) throw new Error("Tyre replay mismatch");
  return run;
}
