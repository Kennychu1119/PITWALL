import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readPhysicalTrack } from "../src/simulation/dynamics/physical-track.ts";
import { advanceDynamicRaceHeat, createDynamicRaceHeat, dynamicClassification, dynamicTelemetry, RC6C_VERSION } from "../src/simulation/dynamics/dynamic-race-heat.ts";
import { FINAL_ENGINE_VERSION } from "../src/simulation/dynamics/final-engine.ts";
import { loadDynamicRaceSnapshot, saveDynamicRaceHeat, signDynamicRaceSnapshot } from "../src/simulation/dynamics/dynamic-race-snapshot.ts";

for (const [circuit, fixture] of [["monza", "0"], ["silverstone", "6"], ["suzuka", "4"]]) {
  test(`PITWALL 1.0 shares qualified race behavior and isolates its checkpoints at ${circuit}`, async () => {
    const track = await readPhysicalTrack(readFileSync(`qa/phase-5d2b1/geometry/${circuit}.json`, "utf8"));
    const { setup } = JSON.parse(readFileSync(`qa/phase-5d2i/race-${fixture}.json`, "utf8"));
    const initial = version => createDynamicRaceHeat(track, setup, "f1-team-ferrari", "seeded", {}, 2026, version);
    const start = initial(FINAL_ENGINE_VERSION);
    const archiveStart = initial(RC6C_VERSION);
    let current = start, archive = archiveStart;
    for (let tick = 0; tick < 1600; tick++) {
      current = advanceDynamicRaceHeat(current);
      archive = advanceDynamicRaceHeat(archive);
    }
    assert.deepEqual(dynamicClassification(current), dynamicClassification(archive));
    assert.deepEqual(dynamicTelemetry(current), dynamicTelemetry(archive));
    assert.equal(saveDynamicRaceHeat({ ...current, dynamicRace: RC6C_VERSION }), saveDynamicRaceHeat(archive));
    const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    const finalSave = await signDynamicRaceSnapshot(current, key);
    const archiveSave = await signDynamicRaceSnapshot(archive, key);
    assert.equal(saveDynamicRaceHeat(await loadDynamicRaceSnapshot(start, finalSave, key)), finalSave.raw);
    assert.equal(saveDynamicRaceHeat(await loadDynamicRaceSnapshot(archiveStart, archiveSave, key)), archiveSave.raw);
    await assert.rejects(() => loadDynamicRaceSnapshot(start, archiveSave, key), /checkpoint uses RC\.6C/);
    await assert.rejects(() => loadDynamicRaceSnapshot(archiveStart, finalSave, key), /different scenario/);
  });
}
