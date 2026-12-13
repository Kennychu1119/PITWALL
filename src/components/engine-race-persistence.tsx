"use client";
import { useEffect, useRef, useState } from "react";
import { Save, Download, FolderOpen, X } from "lucide-react";
import { useEngineRace } from "./engine-race-provider";
import { MAX_SAVE_BYTES, serializeRaceSave } from "@/simulation/persistence/race-save";
import { RaceRestoreCancelled, restoreRaceSaveAsync, type RestoredRace } from "@/simulation/persistence/race-replay";
import { readRaceSlot, writeRaceSlot } from "@/simulation/persistence/local-race-slot";
import { assertImportSize } from "@/simulation/persistence/import-size";
import { rosterFor } from "@/data/rosters/registry";

const saveSizeError = "Race save exceeds 12 MiB limit (historical models retain their 4 MiB limit)";

type Confirmation = { kind: "save"; json: string; previous: string; tick: number }
  | { kind: "load"; restored: RestoredRace; revision: number };

function ConfirmReplacement({ title, children, onConfirm, onCancel }: {
  title: string; children: React.ReactNode; onConfirm: () => void; onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  return <dialog ref={ref} className="info-dialog" aria-labelledby="race-save-confirm-title" onCancel={onCancel}>
    <div className="dialog-heading"><h2 id="race-save-confirm-title">{title}</h2><button className="icon-button" aria-label="Cancel replacement" onClick={onCancel}><X size={18} /></button></div>
    <div className="dialog-copy">{children}</div><div className="race-save-actions"><button type="button" className="primary-button" onClick={onConfirm}>Confirm replacement</button><button type="button" className="text-button" onClick={onCancel}>Keep current progress</button></div>
  </dialog>;
}

/** One explicit local slot. Reconstruction stays isolated until a verified
 * candidate is confirmed; no autosave or automatic restore. */
export function EngineRacePersistence() {
  const { lifecycle, snapshot, runtimeRevision, captureRaceSave, installRestoredRace } = useEngineRace();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [json, setJson] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [exported, setExported] = useState<string | null>(null);
  const operationRef = useRef<AbortController | null>(null);
  const restoredScenario = confirmation?.kind === "load" ? confirmation.restored.runtime.state.scenario : null;
  const restoredTeamName = restoredScenario
    ? rosterFor(restoredScenario.roster).teams.find(team => team.teamId === restoredScenario.controlledTeamId)?.name
    : undefined;
  useEffect(() => () => { operationRef.current?.abort(); }, []);
  const showError = (cause: unknown) => setError(cause instanceof Error ? cause.message : "Race save operation failed");
  const saveLocal = () => {
    setError(null); setMessage(null);
    try {
      const save = captureRaceSave();
      const text = serializeRaceSave(save);
      const previous = readRaceSlot(window.localStorage);
      if (previous !== null) setConfirmation({ kind: "save", json: text, previous, tick: save.checkpoint.tick });
      else { writeRaceSlot(window.localStorage, text, null); setMessage(`SAVED LOCALLY · tick ${save.checkpoint.tick}. Race playback unchanged.`); }
    } catch (cause) { showError(cause); }
  };
  const restore = async (text: string) => {
    try { assertImportSize(text, MAX_SAVE_BYTES, saveSizeError); }
    catch (cause) { showError(cause); return; }
    operationRef.current?.abort();
    const controller = new AbortController(); operationRef.current = controller;
    setError(null); setMessage(null); setConfirmation(null); setProgress("Validating race save…");
    const revision = runtimeRevision;
    try {
      const restored = await restoreRaceSaveAsync(text, { signal: controller.signal,
        onProgress: (tick, target) => { if (!controller.signal.aborted) setProgress(`Verifying replay · tick ${tick} / ${target}`); } });
      if (operationRef.current !== controller || controller.signal.aborted) return;
      setConfirmation({ kind: "load", restored, revision });
    } catch (cause) {
      if (operationRef.current === controller) {
        if (cause instanceof RaceRestoreCancelled) setMessage(cause.message); else showError(cause);
      }
    } finally {
      if (operationRef.current === controller) { setProgress(null); operationRef.current = null; }
    }
  };
  const confirm = () => {
    if (!confirmation) return;
    try {
      if (confirmation.kind === "save") {
        writeRaceSlot(window.localStorage, confirmation.json, confirmation.previous);
        setMessage(`SAVED LOCALLY · tick ${confirmation.tick}. Previous slot replaced with your confirmation.`);
      } else {
        installRestoredRace(confirmation.restored, confirmation.revision);
        setMessage(`RESTORED & VERIFIED · tick ${confirmation.restored.runtime.state.tick}. Paused; press Play to continue. Local slot unchanged.`);
      }
      setConfirmation(null);
    } catch (cause) { setConfirmation(null); showError(cause); }
  };
  return <section className="race-save-panel panel" aria-label="Race save and replay" data-runtime-revision={runtimeRevision}>
    <div className="race-save-heading"><span className="eyebrow">RACE ARCHIVE / LOCAL ONLY</span><span className="tiny">{lifecycle === "PREPARING" || lifecycle === "READY" ? "PRE-RACE" : `LIVE SNAPSHOT · TICK ${snapshot.tick}`}</span></div>
    <div className="race-save-actions">
      <button type="button" className="text-button" onClick={saveLocal} disabled={lifecycle === "PREPARING" || progress !== null}><Save size={14} />Save race</button>
      <button type="button" className="text-button" disabled={progress !== null} onClick={() => {
        try { const saved = readRaceSlot(window.localStorage); if (saved === null) throw new Error("No local race save. Save a race or import JSON first."); void restore(saved); }
        catch (cause) { showError(cause); }
      }}><FolderOpen size={14} />Load local save</button>
      <button type="button" className="text-button" disabled={lifecycle === "PREPARING"} onClick={() => {
        setError(null);
        try { const save = captureRaceSave(); setExported(serializeRaceSave(save)); setMessage(`EXPORT CAPTURED · tick ${save.checkpoint.tick}. Download below; local save unchanged.`); }
        catch (cause) { showError(cause); }
      }}><Download size={14} />Export race JSON</button>
      <button type="button" className="text-button" aria-expanded={showImport} onClick={() => setShowImport(!showImport)}>Import race JSON</button>
    </div>
    {progress && <div className="race-save-actions"><span role="status">{progress}</span><button type="button" className="text-button" onClick={() => operationRef.current?.abort()}>Cancel restoration</button></div>}
    {message && <p role="status" className="race-save-message">{message}</p>}{error && <p role="alert" className="comparison-error">{error}</p>}
    {exported && <details className="race-save-transfer" open><summary>Captured race JSON</summary><p>This is a fixed captured tick, not a live-updating snapshot. Contains fictional race data and replay inputs only.</p>
      <p>Preview limited to 8,192 characters. Download contains the complete verified record.</p><textarea wrap="off" aria-label="Exported race save JSON" readOnly value={exported.slice(0, 8192)} />
      <button className="text-button" type="button" onClick={() => {
        const url = URL.createObjectURL(new Blob([exported], { type: "application/json" }));
        const link = document.createElement("a"); link.href = url; link.download = "pitwall-race-save-v1.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 0);
      }}>Download race save</button><button className="text-button" type="button" onClick={() => setExported(null)}>Close export</button></details>}
    {showImport && <div className="race-save-transfer"><label>Race save file<input type="file" accept=".json,application/json" disabled={progress !== null} onChange={async (event) => {
      const file = event.target.files?.[0]; event.target.value = "";
      if (!file) return;
      try {
        assertImportSize(file, MAX_SAVE_BYTES, saveSizeError);
        const text = await file.text();
        assertImportSize(text, MAX_SAVE_BYTES, saveSizeError);
        setJson(text); setError(null);
      }
      catch (cause) { showError(cause); }
    }} /></label><label>Or paste race save JSON<textarea wrap="off" aria-label="Import race save JSON" onPaste={event => {
      const text = event.clipboardData.getData("text");
      if (text.length <= 32768) return;
      event.preventDefault();
      try {
        assertImportSize(text, MAX_SAVE_BYTES, saveSizeError);
        setJson(text); setError(null);
      } catch (cause) { showError(cause); }
    }} value={json.length > 32768 ? json.slice(0, 8192) : json} readOnly={json.length > 32768} maxLength={MAX_SAVE_BYTES} onChange={(event) => setJson(event.target.value)} /></label>
      {json.length > 32768 && <p>Large JSON loaded: {json.length.toLocaleString("en-US")} characters. Only a read-only preview is displayed; validation uses the complete input.</p>}<button type="button" className="text-button" onClick={() => setJson("")}>Clear imported JSON</button><button type="button" className="text-button" disabled={progress !== null || !json.trim()} onClick={() => void restore(json)}>Validate & reconstruct save</button>
      <p>Reconstruction is isolated and cancellable. Only a fully verified save can replace this race, after confirmation. Loaded races start paused. No local slot is overwritten by import.</p></div>}
    <p className="race-save-hint">Restart resets this configuration. New Race opens preparation. Load restores a saved tick. No automatic saves.</p>
    {confirmation && <ConfirmReplacement title={confirmation.kind === "save" ? "Replace local save?" : "Load verified race?"} onConfirm={confirm} onCancel={() => setConfirmation(null)}>
      {confirmation.kind === "save" ? <p>Replace the existing local save with the race captured at tick {confirmation.tick}? Export any older save you need before replacing it.</p>
        : <><p>Replay matched every authoritative checkpoint field at tick {confirmation.restored.runtime.state.tick}. Load this {restoredScenario?.raceLaps}-lap race for {restoredTeamName ?? "the saved team"}?</p><p>This replaces current in-memory progress. Save or export it first if needed. The restored race will be paused.</p></>}
    </ConfirmReplacement>}
  </section>;
}
