import { MAX_SAVE_BYTES, parseRaceSave, scenarioFromRaceSave, validateParsedRaceSave, type RaceSave } from "../persistence/race-save.ts";
import { stableJson } from "../strategy-lab/comparison-config.ts";
import type { StrategyScenario } from "../../domain/strategy.ts";

/** RaceSave owns ALL replay inputs and checkpoint evidence. No second copy of
 * commands, seeds, completion or setup. Explicit model context is cross-checked. */
export interface ReplayRecord {
  readonly kind: "pitwall-race-replay";
  readonly schemaVersion: 1;
  readonly source: RaceSave;
  readonly modelContext: {
    readonly eventManifest: NonNullable<StrategyScenario["raceControlModel"]>["manifest"];
    readonly racecraftPolicyVersion: string | number | null;
    readonly dynamicManifest?: NonNullable<StrategyScenario["dynamicModel"]>["manifest"];
  };
}
export const MAX_REPLAY_BYTES = MAX_SAVE_BYTES + 128 * 1024;
export function createReplayRecord(source: RaceSave): ReplayRecord {
  return fromValidatedSave(parseRaceSave(JSON.stringify(source)));
}
function fromValidatedSave(source: RaceSave): ReplayRecord {
  const scenario = scenarioFromRaceSave(source);
  return { kind: "pitwall-race-replay", schemaVersion: 1, source,
    modelContext: { eventManifest: scenario.raceControlModel?.manifest ?? [],
      racecraftPolicyVersion: scenario.racecraftPolicy?.version ?? null,
      ...(scenario.dynamicModel ? { dynamicManifest: scenario.dynamicModel.manifest } : {}) } };
}
export function serializeReplayRecord(record: ReplayRecord): string { return stableJson(record); }
/** Parsing validates inputs. The controller MUST reconstruct and compare the
 * complete checkpoint before exposing any imported race or timeline. */
export function parseReplayRecord(json: string): ReplayRecord {
  if (json.length > MAX_REPLAY_BYTES) throw new Error("Replay exceeds size limit");
  const bytes = new TextEncoder().encode(json).length;
  if (bytes > MAX_REPLAY_BYTES) throw new Error("Replay exceeds size limit");
  const value: unknown = JSON.parse(json);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a replay object");
  const raw = value as Record<string, unknown>;
  if (raw.kind === "pitwall-race-save") return fromValidatedSave(validateParsedRaceSave(raw, bytes));
  if (raw.kind !== "pitwall-race-replay" || raw.schemaVersion !== 1) throw new Error("Unsupported replay schema version");
  if (Object.keys(raw).sort().join() !== "kind,modelContext,schemaVersion,source") throw new Error("Unexpected replay properties");
  const sourceBytes = new TextEncoder().encode(JSON.stringify(raw.source)).length;
  const expected = fromValidatedSave(validateParsedRaceSave(raw.source, sourceBytes));
  if (stableJson(raw.modelContext) !== stableJson(expected.modelContext)) throw new Error("Incompatible event manifest or AI policy version");
  return expected;
}
